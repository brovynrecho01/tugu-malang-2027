import * as THREE from 'three';
import type { FireworkZone } from '../vfx/FireworksSystem';
import { STAGE_POSITION } from '../world/NewYearStage';

const FADE_DURATION_SECONDS = 0.4;
const MAX_CONCURRENT_FIREWORKS = 6;
const MP3_LOOP_TRIM_SECONDS = 0.08; // Trims MP3 encoder padding for seamless looping
const STAGE_DUCK_FACTOR = 0.7; // ~30% gentle ducking during Zone 1 Tugu fireworks
const STAGE_DUCK_HOLD_SECONDS = 2.6;

const AUDIO_URLS = {
  fireworks: '/audio/fireworks-burst.mp3',
  traffic: '/audio/traffic-jam-night.mp3',
  crowd: '/audio/crowd-nye-ambience.mp3',
  drone: '/audio/drone-swoosh-hover.mp3',
  stage: '/audio/stage-music-ambience.mp3',
} as const;

type AudioTrackKey = keyof typeof AUDIO_URLS;

interface ActiveFireworkVoice {
  zone: FireworkZone;
  source: AudioBufferSourceNode;
  gain: GainNode;
  panner: StereoPannerNode;
  filter: BiquadFilterNode | null;
  startedAt: number;
}

/**
 * Helper computing shortest 2D distance from point (px, pz) to segment (ax, az)-(bx, bz).
 */
function distToSegment2D(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number
): number {
  const vx = bx - ax;
  const vz = bz - az;
  const lenSq = vx * vx + vz * vz;
  if (lenSq < 1e-6) return Math.hypot(px - ax, pz - az);
  const t = THREE.MathUtils.clamp(((px - ax) * vx + (pz - az) * vz) / lenSq, 0, 1);
  return Math.hypot(px - (ax + vx * t), pz - (az + vz * t));
}

