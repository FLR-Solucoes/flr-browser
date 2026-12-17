import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  DownloadItem,
  ipcMain,
  Menu,
  session,
  shell,
  WebContentsView,
} from 'electron';
import { AdBlockService } from './adblock';
import {
  isExternalProtocol,
  isUrlAllowed,
  resolveNavigationInput,
  upgradeToHttpsUrl,
} from './filter';
import { PinGuard, isPlainObject, isValidPin, validateSettingsPatch } from './security';
import { BrowserStore } from './store';
import type {
  BrowserSettings,
  ClearDataOptions,
  DownloadEntry,
  OmniboxSuggestion,
  PublicSettings,
  TabInfo,
  UpdateCheckResult,
  VpnStatus,
} from './types';
import { checkForUpdates } from './updater';
import { VpnService } from './vpn';

const TOP_CHROME_HEIGHT = 94;
const KIOSK_CHROME_HEIGHT = 44;
const FIND_BAR_HEIGHT = 40;
const OMNIBOX_HEIGHT = 232;
const DRAWER_WIDTH = 420;
const ADMIN_SESSION_MS = 10 * 60 * 1000;
const PERMISSION_TIMEOUT_MS = 60 * 1000;
const SAFE_PERMISSIONS = new Set(['fullscreen', 'clipboard-sanitized-write', 'pointerLock']);

const rendererDir = path.join(__dirname, '../src/renderer');

interface TabRecord {
  id: string;
  view: WebContentsView;
  title: string;
  url: string;
  favicon: string;
  loading: boolean;
  audible: boolean;
  muted: boolean;
  suppressNextStop: boolean;
}

interface ActiveDownload {
  entry: DownloadEntry;
  item: DownloadItem;
}

interface PendingPermission {
  id: string;
  origin: string;
  permission: string;
  wcId: number;
  callback: (granted: boolean) => void;
  timer?: NodeJS.Timeout;
}

let mainWindow: BrowserWindow | null = null;
let store: BrowserStore;
let adblock: AdBlockService;
let vpn: VpnService;
const tabs = new Map<string, TabRecord>();
let activeTabId: string | null = null;
const closedTabs: string[] = [];
const activeDownloads = new Map<string, ActiveDownload>();
const pinGuard = new PinGuard();
let adminUnlockedUntil = 0;
let drawerOpen = false;
let modalOpen = false;
let findOpen = false;
let omniboxOpen = false;
let sessionSaveTimer: NodeJS.Timeout | null = null;
let downloadsEmitTimer: NodeJS.Timeout | null = null;
let updateTimer: NodeJS.Timeout | null = null;
let lastUpdateResult: UpdateCheckResult | null = null;
let permissionCounter = 0;
let currentPermission: PendingPermission | null = null;
const permissionQueue: PendingPermission[] = [];

function isKiosk(): boolean {
  return Boolean(store?.getSettings().kioskMode);
}

function getBaseChromeHeight(): number {
  return isKiosk() ? KIOSK_CHROME_HEIGHT : TOP_CHROME_HEIGHT;
}

function getTopBarHeight(): number {
  if (isKiosk()) return KIOSK_CHROME_HEIGHT;
  return TOP_CHROME_HEIGHT + (findOpen ? FIND_BAR_HEIGHT : 0) + (omniboxOpen ? OMNIBOX_HEIGHT : 0);
}

function internalPage(fileName: string, params: Record<string, string>): string {
  const url = pathToFileURL(path.join(rendererDir, fileName));
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }
  return url.toString();
}

function getBlockedPageUrl(blockedUrl: string): string {
  return internalPage('blocked.html', { url: blockedUrl, mode: store.getSettings().filterMode });
}

function getErrorPageUrl(failedUrl: string, code: number, description: string): string {
  return internalPage('error.html', {
    url: failedUrl,
    code: String(code),
    desc: description || 'Falha ao carregar a página',
  });
}

function updateActiveViewBounds(): void {
  if (!mainWindow || !activeTabId) return;
  const active = tabs.get(activeTabId);
  if (!active) return;
  for (const [id, tab] of tabs.entries()) {
    tab.view.setVisible(id === activeTabId && !modalOpen);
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
    let canGoBack = false;
    let canGoForward = false;
    let zoom = 0;
    let muted = t.muted;
    let audible = t.audible;
    if (!wc.isDestroyed()) {
      canGoBack = wc.navigationHistory.canGoBack();
      canGoForward = wc.navigationHistory.canGoForward();
      zoom = Number(wc.getZoomLevel().toFixed(2));
      muted = wc.isAudioMuted();
      audible = wc.isCurrentlyAudible();
    }
    return {
      id: t.id,
      title: t.title || 'Nova Aba',
      url: t.url,
      favicon: t.favicon,
      loading: t.loading,
      canGoBack,
      canGoForward,
      audible,
      muted,
      zoom,
    };
  });
}

function emitTabs(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send('tabs:updated', { tabs: serializeTabs(), activeTabId });
}

function emitBookmarks(): void {
  mainWindow?.webContents.send('bookmarks:updated', store.getBookmarks());
}

function emitHistory(): void {
  mainWindow?.webContents.send('history:updated', store.getHistory());
}

function allDownloads(): DownloadEntry[] {
  const persisted = store.getDownloads().filter((d) => !activeDownloads.has(d.id));
  const active = Array.from(activeDownloads.values()).map((d) => d.entry);
  return [...active, ...persisted].sort((a, b) => b.startedAt - a.startedAt);
}

function emitDownloads(): void {
  if (downloadsEmitTimer) return;
  downloadsEmitTimer = setTimeout(() => {
    downloadsEmitTimer = null;
    mainWindow?.webContents.send('downloads:updated', allDownloads());
  }, 200);
}

function findTabByWebContentsId(webContentsId: number): TabRecord | undefined {
  for (const tab of tabs.values()) {
    if (!tab.view.webContents.isDestroyed() && tab.view.webContents.id === webContentsId) return tab;
  }
  return undefined;
}

function getActiveTab(): TabRecord | undefined {
  return activeTabId ? tabs.get(activeTabId) : undefined;
}

function scheduleSessionSave(): void {
  if (sessionSaveTimer) clearTimeout(sessionSaveTimer);
  sessionSaveTimer = setTimeout(() => {
    sessionSaveTimer = null;
    persistSession(false);
  }, 600);
}

