(function () {
  const params = new URLSearchParams(location.search);
  const url = params.get('url') || '';
  const code = params.get('code') || '';
  const desc = params.get('desc') || '';
  const friendly = {
    '-105': 'Não foi possível encontrar o servidor (DNS). Confira o endereço ou a conexão.',
    '-106': 'Você está sem conexão com a internet.',
    '-102': 'O servidor recusou a conexão.',
    '-118': 'A conexão demorou demais para responder.',
    '-7': 'A conexão expirou.',
    '-200': 'O certificado de segurança do site não é válido.',
    '-201': 'O certificado de segurança do site não corresponde ao endereço.',
    '-501': 'Certificado de segurança inválido ou expirado.',
    '-310': 'Muitos redirecionamentos. O site pode estar em loop.',
  };
  document.getElementById('errUrl').textContent = url;
  document.getElementById('errCode').textContent = code ? `Erro ${code}${desc ? ` · ${desc}` : ''}` : desc;
  if (friendly[code]) document.getElementById('errDesc').textContent = friendly[code];

  const btnRetry = document.getElementById('btnRetry');
  btnRetry.disabled = !/^https?:\/\//i.test(url);
  btnRetry.addEventListener('click', () => {
    if (/^https?:\/\//i.test(url)) location.href = url;
  });
  document.getElementById('btnBack').addEventListener('click', () => history.back());
})();
