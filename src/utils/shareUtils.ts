import { fetchWithTeacherAuth } from './authToken';

export type ShareEnvStatusReason =
  | 'ok'
  | 'not_deployed'
  | 'localhost'
  | 'http_error'
  | 'route_error'
  | 'wrong_content'
  | 'network_error';

export type ShareEnvironmentLabel = 'production' | 'preview' | 'localhost';
export type SharePublicUrlSource = 'env' | 'teacher_config' | 'runtime_host' | 'none';

export interface ShareEnvInfo {
  origin: string;
  host: string;
  isLocalhost: boolean;
  isPreviewDev: boolean;
  isPublishedContainer: boolean;
  environmentLabel: ShareEnvironmentLabel;
  publicUrlSource: SharePublicUrlSource;
  configuredCustomUrl?: string;
  publicOrigin: string;
  publicOriginCandidate: string;
  publicUrlConfigured: boolean;
  publishedReachable: boolean;
  publishedHttpStatus?: number;
  rootHttpStatus?: number;
  studentHttpStatus?: number;
  isAppHtml?: boolean;
  studentRouteOk?: boolean;
  statusReason: ShareEnvStatusReason;
  statusMessage?: string;
  checkedAt?: string;
}

const SHARE_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/**
 * Generates an unambiguous uppercase share code (e.g. TH-7K4M9P or PIN-8X2R5Q).
 * Uses Web Crypto when available to minimize collision probability.
 */
export function generateShareCode(prefix: 'TH' | 'PIN'): string {
  const bytes = new Uint8Array(6);
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let suffix = '';
  for (let i = 0; i < bytes.length; i++) {
    suffix += SHARE_CODE_ALPHABET[bytes[i] % SHARE_CODE_ALPHABET.length];
  }
  return `${prefix}-${suffix}`;
}

/**
 * Reliably copies text to clipboard, including iframe or restricted browser contexts
 * where navigator.clipboard.writeText may be rejected.
 */
export async function copyTextSafely(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to execCommand fallback
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.left = '-9999px';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export function sanitizeDownloadFilename(raw: string, fallback = 'MaQR'): string {
  const cleaned = String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);
  return cleaned || fallback;
}

/**
 * Builds a student deep-link URL safely using a verified public origin.
 * Returns empty string if no valid origin is supplied.
 */
export function buildWorksheetShareUrl(origin: string, worksheetId: string, shareCode: string): string {
  if (!origin || !origin.trim()) return '';
  const base = origin.trim().replace(/\/+$/, '');
  return `${base}/?mode=student&wsId=${encodeURIComponent(worksheetId)}&code=${encodeURIComponent(shareCode)}`;
}

export function buildGameShareUrl(origin: string, gameId: string, pinCode: string): string {
  if (!origin || !origin.trim()) return '';
  const base = origin.trim().replace(/\/+$/, '');
  return `${base}/?mode=game&pin=${encodeURIComponent(pinCode)}&gameId=${encodeURIComponent(gameId)}`;
}

let cachedEnv: { info: ShareEnvInfo; fetchedAt: number } | null = null;

/**
 * Asks the server about the real deployment environment and whether a verified
 * public origin is reachable. Never guesses a domain by string-replacing ais-dev-.
 */
export async function fetchShareEnvironment(forceRefresh = false): Promise<ShareEnvInfo> {
  const fallbackOrigin = window.location.origin;
  const host = window.location.host;
  const hostname = window.location.hostname.toLowerCase();
  const isLocalhost =
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '0.0.0.0' ||
    hostname === '::1' ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal');
  const isPreviewDev = hostname.startsWith('ais-dev-');
  const isPublishedContainer = !isLocalhost && !isPreviewDev;

  const environmentLabel: ShareEnvironmentLabel = isPublishedContainer
    ? 'production'
    : isPreviewDev
    ? 'preview'
    : 'localhost';

  const fallbackInfo: ShareEnvInfo = {
    origin: fallbackOrigin,
    host,
    isLocalhost,
    isPreviewDev,
    isPublishedContainer,
    environmentLabel,
    publicUrlSource: isPublishedContainer ? 'runtime_host' : 'none',
    configuredCustomUrl: '',
    publicOrigin: isPublishedContainer ? fallbackOrigin : '',
    publicOriginCandidate: isPublishedContainer ? fallbackOrigin : '',
    publicUrlConfigured: isPublishedContainer,
    publishedReachable: isPublishedContainer,
    studentRouteOk: isPublishedContainer,
    isAppHtml: isPublishedContainer,
    statusReason: isLocalhost ? 'localhost' : isPreviewDev ? 'not_deployed' : 'ok',
    statusMessage: isLocalhost
      ? 'Ứng dụng đang chạy trên localhost. Chưa có đường dẫn công khai để gửi học sinh.'
      : isPreviewDev
      ? 'Ứng dụng đang chạy trong môi trường xem trước (Preview). Dữ liệu vẫn lưu bình thường, chỉ cần Publish để có đường dẫn công khai thật.'
      : 'Đang sử dụng tên miền triển khai hiện tại để tạo đường dẫn cho học sinh.',
  };

  if (!forceRefresh && cachedEnv && Date.now() - cachedEnv.fetchedAt < 25_000) {
    return cachedEnv.info;
  }

  try {
    const res = await fetch(`/api/share/env${forceRefresh ? '?refresh=1' : ''}`, {
      cache: 'no-store',
    });
    if (!res.ok) return fallbackInfo;
    const data = await res.json();
    const info = mapServerEnvPayload(data, fallbackOrigin, host, environmentLabel);
    cachedEnv = { info, fetchedAt: Date.now() };
    return info;
  } catch {
    return fallbackInfo;
  }
}

