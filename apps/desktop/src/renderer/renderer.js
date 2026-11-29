const state = {
  tabs: [],
  activeTabId: null,
  settings: null,
  bookmarks: [],
  history: [],
  downloads: [],
  drawerMode: null, // 'bookmarks' | 'history' | 'downloads' | 'admin' | null
  adminPinSession: null,
};

const els = {
  tabsContainer: document.getElementById('tabsContainer'),
  btnNewTab: document.getElementById('btnNewTab'),
  navBar: document.getElementById('navBar'),
  kioskBadge: document.getElementById('kioskBadge'),
  btnKioskUnlock: document.getElementById('btnKioskUnlock'),
  btnBack: document.getElementById('btnBack'),
  btnForward: document.getElementById('btnForward'),
  btnReload: document.getElementById('btnReload'),
  btnHome: document.getElementById('btnHome'),
  addressForm: document.getElementById('addressForm'),
  addressInput: document.getElementById('addressInput'),
  btnBookmarkToggle: document.getElementById('btnBookmarkToggle'),
  btnBookmarks: document.getElementById('btnBookmarks'),
  btnHistory: document.getElementById('btnHistory'),
  btnDownloads: document.getElementById('btnDownloads'),
  dlBadge: document.getElementById('dlBadge'),
  btnAdmin: document.getElementById('btnAdmin'),
  drawer: document.getElementById('drawer'),
  drawerTitle: document.getElementById('drawerTitle'),
  drawerBody: document.getElementById('drawerBody'),
  btnCloseDrawer: document.getElementById('btnCloseDrawer'),
  pinModal: document.getElementById('pinModal'),
  pinModalTitle: document.getElementById('pinModalTitle'),
  pinModalDesc: document.getElementById('pinModalDesc'),
  pinInput: document.getElementById('pinInput'),
  pinError: document.getElementById('pinError'),
  btnPinCancel: document.getElementById('btnPinCancel'),
  btnPinConfirm: document.getElementById('btnPinConfirm'),
};

let pendingPinCallback = null;

function syncLayout() {
  const drawerOpen = Boolean(state.drawerMode);
  const modalOpen = !els.pinModal.classList.contains('hidden');
  window.flrBrowser.setLayout({ drawerOpen, modalOpen });
}

