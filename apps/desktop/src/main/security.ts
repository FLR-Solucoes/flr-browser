import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { BrowserSettings } from './types';
import { normalizeDomain } from './filter';

const PIN_RE = /^\d{4,12}$/;
const SCRYPT_KEYLEN = 32;

export function isValidPin(pin: unknown): pin is string {
  return typeof pin === 'string' && PIN_RE.test(pin);
}

export function hashPin(pin: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(pin, salt, SCRYPT_KEYLEN);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

export function verifyPinHash(pin: string, stored: string): boolean {
  if (!pin || !stored) return false;
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  try {
    const salt = Buffer.from(parts[1], 'hex');
    const expected = Buffer.from(parts[2], 'hex');
    if (expected.length !== SCRYPT_KEYLEN) return false;
    const actual = scryptSync(pin, salt, SCRYPT_KEYLEN);
    return timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

/**
 * Rate limiter for admin PIN verification. After several wrong attempts the
 * guard locks for a period that doubles on each subsequent failure.
 */
export class PinGuard {
  private failures = 0;
  private lockedUntil = 0;

  constructor(
    private readonly maxAttempts = 5,
    private readonly baseLockMs = 30_000,
    private readonly now: () => number = Date.now,
  ) {}

  get remainingLockMs(): number {
    return Math.max(0, this.lockedUntil - this.now());
  }

  check(pin: string, storedHash: string): { ok: boolean; locked: boolean; retryAfterMs: number } {
    if (this.remainingLockMs > 0) {
      return { ok: false, locked: true, retryAfterMs: this.remainingLockMs };
    }
    if (verifyPinHash(pin, storedHash)) {
      this.failures = 0;
      this.lockedUntil = 0;
      return { ok: true, locked: false, retryAfterMs: 0 };
    }
    this.failures += 1;
    if (this.failures >= this.maxAttempts) {
      const over = this.failures - this.maxAttempts;
      const lockMs = this.baseLockMs * Math.pow(2, Math.min(over, 4));
      this.lockedUntil = this.now() + lockMs;
      this.failures = 0;
      return { ok: false, locked: true, retryAfterMs: lockMs };
    }
    return { ok: false, locked: false, retryAfterMs: 0 };
  }

  reset(): void {
    this.failures = 0;
    this.lockedUntil = 0;
  }
}

export interface SettingsPatchResult {
  patch: Partial<BrowserSettings>;
  error?: string;
}

function sanitizeHttpUrl(value: unknown, name: string, addScheme = true): { value?: string; error?: string } {
  if (typeof value !== 'string') return { error: `${name} inválida.` };
  let clean = value.trim();
  if (!clean) return { error: `${name} não pode ficar vazia.` };
  if (addScheme && !/^[a-z][a-z0-9+.-]*:\/\//i.test(clean)) clean = `https://${clean}`;
  try {
    const parsed = new URL(clean);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { error: `${name} deve usar http:// ou https://.` };
    }
    if (!parsed.hostname) return { error: `${name} inválida.` };
    return { value: parsed.toString() };
  } catch {
    return { error: `${name} inválida.` };
  }
}

function sanitizeList(value: unknown, name: string): { value?: string[]; error?: string } {
  if (!Array.isArray(value) || value.some((v) => typeof v !== 'string')) {
    return { error: `${name} deve ser uma lista de domínios.` };
  }
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of value as string[]) {
    const domain = normalizeDomain(raw);
    if (!domain) continue;
    if (!/^[a-z0-9.\-:\[\]]+$/.test(domain) && !domain.includes('xn--')) {
      return { error: `Domínio inválido em ${name}: ${raw}` };
    }
    if (!seen.has(domain)) {
      seen.add(domain);
      result.push(domain);
    }
  }
  return { value: result };
}

/**
 * Validates and whitelists an admin settings patch. Unknown keys are dropped.
 */
export function validateSettingsPatch(input: unknown): SettingsPatchResult {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { patch: {}, error: 'Configuração inválida.' };
  }
  const raw = input as Record<string, unknown>;
  const patch: Partial<BrowserSettings> = {};

  const boolKeys: Array<keyof BrowserSettings> = [
    'httpsOnly',
    'blockAds',
    'secureDns',
    'sendDNT',
    'clearOnExit',
    'restoreSession',
    'askDownloadPath',
    'kioskMode',
  ];
  for (const key of boolKeys) {
    if (key in raw) {
      if (typeof raw[key] !== 'boolean') return { patch: {}, error: `Valor inválido para ${key}.` };
      (patch as Record<string, unknown>)[key] = raw[key];
    }
  }

  if ('homeUrl' in raw) {
    const res = sanitizeHttpUrl(raw.homeUrl, 'Página inicial');
    if (res.error) return { patch: {}, error: res.error };
    patch.homeUrl = res.value;
  }

  if ('searchEngineUrl' in raw) {
    const res = sanitizeHttpUrl(raw.searchEngineUrl, 'Mecanismo de busca');
    if (res.error) return { patch: {}, error: res.error };
    let url = res.value as string;
    if (!url.includes('=')) {
      url += url.includes('?') ? '&q=' : '?q=';
    }
    patch.searchEngineUrl = url;
  }

  if ('filterMode' in raw) {
    if (raw.filterMode !== 'blacklist' && raw.filterMode !== 'whitelist') {
      return { patch: {}, error: 'Modo de filtro inválido.' };
    }
    patch.filterMode = raw.filterMode;
  }

  if ('proxyMode' in raw) {
    if (raw.proxyMode !== 'system' && raw.proxyMode !== 'direct' && raw.proxyMode !== 'manual') {
      return { patch: {}, error: 'Modo de proxy inválido.' };
    }
    patch.proxyMode = raw.proxyMode;
  }

  for (const key of ['proxyRules', 'proxyBypass'] as const) {
    if (key in raw) {
      if (typeof raw[key] !== 'string' || (raw[key] as string).length > 500) {
        return { patch: {}, error: `Valor inválido para ${key}.` };
      }
      patch[key] = (raw[key] as string).trim();
    }
  }

  if ('downloadDir' in raw) {
    if (typeof raw.downloadDir !== 'string' || raw.downloadDir.length > 500) {
      return { patch: {}, error: 'Pasta de downloads inválida.' };
    }
    patch.downloadDir = raw.downloadDir.trim();
  }

  if ('blacklist' in raw) {
    const res = sanitizeList(raw.blacklist, 'Lista negra');
    if (res.error) return { patch: {}, error: res.error };
    patch.blacklist = res.value;
  }

  if ('whitelist' in raw) {
    const res = sanitizeList(raw.whitelist, 'Lista branca');
    if (res.error) return { patch: {}, error: res.error };
    patch.whitelist = res.value;
  }

  return { patch };
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}
