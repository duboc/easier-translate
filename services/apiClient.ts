import {
  IapSessionExpiredError,
  isIapAuthFailure,
  markSessionHealthy,
  notifySessionExpired,
} from './iapSession';

const AJAX_HEADERS = {
  'X-Requested-With': 'XMLHttpRequest',
};

async function parseResponse<T>(res: Response): Promise<T> {
  if (isIapAuthFailure(res)) {
    notifySessionExpired();
    throw new IapSessionExpiredError();
  }
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(err.error || `Request failed: ${res.status}`);
  }
  markSessionHealthy();
  return res.json();
}

export async function apiPost<T = any>(path: string, body: unknown): Promise<T> {
  const res = await fetch(path, {
    method: 'POST',
    credentials: 'include',
    redirect: 'manual',
    headers: { ...AJAX_HEADERS, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return parseResponse<T>(res);
}

export async function apiGet<T = any>(path: string): Promise<T> {
  const res = await fetch(path, {
    method: 'GET',
    credentials: 'include',
    redirect: 'manual',
    headers: AJAX_HEADERS,
  });
  return parseResponse<T>(res);
}

export async function apiPatch<T = any>(path: string, body: unknown): Promise<T> {
  const res = await fetch(path, {
    method: 'PATCH',
    credentials: 'include',
    redirect: 'manual',
    headers: { ...AJAX_HEADERS, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return parseResponse<T>(res);
}

export async function apiDelete<T = any>(path: string): Promise<T> {
  const res = await fetch(path, {
    method: 'DELETE',
    credentials: 'include',
    redirect: 'manual',
    headers: AJAX_HEADERS,
  });
  return parseResponse<T>(res);
}
