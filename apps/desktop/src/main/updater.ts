import type { UpdateCheckResult } from './types';

export const RELEASES_URL = 'https://github.com/FLR-Solucoes/flr-browser/releases';
const LATEST_RELEASE_API = 'https://api.github.com/repos/FLR-Solucoes/flr-browser/releases/latest';

export function compareVersions(a: string, b: string): number {
  const parse = (v: string) =>
    v
      .replace(/^v/i, '')
      .split(/[.+-]/)
      .slice(0, 3)
      .map((n) => Number.parseInt(n, 10) || 0);
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < 3; i += 1) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  return 0;
}

export async function checkForUpdates(currentVersion: string): Promise<UpdateCheckResult> {
  try {
    const res = await fetch(LATEST_RELEASE_API, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': `FLR-Browser/${currentVersion}`,
      },
      signal: AbortSignal.timeout(8000),
    });
    if (res.status === 404) {
      return {
        status: 'error',
        current: currentVersion,
        url: RELEASES_URL,
        message: 'Nenhuma release publicada (ou repositório privado). Publique uma release com instalador assinado para habilitar a verificação de versão.',
      };
    }
    if (!res.ok) {
      return {
        status: 'error',
        current: currentVersion,
        url: RELEASES_URL,
        message: `Não foi possível verificar atualizações (HTTP ${res.status}).`,
      };
    }
    const data = (await res.json()) as { tag_name?: string; html_url?: string };
    const latest = String(data.tag_name || '').replace(/^v/i, '');
    if (!latest) {
      return { status: 'error', current: currentVersion, url: RELEASES_URL, message: 'Resposta de atualização inválida.' };
    }
    if (compareVersions(latest, currentVersion) > 0) {
      return {
        status: 'available',
        current: currentVersion,
        latest,
        url: data.html_url || RELEASES_URL,
        message: `Nova versão disponível: ${latest}. Baixe em ${data.html_url || RELEASES_URL}.`,
      };
    }
    return {
      status: 'up-to-date',
      current: currentVersion,
      latest,
      message: `Você está na versão mais recente (${currentVersion}).`,
    };
  } catch (err) {
    return {
      status: 'error',
      current: currentVersion,
      url: RELEASES_URL,
      message: `Sem conexão para verificar atualizações: ${(err as Error).message}`,
    };
  }
}
