import {
  calculateTimedChallengeScore,
  evaluateChallengeAnswer,
  getTimedAnswerPoints,
  shuffleArray,
} from './physicsRules';
import type {
  AcademicYear,
  ChallengeAnswerReview,
  ChallengeCategory,
  ChallengeConfig,
  ChallengeQuestionClient,
  ChallengeResultSummary,
  ChallengeSessionStartResponse,
  PhysicsUnit,
  StudyMaterial,
} from './types';

export interface OfflinePackQuestion extends ChallengeQuestionClient {
  academicYearId: number;
  unitId: number;
  correctAnswer: string;
  numericalTolerance: number;
  explanation: string;
  stepByStep?: string[];
  pairsSolution?: Record<string, string>;
}

export interface OfflineLearningPack {
  downloadedAt: string;
  userCode: string;
  years: AcademicYear[];
  units: PhysicsUnit[];
  questions: OfflinePackQuestion[];
  studyMaterials?: StudyMaterial[];
}

export interface OfflineChallengeOutboxItem {
  clientSubmissionId: string;
  academicYearId: number;
  unitId: number | null;
  category: ChallengeCategory;
  difficulty: string;
  timerSeconds: number;
  timeTakenSeconds: number;
  completedAt: string;
  summaryPoints: number;
  summaryMarks: number;
  summaryMaxMarks: number;
  answers: Array<{
    questionId: number;
    selectedAnswer: string;
    selectedUnit?: string;
    timeSpentSeconds: number;
  }>;
}

const PACK_KEY_PREFIX = 'physics_arena_offline_pack_';
const OUTBOX_KEY_PREFIX = 'physics_arena_offline_outbox_';

export function buildOfflineChallengeSession(
  pack: OfflineLearningPack,
  config: ChallengeConfig
): ChallengeSessionStartResponse {
  let pool = pack.questions.filter(
    (q) =>
      q.category === config.category &&
      (config.challengeMode !== 'formula' || q.subtype?.startsWith('Formula Challenge')) &&
      q.academicYearId === config.academicYearId &&
      (config.unitId === 'all' || q.unitId === config.unitId)
  );

  if (config.difficulty !== 'mixed') {
    const exactDiff = pool.filter((q) => q.difficulty === config.difficulty);
    if (exactDiff.length > 0) {
      pool = exactDiff;
    }
  }

  // Fallback across academic years for the selected category if unit/year pool is smaller
  if (pool.length === 0) {
    pool = pack.questions.filter(
      (q) =>
        q.category === config.category &&
        (config.challengeMode !== 'formula' || q.subtype?.startsWith('Formula Challenge'))
    );
  }

  const selected = shuffleArray(pool).slice(0, config.questionCount);
  const yearName =
    pack.years.find((y) => y.id === config.academicYearId)?.name ?? 'Offline Practice';
  const unitName =
    config.unitId === 'all'
      ? 'All Units (Offline)'
      : pack.units.find((u) => u.id === config.unitId)?.name ?? 'Offline Unit';

  return {
    sessionId: -Date.now(),
    category: config.category,
    challengeMode: config.challengeMode,
    academicYearName: yearName,
    unitName,
    difficulty: config.difficulty,
    questionCount: selected.length,
    timerSeconds: config.timerSeconds,
    startedAt: new Date().toISOString(),
    questions: selected.map((q) => ({
      id: q.id,
      category: q.category,
      difficulty: q.difficulty,
      subtype: q.subtype,
      prompt: q.prompt,
      formulaLatex: q.formulaLatex,
      givenValues: q.givenValues,
      requiredQuantity: q.requiredQuantity,
      expectedUnit: q.expectedUnit,
      options: q.category === 'true_false' ? ['True', 'False'] : shuffleArray(q.options),
      pairs: q.pairs
        ? { leftItems: q.pairs.leftItems, rightItems: shuffleArray(q.pairs.rightItems) }
        : undefined,
      imageUrl: q.imageUrl,
    })),
    isOffline: true,
    academicYearId: config.academicYearId,
    unitId: config.unitId === 'all' ? null : config.unitId,
  };
}

