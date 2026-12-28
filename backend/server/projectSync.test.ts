import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import test from 'node:test';
import {
  deriveProjectSyncState,
  getProjectSyncSnapshot,
  pullProjectMain,
  pushProjectMain,
  refreshProjectSync,
} from './projectSync.ts';

const execFileAsync = promisify(execFile);

async function git(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('git', args, { cwd, encoding: 'utf8' });
  return stdout.trim();
}

test('derives synchronization status without hiding local or remote changes', () => {
  assert.equal(deriveProjectSyncState('main', true, 0, 0), 'up_to_date');
  assert.equal(deriveProjectSyncState('main', true, 0, 2), 'changes_available');
  assert.equal(deriveProjectSyncState('main', true, 1, 0), 'sync_required');
  assert.equal(deriveProjectSyncState('main', false, 0, 0), 'sync_required');
  assert.equal(deriveProjectSyncState('feature', true, 0, 0), 'sync_required');
  assert.equal(deriveProjectSyncState('main', true, null, null), 'sync_required');
});

test('refreshes remotes, refuses dirty pulls, fast-forwards clean pulls, and pushes committed changes', async (t) => {
  const tempRoot = await mkdtemp(path.join(tmpdir(), 'physics-arena-git-sync-'));
  const localRepo = path.join(tempRoot, 'local');
  const teamRepo = path.join(tempRoot, 'team');
  const bareRepo = path.join(tempRoot, 'remote.git');
  await Promise.all([
    mkdir(localRepo),
    mkdir(teamRepo),
    mkdir(bareRepo),
  ]);
  t.after(() => rm(tempRoot, { recursive: true, force: true }));

  await git(bareRepo, 'init', '--bare');
  await git(localRepo, 'init', '-b', 'main');
  await git(localRepo, 'config', 'user.name', 'Local Admin');
  await git(localRepo, 'config', 'user.email', 'local@example.test');
  await writeFile(path.join(localRepo, 'README.md'), 'initial\n');
  await git(localRepo, 'add', 'README.md');
  await git(localRepo, 'commit', '-m', 'Initial project state');
  await git(localRepo, 'remote', 'add', 'origin', bareRepo);
  await git(localRepo, 'push', '-u', 'origin', 'main');
  await git(localRepo, '--git-dir', bareRepo, 'symbolic-ref', 'HEAD', 'refs/heads/main');

  const initial = await getProjectSyncSnapshot(localRepo);
  assert.equal(initial.state, 'up_to_date');
  assert.equal(initial.commits[0]?.author, 'Local Admin');
  assert.deepEqual(initial.commits[0]?.files, ['README.md']);

  await git(teamRepo, 'clone', bareRepo, '.');
  await git(teamRepo, 'config', 'user.name', 'Team Member');
  await git(teamRepo, 'config', 'user.email', 'team@example.test');
  await writeFile(path.join(teamRepo, 'team-update.txt'), 'team work\n');
  await git(teamRepo, 'add', 'team-update.txt');
  await git(teamRepo, 'commit', '-m', 'Add team update');
  await git(teamRepo, 'push', 'origin', 'main');

  const fetched = await refreshProjectSync(localRepo);
  assert.equal(fetched.state, 'changes_available');
  assert.equal(fetched.remotes[0]?.behind, 1);
  assert.equal(fetched.commits[0]?.message, 'Add team update');

  await writeFile(path.join(localRepo, 'uncommitted.txt'), 'keep local edits\n');
  await assert.rejects(pullProjectMain('origin', localRepo), /Commit or stash local changes/);
  assert.equal(await git(localRepo, 'status', '--porcelain'), '?? uncommitted.txt');
  await rm(path.join(localRepo, 'uncommitted.txt'));

  const pull = await pullProjectMain('origin', localRepo);
  assert.equal(pull.pulled, true);
  assert.equal(await git(localRepo, 'show', 'HEAD:team-update.txt'), 'team work');

  await writeFile(path.join(localRepo, 'local-update.txt'), 'local commit\n');
  await git(localRepo, 'add', 'local-update.txt');
  await git(localRepo, 'commit', '-m', 'Add local update');
  const push = await pushProjectMain('origin', localRepo);
  assert.deepEqual(push, { pushed: true, commits: 1 });
  assert.equal(
    await git(localRepo, '--git-dir', bareRepo, 'rev-parse', 'refs/heads/main'),
    await git(localRepo, 'rev-parse', 'HEAD')
  );
});

test('refuses to merge diverged branches', async (t) => {
  const tempRoot = await mkdtemp(path.join(tmpdir(), 'physics-arena-git-diverged-'));
  const localRepo = path.join(tempRoot, 'local');
  const teamRepo = path.join(tempRoot, 'team');
  const bareRepo = path.join(tempRoot, 'remote.git');
  await Promise.all([mkdir(localRepo), mkdir(teamRepo), mkdir(bareRepo)]);
  t.after(() => rm(tempRoot, { recursive: true, force: true }));

  await git(bareRepo, 'init', '--bare');
  await git(localRepo, 'init', '-b', 'main');
  await git(localRepo, 'config', 'user.name', 'Local Admin');
  await git(localRepo, 'config', 'user.email', 'local@example.test');
  await writeFile(path.join(localRepo, 'README.md'), 'initial\n');
  await git(localRepo, 'add', 'README.md');
  await git(localRepo, 'commit', '-m', 'Initial project state');
  await git(localRepo, 'remote', 'add', 'origin', bareRepo);
  await git(localRepo, 'push', '-u', 'origin', 'main');
  await git(localRepo, '--git-dir', bareRepo, 'symbolic-ref', 'HEAD', 'refs/heads/main');
  await git(teamRepo, 'clone', bareRepo, '.');
  await git(teamRepo, 'config', 'user.name', 'Team Member');
  await git(teamRepo, 'config', 'user.email', 'team@example.test');

  await writeFile(path.join(localRepo, 'local.txt'), 'local\n');
  await git(localRepo, 'add', 'local.txt');
  await git(localRepo, 'commit', '-m', 'Local change');
  await writeFile(path.join(teamRepo, 'team.txt'), 'team\n');
  await git(teamRepo, 'add', 'team.txt');
  await git(teamRepo, 'commit', '-m', 'Team change');
  await git(teamRepo, 'push', 'origin', 'main');

  const snapshot = await refreshProjectSync(localRepo);
  assert.equal(snapshot.state, 'sync_required');
  await assert.rejects(
    pushProjectMain('origin', localRepo),
    /Pull the remote changes before pushing/
  );
  await assert.rejects(
    pullProjectMain('origin', localRepo),
    /have diverged\. Resolve the conflict in VS Code/
  );
  assert.equal(await git(localRepo, 'status', '--porcelain'), '');
  assert.equal(await git(localRepo, 'show', 'HEAD:local.txt'), 'local');
});
