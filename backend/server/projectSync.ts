import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const GIT_TIMEOUT_MS = 20_000;
const MAX_FILE_CHANGES = 40;
const MAX_COMMITS = 20;
const SAFE_REMOTE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export type ProjectSyncState = 'up_to_date' | 'changes_available' | 'sync_required';

export interface ProjectCommit {
  hash: string;
  author: string;
  message: string;
  committedAt: string;
  files: string[];
  modules: string[];
}

export interface ProjectRemoteStatus {
  name: string;
  ahead: number | null;
  behind: number | null;
  state: ProjectSyncState;
  fetchError: string | null;
}

export interface ProjectSyncSnapshot {
  branch: string;
  trackingRemote: string | null;
  selectedRemote: string | null;
  state: ProjectSyncState;
  workingTreeClean: boolean;
  changedFiles: Array<{ status: string; path: string }>;
  remotes: ProjectRemoteStatus[];
  commits: ProjectCommit[];
  checkedAt: string;
}

export class ProjectSyncError extends Error {
  constructor(
    message: string,
    readonly statusCode: number = 503
  ) {
    super(message);
    this.name = 'ProjectSyncError';
  }
}

export function deriveProjectSyncState(
  branch: string,
  workingTreeClean: boolean,
  ahead: number | null,
  behind: number | null
): ProjectSyncState {
  if (branch !== 'main' || !workingTreeClean || ahead === null || behind === null) {
    return 'sync_required';
  }
  if (ahead > 0) return 'sync_required';
  if (behind > 0) return 'changes_available';
  return 'up_to_date';
}

async function runGit(args: string[], cwd: string): Promise<string> {
  try {
    const { stdout } = await execFileAsync('git', args, {
      cwd,
      windowsHide: true,
      timeout: GIT_TIMEOUT_MS,
      maxBuffer: 2 * 1024 * 1024,
      encoding: 'utf8',
    });
    return stdout.trimEnd();
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
      throw new ProjectSyncError('Git is not installed or is unavailable to the server.');
    }
    throw new ProjectSyncError(
      'Git could not complete the request. Check repository access and configured Git credentials.',
      502
    );
  }
}

async function getRepositoryRoot(cwd: string): Promise<string> {
  try {
    return (await runGit(['rev-parse', '--show-toplevel'], cwd)).trim();
  } catch {
    throw new ProjectSyncError(
      'Git project activity is unavailable. Start the server from the project repository.'
    );
  }
}

async function getRemotes(cwd: string): Promise<string[]> {
  const output = await runGit(['remote'], cwd);
  const remotes = output
    .split(/\r?\n/)
    .map((remote) => remote.trim())
    .filter((remote) => remote.length > 0);
  if (remotes.some((remote) => !SAFE_REMOTE_NAME.test(remote))) {
    throw new ProjectSyncError('A configured Git remote has an unsupported name.');
  }
  return remotes;
}

function assertSafeRemoteName(remote: string, remotes: string[]): void {
  if (!SAFE_REMOTE_NAME.test(remote) || !remotes.includes(remote)) {
    throw new ProjectSyncError('Choose a configured Git remote.', 400);
  }
}

async function getWorkingTree(cwd: string): Promise<{
  branch: string;
  changes: Array<{ status: string; path: string }>;
}> {
  const [branch, status] = await Promise.all([
    runGit(['branch', '--show-current'], cwd),
    runGit(['status', '--porcelain=v1', '--untracked-files=normal'], cwd),
  ]);
  const changes = status
    .split(/\r?\n/)
    .filter(Boolean)
    .slice(0, MAX_FILE_CHANGES)
    .map((line) => ({
      status: line.slice(0, 2).trim() || '??',
      path: line.slice(3),
    }));
  return { branch, changes };
}

async function getRemoteCounts(cwd: string, remote: string): Promise<{
  ahead: number;
  behind: number;
} | null> {
  const ref = `refs/remotes/${remote}/main`;
  try {
    await runGit(['rev-parse', '--verify', '--quiet', ref], cwd);
  } catch {
    return null;
  }
  const result = await runGit(['rev-list', '--left-right', '--count', `HEAD...${ref}`], cwd);
  const match = result.match(/^(\d+)\s+(\d+)$/);
  if (!match) {
    throw new ProjectSyncError('Unable to compare the local branch with the remote main branch.');
  }
  return { ahead: Number(match[1]), behind: Number(match[2]) };
}

async function getTrackingRemote(cwd: string): Promise<string | null> {
  try {
    const upstream = await runGit(
      ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}'],
      cwd
    );
    return upstream.split('/')[0] || null;
  } catch {
    return null;
  }
}

async function getRecentCommits(cwd: string): Promise<ProjectCommit[]> {
  const output = await runGit(
    [
      'log',
      `--max-count=${MAX_COMMITS}`,
      '--all',
      '--date=iso-strict',
      '--format=%H%x1f%an%x1f%aI%x1f%s',
      '--name-only',
    ],
    cwd
  );
  const commits: ProjectCommit[] = [];
  let current: ProjectCommit | null = null;
  for (const line of output.split(/\r?\n/)) {
    if (line.includes('\x1f')) {
      const [hash, author, committedAt, message] = line.split('\x1f');
      current = {
        hash: hash.slice(0, 12),
        author,
        committedAt,
        message,
        files: [],
        modules: [],
      };
      commits.push(current);
    } else if (line && current && current.files.length < 10) {
      current.files.push(line);
    }
  }
  for (const commit of commits) {
    commit.modules = Array.from(
      new Set(commit.files.map((file) => file.split('/').slice(0, 3).join('/')))
    );
  }
  return commits;
}

