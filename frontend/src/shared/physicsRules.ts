import type { ChallengeCategory, Difficulty, ParsedDocumentQuestion } from './types.ts';

export const ALLOWED_QUESTION_COUNTS = [10, 15, 20, 25, 50] as const;
export const NUMERICAL_CHALLENGE_TIMER_OPTIONS = [15, 30, 45, 60] as const;
export const COINS_PER_CORRECT_ANSWER = 10;
export const NUMERICAL_HINT_COST = 50;

export const CHALLENGE_CATEGORY_LABELS: Record<ChallengeCategory, string> = {
  physics_quiz: 'Physics Quiz',
  equation_challenge: 'Equation Challenge',
  numerical_challenge: 'Numerical Challenge',
  true_false: 'True or False',
  match_formula: 'Match the Formula',
  abbreviation: 'Abbreviation & Full Form',
};

export interface ScoreEvaluation {
  correctCount: number;
  wrongCount: number;
  unansweredCount: number;
  academicMarks: number;
  maxAcademicMarks: number;
  gamificationPoints: number;
  accuracyPct: number;
}


export function getTimedAnswerPoints(
  status: 'correct' | 'wrong' | 'unanswered',
  timeSpentSeconds: number,
  timerSeconds: number = 15,
  baseMaxScore: number = 950,
  finalSecondBonus: number = 50,
  maxScore: number = 1000
): number {
  if (status !== 'correct') return 0;
  const elapsed = Math.max(0, Math.min(timerSeconds, Number(timeSpentSeconds) || 0));
  if (elapsed >= timerSeconds) return 0;
  const remainingSeconds = timerSeconds - elapsed;
  const normalPoints = baseMaxScore * (remainingSeconds / timerSeconds);
  const bonus = remainingSeconds === 1 ? finalSecondBonus : 0;
  return Math.max(0, Math.min(maxScore, Math.round(normalPoints + bonus)));
}

export function calculateTimedChallengeScore(
  statuses: Array<'correct' | 'wrong' | 'unanswered'>,
  timeSpentSeconds: number[],
  timerSeconds: number = 15,
  baseMaxScore: number = 950,
  finalSecondBonus: number = 50,
  maxScore: number = 1000
): ScoreEvaluation {
  let correctCount = 0;
  let wrongCount = 0;
  let unansweredCount = 0;
  let gamificationPoints = 0;

  statuses.forEach((status, index) => {
    if (status === 'correct') correctCount += 1;
    else if (status === 'wrong') wrongCount += 1;
    else unansweredCount += 1;
    gamificationPoints += getTimedAnswerPoints(
      status,
      Number(timeSpentSeconds[index] ?? timerSeconds),
      timerSeconds,
      baseMaxScore,
      finalSecondBonus,
      maxScore
    );
  });

  const total = statuses.length;
  return {
    correctCount,
    wrongCount,
    unansweredCount,
    academicMarks: correctCount,
    maxAcademicMarks: total,
    gamificationPoints,
    accuracyPct: total > 0 ? Math.round((correctCount / total) * 1000) / 10 : 0,
  };
}

export function evaluateChallengeAnswer(params: {
  category: ChallengeCategory;
  submittedAnswer: string;
  submittedUnit?: string;
  correctAnswer: string;
  expectedUnit?: string;
  numericalTolerance?: number;
}): 'correct' | 'wrong' | 'unanswered' {
  const submitted = params.submittedAnswer.trim();
  if (!submitted) return 'unanswered';

  if (params.category === 'numerical_challenge') {
    return evaluateNumericalAnswer({
      submittedValue: submitted,
      submittedUnit: params.submittedUnit,
      expectedValue: params.correctAnswer,
      expectedUnit: params.expectedUnit,
      tolerancePct: params.numericalTolerance,
    })
      ? 'correct'
      : 'wrong';
  }

  if (params.category === 'match_formula') {
    try {
      const submittedPairs = JSON.parse(submitted) as Record<string, string>;
      const correctPairs = JSON.parse(params.correctAnswer) as Record<string, string>;
      const correctKeys = Object.keys(correctPairs);
      return correctKeys.length > 0 &&
        correctKeys.every(
          (key) =>
            (submittedPairs[key] ?? '').trim().toLowerCase() ===
            correctPairs[key].trim().toLowerCase()
        )
        ? 'correct'
        : 'wrong';
    } catch {
      return 'wrong';
    }
  }

  return submitted.toLowerCase() === params.correctAnswer.toLowerCase()
    ? 'correct'
    : 'wrong';
}

