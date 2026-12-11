import { CaptureSpeed, TargetLang } from '../types';

const RELOAD_HISTORY_KEY = 'et_iap_reload_ts';
const PENDING_STATE_KEY = 'et_iap_restore';
const PENDING_TTL_MS = 2 * 60 * 1000;
const AUTO_RELOAD_COOLDOWN_MS = 15 * 1000;
const MAX_RELOADS_PER_WINDOW = 2;
const RELOAD_WINDOW_MS = 60 * 1000;

export type PendingIapStateInput =
  | {
      kind: 'capture';
      dataUrl: string;
      targetLang: TargetLang;
      speed: CaptureSpeed;
    }
  | {
      kind: 'retranslate';
      existingImagePath: string;
      targetLang: TargetLang;
      speed: CaptureSpeed;
      recordId?: string;
    }
  | {
      kind: 'view';
      activeId: string | null;
      openChat: boolean;
    };

export type PendingIapState = PendingIapStateInput & { ts: number };

export class IapSessionExpiredError extends Error {
  readonly isIapSessionExpired = true;
  constructor(message = 'Session expired') {
    super(message);
    this.name = 'IapSessionExpiredError';
  }
}

type SessionListener = (expired: boolean) => void;
const listeners = new Set<SessionListener>();
let sessionCurrentlyExpired = false;
let reloadInFlight = false;

export function subscribeSessionState(listener: SessionListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function notifySessionExpired() {
  if (!sessionCurrentlyExpired) {
    sessionCurrentlyExpired = true;
    listeners.forEach((fn) => fn(true));
  }
}

export function markSessionHealthy() {
  if (sessionCurrentlyExpired) {
    sessionCurrentlyExpired = false;
    listeners.forEach((fn) => fn(false));
  }
  try {
    sessionStorage.removeItem(RELOAD_HISTORY_KEY);
  } catch {
    // Ignore storage errors in private browsing
  }
}

export function isIapAuthFailure(res: Response): boolean {
  if (res.status === 401) return true;
  if (res.type === 'opaqueredirect') return true;
  if (res.redirected) {
    try {
      const target = new URL(res.url);
      if (target.hostname === 'accounts.google.com' || target.hostname === 'iap.googleapis.com') {
        return true;
      }
    } catch {
      // Ignore malformed URL
    }
  }
  if (res.headers.get('x-goog-iap-generated-response') === 'true' && res.status >= 400) {
    return true;
  }
  return false;
}

/**
 * Lightweight probe against /health (behind IAP).
 * Returns false ONLY when IAP explicitly rejects or redirects auth.
 * Returns true when healthy or if the browser is genuinely offline/network-unreachable.
 */
export async function checkIapSession(): Promise<boolean> {
  try {
    const res = await fetch('/health', {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
      redirect: 'manual',
      headers: { 'X-Requested-With': 'XMLHttpRequest' },
    });
    if (isIapAuthFailure(res)) {
      notifySessionExpired();
      return false;
    }
    if (res.ok) {
      markSessionHealthy();
    }
    return true;
  } catch {
    // Offline or transient network drop: do not misclassify as IAP expiration.
    return true;
  }
}

export function savePendingIapState(state: PendingIapStateInput) {
  try {
    const payload = { ...state, ts: Date.now() };
    sessionStorage.setItem(PENDING_STATE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore quota errors (e.g. very large capture data URL)
  }
}

export function consumePendingIapState(): PendingIapState | null {
  try {
    const raw = sessionStorage.getItem(PENDING_STATE_KEY);
    if (!raw) return null;
    sessionStorage.removeItem(PENDING_STATE_KEY);
    const parsed = JSON.parse(raw) as PendingIapState;
    if (!parsed || typeof parsed.ts !== 'number') return null;
    if (Date.now() - parsed.ts > PENDING_TTL_MS) return null;
    return parsed;
  } catch {
    return null;
  }
}

/** Strip one-time ?iap_refresh=... param after a top-level re-auth reload. */
export function cleanIapRefreshParam() {
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.has('iap_refresh')) {
      url.searchParams.delete('iap_refresh');
      const next = url.pathname + (url.search ? url.search : '') + url.hash;
      window.history.replaceState({}, '', next || '/');
    }
  } catch {
    // Ignore
  }
}

