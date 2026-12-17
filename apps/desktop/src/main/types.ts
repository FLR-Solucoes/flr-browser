export type FilterMode = 'blacklist' | 'whitelist';
export type ProxyMode = 'system' | 'direct' | 'manual';
export type PermissionDecision = 'allow' | 'deny';

export interface BrowserSettings {
  homeUrl: string;
  searchEngineUrl: string;
  filterMode: FilterMode;
  blacklist: string[];
  whitelist: string[];
  kioskMode: boolean;
  adminPinHash: string;
  proxyMode: ProxyMode;
  proxyRules: string;
  proxyBypass: string;
  httpsOnly: boolean;
  blockAds: boolean;
  secureDns: boolean;
  sendDNT: boolean;
  clearOnExit: boolean;
  restoreSession: boolean;
  askDownloadPath: boolean;
  downloadDir: string;
  /** origin -> allowed permissions (remembered decisions) */
  permissions: Record<string, string[]>;
  /** origin -> denied permissions (remembered decisions) */
  permissionDenials: Record<string, string[]>;
}

export type PublicSettings = Omit<BrowserSettings, 'adminPinHash'>;

export interface BookmarkItem {
  id: string;
  title: string;
  url: string;
  favicon?: string;
  createdAt: number;
}

export interface HistoryEntry {
  id: string;
  title: string;
  url: string;
  favicon?: string;
  visitedAt: number;
}

export interface DownloadEntry {
  id: string;
  filename: string;
  url: string;
  savePath: string;
  receivedBytes: number;
  totalBytes: number;
  state: 'progressing' | 'paused' | 'completed' | 'cancelled' | 'interrupted';
  startedAt: number;
}

export interface SavedSession {
  tabs: string[];
  activeIndex: number;
  cleanExit: boolean;
}

export interface StoreData {
  version: 2;
  settings: BrowserSettings;
  bookmarks: BookmarkItem[];
  history: HistoryEntry[];
  downloads: DownloadEntry[];
  session: SavedSession;
}

export interface TabInfo {
  id: string;
  title: string;
  url: string;
  favicon: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  audible: boolean;
  muted: boolean;
  zoom: number;
}

export interface OmniboxSuggestion {
  type: 'bookmark' | 'history' | 'search' | 'url';
  title: string;
  url: string;
  favicon?: string;
}

export interface UpdateCheckResult {
  status: 'available' | 'up-to-date' | 'error';
  current: string;
  latest?: string;
  url?: string;
  message: string;
}

export interface VpnStatus {
  provider: 'cloudflare-warp';
  installed: boolean;
  connected: boolean;
  connecting: boolean;
  statusText: string;
  cliPath?: string;
}

export interface ClearDataOptions {
  cache: boolean;
  cookies: boolean;
  storage: boolean;
  history: boolean;
  downloads: boolean;
}
