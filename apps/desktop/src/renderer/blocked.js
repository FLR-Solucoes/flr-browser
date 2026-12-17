(function () {
  const params = new URLSearchParams(location.search);
  const url = params.get('url') || '';
  const mode = params.get('mode') || 'blacklist';
  document.getElementById('blockedUrl').textContent = url;
  document.getElementById('modeText').textContent =
    mode === 'whitelist'
      ? 'O navegador está no modo Lista Branca. Apenas domínios autorizados pelo administrador podem ser acessados.'
      : 'Este domínio está na Lista Negra configurada pelo administrador.';
  document.getElementById('btnBack').addEventListener('click', () => history.back());
})();
