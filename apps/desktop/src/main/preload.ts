import { contextBridge, ipcRenderer } from 'electron';
import type {
  BookmarkItem,
  BrowserSettings,
  DownloadEntry,
  HistoryEntry,
  TabInfo,
} from './types';

export interface FlrBrowserApi {
  getInitState: () => Promise<{
    tabs: TabInfo[];
    activeTabId: string | null;
    settings: Omit<BrowserSettings, 'adminPin'>;
    bookmarks: BookmarkItem[];
    history: HistoryEntry[];
    downloads: DownloadEntry[];
  }>;
  createTab: (url?: string) => Promise<void>;
  switchTab: (tabId: string) => Promise<void>;
  closeTab: (tabId: string) => Promise<void>;
  navigate: (input: string) => Promise<void>;
  goBack: () => Promise<void>;
  goForward: () => Promise<void>;
  reloadOrStop: () => Promise<void>;
  goHome: () => Promise<void>;
  setLayout: (opts: { drawerOpen: boolean; modalOpen: boolean }) => Promise<void>;
  addBookmark: (title: string, url: string) => Promise<BookmarkItem[]>;
  removeBookmark: (urlOrId: string) => Promise<BookmarkItem[]>;
  clearHistory: () => Promise<HistoryEntry[]>;
  cancelDownload: (id: string) => Promise<void>;
  openDownload: (savePath: string) => Promise<void>;
  showDownloadInFolder: (savePath: string) => Promise<void>;
  clearDownloads: () => Promise<DownloadEntry[]>;
  verifyPin: (pin: string) => Promise<boolean>;
  updateSettings: (
    pin: string,
    patch: Partial<BrowserSettings>,
  ) => Promise<{ ok: boolean; settings?: Omit<BrowserSettings, 'adminPin'> }>;
  toggleKiosk: (pin: string, enabled: boolean) => Promise<{ ok: boolean; kioskMode?: boolean }>;
  onTabsUpdated: (cb: (payload: { tabs: TabInfo[]; activeTabId: string | null }) => void) => void;
  onHistoryUpdated: (cb: (history: HistoryEntry[]) => void) => void;
  onDownloadsUpdated: (cb: (downloads: DownloadEntry[]) => void) => void;
  onSettingsUpdated: (cb: (settings: Omit<BrowserSettings, 'adminPin'>) => void) => void;
  onKioskShortcut: (cb: () => void) => void;
}

const api: FlrBrowserApi = {
  getInitState: () => ipcRenderer.invoke('app:init'),
  createTab: (url) => ipcRenderer.invoke('tabs:create', url),
  switchTab: (tabId) => ipcRenderer.invoke('tabs:switch', tabId),
  closeTab: (tabId) => ipcRenderer.invoke('tabs:close', tabId),
  navigate: (input) => ipcRenderer.invoke('nav:go', input),
  goBack: () => ipcRenderer.invoke('nav:back'),
  goForward: () => ipcRenderer.invoke('nav:forward'),
  reloadOrStop: () => ipcRenderer.invoke('nav:reloadOrStop'),
  goHome: () => ipcRenderer.invoke('nav:home'),
  setLayout: (opts) => ipcRenderer.invoke('ui:layout', opts),
  addBookmark: (title, url) => ipcRenderer.invoke('bookmarks:add', title, url),
  removeBookmark: (urlOrId) => ipcRenderer.invoke('bookmarks:remove', urlOrId),
  clearHistory: () => ipcRenderer.invoke('history:clear'),
  cancelDownload: (id) => ipcRenderer.invoke('downloads:cancel', id),
  openDownload: (savePath) => ipcRenderer.invoke('downloads:open', savePath),
  showDownloadInFolder: (savePath) => ipcRenderer.invoke('downloads:showInFolder', savePath),
  clearDownloads: () => ipcRenderer.invoke('downloads:clear'),
  verifyPin: (pin) => ipcRenderer.invoke('admin:verifyPin', pin),
  updateSettings: (pin, patch) => ipcRenderer.invoke('admin:updateSettings', pin, patch),
  toggleKiosk: (pin, enabled) => ipcRenderer.invoke('admin:toggleKiosk', pin, enabled),
  onTabsUpdated: (cb) => {
    ipcRenderer.on('tabs:updated', (_e, payload) => cb(payload));
  },
  onHistoryUpdated: (cb) => {
    ipcRenderer.on('history:updated', (_e, history) => cb(history));
  },
  onDownloadsUpdated: (cb) => {
    ipcRenderer.on('downloads:updated', (_e, downloads) => cb(downloads));
  },
  onSettingsUpdated: (cb) => {
    ipcRenderer.on('settings:updated', (_e, settings) => cb(settings));
  },
  onKioskShortcut: (cb) => {
    ipcRenderer.on('kiosk:prompt', () => cb());
  },
};

contextBridge.exposeInMainWorld('flrBrowser', api);
