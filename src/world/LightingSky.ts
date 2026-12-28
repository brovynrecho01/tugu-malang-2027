import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { OsmRoad } from './MapBuilder';
import {
  BALAI_KOTA_POSITION,
  BUK_GLUDUK_POSITION,
  createContactAoTexture,
  DPRD_POSITION,
  KAYUTANGAN_CENTER,
  KORAMIL_POSITION,
  SMAN1_POSITION,
  STASIUN_POSITION,
} from './Landmarks';

// Real OSM center & inner curb radius of Alun-Alun Bundar Malang roundabout
const ROUNDABOUT_CENTER_X = 3.7;
const ROUNDABOUT_CENTER_Z = 5.7;
const STREETLAMP_RADIUS = 62.2;

interface LampPlacement {
  x: number;
  y: number;
  z: number;
  rotY: number;
  scale: number;
  poolRadius: number;
  poolY: number;
}

function prepGeo(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const ni = geo.index ? geo.toNonIndexed() : geo;
  if (ni !== geo) geo.dispose();
  if (ni.attributes.uv) ni.deleteAttribute('uv');
  ni.computeVertexNormals();
  return ni;
}

/**
 * Classic Malang Colonial Heritage Streetlamp Pole geometry (inspired by Kayutangan & Alun-Alun):
 * Fluted cast-iron base plinth, tapered dark column, decorative mid-collar, and curved twin scrollwork arms.
 */
function createHeritageLampPoleGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  const base = new THREE.CylinderGeometry(0.22, 0.32, 0.9, 8);
  base.translate(0, 0.45, 0);
  parts.push(prepGeo(base));

  const shaft = new THREE.CylinderGeometry(0.08, 0.16, 6.2, 8);
  shaft.translate(0, 3.9, 0);
  parts.push(prepGeo(shaft));

  const collar = new THREE.CylinderGeometry(0.2, 0.14, 0.32, 8);
  collar.translate(0, 6.9, 0);
  parts.push(prepGeo(collar));

  // Decorative colonial top crossbar & finial spike
  const crossbar = new THREE.BoxGeometry(1.55, 0.12, 0.12);
  crossbar.translate(0, 7.05, 0);
  parts.push(prepGeo(crossbar));

  for (const side of [-0.68, 0.68]) {
    const bracket = new THREE.CylinderGeometry(0.04, 0.06, 0.55, 6);
    bracket.rotateZ(side > 0 ? 0.55 : -0.55);
    bracket.translate(side * 0.72, 6.82, 0);
    parts.push(prepGeo(bracket));

    const cap = new THREE.ConeGeometry(0.28, 0.24, 8);
    cap.translate(side, 7.62, 0);
    parts.push(prepGeo(cap));
  }

  const finial = new THREE.ConeGeometry(0.11, 0.45, 6);
  finial.translate(0, 7.35, 0);
  parts.push(prepGeo(finial));

  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  return merged ?? new THREE.CylinderGeometry(0.1, 0.16, 7.2, 8);
}

/**
 * Twin warm vintage colonial lantern globes sitting on each heritage streetlamp crossbar.
 */
function createHeritageLampGlobeGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (const side of [-0.68, 0.68]) {
    const globe = new THREE.SphereGeometry(0.25, 10, 8);
    globe.scale(1, 1.25, 1);
    globe.translate(side, 7.32, 0);
    parts.push(prepGeo(globe));
  }
  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  return merged ?? new THREE.SphereGeometry(0.3, 8, 8);
}

/**
 * Generates an offscreen Canvas soft radial warm-amber light pool texture for asphalt decals.
 */
function createLightPoolTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
  grad.addColorStop(0.0, 'rgba(255, 206, 128, 0.95)');
  grad.addColorStop(0.28, 'rgba(255, 179, 71, 0.52)');
  grad.addColorStop(0.62, 'rgba(255, 148, 48, 0.16)');
  grad.addColorStop(1.0, 'rgba(255, 140, 40, 0.0)');

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export class LightingSky {
  public readonly group = new THREE.Group();

  public readonly hemiLight: THREE.HemisphereLight;
  public readonly moonLight: THREE.DirectionalLight;
  public readonly fillLight: THREE.DirectionalLight;

  private readonly nightLightsGroup = new THREE.Group();
  private readonly lampGeometryGroup = new THREE.Group();

  private readonly poleGeo: THREE.BufferGeometry;
  private readonly globeGeo: THREE.BufferGeometry;
  private readonly poolGeo: THREE.PlaneGeometry;
  private readonly haloConeGeo: THREE.ConeGeometry;
  private readonly poolTexture: THREE.CanvasTexture;
  private readonly aoTexture: THREE.CanvasTexture;

  private readonly polePbrMat: THREE.MeshStandardMaterial;
  private readonly poleFlatMat: THREE.MeshStandardMaterial;
  private readonly poleWireMat: THREE.MeshBasicMaterial;

  private readonly globePbrMat: THREE.MeshStandardMaterial;
  private readonly globeFlatMat: THREE.MeshStandardMaterial;
  private readonly globeWireMat: THREE.MeshBasicMaterial;

  private readonly poolMat: THREE.MeshBasicMaterial;
  private readonly haloConeMat: THREE.ShaderMaterial;
  private readonly lampAoMat: THREE.MeshBasicMaterial;

  private polesMesh: THREE.InstancedMesh | null = null;
  private globesMesh: THREE.InstancedMesh | null = null;
  private poolsMesh: THREE.InstancedMesh | null = null;
  private haloConesMesh: THREE.InstancedMesh | null = null;
  private lampAoMesh: THREE.InstancedMesh | null = null;

  private readonly skyGroup = new THREE.Group();
  private readonly skyDome: THREE.Mesh;
  private readonly starField: THREE.Points;
  private readonly starMat: THREE.PointsMaterial;

  // Phase 13: Citywide Volumetric Night-Mist Layers (single InstancedMesh draw call, Stage 6+)
  private readonly volumetricFogGroup = new THREE.Group();
  private readonly volumetricFogMat: THREE.ShaderMaterial;
  private readonly volumetricFogGeo: THREE.PlaneGeometry;
  private readonly volumetricFogMesh: THREE.InstancedMesh;

  // Tuned atmospheric night fog so 750m landmarks (Stasiun, Kayutangan, Jodipan) glow softly through haze
  private readonly nightFog = new THREE.FogExp2(0x050811, 0.00175);
  private readonly nightBg = new THREE.Color(0x050811);
  private readonly neutralBg = new THREE.Color(0x0b0e14);

  private nightEnvTarget: THREE.WebGLRenderTarget | null = null;
  private readonly spotlightTargets: THREE.Object3D[] = [];

  constructor() {
    this.group.name = 'LightingSky';
    this.nightLightsGroup.name = 'NightStreetAndHeroLights';
    this.lampGeometryGroup.name = 'HeritageStreetlamps';
    this.skyGroup.name = 'NightSkyAndStars';

    // 1. Base Hemisphere & Directional Moonlight
    this.hemiLight = new THREE.HemisphereLight(0x94a3b8, 0x0f172a, 0.85);
    this.group.add(this.hemiLight);

    // Pillar 9: Tightly tuned PCFSoftShadowMap frustum around Alun-Alun Tugu, Grand Stage & Balai Kota
    this.moonLight = new THREE.DirectionalLight(0xc7dcff, 1.35);
    this.moonLight.position.set(140, 210, 110);
    this.moonLight.castShadow = true;
    this.moonLight.shadow.mapSize.set(2048, 2048);
    this.moonLight.shadow.camera.near = 40;
    this.moonLight.shadow.camera.far = 680;
    const extent = 240;
    this.moonLight.shadow.camera.left = -extent;
    this.moonLight.shadow.camera.right = extent;
    this.moonLight.shadow.camera.top = extent;
    this.moonLight.shadow.camera.bottom = -extent;
    this.moonLight.shadow.bias = -0.00035;
    this.moonLight.shadow.normalBias = 0.035;
    this.group.add(this.moonLight);

    this.fillLight = new THREE.DirectionalLight(0x38bdf8, 0.45);
    this.fillLight.position.set(-180, 100, -160);
    this.group.add(this.fillLight);

    // 2. Heritage Streetlamp Geometries & Materials (Stage 1/2/3+ uniform override)
    this.poleGeo = createHeritageLampPoleGeometry();
    this.globeGeo = createHeritageLampGlobeGeometry();
    this.poolGeo = new THREE.PlaneGeometry(1, 1);
    this.poolGeo.rotateX(-Math.PI / 2);
    // Pillar 11: Volumetric downward Fresnel-faded streetlamp halo cone
    this.haloConeGeo = new THREE.ConeGeometry(2.8, 6.8, 12, 1, true);
    this.haloConeGeo.translate(0, 3.8, 0);
    this.poolTexture = createLightPoolTexture();
    this.aoTexture = createContactAoTexture();

    this.polePbrMat = new THREE.MeshStandardMaterial({
      color: 0x161b26,
      roughness: 0.44,
      metalness: 0.72,
    });
    this.poleFlatMat = new THREE.MeshStandardMaterial({
      color: 0x2a3345,
      roughness: 0.9,
      metalness: 0.0,
      flatShading: true,
    });
    this.poleWireMat = new THREE.MeshBasicMaterial({
      color: 0x94a3b8,
      wireframe: true,
    });

    this.globePbrMat = new THREE.MeshStandardMaterial({
      color: 0xffe4b3,
      emissive: new THREE.Color(0xffb347),
      emissiveIntensity: 3.4,
      roughness: 0.18,
      metalness: 0.0,
      toneMapped: false,
    });
    this.globeFlatMat = new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      roughness: 0.85,
      metalness: 0.0,
      flatShading: true,
    });
    this.globeWireMat = new THREE.MeshBasicMaterial({
      color: 0xfbbf24,
      wireframe: true,
    });

    this.poolMat = new THREE.MeshBasicMaterial({
      map: this.poolTexture,
      color: 0xffbe66,
      transparent: true,
      opacity: 0.4,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });

    // Pillar 11: Custom GLSL Fresnel-faded volumetric lantern halo cones (NaN-sanitized)
    this.haloConeMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uColor: { value: new THREE.Color(0xffb854) },
        uTime: { value: 0 },
      },
      vertexShader: /* glsl */ `
        varying float vH;
        varying vec3 vNormView;
        varying vec3 vViewDir;

        void main() {
          vH = clamp((position.y - 0.4) / 6.8, 0.0, 1.0);
          vec4 mvPos = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
          mat3 instNormMat = mat3(modelViewMatrix * instanceMatrix);
          vNormView = normalize(instNormMat * normal + vec3(0.00001));
          vViewDir = normalize(-mvPos.xyz + vec3(0.00001));
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        uniform float uTime;
        varying float vH;
        varying vec3 vNormView;
        varying vec3 vViewDir;

        void main() {
          float hSafe = clamp(vH, 0.0, 1.0);
          float vert = smoothstep(0.0, 0.25, hSafe) * pow(max(hSafe, 0.0001), 1.45);
          vec3 nV = normalize(vNormView + vec3(0.00001));
          vec3 vD = normalize(vViewDir + vec3(0.00001));
          float ndotv = clamp(abs(dot(nV, vD)), 0.0, 1.0);
          float fresnel = pow(max(ndotv, 0.0001), 1.75);
          float shimmer = 0.92 + 0.08 * sin(uTime * 1.4 + hSafe * 5.0);
          float alpha = clamp(vert * fresnel * shimmer * 0.14, 0.0, 1.0);
          if (alpha < 0.002) discard;
          gl_FragColor = vec4(clamp(uColor * 1.15, 0.0, 10.0), alpha);
        }
      `,
    });

    // Pillar 5: Grounded AO contact shadow beneath every heritage streetlamp base
    this.lampAoMat = new THREE.MeshBasicMaterial({
      map: this.aoTexture,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });

    this.group.add(this.lampGeometryGroup);

    // 3. Selective Pooled Night PointLights & Landmark Uplights (budgeted for 60 FPS!)
    // 3a. Roundabout sodium lights (6 evenly spaced)
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const light = new THREE.PointLight(0xffb347, 60, 62, 1.7);
      light.position.set(
        ROUNDABOUT_CENTER_X + Math.cos(a) * (STREETLAMP_RADIUS + 2),
        7.5,
        ROUNDABOUT_CENTER_Z + Math.sin(a) * (STREETLAMP_RADIUS + 2)
      );
      this.nightLightsGroup.add(light);
    }

    // 3b. Jl. Kertanegara & Stasiun Malang Kota Baru corridor lights
    for (const [lx, lz, intensity, dist] of [
      [155, 34, 70, 95],
      [255, 48, 70, 95],
      [STASIUN_POSITION.x - 15, STASIUN_POSITION.z, 125, 115], // Stasiun Kota Baru forecourt uplight
    ]) {
      const l = new THREE.PointLight(0xffb854, intensity, dist, 1.65);
      l.position.set(lx, 9.5, lz);
      this.nightLightsGroup.add(l);
    }

    // 3c. Koridor Kayutangan warm colonial corridor glow
    for (const [lx, lz] of [
      [-418, 125],
      [-395, 275],
    ]) {
      const l = new THREE.PointLight(0xffb347, 95, 130, 1.6);
      l.position.set(lx, 10, lz);
      this.nightLightsGroup.add(l);
    }

    // 3d. Architectural Uplights for DPRD, SMAN 1, Koramil
    for (const pos of [DPRD_POSITION, SMAN1_POSITION, KORAMIL_POSITION]) {
      const dirToCenter = new THREE.Vector3(0, 0, 0).sub(pos).setY(0).normalize();
      const l = new THREE.PointLight(0xffbe63, 75, 68, 1.6);
      l.position.copy(pos).addScaledVector(dirToCenter, 22).setY(6.5);
      this.nightLightsGroup.add(l);
    }

    // 3e. Balanced Upward Warm Spotlights illuminating resized Monumen Tugu Malang (prevents bloom washout)
    const tuguTarget = new THREE.Object3D();
    tuguTarget.position.set(0, 10.5, 0);
    this.nightLightsGroup.add(tuguTarget);
    this.spotlightTargets.push(tuguTarget);

    for (let i = 0; i < 4; i++) {
      const angle = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const spot = new THREE.SpotLight(0xffbe63, 92, 55, Math.PI / 4.0, 0.72, 1.5);
      spot.position.set(Math.cos(angle) * 11.2, 1.3, Math.sin(angle) * 11.2);
      spot.target = tuguTarget;
      this.nightLightsGroup.add(spot);
    }

    const tuguWaterGlow = new THREE.PointLight(0xffc26b, 34, 34, 1.65);
    tuguWaterGlow.position.set(0, 7.2, 0);
    this.nightLightsGroup.add(tuguWaterGlow);

    // 3f. Balanced Upward Warm Spotlights illuminating Balai Kota Malang
    const balaiForward = new THREE.Vector3(0, 0, 0)
      .sub(BALAI_KOTA_POSITION)
      .setY(0)
      .normalize();
    const balaiRight = new THREE.Vector3(-balaiForward.z, 0, balaiForward.x);

    for (const lateral of [-22, 0, 22]) {
      const target = new THREE.Object3D();
      target.position
        .copy(BALAI_KOTA_POSITION)
        .addScaledVector(balaiForward, 8)
        .addScaledVector(balaiRight, lateral)
        .setY(9.0);
      this.nightLightsGroup.add(target);
      this.spotlightTargets.push(target);

      const spot = new THREE.SpotLight(0xffba5c, 125, 72, Math.PI / 3.4, 0.75, 1.5);
      spot.position
        .copy(BALAI_KOTA_POSITION)
        .addScaledVector(balaiForward, 26)
        .addScaledVector(balaiRight, lateral * 0.95)
        .setY(1.8);
      spot.target = target;
      this.nightLightsGroup.add(spot);
    }

    // Subtle warm accent glow at Kayutangan & SPBU Buk Gluduk canopy
    const kayutanganAnchor = new THREE.PointLight(0xffad42, 85, 140, 1.55);
    kayutanganAnchor.position.set(KAYUTANGAN_CENTER.x, 11, KAYUTANGAN_CENTER.z);
    this.nightLightsGroup.add(kayutanganAnchor);

    const spbuLight = new THREE.PointLight(0xffe4e6, 95, 65, 1.55);
    spbuLight.position.set(BUK_GLUDUK_POSITION.x - 4, 6.2, BUK_GLUDUK_POSITION.z);
    this.nightLightsGroup.add(spbuLight);

    this.group.add(this.nightLightsGroup);

    // 4. Night Sky Dome (Stage 7+, radius 2450m so 1,400-1,800m horizon mountains sit clearly in front)
    const skyGeo = new THREE.SphereGeometry(2450, 32, 20);
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        uZenithColor: { value: new THREE.Color(0x02040a) },
        uMidColor: { value: new THREE.Color(0x071024) },
        uHorizonColor: { value: new THREE.Color(0x131d36) },
        uCityGlowColor: { value: new THREE.Color(0x302318) },
      },
      vertexShader: /* glsl */ `
        varying vec3 vWorldDir;
        void main() {
          vWorldDir = normalize(position + vec3(0.00001));
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uZenithColor;
        uniform vec3 uMidColor;
        uniform vec3 uHorizonColor;
        uniform vec3 uCityGlowColor;
        varying vec3 vWorldDir;

        void main() {
          vec3 dir = normalize(vWorldDir + vec3(0.00001));
          float h = clamp(dir.y, 0.0, 1.0);
          vec3 col = mix(uHorizonColor, uMidColor, smoothstep(0.0, 0.24, h));
          col = mix(col, uZenithColor, smoothstep(0.18, 0.78, h));
          float cityBand = exp(-h * 14.0) * 0.44;
          col += uCityGlowColor * cityBand;
          gl_FragColor = vec4(clamp(col, 0.0, 10.0), 1.0);
        }
      `,
    });
    this.skyDome = new THREE.Mesh(skyGeo, skyMat);
    this.skyDome.name = 'NightSkyDome';
    this.skyGroup.add(this.skyDome);

    // 5. Procedural Starfield (Stage 7+)
    const starCount = 1700;
    const starPositions = new Float32Array(starCount * 3);
    const starColors = new Float32Array(starCount * 3);
    const palette = [
      new THREE.Color(0xffffff),
      new THREE.Color(0xcadfff),
      new THREE.Color(0xffe7c2),
      new THREE.Color(0x9ec5ff),
    ];

    let seed = 987654321;
    const rand = (): number => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967295;
    };

    for (let i = 0; i < starCount; i++) {
      const theta = rand() * Math.PI * 2;
      const u = 0.1 + rand() * 0.9;
      const phi = Math.acos(u);
      const radius = 2080 + rand() * 220;

      starPositions[i * 3] = radius * Math.sin(phi) * Math.cos(theta);
      starPositions[i * 3 + 1] = radius * Math.cos(phi);
      starPositions[i * 3 + 2] = radius * Math.sin(phi) * Math.sin(theta);

      const c = palette[Math.floor(rand() * palette.length)];
      const brightness = 0.45 + rand() * 0.55;
      starColors[i * 3] = c.r * brightness;
      starColors[i * 3 + 1] = c.g * brightness;
      starColors[i * 3 + 2] = c.b * brightness;
    }

    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
    starGeo.setAttribute('color', new THREE.BufferAttribute(starColors, 3));

    this.starMat = new THREE.PointsMaterial({
      size: 2.8,
      sizeAttenuation: true,
      vertexColors: true,
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
      fog: false,
      blending: THREE.AdditiveBlending,
    });
    this.starField = new THREE.Points(starGeo, this.starMat);
    this.starField.name = 'NightStarfield';
    this.skyGroup.add(this.starField);

    this.group.add(this.skyGroup);

    // 6. Citywide Volumetric Night-Mist System (Phase 13, Stage 6+)
    // Layered slow-drifting procedural noise fog sheets across Sungai Brantas, Kayutangan,
    // Jl. Kertanegara, and Alun-Alun Tugu basin with soft radial, view-angle & near-camera fade.
    this.volumetricFogGroup.name = 'CitywideVolumetricFog';
    this.volumetricFogGeo = new THREE.PlaneGeometry(1, 1, 1, 1);
    this.volumetricFogGeo.rotateX(-Math.PI / 2);

    this.volumetricFogMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
      blending: THREE.NormalBlending,
      uniforms: {
        uTime: { value: 0 },
        uCoolTint: { value: new THREE.Color(0x0c1732) }, // Deep nocturnal indigo mist
        uWarmTint: { value: new THREE.Color(0x281f17) }, // Subtle sodium city-glow scatter
      },
      vertexShader: /* glsl */ `
        attribute float aPhase;
        attribute float aWarmth;
        varying vec2 vUv;
        varying vec3 vWorldPos;
        varying vec3 vNormView;
        varying vec3 vViewDir;
        varying float vPhase;
        varying float vWarmth;

        void main() {
          vUv = uv;
          vPhase = aPhase;
          vWarmth = aWarmth;
          vec4 worldPos = modelMatrix * instanceMatrix * vec4(position, 1.0);
          vWorldPos = worldPos.xyz;
          vec4 mvPos = viewMatrix * worldPos;
          mat3 instNormMat = mat3(viewMatrix * modelMatrix * instanceMatrix);
          vNormView = normalize(instNormMat * normal + vec3(0.00001));
          vViewDir = normalize(-mvPos.xyz + vec3(0.00001));
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform vec3 uCoolTint;
        uniform vec3 uWarmTint;
        varying vec2 vUv;
        varying vec3 vWorldPos;
        varying vec3 vNormView;
        varying vec3 vViewDir;
        varying float vPhase;
        varying float vWarmth;

        float hash21(vec2 p) {
          p = fract(p * vec2(127.1, 311.7));
          p += dot(p, p + 34.5);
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
          // Soft elliptical edge fade so fog sheets never show quad borders
          vec2 centered = (vUv - vec2(0.5)) * 2.0;
          float r2 = clamp(dot(centered, centered), 0.0, 1.0);
          if (r2 >= 0.995) discard;
          float edgeFade = pow(max(1.0 - r2, 0.0001), 1.85);

          // Grazing-angle fade so tilted/horizontal sheets never slice sharply edge-on
          vec3 nV = normalize(vNormView + vec3(0.00001));
          vec3 vD = normalize(vViewDir + vec3(0.00001));
          float ndotv = clamp(abs(dot(nV, vD)), 0.0, 1.0);
          float viewFade = pow(max(ndotv, 0.0001), 0.72);

          // Near-camera fade preserves crystal-clear foreground details at street & hover altitudes
          float camDist = length(cameraPosition - vWorldPos);
          float nearFade = smoothstep(22.0, 88.0, camDist);
          float farFade = 1.0 - smoothstep(820.0, 1450.0, camDist);

          // Slow-drifting 2-octave procedural mist noise in world space
          vec2 driftA = vWorldPos.xz * 0.0068 + vec2(uTime * 0.011, -uTime * 0.007) + vec2(vPhase);
          vec2 driftB = vWorldPos.xz * 0.0145 + vec2(-uTime * 0.008, uTime * 0.006) - vec2(vPhase * 0.6);
          float mist = vnoise(driftA) * 0.62 + vnoise(driftB) * 0.38;
          float wisps = smoothstep(0.24, 0.86, mist);

          vec3 fogCol = mix(uCoolTint, uWarmTint, clamp(vWarmth, 0.0, 1.0));
          float alpha = clamp(edgeFade * viewFade * nearFade * farFade * wisps * 0.145, 0.0, 0.24);
          if (alpha < 0.003) discard;

          gl_FragColor = vec4(clamp(fogCol, 0.0, 4.0), alpha);
        }
      `,
    });

    // Curated volumetric mist clusters across the Malang basin
    const mistSpecs: Array<{
      x: number;
      y: number;
      z: number;
      sx: number;
      sz: number;
      rotY: number;
      tiltX: number;
      warmth: number;
    }> = [
      // Sungai Brantas valley (cooler river valley night mist)
      { x: 245, y: 4.5, z: 505, sx: 210, sz: 135, rotY: 0.45, tiltX: 0.05, warmth: 0.18 },
      { x: 325, y: 7.5, z: 455, sx: 230, sz: 145, rotY: 0.38, tiltX: -0.04, warmth: 0.22 },
      { x: 175, y: 6.0, z: 540, sx: 195, sz: 125, rotY: 0.52, tiltX: 0.04, warmth: 0.15 },
      { x: 395, y: 9.0, z: 395, sx: 220, sz: 140, rotY: 0.32, tiltX: -0.05, warmth: 0.32 },
      { x: 280, y: 13.5, z: 485, sx: 260, sz: 165, rotY: 0.41, tiltX: 0.03, warmth: 0.2 },
      // Koridor Kayutangan Heritage (subtle warm streetlamp scattering mist)
      { x: -425, y: 7.5, z: 310, sx: 175, sz: 220, rotY: 0.25, tiltX: 0.04, warmth: 0.68 },
      { x: -495, y: 9.5, z: 165, sx: 185, sz: 245, rotY: 0.08, tiltX: -0.04, warmth: 0.72 },
      { x: -505, y: 11.0, z: 10, sx: 185, sz: 230, rotY: -0.05, tiltX: 0.05, warmth: 0.65 },
      { x: -370, y: 13.5, z: -55, sx: 245, sz: 160, rotY: 0.12, tiltX: -0.03, warmth: 0.56 },
      { x: -230, y: 15.0, z: -38, sx: 235, sz: 165, rotY: 0.18, tiltX: 0.04, warmth: 0.54 },
      // Jl. Kertanegara & Stasiun Malang Kota Baru axis
      { x: 165, y: 8.5, z: 35, sx: 225, sz: 165, rotY: -0.14, tiltX: 0.04, warmth: 0.62 },
      { x: 295, y: 10.5, z: 58, sx: 235, sz: 185, rotY: -0.08, tiltX: -0.04, warmth: 0.58 },
      { x: 355, y: 15.5, z: 120, sx: 260, sz: 210, rotY: 0.1, tiltX: 0.03, warmth: 0.48 },
      { x: 240, y: 16.0, z: -90, sx: 270, sz: 195, rotY: -0.25, tiltX: -0.04, warmth: 0.4 },
      // Alun-Alun Tugu & Balai Kota perimeter basin (gently framing without blocking monument)
      { x: 5, y: 11.5, z: 145, sx: 240, sz: 175, rotY: 0.05, tiltX: 0.04, warmth: 0.66 },
      { x: -105, y: 10.0, z: 75, sx: 210, sz: 175, rotY: 0.42, tiltX: -0.03, warmth: 0.58 },
      { x: 110, y: 10.5, z: 95, sx: 215, sz: 175, rotY: -0.35, tiltX: 0.04, warmth: 0.6 },
      { x: 12, y: 14.0, z: -145, sx: 255, sz: 175, rotY: 0.1, tiltX: -0.04, warmth: 0.48 },
      { x: -135, y: 16.5, z: -155, sx: 280, sz: 200, rotY: 0.62, tiltX: 0.03, warmth: 0.35 },
      { x: 145, y: 17.0, z: -175, sx: 285, sz: 205, rotY: -0.52, tiltX: -0.03, warmth: 0.32 },
      // Outer basin nocturnal indigo horizon transition layers
      { x: -340, y: 18.0, z: -260, sx: 360, sz: 260, rotY: 0.3, tiltX: 0.04, warmth: 0.2 },
      { x: 40, y: 19.0, z: -340, sx: 390, sz: 270, rotY: 0.05, tiltX: -0.03, warmth: 0.18 },
      { x: 390, y: 18.5, z: -250, sx: 370, sz: 260, rotY: -0.35, tiltX: 0.04, warmth: 0.18 },
      { x: 470, y: 16.5, z: 195, sx: 350, sz: 255, rotY: 0.2, tiltX: -0.04, warmth: 0.24 },
      { x: -240, y: 17.5, z: 360, sx: 350, sz: 250, rotY: -0.22, tiltX: 0.04, warmth: 0.26 },
      { x: 45, y: 17.0, z: 380, sx: 360, sz: 255, rotY: 0.12, tiltX: -0.04, warmth: 0.25 },
      { x: -560, y: 18.5, z: 120, sx: 340, sz: 290, rotY: 0.05, tiltX: 0.03, warmth: 0.22 },
      { x: 540, y: 19.0, z: -30, sx: 360, sz: 285, rotY: -0.1, tiltX: -0.03, warmth: 0.16 },
    ];

    const phases = new Float32Array(mistSpecs.length);
    const warmths = new Float32Array(mistSpecs.length);
    for (let i = 0; i < mistSpecs.length; i++) {
      phases[i] = i * 1.73;
      warmths[i] = mistSpecs[i].warmth;
    }
    this.volumetricFogGeo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phases, 1));
    this.volumetricFogGeo.setAttribute('aWarmth', new THREE.InstancedBufferAttribute(warmths, 1));

    this.volumetricFogMesh = new THREE.InstancedMesh(
      this.volumetricFogGeo,
      this.volumetricFogMat,
      mistSpecs.length
    );
    this.volumetricFogMesh.name = 'CitywideVolumetricMistLayers';
    this.volumetricFogMesh.frustumCulled = false;

    const mistDummy = new THREE.Object3D();
    for (let i = 0; i < mistSpecs.length; i++) {
      const m = mistSpecs[i];
      mistDummy.position.set(m.x, m.y, m.z);
      mistDummy.rotation.set(m.tiltX, m.rotY, 0);
      mistDummy.scale.set(m.sx, 1, m.sz);
      mistDummy.updateMatrix();
      this.volumetricFogMesh.setMatrixAt(i, mistDummy.matrix);
    }
    this.volumetricFogMesh.instanceMatrix.needsUpdate = true;

    this.volumetricFogGroup.add(this.volumetricFogMesh);
    this.group.add(this.volumetricFogGroup);
  }

  /**
   * Populates instanced colonial heritage streetlamps & asphalt glow decals evenly along:
   * - Jl. Tugu roundabout
   * - Alun-Alun park walkways
   * - Jl. Kertanegara (Tugu -> Stasiun Malang Kota Baru)
   * - Koridor Kayutangan (Jl. Jenderal Basuki Rachmat)
   */
  public initStreetlamps(roads: OsmRoad[] = []): void {
    const placements: LampPlacement[] = [];

    // 1. Jl. Tugu Roundabout (28 evenly spaced heritage lamps along outer road curb)
    for (let i = 0; i < 28; i++) {
      const a = (i / 28) * Math.PI * 2;
      placements.push({
        x: ROUNDABOUT_CENTER_X + Math.cos(a) * STREETLAMP_RADIUS,
        y: 0.14,
        z: ROUNDABOUT_CENTER_Z + Math.sin(a) * STREETLAMP_RADIUS,
        rotY: -a,
        scale: 1.0,
        poolRadius: 14.5,
        poolY: 0.18,
      });
    }

    // 2. Classic Kayutangan-Style Park Lamps lining Alun-Alun Outer Patterned Paving Track (y = 0.14) & Inner Lawn
    // 20 ornate lamps ringing the outer patterned paving jogging track (r = 51.0m)
    for (let i = 0; i < 20; i++) {
      const a = (i / 20) * Math.PI * 2 + Math.PI / 20;
      placements.push({
        x: ROUNDABOUT_CENTER_X + Math.cos(a) * 51.0,
        y: 0.14,
        z: ROUNDABOUT_CENTER_Z + Math.sin(a) * 51.0,
        rotY: -a,
        scale: 0.76,
        poolRadius: 13.5,
        poolY: 0.18,
      });
    }
    // 12 classic colonial park lamps ringing the inner Kolam Teratai promenade & lawn perimeter (r = 22.2m)
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      placements.push({
        x: Math.cos(a) * 22.2,
        y: 0.14,
        z: Math.sin(a) * 22.2,
        rotY: -a,
        scale: 0.72,
        poolRadius: 11.5,
        poolY: 0.18,
      });
    }

    // Helper to sample streetlamps evenly along matching OSM corridor segments
    const sampleCorridorLamps = (
      matchFn: (r: OsmRoad) => boolean,
      spacing: number,
      curbOffset: number,
      bothSides: boolean,
      maxCount: number
    ) => {
      let added = 0;
      const matched = roads.filter(matchFn);
      for (const r of matched) {
        if (added >= maxCount) break;
        for (let i = 0; i < r.points.length - 1; i++) {
          if (added >= maxCount) break;
          const [ax, az] = r.points[i];
          const [bx, bz] = r.points[i + 1];
          const len = Math.hypot(bx - ax, bz - az);
          if (len < 6) continue;

          const nx = -(bz - az) / len;
          const nz = (bx - ax) / len;
          const rotY = Math.atan2(bx - ax, bz - az);
          const steps = Math.max(1, Math.floor(len / spacing));

          for (let s = 0; s < steps; s++) {
            if (added >= maxCount) break;
            const t = (s + 0.5) / steps;
            const px = ax + (bx - ax) * t;
            const pz = az + (bz - az) * t;
            if (px * px + pz * pz > 680 * 680) continue;

            const sides = bothSides ? [-1, 1] : [1];
            for (const side of sides) {
              if (added >= maxCount) break;
              placements.push({
                x: px + nx * side * curbOffset,
                y: 0.22,
                z: pz + nz * side * curbOffset,
                rotY,
                scale: 0.96,
                poolRadius: 14.0,
                poolY: 0.088,
              });
              added++;
            }
          }
        }
      }
    };

    // 3. Jl. Kertanegara (both carriageways from Tugu Roundabout to Stasiun Malang Kota Baru)
    sampleCorridorLamps(
      (r) => Boolean(r.name && r.name.toLowerCase().includes('kertanegara')),
      24,
      6.4,
      false,
      28
    );

    // 4. Koridor Kayutangan Street (Jalan Jenderal Basuki Rachmat, dense heritage lamp rows)
    sampleCorridorLamps(
      (r) => Boolean(r.name && r.name.toLowerCase().includes('basuki')),
      22,
      7.2,
      true,
      36
    );

    const total = placements.length;
    if (total === 0) return;

    this.polesMesh = new THREE.InstancedMesh(this.poleGeo, this.polePbrMat, total);
    this.polesMesh.name = 'HeritageLampPoles';

    this.globesMesh = new THREE.InstancedMesh(this.globeGeo, this.globePbrMat, total);
    this.globesMesh.name = 'HeritageLampGlobes';

    this.poolsMesh = new THREE.InstancedMesh(this.poolGeo, this.poolMat, total);
    this.poolsMesh.name = 'AsphaltLightPools';

    this.haloConesMesh = new THREE.InstancedMesh(this.haloConeGeo, this.haloConeMat, total);
    this.haloConesMesh.name = 'HeritageLampVolumetricHalos';

    this.lampAoMesh = new THREE.InstancedMesh(this.poolGeo, this.lampAoMat, total);
    this.lampAoMesh.name = 'HeritageLampContactAO';

    const dummy = new THREE.Object3D();
    for (let i = 0; i < total; i++) {
      const p = placements[i];
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(0, p.rotY, 0);
      dummy.scale.setScalar(p.scale);
      dummy.updateMatrix();
      this.polesMesh.setMatrixAt(i, dummy.matrix);
      this.globesMesh.setMatrixAt(i, dummy.matrix);
      this.haloConesMesh.setMatrixAt(i, dummy.matrix);

      // Additive warm glow decal sitting cleanly on asphalt/paving right beneath each lamp
      dummy.position.set(p.x, p.poolY, p.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(p.poolRadius, 1, p.poolRadius);
      dummy.updateMatrix();
      this.poolsMesh.setMatrixAt(i, dummy.matrix);

      // Grounded AO contact shadow beneath pole base (strictly separated at y = 0.18 with polygonOffset)
      dummy.position.set(p.x, Math.max(0.18, p.y + 0.04), p.z);
      dummy.scale.set(1.6 * p.scale, 1, 1.6 * p.scale);
      dummy.updateMatrix();
      this.lampAoMesh.setMatrixAt(i, dummy.matrix);
    }

    this.polesMesh.instanceMatrix.needsUpdate = true;
    this.globesMesh.instanceMatrix.needsUpdate = true;
    this.poolsMesh.instanceMatrix.needsUpdate = true;
    this.haloConesMesh.instanceMatrix.needsUpdate = true;
    this.lampAoMesh.instanceMatrix.needsUpdate = true;

    this.lampGeometryGroup.add(
      this.polesMesh,
      this.globesMesh,
      this.poolsMesh,
      this.haloConesMesh,
      this.lampAoMesh
    );
  }

  public initEnvironment(renderer: THREE.WebGLRenderer): void {
    if (this.nightEnvTarget) return;

    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();

    const envScene = new THREE.Scene();
    envScene.background = new THREE.Color(0x060b18);

    const upper = new THREE.Mesh(
      new THREE.SphereGeometry(40, 24, 16),
      new THREE.MeshBasicMaterial({ color: 0x0c1836, side: THREE.BackSide })
    );
    envScene.add(upper);

    const moonDisc = new THREE.Mesh(
      new THREE.SphereGeometry(2.8, 12, 12),
      new THREE.MeshBasicMaterial({ color: 0xdbeafe })
    );
    moonDisc.position.set(16, 24, 12);
    envScene.add(moonDisc);

    // Warm sodium & Kayutangan boulevard horizon ring for realistic wet-asphalt & pond reflections
    const warmRing = new THREE.Mesh(
      new THREE.TorusGeometry(26, 2.5, 8, 32),
      new THREE.MeshBasicMaterial({ color: 0xffb347 })
    );
    warmRing.rotation.x = Math.PI / 2;
    warmRing.position.y = 3.2;
    envScene.add(warmRing);

    const tuguColumnGlow = new THREE.Mesh(
      new THREE.CylinderGeometry(1.2, 2.2, 18, 12),
      new THREE.MeshBasicMaterial({ color: 0xffcf78 })
    );
    tuguColumnGlow.position.set(0, 12, -14);
    envScene.add(tuguColumnGlow);

    this.nightEnvTarget = pmrem.fromScene(envScene, 0.04);
    pmrem.dispose();

    envScene.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        (obj.material as THREE.Material).dispose();
      }
    });
  }

  public applyGraphicStage(
    stage: number,
    scene: THREE.Scene,
    renderer: THREE.WebGLRenderer
  ): void {
    if (!this.nightEnvTarget && stage >= 3) {
      this.initEnvironment(renderer);
    }

    // Heritage streetlamp uniform Stage 1 (Wireframe) / Stage 2 (Flat) / Stage 3+ (PBR)
    if (this.polesMesh && this.globesMesh) {
      if (stage === 1) {
        this.polesMesh.material = this.poleWireMat;
        this.globesMesh.material = this.globeWireMat;
      } else if (stage === 2) {
        this.polesMesh.material = this.poleFlatMat;
        this.globesMesh.material = this.globeFlatMat;
      } else {
        this.polesMesh.material = this.polePbrMat;
        this.globesMesh.material = this.globePbrMat;
      }
    }

    this.globePbrMat.emissiveIntensity = stage >= 4 ? 3.1 : 0.0;
    if (this.poolsMesh) this.poolsMesh.visible = stage >= 4;
    if (this.haloConesMesh) this.haloConesMesh.visible = stage >= 4;
    if (this.lampAoMesh) this.lampAoMesh.visible = stage >= 3;

    if (stage < 4) {
      this.hemiLight.color.setHex(0x94a3b8);
      this.hemiLight.groundColor.setHex(0x0f172a);
      this.hemiLight.intensity = 0.95;

      this.moonLight.color.setHex(0xe2e8f0);
      this.moonLight.intensity = 1.4;
      this.fillLight.intensity = 0.45;
      this.nightLightsGroup.visible = false;
    } else {
      this.hemiLight.color.setHex(0x0b132b);
      this.hemiLight.groundColor.setHex(0x05070e);
      this.hemiLight.intensity = 1.15;

      this.moonLight.color.setHex(0x9ec5ff);
      this.moonLight.intensity = 0.95;
      this.fillLight.intensity = 0.14;
      this.nightLightsGroup.visible = true;
    }

    const shadowsActive = stage >= 5;
    renderer.shadowMap.enabled = shadowsActive;
    this.moonLight.castShadow = shadowsActive;

    if (stage >= 6) {
      scene.fog = this.nightFog;
      scene.background = this.nightBg;
      this.volumetricFogGroup.visible = true;
    } else {
      scene.fog = null;
      scene.background = this.neutralBg;
      this.volumetricFogGroup.visible = false;
    }

    this.skyGroup.visible = stage >= 7;

    if (stage >= 3 && this.nightEnvTarget) {
      scene.environment = this.nightEnvTarget.texture;
      scene.environmentIntensity = stage >= 9 ? 1.2 : 0.72;
    } else {
      scene.environment = null;
    }
  }

  public update(elapsed: number): void {
    this.haloConeMat.uniforms.uTime.value = elapsed;
    this.volumetricFogMat.uniforms.uTime.value = elapsed;
    if (this.skyGroup.visible) {
      this.starField.rotation.y = elapsed * 0.003;
      this.starMat.opacity = 0.8 + Math.sin(elapsed * 1.8) * 0.1;
    }
  }

  public dispose(): void {
    this.nightEnvTarget?.dispose();
    this.poleGeo.dispose();
    this.globeGeo.dispose();
    this.poolGeo.dispose();
    this.haloConeGeo.dispose();
    this.volumetricFogGeo.dispose();
    this.volumetricFogMat.dispose();
    this.poolTexture.dispose();
    this.aoTexture.dispose();
    this.polePbrMat.dispose();
    this.poleFlatMat.dispose();
    this.poleWireMat.dispose();
    this.globePbrMat.dispose();
    this.globeFlatMat.dispose();
    this.globeWireMat.dispose();
    this.poolMat.dispose();
    this.haloConeMat.dispose();
    this.lampAoMat.dispose();
    this.skyDome.geometry.dispose();
    (this.skyDome.material as THREE.Material).dispose();
    this.starField.geometry.dispose();
    this.starMat.dispose();
  }
}
