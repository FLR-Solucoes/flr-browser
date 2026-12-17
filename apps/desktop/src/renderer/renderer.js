'use strict';

(function () {
  const api = window.flrBrowser;
  const $ = (id) => document.getElementById(id);

  const state = {
    tabs: [],
    activeTabId: null,
    settings: null,
    bookmarks: [],
    history: [],
    downloads: [],
    adblock: { enabled: false, ready: false, blockedCount: 0, error: '' },
    version: '',
    drawerMode: null,
    findOpen: false,
    omniboxOpen: false,
    suggestions: [],
    suggestionIndex: -1,
    omniboxSeq: 0,
    currentPermission: null,
    adminUnlocked: false,
    vpnStatus: null,
  };

  const els = {
    chrome: $('chrome'),
    tabsContainer: $('tabsContainer'),
    btnNewTab: $('btnNewTab'),
    navBar: $('navBar'),
    kioskBadge: $('kioskBadge'),
    btnKioskUnlock: $('btnKioskUnlock'),
    btnBack: $('btnBack'),
    btnForward: $('btnForward'),
    btnReload: $('btnReload'),
    btnHome: $('btnHome'),
    addressForm: $('addressForm'),
    addressInput: $('addressInput'),
    securityIndicator: $('securityIndicator'),
    btnZoomReset: $('btnZoomReset'),
    btnBookmarkToggle: $('btnBookmarkToggle'),
    omniboxPanel: $('omniboxPanel'),
    btnFind: $('btnFind'),
    btnBookmarks: $('btnBookmarks'),
    btnHistory: $('btnHistory'),
    btnDownloads: $('btnDownloads'),
    dlBadge: $('dlBadge'),
    btnTheme: $('btnTheme'),
    btnAdmin: $('btnAdmin'),
    findBar: $('findBar'),
    findInput: $('findInput'),
    findCount: $('findCount'),
    btnFindPrev: $('btnFindPrev'),
    btnFindNext: $('btnFindNext'),
    btnFindClose: $('btnFindClose'),
    drawer: $('drawer'),
    drawerTitle: $('drawerTitle'),
    drawerBody: $('drawerBody'),
    btnCloseDrawer: $('btnCloseDrawer'),
    pinModal: $('pinModal'),
    pinModalTitle: $('pinModalTitle'),
    pinModalDesc: $('pinModalDesc'),
    pinInput: $('pinInput'),
    pinError: $('pinError'),
    btnPinCancel: $('btnPinCancel'),
    btnPinConfirm: $('btnPinConfirm'),
    permissionModal: $('permissionModal'),
    permTitle: $('permTitle'),
    permDesc: $('permDesc'),
    permOrigin: $('permOrigin'),
    btnPermDenyOnce: $('btnPermDenyOnce'),
    btnPermAllowOnce: $('btnPermAllowOnce'),
    btnPermAllowAlways: $('btnPermAllowAlways'),
    toast: $('toast'),
  };

  const PERMISSION_LABELS = {
    media: 'usar câmera e microfone',
    geolocation: 'saber sua localização',
    notifications: 'enviar notificações',
    'clipboard-read': 'ler a área de transferência',
    'display-capture': 'compartilhar sua tela',
    midi: 'usar dispositivos MIDI',
    midiSysex: 'usar dispositivos MIDI',
    'idle-detection': 'detectar se você está ausente',
    'window-management': 'gerenciar janelas',
    fileSystem: 'acessar arquivos',
    'storage-access': 'acessar armazenamento',
    'top-level-storage-access': 'acessar armazenamento',
    'speaker-selection': 'escolher alto-falantes',
    keyboardLock: 'capturar o teclado',
    sensors: 'usar sensores',
    'local-fonts': 'usar fontes locais',
    'local-network-access': 'acessar a rede local',
    usb: 'acessar dispositivos USB',
    serial: 'acessar portas seriais',
    hid: 'acessar dispositivos HID',
    'mediaKeySystem': 'usar DRM/MediaKeys',
    unknown: 'usar uma permissão',
  };

  const tabEls = new Map();
  let pendingPinCallback = null;
  let toastTimer = null;
  let lastActiveTabId = null;
  let adminMsgTimer = null;

  function activeTab() {
    return state.tabs.find((t) => t.id === state.activeTabId) || null;
  }

  function toast(message) {
    if (!message) return;
    els.toast.textContent = message;
    els.toast.classList.remove('hidden');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => els.toast.classList.add('hidden'), 3200);
  }

  function formatBytes(bytes) {
    if (!bytes) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB'];
    let val = bytes;
    let i = 0;
    while (val >= 1024 && i < units.length - 1) {
      val /= 1024;
      i += 1;
    }
    return `${val.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
  }

  function hostOf(url) {
    try {
      return new URL(url).hostname.replace(/^www\./, '');
    } catch {
      return '';
    }
  }

  function initialOf(title, url) {
    const text = (title || hostOf(url) || '?').trim();
    return (text[0] || '?').toUpperCase();
  }

  function makeFaviconElement(favicon, title, url) {
    if (favicon && /^(https?:\/\/|data:image\/)/i.test(favicon)) {
      const img = document.createElement('img');
      img.className = 'list-favicon';
      img.referrerPolicy = 'no-referrer';
      img.alt = '';
      img.src = favicon;
      img.addEventListener('error', () => {
        img.replaceWith(makeFaviconFallback(title, url));
      });
      return img;
    }
    return makeFaviconFallback(title, url);
  }

  function makeFaviconFallback(title, url) {
    const span = document.createElement('span');
    span.className = 'list-favicon-fallback';
    span.textContent = initialOf(title, url);
    return span;
  }

  // -------------------------------------------------------------------------
  // Layout
  // -------------------------------------------------------------------------

  function syncLayout() {
    const kiosk = Boolean(state.settings && state.settings.kioskMode);
    const modalOpen = !els.pinModal.classList.contains('hidden') || !els.permissionModal.classList.contains('hidden');
    const findVisible = state.findOpen && !kiosk;
    const omniVisible = state.omniboxOpen && !kiosk;
    const height = kiosk ? 44 : 94 + (findVisible ? 40 : 0) + (omniVisible ? 232 : 0);
    document.documentElement.style.setProperty('--chrome-h', `${height}px`);
    api.setLayout({
      drawerOpen: Boolean(state.drawerMode),
      modalOpen,
      findOpen: findVisible,
      omniboxOpen: omniVisible,
    });
  }

  // -------------------------------------------------------------------------
  // Tabs / Chrome
  // -------------------------------------------------------------------------

  function createTabElement(id) {
    const el = document.createElement('div');
    el.className = 'tab';
    el.dataset.id = id;
    el.setAttribute('role', 'tab');
    el.tabIndex = 0;

    const favWrap = document.createElement('span');
    favWrap.className = 'tab-favicon-wrap';
    const fallback = document.createElement('span');
    fallback.className = 'tab-favicon-fallback';
    const img = document.createElement('img');
    img.className = 'tab-favicon hidden';
    img.alt = '';
    img.referrerPolicy = 'no-referrer';
    img.addEventListener('error', () => {
      img.classList.add('hidden');
      fallback.classList.remove('hidden');
    });
    favWrap.appendChild(fallback);
    favWrap.appendChild(img);

    const title = document.createElement('span');
    title.className = 'tab-title';

    const audioBtn = document.createElement('button');
    audioBtn.className = 'tab-audio hidden';
    audioBtn.type = 'button';
    audioBtn.title = 'Silenciar/ativar som da aba';
    audioBtn.setAttribute('aria-label', 'Silenciar ou ativar som da aba');
    audioBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      api.toggleMuteTab(el.dataset.id);
    });

    const closeBtn = document.createElement('button');
    closeBtn.className = 'tab-close';
    closeBtn.type = 'button';
    closeBtn.textContent = '×';
    closeBtn.title = 'Fechar aba (Ctrl+W)';
    closeBtn.setAttribute('aria-label', 'Fechar aba');
    closeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      api.closeTab(el.dataset.id);
    });

    el.addEventListener('click', () => api.switchTab(el.dataset.id));
    el.addEventListener('auxclick', (e) => {
      if (e.button === 1) {
        e.preventDefault();
        api.closeTab(el.dataset.id);
      }
    });
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        api.switchTab(el.dataset.id);
      }
    });

    el.append(favWrap, title, audioBtn, closeBtn);
    return el;
  }

  function renderTabs() {
    const seen = new Set();
    state.tabs.forEach((tab, index) => {
      seen.add(tab.id);
      let el = tabEls.get(tab.id);
      if (!el) {
        el = createTabElement(tab.id);
        tabEls.set(tab.id, el);
      }

      el.classList.toggle('active', tab.id === state.activeTabId);
      el.classList.toggle('loading', Boolean(tab.loading));
      el.setAttribute('aria-selected', tab.id === state.activeTabId ? 'true' : 'false');
      el.title = `${tab.title}\n${tab.url}`;

      const fallback = el.querySelector('.tab-favicon-fallback');
      const img = el.querySelector('.tab-favicon');
      fallback.textContent = tab.loading ? '↻' : initialOf(tab.title, tab.url);
      if (tab.favicon && /^(https?:\/\/|data:image\/)/i.test(tab.favicon)) {
        if (img.dataset.favicon !== tab.favicon) {
          img.dataset.favicon = tab.favicon;
          img.src = tab.favicon;
        }
        img.classList.remove('hidden');
        fallback.classList.add('hidden');
      } else {
        img.classList.add('hidden');
        delete img.dataset.favicon;
        fallback.classList.remove('hidden');
      }

      el.querySelector('.tab-title').textContent = tab.title || 'Nova Aba';

      const audioBtn = el.querySelector('.tab-audio');
      const showAudio = Boolean(tab.audible || tab.muted);
      audioBtn.classList.toggle('hidden', !showAudio);
      audioBtn.classList.toggle('muted', Boolean(tab.muted));
      audioBtn.textContent = tab.muted ? '🔇' : '🔊';
      audioBtn.title = tab.muted ? 'Reativar som da aba' : 'Silenciar aba';

      const next = els.tabsContainer.children[index];
      if (next !== el) els.tabsContainer.insertBefore(el, next || null);
    });

    for (const [id, el] of Array.from(tabEls.entries())) {
      if (!seen.has(id)) {
        el.remove();
        tabEls.delete(id);
      }
    }
  }

  function updateSecurityIndicator(tab) {
    const el = els.securityIndicator;
    el.classList.remove('secure', 'insecure');
    if (!tab || !tab.url) {
      el.textContent = '';
      el.title = '';
      return;
    }
    if (/^https:\/\//i.test(tab.url)) {
      el.textContent = '🔒';
      el.classList.add('secure');
      el.title = 'Conexão segura (HTTPS)';
    } else if (/^http:\/\//i.test(tab.url)) {
      el.textContent = '⚠';
      el.classList.add('insecure');
      el.title = 'Conexão não segura (HTTP)';
    } else {
      el.textContent = '';
      el.title = '';
    }
  }

  function renderChrome() {
    const kiosk = Boolean(state.settings && state.settings.kioskMode);
    document.body.classList.toggle('kiosk', kiosk);
    document.body.dataset.kiosk = kiosk ? '1' : '0';
    els.kioskBadge.classList.toggle('hidden', !kiosk);

    renderTabs();

    const tab = activeTab();
    els.btnBack.disabled = !(tab && tab.canGoBack);
    els.btnForward.disabled = !(tab && tab.canGoForward);
    els.btnReload.textContent = tab && tab.loading ? '✕' : '↻';
    els.btnReload.title = tab && tab.loading ? 'Parar carregamento' : 'Recarregar (Ctrl+R)';

    if (document.activeElement !== els.addressInput && tab) {
      els.addressInput.value = tab.url.startsWith('file://') ? '' : tab.url;
    }
    updateSecurityIndicator(tab);

    const zoom = tab ? Number(tab.zoom || 0) : 0;
    if (tab && Math.abs(zoom) > 0.01) {
      els.btnZoomReset.textContent = `${Math.round(Math.pow(1.2, zoom) * 100)}%`;
      els.btnZoomReset.classList.remove('hidden');
      els.btnZoomReset.title = 'Zoom da página — clique para redefinir (Ctrl+0)';
    } else {
      els.btnZoomReset.classList.add('hidden');
    }

    const isBookmarked = Boolean(tab && state.bookmarks.some((b) => b.url === tab.url));
    els.btnBookmarkToggle.textContent = isBookmarked ? '★' : '☆';
    els.btnBookmarkToggle.classList.toggle('active', isBookmarked);
    els.btnBookmarkToggle.title = isBookmarked ? 'Remover dos favoritos (Ctrl+D)' : 'Adicionar aos favoritos (Ctrl+D)';

    const activeDl = state.downloads.filter((d) => d.state === 'progressing' || d.state === 'paused').length;
    els.dlBadge.textContent = String(activeDl);
    els.dlBadge.classList.toggle('hidden', activeDl === 0);

    els.btnBookmarks.classList.toggle('active', state.drawerMode === 'bookmarks');
    els.btnHistory.classList.toggle('active', state.drawerMode === 'history');
    els.btnDownloads.classList.toggle('active', state.drawerMode === 'downloads');
    els.btnAdmin.classList.toggle('active', state.drawerMode === 'admin');
  }

  // -------------------------------------------------------------------------
  // Omnibox suggestions
  // -------------------------------------------------------------------------

  const SUGGESTION_ICONS = { bookmark: '★', history: '◷', search: '⌕', url: '🌐' };

  function openOmnibox() {
    if (state.settings && state.settings.kioskMode) return;
    if (!state.omniboxOpen) {
      state.omniboxOpen = true;
      els.omniboxPanel.classList.remove('hidden');
      syncLayout();
    }
    els.addressInput.focus();
    els.addressInput.select();
    updateOmnibox();
  }

  function closeOmnibox() {
    if (!state.omniboxOpen) return;
    state.omniboxOpen = false;
    state.suggestions = [];
    state.suggestionIndex = -1;
    els.omniboxPanel.classList.add('hidden');
    els.omniboxPanel.innerHTML = '';
    syncLayout();
  }

  async function updateOmnibox() {
    if (!state.omniboxOpen) return;
    const query = els.addressInput.value.trim();
    const seq = ++state.omniboxSeq;
    let items = [];
    if (!query) {
      items = [
        ...state.bookmarks.slice(0, 5).map((b) => ({ type: 'bookmark', title: b.title, url: b.url, favicon: b.favicon })),
        ...state.history.slice(0, 4).map((h) => ({ type: 'history', title: h.title, url: h.url, favicon: h.favicon })),
      ];
    } else {
      try {
        items = await api.omniboxSuggest(query);
      } catch {
        items = [];
      }
    }
    if (seq !== state.omniboxSeq || !state.omniboxOpen) return;
    state.suggestions = items.slice(0, 8);
    state.suggestionIndex = -1;
    renderOmnibox();
  }

  function renderOmnibox() {
    const panel = els.omniboxPanel;
    panel.innerHTML = '';
    if (!state.suggestions.length) {
      const empty = document.createElement('div');
      empty.className = 'omnibox-empty';
      empty.textContent = els.addressInput.value.trim()
        ? 'Nenhuma sugestão. Pressione Enter para pesquisar ou abrir o endereço.'
        : 'Digite para pesquisar ou abrir um endereço.';
      panel.appendChild(empty);
      return;
    }
    state.suggestions.forEach((s, index) => {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = `omnibox-item${index === state.suggestionIndex ? ' active' : ''}`;
      item.setAttribute('role', 'option');
      item.dataset.index = String(index);

      const icon = document.createElement('span');
      icon.className = 'omnibox-icon';
      if (s.favicon && /^(https?:\/\/|data:image\/)/i.test(s.favicon)) {
        const img = document.createElement('img');
        img.referrerPolicy = 'no-referrer';
        img.alt = '';
        img.src = s.favicon;
        img.addEventListener('error', () => {
          img.remove();
          icon.textContent = SUGGESTION_ICONS[s.type] || '🌐';
        });
        icon.appendChild(img);
      } else {
        icon.textContent = SUGGESTION_ICONS[s.type] || '🌐';
      }

      const text = document.createElement('span');
      text.className = 'omnibox-text';
      const title = document.createElement('span');
      title.className = 'omnibox-title';
      title.textContent = s.title;
      const url = document.createElement('span');
      url.className = 'omnibox-url';
      url.textContent = s.type === 'search' ? 'Pesquisar na web' : s.url;
      text.append(title, url);
      item.append(icon, text);

      item.addEventListener('mousedown', (e) => {
        e.preventDefault();
        chooseSuggestion(index);
      });
      panel.appendChild(item);
    });
  }

  function highlightSuggestion() {
    const items = els.omniboxPanel.querySelectorAll('.omnibox-item');
    items.forEach((el, i) => el.classList.toggle('active', i === state.suggestionIndex));
    const active = items[state.suggestionIndex];
    if (active && typeof active.scrollIntoView === 'function') active.scrollIntoView({ block: 'nearest' });
  }

  function chooseSuggestion(index) {
    const s = state.suggestions[index];
    if (!s) return;
    state.omniboxSeq += 1;
    closeOmnibox();
    els.addressInput.blur();
    api.navigate(s.url);
  }

  // -------------------------------------------------------------------------
  // Find bar
  // -------------------------------------------------------------------------

  function openFindBar() {
    if (state.settings && state.settings.kioskMode) return;
    closeOmnibox();
    state.findOpen = true;
    els.findBar.classList.remove('hidden');
    syncLayout();
    els.findInput.focus();
    els.findInput.select();
    if (els.findInput.value) runFind(false, true);
  }

  function closeFindBar() {
    if (!state.findOpen) return;
    api.findStop('clear');
    state.findOpen = false;
    els.findBar.classList.add('hidden');
    els.findCount.textContent = '0/0';
    syncLayout();
  }

  function runFind(findNext, forward) {
    const query = els.findInput.value;
    if (!query) {
      els.findCount.textContent = '0/0';
      api.findStart({ query: '', findNext: false });
      return;
    }
    api.findStart({ query, forward, findNext });
  }

  // -------------------------------------------------------------------------
  // Drawer
  // -------------------------------------------------------------------------

  function openDrawer(mode) {
    if (state.drawerMode === mode) {
      closeDrawer();
      return;
    }
    state.drawerMode = mode;
    els.drawer.classList.remove('hidden');
    renderDrawer();
    renderChrome();
    syncLayout();
  }

  function closeDrawer() {
    const wasAdmin = state.drawerMode === 'admin';
    state.drawerMode = null;
    els.drawer.classList.add('hidden');
    els.drawerBody.innerHTML = '';
    if (wasAdmin) {
      state.adminUnlocked = false;
      api.lockAdmin();
    }
    renderChrome();
    syncLayout();
  }

  function makeListItem({ favicon, title, sub, search, onOpen, actions }) {
    const item = document.createElement('div');
    item.className = 'list-item';
    if (search) item.dataset.search = search.toLowerCase();

    const top = document.createElement('div');
    top.className = 'list-item-top';

    const main = document.createElement('div');
    main.className = 'list-item-main';
    main.append(makeFaviconElement(favicon, title, ''));

    const texts = document.createElement('div');
    texts.style.minWidth = '0';
    texts.style.flex = '1';
    const titleEl = document.createElement('div');
    titleEl.className = 'list-item-title';
    titleEl.textContent = title;
    const subEl = document.createElement('div');
    subEl.className = 'list-item-sub';
    subEl.textContent = sub || '';
    texts.append(titleEl, subEl);
    main.appendChild(texts);
    if (onOpen) main.addEventListener('click', onOpen);
    top.appendChild(main);

    if (actions && actions.length) {
      const row = document.createElement('div');
      row.className = 'row-actions';
      actions.forEach((a) => row.appendChild(a));
      top.appendChild(row);
    }
    item.appendChild(top);
    return item;
  }

  function makeButton(label, className, onClick) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = className;
    btn.textContent = label;
    btn.addEventListener('click', onClick);
    return btn;
  }

  function attachListSearch(inputEl, listEl) {
    inputEl.addEventListener('input', () => {
      const q = inputEl.value.trim().toLowerCase();
      Array.from(listEl.children).forEach((child) => {
        const hay = child.dataset.search || '';
        child.classList.toggle('hidden', Boolean(q) && !hay.includes(q));
      });
    });
  }

  function renderDrawer() {
    if (!state.drawerMode) return;
    const body = els.drawerBody;
    body.innerHTML = '';

    if (state.drawerMode === 'bookmarks') {
      els.drawerTitle.textContent = 'Favoritos';
      const toolbar = document.createElement('div');
      toolbar.className = 'drawer-toolbar';
      toolbar.append(
        makeButton('Importar HTML', 'btn-secondary', async () => {
          const res = await api.importBookmarks();
          if (res.ok) {
            state.bookmarks = res.bookmarks;
            toast(`Favoritos importados: ${res.count || 0}`);
            renderDrawer();
            renderChrome();
          }
        }),
        makeButton('Exportar HTML', 'btn-secondary', async () => {
          const res = await api.exportBookmarks();
          if (res.ok) toast(`Favoritos exportados: ${res.count || 0}`);
        }),
      );
      body.appendChild(toolbar);

      if (!state.bookmarks.length) {
        const empty = document.createElement('div');
        empty.className = 'empty-state';
        empty.textContent = 'Nenhum favorito salvo. Use a estrela na barra de endereços ou Ctrl+D.';
        body.appendChild(empty);
        return;
      }

      const search = document.createElement('input');
      search.className = 'search-input';
      search.placeholder = 'Buscar favoritos…';
      search.setAttribute('aria-label', 'Buscar favoritos');
      body.appendChild(search);

      const list = document.createElement('div');
      list.style.display = 'flex';
      list.style.flexDirection = 'column';
      list.style.gap = '8px';
      for (const bm of state.bookmarks) {
        list.appendChild(
          makeListItem({
            favicon: bm.favicon,
            title: bm.title,
            sub: bm.url,
            search: `${bm.title} ${bm.url}`,
            onOpen: () => {
              closeDrawer();
              api.navigate(bm.url);
            },
            actions: [
              makeButton('Remover', 'btn-danger', async () => {
                state.bookmarks = await api.removeBookmark(bm.id);
                renderDrawer();
                renderChrome();
              }),
            ],
          }),
        );
      }
      attachListSearch(search, list);
      body.appendChild(list);
      return;
    }

    if (state.drawerMode === 'history') {
      els.drawerTitle.textContent = 'Histórico';
      const toolbar = document.createElement('div');
      toolbar.className = 'drawer-toolbar';
      toolbar.append(
        makeButton('Exportar CSV', 'btn-secondary', async () => {
          const res = await api.exportHistory();
          if (res.ok) toast(`Histórico exportado: ${res.count || 0} itens`);
        }),
        makeButton('Limpar histórico', 'btn-danger', async () => {
          state.history = await api.clearHistory();
          renderDrawer();
        }),
      );
      body.appendChild(toolbar);

      if (!state.history.length) {
        const empty = document.createElement('div');
        empty.className = 'empty-state';
        empty.textContent = 'Histórico vazio.';
        body.appendChild(empty);
        return;
      }

      const search = document.createElement('input');
      search.className = 'search-input';
      search.placeholder = 'Buscar no histórico…';
      search.setAttribute('aria-label', 'Buscar no histórico');
      body.appendChild(search);

      const list = document.createElement('div');
      list.style.display = 'flex';
      list.style.flexDirection = 'column';
      list.style.gap = '8px';
      for (const entry of state.history.slice(0, 300)) {
        const date = new Date(entry.visitedAt).toLocaleString('pt-BR');
        const removeBtn = makeButton('×', 'btn-danger', async () => {
          state.history = await api.removeHistory(entry.id);
          renderDrawer();
        });
        removeBtn.title = 'Remover do histórico';
        removeBtn.setAttribute('aria-label', 'Remover do histórico');
        list.appendChild(
          makeListItem({
            favicon: entry.favicon,
            title: entry.title,
            sub: `${entry.url} · ${date}`,
            search: `${entry.title} ${entry.url}`,
            onOpen: () => {
              closeDrawer();
              api.navigate(entry.url);
            },
            actions: [removeBtn],
          }),
        );
      }
      attachListSearch(search, list);
      body.appendChild(list);
      return;
    }

    if (state.drawerMode === 'downloads') {
      els.drawerTitle.textContent = 'Downloads';
      const toolbar = document.createElement('div');
      toolbar.className = 'drawer-toolbar';
      toolbar.appendChild(
        makeButton('Limpar concluídos', 'btn-secondary', async () => {
          state.downloads = await api.clearDownloads();
          renderChrome();
          renderDrawer();
        }),
      );
      body.appendChild(toolbar);

      if (!state.downloads.length) {
        const empty = document.createElement('div');
        empty.className = 'empty-state';
        empty.textContent = 'Nenhum download ainda.';
        body.appendChild(empty);
        return;
      }

      for (const dl of state.downloads) {
        const pct = dl.totalBytes > 0 ? Math.min(100, Math.round((dl.receivedBytes / dl.totalBytes) * 100)) : 0;
        const statusLabel =
          dl.state === 'completed'
            ? 'Concluído'
            : dl.state === 'cancelled'
              ? 'Cancelado'
              : dl.state === 'interrupted'
                ? 'Interrompido'
                : dl.state === 'paused'
                  ? `Pausado (${formatBytes(dl.receivedBytes)} / ${formatBytes(dl.totalBytes)})`
                  : `${pct}% (${formatBytes(dl.receivedBytes)} / ${formatBytes(dl.totalBytes)})`;

        const actions = [];
        if (dl.state === 'progressing') {
          actions.push(makeButton('Pausar', 'btn-secondary', () => api.pauseDownload(dl.id)));
          actions.push(makeButton('Cancelar', 'btn-danger', () => api.cancelDownload(dl.id)));
        } else if (dl.state === 'paused') {
          actions.push(makeButton('Retomar', 'btn-primary', () => api.resumeDownload(dl.id)));
          actions.push(makeButton('Cancelar', 'btn-danger', () => api.cancelDownload(dl.id)));
        } else if (dl.state === 'completed' && dl.savePath) {
          actions.push(makeButton('Abrir', 'btn-primary', () => api.openDownload(dl.savePath)));
          actions.push(makeButton('Pasta', 'btn-secondary', () => api.showDownloadInFolder(dl.savePath)));
        }

        const card = makeListItem({ title: dl.filename, sub: statusLabel, actions });
        const bar = document.createElement('div');
        bar.className = 'progress-bar';
        const fill = document.createElement('div');
        fill.className = 'progress-fill';
        fill.style.width = `${dl.state === 'completed' ? 100 : pct}%`;
        bar.appendChild(fill);
        card.insertBefore(bar, card.firstChild.nextSibling);
        body.appendChild(card);
      }
      return;
    }

    if (state.drawerMode === 'admin') {
      renderAdminDrawer();
    }
  }

  // -------------------------------------------------------------------------
  // Admin drawer
  // -------------------------------------------------------------------------

  function renderAdminDrawer() {
    els.drawerTitle.textContent = 'Configurações do Administrador';
    const body = els.drawerBody;
    body.innerHTML = `
      <div class="admin-section">
        <h3>Navegador</h3>
        <div class="field-group">
          <label for="cfgHomeUrl">Página inicial</label>
          <input id="cfgHomeUrl" type="text" placeholder="https://flr.eng.br" />
        </div>
        <div class="field-group">
          <label for="cfgSearchEngine">Mecanismo de busca (URL com ?q=)</label>
          <input id="cfgSearchEngine" type="text" placeholder="https://www.google.com/search?q=" />
        </div>
        <label class="switch-row"><span>Forçar HTTPS<br><span class="hint">Converte http:// em https:// para sites públicos</span></span><input id="cfgHttpsOnly" type="checkbox" /></label>
        <label class="switch-row"><span>Restaurar abas ao abrir<br><span class="hint">Reabre as abas da última sessão</span></span><input id="cfgRestoreSession" type="checkbox" /></label>
        <label class="switch-row"><span>Perguntar onde salvar downloads</span><input id="cfgAskDownloadPath" type="checkbox" /></label>
        <div class="field-group">
          <label for="cfgDownloadDir">Pasta de downloads (vazio = padrão do Windows)</label>
          <input id="cfgDownloadDir" type="text" placeholder="C:\\Users\\...\\Downloads" />
        </div>
      </div>

      <div class="admin-section">
        <h3>Proteção e privacidade</h3>
        <label class="switch-row"><span>Bloquear anúncios e rastreadores<br><span class="hint">Listas EasyList/EasyPrivacy via Ghostery adblocker</span></span><input id="cfgBlockAds" type="checkbox" /></label>
        <div id="adblockStatusLine" class="status-line"><span class="status-dot"></span><span></span></div>
        <label class="switch-row"><span>DNS seguro (DoH)<br><span class="hint">Resolve domínios via Cloudflare/Quad9 por HTTPS</span></span><input id="cfgSecureDns" type="checkbox" /></label>
        <label class="switch-row"><span>Enviar DNT / Sec-GPC<br><span class="hint">Sinaliza preferência por não rastreamento</span></span><input id="cfgSendDNT" type="checkbox" /></label>
        <label class="switch-row"><span>Limpar dados ao sair<br><span class="hint">Remove cookies, cache e armazenamento local ao fechar</span></span><input id="cfgClearOnExit" type="checkbox" /></label>
      </div>

      <div class="admin-section">
        <h3>Filtro de sites</h3>
        <div class="field-group">
          <label for="cfgFilterMode">Modo de bloqueio</label>
          <select id="cfgFilterMode">
            <option value="blacklist">Lista Negra (bloquear sites listados)</option>
            <option value="whitelist">Lista Branca (permitir apenas sites listados)</option>
          </select>
        </div>
        <div class="field-group">
          <label for="cfgBlacklist">Domínios bloqueados (um por linha)</label>
          <textarea id="cfgBlacklist" placeholder="facebook.com&#10;instagram.com"></textarea>
        </div>
        <div class="field-group">
          <label for="cfgWhitelist">Domínios permitidos (um por linha)</label>
          <textarea id="cfgWhitelist" placeholder="flr.eng.br&#10;google.com"></textarea>
        </div>
        <p class="hint">No modo Lista Branca, todos os recursos (scripts, iframes, imagens) de domínios fora da lista são bloqueados. Inclua o mecanismo de busca se quiser pesquisar.</p>
        <div class="row-actions">
          <button id="btnKioskToggle" type="button" class="btn-danger"></button>
        </div>
      </div>

      <div class="admin-section">
        <h3>VPN gratuita e rede</h3>
        <p class="hint">VPN gratuita via Cloudflare WARP (cliente oficial, sem conta). WARP e proxy podem ser usados juntos ou separadamente.</p>
        <div id="vpnStatusLine" class="status-line"><span id="vpnDot" class="status-dot"></span><span id="vpnStatusText">Verificando…</span></div>
        <div class="row-actions">
          <button id="btnVpnInstall" type="button" class="btn-secondary hidden">Instalar WARP (winget)</button>
          <button id="btnVpnConnect" type="button" class="btn-primary hidden">Conectar VPN</button>
          <button id="btnVpnDisconnect" type="button" class="btn-secondary hidden">Desconectar VPN</button>
        </div>
        <div class="grid-2" style="margin-top:4px;">
          <div class="field-group">
            <label for="cfgProxyMode">Proxy</label>
            <select id="cfgProxyMode">
              <option value="system">Sistema (padrão do Windows)</option>
              <option value="manual">Manual</option>
              <option value="direct">Direto (sem proxy)</option>
            </select>
          </div>
          <div class="field-group">
            <label for="cfgProxyRules">Regras do proxy</label>
            <input id="cfgProxyRules" type="text" placeholder="socks5://127.0.0.1:1080" />
          </div>
        </div>
        <div class="field-group">
          <label for="cfgProxyBypass">Exceções do proxy (bypass)</label>
          <input id="cfgProxyBypass" type="text" placeholder="<local>;127.0.0.1" />
        </div>
      </div>

      <div class="admin-section">
        <h3>Dados de navegação</h3>
        <div class="row-actions">
          <button id="btnClearCache" type="button" class="btn-secondary">Limpar cache</button>
          <button id="btnClearCookies" type="button" class="btn-secondary">Limpar cookies e dados de sites</button>
          <button id="btnClearStorage" type="button" class="btn-secondary">Limpar armazenamento</button>
          <button id="btnClearHistory" type="button" class="btn-secondary">Limpar histórico</button>
          <button id="btnClearDownloads" type="button" class="btn-secondary">Limpar downloads</button>
          <button id="btnClearAll" type="button" class="btn-danger">Limpar tudo</button>
        </div>
        <div class="row-actions">
          <button id="btnResetPermissions" type="button" class="btn-secondary">Restaurar permissões de sites</button>
        </div>
      </div>

      <div class="admin-section">
        <h3>Segurança</h3>
        <div class="field-group">
          <label for="cfgNewPin">Novo PIN de administrador (4 a 12 dígitos; vazio = manter)</label>
          <input id="cfgNewPin" type="password" inputmode="numeric" maxlength="12" placeholder="••••" />
        </div>
        <p class="hint">O PIN é armazenado com hash scrypt + salt e protegido por limite de tentativas (bloqueio progressivo). O PIN padrão inicial é 1234 — altere-o.</p>
      </div>

      <div class="admin-section">
        <h3>Atualizações e sobre</h3>
        <div id="versionsLine" class="hint">Carregando versões…</div>
        <div class="row-actions">
          <button id="btnCheckUpdates" type="button" class="btn-secondary">Verificar atualizações</button>
          <button id="btnOpenReleases" type="button" class="btn-secondary hidden">Abrir página de releases</button>
        </div>
        <div id="updateResult" class="hint"></div>
      </div>

      <div class="row-actions" style="position:sticky;bottom:0;background:var(--bg-surface);padding:10px 0;">
        <button id="btnSaveAdmin" type="button" class="btn-primary">Salvar configurações</button>
        <span id="adminSavedMsg" class="hint"></span>
      </div>
    `;

    const s = state.settings;
    $('cfgHomeUrl').value = s.homeUrl || '';
    $('cfgSearchEngine').value = s.searchEngineUrl || '';
    $('cfgHttpsOnly').checked = Boolean(s.httpsOnly);
    $('cfgRestoreSession').checked = Boolean(s.restoreSession);
    $('cfgAskDownloadPath').checked = Boolean(s.askDownloadPath);
    $('cfgDownloadDir').value = s.downloadDir || '';
    $('cfgBlockAds').checked = Boolean(s.blockAds);
    $('cfgSecureDns').checked = Boolean(s.secureDns);
    $('cfgSendDNT').checked = Boolean(s.sendDNT);
    $('cfgClearOnExit').checked = Boolean(s.clearOnExit);
    $('cfgFilterMode').value = s.filterMode;
    $('cfgBlacklist').value = (s.blacklist || []).join('\n');
    $('cfgWhitelist').value = (s.whitelist || []).join('\n');
    $('cfgProxyMode').value = s.proxyMode || 'system';
    $('cfgProxyRules').value = s.proxyRules || '';
    $('cfgProxyBypass').value = s.proxyBypass || '';

    const kioskBtn = $('btnKioskToggle');
    kioskBtn.textContent = s.kioskMode ? 'Sair do Modo Quiosque' : 'Ativar Modo Quiosque';
    kioskBtn.addEventListener('click', async () => {
      const res = await api.toggleKiosk(!state.settings.kioskMode);
      if (res.ok) {
        state.settings.kioskMode = res.kioskMode;
        if (res.kioskMode) closeDrawer();
        renderChrome();
        syncLayout();
        toast(res.kioskMode ? 'Modo quiosque ativado' : 'Modo quiosque desativado');
      } else {
        toast(res.error || 'Não foi possível alterar o modo quiosque.');
      }
    });

    const showAdminMsg = (text, ok) => {
      const el = $('adminSavedMsg');
      if (!el) return;
      el.textContent = text;
      el.style.color = ok ? 'var(--success)' : 'var(--danger-text)';
      if (adminMsgTimer) clearTimeout(adminMsgTimer);
      adminMsgTimer = setTimeout(() => {
        const current = $('adminSavedMsg');
        if (current) current.textContent = '';
      }, 5000);
    };

    $('btnSaveAdmin').addEventListener('click', async () => {
      const splitLines = (id) => $(id).value.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
      const patch = {
        homeUrl: $('cfgHomeUrl').value.trim(),
        searchEngineUrl: $('cfgSearchEngine').value.trim(),
        httpsOnly: $('cfgHttpsOnly').checked,
        restoreSession: $('cfgRestoreSession').checked,
        askDownloadPath: $('cfgAskDownloadPath').checked,
        downloadDir: $('cfgDownloadDir').value.trim(),
        blockAds: $('cfgBlockAds').checked,
        secureDns: $('cfgSecureDns').checked,
        sendDNT: $('cfgSendDNT').checked,
        clearOnExit: $('cfgClearOnExit').checked,
        filterMode: $('cfgFilterMode').value,
        blacklist: splitLines('cfgBlacklist'),
        whitelist: splitLines('cfgWhitelist'),
        proxyMode: $('cfgProxyMode').value,
        proxyRules: $('cfgProxyRules').value.trim(),
        proxyBypass: $('cfgProxyBypass').value.trim(),
      };
      const newPin = $('cfgNewPin').value.trim();
      const payload = { patch };
      if (newPin) payload.newPin = newPin;
      const saveBtn = $('btnSaveAdmin');
      saveBtn.disabled = true;
      try {
        const res = await api.updateSettings(payload);
        if (res.ok) {
          state.settings = res.settings;
          state.adminUnlocked = true;
          if (newPin) $('cfgNewPin').value = '';
          showAdminMsg(newPin ? 'Configurações e PIN salvos!' : 'Configurações salvas!', true);
          toast(newPin ? 'Configurações e PIN atualizados' : 'Configurações salvas');
          renderChrome();
          syncLayout();
          updateAdblockLine();
        } else {
          showAdminMsg(res.error || 'Falha ao salvar.', false);
        }
      } catch (err) {
        showAdminMsg(`Erro ao salvar: ${err.message}`, false);
      } finally {
        saveBtn.disabled = false;
      }
    });

    $('btnClearCache').addEventListener('click', () => clearData({ cache: true }, 'Cache limpo'));
    $('btnClearCookies').addEventListener('click', () => clearData({ cookies: true }, 'Cookies e dados de sites removidos'));
    $('btnClearStorage').addEventListener('click', () => clearData({ storage: true }, 'Armazenamento local removido'));
    $('btnClearHistory').addEventListener('click', () => clearData({ history: true }, 'Histórico limpo'));
    $('btnClearDownloads').addEventListener('click', () => clearData({ downloads: true }, 'Lista de downloads limpa'));
    $('btnClearAll').addEventListener('click', () =>
      clearData({ cache: true, cookies: true, storage: true, history: true, downloads: true }, 'Dados de navegação limpos'),
    );
    $('btnResetPermissions').addEventListener('click', async () => {
      const res = await api.resetPermissions();
      toast(res.ok ? 'Permissões de sites restauradas' : res.error || 'Falha ao restaurar');
    });

    $('btnVpnInstall').addEventListener('click', async () => {
      const btn = $('btnVpnInstall');
      btn.disabled = true;
      btn.textContent = 'Instalando… aceite o UAC se aparecer';
      toast('Instalando Cloudflare WARP…');
      const res = await api.vpnInstall();
      toast(res.message);
      state.vpnStatus = res.status;
      renderVpn(res.status);
    });

    $('btnVpnConnect').addEventListener('click', async () => {
      const btn = $('btnVpnConnect');
      btn.disabled = true;
      btn.textContent = 'Conectando…';
      try {
        const st = await api.vpnConnect();
        state.vpnStatus = st;
        renderVpn(st);
        toast(st.connected ? 'VPN WARP conectada' : st.statusText || 'Não foi possível conectar');
      } catch (err) {
        toast(`Falha na VPN: ${err.message}`);
      }
    });

    $('btnVpnDisconnect').addEventListener('click', async () => {
      const btn = $('btnVpnDisconnect');
      btn.disabled = true;
      try {
        const st = await api.vpnDisconnect();
        state.vpnStatus = st;
        renderVpn(st);
        toast(st.connected ? 'VPN continua conectada' : 'VPN desconectada');
      } catch (err) {
        toast(`Falha ao desconectar: ${err.message}`);
      }
    });

    $('btnCheckUpdates').addEventListener('click', async () => {
      const btn = $('btnCheckUpdates');
      btn.disabled = true;
      const out = $('updateResult');
      if (out) out.textContent = 'Verificando…';
      try {
        const res = await api.checkUpdates();
        renderUpdateResult(res);
      } catch (err) {
        if (out) out.textContent = `Erro: ${err.message}`;
      } finally {
        btn.disabled = false;
      }
    });

    $('btnOpenReleases').addEventListener('click', () => {
      const url = $('btnOpenReleases').dataset.url;
      if (url) api.openExternal(url);
    });

    updateAdblockLine();
    loadVersions();
    loadVpn();
    api.lastUpdate().then((res) => {
      if (res && state.drawerMode === 'admin') renderUpdateResult(res);
    });
  }

  function updateAdblockLine() {
    const line = $('adblockStatusLine');
    if (!line) return;
    const dot = line.querySelector('.status-dot');
    const text = line.querySelector('span:last-child');
    const a = state.adblock;
    if (a.error) {
      dot.className = 'status-dot err';
      text.textContent = `Bloqueador com erro: ${a.error}`;
    } else if (a.enabled) {
      dot.className = 'status-dot on';
      text.textContent = `Proteção ativa — ${a.blockedCount} requisições bloqueadas nesta sessão`;
    } else if (state.settings && state.settings.blockAds) {
      dot.className = 'status-dot warn';
      text.textContent = 'Carregando listas de bloqueio…';
    } else {
      dot.className = 'status-dot';
      text.textContent = 'Bloqueio de anúncios desativado';
    }
  }

  function renderVpn(st) {
    if (!st) return;
    const dot = $('vpnDot');
    const text = $('vpnStatusText');
    const btnInstall = $('btnVpnInstall');
    const btnConnect = $('btnVpnConnect');
    const btnDisconnect = $('btnVpnDisconnect');
    if (!dot || !text || !btnInstall || !btnConnect || !btnDisconnect) return;

    dot.className = `status-dot ${st.connected ? 'on' : st.installed ? 'warn' : 'err'}`;
    text.textContent = st.connected
      ? 'Cloudflare WARP conectado — VPN gratuita ativa'
      : st.installed
        ? `Cloudflare WARP instalado — ${st.statusText || 'desconectado'}`
        : 'Cloudflare WARP não instalado';

    btnInstall.classList.toggle('hidden', Boolean(st.installed));
    btnConnect.classList.toggle('hidden', !st.installed || Boolean(st.connected));
    btnDisconnect.classList.toggle('hidden', !st.installed || !st.connected);
    btnConnect.disabled = false;
    btnConnect.textContent = 'Conectar VPN';
    btnDisconnect.disabled = false;
    btnDisconnect.textContent = 'Desconectar VPN';
    if (!st.installed) btnInstall.disabled = false, btnInstall.textContent = 'Instalar WARP (winget)';
  }

  async function loadVpn() {
    try {
      const st = await api.vpnStatus();
      state.vpnStatus = st;
      renderVpn(st);
    } catch (err) {
      const text = $('vpnStatusText');
      if (text) text.textContent = `Não foi possível consultar a VPN: ${err.message}`;
    }
  }

  async function loadVersions() {
    try {
      const v = await api.getVersions();
      const line = $('versionsLine');
      if (line) line.textContent = `FLR Browser ${v.app} · Electron ${v.electron} · Chromium ${v.chrome} · Node ${v.node}`;
    } catch {
      // ignore
    }
  }

  function renderUpdateResult(res) {
    const out = $('updateResult');
    const btn = $('btnOpenReleases');
    if (!out) return;
    out.textContent = res.message || '';
    out.style.color = res.status === 'available' ? 'var(--accent)' : res.status === 'error' ? 'var(--danger-text)' : 'var(--text-muted)';
    if (btn) {
      if (res.url) {
        btn.classList.remove('hidden');
        btn.dataset.url = res.url;
      } else {
        btn.classList.add('hidden');
      }
    }
  }

  async function clearData(options, successMessage) {
    try {
      const res = await api.clearData(options);
      state.history = res.history;
      state.downloads = res.downloads;
      if (state.drawerMode === 'history' || state.drawerMode === 'downloads') renderDrawer();
      renderChrome();
      toast(successMessage);
    } catch (err) {
      toast(`Falha ao limpar dados: ${err.message}`);
    }
  }

  // -------------------------------------------------------------------------
  // PIN / kiosk / permissions
  // -------------------------------------------------------------------------

  function askAdminPin(title, desc, onSuccess) {
    els.pinModalTitle.textContent = title;
    els.pinModalDesc.textContent = desc;
    els.pinInput.value = '';
    els.pinError.classList.add('hidden');
    pendingPinCallback = onSuccess;
    els.pinModal.classList.remove('hidden');
    syncLayout();
    setTimeout(() => els.pinInput.focus(), 0);
  }

  function closePinModal() {
    els.pinModal.classList.add('hidden');
    pendingPinCallback = null;
    els.pinInput.value = '';
    syncLayout();
  }

  async function confirmPin() {
    const pin = els.pinInput.value;
    if (!pin) return;
    let res;
    try {
      res = await api.verifyPin(pin);
    } catch (err) {
      els.pinError.textContent = `Erro ao verificar PIN: ${err.message}`;
      els.pinError.classList.remove('hidden');
      return;
    }
    if (res.ok) {
      const cb = pendingPinCallback;
      closePinModal();
      if (cb) cb();
      return;
    }
    els.pinError.classList.remove('hidden');
    if (res.locked) {
      els.pinError.textContent = `Muitas tentativas. Tente novamente em ${Math.ceil(res.retryAfterMs / 1000)}s.`;
    } else {
      els.pinError.textContent = 'PIN incorreto.';
    }
    els.pinInput.select();
  }

  function promptAdminOpen() {
    askAdminPin(
      'Configurações de Administrador',
      'Digite o PIN de administrador para configurar o navegador. PIN padrão inicial: 1234 (altere nas configurações).',
      () => {
        state.adminUnlocked = true;
        openDrawer('admin');
      },
    );
  }

  function promptKioskToggle() {
    const isKioskNow = Boolean(state.settings && state.settings.kioskMode);
    askAdminPin(
      isKioskNow ? 'Sair do Modo Quiosque' : 'Ativar Modo Quiosque',
      isKioskNow
        ? 'Digite o PIN de administrador para desbloquear o navegador.'
        : 'Digite o PIN de administrador para ativar o Modo Quiosque.',
      async () => {
        const res = await api.toggleKiosk(!isKioskNow);
        if (res.ok) {
          state.settings.kioskMode = res.kioskMode;
          if (res.kioskMode) closeDrawer();
          renderChrome();
          syncLayout();
          toast(res.kioskMode ? 'Modo quiosque ativado' : 'Modo quiosque desativado');
        } else {
          toast(res.error || 'Não foi possível alterar o modo quiosque.');
        }
      },
    );
  }

  function showPermission(payload) {
    state.currentPermission = payload;
    const label = PERMISSION_LABELS[payload.permission] || 'usar uma permissão';
    els.permDesc.textContent = `O site abaixo deseja ${label}.`;
    els.permOrigin.textContent = payload.origin;
    els.permissionModal.classList.remove('hidden');
    syncLayout();
    setTimeout(() => els.btnPermAllowOnce.focus(), 0);
  }

  async function respondPermission(decision, remember) {
    const p = state.currentPermission;
    if (!p) return;
    state.currentPermission = null;
    els.permissionModal.classList.add('hidden');
    syncLayout();
    try {
      await api.respondPermission({ id: p.id, decision, remember });
    } catch {
      // ignore
    }
  }

  // -------------------------------------------------------------------------
  // Theme
  // -------------------------------------------------------------------------

  function applyTheme(theme) {
    document.documentElement.dataset.theme = theme === 'light' ? 'light' : 'dark';
    els.btnTheme.textContent = theme === 'light' ? '☀' : '☾';
    els.btnTheme.title = theme === 'light' ? 'Usar tema escuro' : 'Usar tema claro';
  }

  function initTheme() {
    let saved = 'dark';
    try {
      saved = localStorage.getItem('flr-theme') === 'light' ? 'light' : 'dark';
    } catch {
      saved = 'dark';
    }
    applyTheme(saved);
  }

  // -------------------------------------------------------------------------
  // Event wiring
  // -------------------------------------------------------------------------

  els.btnPinCancel.addEventListener('click', closePinModal);
  els.btnPinConfirm.addEventListener('click', confirmPin);
  els.pinInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') confirmPin();
    if (e.key === 'Escape') closePinModal();
  });

  els.btnPermDenyOnce.addEventListener('click', () => respondPermission('deny', false));
  els.btnPermAllowOnce.addEventListener('click', () => respondPermission('allow', false));
  els.btnPermAllowAlways.addEventListener('click', () => respondPermission('allow', true));

  els.btnNewTab.addEventListener('click', () => api.createTab());
  els.btnBack.addEventListener('click', () => api.goBack());
  els.btnForward.addEventListener('click', () => api.goForward());
  els.btnReload.addEventListener('click', () => api.reloadOrStop());
  els.btnHome.addEventListener('click', () => api.goHome());
  els.btnCloseDrawer.addEventListener('click', closeDrawer);
  els.btnBookmarkToggle.addEventListener('click', async () => {
    const tab = activeTab();
    if (!tab || !/^https?:\/\//i.test(tab.url)) return;
    const exists = state.bookmarks.some((b) => b.url === tab.url);
    if (exists) state.bookmarks = await api.removeBookmark(tab.url);
    else state.bookmarks = await api.addBookmark(tab.title, tab.url, tab.favicon);
    renderChrome();
    if (state.drawerMode === 'bookmarks') renderDrawer();
  });

  els.btnBookmarks.addEventListener('click', () => openDrawer('bookmarks'));
  els.btnHistory.addEventListener('click', () => openDrawer('history'));
  els.btnDownloads.addEventListener('click', () => openDrawer('downloads'));
  els.btnAdmin.addEventListener('click', () => {
    if (state.drawerMode === 'admin') {
      closeDrawer();
      return;
    }
    promptAdminOpen();
  });

  els.btnTheme.addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
    applyTheme(next);
    try {
      localStorage.setItem('flr-theme', next);
    } catch {
      // ignore
    }
  });

  els.btnKioskUnlock.addEventListener('click', promptKioskToggle);

  els.btnZoomReset.addEventListener('click', () => api.zoom('reset'));

  els.btnFind.addEventListener('click', openFindBar);
  els.btnFindClose.addEventListener('click', closeFindBar);
  els.btnFindPrev.addEventListener('click', () => runFind(true, false));
  els.btnFindNext.addEventListener('click', () => runFind(true, true));
  els.findInput.addEventListener('input', () => runFind(false, true));
  els.findInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      runFind(true, !e.shiftKey);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closeFindBar();
    }
  });

  els.addressInput.addEventListener('focus', () => {
    if (!state.omniboxOpen) openOmnibox();
  });
  els.addressInput.addEventListener('input', () => {
    if (!state.omniboxOpen) openOmnibox();
    else updateOmnibox();
  });
  els.addressInput.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') {
      if (!state.omniboxOpen) openOmnibox();
      if (state.suggestions.length) {
        e.preventDefault();
        state.suggestionIndex = (state.suggestionIndex + 1) % state.suggestions.length;
        highlightSuggestion();
      }
    } else if (e.key === 'ArrowUp') {
      if (state.omniboxOpen && state.suggestions.length) {
        e.preventDefault();
        state.suggestionIndex = state.suggestionIndex <= 0 ? state.suggestions.length - 1 : state.suggestionIndex - 1;
        highlightSuggestion();
      }
    } else if (e.key === 'Enter') {
      if (state.omniboxOpen && state.suggestionIndex >= 0 && state.suggestions[state.suggestionIndex]) {
        e.preventDefault();
        chooseSuggestion(state.suggestionIndex);
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closeOmnibox();
      els.addressInput.blur();
    }
  });
  els.addressInput.addEventListener('blur', () => {
    setTimeout(() => {
      if (document.activeElement !== els.addressInput) closeOmnibox();
    }, 80);
  });

  els.addressForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const value = els.addressInput.value.trim();
    if (!value) return;
    state.omniboxSeq += 1;
    closeOmnibox();
    els.addressInput.blur();
    api.navigate(value);
  });

  api.onTabsUpdated(({ tabs, activeTabId }) => {
    const activeChanged = activeTabId !== lastActiveTabId;
    state.tabs = tabs;
    state.activeTabId = activeTabId;
    lastActiveTabId = activeTabId;
    if (activeChanged && state.findOpen) closeFindBar();
    renderChrome();
  });

  api.onBookmarksUpdated((bookmarks) => {
    state.bookmarks = bookmarks;
    renderChrome();
    if (state.drawerMode === 'bookmarks') renderDrawer();
  });

  api.onHistoryUpdated((history) => {
    state.history = history;
    if (state.drawerMode === 'history') renderDrawer();
  });

  api.onDownloadsUpdated((downloads) => {
    state.downloads = downloads;
    renderChrome();
    if (state.drawerMode === 'downloads') renderDrawer();
  });

  api.onSettingsUpdated((settings) => {
    state.settings = settings;
    if (settings.kioskMode) {
      if (state.drawerMode) closeDrawer();
      closeFindBar();
      closeOmnibox();
    }
    renderChrome();
    syncLayout();
  });

  api.onAdblockStatus((status) => {
    state.adblock = status;
    updateAdblockLine();
  });

  api.onUpdatesChecked((res) => {
    if (res && res.status === 'available') toast(res.message);
    if (state.drawerMode === 'admin') renderUpdateResult(res);
  });

  api.onKioskShortcut(promptKioskToggle);
  api.onFocusAddress(() => openOmnibox());
  api.onOpenFind(openFindBar);
  api.onOpenDrawer((mode) => {
    if (mode === 'admin') {
      if (state.drawerMode !== 'admin') promptAdminOpen();
    } else if (mode === 'bookmarks' || mode === 'history' || mode === 'downloads') {
      openDrawer(mode);
    }
  });
  api.onPermissionRequest(showPermission);
  api.onFindResult((result) => {
    if (!state.findOpen) return;
    els.findCount.textContent = result.matches > 0 ? `${result.activeMatchOrdinal}/${result.matches}` : '0/0';
  });

  window.addEventListener('beforeunload', () => {
    if (state.drawerMode === 'admin') api.lockAdmin();
  });

  (async function init() {
    initTheme();
    try {
      const data = await api.getInitState();
      state.tabs = data.tabs || [];
      state.activeTabId = data.activeTabId;
      lastActiveTabId = state.activeTabId;
      state.settings = data.settings;
      state.bookmarks = data.bookmarks || [];
      state.history = data.history || [];
      state.downloads = data.downloads || [];
      state.adblock = data.adblock || state.adblock;
      state.version = data.version || '';
      renderChrome();
      syncLayout();
    } catch (err) {
      document.body.innerHTML = `<div style="padding:24px;color:#fff;font-family:sans-serif">Falha ao iniciar a interface: ${String(err && err.message ? err.message : err)}</div>`;
    }
  })();
})();
