import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  createBuildingWindowTextures,
  createWaterNormalTexture,
  HERO_LANDMARK_OSM_IDS,
  type BuildingWindowTextureSet,
} from './Landmarks';

export type Point2D = [number, number];

export interface OsmBuilding {
  id: number;
  name?: string;
  type: string;
  height: number;
  points: Point2D[];
}

export interface OsmRoad {
  id: number;
  name?: string;
  type: string;
  lanes?: number;
  oneway?: boolean;
  points: Point2D[];
}

export interface OsmArea {
  id: number;
  name?: string;
  type: string;
  points: Point2D[];
}

export interface MalangMapData {
  meta: {
    center: { lat: number; lon: number };
    radius: number;
    projection: string;
    generatedAt: string;
  };
  buildings: OsmBuilding[];
  roads: OsmRoad[];
  parks: OsmArea[];
  water: OsmArea[];
}

export interface MapBuildStats {
  buildings: number;
  roads: number;
  parks: number;
  water: number;
}

interface LayerMaterials {
  wireframe: THREE.Material;
  flat: THREE.Material;
  pbr: THREE.Material;
}

interface AsphaltTextureSet {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
}

const ROAD_WIDTH_MAP: Record<string, number> = {
  trunk: 10.5,
  trunk_link: 10,
  primary: 10,
  primary_link: 10,
  secondary: 8.2,
  secondary_link: 8,
  tertiary: 6.8,
  tertiary_link: 6.5,
  residential: 5,
  unclassified: 5,
  living_street: 5,
  service: 3.5,
  track: 3.5,
  footway: 2.2,
  pedestrian: 2.8,
  path: 2.0,
  steps: 2.2,
  corridor: 2.2,
  cycleway: 2.2,
};

const ROAD_ELEVATION_MAP: Record<string, number> = {
  trunk: 0.06,
  trunk_link: 0.06,
  primary: 0.06,
  primary_link: 0.06,
  secondary: 0.059,
  secondary_link: 0.059,
  tertiary: 0.058,
  tertiary_link: 0.058,
  residential: 0.057,
  unclassified: 0.057,
  living_street: 0.056,
  service: 0.055,
  track: 0.055,
  footway: 0.054,
  pedestrian: 0.054,
  path: 0.054,
  steps: 0.054,
  corridor: 0.054,
  cycleway: 0.054,
};

const CURB_ROAD_TYPES = new Set<string>([
  'trunk',
  'trunk_link',
  'primary',
  'primary_link',
  'secondary',
  'secondary_link',
  'tertiary',
  'tertiary_link',
]);

/**
 * Generates procedural PBR asphalt road textures via offscreen HTML5 Canvas:
 * - Diffuse: dark asphalt grain, subtle tire tracks, dashed white centerline, solid yellow/white edges
 * - Roughness: smoother polished tire tracks vs matte granular shoulders
 * - Bump: crisp fine mineral asphalt grain
 */
const CARVED_BRANTAS_WATER_IDS = new Set<number>([1455902430, 1455902431, 1455902432]);

/**
 * Generates a procedural terracotta/slate roof-tile PBR texture (Pillar 6) for
 * 1-story & 2-story Malang buildings along Jl. Tugu, Kertanegara, Stasiun, and Kayutangan.
 */
function createRoofTileTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#4e2c21';
  ctx.fillRect(0, 0, size, size);

  // Horizontal overlapping terracotta clay tile courses + vertical shingle grooves
  for (let y = 0; y < size; y += 16) {
    ctx.fillStyle = y % 32 === 0 ? 'rgba(128, 66, 44, 0.35)' : 'rgba(42, 22, 16, 0.32)';
    ctx.fillRect(0, y, size, 12);
    ctx.fillStyle = 'rgba(18, 10, 8, 0.55)';
    ctx.fillRect(0, y + 13, size, 3);
  }
  for (let x = 0; x < size; x += 12) {
    ctx.fillStyle = 'rgba(20, 12, 10, 0.3)';
    ctx.fillRect(x, 0, 2, size);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  tex.anisotropy = 4;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Pillar 5: Bakes vertical Ground Contact Ambient Occlusion into vertex colors
 * (darkens vertices near y = 0 by 0.42x, smoothly easing to 1.0x by y = 3.2m).
 */
function fillVertexColorWithGroundAO(geometry: THREE.BufferGeometry, baseColor: THREE.Color): void {
  const pos = geometry.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const ao = 0.42 + 0.58 * Math.min(1, Math.max(0, y / 3.2));
    colors[i * 3] = baseColor.r * ao;
    colors[i * 3 + 1] = baseColor.g * ao;
    colors[i * 3 + 2] = baseColor.b * ao;
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

function createAsphaltTextures(): AsphaltTextureSet {
  const size = 512;

  const diffCanvas = document.createElement('canvas');
  diffCanvas.width = size;
  diffCanvas.height = size;
  const dCtx = diffCanvas.getContext('2d')!;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d')!;

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d')!;

  // Base dark wet asphalt tone
  dCtx.fillStyle = '#151923';
  dCtx.fillRect(0, 0, size, size);

  rCtx.fillStyle = '#8a8a8a'; // Mid-rough base
  rCtx.fillRect(0, 0, size, size);

  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);

  // Subtle glossy wheel-wear tracks along left & right lanes
  for (const laneCenter of [size * 0.27, size * 0.73]) {
    const tireGrad = rCtx.createLinearGradient(laneCenter - 55, 0, laneCenter + 55, 0);
    tireGrad.addColorStop(0, 'rgba(138,138,138,0)');
    tireGrad.addColorStop(0.5, 'rgba(72,72,72,0.85)');
    tireGrad.addColorStop(1, 'rgba(138,138,138,0)');
    rCtx.fillStyle = tireGrad;
    rCtx.fillRect(laneCenter - 55, 0, 110, size);

    dCtx.fillStyle = 'rgba(8, 10, 16, 0.25)';
    dCtx.fillRect(laneCenter - 42, 0, 84, size);
  }

  // Deterministic fine asphalt aggregate grain
  let seed = 13372027;
  const rand = (): number => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967295;
  };

  for (let i = 0; i < 16000; i++) {
    const x = Math.floor(rand() * size);
    const y = Math.floor(rand() * size);
    const bright = rand() > 0.5;
    dCtx.fillStyle = bright ? 'rgba(65, 76, 98, 0.22)' : 'rgba(5, 7, 12, 0.34)';
    dCtx.fillRect(x, y, 2, 2);

    const bVal = bright ? 168 : 92;
    bCtx.fillStyle = `rgb(${bVal},${bVal},${bVal})`;
    bCtx.fillRect(x, y, 2, 2);
  }

  // Solid warm-yellow/white edge lines along left & right borders
  dCtx.fillStyle = 'rgba(232, 236, 242, 0.85)';
  dCtx.fillRect(24, 0, 10, size);
  dCtx.fillRect(size - 34, 0, 10, size);

  // Subtle amber-yellow shoulder accent line beside curb edge
  dCtx.fillStyle = 'rgba(245, 196, 81, 0.72)';
  dCtx.fillRect(10, 0, 6, size);
  dCtx.fillRect(size - 16, 0, 6, size);

  // Crisp dashed white centerline down u = 0.5 (2 dashes per 512px tile = ~16m)
  dCtx.fillStyle = 'rgba(240, 244, 248, 0.92)';
  dCtx.fillRect(size * 0.5 - 5, 32, 10, 180);
  dCtx.fillRect(size * 0.5 - 5, 288, 10, 180);

  // Painted markings have slightly higher roughness/bump relief
  rCtx.fillStyle = '#b8b8b8';
  rCtx.fillRect(24, 0, 10, size);
  rCtx.fillRect(size - 34, 0, 10, size);
  rCtx.fillRect(size * 0.5 - 5, 32, 10, 180);
  rCtx.fillRect(size * 0.5 - 5, 288, 10, 180);

  const configure = (canvas: HTMLCanvasElement, isColor: boolean): THREE.CanvasTexture => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = 8;
    if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  };

  return {
    map: configure(diffCanvas, true),
    roughnessMap: configure(roughCanvas, false),
    bumpMap: configure(bumpCanvas, false),
  };
}

function sanitizePolygon(points: Point2D[]): Point2D[] {
  const cleaned: Point2D[] = [];
  for (const pt of points) {
    const prev = cleaned[cleaned.length - 1];
    if (!prev || Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) > 0.05) {
      cleaned.push(pt);
    }
  }
  if (cleaned.length > 2) {
    const first = cleaned[0];
    const last = cleaned[cleaned.length - 1];
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) <= 0.05) {
      cleaned.pop();
    }
  }
  return cleaned;
}

function sanitizePolyline(points: Point2D[]): Point2D[] {
  const cleaned: Point2D[] = [];
  for (const pt of points) {
    const prev = cleaned[cleaned.length - 1];
    if (!prev || Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) > 0.05) {
      cleaned.push(pt);
    }
  }
  return cleaned;
}

function polygonArea(points: Point2D[]): number {
  let area = 0;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    area += points[j][0] * points[i][1] - points[i][0] * points[j][1];
  }
  return Math.abs(area) * 0.5;
}

function createShapeFromXZ(points: Point2D[]): THREE.Shape {
  const shape = new THREE.Shape();
  shape.moveTo(points[0][0], -points[0][1]);
  for (let i = 1; i < points.length; i++) {
    shape.lineTo(points[i][0], -points[i][1]);
  }
  shape.closePath();
  return shape;
}

