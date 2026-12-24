import { createPhysicsArenaClient } from '../shared/apiClient';

const API_URL = import.meta.env.VITE_API_URL || '';

const isStandalonePwa =
  typeof window !== 'undefined' &&
  (window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true);

export const sharedApiClient = createPhysicsArenaClient({
  baseUrl: API_URL,
  platform: isStandalonePwa ? 'pwa' : 'web',
});

export function setAuthToken(token: string | null): void {
  sharedApiClient.setToken(token);
}

export function getAuthToken(): string | null {
  return sharedApiClient.getToken();
}

export async function apiRequest<T>(
  url: string,
  options: RequestInit = {}
): Promise<T> {
  return sharedApiClient.request<T>(url, options);
}

export async function downloadAuthenticatedFile(url: string, filename: string): Promise<void> {
  const headers = new Headers();
  const token = sharedApiClient.getToken();
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  const normalizedUrl = sharedApiClient.resolveUrl(url);
  const res = await fetch(normalizedUrl, { headers });
  if (!res.ok) {
    throw new Error(`Export failed (${res.status})`);
  }
  const blob = await res.blob();
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(objectUrl);
}