function getActiveTab() {
  return state.tabs.find((t) => t.id === state.activeTabId) || null;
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

function renderChrome() {
  const kiosk = Boolean(state.settings?.kioskMode);
  els.navBar.classList.toggle('hidden', kiosk);
  els.kioskBadge.classList.toggle('hidden', !kiosk);
  els.btnNewTab.classList.toggle('hidden', kiosk);

  els.tabsContainer.innerHTML = '';
  for (const tab of state.tabs) {
    const el = document.createElement('div');
    el.className = `tab${tab.id === state.activeTabId ? ' active' : ''}`;
    el.onclick = () => window.flrBrowser.switchTab(tab.id);

    const title = document.createElement('span');
    title.className = 'tab-title';
    title.textContent = tab.loading ? `⟳ ${tab.title}` : tab.title || 'Nova Aba';
    el.appendChild(title);

    if (!kiosk) {
      const closeBtn = document.createElement('button');
      closeBtn.className = 'tab-close';
      closeBtn.textContent = '×';
      closeBtn.onclick = (e) => {
        e.stopPropagation();
        window.flrBrowser.closeTab(tab.id);
      };
      el.appendChild(closeBtn);
    }
    els.tabsContainer.appendChild(el);
  }

  const active = getActiveTab();
  els.btnBack.disabled = !active?.canGoBack;
  els.btnForward.disabled = !active?.canGoForward;
  els.btnReload.textContent = active?.loading ? '✕' : '↻';

  if (document.activeElement !== els.addressInput && active) {
    els.addressInput.value = active.url.startsWith('file://') ? '' : active.url;
  }

  const isBookmarked = active && state.bookmarks.some((b) => b.url === active.url);
  els.btnBookmarkToggle.textContent = isBookmarked ? '★' : '☆';
  els.btnBookmarkToggle.classList.toggle('active', Boolean(isBookmarked));

  const activeDlCount = state.downloads.filter((d) => d.state === 'progressing').length;
  els.dlBadge.textContent = String(activeDlCount);
  els.dlBadge.classList.toggle('hidden', activeDlCount === 0);
}

function openDrawer(mode) {
  if (state.drawerMode === mode) {
    closeDrawer();
    return;
  }
  state.drawerMode = mode;
  els.drawer.classList.remove('hidden');
  syncLayout();
  renderDrawer();
}

function closeDrawer() {
  state.drawerMode = null;
  els.drawer.classList.add('hidden');
  syncLayout();
}

function renderDrawer() {
  if (!state.drawerMode) return;
  const body = els.drawerBody;
  body.innerHTML = '';

  if (state.drawerMode === 'bookmarks') {
    els.drawerTitle.textContent = 'Favoritos';
    if (state.bookmarks.length === 0) {
      body.innerHTML = '<div class="empty-state">Nenhum favorito salvo.</div>';
      return;
    }
    for (const bm of state.bookmarks) {
      const card = document.createElement('div');
      card.className = 'list-item';
      card.innerHTML = `
        <div class="list-item-top">
          <span class="list-item-title"></span>
          <button class="btn-danger">Remover</button>
        </div>
        <div class="list-item-sub"></div>
      `;
      card.querySelector('.list-item-title').textContent = bm.title;
      card.querySelector('.list-item-sub').textContent = bm.url;
      card.querySelector('.list-item-title').onclick = () => {
        window.flrBrowser.navigate(bm.url);
        closeDrawer();
      };
      card.querySelector('.btn-danger').onclick = async () => {
        state.bookmarks = await window.flrBrowser.removeBookmark(bm.id);
        renderChrome();
        renderDrawer();
      };
      body.appendChild(card);
    }
    return;
  }

  if (state.drawerMode === 'history') {
    els.drawerTitle.textContent = 'Histórico';
    const clearBtn = document.createElement('button');
    clearBtn.className = 'btn-danger';
    clearBtn.textContent = 'Limpar Histórico';
    clearBtn.onclick = async () => {
      state.history = await window.flrBrowser.clearHistory();
      renderDrawer();
    };
    body.appendChild(clearBtn);

    if (state.history.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.textContent = 'Histórico vazio.';
      body.appendChild(empty);
      return;
    }

    for (const entry of state.history.slice(0, 100)) {
      const card = document.createElement('div');
      card.className = 'list-item';
      card.innerHTML = `
        <div class="list-item-title"></div>
        <div class="list-item-sub"></div>
      `;
      card.querySelector('.list-item-title').textContent = entry.title;
      card.querySelector('.list-item-sub').textContent = `${entry.url} · ${new Date(entry.visitedAt).toLocaleString('pt-BR')}`;
      card.onclick = () => {
        window.flrBrowser.navigate(entry.url);
        closeDrawer();
      };
      body.appendChild(card);
    }
    return;
  }

  if (state.drawerMode === 'downloads') {
    els.drawerTitle.textContent = 'Downloads';
    const clearBtn = document.createElement('button');
    clearBtn.className = 'btn-secondary';
    clearBtn.textContent = 'Limpar concluídos';
    clearBtn.onclick = async () => {
      state.downloads = await window.flrBrowser.clearDownloads();
      renderChrome();
      renderDrawer();
    };
    body.appendChild(clearBtn);

    if (state.downloads.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.textContent = 'Nenhum download nesta sessão.';
      body.appendChild(empty);
      return;
    }

    for (const dl of state.downloads) {
      const pct = dl.totalBytes > 0 ? Math.min(100, Math.round((dl.receivedBytes / dl.totalBytes) * 100)) : 0;
      const card = document.createElement('div');
      card.className = 'list-item';
      const statusLabel =
        dl.state === 'completed'
          ? 'Concluído'
          : dl.state === 'cancelled'
            ? 'Cancelado'
            : dl.state === 'interrupted'
              ? 'Interrompido'
              : `${pct}% (${formatBytes(dl.receivedBytes)} / ${formatBytes(dl.totalBytes)})`;

      card.innerHTML = `
        <div class="list-item-title"></div>
        <div class="list-item-sub"></div>
        <div class="progress-bar"><div class="progress-fill" style="width:${dl.state === 'completed' ? 100 : pct}%"></div></div>
        <div class="row-actions"></div>
      `;
      card.querySelector('.list-item-title').textContent = dl.filename;
      card.querySelector('.list-item-sub').textContent = statusLabel;
      const actions = card.querySelector('.row-actions');
      if (dl.state === 'progressing') {
        const cancelBtn = document.createElement('button');
        cancelBtn.className = 'btn-danger';
        cancelBtn.textContent = 'Cancelar';
        cancelBtn.onclick = () => window.flrBrowser.cancelDownload(dl.id);
        actions.appendChild(cancelBtn);
      } else if (dl.state === 'completed' && dl.savePath) {
        const openBtn = document.createElement('button');
        openBtn.className = 'btn-primary';
        openBtn.textContent = 'Abrir';
        openBtn.onclick = () => window.flrBrowser.openDownload(dl.savePath);

        const folderBtn = document.createElement('button');
        folderBtn.className = 'btn-secondary';
        folderBtn.textContent = 'Pasta';
        folderBtn.onclick = () => window.flrBrowser.showDownloadInFolder(dl.savePath);

        actions.appendChild(openBtn);
        actions.appendChild(folderBtn);
      }
      body.appendChild(card);
    }
    return;
  }

  if (state.drawerMode === 'admin') {
    els.drawerTitle.textContent = 'Configurações Admin';
    const s = state.settings;
    body.innerHTML = `
      <div class="field-group">
        <label>Página Inicial da Empresa (URL)</label>
        <input id="cfgHomeUrl" type="text" value="" />
      </div>
      <div class="field-group">
        <label>Modo de Bloqueio de Sites</label>
        <select id="cfgFilterMode">
          <option value="blacklist">Lista Negra (bloquear sites listados)</option>
          <option value="whitelist">Lista Branca (permitir apenas sites listados)</option>
        </select>
      </div>
      <div class="field-group">
        <label>Domínios Bloqueados (Lista Negra - um por linha)</label>
        <textarea id="cfgBlacklist" placeholder="facebook.com&#10;instagram.com"></textarea>
      </div>
      <div class="field-group">
        <label>Domínios Permitidos (Lista Branca - um por linha)</label>
        <textarea id="cfgWhitelist" placeholder="flr.eng.br&#10;google.com"></textarea>
      </div>
      <div class="field-group">
        <label>Novo PIN de Administrador (deixe vazio para manter)</label>
        <input id="cfgNewPin" type="password" inputmode="numeric" maxlength="12" placeholder="••••" />
      </div>
      <div class="row-actions">
        <button id="btnSaveAdmin" class="btn-primary">Salvar Configurações</button>
        <button id="btnEnterKiosk" class="btn-danger">${s.kioskMode ? 'Sair do Modo Quiosque' : 'Ativar Modo Quiosque'}</button>
      </div>
      <div id="adminSavedMsg" class="list-item-sub hidden" style="color:#34D399;">Configurações salvas!</div>
    `;

    document.getElementById('cfgHomeUrl').value = s.homeUrl;
    document.getElementById('cfgFilterMode').value = s.filterMode;
    document.getElementById('cfgBlacklist').value = (s.blacklist || []).join('\n');
    document.getElementById('cfgWhitelist').value = (s.whitelist || []).join('\n');

    document.getElementById('btnSaveAdmin').onclick = async () => {
      const homeUrl = document.getElementById('cfgHomeUrl').value.trim();
      const filterMode = document.getElementById('cfgFilterMode').value;
      const blacklist = document
        .getElementById('cfgBlacklist')
        .value.split(/\r?\n/)
        .map((x) => x.trim())
        .filter(Boolean);
      const whitelist = document
        .getElementById('cfgWhitelist')
        .value.split(/\r?\n/)
        .map((x) => x.trim())
        .filter(Boolean);
      const newPin = document.getElementById('cfgNewPin').value.trim();

      const patch = { homeUrl, filterMode, blacklist, whitelist };
      if (newPin) patch.adminPin = newPin;

      const res = await window.flrBrowser.updateSettings(state.adminPinSession, patch);
      if (res.ok) {
        state.settings = res.settings;
        if (newPin) state.adminPinSession = newPin;
        document.getElementById('adminSavedMsg').classList.remove('hidden');
        renderChrome();
      }
    };

    document.getElementById('btnEnterKiosk').onclick = async () => {
      const target = !state.settings.kioskMode;
      const res = await window.flrBrowser.toggleKiosk(state.adminPinSession, target);
      if (res.ok) {
        state.settings.kioskMode = res.kioskMode;
        if (res.kioskMode) closeDrawer();
        renderChrome();
      }
    };
  }
}

function askAdminPin(title, desc, onSuccess) {
  els.pinModalTitle.textContent = title;
  els.pinModalDesc.textContent = desc;
  els.pinInput.value = '';
  els.pinError.classList.add('hidden');
  pendingPinCallback = onSuccess;
  els.pinModal.classList.remove('hidden');
  syncLayout();
  els.pinInput.focus();
}

function closePinModal() {
  els.pinModal.classList.add('hidden');
  pendingPinCallback = null;
  syncLayout();
}

async function confirmPin() {
  const pin = els.pinInput.value;
  const ok = await window.flrBrowser.verifyPin(pin);
  if (!ok) {
    els.pinError.classList.remove('hidden');
    return;
  }
  const cb = pendingPinCallback;
  closePinModal();
  if (cb) cb(pin);
}

els.btnPinCancel.onclick = closePinModal;
els.btnPinConfirm.onclick = confirmPin;
els.pinInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') confirmPin();
  if (e.key === 'Escape') closePinModal();
});

