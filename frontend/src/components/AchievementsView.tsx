import { Award, Trophy } from 'lucide-react';
import type { StudentDashboardData } from '../shared/types';

interface AchievementsViewProps {
  achievements: StudentDashboardData['achievements'];
}

export function AchievementsView({ achievements }: AchievementsViewProps) {
  return (
    <div className="min-h-screen bg-[#08080D] px-4 py-8 text-white sm:px-6 lg:px-8">
      <main className="mx-auto max-w-[1380px]">
        <section className="rounded-[22px] border border-white/[0.07] bg-[#171421] p-5 sm:p-6">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <div className="text-xs text-[#A99ABF]">Collection</div>
              <h1 className="mt-1 font-display text-xl font-black sm:text-2xl">Achievement showcase</h1>
            </div>
            <Award className="h-6 w-6 text-amber-300" />
          </div>
          {achievements.length ? (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {achievements.map((achievement) => (
                <article
                  key={achievement.id}
                  className={`rounded-[16px] border p-4 ${achievement.unlocked ? 'border-violet-400/30 bg-violet-500/[0.07]' : 'border-white/[0.06] bg-white/[0.02] opacity-60'}`}
                >
                  <div className="mb-3 flex items-center justify-between">
                    <Trophy className={`h-5 w-5 ${achievement.unlocked ? 'text-amber-300' : 'text-[#A99ABF]'}`} />
                    <span className="text-[9px] font-bold uppercase tracking-wider text-[#A99ABF]">
                      {achievement.unlocked ? 'Unlocked' : 'Locked'}
                    </span>
                  </div>
                  <div className="text-sm font-black">{achievement.title}</div>
                  <div className="mt-1 text-[11px] leading-relaxed text-[#A99ABF]">{achievement.description}</div>
                </article>
              ))}
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-white/[0.08] py-8 text-center text-sm text-[#A99ABF]">
              No achievements configured.
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
