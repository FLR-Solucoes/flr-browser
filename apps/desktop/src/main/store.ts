import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import { hashPin, isValidPin } from './security';
import { resolveNavigationInput } from './filter';
import type {
  BookmarkItem,
  BrowserSettings,
  DownloadEntry,
  HistoryEntry,
  OmniboxSuggestion,
  PermissionDecision,
  PublicSettings,
  SavedSession,
  StoreData,
} from './types';

const HISTORY_LIMIT = 3000;

const LEGACY_HOME = 'https://flr.eng.br';
const DEFAULT_HOME = 'https://flrsolucoes.com.br/';

function defaultSettings(): BrowserSettings {
  return {
    homeUrl: DEFAULT_HOME,
    searchEngineUrl: 'https://www.google.com/search?q=',
    filterMode: 'blacklist',
    blacklist: [],
    whitelist: ['flrsolucoes.com.br'],
    kioskMode: false,
    adminPinHash: hashPin('1234'),
    proxyMode: 'system',
    proxyRules: '',
    proxyBypass: '',
    httpsOnly: true,
    blockAds: true,
    secureDns: true,
    sendDNT: true,
    clearOnExit: false,
    restoreSession: true,
    askDownloadPath: false,
    downloadDir: '',
    permissions: {},
    permissionDenials: {},
  };
}

function defaultSession(): SavedSession {
  return { tabs: [], activeIndex: 0, cleanExit: true };
}

function createDefaultData(): StoreData {
  return {
    version: 2,
    settings: defaultSettings(),
    bookmarks: [
      {
        id: 'default-flr',
        title: 'FLR Soluções',
        url: DEFAULT_HOME,
        createdAt: Date.now(),
      },
    ],
    history: [],
    downloads: [],
    session: defaultSession(),
  };
}

