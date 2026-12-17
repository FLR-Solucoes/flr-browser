# FLR Browser

Navegador corporativo oficial da **FLR Soluções** (`br.eng.flr.browser`) para **Windows** e **Android**.

## Estrutura

- `shared/`: configuração base de marca (`brand-config.json`), ativos de ícone (`03_flr-browser`) e utilitário de geração de `.ico`.
- `apps/desktop/`: navegador desktop em **Electron 46 (Chromium 160) + TypeScript** (`WebContentsView`).
- `apps/android/`: navegador nativo em **Kotlin + Material 3 + WebView**.

## Recursos da versão desktop

### Segurança e privacidade
- Electron 46 (linha beta atual: `46.0.0-beta.4`, Chromium 160, Node 26) com `sandbox` e `contextIsolation` em todas as janelas/abas — trocar para `46.0.0` estável quando for publicado
- Permissões de sites (câmera/microfone, localização, notificações, tela, etc.) **negadas por padrão**, com prompt por site e opção “Permitir sempre” / “Bloquear”
- Bloqueio de anúncios e rastreadores com listas EasyList/EasyPrivacy (`@ghostery/adblocker-electron`)
- HTTPS-first para sites públicos (com exceção de `localhost`/IPs privados), DNS seguro (DoH Cloudflare/Quad9), DNT/Sec-GPC
- Filtro de sites (lista negra / lista branca) aplicado a **todas as requisições** (documento principal, iframes, scripts, XHR, WebSocket), com normalização de domínio (IDN, `www.`, ponto final)
- PIN de administrador com hash **scrypt + salt**, bloqueio progressivo após tentativas erradas e sessão administrativa com expiração de 10 minutos
- Instância única, escrita atômica do armazenamento, validação de todos os IPCs privilegiados, CSP na interface
- Limpeza de cache, cookies, armazenamento, histórico e downloads; opção de limpar dados ao sair

### Navegação e produtividade
- Omnibox com sugestões locais (favoritos + histórico + abrir URL + pesquisar), navegação por teclado
- Favicons em abas, favoritos e histórico; indicador de cadeado/HTTP inseguro; chip de zoom
- Abas: áudio/mudo, fechar com botão do meio, reabrir aba fechada (Ctrl+Shift+T), restauração de sessão
- Menu de contexto (link, imagem, seleção, edição, voltar/avançar/recarregar, inspecionar)
- Buscar na página (Ctrl+F), zoom (Ctrl+ +/−/0), imprimir (Ctrl+P), tela cheia (F11), atalhos padrão de navegador
- Páginas internas de bloqueio e erro de rede com identidade FLR
- Favoritos: busca, importar/exportar HTML estilo Netscape; Histórico: busca, remover item, exportar CSV
- Downloads: pasta padrão (ou escolher), pausar/retomar/cancelar, abrir/pasta, histórico persistente
- Tema escuro/claro, fontes locais Manrope e DM Sans, paleta oficial FLR
- Verificação de novas versões via releases do GitHub (manual e a cada 6h)

### VPN gratuita e rede
- **Cloudflare WARP** (cliente oficial, gratuito, sem conta): status, conectar/desconectar e instalação via `winget` diretamente no painel de administração
- Proxy configurável: sistema, direto ou manual (`http://`, `socks5://`) com lista de exceções
- O FLR Browser não embute credenciais nem servidores VPN de terceiros; a VPN depende do cliente oficial WARP instalado no Windows (a instalação exige elevação/UAC)

## Desenvolvimento (Windows)

```powershell
cd apps\desktop
npm.cmd install
# caso o npm bloqueie o postinstall do Electron:
node node_modules\electron\install.js
npm.cmd run typecheck
npm.cmd test
npm.cmd start
```

> `npm.cmd install` no npm 11+ pode bloquear o script de instalação do Electron; nesse caso execute `node node_modules\electron\install.js` (ou aprove o script com `npm install-scripts approve electron`).

## Build Windows (`.exe`)

```powershell
cd apps\desktop
npm.cmd install
npm.cmd run dist:win
```

Saída gerada em `apps\desktop\dist\FLR Browser Setup 1.0.0.exe`.

## Administração

- **PIN padrão inicial:** `1234` — altere em **Config → Segurança**.
- Atalho de administrador/quiosque: `Ctrl+Shift+K`.
- Configurações ficam em `%APPDATA%\flr-browser-desktop\flr-browser-data.json` (PIN somente como hash).
