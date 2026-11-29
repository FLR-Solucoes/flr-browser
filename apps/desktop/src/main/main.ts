import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  app,
  BrowserWindow,
  DownloadItem,
  ipcMain,
  session,
  shell,
  WebContentsView,
} from 'electron';
import { isUrlAllowed, normalizeDomain, resolveNavigationInput } from './filter';
import { BrowserStore } from './store';
import type { BrowserSettings, DownloadEntry, TabInfo } from './types';

const TOP_CHROME_HEIGHT = 94;
const KIOSK_CHROME_HEIGHT = 44;
const DRAWER_WIDTH = 380;

interface TabRecord {
  id: string;
  view: WebContentsView;
  title: string;
  url: string;
  loading: boolean;
}

interface ActiveDownloadRecord {
  entry: DownloadEntry;
  item?: DownloadItem;
}

let mainWindow: BrowserWindow | null = null;
let store: BrowserStore;
const tabs = new Map<string, TabRecord>();
let activeTabId: string | null = null;
const downloads = new Map<string, ActiveDownloadRecord>();
let drawerOpen = false;
let modalOpen = false;

function getTopBarHeight(): number {
  return store.getSettings().kioskMode ? KIOSK_CHROME_HEIGHT : TOP_CHROME_HEIGHT;
}

function getBlockedPageUrl(blockedUrl: string): string {
  const blockedHtml = path.join(__dirname, '../src/renderer/blocked.html');
  const url = pathToFileURL(blockedHtml);
  url.searchParams.set('url', blockedUrl);
  url.searchParams.set('mode', store.getSettings().filterMode);
  return url.toString();
}

function updateActiveViewBounds(): void {
  if (!mainWindow || !activeTabId) return;
  const active = tabs.get(activeTabId);
  if (!active) return;

  for (const [id, tab] of tabs.entries()) {
    const visible = id === activeTabId && !modalOpen;
    tab.view.setVisible(visible);
  }

  if (modalOpen) return;

  const [width, height] = mainWindow.getContentSize();
  const top = getTopBarHeight();
  const rightOffset = drawerOpen ? DRAWER_WIDTH : 0;
  active.view.setBounds({
    x: 0,
    y: top,
    width: Math.max(200, width - rightOffset),
    height: Math.max(150, height - top),
  });
}

function serializeTabs(): TabInfo[] {
  return Array.from(tabs.values()).map((t) => {
    const wc = t.view.webContents;
    return {
      id: t.id,
      title: t.title || 'Nova Aba',
      url: t.url,
      loading: t.loading,
      canGoBack: wc.navigationHistory.canGoBack(),
      canGoForward: wc.navigationHistory.canGoForward(),
    };
  });
}

function emitTabs(): void {
  mainWindow?.webContents.send('tabs:updated', {
    tabs: serializeTabs(),
    activeTabId,
  });
}

function emitDownloads(): void {
  const list = Array.from(downloads.values())
    .map((d) => d.entry)
    .sort((a, b) => b.startedAt - a.startedAt);
  mainWindow?.webContents.send('downloads:updated', list);
}

function navigateTab(tab: TabRecord, rawUrl: string): void {
  const settings = store.getSettings();
  if (!isUrlAllowed(rawUrl, settings)) {
    void tab.view.webContents.loadURL(getBlockedPageUrl(rawUrl));
    return;
  }
  void tab.view.webContents.loadURL(rawUrl);
}

