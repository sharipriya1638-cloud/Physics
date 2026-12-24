import type {
  AuthUser,
  ChallengeConfig,
  ChallengeAnswerFeedback,
  ChallengeResultSummary,
  ChallengeSessionStartResponse,
  StudentDashboardData,
} from './types';
import type { OfflineChallengeOutboxItem, OfflineLearningPack } from './offlineSync';

export interface PlatformApiClientConfig {
  baseUrl?: string;
  platform?: 'web' | 'pwa' | 'android' | 'ios' | 'windows' | 'macos' | 'linux';
}

/**
 * Shared cross-platform API client targeting the centralized /api/v1 backend.
 * Designed for reuse across Web, PWA, React Native (Expo), and Desktop (Electron/Tauri).
 */
export function createPhysicsArenaClient(config: PlatformApiClientConfig = {}) {
  const baseUrl = (config.baseUrl ?? '')
    .replace(/\/+$/, '')
    .replace(/\/(?:api\/v1|api)$/i, '');
  const platform = config.platform ?? 'web';
  let token: string | null = null;

  const setToken = (next: string | null) => {
    token = next;
  };

  const getToken = () => token;

  const toV1Url = (path: string) => {
    if (path.startsWith('http://') || path.startsWith('https://')) return path;
    const normalized = path.startsWith('/api/v1')
      ? path
      : path.startsWith('/api/')
      ? `/api/v1/${path.slice('/api/'.length)}`
      : path.startsWith('/')
      ? `/api/v1${path}`
      : `/api/v1/${path}`;
    return `${baseUrl}${normalized}`;
  };

  async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
    const headers = new Headers(options.headers);
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }
    headers.set('X-Client-Platform', platform);

    const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;
    if (!isFormData && options.body && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }

    const res = await fetch(toV1Url(path), { ...options, headers });
    if (!res.ok) {
      let message = `Request failed (${res.status})`;
      try {
        const body = (await res.json()) as { error?: string };
        if (body.error) message = body.error;
      } catch {
        // ignore non-json error
      }
      throw new Error(message);
    }
    return (await res.json()) as T;
  }

  return {
    setToken,
    getToken,
    resolveUrl: toV1Url,
    request,
    login: (userCode: string, password: string) =>
      request<{ token: string; user: AuthUser }>('/api/v1/auth/login', {
        method: 'POST',
        body: JSON.stringify({ userCode, password }),
      }),
    changePassword: (newPassword: string) =>
      request<{ ok: boolean; user: AuthUser }>('/api/v1/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ newPassword }),
      }),
    getDashboard: () => request<StudentDashboardData>('/api/v1/student/dashboard'),
    startChallenge: (cfg: ChallengeConfig) =>
      request<ChallengeSessionStartResponse>('/api/v1/challenges/start', {
        method: 'POST',
        body: JSON.stringify(cfg),
      }),
    previewChallengeAnswer: (
      sessionId: number,
      answer: { questionId: number; selectedAnswer: string; selectedUnit?: string }
    ) =>
      request<ChallengeAnswerFeedback>(`/api/v1/challenges/${sessionId}/answer-preview`, {
        method: 'POST',
        body: JSON.stringify(answer),
      }),
    submitChallenge: (
      sessionId: number,
      answers: Array<{
        questionId: number;
        selectedAnswer: string;
        selectedUnit?: string;
        timeSpentSeconds: number;
      }>
    ) =>
      request<ChallengeResultSummary>(`/api/v1/challenges/${sessionId}/submit`, {
        method: 'POST',
        body: JSON.stringify({ answers }),
      }),
    downloadOfflinePack: () => request<OfflineLearningPack>('/api/v1/offline/pack'),
    syncOfflineChallenges: (submissions: OfflineChallengeOutboxItem[]) =>
      request<{
        ok: boolean;
        synced: Array<{ clientSubmissionId: string; sessionId: number; pointsAwarded: number }>;
        skippedDuplicates: string[];
      }>('/api/v1/sync/offline-challenges', {
        method: 'POST',
        body: JSON.stringify({ platform, submissions }),
      }),
  };
}
