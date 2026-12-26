import * as THREE from 'three';

export type FireworkZone = 1 | 2 | 3;

const MAX_PARTICLES = 7600;
const MAX_ROCKETS = 48;
const FLASH_LIGHT_COUNT = 2;

const FIREWORK_PALETTE = [
  new THREE.Color(0xffcf4d), // Gold
  new THREE.Color(0x2ce8ff), // Cyan
  new THREE.Color(0xff2e5b), // Crimson
  new THREE.Color(0x28f59d), // Emerald
  new THREE.Color(0xffffff), // Pure White
  new THREE.Color(0xff8c38), // Festive Amber
  new THREE.Color(0xc084fc), // Violet Spark
] as const;

type ShellPattern = 'chrysanthemum' | 'willow' | 'ring';

interface ParticleSlot {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  r: number;
  g: number;
  b: number;
  size: number;
  age: number;
  life: number;
  gravity: number;
  drag: number;
  sparklePhase: number;
  sparkleFreq: number;
  isTrail: boolean;
}

interface RocketSlot {
  active: boolean;
  zone: FireworkZone;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  targetY: number;
  trailTimer: number;
  primaryColor: THREE.Color;
  secondaryColor: THREE.Color;
  pattern: ShellPattern;
}

interface FlashLightSlot {
  light: THREE.PointLight;
  intensity: number;
  decayRate: number;
}

/**
 * Multi-Zone Citywide Object-Pooled Fireworks VFX System (Graphic Term 10):
 * Single shared THREE.Points draw call (fog: false) spanning 3 simultaneous concentric zones:
 * - Zone 1 — Hero Zone (Alun-Alun Tugu & Balai Kota, r = 30m–110m, y = 45m–85m):
 *            Largest high-particle bursts + 2 pooled dynamic PointLight flashes.
 * - Zone 2 — Mid-City Zone (Kayutangan, Stasiun Kota Baru, Jodipan, r = 150m–420m, y = 55m–105m):
 *            Medium-scale neighborhood bursts lighting up the mid-ground city.
 * - Zone 3 — Distant City Skyline (360° Malang Horizon, r = 480m–1,050m, y = 75m–150m):
 *            Crisp distant bursts scattered 360° across the horizon (fog-exempt).
 */
export class FireworksSystem {
  public readonly group = new THREE.Group();

  private readonly particles: ParticleSlot[] = [];
  private readonly rockets: RocketSlot[] = [];
  private readonly flashLights: FlashLightSlot[] = [];

  private particleCursor = 0;
  private flashCursor = 0;

  private readonly positions: Float32Array;
  private readonly colors: Float32Array;
  private readonly alphas: Float32Array;
  private readonly sizes: Float32Array;

  private readonly posAttr: THREE.BufferAttribute;
  private readonly colAttr: THREE.BufferAttribute;
  private readonly alphaAttr: THREE.BufferAttribute;
  private readonly sizeAttr: THREE.BufferAttribute;

  private readonly points: THREE.Points;
  private readonly shaderMat: THREE.ShaderMaterial;

  private celebrating = false;
  private zone1Cooldown = 0;
  private zone2Cooldown = 0;
  private zone3Cooldown = 0;
  private stageEnabled = true;

  private readonly launchCallbacks = new Set<(pos: THREE.Vector3, zone: FireworkZone) => void>();
  private readonly explosionCallbacks = new Set<
    (pos: THREE.Vector3, zone: FireworkZone, intensity: number) => void
  >();
  private readonly eventPos = new THREE.Vector3();

  // Curated Zone 2 neighborhood anchors (Kayutangan, Stasiun Kota Baru, Jodipan, Klojen, Rampal)
  private readonly midCityAnchors: ReadonlyArray<[number, number]> = [
    [-380, 145], // Kayutangan Heritage central
    [-340, -60], // Kayutangan North / Kahuripan
    [-290, 260], // Kayutangan South / Alun-Alun Merdeka
    [320, 65], // Stasiun Malang Kota Baru
    [285, 315], // Kampung Warna-Warni Jodipan / Brantas
    [220, -180], // Rampal / Jl. Pattimura North-East
    [-160, -240], // Klojen North-West
    [45, 290], // South Balai Kota / Kidul Dalem
    [-210, 190], // Kauman / West-South
    [360, -110], // East Kota Baru
  ];