function uniqueId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export class BrowserStore {
  private filePath: string;
  private data: StoreData;

  constructor(filePath?: string) {
    this.filePath = filePath ?? path.join(app.getPath('userData'), 'flr-browser-data.json');
    this.data = this.load();
  }

  private load(): StoreData {
    try {
      if (fs.existsSync(this.filePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf-8')) as Record<string, unknown>;
        const defaults = createDefaultData();
        const parsedSettings = (parsed.settings ?? {}) as Record<string, unknown>;

        const settings: BrowserSettings = { ...defaults.settings };
        const boolKeys: Array<keyof BrowserSettings> = [
          'kioskMode', 'httpsOnly', 'blockAds', 'secureDns', 'sendDNT',
          'clearOnExit', 'restoreSession', 'askDownloadPath',
        ];
        for (const key of boolKeys) {
          if (typeof parsedSettings[key] === 'boolean') {
            (settings as unknown as Record<string, unknown>)[key] = parsedSettings[key];
          }
        }
        if (typeof parsedSettings.homeUrl === 'string') settings.homeUrl = parsedSettings.homeUrl;
        if (typeof parsedSettings.searchEngineUrl === 'string') settings.searchEngineUrl = parsedSettings.searchEngineUrl;
        if (parsedSettings.filterMode === 'whitelist' || parsedSettings.filterMode === 'blacklist') settings.filterMode = parsedSettings.filterMode;
        if (parsedSettings.proxyMode === 'system' || parsedSettings.proxyMode === 'direct' || parsedSettings.proxyMode === 'manual') settings.proxyMode = parsedSettings.proxyMode;
        for (const key of ['proxyRules', 'proxyBypass', 'downloadDir'] as const) {
          if (typeof parsedSettings[key] === 'string') settings[key] = parsedSettings[key] as string;
        }
        if (Array.isArray(parsedSettings.blacklist)) settings.blacklist = parsedSettings.blacklist.filter((x): x is string => typeof x === 'string');
        if (Array.isArray(parsedSettings.whitelist)) settings.whitelist = parsedSettings.whitelist.filter((x): x is string => typeof x === 'string');
        if (parsedSettings.permissions && typeof parsedSettings.permissions === 'object') {
          settings.permissions = parsedSettings.permissions as Record<string, string[]>;
        }
        if (parsedSettings.permissionDenials && typeof parsedSettings.permissionDenials === 'object') {
          settings.permissionDenials = parsedSettings.permissionDenials as Record<string, string[]>;
        }

        // Migration from v1: plaintext PIN -> scrypt hash
        if (typeof parsedSettings.adminPinHash === 'string' && parsedSettings.adminPinHash.startsWith('scrypt$')) {
          settings.adminPinHash = parsedSettings.adminPinHash;
        } else if (typeof parsedSettings.adminPin === 'string' && isValidPin(parsedSettings.adminPin.trim())) {
          settings.adminPinHash = hashPin(parsedSettings.adminPin.trim());
        }

        // O domínio antigo flr.eng.br não resolve; migra para o site oficial.
        const legacyHome = settings.homeUrl.replace(/\/+$/, '') === LEGACY_HOME;
        const dirty = parsed.version !== 2 || 'adminPin' in parsedSettings || legacyHome;
        if (legacyHome) settings.homeUrl = DEFAULT_HOME;
        const migrateDomain = (value: string) => value.replace(/^flr\.eng\.br$/i, 'flrsolucoes.com.br');
        settings.whitelist = settings.whitelist.map(migrateDomain);
        if (legacyHome && settings.whitelist.length === 0) settings.whitelist = ['flrsolucoes.com.br'];

        const bookmarks: BookmarkItem[] = Array.isArray(parsed.bookmarks)
          ? (parsed.bookmarks as BookmarkItem[]).filter((b) => b && typeof b.url === 'string' && typeof b.title === 'string')
          : defaults.bookmarks;
        for (const bm of bookmarks) {
          if (bm.url.replace(/\/+$/, '') === LEGACY_HOME) {
            bm.url = DEFAULT_HOME;
            if (bm.title === 'Portal FLR') bm.title = 'FLR Soluções';
          }
        }
        const history: HistoryEntry[] = Array.isArray(parsed.history)
          ? (parsed.history as HistoryEntry[]).filter((h) => h && typeof h.url === 'string' && typeof h.visitedAt === 'number').slice(0, HISTORY_LIMIT)
          : [];
        const downloads: DownloadEntry[] = Array.isArray(parsed.downloads)
          ? (parsed.downloads as DownloadEntry[]).filter((d) => d && typeof d.id === 'string' && d.state !== 'progressing' && d.state !== 'paused').slice(0, 200)
          : [];
        const rawSession = (parsed.session ?? {}) as Partial<SavedSession>;
        const session: SavedSession = {
          tabs: Array.isArray(rawSession.tabs) ? rawSession.tabs.filter((u): u is string => typeof u === 'string').slice(0, 50) : [],
          activeIndex: typeof rawSession.activeIndex === 'number' ? rawSession.activeIndex : 0,
          cleanExit: rawSession.cleanExit !== false,
        };

        const data: StoreData = { version: 2, settings, bookmarks, history, downloads, session };
        if (dirty) {
          this.saveData(data);
        }
        return data;
      }
    } catch (err) {
      console.error('Failed to load store, starting fresh:', err);
    }
    const initial = createDefaultData();
    this.saveData(initial);
    return initial;
  }

  private saveData(data: StoreData): void {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      const tmp = `${this.filePath}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf-8');
      fs.renameSync(tmp, this.filePath);
    } catch (err) {
      console.error('Failed to save store:', err);
    }
  }

  private save(): void {
    this.saveData(this.data);
  }

  getSettings(): BrowserSettings {
    return { ...this.data.settings };
  }

  getPublicSettings(): PublicSettings {
    const { adminPinHash: _hash, ...rest } = this.data.settings;
    return rest;
  }

  getPinHash(): string {
    return this.data.settings.adminPinHash;
  }

  setPin(newPin: string): boolean {
    if (!isValidPin(newPin)) return false;
    this.data.settings.adminPinHash = hashPin(newPin);
    this.save();
    return true;
  }

  updateSettings(patch: Partial<BrowserSettings>): BrowserSettings {
    this.data.settings = {
      ...this.data.settings,
      ...patch,
      permissions: patch.permissions ?? this.data.settings.permissions,
      permissionDenials: patch.permissionDenials ?? this.data.settings.permissionDenials,
    };
    this.save();
    return this.getSettings();
  }

  getPermissionDecision(origin: string, permission: string): PermissionDecision | undefined {
    if (this.data.settings.permissions[origin]?.includes(permission)) return 'allow';
    if (this.data.settings.permissionDenials[origin]?.includes(permission)) return 'deny';
    return undefined;
  }

  setPermissionDecision(origin: string, permission: string, decision: PermissionDecision, remember: boolean): void {
    if (!origin || !permission) return;
    const perms = { ...this.data.settings.permissions };
    const denials = { ...this.data.settings.permissionDenials };
    const allowList = new Set(perms[origin] ?? []);
    const denyList = new Set(denials[origin] ?? []);
    allowList.delete(permission);
    denyList.delete(permission);
    if (remember) {
      if (decision === 'allow') allowList.add(permission);
      else denyList.add(permission);
    }
    if (allowList.size) perms[origin] = [...allowList]; else delete perms[origin];
    if (denyList.size) denials[origin] = [...denyList]; else delete denials[origin];
    this.data.settings.permissions = perms;
    this.data.settings.permissionDenials = denials;
    this.save();
  }

  clearPermissions(): void {
    this.data.settings.permissions = {};
    this.data.settings.permissionDenials = {};
    this.save();
  }

  getBookmarks(): BookmarkItem[] {
    return [...this.data.bookmarks];
  }

  addBookmark(title: string, url: string, favicon?: string): BookmarkItem[] {
    const safeTitle = (title || url).slice(0, 300);
    const existing = this.data.bookmarks.find((b) => b.url === url);
    if (existing) {
      existing.title = safeTitle;
      if (favicon) existing.favicon = favicon;
    } else {
      this.data.bookmarks.unshift({
        id: uniqueId('bm'),
        title: safeTitle,
        url,
        favicon,
        createdAt: Date.now(),
      });
    }
    this.save();
    return this.getBookmarks();
  }

  importBookmarks(items: Array<{ title: string; url: string }>): BookmarkItem[] {
    const existing = new Set(this.data.bookmarks.map((b) => b.url));
    for (const item of items.slice(0, 5000)) {
      const url = String(item.url || '').trim();
      const title = String(item.title || url).trim().slice(0, 300);
      if (!/^https?:\/\//i.test(url) || existing.has(url)) continue;
      existing.add(url);
      this.data.bookmarks.push({ id: uniqueId('bm'), title, url, createdAt: Date.now() });
    }
    this.save();
    return this.getBookmarks();
  }

  removeBookmark(urlOrId: string): BookmarkItem[] {
    this.data.bookmarks = this.data.bookmarks.filter((b) => b.id !== urlOrId && b.url !== urlOrId);
    this.save();
    return this.getBookmarks();
  }

  getHistory(): HistoryEntry[] {
    return [...this.data.history];
  }

  addHistory(title: string, url: string, favicon?: string): HistoryEntry[] {
    if (!url || !/^https?:\/\//i.test(url)) return this.getHistory();
    const latest = this.data.history[0];
    if (latest && latest.url === url && Date.now() - latest.visitedAt < 5000) {
      if ((title && title !== latest.title) || (favicon && favicon !== latest.favicon)) {
        if (title) latest.title = title;
        if (favicon) latest.favicon = favicon;
        this.save();
      }
      return this.getHistory();
    }
    this.data.history.unshift({
      id: uniqueId('h'),
      title: title || url,
      url,
      favicon,
      visitedAt: Date.now(),
    });
    if (this.data.history.length > HISTORY_LIMIT) {
      this.data.history = this.data.history.slice(0, HISTORY_LIMIT);
    }
    this.save();
    return this.getHistory();
  }

  updateLatestHistoryMeta(url: string, title?: string, favicon?: string): HistoryEntry[] {
    const latest = this.data.history[0];
    if (latest && latest.url === url) {
      if (title) latest.title = title;
      if (favicon) latest.favicon = favicon;
      this.save();
    }
    return this.getHistory();
  }

  removeHistory(id: string): HistoryEntry[] {
    this.data.history = this.data.history.filter((h) => h.id !== id);
    this.save();
    return this.getHistory();
  }

  clearHistory(): HistoryEntry[] {
    this.data.history = [];
    this.save();
    return [];
  }

  getOmniboxSuggestions(input: string, limit = 8): OmniboxSuggestion[] {
    const query = input.trim();
    if (!query) return [];
    const lower = query.toLowerCase();
    const httpsOnly = this.data.settings.httpsOnly;
    const results: OmniboxSuggestion[] = [];

    const resolved = resolveNavigationInput(query, this.data.settings.searchEngineUrl, { httpsOnly });
    const looksLikeUrl =
      /^[a-z][a-z0-9+.-]*:\/\//i.test(query) ||
      (!/\s/.test(query) && /^(localhost|\[[0-9a-f:]+\]|\d{1,3}(\.\d{1,3}){3}|[^\s/]+\.[^\s/]{2,})/i.test(query));
    if (looksLikeUrl && resolved) {
      results.push({ type: 'url', title: 'Abrir link', url: resolved });
    }

    for (const bm of this.data.bookmarks) {
      if (results.length >= limit) break;
      if (bm.title.toLowerCase().includes(lower) || bm.url.toLowerCase().includes(lower)) {
        results.push({ type: 'bookmark', title: bm.title, url: bm.url, favicon: bm.favicon });
      }
    }
    for (const h of this.data.history) {
      if (results.length >= limit) break;
      if (results.some((r) => r.url === h.url)) continue;
      if (h.title.toLowerCase().includes(lower) || h.url.toLowerCase().includes(lower)) {
        results.push({ type: 'history', title: h.title, url: h.url, favicon: h.favicon });
      }
    }
    if (results.length < limit && resolved) {
      results.push({ type: 'search', title: `Pesquisar: ${query}`, url: resolved });
    }
    return results.slice(0, limit);
  }

  getDownloads(): DownloadEntry[] {
    return [...this.data.downloads];
  }

  upsertDownload(entry: DownloadEntry): void {
    const idx = this.data.downloads.findIndex((d) => d.id === entry.id);
    if (idx >= 0) this.data.downloads[idx] = { ...entry };
    else this.data.downloads.unshift({ ...entry });
    if (this.data.downloads.length > 200) this.data.downloads = this.data.downloads.slice(0, 200);
    this.save();
  }

  findDownloadByPath(savePath: string): DownloadEntry | undefined {
    return this.data.downloads.find((d) => d.savePath === savePath);
  }

  clearDownloads(): DownloadEntry[] {
    this.data.downloads = this.data.downloads.filter((d) => d.state === 'progressing' || d.state === 'paused');
    this.save();
    return this.getDownloads();
  }

  getSession(): SavedSession {
    return { ...this.data.session, tabs: [...this.data.session.tabs] };
  }

  saveSession(tabs: string[], activeIndex: number, cleanExit = false): void {
    this.data.session = {
      tabs: tabs.filter((u) => /^https?:\/\//i.test(u)).slice(0, 50),
      activeIndex: Math.max(0, activeIndex),
      cleanExit,
    };
    this.save();
  }

  markCleanExit(clean: boolean): void {
    this.data.session.cleanExit = clean;
    this.save();
  }
}