export async function getProjectSyncSnapshot(
  cwd = process.cwd(),
  fetchErrors: Record<string, string> = {}
): Promise<ProjectSyncSnapshot> {
  const root = await getRepositoryRoot(cwd);
  const [workingTree, remotes, trackingRemote, commits] = await Promise.all([
    getWorkingTree(root),
    getRemotes(root),
    getTrackingRemote(root),
    getRecentCommits(root),
  ]);
  const remotesWithStatus = await Promise.all(
    remotes.map(async (name): Promise<ProjectRemoteStatus> => {
      const counts = await getRemoteCounts(root, name);
      return {
        name,
        ahead: counts?.ahead ?? null,
        behind: counts?.behind ?? null,
        state: fetchErrors[name]
          ? 'sync_required'
          : deriveProjectSyncState(
              workingTree.branch,
              workingTree.changes.length === 0,
              counts?.ahead ?? null,
              counts?.behind ?? null
            ),
        fetchError: fetchErrors[name] ?? null,
      };
    })
  );
  const selectedRemote =
    (trackingRemote && remotes.includes(trackingRemote) && trackingRemote) ||
    (remotes.includes('origin') && 'origin') ||
    remotes[0] ||
    null;
  const selectedStatus = remotesWithStatus.find((remote) => remote.name === selectedRemote);

  return {
    branch: workingTree.branch,
    trackingRemote,
    selectedRemote,
    state: selectedStatus?.state ?? 'sync_required',
    workingTreeClean: workingTree.changes.length === 0,
    changedFiles: workingTree.changes,
    remotes: remotesWithStatus,
    commits,
    checkedAt: new Date().toISOString(),
  };
}

async function fetchMain(cwd: string, remote: string): Promise<void> {
  await runGit(
    ['fetch', '--no-tags', remote, `refs/heads/main:refs/remotes/${remote}/main`],
    cwd
  );
}

export async function refreshProjectSync(cwd = process.cwd()): Promise<ProjectSyncSnapshot> {
  const root = await getRepositoryRoot(cwd);
  const remotes = await getRemotes(root);
  const fetchErrors: Record<string, string> = {};
  for (const remote of remotes) {
    try {
      await fetchMain(root, remote);
    } catch {
      fetchErrors[remote] =
        'Fetch failed. Check GitHub reachability and the configured Git credential manager.';
    }
  }
  return getProjectSyncSnapshot(root, fetchErrors);
}

async function assertCleanMainBranch(cwd: string, remote: string): Promise<string> {
  const root = await getRepositoryRoot(cwd);
  const remotes = await getRemotes(root);
  assertSafeRemoteName(remote, remotes);
  const workingTree = await getWorkingTree(root);
  if (workingTree.branch !== 'main') {
    throw new ProjectSyncError('Switch to the main branch in VS Code before syncing.', 409);
  }
  if (workingTree.changes.length > 0) {
    throw new ProjectSyncError(
      'Commit or stash local changes in VS Code before syncing. No files were changed.',
      409
    );
  }
  return root;
}

export async function pullProjectMain(
  remote: string,
  cwd = process.cwd()
): Promise<{ pulled: boolean }> {
  const root = await assertCleanMainBranch(cwd, remote);
  await fetchMain(root, remote);
  const counts = await getRemoteCounts(root, remote);
  if (!counts) {
    throw new ProjectSyncError(`Remote ${remote} does not have a main branch.`, 404);
  }
  if (counts.ahead > 0 && counts.behind > 0) {
    throw new ProjectSyncError(
      'Local and remote main have diverged. Resolve the conflict in VS Code; no merge was performed.',
      409
    );
  }
  if (counts.ahead > 0) {
    throw new ProjectSyncError('Local commits need to be pushed before pulling.', 409);
  }
  if (counts.behind === 0) return { pulled: false };
  await runGit(['merge', '--ff-only', `refs/remotes/${remote}/main`], root);
  return { pulled: true };
}

export async function pushProjectMain(
  remote: string,
  cwd = process.cwd()
): Promise<{ pushed: boolean; commits: number }> {
  const root = await assertCleanMainBranch(cwd, remote);
  await fetchMain(root, remote);
  const counts = await getRemoteCounts(root, remote);
  if (!counts) {
    throw new ProjectSyncError(`Remote ${remote} does not have a main branch.`, 404);
  }
  if (counts.behind > 0) {
    throw new ProjectSyncError('Pull the remote changes before pushing. Force-push is disabled.', 409);
  }
  if (counts.ahead === 0) return { pushed: false, commits: 0 };
  await runGit(['push', remote, 'HEAD:refs/heads/main'], root);
  return { pushed: true, commits: counts.ahead };
}
