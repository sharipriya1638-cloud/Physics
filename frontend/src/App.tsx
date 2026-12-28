import { useCallback, useEffect, useState } from 'react';
import { apiRequest, setAuthToken, sharedApiClient } from './api/client';
import { AdminPortal } from './components/AdminPortal';
import { AchievementsView } from './components/AchievementsView';
import { ChallengeArena } from './components/ChallengeArena';
import { ChallengeConfigurator } from './components/ChallengeConfigurator';
import { ChallengeResults } from './components/ChallengeResults';
import { FacultyPortal } from './components/FacultyPortal';
import { GameFeedbackOverlay, GameFeedbackSettings, unlockGameAudio } from './components/GameEffects';
import { LeaderboardView } from './components/LeaderboardView';
import { LoginView } from './components/LoginView';
import { OfflineIndicator } from './components/PWAInstallButton';
import { PhysicsSimulations } from './components/PhysicsSimulations';
import { QuestionDeck } from './components/QuestionDeck';
import { ReportsPortal } from './components/ReportsPortal';
import { StudentDashboard } from './components/StudentDashboard';
import { TopNav, type AppSection } from './components/TopNav';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import {
  buildOfflineChallengeSession,
  enqueueOutboxUnique,
  gradeOfflineChallenge,
  loadOfflineOutbox,
  loadOfflinePack,
  saveOfflineOutbox,
  saveOfflinePack,
  type OfflineChallengeOutboxItem,
  type OfflineLearningPack,
} from './shared/offlineSync';
import {
  CHALLENGE_CATEGORY_LABELS,
  evaluateChallengeAnswer,
  getTimedAnswerPoints,
} from './shared/physicsRules';
import type {
  AcademicYear,
  AuthUser,
  ChallengeAnswerFeedback,
  ChallengeCategory,
  ChallengeConfig,
  ChallengeMode,
  ChallengeResultSummary,
  ChallengeSessionStartResponse,
  PhysicsUnit,
  StudentDashboardData,
} from './shared/types';

