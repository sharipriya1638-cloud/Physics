export type UserRole = 'student' | 'faculty' | 'admin';

export type ChallengeCategory =
  | 'physics_quiz'
  | 'equation_challenge'
  | 'numerical_challenge'
  | 'true_false'
  | 'match_formula'
  | 'abbreviation';

export type ChallengeMode = 'formula';

export type Difficulty = 'easy' | 'medium' | 'difficult' | 'mixed';

export type QuestionStatus = 'draft' | 'pending_approval' | 'published';

export interface AuthUser {
  id: number;
  userCode: string;
  name: string;
  email: string;
  role: UserRole;
  mustChangePassword: boolean;
  registerNumber?: string;
  academicYearId?: number;
  academicYearName?: string;
  department?: string;
  designation?: string;
  assignedYearIds?: number[];
  assignedUnitIds?: number[];
}

export interface AcademicYear {
  id: number;
  code: string;
  name: string;
  description: string;
  sortOrder: number;
}

export interface LearningMaterial {
  title: string;
  type: 'notes' | 'formula_sheet' | 'reference';
  summary: string;
  content: string;
}

export interface StudyMaterial {
  id: number;
  academicYearId: number;
  academicYearName?: string;
  unitId: number | null;
  unitName?: string | null;
  semester: string | null;
  topic: string;
  title: string;
  summary: string;
  content: string;
  sourceFilename: string;
  fileType: string;
  status?: 'draft' | 'published';
  createdAt?: string;
  updatedAt?: string;
}

export interface QuestionImportDraft {
  id: number;
  academicYearId: number;
  academicYearName: string;
  unitId: number | null;
  semester: string | null;
  topic: string;
  category: Extract<ChallengeCategory, 'physics_quiz' | 'true_false'>;
  difficulty: Exclude<Difficulty, 'mixed'> | null;
  prompt: string;
  options: string[];
  correctAnswer: string | null;
  explanation: string | null;
  sourceFilename: string;
  status: 'draft' | 'published' | 'rejected';
  unitName: string | null;
}

export interface PhysicsUnit {
  id: number;
  academicYearId: number;
  unitNumber: number;
  name: string;
  description: string;
  syllabus: string;
  learningMaterials: LearningMaterial[];
  isHidden?: boolean;
  questionCount?: number;
  videoCount?: number;
}

export interface FormulaPair {
  id: string;
  left: string;
  right: string;
}

export interface QuestionRecord {
  id: number;
  academicYearId: number;
  unitId: number;
  category: ChallengeCategory;
  difficulty: Exclude<Difficulty, 'mixed'>;
  subtype?: string;
  prompt: string;
  formulaLatex?: string;
  givenValues?: Array<{ symbol: string; label: string; value: string; unit: string }>;
  requiredQuantity?: string;
  correctAnswer: string;
  numericalTolerance?: number;
  expectedUnit?: string;
  options: string[];
  pairs?: FormulaPair[];
  explanation: string;
  stepByStep?: string[];
  imageUrl?: string;
  status: QuestionStatus;
  createdBy?: number;
  createdByName?: string;
  approvedBy?: number;
  createdAt?: string;
  unitName?: string;
  academicYearName?: string;
}

export interface ChallengeConfig {
  category: ChallengeCategory;
  challengeMode?: ChallengeMode;
  academicYearId: number;
  unitId: number | 'all';
  difficulty: Difficulty;
  questionCount: 10 | 15 | 20 | 25 | 50;
  timerSeconds: number;
  isDaily?: boolean;
  dailyType?: 'question' | 'equation' | 'numerical' | 'five_quiz';
}

export interface ChallengeQuestionClient {
  id: number;
  category: ChallengeCategory;
  difficulty: string;
  subtype?: string;
  prompt: string;
  formulaLatex?: string;
  givenValues?: Array<{ symbol: string; label: string; value: string; unit: string }>;
  requiredQuantity?: string;
  expectedUnit?: string;
  options: string[];
  pairs?: { leftItems: string[]; rightItems: string[] };
  imageUrl?: string;
}

export interface ChallengeSessionStartResponse {
  sessionId: number;
  category: ChallengeCategory;
  challengeMode?: ChallengeMode;
  dailyType?: ChallengeConfig['dailyType'];
  academicYearName: string;
  unitName: string;
  difficulty: string;
  questionCount: number;
  timerSeconds: number;
  startedAt: string;
  questions: ChallengeQuestionClient[];
  isOffline?: boolean;
  academicYearId?: number;
  unitId?: number | null;
}

export interface ChallengeAnswerReview {
  questionId: number;
  prompt: string;
  category: ChallengeCategory;
  selectedAnswer: string;
  correctAnswer: string;
  answerStatus: 'correct' | 'wrong' | 'unanswered';
  pointsEarned: number;
  formulaLatex?: string;
  explanation: string;
  stepByStep?: string[];
}

