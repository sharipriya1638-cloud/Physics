import { useEffect, useState } from 'react';
import { BookOpen, FileUp, BarChart3, Moon, Sun, Layers } from 'lucide-react';
import { apiRequest } from '../api/client';
import { DocumentUploadPanel } from './DocumentUploadPanel';
import { QuestionBankPanel } from './QuestionBankPanel';
import { ReportsPortal } from './ReportsPortal';
import type { AcademicYear, AuthUser, PhysicsUnit } from '../shared/types';

interface FacultyPortalProps {
  user: AuthUser;
  years: AcademicYear[];
  units: PhysicsUnit[];
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  onRefreshAcademics: () => void;
}

type FacultyTab = 'assigned' | 'upload' | 'questions' | 'reports';

export function FacultyPortal({
  user,
  years,
  units,
  theme,
  onToggleTheme,
  onRefreshAcademics,
}: FacultyPortalProps) {
  const [tab, setTab] = useState<FacultyTab>('assigned');
  const [overview, setOverview] = useState<{
    assignedYearIds: number[];
    assignedUnitIds: number[];
    draftCount: number;
    publishedCount: number;
  } | null>(null);

  useEffect(() => {
    apiRequest<{
      assignedYearIds: number[];
      assignedUnitIds: number[];
      draftCount: number;
      publishedCount: number;
    }>('/api/faculty/overview')
      .then(setOverview)
      .catch(() => {});
  }, []);

  const assignedYears = years.filter(
    (y) => !overview?.assignedYearIds.length || overview.assignedYearIds.includes(y.id)
  );
  const assignedUnits = units.filter(
    (u) => !overview?.assignedUnitIds.length || overview.assignedUnitIds.includes(u.id)
  );

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6">
      {/* Header Strip */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div>
          <div className="text-xs text-cyan-600 dark:text-cyan-400 font-medium">
            {user.userCode} · {user.designation || 'Faculty'} · {user.department || 'Department of Physics'}
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold mt-0.5">
            {user.name}
          </h1>
        </div>
        <button
          type="button"
          onClick={onToggleTheme}
          className="inline-flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1528] self-start"
        >
          {theme === 'dark' ? <Sun className="w-3.5 h-3.5 text-cyan-400" /> : <Moon className="w-3.5 h-3.5 text-blue-600" />}
          <span>{theme === 'dark' ? 'Light Theme' : 'Dark Theme'}</span>
        </button>
      </div>

      {/* Faculty Module Tabs */}
      <div className="flex flex-wrap gap-2">
        {(
          [
            ['assigned', 'Assigned Years & Units', Layers],
            ['upload', 'Upload Question Docs', FileUp],
            ['questions', 'Draft & Submit Questions', BookOpen],
            ['reports', 'Student Reports', BarChart3],
          ] as const
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold border transition-colors ${
              tab === id
                ? 'border-cyan-500 bg-blue-600 text-white'
                : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1528] text-slate-600 dark:text-slate-300'
            }`}
          >
            <Icon className="w-3.5 h-3.5" />
            <span>{label}</span>
          </button>
        ))}
      </div>

      {tab === 'assigned' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1528] p-4">
              <div className="text-xs text-slate-500">Assigned Years</div>
              <div className="font-mono text-2xl font-bold mt-1">{assignedYears.length}</div>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1528] p-4">
              <div className="text-xs text-slate-500">Assigned Units</div>
              <div className="font-mono text-2xl font-bold mt-1">{assignedUnits.length}</div>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1528] p-4">
              <div className="text-xs text-slate-500">Published Questions</div>
              <div className="font-mono text-2xl font-bold text-emerald-500 mt-1">
                {overview?.publishedCount ?? 0}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1528] p-4">
              <div className="text-xs text-slate-500">Drafts / Pending</div>
              <div className="font-mono text-2xl font-bold text-amber-500 mt-1">
                {overview?.draftCount ?? 0}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {assignedUnits.map((u) => {
              const yr = years.find((y) => y.id === u.academicYearId);
              return (
                <div
                  key={u.id}
                  className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1528] p-5 space-y-2"
                >
                  <div className="text-xs font-medium text-cyan-600 dark:text-cyan-400">
                    {yr?.name} · Unit {u.unitNumber}
                  </div>
                  <h3 className="font-display text-lg font-bold">{u.name}</h3>
                  <p className="text-xs text-slate-600 dark:text-slate-400">{u.description}</p>
                  <div className="text-xs text-slate-500 pt-1">Syllabus: {u.syllabus}</div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {tab === 'upload' && (
        <DocumentUploadPanel years={assignedYears} units={assignedUnits} />
      )}

      {tab === 'questions' && (
        <QuestionBankPanel
          user={user}
          years={assignedYears}
          units={assignedUnits}
          title="Faculty Question Authoring & Approval Queue"
        />
      )}

      {tab === 'reports' && (
        <ReportsPortal user={user} years={assignedYears} units={assignedUnits} />
      )}
    </div>
  );
}
