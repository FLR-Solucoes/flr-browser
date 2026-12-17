import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { VpnStatus } from './types';

function execFileAsync(file: string, args: string[], timeout: number): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(
      file,
      args,
      { windowsHide: true, timeout, maxBuffer: 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error) {
          const err = error as NodeJS.ErrnoException & { stdout?: string; stderr?: string };
          err.stdout = String(stdout ?? '');
          err.stderr = String(stderr ?? '');
          reject(err);
          return;
        }
        resolve({ stdout: String(stdout ?? ''), stderr: String(stderr ?? '') });
      },
    );
  });
}

function outputOf(res: { stdout: string; stderr: string }): string {
  return `${res.stdout}\n${res.stderr}`.trim();
}

function outputOfError(err: unknown): string {
  const e = err as { stdout?: string; stderr?: string; message?: string };
  return `${e?.stdout ?? ''}\n${e?.stderr ?? ''}\n${e?.message ?? ''}`.trim();
}

/**
 * Free VPN integration using Cloudflare WARP (official client). The WARP
 * client must be installed on Windows; this service only orchestrates the
 * official CLI and never ships third-party credentials.
 */
export class VpnService {
  private cliPath: string | null | undefined;

  constructor() {
    this.cliPath = undefined;
  }

  private candidates(): string[] {
    const list: string[] = [];
    const pf = process.env.ProgramFiles || 'C:\\Program Files';
    const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    const local = process.env.LOCALAPPDATA || '';
    list.push(
      path.join(pf, 'Cloudflare', 'Cloudflare WARP', 'warp-cli.exe'),
      path.join(pf86, 'Cloudflare', 'Cloudflare WARP', 'warp-cli.exe'),
    );
    if (local) list.push(path.join(local, 'Cloudflare', 'Cloudflare WARP', 'warp-cli.exe'));
    return list;
  }

  async locateCli(force = false): Promise<string | null> {
    if (!force && this.cliPath !== undefined) return this.cliPath;
    for (const candidate of this.candidates()) {
      if (fs.existsSync(candidate)) {
        this.cliPath = candidate;
        return candidate;
      }
    }
    try {
      const res = await execFileAsync('where.exe', ['warp-cli'], 5000);
      const found = outputOf(res).split(/\r?\n/).map((l) => l.trim()).find((l) => l && fs.existsSync(l));
      this.cliPath = found ?? null;
    } catch {
      this.cliPath = null;
    }
    return this.cliPath;
  }

  private async run(args: string[], timeout = 20000): Promise<{ ok: boolean; output: string }> {
    const cli = await this.locateCli();
    if (!cli) return { ok: false, output: 'Cloudflare WARP não instalado.' };
    try {
      const res = await execFileAsync(cli, ['--accept-tos', ...args], timeout);
      return { ok: true, output: outputOf(res) };
    } catch (err) {
      return { ok: false, output: outputOfError(err) };
    }
  }

  async status(): Promise<VpnStatus> {
    const cli = await this.locateCli(true);
    if (!cli) {
      return {
        provider: 'cloudflare-warp',
        installed: false,
        connected: false,
        connecting: false,
        statusText: 'Cloudflare WARP não instalado',
      };
    }
    const res = await this.run(['status'], 12000);
    const text = res.output.replace(/\s+/g, ' ').trim();
    const lower = text.toLowerCase();
    const connecting = !res.ok && (lower.includes('connecting') || lower.includes('handshake'));
    const connected =
      res.ok &&
      !connecting &&
      (/status update:\s*connected\b/.test(lower) ||
        (/(^|\s)connected(\s|$)/.test(lower) && !/disconnected|not connected/.test(lower)));
    return {
      provider: 'cloudflare-warp',
      installed: true,
      connected: Boolean(connected),
      connecting,
      statusText: text || (res.ok ? 'Desconectado' : 'Serviço do WARP indisponível'),
      cliPath: cli,
    };
  }

  async connect(): Promise<VpnStatus> {
    const current = await this.status();
    if (!current.installed) {
      return { ...current, statusText: 'Instale o Cloudflare WARP para ativar a VPN gratuita.' };
    }
    if (current.connected) return current;

    // Registro gratuito do WARP (sem conta) na primeira utilização.
    if (/registration|registro|missing|unregistered|not registered/i.test(current.statusText)) {
      await this.run(['registration', 'new'], 45000);
    }
    const res = await this.run(['connect'], 45000);
    if (!res.ok && /registration|missing|unregistered/i.test(res.output)) {
      await this.run(['registration', 'new'], 45000);
      await this.run(['connect'], 45000);
    }
    await new Promise((resolve) => setTimeout(resolve, 2500));
    return this.status();
  }

  async disconnect(): Promise<VpnStatus> {
    const current = await this.status();
    if (!current.installed) return current;
    await this.run(['disconnect'], 30000);
    await new Promise((resolve) => setTimeout(resolve, 1200));
    return this.status();
  }

  async install(): Promise<{ ok: boolean; message: string; status: VpnStatus }> {
    if (await this.locateCli(true)) {
      return { ok: true, message: 'Cloudflare WARP já está instalado.', status: await this.status() };
    }
    const result = await new Promise<{ ok: boolean; message: string }>((resolve) => {
      let finished = false;
      let output = '';
      const done = (ok: boolean, message: string) => {
        if (finished) return;
        finished = true;
        resolve({ ok, message });
      };
      let child;
      try {
        child = spawn(
          'winget.exe',
          [
            'install',
            '--id', 'Cloudflare.Warp',
            '-e',
            '--accept-package-agreements',
            '--accept-source-agreements',
            '--silent',
          ],
          { windowsHide: true },
        );
      } catch (err) {
        done(false, `Não foi possível iniciar o winget: ${(err as Error).message}`);
        return;
      }
      const timer = setTimeout(() => {
        try { child.kill(); } catch { /* ignore */ }
        done(false, 'Tempo esgotado ao instalar o WARP. Conclua o instalador manualmente e tente novamente.');
      }, 300000);
      child.stdout?.on('data', (chunk) => { output += String(chunk); });
      child.stderr?.on('data', (chunk) => { output += String(chunk); });
      child.on('error', (err) => {
        clearTimeout(timer);
        done(false, `winget indisponível: ${err.message}`);
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        const clean = output.replace(/\x1b\[[0-9;]*m/g, '').trim();
        const lastLines = clean.split(/\r?\n/).slice(-3).join(' ');
        if (code === 0) done(true, 'Cloudflare WARP instalado.');
        else done(false, lastLines || `Instalação falhou (código ${code}). Pode ser necessário aceitar o UAC como administrador.`);
      });
    });
    await new Promise((resolve) => setTimeout(resolve, 1500));
    return { ...result, status: await this.status() };
  }
}
