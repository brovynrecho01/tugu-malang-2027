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
  formattedCountdown: string;
  wibClockText: string;
  /** Simulated hour of day in [0, 24) for sky/lighting systems */
  hourOfDay: number;
}

type MidnightCallback = () => void;
type ResetCallback = () => void;

// Locked strictly to New Year's Eve 2027 midnight in WIB (Asia/Jakarta, UTC+7)
const TARGET_WIB_TIMESTAMP_MS = Date.parse('2027-01-01T00:00:00+07:00');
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

  private readonly midnightListeners = new Set<MidnightCallback>();
  private readonly resetListeners = new Set<ResetCallback>();

  constructor() {
    window.triggerPreviewMode = () => this.triggerPreviewMode();
    window.resetToLive = () => this.resetToLive();
  }

  /**
   * Register callback invoked once at the exact moment the countdown hits 00:00:00.
   */
  public onMidnightReached(callback: MidnightCallback): () => void {
    this.midnightListeners.add(callback);
    return () => {
      this.midnightListeners.delete(callback);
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
    for (const cb of this.resetListeners) {
      cb();
    }
  }

  /**
   * Restores the engine to real-time Asia/Jakarta (WIB) countdown toward 2027-01-01 00:00:00+07:00.
   */
  public resetToLive(): void {
    this.mode = 'live';
    const remaining = TARGET_WIB_TIMESTAMP_MS - Date.now();
    if (remaining > 0) {
      this.midnightFired = false;
      for (const cb of this.resetListeners) {
        cb();
      }
    } else if (!this.midnightFired) {
      this.midnightFired = true;
      for (const cb of this.midnightListeners) {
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
    const remainingMs = Math.max(0, rawRemainingMs);

    if (isMidnight && !this.midnightFired) {
      this.midnightFired = true;
      for (const cb of this.midnightListeners) {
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
      formattedCountdown,
      wibClockText: formatWibClock(currentSimulatedUtcMs),
      hourOfDay,
    };
  }

  public dispose(): void {
    if (window.triggerPreviewMode) delete window.triggerPreviewMode;
    if (window.resetToLive) delete window.resetToLive;
    this.midnightListeners.clear();
    this.resetListeners.clear();
  }
}