function persistSession(cleanExit: boolean): void {
  if (!store) return;
  const settings = store.getSettings();
  if (!settings.restoreSession) {
    store.saveSession([], 0, cleanExit);
    return;
  }
  const list = Array.from(tabs.values());
  const savedIndexes: number[] = [];
  const urls: string[] = [];
  list.forEach((tab, index) => {
    if (/^https?:\/\//i.test(tab.url)) {
      savedIndexes.push(index);
      urls.push(tab.url);
    }
  });
  const activeIndex = list.findIndex((t) => t.id === activeTabId);
  const mappedActive = Math.max(0, savedIndexes.indexOf(activeIndex));
  store.saveSession(urls, mappedActive, cleanExit);
}

// ---------------------------------------------------------------------------
// Permissions
// ---------------------------------------------------------------------------

function originFromUrl(rawUrl: string | undefined | null): string {
  if (!rawUrl) return '';
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return parsed.origin;
  } catch {
    // ignore
  }
  return '';
}

function finishPermission(p: PendingPermission, decision: 'allow' | 'deny', remember: boolean): void {
  if (p.timer) clearTimeout(p.timer);
  if (remember && p.origin) {
    store.setPermissionDecision(p.origin, p.permission, decision, true);
  }
  try {
    p.callback(decision === 'allow');
  } catch {
    // ignore
  }
  if (currentPermission?.id === p.id) currentPermission = null;
  showNextPermission();
}

function showNextPermission(): void {
  if (currentPermission || permissionQueue.length === 0 || !mainWindow || mainWindow.isDestroyed()) return;
  const next = permissionQueue.shift();
  if (!next) return;
  currentPermission = next;
  modalOpen = true;
  updateActiveViewBounds();
  mainWindow.webContents.send('permission:request', {
    id: next.id,
    origin: next.origin,
    permission: next.permission,
  });
  next.timer = setTimeout(() => {
    if (currentPermission?.id === next.id) finishPermission(next, 'deny', false);
  }, PERMISSION_TIMEOUT_MS);
}

function setupPermissions(): void {
  const ses = session.defaultSession;

  ses.setPermissionCheckHandler((_wc, permission, requestingOrigin) => {
    if (SAFE_PERMISSIONS.has(permission)) return true;
    const origin = originFromUrl(requestingOrigin);
    if (!origin) return false;
    return store.getPermissionDecision(origin, permission) === 'allow';
  });

  ses.setPermissionRequestHandler((wc, permission, callback, details) => {
    if (SAFE_PERMISSIONS.has(permission)) {
      callback(true);
      return;
    }
    if (wc === mainWindow?.webContents || wc.isDestroyed()) {
      callback(false);
      return;
    }
    const detailUrl = (details as { requestingUrl?: string } | undefined)?.requestingUrl;
    const origin = originFromUrl(detailUrl) || originFromUrl(wc.getURL());
    if (!origin) {
      callback(false);
      return;
    }
    const remembered = store.getPermissionDecision(origin, permission);
    if (remembered) {
      callback(remembered === 'allow');
      return;
    }
    permissionCounter += 1;
    permissionQueue.push({
      id: `perm-${permissionCounter}`,
      origin,
      permission,
      wcId: wc.id,
      callback,
    });
    showNextPermission();
  });
}

// ---------------------------------------------------------------------------
// Network: policy filter + adblock + DNT + proxy + DNS
// ---------------------------------------------------------------------------

function policyCheckUrl(rawUrl: string): string | null {
  if (/^https?:\/\//i.test(rawUrl)) return rawUrl;
  if (rawUrl.startsWith('wss://')) return `https://${rawUrl.slice(6)}`;
  if (rawUrl.startsWith('ws://')) return `http://${rawUrl.slice(5)}`;
  return null;
}

let adblockCountEmitTimer: NodeJS.Timeout | null = null;

function installRequestHandler(): void {
  const ses = session.defaultSession;
  ses.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (details, callback) => {
    const checkUrl = policyCheckUrl(details.url);
    if (!checkUrl) {
      callback({ cancel: false });
      return;
    }
    const settings = store.getSettings();
    if (!isUrlAllowed(checkUrl, settings)) {
      callback({ cancel: true });
      return;
    }
    if (adblock.isActive) {
      adblock.handleBeforeRequest(details, (response) => {
        callback(response);
        if (response.cancel || response.redirectURL) {
          if (!adblockCountEmitTimer) {
            adblockCountEmitTimer = setTimeout(() => {
              adblockCountEmitTimer = null;
              mainWindow?.webContents.send('adblock:status', adblockStatus());
            }, 400);
          }
        }
      });
      return;
    }
    callback({ cancel: false });
  });
}

function adblockStatus(): { enabled: boolean; ready: boolean; blockedCount: number; error: string } {
  return {
    enabled: adblock.isActive,
    ready: adblock.ready,
    blockedCount: adblock.blockedCount,
    error: adblock.error,
  };
}

function installDntHandler(): void {
  const ses = session.defaultSession;
  ses.webRequest.onBeforeSendHeaders((details, callback) => {
    if (store.getSettings().sendDNT) {
      details.requestHeaders['DNT'] = '1';
      details.requestHeaders['Sec-GPC'] = '1';
    }
    callback({ requestHeaders: details.requestHeaders });
  });
}

async function applyAdblockSetting(enabled: boolean): Promise<void> {
  const ses = session.defaultSession;
  try {
    if (enabled) {
      await adblock.enable(ses);
    } else {
      adblock.disable(ses);
    }
  } catch (err) {
    console.error('Adblock setup failed:', err);
  }
  mainWindow?.webContents.send('adblock:status', adblockStatus());
}

async function applyProxy(settings: BrowserSettings): Promise<void> {
  const ses = session.defaultSession;
  try {
    if (settings.proxyMode === 'direct') {
      await ses.setProxy({ mode: 'direct' });
    } else if (settings.proxyMode === 'manual' && settings.proxyRules.trim()) {
      await ses.setProxy({
        mode: 'fixed_servers',
        proxyRules: settings.proxyRules.trim(),
        proxyBypassRules: settings.proxyBypass.trim() || '<local>',
      });
    } else {
      await ses.setProxy({ mode: 'system' });
    }
  } catch (err) {
    console.error('Failed to apply proxy:', err);
  }
}

