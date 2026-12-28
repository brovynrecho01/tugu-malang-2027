import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { TimeState } from '../core/TimeEngine';
import { createContactAoTexture } from './Landmarks';

// Centered on the sterilized road directly in front of Balai Kota Malang, facing Alun-Alun Tugu
export const STAGE_POSITION = new THREE.Vector3(-8.5, 0, 80.5);

function prepGeo(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const ni = geo.index ? geo.toNonIndexed() : geo;
  if (ni !== geo) geo.dispose();
  if (ni.attributes.uv) ni.deleteAttribute('uv');
  ni.computeVertexNormals();
  return ni;
}

function addBox(
  bucket: THREE.BufferGeometry[],
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  rx = 0,
  ry = 0,
  rz = 0
): void {
  const g = new THREE.BoxGeometry(w, h, d);
  if (rx) g.rotateX(rx);
  if (ry) g.rotateY(ry);
  if (rz) g.rotateZ(rz);
  g.translate(x, y, z);
  bucket.push(prepGeo(g));
}

function pad2(n: number): string {
  return String(Math.floor(Math.max(0, n))).padStart(2, '0');
}

interface SwappableMesh {
  mesh: THREE.Mesh;
  wireframe: THREE.Material;
  flat: THREE.Material;
  pbr: THREE.Material;
}

interface SkyBeamUnit {
  pivot: THREE.Object3D;
  material: THREE.ShaderMaterial;
  baseYaw: number;
  basePitch: number;
  panSpeed: number;
  tiltSpeed: number;
  panAmp: number;
  tiltAmp: number;
  phase: number;
}

/**
 * Grand NYE 2027 Concert Stage placed on the sterilized road directly in front of Balai Kota Malang:
 * - Elevated performance deck, thrust apron, front stairs & floor wedges
 * - Tall metallic open-frame truss rigging & sloped roof canopy
 * - Left & right J-curved line-array speaker towers + subwoofer banks
 * - Live procedural HTML5 Canvas LED Backdrop Screen ("MALANG NYE 2027" + synced WIB countdown)
 * - Colorful stage wash lights (cyan, magenta, gold, electric blue)
 * - 8 sweeping additive volumetric sky-beam spotlights cutting into the night sky above Tugu
 */
export class NewYearStage {
  public readonly group = new THREE.Group();

  private readonly swappable: SwappableMesh[] = [];
  private readonly ownedMaterials: THREE.Material[] = [];
  private readonly skyBeams: SkyBeamUnit[] = [];

  private readonly ledCanvas: HTMLCanvasElement;
  private readonly ledCtx: CanvasRenderingContext2D;
  private readonly ledTexture: THREE.CanvasTexture;
  private lastLedKey = '';
  private ledAnimFrame = 0;

  private readonly matDeckPbr: THREE.MeshStandardMaterial;
  private readonly matTrussPbr: THREE.MeshStandardMaterial;
  private readonly matCanopyPbr: THREE.MeshStandardMaterial;
  private readonly matSpeakerPbr: THREE.MeshStandardMaterial;
  private readonly matLedPbr: THREE.MeshStandardMaterial;
  private readonly matLedFlat: THREE.MeshStandardMaterial;
  private readonly matLedWire: THREE.MeshBasicMaterial;
  private readonly matFixtureGlow: THREE.MeshStandardMaterial;

  private readonly beamGroup = new THREE.Group();
  private readonly washLightsGroup = new THREE.Group();
  private readonly washLightA: THREE.PointLight;
  private readonly washLightB: THREE.PointLight;
  private fixturesMesh: THREE.InstancedMesh | null = null;
  private stageDustPoints: THREE.Points | null = null;
  private stageDustPosAttr: THREE.BufferAttribute | null = null;
  private readonly dustData: Array<{ x: number; y: number; z: number; vy: number; phase: number }> = [];
  private stageAoMesh: THREE.Mesh | null = null;
  private readonly aoTexture: THREE.CanvasTexture;

  private readonly washColorA = new THREE.Color();
  private readonly washColorB = new THREE.Color();
  private readonly washPalette = [
    new THREE.Color(0x00f5ff), // Cyan
    new THREE.Color(0xff2e93), // Magenta
    new THREE.Color(0xffc83d), // Gold
    new THREE.Color(0x3b82f6), // Electric Blue
  ];

