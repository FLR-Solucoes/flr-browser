import type { BrowserSettings } from './types';

export function normalizeDomain(input: string): string {
  let clean = input.trim().toLowerCase();
  if (!clean) return '';
  clean = clean.replace(/^https?:\/\//, '');
  clean = clean.split('/')[0].split('?')[0].split('#')[0];
  clean = clean.split(':')[0];
  if (clean.startsWith('www.')) {
    clean = clean.slice(4);
  }
  return clean;
}

function matchesDomainList(hostname: string, list: string[]): boolean {
  const host = hostname.toLowerCase().replace(/^www\./, '');
  for (const rawEntry of list) {
    const domain = normalizeDomain(rawEntry);
    if (!domain) continue;
    if (host === domain || host.endsWith(`.${domain}`)) {
      return true;
    }
  }
  return false;
}

export function isUrlAllowed(rawUrl: string, settings: BrowserSettings): boolean {
  if (!rawUrl) return true;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }

  const allowedProtocols = new Set(['file:', 'about:', 'data:', 'devtools:', 'chrome-extension:', 'blob:']);
  if (allowedProtocols.has(parsed.protocol)) {
    return true;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false;
  }

  const host = parsed.hostname.toLowerCase();
  if (!host) return false;

  if (settings.filterMode === 'blacklist') {
    return !matchesDomainList(host, settings.blacklist);
  }

  // Whitelist mode: always allow homeUrl host + search engine only if explicitly listed or homeUrl
  const homeHost = (() => {
    try {
      return new URL(settings.homeUrl).hostname.toLowerCase();
    } catch {
      return '';
    }
  })();

  const effectiveWhitelist = homeHost
    ? [...settings.whitelist, homeHost]
    : settings.whitelist;

  return matchesDomainList(host, effectiveWhitelist);
}

export function resolveNavigationInput(input: string, searchEngineUrl: string): string {
  const trimmed = input.trim();
  if (!trimmed) return '';

  if (/^(https?|file|about):\/\//i.test(trimmed)) {
    return trimmed;
  }

  // Hostname or IP-like string without spaces
  const looksLikeHost =
    !trimmed.includes(' ') &&
    (/^localhost(:\d+)?(\/.*)?$/i.test(trimmed) ||
      /^\d{1,3}(\.\d{1,3}){3}(:\d+)?(\/.*)?$/.test(trimmed) ||
      /^[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?(\/.*)?$/i.test(trimmed));

  if (looksLikeHost) {
    return `https://${trimmed}`;
  }

  return `${searchEngineUrl}${encodeURIComponent(trimmed)}`;
}