function fillVertexColor(geometry: THREE.BufferGeometry, color: THREE.Color): void {
  const count = geometry.attributes.position.count;
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    colors[i * 3] = color.r;
    colors[i * 3 + 1] = color.g;
    colors[i * 3 + 2] = color.b;
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

function getBuildingColor(building: OsmBuilding): THREE.Color {
  const hash = ((building.id * 2654435761) >>> 0) / 4294967295;
  const heightNorm = Math.min(1, Math.max(0, (building.height - 6) / 16));

  const hue = 0.58 + (hash - 0.5) * 0.05;
  const sat = 0.14 + hash * 0.08;
  const light = 0.28 + heightNorm * 0.18 + (hash - 0.5) * 0.05;

  return new THREE.Color().setHSL(hue, sat, light);
}

function getRoadColor(type: string): THREE.Color {
  if (type === 'primary' || type === 'primary_link' || type === 'trunk' || type === 'trunk_link') {
    return new THREE.Color(0x3a4356);
  }
  if (type === 'secondary' || type === 'secondary_link' || type === 'tertiary' || type === 'tertiary_link') {
    return new THREE.Color(0x2f3747);
  }
  if (type === 'footway' || type === 'pedestrian' || type === 'path' || type === 'steps') {
    return new THREE.Color(0x474f63);
  }
  return new THREE.Color(0x262d3b);
}

function applyBuildingWindowUVs(geometry: THREE.BufferGeometry, buildingId: number): void {
  const pos = geometry.attributes.position;
  const norm = geometry.attributes.normal;
  const uvs = new Float32Array(pos.count * 2);

  const hash = ((buildingId * 2654435761) >>> 0) / 4294967295;
  const uOffset = Math.floor(hash * 16) / 16;
  const vOffset = Math.floor(((hash * 13.7) % 1) * 16) / 16;

  const scaleU = 1 / 16;
  const scaleV = 1 / 24;

  for (let i = 0; i < pos.count; i++) {
    const ny = Math.abs(norm.getY(i));
    if (ny > 0.5) {
      uvs[i * 2] = 0.002;
      uvs[i * 2 + 1] = 0.002;
    } else {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const nx = Math.abs(norm.getX(i));
      const nz = Math.abs(norm.getZ(i));

      const horiz = nx > nz ? z : x;
      uvs[i * 2] = horiz * scaleU + uOffset;
      uvs[i * 2 + 1] = y * scaleV + vOffset;
    }
  }

  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
}

interface RibbonResult {
  roadGeo: THREE.BufferGeometry;
  curbGeo: THREE.BufferGeometry | null;
}

/**
 * Builds a miter-joined road ribbon with arc-length UVs for dashed lane markings
 * AND optional 3D raised concrete curbs (y = 0.22m above road surface) along both edges.
 */
function buildRoadRibbonAndCurbs(
  rawPoints: Point2D[],
  width: number,
  elevation: number,
  color: THREE.Color,
  hasLaneMarkings: boolean,
  withRaisedCurbs: boolean
): RibbonResult | null {
  const points = sanitizePolyline(rawPoints);
  if (points.length < 2) return null;

  const isClosed =
    points.length > 3 &&
    Math.hypot(
      points[0][0] - points[points.length - 1][0],
      points[0][1] - points[points.length - 1][1]
    ) < 0.1;

  const ring = isClosed ? points.slice(0, -1) : points;
  const n = ring.length;
  if (n < 2) return null;

  const halfW = width * 0.5;
  const curbWidth = 0.85;
  const curbTopY = elevation + 0.22; // Crisp 0.22m physical curb elevation above road

  const leftPts: Point2D[] = new Array(n);
  const rightPts: Point2D[] = new Array(n);
  const outerLeftPts: Point2D[] = new Array(n);
  const outerRightPts: Point2D[] = new Array(n);
  const cumDist: number[] = new Array(n);

  const segNormal = (a: Point2D, b: Point2D): Point2D => {
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const len = Math.hypot(dx, dz) || 1;
    return [-dz / len, dx / len];
  };

  let distAcc = 0;
  for (let i = 0; i < n; i++) {
    if (i > 0) {
      distAcc += Math.hypot(ring[i][0] - ring[i - 1][0], ring[i][1] - ring[i - 1][1]);
    }
    cumDist[i] = distAcc;

    let nx = 0;
    let nz = 0;
    let miterFactor = 1;

    if (!isClosed && i === 0) {
      [nx, nz] = segNormal(ring[0], ring[1]);
    } else if (!isClosed && i === n - 1) {
      [nx, nz] = segNormal(ring[n - 2], ring[n - 1]);
    } else {
      const prev = ring[(i - 1 + n) % n];
      const curr = ring[i];
      const next = ring[(i + 1) % n];

      const [nPrevX, nPrevZ] = segNormal(prev, curr);
      const [nNextX, nNextZ] = segNormal(curr, next);

      let bx = nPrevX + nNextX;
      let bz = nPrevZ + nNextZ;
      const bLen = Math.hypot(bx, bz);

      if (bLen < 1e-4) {
        nx = nNextX;
        nz = nNextZ;
      } else {
        bx /= bLen;
        bz /= bLen;
        const dot = Math.max(0.48, bx * nNextX + bz * nNextZ);
        nx = bx;
        nz = bz;
        miterFactor = Math.min(1 / dot, 1.9);
      }
    }

    const [cx, cz] = ring[i];
    const innerScale = halfW * miterFactor;
    const outerScale = (halfW + curbWidth) * miterFactor;

    leftPts[i] = [cx - nx * innerScale, cz - nz * innerScale];
    rightPts[i] = [cx + nx * innerScale, cz + nz * innerScale];
    outerLeftPts[i] = [cx - nx * outerScale, cz - nz * outerScale];
    outerRightPts[i] = [cx + nx * outerScale, cz + nz * outerScale];
  }

  const segCount = isClosed ? n : n - 1;
  const positions = new Float32Array(segCount * 6 * 3);
  const normals = new Float32Array(segCount * 6 * 3);
  const colors = new Float32Array(segCount * 6 * 3);
  const uvs = new Float32Array(segCount * 6 * 2);

  // Vehicular roads map u in [0, 1] for dashed centerline + edge markings;
  // narrow footpaths map u in [0.16, 0.36] (clean asphalt grain, no highway markings)
  const uLeft = hasLaneMarkings ? 0.0 : 0.16;
  const uRight = hasLaneMarkings ? 1.0 : 0.36;
  const vTileMeters = 18.0;

  let pPtr = 0;
  let uvPtr = 0;
  const pushRoadVert = (x: number, y: number, z: number, u: number, v: number) => {
    positions[pPtr] = x;
    positions[pPtr + 1] = y;
    positions[pPtr + 2] = z;

    normals[pPtr] = 0;
    normals[pPtr + 1] = 1;
    normals[pPtr + 2] = 0;

    colors[pPtr] = color.r;
    colors[pPtr + 1] = color.g;
    colors[pPtr + 2] = color.b;
    pPtr += 3;

    uvs[uvPtr] = u;
    uvs[uvPtr + 1] = v;
    uvPtr += 2;
  };

  for (let i = 0; i < segCount; i++) {
    const j = (i + 1) % n;
    const l0 = leftPts[i];
    const r0 = rightPts[i];
    const l1 = leftPts[j];
    const r1 = rightPts[j];

    const v0 = cumDist[i] / vTileMeters;
    const v1 =
      j === 0
        ? (cumDist[i] + Math.hypot(ring[0][0] - ring[i][0], ring[0][1] - ring[i][1])) / vTileMeters
        : cumDist[j] / vTileMeters;

    pushRoadVert(l0[0], elevation, l0[1], uLeft, v0);
    pushRoadVert(l1[0], elevation, l1[1], uLeft, v1);
    pushRoadVert(r0[0], elevation, r0[1], uRight, v0);

    pushRoadVert(r0[0], elevation, r0[1], uRight, v0);
    pushRoadVert(l1[0], elevation, l1[1], uLeft, v1);
    pushRoadVert(r1[0], elevation, r1[1], uRight, v1);
  }

  const roadGeo = new THREE.BufferGeometry();
  roadGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  roadGeo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  roadGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  roadGeo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));

  // Optional 3D Raised Concrete Curbs along both sides (vertical inner riser + top concrete cap)
  let curbGeo: THREE.BufferGeometry | null = null;
  if (withRaisedCurbs) {
    // 2 sides * (top quad + vertical riser quad) = 4 quads = 24 vertices per segment
    const cPos = new Float32Array(segCount * 24 * 3);
    let cPtr = 0;

    const pushQuad = (
      ax: number, ay: number, az: number,
      bx: number, by: number, bz: number,
      cx: number, cy: number, cz: number,
      dx: number, dy: number, dz: number
    ) => {
      // Tri 1: A -> B -> C
      cPos[cPtr++] = ax; cPos[cPtr++] = ay; cPos[cPtr++] = az;
      cPos[cPtr++] = bx; cPos[cPtr++] = by; cPos[cPtr++] = bz;
      cPos[cPtr++] = cx; cPos[cPtr++] = cy; cPos[cPtr++] = cz;
      // Tri 2: A -> C -> D
      cPos[cPtr++] = ax; cPos[cPtr++] = ay; cPos[cPtr++] = az;
      cPos[cPtr++] = cx; cPos[cPtr++] = cy; cPos[cPtr++] = cz;
      cPos[cPtr++] = dx; cPos[cPtr++] = dy; cPos[cPtr++] = dz;
    };

    for (let i = 0; i < segCount; i++) {
      const j = (i + 1) % n;

      // Left curb top & inner vertical riser facing road
      const il0 = leftPts[i];
      const il1 = leftPts[j];
      const ol0 = outerLeftPts[i];
      const ol1 = outerLeftPts[j];
      pushQuad(
        ol0[0], curbTopY, ol0[1],
        ol1[0], curbTopY, ol1[1],
        il1[0], curbTopY, il1[1],
        il0[0], curbTopY, il0[1]
      );
      pushQuad(
        il0[0], curbTopY, il0[1],
        il1[0], curbTopY, il1[1],
        il1[0], elevation, il1[1],
        il0[0], elevation, il0[1]
      );

      // Right curb top & inner vertical riser facing road
      const ir0 = rightPts[i];
      const ir1 = rightPts[j];
      const or0 = outerRightPts[i];
      const or1 = outerRightPts[j];
      pushQuad(
        ir0[0], curbTopY, ir0[1],
        ir1[0], curbTopY, ir1[1],
        or1[0], curbTopY, or1[1],
        or0[0], curbTopY, or0[1]
      );
      pushQuad(
        ir0[0], elevation, ir0[1],
        ir1[0], elevation, ir1[1],
        ir1[0], curbTopY, ir1[1],
        ir0[0], curbTopY, ir0[1]
      );
    }

    curbGeo = new THREE.BufferGeometry();
    curbGeo.setAttribute('position', new THREE.BufferAttribute(cPos, 3));
    curbGeo.computeVertexNormals();
  }

  return { roadGeo, curbGeo };
}

