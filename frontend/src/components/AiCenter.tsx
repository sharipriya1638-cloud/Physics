import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import {
  Bot,
  Check,
  CircleAlert,
  FileText,
  LoaderCircle,
  MessageSquareText,
  RefreshCw,
  Send,
  Settings2,
  Sparkles,
  X,
} from 'lucide-react';
import { apiRequest } from '../api/client';
import type { AcademicYear, ChallengeCategory, Difficulty, PhysicsUnit } from '../shared/types';

type AiTab =
  | 'assistant'
  | 'generator'
  | 'documents'
  | 'performance'
  | 'recommendations'
  | 'reports'
  | 'settings';

interface AiSettings {
  model: string;
  maxGenerationCount: number;
  maxDocumentSizeMb: number;
  maxRequestsPerHour: number;
  modules: Record<string, boolean>;
}

interface AiJob {
  id: number;
  jobType: string;
  status: string;
  conversationId?: number | null;
  result?: Record<string, unknown> | null;
  errorCode?: string | null;
  errorMessage?: string | null;
  createdAt?: string;
}

interface AiUsage {
  jobsThisMonth: number;
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
}

interface AiMessage {
  id: number;
  role: 'user' | 'assistant';
  content: string;
  created_at: string;
}

interface AiStudent {
  id: number;
  name: string;
  register_number: string;
  academic_year_name: string;
}

interface AiDraft {
  id: number;
  question: {
    prompt: string;
    category: ChallengeCategory;
    difficulty: Exclude<Difficulty, 'mixed'>;
    correctAnswer: string;
    explanation: string;
    options: string[];
    duplicateOf: number | null;
  };
  duplicateOf: number | null;
  unitName: string;
  academicYearName: string;
  createdAt: string;
}

interface AiRecommendation {
  id: number;
  studentName: string;
  registerNumber: string;
  unitName: string;
  baselineAccuracy: number;
  recommendation: {
    focus: string;
    reason: string;
    activities: string[];
    difficulty: string;
  };
}

const TABS: Array<{ id: AiTab; label: string; icon: typeof Bot }> = [
  { id: 'assistant', label: 'Assistant', icon: MessageSquareText },
  { id: 'generator', label: 'Question Generator', icon: Sparkles },
  { id: 'documents', label: 'Document Analyzer', icon: FileText },
  { id: 'performance', label: 'Performance', icon: Bot },
  { id: 'recommendations', label: 'Recommendations', icon: Check },
  { id: 'reports', label: 'Reports', icon: FileText },
  { id: 'settings', label: 'Settings', icon: Settings2 },
];

const CATEGORIES: Array<{ id: ChallengeCategory; label: string }> = [
  { id: 'physics_quiz', label: 'Physics Quiz' },
  { id: 'equation_challenge', label: 'Equation Challenge' },
  { id: 'numerical_challenge', label: 'Numerical Challenge' },
  { id: 'true_false', label: 'True / False' },
  { id: 'match_formula', label: 'Formula Matching' },
  { id: 'abbreviation', label: 'Abbreviations' },
];

const MODULES = [
  ['assistant', 'AI Assistant'],
  ['questionGenerator', 'Question Generator'],
  ['documentAnalyzer', 'Document Analyzer'],
  ['performanceAnalyzer', 'Performance Analyzer'],
  ['recommendations', 'Recommendations'],
  ['reportGenerator', 'Report Generator'],
] as const;

const cardClass =
  'rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0D1528]';
const inputClass =
  'w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-900';
const buttonClass =
  'inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50';

