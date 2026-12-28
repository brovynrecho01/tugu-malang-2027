export type TimeMode = 'live' | 'preview';

export interface TimeState {
  elapsed: number;
  delta: number;
  mode: TimeMode;
  remainingMs: number;
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  centiseconds: number;
  isMidnight: boolean;
  /** True strictly during the 20-minute NYE fireworks show window (00:00:00 – 00:19:59 WIB) */
  isFireworksWindowActive: boolean;
  formattedCountdown: string;
  wibClockText: string;
  /** Simulated hour of day in [0, 24) for sky/lighting systems */
  hourOfDay: number;
}

type MidnightCallback = () => void;
type FireworksEndCallback = () => void;
type ResetCallback = () => void;

// Locked strictly to New Year's Eve 2027 midnight in WIB (Asia/Jakarta, UTC+7)
const TARGET_WIB_TIMESTAMP_MS = Date.parse('2027-01-01T00:00:00+07:00');
// Strict 20-minute automatic fireworks show window (00:00:00 -> 00:20:00 WIB = 1,200,000 ms)
const FIREWORKS_WINDOW_DURATION_MS = 20 * 60 * 1000;
const FIREWORKS_END_WIB_TIMESTAMP_MS = Date.parse('2027-01-01T00:20:00+07:00');
const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
const PREVIEW_DURATION_MS = 10_000;

declare global {
  interface Window {
    triggerPreviewMode?: () => void;
    resetToLive?: () => void;
  }
}

function pad2(n: number): string {
  return String(Math.floor(Math.max(0, n))).padStart(2, '0');
}

function formatWibClock(utcMs: number): string {
  // Shift UTC timestamp by exact +07:00 and read UTC components so timezone never skews output
  const wibDate = new Date(utcMs + WIB_OFFSET_MS);
  const hh = pad2(wibDate.getUTCHours());
  const mm = pad2(wibDate.getUTCMinutes());
  const ss = pad2(wibDate.getUTCSeconds());
  return `${hh}:${mm}:${ss} WIB`;
}

export class TimeEngine {
  private lastTimestamp = 0;
  private elapsed = 0;

  private mode: TimeMode = 'live';
  private previewStartWallMs = 0;
  private midnightFired = false;
  private fireworksEndFired = false;

  private readonly midnightListeners = new Set<MidnightCallback>();
  private readonly fireworksEndListeners = new Set<FireworksEndCallback>();
  private readonly resetListeners = new Set<ResetCallback>();

  constructor() {
    window.triggerPreviewMode = () => this.triggerPreviewMode();
    window.resetToLive = () => this.resetToLive();
  }

  /**
   * Register callback invoked when entering the active 20-minute NYE fireworks window
   * (either crossing 00:00:00 WIB live/preview, or opening the page during 00:00:00–00:19:59 WIB).
   */
  public onMidnightReached(callback: MidnightCallback): () => void {
    this.midnightListeners.add(callback);
    return () => {
      this.midnightListeners.delete(callback);
    };
  }

  /**
   * Register callback invoked at 00:20:00 WIB to gracefully stop spawning new rockets
   * while letting existing particles fade out naturally and keeping the New Year greeting visible.
   */
  public onFireworksEnd(callback: FireworksEndCallback): () => void {
    this.fireworksEndListeners.add(callback);
    return () => {
      this.fireworksEndListeners.delete(callback);
    };
  }

  /**
   * Register callback invoked whenever preview mode restarts or resets to live before midnight.
   */
  public onReset(callback: ResetCallback): () => void {
    this.resetListeners.add(callback);
    return () => {
      this.resetListeners.delete(callback);
    };
  }

  /**
   * Overrides the live clock with a 10-second countdown (T-10s -> 00:00:00).
   */
  public triggerPreviewMode(): void {
    this.mode = 'preview';
    this.previewStartWallMs = performance.now();
    this.midnightFired = false;
    this.fireworksEndFired = false;
    for (const cb of this.resetListeners) {
      cb();
    }
  }

