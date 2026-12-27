import { useEffect, useRef, useState } from 'react';
import { Check, Settings2, Volume2, VolumeX, X } from 'lucide-react';
import { formatChallengeAnswerForDisplay } from '../shared/physicsRules';
import type { ChallengeAnswerFeedback, ChallengeResultSummary } from '../shared/types';

type BurstKind = 'correct' | 'wrong' | 'victory';
type SoundKind = BurstKind;
type AnswerFeedbackKind = Extract<SoundKind, 'correct' | 'wrong'>;

let gameAudioContext: AudioContext | null = null;
let activeOscillators: OscillatorNode[] = [];
let activeGainNodes: GainNode[] = [];

const SOUND_PREFERENCE_KEY = 'physics_arena_game_sound';
const VIBRATION_PREFERENCE_KEY = 'physics_arena_game_vibration';
const MASTER_VOLUME_PREFERENCE_KEY = 'physics_arena_game_volume';

export interface GameFeedbackPreferences {
  soundEnabled: boolean;
  vibrationEnabled: boolean;
  masterVolume: number;
}

let inMemoryPreferences: GameFeedbackPreferences = {
  soundEnabled: true,
  vibrationEnabled: true,
  masterVolume: 70,
};

export function getGameFeedbackPreferences(): GameFeedbackPreferences {
  try {
    inMemoryPreferences = {
      soundEnabled: localStorage.getItem(SOUND_PREFERENCE_KEY) !== 'off',
      vibrationEnabled: localStorage.getItem(VIBRATION_PREFERENCE_KEY) !== 'off',
      masterVolume: (() => {
        const stored = Number(localStorage.getItem(MASTER_VOLUME_PREFERENCE_KEY));
        return Number.isFinite(stored) && stored >= 0 && stored <= 100 ? stored : 70;
      })(),
    };
    return inMemoryPreferences;
  } catch {
    return inMemoryPreferences;
  }
}

export function saveGameFeedbackPreferences(preferences: GameFeedbackPreferences): void {
  inMemoryPreferences = preferences;
  try {
    localStorage.setItem(SOUND_PREFERENCE_KEY, preferences.soundEnabled ? 'on' : 'off');
    localStorage.setItem(VIBRATION_PREFERENCE_KEY, preferences.vibrationEnabled ? 'on' : 'off');
    localStorage.setItem(MASTER_VOLUME_PREFERENCE_KEY, String(preferences.masterVolume));
  } catch {
    return;
  }
}

export function initializeAudio(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioContextConstructor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioContextConstructor) {
    if (import.meta.env.DEV) console.warn('[Audio] Web Audio API is unavailable.');
    return null;
  }

  try {
    gameAudioContext ??= new AudioContextConstructor();
  } catch (error) {
    if (import.meta.env.DEV) console.warn('[Audio] Initialization failed.', error);
    return null;
  }

  if (import.meta.env.DEV) {
    console.debug('[Audio] Initialized.', { state: gameAudioContext.state });
  }
  return gameAudioContext;
}

export async function unlockGameAudio(): Promise<boolean> {
  const context = initializeAudio();
  if (!context) return false;
  try {
    if (context.state === 'suspended') {
      await context.resume();
    }
    if (import.meta.env.DEV) {
      console.debug('[Audio] Context ready.', { state: context.state });
    }
    return context.state === 'running';
  } catch (error) {
    if (import.meta.env.DEV) console.warn('[Audio] Resume failed.', error);
    return false;
  }
}

export function stopAllSounds(): void {
  activeOscillators.forEach((oscillator) => {
    try {
      oscillator.stop();
    } catch {
      // The oscillator may already have stopped.
    }
  });
  activeOscillators = [];
  activeGainNodes.forEach((gain) => {
    try {
      gain.disconnect();
    } catch {
      // The gain node may already be disconnected.
    }
  });
  activeGainNodes = [];
}

export function setSoundEnabled(enabled: boolean): void {
  const next = { ...getGameFeedbackPreferences(), soundEnabled: enabled };
  saveGameFeedbackPreferences(next);
  if (!enabled) stopAllSounds();
}