export class MapBuilder {
  public readonly group = new THREE.Group();
  public stats: MapBuildStats = { buildings: 0, roads: 0, parks: 0, water: 0 };

  private groundMesh: THREE.Mesh | null = null;
  private buildingsMesh: THREE.Mesh | null = null;
  private buildingRoofsMesh: THREE.Mesh | null = null;
  private roadsMesh: THREE.Mesh | null = null;
  private curbsMesh: THREE.Mesh | null = null;
  private zebraMesh: THREE.Mesh | null = null;
  private parksMesh: THREE.Mesh | null = null;
  private waterMesh: THREE.Mesh | null = null;

  private readonly windowTextures: BuildingWindowTextureSet;
  private readonly roofTileTexture: THREE.CanvasTexture;
  private readonly asphaltTextures: AsphaltTextureSet;
  private readonly riverNormalMap: THREE.CanvasTexture;

  private readonly materials: {
    ground: LayerMaterials;
    buildings: LayerMaterials;
    buildingRoofs: LayerMaterials;
    roads: LayerMaterials;
    curbs: LayerMaterials;
    zebra: LayerMaterials;
    parks: LayerMaterials;
    water: LayerMaterials & { reflective: THREE.MeshStandardMaterial };
  };

  constructor() {
    this.group.name = 'MalangMapRoot';

    this.windowTextures = createBuildingWindowTextures();
    this.roofTileTexture = createRoofTileTexture();
    this.asphaltTextures = createAsphaltTextures();
    this.riverNormalMap = createWaterNormalTexture();
    this.riverNormalMap.repeat.set(16, 16);

    this.materials = {
      ground: {
        wireframe: new THREE.MeshBasicMaterial({ color: 0x1e293b, wireframe: true }),
        flat: new THREE.MeshStandardMaterial({
          color: 0x0b0e14,
          roughness: 0.96,
          metalness: 0.0,
          flatShading: true,
        }),
        pbr: new THREE.MeshStandardMaterial({
          color: 0x0b0e14,
          roughness: 0.88,
          metalness: 0.08,
        }),
      },
      buildings: {
        wireframe: new THREE.MeshBasicMaterial({ color: 0x38bdf8, wireframe: true }),
        flat: new THREE.MeshStandardMaterial({
          vertexColors: true,
          roughness: 0.85,
          metalness: 0.08,
          flatShading: true,
        }),
        pbr: new THREE.MeshStandardMaterial({
          color: 0xffffff,
          vertexColors: true, // Preserves baked ground-contact AO skirt (Pillar 5)
          map: this.windowTextures.map,
          emissive: new THREE.Color(0xffffff),
          emissiveMap: this.windowTextures.emissiveMap,
          emissiveIntensity: 1.35,
          roughnessMap: this.windowTextures.roughnessMap,
          roughness: 0.9,
          metalness: 0.14,
        }),
      },
      buildingRoofs: {
        wireframe: new THREE.MeshBasicMaterial({ color: 0xf59e0b, wireframe: true }),
        flat: new THREE.MeshStandardMaterial({
          color: 0x5c3628,
          roughness: 0.92,
          metalness: 0.0,
          flatShading: true,
        }),
        pbr: new THREE.MeshStandardMaterial({
          color: 0xffffff,
          map: this.roofTileTexture,
          roughness: 0.78,
          metalness: 0.08,
        }),
      },
      roads: {
        wireframe: new THREE.MeshBasicMaterial({ color: 0xf59e0b, wireframe: true }),
        flat: new THREE.MeshStandardMaterial({
          vertexColors: true,
          roughness: 0.92,
          metalness: 0.04,
          flatShading: true,
        }),
        // Phase 9 Procedural PBR Asphalt (roughness 0.38, metalness 0.18, diffuse + roughness + bump)
        pbr: new THREE.MeshStandardMaterial({
          color: 0xffffff,
          map: this.asphaltTextures.map,
          roughnessMap: this.asphaltTextures.roughnessMap,
          bumpMap: this.asphaltTextures.bumpMap,
          bumpScale: 0.045,
          roughness: 0.38,
          metalness: 0.18,
          envMapIntensity: 1.25,
        }),
      },
      curbs: {
        wireframe: new THREE.MeshBasicMaterial({ color: 0x94a3b8, wireframe: true }),
        flat: new THREE.MeshStandardMaterial({
          color: 0x525e72,
          roughness: 0.92,
          metalness: 0.0,
          flatShading: true,
        }),
        pbr: new THREE.MeshStandardMaterial({
          color: 0x434d5e,
          roughness: 0.78,
          metalness: 0.08,
        }),
      },
      zebra: {
        wireframe: new THREE.MeshBasicMaterial({ color: 0xf8fafc, wireframe: true }),
        flat: new THREE.MeshStandardMaterial({
          color: 0xe2e8f0,
          roughness: 0.9,
          metalness: 0.0,
          flatShading: true,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1,
        }),
        pbr: new THREE.MeshStandardMaterial({
          color: 0xdce3ec,
          roughness: 0.58,
          metalness: 0.05,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1,
        }),
      },
      parks: {
        wireframe: new THREE.MeshBasicMaterial({ color: 0x22c55e, wireframe: true }),
        flat: new THREE.MeshStandardMaterial({
          vertexColors: true,
          roughness: 0.94,
          metalness: 0.0,
          flatShading: true,
        }),
        pbr: new THREE.MeshStandardMaterial({
          color: 0x163c28,
          roughness: 0.92,
          metalness: 0.02,
        }),
      },
      water: {
        wireframe: new THREE.MeshBasicMaterial({ color: 0x0ea5e9, wireframe: true }),
        flat: new THREE.MeshStandardMaterial({
          color: 0x143b66,
          roughness: 0.45,
          metalness: 0.15,
          flatShading: true,
        }),
        pbr: new THREE.MeshStandardMaterial({
          color: 0x0b223a,
          roughness: 0.25,
          metalness: 0.35,
        }),
        reflective: new THREE.MeshStandardMaterial({
          color: 0x05101d,
          roughness: 0.08,
          metalness: 0.85,
          normalMap: this.riverNormalMap,
          normalScale: new THREE.Vector2(0.28, 0.28),
          envMapIntensity: 1.6,
        }),
      },
    };
  }