function canAutoReload(): boolean {
  if (reloadInFlight) return false;
  try {
    const now = Date.now();
    const raw = sessionStorage.getItem(RELOAD_HISTORY_KEY);
    const recent: number[] = raw ? JSON.parse(raw) : [];
    const withinWindow = recent.filter((ts) => now - ts < RELOAD_WINDOW_MS);
    if (withinWindow.length >= MAX_RELOADS_PER_WINDOW) return false;
    const last = withinWindow[withinWindow.length - 1];
    if (last && now - last < AUTO_RELOAD_COOLDOWN_MS) return false;
    return true;
  } catch {
    return false;
  }
}

function recordReloadAttempt() {
  try {
    const now = Date.now();
    const raw = sessionStorage.getItem(RELOAD_HISTORY_KEY);
    const recent: number[] = raw ? JSON.parse(raw) : [];
    const withinWindow = recent.filter((ts) => now - ts < RELOAD_WINDOW_MS);
    withinWindow.push(now);
    sessionStorage.setItem(RELOAD_HISTORY_KEY, JSON.stringify(withinWindow));
  } catch {
    // Ignore
  }
}

/**
 * Trigger a first-party top-level navigation to /?iap_refresh=<ts> so IAP
 * silently renews the GCP_IAAP_AUTH_TOKEN cookie (works on iOS Safari, Chrome, and PWAs).
 * Returns true if navigation was triggered, false if blocked by loop protection.
 */
export function triggerIapReload(opts?: {
  force?: boolean;
  pendingState?: PendingIapStateInput;
}): boolean {
  const force = opts?.force ?? false;
  if (!force && !canAutoReload()) {
    notifySessionExpired();
    return false;
  }

  if (opts?.pendingState) {
    savePendingIapState(opts.pendingState);
  }

  reloadInFlight = true;
  if (!force) {
    recordReloadAttempt();
  } else {
    try {
      sessionStorage.removeItem(RELOAD_HISTORY_KEY);
    } catch {
      // Ignore
    }
  }

  try {
    const url = new URL(window.location.href);
    url.searchParams.set('iap_refresh', String(Date.now()));
    window.location.replace(url.toString());
  } catch {
    window.location.reload();
  }
  return true;
}

function isStandaloneOrMobile(): boolean {
  if (typeof window === 'undefined') return true;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  if (nav.standalone) return true;
  if (window.matchMedia?.('(display-mode: standalone)').matches) return true;
  if (window.matchMedia?.('(pointer: coarse)').matches) return true;
  return false;
}

/**
 * Desktop-only non-destructive popup refresh via IAP's DO_SESSION_REFRESH handler.
 * Preserves live chat state when called directly from a user click.
 * Returns true if the session was renewed, false if caller should fall back to top-level reload.
 */
export async function tryPopupSessionRefresh(): Promise<boolean> {
  if (isStandaloneOrMobile()) return false;

  const popup = window.open(
    `${window.location.origin}/?gcp-iap-mode=DO_SESSION_REFRESH`,
    'iap_session_refresh',
    'width=500,height=620'
  );
  if (!popup) return false;

  return new Promise<boolean>((resolve) => {
    const deadline = Date.now() + 45_000;
    const poll = async () => {
      if (popup.closed || Date.now() > deadline) {
        const ok = await checkIapSession();
        resolve(ok);
        return;
      }
      const ok = await checkIapSession();
      if (ok) {
        try {
          popup.close();
        } catch {
          // Ignore close failures
        }
        resolve(true);
        return;
      }
      window.setTimeout(poll, 600);
    };
    window.setTimeout(poll, 700);
  });
}
