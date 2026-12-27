const RAW_DEFAULT_ORIGIN =
  (typeof import.meta !== 'undefined' &&
    (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_API_ORIGIN) ||
  'https://ais-pre-zflnjqktosxmxw5ldelmka-458367233298.europe-west2.run.app';

export const DEFAULT_BACKEND_ORIGIN = RAW_DEFAULT_ORIGIN.replace(/\/+$/, '');

let customBackendOrigin: string | null = null;

export function isEmbeddedNativeHost(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.location.hostname === 'appassets.androidplatform.net' ||
    window.location.protocol === 'file:'
  );
}

export function setCustomBackendOrigin(url: string | null): void {
  if (!url || !url.trim()) {
    customBackendOrigin = null;
    return;
  }
  try {
    const parsed = new URL(url.trim());
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      customBackendOrigin = parsed.origin;
    }
  } catch {
    // Ignore invalid URL
  }
}

export function getBackendOrigin(): string {
  if (customBackendOrigin) return customBackendOrigin;
  if (isEmbeddedNativeHost()) {
    return DEFAULT_BACKEND_ORIGIN;
  }
  return '';
}

export function apiUrl(path: string): string {
  if (path.startsWith('http://') || path.startsWith('https://')) {
    return path;
  }
  const normalized = path.startsWith('/') ? path : `/${path}`;
  const origin = getBackendOrigin();
  return origin ? `${origin}${normalized}` : normalized;
}

export function resolveMediaUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  if (
    url.startsWith('blob:') ||
    url.startsWith('data:') ||
    url.startsWith('http://') ||
    url.startsWith('https://')
  ) {
    return url;
  }
  if (url.startsWith('/api/')) {
    return apiUrl(url);
  }
  return url;
}

export function wsUrl(): string {
  const origin = getBackendOrigin();
  if (origin) {
    const parsed = new URL(origin);
    const wsProto = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${wsProto}//${parsed.host}/ws`;
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws`;
}
