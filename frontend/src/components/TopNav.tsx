import { useEffect, useState, type FormEvent } from 'react';
import {
  Award,
  BarChart3,
  Bell,
  BookOpen,
  FunctionSquare,
  LayoutDashboard,
  Moon,
  Settings,
  Sun,
  Trophy,
  UserRound,
} from 'lucide-react';
import { PWAInstallButton } from './PWAInstallButton';
import { CHALLENGE_CATEGORY_LABELS } from '../shared/physicsRules';
import type { AuthUser, ChallengeCategory } from '../shared/types';

export type AppSection =
  | 'dashboard'
  | 'sound-settings'
  | 'configure'
  | 'question-deck'
  | 'achievements'
  | 'simulations'
  | 'leaderboards'
  | 'reports'
  | 'faculty'
  | 'admin';

interface TopNavProps {
  user: AuthUser;
  activeSection: AppSection;
  selectedCategoryTitle: string;
  isDailyEquationActive?: boolean;
  onNavigate: (section: AppSection) => void;
  onSelectCategory?: (category: 'physics_quiz' | 'equation_challenge' | 'numerical_challenge') => void;
  onStartDaily: (dailyType: 'question' | 'equation' | 'numerical' | 'five_quiz') => void;
  onSignOut: () => void;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  announcements?: Array<{
    id: number;
    title: string;
    body: string;
    priority: 'normal' | 'important';
    targetYearName: string;
    createdAt: string;
  }>;
}

