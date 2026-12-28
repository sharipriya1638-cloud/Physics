import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import gsap from 'gsap';
import { Calculator, ChevronLeft, Clock, Download, HelpCircle, Pencil, Save, Send, Type } from 'lucide-react';
import {
  CorrectAnswerAnimation,
  GameSoundToggle,
  TimerWarningAnimation,
  WrongAnswerAnimation,
  playAnswerFeedback,
  unlockGameAudio,
} from './GameEffects';
import { MathText } from './MathText';
import { CHALLENGE_CATEGORY_LABELS, NUMERICAL_HINT_COST } from '../shared/physicsRules';
import type {
  ChallengeAnswerFeedback,
  ChallengeMode,
  ChallengeQuestionClient,
  ChallengeSessionStartResponse,
} from '../shared/types';
import { apiRequest } from '../api/client';

interface ChallengeArenaProps {
  session: ChallengeSessionStartResponse;
  challengeMode?: ChallengeMode;
  onPurchaseNumericalHint: (questionId: number) => Promise<void>;
  submitting: boolean;
  onCheckAnswer: (answer: {
    questionId: number;
    selectedAnswer: string;
    selectedUnit?: string;
    timeSpentSeconds?: number;
  }) => Promise<ChallengeAnswerFeedback>;
  onSubmit: (
    answers: Array<{
      questionId: number;
      selectedAnswer: string;
      selectedUnit?: string;
      timeSpentSeconds: number;
    }>
  ) => void;
  onExit: () => void;
}

const COMMON_UNITS = [
  '',
  'm',
  'cm',
  'mm',
  'km',
  's',
  'm/s',
  'm/s^2',
  'kg',
  'mg',
  'N',
  'J',
  'W',
  'V',
  'A',
  'Ω',
  'Hz',
  'Pa',
  'T',
  'deg',
];

const FORMULA_HINTS: Record<string, string> = {
  'Formula Challenge · Mechanics · Kinetic energy': 'Kinetic energy depends on mass and the square of speed.',
  'Formula Challenge · Electricity · Ohm law': 'Ohm law relates potential difference, current, and resistance.',
  'Formula Challenge · Waves · Wave speed': 'Wave speed depends on both frequency and wavelength.',
  'Formula Challenge · Mechanics · Force': 'Newton second law connects force, mass, and acceleration.',
  'Formula Challenge · Mechanics · Momentum': "Momentum is the product of an object's mass and velocity.",
  'Formula Challenge · Thermodynamics · Heat': 'Heat energy depends on mass, specific heat capacity, and temperature change.',
  'Formula Challenge · Modern physics · Photon energy': "Photon energy is proportional to frequency, with Planck's constant as the proportionality factor.",
  'Formula Challenge · Electricity · Current from charge': 'Current describes how much charge passes per unit time.',
  'Formula Challenge · Electricity · Current by Ohm law': 'Start with V = IR and rearrange it to make current I the subject.',
  'Formula Challenge · Electricity · Resistance by Ohm law': 'Start with V = IR and rearrange it to make resistance R the subject.',
};

function getFormulaHint(question: ChallengeQuestionClient) {
  return (
    FORMULA_HINTS[question.subtype ?? ''] ??
    'Recall the physics law or definition named in the question, then match the symbols to the quantities.'
  );
}

