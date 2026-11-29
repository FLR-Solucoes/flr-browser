import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import type { BookmarkItem, BrowserSettings, HistoryEntry, StoreData } from './types';

const DEFAULT_DATA: StoreData = {
  settings: {
    homeUrl: 'https://flr.eng.br',
    searchEngineUrl: 'https://www.google.com/search?q=',
    filterMode: 'blacklist',
    blacklist: [],
    whitelist: ['flr.eng.br'],
    kioskMode: false,
    adminPin: '1234',
  },
  bookmarks: [
    {
      id: 'default-flr',
      title: 'Portal FLR',
      url: 'https://flr.eng.br',
      createdAt: Date.now(),
    },
  ],
  history: [],
};

export class BrowserStore {
  private filePath: string;
  private data: StoreData;

  constructor() {
    this.filePath = path.join(app.getPath('userData'), 'flr-browser-data.json');
    this.data = this.load();
  }

  private load(): StoreData {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf-8');
        const parsed = JSON.parse(raw) as Partial<StoreData>;
        return {
          settings: { ...DEFAULT_DATA.settings, ...(parsed.settings ?? {}) },
          bookmarks: Array.isArray(parsed.bookmarks) ? parsed.bookmarks : DEFAULT_DATA.bookmarks,
          history: Array.isArray(parsed.history) ? parsed.history : [],
        };
      }
    } catch (err) {
      console.error('Failed to load store:', err);
    }
    const initial = structuredClone(DEFAULT_DATA);
    this.saveData(initial);
    return initial;
  }

  private saveData(data: StoreData): void {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.writeFileSync(this.filePath, JSON.stringify(data, null, 2), 'utf-8');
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

  getPublicSettings(): Omit<BrowserSettings, 'adminPin'> {
    const { adminPin: _pin, ...rest } = this.data.settings;
    return rest;
  }

  verifyPin(pin: string): boolean {
    return pin === this.data.settings.adminPin;
  }

  updateSettings(patch: Partial<BrowserSettings>): BrowserSettings {
    this.data.settings = {
      ...this.data.settings,
      ...patch,
      blacklist: patch.blacklist ?? this.data.settings.blacklist,
      whitelist: patch.whitelist ?? this.data.settings.whitelist,
    };
    this.save();
    return this.getSettings();
  }

  getBookmarks(): BookmarkItem[] {
    return [...this.data.bookmarks];
  }

  addBookmark(title: string, url: string): BookmarkItem[] {
    const existing = this.data.bookmarks.find((b) => b.url === url);
    if (existing) {
      existing.title = title || existing.title;
    } else {
      this.data.bookmarks.unshift({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        title: title || url,
        url,
        createdAt: Date.now(),
      });
    }
    this.save();
    return this.getBookmarks();
  }

  removeBookmark(urlOrId: string): BookmarkItem[] {
    this.data.bookmarks = this.data.bookmarks.filter(
      (b) => b.id !== urlOrId && b.url !== urlOrId,
    );
    this.save();
    return this.getBookmarks();
  }

  getHistory(): HistoryEntry[] {
    return [...this.data.history];
  }

  addHistory(title: string, url: string): HistoryEntry[] {
    if (!url || url.startsWith('file://') || url.startsWith('about:') || url.startsWith('data:')) {
      return this.getHistory();
    }
    const latest = this.data.history[0];
    if (latest && latest.url === url && Date.now() - latest.visitedAt < 5000) {
      if (title && title !== latest.title) {
        latest.title = title;
        this.save();
      }
      return this.getHistory();
    }
    this.data.history.unshift({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      title: title || url,
      url,
      visitedAt: Date.now(),
    });
    if (this.data.history.length > 500) {
      this.data.history = this.data.history.slice(0, 500);
    }
    this.save();
    return this.getHistory();
  }

  clearHistory(): HistoryEntry[] {
    this.data.history = [];
    this.save();
    return [];
  }
}