export function gradeOfflineChallenge(params: {
  session: ChallengeSessionStartResponse;
  pack: OfflineLearningPack;
  answers: Array<{
    questionId: number;
    selectedAnswer: string;
    selectedUnit?: string;
    timeSpentSeconds: number;
  }>;
  clientSubmissionId: string;
}): { result: ChallengeResultSummary; outboxItem: OfflineChallengeOutboxItem } {
  const qById = new Map(params.pack.questions.map((q) => [q.id, q]));
  const answerMap = new Map(params.answers.map((a) => [a.questionId, a]));

  const statuses: Array<'correct' | 'wrong' | 'unanswered'> = [];
  const reviewItems: ChallengeAnswerReview[] = [];
  let totalTime = 0;

  for (const qClient of params.session.questions) {
    const q = qById.get(qClient.id);
    if (!q) continue;
    const submitted = answerMap.get(q.id);
    const selectedRaw = (submitted?.selectedAnswer ?? '').trim();
    const spent = Math.max(0, Math.min(params.session.timerSeconds, submitted?.timeSpentSeconds ?? 0));
    totalTime += spent;

    const status = evaluateChallengeAnswer({
      category: q.category,
      submittedAnswer: selectedRaw,
      submittedUnit: submitted?.selectedUnit,
      correctAnswer: q.correctAnswer,
      expectedUnit: q.expectedUnit,
      numericalTolerance: q.numericalTolerance,
    });

    statuses.push(status);
    reviewItems.push({
      questionId: q.id,
      prompt: q.prompt,
      category: q.category,
      selectedAnswer:
        q.category === 'numerical_challenge' && selectedRaw && submitted?.selectedUnit
          ? `${selectedRaw} ${submitted.selectedUnit}`
          : selectedRaw || 'Not Answered',
      correctAnswer:
        q.category === 'numerical_challenge' && q.expectedUnit
          ? `${q.correctAnswer} ${q.expectedUnit}`
          : q.correctAnswer,
      answerStatus: status,
      pointsEarned: getTimedAnswerPoints(status, spent, params.session.timerSeconds),
      formulaLatex: q.formulaLatex,
      explanation: q.explanation,
      stepByStep: q.stepByStep ?? [],
    });
  }

  const scoreEval = calculateTimedChallengeScore(
    statuses,
    reviewItems.map((item) => params.answers.find((answer) => answer.questionId === item.questionId)?.timeSpentSeconds ?? params.session.timerSeconds),
    params.session.timerSeconds
  );

  const result: ChallengeResultSummary = {
    sessionId: params.session.sessionId,
    category: params.session.category,
    academicYearName: params.session.academicYearName,
    unitName: params.session.unitName,
    difficulty: params.session.difficulty,
    questionCount: reviewItems.length,
    correctCount: scoreEval.correctCount,
    wrongCount: scoreEval.wrongCount,
    unansweredCount: scoreEval.unansweredCount,
    academicMarks: scoreEval.academicMarks,
    maxAcademicMarks: scoreEval.maxAcademicMarks,
    pointsAwarded: scoreEval.gamificationPoints,
    dailyBonusPoints: 0,
    accuracyPct: scoreEval.accuracyPct,
    timeTakenSeconds: Math.max(1, totalTime),
    newlyUnlockedAchievements: [],
    answers: reviewItems,
    syncStatus: 'pending_sync',
    clientSubmissionId: params.clientSubmissionId,
  };

  const outboxItem: OfflineChallengeOutboxItem = {
    clientSubmissionId: params.clientSubmissionId,
    academicYearId: params.session.academicYearId ?? params.pack.years[0]?.id ?? 1,
    unitId: params.session.unitId ?? null,
    category: params.session.category,
    difficulty: params.session.difficulty,
    timerSeconds: params.session.timerSeconds,
    timeTakenSeconds: Math.max(1, totalTime),
    completedAt: new Date().toISOString(),
    summaryPoints: scoreEval.gamificationPoints,
    summaryMarks: scoreEval.academicMarks,
    summaryMaxMarks: scoreEval.maxAcademicMarks,
    answers: params.answers.map((a) => ({
      questionId: a.questionId,
      selectedAnswer: a.selectedAnswer,
      selectedUnit: a.selectedUnit,
      timeSpentSeconds: a.timeSpentSeconds,
    })),
  };

  return { result, outboxItem };
}

export function enqueueOutboxUnique(
  current: OfflineChallengeOutboxItem[],
  item: OfflineChallengeOutboxItem
): OfflineChallengeOutboxItem[] {
  if (current.some((x) => x.clientSubmissionId === item.clientSubmissionId)) {
    return current;
  }
  return [...current, item];
}

export function saveOfflinePack(userCode: string, pack: OfflineLearningPack): void {
  try {
    localStorage.setItem(`${PACK_KEY_PREFIX}${userCode.toUpperCase()}`, JSON.stringify(pack));
  } catch {
    // ignore storage quota errors
  }
}

export function loadOfflinePack(userCode: string): OfflineLearningPack | null {
  try {
    const raw = localStorage.getItem(`${PACK_KEY_PREFIX}${userCode.toUpperCase()}`);
    return raw ? (JSON.parse(raw) as OfflineLearningPack) : null;
  } catch {
    return null;
  }
}

export function loadOfflineOutbox(userCode: string): OfflineChallengeOutboxItem[] {
  try {
    const raw = localStorage.getItem(`${OUTBOX_KEY_PREFIX}${userCode.toUpperCase()}`);
    return raw ? (JSON.parse(raw) as OfflineChallengeOutboxItem[]) : [];
  } catch {
    return [];
  }
}

export function saveOfflineOutbox(
  userCode: string,
  items: OfflineChallengeOutboxItem[]
): void {
  try {
    localStorage.setItem(`${OUTBOX_KEY_PREFIX}${userCode.toUpperCase()}`, JSON.stringify(items));
  } catch {
    // ignore storage quota errors
  }
}