export function formatChallengeAnswerForDisplay(
  category: ChallengeCategory,
  answer: string
): string {
  if (category !== 'match_formula') return answer;
  try {
    const pairs = JSON.parse(answer) as unknown;
    if (!pairs || typeof pairs !== 'object' || Array.isArray(pairs)) return answer;
    const entries = Object.entries(pairs as Record<string, unknown>);
    return entries.length > 0
      ? entries.map(([formula, definition]) => `${formula} → ${String(definition)}`).join(' · ')
      : answer;
  } catch {
    return answer;
  }
}

const UNIT_CONVERSIONS: Record<string, { base: string; factor: number }> = {
  // Length -> m
  m: { base: 'm', factor: 1 },
  cm: { base: 'm', factor: 0.01 },
  mm: { base: 'm', factor: 0.001 },
  um: { base: 'm', factor: 1e-6 },
  nm: { base: 'm', factor: 1e-9 },
  km: { base: 'm', factor: 1000 },
  // Mass -> kg
  kg: { base: 'kg', factor: 1 },
  g: { base: 'kg', factor: 0.001 },
  mg: { base: 'kg', factor: 1e-6 },
  // Time -> s
  s: { base: 's', factor: 1 },
  ms: { base: 's', factor: 0.001 },
  us: { base: 's', factor: 1e-6 },
  min: { base: 's', factor: 60 },
  // Velocity -> m/s
  'm/s': { base: 'm/s', factor: 1 },
  'km/h': { base: 'm/s', factor: 1 / 3.6 },
  // Force -> N
  N: { base: 'N', factor: 1 },
  kN: { base: 'N', factor: 1000 },
  // Energy -> J
  J: { base: 'J', factor: 1 },
  kJ: { base: 'J', factor: 1000 },
  MJ: { base: 'J', factor: 1e6 },
  eV: { base: 'J', factor: 1.602176634e-19 },
  MeV: { base: 'J', factor: 1.602176634e-13 },
  // Power -> W
  W: { base: 'W', factor: 1 },
  kW: { base: 'W', factor: 1000 },
  mW: { base: 'W', factor: 0.001 },
  // Electric Potential -> V
  V: { base: 'V', factor: 1 },
  mV: { base: 'V', factor: 0.001 },
  kV: { base: 'V', factor: 1000 },
  // Current -> A
  A: { base: 'A', factor: 1 },
  mA: { base: 'A', factor: 0.001 },
  uA: { base: 'A', factor: 1e-6 },
  // Resistance -> ohm
  ohm: { base: 'ohm', factor: 1 },
  Ω: { base: 'ohm', factor: 1 },
  kΩ: { base: 'ohm', factor: 1000 },
  MΩ: { base: 'ohm', factor: 1e6 },
  // Frequency -> Hz
  Hz: { base: 'Hz', factor: 1 },
  kHz: { base: 'Hz', factor: 1000 },
  MHz: { base: 'Hz', factor: 1e6 },
  // Pressure -> Pa
  Pa: { base: 'Pa', factor: 1 },
  kPa: { base: 'Pa', factor: 1000 },
  // Acceleration -> m/s^2
  'm/s^2': { base: 'm/s^2', factor: 1 },
  'm/s²': { base: 'm/s^2', factor: 1 },
  // Momentum -> kg·m/s
  'kg·m/s': { base: 'kg·m/s', factor: 1 },
  // Magnetic field -> T
  T: { base: 'T', factor: 1 },
  mT: { base: 'T', factor: 0.001 },
  // Capacitance -> F
  F: { base: 'F', factor: 1 },
  uF: { base: 'F', factor: 1e-6 },
  'µF': { base: 'F', factor: 1e-6 },
  // Angle -> deg / rad
  deg: { base: 'deg', factor: 1 },
  '°': { base: 'deg', factor: 1 },
  rad: { base: 'rad', factor: 1 },
  // Dimensionless / ratio
  '%': { base: '%', factor: 1 },
  '': { base: '', factor: 1 },
};