function createTab(initialUrl?: string): string {
  if (!mainWindow) return '';
  const id = `tab-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const view = new WebContentsView({
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.contentView.addChildView(view);

  const tab: TabRecord = {
    id,
    view,
    title: 'Carregando...',
    url: initialUrl || store.getSettings().homeUrl,
    loading: true,
  };
  tabs.set(id, tab);
  activeTabId = id;

  const wc = view.webContents;

  wc.setWindowOpenHandler(({ url }) => {
    if (isUrlAllowed(url, store.getSettings())) {
      createTab(url);
    } else {
      navigateTab(tab, url);
    }
    return { action: 'deny' };
  });

  wc.on('before-input-event', (_event, input) => {
    if (input.control && input.shift && input.key.toLowerCase() === 'k') {
      mainWindow?.webContents.send('kiosk:prompt');
    }
  });

  wc.on('did-start-loading', () => {
    tab.loading = true;
    emitTabs();
  });

  wc.on('did-stop-loading', () => {
    tab.loading = false;
    tab.url = wc.getURL() || tab.url;
    tab.title = wc.getTitle() || tab.url;
    emitTabs();
  });

  wc.on('page-title-updated', (_e, title) => {
    tab.title = title;
    emitTabs();
  });

  const onNav = (_e: Electron.Event, url: string) => {
    tab.url = url;
    if (!url.startsWith('file://')) {
      const history = store.addHistory(tab.title || url, url);
      mainWindow?.webContents.send('history:updated', history);
    }
    emitTabs();
  };

  wc.on('did-navigate', onNav);
  wc.on('did-navigate-in-page', onNav);

  wc.on('did-fail-load', (_e, errorCode, _desc, validatedURL, isMainFrame) => {
    if (!isMainFrame || errorCode === -3) return;
    if (validatedURL && !isUrlAllowed(validatedURL, store.getSettings())) {
      void wc.loadURL(getBlockedPageUrl(validatedURL));
    }
  });

  updateActiveViewBounds();
  emitTabs();
  navigateTab(tab, tab.url);
  return id;
}

function closeTab(tabId: string): void {
  if (!mainWindow) return;
  const tab = tabs.get(tabId);
  if (!tab) return;

  mainWindow.contentView.removeChildView(tab.view);
  tab.view.webContents.close();
  tabs.delete(tabId);

  if (tabs.size === 0) {
    createTab(store.getSettings().homeUrl);
    return;
  }

  if (activeTabId === tabId) {
    const remaining = Array.from(tabs.keys());
    activeTabId = remaining[remaining.length - 1];
  }
  updateActiveViewBounds();
  emitTabs();
}

function setupSessionHooks(): void {
  const ses = session.defaultSession;

  ses.webRequest.onBeforeRequest((details, callback) => {
    if (details.resourceType === 'mainFrame') {
      const settings = store.getSettings();
      if (!isUrlAllowed(details.url, settings)) {
        const targetTab = Array.from(tabs.values()).find(
          (t) => t.view.webContents.id === details.webContentsId,
        );
        if (targetTab) {
          setImmediate(() => {
            void targetTab.view.webContents.loadURL(getBlockedPageUrl(details.url));
          });
        }
        callback({ cancel: true });
        return;
      }
    }
    callback({ cancel: false });
  });

  ses.on('will-download', (_event, item) => {
    const id = `dl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const entry: DownloadEntry = {
      id,
      filename: item.getFilename(),
      url: item.getURL(),
      savePath: '',
      receivedBytes: 0,
      totalBytes: item.getTotalBytes(),
      state: 'progressing',
      startedAt: Date.now(),
    };
    const record: ActiveDownloadRecord = { entry, item };
    downloads.set(id, record);
    emitDownloads();

    item.on('updated', (_e, state) => {
      entry.receivedBytes = item.getReceivedBytes();
      entry.totalBytes = item.getTotalBytes();
      entry.savePath = item.getSavePath() || entry.savePath;
      entry.state = state === 'progressing' ? 'progressing' : 'interrupted';
      emitDownloads();
    });

    item.once('done', (_e, state) => {
      entry.receivedBytes = item.getReceivedBytes();
      entry.totalBytes = item.getTotalBytes();
      entry.savePath = item.getSavePath() || entry.savePath;
      entry.state =
        state === 'completed'
          ? 'completed'
          : state === 'cancelled'
            ? 'cancelled'
            : 'interrupted';
      record.item = undefined;
      emitDownloads();
    });
  });
}

function applyKioskState(enabled: boolean): void {
  if (!mainWindow) return;
  mainWindow.setKiosk(enabled);
  mainWindow.setClosable(!enabled);
  if (enabled) {
    drawerOpen = false;
  }
  updateActiveViewBounds();
}

