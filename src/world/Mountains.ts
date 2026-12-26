import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

interface MountainPeakSpec {
  name: string;
  angle: number;
  distance: number;
  baseRadiusX: number;
  baseRadiusZ: number;
  height: number;
  sharpness: number;
  ridgeNoise: number;
  seed: number;
}

/**
 * Multi-octave procedural heightmap/noise vertex displacement for volcanic mountain ridges (Pillar 4).
 */
function buildPeakGeometry(spec: MountainPeakSpec): THREE.BufferGeometry {
  const segR = 16;
  const segA = 32;
  const positions: number[] = [];
  const colors: number[] = [];

  const baseColor = new THREE.Color(0x131b31);
  const midColor = new THREE.Color(0x0a1122);
  const ridgeColor = new THREE.Color(0x283a62);

  const cx = Math.cos(spec.angle) * spec.distance;
  const cz = Math.sin(spec.angle) * spec.distance;
  const cosRot = Math.cos(spec.angle);
  const sinRot = Math.sin(spec.angle);

  const fbmNoise = (a: number, r: number): number =>
    Math.sin(a * 3 + spec.seed) * 0.45 +
    Math.cos(a * 5 - r * 4.5 + spec.seed * 1.7) * 0.3 +
    Math.sin(a * 9 + r * 7.2 + spec.seed * 2.3) * 0.16 +
    Math.cos(a * 15 - r * 11 + spec.seed * 3.1) * 0.09;

  const grid: Array<Array<{ x: number; y: number; z: number; c: THREE.Color }>> = [];

  for (let ir = 0; ir <= segR; ir++) {
    const rNorm = ir / segR;
    const row: Array<{ x: number; y: number; z: number; c: THREE.Color }> = [];

    for (let ia = 0; ia <= segA; ia++) {
      const a = (ia / segA) * Math.PI * 2;
      const n = fbmNoise(a, rNorm);

      const radiusScale = rNorm * (1 + n * 0.16 * rNorm);
      const localX = Math.cos(a) * spec.baseRadiusX * radiusScale;
      const localZ = Math.sin(a) * spec.baseRadiusZ * radiusScale;

      const wx = cx + localX * cosRot - localZ * sinRot;
      const wz = cz + localX * sinRot + localZ * cosRot;

      const radialFalloff = Math.pow(Math.max(0, 1 - rNorm), spec.sharpness);
      const ridgeDisp = 1 + n * spec.ridgeNoise * Math.sin(rNorm * Math.PI);
      const wy = Math.max(
        -10,
        spec.height * radialFalloff * ridgeDisp - (rNorm > 0.92 ? (rNorm - 0.92) * 90 : 0)
      );

      const hNorm = Math.max(0, Math.min(1, wy / Math.max(1, spec.height)));
      const c = new THREE.Color();
      if (hNorm < 0.35) {
        c.lerpColors(baseColor, midColor, hNorm / 0.35);
      } else {
        c.lerpColors(midColor, ridgeColor, Math.pow((hNorm - 0.35) / 0.65, 1.35));
      }

      row.push({ x: wx, y: wy, z: wz, c });
    }
    grid.push(row);
  }

  const pushVert = (v: { x: number; y: number; z: number; c: THREE.Color }) => {
    positions.push(v.x, v.y, v.z);
    colors.push(v.c.r, v.c.g, v.c.b);
  };

  for (let ir = 0; ir < segR; ir++) {
    for (let ia = 0; ia < segA; ia++) {
      const v00 = grid[ir][ia];
      const v10 = grid[ir + 1][ia];
      const v01 = grid[ir][ia + 1];
      const v11 = grid[ir + 1][ia + 1];

      pushVert(v00); pushVert(v10); pushVert(v01);
      pushVert(v01); pushVert(v10); pushVert(v11);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

/**
 * Subtle, Realistic Malang Horizon Mountain Silhouette Ring (Phase 10 Proportions):
 * Vertical heights scaled down ~60% so Gunung Kawi, Arjuno-Welirang, Penanggungan,
 * and Semeru peek gently above the city skyline as realistic distant silhouettes.
 */
export class Mountains {
  public readonly group = new THREE.Group();

  private mesh: THREE.Mesh | null = null;
  private readonly pbrMat: THREE.MeshStandardMaterial;
  private readonly flatMat: THREE.MeshStandardMaterial;
  private readonly wireMat: THREE.MeshBasicMaterial;

  constructor() {
    this.group.name = 'MalangHorizonMountains';

    this.pbrMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      emissive: new THREE.Color(0x0a1224),
      emissiveIntensity: 0.68,
      roughness: 0.92,
      metalness: 0.04,
      flatShading: true,
      fog: false,
    });

    this.flatMat = new THREE.MeshStandardMaterial({
      color: 0x263248,
      roughness: 0.95,
      metalness: 0.0,
      flatShading: true,
      fog: false,
    });

    this.wireMat = new THREE.MeshBasicMaterial({
      color: 0x6366f1,
      wireframe: true,
      fog: false,
    });
  }

  public build(): void {
    // Heights scaled down ~60% for authentic distant skyline silhouette proportions
    const peaks: MountainPeakSpec[] = [
      // 1. GUNUNG SEMERU — East / SSE (+X, +Z), iconic distant volcanic cone
      {
        name: 'GunungSemeru',
        angle: 0.32,
        distance: 1680,
        baseRadiusX: 430,
        baseRadiusZ: 540,
        height: 215,
        sharpness: 1.52,
        ridgeNoise: 0.16,
        seed: 1.1,
      },
      {
        name: 'PegununganTengger',
        angle: -0.14,
        distance: 1700,
        baseRadiusX: 360,
        baseRadiusZ: 620,
        height: 132,
        sharpness: 1.25,
        ridgeNoise: 0.28,
        seed: 2.7,
      },
      // 2. GUNUNG KAWI — West (-X), broad twin-ridged distant massif
      {
        name: 'GunungKawiMain',
        angle: Math.PI - 0.12,
        distance: 1600,
        baseRadiusX: 400,
        baseRadiusZ: 640,
        height: 148,
        sharpness: 1.15,
        ridgeNoise: 0.34,
        seed: 4.2,
      },
      {
        name: 'GunungKawiNorthShoulder',
        angle: Math.PI + 0.18,
        distance: 1640,
        baseRadiusX: 350,
        baseRadiusZ: 520,
        height: 130,
        sharpness: 1.2,
        ridgeNoise: 0.3,
        seed: 5.8,
      },
      // 3. GUNUNG ARJUNO-WELIRANG — Northwest (-X, -Z), sweeping volcanic ridge
      {
        name: 'GunungArjuno',
        angle: -Math.PI * 0.72,
        distance: 1640,
        baseRadiusX: 420,
        baseRadiusZ: 660,
        height: 185,
        sharpness: 1.32,
        ridgeNoise: 0.25,
        seed: 7.4,
      },
      {
        name: 'GunungWelirang',
        angle: -Math.PI * 0.8,
        distance: 1680,
        baseRadiusX: 340,
        baseRadiusZ: 450,
        height: 155,
        sharpness: 1.36,
        ridgeNoise: 0.22,
        seed: 8.9,
      },
      // 4. GUNUNG PENANGGUNGAN — Slightly further NNW, smaller symmetrical cone
      {
        name: 'GunungPenanggungan',
        angle: -Math.PI * 0.58,
        distance: 1780,
        baseRadiusX: 270,
        baseRadiusZ: 300,
        height: 118,
        sharpness: 1.6,
        ridgeNoise: 0.12,
        seed: 10.3,
      },
      // Subtle low horizon foothills
      {
        name: 'FoothillsSouth',
        angle: Math.PI * 0.52,
        distance: 1800,
        baseRadiusX: 320,
        baseRadiusZ: 760,
        height: 68,
        sharpness: 1.15,
        ridgeNoise: 0.3,
        seed: 12.1,
      },
      {
        name: 'FoothillsNorthEast',
        angle: -Math.PI * 0.32,
        distance: 1780,
        baseRadiusX: 290,
        baseRadiusZ: 560,
        height: 76,
        sharpness: 1.2,
        ridgeNoise: 0.26,
        seed: 14.5,
      },
    ];

    const geos = peaks.map((p) => buildPeakGeometry(p));
    const merged = mergeGeometries(geos, false);
    for (const g of geos) g.dispose();
    if (!merged) return;

    this.mesh = new THREE.Mesh(merged, this.pbrMat);
    this.mesh.name = 'HorizonMountainSilhouette';
    this.mesh.frustumCulled = false;
    this.group.add(this.mesh);
  }

  public applyGraphicStage(stage: number): void {
    if (!this.mesh) return;
    if (stage === 1) {
      this.mesh.material = this.wireMat;
    } else if (stage === 2) {
      this.mesh.material = this.flatMat;
    } else {
      this.mesh.material = this.pbrMat;
      this.pbrMat.emissiveIntensity = stage >= 4 ? 0.72 : 0.22;
    }
  }

  public dispose(): void {
    this.mesh?.geometry.dispose();
    this.pbrMat.dispose();
    this.flatMat.dispose();
    this.wireMat.dispose();
  }
}
