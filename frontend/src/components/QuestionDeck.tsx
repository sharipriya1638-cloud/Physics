import { useState } from 'react';
import { MathText } from './MathText';
import type { StudentDashboardData } from '../shared/types';

interface QuestionDeckProps {
  questions: StudentDashboardData['railQuestions'];
}

export function QuestionDeck({ questions }: QuestionDeckProps) {
  const [filter, setFilter] = useState<'all' | '2_mark' | '5_mark'>('all');
  const [revealedAnswers, setRevealedAnswers] = useState<Set<number>>(new Set());
  const filteredQuestions = questions.filter((question) => filter === 'all' || question.subtype === filter);

  return (
    <div className="min-h-screen bg-[#08080D] px-4 py-8 text-white sm:px-6 lg:px-8">
      <main className="mx-auto max-w-[1480px]">
        <section className="min-h-[520px] rounded-[22px] border border-white/[0.07] bg-[#171421] p-6 sm:p-8">
          <div className="mb-6 flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
            <div>
              <div className="text-xs text-violet-400">Admin study room</div>
              <h1 className="mt-1 font-display text-xl font-black sm:text-2xl">2 &amp; 5-mark question deck</h1>
            </div>
            <div className="flex rounded-xl border border-white/[0.07] p-1">
              {(['all', '2_mark', '5_mark'] as const).map((questionFilter) => (
                <button
                  key={questionFilter}
                  type="button"
                  onClick={() => setFilter(questionFilter)}
                  aria-pressed={filter === questionFilter}
                  className={`min-h-10 rounded-lg px-4 py-2 text-xs font-bold ${filter === questionFilter ? 'bg-violet-600 text-white' : 'text-[#A99ABF]'}`}
                >
                  {questionFilter === 'all' ? 'All' : questionFilter.replace('_mark', '-mark')}
                </button>
              ))}
            </div>
          </div>
          {filteredQuestions.length ? (
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {filteredQuestions.map((question) => {
                const revealed = revealedAnswers.has(question.id);
                return (
                  <article key={question.id} className="min-h-[280px] rounded-[16px] border border-white/[0.07] bg-[#08080D]/55 p-5">
                    <div className="flex items-center justify-between border-b border-dashed border-white/[0.08] pb-3">
                      <span className="rounded-full bg-cyan-400/[0.08] px-2.5 py-1 text-[9px] font-black text-cyan-300">
                        {question.subtype === '2_mark' ? '2-MARK' : '5-MARK'}
                      </span>
                      <span className="max-w-32 truncate text-[10px] text-[#A99ABF]">{question.unitName}</span>
                    </div>
                    <div className="mt-3">
                      <div className="text-[9px] font-bold uppercase tracking-wider text-[#A99ABF]">Question</div>
                      <MathText text={question.prompt} className="mt-1 block text-sm font-bold leading-relaxed" />
                    </div>
                    {revealed && (
                      <div className="mt-3 border-t border-dashed border-emerald-400/30 pt-3">
                        <div className="text-[9px] font-bold uppercase tracking-wider text-emerald-400">Answer</div>
                        <MathText text={question.correctAnswer} className="mt-1 block text-sm font-mono" />
                        {question.explanation && <p className="mt-2 text-[11px] leading-relaxed text-[#A99ABF]">{question.explanation}</p>}
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => setRevealedAnswers((previous) => {
                        const next = new Set(previous);
                        if (next.has(question.id)) next.delete(question.id);
                        else next.add(question.id);
                        return next;
                      })}
                      aria-expanded={revealed}
                      className="mt-4 h-9 w-full rounded-lg border border-violet-400/20 bg-violet-500/[0.08] text-[10px] font-bold text-violet-300"
                    >
                      {revealed ? 'Hide answer' : 'Reveal answer'}
                    </button>
                  </article>
                );
              })}
            </div>
          ) : (
            <div className="flex min-h-[280px] items-center justify-center rounded-xl border border-dashed border-white/[0.08] px-6 text-center text-base text-[#A99ABF] sm:text-lg">
              <p>No questions are available for this mark category.</p>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