function NumericalScratchpad({
  disabled,
  storageKey,
  downloadName,
}: {
  disabled: boolean;
  storageKey: string;
  downloadName: string;
}) {
  const [mode, setMode] = useState<'draw' | 'text'>('draw');
  const [strokes, setStrokes] = useState<string[]>([]);
  const [activeStroke, setActiveStroke] = useState('');
  const [textWork, setTextWork] = useState('');
  const [saveMessage, setSaveMessage] = useState('');
  const [workError, setWorkError] = useState('');
  const activePointerId = useRef<number | null>(null);
  const activeStrokeRef = useRef('');

  useEffect(() => {
    setStrokes([]);
    setTextWork('');
    setSaveMessage('');
    setWorkError('');
    try {
      const saved = localStorage.getItem(storageKey);
      if (!saved) return;
      const parsed: unknown = JSON.parse(saved);
      if (typeof parsed !== 'object' || parsed === null || !('strokes' in parsed) || !('text' in parsed)) {
        setWorkError('Saved rough work is invalid and could not be loaded.');
        return;
      }
      if (
        !Array.isArray(parsed.strokes) ||
        !parsed.strokes.every((stroke) => typeof stroke === 'string') ||
        typeof parsed.text !== 'string'
      ) {
        setWorkError('Saved rough work is invalid and could not be loaded.');
        return;
      }
      setStrokes(parsed.strokes);
      setTextWork(parsed.text);
    } catch {
      setWorkError('Saved rough work could not be loaded from this device.');
    }
  }, [storageKey]);

  const getPoint = (event: ReactPointerEvent<SVGSVGElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    return {
      x: ((event.clientX - bounds.left) / Math.max(bounds.width, 1)) * 1000,
      y: ((event.clientY - bounds.top) / Math.max(bounds.height, 1)) * 300,
    };
  };

  const startStroke = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (disabled || activePointerId.current !== null) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    activePointerId.current = event.pointerId;
    const { x, y } = getPoint(event);
    activeStrokeRef.current = `M ${x} ${y} L ${x} ${y}`;
    setActiveStroke(activeStrokeRef.current);
  };

  const continueStroke = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (disabled || activePointerId.current !== event.pointerId) return;
    const { x, y } = getPoint(event);
    activeStrokeRef.current += ` L ${x} ${y}`;
    setActiveStroke(activeStrokeRef.current);
  };

  const finishStroke = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (activePointerId.current !== event.pointerId) return;
    setStrokes((previous) => [...previous, activeStrokeRef.current]);
    activePointerId.current = null;
    activeStrokeRef.current = '';
    setActiveStroke('');
  };

  const clearWork = () => {
    setStrokes([]);
    setActiveStroke('');
    activeStrokeRef.current = '';
    setTextWork('');
    setSaveMessage('');
    try {
      localStorage.removeItem(storageKey);
      setWorkError('');
    } catch {
      setWorkError('Rough work was cleared, but the saved copy could not be removed.');
    }
  };

  const saveWork = () => {
    try {
      localStorage.setItem(storageKey, JSON.stringify({ strokes, text: textWork }));
      setSaveMessage('Saved on this device.');
      setWorkError('');
    } catch {
      setSaveMessage('');
      setWorkError('Rough work could not be saved on this device.');
    }
  };

  const downloadWork = () => {
    const isDrawing = mode === 'draw';
    const contents = isDrawing
      ? `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 300"><rect width="100%" height="100%" fill="#0D1528"/><path d="${strokes.join(' ')}" fill="none" stroke="#06b6d4" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/></svg>`
      : textWork;
    const extension = isDrawing ? 'svg' : 'txt';
    const blob = new Blob([contents], {
      type: isDrawing ? 'image/svg+xml' : 'text/plain;charset=utf-8',
    });
    const downloadUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = downloadUrl;
    link.download = `${downloadName}.${extension}`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);
  };

  return (
    <section className="space-y-2" aria-label="Rough calculation workspace">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold">Rough Work</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Draw or type notes. Save on this device or download; this work is not submitted.
          </p>
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          <button
            type="button"
            onClick={saveWork}
            disabled={strokes.length === 0 && !activeStroke && !textWork.trim()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold hover:border-cyan-500 disabled:opacity-40 dark:border-slate-700"
          >
            <Save className="h-3.5 w-3.5" />
            Save
          </button>
          <button
            type="button"
            onClick={downloadWork}
            disabled={mode === 'draw' ? strokes.length === 0 && !activeStroke : !textWork.trim()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold hover:border-cyan-500 disabled:opacity-40 dark:border-slate-700"
          >
            <Download className="h-3.5 w-3.5" />
            Download
          </button>
          <button
            type="button"
            onClick={clearWork}
            disabled={disabled || (strokes.length === 0 && !activeStroke && !textWork)}
            className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold hover:border-cyan-500 disabled:opacity-40 dark:border-slate-700"
          >
            Clear work
          </button>
        </div>
      </div>
      <div className="flex gap-2" role="group" aria-label="Rough work mode">
        <button
          type="button"
          aria-pressed={mode === 'draw'}
          onClick={() => setMode('draw')}
          className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold ${
            mode === 'draw'
              ? 'border-cyan-500 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300'
              : 'border-slate-200 dark:border-slate-700'
          }`}
        >
          <Pencil className="h-3.5 w-3.5" />
          Freehand
        </button>
        <button
          type="button"
          aria-pressed={mode === 'text'}
          onClick={() => setMode('text')}
          className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold ${
            mode === 'text'
              ? 'border-cyan-500 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300'
              : 'border-slate-200 dark:border-slate-700'
          }`}
        >
          <Type className="h-3.5 w-3.5" />
          Text
        </button>
      </div>
      {mode === 'draw' ? (
        <svg
          viewBox="0 0 1000 300"
          preserveAspectRatio="none"
          role="img"
          aria-label="Freehand drawing area for rough calculations"
          className={`h-48 w-full touch-none rounded-xl border border-slate-200 bg-white dark:border-slate-700 dark:bg-[#060B18] sm:h-56 ${
            disabled ? 'cursor-not-allowed' : 'cursor-crosshair'
          }`}
          onPointerDown={startStroke}
          onPointerMove={continueStroke}
          onPointerUp={finishStroke}
          onPointerCancel={finishStroke}
        >
          <path
            d={[...strokes, activeStroke].filter(Boolean).join(' ')}
            fill="none"
            stroke="#06b6d4"
            strokeWidth="4"
            strokeLinecap="round"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
      ) : (
        <textarea
          aria-label="Typed rough work"
          value={textWork}
          disabled={disabled}
          onChange={(event) => {
            setTextWork(event.target.value);
            setSaveMessage('');
          }}
          placeholder="Type your calculations and notes here..."
          className="h-48 w-full resize-y rounded-xl border border-slate-200 bg-white p-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-[#060B18] dark:text-slate-100 sm:h-56"
        />
      )}
      {(saveMessage || workError) && (
        <p
          role={workError ? 'alert' : 'status'}
          className={`text-xs ${workError ? 'text-red-400' : 'text-emerald-400'}`}
        >
          {workError || saveMessage}
        </p>
      )}
    </section>
  );
}

