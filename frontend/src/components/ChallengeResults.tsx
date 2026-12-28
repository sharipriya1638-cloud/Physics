import { useEffect, useState } from 'react';
import { Award, CheckCircle2, Coins, MinusCircle, RotateCcw, XCircle } from 'lucide-react';
import { ChallengeVictoryAnimation, GameSoundToggle, playGameSound } from './GameEffects';
import { MathText } from './MathText';
import {
  CHALLENGE_CATEGORY_LABELS,
  formatChallengeAnswerForDisplay,
} from '../shared/physicsRules';
import type { ChallengeResultSummary } from '../shared/types';

interface ChallengeResultsProps {
  result: ChallengeResultSummary;
  onBackToDashboard: () => void;
  onPlayAgain: () => void;
}

export function ChallengeResults({
  result,
  onBackToDashboard,
  onPlayAgain,
}: ChallengeResultsProps) {
  const [showDetailedResults, setShowDetailedResults] = useState(false);
  const [celebrationPlayed, setCelebrationPlayed] = useState(false);

  useEffect(() => {
    playGameSound('victory');
    const timer = window.setTimeout(() => setCelebrationPlayed(true), 1200);
    return () => window.clearTimeout(timer);
  }, []);

  if (!showDetailedResults) {
    return (
      <div className="arena-screen arena-results-shell">
        <div className="arena-results-sound"><GameSoundToggle /></div>
        <ChallengeVictoryAnimation
          result={result}
          animate={!celebrationPlayed}
          onViewResults={() => {
            setCelebrationPlayed(true);
            setShowDetailedResults(true);
          }}
          onPlayAgain={onPlayAgain}
          onBackToDashboard={onBackToDashboard}
        />
      </div>
    );
  }

  return (
    <div className="arena-screen max-w-5xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      {/* Top Score Summary */}
      <section className="arena-panel rounded-2xl p-6 sm:p-8 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="text-xs font-medium text-cyan-600 dark:text-cyan-400">
              {CHALLENGE_CATEGORY_LABELS[result.category]} · {result.academicYearName} · {result.unitName}
            </div>
            <h1 className="font-display text-2xl sm:text-3xl font-bold mt-1">
              Challenge Results
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <GameSoundToggle />
            <button
              type="button"
              onClick={() => setShowDetailedResults(false)}
              className="arena-button-secondary px-4 py-2 rounded-lg text-xs font-semibold"
            >
              Victory Screen
            </button>
            <button
              type="button"
              onClick={onPlayAgain}
              className="arena-button-secondary inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Configure Another</span>
            </button>
            <button
              type="button"
              onClick={onBackToDashboard}
              className="arena-button-primary px-4 py-2 rounded-lg text-xs font-semibold"
            >
              Return to Dashboard
            </button>
          </div>
        </div>

        {result.syncStatus === 'pending_sync' && (
          <div
            role="status"
            className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs sm:text-sm text-amber-700 dark:text-amber-300"
          >
            Offline Result · Pending Sync — Saved locally and queued for synchronization. Your official points, coin rewards, and leaderboard rank will update automatically once connectivity returns.
          </div>
        )}

        {/* Academic Marks vs Gamification Points separated cleanly */}
        <div className={`grid grid-cols-2 gap-4 ${result.coinsEarned === undefined ? 'sm:grid-cols-4' : 'sm:grid-cols-5'}`}>
          <div className="arena-stat-card p-4 rounded-xl">
            <div className="text-xs text-slate-500 dark:text-slate-400">Academic Marks</div>
            <div className="font-mono text-2xl font-bold tabular-nums mt-1">
              {result.academicMarks} / {result.maxAcademicMarks}
            </div>
          </div>
          <div className="arena-stat-card p-4 rounded-xl">
            <div className="text-xs text-slate-500 dark:text-slate-400">Gamification Points</div>
            <div className="font-mono text-2xl font-bold tabular-nums text-cyan-600 dark:text-cyan-400 mt-1">
              +{result.pointsAwarded}
            </div>
            {result.dailyBonusPoints > 0 && (
              <div className="text-xs text-emerald-600 dark:text-emerald-400 mt-0.5">
                Includes +{result.dailyBonusPoints} daily bonus
              </div>
            )}
          </div>
          {result.coinsEarned !== undefined && (
            <div className="arena-stat-card p-4 rounded-xl">
              <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                <Coins className="h-3.5 w-3.5 text-yellow-400" />
                Coins Earned
              </div>
              <div className="font-mono text-2xl font-bold tabular-nums text-yellow-500 dark:text-yellow-300 mt-1">
                +{result.coinsEarned}
              </div>
            </div>
          )}
          <div className="arena-stat-card p-4 rounded-xl">
            <div className="text-xs text-slate-500 dark:text-slate-400">Accuracy</div>
            <div className="font-mono text-2xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400 mt-1">
              {result.accuracyPct}%
            </div>
          </div>
          <div className="arena-stat-card p-4 rounded-xl">
            <div className="text-xs text-slate-500 dark:text-slate-400">Time Taken</div>
            <div className="font-mono text-2xl font-bold tabular-nums mt-1">
              {result.timeTakenSeconds}s
            </div>
          </div>
        </div>

        <div className="text-xs font-mono text-slate-500 dark:text-slate-400 flex flex-wrap gap-4">
          <span>Correct ({result.correctCount} × 50 = {result.correctCount * 50} pts)</span>
          <span>Wrong ({result.wrongCount} × 10 = {result.wrongCount * 10} pts)</span>
          <span>Unanswered ({result.unansweredCount} × 0 = 0 pts)</span>
        </div>

        {result.newlyUnlockedAchievements.length > 0 && (
          <div className="p-4 rounded-xl bg-cyan-500/10 border border-cyan-500/30 space-y-2">
            <div className="flex items-center gap-2 text-xs font-bold text-cyan-700 dark:text-cyan-300">
              <Award className="w-4 h-4" />
              <span>New Achievements Unlocked</span>
            </div>
            <div className="flex flex-wrap gap-4">
              {result.newlyUnlockedAchievements.map((a) => (
                <div key={a.code} className="text-xs">
                  <span className="font-semibold">{a.title}</span> — {a.description}
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Detailed Question-by-Question Analysis */}
      <section className="space-y-4">
        <h2 className="font-display text-xl font-bold">Explanations & Step-by-Step Analysis</h2>

        {result.answers.map((ans, idx) => (
          <div
            key={ans.questionId}
            className="arena-panel rounded-2xl p-5 sm:p-6 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold">
                {ans.answerStatus === 'correct' ? (
                  <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                    <CheckCircle2 className="w-4 h-4" />
                    Correct
                  </span>
                ) : ans.answerStatus === 'wrong' ? (
                  <span className="inline-flex items-center gap-1 text-red-600 dark:text-red-400">
                    <XCircle className="w-4 h-4" />
                    Incorrect
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-slate-500">
                    <MinusCircle className="w-4 h-4" />
                    Unanswered
                  </span>
                )}
                <span className="text-slate-400">·</span>
                <span className="text-slate-500">Question {idx + 1}</span>
              </div>
              <span className="font-mono text-xs font-bold tabular-nums text-cyan-600 dark:text-cyan-400">
                +{ans.pointsEarned} pts
              </span>
            </div>

            <div className="text-sm sm:text-base font-medium">
              <MathText text={ans.prompt} />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="arena-stat-card p-3 rounded-xl">
                <div className="text-slate-500 dark:text-slate-400">Your Answer</div>
                <div className="font-semibold mt-0.5 break-words">
                  <MathText text={formatChallengeAnswerForDisplay(ans.category, ans.selectedAnswer)} />
                </div>
              </div>
              <div className="arena-correct-reveal p-3 rounded-xl">
                <div className="text-emerald-700 dark:text-emerald-400">Correct Answer</div>
                <div className="font-semibold mt-0.5 break-words">
                  <MathText text={formatChallengeAnswerForDisplay(ans.category, ans.correctAnswer)} />
                </div>
              </div>
            </div>

            {ans.formulaLatex && (
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#060B18] border border-slate-200 dark:border-slate-800 overflow-x-auto">
                <div className="text-xs text-slate-500 mb-1">Formula</div>
                <MathText latex={ans.formulaLatex} />
              </div>
            )}

            <div className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              <span className="font-semibold">Explanation: </span>
              <MathText text={ans.explanation} />
            </div>

            {ans.stepByStep && ans.stepByStep.length > 0 && (
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1">
                <div className="text-xs font-semibold text-cyan-600 dark:text-cyan-400">
                  Step-by-Step Solution
                </div>
                <ol className="list-decimal list-inside space-y-1 text-xs text-slate-600 dark:text-slate-300">
                  {ans.stepByStep.map((step, sIdx) => (
                    <li key={sIdx}>
                      <MathText text={step} />
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </div>
        ))}
      </section>
    </div>
  );
}
