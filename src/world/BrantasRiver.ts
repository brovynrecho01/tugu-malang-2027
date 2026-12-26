import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { createWaterNormalTexture } from './Landmarks';

// ============================================================================
// PILLAR 1 & 2: SHARED HALF-RES PLANAR REFLECTION + DUAL-PHASE FLOW-MAP ENGINE
// ============================================================================

export class PlanarReflector {
  public readonly renderTarget: THREE.WebGLRenderTarget;
  public readonly textureMatrix = new THREE.Matrix4();
  public readonly planeY: number;

  private readonly ownedMeshes = new Set<THREE.Object3D>();
  private readonly virtualCamera = new THREE.PerspectiveCamera();
  private readonly lookAtPos = new THREE.Vector3();
  private readonly camPos = new THREE.Vector3();
  private readonly camTarget = new THREE.Vector3();
  private readonly camUp = new THREE.Vector3();
  private readonly biasMatrix = new THREE.Matrix4().set(
    0.5, 0.0, 0.0, 0.5,
    0.0, 0.5, 0.0, 0.5,
    0.0, 0.0, 0.5, 0.5,
    0.0, 0.0, 0.0, 1.0
  );

  constructor(planeY: number, resolution = 512) {
    this.planeY = planeY;
    this.renderTarget = new THREE.WebGLRenderTarget(resolution, resolution, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      generateMipmaps: false,
      depthBuffer: true,
      type: THREE.UnsignedByteType,
    });
  }

  /**
   * Registers any reflective mesh sampling this reflector's renderTarget so it is
   * guaranteed to be hidden during the reflection pass (preventing WebGL feedback loops).
   */
  public registerMesh(mesh: THREE.Object3D): void {
    this.ownedMeshes.add(mesh);
  }

  /**
   * Renders an inverted-camera reflection pass into the half-resolution WebGLRenderTarget.
   * Automatically hides all registered & caller-supplied reflective meshes to prevent feedback loops.
   */
  public renderReflection(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    mainCamera: THREE.PerspectiveCamera,
    hideMeshes: THREE.Object3D[]
  ): void {
    mainCamera.updateMatrixWorld();

    // Mirror camera position, look-at target, and up vector across horizontal plane y = planeY
    this.camPos.setFromMatrixPosition(mainCamera.matrixWorld);
    if (this.camPos.y <= this.planeY + 0.05) return;

    this.lookAtPos.set(0, 0, -1).applyQuaternion(mainCamera.quaternion).add(this.camPos);
    this.camUp.set(0, 1, 0).applyQuaternion(mainCamera.quaternion);

    this.virtualCamera.position.set(this.camPos.x, 2 * this.planeY - this.camPos.y, this.camPos.z);
    this.camTarget.set(this.lookAtPos.x, 2 * this.planeY - this.lookAtPos.y, this.lookAtPos.z);
    this.virtualCamera.up.set(this.camUp.x, -this.camUp.y, this.camUp.z);
    this.virtualCamera.fov = mainCamera.fov;
    this.virtualCamera.aspect = mainCamera.aspect;
    this.virtualCamera.near = mainCamera.near;
    this.virtualCamera.far = mainCamera.far;
    this.virtualCamera.updateProjectionMatrix();
    this.virtualCamera.lookAt(this.camTarget);
    this.virtualCamera.updateMatrixWorld();

    // Texture projection matrix maps world vertex -> reflection RT UV
    this.textureMatrix.copy(this.biasMatrix);
    this.textureMatrix.multiply(this.virtualCamera.projectionMatrix);
    this.textureMatrix.multiply(this.virtualCamera.matrixWorldInverse);

    const hiddenList: Array<{ obj: THREE.Object3D; prev: boolean }> = [];
    const seen = new Set<THREE.Object3D>();
    for (const m of this.ownedMeshes) {
      if (seen.has(m)) continue;
      seen.add(m);
      hiddenList.push({ obj: m, prev: m.visible });
      m.visible = false;
    }
    for (const m of hideMeshes) {
      if (seen.has(m)) continue;
      seen.add(m);
      hiddenList.push({ obj: m, prev: m.visible });
      m.visible = false;
    }

    const prevTarget = renderer.getRenderTarget();
    const prevShadows = renderer.shadowMap.enabled;
    try {
      renderer.shadowMap.enabled = false; // Skip shadow-map re-render inside reflection pass for 60 FPS
      renderer.setRenderTarget(this.renderTarget);
      renderer.clear();
      renderer.render(scene, this.virtualCamera);
    } finally {
      renderer.setRenderTarget(prevTarget);
      renderer.shadowMap.enabled = prevShadows;
      for (const entry of hiddenList) {
        entry.obj.visible = entry.prev;
      }
    }
  }

  public dispose(): void {
    this.ownedMeshes.clear();
    this.renderTarget.dispose();
  }
}

/**
 * Creates a procedural Canvas 2D flow map encoding smooth river/pond flow direction vectors in RG:
 * - River mode: flows steadily along +V with gentle sinusoidal meanders and obstacle deflection
 * - Pond mode: gentle concentric outward/rotational ripple flow around Monumen Tugu center
 */
