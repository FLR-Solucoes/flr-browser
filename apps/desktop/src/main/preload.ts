import { contextBridge, ipcRenderer } from 'electron';
import type {
  BookmarkItem,
  BrowserSettings,
  ClearDataOptions,
  DownloadEntry,
  HistoryEntry,
  OmniboxSuggestion,
  PublicSettings,
  TabInfo,
  UpdateCheckResult,
  VpnStatus,
} from './types';

export interface PermissionRequestPayload {
  id: string;
  origin: string;
  permission: string;
}

export interface FlrBrowserApi {
  getInitState: () => Promise<{
    tabs: TabInfo[];
    activeTabId: string | null;
    settings: PublicSettings;
    bookmarks: BookmarkItem[];
    history: HistoryEntry[];
    downloads: DownloadEntry[];
    adblock: { enabled: boolean; ready: boolean; blockedCount: number; error: string };
    version: string;
    layout: { drawerOpen: boolean; modalOpen: boolean; findOpen: boolean; omniboxOpen: boolean };
  }>;
  createTab: (url?: string) => Promise<void>;
  switchTab: (tabId: string) => Promise<void>;
  closeTab: (tabId: string) => Promise<void>;
  toggleMuteTab: (tabId: string) => Promise<void>;
  reopenClosedTab: () => Promise<void>;
  navigate: (input: string) => Promise<void>;
  goBack: () => Promise<void>;
  goForward: () => Promise<void>;
  reloadOrStop: () => Promise<void>;
  reloadHard: () => Promise<void>;
  goHome: () => Promise<void>;
  zoom: (delta: number | 'reset') => Promise<void>;
  setLayout: (opts: { drawerOpen: boolean; modalOpen: boolean; findOpen: boolean; omniboxOpen: boolean }) => Promise<void>;
  omniboxSuggest: (input: string) => Promise<OmniboxSuggestion[]>;
  addBookmark: (title: string, url: string, favicon?: string) => Promise<BookmarkItem[]>;
  removeBookmark: (urlOrId: string) => Promise<BookmarkItem[]>;
  importBookmarks: () => Promise<{ ok: boolean; count?: number; bookmarks: BookmarkItem[] }>;
  exportBookmarks: () => Promise<{ ok: boolean; count?: number }>;
  removeHistory: (id: string) => Promise<HistoryEntry[]>;
  clearHistory: () => Promise<HistoryEntry[]>;
  exportHistory: () => Promise<{ ok: boolean; count?: number }>;
  cancelDownload: (id: string) => Promise<void>;
  pauseDownload: (id: string) => Promise<void>;
  resumeDownload: (id: string) => Promise<void>;
  openDownload: (savePath: string) => Promise<void>;
  showDownloadInFolder: (savePath: string) => Promise<void>;
  clearDownloads: () => Promise<DownloadEntry[]>;
  findStart: (payload: { query: string; forward?: boolean; findNext?: boolean }) => Promise<void>;
  findStop: (action: 'clear' | 'keep') => Promise<void>;
  verifyPin: (pin: string) => Promise<{ ok: boolean; locked: boolean; retryAfterMs: number }>;
  lockAdmin: () => Promise<{ ok: boolean }>;
  updateSettings: (payload: { patch: Partial<PublicSettings>; newPin?: string }) => Promise<{ ok: boolean; settings?: PublicSettings; error?: string }>;
  toggleKiosk: (enabled: boolean) => Promise<{ ok: boolean; kioskMode?: boolean; error?: string }>;
  resetPermissions: () => Promise<{ ok: boolean; error?: string }>;
  clearData: (options: Partial<ClearDataOptions>) => Promise<{ ok: boolean; history: HistoryEntry[]; downloads: DownloadEntry[] }>;
  respondPermission: (payload: { id: string; decision: 'allow' | 'deny'; remember: boolean }) => Promise<void>;
  vpnStatus: () => Promise<VpnStatus>;
  vpnConnect: () => Promise<VpnStatus>;
  vpnDisconnect: () => Promise<VpnStatus>;
  vpnInstall: () => Promise<{ ok: boolean; message: string; status: VpnStatus }>;
  checkUpdates: () => Promise<UpdateCheckResult>;
  lastUpdate: () => Promise<UpdateCheckResult | null>;
  openExternal: (url: string) => Promise<void>;
  print: () => Promise<void>;
  getVersions: () => Promise<{ app: string; electron: string; chrome: string; node: string }>;
  onTabsUpdated: (cb: (payload: { tabs: TabInfo[]; activeTabId: string | null }) => void) => void;
  onBookmarksUpdated: (cb: (bookmarks: BookmarkItem[]) => void) => void;
  onHistoryUpdated: (cb: (history: HistoryEntry[]) => void) => void;
  onDownloadsUpdated: (cb: (downloads: DownloadEntry[]) => void) => void;
  onSettingsUpdated: (cb: (settings: PublicSettings) => void) => void;
  onAdblockStatus: (cb: (status: { enabled: boolean; ready: boolean; blockedCount: number; error: string }) => void) => void;
  onUpdatesChecked: (cb: (result: UpdateCheckResult) => void) => void;
  onKioskShortcut: (cb: () => void) => void;
  onFocusAddress: (cb: () => void) => void;
  onOpenFind: (cb: () => void) => void;
  onOpenDrawer: (cb: (mode: string) => void) => void;
  onPermissionRequest: (cb: (payload: PermissionRequestPayload) => void) => void;
  onFindResult: (cb: (result: { activeMatchOrdinal: number; matches: number; finalUpdate: boolean }) => void) => void;
}