export function parseNumericInput(raw: string): number | null {
  if (!raw || typeof raw !== 'string') return null;
  const cleaned = raw
    .trim()
    .replace(/,/g, '')
    .replace(/×/g, '*')
    .replace(/\s+/g, '');

  if (!cleaned) return null;

  // Support forms like 1.5*10^-3 or 1.5*10**-3
  const sciCaretMatch = cleaned.match(/^([+-]?\d+(?:\.\d+)?)\*10\^(?:\(?([+-]?\d+)\)?)?$/i);
  if (sciCaretMatch) {
    const mantissa = Number(sciCaretMatch[1]);
    const exp = Number(sciCaretMatch[2]);
    if (Number.isFinite(mantissa) && Number.isFinite(exp)) {
      return mantissa * Math.pow(10, exp);
    }
  }

  // Support simple fraction like 3/4
  const fracMatch = cleaned.match(/^([+-]?\d+(?:\.\d+)?)\/([+-]?\d+(?:\.\d+)?)$/);
  if (fracMatch) {
    const num = Number(fracMatch[1]);
    const den = Number(fracMatch[2]);
    if (Number.isFinite(num) && Number.isFinite(den) && den !== 0) {
      return num / den;
    }
  }

  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
}

export function evaluateNumericalAnswer(params: {
  submittedValue: string;
  submittedUnit?: string;
  expectedValue: string;
  expectedUnit?: string;
  tolerancePct?: number;
}): boolean {
  const submittedNum = parseNumericInput(params.submittedValue);
  const expectedNum = parseNumericInput(params.expectedValue);

  if (submittedNum === null || expectedNum === null) {
    return false;
  }

  const subUnit = (params.submittedUnit ?? params.expectedUnit ?? '').trim();
  const expUnit = (params.expectedUnit ?? '').trim();

  let convertedSubmitted = submittedNum;
  let convertedExpected = expectedNum;

  if (subUnit && expUnit && subUnit !== expUnit) {
    const subInfo = UNIT_CONVERSIONS[subUnit];
    const expInfo = UNIT_CONVERSIONS[expUnit];
    if (!subInfo || !expInfo || subInfo.base !== expInfo.base) {
      return false;
    }
    convertedSubmitted = submittedNum * subInfo.factor;
    convertedExpected = expectedNum * expInfo.factor;
  }

  const toleranceFraction = (params.tolerancePct ?? 2) / 100;
  if (convertedExpected === 0) {
    return Math.abs(convertedSubmitted) <= 1e-6;
  }

  const relativeDiff =
    Math.abs(convertedSubmitted - convertedExpected) / Math.abs(convertedExpected);
  return relativeDiff <= toleranceFraction + 1e-9;
}

export function isValidCollegeUserId(userCode: string): boolean {
  return /^BU[A-Z0-9]{4,14}$/i.test(userCode.trim());
}

export function isValidAdminManagedUserId(userCode: string): boolean {
  return /^[A-Z0-9][A-Z0-9_-]{3,23}$/i.test(userCode.trim());
}

export function isValidDobFormat(dob: string): boolean {
  const trimmed = dob.trim();
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (isoMatch) {
    const month = Number(isoMatch[2]);
    const day = Number(isoMatch[3]);
    return month >= 1 && month <= 12 && day >= 1 && day <= 31;
  }
  const dmyMatch = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(trimmed);
  if (dmyMatch) {
    const day = Number(dmyMatch[1]);
    const month = Number(dmyMatch[2]);
    return month >= 1 && month <= 12 && day >= 1 && day <= 31;
  }
  return false;
}

export function getKolkataDateKey(date: Date = new Date()): string {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return formatter.format(date);
}