async function applyDns(securing: boolean): Promise<void> {
  try {
    if (securing) {
      await app.configureHostResolver({
        secureDnsMode: 'secure',
        secureDnsServers: ['https://cloudflare-dns.com/dns-query', 'https://dns.quad9.net/dns-query'],
      });
    } else {
      await app.configureHostResolver({ secureDnsMode: 'automatic' });
    }
  } catch (err) {
    console.error('Failed to configure DNS:', err);
  }
}

// ---------------------------------------------------------------------------
// Navigation helpers
// ---------------------------------------------------------------------------

function navigateTabToResolvedUrl(tab: TabRecord, targetUrl: string): void {
  const wc = tab.view.webContents;
  if (wc.isDestroyed()) return;
  let target = targetUrl.trim();
  if (!target) return;
  if (isExternalProtocol(target)) {
    void shell.openExternal(target);
    return;
  }
  const settings = store.getSettings();
  target = upgradeToHttpsUrl(target, settings.httpsOnly);
  if (target === 'about:blank') {
    void wc.loadURL('about:blank').catch(() => undefined);
    return;
  }
  if (!isUrlAllowed(target, settings)) {
    tab.url = target;
    tab.title = 'Site bloqueado';
    tab.favicon = '';
    tab.loading = false;
    emitTabs();
    void wc.loadURL(getBlockedPageUrl(target)).catch(() => undefined);
    return;
  }
  void wc.loadURL(target).catch(() => undefined);
}

function navigateTabInput(tab: TabRecord, input: string): void {
  const settings = store.getSettings();
  const trimmed = (input ?? '').trim();
  if (!trimmed) return;
  if (isExternalProtocol(trimmed)) {
    void shell.openExternal(trimmed);
    return;
  }
  const target = resolveNavigationInput(trimmed, settings.searchEngineUrl, { httpsOnly: settings.httpsOnly });
  if (!target) return;
  navigateTabToResolvedUrl(tab, target);
}

function openContextMenu(tab: TabRecord, params: Electron.ContextMenuParams): void {
  const wc = tab.view.webContents;
  const template: Electron.MenuItemConstructorOptions[] = [];
  const addSeparator = () => {
    if (template.length && template[template.length - 1].type !== 'separator') {
      template.push({ type: 'separator' });
    }
  };

  if (params.linkURL) {
    if (isUrlAllowed(params.linkURL, store.getSettings()) && !isKiosk()) {
      template.push({
        label: 'Abrir link em nova aba',
        click: () => createTab(params.linkURL),
      });
    }
    template.push({
      label: 'Copiar endereço do link',
      click: () => clipboard.writeText(params.linkURL),
    });
  }
  if (params.mediaType === 'image' && params.srcURL) {
    template.push({
      label: 'Abrir imagem em nova aba',
      click: () => {
        if (!isKiosk()) createTab(params.srcURL);
        else navigateTabToResolvedUrl(tab, params.srcURL);
      },
    });
    template.push({
      label: 'Copiar endereço da imagem',
      click: () => clipboard.writeText(params.srcURL),
    });
  }
  if (params.selectionText) {
    template.push({
      label: 'Copiar',
      role: 'copy',
    });
    const query = params.selectionText.trim().slice(0, 200);
    if (query) {
      template.push({
        label: `Pesquisar "${query.length > 24 ? `${query.slice(0, 24)}…` : query}"`,
        click: () => {
          if (!isKiosk()) {
            const newTab = createTab();
            const created = tabs.get(newTab);
            if (created) navigateTabInput(created, query);
          }
        },
      });
    }
  }
  if (params.isEditable) {
    addSeparator();
    template.push({ label: 'Desfazer', role: 'undo', enabled: params.editFlags.canUndo });
    template.push({ label: 'Refazer', role: 'redo', enabled: params.editFlags.canRedo });
    template.push({ type: 'separator' });
    template.push({ label: 'Recortar', role: 'cut', enabled: params.editFlags.canCut });
    template.push({ label: 'Copiar', role: 'copy', enabled: params.editFlags.canCopy });
    template.push({ label: 'Colar', role: 'paste', enabled: params.editFlags.canPaste });
    template.push({ label: 'Selecionar tudo', role: 'selectAll', enabled: params.editFlags.canSelectAll });
  }
  addSeparator();
  template.push(
    { label: 'Voltar', enabled: wc.navigationHistory.canGoBack(), click: () => wc.navigationHistory.goBack() },
    { label: 'Avançar', enabled: wc.navigationHistory.canGoForward(), click: () => wc.navigationHistory.goForward() },
    { label: 'Recarregar', click: () => wc.reload() },
  );
  addSeparator();
  template.push({
    label: 'Copiar endereço da página',
    click: () => clipboard.writeText(tab.url),
  });
  if (!isKiosk()) {
    template.push({
      label: 'Inspecionar elemento',
      click: () => wc.inspectElement(params.x, params.y),
    });
  }
  Menu.buildFromTemplate(template).popup({ window: mainWindow ?? undefined });
}

// ---------------------------------------------------------------------------
// Tabs
// ---------------------------------------------------------------------------

