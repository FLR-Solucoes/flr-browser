# FLR Browser

Navegador corporativo oficial da **FLR Soluções** (`br.eng.flr.browser`) para **Windows** e **Android**.

## Estrutura

- `shared/`: configuração base de marca (`brand-config.json`), ativos de ícone (`03_flr-browser`) e utilitário de geração de `.ico`.
- `apps/desktop/`: navegador desktop em **Electron + TypeScript** (`WebContentsView`), com múltiplas abas, favoritos, histórico, gerenciador de downloads, filtro de sites (Lista Negra / Lista Branca) e modo quiosque protegido por PIN.
- `apps/android/`: navegador nativo em **Kotlin + Material 3 + WebView**, com os mesmos recursos e geração de `.apk` e `.aab` para Google Play Store.

## Build Windows (`.exe`)

```powershell
cd apps\desktop
npm install
npm run dist:win
```

Saída gerada em `apps\desktop\dist\FLR Browser Setup 1.0.0.exe`.

## Build Android (`.apk` / `.aab`)

Configure `apps\android\local.properties` (`sdk.dir=...`) e a keystore em `apps\android\keystore\flr-browser-release.jks` (ou via variáveis `FLR_KEYSTORE_PASS`, `FLR_KEY_ALIAS`, `FLR_KEY_PASS`).

```powershell
cd apps\android
.\gradlew.bat assembleDebug bundleRelease
```

## Administração

- **PIN padrão de administrador:** `1234` (pode ser alterado nas configurações internas do navegador em ambas as plataformas).