export function getKolkataWeekStartKey(date: Date = new Date()): string {
  const kolkataStr = getKolkataDateKey(date);
  const [y, m, d] = kolkataStr.split('-').map(Number);
  const utcDate = new Date(Date.UTC(y, m - 1, d));
  const day = utcDate.getUTCDay();
  const diffToMonday = day === 0 ? -6 : 1 - day;
  utcDate.setUTCDate(utcDate.getUTCDate() + diffToMonday);
  return utcDate.toISOString().slice(0, 10);
}

export function getKolkataMonthKey(date: Date = new Date()): string {
  return getKolkataDateKey(date).slice(0, 7);
}

export function computeUpdatedStreak(
  lastActiveDate: string | null | undefined,
  currentStreak: number,
  todayKey: string
): { newStreak: number; incremented: boolean } {
  if (!lastActiveDate) {
    return { newStreak: 1, incremented: true };
  }
  if (lastActiveDate === todayKey) {
    return { newStreak: Math.max(1, currentStreak), incremented: false };
  }

  const [ty, tm, td] = todayKey.split('-').map(Number);
  const todayUtc = Date.UTC(ty, tm - 1, td);
  const [ly, lm, ld] = lastActiveDate.split('-').map(Number);
  const lastUtc = Date.UTC(ly, lm - 1, ld);
  const diffDays = Math.round((todayUtc - lastUtc) / (24 * 60 * 60 * 1000));

  if (diffDays === 1) {
    return { newStreak: currentStreak + 1, incremented: true };
  }
  return { newStreak: 1, incremented: true };
}