/**
 * Spatial Web Audio Engine backed by ElevenLabs SFX MP3 assets in `public/audio/`:
 * - `/audio/fireworks-burst.mp3`   (one-shot, Tugu-focused 3-zone spatial attenuation & priority)
 * - `/audio/traffic-jam-night.mp3` (seamless loop, boosts over Kayutangan/Stasiun/Jodipan, dips over sterile Tugu)
 * - `/audio/crowd-nye-ambience.mp3`(seamless loop, loudest near Alun-Alun Tugu & Kayutangan, dips at altitude)
 * - `/audio/drone-swoosh-hover.mp3`(seamless loop, playbackRate 0.85–1.25 & gain driven by live drone speed)
 *
 * Strictly starts muted (OFF) to satisfy browser autoplay policies. Clicking the HUD audio toggle
 * unlocks AudioContext, decodes the buffers gracefully, starts all 3 ambient loops, and ramps
 * master gain smoothly (0 -> 1 over 0.4s).
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private cameraRef: THREE.Camera | null = null;

  // Decoded AudioBuffers (null if still loading or missing)
  private readonly buffers: Record<AudioTrackKey, AudioBuffer | null> = {
    fireworks: null,
    traffic: null,
    crowd: null,
    drone: null,
    stage: null,
  };

  // Seamless looping ambient channels
  private crowdGain: GainNode | null = null;
  private crowdSource: AudioBufferSourceNode | null = null;

  private trafficGain: GainNode | null = null;
  private trafficSource: AudioBufferSourceNode | null = null;

  private droneGain: GainNode | null = null;
  private droneSource: AudioBufferSourceNode | null = null;

  // Grand NYE Concert Stage music loop (spatial lowpass + gain + Zone 1 fireworks ducking)
  private stageFilter: BiquadFilterNode | null = null;
  private stageGain: GainNode | null = null;
  private stageSource: AudioBufferSourceNode | null = null;
  private stageDuckUntil = 0;

  // Active firework voices with Zone 1 > Zone 2 > Zone 3 priority management
  private readonly activeFireworkVoices: ActiveFireworkVoice[] = [];

  private muted = true;
  private initialized = false;
  private loadPromise: Promise<void> | null = null;

  // Reusable vectors for zero per-frame allocations
  private readonly camRight = new THREE.Vector3();
  private readonly toSource = new THREE.Vector3();

  public setCamera(camera: THREE.Camera): void {
    this.cameraRef = camera;
  }

  public isMuted(): boolean {
    return this.muted;
  }

  /**
   * Initializes/resumes the AudioContext on a user gesture, kicks off buffer decoding
   * for all 4 MP3 assets, and starts looping channels as soon as their buffers are ready.
   */
  public unlock(): void {
    if (!this.initialized) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) {
        console.warn('[AudioEngine] Web Audio API is not supported in this browser.');
        return;
      }

      const ctx = new AudioCtx();
      this.ctx = ctx;

      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -10;
      compressor.knee.value = 18;
      compressor.ratio.value = 5.5;
      compressor.attack.value = 0.005;
      compressor.release.value = 0.16;
      this.compressor = compressor;

      const masterGain = ctx.createGain();
      masterGain.gain.setValueAtTime(0.0, ctx.currentTime);
      this.masterGain = masterGain;

      compressor.connect(masterGain);
      masterGain.connect(ctx.destination);

      // Dedicated per-channel mix gain nodes
      this.crowdGain = ctx.createGain();
      this.crowdGain.gain.setValueAtTime(0.32, ctx.currentTime);
      this.crowdGain.connect(compressor);

      this.trafficGain = ctx.createGain();
      this.trafficGain.gain.setValueAtTime(0.28, ctx.currentTime);
      this.trafficGain.connect(compressor);

      this.droneGain = ctx.createGain();
      this.droneGain.gain.setValueAtTime(0.22, ctx.currentTime);
      this.droneGain.connect(compressor);

      // Grand Stage music chain: stageSource -> lowpass BiquadFilterNode -> stageGain -> compressor
      this.stageFilter = ctx.createBiquadFilter();
      this.stageFilter.type = 'lowpass';
      this.stageFilter.frequency.setValueAtTime(600, ctx.currentTime);
      this.stageFilter.Q.setValueAtTime(0.7, ctx.currentTime);

      this.stageGain = ctx.createGain();
      this.stageGain.gain.setValueAtTime(0.1, ctx.currentTime);

      this.stageFilter.connect(this.stageGain);
      this.stageGain.connect(compressor);

      this.initialized = true;
      void this.loadAllBuffers();
    }

    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }

    this.ensureAmbientLoopsRunning();
  }

  /**
   * Fetches and decodes all 4 ElevenLabs MP3 files via AudioContext.decodeAudioData().
   * Missing or corrupt files log a warning cleanly without crashing the app.
   */
  private loadAllBuffers(): Promise<void> {
    if (this.loadPromise) return this.loadPromise;
    const ctx = this.ctx;
    if (!ctx) return Promise.resolve();

    const entries = Object.entries(AUDIO_URLS) as Array<[AudioTrackKey, string]>;
    this.loadPromise = Promise.all(
      entries.map(async ([key, url]) => {
        try {
          const response = await fetch(url);
          if (!response.ok) {
            console.warn(
              `[AudioEngine] Missing audio file "${url}" (HTTP ${response.status}). Skipping track "${key}".`
            );
            return;
          }
          const arrayBuffer = await response.arrayBuffer();
          const decoded = await ctx.decodeAudioData(arrayBuffer);
          this.buffers[key] = decoded;

          if (!this.muted && key !== 'fireworks') {
            this.ensureAmbientLoopsRunning();
          }
        } catch (err) {
          console.warn(`[AudioEngine] Failed to load or decode "${url}":`, err);
        }
      })
    ).then(() => undefined);

    return this.loadPromise;
  }

  private createSeamlessLoop(
    buffer: AudioBuffer,
    destination: AudioNode
  ): AudioBufferSourceNode | null {
    if (!this.ctx) return null;
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;

    if (buffer.duration > MP3_LOOP_TRIM_SECONDS * 3) {
      src.loopStart = MP3_LOOP_TRIM_SECONDS;
      src.loopEnd = buffer.duration - MP3_LOOP_TRIM_SECONDS;
    }

    src.connect(destination);
    src.start(this.ctx.currentTime, src.loopStart);
    return src;
  }

  private ensureAmbientLoopsRunning(): void {
    if (!this.ctx || !this.initialized) return;

    if (!this.crowdSource && this.buffers.crowd && this.crowdGain) {
      this.crowdSource = this.createSeamlessLoop(this.buffers.crowd, this.crowdGain);
    }
    if (!this.trafficSource && this.buffers.traffic && this.trafficGain) {
      this.trafficSource = this.createSeamlessLoop(this.buffers.traffic, this.trafficGain);
    }
    if (!this.droneSource && this.buffers.drone && this.droneGain) {
      this.droneSource = this.createSeamlessLoop(this.buffers.drone, this.droneGain);
    }
    if (!this.stageSource && this.buffers.stage && this.stageFilter) {
      this.stageSource = this.createSeamlessLoop(this.buffers.stage, this.stageFilter);
    }
  }

  /**
   * Toggles master audio ON/OFF with a smooth 0.4s linear ramp (zero clicks/pops).
   * Returns the new `isMuted` state.
   */
  public toggleMute(): boolean {
    this.unlock();
    this.muted = !this.muted;

    if (!this.muted) {
      this.ensureAmbientLoopsRunning();
    }

    if (this.ctx && this.masterGain) {
      const now = this.ctx.currentTime;
      const gainParam = this.masterGain.gain;
      gainParam.cancelScheduledValues(now);
      gainParam.setValueAtTime(gainParam.value, now);
      gainParam.linearRampToValueAtTime(this.muted ? 0.0 : 1.0, now + FADE_DURATION_SECONDS);
    }

    return this.muted;
  }

  /**
   * Computes horizontal stereo pan [-0.85, +0.85] for a 3D world position relative to the camera.
   */
  public computeStereoPan(camera: THREE.Camera, worldPos: THREE.Vector3): number {
    this.camRight.set(1, 0, 0).applyQuaternion(camera.quaternion).normalize();
    this.toSource.subVectors(worldPos, camera.position);
    const dist = this.toSource.length();
    if (dist < 0.001) return 0;
    this.toSource.divideScalar(dist);
    return THREE.MathUtils.clamp(this.toSource.dot(this.camRight) * 1.15, -0.85, 0.85);
  }

  /**
   * Dynamic spatial mixing updated every animation frame:
   * - Crowd ambience: loudest near Alun-Alun Tugu & Kayutangan; dips subtly at high altitude
   * - Traffic jam: boosts low over Kayutangan, Stasiun Kota Baru & Jodipan; fades to distant bed at sterile Tugu
   * - Drone swoosh/hover: modulates playbackRate (0.85–1.25) & gain from real-time drone movement speed
   */
  public update(cameraPos: THREE.Vector3, droneSpeed: number, isFlightActive: boolean): void {
    if (!this.initialized || !this.ctx || this.muted) return;

    const now = this.ctx.currentTime;
    const x = cameraPos.x;
    const y = Math.max(0, cameraPos.y);
    const z = cameraPos.z;

    // 1. Distances to key Malang audio zones (XZ plane)
    const distTugu = Math.hypot(x, z);
    const distKayuSouth = distToSegment2D(x, z, -394, 364, -508, 134);
    const distKayuNorth = distToSegment2D(x, z, -508, 134, -499, -67);
    const distKayutangan = Math.min(distKayuSouth, distKayuNorth);
    const distStasiun = Math.hypot(x - 332.8, z - 60.5);
    const distJodipan = distToSegment2D(x, z, 256, 504, 468, 368);

    // 2. Crowd Ambience (`crowd-nye-ambience.mp3`)
    if (this.crowdGain) {
      const tuguProx = THREE.MathUtils.clamp(1 - distTugu / 330, 0, 1);
      const kayuProx = THREE.MathUtils.clamp(1 - distKayutangan / 290, 0, 1);
      const crowdProx = Math.max(tuguProx, kayuProx * 0.92);
      const altitudeDip = THREE.MathUtils.clamp(1 - Math.max(0, y - 18) / 145, 0.36, 1.0);
      const targetCrowdGain = (0.14 + 0.56 * crowdProx) * altitudeDip;
      this.crowdGain.gain.setTargetAtTime(targetCrowdGain, now, 0.14);
    }

    // 3. Night Traffic Jam (`traffic-jam-night.mp3`)
    if (this.trafficGain) {
      const jamProxKayu = THREE.MathUtils.clamp(1 - distKayutangan / 230, 0, 1);
      const jamProxStasiun = THREE.MathUtils.clamp(1 - distStasiun / 210, 0, 1);
      const jamProxJodipan = THREE.MathUtils.clamp(1 - distJodipan / 230, 0, 1);
      const maxJamProx = Math.max(jamProxKayu, jamProxStasiun, jamProxJodipan);

      const lowAltBoost = THREE.MathUtils.clamp(1 - Math.max(0, y - 14) / 70, 0.28, 1.0);
      const sterileTuguFactor = THREE.MathUtils.smoothstep(distTugu, 65, 190);
      const distantBed = 0.08 + 0.05 * sterileTuguFactor;
      const activeJamBoost = maxJamProx * lowAltBoost * (0.35 + 0.65 * sterileTuguFactor) * 0.56;
      const targetTrafficGain = THREE.MathUtils.clamp(distantBed + activeJamBoost, 0.07, 0.68);
      this.trafficGain.gain.setTargetAtTime(targetTrafficGain, now, 0.16);
    }

    // 4. Dramatic Drone Movement (`drone-swoosh-hover.mp3`)
    if (this.droneGain && this.droneSource) {
      const speedNorm = THREE.MathUtils.clamp(droneSpeed / 56.0, 0, 1);

      const targetRate = isFlightActive
        ? THREE.MathUtils.clamp(0.92 + speedNorm * 0.33, 0.85, 1.25)
        : THREE.MathUtils.clamp(0.85 + speedNorm * 0.2, 0.85, 1.25);

      const targetDroneGain = isFlightActive
        ? 0.22 + speedNorm * 0.34
        : 0.075 + speedNorm * 0.16;

      this.droneSource.playbackRate.setTargetAtTime(targetRate, now, 0.12);
      this.droneGain.gain.setTargetAtTime(targetDroneGain, now, 0.14);
    }

    // 5. Grand NYE Concert Stage Music (`stage-music-ambience.mp3`) anchored at Balai Kota stage
    if (this.stageGain && this.stageFilter) {
      const distStageXZ = Math.hypot(x - STAGE_POSITION.x, z - STAGE_POSITION.z);
      // Treat Alun-Alun Tugu & Balai Kota acoustic plaza (< 120m) as the prime outdoor concert zone
      const plazaDist = Math.min(distStageXZ, distTugu);
      const altitudePenalty = Math.max(0, y - 28) * 1.9;
      const effectiveDist = plazaDist + altitudePenalty;

      // 1.0 when inside < 120m Tugu/Balai Kota bowl -> smoothly attenuates to 0.0 far away (Kayutangan/Jodipan/High)
      const nearFactor = 1.0 - THREE.MathUtils.smoothstep(effectiveDist, 115, 440);

      // Lowpass sweep: ~4500 Hz clear outdoor concert near Tugu/Balai Kota -> ~450 Hz warm distant bass thump
      const targetCutoffHz = 450 * Math.pow(4500 / 450, nearFactor);
      // Base gain: 0.45–0.55 near Tugu/Balai Kota -> 0.05–0.15 far away
      let targetStageGain = THREE.MathUtils.lerp(0.08, 0.5, nearFactor);

      // Gentle ~30% ducking whenever Zone 1 (Alun-Alun Tugu) fireworks erupt
      let hasActiveZone1 = now < this.stageDuckUntil;
      if (!hasActiveZone1) {
        for (const v of this.activeFireworkVoices) {
          if (v.zone === 1) {
            hasActiveZone1 = true;
            break;
          }
        }
      }
      if (hasActiveZone1) {
        targetStageGain *= STAGE_DUCK_FACTOR;
      }

      const gainTimeConstant = hasActiveZone1 ? 0.09 : 0.35;
      this.stageFilter.frequency.setTargetAtTime(targetCutoffHz, now, 0.16);
      this.stageGain.gain.setTargetAtTime(targetStageGain, now, gainTimeConstant);
    }
  }

  private removeAndCleanupVoice(voice: ActiveFireworkVoice): void {
    const idx = this.activeFireworkVoices.indexOf(voice);
    if (idx !== -1) {
      this.activeFireworkVoices.splice(idx, 1);
    }
    try {
      voice.source.disconnect();
      voice.gain.disconnect();
      voice.panner.disconnect();
      voice.filter?.disconnect();
    } catch {
      // Ignore already-disconnected nodes
    }
  }

  private evictLowestPriorityVoice(minZoneToEvict: FireworkZone, now: number): boolean {
    let victimIdx = -1;
    let worstZone: FireworkZone = 1;
    let oldestStart = Infinity;

    for (let i = 0; i < this.activeFireworkVoices.length; i++) {
      const v = this.activeFireworkVoices[i];
      if (v.zone < minZoneToEvict) continue;
      if (v.zone > worstZone || (v.zone === worstZone && v.startedAt < oldestStart)) {
        worstZone = v.zone;
        oldestStart = v.startedAt;
        victimIdx = i;
      }
    }

    if (victimIdx === -1) return false;

    const victim = this.activeFireworkVoices[victimIdx];
    this.activeFireworkVoices.splice(victimIdx, 1);
    victim.source.onended = null;
    try {
      // Soft 35ms micro-fade out to avoid clicks when preempting a distant voice
      victim.gain.gain.cancelScheduledValues(now);
      victim.gain.gain.setValueAtTime(victim.gain.gain.value, now);
      victim.gain.gain.linearRampToValueAtTime(0.0001, now + 0.035);
      victim.source.stop(now + 0.04);
    } catch {
      // Ignore already-stopped source
    }
    return true;
  }

  /**
   * Tugu-Focused Spatial Firework Explosion Audio (`fireworks-burst.mp3`):
   * - Zone 1 (Alun-Alun Tugu): Full punchy volume (0.85–1.0), crisp full-band stereo, TOP voice priority.
   * - Zone 2 (Mid-City): Heavily attenuated (0.20–0.35) + ~1200 Hz lowpass for realistic distance.
   * - Zone 3 (Distant Horizon): Ultra-subtle rumble (0.06–0.12) + ~600 Hz lowpass; skipped if 4+ Zone 1/2
   *   voices are already active so distant bursts NEVER steal voices or drown out Alun-Alun Tugu.
   */
  public playFireworkExplosion(
    worldPos: THREE.Vector3,
    zone: FireworkZone = 1,
    intensity = 1.0
  ): void {
    if (!this.initialized || !this.ctx || !this.compressor || this.muted) return;
    if (!this.buffers.fireworks) return;

    const ctx = this.ctx;
    const now = ctx.currentTime;

    // Count active near/mid-range voices so Zone 3 never crowds out Tugu audio
    let activeZone12Count = 0;
    for (const v of this.activeFireworkVoices) {
      if (v.zone === 1 || v.zone === 2) activeZone12Count++;
    }

    if (zone === 3) {
      if (activeZone12Count >= 4 || this.activeFireworkVoices.length >= MAX_CONCURRENT_FIREWORKS) {
        return;
      }
    } else if (this.activeFireworkVoices.length >= MAX_CONCURRENT_FIREWORKS) {
      // Zone 1 preempts Zone 3 or Zone 2; Zone 2 only preempts Zone 3
      const minVictimZone: FireworkZone = zone === 1 ? 2 : 3;
      if (!this.evictLowestPriorityVoice(minVictimZone, now)) {
        return;
      }
    }

    const src = ctx.createBufferSource();
    src.buffer = this.buffers.fireworks;
    src.loop = false;

    const pan = this.cameraRef ? this.computeStereoPan(this.cameraRef, worldPos) : 0;
    const clampedIntensity = THREE.MathUtils.clamp(intensity, 0.85, 1.15);

    let gainValue: number;
    let playbackRate: number;
    let lowpassHz: number | null = null;

    if (zone === 1) {
      // Zone 1 — Hero Alun-Alun Tugu centerpiece: full punchy gain 0.85–1.0, full spectrum
      gainValue = THREE.MathUtils.clamp((0.85 + Math.random() * 0.15) * clampedIntensity, 0.85, 1.0);
      playbackRate = 0.88 + Math.random() * 0.26; // 0.88 – 1.14
      // Trigger gentle ~30% stage music ducking so Tugu fireworks stay punchy and clear
      this.stageDuckUntil = Math.max(this.stageDuckUntil, now + STAGE_DUCK_HOLD_SECONDS);
    } else if (zone === 2) {
      // Zone 2 — Mid-City (Kayutangan, Stasiun, Jodipan): attenuated 0.20–0.35 + ~1200 Hz lowpass
      gainValue = THREE.MathUtils.clamp((0.2 + Math.random() * 0.15) * clampedIntensity, 0.2, 0.35);
      playbackRate = 0.88 + Math.random() * 0.22;
      lowpassHz = 1150 + Math.random() * 140; // ~1200 Hz
    } else {
      // Zone 3 — Distant Horizon: ultra-subtle rumble 0.06–0.12 + ~600 Hz lowpass
      gainValue = THREE.MathUtils.clamp((0.06 + Math.random() * 0.06) * clampedIntensity, 0.06, 0.12);
      playbackRate = 0.84 + Math.random() * 0.16; // Slightly deeper distant boom
      lowpassHz = 560 + Math.random() * 90; // ~600 Hz
    }

    src.playbackRate.setValueAtTime(playbackRate, now);

    const voiceGain = ctx.createGain();
    voiceGain.gain.setValueAtTime(gainValue, now);

    const panner = ctx.createStereoPanner();
    const panScale = zone === 1 ? 1.0 : zone === 2 ? 0.85 : 0.65;
    panner.pan.setValueAtTime(THREE.MathUtils.clamp(pan * panScale, -0.85, 0.85), now);

    let filter: BiquadFilterNode | null = null;
    if (lowpassHz !== null) {
      filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(lowpassHz, now);
      filter.Q.setValueAtTime(0.65, now);

      src.connect(filter);
      filter.connect(voiceGain);
    } else {
      src.connect(voiceGain);
    }

    voiceGain.connect(panner);
    panner.connect(this.compressor);

    const voice: ActiveFireworkVoice = {
      zone,
      source: src,
      gain: voiceGain,
      panner,
      filter,
      startedAt: now,
    };
    this.activeFireworkVoices.push(voice);

    src.onended = () => {
      this.removeAndCleanupVoice(voice);
    };

    src.start(now);
  }

  public dispose(): void {
    for (const v of [...this.activeFireworkVoices]) {
      try {
        v.source.stop();
      } catch {
        // Ignore
      }
      this.removeAndCleanupVoice(v);
    }

    for (const src of [this.crowdSource, this.trafficSource, this.droneSource, this.stageSource]) {
      if (src) {
        try {
          src.stop();
          src.disconnect();
        } catch {
          // Ignore already-stopped source
        }
      }
    }
    this.crowdSource = null;
    this.trafficSource = null;
    this.droneSource = null;
    this.stageSource = null;

    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
    this.initialized = false;
  }
}