export default function App() {
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    try {
      const saved = localStorage.getItem('physics_arena_theme');
      return saved === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem('physics_arena_theme', theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  const toggleTheme = () => setTheme((t) => (t === 'dark' ? 'light' : 'dark'));

  const [user, setUser] = useState<AuthUser | null>(null);
  const [section, setSection] = useState<AppSection>('dashboard');
  const [years, setYears] = useState<AcademicYear[]>([]);
  const [units, setUnits] = useState<PhysicsUnit[]>([]);
  const [challengeSettings, setChallengeSettings] = useState<{
    allowedCounts: number[];
    minTimerSeconds: number;
    maxTimerSeconds: number;
    defaultTimerSeconds: number;
  }>();

  const [dashboardData, setDashboardData] = useState<StudentDashboardData | null>(null);
  const [dashboardError, setDashboardError] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<ChallengeCategory>('physics_quiz');
  const [selectedCategoryTitle, setSelectedCategoryTitle] = useState(
    CHALLENGE_CATEGORY_LABELS.physics_quiz
  );
  const [selectedChallengeMode, setSelectedChallengeMode] = useState<ChallengeMode>();

  const [activeSession, setActiveSession] = useState<ChallengeSessionStartResponse | null>(null);
  const [challengeResult, setChallengeResult] = useState<ChallengeResultSummary | null>(null);
  const [challengeBusy, setChallengeBusy] = useState(false);
  const [challengeError, setChallengeError] = useState('');

  const selectChallengeCategory = (category: ChallengeCategory, title?: string) => {
    setSelectedCategory(category);
    setSelectedCategoryTitle(title ?? CHALLENGE_CATEGORY_LABELS[category]);
    setSelectedChallengeMode(title === 'Formula Challenge' ? 'formula' : undefined);
    setChallengeError('');
    setActiveSession(null);
    setChallengeResult(null);
    setSection('configure');
  };

  const isOnline = useOnlineStatus();
  const [offlinePack, setOfflinePack] = useState<OfflineLearningPack | null>(null);
  const [offlineOutbox, setOfflineOutbox] = useState<OfflineChallengeOutboxItem[]>([]);
  const [offlineBusy, setOfflineBusy] = useState(false);

  const loadAcademicsAndDashboard = useCallback(async (authUser: AuthUser) => {
    setDashboardError('');
    try {
      const acad = await apiRequest<{
        years: AcademicYear[];
        units: PhysicsUnit[];
        settings: {
          allowedCounts: number[];
          minTimerSeconds: number;
          maxTimerSeconds: number;
          defaultTimerSeconds: number;
        };
      }>('/api/academics/overview');
      setYears(acad.years);
      setUnits(acad.units);
      setChallengeSettings(acad.settings);

      if (authUser.role === 'student') {
        const dash = await apiRequest<StudentDashboardData>('/api/student/dashboard');
        setDashboardData(dash);
      }
    } catch (error) {
      setDashboardError(error instanceof Error ? error.message : 'Unable to load the student dashboard.');
    }
  }, []);

  const handleSyncOfflineOutbox = useCallback(async () => {
    if (!user || !isOnline) return;
    const queued = loadOfflineOutbox(user.userCode);
    if (queued.length === 0) return;

    setOfflineBusy(true);
    try {
      const res = await sharedApiClient.syncOfflineChallenges(queued);
      const doneIds = new Set([
        ...res.synced.map((s) => s.clientSubmissionId),
        ...res.skippedDuplicates,
      ]);
      const remaining = queued.filter((q) => !doneIds.has(q.clientSubmissionId));
      saveOfflineOutbox(user.userCode, remaining);
      setOfflineOutbox(remaining);
      if (user.role === 'student') {
        const dash = await apiRequest<StudentDashboardData>('/api/student/dashboard');
        setDashboardData(dash);
      }
    } catch {
      // keep queued items for next reconnect attempt
    } finally {
      setOfflineBusy(false);
    }
  }, [user, isOnline]);

  useEffect(() => {
    if (user && isOnline && offlineOutbox.length > 0) {
      void handleSyncOfflineOutbox();
    }
  }, [user, isOnline, offlineOutbox.length, handleSyncOfflineOutbox]);

  useEffect(() => {
    const unlock = () => {
      void unlockGameAudio();
    };
    document.addEventListener('pointerdown', unlock, { once: true });
    document.addEventListener('keydown', unlock, { once: true });
    return () => {
      document.removeEventListener('pointerdown', unlock);
      document.removeEventListener('keydown', unlock);
    };
  }, []);

  const handleDownloadOfflinePack = async () => {
    if (!user || !isOnline) return;
    setOfflineBusy(true);
    try {
      const pack = await sharedApiClient.downloadOfflinePack();
      saveOfflinePack(user.userCode, pack);
      setOfflinePack(pack);
    } finally {
      setOfflineBusy(false);
    }
  };

  const handleAuthenticated = async (authUser: AuthUser) => {
    setUser(authUser);
    const savedPack = loadOfflinePack(authUser.userCode);
    const savedOutbox = loadOfflineOutbox(authUser.userCode);
    setOfflinePack(savedPack);
    setOfflineOutbox(savedOutbox);

    const defaultSection: AppSection =
      authUser.role === 'admin'
        ? 'admin'
        : authUser.role === 'faculty'
        ? 'faculty'
        : 'dashboard';
    setSection(defaultSection);
    setActiveSession(null);
    setChallengeResult(null);
    await loadAcademicsAndDashboard(authUser);
  };

  const handleSignOut = () => {
    setAuthToken(null);
    setUser(null);
    setDashboardData(null);
    setActiveSession(null);
    setChallengeResult(null);
    setOfflinePack(null);
    setOfflineOutbox([]);
  };

  const startConfiguredChallenge = async (config: ChallengeConfig) => {
    setChallengeError('');
    setChallengeBusy(true);
    try {
      if (!isOnline) {
        if (!offlinePack || offlinePack.questions.length === 0) {
          throw new Error('Offline mode requires downloading an Offline Pack while connected.');
        }
        const offlineSession = buildOfflineChallengeSession(offlinePack, config);
        if (offlineSession.questions.length === 0) {
          throw new Error('No cached offline practice questions available for this category.');
        }
        setChallengeResult(null);
        setActiveSession(offlineSession);
        return;
      }

      const session = await apiRequest<ChallengeSessionStartResponse>('/api/challenges/start', {
        method: 'POST',
        body: JSON.stringify(config),
      });
      setChallengeResult(null);
      setActiveSession(session);
    } catch (err) {
      if (offlinePack && offlinePack.questions.length > 0 && !navigator.onLine) {
        const offlineSession = buildOfflineChallengeSession(offlinePack, config);
        if (offlineSession.questions.length > 0) {
          setChallengeResult(null);
          setActiveSession(offlineSession);
          return;
        }
      }
      setChallengeError(err instanceof Error ? err.message : 'Unable to start challenge');
    } finally {
      setChallengeBusy(false);
    }
  };

  const startDailyChallenge = async (
    dailyType: 'question' | 'equation' | 'numerical' | 'five_quiz'
  ) => {
    setChallengeError('');
    setChallengeBusy(true);
    try {
      const session = await apiRequest<ChallengeSessionStartResponse>(
        '/api/challenges/start-daily',
        {
          method: 'POST',
          body: JSON.stringify({ dailyType }),
        }
      );
      setChallengeResult(null);
      setActiveSession({ ...session, dailyType });
    } catch (err) {
      setChallengeError(err instanceof Error ? err.message : 'Daily challenge unavailable');
    } finally {
      setChallengeBusy(false);
    }
  };

  const handlePreviewChallengeAnswer = async (answer: {
    questionId: number;
    selectedAnswer: string;
    selectedUnit?: string;
    timeSpentSeconds?: number;
  }): Promise<ChallengeAnswerFeedback> => {
    if (!activeSession) throw new Error('Challenge session is no longer active.');

    if (activeSession.isOffline) {
      const question = offlinePack?.questions.find((item) => item.id === answer.questionId);
      if (!question) throw new Error('This question is not available in the offline pack.');
      const answerStatus = evaluateChallengeAnswer({
        category: question.category,
        submittedAnswer: answer.selectedAnswer,
        submittedUnit: answer.selectedUnit,
        correctAnswer: question.correctAnswer,
        expectedUnit: question.expectedUnit,
        numericalTolerance: question.numericalTolerance,
      });
      if (answerStatus === 'unanswered') {
        throw new Error('Enter an answer before checking it.');
      }
      return {
        questionId: question.id,
        category: question.category,
        answerStatus,
        correctAnswer:
          question.category === 'numerical_challenge' && question.expectedUnit
            ? `${question.correctAnswer} ${question.expectedUnit}`
            : question.correctAnswer,
        explanation: question.explanation,
        pointsEarned: getTimedAnswerPoints(
          answerStatus,
          answer.timeSpentSeconds ?? activeSession.timerSeconds,
          activeSession.timerSeconds
        ),
        formulaLatex: question.formulaLatex,
      };
    }

    return apiRequest<ChallengeAnswerFeedback>(
      `/api/challenges/${activeSession.sessionId}/answer-preview`,
      {
        method: 'POST',
        body: JSON.stringify(answer),
      }
    );
  };

  const handlePurchaseNumericalHint = async (questionId: number) => {
    if (!activeSession) throw new Error('Challenge session is no longer active.');
    if (activeSession.isOffline || !isOnline) {
      throw new Error('Connect to the internet to spend coins on a Numerical Challenge hint.');
    }

    const purchase = await apiRequest<{ coinsBalance: number; alreadyPurchased: boolean }>(
      `/api/challenges/${activeSession.sessionId}/hint`,
      {
        method: 'POST',
        body: JSON.stringify({ questionId }),
      }
    );
    setDashboardData((previous) =>
      previous
        ? { ...previous, profile: { ...previous.profile, coins: purchase.coinsBalance } }
        : previous
    );
  };

  const handleSubmitChallenge = async (
    answers: Array<{
      questionId: number;
      selectedAnswer: string;
      selectedUnit?: string;
      timeSpentSeconds: number;
    }>
  ) => {
    if (!activeSession || !user) return;
    setChallengeBusy(true);
    try {
      if (activeSession.isOffline && offlinePack) {
        const clientSubId = `offline-${user.userCode}-${Date.now()}-${Math.random()
          .toString(36)
          .slice(2, 8)}`;
        const { result, outboxItem } = gradeOfflineChallenge({
          session: activeSession,
          pack: offlinePack,
          answers,
          clientSubmissionId: clientSubId,
        });
        const nextOutbox = enqueueOutboxUnique(loadOfflineOutbox(user.userCode), outboxItem);
        saveOfflineOutbox(user.userCode, nextOutbox);
        setOfflineOutbox(nextOutbox);
        setActiveSession(null);
        setChallengeResult(result);
        return;
      }

      const res = await apiRequest<ChallengeResultSummary>(
        `/api/challenges/${activeSession.sessionId}/submit`,
        {
          method: 'POST',
          body: JSON.stringify({ answers }),
        }
      );
      setActiveSession(null);
      setChallengeResult(res);
      if (user?.role === 'student') {
        const dash = await apiRequest<StudentDashboardData>('/api/student/dashboard');
        setDashboardData(dash);
      }
    } catch (err) {
      setChallengeError(err instanceof Error ? err.message : 'Failed to submit answers');
    } finally {
      setChallengeBusy(false);
    }
  };

  if (!user) {
    return (
      <LoginView
        theme={theme}
        onAuthenticated={handleAuthenticated}
      />
    );
  }

  const dashboardDataFallback = dashboardError ? (
    <div className="mx-auto max-w-7xl px-6 py-12">
      <div role="alert" className="rounded-2xl border border-red-500/30 bg-red-500/[0.08] p-6 text-sm text-red-300">
        <div className="font-black">Dashboard unavailable</div>
        <p className="mt-2 text-red-200/70">{dashboardError}</p>
        <button type="button" onClick={() => void loadAcademicsAndDashboard(user)} className="mt-4 rounded-lg bg-violet-600 px-4 py-2 text-xs font-bold text-white">
          Retry
        </button>
      </div>
    </div>
  ) : (
    <div className="mx-auto max-w-7xl px-6 py-12">
      <div className="space-y-4" aria-label="Loading student dashboard">
        <div className="h-36 animate-pulse rounded-[24px] bg-white/[0.04]" />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[0, 1, 2, 3].map((item) => <div key={item} className="h-24 animate-pulse rounded-[20px] bg-white/[0.04]" />)}
        </div>
      </div>
    </div>
  );

  return (
    <div className={`${theme === 'dark' ? 'dark' : 'theme-light'} min-h-screen scientific-grid bg-[#09090F] text-slate-100 flex flex-col`}>
      <TopNav
        user={user}
        activeSection={section}
        selectedCategoryTitle={selectedCategoryTitle}
        isDailyEquationActive={section === 'dashboard' && activeSession?.dailyType === 'equation'}
        theme={theme}
        onToggleTheme={toggleTheme}
        announcements={dashboardData?.announcements}
        onNavigate={(next) => {
          setActiveSession(null);
          setChallengeResult(null);
          setSection(next);
        }}
        onStartDaily={startDailyChallenge}
        onSelectCategory={(category) => selectChallengeCategory(category)}
        onSignOut={handleSignOut}
      />

      <main
        key={activeSession ? 'challenge' : challengeResult ? 'results' : section}
        className={`arena-page-enter flex-1 ${user.role === 'student' ? 'pt-16 lg:pl-[var(--student-sidebar-width,232px)]' : ''}`}
      >
        {activeSession ? (
          <ChallengeArena
            session={activeSession}
            challengeMode={
              selectedChallengeMode ??
              (selectedCategoryTitle === 'Formula Challenge' ? 'formula' : undefined)
            }
            onPurchaseNumericalHint={handlePurchaseNumericalHint}
            submitting={challengeBusy}
            onCheckAnswer={handlePreviewChallengeAnswer}
            onSubmit={handleSubmitChallenge}
            onExit={() => setActiveSession(null)}
          />
        ) : challengeResult ? (
          <ChallengeResults
            result={challengeResult}
            onBackToDashboard={() => {
              setChallengeResult(null);
              setSection('dashboard');
            }}
            onPlayAgain={() => {
              setChallengeResult(null);
              setSection('configure');
            }}
          />
        ) : section === 'dashboard' && user.role === 'student' ? (
          dashboardData ? (
            <StudentDashboard
              data={dashboardData}
              years={years}
              units={units}
              theme={theme}
              onToggleTheme={toggleTheme}
              onSelectCategory={selectChallengeCategory}
              onStartDaily={startDailyChallenge}
              onNavigate={setSection}
              offlinePack={offlinePack}
              pendingSyncCount={offlineOutbox.length}
              offlineBusy={offlineBusy}
              isOnline={isOnline}
              onDownloadOfflinePack={handleDownloadOfflinePack}
              onSyncOfflineNow={handleSyncOfflineOutbox}
            />
          ) : (
            dashboardDataFallback
          )
        ) : section === 'configure' ? (
          <ChallengeConfigurator
            initialCategory={selectedCategory}
            challengeMode={selectedChallengeMode}
            defaultYearId={user.academicYearId ?? years[0]?.id ?? 1}
            years={years}
            units={units}
            permittedSettings={challengeSettings}
            loading={challengeBusy}
            error={challengeError}
            onBack={() => setSection(user.role === 'student' ? 'dashboard' : user.role)}
            onStart={startConfiguredChallenge}
          />
        ) : section === 'sound-settings' && user.role === 'student' ? (
          <section className="mx-auto max-w-3xl px-4 py-8 sm:px-6 lg:px-8" aria-labelledby="sound-settings-heading">
            <h1 id="sound-settings-heading" className="mb-5 font-display text-2xl font-black text-white">Sound settings</h1>
            <GameFeedbackSettings />
          </section>
        ) : section === 'question-deck' && user.role === 'student' ? (
          dashboardData ? <QuestionDeck questions={dashboardData.railQuestions} /> : dashboardDataFallback
        ) : section === 'achievements' && user.role === 'student' ? (
          dashboardData ? <AchievementsView achievements={dashboardData.achievements} /> : dashboardDataFallback
        ) : section === 'simulations' ? (
          <PhysicsSimulations
            onLaunchRelatedChallenge={(cat) => selectChallengeCategory(cat)}
          />
        ) : section === 'leaderboards' ? (
          <LeaderboardView years={years} units={units} />
        ) : section === 'reports' ? (
          <ReportsPortal user={user} years={years} units={units} />
        ) : section === 'faculty' && (user.role === 'faculty' || user.role === 'admin') ? (
          <FacultyPortal
            user={user}
            years={years}
            units={units}
            theme={theme}
            onToggleTheme={toggleTheme}
            onRefreshAcademics={() => loadAcademicsAndDashboard(user)}
          />
        ) : section === 'admin' && user.role === 'admin' ? (
          <AdminPortal
            user={user}
            years={years}
            units={units}
            theme={theme}
            onToggleTheme={toggleTheme}
            onRefreshAcademics={() => loadAcademicsAndDashboard(user)}
          />
        ) : null}
      </main>
      <OfflineIndicator pendingCount={offlineOutbox.length} />
      <GameFeedbackOverlay />
    </div>
  );
}