export interface ChallengeAnswerFeedback {
  questionId: number;
  category: ChallengeCategory;
  answerStatus: 'correct' | 'wrong';
  correctAnswer: string;
  explanation: string;
  pointsEarned: number;
  formulaLatex?: string;
}

export interface ChallengeResultSummary {
  sessionId: number;
  category: ChallengeCategory;
  academicYearName: string;
  unitName: string;
  difficulty: string;
  questionCount: number;
  correctCount: number;
  wrongCount: number;
  unansweredCount: number;
  academicMarks: number;
  maxAcademicMarks: number;
  pointsAwarded: number;
  coinsEarned?: number;
  dailyBonusPoints: number;
  accuracyPct: number;
  timeTakenSeconds: number;
  newlyUnlockedAchievements: Array<{ code: string; title: string; description: string }>;
  answers: ChallengeAnswerReview[];
  syncStatus?: 'synced' | 'pending_sync';
  clientSubmissionId?: string;
}

export interface ParsedDocumentQuestion {
  tempId: string;
  prompt: string;
  category: ChallengeCategory;
  difficulty: Exclude<Difficulty, 'mixed'>;
  options: string[];
  correctAnswer: string;
  formulaLatex: string;
  explanation: string;
  expectedUnit?: string;
  numericalTolerance?: number;
  stepByStep?: string[];
  valid: boolean;
  validationNote?: string;
}

export interface StudentDashboardData {
  profile: {
    name: string;
    registerNumber: string;
    userCode: string;
    academicYearId: number;
    academicYearName: string;
    totalPoints: number;
    coins: number;
    todayPoints: number;
    weeklyPoints: number;
    monthlyPoints: number;
    completedChallenges: number;
    accuracyPct: number;
    leaderboardRank: number;
    currentStreak: number;
    longestStreak: number;
  };
  categoryStreaks: Array<{
    category: ChallengeCategory;
    currentStreak: number;
    longestStreak: number;
  }>;
  achievements: Array<{
    id: number;
    code: string;
    title: string;
    description: string;
    iconName: string;
    unlocked: boolean;
    unlockedAt?: string;
  }>;
  daily: {
    kolkataDate: string;
    items: Array<{
      id: number;
      dailyType: 'question' | 'equation' | 'numerical' | 'five_quiz';
      title: string;
      rewardBonus: number;
      completedToday: boolean;
      questionPreview?: string;
      formulaLatex?: string;
    }>;
    equationOfTheDay: {
      title: string;
      formulaLatex: string;
      meaning: string;
      unitName: string;
    };
    animationOfTheDay: {
      simId: string;
      title: string;
      subtitle: string;
      formulaLatex: string;
    };
  };
  recentChallenges: Array<{
    id: number;
    category: ChallengeCategory;
    academicYearName: string;
    unitName: string;
    difficulty: string;
    academicMarks: number;
    maxAcademicMarks: number;
    pointsAwarded: number;
    accuracyPct: number;
    submittedAt: string;
  }>;
  aiRecommendations?: Array<{
    id: number;
    unitId: number;
    unitName: string;
    focus: string;
    reason: string;
    activities: string[];
    difficulty: string;
  }>;
  studyMaterials?: StudyMaterial[];
  weeklyLeaderboard: LeaderboardEntry[];
  monthlyLeaderboard: LeaderboardEntry[];
  videos: Array<{
    id: number;
    title: string;
    description: string;
    durationLabel: string;
    videoUrl: string;
    topicTag: string;
    unitName: string;
    academicYearName: string;
  }>;
  announcements: Array<{
    id: number;
    title: string;
    body: string;
    priority: 'normal' | 'important';
    targetYearName: string;
    createdAt: string;
  }>;
  railQuestions: Array<{
    id: number;
    subtype: '2_mark' | '5_mark';
    prompt: string;
    correctAnswer: string;
    explanation: string;
    unitName: string;
  }>;
}

export interface LeaderboardEntry {
  rank: number;
  userId: number;
  studentName: string;
  academicYearName: string;
  totalPoints: number;
  completedChallenges: number;
  accuracyPct: number;
  isCurrentUser?: boolean;
}

export interface StudentReportRow {
  sessionId: number;
  studentName: string;
  registerNumber: string;
  userCode: string;
  academicYearName: string;
  category: ChallengeCategory;
  unitName: string;
  difficulty: string;
  challengeDate: string;
  startedAt: string;
  submittedAt: string;
  timeTakenSeconds: number;
  questionCount: number;
  correctCount: number;
  wrongCount: number;
  unansweredCount: number;
  academicMarks: number;
  maxAcademicMarks: number;
  pointsAwarded: number;
  accuracyPct: number;
}