export async function playCorrectSound(preview = false): Promise<boolean> {
  return playGameSound('correct', preview);
}

export async function playWrongSound(preview = false): Promise<boolean> {
  return playGameSound('wrong', preview);
}

export async function testAudio(): Promise<boolean> {
  return playCorrectSound(true);
}

export async function playGameSound(kind: SoundKind, preview = false): Promise<boolean> {
  const preferences = getGameFeedbackPreferences();
  if (!preview && !preferences.soundEnabled) return false;
  if (preview && !preferences.soundEnabled) return false;
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return false;

  const context = initializeAudio();
  if (!context) return false;
  if (context.state !== 'running') {
    const resumed = await unlockGameAudio();
    if (!resumed) return false;
  }

  stopAllSounds();
  const masterGain = preferences.masterVolume / 100;
  const notes =
    kind === 'wrong'
      ? [
          { frequency: 260, duration: 0.18, delay: 0 },
          { frequency: 185, duration: 0.23, delay: 0.16 },
        ]
      : kind === 'victory'
      ? [
          { frequency: 523, duration: 0.18, delay: 0 },
          { frequency: 659, duration: 0.18, delay: 0.13 },
          { frequency: 784, duration: 0.18, delay: 0.26 },
          { frequency: 1047, duration: 0.26, delay: 0.39 },
        ]
      : [
          { frequency: 587, duration: 0.19, delay: 0 },
          { frequency: 784, duration: 0.21, delay: 0.17 },
        ];

  if (import.meta.env.DEV) console.debug('[Audio] Playback request.', { kind, state: context.state });
  const now = context.currentTime;
  let scheduled = false;
  notes.forEach(({ frequency, duration, delay }) => {
    try {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      const start = now + delay;
      oscillator.type = kind === 'wrong' ? 'triangle' : 'sine';
      oscillator.frequency.setValueAtTime(frequency, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(
        Math.max(0.0001, (kind === 'wrong' ? 0.06 : 0.09) * masterGain),
        start + 0.025
      );
      gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start(start);
      oscillator.stop(start + duration + 0.01);
      activeOscillators.push(oscillator);
      activeGainNodes.push(gain);
      oscillator.addEventListener('ended', () => {
        activeOscillators = activeOscillators.filter((active) => active !== oscillator);
        activeGainNodes = activeGainNodes.filter((active) => active !== gain);
        oscillator.disconnect();
        gain.disconnect();
      }, { once: true });
      scheduled = true;
    } catch (error) {
      if (import.meta.env.DEV) console.warn('[Audio] Playback error.', error);
    }
  });
  return scheduled;
}

export function vibrateForGameFeedback(kind: AnswerFeedbackKind): boolean {
  if (!getGameFeedbackPreferences().vibrationEnabled || typeof navigator === 'undefined') return false;
  try {
    if (typeof navigator.vibrate !== 'function') return false;
    return navigator.vibrate(kind === 'correct' ? [80, 50, 80] : [180]);
  } catch {
    return false;
  }
}

export function playAnswerFeedback(kind: AnswerFeedbackKind): void {
  void playGameSound(kind);
  vibrateForGameFeedback(kind);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('physics-arena:answer-feedback', { detail: { kind } }));
  }
}

export function GameFeedbackOverlay() {
  const [feedback, setFeedback] = useState<{ kind: AnswerFeedbackKind; id: number } | null>(null);
  const nextIdRef = useRef(0);

  useEffect(() => {
    const handleFeedback = (event: Event) => {
      const detail = (event as CustomEvent<{ kind: AnswerFeedbackKind }>).detail;
      if (detail?.kind !== 'correct' && detail?.kind !== 'wrong') return;
      nextIdRef.current += 1;
      setFeedback({ kind: detail.kind, id: nextIdRef.current });
    };
    window.addEventListener('physics-arena:answer-feedback', handleFeedback);
    return () => window.removeEventListener('physics-arena:answer-feedback', handleFeedback);
  }, []);

  useEffect(() => {
    if (!feedback) return;
    const timeout = window.setTimeout(() => setFeedback(null), 900);
    return () => window.clearTimeout(timeout);
  }, [feedback]);

  if (!feedback) return null;
  const isCorrect = feedback.kind === 'correct';
  return (
    <div
      key={feedback.id}
      role={isCorrect ? 'status' : 'alert'}
      aria-live={isCorrect ? 'polite' : 'assertive'}
      className={`arena-feedback-overlay ${isCorrect ? 'arena-feedback-overlay-correct' : 'arena-feedback-overlay-wrong'}`}
    >
      <span>{isCorrect ? 'Correct answer!' : 'Incorrect answer'}</span>
    </div>
  );
}

