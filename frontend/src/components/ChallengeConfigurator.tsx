import { useMemo, useState } from 'react';
import { ArrowLeft, Play } from 'lucide-react';
import {
  ALLOWED_QUESTION_COUNTS,
  CHALLENGE_CATEGORY_LABELS,
  NUMERICAL_CHALLENGE_TIMER_OPTIONS,
} from '../shared/physicsRules';
import type {
  AcademicYear,
  ChallengeCategory,
  ChallengeConfig,
  ChallengeMode,
  Difficulty,
  PhysicsUnit,
} from '../shared/types';

interface ChallengeConfiguratorProps {
  initialCategory: ChallengeCategory;
  challengeMode?: ChallengeMode;
  defaultYearId: number;
  years: AcademicYear[];
  units: PhysicsUnit[];
  permittedSettings?: {
    allowedCounts: number[];
    minTimerSeconds: number;
    maxTimerSeconds: number;
    defaultTimerSeconds: number;
  };
  loading: boolean;
  error: string;
  onBack: () => void;
  onStart: (config: ChallengeConfig) => void;
}

export function ChallengeConfigurator({
  initialCategory,
  challengeMode,
  defaultYearId,
  years,
  units,
  permittedSettings,
  loading,
  error,
  onBack,
  onStart,
}: ChallengeConfiguratorProps) {
  const defaultTimerSeconds =
    initialCategory === 'physics_quiz' ? 15 : permittedSettings?.defaultTimerSeconds ?? 15;
  const category = initialCategory;
  const [numericalTimerSeconds, setNumericalTimerSeconds] =
    useState<(typeof NUMERICAL_CHALLENGE_TIMER_OPTIONS)[number]>(15);
  const timerSeconds =
    category === 'numerical_challenge' ? numericalTimerSeconds : defaultTimerSeconds;
  const [academicYearId, setAcademicYearId] = useState<number>(defaultYearId || years[0]?.id || 1);
  const [unitId, setUnitId] = useState<number | 'all'>('all');
  const [difficulty, setDifficulty] = useState<Difficulty>('mixed');
  const [questionCount, setQuestionCount] = useState<10 | 15 | 20>(10);

  const yearUnits = useMemo(
    () => units.filter((u) => u.academicYearId === academicYearId),
    [units, academicYearId]
  );

  const selectedYear = years.find((y) => y.id === academicYearId);
  const selectedUnit =
    unitId === 'all' ? null : yearUnits.find((u) => u.id === unitId);

  const allowedCounts = (permittedSettings?.allowedCounts ?? ALLOWED_QUESTION_COUNTS).filter(
    (count): count is 10 | 15 | 20 => count === 10 || count === 15 || count === 20
  );

  return (
    <div className="arena-screen max-w-5xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={onBack}
          className="arena-button-secondary inline-flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-semibold"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to Dashboard</span>
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Configurator Controls */}
        <div className="arena-panel lg:col-span-8 rounded-2xl p-6 space-y-6">
          <div>
            <h1 className="font-display text-2xl font-bold">Configure Challenge Session</h1>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
              Customize your academic syllabus scope and difficulty.
            </p>
          </div>

          {error && (
            <div role="alert" className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-sm text-red-600 dark:text-red-300">
              {error}
            </div>
          )}

          {/* 1. Academic Year */}
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              1. Academic Year
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {years.map((y) => (
                <button
                  key={y.id}
                  type="button"
                  onClick={() => {
                    setAcademicYearId(y.id);
                    setUnitId('all');
                  }}
                  className={`px-3.5 py-2.5 rounded-lg text-xs font-semibold border transition-colors ${
                    academicYearId === y.id
                      ? 'border-cyan-500 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300'
                      : 'border-slate-200 dark:border-slate-800 hover:border-slate-400'
                  }`}
                >
                  {y.name}
                </button>
              ))}
            </div>
          </div>

          {/* 2. Physics Unit */}
          <div className="space-y-2">
            <label htmlFor="unit-select" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              2. Physics Unit ({selectedYear?.name})
            </label>
            <select
              id="unit-select"
              value={unitId === 'all' ? 'all' : String(unitId)}
              onChange={(e) => setUnitId(e.target.value === 'all' ? 'all' : Number(e.target.value))}
              className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm"
            >
              <option value="all">All Units Combined</option>
              {yearUnits.map((u) => (
                <option key={u.id} value={u.id}>
                  Unit {u.unitNumber}: {u.name}
                </option>
              ))}
            </select>
          </div>

          {/* 3. Difficulty & 4. Question Count */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                3. Difficulty Level
              </label>
              <div className="grid grid-cols-2 gap-2">
                {(['easy', 'medium', 'difficult', 'mixed'] as Difficulty[]).map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setDifficulty(d)}
                    className={`px-3 py-2 rounded-lg text-xs font-semibold capitalize border transition-colors ${
                      difficulty === d
                        ? 'border-cyan-500 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300'
                        : 'border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    {d}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                4. Question Count
              </label>
              <div className="flex flex-wrap gap-2">
                {allowedCounts.map((cnt) => (
                  <button
                    key={cnt}
                    type="button"
                    onClick={() => setQuestionCount(cnt)}
                    className={`px-3.5 py-2 rounded-lg text-xs font-mono font-bold border transition-colors ${
                      questionCount === cnt
                        ? 'border-cyan-500 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300'
                        : 'border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    {cnt}
                  </button>
                ))}
              </div>
            </div>

            {category === 'numerical_challenge' && (
              <div className="space-y-2">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  5. Time per Question
                </label>
                <div className="flex flex-wrap gap-2">
                  {NUMERICAL_CHALLENGE_TIMER_OPTIONS.map((seconds) => (
                    <button
                      key={seconds}
                      type="button"
                      aria-pressed={numericalTimerSeconds === seconds}
                      onClick={() => setNumericalTimerSeconds(seconds)}
                      className={`px-3.5 py-2 rounded-lg text-xs font-mono font-bold border transition-colors ${
                        numericalTimerSeconds === seconds
                          ? 'border-cyan-500 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300'
                          : 'border-slate-200 dark:border-slate-800'
                      }`}
                    >
                      {seconds}s
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Right Summary Panel */}
        <aside className="arena-panel lg:col-span-4 rounded-2xl p-6 space-y-5">
          <h2 className="font-display text-lg font-bold">Challenge Summary</h2>

          <dl className="space-y-3 text-sm">
            <div className="flex justify-between gap-2">
              <dt className="text-slate-500 dark:text-slate-400">Academic Year</dt>
              <dd className="font-semibold text-right">{selectedYear?.name}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-slate-500 dark:text-slate-400">Physics Unit</dt>
              <dd className="font-semibold text-right">
                {selectedUnit ? `Unit ${selectedUnit.unitNumber}: ${selectedUnit.name}` : 'All Units'}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-slate-500 dark:text-slate-400">Category</dt>
              <dd className="font-semibold text-right">
                {challengeMode === 'formula' ? 'Formula Challenge' : CHALLENGE_CATEGORY_LABELS[category]}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-slate-500 dark:text-slate-400">Difficulty</dt>
              <dd className="font-semibold capitalize">{difficulty}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-slate-500 dark:text-slate-400">Questions</dt>
              <dd className="font-mono font-bold tabular-nums">{questionCount}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-slate-500 dark:text-slate-400">Timer / Question</dt>
              <dd className="font-mono font-bold tabular-nums">{timerSeconds}s</dd>
            </div>
          </dl>

          <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#060B18] border border-slate-200 dark:border-slate-800 space-y-1.5 text-xs">
            <div className="font-semibold text-slate-700 dark:text-slate-200">Official Scoring Rules</div>
            <div className="text-slate-600 dark:text-slate-400">Correct Answer: +50 points</div>
            <div className="text-slate-600 dark:text-slate-400">Wrong Answer: +10 points</div>
            <div className="text-slate-600 dark:text-slate-400">Unanswered: 0 points (No negative marking)</div>
          </div>

          <button
            type="button"
            disabled={loading}
            onClick={() =>
              onStart({
                category,
                challengeMode,
                academicYearId,
                unitId,
                difficulty,
                questionCount,
                timerSeconds,
              })
            }
            className="arena-button-primary w-full py-3 px-4 rounded-xl font-semibold text-sm inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
          >
            <Play className="w-4 h-4" />
            <span>{loading ? 'Preparing Questions...' : 'Start Challenge'}</span>
          </button>
        </aside>
      </div>
    </div>
  );
}
