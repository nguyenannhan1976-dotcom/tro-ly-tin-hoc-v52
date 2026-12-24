type TokenProvider = (forceRefresh?: boolean) => Promise<string | null>;
type AuthReadyWaiter = () => Promise<void>;
type AuthInvalidatedHandler = (message: string) => void;

let activeTokenProvider: TokenProvider | null = null;
let activeAuthReadyWaiter: AuthReadyWaiter | null = null;
let activeAuthInvalidatedHandler: AuthInvalidatedHandler | null = null;

export function registerAuthTokenProvider(provider: TokenProvider | null) {
  activeTokenProvider = provider;
}

export function registerAuthReadyWaiter(waiter: AuthReadyWaiter | null) {
  activeAuthReadyWaiter = waiter;
}

export function registerAuthInvalidatedHandler(handler: AuthInvalidatedHandler | null) {
  activeAuthInvalidatedHandler = handler;
}

export async function waitForAuthReady(): Promise<void> {
  if (!activeAuthReadyWaiter) return;
  try {
    await activeAuthReadyWaiter();
  } catch {
    // ignore initialization error; caller will handle missing token
  }
}

export async function getFreshAuthToken(forceRefresh = false): Promise<string | null> {
  await waitForAuthReady();
  if (!activeTokenProvider) return null;
  try {
    return await activeTokenProvider(forceRefresh);
  } catch {
    return null;
  }
}

export async function getTeacherAuthHeaders(
  extra?: Record<string, string>,
  forceRefresh = false
): Promise<Record<string, string>> {
  const token = await getFreshAuthToken(forceRefresh);
  const headers: Record<string, string> = {
    ...(extra || {}),
  };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  return headers;
}

function mergeHeadersWithBearer(base: HeadersInit | undefined, token: string | null): Headers {
  const headers = new Headers(base || {});
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  } else {
    headers.delete('Authorization');
  }
  return headers;
}

/**
 * Wrapper around fetch() for teacher-protected internal API endpoints:
 * 1. Waits for Firebase Auth to finish restoring any persisted session.
 * 2. Automatically attaches a valid Firebase ID Token in Authorization: Bearer.
 * 3. On HTTP 401, force-refreshes the Firebase ID Token once and retries.
 * 4. If still 401 (revoked/invalid session), notifies AuthContext so the teacher
 *    is cleanly prompted to sign in again.
 *
 * Tokens are NEVER stored in localStorage/sessionStorage.
 */
export async function fetchWithTeacherAuth(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> {
  const initialToken = await getFreshAuthToken(false);
  const initialHeaders = mergeHeadersWithBearer(init?.headers, initialToken);

  const response = await fetch(input, {
    ...init,
    headers: initialHeaders,
  });

  if (response.status !== 401) {
    return response;
  }

  // Do not retry if request was already aborted
  if (init?.signal?.aborted) {
    return response;
  }

  // Try force-refreshing the Firebase ID Token once
  const refreshedToken = await getFreshAuthToken(true);
  if (refreshedToken) {
    const retryHeaders = mergeHeadersWithBearer(init?.headers, refreshedToken);
    const retryResponse = await fetch(input, {
      ...init,
      headers: retryHeaders,
    });

    if (retryResponse.status !== 401) {
      return retryResponse;
    }

    // Session rejected even after forced refresh (e.g., revoked or disabled)
    if (activeAuthInvalidatedHandler) {
      let msg = 'Phiên đăng nhập Giáo viên đã hết hạn hoặc bị thu hồi. Vui lòng đăng nhập lại bằng Google.';
      try {
        const cloned = retryResponse.clone();
        const data = await cloned.json();
        if (data?.error && typeof data.error === 'string') {
          msg = data.error;
        }
      } catch {
        // ignore non-JSON body
      }
      activeAuthInvalidatedHandler(msg);
    }
    return retryResponse;
  }

  // No token available after waiting for auth readiness
  if (activeAuthInvalidatedHandler) {
    let msg = 'Yêu cầu xác thực Giáo viên. Vui lòng đăng nhập bằng tài khoản Google Giáo viên.';
    try {
      const cloned = response.clone();
      const data = await cloned.json();
      if (data?.error && typeof data.error === 'string') {
        msg = data.error;
      }
    } catch {
      // ignore non-JSON body
    }
    activeAuthInvalidatedHandler(msg);
  }

  return response;
}
