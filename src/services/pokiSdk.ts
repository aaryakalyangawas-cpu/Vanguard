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

const COMMERCIAL_COOLDOWN_MS = 90_000;
const POKI_SCRIPT_URL = 'https://game-cdn.poki.com/scripts/v2/poki-sdk.js';

function isPokiDomain(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return (
    host === 'poki.com' ||
    host.endsWith('.poki.com') ||
    host.endsWith('.poki-gdn.com') ||
    host.endsWith('.poki.io') ||
    host.endsWith('.poki-user-content.com')
  );
}

function isPokiEnvironment(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.PokiSDK) return true;
  try {
    if (isPokiDomain(window.location.hostname)) return true;
    const sp = new URLSearchParams(window.location.search);
    if (sp.get('poki') === '1') return true;
    if (document.referrer) {
      const refHost = new URL(document.referrer).hostname;
      if (isPokiDomain(refHost)) return true;
    }
  } catch {
    // Ignore malformed referrer/URL
  }
  return false;
}

function loadPokiSdkScript(): Promise<boolean> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve(false);
  }
  if (window.PokiSDK) return Promise.resolve(true);

  return new Promise((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${POKI_SCRIPT_URL}"]`);
    if (existing) {
      existing.addEventListener('load', () => resolve(Boolean(window.PokiSDK)), { once: true });
      existing.addEventListener('error', () => resolve(false), { once: true });
      window.setTimeout(() => resolve(Boolean(window.PokiSDK)), 2500);
      return;
    }
    const script = document.createElement('script');
    script.src = POKI_SCRIPT_URL;
    script.async = true;
    script.onload = () => resolve(Boolean(window.PokiSDK));
    script.onerror = () => resolve(false);
    document.head.appendChild(script);
  });
}

class PokiSdkService {
  private initialized = false;
  private initPromise: Promise<boolean> | null = null;
  private sdkAvailable = false;
  private loadingFinishedSent = false;
  private gameplayActive = false;
  private adPlaying = false;
  private lastCommercialBreakAt = 0;
  private adListeners = new Set<(playing: boolean) => void>();

  public isAvailable(): boolean {
    return typeof window !== 'undefined' && Boolean(window.PokiSDK) && this.sdkAvailable;
  }

  public isAdPlaying(): boolean {
    return this.adPlaying;
  }

  public getCommercialCooldownRemaining(): number {
    if (!this.lastCommercialBreakAt) return 0;
    return Math.max(0, Math.ceil((COMMERCIAL_COOLDOWN_MS - (Date.now() - this.lastCommercialBreakAt)) / 1000));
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
      if (typeof window === 'undefined' || !isPokiEnvironment()) {
        this.initialized = true;
        this.sdkAvailable = false;
        return false;
      }

      const loaded = await loadPokiSdkScript();
      if (!loaded || !window.PokiSDK) {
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
  }): Promise<boolean> {
    await this.init();
    const wasGameplay = this.gameplayActive;
    if (wasGameplay) {
      this.setGameplayActive(false);
    }

    if (!window.PokiSDK || !this.sdkAvailable) {
      return false;
    }

    const now = Date.now();
    if (this.lastCommercialBreakAt > 0 && now - this.lastCommercialBreakAt < COMMERCIAL_COOLDOWN_MS) {
      return false;
    }

    this.setAdPlaying(true);
    hooks?.onStart?.();
    let shown = false;
    try {
      await window.PokiSDK.commercialBreak(() => {
        // Poki callback invoked right before ad renders
      });
      this.lastCommercialBreakAt = Date.now();
      shown = true;
    } catch {
      // Adblock or skipped; proceed cleanly
    } finally {
      this.setAdPlaying(false);
      hooks?.onEnd?.();
    }
    return shown;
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