export function GameFeedbackSettings() {
  const [preferences, setPreferences] = useState(getGameFeedbackPreferences);
  const [vibrationAvailable, setVibrationAvailable] = useState<boolean | null>(null);

  const updatePreference = (key: 'soundEnabled' | 'vibrationEnabled') => {
    const next = { ...preferences, [key]: !preferences[key] };
    setPreferences(next);
    saveGameFeedbackPreferences(next);
    if (key === 'soundEnabled' && next.soundEnabled) void unlockGameAudio();
  };

  const updateMasterVolume = (masterVolume: number) => {
    const next = { ...preferences, masterVolume };
    setPreferences(next);
    saveGameFeedbackPreferences(next);
  };

  const testVibration = () => {
    setVibrationAvailable(vibrateForGameFeedback('correct'));
  };

  return (
    <details open className="game-feedback-settings rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1528]">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 text-sm font-semibold">
        <Settings2 className="h-4 w-4 text-cyan-500" />
        Sound & vibration settings
      </summary>
      <div className="space-y-4 border-t border-slate-200 px-4 py-4 dark:border-slate-800">
        <div className="flex flex-wrap gap-3">
          {([
            ['soundEnabled', 'Sound effects'],
            ['vibrationEnabled', 'Vibration'],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="switch"
              aria-checked={preferences[key]}
              onClick={() => updatePreference(key)}
              className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-slate-200 px-3 text-xs font-semibold dark:border-slate-700"
            >
              {key === 'soundEnabled' ? (
                preferences[key] ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />
              ) : null}
              {label}: {preferences[key] ? 'On' : 'Off'}
            </button>
          ))}
        </div>
        <label className="flex items-center gap-3 text-xs font-semibold">
          <span className="w-24">Master volume</span>
          <input
            type="range"
            min={0}
            max={100}
            value={preferences.masterVolume}
            onChange={(event) => updateMasterVolume(Number(event.target.value))}
            className="w-full max-w-xs accent-cyan-500"
          />
          <span className="w-10 text-right font-mono">{preferences.masterVolume}%</span>
        </label>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => playGameSound('correct', true)} className="arena-button-secondary px-3 py-2 text-xs">
            Test correct sound
          </button>
          <button type="button" onClick={() => playGameSound('wrong', true)} className="arena-button-secondary px-3 py-2 text-xs">
            Test wrong sound
          </button>
          <button type="button" onClick={testVibration} className="arena-button-secondary px-3 py-2 text-xs">
            Test vibration
          </button>
        </div>
        <p role="status" className="text-xs font-medium text-cyan-600 dark:text-cyan-400">
          {preferences.soundEnabled ? 'Sound enabled' : 'Sound disabled'}
        </p>
        {vibrationAvailable === false && (
          <p role="status" className="text-xs text-slate-500">
            Vibration is unavailable or disabled on this device.
          </p>
        )}
      </div>
    </details>
  );
}