export function ChallengeArena({
  session,
  challengeMode,
  onPurchaseNumericalHint,
  submitting,
  onCheckAnswer,
  onSubmit,
  onExit,
}: ChallengeArenaProps) {
  const [currentIdx, setCurrentIdx] = useState(0);
  const [answers, setAnswers] = useState<Record<number, { value: string; unit?: string; spent: number }>>({});
  const [feedbackByQuestion, setFeedbackByQuestion] = useState<Record<number, ChallengeAnswerFeedback>>({});
  const [checkingByQuestion, setCheckingByQuestion] = useState<Record<number, boolean>>({});
  const [answerError, setAnswerError] = useState('');
  const [timeLeft, setTimeLeft] = useState(session.timerSeconds);
  const [timeoutQuestionId, setTimeoutQuestionId] = useState<number | null>(null);
  const [feedbackAnimationQuestionId, setFeedbackAnimationQuestionId] = useState<number | null>(null);
  const [answerStreak, setAnswerStreak] = useState(0);
  const [showHint, setShowHint] = useState(false);
  const [hintPending, setHintPending] = useState(false);
  const [hintError, setHintError] = useState('');
  const [showCalc, setShowCalc] = useState(false);
  const [calcExpr, setCalcExpr] = useState('');
  const [calcResult, setCalcResult] = useState('');
  const [securityWarning, setSecurityWarning] = useState('');

  // Match the Formula state per question
  const [selectedLeftItem, setSelectedLeftItem] = useState<string | null>(null);
  const [draggedRightItem, setDraggedRightItem] = useState<string | null>(null);
  const [draggedEquationOption, setDraggedEquationOption] = useState<string | null>(null);

  const particleLayerRef = useRef<HTMLDivElement | null>(null);
  const advanceTimerRef = useRef<number | null>(null);
  const pendingQuestionIdsRef = useRef(new Set<number>());
  const checkedQuestionIdsRef = useRef(new Set<number>());
  const currentQuestionIdRef = useRef<number | null>(null);
  const securityReportAtRef = useRef<Record<string, number>>({});
  const question = session.questions[currentIdx];
  const isFormulaChallenge =
    challengeMode === 'formula' || session.challengeMode === 'formula';
  currentQuestionIdRef.current = question?.id ?? null;

  // Countdown timer per question
  useEffect(() => {
    setTimeLeft(session.timerSeconds);
    setShowHint(false);
    setHintPending(false);
    setHintError('');
    setSelectedLeftItem(null);
    setDraggedEquationOption(null);
    setAnswerError('');
    setTimeoutQuestionId(null);
    setFeedbackAnimationQuestionId(null);
  }, [currentIdx, session.timerSeconds]);

  useEffect(() => {
    setAnswerStreak(0);
  }, [session.sessionId]);

  useEffect(() => {
    return () => {
      if (advanceTimerRef.current !== null) {
        window.clearTimeout(advanceTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (submitting || checkingByQuestion[question.id] || feedbackByQuestion[question.id]) return;
    const timer = window.setInterval(() => {
      setTimeLeft((prev) => {
        if (prev <= 1) {
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [
    checkingByQuestion,
    currentIdx,
    feedbackByQuestion,
    question.id,
    session.questions.length,
    session.timerSeconds,
    submitting,
  ]);

  useEffect(() => {
    if (timeLeft !== 0 || !question || feedbackByQuestion[question.id]) return;
    setTimeoutQuestionId(question.id);
    setAnswerStreak(0);
    if (currentIdx < session.questions.length - 1) {
      const advance = window.setTimeout(() => {
        setCurrentIdx((idx) => Math.min(idx + 1, session.questions.length - 1));
      }, 850);
      return () => window.clearTimeout(advance);
    }
  }, [timeLeft, currentIdx, question, session.questions.length, feedbackByQuestion]);

  useEffect(() => {
    if (submitting) return;

    const reportSecurityEvent = (action: string, label: string) => {
      const now = Date.now();
      if (now - (securityReportAtRef.current[action] ?? 0) < 1500) return;
      securityReportAtRef.current[action] = now;
      setSecurityWarning(label);
      window.setTimeout(() => setSecurityWarning(''), 3500);

      void apiRequest(`/api/challenges/${session.sessionId}/security-event`, {
        method: 'POST',
        body: JSON.stringify({
          action,
          questionId: currentQuestionIdRef.current,
        }),
      }).catch(() => {});
    };

    const preventCopy = (event: ClipboardEvent) => {
      event.preventDefault();
      reportSecurityEvent(
        event.type === 'paste'
          ? 'CHALLENGE_PASTE_ATTEMPT'
          : event.type === 'cut'
            ? 'CHALLENGE_CUT_ATTEMPT'
            : 'CHALLENGE_COPY_ATTEMPT',
        `${event.type === 'paste' ? 'Pasting' : event.type === 'cut' ? 'Cutting' : 'Copying'} is disabled during a challenge.`,
      );
    };
    const preventContextMenu = (event: MouseEvent) => {
      event.preventDefault();
      reportSecurityEvent('CHALLENGE_CONTEXT_MENU_ATTEMPT', 'Right-click actions are disabled during a challenge.');
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      const screenshotKey =
        key === 'printscreen' ||
        event.key === 'PrintScreen' ||
        ((event.metaKey || event.ctrlKey) && event.shiftKey && key === 's');
      if (screenshotKey) {
        event.preventDefault();
        reportSecurityEvent(
          'CHALLENGE_SCREENSHOT_ATTEMPT',
          'Screenshot and screen-capture actions are disabled during a challenge.',
        );
        return;
      }
      if ((event.ctrlKey || event.metaKey) && ['c', 'v', 'x', 'a', 'p'].includes(key)) {
        event.preventDefault();
        const action =
          key === 'v'
            ? 'CHALLENGE_PASTE_ATTEMPT'
            : key === 'x'
              ? 'CHALLENGE_CUT_ATTEMPT'
              : key === 'c'
                ? 'CHALLENGE_COPY_ATTEMPT'
                : key === 'p'
                  ? 'CHALLENGE_PRINT_ATTEMPT'
                  : 'CHALLENGE_SELECT_ALL_ATTEMPT';
        reportSecurityEvent(action, 'Copy, paste, print, and text-selection shortcuts are disabled during a challenge.');
      }
      if (event.key === 'F12' || ((event.ctrlKey || event.metaKey) && event.shiftKey && ['i', 'j', 'c'].includes(key))) {
        event.preventDefault();
        reportSecurityEvent('CHALLENGE_DEVTOOLS_ATTEMPT', 'Developer tools are disabled during a challenge.');
      }
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        reportSecurityEvent('CHALLENGE_TAB_SWITCH', 'Leaving or switching the challenge tab was recorded.');
      }
    };
    document.addEventListener('copy', preventCopy);
    document.addEventListener('cut', preventCopy);
    document.addEventListener('paste', preventCopy);
    document.addEventListener('contextmenu', preventContextMenu);
    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      document.removeEventListener('copy', preventCopy);
      document.removeEventListener('cut', preventCopy);
      document.removeEventListener('paste', preventCopy);
      document.removeEventListener('contextmenu', preventContextMenu);
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [session.sessionId, submitting]);

  const triggerConfirmPulse = () => {
    const container = particleLayerRef.current;
    if (!container) return;
    const dots: HTMLSpanElement[] = [];
    for (let i = 0; i < 10; i += 1) {
      const dot = document.createElement('span');
      dot.className = 'absolute w-2 h-2 rounded-full bg-cyan-400 pointer-events-none';
      dot.style.left = '50%';
      dot.style.top = '50%';
      container.appendChild(dot);
      dots.push(dot);
      const angle = (Math.PI * 2 * i) / 10;
      const dist = 28 + Math.random() * 32;
      gsap.to(dot, {
        x: Math.cos(angle) * dist,
        y: Math.sin(angle) * dist,
        opacity: 0,
        scale: 0.4,
        duration: 0.45,
        ease: 'power2.out',
        onComplete: () => dot.remove(),
      });
    }
  };

  const setQuestionAnswer = (value: string, unit?: string) => {
    const spent = Math.max(0, session.timerSeconds - timeLeft);
    setAnswers((prev) => ({
      ...prev,
      [question.id]: {
        value,
        unit: unit ?? prev[question.id]?.unit ?? question.expectedUnit ?? '',
        spent,
      },
    }));
  };

  const handleNumericalHint = async () => {
    if (showHint) {
      setShowHint(false);
      return;
    }
    if (hintPending || !question.formulaLatex) return;

    const questionId = question.id;
    setHintPending(true);
    setHintError('');
    try {
      await onPurchaseNumericalHint(questionId);
      if (currentQuestionIdRef.current === questionId) setShowHint(true);
    } catch (error) {
      if (currentQuestionIdRef.current === questionId) {
        setHintError(error instanceof Error ? error.message : 'Unable to purchase the numerical hint.');
      }
    } finally {
      setHintPending(false);
    }
  };

  const checkAnswer = async (value: string, unit?: string) => {
    const answer = value.trim();
    if (!answer) {
      setAnswerError('Enter or select an answer before checking it.');
      return;
    }

    const questionId = question.id;
    if (
      pendingQuestionIdsRef.current.has(questionId) ||
      checkedQuestionIdsRef.current.has(questionId)
    ) {
      return;
    }

    if (question.category === 'match_formula') {
      const expectedPairs = question.pairs?.leftItems.length ?? 0;
      if (expectedPairs === 0 || Object.keys(parsedPairsMap).length !== expectedPairs) {
        setAnswerError('Match every formula before checking your answer.');
        return;
      }
    }

    const spent = Math.max(0, session.timerSeconds - timeLeft);
    pendingQuestionIdsRef.current.add(questionId);
    setCheckingByQuestion((prev) => ({ ...prev, [questionId]: true }));
    setAnswerError('');
    setQuestionAnswer(answer, unit);
    unlockGameAudio();

    try {
      const feedback = await onCheckAnswer({
        questionId,
        selectedAnswer: answer,
        selectedUnit: unit,
        timeSpentSeconds: spent,
      });
      checkedQuestionIdsRef.current.add(questionId);
      setAnswers((prev) => ({
        ...prev,
        [questionId]: { value: answer, unit, spent },
      }));
      setFeedbackByQuestion((prev) => ({ ...prev, [questionId]: feedback }));
      if (currentQuestionIdRef.current === questionId) {
        setFeedbackAnimationQuestionId(questionId);
      }
      playAnswerFeedback(feedback.answerStatus);
      setAnswerStreak((streak) => feedback.answerStatus === 'correct' ? streak + 1 : 0);
      if (advanceTimerRef.current !== null) {
        window.clearTimeout(advanceTimerRef.current);
      }
      if (currentQuestionIdRef.current === questionId && currentIdx < session.questions.length - 1) {
        advanceTimerRef.current = window.setTimeout(
          () => setCurrentIdx((idx) => Math.min(idx + 1, session.questions.length - 1)),
          feedback.answerStatus === 'wrong' ? 3000 : 1000,
        );
      }
    } catch (error) {
      setAnswerError(error instanceof Error ? error.message : 'Unable to check this answer.');
    } finally {
      pendingQuestionIdsRef.current.delete(questionId);
      setCheckingByQuestion((prev) => ({ ...prev, [questionId]: false }));
    }
  };

  const currentAnswer = answers[question.id]?.value ?? '';
  const currentUnit = answers[question.id]?.unit ?? question.expectedUnit ?? '';
  const currentFeedback = feedbackByQuestion[question.id];
  const isAnswerLocked = Boolean(currentFeedback || checkingByQuestion[question.id]);

  // Match the Formula helpers
  const parsedPairsMap: Record<string, string> = (() => {
    if (question.category !== 'match_formula' || !currentAnswer) return {};
    try {
      return JSON.parse(currentAnswer) as Record<string, string>;
    } catch {
      return {};
    }
  })();

  const assignFormulaMatch = (leftItem: string, rightItem: string) => {
    const updated = { ...parsedPairsMap };
    // Remove if rightItem was already paired to another leftItem
    for (const k of Object.keys(updated)) {
      if (updated[k] === rightItem) delete updated[k];
    }
    updated[leftItem] = rightItem;
    setQuestionAnswer(JSON.stringify(updated));
    setSelectedLeftItem(null);
    triggerConfirmPulse();
  };

  const evaluateCalc = () => {
    try {
      const sanitized = calcExpr
        .replace(/π/g, 'Math.PI')
        .replace(/\be\b/g, 'Math.E')
        .replace(/sin\(/g, 'Math.sin((Math.PI/180)*')
        .replace(/cos\(/g, 'Math.cos((Math.PI/180)*')
        .replace(/tan\(/g, 'Math.tan((Math.PI/180)*')
        .replace(/sqrt\(/g, 'Math.sqrt(')
        .replace(/log\(/g, 'Math.log10(')
        .replace(/ln\(/g, 'Math.log(')
        .replace(/\^/g, '**');
      if (!/^[0-9+\-*/().,\sMathPIEsincoqtlg]+$/.test(sanitized)) {
        setCalcResult('Invalid expression');
        return;
      }
      // eslint-disable-next-line no-new-func
      const val = Function(`"use strict"; return (${sanitized});`)() as number;
      if (Number.isFinite(val)) {
        const rounded = Math.abs(val) < 1e-3 || Math.abs(val) >= 1e5 ? val.toExponential(4) : String(Number(val.toPrecision(6)));
        setCalcResult(rounded);
      } else {
        setCalcResult('NaN');
      }
    } catch {
      setCalcResult('Syntax error');
    }
  };

  const handleFinalSubmit = () => {
    if (pendingQuestionIdsRef.current.size > 0) return;
    const payload = session.questions.map((q) => ({
      questionId: q.id,
      selectedAnswer: answers[q.id]?.value ?? '',
      selectedUnit: answers[q.id]?.unit ?? q.expectedUnit ?? '',
      timeSpentSeconds: answers[q.id]?.spent ?? 0,
    }));
    onSubmit(payload);
  };

  const answeredCount = session.questions.filter((q) => Boolean(answers[q.id]?.value)).length;
  const progressPct = ((currentIdx + 1) / session.questions.length) * 100;
  const timerPct = (timeLeft / session.timerSeconds) * 100;
  const checkedPoints = Object.values(feedbackByQuestion).reduce(
    (total, feedback) => total + feedback.pointsEarned,
    0
  );
  const isTimedOut = timeoutQuestionId === question.id && timeLeft === 0;

  return (
    <div className="arena-screen max-w-5xl mx-auto px-4 sm:px-6 py-6 space-y-6">
      {securityWarning && (
        <div role="alert" className="rounded-xl border border-amber-400/50 bg-amber-500/10 px-4 py-3 text-sm font-semibold text-amber-700 dark:text-amber-300">
          {securityWarning}
        </div>
      )}
      {/* Header Telemetry Bar */}
      <div className="arena-panel rounded-2xl p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              {CHALLENGE_CATEGORY_LABELS[session.category]} · {session.academicYearName} · {session.unitName}
            </div>
            <div className="font-display text-lg font-bold text-white">
              Question {currentIdx + 1} of {session.questions.length}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="arena-points-chip">
              <span>Points checked</span>
              <strong>+{checkedPoints}</strong>
            </div>
              <div className="arena-points-chip">
                <span>Answer streak</span>
                <strong>{answerStreak}🔥</strong>
              </div>
            <GameSoundToggle />
            <div
              className={`arena-timer inline-flex items-center gap-1.5 font-mono text-base font-bold tabular-nums ${
                timeLeft <= 5 ? 'arena-timer-low' : ''
              }`}
            >
              <Clock className="w-4 h-4" />
              <span>{timeLeft}s</span>
              {timeLeft <= 5 && timeLeft > 0 && <TimerWarningAnimation />}
              {isTimedOut && <TimerWarningAnimation expired />}
            </div>
            <button
              type="button"
              onClick={onExit}
              className="arena-button-secondary px-3 py-1.5 rounded-lg text-xs font-medium"
            >
              Exit
            </button>
          </div>
        </div>

        {/* Progress & Timer Bars */}
        <div className="space-y-1.5">
          <div className="arena-progress-track h-1.5 rounded-full overflow-hidden">
            <div
              className="arena-progress-value h-full transition-all duration-500"
              style={{ width: `${progressPct}%` }}
            />
          </div>
          <div className="arena-timer-track h-1 rounded-full overflow-hidden">
            <div
              className={`h-full transition-all duration-500 ${timeLeft <= 5 ? 'arena-timer-value-low' : 'arena-timer-value'}`}
              style={{ width: `${timerPct}%` }}
            />
          </div>
        </div>
      </div>

      {/* Active Question Stage */}
      <div key={question.id} className="arena-panel arena-question-stage relative rounded-2xl p-6 sm:p-8 space-y-6">
        <div ref={particleLayerRef} className="absolute inset-0 pointer-events-none overflow-hidden" />

        <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
          <span className="capitalize">
            Difficulty: {question.difficulty} {question.subtype ? `· ${question.subtype}` : ''}
          </span>
          <div className="flex items-center gap-3">
            {isFormulaChallenge && (
              <button
                type="button"
                aria-expanded={showHint}
                aria-controls="formula-question-hint"
                onClick={() => setShowHint((visible) => !visible)}
                disabled={!showHint && (isAnswerLocked || isTimedOut || submitting)}
                className="inline-flex items-center gap-1 rounded-lg border border-cyan-500/30 px-2.5 py-1 font-semibold text-cyan-600 hover:border-cyan-500 dark:text-cyan-300"
              >
                <HelpCircle className="h-3.5 w-3.5" />
                {showHint ? 'Hide hint' : 'Hint'}
              </button>
            )}
            <span className="font-mono tabular-nums">
              {answeredCount}/{session.questions.length} Answered
            </span>
          </div>
        </div>

        <div className="text-lg sm:text-xl font-medium leading-relaxed">
          <MathText text={question.prompt} />
        </div>
        {isFormulaChallenge && showHint && (
          <div
            id="formula-question-hint"
            role="note"
            className="rounded-xl border border-cyan-500/30 bg-cyan-500/10 p-3 text-sm text-cyan-800 dark:text-cyan-200"
          >
            <span className="font-semibold">Hint: </span>
            {getFormulaHint(question)}
          </div>
        )}
        {question.category === 'numerical_challenge' && question.imageUrl && (
          <figure className="overflow-hidden rounded-xl border border-slate-200 bg-white p-2 dark:border-slate-800 dark:bg-[#060B18]">
            <img
              src={question.imageUrl}
              alt="Diagram for this numerical challenge question"
              className="mx-auto max-h-80 max-w-full object-contain"
            />
          </figure>
        )}
        {isTimedOut && (
          <div role="alert" className="arena-timeout-banner">
            Time expired. This question will be recorded as unanswered.
          </div>
        )}

        {question.formulaLatex && question.category !== 'numerical_challenge' && (
          <div
            onDragOver={(event) => {
              if (
                question.category === 'equation_challenge' &&
                !isAnswerLocked &&
                !isTimedOut &&
                !submitting
              ) {
                event.preventDefault();
                event.dataTransfer.dropEffect = 'copy';
              }
            }}
            onDrop={(event) => {
              if (question.category !== 'equation_challenge') return;
              event.preventDefault();
              const option = event.dataTransfer.getData('text/plain') || draggedEquationOption;
              if (
                !isAnswerLocked &&
                !isTimedOut &&
                !submitting &&
                option &&
                question.options.includes(option)
              ) {
                setQuestionAnswer(option);
                triggerConfirmPulse();
              }
              setDraggedEquationOption(null);
            }}
            role={question.category === 'equation_challenge' ? 'group' : undefined}
            aria-label={
              question.category === 'equation_challenge'
                ? isFormulaChallenge
                  ? 'Formula correction drop zone'
                  : 'Equation answer drop zone'
                : undefined
            }
            className={`p-4 rounded-xl bg-slate-50 dark:bg-[#060B18] overflow-x-auto transition-colors ${
              question.category === 'equation_challenge'
                ? `min-h-24 border-2 border-dashed ${
                    currentAnswer
                      ? 'border-cyan-500 bg-cyan-500/10'
                      : 'border-cyan-400/40 dark:border-cyan-400/30'
                  }`
                : 'border border-slate-200 dark:border-slate-800'
            }`}
          >
            {isFormulaChallenge && (
              <div className="mb-2 text-center text-xs font-semibold uppercase tracking-wide text-amber-400">
                Incorrect formula · choose a correction
              </div>
            )}
            <MathText latex={question.formulaLatex} block />
            {question.category === 'equation_challenge' && (
              <div
                aria-live="polite"
                className="mt-3 min-h-6 text-center text-sm font-medium text-slate-100"
              >
                {currentAnswer ? (
                  <span>
                    <span className="mr-2 text-xs font-semibold text-slate-500 dark:text-slate-400">
                      {isFormulaChallenge ? 'Your correction:' : 'Your answer:'}
                    </span>
                    <MathText text={currentAnswer} />
                  </span>
                ) : (
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    {isFormulaChallenge
                      ? 'Drop the correct formula here'
                      : 'Drop an answer on the equation'}
                  </span>
                )}
              </div>
            )}
          </div>
        )}

        {/* Mode 1, 2, 4, 6: MCQ / Equation / True-False / Abbreviation */}
        {question.category === 'equation_challenge' && (
          <div className="space-y-4">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {isFormulaChallenge
                ? 'Drag the correct formula onto the incorrect one.'
                : 'Drag an answer onto the equation.'}
            </p>
            <div
              role="list"
              aria-label="Draggable answer options"
              className="grid grid-cols-1 gap-3 sm:grid-cols-2"
            >
              {question.options.map((option, idx) => {
                const isSelected = currentAnswer === option;
                const isCorrectOption =
                  currentFeedback?.correctAnswer.toLowerCase() === option.toLowerCase();
                const isWrongSelection =
                  currentFeedback?.answerStatus === 'wrong' && isSelected;
                return (
                  <div
                    key={`${question.id}-equation-opt-${idx}`}
                    role="listitem"
                    aria-label={`Option ${String.fromCharCode(65 + idx)}: ${option}`}
                    aria-disabled={isAnswerLocked || isTimedOut || submitting}
                    draggable={!isAnswerLocked && !isTimedOut && !submitting}
                    onDragStart={(event) => {
                      setDraggedEquationOption(option);
                      event.dataTransfer.setData('text/plain', option);
                      event.dataTransfer.effectAllowed = 'copy';
                    }}
                    onDragEnd={() => setDraggedEquationOption(null)}
                    className={`arena-option w-full p-4 rounded-xl border text-left transition-all flex items-start gap-3 ${
                      isCorrectOption
                        ? 'arena-option-correct'
                        : isWrongSelection
                        ? 'arena-option-wrong'
                        : isSelected
                        ? 'border-cyan-500 bg-cyan-500/10 ring-1 ring-cyan-500'
                        : 'hover:border-cyan-400/60'
                    } ${
                      isAnswerLocked || isTimedOut || submitting
                        ? 'cursor-not-allowed'
                        : 'cursor-grab active:cursor-grabbing'
                    }`}
                  >
                    <span className="font-mono text-xs font-bold w-6 h-6 rounded-md flex items-center justify-center shrink-0 bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                      {String.fromCharCode(65 + idx)}
                    </span>
                    <span className="text-sm leading-snug pt-0.5 text-slate-100">
                      <MathText text={option} />
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {question.category !== 'equation_challenge' &&
          question.category !== 'numerical_challenge' &&
          question.category !== 'match_formula' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {question.options.map((opt, idx) => {
              const isSelected = currentAnswer === opt;
              const isCorrectOption =
                currentFeedback?.answerStatus === 'correct'
                  ? isSelected
                  : currentFeedback?.correctAnswer.toLowerCase() === opt.toLowerCase();
              const isWrongSelection =
                currentFeedback?.answerStatus === 'wrong' && isSelected;
              const letter = String.fromCharCode(65 + idx);
              return (
                <div
                  key={`${question.id}-opt-${idx}`}
                  className={`min-w-0 space-y-2 arena-option-reveal-${idx % 4}`}
                  style={{ animationDelay: `${idx * 120}ms` }}
                >
                  <button
                    type="button"
                    aria-pressed={isSelected}
                    disabled={isAnswerLocked || isTimedOut || submitting}
                    onClick={() => {
                      triggerConfirmPulse();
                      void checkAnswer(opt);
                    }}
                    className={`arena-option w-full p-4 rounded-xl border text-left transition-all flex items-start gap-3 ${
                      isCorrectOption
                        ? 'arena-option-correct'
                        : isWrongSelection
                        ? 'arena-option-wrong'
                        : isSelected
                        ? 'border-cyan-500 bg-cyan-500/10 ring-1 ring-cyan-500'
                        : 'hover:border-cyan-400/60'
                    }`}
                  >
                    <span
                      className={`font-mono text-xs font-bold w-6 h-6 rounded-md flex items-center justify-center shrink-0 ${
                        isCorrectOption
                          ? 'bg-emerald-400 text-slate-950'
                          : isWrongSelection
                          ? 'bg-red-400 text-slate-950'
                          : isSelected
                          ? 'bg-cyan-500 text-slate-950'
                          : 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {letter}
                    </span>
                    <span className="text-sm leading-snug pt-0.5 text-slate-100">
                      <MathText text={opt} />
                    </span>
                  </button>
                  {isWrongSelection && currentFeedback && (
                    <div
                      role="status"
                      aria-live="polite"
                      className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200"
                    >
                      <span className="font-semibold">Correct answer:</span>{' '}
                      <MathText text={currentFeedback.correctAnswer} />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Mode 3: Numerical Challenge */}
        {question.category === 'numerical_challenge' && (
          <div className="space-y-5">
            {question.givenValues && question.givenValues.length > 0 && (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {question.givenValues.map((gv, i) => (
                  <div
                    key={i}
                    className="p-3 rounded-xl bg-slate-50 dark:bg-[#060B18] border border-slate-200 dark:border-slate-800"
                  >
                    <div className="text-xs text-slate-500 dark:text-slate-400">{gv.label}</div>
                    <div className="font-mono text-sm font-bold mt-0.5">
                      {gv.value} {gv.unit}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {question.requiredQuantity && (
              <div className="text-xs font-semibold text-cyan-600 dark:text-cyan-400">
                Required Quantity: {question.requiredQuantity}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3">
              {question.formulaLatex && (
                <button
                  type="button"
                  onClick={() => void handleNumericalHint()}
                  disabled={hintPending || (!showHint && (isAnswerLocked || isTimedOut || submitting))}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:border-cyan-500 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <HelpCircle className="w-3.5 h-3.5 text-cyan-500" />
                  <span>
                    {hintPending
                      ? 'Buying hint...'
                      : showHint
                        ? 'Hide Formula Hint'
                        : `Show Formula Hint (${NUMERICAL_HINT_COST} coins)`}
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowCalc((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:border-cyan-500"
              >
                <Calculator className="w-3.5 h-3.5 text-blue-500" />
                <span>{showCalc ? 'Hide Scientific Calculator' : 'Open Scientific Calculator'}</span>
              </button>
            </div>

            {hintError && (
              <div role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-300">
                {hintError}
              </div>
            )}

            {showHint && question.formulaLatex && (
              <div className="p-4 rounded-xl bg-cyan-500/10 border border-cyan-500/30">
                <div className="text-xs font-semibold text-cyan-700 dark:text-cyan-300 mb-1">Formula Hint</div>
                <MathText latex={question.formulaLatex} block />
              </div>
            )}

            {showCalc && (
              <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#060B18] border border-slate-200 dark:border-slate-800 space-y-3">
                <div className="flex items-center justify-between text-xs font-semibold">
                  <span>Scientific Calculator</span>
                  {calcResult && (
                    <button
                      type="button"
                      onClick={() => setQuestionAnswer(calcResult, currentUnit)}
                      className="text-cyan-600 dark:text-cyan-400 hover:underline"
                    >
                      Use {calcResult} as Answer
                    </button>
                  )}
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={calcExpr}
                    onChange={(e) => setCalcExpr(e.target.value)}
                    placeholder="e.g., sqrt(2 * 9.8 * 10)"
                    className="flex-1 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono"
                  />
                  <button
                    type="button"
                    onClick={evaluateCalc}
                    className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold"
                  >
                    =
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {['sin(', 'cos(', 'tan(', 'sqrt(', 'log(', 'ln(', '^2', 'π', 'e'].map((btn) => (
                    <button
                      key={btn}
                      type="button"
                      onClick={() => setCalcExpr((p) => p + btn)}
                      className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 text-xs font-mono hover:border-cyan-500"
                    >
                      {btn}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => {
                      setCalcExpr('');
                      setCalcResult('');
                    }}
                    className="px-2.5 py-1 rounded border border-red-400/40 text-xs font-mono text-red-500"
                  >
                    AC
                  </button>
                </div>
                {calcResult && (
                  <div className="font-mono text-sm font-bold text-cyan-600 dark:text-cyan-400">
                    Result: {calcResult}
                  </div>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label htmlFor="num-answer" className="block text-xs font-medium mb-1.5">
                  Numerical Answer (decimals or scientific e.g. 1.2e-3)
                </label>
                <input
                  id="num-answer"
                  type="text"
                  value={currentAnswer}
                  disabled={isAnswerLocked || isTimedOut || submitting}
                  onChange={(e) => setQuestionAnswer(e.target.value, currentUnit)}
                  placeholder="Enter numerical value"
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm font-mono"
                />
              </div>
              <div>
                <label htmlFor="num-unit" className="block text-xs font-medium mb-1.5">
                  SI Unit
                </label>
                <select
                  id="num-unit"
                  value={currentUnit}
                  disabled={isAnswerLocked || isTimedOut || submitting}
                  onChange={(e) => setQuestionAnswer(currentAnswer, e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm font-mono"
                >
                  {COMMON_UNITS.map((u) => (
                    <option key={u || 'dimensionless'} value={u}>
                      {u || 'Dimensionless'}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <NumericalScratchpad
              disabled={isAnswerLocked || isTimedOut || submitting}
              storageKey={`physics_arena_rough_work_${session.sessionId}_${question.id}`}
              downloadName={`numeric-challenge-question-${question.id}-rough-work`}
            />
          </div>
        )}

        {/* Mode 5: Match the Formula (Drag-and-Drop + Tap-to-Match) */}
        {question.category === 'match_formula' && question.pairs && (
          <div className="space-y-4">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Drag a definition from the right onto a formula on the left, or tap a formula then tap its matching definition.
            </p>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2.5">
                {question.pairs.leftItems.map((leftItem) => {
                  const matchedRight = parsedPairsMap[leftItem];
                  const isActiveLeft = selectedLeftItem === leftItem;
                  return (
                    <div
                      key={leftItem}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={() => {
                        if (draggedRightItem) {
                          assignFormulaMatch(leftItem, draggedRightItem);
                          setDraggedRightItem(null);
                        }
                      }}
                      className={`p-3.5 rounded-xl border transition-colors ${
                        isActiveLeft
                          ? 'border-cyan-500 bg-cyan-500/10'
                          : matchedRight
                          ? 'border-emerald-500/50 bg-emerald-500/5'
                          : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#060B18]'
                      }`}
                    >
                      <button
                        type="button"
                        disabled={isAnswerLocked || isTimedOut || submitting}
                        onClick={() => setSelectedLeftItem(isActiveLeft ? null : leftItem)}
                        className="w-full text-left font-semibold text-sm"
                      >
                        <MathText text={leftItem} />
                      </button>
                      <div className="mt-2 flex items-center justify-between text-xs">
                        <span className={matchedRight ? 'text-emerald-600 dark:text-emerald-400 font-medium' : 'text-slate-400'}>
                          {matchedRight ? `Matched: ${matchedRight}` : 'Drop or tap to pair'}
                        </span>
                        {matchedRight && (
                          <button
                            type="button"
                            disabled={isAnswerLocked || isTimedOut || submitting}
                            onClick={() => {
                              const copy = { ...parsedPairsMap };
                              delete copy[leftItem];
                              setQuestionAnswer(Object.keys(copy).length ? JSON.stringify(copy) : '');
                            }}
                            className="text-red-500 hover:underline"
                          >
                            Clear
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="space-y-2.5">
                {question.pairs.rightItems.map((rightItem) => {
                  const used = Object.values(parsedPairsMap).includes(rightItem);
                  return (
                    <button
                      key={rightItem}
                      type="button"
                      disabled={isAnswerLocked || isTimedOut || submitting}
                      draggable
                      onDragStart={() => setDraggedRightItem(rightItem)}
                      onClick={() => {
                        if (selectedLeftItem) {
                          assignFormulaMatch(selectedLeftItem, rightItem);
                        }
                      }}
                      className={`w-full p-3.5 rounded-xl border text-left text-sm transition-colors ${
                        used
                          ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                          : selectedLeftItem
                          ? 'border-cyan-500/60 hover:bg-cyan-500/10 cursor-pointer'
                          : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#060B18]'
                      }`}
                    >
                      {rightItem}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {answerError && (
          <div role="alert" className="arena-answer-error">{answerError}</div>
        )}

        {currentFeedback && (
          currentFeedback.answerStatus === 'correct'
            ? <CorrectAnswerAnimation
                feedback={currentFeedback}
                animate={feedbackAnimationQuestionId === question.id}
              />
            : <WrongAnswerAnimation
                feedback={currentFeedback}
                animate={feedbackAnimationQuestionId === question.id}
                showCorrectAnswer={
                  question.category === 'equation_challenge' ||
                  question.category === 'numerical_challenge' ||
                  question.category === 'match_formula'
                }
              />
        )}

        {(question.category === 'equation_challenge' ||
          question.category === 'numerical_challenge' ||
          question.category === 'match_formula') &&
          !currentFeedback && (
            <button
              type="button"
              disabled={isAnswerLocked || isTimedOut || submitting}
              onClick={() => void checkAnswer(currentAnswer, currentUnit)}
              className="arena-button-primary inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-xs font-semibold disabled:opacity-50"
            >
              {checkingByQuestion[question.id] ? 'Checking answer…' : 'Check Answer'}
            </button>
          )}

        {/* Navigation & Submit */}
        <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={currentIdx === 0 || isAnswerLocked}
              onClick={() => {
                if (advanceTimerRef.current !== null) {
                  window.clearTimeout(advanceTimerRef.current);
                }
                advanceTimerRef.current = window.setTimeout(() => {
                  setCurrentIdx((i) => Math.min(session.questions.length - 1, i + 1));
                  advanceTimerRef.current = null;
                }, 2000);
              }}
              className="arena-button-secondary inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold disabled:opacity-40"
            >
              <ChevronLeft className="w-4 h-4" />
              <span>Previous</span>
            </button>
          </div>

          <button
            type="button"
            disabled={submitting || Object.keys(checkingByQuestion).some((id) => checkingByQuestion[Number(id)])}
            onClick={handleFinalSubmit}
            className="arena-button-primary inline-flex items-center gap-2 px-5 py-2.5 rounded-lg text-xs font-semibold disabled:opacity-60"
          >
            <Send className="w-3.5 h-3.5" />
            <span>{submitting ? 'Grading on Server...' : 'Submit Challenge'}</span>
          </button>
        </div>
      </div>

      {/* Question Navigator Strip */}
      <div className="arena-panel rounded-2xl p-4">
        <div className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-2.5">
          Question Navigator
        </div>
        <div className="flex flex-wrap gap-1.5">
          {session.questions.map((q, idx) => {
            const isCurrent = idx === currentIdx;
            const isAnswered = Boolean(answers[q.id]?.value);
            return (
              <button
                key={q.id}
                type="button"
                aria-current={isCurrent ? 'step' : undefined}
                onClick={() => setCurrentIdx(idx)}
                className={`arena-question-nav-button w-8 h-8 rounded-lg font-mono text-xs font-bold transition-colors ${
                  isCurrent
                    ? 'bg-blue-600 text-white'
                    : isAnswered
                    ? 'bg-cyan-500/20 text-cyan-700 dark:text-cyan-300 border border-cyan-500/40'
                    : 'bg-slate-100 dark:bg-slate-900 text-slate-600 dark:text-slate-400'
                }`}
              >
                {idx + 1}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
