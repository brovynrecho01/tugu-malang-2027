import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  createFlowMapTexture,
  createPlanarFlowWaterMaterial,
  PlanarReflector,
} from './BrantasRiver';

export interface BuildingWindowTextureSet {
  map: THREE.CanvasTexture;
  emissiveMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

/**
 * OSM building IDs replaced by custom Hero Landmark geometry so there is zero Z-fighting:
 * - 149724833: Center Tugu Malang monument/pond footprint
 * - 427917727: Kantor Wali Kota Malang (Balai Kota Malang)
 * - 427949188: Dewan Perwakilan Rakyat Daerah Kota Malang (Gedung DPRD)
 * - 427952883: Stasiun Malang Bangunan Lama (Stasiun Malang Kota Baru)
 * - 427946870: Kompleks SMA Negeri 1 Malang (SMA Tugu)
 * - 427918336: Koramil / Makodim institutional compound near NW Tugu corridor
 */
export const HERO_LANDMARK_OSM_IDS = new Set<number>([
  149724833,
  427917727,
  427949188,
  427952883,
  427946870,
  427918336,
]);

export const BALAI_KOTA_POSITION = new THREE.Vector3(-12.5, 0, 111.5);
export const DPRD_POSITION = new THREE.Vector3(81.5, 0, 76.2);
export const STASIUN_POSITION = new THREE.Vector3(332.8, 0, 60.5);
// Relocated cleanly outside Stasiun & >100m east of railway tracks along Jl. Panglima Sudirman - Gatot Subroto
export const BUK_GLUDUK_POSITION = new THREE.Vector3(468, 0, 368);
export const SMAN1_POSITION = new THREE.Vector3(85.3, 0, -67.2);
export const KORAMIL_POSITION = new THREE.Vector3(-77.2, 0, -59.9);
export const KAYUTANGAN_CENTER = new THREE.Vector3(-445, 0, 165);
export const JODIPAN_CENTER = new THREE.Vector3(256, 0, 504);

/**
 * Generates procedural night city building facade textures (albedo, emissive windows, roughness)
 * via offscreen HTML5 Canvas so merged surrounding buildings glow realistically at night.
 */
export function createBuildingWindowTextures(): BuildingWindowTextureSet {
  const size = 512;
  const cols = 16;
  const rows = 16;
  const cellW = size / cols;
  const cellH = size / rows;

  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const aCtx = albedoCanvas.getContext('2d')!;

  const emissiveCanvas = document.createElement('canvas');
  emissiveCanvas.width = size;
  emissiveCanvas.height = size;
  const eCtx = emissiveCanvas.getContext('2d')!;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d')!;

  aCtx.fillStyle = '#1b2230';
  aCtx.fillRect(0, 0, size, size);

  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, size, size);

  rCtx.fillStyle = '#d1d1d1';
  rCtx.fillRect(0, 0, size, size);

  let seed = 20270101;
  const rand = (): number => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967295;
  };

  for (let r = 0; r < rows; r++) {
    const y = r * cellH;
    aCtx.fillStyle = '#141a26';
    aCtx.fillRect(0, y, size, 4);
    aCtx.fillStyle = '#242d3f';
    aCtx.fillRect(0, y + 4, size, 2);
  }

  const warmPalettes = ['#ffcb77', '#ffb85c', '#ffe0a3', '#ffa94d', '#ffd699', '#d4e6ff'];

  for (let r = 0; r < rows; r++) {
    const floorActivity = rand() > 0.3 ? 0.36 : 0.14;

    for (let c = 0; c < cols; c++) {
      const x = c * cellW + 5;
      const y = r * cellH + 8;
      const w = cellW - 10;
      const h = cellH - 12;

      aCtx.fillStyle = '#0d121c';
      aCtx.fillRect(x - 1, y - 1, w + 2, h + 2);

      rCtx.fillStyle = '#2e2e2e';
      rCtx.fillRect(x, y, w, h);

      if (rand() < floorActivity) {
        const tint = warmPalettes[Math.floor(rand() * warmPalettes.length)];
        const intensity = 0.5 + rand() * 0.5;

        const grad = eCtx.createLinearGradient(x, y, x, y + h);
        grad.addColorStop(0, tint);
        grad.addColorStop(0.75, tint);
        grad.addColorStop(1, '#3a2a18');

        eCtx.save();
        eCtx.globalAlpha = intensity;
        eCtx.fillStyle = grad;
        eCtx.fillRect(x, y, w, h);

        if (rand() < 0.25) {
          eCtx.fillStyle = '#000000';
          eCtx.globalAlpha = 0.55;
          eCtx.fillRect(x, y, w, h * (0.25 + rand() * 0.3));
        }
        eCtx.restore();

        aCtx.fillStyle = '#323846';
        aCtx.fillRect(x, y, w, h);
      } else {
        aCtx.fillStyle = '#0a101b';
        aCtx.fillRect(x, y, w, h);
      }
    }
  }

  const configure = (canvas: HTMLCanvasElement, isColor: boolean): THREE.CanvasTexture => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = 4;
    if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  };

  return {
    map: configure(albedoCanvas, true),
    emissiveMap: configure(emissiveCanvas, true),
    roughnessMap: configure(roughCanvas, false),
  };
}

/**
 * Generates a seamlessly tileable procedural water ripple normal map on an offscreen Canvas.
 */
export function createWaterNormalTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const imgData = ctx.createImageData(size, size);
  const data = imgData.data;

  const twoPi = Math.PI * 2;
  const heightAt = (u: number, v: number): number =>
    Math.sin(twoPi * (u * 3 + v * 2)) * 0.32 +
    Math.cos(twoPi * (u * 5 - v * 4)) * 0.22 +
    Math.sin(twoPi * (u * 7 + v * 9 + 0.3)) * 0.14 +
    Math.cos(twoPi * (u * 11 - v * 7 + 0.7)) * 0.08;

  const eps = 1 / size;
  const strength = 2.4;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const dx = (heightAt(u + eps, v) - heightAt(u - eps, v)) * strength;
      const dy = (heightAt(u, v + eps) - heightAt(u, v - eps)) * strength;

      let nx = -dx;
      let ny = -dy;
      let nz = 1.0;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len;
      ny /= len;
      nz /= len;

      const idx = (y * size + x) * 4;
      data[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(imgData, 0, 0);

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(5, 5);
  texture.needsUpdate = true;
  return texture;
}

/**
 * Generates a high-contrast procedural geometric heritage paving stone texture
 * (terracotta, charcoal basalt, and warm cream travertine interlocking diamond motif)
 * for Alun-Alun Tugu's outer circular walking/jogging track and inner promenade.
 */
function createPatternedPavingTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  // Dark mortar & basalt background
  ctx.fillStyle = '#202632';
  ctx.fillRect(0, 0, size, size);

  const tiles = 8;
  const step = size / tiles;

  for (let r = 0; r < tiles; r++) {
    for (let c = 0; c < tiles; c++) {
      const x = c * step;
      const y = r * step;
      const checker = (r + c) % 2 === 0;

      // Outer tile border (charcoal basalt vs warm cream stone)
      ctx.fillStyle = checker ? '#343c4c' : '#2a3140';
      ctx.fillRect(x + 2, y + 2, step - 4, step - 4);

      // Interlocking geometric diamond inset (terracotta & cream heritage motif)
      ctx.beginPath();
      ctx.moveTo(x + step * 0.5, y + 6);
      ctx.lineTo(x + step - 6, y + step * 0.5);
      ctx.lineTo(x + step * 0.5, y + step - 6);
      ctx.lineTo(x + 6, y + step * 0.5);
      ctx.closePath();
      ctx.fillStyle = checker ? '#9c4c35' : '#cfc0a6';
      ctx.fill();

      // Inner contrasting square stone keystone
      const inner = step * 0.22;
      ctx.fillStyle = checker ? '#d8cab0' : '#8d432e';
      ctx.fillRect(x + step * 0.5 - inner * 0.5, y + step * 0.5 - inner * 0.5, inner, inner);
    }
  }

  // Crisp subtle mortar cross-lines
  ctx.strokeStyle = 'rgba(12, 16, 24, 0.55)';
  ctx.lineWidth = 2;
  for (let i = 0; i <= tiles; i++) {
    const p = i * step;
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, size);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(0, p);
    ctx.lineTo(size, p);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates a clean manicured night-lit grass lawn texture with subtle trimmed turf bands.
 */
function createManicuredLawnTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#194a2e';
  ctx.fillRect(0, 0, size, size);

  // Subtle manicured lawn mowing stripes
  for (let i = 0; i < 8; i++) {
    ctx.fillStyle = i % 2 === 0 ? 'rgba(38, 102, 62, 0.38)' : 'rgba(14, 48, 28, 0.35)';
    ctx.fillRect(i * (size / 8), 0, size / 8, size);
  }

  // Fine organic grass speckle
  let seed = 552027;
  const rand = (): number => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967295;
  };
  for (let i = 0; i < 4500; i++) {
    const x = Math.floor(rand() * size);
    const y = Math.floor(rand() * size);
    ctx.fillStyle = rand() > 0.5 ? 'rgba(56, 132, 82, 0.25)' : 'rgba(10, 32, 19, 0.28)';
    ctx.fillRect(x, y, 2, 2);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 6);
  tex.anisotropy = 4;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Procedural Grounded Contact-Shadow AO Decal Texture (Pillar 5).
 */
export function createContactAoTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 4, size / 2, size / 2, size / 2);
  grad.addColorStop(0.0, 'rgba(2, 4, 10, 0.85)');
  grad.addColorStop(0.62, 'rgba(2, 4, 10, 0.48)');
  grad.addColorStop(1.0, 'rgba(2, 4, 10, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

interface SwappableObject {
  mesh: THREE.Mesh;
  wireframe: THREE.Material;
  flat: THREE.Material;
  pbr: THREE.Material;
}

/**
 * Helper to normalize a BufferGeometry for clean merging (non-indexed, no UV mismatch, crisp normals).
 */
function prepForMerge(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const ni = geo.index ? geo.toNonIndexed() : geo;
  if (ni !== geo) geo.dispose();
  if (ni.attributes.uv) ni.deleteAttribute('uv');
  ni.computeVertexNormals();
  return ni;
}

function addBoxPart(
  bucket: THREE.BufferGeometry[],
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  rotY = 0
): void {
  const g = new THREE.BoxGeometry(w, h, d);
  if (rotY !== 0) g.rotateY(rotY);
  g.translate(x, y, z);
  bucket.push(prepForMerge(g));
}

function addCylPart(
  bucket: THREE.BufferGeometry[],
  rTop: number,
  rBot: number,
  h: number,
  seg: number,
  x: number,
  y: number,
  z: number,
  rotY = 0
): void {
  const g = new THREE.CylinderGeometry(rTop, rBot, h, seg);
  if (rotY !== 0) g.rotateY(rotY);
  g.translate(x, y, z);
  bucket.push(prepForMerge(g));
}

function addConePart(
  bucket: THREE.BufferGeometry[],
  r: number,
  h: number,
  seg: number,
  x: number,
  y: number,
  z: number,
  sx = 1,
  sz = 1,
  rotY = Math.PI / 4
): void {
  const g = new THREE.ConeGeometry(r, h, seg);
  g.rotateY(rotY);
  g.scale(sx, 1, sz);
  g.translate(x, y, z);
  bucket.push(prepForMerge(g));
}

/**
 * Procedural Hero Landmarks & Heritage Districts of Kota Malang (Phase 6 Expanded):
 * 1. Monumen Tugu Malang & Kolam Teratai (0, 0, 0)
 * 2. Balai Kota Malang (-12.5, 0, 111.5)
 * 3. Gedung DPRD Kota Malang (81.5, 0, 76.2)
 * 4. Stasiun Malang Kota Baru (332.8, 0, 60.5 — directly east on Jl. Kertanegara axis)
 * 5. SMA Negeri 1 Malang / Kompleks SMA Tugu (85.3, 0, -67.2)
 * 6. Koramil / Makodim Institutional Compound (-77.2, 0, -59.9)
 * 7. Koridor Kayutangan Heritage Street (InstancedMesh shophouses + warm signage west of Tugu)
 * 8. Kampung Warna-Warni Jodipan (InstancedMesh terraced colorful houses + glowing Brantas bridge)
 *
 * Uses merged landmark sub-geometries and InstancedMesh to keep total draw calls ultra-low (~35 total).
 */
export class Landmarks {
  public readonly group = new THREE.Group();
  public readonly tuguGroup = new THREE.Group();
  public readonly balaiKotaGroup = new THREE.Group();
  public readonly dprdGroup = new THREE.Group();
  public readonly stasiunGroup = new THREE.Group();
  public readonly bukGludukGroup = new THREE.Group();
  public readonly sman1Group = new THREE.Group();
  public readonly koramilGroup = new THREE.Group();
  public readonly tuguReflector: PlanarReflector;

  private readonly swappable: SwappableObject[] = [];
  private waterMesh: THREE.Mesh | null = null;
  private wetReflectMesh: THREE.Mesh | null = null;
  private aoDecalsMesh: THREE.InstancedMesh | null = null;
  private waterNormalMap: THREE.CanvasTexture;
  private readonly pondFlowMap: THREE.CanvasTexture;
  private readonly pavingTexture: THREE.CanvasTexture;
  private readonly lawnTexture: THREE.CanvasTexture;
  private readonly aoTexture: THREE.CanvasTexture;

  // Shared PBR, Flat, and Wireframe material palettes (minimizes GPU shader permutations)
  private readonly matPlasterPbr: THREE.MeshStandardMaterial;
  private readonly matTrimPbr: THREE.MeshStandardMaterial;
  private readonly matRoofPbr: THREE.MeshStandardMaterial;
  private readonly matGranitePbr: THREE.MeshStandardMaterial;
  private readonly matOlivePbr: THREE.MeshStandardMaterial;
  private readonly matArtDecoPbr: THREE.MeshStandardMaterial;
  private readonly matPavingPbr: THREE.MeshStandardMaterial;
  private readonly matLawnPbr: THREE.MeshStandardMaterial;
  private readonly matWarmWindowPbr: THREE.MeshStandardMaterial;
  private readonly matGoldAccentPbr: THREE.MeshStandardMaterial;
  private readonly matSpbuRedPbr: THREE.MeshStandardMaterial;
  private readonly matSpbuWhiteGlowPbr: THREE.MeshStandardMaterial;
  private readonly matLotusLeafPbr: THREE.MeshStandardMaterial;
  private readonly matLotusGlowPbr: THREE.MeshStandardMaterial;

  private readonly matWaterWire: THREE.MeshBasicMaterial;
  private readonly matWaterFlat: THREE.MeshStandardMaterial;
  private readonly matWaterPbr: THREE.MeshStandardMaterial;
  private readonly matWaterPlanarFlow: THREE.ShaderMaterial;
  private readonly matWetAsphaltReflect: THREE.ShaderMaterial;
  private readonly matAoDecal: THREE.MeshBasicMaterial;

  private readonly ownedMaterials: THREE.Material[] = [];

  constructor() {
    this.group.name = 'MalangLandmarks';
    this.tuguGroup.name = 'MonumenTuguMalang';
    this.balaiKotaGroup.name = 'BalaiKotaMalang';
    this.dprdGroup.name = 'GedungDPRDMalang';
    this.stasiunGroup.name = 'StasiunMalangKotaBaru';
    this.bukGludukGroup.name = 'SpbuBukGluduk';
    this.sman1Group.name = 'SMAN1Malang';
    this.koramilGroup.name = 'KoramilMakodimCompound';

    this.tuguReflector = new PlanarReflector(0.48, 512);
    this.waterNormalMap = createWaterNormalTexture();
    this.pondFlowMap = createFlowMapTexture('pond');
    this.pavingTexture = createPatternedPavingTexture();
    this.lawnTexture = createManicuredLawnTexture();
    this.aoTexture = createContactAoTexture();

    // Shared Landmark PBR materials
    this.matPlasterPbr = new THREE.MeshStandardMaterial({
      color: 0xe9e2d2,
      roughness: 0.68,
      metalness: 0.05,
    });
    this.matTrimPbr = new THREE.MeshStandardMaterial({
      color: 0xf4f0e6,
      roughness: 0.52,
      metalness: 0.08,
    });
    this.matRoofPbr = new THREE.MeshStandardMaterial({
      color: 0x45261c,
      roughness: 0.78,
      metalness: 0.08,
    });
    this.matGranitePbr = new THREE.MeshStandardMaterial({
      color: 0x384152,
      roughness: 0.56,
      metalness: 0.16,
    });
    this.matOlivePbr = new THREE.MeshStandardMaterial({
      color: 0xc9ccb8,
      roughness: 0.72,
      metalness: 0.06,
    });
    this.matArtDecoPbr = new THREE.MeshStandardMaterial({
      color: 0xded9cc,
      roughness: 0.58,
      metalness: 0.12,
    });
    this.matPavingPbr = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: this.pavingTexture,
      roughness: 0.55,
      metalness: 0.12,
    });
    this.matLawnPbr = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: this.lawnTexture,
      roughness: 0.9,
      metalness: 0.02,
    });

    this.matWarmWindowPbr = new THREE.MeshStandardMaterial({
      color: 0xffe4b5,
      emissive: new THREE.Color(0xffb84d),
      emissiveIntensity: 1.75,
      roughness: 0.2,
      metalness: 0.1,
    });
    this.matGoldAccentPbr = new THREE.MeshStandardMaterial({
      color: 0xd4af37,
      emissive: new THREE.Color(0xffa93a),
      emissiveIntensity: 0.4,
      roughness: 0.3,
      metalness: 0.8,
    });
    this.matSpbuRedPbr = new THREE.MeshStandardMaterial({
      color: 0xe11d48,
      emissive: new THREE.Color(0xe11d48),
      emissiveIntensity: 2.4,
      roughness: 0.25,
      metalness: 0.2,
      toneMapped: false,
    });
    this.matSpbuWhiteGlowPbr = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: 2.6,
      roughness: 0.18,
      metalness: 0.1,
      toneMapped: false,
    });
    this.matLotusLeafPbr = new THREE.MeshStandardMaterial({
      color: 0x165b36,
      roughness: 0.65,
      metalness: 0.05,
    });
    this.matLotusGlowPbr = new THREE.MeshStandardMaterial({
      color: 0xf9a8d4,
      emissive: new THREE.Color(0xf472b6),
      emissiveIntensity: 0.55,
      roughness: 0.5,
      metalness: 0.05,
    });

    // Kolam Teratai Water stage materials
    this.matWaterWire = new THREE.MeshBasicMaterial({ color: 0x0ea5e9, wireframe: true });
    this.matWaterFlat = new THREE.MeshStandardMaterial({
      color: 0x103a5c,
      roughness: 0.55,
      metalness: 0.1,
      flatShading: true,
    });
    this.matWaterPbr = new THREE.MeshStandardMaterial({
      color: 0x091e34,
      roughness: 0.28,
      metalness: 0.35,
    });
    // Pillar 1 & 2: Real-Time Planar Reflection + Schlick Fresnel + Dual-Phase Pond Flow Shader
    this.matWaterPlanarFlow = createPlanarFlowWaterMaterial({
      reflector: this.tuguReflector,
      normalMap: this.waterNormalMap,
      flowMap: this.pondFlowMap,
      deepColor: 0x040f1e,
      shallowColor: 0x0a223a,
      tileScale: new THREE.Vector2(4.5, 4.5),
      flowSpeed: 0.14,
      flowStrength: 0.38,
      distortStrength: 0.028,
    });

    // Subtle Wet-Asphalt Planar Reflection Zone along the Tugu roundabout road surface
    this.matWetAsphaltReflect = createPlanarFlowWaterMaterial({
      reflector: this.tuguReflector,
      normalMap: this.waterNormalMap,
      flowMap: this.pondFlowMap,
      deepColor: 0x090d16,
      shallowColor: 0x101724,
      tileScale: new THREE.Vector2(18.0, 18.0),
      flowSpeed: 0.02,
      flowStrength: 0.04,
      distortStrength: 0.014,
      opacity: 0.24,
    });

    // Pillar 5: Grounded Contact-Shadow AO Decal Material (polygonOffset prevents coplanar Z-fighting)
    this.matAoDecal = new THREE.MeshBasicMaterial({
      map: this.aoTexture,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });

    this.ownedMaterials.push(
      this.matPlasterPbr,
      this.matTrimPbr,
      this.matRoofPbr,
      this.matGranitePbr,
      this.matOlivePbr,
      this.matArtDecoPbr,
      this.matPavingPbr,
      this.matLawnPbr,
      this.matWarmWindowPbr,
      this.matGoldAccentPbr,
      this.matSpbuRedPbr,
      this.matSpbuWhiteGlowPbr,
      this.matLotusLeafPbr,
      this.matLotusGlowPbr,
      this.matWaterWire,
      this.matWaterFlat,
      this.matWaterPbr,
      this.matWaterPlanarFlow,
      this.matWetAsphaltReflect,
      this.matAoDecal
    );

    this.group.add(
      this.tuguGroup,
      this.balaiKotaGroup,
      this.dprdGroup,
      this.stasiunGroup,
      this.bukGludukGroup,
      this.sman1Group,
      this.koramilGroup
    );
  }

  public build(): void {
    this.buildMonumenTugu();
    this.buildBalaiKota();
    this.buildDprd();
    this.buildStasiunKotaBaru();
    this.buildSpbuBukGluduk();
    this.buildSman1();
    this.buildKoramil();
    this.buildWetAsphaltReflectionZone();
    this.buildLandmarkContactAO();
  }

  /**
   * Merges a bucket of geometries into 1 single Mesh and registers Stage 1/2/3+ materials.
   */
  private emitMergedMesh(
    parent: THREE.Group,
    parts: THREE.BufferGeometry[],
    name: string,
    wireColor: number,
    flatColor: number,
    pbrMaterial: THREE.Material,
    castShadow = true,
    receiveShadow = true
  ): THREE.Mesh | null {
    if (parts.length === 0) return null;
    const merged = mergeGeometries(parts, false);
    for (const p of parts) p.dispose();
    if (!merged) return null;

    const mesh = new THREE.Mesh(merged, pbrMaterial);
    mesh.name = name;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    parent.add(mesh);

    const wireframe = new THREE.MeshBasicMaterial({ color: wireColor, wireframe: true });
    const flat = new THREE.MeshStandardMaterial({
      color: flatColor,
      roughness: 0.9,
      metalness: 0.0,
      flatShading: true,
    });
    this.ownedMaterials.push(wireframe, flat);
    this.swappable.push({ mesh, wireframe, flat, pbr: pbrMaterial });
    return mesh;
  }

  // =========================================================================
  // 1. MONUMEN TUGU MALANG, KOLAM TERATAI & ALUN-ALUN LANDSCAPING (0, 0, 0)
  // =========================================================================
  private buildMonumenTugu(): void {
    const stoneParts: THREE.BufferGeometry[] = [];
    const graniteParts: THREE.BufferGeometry[] = [];
    const goldParts: THREE.BufferGeometry[] = [];
    const lotusLeafParts: THREE.BufferGeometry[] = [];
    const lotusFlowerParts: THREE.BufferGeometry[] = [];

    // 1A. Authentic Alun-Alun Tugu Manicured Grass Lawn & Patterned Paving Track
    const parkCx = 3.7;
    const parkCz = 5.7;

    // Clean night-lit manicured grass lawn filling inner park circle (strict layer y = 0.10)
    const lawnGeo = new THREE.CircleGeometry(50.4, 72);
    lawnGeo.rotateX(-Math.PI / 2);
    lawnGeo.translate(parkCx, 0.10, parkCz);
    const lawnMesh = new THREE.Mesh(lawnGeo, this.matLawnPbr);
    lawnMesh.name = 'AlunAlunManicuredLawn';
    lawnMesh.receiveShadow = true;
    this.tuguGroup.add(lawnMesh);
    const lawnWire = new THREE.MeshBasicMaterial({ color: 0x22c55e, wireframe: true });
    const lawnFlat = new THREE.MeshStandardMaterial({ color: 0x1e5c3a, flatShading: true });
    this.ownedMaterials.push(lawnWire, lawnFlat);
    this.swappable.push({ mesh: lawnMesh, wireframe: lawnWire, flat: lawnFlat, pbr: this.matLawnPbr });

    // Wide Outer Circular Patterned Paving Walking/Jogging Track (r = 50.2m..60.8m, strict layer y = 0.14)
    const trackGeo = new THREE.RingGeometry(50.2, 60.8, 72, 1);
    // Replace default planar RingGeometry UVs with polar circumferential UVs so paving tiles wrap cleanly!
    const tPos = trackGeo.attributes.position;
    const tUv = trackGeo.attributes.uv;
    for (let i = 0; i < tPos.count; i++) {
      const px = tPos.getX(i);
      const py = tPos.getY(i);
      const r = Math.hypot(px, py);
      const ang = Math.atan2(py, px);
      tUv.setXY(i, (ang / (Math.PI * 2)) * 38, (r - 50.2) / 5.2);
    }
    trackGeo.rotateX(-Math.PI / 2);
    trackGeo.translate(parkCx, 0.14, parkCz);
    const trackMesh = new THREE.Mesh(trackGeo, this.matPavingPbr);
    trackMesh.name = 'AlunAlunPatternedPavingTrack';
    trackMesh.receiveShadow = true;
    this.tuguGroup.add(trackMesh);

    const paveWire = new THREE.MeshBasicMaterial({ color: 0xf59e0b, wireframe: true });
    const paveFlat = new THREE.MeshStandardMaterial({ color: 0x8d5b4c, flatShading: true });
    this.ownedMaterials.push(paveWire, paveFlat);
    this.swappable.push({ mesh: trackMesh, wireframe: paveWire, flat: paveFlat, pbr: this.matPavingPbr });

    // Inner Kolam Teratai Patterned Promenade Ring (r = 16.8m..22.8m around monument, strict layer y = 0.14)
    const innerPromGeo = new THREE.RingGeometry(16.8, 22.8, 64, 1);
    const ipPos = innerPromGeo.attributes.position;
    const ipUv = innerPromGeo.attributes.uv;
    for (let i = 0; i < ipPos.count; i++) {
      const px = ipPos.getX(i);
      const py = ipPos.getY(i);
      const r = Math.hypot(px, py);
      const ang = Math.atan2(py, px);
      ipUv.setXY(i, (ang / (Math.PI * 2)) * 18, (r - 16.8) / 4.2);
    }
    innerPromGeo.rotateX(-Math.PI / 2);
    innerPromGeo.translate(0, 0.14, 0);
    const innerPromMesh = new THREE.Mesh(innerPromGeo, this.matPavingPbr);
    innerPromMesh.name = 'KolamTerataiPromenade';
    innerPromMesh.receiveShadow = true;
    this.tuguGroup.add(innerPromMesh);
    this.swappable.push({ mesh: innerPromMesh, wireframe: paveWire, flat: paveFlat, pbr: this.matPavingPbr });

    // Four Cardinal Radial Patterned Garden Walkways linking outer track to inner promenade (y = 0.132, no coplanar overlap)
    const radialPaths: THREE.BufferGeometry[] = [];
    for (let k = 0; k < 4; k++) {
      const ang = (k / 4) * Math.PI * 2 + 0.14;
      const g = new THREE.PlaneGeometry(4.4, 27.6);
      const uv = g.attributes.uv;
      for (let i = 0; i < uv.count; i++) {
        uv.setXY(i, uv.getX(i) * 1.1, uv.getY(i) * 6.5);
      }
      g.rotateX(-Math.PI / 2);
      g.translate(0, 0.132, 36.6);
      g.rotateY(ang);
      g.translate(parkCx * 0.45, 0, parkCz * 0.45);
      radialPaths.push(g.index ? g.toNonIndexed() : g);
    }
    const mergedRadials = mergeGeometries(radialPaths, false);
    for (const g of radialPaths) g.dispose();
    if (mergedRadials) {
      const radialMesh = new THREE.Mesh(mergedRadials, this.matPavingPbr);
      radialMesh.name = 'AlunAlunRadialWalkways';
      radialMesh.receiveShadow = true;
      this.tuguGroup.add(radialMesh);
      this.swappable.push({ mesh: radialMesh, wireframe: paveWire, flat: paveFlat, pbr: this.matPavingPbr });
    }

    // Raised Stone Perimeter Curb edging the outer Alun-Alun paving track (y = 0.00..0.15m)
    const parkOuterCurb = new THREE.CylinderGeometry(61.0, 61.1, 0.16, 72, 1, true);
    parkOuterCurb.translate(parkCx, 0.08, parkCz);
    stoneParts.push(prepForMerge(parkOuterCurb));

    // 1B. Kolam Teratai circular stone rim & basin
    const rimOuter = new THREE.CylinderGeometry(16.8, 17.2, 0.72, 48, 1, true);
    rimOuter.translate(0, 0.36, 0);
    stoneParts.push(prepForMerge(rimOuter));

    const rimTop = new THREE.RingGeometry(15.2, 16.8, 48);
    rimTop.rotateX(-Math.PI / 2);
    rimTop.translate(0, 0.72, 0);
    stoneParts.push(prepForMerge(rimTop));

    addCylPart(graniteParts, 15.4, 15.4, 0.18, 48, 0, 0.12, 0);

    // Reflective Kolam Teratai water surface (Planar Reflection + Dual-Phase Flow Map)
    const waterGeo = new THREE.CircleGeometry(15.35, 64);
    waterGeo.rotateX(-Math.PI / 2);
    this.waterMesh = new THREE.Mesh(waterGeo, this.matWaterPlanarFlow);
    this.waterMesh.position.y = 0.48;
    this.waterMesh.receiveShadow = true;
    this.waterMesh.name = 'KolamTerataiWater';
    this.tuguReflector.registerMesh(this.waterMesh);
    this.tuguGroup.add(this.waterMesh);

    // Floating Lotus Pads & Blossoms
    for (let i = 0; i < 24; i++) {
      const angle = (i / 24) * Math.PI * 2 + (i % 3) * 0.12;
      const radius = 9.4 + (i % 4) * 1.25;
      const s = 0.75 + (i % 3) * 0.25;
      const pad = new THREE.CylinderGeometry(0.68 * s, 0.68 * s, 0.04, 10);
      pad.translate(Math.cos(angle) * radius, 0.51, Math.sin(angle) * radius);
      lotusLeafParts.push(prepForMerge(pad));

      if (i % 3 === 0) {
        const fl = new THREE.ConeGeometry(0.24, 0.28, 6);
        fl.rotateX(Math.PI);
        fl.translate(Math.cos(angle + 0.04) * radius, 0.63, Math.sin(angle + 0.04) * radius);
        lotusFlowerParts.push(prepForMerge(fl));
      }
    }

    // 1C. Authentic Compact Monumen Tugu Malang (~35% shorter obelisk, sturdy balanced proportions!)
    addCylPart(graniteParts, 7.2, 7.6, 0.75, 8, 0, 0.68, 0, Math.PI / 8);
    addCylPart(stoneParts, 5.9, 6.3, 0.7, 8, 0, 1.38, 0, Math.PI / 8);
    addCylPart(graniteParts, 4.6, 5.0, 0.68, 8, 0, 2.05, 0, Math.PI / 8);
    addCylPart(stoneParts, 3.05, 3.55, 1.75, 8, 0, 3.22, 0, Math.PI / 8);
    addCylPart(goldParts, 3.4, 3.1, 0.34, 8, 0, 4.22, 0, Math.PI / 8);

    // Resized sturdy tapered Bambu Runcing obelisk shaft (~12.4m vs previous 19.5m)
    const obeliskBaseY = 4.38;
    const obeliskHeight = 12.4;
    addCylPart(stoneParts, 0.56, 1.62, obeliskHeight, 8, 0, obeliskBaseY + obeliskHeight * 0.5, 0, Math.PI / 8);

    const ringHeights = [5.9, 8.3, 10.7, 13.1, 15.6];
    for (let i = 0; i < ringHeights.length; i++) {
      const y = ringHeights[i];
      const t = (y - obeliskBaseY) / obeliskHeight;
      const shaftRadius = THREE.MathUtils.lerp(1.62, 0.56, t);
      const isCrown = i === ringHeights.length - 1;

      const torus = new THREE.TorusGeometry(
        shaftRadius + (isCrown ? 0.34 : 0.14),
        isCrown ? 0.2 : 0.11,
        10,
        16
      );
      torus.rotateX(Math.PI / 2);
      torus.translate(0, y, 0);
      goldParts.push(prepForMerge(torus));
    }

    addCylPart(goldParts, 0.98, 0.58, 0.95, 8, 0, 16.95, 0, Math.PI / 8);
    addConePart(goldParts, 0.58, 2.15, 8, 0, 18.45, 0, 1, 1, Math.PI / 8);

    this.emitMergedMesh(this.tuguGroup, stoneParts, 'TuguStone', 0x38bdf8, 0xe2e8f0, this.matTrimPbr);
    this.emitMergedMesh(this.tuguGroup, graniteParts, 'TuguGranite', 0x64748b, 0x475569, this.matGranitePbr);
    this.emitMergedMesh(this.tuguGroup, goldParts, 'TuguGold', 0xf59e0b, 0xd4af37, this.matGoldAccentPbr);
    this.emitMergedMesh(this.tuguGroup, lotusLeafParts, 'LotusPads', 0x22c55e, 0x1f6f43, this.matLotusLeafPbr, false, true);
    this.emitMergedMesh(this.tuguGroup, lotusFlowerParts, 'LotusFlowers', 0xf472b6, 0xf472b6, this.matLotusGlowPbr, false, false);
  }

  // =========================================================================
  // 2. BALAI KOTA MALANG (-12.5, 0, 111.5)
  // =========================================================================
  private buildBalaiKota(): void {
    this.balaiKotaGroup.position.copy(BALAI_KOTA_POSITION);
    this.balaiKotaGroup.lookAt(0, 0, 0);

    const plaster: THREE.BufferGeometry[] = [];
    const trim: THREE.BufferGeometry[] = [];
    const roof: THREE.BufferGeometry[] = [];
    const plinth: THREE.BufferGeometry[] = [];
    const windows: THREE.BufferGeometry[] = [];

    addBoxPart(plinth, 74, 1.3, 24, 0, 0.65, 0);
    for (let s = 0; s < 3; s++) {
      addBoxPart(trim, 18 + s * 1.4, 0.42, 1.6, 0, 0.21 + (2 - s) * 0.42, 12.8 + s * 1.2);
    }

    addBoxPart(plaster, 66, 10.6, 17.5, 0, 6.6, -1.2);
    for (const side of [-1, 1]) {
      addBoxPart(plaster, 16, 11.2, 20.5, side * 27, 6.9, -0.5);
      addConePart(roof, 13.8, 5.2, 4, side * 27, 15.1, -0.5, 0.95, 1.15);
    }

    addBoxPart(trim, 20, 0.9, 7.5, 0, 11.4, 9.6);
    addBoxPart(trim, 68, 0.55, 3.6, 0, 6.2, 9.2);

    const pedShape = new THREE.Shape();
    pedShape.moveTo(-10.2, 0);
    pedShape.lineTo(10.2, 0);
    pedShape.lineTo(0, 4.2);
    pedShape.closePath();
    const pedGeo = new THREE.ExtrudeGeometry(pedShape, { depth: 2.2, bevelEnabled: false });
    pedGeo.translate(0, 11.85, 11.2);
    trim.push(prepForMerge(pedGeo));

    const cols: [number, number][] = [
      [-8.4, 12.2], [-5.0, 12.2], [-1.7, 12.2], [1.7, 12.2], [5.0, 12.2], [8.4, 12.2],
      [-14.5, 10.2], [-18.5, 10.2], [-23.0, 10.2], [-27.0, 10.2], [-31.0, 10.2],
      [14.5, 10.2], [18.5, 10.2], [23.0, 10.2], [27.0, 10.2], [31.0, 10.2],
    ];
    for (const [cx, cz] of cols) {
      addCylPart(trim, 0.42, 0.48, 9.8, 10, cx, 6.2, cz);
      addBoxPart(trim, 1.15, 0.65, 1.15, cx, 1.62, cz);
      addBoxPart(trim, 1.25, 0.45, 1.25, cx, 11.1, cz);
    }

    addConePart(roof, 28, 6.4, 4, 0, 15.1, -1.2, 1.55, 0.65);
    addBoxPart(trim, 6.2, 4.2, 6.2, 0, 18.2, 1.0);
    addBoxPart(windows, 6.45, 2.1, 6.45, 0, 18.4, 1.0);
    addConePart(roof, 5.2, 4.0, 4, 0, 22.3, 1.0);

    const winXs = [-31, -27, -23, -17.5, -14.2, -6.5, -3.2, 0, 3.2, 6.5, 14.2, 17.5, 23, 27, 31];
    for (const fy of [3.9, 8.6]) {
      for (const wx of winXs) {
        addBoxPart(windows, 1.75, 3.1, 0.35, wx, fy, Math.abs(wx) >= 21 ? 9.75 : 7.65);
      }
    }
    addBoxPart(windows, 64, 0.28, 0.35, 0, 11.4, 7.75);

    this.emitMergedMesh(this.balaiKotaGroup, plaster, 'BalaiPlaster', 0x38bdf8, 0xcbd5e1, this.matPlasterPbr);
    this.emitMergedMesh(this.balaiKotaGroup, trim, 'BalaiTrim', 0xf8fafc, 0xf1f5f9, this.matTrimPbr);
    this.emitMergedMesh(this.balaiKotaGroup, roof, 'BalaiRoof', 0xf59e0b, 0x5c3a2e, this.matRoofPbr);
    this.emitMergedMesh(this.balaiKotaGroup, plinth, 'BalaiPlinth', 0x64748b, 0x475569, this.matGranitePbr);
    this.emitMergedMesh(this.balaiKotaGroup, windows, 'BalaiWindows', 0xfbbf24, 0xf59e0b, this.matWarmWindowPbr, false, false);
  }

  // =========================================================================
  // 3. GEDUNG DPRD KOTA MALANG (81.5, 0, 76.2 — beside Balai Kota on Tugu)
  // =========================================================================
  private buildDprd(): void {
    this.dprdGroup.position.copy(DPRD_POSITION);
    this.dprdGroup.lookAt(0, 0, 0);

    const plaster: THREE.BufferGeometry[] = [];
    const trim: THREE.BufferGeometry[] = [];
    const roof: THREE.BufferGeometry[] = [];
    const plinth: THREE.BufferGeometry[] = [];
    const windows: THREE.BufferGeometry[] = [];

    // Podium & steps
    addBoxPart(plinth, 54, 1.1, 34, 0, 0.55, 0);
    addBoxPart(trim, 16, 0.55, 3.2, 0, 0.28, 18.2);

    // Main legislative assembly hall + colonial side wings
    addBoxPart(plaster, 48, 10.2, 24, 0, 6.2, -1.5);
    addBoxPart(plaster, 16, 11.4, 28, 0, 6.8, 0.5); // Central chamber pavilion
    addBoxPart(trim, 50, 0.6, 26, 0, 11.4, -1.5);

    // Projecting front colonial portico with 6 columns & triangular pediment
    addBoxPart(trim, 18, 0.8, 6.2, 0, 10.8, 14.5);
    for (const cx of [-7.5, -4.5, -1.5, 1.5, 4.5, 7.5]) {
      addCylPart(trim, 0.4, 0.46, 9.4, 10, cx, 5.8, 16.5);
    }
    const pedShape = new THREE.Shape();
    pedShape.moveTo(-9.2, 0);
    pedShape.lineTo(9.2, 0);
    pedShape.lineTo(0, 3.6);
    pedShape.closePath();
    const pedGeo = new THREE.ExtrudeGeometry(pedShape, { depth: 1.8, bevelEnabled: false });
    pedGeo.translate(0, 11.2, 15.8);
    trim.push(prepForMerge(pedGeo));

    // Hipped terracotta roofs
    addConePart(roof, 24, 5.6, 4, 0, 14.4, -1.5, 1.45, 0.82);
    addConePart(roof, 14, 4.4, 4, 0, 14.8, 1.0, 0.95, 1.15);

    // Warm emissive legislative hall windows
    for (const fy of [3.7, 8.2]) {
      for (const wx of [-20, -16, -12, -5.2, -1.8, 1.8, 5.2, 12, 16, 20]) {
        const z = Math.abs(wx) < 8 ? 14.6 : 10.6;
        addBoxPart(windows, 2.0, 2.8, 0.35, wx, fy, z);
      }
    }

    this.emitMergedMesh(this.dprdGroup, plaster, 'DprdPlaster', 0x38bdf8, 0xcbd5e1, this.matPlasterPbr);
    this.emitMergedMesh(this.dprdGroup, trim, 'DprdTrim', 0xf8fafc, 0xf1f5f9, this.matTrimPbr);
    this.emitMergedMesh(this.dprdGroup, roof, 'DprdRoof', 0xf59e0b, 0x5c3a2e, this.matRoofPbr);
    this.emitMergedMesh(this.dprdGroup, plinth, 'DprdPlinth', 0x64748b, 0x475569, this.matGranitePbr);
    this.emitMergedMesh(this.dprdGroup, windows, 'DprdWindows', 0xfbbf24, 0xf59e0b, this.matWarmWindowPbr, false, false);
  }

  // =========================================================================
  // 4. STASIUN MALANG KOTA BARU (332.8, 0, 60.5 — east along Jl. Kertanegara)
  // =========================================================================
  private buildStasiunKotaBaru(): void {
    this.stasiunGroup.position.copy(STASIUN_POSITION);
    // Face directly west down Jl. Kertanegara toward Alun-Alun Tugu
    this.stasiunGroup.lookAt(0, 0, 52);

    const decoBody: THREE.BufferGeometry[] = [];
    const trim: THREE.BufferGeometry[] = [];
    const roof: THREE.BufferGeometry[] = [];
    const plinth: THREE.BufferGeometry[] = [];
    const windows: THREE.BufferGeometry[] = [];
    const gold: THREE.BufferGeometry[] = [];

    // Station forecourt platform plinth
    addBoxPart(plinth, 84, 0.9, 22, 0, 0.45, 0);

    // Long symmetric Art Deco railway station wings (82m span)
    addBoxPart(decoBody, 80, 7.8, 14, 0, 4.8, -1.5);

    // Iconic tall central Art Deco departure hall (14.5m tall stepped facade)
    addBoxPart(decoBody, 24, 13.5, 16.5, 0, 7.6, -0.5);
    addBoxPart(trim, 26, 1.1, 17.2, 0, 14.5, -0.5);

    // Vertical Art Deco architectural fins flanking central glass concourse
    for (const fx of [-11.5, -8.5, -5.5, 5.5, 8.5, 11.5]) {
      addBoxPart(trim, 0.75, 13.8, 1.8, fx, 7.6, 8.2);
    }

    // Twin Art Deco terminal end-pavilions
    for (const side of [-1, 1]) {
      addBoxPart(decoBody, 12, 9.6, 15.5, side * 36, 5.7, -0.8);
      addBoxPart(trim, 13, 0.7, 16.2, side * 36, 10.8, -0.8);
      addConePart(roof, 10, 2.8, 4, side * 36, 12.4, -0.8, 0.9, 1.1);
    }

    // Deep cantilevered arrival canopy sheltering Jl. Kertanegara drop-off
    addBoxPart(trim, 44, 0.75, 8.5, 0, 5.6, 10.5);
    for (const px of [-18, -10, 10, 18]) {
      addCylPart(trim, 0.34, 0.38, 4.9, 8, px, 3.1, 13.8);
    }

    // Stepped barrel/hipped station roof behind concourse
    addBoxPart(roof, 78, 1.8, 11, 0, 9.6, -2.5);
    addBoxPart(roof, 22, 2.2, 14, 0, 15.8, -1.0);

    // Warm interior concourse glass atrium & glowing station signage fascia
    addBoxPart(windows, 19.5, 9.2, 0.45, 0, 7.4, 7.9);
    addBoxPart(gold, 22, 0.9, 0.6, 0, 13.4, 8.4); // Iconic illuminated "STASIUN MALANG" fascia strip

    for (const wx of [-36, -28, -23, -18, 18, 23, 28, 36]) {
      addBoxPart(windows, 3.2, 3.6, 0.4, wx, 4.2, 5.7);
    }

    this.emitMergedMesh(this.stasiunGroup, decoBody, 'StasiunBody', 0x38bdf8, 0xd8dee9, this.matArtDecoPbr);
    this.emitMergedMesh(this.stasiunGroup, trim, 'StasiunTrim', 0xf8fafc, 0xf1f5f9, this.matTrimPbr);
    this.emitMergedMesh(this.stasiunGroup, roof, 'StasiunRoof', 0xf59e0b, 0x4a2f26, this.matRoofPbr);
    this.emitMergedMesh(this.stasiunGroup, plinth, 'StasiunPlinth', 0x64748b, 0x475569, this.matGranitePbr);
    this.emitMergedMesh(this.stasiunGroup, windows, 'StasiunWindows', 0xfbbf24, 0xf59e0b, this.matWarmWindowPbr, false, false);
    this.emitMergedMesh(this.stasiunGroup, gold, 'StasiunSignage', 0xf59e0b, 0xfbbf24, this.matGoldAccentPbr, false, false);
  }

  // =========================================================================
  // 5. SMA NEGERI 1 MALANG / KOMPLEKS SMA TUGU (85.3, 0, -67.2)
  // =========================================================================
  private buildSman1(): void {
    this.sman1Group.position.copy(SMAN1_POSITION);
    this.sman1Group.lookAt(0, 0, 0);

    const plaster: THREE.BufferGeometry[] = [];
    const trim: THREE.BufferGeometry[] = [];
    const roof: THREE.BufferGeometry[] = [];
    const windows: THREE.BufferGeometry[] = [];

    // Long classic Dutch-Indies school facade + courtyard wing
    addBoxPart(plaster, 52, 7.6, 15, 0, 4.0, -2.0);
    addBoxPart(plaster, 14, 9.2, 18, 0, 4.8, 0.5); // Central heritage entry gable

    // Colonial shaded arcade veranda along front facade
    addBoxPart(trim, 54, 0.5, 4.2, 0, 4.6, 7.2);
    for (let x = -24; x <= 24; x += 4.8) {
      addCylPart(trim, 0.28, 0.32, 4.4, 8, x, 2.3, 8.8);
    }

    // Steep terracotta hipped roofs + central entry gable roof
    addConePart(roof, 24, 5.4, 4, 0, 10.4, -2.0, 1.55, 0.65);
    addConePart(roof, 11.5, 4.5, 4, 0, 11.4, 1.0, 0.95, 1.15);

    // Warm glowing heritage classroom & corridor light strips
    for (let x = -22; x <= 22; x += 4.4) {
      addBoxPart(windows, 2.2, 2.4, 0.35, x, 2.6, Math.abs(x) < 6 ? 9.6 : 5.65);
      addBoxPart(windows, 2.0, 1.9, 0.35, x, 6.1, Math.abs(x) < 6 ? 9.6 : 5.65);
    }

    this.emitMergedMesh(this.sman1Group, plaster, 'Sman1Plaster', 0x38bdf8, 0xe2e8f0, this.matPlasterPbr);
    this.emitMergedMesh(this.sman1Group, trim, 'Sman1Trim', 0xf8fafc, 0xf1f5f9, this.matTrimPbr);
    this.emitMergedMesh(this.sman1Group, roof, 'Sman1Roof', 0xf59e0b, 0x6b3526, this.matRoofPbr);
    this.emitMergedMesh(this.sman1Group, windows, 'Sman1Corridors', 0xfbbf24, 0xf59e0b, this.matWarmWindowPbr, false, false);
  }

  // =========================================================================
  // 6. KORAMIL / MAKODIM INSTITUTIONAL COMPOUND (-77.2, 0, -59.9)
  // =========================================================================
  private buildKoramil(): void {
    this.koramilGroup.position.copy(KORAMIL_POSITION);
    this.koramilGroup.lookAt(0, 0, 0);

    const body: THREE.BufferGeometry[] = [];
    const trim: THREE.BufferGeometry[] = [];
    const roof: THREE.BufferGeometry[] = [];
    const plinth: THREE.BufferGeometry[] = [];
    const windows: THREE.BufferGeometry[] = [];

    // Ceremonial parade forecourt + perimeter compound walls
    addBoxPart(plinth, 36, 0.45, 34, 0, 0.22, 0);
    addBoxPart(body, 14, 1.8, 0.6, -11, 1.1, 16.5);
    addBoxPart(body, 14, 1.8, 0.6, 11, 1.1, 16.5);
    // Gate pillars with perimeter lantern caps
    for (const gx of [-17.6, -4.2, 4.2, 17.6]) {
      addBoxPart(trim, 1.3, 3.2, 1.3, gx, 1.6, 16.5);
      addBoxPart(windows, 0.75, 0.65, 0.75, gx, 3.5, 16.5);
    }

    // Main institutional headquarters + flanking office wings
    addBoxPart(body, 32, 7.6, 14, 0, 4.2, -6.5);
    addBoxPart(trim, 12, 8.2, 4.8, 0, 4.5, 2.2); // Formal entry portico
    for (const cx of [-4.5, -1.5, 1.5, 4.5]) {
      addCylPart(trim, 0.32, 0.36, 7.6, 8, cx, 4.2, 4.4);
    }
    // Tall ceremonial flagstaff mast
    addCylPart(trim, 0.08, 0.14, 13.5, 6, 0, 7.0, 10.5);

    addConePart(roof, 19, 4.6, 4, 0, 10.2, -6.5, 1.35, 0.75);
    addConePart(roof, 8.2, 2.8, 4, 0, 10.0, 2.2);

    // Warm office windows
    for (const wx of [-12, -8, -4, 4, 8, 12]) {
      addBoxPart(windows, 2.1, 2.2, 0.35, wx, 3.2, 0.7);
      addBoxPart(windows, 2.1, 1.8, 0.35, wx, 6.2, 0.7);
    }

    this.emitMergedMesh(this.koramilGroup, body, 'KoramilBody', 0x38bdf8, 0xb8c0a8, this.matOlivePbr);
    this.emitMergedMesh(this.koramilGroup, trim, 'KoramilTrim', 0xf8fafc, 0xe2e8f0, this.matTrimPbr);
    this.emitMergedMesh(this.koramilGroup, roof, 'KoramilRoof', 0xf59e0b, 0x4a2f26, this.matRoofPbr);
    this.emitMergedMesh(this.koramilGroup, plinth, 'KoramilCourt', 0x64748b, 0x334155, this.matGranitePbr);
    this.emitMergedMesh(this.koramilGroup, windows, 'KoramilLights', 0xfbbf24, 0xf59e0b, this.matWarmWindowPbr, false, false);
  }

  // =========================================================================
  // 7. SPBU / POM BENSIN BUK GLUDUK (468, 0, 368 — Jl. Panglima Sudirman / Gatot Subroto)
  // =========================================================================
  private buildSpbuBukGluduk(): void {
    this.bukGludukGroup.position.copy(BUK_GLUDUK_POSITION);
    // Cleanly outside Stasiun & railway tracks, canopy & fuel islands facing Jl. Panglima Sudirman
    this.bukGludukGroup.rotation.y = -1.78;

    const concreteParts: THREE.BufferGeometry[] = [];
    const kioskParts: THREE.BufferGeometry[] = [];
    const redGlowParts: THREE.BufferGeometry[] = [];
    const whiteGlowParts: THREE.BufferGeometry[] = [];
    const warmWindowParts: THREE.BufferGeometry[] = [];

    // 1. Raised concrete fueling apron & service convenience kiosk in back
    addBoxPart(concreteParts, 34, 0.35, 24, 0, 0.17, 0);
    addBoxPart(kioskParts, 22, 4.6, 6.2, 0, 2.5, -8.2);
    addBoxPart(warmWindowParts, 17, 2.4, 0.3, 0, 2.1, -5.0);
    addBoxPart(redGlowParts, 22.4, 0.75, 6.5, 0, 5.1, -8.2); // Kiosk red Pertamina fascia

    // 2. Iconic Red-and-White Glowing Fueling Canopy (#E11D48 / #FFFFFF)
    // Structural steel columns
    for (const [cx, cz] of [
      [-9.5, -0.8],
      [9.5, -0.8],
      [-9.5, 5.6],
      [9.5, 5.6],
    ]) {
      addBoxPart(kioskParts, 0.65, 5.8, 0.65, cx, 3.0, cz);
    }

    // Upper crimson canopy fascia band (#E11D48) + lower luminous white soffit (#FFFFFF)
    addBoxPart(redGlowParts, 27.5, 1.35, 13.5, 0, 6.65, 2.4);
    addBoxPart(whiteGlowParts, 26.8, 0.45, 12.8, 0, 5.75, 2.4);
    // Glowing canopy ceiling light panels beneath soffit
    for (const lx of [-8.5, -2.8, 2.8, 8.5]) {
      addBoxPart(whiteGlowParts, 3.6, 0.12, 8.2, lx, 5.48, 2.4);
    }

    // 3. Four Fuel Pump Islands with illuminated pump displays
    for (const px of [-8.5, -2.8, 2.8, 8.5]) {
      addBoxPart(concreteParts, 1.4, 0.32, 4.2, px, 0.5, 2.4);
      addBoxPart(kioskParts, 0.72, 1.85, 1.1, px, 1.55, 2.4);
      addBoxPart(redGlowParts, 0.78, 0.36, 1.16, px, 2.6, 2.4);
      addBoxPart(whiteGlowParts, 0.8, 0.55, 0.7, px, 1.85, 2.4); // Illuminated dispenser readout
    }

    // 4. Tall Illuminated Price Totem at roadside corner (catches UnrealBloomPass)
    const tx = 14.5;
    const tz = 9.5;
    addBoxPart(kioskParts, 1.8, 11.4, 0.9, tx, 5.7, tz);
    addBoxPart(redGlowParts, 2.35, 2.6, 1.05, tx, 10.6, tz); // Red top Pertamina crown
    addBoxPart(whiteGlowParts, 1.95, 4.4, 1.02, tx, 6.6, tz); // Luminous LED fuel price rows

    this.emitMergedMesh(this.bukGludukGroup, concreteParts, 'SpbuApron', 0x64748b, 0x334155, this.matGranitePbr);
    this.emitMergedMesh(this.bukGludukGroup, kioskParts, 'SpbuStructure', 0x38bdf8, 0xe2e8f0, this.matTrimPbr);
    this.emitMergedMesh(this.bukGludukGroup, redGlowParts, 'SpbuRedCanopy', 0xf43f5e, 0xe11d48, this.matSpbuRedPbr, false, false);
    this.emitMergedMesh(this.bukGludukGroup, whiteGlowParts, 'SpbuWhiteGlow', 0xffffff, 0xf8fafc, this.matSpbuWhiteGlowPbr, false, false);
    this.emitMergedMesh(this.bukGludukGroup, warmWindowParts, 'SpbuKioskGlow', 0xfbbf24, 0xf59e0b, this.matWarmWindowPbr, false, false);
  }

  /**
   * Pillar 1: Subtle wet-asphalt planar reflection sheen ring around the Jl. Tugu roundabout road.
   */
  private buildWetAsphaltReflectionZone(): void {
    const wetRingGeo = new THREE.RingGeometry(62.2, 72.2, 72, 1);
    wetRingGeo.rotateX(-Math.PI / 2);
    wetRingGeo.translate(3.7, 0.08, 5.7);
    this.wetReflectMesh = new THREE.Mesh(wetRingGeo, this.matWetAsphaltReflect);
    this.wetReflectMesh.name = 'WetAsphaltPlanarReflectionZone';
    this.tuguReflector.registerMesh(this.wetReflectMesh);
    this.group.add(this.wetReflectMesh);
  }

  /**
   * Pillar 5: Grounded Contact-Shadow Ambient Occlusion decals strictly at y = 0.18 (with polygonOffset).
   */
  private buildLandmarkContactAO(): void {
    const decals: Array<{ x: number; y: number; z: number; sx: number; sz: number }> = [
      { x: 0, y: 0.18, z: 0, sx: 38, sz: 38 }, // Kolam Teratai & Monumen Tugu outer rim AO
      { x: BALAI_KOTA_POSITION.x, y: 0.18, z: BALAI_KOTA_POSITION.z, sx: 92, sz: 42 },
      { x: DPRD_POSITION.x, y: 0.18, z: DPRD_POSITION.z, sx: 70, sz: 54 },
      { x: STASIUN_POSITION.x, y: 0.18, z: STASIUN_POSITION.z, sx: 46, sz: 98 },
      { x: BUK_GLUDUK_POSITION.x, y: 0.18, z: BUK_GLUDUK_POSITION.z, sx: 42, sz: 46 },
      { x: SMAN1_POSITION.x, y: 0.18, z: SMAN1_POSITION.z, sx: 64, sz: 42 },
      { x: KORAMIL_POSITION.x, y: 0.18, z: KORAMIL_POSITION.z, sx: 48, sz: 48 },
    ];

    const geo = new THREE.PlaneGeometry(1, 1);
    geo.rotateX(-Math.PI / 2);
    this.aoDecalsMesh = new THREE.InstancedMesh(geo, this.matAoDecal, decals.length);
    this.aoDecalsMesh.name = 'LandmarkContactAO';

    const dummy = new THREE.Object3D();
    for (let i = 0; i < decals.length; i++) {
      const d = decals[i];
      dummy.position.set(d.x, d.y, d.z);
      dummy.scale.set(d.sx, 1, d.sz);
      dummy.updateMatrix();
      this.aoDecalsMesh.setMatrixAt(i, dummy.matrix);
    }
    this.aoDecalsMesh.instanceMatrix.needsUpdate = true;
    this.group.add(this.aoDecalsMesh);
  }

  public getReflectiveMeshes(): THREE.Object3D[] {
    const out: THREE.Object3D[] = [];
    if (this.waterMesh) out.push(this.waterMesh);
    if (this.wetReflectMesh) out.push(this.wetReflectMesh);
    return out;
  }

  public applyGraphicStage(stage: number): void {
    const mode = stage === 1 ? 'wireframe' : stage === 2 ? 'flat' : 'pbr';

    for (const item of this.swappable) {
      item.mesh.material = item[mode];
    }

    this.matWarmWindowPbr.emissiveIntensity = stage >= 4 ? 1.45 : stage >= 3 ? 0.55 : 0.0;
    this.matGoldAccentPbr.emissiveIntensity = stage >= 4 ? 0.35 : 0.05;
    this.matLotusGlowPbr.emissiveIntensity = stage >= 4 ? 0.65 : 0.0;
    this.matSpbuRedPbr.emissiveIntensity = stage >= 4 ? 2.2 : stage >= 3 ? 0.35 : 0.0;
    this.matSpbuWhiteGlowPbr.emissiveIntensity = stage >= 4 ? 2.4 : stage >= 3 ? 0.35 : 0.0;

    if (this.waterMesh) {
      if (stage === 1) {
        this.waterMesh.material = this.matWaterWire;
      } else if (stage === 2) {
        this.waterMesh.material = this.matWaterFlat;
      } else if (stage < 9) {
        this.waterMesh.material = this.matWaterPbr;
      } else {
        this.waterMesh.material = this.matWaterPlanarFlow;
      }
    }

    if (this.wetReflectMesh) {
      this.wetReflectMesh.visible = stage >= 9;
    }
    if (this.aoDecalsMesh) {
      this.aoDecalsMesh.visible = stage >= 3;
    }
  }

  public update(_delta: number, elapsed: number): void {
    this.matWaterPlanarFlow.uniforms.uTime.value = elapsed;
    this.matWetAsphaltReflect.uniforms.uTime.value = elapsed;
  }

  public dispose(): void {
    this.tuguReflector.dispose();
    this.waterNormalMap.dispose();
    this.pondFlowMap.dispose();
    this.pavingTexture.dispose();
    this.lawnTexture.dispose();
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