export function TopNav({
  user,
  activeSection,
  selectedCategoryTitle,
  isDailyEquationActive = false,
  onNavigate,
  onSelectCategory,
  onStartDaily,
  onSignOut,
  theme,
  onToggleTheme,
  announcements = [],
}: TopNavProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [readAnnouncementIds, setReadAnnouncementIds] = useState<number[]>(() => {
    try {
      const saved = localStorage.getItem(`physics_arena_read_announcements_${user.userCode}`);
      const parsed: unknown = saved ? JSON.parse(saved) : [];
      return Array.isArray(parsed) && parsed.every((id) => typeof id === 'number') ? parsed : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    if (user.role !== 'student') return;
    document.documentElement.style.setProperty('--student-sidebar-width', collapsed ? '76px' : '232px');
    return () => {
      document.documentElement.style.removeProperty('--student-sidebar-width');
    };
  }, [collapsed, user.role]);

  useEffect(() => {
    try {
      localStorage.setItem(
        `physics_arena_read_announcements_${user.userCode}`,
        JSON.stringify(readAnnouncementIds)
      );
    } catch {
      // Keep notifications usable when browser storage is unavailable.
    }
  }, [readAnnouncementIds, user.userCode]);

  const unreadCount = announcements.filter((announcement) => !readAnnouncementIds.includes(announcement.id)).length;
  const isDailyEquationSelected = activeSection === 'dashboard' && isDailyEquationActive;

  const pageLabels: Record<AppSection, string> = {
    dashboard: 'Dashboard',
    'sound-settings': 'Sound settings',
    configure: 'Quiz setup',
    'question-deck': '2 & 5-mark question deck',
    achievements: 'Achievements',
    simulations: 'Physics lab',
    leaderboards: 'Leaderboard',
    reports: 'My progress',
    faculty: 'Faculty portal',
    admin: 'Admin portal',
  };
  const pageTitle =
    activeSection === 'configure' ? selectedCategoryTitle : pageLabels[activeSection];

  const handleSearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const query = searchQuery.trim().toLowerCase();
    if (!query) return;

    if (query.includes('quiz') || query.includes('battle') || query.includes('challenge')) {
      onSelectCategory?.('physics_quiz');
    } else if (query.includes('solver') || query.includes('numerical') || query.includes('time attack')) {
      onSelectCategory?.('numerical_challenge');
    } else if (query.includes('formula') || query.includes('simulation') || query.includes('lab')) {
      onNavigate('simulations');
    } else if (query.includes('leaderboard') || query.includes('ranking')) {
      onNavigate('leaderboards');
    } else if (query.includes('progress') || query.includes('report')) {
      onNavigate('reports');
    } else if (query.includes('dashboard') || query.includes('home')) {
      onNavigate('dashboard');
    } else {
      return;
    }
    setSearchQuery('');
  };

  const markAnnouncementsRead = () => {
    setReadAnnouncementIds((previous) => [
      ...new Set([...previous, ...announcements.map((announcement) => announcement.id)]),
    ]);
  };

  if (user.role !== 'student') {
    return (
      <header className="sticky top-0 z-30 h-16 border-b border-white/5 bg-[#08080D]/95 backdrop-blur-xl">
        <div className="mx-auto h-full max-w-7xl px-4 sm:px-6 flex items-center justify-between">
          <button type="button" onClick={() => onNavigate(user.role === 'admin' ? 'admin' : 'faculty')} className="font-display text-lg font-bold text-white">
            PHYSICS <span className="text-blue-400">ARENA</span>
          </button>
          <div className="flex items-center gap-2 sm:gap-4">
            <div className="hidden text-right sm:block">
              <div className="text-xs font-semibold text-white">{user.name}</div>
              <div className="text-[10px] capitalize text-slate-400">{user.role} · {user.userCode}</div>
            </div>
            <button type="button" onClick={onToggleTheme} className="grid h-9 w-9 place-items-center rounded-lg border border-white/10 text-slate-300 hover:text-cyan-300" aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}>
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
            <PWAInstallButton />
            <button type="button" onClick={onSignOut} className="rounded-lg bg-violet-600 px-4 py-2 text-xs font-bold text-white">
              Sign out
            </button>
          </div>
        </div>
      </header>
    );
  }

  const sidebarItems = [
    { id: 'dashboard' as AppSection, label: 'Dashboard', icon: LayoutDashboard, action: 'navigate' as const },
    { id: 'dashboard' as AppSection, label: 'Daily Equation Challenge', icon: FunctionSquare, action: 'daily-equation' as const },
    { id: 'question-deck' as AppSection, label: '2 & 5-Mark Question Deck', icon: BookOpen, action: 'navigate' as const },
    { id: 'leaderboards' as AppSection, label: 'Leaderboard', icon: Trophy, action: 'navigate' as const },
    { id: 'achievements' as AppSection, label: 'Achievements', icon: Award, action: 'navigate' as const },
    { id: 'reports' as AppSection, label: 'My Progress', icon: BarChart3, action: 'navigate' as const },
    { id: 'sound-settings' as AppSection, label: 'Sound Settings', icon: Settings, action: 'navigate' as const },
  ];

  const mobileItems = sidebarItems;
  const handleSidebarItemClick = (item: (typeof sidebarItems)[number]) => {
    if (item.action === 'daily-equation') {
      onStartDaily('equation');
      return;
    }
    onNavigate(item.id);
  };

  return (
    <>
      <aside
        className={`fixed inset-y-0 left-0 z-40 hidden lg:flex flex-col border-r border-white/[0.07] bg-[#0D0B13] transition-[width] duration-300 ${
          collapsed ? 'w-[76px]' : 'w-[232px]'
        }`}
      >
        <button
          type="button"
          onClick={() => onNavigate('dashboard')}
          className="h-20 flex items-center gap-3 px-5 border-b border-white/[0.07]"
        >
          <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-violet-500 to-cyan-400 text-lg font-black text-white shadow-[0_0_24px_rgba(151,71,255,.35)]">
            PA
          </div>
          {!collapsed && (
            <div className="text-left leading-tight">
              <div className="font-display text-sm font-black text-white">PHYSICS</div>
              <div className="font-display text-sm font-black text-violet-400">ARENA</div>
            </div>
          )}
        </button>

        <nav aria-label="Student navigation" className="flex-1 space-y-1 px-3 py-5">
          {sidebarItems.map((item, index) => {
            const Icon = item.icon;
            const active =
              (item.action === 'navigate' && item.id === activeSection) ||
              (item.action === 'daily-equation' && isDailyEquationSelected);
            const isDashboardItem = item.action === 'navigate' && item.id === 'dashboard';
            const isActive = active && !(isDashboardItem && isDailyEquationSelected);
            return (
              <button
                key={`${item.label}-${index}`}
                type="button"
                onClick={() => handleSidebarItemClick(item)}
                title={collapsed ? item.label : undefined}
                className={`group flex w-full items-center gap-3 rounded-xl px-3 text-xs font-semibold transition ${
                  item.id === 'question-deck'
                    ? 'min-h-14'
                    : 'h-11'
                } ${
                  isActive
                    ? 'bg-violet-500/15 text-white shadow-[inset_3px_0_0_#9747FF]'
                    : 'text-[#A99ABF] hover:bg-white/[0.04] hover:text-white'
                }`}
              >
                <Icon className={`h-4 w-4 shrink-0 ${isActive ? 'text-violet-400' : 'group-hover:text-cyan-400'}`} />
                {!collapsed && <span>{item.label}</span>}
              </button>
            );
          })}
        </nav>

        <button
          type="button"
          onClick={() => setCollapsed((value) => !value)}
          className="m-3 h-10 rounded-xl border border-white/[0.07] text-xs text-[#A99ABF] hover:text-white"
        >
          {collapsed ? 'Expand' : 'Collapse sidebar'}
        </button>
      </aside>

      <header
        className="fixed left-0 right-0 top-0 z-30 h-16 border-b border-white/[0.07] bg-[#08080D]/95 backdrop-blur-xl lg:left-[var(--student-sidebar-width,232px)]"
      >
        <div className="flex h-full items-center justify-between px-4 sm:px-6">
          <button
            type="button"
            onClick={() => onNavigate('dashboard')}
            className="flex items-center gap-2 lg:hidden"
          >
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-violet-500 font-black text-white">PA</span>
            <span className="font-display text-sm font-black text-white">PHYSICS ARENA</span>
          </button>
          <div className="hidden lg:block">
            <div className="text-[10px] text-[#A99ABF]">PHYSICS ARENA <span className="px-1 text-cyan-400">/</span> {pageTitle}</div>
            <div className="text-sm font-bold text-white">{pageTitle}</div>
          </div>
          <form onSubmit={handleSearch} role="search" className="ml-auto mr-3 hidden min-w-48 max-w-xs flex-1 xl:flex">
            <label htmlFor="arena-navigation-search" className="sr-only">Search Physics Arena sections</label>
            <input
              id="arena-navigation-search"
              type="search"
              list="arena-navigation-options"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Search quizzes, formulas..."
              className="h-9 w-full rounded-xl border border-white/10 bg-white/[0.04] px-3 text-xs text-white placeholder:text-slate-500 focus:border-cyan-400/60 focus:outline-none"
            />
            <datalist id="arena-navigation-options">
              <option value="Quiz Battle" />
              <option value="Problem Solver" />
              <option value="Formula Book" />
              <option value="Leaderboard" />
              <option value="My Progress" />
              <option value="Dashboard" />
            </datalist>
          </form>
          <div className="ml-auto flex items-center gap-2">
            <PWAInstallButton />
            <button type="button" onClick={onToggleTheme} className="grid h-9 w-9 place-items-center rounded-xl border border-white/[0.07] bg-[#171421] text-[#A99ABF] hover:text-cyan-300" aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}>
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
            <div className="relative">
              <button
                type="button"
                onClick={() => setNotificationsOpen((open) => !open)}
                className="relative grid h-9 w-9 place-items-center rounded-xl border border-white/[0.07] bg-[#171421] text-[#A99ABF] hover:text-white"
                aria-label={`Notifications${unreadCount ? `, ${unreadCount} unread` : ''}`}
                aria-expanded={notificationsOpen}
                aria-controls="arena-notifications"
              >
                <Bell className="h-4 w-4" />
                {unreadCount > 0 && <span className="absolute -right-1 -top-1 grid min-h-4 min-w-4 place-items-center rounded-full bg-cyan-400 px-1 text-[9px] font-black text-[#10172A]">{unreadCount}</span>}
              </button>
              {notificationsOpen && (
                <section id="arena-notifications" aria-label="Notifications" className="absolute right-0 top-12 z-50 w-[min(90vw,360px)] rounded-2xl border border-white/10 bg-[#10172A] p-4 text-white shadow-2xl">
                  <div className="mb-3 flex items-center justify-between gap-3">
                    <div>
                      <h2 className="text-sm font-bold">Announcements</h2>
                      <p className="mt-0.5 text-[10px] text-slate-400">{unreadCount} unread</p>
                    </div>
                    {unreadCount > 0 && <button type="button" onClick={markAnnouncementsRead} className="text-[10px] font-semibold text-cyan-300 hover:text-white">Mark all read</button>}
                  </div>
                  {announcements.length > 0 ? (
                    <ul className="max-h-80 space-y-2 overflow-y-auto">
                      {announcements.map((announcement) => {
                        const isRead = readAnnouncementIds.includes(announcement.id);
                        return (
                          <li key={announcement.id} className={`rounded-xl border p-3 ${isRead ? 'border-white/[0.06] bg-white/[0.02]' : 'border-cyan-400/20 bg-cyan-400/[0.05]'}`}>
                            <div className="flex items-start justify-between gap-2">
                              <h3 className="text-xs font-bold">{announcement.title}</h3>
                              {!isRead && <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-cyan-400" aria-label="Unread" />}
                            </div>
                            <p className="mt-1.5 text-[11px] leading-relaxed text-slate-300">{announcement.body}</p>
                            <p className="mt-2 text-[9px] text-slate-500">{announcement.targetYearName} · {announcement.createdAt.slice(0, 10)}{announcement.priority === 'important' ? ' · Important' : ''}</p>
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <p className="rounded-xl border border-dashed border-white/10 px-3 py-6 text-center text-xs text-slate-400">No announcements right now.</p>
                  )}
                </section>
              )}
            </div>
            <button type="button" onClick={() => onNavigate('reports')} className="grid h-9 w-9 place-items-center rounded-full border border-violet-400/40 bg-violet-500/15 text-violet-300" aria-label="Student profile">
              <UserRound className="h-4 w-4" />
            </button>
            <span className="hidden max-w-28 truncate text-xs font-semibold text-white 2xl:block">{user.name}</span>
            <button type="button" onClick={onSignOut} className="hidden sm:block rounded-lg px-3 py-2 text-xs font-semibold text-[#A99ABF] hover:text-white">
              Sign out
            </button>
          </div>
        </div>
      </header>

      <nav aria-label="Mobile navigation" className="fixed bottom-0 left-0 right-0 z-50 flex gap-1 overflow-x-auto border-t border-white/[0.08] bg-[#0D0B13]/95 px-2 py-2 backdrop-blur-xl lg:hidden">
        {mobileItems.map((item, index) => {
          const Icon = item.icon;
          const active =
            (item.action === 'navigate' && item.id === activeSection) ||
            (item.action === 'daily-equation' && isDailyEquationSelected);
          const isDashboardItem = item.action === 'navigate' && item.id === 'dashboard';
          const isActive = active && !(isDashboardItem && isDailyEquationSelected);
          return (
            <button
              key={`${item.label}-mobile-${index}`}
              type="button"
              onClick={() => handleSidebarItemClick(item)}
              className={`flex min-h-12 min-w-[60px] shrink-0 flex-col items-center justify-center gap-1 px-1 text-[9px] ${isActive ? 'text-violet-400' : 'text-[#A99ABF]'}`}
            >
              <Icon className="h-4 w-4" />
              {item.label === 'Daily Equation Challenge'
                ? 'Daily Equation'
                : item.label === '2 & 5-Mark Question Deck'
                ? 'Question Deck'
                : item.label}
            </button>
          );
        })}
      </nav>
    </>
  );
}
