import { useState } from 'react';
import {
  Activity,
  Atom,
  BellRing,
  Calculator,
  CheckCircle2,
  ChevronRight,
  Clock3,
  Coins,
  Flame,
  FunctionSquare,
  Gamepad2,
  GraduationCap,
  Layers3,
  Settings,
  ShieldCheck,
  Target,
  Trophy,
  Zap,
} from 'lucide-react';
import type { AppSection } from './TopNav';
import type { OfflineLearningPack } from '../shared/offlineSync';
import type {
  ChallengeCategory,
  StudentDashboardData,
  AcademicYear,
  PhysicsUnit,
} from '../shared/types';

interface StudentDashboardProps {
  data: StudentDashboardData;
  years: AcademicYear[];
  units: PhysicsUnit[];
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  onSelectCategory: (category: ChallengeCategory, title?: string) => void;
  onStartDaily: (dailyType: 'question' | 'equation' | 'numerical' | 'five_quiz') => void;
  onNavigate: (section: AppSection) => void;
  offlinePack?: OfflineLearningPack | null;
  pendingSyncCount?: number;
  offlineBusy?: boolean;
  isOnline?: boolean;
  onDownloadOfflinePack?: () => void;
  onSyncOfflineNow?: () => void;
}

const ARENAS: Array<{
  title: string;
  subtitle: string;
  category: ChallengeCategory;
  icon: typeof Atom;
  accent: 'violet' | 'cyan' | 'amber';
}> = [
  { title: 'Quiz Battle', subtitle: 'Fast concept combat', category: 'physics_quiz', icon: Gamepad2, accent: 'violet' },
  { title: 'Equation Challenge', subtitle: 'Practice physics equations', category: 'equation_challenge', icon: FunctionSquare, accent: 'cyan' },
  { title: 'Formula Challenge', subtitle: 'Master laws & symbols', category: 'equation_challenge', icon: FunctionSquare, accent: 'cyan' },
  { title: 'Numeric Challenge', subtitle: 'Solve numerical problems', category: 'numerical_challenge', icon: Calculator, accent: 'amber' },
  { title: 'Daily Challenge', subtitle: 'Complete today\'s mission', category: 'physics_quiz', icon: Target, accent: 'violet' },
];