els.btnNewTab.onclick = () => window.flrBrowser.createTab();
els.btnBack.onclick = () => window.flrBrowser.goBack();
els.btnForward.onclick = () => window.flrBrowser.goForward();
els.btnReload.onclick = () => window.flrBrowser.reloadOrStop();
els.btnHome.onclick = () => window.flrBrowser.goHome();
els.btnCloseDrawer.onclick = closeDrawer;

els.addressForm.addEventListener('submit', (e) => {
  e.preventDefault();
  window.flrBrowser.navigate(els.addressInput.value);
  els.addressInput.blur();
});

els.btnBookmarkToggle.onclick = async () => {
  const active = getActiveTab();
  if (!active || active.url.startsWith('file://')) return;
  const exists = state.bookmarks.some((b) => b.url === active.url);
  if (exists) {
    state.bookmarks = await window.flrBrowser.removeBookmark(active.url);
  } else {
    state.bookmarks = await window.flrBrowser.addBookmark(active.title, active.url);
  }
  renderChrome();
  if (state.drawerMode === 'bookmarks') renderDrawer();
};

els.btnBookmarks.onclick = () => openDrawer('bookmarks');
els.btnHistory.onclick = () => openDrawer('history');
els.btnDownloads.onclick = () => openDrawer('downloads');