export function shuffleArray<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function parseDocumentTextToQuestions(
  rawText: string,
  defaults: {
    category: ChallengeCategory;
    difficulty: Exclude<Difficulty, 'mixed'>;
  }
): ParsedDocumentQuestion[] {
  const normalized = rawText.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  const answerKeyIndex = normalized.search(/^\s*Answer\s+Key\s*$/im);
  if (answerKeyIndex >= 0) {
    const questionText = normalized.slice(0, answerKeyIndex);
    const answerText = normalized.slice(answerKeyIndex);
    const answerByNumber = new Map<number, { letter: string; text: string }>();
    for (const line of answerText.split('\n').map((entry) => entry.trim()).filter(Boolean)) {
      const answerMatch = line.match(/^(\d{1,2})\.\s*([A-D])\)\s*(.+)$/i);
      if (answerMatch) {
        answerByNumber.set(Number(answerMatch[1]), {
          letter: answerMatch[2].toUpperCase(),
          text: answerMatch[3].trim(),
        });
      }
    }

    const extracted: Array<{
      number: number;
      prompt: string;
      options: string[];
      difficulty: Exclude<Difficulty, 'mixed'>;
    }> = [];
    let activeDifficulty = defaults.difficulty;
    let currentQuestion: (typeof extracted)[number] | undefined;
    for (const line of questionText.split('\n').map((entry) => entry.trim()).filter(Boolean)) {
      if (/^easy(?:\s+questions)?$/i.test(line)) {
        activeDifficulty = 'easy';
        continue;
      }
      if (/^intermediate(?:\s+questions)?$/i.test(line)) {
        activeDifficulty = 'medium';
        continue;
      }
      if (/^(?:tough|difficult)(?:\s+questions)?$/i.test(line)) {
        activeDifficulty = 'difficult';
        continue;
      }

      const questionMatch = line.match(/^(\d{1,2})\.\s+(.+)$/);
      if (questionMatch) {
        currentQuestion = {
          number: Number(questionMatch[1]),
          prompt: questionMatch[2].trim(),
          options: [],
          difficulty: activeDifficulty,
        };
        extracted.push(currentQuestion);
        continue;
      }

      const optionMatch = line.match(/^[A-D]\)\s*(.+)$/i);
      if (optionMatch && currentQuestion) {
        currentQuestion.options.push(optionMatch[1].trim());
      } else if (currentQuestion && currentQuestion.options.length === 0) {
        currentQuestion.prompt = `${currentQuestion.prompt} ${line}`.trim();
      }
    }

    return extracted.map((question, index) => {
      const answerKey = answerByNumber.get(question.number);
      const answerIndex = answerKey ? answerKey.letter.charCodeAt(0) - 65 : -1;
      const correctAnswer = answerIndex >= 0 ? question.options[answerIndex] ?? '' : '';
      const valid =
        question.prompt.length >= 6 &&
        correctAnswer.length > 0 &&
        question.options.length >= 2 &&
        (!answerKey || question.options[answerIndex] === answerKey.text);
      const validationNote = !answerKey
        ? 'Missing answer key'
        : !valid
        ? 'Verify the answer key and options'
        : undefined;
      return {
        tempId: `doc-q-${question.number || index + 1}`,
        prompt: question.prompt,
        category: defaults.category,
        difficulty: question.difficulty,
        options: question.options,
        correctAnswer,
        formulaLatex: '',
        explanation: 'Verified against the answer key included in the document.',
        valid,
        validationNote,
      };
    });
  }

  // Split by question headers such as "1.", "Q1.", "Q1:", "Question 1:"
  const blocks = normalized
    .split(/\n(?=(?:Q(?:uestion)?\s*\d+[:.)]|\d+[:.)]\s+))/i)
    .map((b) => b.trim())
    .filter(Boolean);

  const results: ParsedDocumentQuestion[] = [];

  for (let idx = 0; idx < blocks.length; idx += 1) {
    const block = blocks[idx];
    const lines = block
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);

    if (lines.length === 0) continue;

    let prompt = lines[0].replace(/^(?:Q(?:uestion)?\s*\d+[:.)]|\d+[:.)])\s*/i, '').trim();
    const options: string[] = [];
    let correctAnswer = '';
    let formulaLatex = '';
    let explanation = '';
    let expectedUnit = '';

    for (let i = 1; i < lines.length; i += 1) {
      const line = lines[i];
      const optMatch = line.match(/^([A-Da-d])[).:\]]\s+(.+)$/);
      if (optMatch) {
        options.push(optMatch[2].trim());
        continue;
      }

      const ansMatch = line.match(/^(?:Answer|Ans|Correct(?:\s+Answer)?)\s*[:=-]\s*(.+)$/i);
      if (ansMatch) {
        correctAnswer = ansMatch[1].trim();
        continue;
      }

      const formulaMatch = line.match(/^(?:Formula|Equation)\s*[:=-]\s*(.+)$/i);
      if (formulaMatch) {
        formulaLatex = formulaMatch[1].trim();
        continue;
      }

      const expMatch = line.match(/^(?:Explanation|Solution|Hint)\s*[:=-]\s*(.+)$/i);
      if (expMatch) {
        explanation = expMatch[1].trim();
        continue;
      }

      const unitMatch = line.match(/^(?:Unit)\s*[:=-]\s*(.+)$/i);
      if (unitMatch) {
        expectedUnit = unitMatch[1].trim();
        continue;
      }

      // Continuation of prompt before options appear
      if (options.length === 0 && !correctAnswer) {
        prompt = `${prompt} ${line}`.trim();
      }
    }

    // Resolve letter answer (A/B/C/D) into option text when options exist
    if (/^[A-Da-d]$/.test(correctAnswer) && options.length > 0) {
      const letterIdx = correctAnswer.toUpperCase().charCodeAt(0) - 65;
      if (options[letterIdx]) {
        correctAnswer = options[letterIdx];
      }
    }

    if (defaults.category === 'true_false' && options.length === 0) {
      options.push('True', 'False');
    }

    const needsOptions =
      defaults.category === 'physics_quiz' ||
      defaults.category === 'equation_challenge' ||
      defaults.category === 'abbreviation' ||
      defaults.category === 'true_false';

    const valid =
      prompt.length >= 6 &&
      Boolean(correctAnswer) &&
      (!needsOptions || options.length >= 2);

    const validationNote = !prompt || prompt.length < 6
      ? 'Question prompt is too short'
      : !correctAnswer
      ? 'Missing answer key'
      : needsOptions && options.length < 2
      ? 'Need at least 2 options'
      : undefined;

    results.push({
      tempId: `doc-q-${idx + 1}`,
      prompt,
      category: defaults.category,
      difficulty: defaults.difficulty,
      options,
      correctAnswer,
      formulaLatex,
      explanation: explanation || 'Verified against college Physics department syllabus.',
      expectedUnit: expectedUnit || undefined,
      valid,
      validationNote,
    });
  }

  return results;
}