export function GameSoundToggle() {
  const [enabled, setEnabled] = useState(() => getGameFeedbackPreferences().soundEnabled);

  const toggle = () => {
    const next = !enabled;
    setEnabled(next);
    saveGameFeedbackPreferences({ ...getGameFeedbackPreferences(), soundEnabled: next });
    if (next) unlockGameAudio();
  };

  return (
    <button
      type="button"
      onClick={toggle}
      aria-pressed={enabled}
      aria-label={enabled ? 'Mute game sounds' : 'Enable game sounds'}
      className="arena-sound-toggle"
    >
      {enabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
      <span>{enabled ? 'Sound on' : 'Sound off'}</span>
    </button>
  );
}

function ParticleBurst({ kind, animate }: { kind: BurstKind; animate: boolean }) {
  useEffect(() => {
    if (!animate) return;
    const canvas = document.querySelector<HTMLCanvasElement>(`[data-burst="${kind}"]`);
    const context = canvas?.getContext('2d');
    if (!canvas || !context || document.hidden) return;
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduceMotion) return;

    const resize = () => {
      const bounds = canvas.getBoundingClientRect();
      const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.round(bounds.width * pixelRatio));
      canvas.height = Math.max(1, Math.round(bounds.height * pixelRatio));
      context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize);

    const bounds = canvas.getBoundingClientRect();
    const palette =
      kind === 'wrong'
        ? ['#fb334f', '#ff6947', '#ff9c6e']
        : kind === 'victory'
        ? ['#facc15', '#4ade80', '#a3e635', '#67e8f9']
        : ['#4ade80', '#a3e635', '#bbf7d0', '#facc15'];
    const particles = Array.from({ length: kind === 'victory' ? 68 : 40 }, () => {
      const angle = Math.random() * Math.PI * 2;
      const speed = 0.8 + Math.random() * (kind === 'victory' ? 3.2 : 2.8);
      return {
        x: bounds.width / 2,
        y: bounds.height / 2,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - (kind === 'victory' ? 0.7 : 0),
        size: 1.5 + Math.random() * 3.5,
        color: palette[Math.floor(Math.random() * palette.length)],
        life: 0.7 + Math.random() * 0.3,
      };
    });

    let frame = 0;
    let animationId = 0;
    const startedAt = performance.now();
    const draw = (timestamp: number) => {
      const elapsed = timestamp - startedAt;
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      context.clearRect(0, 0, width, height);
      const waveProgress = Math.min(1, elapsed / 560);
      context.beginPath();
      context.arc(width / 2, height / 2, 8 + waveProgress * Math.max(width, height) * 0.36, 0, Math.PI * 2);
      context.strokeStyle =
        kind === 'wrong'
          ? `rgba(248, 70, 82, ${Math.max(0, 0.72 - waveProgress)})`
          : `rgba(74, 222, 128, ${Math.max(0, 0.62 - waveProgress)})`;
      context.lineWidth = 2.5;
      context.stroke();

      particles.forEach((particle) => {
        particle.x += particle.vx;
        particle.y += particle.vy;
        particle.vy += kind === 'victory' ? 0.018 : 0.025;
        particle.vx *= 0.986;
        particle.vy *= 0.986;
        particle.life -= 0.009;
        if (particle.life <= 0) return;
        context.globalAlpha = Math.min(1, particle.life);
        context.shadowBlur = 12;
        context.shadowColor = particle.color;
        context.fillStyle = particle.color;
        context.beginPath();
        context.arc(particle.x, particle.y, particle.size, 0, Math.PI * 2);
        context.fill();
      });
      context.globalAlpha = 1;
      context.shadowBlur = 0;

      if (elapsed < 1050 && frame < 80) {
        frame += 1;
        animationId = requestAnimationFrame(draw);
      } else {
        context.clearRect(0, 0, width, height);
      }
    };
    animationId = requestAnimationFrame(draw);

    return () => {
      cancelAnimationFrame(animationId);
      window.removeEventListener('resize', resize);
    };
  }, [kind, animate]);

  return animate
    ? <canvas data-burst={kind} aria-hidden="true" className="arena-particle-canvas" />
    : null;
}

export function PointsEarnedAnimation({
  points,
  animate = true,
}: {
  points: number;
  animate?: boolean;
}) {
  return (
    <span key={points} className={`arena-points-earned ${animate ? '' : 'arena-animation-static'}`}>
      +{points} POINTS
    </span>
  );
}