const api: FlrBrowserApi = {
  getInitState: () => ipcRenderer.invoke('app:init'),
  createTab: (url) => ipcRenderer.invoke('tabs:create', url),
  switchTab: (tabId) => ipcRenderer.invoke('tabs:switch', tabId),
  closeTab: (tabId) => ipcRenderer.invoke('tabs:close', tabId),
  toggleMuteTab: (tabId) => ipcRenderer.invoke('tabs:toggleMute', tabId),
  reopenClosedTab: () => ipcRenderer.invoke('tabs:reopenClosed'),
  navigate: (input) => ipcRenderer.invoke('nav:go', input),
  goBack: () => ipcRenderer.invoke('nav:back'),
  goForward: () => ipcRenderer.invoke('nav:forward'),
  reloadOrStop: () => ipcRenderer.invoke('nav:reloadOrStop'),
  reloadHard: () => ipcRenderer.invoke('nav:reloadHard'),
  goHome: () => ipcRenderer.invoke('nav:home'),
  zoom: (delta) => ipcRenderer.invoke('nav:zoom', delta),
  setLayout: (opts) => ipcRenderer.invoke('ui:layout', opts),
  omniboxSuggest: (input) => ipcRenderer.invoke('omnibox:suggest', input),
  addBookmark: (title, url, favicon) => ipcRenderer.invoke('bookmarks:add', title, url, favicon),
  removeBookmark: (urlOrId) => ipcRenderer.invoke('bookmarks:remove', urlOrId),
  importBookmarks: () => ipcRenderer.invoke('bookmarks:import'),
  exportBookmarks: () => ipcRenderer.invoke('bookmarks:export'),
  removeHistory: (id) => ipcRenderer.invoke('history:remove', id),
  clearHistory: () => ipcRenderer.invoke('history:clear'),
  exportHistory: () => ipcRenderer.invoke('history:export'),
  cancelDownload: (id) => ipcRenderer.invoke('downloads:cancel', id),
  pauseDownload: (id) => ipcRenderer.invoke('downloads:pause', id),
  resumeDownload: (id) => ipcRenderer.invoke('downloads:resume', id),
  openDownload: (savePath) => ipcRenderer.invoke('downloads:open', savePath),
  showDownloadInFolder: (savePath) => ipcRenderer.invoke('downloads:showInFolder', savePath),
  clearDownloads: () => ipcRenderer.invoke('downloads:clear'),
  findStart: (payload) => ipcRenderer.invoke('find:start', payload),
  findStop: (action) => ipcRenderer.invoke('find:stop', action),
  verifyPin: (pin) => ipcRenderer.invoke('admin:verifyPin', pin),
  lockAdmin: () => ipcRenderer.invoke('admin:lock'),
  updateSettings: (payload) => ipcRenderer.invoke('admin:updateSettings', payload),
  toggleKiosk: (enabled) => ipcRenderer.invoke('admin:toggleKiosk', enabled),
  resetPermissions: () => ipcRenderer.invoke('admin:resetPermissions'),
  clearData: (options) => ipcRenderer.invoke('data:clear', options),
  respondPermission: (payload) => ipcRenderer.invoke('permission:respond', payload),
  vpnStatus: () => ipcRenderer.invoke('vpn:status'),
  vpnConnect: () => ipcRenderer.invoke('vpn:connect'),
  vpnDisconnect: () => ipcRenderer.invoke('vpn:disconnect'),
  vpnInstall: () => ipcRenderer.invoke('vpn:install'),
  checkUpdates: () => ipcRenderer.invoke('updates:check'),
  lastUpdate: () => ipcRenderer.invoke('updates:last'),
  openExternal: (url) => ipcRenderer.invoke('app:openExternal', url),
  print: () => ipcRenderer.invoke('app:print'),
  getVersions: () => ipcRenderer.invoke('app:versions'),
  onTabsUpdated: (cb) => { ipcRenderer.on('tabs:updated', (_e, payload) => cb(payload)); },
  onBookmarksUpdated: (cb) => { ipcRenderer.on('bookmarks:updated', (_e, bookmarks) => cb(bookmarks)); },
  onHistoryUpdated: (cb) => { ipcRenderer.on('history:updated', (_e, history) => cb(history)); },
  onDownloadsUpdated: (cb) => { ipcRenderer.on('downloads:updated', (_e, downloads) => cb(downloads)); },
  onSettingsUpdated: (cb) => { ipcRenderer.on('settings:updated', (_e, settings) => cb(settings)); },
  onAdblockStatus: (cb) => { ipcRenderer.on('adblock:status', (_e, status) => cb(status)); },
  onUpdatesChecked: (cb) => { ipcRenderer.on('updates:checked', (_e, result) => cb(result)); },
  onKioskShortcut: (cb) => { ipcRenderer.on('kiosk:prompt', () => cb()); },
  onFocusAddress: (cb) => { ipcRenderer.on('ui:focus-address', () => cb()); },
  onOpenFind: (cb) => { ipcRenderer.on('ui:find:open', () => cb()); },
  onOpenDrawer: (cb) => { ipcRenderer.on('ui:open-drawer', (_e, mode) => cb(String(mode || ''))); },
  onPermissionRequest: (cb) => { ipcRenderer.on('permission:request', (_e, payload) => cb(payload)); },
  onFindResult: (cb) => { ipcRenderer.on('find:result', (_e, result) => cb(result)); },
};

contextBridge.exposeInMainWorld('flrBrowser', api);
