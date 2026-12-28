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

// Anchored world coordinates for procedural spatial street SFX
const KAYUTANGAN_CROSSWALKS: ReadonlyArray<readonly [number, number, number]> = [
  [-422, 2.5, 326], // South Kayutangan pelican crossing
  [-508, 2.5, 136], // Central Kayutangan Heritage pelican crossing
  [-511, 2.5, -12], // North Kayutangan pelican crossing
];

const KAYUTANGAN_HORN_ANCHORS: ReadonlyArray<readonly [number, number, number]> = [
  [-442, 1.5, 292],
  [-508, 1.5, 132],
  [-512, 1.5, 22],
  [-503, 1.5, -52],
];

const TUGU_TRAFFIC_HORN_ANCHORS: ReadonlyArray<readonly [number, number, number]> = [
  [-62, 1.5, -18], // Jl. Kahuripan -> Tugu North flow
  [8, 1.5, -66], // Northern Jl. Tugu active flow
  [74, 1.5, 16], // Jl. Kertanegara / Jl. Pattimura exit
];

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
 * Hybrid Spatial Web Audio Engine combining:
 * 1) 5 Real ElevenLabs SFX `.mp3` Layers (`public/audio/`):
 *    - `/audio/fireworks-burst.mp3`      (one-shot, Tugu-focused 3-zone spatial attenuation & priority)
 *    - `/audio/traffic-jam-night.mp3`    (seamless loop, boosts over Kayutangan/Stasiun/Jodipan)
 *    - `/audio/crowd-nye-ambience.mp3`   (seamless loop, loudest near Alun-Alun Tugu & Kayutangan)
 *    - `/audio/drone-swoosh-hover.mp3`   (seamless loop, playbackRate 0.85–1.25 & gain driven by speed)
 *    - `/audio/stage-music-ambience.mp3` (seamless loop, spatial lowpass + Zone 1 fireworks ducking)
 * 2) 3 Procedural Web Audio API Spatial Street Layers (Phase 13):
 *    - Dynamic Doppler passing vehicle & tire swooshes near Alun-Alun Tugu & Kayutangan
 *    - Occasional Indonesian motorcycle & car street horns / klakson (4–10s randomized intervals)
 *    - Kayutangan Heritage Zebra Cross pedestrian bell (Pelican Crossing rhythmic chime)
 *
 * Strictly starts muted (OFF) to satisfy browser autoplay policies.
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

  // Shared procedural pink-tinted noise buffer for Doppler vehicle swooshes
  private swooshNoiseBuffer: AudioBuffer | null = null;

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

  // Phase 13 procedural street SFX scheduling timers
  private passbyTimer = 1.6;
  private hornTimer = 4.2;
  private crosswalkTimer = 0.55;
  private crosswalkBeatIndex = 0;

  private muted = true;
  private initialized = false;
  private loadPromise: Promise<void> | null = null;

  // Reusable vectors for zero per-frame allocations
  private readonly camRight = new THREE.Vector3();
  private readonly toSource = new THREE.Vector3();
  private readonly tmpSfxPos = new THREE.Vector3();

  public setCamera(camera: THREE.Camera): void {
    this.cameraRef = camera;
  }

  public isMuted(): boolean {
    return this.muted;
  }

  /**
   * Initializes/resumes the AudioContext on a user gesture, kicks off buffer decoding
   * for all 5 MP3 assets, generates the reusable noise buffer, and starts ambient loops.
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

      // Pre-allocate reusable 2.5s pink-filtered noise buffer for Doppler vehicle swooshes
      this.swooshNoiseBuffer = this.createPinkNoiseBuffer(ctx, 2.5);

      this.initialized = true;
      void this.loadAllBuffers();
    }

    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }

    this.ensureAmbientLoopsRunning();
  }

  private createPinkNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * durationSec);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const out = buffer.getChannelData(0);
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    let b3 = 0;
    let b4 = 0;
    let b5 = 0;
    let b6 = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.969 * b2 + white * 0.153852;
      b3 = 0.8665 * b3 + white * 0.3104856;
      b4 = 0.55 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.016898;
      out[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
      b6 = white * 0.115926;
    }
    return buffer;
  }

  /**
   * Fetches and decodes all 5 ElevenLabs MP3 files via AudioContext.decodeAudioData().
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
   * Dynamic spatial mixing updated every frame across all 5 ElevenLabs MP3 layers
   * plus the 3 procedural Web Audio spatial street SFX layers.
   */
  public update(
    cameraPos: THREE.Vector3,
    droneSpeed: number,
    isFlightActive: boolean,
    delta = 1 / 60
  ): void {
    if (!this.initialized || !this.ctx || this.muted) return;

    const safeDelta = Math.min(0.1, Math.max(0.001, delta));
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
      const plazaDist = Math.min(distStageXZ, distTugu);
      const altitudePenalty = Math.max(0, y - 28) * 1.9;
      const effectiveDist = plazaDist + altitudePenalty;

      const nearFactor = 1.0 - THREE.MathUtils.smoothstep(effectiveDist, 115, 440);
      const targetCutoffHz = 450 * Math.pow(4500 / 450, nearFactor);
      let targetStageGain = THREE.MathUtils.lerp(0.08, 0.5, nearFactor);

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

    // =========================================================================
    // PHASE 13: 3 PROCEDURAL SPATIAL STREET AUDIO LAYERS
    // =========================================================================
    this.updateProceduralStreetLayers(cameraPos, distKayutangan, distTugu, safeDelta);
  }

  private updateProceduralStreetLayers(
    cameraPos: THREE.Vector3,
    distKayutangan: number,
    distTugu: number,
    delta: number
  ): void {
    const lowAltFactor = THREE.MathUtils.clamp(1 - Math.max(0, cameraPos.y - 14) / 72, 0.2, 1.0);

    // Layer A: Doppler Passing Vehicles & Traffic Swoosh (Kayutangan & active Tugu flows)
    const kayuPassProx = THREE.MathUtils.clamp(1 - distKayutangan / 175, 0, 1);
    const tuguPassProx = THREE.MathUtils.clamp(1 - distTugu / 170, 0, 1) * 0.72;
    const passProx = Math.max(kayuPassProx, tuguPassProx) * lowAltFactor;

    this.passbyTimer -= delta;
    if (this.passbyTimer <= 0) {
      if (passProx > 0.16) {
        this.triggerVehiclePassby(passProx, Math.random() < 0.58);
      }
      this.passbyTimer = 2.1 + Math.random() * 2.8;
    }

    // Layer B: Occasional Indonesian Street Horns / Klakson (every 4–10 seconds, never spamming)
    this.hornTimer -= delta;
    if (this.hornTimer <= 0) {
      const useKayutangan = distKayutangan <= distTugu + 35;
      const pool = useKayutangan ? KAYUTANGAN_HORN_ANCHORS : TUGU_TRAFFIC_HORN_ANCHORS;
      const anchor = pool[Math.floor(Math.random() * pool.length)];
      this.tmpSfxPos.set(
        anchor[0] + (Math.random() - 0.5) * 26,
        anchor[1],
        anchor[2] + (Math.random() - 0.5) * 26
      );
      const dist3D = cameraPos.distanceTo(this.tmpSfxPos);
      if (dist3D < 245) {
        const atten = Math.pow(THREE.MathUtils.clamp(1 - dist3D / 245, 0, 1), 1.5) * lowAltFactor;
        const pan = this.cameraRef ? this.computeStereoPan(this.cameraRef, this.tmpSfxPos) : 0;
        if (atten > 0.06) {
          this.triggerIndonesianHorn(pan, atten, Math.random() < 0.58);
        }
      }
      // Strictly natural 4–10s randomized spacing
      this.hornTimer = 4.0 + Math.random() * 6.0;
    }

    // Layer C: Kayutangan Zebra Cross Pedestrian Bell (Pelican Crossing rhythmic metallic chime)
    let nearestDist = Infinity;
    let nearestX = KAYUTANGAN_CROSSWALKS[0][0];
    let nearestY = KAYUTANGAN_CROSSWALKS[0][1];
    let nearestZ = KAYUTANGAN_CROSSWALKS[0][2];
    for (const cw of KAYUTANGAN_CROSSWALKS) {
      const d = Math.hypot(cameraPos.x - cw[0], cameraPos.y - cw[1], cameraPos.z - cw[2]);
      if (d < nearestDist) {
        nearestDist = d;
        nearestX = cw[0];
        nearestY = cw[1];
        nearestZ = cw[2];
      }
    }

    this.crosswalkTimer -= delta;
    if (this.crosswalkTimer <= 0) {
      // Audible clearly along Kayutangan (< 165m), smoothly fading to zero toward Alun-Alun Tugu
      if (nearestDist < 165) {
        const atten = Math.pow(THREE.MathUtils.clamp(1 - nearestDist / 165, 0, 1), 1.65);
        this.tmpSfxPos.set(nearestX, nearestY, nearestZ);
        const pan = this.cameraRef ? this.computeStereoPan(this.cameraRef, this.tmpSfxPos) : 0;
        if (atten > 0.03) {
          this.triggerKayutanganCrosswalkBell(pan, atten, this.crosswalkBeatIndex % 2 === 0);
        }
      }
      this.crosswalkBeatIndex++;
      // Iconic Indonesian pelican crossing rhythm: crisp double-ping cadence (~0.52s / ~0.92s)
      this.crosswalkTimer = this.crosswalkBeatIndex % 2 === 1 ? 0.28 : 0.72;
    }
  }

  /**
   * Procedural Layer 1: Doppler-swept passing car/motorcycle swoosh (bandpass noise + low engine rumble).
   */
  private triggerVehiclePassby(proximity: number, isMotorcycle: boolean): void {
    if (!this.ctx || !this.compressor || !this.swooshNoiseBuffer) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const dur = isMotorcycle ? 1.35 + Math.random() * 0.45 : 1.75 + Math.random() * 0.55;
    const peakTime = now + dur * 0.45;
    const endTime = now + dur;

    // 1. Tire / air swoosh through swept bandpass noise
    const noise = ctx.createBufferSource();
    noise.buffer = this.swooshNoiseBuffer;
    noise.loop = true;

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.setValueAtTime(isMotorcycle ? 1.8 : 1.25, now);
    bp.frequency.setValueAtTime(isMotorcycle ? 540 : 340, now);
    bp.frequency.exponentialRampToValueAtTime(isMotorcycle ? 1120 : 680, peakTime);
    bp.frequency.exponentialRampToValueAtTime(isMotorcycle ? 320 : 210, endTime);

    const swooshGain = ctx.createGain();
    const peakGain = (isMotorcycle ? 0.13 : 0.16) * proximity;
    swooshGain.gain.setValueAtTime(0.0001, now);
    swooshGain.gain.linearRampToValueAtTime(peakGain, peakTime);
    swooshGain.gain.exponentialRampToValueAtTime(0.0001, endTime);

    // 2. Subtle Doppler-shifted engine rumble (sawtooth/triangle -> lowpass)
    const engOsc = ctx.createOscillator();
    engOsc.type = isMotorcycle ? 'sawtooth' : 'triangle';
    const baseHz = isMotorcycle ? 148 + Math.random() * 34 : 82 + Math.random() * 20;
    engOsc.frequency.setValueAtTime(baseHz * 1.14, now);
    engOsc.frequency.exponentialRampToValueAtTime(baseHz * 0.76, endTime);

    const engLp = ctx.createBiquadFilter();
    engLp.type = 'lowpass';
    engLp.frequency.setValueAtTime(isMotorcycle ? 420 : 240, now);

    const engGain = ctx.createGain();
    engGain.gain.setValueAtTime(0.0001, now);
    engGain.gain.linearRampToValueAtTime(peakGain * 0.42, peakTime);
    engGain.gain.exponentialRampToValueAtTime(0.0001, endTime);

    // 3. Stereo pan sweep left->right or right->left
    const panner = ctx.createStereoPanner();
    const dir = Math.random() < 0.5 ? 1 : -1;
    panner.pan.setValueAtTime(-0.68 * dir, now);
    panner.pan.linearRampToValueAtTime(0.68 * dir, endTime);

    noise.connect(bp);
    bp.connect(swooshGain);
    swooshGain.connect(panner);

    engOsc.connect(engLp);
    engLp.connect(engGain);
    engGain.connect(panner);

    panner.connect(this.compressor);

    const offset = Math.random() * 1.0;
    noise.start(now, offset);
    engOsc.start(now);
    noise.stop(endTime + 0.04);
    engOsc.stop(endTime + 0.04);

    engOsc.onended = () => {
      noise.disconnect();
      bp.disconnect();
      swooshGain.disconnect();
      engOsc.disconnect();
      engLp.disconnect();
      engGain.disconnect();
      panner.disconnect();
    };
  }

  /**
   * Procedural Layer 2: Indonesian street klakson — short high-pitched dual-beep motorcycle horn
   * (~480–520Hz) or deeper dual-tone car horn (~380Hz + 475Hz) with subtle urban street reflection.
   */
  private triggerIndonesianHorn(pan: number, attenuation: number, isMotorcycle: boolean): void {
    if (!this.ctx || !this.compressor) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(isMotorcycle ? 1180 : 760, now);
    bp.Q.setValueAtTime(isMotorcycle ? 1.5 : 1.1, now);

    const panner = ctx.createStereoPanner();
    panner.pan.setValueAtTime(THREE.MathUtils.clamp(pan, -0.85, 0.85), now);

    // Subtle urban street echo tap for outdoor depth
    const delay = ctx.createDelay(0.25);
    delay.delayTime.setValueAtTime(0.135, now);
    const echoFilter = ctx.createBiquadFilter();
    echoFilter.type = 'lowpass';
    echoFilter.frequency.setValueAtTime(880, now);
    const echoGain = ctx.createGain();
    echoGain.gain.setValueAtTime(0.26, now);

    const env = ctx.createGain();
    const peak = (isMotorcycle ? 0.14 : 0.17) * attenuation;
    env.gain.setValueAtTime(0.0001, now);

    const oscA = ctx.createOscillator();
    const oscB = ctx.createOscillator();
    let totalDur = 0.42;

    if (isMotorcycle) {
      // Short crisp motorcycle klakson dual-beep (~480–520 Hz)
      const f0 = 480 + Math.random() * 40;
      oscA.type = 'sawtooth';
      oscB.type = 'triangle';
      oscA.frequency.setValueAtTime(f0, now);
      oscB.frequency.setValueAtTime(f0 * 2.01, now);

      // Beep 1 (0.09s) + gap (0.07s) + Beep 2 (0.11s)
      env.gain.linearRampToValueAtTime(peak, now + 0.012);
      env.gain.setValueAtTime(peak, now + 0.085);
      env.gain.linearRampToValueAtTime(0.0001, now + 0.105);
      env.gain.setValueAtTime(0.0001, now + 0.165);
      env.gain.linearRampToValueAtTime(peak * 0.95, now + 0.178);
      env.gain.setValueAtTime(peak * 0.95, now + 0.275);
      env.gain.exponentialRampToValueAtTime(0.0001, now + 0.31);
      totalDur = 0.34;
    } else {
      // Deeper dual-tone Indonesian car horn (~380 Hz + 475 Hz major third)
      const shift = 0.97 + Math.random() * 0.06;
      oscA.type = 'sawtooth';
      oscB.type = 'sawtooth';
      oscA.frequency.setValueAtTime(380 * shift, now);
      oscB.frequency.setValueAtTime(475 * shift, now);

      const hold = 0.24 + Math.random() * 0.18;
      env.gain.linearRampToValueAtTime(peak, now + 0.018);
      env.gain.setValueAtTime(peak * 0.92, now + hold);
      env.gain.exponentialRampToValueAtTime(0.0001, now + hold + 0.06);
      totalDur = hold + 0.09;
    }

    oscA.connect(bp);
    oscB.connect(bp);
    bp.connect(env);
    env.connect(panner);

    // Wet urban reflection path
    env.connect(delay);
    delay.connect(echoFilter);
    echoFilter.connect(echoGain);
    echoGain.connect(panner);

    panner.connect(this.compressor);

    oscA.start(now);
    oscB.start(now);
    oscA.stop(now + totalDur + 0.18);
    oscB.stop(now + totalDur + 0.18);

    oscA.onended = () => {
      oscA.disconnect();
      oscB.disconnect();
      bp.disconnect();
      env.disconnect();
      delay.disconnect();
      echoFilter.disconnect();
      echoGain.disconnect();
      panner.disconnect();
    };
  }

  /**
   * Procedural Layer 3: Kayutangan Heritage Zebra Cross Pelican Crossing metallic bell/chime
   * (clean harmonic ~1280–1500Hz sine + triangle shimmer anchored strictly to Kayutangan crossings).
   */
  private triggerKayutanganCrosswalkBell(
    pan: number,
    attenuation: number,
    isHighPing: boolean
  ): void {
    if (!this.ctx || !this.compressor) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const baseFreq = isHighPing ? 1480 : 1240;

    const oscMain = ctx.createOscillator();
    oscMain.type = 'sine';
    oscMain.frequency.setValueAtTime(baseFreq, now);

    const oscOvertone = ctx.createOscillator();
    oscOvertone.type = 'triangle';
    oscOvertone.frequency.setValueAtTime(baseFreq * 1.995, now);

    const overtoneGain = ctx.createGain();
    overtoneGain.gain.setValueAtTime(0.22, now);

    const env = ctx.createGain();
    const peak = 0.115 * attenuation;
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(peak, now + 0.006);
    env.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);

    const panner = ctx.createStereoPanner();
    panner.pan.setValueAtTime(THREE.MathUtils.clamp(pan, -0.85, 0.85), now);

    oscMain.connect(env);
    oscOvertone.connect(overtoneGain);
    overtoneGain.connect(env);
    env.connect(panner);
    panner.connect(this.compressor);

    oscMain.start(now);
    oscOvertone.start(now);
    oscMain.stop(now + 0.27);
    oscOvertone.stop(now + 0.27);

    oscMain.onended = () => {
      oscMain.disconnect();
      oscOvertone.disconnect();
      overtoneGain.disconnect();
      env.disconnect();
      panner.disconnect();
    };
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

    let activeZone12Count = 0;
    for (const v of this.activeFireworkVoices) {
      if (v.zone === 1 || v.zone === 2) activeZone12Count++;
    }

    if (zone === 3) {
      if (activeZone12Count >= 4 || this.activeFireworkVoices.length >= MAX_CONCURRENT_FIREWORKS) {
        return;
      }
    } else if (this.activeFireworkVoices.length >= MAX_CONCURRENT_FIREWORKS) {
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
      gainValue = THREE.MathUtils.clamp((0.85 + Math.random() * 0.15) * clampedIntensity, 0.85, 1.0);
      playbackRate = 0.88 + Math.random() * 0.26;
      this.stageDuckUntil = Math.max(this.stageDuckUntil, now + STAGE_DUCK_HOLD_SECONDS);
    } else if (zone === 2) {
      gainValue = THREE.MathUtils.clamp((0.2 + Math.random() * 0.15) * clampedIntensity, 0.2, 0.35);
      playbackRate = 0.88 + Math.random() * 0.22;
      lowpassHz = 1150 + Math.random() * 140;
    } else {
      gainValue = THREE.MathUtils.clamp((0.06 + Math.random() * 0.06) * clampedIntensity, 0.06, 0.12);
      playbackRate = 0.84 + Math.random() * 0.16;
      lowpassHz = 560 + Math.random() * 90;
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