function mapServerEnvPayload(
  data: any,
  fallbackOrigin: string,
  fallbackHost: string,
  fallbackEnvLabel: ShareEnvironmentLabel
): ShareEnvInfo {
  return {
    origin: data?.origin || fallbackOrigin,
    host: data?.host || fallbackHost,
    isLocalhost: Boolean(data?.isLocalhost),
    isPreviewDev: Boolean(data?.isPreviewDev),
    isPublishedContainer: Boolean(data?.isPublishedContainer),
    environmentLabel:
      data?.environmentLabel === 'production' ||
      data?.environmentLabel === 'preview' ||
      data?.environmentLabel === 'localhost'
        ? data.environmentLabel
        : fallbackEnvLabel,
    publicUrlSource:
      data?.publicUrlSource === 'env' ||
      data?.publicUrlSource === 'teacher_config' ||
      data?.publicUrlSource === 'runtime_host'
        ? data.publicUrlSource
        : 'none',
    configuredCustomUrl:
      typeof data?.configuredCustomUrl === 'string' ? data.configuredCustomUrl : '',
    publicOrigin: typeof data?.publicOrigin === 'string' ? data.publicOrigin : '',
    publicOriginCandidate:
      typeof data?.publicOriginCandidate === 'string' ? data.publicOriginCandidate : '',
    publicUrlConfigured: Boolean(data?.publicUrlConfigured),
    publishedReachable: Boolean(data?.publishedReachable),
    publishedHttpStatus:
      typeof data?.publishedHttpStatus === 'number' ? data.publishedHttpStatus : undefined,
    rootHttpStatus:
      typeof data?.rootHttpStatus === 'number' ? data.rootHttpStatus : undefined,
    studentHttpStatus:
      typeof data?.studentHttpStatus === 'number' ? data.studentHttpStatus : undefined,
    isAppHtml: typeof data?.isAppHtml === 'boolean' ? data.isAppHtml : undefined,
    studentRouteOk:
      typeof data?.studentRouteOk === 'boolean' ? data.studentRouteOk : undefined,
    statusReason: data?.statusReason || (data?.publishedReachable ? 'ok' : 'not_deployed'),
    statusMessage: typeof data?.statusMessage === 'string' ? data.statusMessage : undefined,
    checkedAt: typeof data?.checkedAt === 'string' ? data.checkedAt : undefined,
  };
}

export async function saveAndVerifyPublicUrl(
  publicAppUrl: string
): Promise<{ ok: boolean; env?: ShareEnvInfo; error?: string; savedUrl?: string }> {
  try {
    const res = await fetchWithTeacherAuth('/api/share/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ publicAppUrl: publicAppUrl.trim() }),
      cache: 'no-store',
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.success) {
      return {
        ok: false,
        error: data?.error || `Không thể xác minh URL công khai (HTTP ${res.status}).`,
      };
    }
    const env = mapServerEnvPayload(
      data.env,
      window.location.origin,
      window.location.host,
      'preview'
    );
    cachedEnv = { info: env, fetchedAt: Date.now() };
    return {
      ok: true,
      env,
      savedUrl: data.savedUrl,
    };
  } catch (err: any) {
    return {
      ok: false,
      error: err?.message || 'Lỗi kết nối máy chủ khi xác minh URL công khai.',
    };
  }
}

export async function clearCustomPublicUrl(): Promise<{
  ok: boolean;
  env?: ShareEnvInfo;
  error?: string;
}> {
  try {
    const res = await fetchWithTeacherAuth('/api/share/config', {
      method: 'DELETE',
      cache: 'no-store',
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.success) {
      return {
        ok: false,
        error: data?.error || `Không thể xóa cấu hình URL tùy chỉnh (HTTP ${res.status}).`,
      };
    }
    const env = mapServerEnvPayload(
      data.env,
      window.location.origin,
      window.location.host,
      'preview'
    );
    cachedEnv = { info: env, fetchedAt: Date.now() };
    return { ok: true, env };
  } catch (err: any) {
    return {
      ok: false,
      error: err?.message || 'Lỗi kết nối máy chủ khi xóa cấu hình URL.',
    };
  }
}