export function createFlowMapTexture(mode: 'river' | 'pond'): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const data = img.data;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      let fx = 0;
      let fy = 0;

      if (mode === 'river') {
        // Primary downstream advection along +V, faster in center channel, deflecting gently near piers
        const bankFactor = 0.45 + 0.55 * Math.sin(u * Math.PI);
        fx = Math.sin(v * Math.PI * 6 + u * Math.PI * 2) * 0.22;
        fy = bankFactor * 0.85;

        // Bridge pier deflection eddies near mid-channel
        for (const [pu, pv] of [
          [0.36, 0.5],
          [0.64, 0.5],
        ]) {
          const dx = u - pu;
          const dy = v - pv;
          const d2 = dx * dx + dy * dy + 0.0025;
          if (d2 < 0.025) {
            fx += (dx / d2) * 0.012;
            fy *= 0.65;
          }
        }
      } else {
        // Gentle concentric + slight swirl flow radiating from Tugu monument base
        const dx = u - 0.5;
        const dy = v - 0.5;
        const dist = Math.hypot(dx, dy) || 1;
        fx = (dx / dist) * 0.45 - (dy / dist) * 0.35;
        fy = (dy / dist) * 0.45 + (dx / dist) * 0.35;
      }

      const idx = (y * size + x) * 4;
      data[idx] = Math.round(THREE.MathUtils.clamp(fx * 0.5 + 0.5, 0, 1) * 255);
      data[idx + 1] = Math.round(THREE.MathUtils.clamp(fy * 0.5 + 0.5, 0, 1) * 255);
      data[idx + 2] = 128;
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Creates a custom GLSL Planar Reflection + Schlick Fresnel + Dual-Phase UV Advection Flow-Map shader.
 */
export function createPlanarFlowWaterMaterial(params: {
  reflector: PlanarReflector;
  normalMap: THREE.Texture;
  flowMap: THREE.Texture;
  deepColor: number;
  shallowColor: number;
  tileScale: THREE.Vector2;
  flowSpeed: number;
  flowStrength: number;
  distortStrength: number;
  opacity?: number;
  polygonOffset?: boolean;
}): THREE.ShaderMaterial {
  const isTranslucent = (params.opacity ?? 1.0) < 1.0;
  return new THREE.ShaderMaterial({
    transparent: isTranslucent,
    depthWrite: !isTranslucent,
    polygonOffset: params.polygonOffset ?? isTranslucent,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
    uniforms: {
      uReflectTex: { value: params.reflector.renderTarget.texture },
      uTextureMatrix: { value: params.reflector.textureMatrix },
      uNormalMap: { value: params.normalMap },
      uFlowMap: { value: params.flowMap },
      uTime: { value: 0 },
      uTileScale: { value: params.tileScale },
      uFlowSpeed: { value: params.flowSpeed },
      uFlowStrength: { value: params.flowStrength },
      uDistort: { value: params.distortStrength },
      uDeepColor: { value: new THREE.Color(params.deepColor) },
      uShallowColor: { value: new THREE.Color(params.shallowColor) },
      uMoonDir: { value: new THREE.Vector3(0.42, 0.72, 0.32).normalize() },
      uOpacity: { value: params.opacity ?? 1.0 },
    },
    vertexShader: /* glsl */ `
      uniform mat4 uTextureMatrix;
      varying vec2 vUv;
      varying vec4 vReflectCoord;
      varying vec3 vWorldPos;

      void main() {
        vUv = uv;
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        vReflectCoord = uTextureMatrix * worldPos;
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uReflectTex;
      uniform sampler2D uNormalMap;
      uniform sampler2D uFlowMap;
      uniform float uTime;
      uniform vec2 uTileScale;
      uniform float uFlowSpeed;
      uniform float uFlowStrength;
      uniform float uDistort;
      uniform vec3 uDeepColor;
      uniform vec3 uShallowColor;
      uniform vec3 uMoonDir;
      uniform float uOpacity;

      varying vec2 vUv;
      varying vec4 vReflectCoord;
      varying vec3 vWorldPos;

      void main() {
        // Dual-phase UV advection flow-map sampling (NaN-safe, zero stretching)
        vec2 flow = texture2D(uFlowMap, vUv).rg * 2.0 - 1.0;
        float phase0 = fract(uTime * uFlowSpeed);
        float phase1 = fract(uTime * uFlowSpeed + 0.5);
        float blend = abs(0.5 - phase0) * 2.0;

        vec2 baseUv = vUv * uTileScale;
        vec3 n0 = texture2D(uNormalMap, baseUv - flow * phase0 * uFlowStrength).rgb * 2.0 - 1.0;
        vec3 n1 = texture2D(uNormalMap, baseUv - flow * phase1 * uFlowStrength).rgb * 2.0 - 1.0;
        vec3 tangentN = normalize(mix(n0, n1, blend) + vec3(0.00001));

        // Perturbed world-space water normal (Y-up) with zero-length guards
        vec3 N = normalize(vec3(tangentN.x * 0.28, 1.0, tangentN.y * 0.28) + vec3(0.00001));
        vec3 V = normalize(cameraPosition - vWorldPos + vec3(0.00001));

        // Schlick Fresnel reflection weighting (pow base strictly > 0.0001)
        float NdotV = clamp(dot(N, V), 0.0, 1.0);
        float fresnel = 0.08 + 0.92 * pow(max(1.0 - NdotV, 0.0001), 4.2);

        // Projective planar reflection UV with ripple distortion
        float safeW = max(vReflectCoord.w, 0.0001);
        vec2 projUv = vReflectCoord.xy / safeW;
        vec2 distUv = clamp(projUv + tangentN.xy * uDistort, 0.002, 0.998);
        vec3 reflColor = clamp(texture2D(uReflectTex, distUv).rgb, 0.0, 8.0);

        // Crisp moonlit specular water sparkle (clamped dot + safe pow base)
        vec3 H = normalize(uMoonDir + V + vec3(0.00001));
        float NdotH = clamp(dot(N, H), 0.0, 1.0);
        float spec = pow(max(NdotH, 0.0001), 96.0) * 0.85;

        vec3 waterBody = mix(uDeepColor, uShallowColor, clamp(0.35 + 0.25 * tangentN.z, 0.0, 1.0));
        vec3 finalColor = mix(waterBody, reflColor * 1.15, clamp(fresnel * 0.92 + 0.16, 0.0, 0.95));
        finalColor += vec3(0.75, 0.86, 1.0) * spec;

        gl_FragColor = vec4(clamp(finalColor, 0.0, 10.0), clamp(uOpacity, 0.0, 1.0));
      }
    `,
  });
}

