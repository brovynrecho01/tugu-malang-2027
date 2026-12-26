import type { CameraMode } from '../camera/DroneController';
import type { GraphicStageMeta } from '../core/SceneManager';
import type { TimeState } from '../core/TimeEngine';

export interface HudCallbacks {
  onTogglePreview: () => void;
  onTestFireworks: () => void;
  onToggleCamera: () => void;
  onToggleAudio: () => void;
  onReplayFlight: () => void;
  onCycleStage: (step: number) => void;
}

export interface HudTelemetry {
  altitudeMeters: number;
  cameraMode: CameraMode;
  isFlyingIntro: boolean;
  flightProgress: number;
  sector: string;
}

function pad2(n: number): string {
  return String(Math.floor(Math.max(0, n))).padStart(2, '0');
}

/**
 * Seamless Immersive Box-Free Editorial HUD (Phase 11):
 * - Zero boxes, zero cards, zero enclosing borders — pure floating typographic telemetry
 *   over subtle feathered top & bottom sky-edge vignettes for effortless readability.
 * - Includes procedural Web Audio toggle ([ 🔇 AUDIO: OFF ] / [ 🔊 AUDIO: ON ]) with #FF4D00 active state.
 * - 3-column responsive footer guarantees zero overlap against OSM attribution on all viewports.
 */
export class HudController {
  private readonly root: HTMLElement;
  private readonly debugEnabled: boolean;

  private sectorEl: HTMLSpanElement | null = null;
  private altEl: HTMLSpanElement | null = null;
  private flightTagEl: HTMLSpanElement | null = null;
  private countdownLabelEl: HTMLSpanElement | null = null;
  private countdownTimerEl: HTMLDivElement | null = null;
  private previewBtnEl: HTMLButtonElement | null = null;
  private camBtnEl: HTMLButtonElement | null = null;
  private audioBtnEl: HTMLButtonElement | null = null;
  private debugStageBtnEl: HTMLButtonElement | null = null;

  private currentSector = 'KAYUTANGAN HERITAGE STREET';

  constructor(root: HTMLElement, callbacks: HudCallbacks, debugEnabled = false) {
    this.root = root;
    this.debugEnabled = debugEnabled;
    this.mount(callbacks);
  }

  /**
   * Returns the active sector label matching the sequential 20s drone flight:
   * - 0.00 - 0.45: KAYUTANGAN HERITAGE STREET
   * - 0.45 - 0.75: MENUJU BALAI KOTA MALANG
   * - 0.75 - 1.00: ALUN-ALUN TUGU MALANG
   */
  public getCurrentSector(flightProgress?: number): string {
    if (typeof flightProgress === 'number') {
      if (flightProgress < 0.45) return 'KAYUTANGAN HERITAGE STREET';
      if (flightProgress < 0.75) return 'MENUJU BALAI KOTA MALANG';
      return 'ALUN-ALUN TUGU MALANG';
    }
    return this.currentSector;
  }

