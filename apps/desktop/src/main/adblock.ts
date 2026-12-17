import type { Session } from 'electron';
import { ElectronBlocker } from '@ghostery/adblocker-electron';

export class AdBlockService {
  private blocker: ElectronBlocker | null = null;
  private active = false;
  private loading: Promise<void> | null = null;
  private lastError = '';
  blockedCount = 0;

  constructor(private readonly reinstallRequestHandler: () => void) {}

  get isActive(): boolean {
    return this.active && this.blocker !== null;
  }

  get error(): string {
    return this.lastError;
  }

  get ready(): boolean {
    return this.blocker !== null;
  }

  private async load(): Promise<ElectronBlocker> {
    if (this.blocker) return this.blocker;
    if (!this.loading) {
      this.loading = (async () => {
        const fetchImpl = ((...args: Parameters<typeof fetch>) => fetch(...args)) as unknown as Parameters<
          typeof ElectronBlocker.fromPrebuiltAdsAndTracking
        >[0];
        this.blocker = await ElectronBlocker.fromPrebuiltAdsAndTracking(fetchImpl);
      })();
    }
    try {
      await this.loading;
    } catch (err) {
      this.loading = null;
      this.lastError = (err as Error).message || 'Falha ao carregar listas de bloqueio.';
      throw err;
    }
    if (!this.blocker) throw new Error('Bloqueador indisponível.');
    return this.blocker;
  }

  async enable(session: Session): Promise<void> {
    if (this.active) return;
    const blocker = await this.load();
    blocker.enableBlockingInSession(session);
    // Ghostery registra o próprio listener onBeforeRequest; precisamos
    // reinstalar o nosso handler combinado (política FLR + bloqueador).
    this.reinstallRequestHandler();
    this.active = true;
    this.lastError = '';
  }

  disable(session: Session): void {
    if (!this.blocker) {
      this.active = false;
      return;
    }
    try {
      this.blocker.disableBlockingInSession(session);
    } catch (err) {
      console.error('Failed to disable adblocker:', err);
    }
    this.active = false;
    this.reinstallRequestHandler();
  }

  handleBeforeRequest(
    details: Electron.OnBeforeRequestListenerDetails,
    callback: (response: Electron.CallbackResponse) => void,
  ): void {
    if (!this.isActive || !this.blocker) {
      callback({ cancel: false });
      return;
    }
    try {
      this.blocker.onBeforeRequest(details, (response) => {
        if (response.cancel || response.redirectURL) {
          this.blockedCount += 1;
        }
        callback(response);
      });
    } catch (err) {
      console.error('Adblock error:', err);
      callback({ cancel: false });
    }
  }
}