export function normalizeSpreadsheetRows(
  rows: Array<Record<string, unknown>>,
  defaults: {
    category: ChallengeCategory;
    difficulty: Exclude<Difficulty, 'mixed'>;
  }
): ParsedDocumentQuestion[] {
  return rows.map((row, idx) => {
    const getField = (keys: string[]): string => {
      for (const k of keys) {
        for (const rowKey of Object.keys(row)) {
          if (rowKey.trim().toLowerCase() === k.toLowerCase()) {
            const val = row[rowKey];
            return val === undefined || val === null ? '' : String(val).trim();
          }
        }
      }
      return '';
    };

    const prompt = getField(['question', 'prompt', 'statement', 'question_text']);
    const optA = getField(['option_a', 'a', 'optiona', 'opt_a']);
    const optB = getField(['option_b', 'b', 'optionb', 'opt_b']);
    const optC = getField(['option_c', 'c', 'optionc', 'opt_c']);
    const optD = getField(['option_d', 'd', 'optiond', 'opt_d']);
    const options = [optA, optB, optC, optD].filter(Boolean);
    let correctAnswer = getField(['answer', 'correct_answer', 'correct', 'ans']);
    const formulaLatex = getField(['formula', 'equation', 'formula_latex']);
    const explanation = getField(['explanation', 'solution', 'notes']);
    const expectedUnit = getField(['unit', 'expected_unit']);
    const rawDifficulty = getField(['difficulty']).toLowerCase();
    const difficulty: Exclude<Difficulty, 'mixed'> =
      rawDifficulty === 'easy' || rawDifficulty === 'medium' || rawDifficulty === 'difficult'
        ? rawDifficulty
        : defaults.difficulty;

    if (/^[A-Da-d]$/.test(correctAnswer) && options.length > 0) {
      const idxMap = correctAnswer.toUpperCase().charCodeAt(0) - 65;
      if (options[idxMap]) correctAnswer = options[idxMap];
    }

    if (defaults.category === 'true_false' && options.length === 0) {
      options.push('True', 'False');
    }

    const needsOptions = defaults.category !== 'numerical_challenge' && defaults.category !== 'match_formula';
    const valid =
      prompt.length >= 6 &&
      Boolean(correctAnswer) &&
      (!needsOptions || options.length >= 2);

    return {
      tempId: `xlsx-q-${idx + 1}`,
      prompt,
      category: defaults.category,
      difficulty,
      options,
      correctAnswer,
      formulaLatex,
      explanation: explanation || 'Imported from department spreadsheet.',
      expectedUnit: expectedUnit || undefined,
      valid,
      validationNote: valid ? undefined : 'Verify prompt, options, and answer fields before publishing',
    };
  });
}

export function formatInlinePhysicsNotation(input: string): string {
  return input
    .replace(/\\mu/g, 'μ')
    .replace(/\\Omega/g, 'Ω')
    .replace(/\\theta/g, 'θ')
    .replace(/\\lambda/g, 'λ')
    .replace(/\\omega/g, 'ω')
    .replace(/\\sigma/g, 'σ')
    .replace(/\\eta/g, 'η')
    .replace(/\\pi/g, 'π')
    .replace(/\\Phi/g, 'Φ')
    .replace(/\\phi/g, 'φ')
    .replace(/\\Delta/g, 'Δ')
    .replace(/\\varepsilon/g, 'ε')
    .replace(/\\tau/g, 'τ')
    .replace(/\\alpha/g, 'α')
    .replace(/\\beta/g, 'β')
    .replace(/\\gamma/g, 'γ')
    .replace(/\\hbar/g, 'ℏ')
    .replace(/\\times/g, '×')
    .replace(/\\approx/g, '≈')
    .replace(/\\le/g, '≤')
    .replace(/\\ge/g, '≥')
    .replace(/\\implies/g, '⇒')
    .replace(/\\to/g, '→')
    .replace(/\\cdot/g, '·')
    .replace(/\\,/g, ' ');
}