  private mount(callbacks: HudCallbacks): void {
    const debugPillHtml = this.debugEnabled
      ? `
        <button
          type="button"
          data-btn-debug-stage
          title="Debug Graphic Stage (Click next, Shift+Click prev, or [ / ] keys)"
          class="font-mono-tech pointer-events-auto cursor-pointer px-1.5 py-1 text-[10px] font-medium uppercase tracking-[0.14em] text-[#FF4D00] drop-shadow-[0_1px_6px_rgba(0,0,0,0.95)] transition-opacity hover:opacity-80"
        >
          [ DBG STAGE: 12/12 ]
        </button>
      `
      : '';

    this.root.innerHTML = `
      <div class="font-editorial relative flex h-full w-full flex-col justify-between">
        <!-- SUBTLE FEATHERED TOP VIGNETTE (ZERO BOXES) -->
        <div class="pointer-events-none absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-[#050811]/75 via-[#050811]/25 to-transparent"></div>
        <!-- SUBTLE FEATHERED BOTTOM VIGNETTE (ZERO BOXES) -->
        <div class="pointer-events-none absolute inset-x-0 bottom-0 h-28 bg-gradient-to-t from-[#050811]/80 via-[#050811]/30 to-transparent"></div>

        <!-- TOP PERIMETER TELEMETRY (SEAMLESS FLOATING TYPOGRAPHY) -->
        <div class="relative z-10 flex flex-col items-stretch justify-between gap-2 px-4 pt-4 sm:flex-row sm:items-start sm:px-6 sm:pt-5">
          <!-- TOP-LEFT: LIVE DRONE FEED -->
          <div class="pointer-events-auto drop-shadow-[0_1px_8px_rgba(0,0,0,0.95)]">
            <div class="flex items-center gap-2">
              <span class="animate-tactical-blink inline-block h-2 w-2 shrink-0 bg-[#FF4D00]"></span>
              <span class="text-[10px] font-semibold uppercase tracking-[0.22em] text-[#F4F4F0] sm:text-[11px]">
                LIVE DRONE FEED // KOTA MALANG
              </span>
            </div>
            <div class="font-mono-tech mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] tracking-[0.06em] text-[#F4F4F0]/75 sm:text-[11px]">
              <span data-hud-sector class="font-medium text-[#F4F4F0]">KAYUTANGAN HERITAGE STREET</span>
              <span class="text-[#F4F4F0]/35">/</span>
              <span class="text-[#F4F4F0]/65">-7.9771° S, 112.6340° E</span>
              <span class="text-[#F4F4F0]/35">/</span>
              <span data-hud-alt class="text-[#F4F4F0]/90">ALT: 14.5M</span>
              <span data-hud-flight-tag class="font-semibold text-[#FF4D00]">TOUR</span>
            </div>
          </div>

          <!-- TOP-RIGHT: WIB 2027 COUNTDOWN -->
          <div class="pointer-events-auto text-left drop-shadow-[0_1px_8px_rgba(0,0,0,0.95)] sm:text-right">
            <div class="flex items-center justify-between gap-3 sm:justify-end">
              <span data-countdown-label class="text-[10px] font-semibold uppercase tracking-[0.22em] text-[#F4F4F0]/75 sm:text-[11px]">
                COUNTDOWN 2027 // WIB (UTC+7)
              </span>
            </div>
            <div
              data-countdown-timer
              class="font-mono-tech mt-0.5 text-lg font-bold tracking-[0.1em] text-[#F4F4F0] sm:text-xl md:text-2xl"
            >
              00D : 00H : 00M : 00S
            </div>
          </div>
        </div>

        <!-- BOTTOM PERIMETER ROW (SEAMLESS BOX-FREE COMMAND BAR + ZERO OVERLAP OSM CREDIT) -->
        <div class="relative z-10 flex flex-col items-center gap-2 px-4 pb-4 sm:px-6 sm:pb-5 lg:grid lg:grid-cols-[1fr_auto_1fr] lg:items-end lg:gap-4">
          <!-- BOTTOM-LEFT: OSM ATTRIBUTION -->
          <div class="order-2 self-start lg:order-1 lg:justify-self-start">
            <p class="font-mono-tech pointer-events-auto text-[9px] uppercase tracking-[0.14em] text-[#F4F4F0]/50 drop-shadow-[0_1px_4px_rgba(0,0,0,0.95)] sm:text-[10px]">
              MAP DATA © OPENSTREETMAP CONTRIBUTORS
            </p>
          </div>

          <!-- BOTTOM-CENTER: SEAMLESS FLOATING EDITORIAL COMMAND STRIP -->
          <div class="order-1 flex w-full justify-center lg:order-2 lg:w-auto">
            <div class="pointer-events-auto flex flex-wrap items-center justify-center gap-x-3 gap-y-1.5 drop-shadow-[0_1px_8px_rgba(0,0,0,0.95)] sm:gap-x-4">
              <button
                type="button"
                data-btn-preview
                class="font-mono-tech cursor-pointer py-1 text-[10px] font-medium uppercase tracking-[0.12em] text-[#F4F4F0]/90 transition-colors hover:text-[#FF4D00] sm:text-[11px]"
              >
                [ ▶ PREVIEW 00:00 ]
              </button>
              <span class="hidden text-[#F4F4F0]/25 sm:inline">·</span>
              <button
                type="button"
                data-btn-fireworks
                class="font-mono-tech cursor-pointer py-1 text-[10px] font-medium uppercase tracking-[0.12em] text-[#F4F4F0]/90 transition-colors hover:text-[#FF4D00] sm:text-[11px]"
              >
                [ 🎆 TEST FIREWORKS ]
              </button>
              <span class="hidden text-[#F4F4F0]/25 sm:inline">·</span>
              <button
                type="button"
                data-btn-cam
                class="font-mono-tech cursor-pointer py-1 text-[10px] font-medium uppercase tracking-[0.12em] text-[#F4F4F0]/90 transition-colors hover:text-white sm:text-[11px]"
              >
                [ CAM: DRONE ]
              </button>
              <span class="hidden text-[#F4F4F0]/25 sm:inline">·</span>
              <button
                type="button"
                data-btn-audio
                class="font-mono-tech cursor-pointer py-1 text-[10px] font-medium uppercase tracking-[0.12em] text-[#F4F4F0]/80 transition-colors hover:text-[#FF4D00] sm:text-[11px]"
              >
                [ 🔇 AUDIO: OFF ]
              </button>
              <span class="hidden text-[#F4F4F0]/25 sm:inline">·</span>
              <button
                type="button"
                data-btn-replay
                class="font-mono-tech cursor-pointer py-1 text-[10px] font-medium uppercase tracking-[0.12em] text-[#F4F4F0]/90 transition-colors hover:text-white sm:text-[11px]"
              >
                [ REPLAY FLIGHT ]
              </button>
            </div>
          </div>

          <!-- BOTTOM-RIGHT: OPTIONAL DEVELOPER DEBUG STAGE (?debug=1 ONLY) -->
          <div class="order-3 flex justify-end self-end lg:justify-self-end">
            ${debugPillHtml}
          </div>
        </div>
      </div>
    `;

    this.sectorEl = this.root.querySelector('[data-hud-sector]');
    this.altEl = this.root.querySelector('[data-hud-alt]');
    this.flightTagEl = this.root.querySelector('[data-hud-flight-tag]');
    this.countdownLabelEl = this.root.querySelector('[data-countdown-label]');
    this.countdownTimerEl = this.root.querySelector('[data-countdown-timer]');
    this.previewBtnEl = this.root.querySelector('[data-btn-preview]');
    this.camBtnEl = this.root.querySelector('[data-btn-cam]');
    this.audioBtnEl = this.root.querySelector('[data-btn-audio]');
    this.debugStageBtnEl = this.root.querySelector('[data-btn-debug-stage]');

    this.previewBtnEl?.addEventListener('click', () => callbacks.onTogglePreview());
    this.root
      .querySelector('[data-btn-fireworks]')
      ?.addEventListener('click', () => callbacks.onTestFireworks());
    this.camBtnEl?.addEventListener('click', () => callbacks.onToggleCamera());
    this.audioBtnEl?.addEventListener('click', () => callbacks.onToggleAudio());
    this.root
      .querySelector('[data-btn-replay]')
      ?.addEventListener('click', () => callbacks.onReplayFlight());
    this.debugStageBtnEl?.addEventListener('click', (event) => {
      callbacks.onCycleStage(event.shiftKey ? -1 : 1);
    });
  }