  constructor() {
    this.group.name = 'GrandNewYearStage';
    this.group.position.copy(STAGE_POSITION);
    // Face directly outward toward Monumen Tugu Malang & Alun-Alun Tugu audience (+Z local -> (0,0,0))
    this.group.lookAt(0, 0, 0);

    this.beamGroup.name = 'SweepingSkyBeams';
    this.washLightsGroup.name = 'StageWashLights';

    // Offscreen HTML5 Canvas for the wide LED Backdrop Screen
    this.ledCanvas = document.createElement('canvas');
    this.ledCanvas.width = 1024;
    this.ledCanvas.height = 512;
    this.ledCtx = this.ledCanvas.getContext('2d')!;
    this.ledTexture = new THREE.CanvasTexture(this.ledCanvas);
    this.ledTexture.colorSpace = THREE.SRGBColorSpace;
    this.ledTexture.anisotropy = 4;
    this.aoTexture = createContactAoTexture();

    this.matDeckPbr = new THREE.MeshStandardMaterial({
      color: 0x161a24,
      roughness: 0.62,
      metalness: 0.25,
    });
    this.matTrussPbr = new THREE.MeshStandardMaterial({
      color: 0x9aa5b8,
      roughness: 0.34,
      metalness: 0.85,
    });
    this.matCanopyPbr = new THREE.MeshStandardMaterial({
      color: 0x10141f,
      roughness: 0.82,
      metalness: 0.15,
    });
    this.matSpeakerPbr = new THREE.MeshStandardMaterial({
      color: 0x14171f,
      roughness: 0.72,
      metalness: 0.3,
    });

    // LED Screen tuned cleanly so graphics glow vividly WITHOUT blowing out UnrealBloomPass
    this.matLedPbr = new THREE.MeshStandardMaterial({
      color: 0x111520,
      map: this.ledTexture,
      emissive: new THREE.Color(0xffffff),
      emissiveMap: this.ledTexture,
      emissiveIntensity: 0.92,
      roughness: 0.25,
      metalness: 0.1,
    });
    this.matLedFlat = new THREE.MeshStandardMaterial({
      color: 0x1e3a8a,
      roughness: 0.85,
      metalness: 0.0,
      flatShading: true,
    });
    this.matLedWire = new THREE.MeshBasicMaterial({
      color: 0x00f5ff,
      wireframe: true,
    });

    this.matFixtureGlow = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: 3.4,
      roughness: 0.15,
      metalness: 0.0,
      toneMapped: false,
    });

    this.ownedMaterials.push(
      this.matDeckPbr,
      this.matTrussPbr,
      this.matCanopyPbr,
      this.matSpeakerPbr,
      this.matLedPbr,
      this.matLedFlat,
      this.matLedWire,
      this.matFixtureGlow
    );

    // 2 dynamic colorful stage wash PointLights illuminating stage floor & performers
    this.washLightA = new THREE.PointLight(0x00f5ff, 95, 42, 1.5);
    this.washLightA.position.set(-7.5, 9.8, 3.2);
    this.washLightB = new THREE.PointLight(0xff2e93, 95, 42, 1.5);
    this.washLightB.position.set(7.5, 9.8, 3.2);
    this.washLightsGroup.add(this.washLightA, this.washLightB);

    this.group.add(this.washLightsGroup, this.beamGroup);
  }

  public build(): void {
    this.buildStageStructure();
    this.buildLedScreen();
    this.buildStageLightFixtures();
    this.buildSweepingSkyBeams();
    this.buildStageDustAndAO();
    this.drawLedBackdrop('00D : 00H : 00M : 00S', false, false, 0);
  }

  private emitMerged(
    parts: THREE.BufferGeometry[],
    name: string,
    wireColor: number,
    flatColor: number,
    pbr: THREE.Material,
    castShadow = true
  ): void {
    if (parts.length === 0) return;
    const merged = mergeGeometries(parts, false);
    for (const p of parts) p.dispose();
    if (!merged) return;

    const mesh = new THREE.Mesh(merged, pbr);
    mesh.name = name;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    this.group.add(mesh);

    const wireframe = new THREE.MeshBasicMaterial({ color: wireColor, wireframe: true });
    const flat = new THREE.MeshStandardMaterial({
      color: flatColor,
      roughness: 0.9,
      metalness: 0.0,
      flatShading: true,
    });
    this.ownedMaterials.push(wireframe, flat);
    this.swappable.push({ mesh, wireframe, flat, pbr });
  }

  private buildStageStructure(): void {
    const deckParts: THREE.BufferGeometry[] = [];
    const trussParts: THREE.BufferGeometry[] = [];
    const canopyParts: THREE.BufferGeometry[] = [];
    const speakerParts: THREE.BufferGeometry[] = [];

    // 1. Elevated Stage Deck (28m x 12m x 1.8m) + Center Thrust Apron + Twin Front Stairs
    addBox(deckParts, 28, 1.8, 12, 0, 0.9, 0);
    addBox(deckParts, 10, 1.8, 3.4, 0, 0.9, 7.6); // Front performer thrust runway

    // Left & right access stairs leading down to the sterilized road
    for (const side of [-1, 1]) {
      for (let s = 0; s < 4; s++) {
        addBox(deckParts, 3.2, 0.42, 0.72, side * 9.5, 0.21 + (3 - s) * 0.42, 6.4 + s * 0.72);
      }
    }

    // Stage floor monitor wedges along front lip
    for (const mx of [-8, -4.5, -1.5, 1.5, 4.5, 8]) {
      addBox(speakerParts, 0.95, 0.45, 0.65, mx, 2.02, 5.1, -0.35, 0, 0);
    }

    // 2. Tall Open-Frame Metallic Truss Rigging Towers (4 vertical pillars + header beams + outriggers)
    const towerCoords: Array<[number, number]> = [
      [-12.6, -5.0],
      [12.6, -5.0],
      [-12.6, 5.2],
      [12.6, 5.2],
    ];
    for (const [tx, tz] of towerCoords) {
      // Four vertical corner chords per tower
      for (const ox of [-0.38, 0.38]) {
        for (const oz of [-0.38, 0.38]) {
          addBox(trussParts, 0.12, 11.4, 0.12, tx + ox, 7.5, tz + oz);
        }
      }
      // Horizontal truss cross-braces every 1.9m
      for (let y = 2.6; y <= 12.6; y += 1.9) {
        addBox(trussParts, 0.85, 0.1, 0.85, tx, y, tz);
      }
    }

    // Top horizontal front, rear, and side rigging box trusses (y = 12.4m)
    for (const z of [-5.0, 5.2]) {
      addBox(trussParts, 26.2, 0.14, 0.14, 0, 12.1, z);
      addBox(trussParts, 26.2, 0.14, 0.14, 0, 13.0, z);
      for (let x = -12; x <= 12; x += 2.4) {
        addBox(trussParts, 0.1, 0.9, 0.1, x, 12.55, z);
      }
    }
    for (const x of [-12.6, 12.6]) {
      addBox(trussParts, 0.14, 0.14, 11.0, x, 12.1, 0.1);
      addBox(trussParts, 0.14, 0.14, 11.0, x, 13.0, 0.1);
    }
    // Speaker outrigger PA wings protruding left & right
    for (const side of [-1, 1]) {
      addBox(trussParts, 4.4, 0.65, 0.65, side * 14.8, 12.4, 4.8);
      addBox(trussParts, 0.45, 10.6, 0.45, side * 16.6, 7.1, 4.8); // Outer PA wing tower
    }

    // 3. Sloped Concert Roof Canopy & Dark Back/Side Acoustic Scrim
    addBox(canopyParts, 29.5, 0.45, 13.4, 0, 13.65, 0.1, -0.07, 0, 0);
    addBox(canopyParts, 26.5, 1.4, 0.35, 0, 12.8, 5.45); // Front black stage valence banner
    addBox(canopyParts, 24.5, 10.6, 0.35, 0, 7.1, -5.45); // Rear wind backdrop scrim

    // 4. Left & Right Line-Array Speaker Towers (8 J-curved acoustic modules + sub banks each)
    for (const side of [-1, 1]) {
      const sx = side * 14.9;
      for (let k = 0; k < 8; k++) {
        const y = 11.1 - k * 0.54;
        const curveZ = 5.1 + Math.pow(k / 7, 2) * 0.65;
        const tilt = k * 0.065;
        addBox(speakerParts, 1.85, 0.46, 1.05, sx, y, curveZ, tilt, 0, 0);
      }

      // Heavy ground-stacked subwoofer banks flanking the stage front
      for (let row = 0; row < 2; row++) {
        addBox(speakerParts, 3.4, 1.15, 1.8, side * 15.2, 0.65 + row * 1.2, 4.6);
      }
    }

    this.emitMerged(deckParts, 'StageDeckAndStairs', 0x38bdf8, 0x334155, this.matDeckPbr);
    this.emitMerged(trussParts, 'StageMetalTruss', 0x94a3b8, 0x94a3b8, this.matTrussPbr);
    this.emitMerged(canopyParts, 'StageRoofCanopy', 0x475569, 0x1e293b, this.matCanopyPbr);
    this.emitMerged(speakerParts, 'StageSpeakerArrays', 0xf59e0b, 0x27272a, this.matSpeakerPbr);
  }

  private buildLedScreen(): void {
    // Wide glowing main LED Backdrop Screen (19.6m x 8.2m) facing +Z toward Alun-Alun Tugu
    const screenGeo = new THREE.PlaneGeometry(19.6, 8.2);
    const screenMesh = new THREE.Mesh(screenGeo, this.matLedPbr);
    screenMesh.position.set(0, 6.9, -4.6);
    screenMesh.name = 'StageLedBackdropScreen';
    this.group.add(screenMesh);

    this.swappable.push({
      mesh: screenMesh,
      wireframe: this.matLedWire,
      flat: this.matLedFlat,
      pbr: this.matLedPbr,
    });

    // Twin vertical IMAG side LED wings flanking the main screen
    for (const side of [-1, 1]) {
      const wingGeo = new THREE.PlaneGeometry(3.4, 6.4);
      const wingMesh = new THREE.Mesh(wingGeo, this.matLedPbr);
      wingMesh.position.set(side * 12.8, 6.8, -1.6);
      wingMesh.rotation.y = -side * 0.24;
      wingMesh.name = side < 0 ? 'StageLedWingLeft' : 'StageLedWingRight';
      this.group.add(wingMesh);
      this.swappable.push({
        mesh: wingMesh,
        wireframe: this.matLedWire,
        flat: this.matLedFlat,
        pbr: this.matLedPbr,
      });
    }
  }

  private buildStageLightFixtures(): void {
    // Instanced moving-head / LED wash bar along front & rear stage trusses (16 glowing fixtures)
    const count = 16;
    const geo = new THREE.BoxGeometry(0.55, 0.34, 0.38);
    this.fixturesMesh = new THREE.InstancedMesh(geo, this.matFixtureGlow, count);
    this.fixturesMesh.name = 'StageTrussLightFixtures';

    const dummy = new THREE.Object3D();
    for (let i = 0; i < count; i++) {
      const isFront = i < 10;
      const idx = isFront ? i : i - 10;
      const total = isFront ? 10 : 6;
      const x = THREE.MathUtils.lerp(-11.2, 11.2, idx / (total - 1));
      const z = isFront ? 5.25 : -4.4;

      dummy.position.set(x, 11.85, z);
      dummy.rotation.set(0.35, 0, 0);
      dummy.updateMatrix();
      this.fixturesMesh.setMatrixAt(i, dummy.matrix);
      this.fixturesMesh.setColorAt(i, this.washPalette[i % this.washPalette.length]);
    }

    this.fixturesMesh.instanceMatrix.needsUpdate = true;
    if (this.fixturesMesh.instanceColor) this.fixturesMesh.instanceColor.needsUpdate = true;
    this.group.add(this.fixturesMesh);

    const fixWire = new THREE.MeshBasicMaterial({ color: 0x00f5ff, wireframe: true });
    const fixFlat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, flatShading: true });
    this.ownedMaterials.push(fixWire, fixFlat);
    this.swappable.push({
      mesh: this.fixturesMesh,
      wireframe: fixWire,
      flat: fixFlat,
      pbr: this.matFixtureGlow,
    });
  }

  private buildSweepingSkyBeams(): void {
    // Shared open cone geometry projecting UP (+Y) from apex at y = 0 to y = 145m
    const beamLength = 145;
    // Smooth 32x12 open-ended frustum (0.45m lamp aperture -> 11.5m wide beam) with zero degenerate apex normals
    const beamGeo = new THREE.CylinderGeometry(11.5, 0.45, beamLength, 32, 12, true);
    beamGeo.translate(0, beamLength * 0.5, 0);

    const configs: Array<{
      pos: [number, number, number];
      color: number;
      baseYaw: number;
      basePitch: number;
      panSpeed: number;
      tiltSpeed: number;
      panAmp: number;
      tiltAmp: number;
      phase: number;
    }> = [
      // 6 Roof-mounted moving-head volumetric sky searchlights
      { pos: [-11.5, 13.7, 4.6], color: 0x00f5ff, baseYaw: 0.25, basePitch: 0.22, panSpeed: 0.55, tiltSpeed: 0.38, panAmp: 0.34, tiltAmp: 0.22, phase: 0.0 },
      { pos: [-7.0, 13.7, 4.6], color: 0xff2e93, baseYaw: 0.1, basePitch: 0.18, panSpeed: 0.48, tiltSpeed: 0.44, panAmp: 0.38, tiltAmp: 0.2, phase: 1.1 },
      { pos: [-2.4, 13.7, 4.6], color: 0xffc83d, baseYaw: -0.05, basePitch: 0.16, panSpeed: 0.62, tiltSpeed: 0.35, panAmp: 0.32, tiltAmp: 0.18, phase: 2.2 },
      { pos: [2.4, 13.7, 4.6], color: 0x3b82f6, baseYaw: 0.05, basePitch: 0.16, panSpeed: 0.58, tiltSpeed: 0.4, panAmp: 0.32, tiltAmp: 0.18, phase: 3.3 },
      { pos: [7.0, 13.7, 4.6], color: 0xff2e93, baseYaw: -0.1, basePitch: 0.18, panSpeed: 0.5, tiltSpeed: 0.46, panAmp: 0.38, tiltAmp: 0.2, phase: 4.4 },
      { pos: [11.5, 13.7, 4.6], color: 0x00f5ff, baseYaw: -0.25, basePitch: 0.22, panSpeed: 0.54, tiltSpeed: 0.36, panAmp: 0.34, tiltAmp: 0.22, phase: 5.5 },
      // 2 Perimeter ground searchlight cannons flanking left & right speaker wings
      { pos: [-17.5, 1.2, 6.2], color: 0xffc83d, baseYaw: 0.35, basePitch: 0.28, panSpeed: 0.42, tiltSpeed: 0.32, panAmp: 0.3, tiltAmp: 0.18, phase: 0.7 },
      { pos: [17.5, 1.2, 6.2], color: 0x38bdf8, baseYaw: -0.35, basePitch: 0.28, panSpeed: 0.44, tiltSpeed: 0.3, panAmp: 0.3, tiltAmp: 0.18, phase: 3.9 },
    ];

    for (let i = 0; i < configs.length; i++) {
      const cfg = configs[i];
      const mat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        fog: false,
        uniforms: {
          uColor: { value: new THREE.Color(cfg.color) },
          uOpacity: { value: 0.28 },
          uTime: { value: 0 },
          uSeed: { value: cfg.phase },
        },
        vertexShader: /* glsl */ `
          varying float vHeightNorm;
          varying vec3 vNormalView;
          varying vec3 vViewDir;
          varying vec3 vLocalPos;
          varying vec2 vUv;

          void main() {
            vUv = uv;
            vLocalPos = position;
            vHeightNorm = clamp(position.y / 145.0, 0.0, 1.0);
            vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
            vNormalView = normalize(normalMatrix * normal + vec3(0.00001));
            vViewDir = normalize(-mvPos.xyz + vec3(0.00001));
            gl_Position = projectionMatrix * mvPos;
          }
        `,
        fragmentShader: /* glsl */ `
          uniform vec3 uColor;
          uniform float uOpacity;
          uniform float uTime;
          uniform float uSeed;
          varying float vHeightNorm;
          varying vec3 vNormalView;
          varying vec3 vViewDir;
          varying vec3 vLocalPos;
          varying vec2 vUv;

          // Lightweight hash + 2D procedural value noise for drifting night mist & illuminated dust
          float hash21(vec2 p) {
            p = fract(p * vec2(123.34, 456.21));
            p += dot(p, p + 45.32);
            return fract(p.x * p.y);
          }

          float vnoise(vec2 p) {
            vec2 i = floor(p);
            vec2 f = fract(p);
            f = f * f * (3.0 - 2.0 * f);
            float a = hash21(i);
            float b = hash21(i + vec2(1.0, 0.0));
            float c = hash21(i + vec2(0.0, 1.0));
            float d = hash21(i + vec2(1.0, 1.0));
            return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
          }

          void main() {
            // NaN-safe realistic volumetric spotlight attenuation
            float hClamped = clamp(vHeightNorm, 0.0, 1.0);

            // Smooth longitudinal attenuation: brightest near stage source, fading naturally into sky
            float sourceBloom = smoothstep(0.0, 0.045, hClamped);
            float verticalFade = pow(max(1.0 - hClamped, 0.0001), 2.35) * sourceBloom;

            // Soft view-dependent Fresnel edge falloff (pow 2.5) — zero hard geometric cone edges
            vec3 nV = normalize(vNormalView + vec3(0.00001));
            vec3 vD = normalize(vViewDir + vec3(0.00001));
            float ndotv = clamp(abs(dot(nV, vD)), 0.0, 1.0);
            float edgeSoft = pow(max(ndotv, 0.0001), 2.5);

            // Two-octave upward-scrolling procedural mist & dust noise inside the light cone
            vec2 nUv1 = vec2(vUv.x * 5.0 + uSeed, hClamped * 6.5 - uTime * 0.28);
            vec2 nUv2 = vec2(vUv.x * 11.0 - uSeed * 0.7, hClamped * 13.0 - uTime * 0.52);
            float mist = vnoise(nUv1) * 0.65 + vnoise(nUv2) * 0.35;
            float dustMod = 0.68 + 0.52 * mist;

            // Subtle warm-white core near fixture lamp tapering to saturated beam hue higher up
            float lampCore = pow(max(1.0 - hClamped, 0.0001), 6.0) * 0.55;
            vec3 beamCol = uColor * (1.05 + (1.0 - hClamped) * 0.65) + vec3(lampCore);

            float alpha = clamp(verticalFade * edgeSoft * dustMod * uOpacity, 0.0, 1.0);
            if (alpha < 0.002) discard;

            vec3 outColor = clamp(beamCol, 0.0, 4.0);
            gl_FragColor = vec4(outColor, alpha);
          }
        `,
      });
      this.ownedMaterials.push(mat);

      const pivot = new THREE.Object3D();
      pivot.position.set(cfg.pos[0], cfg.pos[1], cfg.pos[2]);

      const cone = new THREE.Mesh(beamGeo, mat);
      cone.name = `VolumetricSkyBeam_${i}`;
      cone.frustumCulled = false;
      pivot.add(cone);

      this.beamGroup.add(pivot);
      this.skyBeams.push({
        pivot,
        material: mat,
        baseYaw: cfg.baseYaw,
        basePitch: cfg.basePitch,
        panSpeed: cfg.panSpeed,
        tiltSpeed: cfg.tiltSpeed,
        panAmp: cfg.panAmp,
        tiltAmp: cfg.tiltAmp,
        phase: cfg.phase,
      });
    }
  }

  /**
   * Pillar 3 & Pillar 5: Floating atmospheric dust/spark particles inside the stage spotlight volume
   * + Grounded Contact-Shadow AO decal beneath the Grand Stage deck.
   */
  private buildStageDustAndAO(): void {
    // 1. Contact-Shadow AO decal beneath stage deck & speaker wings
    const aoGeo = new THREE.PlaneGeometry(42, 24);
    aoGeo.rotateX(-Math.PI / 2);
    const aoMat = new THREE.MeshBasicMaterial({
      map: this.aoTexture,
      transparent: true,
      opacity: 0.82,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    this.ownedMaterials.push(aoMat);
    this.stageAoMesh = new THREE.Mesh(aoGeo, aoMat);
    this.stageAoMesh.position.set(0, 0.18, 1.5);
    this.stageAoMesh.name = 'StageContactAO';
    this.group.add(this.stageAoMesh);

    // 2. Floating atmospheric dust / spotlight spark particles (160 particles)
    const count = 160;
    const pos = new Float32Array(count * 3);
    const cols = new Float32Array(count * 3);
    const palette = [
      new THREE.Color(0xffd98a),
      new THREE.Color(0x67e8f9),
      new THREE.Color(0xf9a8d4),
      new THREE.Color(0xffffff),
    ];

    let seed = 5152027;
    const rand = (): number => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967295;
    };

    for (let i = 0; i < count; i++) {
      const x = (rand() - 0.5) * 38;
      const y = 2.0 + rand() * 34;
      const z = -6 + rand() * 24;
      this.dustData.push({
        x,
        y,
        z,
        vy: 0.45 + rand() * 0.9,
        phase: rand() * Math.PI * 2,
      });
      pos[i * 3] = x;
      pos[i * 3 + 1] = y;
      pos[i * 3 + 2] = z;

      const c = palette[Math.floor(rand() * palette.length)];
      cols[i * 3] = c.r;
      cols[i * 3 + 1] = c.g;
      cols[i * 3 + 2] = c.b;
    }

    const geo = new THREE.BufferGeometry();
    this.stageDustPosAttr = new THREE.BufferAttribute(pos, 3);
    this.stageDustPosAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', this.stageDustPosAttr);
    geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));

    const mat = new THREE.PointsMaterial({
      size: 0.55,
      sizeAttenuation: true,
      vertexColors: true,
      transparent: true,
      opacity: 0.65,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.ownedMaterials.push(mat);

    this.stageDustPoints = new THREE.Points(geo, mat);
    this.stageDustPoints.name = 'StageSpotlightDustParticles';
    this.group.add(this.stageDustPoints);
  }

  /**
   * Renders the vibrant festive "MALANG NYE 2027" + live countdown graphics onto the LED CanvasTexture.
   */
  private drawLedBackdrop(
    countdownText: string,
    isFinalTen: boolean,
    isMidnight: boolean,
    beatPhase: number
  ): void {
    const ctx = this.ledCtx;
    const w = this.ledCanvas.width;
    const h = this.ledCanvas.height;

    // Deep concert backdrop gradient (controlled luminance so UnrealBloomPass never clips text)
    const bg = ctx.createLinearGradient(0, 0, w, h);
    bg.addColorStop(0, '#090d24');
    bg.addColorStop(0.5, isMidnight ? '#260b2e' : '#111638');
    bg.addColorStop(1, '#091529');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Subtle Art Deco radial gold/cyan light rays
    ctx.save();
    ctx.translate(w * 0.5, h * 0.56);
    ctx.rotate(beatPhase * 0.12);
    for (let i = 0; i < 16; i++) {
      ctx.rotate(Math.PI / 8);
      ctx.fillStyle = i % 2 === 0 ? 'rgba(0, 245, 255, 0.06)' : 'rgba(255, 196, 61, 0.06)';
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(-22, -460);
      ctx.lineTo(22, -460);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();

    // Animated stage equalizer bars along bottom edge
    const barCount = 32;
    const barW = (w - 96) / barCount;
    for (let i = 0; i < barCount; i++) {
      const mag = 0.25 + 0.75 * Math.abs(Math.sin(beatPhase * 2.2 + i * 0.45));
      const bh = 28 + mag * 72;
      const bx = 48 + i * barW;
      ctx.fillStyle =
        i % 3 === 0
          ? 'rgba(0, 245, 255, 0.55)'
          : i % 3 === 1
            ? 'rgba(255, 46, 147, 0.55)'
            : 'rgba(255, 200, 61, 0.55)';
      ctx.fillRect(bx + 3, h - 22 - bh, barW - 6, bh);
    }

    // Crisp outer golden/cyan LED border frame
    ctx.strokeStyle = isMidnight ? '#ffc83d' : '#00f5ff';
    ctx.lineWidth = 6;
    ctx.strokeRect(18, 18, w - 36, h - 36);

    // Header Title: MALANG NYE 2027
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffc83d';
    ctx.font = '700 40px Inter, system-ui, sans-serif';
    ctx.fillText('ALUN-ALUN TUGU // KOTA MALANG', w * 0.5, 86);

    ctx.fillStyle = '#f8fafc';
    ctx.font = '800 84px Inter, system-ui, sans-serif';
    ctx.fillText('MALANG NYE 2027', w * 0.5, 178);

    // Main Synchronized Countdown / Midnight Celebration Banner
    if (isMidnight) {
      ctx.fillStyle = '#ff4d00';
      ctx.font = '800 66px "JetBrains Mono", monospace';
      ctx.fillText('SELAMAT TAHUN BARU 2027!', w * 0.5, 310);
    } else {
      ctx.fillStyle = isFinalTen ? '#ff4d00' : '#38f2ff';
      ctx.font = '700 86px "JetBrains Mono", monospace';
      ctx.fillText(countdownText, w * 0.5, 312);
    }

    ctx.fillStyle = 'rgba(244, 244, 240, 0.72)';
    ctx.font = '600 26px "JetBrains Mono", monospace';
    ctx.fillText('BALAI KOTA MAIN STAGE  •  WIB (UTC+7)', w * 0.5, 392);

    this.ledTexture.needsUpdate = true;
  }

  public applyGraphicStage(stage: number): void {
    const mode = stage === 1 ? 'wireframe' : stage === 2 ? 'flat' : 'pbr';
    for (const item of this.swappable) {
      item.mesh.material = item[mode];
    }

    // Keep LED screen softly glowing from Stage 4+, unlit in Stage 1-2
    this.matLedPbr.emissiveIntensity = stage >= 4 ? 0.92 : stage >= 3 ? 0.35 : 0.0;
    this.matFixtureGlow.emissiveIntensity = stage >= 4 ? 3.4 : 0.0;

    // Volumetric sky-beam spotlights, dust motes & stage wash lights engage at Stage 4+
    const showLighting = stage >= 4;
    this.beamGroup.visible = showLighting;
    this.washLightsGroup.visible = showLighting;
    if (this.stageDustPoints) this.stageDustPoints.visible = showLighting;
    if (this.stageAoMesh) this.stageAoMesh.visible = stage >= 3;
  }

  public update(delta: number, elapsed: number, time: TimeState): void {
    // 1. Update live LED Backdrop Canvas (~4fps for equalizer + immediate tick on every second change)
    this.ledAnimFrame += delta;
    const countdownText = `${pad2(time.days)}D : ${pad2(time.hours)}H : ${pad2(time.minutes)}M : ${pad2(time.seconds)}S`;
    const isFinalTen = !time.isMidnight && time.remainingMs <= 10_000;
    const ledKey = `${countdownText}|${time.isMidnight ? 1 : 0}`;

    if (ledKey !== this.lastLedKey || this.ledAnimFrame >= 0.25) {
      this.lastLedKey = ledKey;
      this.ledAnimFrame = 0;
      this.drawLedBackdrop(countdownText, isFinalTen, time.isMidnight, elapsed);
    }

    if (!this.beamGroup.visible) return;

    // 2. Smoothly sweep & crisscross all 8 volumetric sky-beam spotlights
    const energy = time.isMidnight ? 1.65 : isFinalTen ? 1.3 : 1.0;
    for (let i = 0; i < this.skyBeams.length; i++) {
      const b = this.skyBeams[i];
      const pan = Math.sin(elapsed * b.panSpeed * energy + b.phase) * b.panAmp;
      const tilt = Math.cos(elapsed * b.tiltSpeed * energy + b.phase * 1.3) * b.tiltAmp;

      // Rotate around X (forward/back sweep over Alun-Alun Tugu) and Z (left/right crisscross fan)
      b.pivot.rotation.set(b.basePitch + tilt, 0, b.baseYaw + pan);
      b.material.uniforms.uOpacity.value = time.isMidnight ? 0.3 : 0.22;
      b.material.uniforms.uTime.value = elapsed;
    }

    // Drift floating atmospheric dust/spark motes inside the spotlight volume
    if (this.stageDustPoints?.visible && this.stageDustPosAttr) {
      const arr = this.stageDustPosAttr.array as Float32Array;
      for (let i = 0; i < this.dustData.length; i++) {
        const d = this.dustData[i];
        d.y += delta * d.vy;
        if (d.y > 38) d.y = 2.0;
        arr[i * 3] = d.x + Math.sin(elapsed * 0.7 + d.phase) * 1.1;
        arr[i * 3 + 1] = d.y;
        arr[i * 3 + 2] = d.z + Math.cos(elapsed * 0.6 + d.phase) * 0.9;
      }
      this.stageDustPosAttr.needsUpdate = true;
    }

    // 3. Smoothly cycle colorful stage wash lights (cyan, magenta, gold, electric blue)
    const cycleA = (elapsed * 0.22) % this.washPalette.length;
    const idxA0 = Math.floor(cycleA);
    const idxA1 = (idxA0 + 1) % this.washPalette.length;
    this.washColorA.lerpColors(this.washPalette[idxA0], this.washPalette[idxA1], cycleA - idxA0);
    this.washLightA.color.copy(this.washColorA);

    const cycleB = (elapsed * 0.22 + 2.0) % this.washPalette.length;
    const idxB0 = Math.floor(cycleB);
    const idxB1 = (idxB0 + 1) % this.washPalette.length;
    this.washColorB.lerpColors(this.washPalette[idxB0], this.washPalette[idxB1], cycleB - idxB0);
    this.washLightB.color.copy(this.washColorB);
  }

  public dispose(): void {
    this.ledTexture.dispose();
    this.aoTexture.dispose();
    for (const mat of this.ownedMaterials) {
      mat.dispose();
    }
    this.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
      }
    });
  }
}