export function AiCenter({ years, units }: { years: AcademicYear[]; units: PhysicsUnit[] }) {
  const [tab, setTab] = useState<AiTab>('assistant');
  const [configured, setConfigured] = useState(false);
  const [pricingConfigured, setPricingConfigured] = useState(false);
  const [settings, setSettings] = useState<AiSettings | null>(null);
  const [usage, setUsage] = useState<AiUsage | null>(null);
  const [students, setStudents] = useState<AiStudent[]>([]);
  const [drafts, setDrafts] = useState<AiDraft[]>([]);
  const [recommendations, setRecommendations] = useState<AiRecommendation[]>([]);
  const [conversations, setConversations] = useState<Array<{ id: number; title: string }>>([]);
  const [conversationId, setConversationId] = useState<number | null>(null);
  const [messages, setMessages] = useState<AiMessage[]>([]);
  const [prompt, setPrompt] = useState('');
  const [activeJob, setActiveJob] = useState<AiJob | null>(null);
  const [result, setResult] = useState<Record<string, unknown> | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const [yearId, setYearId] = useState(years[0]?.id ?? 0);
  const unitsForYear = useMemo(
    () => units.filter((unit) => unit.academicYearId === yearId),
    [units, yearId]
  );
  const [unitId, setUnitId] = useState(unitsForYear[0]?.id ?? 0);
  const [filterYearId, setFilterYearId] = useState(0);
  const [filterUnitId, setFilterUnitId] = useState(0);
  const filterUnits = useMemo(
    () => filterYearId ? units.filter((unit) => unit.academicYearId === filterYearId) : units,
    [filterYearId, units]
  );
  const [category, setCategory] = useState<ChallengeCategory>('physics_quiz');
  const [difficulty, setDifficulty] = useState<Difficulty>('medium');
  const [count, setCount] = useState(5);
  const [topic, setTopic] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [studentId, setStudentId] = useState(0);
  const [reportType, setReportType] = useState('overall');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [jobHistory, setJobHistory] = useState<AiJob[]>([]);

  const loadStatus = async () => {
    const data = await apiRequest<{
      configured: boolean;
      pricingConfigured: boolean;
      settings: AiSettings;
      usage: AiUsage;
    }>('/api/admin/ai/status');
    setConfigured(data.configured);
    setPricingConfigured(data.pricingConfigured);
    setSettings(data.settings);
    setUsage(data.usage);
    setCount((current) => Math.min(current, data.settings.maxGenerationCount));
  };

  const loadDrafts = async () => {
    const data = await apiRequest<{ drafts: AiDraft[] }>('/api/admin/ai/questions/drafts');
    setDrafts(data.drafts);
  };

  const loadRecommendations = async () => {
    const data = await apiRequest<{ recommendations: AiRecommendation[] }>(
      '/api/admin/ai/recommendations'
    );
    setRecommendations(data.recommendations);
  };

  const loadJobs = async () => {
    const data = await apiRequest<{ jobs: AiJob[] }>('/api/admin/ai/jobs');
    setJobHistory(data.jobs);
  };

  useEffect(() => {
    Promise.all([
      loadStatus(),
      apiRequest<{ students: AiStudent[] }>('/api/admin/ai/students').then((data) => {
        setStudents(data.students);
        setStudentId(data.students[0]?.id ?? 0);
      }),
      apiRequest<{ conversations: Array<{ id: number; title: string }> }>(
        '/api/admin/ai/conversations'
      ).then((data) => setConversations(data.conversations)),
      loadDrafts(),
      loadRecommendations(),
      loadJobs(),
    ]).catch((loadError: unknown) => {
      setError(loadError instanceof Error ? loadError.message : 'Unable to load AI Center data.');
    });
  }, []);

  useEffect(() => {
    if (!activeJob || !['queued', 'running'].includes(activeJob.status)) return;
    const timer = window.setInterval(() => {
      apiRequest<{ job: AiJob }>(`/api/admin/ai/jobs/${activeJob.id}`)
        .then(async ({ job }) => {
          setActiveJob(job);
          if (job.status === 'completed') {
            setResult(job.result ?? null);
            await loadJobs();
            if (job.jobType === 'assistant' && conversationId) {
              const response = await apiRequest<{ messages: AiMessage[] }>(
                `/api/admin/ai/conversations/${conversationId}/messages`
              );
              setMessages(response.messages);
              const conversationResponse = await apiRequest<{
                conversations: Array<{ id: number; title: string }>;
              }>('/api/admin/ai/conversations');
              setConversations(conversationResponse.conversations);
            }
            if (job.jobType === 'question_generation' || job.jobType === 'document_analysis') {
              await loadDrafts();
            }
            if (job.jobType === 'recommendations') await loadRecommendations();
            setNotice('AI job completed. Review the measured facts and generated output below.');
          } else if (job.status === 'failed' || job.status === 'cancelled') {
            setError(job.errorMessage || (job.status === 'cancelled' ? 'AI job cancelled.' : 'AI job failed.'));
          }
        })
        .catch((pollError: unknown) => {
          setError(pollError instanceof Error ? pollError.message : 'Unable to check AI job status.');
        });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [activeJob, conversationId]);

  useEffect(() => {
    if (unitsForYear.length && !unitsForYear.some((unit) => unit.id === unitId)) {
      setUnitId(unitsForYear[0].id);
    }
  }, [unitsForYear, unitId]);

  const runJob = async (
    endpoint: string,
    body: Record<string, unknown>,
    jobType: string
  ) => {
    setError('');
    setNotice('');
    setResult(null);
    setBusy(true);
    try {
      const response = await apiRequest<{ jobId: number }>(endpoint, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      setActiveJob({ id: response.jobId, jobType, status: 'queued' });
      await loadJobs();
    } catch (jobError) {
      setError(jobError instanceof Error ? jobError.message : 'Unable to start AI job.');
    } finally {
      setBusy(false);
    }
  };

  const sendMessage = async (event: FormEvent) => {
    event.preventDefault();
    if (!prompt.trim()) return;
    setError('');
    setNotice('');
    setBusy(true);
    try {
      let activeConversation = conversationId;
      if (!activeConversation) {
        const created = await apiRequest<{ conversationId: number }>('/api/admin/ai/conversations', {
          method: 'POST',
          body: JSON.stringify({}),
        });
        activeConversation = created.conversationId;
        setConversationId(activeConversation);
      }
      const response = await apiRequest<{ jobId: number }>(
        `/api/admin/ai/conversations/${activeConversation}/messages`,
        { method: 'POST', body: JSON.stringify({ message: prompt.trim() }) }
      );
      setPrompt('');
      setActiveJob({ id: response.jobId, jobType: 'assistant', status: 'queued' });
      const messageData = await apiRequest<{ messages: AiMessage[] }>(
        `/api/admin/ai/conversations/${activeConversation}/messages`
      );
      setMessages(messageData.messages);
      await loadJobs();
    } catch (sendError) {
      setError(sendError instanceof Error ? sendError.message : 'Unable to send message.');
    } finally {
      setBusy(false);
    }
  };

  const selectConversation = async (id: number) => {
    setConversationId(id);
    setResult(null);
    setError('');
    try {
      const data = await apiRequest<{ messages: AiMessage[] }>(
        `/api/admin/ai/conversations/${id}/messages`
      );
      setMessages(data.messages);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Unable to load conversation.');
    }
  };

  const submitDocument = async (event: FormEvent) => {
    event.preventDefault();
    if (!file) {
      setError('Choose a document to analyze.');
      return;
    }
    setError('');
    setNotice('');
    setResult(null);
    setBusy(true);
    const formData = new FormData();
    formData.set('file', file);
    formData.set('academicYearId', String(yearId));
    formData.set('unitId', String(unitId));
    formData.set('category', category);
    formData.set('difficulty', difficulty === 'mixed' ? 'medium' : difficulty);
    try {
      const response = await apiRequest<{ jobId: number; notice?: string | null }>(
        '/api/admin/ai/documents/analyze',
        { method: 'POST', body: formData }
      );
      setActiveJob({ id: response.jobId, jobType: 'document_analysis', status: 'queued' });
      setNotice(response.notice || '');
      setFile(null);
      await loadJobs();
    } catch (uploadError) {
      setError(uploadError instanceof Error ? uploadError.message : 'Document analysis could not start.');
    } finally {
      setBusy(false);
    }
  };

  const saveSettings = async (event: FormEvent) => {
    event.preventDefault();
    if (!settings) return;
    setError('');
    setNotice('');
    try {
      await apiRequest('/api/admin/ai/settings', {
        method: 'PUT',
        body: JSON.stringify(settings),
      });
      await loadStatus();
      setNotice('AI settings saved.');
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Unable to save AI settings.');
    }
  };

  const reviewDraft = async (draftId: number, decision: 'approve' | 'reject') => {
    setError('');
    try {
      await apiRequest(`/api/admin/ai/questions/drafts/${draftId}/${decision}`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      await loadDrafts();
      setNotice(decision === 'approve' ? 'Question reviewed and published.' : 'Question draft rejected.');
    } catch (reviewError) {
      setError(reviewError instanceof Error ? reviewError.message : 'Unable to review draft.');
    }
  };

  const reviewRecommendation = async (id: number, approved: boolean) => {
    setError('');
    try {
      await apiRequest(`/api/admin/ai/recommendations/${id}/review`, {
        method: 'POST',
        body: JSON.stringify({ approved }),
      });
      await loadRecommendations();
      setNotice(approved ? 'Recommendation approved.' : 'Recommendation disabled.');
    } catch (reviewError) {
      setError(reviewError instanceof Error ? reviewError.message : 'Unable to review recommendation.');
    }
  };

  const startNewConversation = async () => {
    setError('');
    try {
      const created = await apiRequest<{ conversationId: number }>('/api/admin/ai/conversations', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setConversationId(created.conversationId);
      setMessages([]);
      setResult(null);
      const data = await apiRequest<{ conversations: Array<{ id: number; title: string }> }>(
        '/api/admin/ai/conversations'
      );
      setConversations(data.conversations);
    } catch (conversationError) {
      setError(conversationError instanceof Error ? conversationError.message : 'Unable to create conversation.');
    }
  };

  const openJob = async (jobId: number) => {
    setError('');
    try {
      const { job } = await apiRequest<{ job: AiJob }>(`/api/admin/ai/jobs/${jobId}`);
      setActiveJob(job);
      setResult(job.result ?? null);
      if (job.conversationId) {
        setConversationId(job.conversationId);
        const data = await apiRequest<{ messages: AiMessage[] }>(
          `/api/admin/ai/conversations/${job.conversationId}/messages`
        );
        setMessages(data.messages);
      }
      const jobTab: Record<string, AiTab> = {
        assistant: 'assistant',
        question_generation: 'generator',
        document_analysis: 'documents',
        performance: 'performance',
        recommendations: 'recommendations',
        report: 'reports',
      };
      setTab(jobTab[job.jobType] ?? 'assistant');
    } catch (openError) {
      setError(openError instanceof Error ? openError.message : 'Unable to open AI job.');
    }
  };

  const submitFilters = () => ({
    academicYearId: filterYearId || undefined,
    unitId: filterUnitId || undefined,
    dateFrom: dateFrom || undefined,
    dateTo: dateTo || undefined,
  });

  const isRunning = Boolean(activeJob && ['queued', 'running'].includes(activeJob.status));
  const assistantPrivateRecords = Array.isArray(result?.privateRecords)
    ? (result.privateRecords as Array<Record<string, unknown>>)
    : [];
  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="mb-1 flex items-center gap-2 text-cyan-500">
            <Sparkles className="h-5 w-5" />
            <span className="text-xs font-bold uppercase tracking-[0.18em]">Physics Arena</span>
          </div>
          <h1 className="font-display text-2xl font-bold">AI Center</h1>
          <p className="mt-1 text-sm text-slate-500">
            Database-grounded assistant, question review, analysis, recommendations, and reports.
          </p>
        </div>
        <div
          className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold ${
            configured
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300'
              : 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300'
          }`}
        >
          <span className={`h-2 w-2 rounded-full ${configured ? 'bg-emerald-500' : 'bg-amber-500'}`} />
          {configured ? 'OpenAI connected' : 'Configuration required'}
        </div>
      </header>
      {usage && (
        <p className="text-xs text-slate-500">
          This month: {usage.jobsThisMonth} jobs · {(usage.inputTokens + usage.outputTokens).toLocaleString()} tokens
          {pricingConfigured ? ` · estimated $${usage.estimatedCostUsd.toFixed(4)}` : ''}
        </p>
      )}

      {!configured && (
        <div className="flex items-start gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-800 dark:text-amber-200">
          <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" />
          <p>
            Set <code>OPENAI_API_KEY</code> in <code>backend/.env</code>, then restart the server. No
            generated or simulated AI output is shown until the key is configured.
          </p>
        </div>
      )}

      {error && (
        <div role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-600 dark:text-red-300">
          {error}
        </div>
      )}
      {notice && (
        <div role="status" className="rounded-xl border border-cyan-500/30 bg-cyan-500/10 p-3 text-sm text-cyan-700 dark:text-cyan-200">
          {notice}
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-[210px_minmax(0,1fr)]">
        <nav aria-label="AI Center modules" className={`${cardClass} h-fit space-y-1 p-2`}>
          {TABS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setTab(id);
                setError('');
                setNotice('');
              }}
              className={`flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-xs font-semibold transition-colors ${
                tab === id
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-900'
              }`}
            >
              <Icon className="h-4 w-4" />
              {label}
            </button>
          ))}
        </nav>

        <section className="min-w-0 space-y-4">
          {tab === 'assistant' && (
            <div className={`${cardClass} space-y-4`}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-semibold">Administrator Assistant</h2>
                  <p className="mt-1 text-xs text-slate-500">
                    Uses verified PostgreSQL aggregates; student identifiers are removed before AI requests.
                  </p>
                </div>
                <button type="button" className={buttonClass} onClick={startNewConversation} disabled={!configured || busy}>
                  New chat
                </button>
              </div>
              {conversations.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {conversations.map((conversation) => (
                    <button
                      type="button"
                      key={conversation.id}
                      onClick={() => void selectConversation(conversation.id)}
                      className={`max-w-full truncate rounded-lg border px-3 py-1.5 text-xs ${
                        conversation.id === conversationId
                          ? 'border-blue-500 bg-blue-500/10 text-blue-600'
                          : 'border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      {conversation.title}
                    </button>
                  ))}
                </div>
              )}
              <div className="max-h-[420px] min-h-40 space-y-3 overflow-y-auto rounded-xl bg-slate-50 p-3 dark:bg-slate-950/60">
                {messages.length === 0 && (
                  <p className="py-10 text-center text-sm text-slate-500">
                    Ask about challenge performance, points, or areas that need attention.
                  </p>
                )}
                {messages.map((message) => (
                  <article
                    key={message.id}
                    className={`max-w-[90%] whitespace-pre-wrap rounded-xl px-3 py-2 text-sm ${
                      message.role === 'user'
                        ? 'ml-auto bg-blue-600 text-white'
                        : 'border border-slate-200 bg-white dark:border-slate-700 dark:bg-[#0D1528]'
                    }`}
                  >
                    {message.content}
                  </article>
                ))}
              </div>
              <form className="flex gap-2" onSubmit={sendMessage}>
                <input
                  value={prompt}
                  maxLength={2000}
                  onChange={(event) => setPrompt(event.target.value)}
                  placeholder="Ask a data-grounded question…"
                  className={inputClass}
                  disabled={!configured || busy || isRunning}
                />
                <button className={buttonClass} disabled={!configured || busy || isRunning || !prompt.trim()}>
                  <Send className="h-4 w-4" />
                  Send
                </button>
              </form>
              {assistantPrivateRecords.length > 0 && (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3">
                  <h3 className="mb-2 text-sm font-semibold">Local leaderboard records</h3>
                  <div className="space-y-1 text-xs">
                    {assistantPrivateRecords.map((record) => (
                      <p key={String(record.rank)}>
                        #{String(record.rank)} {String(record.studentName)} · {String(record.points)} points ·{' '}
                        {String(record.accuracyPct)}% accuracy
                      </p>
                    ))}
                  </div>
                  <p className="mt-2 text-[11px] text-slate-500">
                    These names and IDs were read locally and were not sent to OpenAI.
                  </p>
                </div>
              )}
            </div>
          )}

          {tab === 'generator' && (
            <div className="space-y-4">
              <form
                className={`${cardClass} grid gap-4 sm:grid-cols-2`}
                onSubmit={(event) => {
                  event.preventDefault();
                  void runJob(
                    '/api/admin/ai/questions/generate',
                    { academicYearId: yearId, unitId, category, difficulty, count, topic },
                    'question_generation'
                  );
                }}
              >
                <h2 className="sm:col-span-2 font-semibold">Generate reviewed question drafts</h2>
                <SelectField label="Academic year" value={yearId} onChange={(value) => setYearId(Number(value))}>
                  {years.map((year) => <option key={year.id} value={year.id}>{year.name}</option>)}
                </SelectField>
                <SelectField label="Unit" value={unitId} onChange={(value) => setUnitId(Number(value))}>
                  {unitsForYear.map((unit) => <option key={unit.id} value={unit.id}>{unit.name}</option>)}
                </SelectField>
                <SelectField label="Question category" value={category} onChange={(value) => setCategory(value as ChallengeCategory)}>
                  {CATEGORIES.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
                </SelectField>
                <SelectField label="Difficulty" value={difficulty} onChange={(value) => setDifficulty(value as Difficulty)}>
                  <option value="easy">Easy</option>
                  <option value="medium">Medium</option>
                  <option value="difficult">Difficult</option>
                  <option value="mixed">Mixed</option>
                </SelectField>
                <label className="space-y-1 text-xs">
                  <span>Number of questions</span>
                  <input
                    type="number"
                    min={1}
                    max={settings?.maxGenerationCount ?? 20}
                    value={count}
                    onChange={(event) => setCount(Number(event.target.value))}
                    className={inputClass}
                  />
                </label>
                <label className="space-y-1 text-xs">
                  <span>Topic (optional)</span>
                  <input value={topic} onChange={(event) => setTopic(event.target.value)} maxLength={160} className={inputClass} />
                </label>
                <div className="sm:col-span-2 flex flex-wrap items-center gap-3">
                  <button className={buttonClass} disabled={!configured || busy || isRunning || unitsForYear.length === 0}>
                    <Sparkles className="h-4 w-4" /> Generate drafts
                  </button>
                  <span className="text-xs text-slate-500">Generated questions stay unpublished until reviewed.</span>
                </div>
              </form>
              <DraftList drafts={drafts} onReview={reviewDraft} />
            </div>
          )}

          {tab === 'documents' && (
            <div className="space-y-4">
              <form className={`${cardClass} grid gap-4 sm:grid-cols-2`} onSubmit={submitDocument}>
                <div className="sm:col-span-2">
                  <h2 className="font-semibold">Analyze an academic document</h2>
                  <p className="mt-1 text-xs text-slate-500">
                    DOCX, searchable PDF, XLSX, CSV, and TXT are supported, up to {settings?.maxDocumentSizeMb ?? 5} MB.
                    Image-only PDF pages are sent for visual extraction when supported by the configured model.
                  </p>
                  <p className="mt-2 text-xs text-amber-700 dark:text-amber-300">
                    Upload academic material only. Do not upload student names, register numbers, grades, or other personal data.
                  </p>
                </div>
                <label className="space-y-1 text-xs">
                  <span>Document</span>
                  <input
                    type="file"
                    accept=".docx,.pdf,.xlsx,.xls,.csv,.txt"
                    onChange={(event) => setFile(event.target.files?.[0] ?? null)}
                    className={`${inputClass} file:mr-3 file:border-0 file:bg-transparent`}
                  />
                </label>
                <SelectField label="Academic year" value={yearId} onChange={(value) => setYearId(Number(value))}>
                  {years.map((year) => <option key={year.id} value={year.id}>{year.name}</option>)}
                </SelectField>
                <SelectField label="Unit" value={unitId} onChange={(value) => setUnitId(Number(value))}>
                  {unitsForYear.map((unit) => <option key={unit.id} value={unit.id}>{unit.name}</option>)}
                </SelectField>
                <SelectField label="Question category" value={category} onChange={(value) => setCategory(value as ChallengeCategory)}>
                  {CATEGORIES.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
                </SelectField>
                <SelectField label="Difficulty" value={difficulty === 'mixed' ? 'medium' : difficulty} onChange={(value) => setDifficulty(value as Difficulty)}>
                  <option value="easy">Easy</option>
                  <option value="medium">Medium</option>
                  <option value="difficult">Difficult</option>
                </SelectField>
                <div className="sm:col-span-2">
                  <button className={buttonClass} disabled={!configured || busy || isRunning || !file}>
                    <FileText className="h-4 w-4" /> Analyze document
                  </button>
                </div>
              </form>
              <DraftList drafts={drafts.filter((draft) => draft.question)} onReview={reviewDraft} />
            </div>
          )}

          {tab === 'performance' && (
            <div className="space-y-4">
              <FilterForm
                years={years}
                units={filterUnits}
                yearId={filterYearId}
                unitId={filterUnitId}
                setYearId={setFilterYearId}
                setUnitId={setFilterUnitId}
                dateFrom={dateFrom}
                dateTo={dateTo}
                setDateFrom={setDateFrom}
                setDateTo={setDateTo}
                onSubmit={() => void runJob('/api/admin/ai/performance/analyze', submitFilters(), 'performance')}
                disabled={!configured || busy || isRunning}
                button="Analyze performance"
              />
              {result && activeJob?.jobType === 'performance' && <ResultCard result={result} pricingConfigured={pricingConfigured} />}
            </div>
          )}

          {tab === 'recommendations' && (
            <div className="space-y-4">
              <form
                className={`${cardClass} flex flex-wrap items-end gap-3`}
                onSubmit={(event) => {
                  event.preventDefault();
                  void runJob(
                    '/api/admin/ai/recommendations/generate',
                    { studentUserId: studentId },
                    'recommendations'
                  );
                }}
              >
                <label className="min-w-60 flex-1 space-y-1 text-xs">
                  <span>Student</span>
                  <select value={studentId} onChange={(event) => setStudentId(Number(event.target.value))} className={inputClass}>
                    {students.map((student) => (
                      <option key={student.id} value={student.id}>
                        {student.name} · {student.register_number} · {student.academic_year_name}
                      </option>
                    ))}
                  </select>
                </label>
                <button className={buttonClass} disabled={!configured || busy || isRunning || !studentId}>
                  Generate recommendations
                </button>
              </form>
              {result && activeJob?.jobType === 'recommendations' && <ResultCard result={result} pricingConfigured={pricingConfigured} />}
              <div className={cardClass}>
                <h2 className="mb-3 font-semibold">Pending administrator review</h2>
                {recommendations.length === 0 ? (
                  <p className="text-sm text-slate-500">No recommendations are waiting for review.</p>
                ) : (
                  <div className="space-y-3">
                    {recommendations.map((item) => (
                      <article key={item.id} className="rounded-xl border border-slate-200 p-4 dark:border-slate-700">
                        <div className="flex flex-wrap justify-between gap-2">
                          <h3 className="font-semibold">{item.studentName} · {item.unitName}</h3>
                          <span className="text-xs text-slate-500">Measured baseline accuracy: {item.baselineAccuracy}%</span>
                        </div>
                        <p className="mt-2 text-sm font-medium">{item.recommendation.focus}</p>
                        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{item.recommendation.reason}</p>
                        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
                          {item.recommendation.activities.map((activity) => <li key={activity}>{activity}</li>)}
                        </ul>
                        <div className="mt-3 flex gap-2">
                          <button type="button" className={buttonClass} onClick={() => void reviewRecommendation(item.id, true)}>Approve</button>
                          <button type="button" className="rounded-lg border border-slate-300 px-4 py-2 text-sm dark:border-slate-700" onClick={() => void reviewRecommendation(item.id, false)}>Disable</button>
                        </div>
                      </article>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'reports' && (
            <div className="space-y-4">
              <div className={`${cardClass} space-y-4`}>
                <h2 className="font-semibold">Generate a database-backed report</h2>
                <SelectField label="Report type" value={reportType} onChange={setReportType}>
                  <option value="overall">Overall performance</option>
                  <option value="question_accuracy">Question accuracy</option>
                  <option value="topic">Topic performance</option>
                  <option value="semester">Semester (availability check)</option>
                  <option value="faculty">Faculty (availability check)</option>
                </SelectField>
                <FilterForm
                  years={years}
                  units={filterUnits}
                  yearId={filterYearId}
                  unitId={filterUnitId}
                  setYearId={setFilterYearId}
                  setUnitId={setFilterUnitId}
                  dateFrom={dateFrom}
                  dateTo={dateTo}
                  setDateFrom={setDateFrom}
                  setDateTo={setDateTo}
                  onSubmit={() => void runJob('/api/admin/ai/reports/generate', { ...submitFilters(), reportType }, 'report')}
                  disabled={!configured || busy || isRunning}
                  button="Generate report"
                />
              </div>
              {result && activeJob?.jobType === 'report' && <ResultCard result={result} pricingConfigured={pricingConfigured} />}
            </div>
          )}

          {tab === 'settings' && settings && (
            <form className={`${cardClass} space-y-5`} onSubmit={saveSettings}>
              <div>
                <h2 className="font-semibold">AI configuration and safeguards</h2>
                <p className="mt-1 text-xs text-slate-500">
                  The API key is read from the server environment and is never displayed here.
                </p>
              </div>
              <label className="block space-y-1 text-xs">
                <span>OpenAI model</span>
                <input
                  value={settings.model}
                  onChange={(event) => setSettings({ ...settings, model: event.target.value })}
                  maxLength={80}
                  className={inputClass}
                />
              </label>
              <div className="grid gap-3 sm:grid-cols-3">
                <NumberSetting label="Max generated questions" value={settings.maxGenerationCount} min={1} max={50} onChange={(value) => setSettings({ ...settings, maxGenerationCount: value })} />
                <NumberSetting label="Max document size (MB)" value={settings.maxDocumentSizeMb} min={1} max={5} onChange={(value) => setSettings({ ...settings, maxDocumentSizeMb: value })} />
                <NumberSetting label="Requests per admin per hour" value={settings.maxRequestsPerHour} min={1} max={500} onChange={(value) => setSettings({ ...settings, maxRequestsPerHour: value })} />
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                {MODULES.map(([key, label]) => (
                  <label key={key} className="flex items-center gap-2 rounded-lg border border-slate-200 p-3 text-sm dark:border-slate-700">
                    <input
                      type="checkbox"
                      checked={Boolean(settings.modules[key])}
                      onChange={(event) =>
                        setSettings({
                          ...settings,
                          modules: { ...settings.modules, [key]: event.target.checked },
                        })
                      }
                    />
                    {label}
                  </label>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <button className={buttonClass}>Save AI settings</button>
                <span className="text-xs text-slate-500">
                  {pricingConfigured
                    ? 'Token and estimated-cost usage is enabled.'
                    : 'Usage tokens are tracked; set optional per-token pricing in backend/.env to estimate cost.'}
                </span>
              </div>
            </form>
          )}
        </section>
      </div>

      <div className={cardClass}>
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="font-semibold">Recent AI jobs</h2>
          <button type="button" onClick={() => void loadJobs()} className="rounded-lg border border-slate-300 p-2 dark:border-slate-700" aria-label="Refresh jobs">
            <RefreshCw className="h-4 w-4" />
          </button>
        </div>
        <div className="space-y-2">
          {jobHistory.slice(0, 6).map((job) => (
            <div key={job.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2 text-xs dark:border-slate-800">
              <span>{job.jobType.replaceAll('_', ' ')} · #{job.id}</span>
              <span className="capitalize">{job.status}</span>
              <button type="button" onClick={() => void openJob(job.id)} className="text-blue-600 dark:text-blue-300">
                Open
              </button>
              {job.status === 'queued' || job.status === 'running' ? (
                <button
                  type="button"
                  onClick={() => {
                    apiRequest(`/api/admin/ai/jobs/${job.id}`, { method: 'DELETE' })
                      .then(() => loadJobs())
                      .catch((cancelError: unknown) => setError(cancelError instanceof Error ? cancelError.message : 'Unable to cancel job.'));
                  }}
                  className="text-red-500"
                >
                  Cancel
                </button>
              ) : null}
            </div>
          ))}
          {jobHistory.length === 0 && <p className="text-xs text-slate-500">No AI jobs have been submitted.</p>}
        </div>
      </div>

      {isRunning && (
        <div role="status" className="fixed bottom-5 right-5 z-40 flex items-center gap-3 rounded-xl border border-blue-500/30 bg-white px-4 py-3 shadow-xl dark:bg-[#0D1528]">
          <LoaderCircle className="h-4 w-4 animate-spin text-blue-500" />
          <span className="text-sm">AI job {activeJob?.status}…</span>
          <button
            type="button"
            className="ml-2 text-slate-500"
            onClick={() => {
              if (!activeJob) return;
              apiRequest(`/api/admin/ai/jobs/${activeJob.id}`, { method: 'DELETE' })
                .then(() => setActiveJob({ ...activeJob, status: 'cancelled' }))
                .catch((cancelError: unknown) => setError(cancelError instanceof Error ? cancelError.message : 'Unable to cancel job.'));
            }}
            aria-label="Cancel AI job"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}
    </div>
  );
}

function SelectField({
  label,
  value,
  onChange,
  children,
}: {
  label: string;
  value: string | number;
  onChange: (value: string) => void;
  children: ReactNode;
}) {
  return (
    <label className="block space-y-1 text-xs">
      <span>{label}</span>
      <select value={value} onChange={(event) => onChange(event.target.value)} className={inputClass}>
        {children}
      </select>
    </label>
  );
}

function NumberSetting({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
}) {
  return (
    <label className="space-y-1 text-xs">
      <span>{label}</span>
      <input type="number" min={min} max={max} value={value} onChange={(event) => onChange(Number(event.target.value))} className={inputClass} />
    </label>
  );
}

function FilterForm({
  years,
  units,
  yearId,
  unitId,
  setYearId,
  setUnitId,
  dateFrom,
  dateTo,
  setDateFrom,
  setDateTo,
  onSubmit,
  disabled,
  button,
}: {
  years: AcademicYear[];
  units: PhysicsUnit[];
  yearId: number;
  unitId: number;
  setYearId: (value: number) => void;
  setUnitId: (value: number) => void;
  dateFrom: string;
  dateTo: string;
  setDateFrom: (value: string) => void;
  setDateTo: (value: string) => void;
  onSubmit: () => void;
  disabled: boolean;
  button: string;
}) {
  return (
    <div className={`${cardClass} grid gap-4 sm:grid-cols-2`}>
      <SelectField
        label="Academic year (optional)"
        value={yearId || ''}
        onChange={(value) => {
          setYearId(Number(value));
          setUnitId(0);
        }}
      >
        <option value="">All years</option>
        {years.map((year) => <option key={year.id} value={year.id}>{year.name}</option>)}
      </SelectField>
      <SelectField label="Unit (optional)" value={unitId || ''} onChange={(value) => setUnitId(Number(value))}>
        <option value="">All units</option>
        {units.map((unit) => <option key={unit.id} value={unit.id}>{unit.name}</option>)}
      </SelectField>
      <label className="space-y-1 text-xs">
        <span>From date (optional)</span>
        <input type="date" value={dateFrom} onChange={(event) => setDateFrom(event.target.value)} className={inputClass} />
      </label>
      <label className="space-y-1 text-xs">
        <span>To date (optional)</span>
        <input type="date" value={dateTo} onChange={(event) => setDateTo(event.target.value)} className={inputClass} />
      </label>
      <button type="button" className={`${buttonClass} sm:col-span-2 sm:justify-self-start`} disabled={disabled} onClick={onSubmit}>
        {button}
      </button>
    </div>
  );
}

function DraftList({
  drafts,
  onReview,
}: {
  drafts: AiDraft[];
  onReview: (id: number, decision: 'approve' | 'reject') => void;
}) {
  return (
    <div className={cardClass}>
      <h2 className="mb-3 font-semibold">Question drafts awaiting review ({drafts.length})</h2>
      {drafts.length === 0 ? (
        <p className="text-sm text-slate-500">No generated drafts to review yet.</p>
      ) : (
        <div className="space-y-3">
          {drafts.map((draft) => (
            <article key={draft.id} className="rounded-xl border border-slate-200 p-4 dark:border-slate-700">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                <span>{draft.academicYearName} · {draft.unitName} · {draft.question.difficulty}</span>
                <span>{draft.duplicateOf ? 'Possible duplicate — review carefully' : 'Draft'}</span>
              </div>
              <p className="font-medium">{draft.question.prompt}</p>
              {draft.question.options.length > 0 && (
                <ul className="mt-2 list-disc pl-5 text-sm text-slate-600 dark:text-slate-300">
                  {draft.question.options.map((option) => <li key={option}>{option}</li>)}
                </ul>
              )}
              <p className="mt-2 text-sm"><strong>Correct answer:</strong> {draft.question.correctAnswer}</p>
              <p className="mt-1 text-sm text-slate-500">{draft.question.explanation}</p>
              <div className="mt-3 flex gap-2">
                <button type="button" className={buttonClass} onClick={() => onReview(draft.id, 'approve')}>Approve & publish</button>
                <button type="button" className="rounded-lg border border-slate-300 px-4 py-2 text-sm dark:border-slate-700" onClick={() => onReview(draft.id, 'reject')}>Reject</button>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}

function ResultCard({
  result,
  pricingConfigured,
}: {
  result: Record<string, unknown>;
  pricingConfigured: boolean;
}) {
  const metrics = result.metrics && typeof result.metrics === 'object'
    ? (result.metrics as Record<string, unknown>)
    : null;
  const interpretation = result.interpretation && typeof result.interpretation === 'object'
    ? (result.interpretation as Record<string, unknown>)
    : null;
  const insights = Array.isArray(interpretation?.insights)
    ? (interpretation.insights as Array<Record<string, unknown>>)
    : [];
  const topics = Array.isArray(result.taggedTopicPerformance)
    ? (result.taggedTopicPerformance as Array<Record<string, unknown>>)
    : [];
  const units = Array.isArray(result.byUnitAndCategory)
    ? (result.byUnitAndCategory as Array<Record<string, unknown>>)
    : [];
  const limitations = Array.isArray(result.limitations)
    ? result.limitations
    : Array.isArray(result.dataLimitations)
    ? result.dataLimitations
    : [];
  const extra = Array.isArray(result.extra) ? (result.extra as Array<Record<string, unknown>>) : [];

  return (
    <div className={`${cardClass} space-y-4`}>
      <div>
        <h2 className="font-semibold">Verified database facts</h2>
        <p className="mt-1 text-xs text-slate-500">Measured values come from completed challenge records; AI interpretation is shown separately.</p>
      </div>
      {metrics && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {[
            ['Completed challenges', metrics.completedChallenges],
            ['Questions', metrics.totalQuestions],
            ['Accuracy', `${String(metrics.averageAccuracyPct)}%`],
            ['Points', metrics.pointsEarned],
            ['Marks', `${String(metrics.marksEarned)} / ${String(metrics.maximumMarks)}`],
            ['Correct', metrics.correctAnswers],
            ['Wrong', metrics.wrongAnswers],
            ['Unanswered', metrics.unansweredQuestions],
          ].map(([label, value]) => (
            <div key={String(label)} className="rounded-lg bg-slate-50 p-3 dark:bg-slate-900">
              <p className="text-[11px] text-slate-500">{String(label)}</p>
              <p className="mt-1 font-mono text-lg font-bold">{String(value ?? 0)}</p>
            </div>
          ))}
        </div>
      )}
      {typeof result.recordCount === 'number' && <p className="text-sm">Records analyzed: {result.recordCount}</p>}
      {units.length > 0 && (
        <div className="overflow-x-auto">
          <h3 className="mb-2 text-sm font-semibold">Performance by unit and challenge type</h3>
          <table className="w-full text-left text-xs">
            <thead><tr className="border-b border-slate-200 dark:border-slate-700"><th className="p-2">Unit</th><th className="p-2">Type</th><th className="p-2">Challenges</th><th className="p-2">Accuracy</th></tr></thead>
            <tbody>{units.map((row, index) => <tr key={index} className="border-b border-slate-100 dark:border-slate-800"><td className="p-2">{String(row.unitName)}</td><td className="p-2">{String(row.category).replaceAll('_', ' ')}</td><td className="p-2">{String(row.completedChallenges)}</td><td className="p-2">{String(row.averageAccuracyPct)}%</td></tr>)}</tbody>
          </table>
        </div>
      )}
      {topics.length > 0 && (
        <div className="space-y-1 text-sm">
          <h3 className="font-semibold">Tagged topic data</h3>
          {topics.map((topic, index) => <p key={index}>{String(topic.topic)} · {String(topic.attempts)} attempts · {String(topic.accuracyPct)}% accuracy</p>)}
        </div>
      )}
      {extra.length > 0 && (
        <div className="space-y-2">
          <h3 className="font-semibold">Report details</h3>
          {extra.map((item, index) => (
            <p key={index} className="rounded-lg bg-slate-50 p-3 text-sm dark:bg-slate-900">
              {String(item.prompt ?? item.topic)} — {String(item.accuracyPct)}% accuracy ({String(item.attempts)} attempts)
            </p>
          ))}
        </div>
      )}
      {insights.length > 0 && (
        <div className="space-y-2 border-t border-slate-200 pt-4 dark:border-slate-700">
          <h3 className="font-semibold">AI interpretation (not a measured result)</h3>
          {typeof interpretation?.summary === 'string' && <p className="text-sm">{interpretation.summary}</p>}
          {insights.map((insight, index) => (
            <article key={index} className="rounded-lg bg-blue-500/5 p-3">
              <p className="font-semibold">{String(insight.title)}</p>
              <p className="mt-1 text-sm">{String(insight.interpretation)}</p>
              <p className="mt-1 text-sm text-blue-600 dark:text-blue-300">{String(insight.suggestedAction)}</p>
            </article>
          ))}
        </div>
      )}
      {limitations.length > 0 && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-xs">
          <strong>Data limitations</strong>
          <ul className="mt-1 list-disc pl-5">{limitations.map((item, index) => <li key={index}>{String(item)}</li>)}</ul>
        </div>
      )}
      {!pricingConfigured && <p className="text-[11px] text-slate-500">Token usage is tracked; cost estimates are unavailable until pricing is configured by the operator.</p>}
    </div>
  );
}