function createTab(initialUrl?: string, options: { background?: boolean } = {}): string {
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

  const startUrl = initialUrl || store.getSettings().homeUrl;
  const tab: TabRecord = {
    id,
    view,
    title: 'Carregando...',
    url: startUrl,
    favicon: '',
    loading: true,
    audible: false,
    muted: false,
    suppressNextStop: false,
  };
  tabs.set(id, tab);
  if (!options.background || !activeTabId) {
    activeTabId = id;
  }

  const wc = view.webContents;

  wc.setWindowOpenHandler(({ url }) => {
    if (isExternalProtocol(url)) {
      void shell.openExternal(url);
      return { action: 'deny' };
    }
    if (isKiosk()) {
      navigateTabToResolvedUrl(tab, url);
    } else {
      createTab(url);
    }
    return { action: 'deny' };
  });

  wc.on('before-input-event', (event, input) => {
    if (handleShortcut(input)) event.preventDefault();
  });

  wc.on('will-navigate', (event, url) => {
    if (isExternalProtocol(url)) {
      event.preventDefault();
      void shell.openExternal(url);
    }
  });

  wc.on('did-start-loading', () => {
    tab.loading = true;
    emitTabs();
  });

  wc.on('did-stop-loading', () => {
    tab.loading = false;
    if (tab.suppressNextStop) {
      tab.suppressNextStop = false;
      emitTabs();
      scheduleSessionSave();
      return;
    }
    const current = wc.getURL();
    if (/^https?:\/\//i.test(current)) {
      tab.url = current;
      tab.title = wc.getTitle() || tab.title || current;
    }
    emitTabs();
    scheduleSessionSave();
  });

  wc.on('page-title-updated', (_e, title) => {
    if (wc.getURL().startsWith('file://')) return;
    if (title) {
      tab.title = title;
      store.updateLatestHistoryMeta(tab.url, title);
      emitHistory();
      emitTabs();
      scheduleSessionSave();
    }
  });

  wc.on('page-favicon-updated', (_e, favicons) => {
    const valid = (favicons || []).find(
      (f) => typeof f === 'string' && (/^https?:\/\//i.test(f) || f.startsWith('data:image/')) && f.length < 200_000,
    );
    if (valid) {
      tab.favicon = valid;
      store.updateLatestHistoryMeta(tab.url, undefined, valid);
      emitHistory();
      emitTabs();
    }
  });

  const onNav = (_e: Electron.Event, url: string) => {
    if (url.startsWith('file://') || url.startsWith('about:')) {
      // Páginas internas (bloqueio/erro) não substituem a URL exibida.
      tab.loading = false;
      emitTabs();
      return;
    }
    tab.url = url;
    tab.title = wc.getTitle() || tab.title || url;
    if (/^https?:\/\//i.test(url)) {
      store.addHistory(tab.title, url, tab.favicon || undefined);
      emitHistory();
      scheduleSessionSave();
    }
    emitTabs();
  };

  wc.on('did-navigate', onNav);
  wc.on('did-navigate-in-page', onNav);

  wc.on('did-fail-load', (_e, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame || errorCode === -3) return;
    const failed = validatedURL || tab.url;
    if (isExternalProtocol(failed)) {
      void shell.openExternal(failed);
      return;
    }
    if (!/^https?:\/\//i.test(failed)) return;
    const settings = store.getSettings();
    tab.suppressNextStop = true;
    if (!isUrlAllowed(failed, settings)) {
      tab.url = failed;
      tab.title = 'Site bloqueado';
      tab.favicon = '';
      tab.loading = false;
      emitTabs();
      void wc.loadURL(getBlockedPageUrl(failed)).catch(() => undefined);
    } else {
      tab.url = failed;
      tab.title = 'Erro ao carregar';
      tab.favicon = '';
      tab.loading = false;
      emitTabs();
      void wc.loadURL(getErrorPageUrl(failed, errorCode, errorDescription)).catch(() => undefined);
    }
  });

  wc.on('audio-state-changed', () => {
    if (wc.isDestroyed()) return;
    tab.audible = wc.isCurrentlyAudible();
    tab.muted = wc.isAudioMuted();
    emitTabs();
  });

  wc.on('context-menu', (_e, params) => openContextMenu(tab, params));

  wc.on('found-in-page', (_e, result) => {
    mainWindow?.webContents.send('find:result', {
      activeMatchOrdinal: result.activeMatchOrdinal,
      matches: result.matches,
      finalUpdate: result.finalUpdate,
    });
  });

  updateActiveViewBounds();
  emitTabs();
  navigateTabToResolvedUrl(tab, tab.url);
  return id;
}

function closeTab(tabId: string): void {
  if (!mainWindow) return;
  const tab = tabs.get(tabId);
  if (!tab) return;

  const order = Array.from(tabs.keys());
  const closingIndex = order.indexOf(tabId);
  const url = tab.url;
  if (/^https?:\/\//i.test(url)) {
    closedTabs.push(url);
    if (closedTabs.length > 25) closedTabs.shift();
  }

  mainWindow.contentView.removeChildView(tab.view);
  if (!tab.view.webContents.isDestroyed()) {
    tab.view.webContents.close();
  }
  tabs.delete(tabId);

  if (tabs.size === 0) {
    activeTabId = null;
    createTab(store.getSettings().homeUrl);
    return;
  }

  if (activeTabId === tabId) {
    const remaining = Array.from(tabs.keys());
    activeTabId = remaining[Math.min(closingIndex, remaining.length - 1)];
  }
  updateActiveViewBounds();
  emitTabs();
  scheduleSessionSave();
}

function reopenClosedTab(): void {
  const url = closedTabs.pop();
  if (!url) return;
  if (isKiosk()) {
    const active = getActiveTab();
    if (active) navigateTabToResolvedUrl(active, url);
    return;
  }
  createTab(url);
}

function cycleTab(direction: 1 | -1): void {
  const order = Array.from(tabs.keys());
  if (order.length < 2 || !activeTabId) return;
  const index = order.indexOf(activeTabId);
  const next = order[(index + direction + order.length) % order.length];
  activeTabId = next;
  updateActiveViewBounds();
  emitTabs();
}

function applyZoom(delta: number | 'reset'): void {
  const tab = getActiveTab();
  if (!tab) return;
  const wc = tab.view.webContents;
  if (wc.isDestroyed()) return;
  if (delta === 'reset') {
    wc.setZoomLevel(0);
  } else {
    const next = Math.max(-4, Math.min(4, wc.getZoomLevel() + delta * 0.5));
    wc.setZoomLevel(next);
  }
  emitTabs();
}

function toggleBookmarkForActive(): void {
  const tab = getActiveTab();
  if (!tab || !/^https?:\/\//i.test(tab.url)) return;
  const exists = store.getBookmarks().some((b) => b.url === tab.url);
  if (exists) store.removeBookmark(tab.url);
  else store.addBookmark(tab.title, tab.url, tab.favicon || undefined);
  emitBookmarks();
  emitTabs();
}

function toggleMuteTab(tabId: string): void {
  const tab = tabs.get(tabId);
  if (!tab || tab.view.webContents.isDestroyed()) return;
  tab.view.webContents.setAudioMuted(!tab.view.webContents.isAudioMuted());
  emitTabs();
}

function startFind(query: string, forward: boolean, findNext: boolean): void {
  const tab = getActiveTab();
  if (!tab || tab.view.webContents.isDestroyed()) return;
  const text = query.slice(0, 500);
  if (!text) {
    tab.view.webContents.stopFindInPage('clearSelection');
    mainWindow?.webContents.send('find:result', { activeMatchOrdinal: 0, matches: 0, finalUpdate: true });
    return;
  }
  tab.view.webContents.findInPage(text, { forward, findNext });
}

function stopFind(action: 'clear' | 'keep'): void {
  const tab = getActiveTab();
  if (tab && !tab.view.webContents.isDestroyed()) {
    tab.view.webContents.stopFindInPage(action === 'clear' ? 'clearSelection' : 'keepSelection');
  }
}

// ---------------------------------------------------------------------------
// Shortcuts
// ---------------------------------------------------------------------------

function sendUi(channel: string, ...args: unknown[]): void {
  mainWindow?.webContents.send(channel, ...args);
}

function handleShortcut(input: Electron.Input): boolean {
  if (input.type !== 'keyDown') return false;
  const key = String(input.key || '').toLowerCase();
  const ctrl = Boolean(input.control || input.meta);
  const shift = Boolean(input.shift);
  const alt = Boolean(input.alt);

  if (ctrl && shift && key === 'k') {
    sendUi('kiosk:prompt');
    return true;
  }
  if (key === 'f11') {
    if (mainWindow) mainWindow.setFullScreen(!mainWindow.isFullScreen());
    return true;
  }
  if (key === 'f12' || (ctrl && shift && key === 'i')) {
    if (!isKiosk()) {
      const tab = getActiveTab();
      if (tab && !tab.view.webContents.isDestroyed()) tab.view.webContents.toggleDevTools();
    }
    return true;
  }
  if (ctrl && !shift && !alt && key === 't') {
    if (!isKiosk()) createTab();
    return true;
  }
  if (ctrl && !shift && !alt && key === 'w') {
    if (!isKiosk() && activeTabId) closeTab(activeTabId);
    return true;
  }
  if (ctrl && shift && key === 't') {
    reopenClosedTab();
    return true;
  }
  if (ctrl && key === 'tab') {
    cycleTab(shift ? -1 : 1);
    return true;
  }
  if (ctrl && !shift && !alt && (key === 'l' || key === 'k')) {
    sendUi('ui:focus-address');
    return true;
  }
  if ((ctrl && !alt && key === 'r') || key === 'f5') {
    const tab = getActiveTab();
    if (tab && !tab.view.webContents.isDestroyed()) {
      if (shift || (ctrl && key === 'f5')) void tab.view.webContents.loadURL(tab.url).catch(() => undefined);
      else tab.view.webContents.reload();
    }
    return true;
  }
  if (alt && !ctrl && key === 'arrowleft') {
    const tab = getActiveTab();
    if (tab?.view.webContents.navigationHistory.canGoBack()) tab.view.webContents.navigationHistory.goBack();
    return true;
  }
  if (alt && !ctrl && key === 'arrowright') {
    const tab = getActiveTab();
    if (tab?.view.webContents.navigationHistory.canGoForward()) tab.view.webContents.navigationHistory.goForward();
    return true;
  }
  if (ctrl && !shift && !alt && key === 'd') {
    toggleBookmarkForActive();
    return true;
  }
  if (ctrl && !shift && !alt && key === 'f') {
    if (!isKiosk()) sendUi('ui:find:open');
    return true;
  }
  if (ctrl && !shift && !alt && key === 'h') {
    sendUi('ui:open-drawer', 'history');
    return true;
  }
  if (ctrl && !shift && !alt && key === 'j') {
    sendUi('ui:open-drawer', 'downloads');
    return true;
  }
  if (ctrl && !shift && !alt && key === 'p') {
    const tab = getActiveTab();
    if (tab && !tab.view.webContents.isDestroyed()) tab.view.webContents.print({});
    return true;
  }
  if (ctrl && !alt && (key === '+' || key === '=' || key === 'add')) {
    applyZoom(1);
    return true;
  }
  if (ctrl && !alt && (key === '-' || key === '_' || key === 'subtract')) {
    applyZoom(-1);
    return true;
  }
  if (ctrl && !alt && (key === '0' || key === 'numpad0')) {
    applyZoom('reset');
    return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Downloads
// ---------------------------------------------------------------------------

function uniqueFilePath(dir: string, filename: string): string {
  const safeName = path.basename(filename || 'download').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_') || 'download';
  const ext = path.extname(safeName);
  const base = safeName.slice(0, safeName.length - ext.length) || 'download';
  let candidate = path.join(dir, safeName);
  let counter = 1;
  while (fs.existsSync(candidate)) {
    candidate = path.join(dir, `${base} (${counter})${ext}`);
    counter += 1;
  }
  return candidate;
}

function setupDownloads(): void {
  const ses = session.defaultSession;
  ses.on('will-download', (_event, item) => {
    const settings = store.getSettings();
    const id = `dl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const filename = item.getFilename();
    let savePath = '';
    if (!settings.askDownloadPath) {
      const dir = settings.downloadDir && fs.existsSync(settings.downloadDir)
        ? settings.downloadDir
        : app.getPath('downloads');
      savePath = uniqueFilePath(dir, filename);
      item.setSavePath(savePath);
    }
    const entry: DownloadEntry = {
      id,
      filename,
      url: item.getURL(),
      savePath,
      receivedBytes: 0,
      totalBytes: item.getTotalBytes(),
      state: 'progressing',
      startedAt: Date.now(),
    };
    const record: ActiveDownload = { entry, item };
    activeDownloads.set(id, record);
    emitDownloads();

    item.on('updated', () => {
      entry.receivedBytes = item.getReceivedBytes();
      entry.totalBytes = item.getTotalBytes();
      entry.savePath = item.getSavePath() || entry.savePath;
      if (item.isPaused()) entry.state = 'paused';
      else entry.state = 'progressing';
      emitDownloads();
    });

    item.once('done', (_e, state) => {
      entry.receivedBytes = item.getReceivedBytes();
      entry.totalBytes = item.getTotalBytes();
      entry.savePath = item.getSavePath() || entry.savePath;
      entry.state = state === 'completed' ? 'completed' : state === 'cancelled' ? 'cancelled' : 'interrupted';
      activeDownloads.delete(id);
      store.upsertDownload(entry);
      emitDownloads();
    });
  });
}

// ---------------------------------------------------------------------------
// Kiosk / admin
// ---------------------------------------------------------------------------

function applyKioskState(enabled: boolean): void {
  if (!mainWindow) return;
  mainWindow.setKiosk(enabled);
  mainWindow.setClosable(!enabled);
  mainWindow.setMinimizable(!enabled);
  if (enabled) {
    drawerOpen = false;
    omniboxOpen = false;
  } else {
    mainWindow.setClosable(true);
    mainWindow.setMinimizable(true);
  }
  updateActiveViewBounds();
}

function isAdminUnlocked(): boolean {
  return Date.now() < adminUnlockedUntil;
}

function touchAdminSession(): void {
  adminUnlockedUntil = Date.now() + ADMIN_SESSION_MS;
}

function lockAdmin(): void {
  adminUnlockedUntil = 0;
}

// ---------------------------------------------------------------------------
// Window
// ---------------------------------------------------------------------------

function createWindow(): void {
  const iconPath = path.join(__dirname, '../assets/icon.png');
  mainWindow = new BrowserWindow({
    width: 1320,
    height: 840,
    minWidth: 880,
    minHeight: 600,
    title: 'FLR Browser',
    icon: iconPath,
    backgroundColor: '#080D1A',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (handleShortcut(input)) event.preventDefault();
  });

  mainWindow.on('resize', () => updateActiveViewBounds());

  mainWindow.on('close', (e) => {
    if (isKiosk()) {
      e.preventDefault();
      sendUi('kiosk:prompt');
    }
  });

  mainWindow.on('closed', () => {
    tabs.clear();
    activeTabId = null;
    mainWindow = null;
  });

  void mainWindow.loadFile(path.join(rendererDir, 'index.html'));
  mainWindow.webContents.once('did-finish-load', () => {
    if (isKiosk()) applyKioskState(true);
    restoreOrCreateTabs();
  });
}

function restoreOrCreateTabs(): void {
  const settings = store.getSettings();
  const sessionData = store.getSession();
  const urls = settings.restoreSession
    ? sessionData.tabs.filter((u) => isUrlAllowed(u, settings))
    : [];
  if (urls.length === 0) {
    createTab(settings.homeUrl);
    return;
  }
  const activeIndex = Math.min(Math.max(0, sessionData.activeIndex), urls.length - 1);
  urls.forEach((url) => createTab(url));
  const order = Array.from(tabs.keys());
  if (order[activeIndex]) {
    activeTabId = order[activeIndex];
    updateActiveViewBounds();
    emitTabs();
  }
}

// ---------------------------------------------------------------------------
// IPC
// ---------------------------------------------------------------------------

function isTrustedSender(event: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent): boolean {
  return Boolean(mainWindow && !mainWindow.isDestroyed() && event.sender === mainWindow.webContents);
}

function handle(channel: string, fn: (event: Electron.IpcMainInvokeEvent, ...args: unknown[]) => unknown): void {
  ipcMain.handle(channel, (event, ...args) => {
    if (!isTrustedSender(event)) throw new Error('Sender não autorizado.');
    return fn(event, ...args);
  });
}

function asString(value: unknown, max = 4096): string {
  return typeof value === 'string' ? value.slice(0, max) : '';
}

function registerIpc(): void {
  handle('app:init', () => ({
    tabs: serializeTabs(),
    activeTabId,
    settings: store.getPublicSettings(),
    bookmarks: store.getBookmarks(),
    history: store.getHistory(),
    downloads: allDownloads(),
    adblock: adblockStatus(),
    version: app.getVersion(),
    layout: { drawerOpen, modalOpen, findOpen, omniboxOpen },
  }));

  handle('tabs:create', (_e, url) => {
    if (isKiosk()) {
      const active = getActiveTab();
      if (active && typeof url === 'string' && url) navigateTabToResolvedUrl(active, url);
      else if (active) navigateTabToResolvedUrl(active, store.getSettings().homeUrl);
      return;
    }
    createTab(typeof url === 'string' && url ? url : undefined);
  });

  handle('tabs:switch', (_e, tabId) => {
    if (typeof tabId === 'string' && tabs.has(tabId)) {
      activeTabId = tabId;
      updateActiveViewBounds();
      emitTabs();
      scheduleSessionSave();
    }
  });

  handle('tabs:close', (_e, tabId) => {
    if (typeof tabId === 'string' && !isKiosk()) closeTab(tabId);
  });

  handle('tabs:reopenClosed', () => reopenClosedTab());
  handle('tabs:toggleMute', (_e, tabId) => {
    if (typeof tabId === 'string') toggleMuteTab(tabId);
  });

  handle('nav:go', (_e, input) => {
    const tab = getActiveTab();
    if (tab) navigateTabInput(tab, asString(input, 8192));
  });

  handle('nav:back', () => {
    const tab = getActiveTab();
    if (tab?.view.webContents.navigationHistory.canGoBack()) tab.view.webContents.navigationHistory.goBack();
  });

  handle('nav:forward', () => {
    const tab = getActiveTab();
    if (tab?.view.webContents.navigationHistory.canGoForward()) tab.view.webContents.navigationHistory.goForward();
  });

  handle('nav:reloadOrStop', () => {
    const tab = getActiveTab();
    if (!tab || tab.view.webContents.isDestroyed()) return;
    if (tab.loading) tab.view.webContents.stop();
    else tab.view.webContents.reload();
  });

  handle('nav:reloadHard', () => {
    const tab = getActiveTab();
    if (tab && !tab.view.webContents.isDestroyed()) void tab.view.webContents.loadURL(tab.url).catch(() => undefined);
  });

  handle('nav:home', () => {
    const tab = getActiveTab();
    if (tab) navigateTabToResolvedUrl(tab, store.getSettings().homeUrl);
  });

  handle('nav:zoom', (_e, delta) => {
    if (delta === 'reset') applyZoom('reset');
    else if (typeof delta === 'number' && Number.isFinite(delta)) applyZoom(delta > 0 ? 1 : -1);
  });

  handle('ui:layout', (_e, opts) => {
    if (!isPlainObject(opts)) return;
    drawerOpen = Boolean(opts.drawerOpen);
    modalOpen = Boolean(opts.modalOpen) || Boolean(currentPermission);
    findOpen = Boolean(opts.findOpen) && !isKiosk();
    omniboxOpen = Boolean(opts.omniboxOpen) && !isKiosk();
    updateActiveViewBounds();
  });

  handle('omnibox:suggest', (_e, input) => store.getOmniboxSuggestions(asString(input, 500), 8));

  handle('bookmarks:add', (_e, title, url, favicon) => {
    const cleanUrl = asString(url, 2048);
    if (!/^https?:\/\//i.test(cleanUrl)) return store.getBookmarks();
    const cleanFavicon = typeof favicon === 'string' && /^(https?:\/\/|data:image\/)/i.test(favicon) ? favicon.slice(0, 200_000) : undefined;
    const result = store.addBookmark(asString(title, 300), cleanUrl, cleanFavicon);
    emitBookmarks();
    return result;
  });

  handle('bookmarks:remove', (_e, urlOrId) => {
    const result = store.removeBookmark(asString(urlOrId, 2048));
    emitBookmarks();
    return result;
  });

  handle('bookmarks:export', async () => {
    const win = mainWindow;
    if (!win) return { ok: false };
    const { canceled, filePath } = await dialog.showSaveDialog(win, {
      title: 'Exportar favoritos',
      defaultPath: 'flr-favoritos.html',
      filters: [{ name: 'Favoritos HTML', extensions: ['html'] }],
    });
    if (canceled || !filePath) return { ok: false };
    const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const lines = store.getBookmarks().map(
      (b) => `    <DT><A HREF="${escapeHtml(b.url)}" ADD_DATE="${Math.floor(b.createdAt / 1000)}">${escapeHtml(b.title)}</A>`,
    );
    const html = `<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">\n<TITLE>Bookmarks</TITLE>\n<H1>Bookmarks</H1>\n<DL><p>\n${lines.join('\n')}\n</DL><p>\n`;
    fs.writeFileSync(filePath, html, 'utf-8');
    return { ok: true, count: store.getBookmarks().length };
  });

  handle('bookmarks:import', async () => {
    const win = mainWindow;
    if (!win) return { ok: false, bookmarks: store.getBookmarks() };
    const { canceled, filePaths } = await dialog.showOpenDialog(win, {
      title: 'Importar favoritos (HTML)',
      properties: ['openFile'],
      filters: [{ name: 'Favoritos HTML', extensions: ['html', 'htm'] }],
    });
    if (canceled || !filePaths[0]) return { ok: false, bookmarks: store.getBookmarks() };
    const html = fs.readFileSync(filePaths[0], 'utf-8').slice(0, 5_000_000);
    const items: Array<{ title: string; url: string }> = [];
    const re = /<A\s+[^>]*HREF="([^"]+)"[^>]*>([\s\S]*?)<\/A>/gi;
    let match: RegExpExecArray | null;
    while ((match = re.exec(html))) {
      const url = match[1].replace(/&amp;/g, '&').trim();
      const title = match[2].replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').trim();
      if (/^https?:\/\//i.test(url)) items.push({ title: title || url, url });
    }
    const bookmarks = store.importBookmarks(items);
    emitBookmarks();
    return { ok: true, count: items.length, bookmarks };
  });

  handle('history:remove', (_e, id) => {
    const result = store.removeHistory(asString(id, 200));
    emitHistory();
    return result;
  });

  handle('history:clear', () => {
    const result = store.clearHistory();
    emitHistory();
    return result;
  });

  handle('history:export', async () => {
    const win = mainWindow;
    if (!win) return { ok: false };
    const { canceled, filePath } = await dialog.showSaveDialog(win, {
      title: 'Exportar histórico',
      defaultPath: 'flr-historico.csv',
      filters: [{ name: 'CSV', extensions: ['csv'] }],
    });
    if (canceled || !filePath) return { ok: false };
    const rows = ['titulo,url,visitado_em'];
    for (const h of store.getHistory()) {
      const esc = (s: string) => `"${s.replace(/"/g, '""')}"`;
      rows.push(`${esc(h.title)},${esc(h.url)},${new Date(h.visitedAt).toISOString()}`);
    }
    fs.writeFileSync(filePath, rows.join('\n'), 'utf-8');
    return { ok: true, count: store.getHistory().length };
  });

  handle('downloads:cancel', (_e, id) => {
    if (typeof id !== 'string') return;
    activeDownloads.get(id)?.item.cancel();
  });

  handle('downloads:pause', (_e, id) => {
    if (typeof id !== 'string') return;
    const rec = activeDownloads.get(id);
    if (rec && rec.item.canResume()) return; // já pausado
    rec?.item.pause();
  });

  handle('downloads:resume', (_e, id) => {
    if (typeof id !== 'string') return;
    activeDownloads.get(id)?.item.resume();
  });

  handle('downloads:open', async (_e, savePath) => {
    const clean = asString(savePath, 1024);
    const allowed = Boolean(store.findDownloadByPath(clean)) || Array.from(activeDownloads.values()).some((d) => d.entry.savePath === clean);
    if (!allowed || !clean) return;
    await shell.openPath(clean);
  });

  handle('downloads:showInFolder', (_e, savePath) => {
    const clean = asString(savePath, 1024);
    const allowed = Boolean(store.findDownloadByPath(clean)) || Array.from(activeDownloads.values()).some((d) => d.entry.savePath === clean);
    if (!allowed || !clean) return;
    shell.showItemInFolder(clean);
  });

  handle('downloads:clear', () => {
    const result = store.clearDownloads();
    emitDownloads();
    return result;
  });

  handle('find:start', (_e, payload) => {
    if (!isPlainObject(payload)) return;
    startFind(asString(payload.query, 500), payload.forward !== false, Boolean(payload.findNext));
  });

  handle('find:stop', (_e, action) => {
    stopFind(action === 'clear' ? 'clear' : 'keep');
  });

  handle('admin:verifyPin', (_e, pin) => {
    const clean = asString(pin, 64);
    const res = pinGuard.check(clean, store.getPinHash());
    if (res.ok) touchAdminSession();
    return res;
  });

  handle('admin:lock', () => {
    lockAdmin();
    return { ok: true };
  });

  handle('admin:updateSettings', async (_e, payload) => {
    if (!isAdminUnlocked()) return { ok: false, error: 'Sessão administrativa expirada. Digite o PIN novamente.' };
    if (!isPlainObject(payload)) return { ok: false, error: 'Requisição inválida.' };
    const newPin = payload.newPin;
    if (newPin !== undefined && newPin !== '') {
      if (!isValidPin(newPin)) return { ok: false, error: 'O PIN deve ter de 4 a 12 dígitos numéricos.' };
    }
    const validated = validateSettingsPatch(payload.patch);
    if (validated.error) return { ok: false, error: validated.error };
    const before = store.getSettings();
    if (newPin !== undefined && newPin !== '') {
      store.setPin(newPin);
      pinGuard.reset();
      adminUnlockedUntil = Date.now() + ADMIN_SESSION_MS;
    }
    const updated = store.updateSettings(validated.patch);
    touchAdminSession();

    if (updated.kioskMode !== before.kioskMode) applyKioskState(updated.kioskMode);
    if (updated.proxyMode !== before.proxyMode || updated.proxyRules !== before.proxyRules || updated.proxyBypass !== before.proxyBypass) {
      await applyProxy(updated);
    }
    if (updated.secureDns !== before.secureDns) await applyDns(updated.secureDns);
    if (updated.blockAds !== before.blockAds) void applyAdblockSetting(updated.blockAds);
    if (!updated.restoreSession) persistSession(false);
    if (updated.kioskMode) {
      const active = getActiveTab();
      if (active) navigateTabToResolvedUrl(active, updated.homeUrl);
    }
    const pub: PublicSettings = store.getPublicSettings();
    mainWindow?.webContents.send('settings:updated', pub);
    return { ok: true, settings: pub };
  });

  handle('admin:toggleKiosk', (_e, enabled) => {
    if (!isAdminUnlocked()) return { ok: false, error: 'Sessão administrativa expirada.' };
    const updated = store.updateSettings({ kioskMode: Boolean(enabled) });
    touchAdminSession();
    applyKioskState(updated.kioskMode);
    mainWindow?.webContents.send('settings:updated', store.getPublicSettings());
    return { ok: true, kioskMode: updated.kioskMode };
  });

  handle('admin:resetPermissions', () => {
    if (!isAdminUnlocked()) return { ok: false, error: 'Sessão administrativa expirada.' };
    store.clearPermissions();
    return { ok: true };
  });

  handle('permission:respond', (_e, payload) => {
    if (!isPlainObject(payload) || typeof payload.id !== 'string') return;
    if (!currentPermission || currentPermission.id !== payload.id) return;
    const decision = payload.decision === 'allow' ? 'allow' : 'deny';
    const remember = Boolean(payload.remember);
    finishPermission(currentPermission, decision, remember);
  });

  handle('data:clear', async (_e, options) => {
    const opts = isPlainObject(options) ? options : {};
    const choice: ClearDataOptions = {
      cache: Boolean(opts.cache),
      cookies: Boolean(opts.cookies),
      storage: Boolean(opts.storage),
      history: Boolean(opts.history),
      downloads: Boolean(opts.downloads),
    };
    const ses = session.defaultSession;
    try {
      if (choice.cache) await ses.clearCache();
      if (choice.cookies || choice.storage) await ses.clearStorageData();
      if (choice.cookies) await ses.clearAuthCache();
    } catch (err) {
      console.error('Failed to clear browsing data:', err);
    }
    if (choice.history) {
      store.clearHistory();
      emitHistory();
    }
    if (choice.downloads) {
      store.clearDownloads();
      emitDownloads();
    }
    return { ok: true, history: store.getHistory(), downloads: allDownloads() };
  });

  handle('admin:getDownloadDir', () => {
    if (!isAdminUnlocked()) return '';
    return app.getPath('downloads');
  });

  handle('updates:check', async () => {
    lastUpdateResult = await checkForUpdates(app.getVersion());
    return lastUpdateResult;
  });

  handle('updates:last', () => lastUpdateResult);

  handle('vpn:status', async () => vpn.status());

  handle('vpn:connect', async () => {
    const status: VpnStatus = await vpn.connect();
    return status;
  });

  handle('vpn:disconnect', async () => vpn.disconnect());

  handle('vpn:install', async () => vpn.install());

  handle('app:openExternal', async (_e, url) => {
    const clean = asString(url, 2048);
    if (/^https?:\/\//i.test(clean)) await shell.openExternal(clean);
  });

  handle('app:print', () => {
    const tab = getActiveTab();
    if (tab && !tab.view.webContents.isDestroyed()) tab.view.webContents.print({});
  });

  handle('app:versions', () => ({
    app: app.getVersion(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
  }));
}

// ---------------------------------------------------------------------------
// App lifecycle
// ---------------------------------------------------------------------------

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    store = new BrowserStore();
    const settings = store.getSettings();
    vpn = new VpnService();
    adblock = new AdBlockService(installRequestHandler);

    setupPermissions();
    installRequestHandler();
    installDntHandler();
    setupDownloads();
    await applyProxy(settings);
    await applyDns(settings.secureDns);
    registerIpc();
    createWindow();
    if (settings.blockAds) void applyAdblockSetting(true);
    updateTimer = setInterval(() => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        void checkForUpdates(app.getVersion()).then((res) => {
          lastUpdateResult = res;
          mainWindow?.webContents.send('updates:checked', res);
        });
      }
    }, 6 * 60 * 60 * 1000);
    if (typeof updateTimer.unref === 'function') updateTimer.unref();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  let quitCleanupDone = false;
  let quitCleanupStarted = false;
  app.on('before-quit', (event) => {
    if (sessionSaveTimer) clearTimeout(sessionSaveTimer);
    if (updateTimer) clearInterval(updateTimer);
    try {
      if (store) {
        persistSession(true);
        const needsClear = store.getSettings().clearOnExit;
        if (needsClear && !quitCleanupDone) {
          event.preventDefault();
          if (!quitCleanupStarted) {
            quitCleanupStarted = true;
            Promise.allSettled([
              session.defaultSession.clearStorageData(),
              session.defaultSession.clearCache(),
            ]).finally(() => {
              quitCleanupDone = true;
              app.quit();
            });
          }
        }
      }
    } catch (err) {
      console.error('Error while quitting:', err);
    }
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