export function StudentDashboard({
  data,
  units,
  theme,
  onToggleTheme,
  onSelectCategory,
  onStartDaily,
  onNavigate,
  offlinePack,
  pendingSyncCount = 0,
  offlineBusy = false,
  isOnline = true,
  onDownloadOfflinePack,
  onSyncOfflineNow,
}: StudentDashboardProps) {
  const level = Math.max(1, Math.floor(data.profile.totalPoints / 500) + 1);
  const xpInLevel = data.profile.totalPoints % 500;
  const xpPercent = Math.min(100, Math.round((xpInLevel / 500) * 100));
  const studentUnits = units.filter((unit) => unit.academicYearId === data.profile.academicYearId);
  const studyMaterials = data.studyMaterials?.length
    ? data.studyMaterials
    : offlinePack?.studyMaterials ?? [];
  const missionItems = data.daily.items.slice(0, 3);
  const completedMissionCount = missionItems.filter((item) => item.completedToday).length;
  const missionPercent = missionItems.length
    ? Math.round((completedMissionCount / missionItems.length) * 100)
    : 0;

  const stats = [
    { label: 'Total XP', value: data.profile.totalPoints.toLocaleString(), icon: Zap, accent: 'text-violet-400', glow: 'violet' },
    { label: 'Quizzes completed', value: String(data.profile.completedChallenges), icon: CheckCircle2, accent: 'text-cyan-400', glow: 'cyan' },
    { label: 'Accuracy', value: `${data.profile.accuracyPct}%`, icon: Target, accent: 'text-emerald-400', glow: 'green' },
    { label: 'Current rank', value: `#${data.profile.leaderboardRank}`, icon: Trophy, accent: 'text-amber-300', glow: 'amber' },
    { label: 'Activity streak', value: `${data.profile.currentStreak} days`, icon: Flame, accent: 'text-orange-300', glow: 'amber' },
    {
      label: 'Coins',
      value: Number.isFinite(data.profile.coins) ? data.profile.coins.toLocaleString() : '—',
      icon: Coins,
      accent: 'text-yellow-300',
      glow: 'amber',
    },
  ];

  return (
    <div className="esports-dashboard min-h-screen bg-[#08080D] pb-24 text-white lg:pb-10">
      <main className="mx-auto max-w-[1380px] px-4 py-6 sm:px-6 lg:px-8">
        <section className="mb-6 grid items-stretch gap-4 xl:grid-cols-[minmax(0,1fr)_360px]" aria-label="Welcome">
          <div className="welcome-panel relative overflow-hidden rounded-[24px] border border-violet-500/20 bg-[#171421] p-5 sm:p-7">
            <div className="absolute -right-16 -top-24 h-64 w-64 rounded-full bg-violet-600/10 blur-3xl" />
            <div className="relative flex flex-col justify-between gap-6 sm:flex-row sm:items-center">
              <div>
                <div className="mb-2 flex items-center gap-2 text-xs font-bold uppercase tracking-[0.18em] text-cyan-300">
                  <Activity className="h-4 w-4" />
                  Player online
                </div>
                <h1 className="font-display text-2xl font-black sm:text-4xl">
                  Welcome back, <span className="text-violet-400">{data.profile.name}</span>
                </h1>
                <p className="mt-2 text-sm text-[#A99ABF]">
                  {data.profile.academicYearName} · Level {level} Physics Challenger
                </p>
              </div>
            </div>
          </div>

          <div className="rounded-[24px] border border-white/[0.07] bg-[#171421] p-5">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-xs text-[#A99ABF]">Player level</div>
                <div className="mt-1 font-display text-3xl font-black">LVL {level}</div>
              </div>
              <div className="grid h-14 w-14 place-items-center rounded-2xl border border-violet-400/30 bg-violet-500/10">
                <ShieldCheck className="h-7 w-7 text-violet-400" />
              </div>
            </div>
            <div className="mt-5 h-2.5 overflow-hidden rounded-full bg-white/[0.07]">
              <div className="xp-bar h-full rounded-full bg-gradient-to-r from-violet-600 to-cyan-400" style={{ width: `${xpPercent}%` }} />
            </div>
            <div className="mt-2 flex justify-between font-mono text-[10px] text-[#A99ABF]">
              <span>{xpInLevel} XP</span>
              <span>500 XP</span>
            </div>
          </div>
        </section>

        <section className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="Student statistics">
          {stats.map((stat) => {
            const Icon = stat.icon;
            return (
              <article key={stat.label} className="stat-card rounded-[20px] border border-white/[0.07] bg-[#171421] p-4 sm:p-5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-[10px] font-bold uppercase tracking-wider text-[#A99ABF] sm:text-xs">{stat.label}</div>
                    <div className={`mt-2 font-mono text-xl font-black sm:text-3xl ${stat.accent}`}>{stat.value}</div>
                  </div>
                  <div className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-white/[0.07] bg-white/[0.03]">
                    <Icon className={`h-4 w-4 ${stat.accent}`} />
                  </div>
                </div>
              </article>
            );
          })}
        </section>

        <section className="mb-6" aria-labelledby="arena-heading">
          <div className="mb-3 flex items-end justify-between">
            <div>
              <div className="text-[10px] font-bold uppercase tracking-[0.2em] text-violet-400">Choose your mode</div>
              <h2 id="arena-heading" className="mt-1 font-display text-xl font-black sm:text-2xl">Gaming Arena</h2>
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {ARENAS.map((arena) => {
              const Icon = arena.icon;
              const challengeStreak = data.categoryStreaks?.find((item) => item.category === arena.category);
              const accentClass =
                arena.accent === 'cyan'
                  ? 'text-cyan-300 border-cyan-400/20 from-cyan-500/10'
                  : arena.accent === 'amber'
                  ? 'text-amber-300 border-amber-400/20 from-amber-500/10'
                  : 'text-violet-300 border-violet-400/20 from-violet-500/10';
              return (
                <button
                  key={arena.title}
                  type="button"
                  onClick={() => {
                    if (arena.title === 'Daily Challenge' && data.daily.items[0]) {
                      onStartDaily(data.daily.items[0].dailyType);
                    } else {
                      onSelectCategory(
                        arena.category,
                        arena.title === 'Formula Challenge' ? arena.title : undefined
                      );
                    }
                  }}
                  className={`arena-card group min-h-36 rounded-[20px] border bg-gradient-to-br ${accentClass} to-[#171421] p-5 text-left transition duration-300 hover:-translate-y-1`}
                >
                  <div className="flex items-start justify-between">
                    <div className="grid h-11 w-11 place-items-center rounded-[14px] border border-white/[0.08] bg-[#08080D]/50">
                      <Icon className={`h-5 w-5 ${accentClass.split(' ')[0]}`} />
                    </div>
                    <ChevronRight className="h-4 w-4 text-[#A99ABF] transition group-hover:translate-x-1 group-hover:text-white" />
                  </div>
                  <div className="mt-5 font-display text-base font-black">{arena.title}</div>
                  <div className="mt-1 text-xs text-[#A99ABF]">{arena.subtitle}</div>
                  <div className="mt-3 flex items-center gap-1.5 text-xs font-bold text-orange-300">
                    <Flame className="h-3.5 w-3.5" />
                    <span>{challengeStreak?.currentStreak ?? 0} answer streak</span>
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        <section className="mb-6">
          <div id="daily-missions" className="rounded-[22px] border border-white/[0.07] bg-[#171421] p-5 sm:p-6">
            <div className="mb-5 flex items-center justify-between">
              <div>
                <div className="text-xs text-[#A99ABF]">Daily Challenges</div>
                <h2 className="mt-1 font-display text-xl font-black">Complete today&apos;s training</h2>
              </div>
              <div className="grid h-11 w-11 place-items-center rounded-full border border-amber-400/20 bg-amber-400/10">
                <Flame className="h-5 w-5 text-amber-300" />
              </div>
            </div>
            {missionItems.length ? (
              <div className="space-y-3">
                {missionItems.map((mission) => (
                  <button
                    key={mission.id}
                    type="button"
                    onClick={() => onStartDaily(mission.dailyType)}
                    disabled={mission.completedToday}
                    className="flex w-full items-center gap-3 rounded-[14px] border border-white/[0.06] bg-white/[0.025] p-3 text-left disabled:opacity-60"
                  >
                    <div className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg ${mission.completedToday ? 'bg-emerald-500/15 text-emerald-400' : 'bg-violet-500/15 text-violet-400'}`}>
                      {mission.completedToday ? <CheckCircle2 className="h-4 w-4" /> : <Zap className="h-4 w-4" />}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-bold">{mission.title}</div>
                      <div className="mt-1 text-[11px] text-[#A99ABF]">+{mission.rewardBonus} XP reward</div>
                    </div>
                    <ChevronRight className="h-4 w-4 text-[#A99ABF]" />
                  </button>
                ))}
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-white/[0.08] py-8 text-center text-sm text-[#A99ABF]">
                No missions available today.
              </div>
            )}
            {missionItems.length > 0 && (
              <div className="mt-5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[#A99ABF]">Mission progress</span>
                  <span className="font-mono text-cyan-300">{completedMissionCount}/{missionItems.length}</span>
                </div>
                <div className="mt-2 h-2 overflow-hidden rounded-full bg-white/[0.07]">
                  <div className="h-full rounded-full bg-gradient-to-r from-violet-600 to-cyan-400 transition-all" style={{ width: `${missionPercent}%` }} />
                </div>
              </div>
            )}
          </div>
        </section>

        <section>
          <div className="rounded-[22px] border border-white/[0.07] bg-[#171421] p-5">
            <div className="flex items-center gap-3">
              <Settings className="h-5 w-5 text-cyan-400" />
              <div>
                <div className="text-sm font-black">Dashboard status</div>
                <div className="mt-1 text-xs text-[#A99ABF]">{isOnline ? 'Connected to the Physics Arena network' : 'Offline mode active'}</div>
              </div>
            </div>
            {pendingSyncCount > 0 && (
              <button type="button" onClick={onSyncOfflineNow} disabled={offlineBusy} className="mt-4 h-10 w-full rounded-xl border border-cyan-400/20 text-xs font-bold text-cyan-300">
                {offlineBusy ? 'Syncing...' : `Sync ${pendingSyncCount} offline result(s)`}
              </button>
            )}
            {offlinePack && (
              <button type="button" onClick={onDownloadOfflinePack} className="mt-3 h-10 w-full rounded-xl border border-violet-400/20 text-xs font-bold text-violet-300">
                Refresh offline study pack
              </button>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