function createWindow(): void {
  store = new BrowserStore();
  setupSessionHooks();

  const iconPath = path.join(__dirname, '../assets/icon.png');
  mainWindow = new BrowserWindow({
    width: 1320,
    height: 840,
    minWidth: 880,
    minHeight: 600,
    title: 'FLR Browser',
    icon: iconPath,
    backgroundColor: '#070C18',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow.webContents.on('before-input-event', (_event, input) => {
    if (input.control && input.shift && input.key.toLowerCase() === 'k') {
      mainWindow?.webContents.send('kiosk:prompt');
    }
  });

  mainWindow.on('close', (e) => {
    if (store.getSettings().kioskMode) {
      e.preventDefault();
      mainWindow?.webContents.send('kiosk:prompt');
    }
  });

  mainWindow.on('resize', () => {
    updateActiveViewBounds();
  });

  mainWindow.on('closed', () => {
    tabs.clear();
    mainWindow = null;
  });

  void mainWindow.loadFile(path.join(__dirname, '../src/renderer/index.html'));
  mainWindow.webContents.once('did-finish-load', () => {
    if (store.getSettings().kioskMode) {
      applyKioskState(true);
    }
    createTab(store.getSettings().homeUrl);
  });
}

function registerIpc(): void {
  ipcMain.handle('app:init', () => ({
    tabs: serializeTabs(),
    activeTabId,
    settings: store.getPublicSettings(),
    bookmarks: store.getBookmarks(),
    history: store.getHistory(),
    downloads: Array.from(downloads.values())
      .map((d) => d.entry)
      .sort((a, b) => b.startedAt - a.startedAt),
  }));

  ipcMain.handle('tabs:create', (_e, url?: string) => {
    createTab(url || store.getSettings().homeUrl);
  });

  ipcMain.handle('tabs:switch', (_e, tabId: string) => {
    if (tabs.has(tabId)) {
      activeTabId = tabId;
      updateActiveViewBounds();
      emitTabs();
    }
  });

  ipcMain.handle('tabs:close', (_e, tabId: string) => {
    closeTab(tabId);
  });

  ipcMain.handle('nav:go', (_e, input: string) => {
    if (!activeTabId) return;
    const tab = tabs.get(activeTabId);
    if (!tab) return;
    const targetUrl = resolveNavigationInput(input, store.getSettings().searchEngineUrl);
    if (targetUrl) {
      navigateTab(tab, targetUrl);
    }
  });

  ipcMain.handle('nav:back', () => {
    const tab = activeTabId ? tabs.get(activeTabId) : undefined;
    if (tab?.view.webContents.navigationHistory.canGoBack()) {
      tab.view.webContents.navigationHistory.goBack();
    }
  });

  ipcMain.handle('nav:forward', () => {
    const tab = activeTabId ? tabs.get(activeTabId) : undefined;
    if (tab?.view.webContents.navigationHistory.canGoForward()) {
      tab.view.webContents.navigationHistory.goForward();
    }
  });

  ipcMain.handle('nav:reloadOrStop', () => {
    const tab = activeTabId ? tabs.get(activeTabId) : undefined;
    if (!tab) return;
    if (tab.loading) {
      tab.view.webContents.stop();
    } else {
      tab.view.webContents.reload();
    }
  });

  ipcMain.handle('nav:home', () => {
    const tab = activeTabId ? tabs.get(activeTabId) : undefined;
    if (!tab) return;
    navigateTab(tab, store.getSettings().homeUrl);
  });

  ipcMain.handle('ui:layout', (_e, opts: { drawerOpen: boolean; modalOpen: boolean }) => {
    drawerOpen = Boolean(opts.drawerOpen);
    modalOpen = Boolean(opts.modalOpen);
    updateActiveViewBounds();
  });

  ipcMain.handle('bookmarks:add', (_e, title: string, url: string) => {
    return store.addBookmark(title, url);
  });

  ipcMain.handle('bookmarks:remove', (_e, urlOrId: string) => {
    return store.removeBookmark(urlOrId);
  });

  ipcMain.handle('history:clear', () => {
    const cleared = store.clearHistory();
    mainWindow?.webContents.send('history:updated', cleared);
    return cleared;
  });

  ipcMain.handle('downloads:cancel', (_e, id: string) => {
    const rec = downloads.get(id);
    rec?.item?.cancel();
  });

  ipcMain.handle('downloads:open', (_e, savePath: string) => {
    if (savePath) {
      void shell.openPath(savePath);
    }
  });

  ipcMain.handle('downloads:showInFolder', (_e, savePath: string) => {
    if (savePath) {
      shell.showItemInFolder(savePath);
    }
  });

  ipcMain.handle('downloads:clear', () => {
    for (const [id, rec] of downloads.entries()) {
      if (rec.entry.state !== 'progressing') {
        downloads.delete(id);
      }
    }
    emitDownloads();
    return Array.from(downloads.values()).map((d) => d.entry);
  });

  ipcMain.handle('admin:verifyPin', (_e, pin: string) => {
    return store.verifyPin(pin);
  });

  ipcMain.handle(
    'admin:updateSettings',
    (_e, pin: string, patch: Partial<BrowserSettings>) => {
      if (!store.verifyPin(pin)) {
        return { ok: false };
      }
      const cleanPatch: Partial<BrowserSettings> = { ...patch };
      if (cleanPatch.blacklist) {
        cleanPatch.blacklist = cleanPatch.blacklist.map(normalizeDomain).filter(Boolean);
      }
      if (cleanPatch.whitelist) {
        cleanPatch.whitelist = cleanPatch.whitelist.map(normalizeDomain).filter(Boolean);
      }
      if (cleanPatch.homeUrl && !/^https?:\/\//i.test(cleanPatch.homeUrl)) {
        cleanPatch.homeUrl = `https://${cleanPatch.homeUrl}`;
      }
      const updated = store.updateSettings(cleanPatch);
      if (typeof cleanPatch.kioskMode === 'boolean') {
        applyKioskState(cleanPatch.kioskMode);
      }
      const pub = store.getPublicSettings();
      mainWindow?.webContents.send('settings:updated', pub);
      return { ok: true, settings: pub, kioskMode: updated.kioskMode };
    },
  );

  ipcMain.handle('admin:toggleKiosk', (_e, pin: string, enabled: boolean) => {
    if (!store.verifyPin(pin)) {
      return { ok: false };
    }
    const updated = store.updateSettings({ kioskMode: enabled });
    applyKioskState(updated.kioskMode);
    mainWindow?.webContents.send('settings:updated', store.getPublicSettings());
    return { ok: true, kioskMode: updated.kioskMode };
  });
}

app.whenReady().then(() => {
  app.setAppUserModelId('br.eng.flr.browser');
  registerIpc();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