  public setStage(stage: number, meta: GraphicStageMeta): void {
    if (this.debugStageBtnEl) {
      this.debugStageBtnEl.textContent = `[ DBG STAGE: ${pad2(stage)}/12 · ${meta.name} ]`;
      this.debugStageBtnEl.title = `Stage ${stage}/12 — ${meta.name}: ${meta.description}`;
    }
  }

  public setCameraMode(mode: CameraMode): void {
    if (this.camBtnEl) {
      this.camBtnEl.textContent = `[ CAM: ${mode} ]`;
    }
  }

  public setAudioMuted(muted: boolean): void {
    if (!this.audioBtnEl) return;
    if (muted) {
      this.audioBtnEl.textContent = '[ 🔇 AUDIO: OFF ]';
      this.audioBtnEl.classList.remove('text-[#FF4D00]', 'font-semibold');
      this.audioBtnEl.classList.add('text-[#F4F4F0]/80');
    } else {
      this.audioBtnEl.textContent = '[ 🔊 AUDIO: ON ]';
      this.audioBtnEl.classList.remove('text-[#F4F4F0]/80');
      this.audioBtnEl.classList.add('text-[#FF4D00]', 'font-semibold');
    }
  }

  public update(time: TimeState, telemetry: HudTelemetry): void {
    const resolvedSector = telemetry.isFlyingIntro
      ? this.getCurrentSector(telemetry.flightProgress)
      : telemetry.sector;

    if (resolvedSector !== this.currentSector) {
      this.currentSector = resolvedSector;
      if (this.sectorEl) {
        this.sectorEl.textContent = resolvedSector;
      }
    }

    if (this.altEl) {
      this.altEl.textContent = `ALT: ${telemetry.altitudeMeters.toFixed(1)}M`;
    }
    if (this.flightTagEl) {
      if (telemetry.cameraMode === 'ORBIT') {
        this.flightTagEl.textContent = 'ORBIT';
        this.flightTagEl.className = 'text-[#F4F4F0]/60';
      } else if (telemetry.isFlyingIntro) {
        this.flightTagEl.textContent = 'TOUR';
        this.flightTagEl.className = 'font-semibold text-[#FF4D00]';
      } else {
        this.flightTagEl.textContent = 'HOVER';
        this.flightTagEl.className = 'text-[#F4F4F0]/60';
      }
    }

    const isFinalTen = !time.isMidnight && time.remainingMs <= 10_000;

    if (this.countdownLabelEl) {
      this.countdownLabelEl.textContent =
        time.mode === 'preview'
          ? 'COUNTDOWN 2027 // PREVIEW SIM (WIB)'
          : 'COUNTDOWN 2027 // WIB (UTC+7)';
    }

    if (this.countdownTimerEl) {
      if (time.isMidnight) {
        this.countdownTimerEl.textContent = 'SELAMAT TAHUN BARU 2027';
        this.countdownTimerEl.className =
          'font-mono-tech mt-0.5 text-base font-bold tracking-[0.14em] text-[#FF4D00] sm:text-lg md:text-xl';
      } else {
        const d = pad2(time.days);
        const h = pad2(time.hours);
        const m = pad2(time.minutes);
        const s = pad2(time.seconds);
        this.countdownTimerEl.textContent = `${d}D : ${h}H : ${m}M : ${s}S`;
        this.countdownTimerEl.className = isFinalTen
          ? 'font-mono-tech mt-0.5 text-lg font-bold tracking-[0.1em] text-[#FF4D00] sm:text-xl md:text-2xl'
          : 'font-mono-tech mt-0.5 text-lg font-bold tracking-[0.1em] text-[#F4F4F0] sm:text-xl md:text-2xl';
      }
    }

    if (this.previewBtnEl) {
      if (time.mode === 'preview') {
        this.previewBtnEl.textContent = '[ ↺ LIVE WIB ]';
        this.previewBtnEl.classList.add('text-[#FF4D00]', 'font-semibold');
        this.previewBtnEl.classList.remove('text-[#F4F4F0]/90');
      } else {
        this.previewBtnEl.textContent = '[ ▶ PREVIEW 00:00 ]';
        this.previewBtnEl.classList.add('text-[#F4F4F0]/90');
        this.previewBtnEl.classList.remove('text-[#FF4D00]', 'font-semibold');
      }
    }
  }
}