  public async load(url = '/data/malang-tugu.json'): Promise<MalangMapData> {
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`Failed to load map data from ${url}: HTTP ${response.status}`);
    }

    const data = (await response.json()) as MalangMapData;

    this.buildGround();
    this.buildParks(data.parks);
    this.buildWater(data.water);
    this.buildRoads(data.roads);
    this.buildZebraCrossings();
    this.buildBuildings(data.buildings);

    return data;
  }

  public applyGraphicStage(stage: number): void {
    const mode: keyof LayerMaterials = stage === 1 ? 'wireframe' : stage === 2 ? 'flat' : 'pbr';

    if (this.groundMesh) this.groundMesh.material = this.materials.ground[mode];
    if (this.buildingsMesh) this.buildingsMesh.material = this.materials.buildings[mode];
    if (this.buildingRoofsMesh) this.buildingRoofsMesh.material = this.materials.buildingRoofs[mode];
    if (this.roadsMesh) this.roadsMesh.material = this.materials.roads[mode];
    if (this.curbsMesh) this.curbsMesh.material = this.materials.curbs[mode];
    if (this.zebraMesh) this.zebraMesh.material = this.materials.zebra[mode];
    if (this.parksMesh) this.parksMesh.material = this.materials.parks[mode];

    if (this.waterMesh) {
      this.waterMesh.material =
        stage >= 9 ? this.materials.water.reflective : this.materials.water[mode];
    }

    const bPbr = this.materials.buildings.pbr as THREE.MeshStandardMaterial;
    bPbr.emissiveIntensity = stage >= 4 ? 1.45 : stage >= 3 ? 0.65 : 0.0;
  }

  public update(delta: number): void {
    this.riverNormalMap.offset.x = (this.riverNormalMap.offset.x + delta * 0.018) % 1;
    this.riverNormalMap.offset.y = (this.riverNormalMap.offset.y + delta * 0.012) % 1;
  }

  private buildGround(): void {
    const groundGeo = new THREE.PlaneGeometry(2200, 2200, 72, 72);
    groundGeo.rotateX(-Math.PI / 2);

    // Pillar 4: Subtle procedural micro-unevenness displacement on natural outer terrain (r > 180m)
    const pos = groundGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const r = Math.hypot(x, z);
      // Keep central urban/road/park core cleanly flat; apply subtle organic micro-relief outward
      if (r > 560) {
        const blend = Math.min(1, (r - 560) / 280);
        const disp =
          (Math.sin(x * 0.018 + z * 0.015) * 0.32 + Math.cos(x * 0.042 - z * 0.036) * 0.16) *
          blend;
        pos.setY(i, disp - 0.05);
      }
    }
    groundGeo.computeVertexNormals();

    this.groundMesh = new THREE.Mesh(groundGeo, this.materials.ground.pbr);
    this.groundMesh.receiveShadow = true;
    this.groundMesh.name = 'BaseGround';
    this.group.add(this.groundMesh);
  }

  private buildBuildings(buildings: OsmBuilding[]): void {
    const wallGeos: THREE.BufferGeometry[] = [];
    const roofGeos: THREE.BufferGeometry[] = [];

    for (const b of buildings) {
      if (HERO_LANDMARK_OSM_IDS.has(b.id)) continue;

      const pts = sanitizePolygon(b.points);
      if (pts.length < 3 || polygonArea(pts) < 0.5) continue;

      try {
        // 1-Story (4.5-6.5m) & 2-Story (7.5-12.5m) Indonesian urban height variety
        const hash = ((b.id * 2654435761) >>> 0) / 4294967295;
        let height = b.height;
        if (height > 5.8 && height < 14.5) {
          // Give clear 1-story vs 2-story silhouette rhythm instead of uniform height
          height = hash < 0.42 ? 4.4 + hash * 4.5 : 7.6 + (hash - 0.42) * 8.5;
        }

        const shape = createShapeFromXZ(pts);
        const extruded = new THREE.ExtrudeGeometry(shape, {
          depth: height,
          bevelEnabled: false,
          curveSegments: 1,
        });
        extruded.rotateX(-Math.PI / 2);

        const nonIndexed = extruded.index ? extruded.toNonIndexed() : extruded;
        if (nonIndexed !== extruded) extruded.dispose();

        nonIndexed.computeVertexNormals();
        applyBuildingWindowUVs(nonIndexed, b.id);
        fillVertexColorWithGroundAO(nonIndexed, getBuildingColor(b));
        wallGeos.push(nonIndexed);

        // Add pitched/hipped terracotta roofs & parapet/canopy accents on highlighted city buildings
        let minX = Infinity;
        let maxX = -Infinity;
        let minZ = Infinity;
        let maxZ = -Infinity;
        for (const [px, pz] of pts) {
          if (px < minX) minX = px;
          if (px > maxX) maxX = px;
          if (pz < minZ) minZ = pz;
          if (pz > maxZ) maxZ = pz;
        }
        const cx = (minX + maxX) * 0.5;
        const cz = (minZ + maxZ) * 0.5;
        const bw = maxX - minX;
        const bd = maxZ - minZ;

        // Add pitched/gabled hipped roofs on 1-story & 2-story buildings within core 560m radius
        if (
          Math.hypot(cx, cz) < 560 &&
          bw >= 4.5 &&
          bd >= 4.5 &&
          bw <= 34 &&
          bd <= 34 &&
          hash > 0.18
        ) {
          const roofH = Math.min(3.4, Math.max(1.4, Math.min(bw, bd) * 0.24));
          const cone = new THREE.ConeGeometry(0.72, roofH, 4);
          cone.rotateY(Math.PI / 4);
          cone.scale(bw * 1.04, 1, bd * 1.04);
          cone.translate(cx, height + roofH * 0.5 - 0.05, cz);
          const rNi = cone.index ? cone.toNonIndexed() : cone;
          if (rNi !== cone) cone.dispose();
          rNi.computeVertexNormals();
          roofGeos.push(rNi);
        }
      } catch {
        // Skip malformed OSM footprints gracefully
      }
    }

    if (wallGeos.length > 0) {
      const merged = mergeGeometries(wallGeos, false);
      for (const g of wallGeos) g.dispose();
      if (merged) {
        this.buildingsMesh = new THREE.Mesh(merged, this.materials.buildings.pbr);
        this.buildingsMesh.castShadow = true;
        this.buildingsMesh.receiveShadow = true;
        this.buildingsMesh.name = 'MergedBuildings';
        this.group.add(this.buildingsMesh);
        this.stats.buildings = wallGeos.length;
      }
    }

    if (roofGeos.length > 0) {
      const mergedRoofs = mergeGeometries(roofGeos, false);
      for (const g of roofGeos) g.dispose();
      if (mergedRoofs) {
        this.buildingRoofsMesh = new THREE.Mesh(mergedRoofs, this.materials.buildingRoofs.pbr);
        this.buildingRoofsMesh.castShadow = true;
        this.buildingRoofsMesh.receiveShadow = true;
        this.buildingRoofsMesh.name = 'MergedBuildingRoofs';
        this.group.add(this.buildingRoofsMesh);
      }
    }
  }

  private buildRoads(roads: OsmRoad[]): void {
    const roadGeos: THREE.BufferGeometry[] = [];
    const curbGeos: THREE.BufferGeometry[] = [];

    for (const road of roads) {
      const width = ROAD_WIDTH_MAP[road.type] ?? 5;
      const elevation = ROAD_ELEVATION_MAP[road.type] ?? 0.05;
      const color = getRoadColor(road.type);
      const hasLaneMarkings = width >= 5.0;
      const withCurbs = CURB_ROAD_TYPES.has(road.type);

      const res = buildRoadRibbonAndCurbs(
        road.points,
        width,
        elevation,
        color,
        hasLaneMarkings,
        withCurbs
      );
      if (res) {
        roadGeos.push(res.roadGeo);
        if (res.curbGeo) curbGeos.push(res.curbGeo);
      }
    }

    if (roadGeos.length > 0) {
      const mergedRoads = mergeGeometries(roadGeos, false);
      for (const g of roadGeos) g.dispose();
      if (mergedRoads) {
        this.roadsMesh = new THREE.Mesh(mergedRoads, this.materials.roads.pbr);
        this.roadsMesh.receiveShadow = true;
        this.roadsMesh.name = 'MergedRoads';
        this.group.add(this.roadsMesh);
        this.stats.roads = roadGeos.length;
      }
    }

    if (curbGeos.length > 0) {
      const mergedCurbs = mergeGeometries(curbGeos, false);
      for (const g of curbGeos) g.dispose();
      if (mergedCurbs) {
        this.curbsMesh = new THREE.Mesh(mergedCurbs, this.materials.curbs.pbr);
        this.curbsMesh.receiveShadow = true;
        this.curbsMesh.castShadow = true;
        this.curbsMesh.name = 'MergedRoadCurbs';
        this.group.add(this.curbsMesh);
      }
    }
  }

  /**
   * Places crisp zebra crosswalks near major intersections (Jl. Tugu, Jl. Kertanegara,
   * Stasiun Malang Kota Baru, Kayutangan Heritage, and Buk Gluduk) in 1 merged draw call.
   */
  private buildZebraCrossings(): void {
    const crossings: Array<{ x: number; z: number; rotY: number; width: number }> = [
      // Jl. Tugu roundabout approaches
      { x: -67, z: -13, rotY: 0.2, width: 9.2 }, // Jl. Kahuripan entry
      { x: 15, z: -70, rotY: 1.44, width: 7.4 }, // Jl. Suropati entry
      { x: 82, z: 7, rotY: -0.16, width: 9.5 }, // Jl. Kertanegara outbound
      { x: 78, z: 32, rotY: -0.16, width: 9.5 }, // Jl. Kertanegara inbound
      // Depan Stasiun Malang Kota Baru forecourt crossing
      { x: 312, z: 58, rotY: 1.48, width: 9.2 },
      // Koridor Kayutangan Heritage crossings (south, central, north)
      { x: -412, z: 342, rotY: 1.32, width: 9.4 },
      { x: -454, z: 162, rotY: 1.38, width: 9.4 },
      { x: -486, z: -6, rotY: 1.36, width: 9.4 },
      // Buk Gluduk / Jl. Brantas junction
      { x: 342, z: 312, rotY: 0.72, width: 9.2 },
    ];

    const parts: THREE.BufferGeometry[] = [];
    for (const c of crossings) {
      const stripes = Math.max(4, Math.floor(c.width / 1.15));
      for (let s = 0; s < stripes; s++) {
        const offset = (s - (stripes - 1) * 0.5) * 1.1;
        const g = new THREE.PlaneGeometry(3.4, 0.55);
        g.rotateX(-Math.PI / 2);
        g.translate(0, 0.072, offset);
        g.rotateY(c.rotY);
        g.translate(c.x, 0, c.z);
        const ni = g.index ? g.toNonIndexed() : g;
        if (ni !== g) g.dispose();
        if (ni.attributes.uv) ni.deleteAttribute('uv');
        ni.computeVertexNormals();
        parts.push(ni);
      }
    }

    const merged = mergeGeometries(parts, false);
    for (const p of parts) p.dispose();
    if (!merged) return;

    this.zebraMesh = new THREE.Mesh(merged, this.materials.zebra.pbr);
    this.zebraMesh.receiveShadow = true;
    this.zebraMesh.name = 'MergedZebraCrossings';
    this.group.add(this.zebraMesh);
  }

  private buildParks(parks: OsmArea[]): void {
    const geometries: THREE.BufferGeometry[] = [];

    for (const park of parks) {
      // Alun-Alun Bundar Malang (id 149724749) is replaced by our custom manicured lawn & patterned paving track in Landmarks.ts
      if (park.id === 149724749) continue;

      const pts = sanitizePolygon(park.points);
      if (pts.length < 3 || polygonArea(pts) < 0.5) continue;

      try {
        const shape = createShapeFromXZ(pts);
        const raw = new THREE.ShapeGeometry(shape);
        raw.rotateX(-Math.PI / 2);
        raw.translate(0, 0.03, 0);

        const nonIndexed = raw.index ? raw.toNonIndexed() : raw;
        if (nonIndexed !== raw) raw.dispose();

        if (nonIndexed.attributes.uv) nonIndexed.deleteAttribute('uv');
        nonIndexed.computeVertexNormals();

        const color = new THREE.Color(park.type === 'park' ? 0x1e5c3a : 0x256d45);
        fillVertexColor(nonIndexed, color);

        geometries.push(nonIndexed);
      } catch {
        // Skip malformed park polygons
      }
    }

    if (geometries.length === 0) return;

    const merged = mergeGeometries(geometries, false);
    for (const g of geometries) g.dispose();
    if (!merged) return;

    this.parksMesh = new THREE.Mesh(merged, this.materials.parks.pbr);
    this.parksMesh.receiveShadow = true;
    this.parksMesh.name = 'MergedParks';
    this.group.add(this.parksMesh);
    this.stats.parks = geometries.length;
  }

  private buildWater(waterAreas: OsmArea[]): void {
    const geometries: THREE.BufferGeometry[] = [];

    for (const water of waterAreas) {
      // Southeast Sungai Brantas channel is rendered by carved BrantasRiver.ts (planar reflection + flow map)
      if (CARVED_BRANTAS_WATER_IDS.has(water.id)) continue;
      const pts = sanitizePolygon(water.points);
      if (pts.length < 3 || polygonArea(pts) < 0.5) continue;

      try {
        const shape = createShapeFromXZ(pts);
        const raw = new THREE.ShapeGeometry(shape);
        raw.rotateX(-Math.PI / 2);
        raw.translate(0, 0.04, 0);

        const nonIndexed = raw.index ? raw.toNonIndexed() : raw;
        if (nonIndexed !== raw) raw.dispose();

        nonIndexed.computeVertexNormals();
        geometries.push(nonIndexed);
      } catch {
        // Skip malformed water polygons
      }
    }

    if (geometries.length === 0) return;

    const merged = mergeGeometries(geometries, false);
    for (const g of geometries) g.dispose();
    if (!merged) return;

    this.waterMesh = new THREE.Mesh(merged, this.materials.water.pbr);
    this.waterMesh.receiveShadow = true;
    this.waterMesh.name = 'MergedWater';
    this.group.add(this.waterMesh);
    this.stats.water = geometries.length;
  }

  public dispose(): void {
    this.windowTextures.map.dispose();
    this.windowTextures.emissiveMap.dispose();
    this.windowTextures.roughnessMap.dispose();
    this.roofTileTexture.dispose();
    this.asphaltTextures.map.dispose();
    this.asphaltTextures.roughnessMap.dispose();
    this.asphaltTextures.bumpMap.dispose();
    this.riverNormalMap.dispose();

    const meshes = [
      this.groundMesh,
      this.buildingsMesh,
      this.buildingRoofsMesh,
      this.roadsMesh,
      this.curbsMesh,
      this.zebraMesh,
      this.parksMesh,
      this.waterMesh,
    ];
    for (const mesh of meshes) {
      mesh?.geometry.dispose();
    }

    for (const set of Object.values(this.materials)) {
      set.wireframe.dispose();
      set.flat.dispose();
      set.pbr.dispose();
    }
    this.materials.water.reflective.dispose();
  }
}
