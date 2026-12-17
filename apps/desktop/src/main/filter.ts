import { domainToASCII } from 'node:url';
import type { BrowserSettings } from './types';

const EXTERNAL_PROTOCOLS = new Set([
  'mailto:',
  'tel:',
  'sms:',
  'callto:',
  'whatsapp:',
  'telegram:',
  'magnet:',
  'webcal:',
]);

function toAscii(value: string): string {
  const ascii = domainToASCII(value);
  return ascii || value;
}

export function normalizeHost(hostname: string): string {
  let host = (hostname || '').trim().toLowerCase();
  if (!host) return '';
  host = host.replace(/\.+$/, '');
  if (host.startsWith('[')) {
    return host;
  }
  return toAscii(host).replace(/\.+$/, '');
}

export function normalizeDomain(input: string): string {
  let clean = (input ?? '').trim().toLowerCase();
  if (!clean) return '';
  clean = clean.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '');
  clean = clean.split(/[/?#]/)[0];
  if (clean.startsWith('[')) {
    const end = clean.indexOf(']');
    if (end > 0) clean = clean.slice(0, end + 1);
  } else {
    clean = clean.replace(/:\d+$/, '');
  }
  clean = clean.replace(/\.+$/, '').replace(/^www\./, '');
  if (!clean.startsWith('[')) {
    clean = toAscii(clean).replace(/\.+$/, '');
  }
  return clean;
}

export function matchesDomainList(hostname: string, list: string[]): boolean {
  const host = normalizeHost(hostname);
  if (!host) return false;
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
  if (!rawUrl) return false;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }

  // Only web pages are allowed through the policy engine. Internal pages
  // (blocked/error screens) are loaded by the main process directly.
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false;
  }

  const host = normalizeHost(parsed.hostname);
  if (!host) return false;

  if (settings.filterMode === 'blacklist') {
    return !matchesDomainList(host, settings.blacklist);
  }

  const effectiveWhitelist = [...settings.whitelist];
  try {
    const homeHost = new URL(settings.homeUrl).hostname;
    if (homeHost) effectiveWhitelist.push(homeHost);
  } catch {
    // homeUrl inválida é tratada na validação de configurações
  }
  return matchesDomainList(host, effectiveWhitelist);
}

export function isExternalProtocol(rawUrl: string): boolean {
  try {
    return EXTERNAL_PROTOCOLS.has(new URL(rawUrl).protocol.toLowerCase());
  } catch {
    return false;
  }
}

export function isPrivateIPv4(host: string): boolean {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!match) return false;
  const octets = match.slice(1).map((n) => Number(n));
  if (octets.some((n) => n > 255)) return false;
  const [a, b] = octets;
  return (
    a === 10 ||
    a === 127 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 169 && b === 254) ||
    a === 0
  );
}

export function isLocalHostname(hostname: string): boolean {
  const host = normalizeHost(hostname);
  if (!host) return false;
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return true;
  if (host === '[::1]' || host === '[::]') return true;
  return isPrivateIPv4(host);
}

export function upgradeToHttpsUrl(rawUrl: string, httpsOnly: boolean): string {
  if (!httpsOnly) return rawUrl;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:') return rawUrl;
    if (isLocalHostname(parsed.hostname) || !parsed.hostname.includes('.')) return rawUrl;
    parsed.protocol = 'https:';
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

function extractHost(authority: string): string {
  if (!authority) return '';
  if (authority.startsWith('[')) {
    const end = authority.indexOf(']');
    if (end < 0) return '';
    return authority.slice(0, end + 1).toLowerCase();
  }
  const rawHost = authority.split(':')[0].toLowerCase();
  return rawHost.replace(/\.+$/, '');
}

function isValidWebHost(host: string): boolean {
  if (!host) return false;
  if (host.startsWith('[')) return /^\[[0-9a-f:]+\]$/i.test(host);
  if (isLocalHostname(host)) return true;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return true;
  const ascii = toAscii(host).toLowerCase();
  if (!ascii.includes('.')) return false;
  const labels = ascii.split('.');
  if (labels.length < 2) return false;
  const tld = labels[labels.length - 1];
  if (!/^[a-z]{2,63}$/.test(tld) && !/^xn--[a-z0-9-]{2,}$/.test(tld)) return false;
  return labels.every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label));
}

/**
 * Resolves address bar input into a URL or a search query URL.
 */
export function resolveNavigationInput(
  input: string,
  searchEngineUrl: string,
  options: { httpsOnly?: boolean } = {},
): string {
  const trimmed = (input ?? '').trim();
  if (!trimmed) return '';

  const schemeMatch = /^([a-z][a-z0-9+.-]*):/i.exec(trimmed);
  if (schemeMatch && !/\s/.test(trimmed)) {
    const scheme = schemeMatch[1].toLowerCase();
    if (scheme === 'http' || scheme === 'https') {
      return upgradeToHttpsUrl(trimmed, Boolean(options.httpsOnly));
    }
    if (scheme === 'about' || scheme === 'file' || scheme === 'data' || scheme === 'blob' || scheme === 'javascript') {
      return trimmed;
    }
    if (EXTERNAL_PROTOCOLS.has(`${scheme}:`)) {
      return trimmed;
    }
  }

  const candidate = trimmed.startsWith('//') ? trimmed.slice(2) : trimmed;

  const hasSpace = /\s/.test(candidate);
  if (!hasSpace) {
    const withoutScheme = candidate;
    const authority = withoutScheme.split(/[/?#]/)[0];
    const host = extractHost(authority);
    const hasExplicitPort = /^[^:]+:\d{1,5}$/.test(authority) || /^\[[^\]]+\]:\d{1,5}$/.test(authority);

    if (host && (isValidWebHost(host) || (hasExplicitPort && host))) {
      const local = isLocalHostname(host) || !host.includes('.') || host.startsWith('[');
      let url = withoutScheme.startsWith('https://') || withoutScheme.startsWith('http://')
        ? withoutScheme
        : `${local ? 'http' : 'https'}://${withoutScheme}`;
      url = upgradeToHttpsUrl(url, Boolean(options.httpsOnly));
      try {
        const parsed = new URL(url);
        if (parsed.hostname) return parsed.toString();
      } catch {
        // cai para busca
      }
    }
  }

  const prefix = searchEngineUrl.includes('=') ? searchEngineUrl : `${searchEngineUrl}${searchEngineUrl.includes('?') ? '&' : '?'}q=`;
  return `${prefix}${encodeURIComponent(trimmed)}`;
}