// ============================================================================
// PROCEDURAL PBR TEXTURES FOR KAMPUNG TRIDI & JODIPAN (PILLAR 6)
// ============================================================================

function createPaintedPlasterTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  // White base tinted per-instance via InstancedMesh.setColorAt
  ctx.fillStyle = '#efefef';
  ctx.fillRect(0, 0, size, size);

  let seed = 314159;
  const rand = (): number => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967295;
  };
  for (let i = 0; i < 3800; i++) {
    const x = Math.floor(rand() * size);
    const y = Math.floor(rand() * size);
    ctx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.16)' : 'rgba(20,24,36,0.12)';
    ctx.fillRect(x, y, 3, 2);
  }

  // Painted masonry courses & wooden shutter window details
  ctx.fillStyle = 'rgba(15, 23, 42, 0.55)';
  ctx.fillRect(36, 68, 56, 74);
  ctx.fillRect(164, 68, 56, 74);
  ctx.fillStyle = 'rgba(255, 224, 158, 0.85)'; // Warm lit interior pane accent
  ctx.fillRect(42, 74, 44, 62);
  ctx.fillRect(170, 74, 44, 62);

  // Ground contact AO band baked into bottom of texture (Pillar 5)
  const ao = ctx.createLinearGradient(0, size - 44, 0, size);
  ao.addColorStop(0, 'rgba(0,0,0,0)');
  ao.addColorStop(1, 'rgba(5,8,15,0.62)');
  ctx.fillStyle = ao;
  ctx.fillRect(0, size - 44, size, 44);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

function createCorrugatedRoofTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#e5e5e5';
  ctx.fillRect(0, 0, size, size);
  for (let x = 0; x < size; x += 8) {
    ctx.fillStyle = 'rgba(15, 20, 32, 0.28)';
    ctx.fillRect(x, 0, 3, size);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.24)';
    ctx.fillRect(x + 3, 0, 2, size);
  }
  for (let y = 0; y < size; y += 24) {
    ctx.fillStyle = 'rgba(15, 20, 32, 0.22)';
    ctx.fillRect(0, y, size, 2);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createSoftMistTexture(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
  grad.addColorStop(0.0, 'rgba(210, 228, 255, 0.85)');
  grad.addColorStop(0.45, 'rgba(160, 195, 240, 0.32)');
  grad.addColorStop(1.0, 'rgba(120, 160, 220, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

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
  z: number
): void {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(x, y, z);
  bucket.push(prepGeo(g));
}

interface SwappableObj {
  mesh: THREE.Mesh;
  wireframe: THREE.Material;
  flat: THREE.Material;
  pbr: THREE.Material;
}

/**
 * Sungai Brantas Carved River Valley, Dual-Phase Flow-Map Planar Reflection Water,
 * Illuminated Pedestrian/Road Bridge, Mist Particles, and Twin-Bank Villages:
 * - North Bank: Kampung Tridi (terraced colorful hillside houses)
 * - South Bank: Kampung Warna-Warni Jodipan (terraced colorful hillside houses)
 */
export class BrantasRiver {
  public readonly group = new THREE.Group();
  public readonly reflector: PlanarReflector;
  public readonly riverCurve: THREE.CatmullRomCurve3;

  private waterMesh: THREE.Mesh | null = null;
  private mistPoints: THREE.Points | null = null;
  private mistPosAttr: THREE.BufferAttribute | null = null;
  private readonly mistData: Array<{ t: number; lateral: number; y: number; speed: number; phase: number }> = [];

  private readonly swappable: SwappableObj[] = [];
  private readonly ownedMaterials: THREE.Material[] = [];

  private readonly normalMap: THREE.CanvasTexture;
  private readonly flowMap: THREE.CanvasTexture;
  private readonly plasterTex: THREE.CanvasTexture;
  private readonly roofTex: THREE.CanvasTexture;
  private readonly mistTex: THREE.CanvasTexture;

  private readonly waterFlowReflectMat: THREE.ShaderMaterial;
  private readonly waterPbrMat: THREE.MeshStandardMaterial;
  private readonly waterFlatMat: THREE.MeshStandardMaterial;
  private readonly waterWireMat: THREE.MeshBasicMaterial;

  private readonly matBankPbr: THREE.MeshStandardMaterial;
  private readonly matPlasterInstancedPbr: THREE.MeshStandardMaterial;
  private readonly matRoofInstancedPbr: THREE.MeshStandardMaterial;
  private readonly matInstancedFlat: THREE.MeshStandardMaterial;
  private readonly matInstancedWire: THREE.MeshBasicMaterial;
  private readonly matWarmAlleyPbr: THREE.MeshStandardMaterial;
  private readonly matBridgeDeckPbr: THREE.MeshStandardMaterial;
  private readonly matBridgeNeonPbr: THREE.MeshStandardMaterial;

  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpTan = new THREE.Vector3();
  private readonly tmpRight = new THREE.Vector3();
  private readonly up = new THREE.Vector3(0, 1, 0);

  constructor() {
    this.group.name = 'SungaiBrantasAndJodipan';

    // Real OSM course of Sungai Brantas cutting between Kampung Tridi (North) & Jodipan (South)
    this.riverCurve = new THREE.CatmullRomCurve3(
      [
        new THREE.Vector3(118, -1.6, 372),
        new THREE.Vector3(162, -1.6, 456),
        new THREE.Vector3(198, -1.6, 496),
        new THREE.Vector3(256, -1.6, 504), // Bridge & Twin-Bank heart
        new THREE.Vector3(316, -1.6, 536),
        new THREE.Vector3(378, -1.6, 616),
      ],
      false,
      'centripetal',
      0.5
    );

    this.reflector = new PlanarReflector(-1.6, 384);
    this.normalMap = createWaterNormalTexture();
    this.flowMap = createFlowMapTexture('river');
    this.plasterTex = createPaintedPlasterTexture();
    this.roofTex = createCorrugatedRoofTexture();
    this.mistTex = createSoftMistTexture();

    this.waterFlowReflectMat = createPlanarFlowWaterMaterial({
      reflector: this.reflector,
      normalMap: this.normalMap,
      flowMap: this.flowMap,
      deepColor: 0x051324,
      shallowColor: 0x0c2842,
      tileScale: new THREE.Vector2(3.5, 22.0),
      flowSpeed: 0.24,
      flowStrength: 0.72,
      distortStrength: 0.045,
    });

    this.waterPbrMat = new THREE.MeshStandardMaterial({
      color: 0x09223a,
      roughness: 0.24,
      metalness: 0.45,
    });
    this.waterFlatMat = new THREE.MeshStandardMaterial({
      color: 0x15406b,
      roughness: 0.6,
      metalness: 0.1,
      flatShading: true,
    });
    this.waterWireMat = new THREE.MeshBasicMaterial({
      color: 0x0ea5e9,
      wireframe: true,
    });

    this.matBankPbr = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.92,
      metalness: 0.04,
      flatShading: true,
    });

    this.matPlasterInstancedPbr = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: this.plasterTex,
      roughness: 0.74,
      metalness: 0.05,
    });
    this.matRoofInstancedPbr = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: this.roofTex,
      roughness: 0.68,
      metalness: 0.14,
    });
    this.matInstancedFlat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.92,
      metalness: 0.0,
      flatShading: true,
    });
    this.matInstancedWire = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      wireframe: true,
    });

    this.matWarmAlleyPbr = new THREE.MeshStandardMaterial({
      color: 0xffe4b3,
      emissive: new THREE.Color(0xffb84d),
      emissiveIntensity: 1.9,
      roughness: 0.2,
      metalness: 0.05,
      toneMapped: false,
    });

    this.matBridgeDeckPbr = new THREE.MeshStandardMaterial({
      color: 0x384152,
      roughness: 0.62,
      metalness: 0.25,
    });

    this.matBridgeNeonPbr = new THREE.MeshStandardMaterial({
      color: 0xfff0b3,
      emissive: new THREE.Color(0xffb703),
      emissiveIntensity: 2.6,
      roughness: 0.2,
      metalness: 0.3,
      toneMapped: false,
    });

    this.ownedMaterials.push(
      this.waterFlowReflectMat,
      this.waterPbrMat,
      this.waterFlatMat,
      this.waterWireMat,
      this.matBankPbr,
      this.matPlasterInstancedPbr,
      this.matRoofInstancedPbr,
      this.matInstancedFlat,
      this.matInstancedWire,
      this.matWarmAlleyPbr,
      this.matBridgeDeckPbr,
      this.matBridgeNeonPbr
    );
  }

  public build(): void {
    this.buildCarvedRiverAndBanks();
    this.buildTwinBankColorfulVillages();
    this.buildBrantasBridges();
    this.buildRiverMistParticles();
  }

  private registerMesh(
    mesh: THREE.Mesh,
    wire: THREE.Material,
    flat: THREE.Material,
    pbr: THREE.Material
  ): void {
    this.swappable.push({ mesh, wireframe: wire, flat, pbr });
  }

  /**
   * Builds the carved Sungai Brantas water ribbon (y = -1.6m) AND noise-displaced
   * terraced riverbanks rising cleanly on both North (Kampung Tridi) & South (Jodipan) shores.
   */
  private buildCarvedRiverAndBanks(): void {
    const lengthSteps = 64;
    const riverHalfW = 13.5;

    // 1. Water Ribbon Geometry with continuous UVs (u: bank-to-bank, v: downstream)
    const wPos: number[] = [];
    const wNorm: number[] = [];
    const wUv: number[] = [];

    const samples: Array<{ pt: THREE.Vector3; right: THREE.Vector3; v: number }> = [];
    for (let i = 0; i <= lengthSteps; i++) {
      const t = i / lengthSteps;
      const pt = this.riverCurve.getPointAt(t);
      const tan = this.riverCurve.getTangentAt(t).normalize();
      const right = new THREE.Vector3().crossVectors(this.up, tan).normalize();
      samples.push({ pt, right, v: t });
    }

    for (let i = 0; i < lengthSteps; i++) {
      const s0 = samples[i];
      const s1 = samples[i + 1];

      const l0x = s0.pt.x - s0.right.x * riverHalfW;
      const l0z = s0.pt.z - s0.right.z * riverHalfW;
      const r0x = s0.pt.x + s0.right.x * riverHalfW;
      const r0z = s0.pt.z + s0.right.z * riverHalfW;

      const l1x = s1.pt.x - s1.right.x * riverHalfW;
      const l1z = s1.pt.z - s1.right.z * riverHalfW;
      const r1x = s1.pt.x + s1.right.x * riverHalfW;
      const r1z = s1.pt.z + s1.right.z * riverHalfW;

      const push = (x: number, z: number, u: number, v: number) => {
        wPos.push(x, -1.6, z);
        wNorm.push(0, 1, 0);
        wUv.push(u, v);
      };

      push(l0x, l0z, 0, s0.v);
      push(l1x, l1z, 0, s1.v);
      push(r0x, r0z, 1, s0.v);

      push(r0x, r0z, 1, s0.v);
      push(l1x, l1z, 0, s1.v);
      push(r1x, r1z, 1, s1.v);
    }

    const waterGeo = new THREE.BufferGeometry();
    waterGeo.setAttribute('position', new THREE.Float32BufferAttribute(wPos, 3));
    waterGeo.setAttribute('normal', new THREE.Float32BufferAttribute(wNorm, 3));
    waterGeo.setAttribute('uv', new THREE.Float32BufferAttribute(wUv, 2));

    this.waterMesh = new THREE.Mesh(waterGeo, this.waterFlowReflectMat);
    this.waterMesh.name = 'SungaiBrantasWater';
    this.reflector.registerMesh(this.waterMesh);
    this.group.add(this.waterMesh);

    // 2. Displaced Valley Riverbanks (Pillar 4: Procedural Noise Vertex Displacement!)
    const crossOffsets = [-56, -40, -26, -15.5, -12.5, 12.5, 15.5, 26, 40, 56];
    const baseHeights = [0.1, 8.8, 5.2, 1.4, -2.4, -2.4, 1.4, 5.2, 8.8, 0.1];
    const bankColorWet = new THREE.Color(0x141d1c);
    const bankColorRock = new THREE.Color(0x28313b);
    const bankColorGrass = new THREE.Color(0x163d25);

    const bPos: number[] = [];
    const bCol: number[] = [];

    const grid: Array<Array<{ x: number; y: number; z: number; c: THREE.Color }>> = [];
    for (let i = 0; i <= lengthSteps; i++) {
      const s = samples[i];
      const row: Array<{ x: number; y: number; z: number; c: THREE.Color }> = [];
      for (let j = 0; j < crossOffsets.length; j++) {
        const off = crossOffsets[j];
        const x = s.pt.x + s.right.x * off;
        const z = s.pt.z + s.right.z * off;

        // Multi-octave procedural vertex displacement along hillsides (zero displacement at outer rim y=0.1)
        const edgeFade = j === 0 || j === crossOffsets.length - 1 ? 0 : 1;
        const n =
          (Math.sin(x * 0.08 + z * 0.07) * 0.55 +
            Math.cos(x * 0.17 - z * 0.13) * 0.35 +
            Math.sin(x * 0.31 + z * 0.27) * 0.18) *
          1.35 *
          edgeFade;

        // Taper hillside smoothly down near ends of river curve so it blends into city terrain
        const endFade = Math.sin(s.v * Math.PI);
        const y =
          baseHeights[j] < 0
            ? baseHeights[j]
            : baseHeights[j] * (0.25 + 0.75 * endFade) + n * endFade;

        const c = new THREE.Color();
        if (y < 0.2) {
          c.copy(bankColorWet);
        } else if (y < 3.6) {
          c.lerpColors(bankColorRock, bankColorGrass, (y - 0.2) / 3.4);
        } else {
          c.copy(bankColorGrass);
        }
        row.push({ x, y, z, c });
      }
      grid.push(row);
    }

    const pushV = (v: { x: number; y: number; z: number; c: THREE.Color }) => {
      bPos.push(v.x, v.y, v.z);
      bCol.push(v.c.r, v.c.g, v.c.b);
    };

    for (let i = 0; i < lengthSteps; i++) {
      for (let j = 0; j < crossOffsets.length - 1; j++) {
        if (j === 4) continue; // Skip center river water gap between -12.5 and +12.5
        const a = grid[i][j];
        const b = grid[i + 1][j];
        const c = grid[i][j + 1];
        const d = grid[i + 1][j + 1];

        pushV(a); pushV(b); pushV(c);
        pushV(c); pushV(b); pushV(d);
      }
    }

    const bankGeo = new THREE.BufferGeometry();
    bankGeo.setAttribute('position', new THREE.Float32BufferAttribute(bPos, 3));
    bankGeo.setAttribute('color', new THREE.Float32BufferAttribute(bCol, 3));
    bankGeo.computeVertexNormals();

    const bankMesh = new THREE.Mesh(bankGeo, this.matBankPbr);
    bankMesh.name = 'SungaiBrantasDisplacedBanks';
    bankMesh.receiveShadow = true;
    this.group.add(bankMesh);

    const bankWire = new THREE.MeshBasicMaterial({ color: 0x22c55e, wireframe: true });
    const bankFlat = new THREE.MeshStandardMaterial({ color: 0x214a32, flatShading: true });
    this.ownedMaterials.push(bankWire, bankFlat);
    this.registerMesh(bankMesh, bankWire, bankFlat, this.matBankPbr);
  }

  /**
   * Builds dense terraced colorful houses on BOTH banks of Sungai Brantas:
   * - North Bank: Kampung Tridi (80 terraced colorful houses)
   * - South Bank: Kampung Warna-Warni Jodipan (80 terraced colorful houses)
   * Complete with procedural painted plaster, corrugated roof tiles, and warm night-lit alleys.
   */
  private buildTwinBankColorfulVillages(): void {
    const houseCount = 160; // 80 North Bank (Kampung Tridi) + 80 South Bank (Jodipan)

    const wallGeo = new THREE.BoxGeometry(5.2, 4.9, 5.0);
    wallGeo.translate(0, 2.45, 0);

    const roofGeo = new THREE.ConeGeometry(4.1, 1.9, 4);
    roofGeo.rotateY(Math.PI / 4);
    roofGeo.translate(0, 5.85, 0);

    const alleyLightGeo = new THREE.BoxGeometry(1.1, 0.35, 0.35);
    alleyLightGeo.translate(0, 2.4, 2.58);

    const walls = new THREE.InstancedMesh(wallGeo, this.matPlasterInstancedPbr, houseCount);
    walls.name = 'BrantasTwinBankWalls';
    walls.castShadow = true;
    walls.receiveShadow = true;

    const roofs = new THREE.InstancedMesh(roofGeo, this.matRoofInstancedPbr, houseCount);
    roofs.name = 'BrantasTwinBankRoofs';
    roofs.castShadow = true;

    const alleyLights = new THREE.InstancedMesh(alleyLightGeo, this.matWarmAlleyPbr, houseCount);
    alleyLights.name = 'BrantasWarmAlleyLights';

    const vividPalette = [
      new THREE.Color(0xff4d6d), // Coral red
      new THREE.Color(0xffbe0b), // Canary yellow
      new THREE.Color(0x00bbf9), // Sky cyan
      new THREE.Color(0x00f5d4), // Mint turquoise
      new THREE.Color(0xfb5607), // Tangerine orange
      new THREE.Color(0x9b5de5), // Vivid violet
      new THREE.Color(0x38b000), // Lime emerald
      new THREE.Color(0xff006e), // Hot magenta
      new THREE.Color(0x3a86ff), // Cobalt blue
    ];

    let seed = 882027;
    const rand = (): number => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967295;
    };

    const dummy = new THREE.Object3D();
    for (let i = 0; i < houseCount; i++) {
      // Split evenly: 0..79 = North Bank (Kampung Tridi), 80..159 = South Bank (Jodipan)
      const isNorthBank = i < 80;
      const side = isNorthBank ? 1 : -1;
      const localIdx = isNorthBank ? i : i - 80;

      const tier = Math.floor(localIdx / 20); // 4 rising terraces uphill from river edge
      const slot = localIdx % 20;
      const t = 0.24 + (slot / 19) * 0.56 + (rand() - 0.5) * 0.014;

      this.riverCurve.getPointAt(THREE.MathUtils.clamp(t, 0.15, 0.88), this.tmpPos);
      this.riverCurve.getTangentAt(THREE.MathUtils.clamp(t, 0.15, 0.88), this.tmpTan).normalize();
      this.tmpRight.crossVectors(this.up, this.tmpTan).normalize();

      const bankOffset = 17.5 + tier * 6.8 + (rand() - 0.5) * 1.4;
      const x = this.tmpPos.x + this.tmpRight.x * side * bankOffset;
      const z = this.tmpPos.z + this.tmpRight.z * side * bankOffset;
      const baseElev = 0.9 + tier * 2.25;

      const sx = 0.82 + rand() * 0.42;
      const sy = 0.78 + rand() * 0.48;
      const sz = 0.82 + rand() * 0.42;

      // Orient house fronts toward the Sungai Brantas river canyon
      const faceAngle = Math.atan2(-this.tmpRight.x * side, -this.tmpRight.z * side);
      dummy.position.set(x, baseElev, z);
      dummy.rotation.set(0, faceAngle + (rand() - 0.5) * 0.2, 0);
      dummy.scale.set(sx, sy, sz);
      dummy.updateMatrix();

      walls.setMatrixAt(i, dummy.matrix);
      walls.setColorAt(i, vividPalette[Math.floor(rand() * vividPalette.length)]);

      roofs.setMatrixAt(i, dummy.matrix);
      roofs.setColorAt(i, vividPalette[Math.floor(rand() * vividPalette.length)]);

      alleyLights.setMatrixAt(i, dummy.matrix);
    }

    walls.instanceMatrix.needsUpdate = true;
    if (walls.instanceColor) walls.instanceColor.needsUpdate = true;
    roofs.instanceMatrix.needsUpdate = true;
    if (roofs.instanceColor) roofs.instanceColor.needsUpdate = true;
    alleyLights.instanceMatrix.needsUpdate = true;

    const alleyWire = new THREE.MeshBasicMaterial({ color: 0xfbbf24, wireframe: true });
    const alleyFlat = new THREE.MeshStandardMaterial({ color: 0xf59e0b, flatShading: true });
    this.ownedMaterials.push(alleyWire, alleyFlat);

    this.group.add(walls, roofs, alleyLights);
    this.registerMesh(walls, this.matInstancedWire, this.matInstancedFlat, this.matPlasterInstancedPbr);
    this.registerMesh(roofs, this.matInstancedWire, this.matInstancedFlat, this.matRoofInstancedPbr);
    this.registerMesh(alleyLights, alleyWire, alleyFlat, this.matWarmAlleyPbr);
  }

  /**
   * Spans Sungai Brantas with the iconic illuminated Jembatan Kaca Ngalam (glass pedestrian bridge)
   * connecting Kampung Tridi (North Bank) to Kampung Warna-Warni Jodipan (South Bank), plus road bridge piers.
   */
  private buildBrantasBridges(): void {
    const bridgeCenter = this.riverCurve.getPointAt(0.54);
    const tan = this.riverCurve.getTangentAt(0.54).normalize();
    const spanAngle = Math.atan2(tan.x, tan.z) + Math.PI * 0.5;

    const bridgeGroup = new THREE.Group();
    bridgeGroup.position.set(bridgeCenter.x, 7.2, bridgeCenter.z);
    bridgeGroup.rotation.y = spanAngle;

    const deckParts: THREE.BufferGeometry[] = [];
    const neonParts: THREE.BufferGeometry[] = [];

    // Pedestrian Glass Bridge Deck & piers down into river canyon
    addBox(deckParts, 3.8, 0.65, 48, 0, 0, 0);
    addBox(deckParts, 4.4, 9.6, 2.8, 0, -4.8, -19);
    addBox(deckParts, 4.4, 9.6, 2.8, 0, -4.8, 19);

    // Illuminated twin parabolic golden-amber arch ribs & LED side rails
    const archCurve = new THREE.QuadraticBezierCurve3(
      new THREE.Vector3(0, 0.2, -22),
      new THREE.Vector3(0, 12.2, 0),
      new THREE.Vector3(0, 0.2, 22)
    );
    for (const side of [-1.9, 1.9]) {
      const arch = new THREE.TubeGeometry(archCurve, 24, 0.3, 6, false);
      arch.translate(side, 0, 0);
      neonParts.push(prepGeo(arch));
      addBox(neonParts, 0.2, 0.32, 46, side, 1.1, 0);
    }
    for (let t = 0.2; t <= 0.81; t += 0.15) {
      const pt = archCurve.getPoint(t);
      addBox(neonParts, 4.0, 0.2, 0.2, 0, pt.y, pt.z);
    }

    const mergedDeck = mergeGeometries(deckParts, false);
    for (const p of deckParts) p.dispose();
    if (mergedDeck) {
      const mesh = new THREE.Mesh(mergedDeck, this.matBridgeDeckPbr);
      mesh.name = 'BrantasBridgeDeck';
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      bridgeGroup.add(mesh);

      const wire = new THREE.MeshBasicMaterial({ color: 0x64748b, wireframe: true });
      const flat = new THREE.MeshStandardMaterial({ color: 0x475569, flatShading: true });
      this.ownedMaterials.push(wire, flat);
      this.registerMesh(mesh, wire, flat, this.matBridgeDeckPbr);
    }

    const mergedNeon = mergeGeometries(neonParts, false);
    for (const p of neonParts) p.dispose();
    if (mergedNeon) {
      const mesh = new THREE.Mesh(mergedNeon, this.matBridgeNeonPbr);
      mesh.name = 'BrantasBridgeIlluminatedArch';
      bridgeGroup.add(mesh);

      const wire = new THREE.MeshBasicMaterial({ color: 0xfbbf24, wireframe: true });
      const flat = new THREE.MeshStandardMaterial({ color: 0xf59e0b, flatShading: true });
      this.ownedMaterials.push(wire, flat);
      this.registerMesh(mesh, wire, flat, this.matBridgeNeonPbr);
    }

    this.group.add(bridgeGroup);
  }

  /**
   * Pillar 3: Atmospheric night mist/fog wisps drifting smoothly over Sungai Brantas & bridge piers.
   */
  private buildRiverMistParticles(): void {
    const count = 170;
    const pos = new Float32Array(count * 3);

    let seed = 7172027;
    const rand = (): number => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967295;
    };

    for (let i = 0; i < count; i++) {
      const nearBridge = i < 55;
      const t = nearBridge ? 0.44 + rand() * 0.2 : 0.08 + rand() * 0.84;
      const lateral = (rand() - 0.5) * 24;
      const y = -0.6 + rand() * (nearBridge ? 6.5 : 3.8);

      this.mistData.push({
        t,
        lateral,
        y,
        speed: 0.006 + rand() * 0.008,
        phase: rand() * Math.PI * 2,
      });

      this.riverCurve.getPointAt(t, this.tmpPos);
      this.riverCurve.getTangentAt(t, this.tmpTan).normalize();
      this.tmpRight.crossVectors(this.up, this.tmpTan).normalize();

      pos[i * 3] = this.tmpPos.x + this.tmpRight.x * lateral;
      pos[i * 3 + 1] = y;
      pos[i * 3 + 2] = this.tmpPos.z + this.tmpRight.z * lateral;
    }

    const geo = new THREE.BufferGeometry();
    this.mistPosAttr = new THREE.BufferAttribute(pos, 3);
    this.mistPosAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', this.mistPosAttr);

    const mat = new THREE.PointsMaterial({
      map: this.mistTex,
      size: 16.5,
      sizeAttenuation: true,
      color: 0xa5c4e8,
      transparent: true,
      opacity: 0.16,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });
    this.ownedMaterials.push(mat);

    this.mistPoints = new THREE.Points(geo, mat);
    this.mistPoints.name = 'SungaiBrantasMistParticles';
    this.group.add(this.mistPoints);
  }

  public getWaterMeshes(): THREE.Object3D[] {
    return this.waterMesh ? [this.waterMesh] : [];
  }

  public applyGraphicStage(stage: number): void {
    const mode = stage === 1 ? 'wireframe' : stage === 2 ? 'flat' : 'pbr';
    for (const item of this.swappable) {
      item.mesh.material = item[mode];
    }

    if (this.waterMesh) {
      if (stage === 1) this.waterMesh.material = this.waterWireMat;
      else if (stage === 2) this.waterMesh.material = this.waterFlatMat;
      else if (stage < 9) this.waterMesh.material = this.waterPbrMat;
      else this.waterMesh.material = this.waterFlowReflectMat;
    }

    this.matWarmAlleyPbr.emissiveIntensity = stage >= 4 ? 1.85 : stage >= 3 ? 0.45 : 0.0;
    this.matBridgeNeonPbr.emissiveIntensity = stage >= 4 ? 2.6 : stage >= 3 ? 0.4 : 0.0;

    if (this.mistPoints) {
      this.mistPoints.visible = stage >= 6;
    }
  }

  public update(delta: number, elapsed: number): void {
    this.waterFlowReflectMat.uniforms.uTime.value = elapsed;

    if (this.mistPoints?.visible && this.mistPosAttr) {
      const arr = this.mistPosAttr.array as Float32Array;
      for (let i = 0; i < this.mistData.length; i++) {
        const m = this.mistData[i];
        m.t = (m.t + delta * m.speed) % 1;
        this.riverCurve.getPointAt(m.t, this.tmpPos);
        this.riverCurve.getTangentAt(m.t, this.tmpTan).normalize();
        this.tmpRight.crossVectors(this.up, this.tmpTan).normalize();

        const sway = Math.sin(elapsed * 0.4 + m.phase) * 2.2;
        arr[i * 3] = this.tmpPos.x + this.tmpRight.x * (m.lateral + sway);
        arr[i * 3 + 1] = m.y + Math.sin(elapsed * 0.55 + m.phase) * 0.45;
        arr[i * 3 + 2] = this.tmpPos.z + this.tmpRight.z * (m.lateral + sway);
      }
      this.mistPosAttr.needsUpdate = true;
    }
  }

  public dispose(): void {
    this.reflector.dispose();
    this.normalMap.dispose();
    this.flowMap.dispose();
    this.plasterTex.dispose();
    this.roofTex.dispose();
    this.mistTex.dispose();
    for (const mat of this.ownedMaterials) mat.dispose();
    this.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Points) {
        obj.geometry.dispose();
      }
    });
  }
}
