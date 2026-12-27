import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { Check, Plus, Trash2 } from 'lucide-react';
import { apiRequest, sharedApiClient } from '../api/client';
import { MathText } from './MathText';
import { ImportedQuestionReviewPanel } from './ImportedQuestionReviewPanel';
import { CHALLENGE_CATEGORY_LABELS } from '../shared/physicsRules';
import type {
  AcademicYear,
  AuthUser,
  ChallengeCategory,
  Difficulty,
  PhysicsUnit,
  QuestionRecord,
} from '../shared/types';

interface QuestionBankPanelProps {
  user: AuthUser;
  years: AcademicYear[];
  units: PhysicsUnit[];
  lockedCategory?: ChallengeCategory;
  title?: string;
}

export function QuestionBankPanel({
  user,
  years,
  units,
  lockedCategory,
  title = 'Question Bank Management',
}: QuestionBankPanelProps) {
  const [questions, setQuestions] = useState<QuestionRecord[]>([]);
  const [filterCat, setFilterCat] = useState<string>(lockedCategory ?? '');
  const [filterYear, setFilterYear] = useState<string>('');
  const [filterStatus, setFilterStatus] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);

  // Create form state
  const [formYearId, setFormYearId] = useState<number>(years[0]?.id ?? 1);
  const formUnits = units.filter((u) => u.academicYearId === formYearId);
  const [formUnitId, setFormUnitId] = useState<number>(formUnits[0]?.id ?? units[0]?.id ?? 1);
  const [formCategory, setFormCategory] = useState<ChallengeCategory>(lockedCategory ?? 'physics_quiz');
  const [formDifficulty, setFormDifficulty] = useState<Exclude<Difficulty, 'mixed'>>('medium');
  const [formDashboardLabel, setFormDashboardLabel] = useState<'none' | '2_mark' | '5_mark'>('none');
  const [formPrompt, setFormPrompt] = useState('');
  const [formFormula, setFormFormula] = useState('');
  const [formOptions, setFormOptions] = useState('Option A, Option B, Option C, Option D');
  const [formCorrect, setFormCorrect] = useState('');
  const [formUnitText, setFormUnitText] = useState('');
  const [formExplanation, setFormExplanation] = useState('');
  const [formDiagramUrl, setFormDiagramUrl] = useState('');
  const [formDiagramUploadUrl, setFormDiagramUploadUrl] = useState('');
  const [formDiagramName, setFormDiagramName] = useState('');
  const [diagramUploading, setDiagramUploading] = useState(false);
  const [formMessage, setFormMessage] = useState('');

  useEffect(() => {
    setFilterCat(lockedCategory ?? '');
    if (lockedCategory) setFormCategory(lockedCategory);
  }, [lockedCategory]);

  const loadQuestions = () => {
    setLoading(true);
    const params = new URLSearchParams();
    if (filterCat) params.set('category', filterCat);
    if (filterYear) params.set('academicYearId', filterYear);
    if (filterStatus) params.set('status', filterStatus);

    apiRequest<{ questions: QuestionRecord[] }>(`/api/questions?${params.toString()}`)
      .then((res) => setQuestions(res.questions))
      .catch(() => setQuestions([]))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadQuestions();
  }, [filterCat, filterYear, filterStatus]);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    setFormMessage('');
    if (diagramUploading) {
      setFormMessage('Wait for the diagram upload to finish before saving.');
      return;
    }
    const diagramUrl = formDiagramUrl.trim();
    if (formCategory === 'numerical_challenge' && diagramUrl) {
      try {
        const parsedUrl = new URL(diagramUrl);
        if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
          setFormMessage('Diagram URL must use HTTP or HTTPS.');
          return;
        }
      } catch {
        setFormMessage('Enter a valid HTTP or HTTPS diagram URL.');
        return;
      }
    }
    const opts =
      formCategory === 'true_false'
        ? ['True', 'False']
        : formCategory === 'numerical_challenge'
        ? []
        : formOptions.split(',').map((s) => s.trim()).filter(Boolean);

    try {
      await apiRequest('/api/questions', {
        method: 'POST',
        body: JSON.stringify({
          academicYearId: formYearId,
          unitId: formUnitId,
          category: formCategory,
          difficulty: formDifficulty,
          subtype: formDashboardLabel === 'none' ? null : formDashboardLabel,
          prompt: formPrompt,
          formulaLatex: formFormula,
          options: opts,
          correctAnswer: formCorrect,
          expectedUnit: formUnitText,
          explanation: formExplanation,
          imageUrl:
            formCategory === 'numerical_challenge'
              ? diagramUrl || formDiagramUploadUrl || undefined
              : undefined,
          status: user.role === 'admin' ? 'published' : 'pending_approval',
        }),
      });
      setFormPrompt('');
      setFormFormula('');
      setFormCorrect('');
      setFormExplanation('');
      setFormDashboardLabel('none');
      setFormDiagramUrl('');
      setFormDiagramUploadUrl('');
      setFormDiagramName('');
      setShowCreate(false);
      setFormMessage('Question saved successfully.');
      loadQuestions();
    } catch (err) {
      setFormMessage(err instanceof Error ? err.message : 'Unable to save question');
    }
  };

  const handleDiagramFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    if (!file) return;
    event.currentTarget.value = '';
    setFormMessage('');

    const allowedTypes = ['image/png', 'image/jpeg', 'image/webp'];
    if (!allowedTypes.includes(file.type)) {
      setFormMessage('Choose a PNG, JPEG, or WebP diagram image.');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setFormMessage('Diagram images must be 2 MB or smaller.');
      return;
    }

    const uploadForm = new FormData();
    uploadForm.append('file', file);
    uploadForm.append('category', 'numerical_challenge');
    setDiagramUploading(true);
    setFormDiagramUrl('');
    setFormDiagramUploadUrl('');
    setFormDiagramName('');
    try {
      const result = await apiRequest<{ imageUrl: string }>('/api/questions/diagram-upload', {
        method: 'POST',
        body: uploadForm,
      });
      if (!result.imageUrl) throw new Error('Diagram upload did not return an image URL.');
      setFormDiagramUploadUrl(sharedApiClient.resolveUrl(result.imageUrl));
      setFormDiagramName(file.name);
    } catch (error) {
      setFormMessage(error instanceof Error ? error.message : 'Unable to upload the diagram image.');
    } finally {
      setDiagramUploading(false);
    }
  };

  const approveQuestion = async (q: QuestionRecord) => {
    await apiRequest(`/api/questions/${q.id}`, {
      method: 'PUT',
      body: JSON.stringify({ status: 'published' }),
    });
    loadQuestions();
  };

  const deleteQuestion = async (id: number) => {
    await apiRequest(`/api/questions/${id}`, { method: 'DELETE' });
    loadQuestions();
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-bold">{title}</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Create, review, approve, and manage questions across academic years and units.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowCreate((v) => !v)}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>{showCreate ? 'Close Form' : 'Add Question'}</span>
        </button>
      </div>

      {!lockedCategory && user.role === 'admin' && <ImportedQuestionReviewPanel units={units} />}

      {formMessage && (
        <div role="status" className="p-3 rounded-lg bg-cyan-500/10 border border-cyan-500/30 text-xs text-cyan-600 dark:text-cyan-300">
          {formMessage}
        </div>
      )}

      {showCreate && (
        <form
          onSubmit={handleCreate}
          className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1528] p-5 space-y-4 text-xs"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block mb-1 font-medium">Academic Year</label>
              <select
                value={formYearId}
                onChange={(e) => {
                  const y = Number(e.target.value);
                  setFormYearId(y);
                  const first = units.find((u) => u.academicYearId === y);
                  if (first) setFormUnitId(first.id);
                }}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
              >
                {years.map((y) => (
                  <option key={y.id} value={y.id}>
                    {y.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block mb-1 font-medium">Unit</label>
              <select
                value={formUnitId}
                onChange={(e) => setFormUnitId(Number(e.target.value))}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
              >
                {formUnits.map((u) => (
                  <option key={u.id} value={u.id}>
                    Unit {u.unitNumber}: {u.name}
                  </option>
                ))}
              </select>
            </div>
            {!lockedCategory && (
              <div>
                <label className="block mb-1 font-medium">Category</label>
                <select
                  value={formCategory}
                  onChange={(e) => {
                    const nextCategory = e.target.value as ChallengeCategory;
                    setFormCategory(nextCategory);
                    if (nextCategory !== 'numerical_challenge') {
                      setFormDiagramUrl('');
                      setFormDiagramUploadUrl('');
                      setFormDiagramName('');
                    }
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
                >
                  {(Object.keys(CHALLENGE_CATEGORY_LABELS) as ChallengeCategory[]).map((c) => (
                    <option key={c} value={c}>
                      {CHALLENGE_CATEGORY_LABELS[c]}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label className="block mb-1 font-medium">Difficulty</label>
              <select
                value={formDifficulty}
                onChange={(e) => setFormDifficulty(e.target.value as Exclude<Difficulty, 'mixed'>)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
              >
                <option value="easy">Easy</option>
                <option value="medium">Medium</option>
                <option value="difficult">Difficult</option>
              </select>
            </div>
            <div>
              <label className="block mb-1 font-medium">Dashboard Card</label>
              <select
                value={formDashboardLabel}
                onChange={(e) => setFormDashboardLabel(e.target.value as 'none' | '2_mark' | '5_mark')}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
              >
                <option value="none">No dashboard card</option>
                <option value="2_mark">2-Mark Question</option>
                <option value="5_mark">5-Mark Question</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block mb-1 font-medium">Question Prompt</label>
            <textarea
              rows={2}
              required
              value={formPrompt}
              onChange={(e) => setFormPrompt(e.target.value)}
              placeholder="Enter Physics question statement..."
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block mb-1 font-medium">Formula (LaTeX optional)</label>
              <input
                type="text"
                value={formFormula}
                onChange={(e) => setFormFormula(e.target.value)}
                placeholder="e.g. F = ma"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono"
              />
            </div>
            <div>
              <label className="block mb-1 font-medium">Correct Answer</label>
              <input
                type="text"
                required
                value={formCorrect}
                onChange={(e) => setFormCorrect(e.target.value)}
                placeholder={formCategory === 'true_false' ? 'True or False' : 'Exact answer'}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
              />
            </div>
            {formCategory === 'numerical_challenge' ? (
              <div>
                <label className="block mb-1 font-medium">Expected SI Unit</label>
                <input
                  type="text"
                  value={formUnitText}
                  onChange={(e) => setFormUnitText(e.target.value)}
                  placeholder="m/s^2, N, J, W..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono"
                />
              </div>
            ) : (
              <div>
                <label className="block mb-1 font-medium">Options (comma-separated)</label>
                <input
                  type="text"
                  value={formOptions}
                  onChange={(e) => setFormOptions(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
                />
              </div>
            )}
          </div>

          <div>
            <label className="block mb-1 font-medium">Explanation</label>
            <input
              type="text"
              required
              value={formExplanation}
              onChange={(e) => setFormExplanation(e.target.value)}
              placeholder="Explain physical reasoning and derivation..."
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
            />
          </div>

          {formCategory === 'numerical_challenge' && (
            <div className="space-y-3 rounded-xl border border-slate-200 dark:border-slate-700 p-4">
              <div>
                <label className="block mb-1 font-medium">Question Diagram (optional)</label>
                <input
                  key={`${formCategory}-${formDiagramName}`}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  disabled={diagramUploading}
                  onChange={handleDiagramFileChange}
                  className="block w-full"
                />
                <p className="mt-1 text-[11px] text-slate-500">
                  Upload a PNG, JPEG, or WebP image up to 2 MB, or enter an image URL below.
                  Diagrams are shown only on numerical challenge questions.
                </p>
                {diagramUploading && (
                  <p role="status" className="mt-1 text-[11px] font-semibold text-cyan-600">
                    Uploading diagram…
                  </p>
                )}
              </div>
              <div>
                <label className="block mb-1 font-medium" htmlFor="question-diagram-url">
                  Or Diagram URL
                </label>
                <input
                  id="question-diagram-url"
                  type="url"
                  value={formDiagramUrl}
                  onChange={(e) => {
                    setFormDiagramUrl(e.target.value);
                    setFormDiagramUploadUrl('');
                    setFormDiagramName('');
                  }}
                  placeholder="https://example.com/diagram.png"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
                />
              </div>
              {(formDiagramUploadUrl || formDiagramUrl) && (
                <div className="space-y-1">
                  {formDiagramName && (
                    <p className="text-[11px] text-slate-500">Selected: {formDiagramName}</p>
                  )}
                  <img
                    src={formDiagramUrl.trim() || formDiagramUploadUrl}
                    alt="Numerical question diagram preview"
                    className="max-h-48 rounded-lg border border-slate-200 object-contain dark:border-slate-700"
                  />
                </div>
              )}
            </div>
          )}

          <button
            type="submit"
            disabled={diagramUploading}
            className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-semibold"
          >
            {user.role === 'admin' ? 'Publish Question' : 'Submit for Approval'}
          </button>
        </form>
      )}

      {/* Filters */}
      <div className="flex flex-wrap gap-3 text-xs">
        {!lockedCategory && (
          <select
            aria-label="Filter by category"
            value={filterCat}
            onChange={(e) => setFilterCat(e.target.value)}
            className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1528]"
          >
            <option value="">All Categories</option>
            {(Object.keys(CHALLENGE_CATEGORY_LABELS) as ChallengeCategory[]).map((c) => (
              <option key={c} value={c}>
                {CHALLENGE_CATEGORY_LABELS[c]}
              </option>
            ))}
          </select>
        )}
        <select
          aria-label="Filter by year"
          value={filterYear}
          onChange={(e) => setFilterYear(e.target.value)}
          className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1528]"
        >
          <option value="">All Years</option>
          {years.map((y) => (
            <option key={y.id} value={y.id}>
              {y.name}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter by status"
          value={filterStatus}
          onChange={(e) => setFilterStatus(e.target.value)}
          className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1528]"
        >
          <option value="">All Statuses</option>
          <option value="published">Published</option>
          <option value="pending_approval">Pending Approval</option>
          <option value="draft">Draft</option>
        </select>
      </div>

      {/* Question List */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1528] divide-y divide-slate-100 dark:divide-slate-800">
        {loading ? (
          <div className="p-6 text-center text-sm text-slate-500">Loading question bank...</div>
        ) : questions.length === 0 ? (
          <div className="p-6 text-center text-sm text-slate-500">No questions match this filter.</div>
        ) : (
          questions.map((q) => (
            <div key={q.id} className="p-4 flex flex-col sm:flex-row sm:items-start justify-between gap-3">
              <div className="space-y-1 min-w-0">
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  #{q.id} · {CHALLENGE_CATEGORY_LABELS[q.category]} · {q.academicYearName} · {q.unitName} · {q.difficulty} ·{' '}
                  <span className={q.status === 'published' ? 'text-emerald-500 font-semibold' : 'text-amber-500 font-semibold'}>
                    {q.status}
                  </span>
                </div>
                <div className="text-sm font-medium">
                  <MathText text={q.prompt} />
                </div>
                {q.category === 'numerical_challenge' && q.imageUrl && (
                  <img
                    src={q.imageUrl}
                    alt={`Diagram for question ${q.id}`}
                    className="mt-2 max-h-36 rounded-lg border border-slate-200 object-contain dark:border-slate-700"
                  />
                )}
                <div className="text-xs text-emerald-600 dark:text-emerald-400">
                  Answer: {q.correctAnswer} {q.expectedUnit ?? ''}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {user.role === 'admin' && q.status !== 'published' && (
                  <button
                    type="button"
                    onClick={() => approveQuestion(q)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>Approve</span>
                  </button>
                )}
                {user.role === 'admin' && (
                  <button
                    type="button"
                    aria-label={`Delete question ${q.id}`}
                    onClick={() => deleteQuestion(q.id)}
                    className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-red-500 hover:bg-red-500/10"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