  constructor() {
    this.group.name = 'FireworksSystem';

    // 1. Pre-allocate fixed particle object pool (zero runtime geometry allocations)
    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.particles.push({
        active: false,
        x: 0,
        y: -9999,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        r: 1,
        g: 1,
        b: 1,
        size: 0,
        age: 0,
        life: 1,
        gravity: 7,
        drag: 1.5,
        sparklePhase: 0,
        sparkleFreq: 18,
        isTrail: false,
      });
    }

    // 2. Pre-allocate fixed rocket object pool
    for (let i = 0; i < MAX_ROCKETS; i++) {
      this.rockets.push({
        active: false,
        zone: 1,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        targetY: 65,
        trailTimer: 0,
        primaryColor: new THREE.Color(0xffcf4d),
        secondaryColor: new THREE.Color(0xffffff),
        pattern: 'chrysanthemum',
      });
    }

    // 3. Pre-allocate typed GPU buffers
    this.positions = new Float32Array(MAX_PARTICLES * 3);
    this.colors = new Float32Array(MAX_PARTICLES * 3);
    this.alphas = new Float32Array(MAX_PARTICLES);
    this.sizes = new Float32Array(MAX_PARTICLES);

    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.positions[i * 3 + 1] = -9999;
    }

    this.posAttr = new THREE.BufferAttribute(this.positions, 3);
    this.posAttr.setUsage(THREE.DynamicDrawUsage);
    this.colAttr = new THREE.BufferAttribute(this.colors, 3);
    this.colAttr.setUsage(THREE.DynamicDrawUsage);
    this.alphaAttr = new THREE.BufferAttribute(this.alphas, 1);
    this.alphaAttr.setUsage(THREE.DynamicDrawUsage);
    this.sizeAttr = new THREE.BufferAttribute(this.sizes, 1);
    this.sizeAttr.setUsage(THREE.DynamicDrawUsage);

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', this.posAttr);
    geometry.setAttribute('aColor', this.colAttr);
    geometry.setAttribute('aAlpha', this.alphaAttr);
    geometry.setAttribute('aSize', this.sizeAttr);
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 80, 0), 1300);

    // 4. Custom GLSL radial HDR glow shader (fog: false so distant 1,050m horizon bursts stay vivid)
    this.shaderMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      fog: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        attribute vec3 aColor;
        attribute float aAlpha;
        attribute float aSize;
        varying vec3 vColor;
        varying float vAlpha;

        void main() {
          vColor = aColor;
          vAlpha = aAlpha;
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          float dist = max(1.0, -mvPosition.z);
          gl_PointSize = clamp(aSize * (360.0 / dist), 2.2, 44.0);
          gl_Position = projectionMatrix * mvPosition;
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vColor;
        varying float vAlpha;

        void main() {
          if (vAlpha <= 0.005) discard;
          vec2 uv = gl_PointCoord - vec2(0.5);
          float d2 = clamp(dot(uv, uv) * 4.0, 0.0, 1.0);
          if (d2 >= 0.999) discard;

          // Hot white-tinted pinpoint center + saturated color corona (NaN-safe pow & HDR clamp)
          float core = exp(-d2 * 8.5);
          float halo = pow(max(1.0 - d2, 0.0001), 2.2) * 0.72;
          vec3 hdrColor = clamp(vColor * (halo * 1.45 + core * 2.4) + vec3(core * 1.15), 0.0, 10.0);
          float alpha = clamp(vAlpha * (halo + core), 0.0, 1.0);
          gl_FragColor = vec4(hdrColor, alpha);
        }
      `,
    });

    this.points = new THREE.Points(geometry, this.shaderMat);
    this.points.name = 'FireworksParticlePool';
    this.points.frustumCulled = false;
    this.group.add(this.points);

    // 5. Pool 2 dynamic PointLights dedicated to Hero Zone 1 explosions around Alun-Alun Tugu
    for (let i = 0; i < FLASH_LIGHT_COUNT; i++) {
      const light = new THREE.PointLight(0xffcf4d, 0, 280, 1.35);
      light.position.set(0, 70, 0);
      this.group.add(light);
      this.flashLights.push({
        light,
        intensity: 0,
        decayRate: 4.4,
      });
    }
  }

  public isCelebrating(): boolean {
    return this.celebrating;
  }

  public onRocketLaunch(cb: (pos: THREE.Vector3, zone: FireworkZone) => void): () => void {
    this.launchCallbacks.add(cb);
    return () => this.launchCallbacks.delete(cb);
  }

  public onExplosion(
    cb: (pos: THREE.Vector3, zone: FireworkZone, intensity: number) => void
  ): () => void {
    this.explosionCallbacks.add(cb);
    return () => this.explosionCallbacks.delete(cb);
  }

  /**
   * Synchronized 3-zone citywide opening salvo across Alun-Alun Tugu (Zone 1),
   * Kayutangan / Stasiun Kota Baru / Jodipan (Zone 2), and 360° Malang Horizon (Zone 3).
   * Used by [ TEST FIREWORKS ], [ PREVIEW 00:00 ], and real-time 2027-01-01T00:00:00+07:00.
   */
  public launchCelebratoryBurst(): void {
    // Zone 1 — Hero Salvo around Alun-Alun Tugu & Balai Kota (r = 30m–110m, y = 45m–85m)
    const heroShells: Array<[number, number, number]> = [
      [-14, 78, 36],
      [-58, 62, 18],
      [62, 66, 22],
      [-42, 72, 82],
      [48, 56, 76],
    ];
    for (const [ox, targetY, oz] of heroShells) {
      this.launchInZone(1, new THREE.Vector3(ox, 1.5, oz), targetY);
    }

    // Zone 2 — Simultaneous Mid-City Salvo (Kayutangan, Stasiun Kota Baru, Jodipan, N/S)
    const midShells: Array<[number, number, number]> = [
      [-350, 86, 130], // Kayutangan Heritage
      [325, 82, 60], // Stasiun Malang Kota Baru
      [270, 94, 310], // Jodipan / Brantas
      [-185, 76, 260], // South-West Mid-City
      [180, 90, -210], // North-East Mid-City
      [-230, 80, -180], // North-West Mid-City
    ];
    for (const [ox, targetY, oz] of midShells) {
      this.launchInZone(2, new THREE.Vector3(ox, 1.5, oz), targetY);
    }

    // Zone 3 — Simultaneous 360° Distant Malang Horizon Salvo (r = 540m–980m, y = 85m–142m)
    const horizonCount = 8;
    for (let i = 0; i < horizonCount; i++) {
      const angle = (i / horizonCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.28;
      const radius = 560 + Math.random() * 420;
      const targetY = 85 + Math.random() * 58;
      this.launchInZone(
        3,
        new THREE.Vector3(Math.cos(angle) * radius, 2.0, Math.sin(angle) * radius),
        targetY
      );
    }
  }

  /**
   * Begins continuous citywide New Year 2027 fireworks show with an immediate 3-zone salvo.
   */
  public startCelebration(): void {
    this.celebrating = true;
    this.zone1Cooldown = 0.85;
    this.zone2Cooldown = 0.6;
    this.zone3Cooldown = 0.4;
    this.launchCelebratoryBurst();
  }

  /**
   * Halts automatic midnight launches (e.g. when resetting back to pre-midnight Live WIB).
   */
  public stopCelebration(): void {
    this.celebrating = false;
    this.zone1Cooldown = 0;
    this.zone2Cooldown = 0;
    this.zone3Cooldown = 0;
  }

  /**
   * Launches a single pooled firework rocket in the specified concentric city zone.
   */
  public launchInZone(
    zone: FireworkZone = 1,
    origin?: THREE.Vector3,
    forcedTargetY?: number
  ): void {
    const rocket = this.acquireRocket();
    if (!rocket) return;

    let startX = 0;
    let startY = 1.5;
    let startZ = 0;
    let targetY = 65;

    if (origin) {
      startX = origin.x;
      startY = origin.y;
      startZ = origin.z;
    } else if (zone === 1) {
      // Zone 1: Alun-Alun Tugu & Balai Kota (radius 30m – 110m)
      const angle = Math.random() * Math.PI * 2;
      const radius = 30 + Math.random() * 80;
      startX = Math.cos(angle) * radius;
      startZ = Math.sin(angle) * radius;
    } else if (zone === 2) {
      // Zone 2: Mid-City (Kayutangan, Stasiun Kota Baru, Jodipan, radius 150m – 420m)
      if (Math.random() < 0.65) {
        const anchor = this.midCityAnchors[Math.floor(Math.random() * this.midCityAnchors.length)];
        startX = anchor[0] + (Math.random() - 0.5) * 90;
        startZ = anchor[1] + (Math.random() - 0.5) * 90;
      } else {
        const angle = Math.random() * Math.PI * 2;
        const radius = 150 + Math.random() * 270;
        startX = Math.cos(angle) * radius;
        startZ = Math.sin(angle) * radius;
      }
    } else {
      // Zone 3: Distant 360° Malang Horizon (radius 480m – 1,050m)
      const angle = Math.random() * Math.PI * 2;
      const radius = 480 + Math.random() * 570;
      startX = Math.cos(angle) * radius;
      startZ = Math.sin(angle) * radius;
      startY = 2.0;
    }

    if (forcedTargetY !== undefined) {
      targetY = forcedTargetY;
    } else if (zone === 1) {
      targetY = 45 + Math.random() * 40; // 45m – 85m
    } else if (zone === 2) {
      targetY = 55 + Math.random() * 50; // 55m – 105m
    } else {
      targetY = 75 + Math.random() * 75; // 75m – 150m
    }

    // Compute ascent velocity so all zones climb crisply without lagging behind midnight
    const rocketGravity = zone === 3 ? 28 : zone === 2 ? 22 : 18;
    const vy =
      Math.sqrt(2 * rocketGravity * Math.max(20, targetY - startY)) *
      (1.03 + Math.random() * 0.05);

    const primary = FIREWORK_PALETTE[Math.floor(Math.random() * FIREWORK_PALETTE.length)];
    const secondary = FIREWORK_PALETTE[Math.floor(Math.random() * FIREWORK_PALETTE.length)];
    const patternRoll = Math.random();
    const pattern: ShellPattern =
      patternRoll < 0.52 ? 'chrysanthemum' : patternRoll < 0.8 ? 'willow' : 'ring';

    const driftSpread = zone === 1 ? 6.0 : zone === 2 ? 8.5 : 11.0;

    rocket.active = true;
    rocket.zone = zone;
    rocket.x = startX;
    rocket.y = startY;
    rocket.z = startZ;
    rocket.vx = (Math.random() - 0.5) * driftSpread;
    rocket.vy = vy;
    rocket.vz = (Math.random() - 0.5) * driftSpread;
    rocket.targetY = targetY;
    rocket.trailTimer = 0;
    rocket.primaryColor.copy(primary);
    rocket.secondaryColor.copy(secondary);
    rocket.pattern = pattern;

    if (this.stageEnabled && this.launchCallbacks.size > 0) {
      this.eventPos.set(startX, startY, startZ);
      for (const cb of this.launchCallbacks) cb(this.eventPos, zone);
    }
  }

  /**
   * Backward-compatible launch helper defaulting to Hero Zone 1.
   */
  public launch(origin?: THREE.Vector3, forcedTargetY?: number): void {
    this.launchInZone(1, origin, forcedTargetY);
  }

  private acquireRocket(): RocketSlot | null {
    for (let i = 0; i < MAX_ROCKETS; i++) {
      if (!this.rockets[i].active) return this.rockets[i];
    }
    return null;
  }

  private acquireParticle(): ParticleSlot {
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const idx = (this.particleCursor + i) % MAX_PARTICLES;
      if (!this.particles[idx].active) {
        this.particleCursor = (idx + 1) % MAX_PARTICLES;
        return this.particles[idx];
      }
    }
    // Ring-buffer overwrite oldest particle if pool is saturated
    const slot = this.particles[this.particleCursor];
    this.particleCursor = (this.particleCursor + 1) % MAX_PARTICLES;
    return slot;
  }

  private spawnTrailParticle(rocket: RocketSlot): void {
    const p = this.acquireParticle();
    p.active = true;
    p.x = rocket.x + (Math.random() - 0.5) * 0.45;
    p.y = rocket.y;
    p.z = rocket.z + (Math.random() - 0.5) * 0.45;
    p.vx = rocket.vx * 0.12 + (Math.random() - 0.5) * 2.2;
    p.vy = -2.0 - Math.random() * 2.5;
    p.vz = rocket.vz * 0.12 + (Math.random() - 0.5) * 2.2;

    p.r = 1.0;
    p.g = 0.78 + Math.random() * 0.16;
    p.b = 0.35 + Math.random() * 0.15;
    p.size = rocket.zone === 3 ? 6.0 : rocket.zone === 2 ? 4.4 : 3.2 + Math.random() * 1.8;
    p.age = 0;
    p.life = rocket.zone === 3 ? 0.2 : 0.28 + Math.random() * 0.22;
    p.gravity = 5.5;
    p.drag = 2.4;
    p.sparklePhase = Math.random() * Math.PI * 2;
    p.sparkleFreq = 26;
    p.isTrail = true;
  }

  private detonateRocket(rocket: RocketSlot): void {
    rocket.active = false;

    const zone = rocket.zone;
    const isWillow = rocket.pattern === 'willow';
    const isRing = rocket.pattern === 'ring';

    // Scale particle counts, burst velocity, and point size cleanly per concentric zone
    let burstCount: number;
    let baseSpeed: number;
    let sizeMin: number;
    let sizeRange: number;
    let brightness: number;

    if (zone === 1) {
      // Hero Zone (Alun-Alun Tugu & Balai Kota): largest, richest, brightest bursts
      burstCount = isWillow ? 165 : 148;
      baseSpeed = isWillow ? 24 + Math.random() * 7 : 27 + Math.random() * 11;
      sizeMin = isWillow ? 5.0 : 4.5;
      sizeRange = 2.6;
      brightness = 1.1;
    } else if (zone === 2) {
      // Mid-City Zone (Kayutangan, Stasiun Kota Baru, Jodipan): medium neighborhood bursts
      burstCount = isWillow ? 96 : 86;
      baseSpeed = isWillow ? 26 + Math.random() * 8 : 30 + Math.random() * 11;
      sizeMin = 6.2;
      sizeRange = 2.8;
      brightness = 0.96;
    } else {
      // Distant Skyline Zone (480m–1,050m): crisp, vivid horizon blooms (fog: false)
      burstCount = isWillow ? 54 : 46;
      baseSpeed = isWillow ? 34 + Math.random() * 10 : 40 + Math.random() * 14;
      sizeMin = 9.2;
      sizeRange = 4.0;
      brightness = 0.92;
    }

    const ringCount = zone === 1 ? 64 : zone === 2 ? 40 : 24;

    for (let i = 0; i < burstCount; i++) {
      const p = this.acquireParticle();
      p.active = true;
      p.x = rocket.x;
      p.y = rocket.y;
      p.z = rocket.z;

      let dx = 0;
      let dy = 0;
      let dz = 0;
      let speed = baseSpeed;
      let useSecondary = false;

      if (isRing && i < ringCount) {
        const theta = (i / ringCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.06;
        dx = Math.cos(theta);
        dy = (Math.random() - 0.5) * 0.12;
        dz = Math.sin(theta);
        speed = baseSpeed * (1.05 + Math.random() * 0.12);
      } else {
        const u = Math.random() * 2 - 1;
        const theta = Math.random() * Math.PI * 2;
        const rad = Math.sqrt(Math.max(0, 1 - u * u));
        dx = rad * Math.cos(theta);
        dy = u;
        dz = rad * Math.sin(theta);

        if (i > burstCount * 0.68) {
          useSecondary = true;
          speed = baseSpeed * (0.48 + Math.random() * 0.24);
        } else {
          speed = baseSpeed * (0.82 + Math.random() * 0.28);
        }
      }

      p.vx = dx * speed + rocket.vx * 0.18;
      p.vy = dy * speed;
      p.vz = dz * speed + rocket.vz * 0.18;

      const col = isWillow
        ? FIREWORK_PALETTE[0]
        : useSecondary
          ? rocket.secondaryColor
          : rocket.primaryColor;

      p.r = Math.min(1.25, (col.r + (Math.random() - 0.5) * 0.12) * brightness);
      p.g = Math.min(1.25, (col.g + (Math.random() - 0.5) * 0.12) * brightness);
      p.b = Math.min(1.25, (col.b + (Math.random() - 0.5) * 0.12) * brightness);

      p.size = sizeMin + Math.random() * sizeRange;
      p.age = 0;
      p.life = isWillow
        ? 2.0 + Math.random() * 0.9
        : zone === 3
          ? 1.55 + Math.random() * 0.75
          : 1.45 + Math.random() * 0.75;
      p.gravity = isWillow ? 5.2 : 8.0;
      p.drag = isWillow ? 1.55 : 1.85;
      p.sparklePhase = Math.random() * Math.PI * 2;
      p.sparkleFreq = 18 + Math.random() * 18;
      p.isTrail = false;
    }

    // Only Hero Zone 1 bursts drive the 2 dynamic PointLights illuminating Monumen Tugu, Kolam Teratai & Balai Kota
    if (zone === 1) {
      const flash = this.flashLights[this.flashCursor];
      this.flashCursor = (this.flashCursor + 1) % FLASH_LIGHT_COUNT;

      const flashCol = isWillow ? FIREWORK_PALETTE[0] : rocket.primaryColor;
      flash.light.position.set(rocket.x, rocket.y, rocket.z);
      flash.light.color.copy(flashCol);
      flash.intensity = 1150;
      flash.decayRate = isWillow ? 3.2 : 4.6;
      flash.light.intensity = flash.intensity;
    }

    if (this.stageEnabled && this.explosionCallbacks.size > 0) {
      this.eventPos.set(rocket.x, rocket.y, rocket.z);
      const intensity = isWillow ? 1.1 : isRing ? 1.0 : 0.92;
      for (const cb of this.explosionCallbacks) cb(this.eventPos, zone, intensity);
    }
  }

  public applyGraphicStage(stage: number): void {
    this.stageEnabled = stage >= 10;
    this.group.visible = this.stageEnabled;
    if (!this.stageEnabled) {
      for (const f of this.flashLights) {
        f.light.intensity = 0;
      }
    }
  }

  public update(delta: number, elapsed: number): void {
    if (!this.stageEnabled || delta <= 0) return;

    // 1. Continuous staggered celebration waves across all 3 concentric city zones at 00:00:00+
    if (this.celebrating) {
      // Zone 1 — Hero Alun-Alun Tugu & Balai Kota
      this.zone1Cooldown -= delta;
      if (this.zone1Cooldown <= 0) {
        this.launchInZone(1);
        if (Math.random() < 0.38) {
          this.launchInZone(1);
        }
        this.zone1Cooldown = 0.65 + Math.random() * 0.65;
      }

      // Zone 2 — Mid-City (Kayutangan, Stasiun Kota Baru, Jodipan)
      this.zone2Cooldown -= delta;
      if (this.zone2Cooldown <= 0) {
        this.launchInZone(2);
        if (Math.random() < 0.45) {
          this.launchInZone(2);
        }
        this.zone2Cooldown = 0.55 + Math.random() * 0.55;
      }

      // Zone 3 — Distant 360° Malang Horizon Skyline
      this.zone3Cooldown -= delta;
      if (this.zone3Cooldown <= 0) {
        this.launchInZone(3);
        if (Math.random() < 0.55) {
          this.launchInZone(3);
        }
        this.zone3Cooldown = 0.36 + Math.random() * 0.42;
      }
    }

    // 2. Update Phase 1 rockets (ascent + trail emission + detonation)
    for (let i = 0; i < MAX_ROCKETS; i++) {
      const r = this.rockets[i];
      if (!r.active) continue;

      const rocketGravity = r.zone === 3 ? 28 : r.zone === 2 ? 22 : 18;
      r.vy -= rocketGravity * delta;
      r.x += r.vx * delta;
      r.y += r.vy * delta;
      r.z += r.vz * delta;

      const trailInterval = r.zone === 3 ? 0.055 : r.zone === 2 ? 0.032 : 0.018;
      r.trailTimer += delta;
      while (r.trailTimer >= trailInterval) {
        r.trailTimer -= trailInterval;
        this.spawnTrailParticle(r);
      }

      if (r.y >= r.targetY || r.vy <= 3.5) {
        this.detonateRocket(r);
      }
    }

    // 3. Update Phase 2 burst & trail particles with gravity, drag, fade, and sparkle flicker
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = this.particles[i];
      if (!p.active) continue;

      p.age += delta;
      if (p.age >= p.life || p.y <= 0.2) {
        p.active = false;
        this.alphas[i] = 0;
        this.sizes[i] = 0;
        this.positions[i * 3 + 1] = -9999;
        continue;
      }

      const dragFactor = Math.exp(-p.drag * delta);
      p.vx *= dragFactor;
      p.vy = p.vy * dragFactor - p.gravity * delta;
      p.vz *= dragFactor;

      p.x += p.vx * delta;
      p.y += p.vy * delta;
      p.z += p.vz * delta;

      const t = p.age / p.life;
      const baseFade = Math.pow(1 - t, 1.55);

      let flicker = 1.0;
      if (!p.isTrail && t > 0.38) {
        flicker = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(elapsed * p.sparkleFreq + p.sparklePhase));
      }

      const cool = 1 - t * 0.25;

      this.positions[i * 3] = p.x;
      this.positions[i * 3 + 1] = p.y;
      this.positions[i * 3 + 2] = p.z;

      this.colors[i * 3] = p.r;
      this.colors[i * 3 + 1] = p.g * cool;
      this.colors[i * 3 + 2] = p.b * cool;

      this.alphas[i] = baseFade * flicker;
      this.sizes[i] = p.size * (p.isTrail ? 1 - t * 0.65 : 1 - t * 0.4);
    }

    this.posAttr.needsUpdate = true;
    this.colAttr.needsUpdate = true;
    this.alphaAttr.needsUpdate = true;
    this.sizeAttr.needsUpdate = true;

    // 4. Decay the 2 pooled Hero Zone explosion flash PointLights smoothly
    for (let i = 0; i < FLASH_LIGHT_COUNT; i++) {
      const f = this.flashLights[i];
      if (f.intensity > 0.5) {
        f.intensity *= Math.exp(-f.decayRate * delta);
        f.light.intensity = f.intensity;
      } else if (f.light.intensity !== 0) {
        f.intensity = 0;
        f.light.intensity = 0;
      }
    }
  }

  public dispose(): void {
    this.points.geometry.dispose();
    this.shaderMat.dispose();
  }
}
