export type FilterMode = 'blacklist' | 'whitelist';

export interface BrowserSettings {
  homeUrl: string;
  searchEngineUrl: string;
  filterMode: FilterMode;
  blacklist: string[];
  whitelist: string[];
  kioskMode: boolean;
  adminPin: string;
}

export interface BookmarkItem {
  id: string;
  title: string;
  url: string;
  createdAt: number;
}

export interface HistoryEntry {
  id: string;
  title: string;
  url: string;
  visitedAt: number;
}

export interface StoreData {
  settings: BrowserSettings;
  bookmarks: BookmarkItem[];
  history: HistoryEntry[];
}

export interface TabInfo {
  id: string;
  title: string;
  url: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
}

export interface DownloadEntry {
  id: string;
  filename: string;
  url: string;
  savePath: string;
  receivedBytes: number;
  totalBytes: number;
  state: 'progressing' | 'completed' | 'cancelled' | 'interrupted';
  startedAt: number;
}