  /**
   * Restores the engine to real-time Asia/Jakarta (WIB) countdown toward 2027-01-01 00:00:00+07:00
   * and enforces the 20-minute fireworks show schedule (00:00:00 – 00:20:00 WIB).
   */
  public resetToLive(): void {
    this.mode = 'live';
    const nowMs = Date.now();
    const inShowWindow =
      nowMs >= TARGET_WIB_TIMESTAMP_MS && nowMs < FIREWORKS_END_WIB_TIMESTAMP_MS;

    if (nowMs < TARGET_WIB_TIMESTAMP_MS) {
      this.midnightFired = false;
      this.fireworksEndFired = false;
      for (const cb of this.resetListeners) {
        cb();
      }
    } else if (inShowWindow) {
      this.fireworksEndFired = false;
      if (!this.midnightFired) {
        this.midnightFired = true;
        for (const cb of this.midnightListeners) {
          cb();
        }
      }
    } else {
      // Past 00:20:00 WIB: keep New Year greeting on HUD, stop spawning automatic fireworks
      this.midnightFired = true;
      this.fireworksEndFired = true;
      for (const cb of this.fireworksEndListeners) {
        cb();
      }
    }
  }

  public getMode(): TimeMode {
    return this.mode;
  }

  public tick(timestampMs: number): TimeState {
    if (this.lastTimestamp === 0) {
      this.lastTimestamp = timestampMs;
    }

    const delta = Math.min(Math.max(0, (timestampMs - this.lastTimestamp) / 1000), 0.1);
    this.lastTimestamp = timestampMs;
    this.elapsed += delta;

    let currentSimulatedUtcMs: number;
    let rawRemainingMs: number;

    if (this.mode === 'preview') {
      const previewElapsedMs = performance.now() - this.previewStartWallMs;
      rawRemainingMs = PREVIEW_DURATION_MS - previewElapsedMs;
      currentSimulatedUtcMs = TARGET_WIB_TIMESTAMP_MS - rawRemainingMs;
    } else {
      currentSimulatedUtcMs = Date.now();
      rawRemainingMs = TARGET_WIB_TIMESTAMP_MS - currentSimulatedUtcMs;
    }

    const isMidnight = rawRemainingMs <= 0;
    const elapsedSinceMidnightMs = Math.max(0, currentSimulatedUtcMs - TARGET_WIB_TIMESTAMP_MS);
    const isFireworksWindowActive =
      isMidnight &&
      elapsedSinceMidnightMs < FIREWORKS_WINDOW_DURATION_MS &&
      currentSimulatedUtcMs < FIREWORKS_END_WIB_TIMESTAMP_MS;
    const remainingMs = Math.max(0, rawRemainingMs);

    if (isFireworksWindowActive && !this.midnightFired) {
      this.midnightFired = true;
      this.fireworksEndFired = false;
      for (const cb of this.midnightListeners) {
        cb();
      }
    } else if (isMidnight && !isFireworksWindowActive && !this.fireworksEndFired) {
      // Gracefully stop spawning new rockets at 00:20:00 WIB (or if loaded after 00:20:00 WIB)
      this.midnightFired = true;
      this.fireworksEndFired = true;
      for (const cb of this.fireworksEndListeners) {
        cb();
      }
    }

    const totalSeconds = Math.floor(remainingMs / 1000);
    const days = Math.floor(totalSeconds / 86400);
    const hours = Math.floor((totalSeconds % 86400) / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    const centiseconds = Math.floor((remainingMs % 1000) / 10);

    const formattedCountdown =
      days > 0
        ? `${pad2(days)}d ${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}`
        : `${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}`;

    const wibDate = new Date(currentSimulatedUtcMs + WIB_OFFSET_MS);
    const hourOfDay =
      wibDate.getUTCHours() +
      wibDate.getUTCMinutes() / 60 +
      wibDate.getUTCSeconds() / 3600;

    return {
      elapsed: this.elapsed,
      delta,
      mode: this.mode,
      remainingMs,
      days,
      hours,
      minutes,
      seconds,
      centiseconds,
      isMidnight,
      isFireworksWindowActive,
      formattedCountdown,
      wibClockText: formatWibClock(currentSimulatedUtcMs),
      hourOfDay,
    };
  }

  public dispose(): void {
    if (window.triggerPreviewMode) delete window.triggerPreviewMode;
    if (window.resetToLive) delete window.resetToLive;
    this.midnightListeners.clear();
    this.fireworksEndListeners.clear();
    this.resetListeners.clear();
  }
}