els.btnAdmin.onclick = () => {
  if (state.drawerMode === 'admin') {
    closeDrawer();
    return;
  }
  askAdminPin(
    'Configurações de Administrador',
    'Digite o PIN de admin para configurar bloqueios, página inicial e modo quiosque (padrão: 1234).',
    (pin) => {
      state.adminPinSession = pin;
      openDrawer('admin');
    },
  );
};

function promptKioskToggle() {
  const isKiosk = Boolean(state.settings?.kioskMode);
  askAdminPin(
    isKiosk ? 'Sair do Modo Quiosque' : 'Ativar Modo Quiosque',
    isKiosk
      ? 'Digite o PIN de administrador para desbloquear o navegador.'
      : 'Digite o PIN de administrador para ativar o Modo Quiosque.',
    async (pin) => {
      const res = await window.flrBrowser.toggleKiosk(pin, !isKiosk);
      if (res.ok) {
        state.settings.kioskMode = res.kioskMode;
        renderChrome();
      }
    },
  );
}

els.btnKioskUnlock.onclick = promptKioskToggle;
window.flrBrowser.onKioskShortcut(promptKioskToggle);

window.flrBrowser.onTabsUpdated(({ tabs, activeTabId }) => {
  state.tabs = tabs;
  state.activeTabId = activeTabId;
  renderChrome();
});

window.flrBrowser.onHistoryUpdated((history) => {
  state.history = history;
  if (state.drawerMode === 'history') renderDrawer();
});

window.flrBrowser.onDownloadsUpdated((downloads) => {
  state.downloads = downloads;
  renderChrome();
  if (state.drawerMode === 'downloads') renderDrawer();
});

window.flrBrowser.onSettingsUpdated((settings) => {
  state.settings = settings;
  renderChrome();
});

(async function init() {
  const data = await window.flrBrowser.getInitState();
  state.tabs = data.tabs;
  state.activeTabId = data.activeTabId;
  state.settings = data.settings;
  state.bookmarks = data.bookmarks;
  state.history = data.history;
  state.downloads = data.downloads;
  renderChrome();
})();
