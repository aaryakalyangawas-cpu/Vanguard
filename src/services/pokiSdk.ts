export interface PokiSDKInstance {
  init: () => Promise<void>;
  setDebug?: (debug: boolean) => void;
  gameLoadingFinished: () => void;
  gameplayStart: () => void;
  gameplayStop: () => void;
  commercialBreak: (callback?: () => void) => Promise<void>;
  rewardedBreak: (callback?: () => void) => Promise<boolean>;
  shareableURL?: (params?: Record<string, string>) => Promise<string>;
  getURLParam?: (param: string) => string;
}

declare global {
  interface Window {
    PokiSDK?: PokiSDKInstance;
  }
}

class PokiSdkService {
  private initialized = false;
  private initPromise: Promise<boolean> | null = null;
  private sdkAvailable = false;
  private loadingFinishedSent = false;
  private gameplayActive = false;
  private adPlaying = false;
  private adListeners = new Set<(playing: boolean) => void>();

  public isAvailable(): boolean {
    return typeof window !== 'undefined' && Boolean(window.PokiSDK) && this.sdkAvailable;
  }

  public isAdPlaying(): boolean {
    return this.adPlaying;
  }

  public onAdPlayingChange(listener: (playing: boolean) => void): () => void {
    this.adListeners.add(listener);
    return () => {
      this.adListeners.delete(listener);
    };
  }

  private setAdPlaying(playing: boolean) {
    this.adPlaying = playing;
    for (const listener of this.adListeners) {
      listener(playing);
    }
  }

  public async init(): Promise<boolean> {
    if (this.initialized) return this.sdkAvailable;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      if (typeof window === 'undefined' || !window.PokiSDK) {
        this.initialized = true;
        this.sdkAvailable = false;
        return false;
      }

      try {
        await Promise.race([
          window.PokiSDK.init(),
          new Promise<void>((resolve) => window.setTimeout(resolve, 2500)),
        ]);
        this.sdkAvailable = true;
      } catch {
        // Poki SDK may reject when adblocked or outside Poki; game continues normally
        this.sdkAvailable = false;
      }
      this.initialized = true;
      return this.sdkAvailable;
    })();

    return this.initPromise;
  }

  public gameLoadingFinished() {
    if (this.loadingFinishedSent) return;
    this.loadingFinishedSent = true;
    try {
      window.PokiSDK?.gameLoadingFinished();
    } catch {
      // Ignore outside Poki
    }
  }

  public setGameplayActive(active: boolean) {
    if (this.gameplayActive === active) return;
    this.gameplayActive = active;
    try {
      if (active) {
        window.PokiSDK?.gameplayStart();
      } else {
        window.PokiSDK?.gameplayStop();
      }
    } catch {
      // Ignore outside Poki
    }
  }

  public async showCommercialBreak(hooks?: {
    onStart?: () => void;
    onEnd?: () => void;
  }): Promise<void> {
    await this.init();
    const wasGameplay = this.gameplayActive;
    if (wasGameplay) {
      this.setGameplayActive(false);
    }

    if (!window.PokiSDK || !this.sdkAvailable) {
      return;
    }

    this.setAdPlaying(true);
    hooks?.onStart?.();
    try {
      await window.PokiSDK.commercialBreak(() => {
        // Poki callback invoked right before ad renders
      });
    } catch {
      // Adblock or skipped; proceed cleanly
    } finally {
      this.setAdPlaying(false);
      hooks?.onEnd?.();
    }
  }

  public async showRewardedBreak(hooks?: {
    onStart?: () => void;
    onEnd?: () => void;
  }): Promise<{ rewarded: boolean; blocked: boolean }> {
    await this.init();
    const wasGameplay = this.gameplayActive;
    if (wasGameplay) {
      this.setGameplayActive(false);
    }

    if (!window.PokiSDK || !this.sdkAvailable) {
      return { rewarded: false, blocked: true };
    }

    this.setAdPlaying(true);
    hooks?.onStart?.();
    let rewarded = false;
    try {
      rewarded = Boolean(
        await window.PokiSDK.rewardedBreak(() => {
          // Poki callback invoked right before rewarded ad renders
        })
      );
    } catch {
      rewarded = false;
    } finally {
      this.setAdPlaying(false);
      hooks?.onEnd?.();
    }
    return { rewarded, blocked: false };
  }

  public async getShareableUrl(params: Record<string, string>): Promise<string> {
    try {
      if (window.PokiSDK?.shareableURL && this.sdkAvailable) {
        const url = await window.PokiSDK.shareableURL(params);
        if (url) return url;
      }
    } catch {
      // Fallback below
    }
    const url = new URL(window.location.href);
    url.search = '';
    for (const [k, v] of Object.entries(params)) {
      url.searchParams.set(k, v);
    }
    return url.toString();
  }

  public getRoomParam(): string | null {
    try {
      if (window.PokiSDK?.getURLParam) {
        const val = window.PokiSDK.getURLParam('room');
        if (val) return val;
      }
    } catch {
      // Ignore
    }
    try {
      const sp = new URLSearchParams(window.location.search);
      return sp.get('room');
    } catch {
      return null;
    }
  }
}

export const pokiService = new PokiSdkService();