export function CorrectAnswerAnimation({
  feedback,
  animate = true,
}: {
  feedback: ChallengeAnswerFeedback;
  animate?: boolean;
}) {
  return (
    <div role="status" className={`arena-feedback-panel arena-feedback-correct ${animate ? '' : 'arena-animation-static'}`}>
      <ParticleBurst kind="correct" animate={animate} />
      <span className="arena-feedback-icon"><Check className="w-5 h-5" /></span>
      <div className="min-w-0">
        <div className="arena-feedback-title">CORRECT ANSWER!</div>
        <div className="arena-feedback-detail">Your answer is right.</div>
      </div>
      <PointsEarnedAnimation points={feedback.pointsEarned} animate={animate} />
    </div>
  );
}

export function WrongAnswerAnimation({
  feedback,
  animate = true,
  showCorrectAnswer = true,
}: {
  feedback: ChallengeAnswerFeedback;
  animate?: boolean;
  showCorrectAnswer?: boolean;
}) {
  return (
    <div role="status" className={`arena-feedback-panel arena-feedback-wrong ${animate ? '' : 'arena-animation-static'}`}>
      <ParticleBurst kind="wrong" animate={animate} />
      <span className="arena-feedback-icon"><X className="w-5 h-5" /></span>
      <div className="min-w-0 flex-1">
        <div className="arena-feedback-title">WRONG ANSWER!</div>
        {showCorrectAnswer && (
          <div className="arena-feedback-detail">
            Correct answer:{' '}
            <strong>
              {formatChallengeAnswerForDisplay(feedback.category, feedback.correctAnswer)}
            </strong>
          </div>
        )}
        {feedback.explanation && <p className="arena-feedback-explanation">{feedback.explanation}</p>}
      </div>
      <PointsEarnedAnimation points={feedback.pointsEarned} animate={animate} />
    </div>
  );
}

export function TimerWarningAnimation({ expired = false }: { expired?: boolean }) {
  return (
    <span className={`arena-timer-warning ${expired ? 'arena-timer-expired' : ''}`}>
      {expired ? 'TIME EXPIRED' : 'HURRY'}
    </span>
  );
}

export function ChallengeVictoryAnimation({
  result,
  onViewResults,
  onPlayAgain,
  onBackToDashboard,
  animate = true,
}: {
  result: ChallengeResultSummary;
  onViewResults: () => void;
  onPlayAgain: () => void;
  onBackToDashboard: () => void;
  animate?: boolean;
}) {
  return (
    <section className="arena-victory-screen">
      <ParticleBurst kind="victory" animate={animate} />
      <div className="arena-victory-content">
        <div className="arena-victory-trophy" aria-hidden="true">🏆</div>
        <div className="arena-victory-kicker">MISSION COMPLETE · {result.accuracyPct}% ACCURACY</div>
        <h1 className="arena-victory-heading">CHALLENGE COMPLETED!</h1>
        <p className="arena-victory-subtitle">
          {result.correctCount === result.questionCount
            ? 'A flawless run. Your physics mastery is shining.'
            : 'Every challenge is another step toward mastery.'}
        </p>

        <div className="arena-victory-stats">
          <div><strong>{result.academicMarks}/{result.maxAcademicMarks}</strong><span>Final score</span></div>
          <div><strong>{result.correctCount}</strong><span>Correct</span></div>
          <div><strong>{result.wrongCount}</strong><span>Wrong</span></div>
          <div><strong>{result.unansweredCount}</strong><span>Unanswered</span></div>
          <div><strong>+{result.pointsAwarded}</strong><span>Points earned</span></div>
        </div>
        {result.dailyBonusPoints > 0 && (
          <div className="arena-victory-bonus">Includes +{result.dailyBonusPoints} daily bonus points</div>
        )}
        {result.syncStatus === 'pending_sync' && (
          <div className="arena-victory-pending" role="status">
            Saved offline. Points and leaderboard status will sync when you reconnect.
          </div>
        )}

        <div className="arena-victory-actions">
          <button type="button" className="arena-button-primary" onClick={onViewResults}>View Results</button>
          <button type="button" className="arena-button-secondary" onClick={onPlayAgain}>Play Again</button>
          <button type="button" className="arena-button-secondary" onClick={onBackToDashboard}>
            Back to Dashboard
          </button>
        </div>
      </div>
    </section>
  );
}
