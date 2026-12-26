import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { OsmArea, OsmBuilding, OsmRoad, Point2D } from './MapBuilder';
import { BALAI_KOTA_POSITION } from './Landmarks';

interface TreePlacement {
  x: number;
  z: number;
  scale: number;
  rotY: number;
  tint: THREE.Color;
}

const TARGET_TREE_COUNT = 200;
const ALUN_ALUN_CENTER_X = 3.7;
const ALUN_ALUN_CENTER_Z = 5.7;
const ALUN_ALUN_CLEAR_RADIUS = 68.5; // Keep tall trees strictly outside Alun-Alun Tugu roundabout
const MIN_TREE_SPACING = 5.4;

const ROAD_HALF_WIDTH: Record<string, number> = {
  trunk: 5.5,
  trunk_link: 5.5,
  primary: 5.5,
  primary_link: 5.5,
  secondary: 4.5,
  secondary_link: 4.5,
  tertiary: 3.8,
  tertiary_link: 3.8,
  residential: 3.0,
  unclassified: 3.0,
  living_street: 3.0,
  service: 2.2,
  footway: 1.5,
};

function pointInPolygon(x: number, z: number, poly: Point2D[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0];
    const zi = poly[i][1];
    const xj = poly[j][0];
    const zj = poly[j][1];
    const intersect =
      zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function distToSegmentSq(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number
): number {
  const dx = bx - ax;
  const dz = bz - az;
  const lenSq = dx * dx + dz * dz;
  if (lenSq < 1e-6) {
    return (px - ax) * (px - ax) + (pz - az) * (pz - az);
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / lenSq));
  const cx = ax + t * dx;
  const cz = az + t * dz;
  return (px - cx) * (px - cx) + (pz - cz) * (pz - cz);
}

/**
 * PILLAR 8: Procedural Alpha-Masked Tropical Leaf Cluster Texture (Canvas 2D, alphaTest: 0.5).
 */
function createLeafClusterAlphaTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  let seed = 442027;
  const rand = (): number => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967295;
  };

  // Small central woody twig stem
  ctx.strokeStyle = '#3b2818';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(size * 0.5, size * 0.85);
  ctx.lineTo(size * 0.5, size * 0.25);
  ctx.stroke();

  // Radiating crisp organic oval compound leaves (sharp alpha silhouette)
  const leafCount = 34;
  for (let i = 0; i < leafCount; i++) {
    const angle = (i / leafCount) * Math.PI * 2 + (rand() - 0.5) * 0.35;
    const dist = 16 + rand() * 72;
    const lx = size * 0.5 + Math.cos(angle) * dist;
    const ly = size * 0.5 + Math.sin(angle) * dist;
    const rx = 18 + rand() * 16;
    const ry = 9 + rand() * 8;

    ctx.save();
    ctx.translate(lx, ly);
    ctx.rotate(angle);
    const shade = 145 + Math.floor(rand() * 85);
    ctx.fillStyle = `rgb(${Math.floor(shade * 0.55)}, ${shade}, ${Math.floor(shade * 0.62)})`;
    ctx.beginPath();
    ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();

    // Leaf central vein accent
    ctx.strokeStyle = 'rgba(20, 48, 30, 0.45)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(-rx * 0.7, 0);
    ctx.lineTo(rx * 0.7, 0);
    ctx.stroke();
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * PILLAR 8: Procedural Alpha-Masked Grass-Blade Tuft Texture (Canvas 2D, alphaTest: 0.5).
 */
function createGrassTuftAlphaTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  let seed = 912027;
  const rand = (): number => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967295;
  };

  for (let i = 0; i < 18; i++) {
    const baseX = 16 + (i / 17) * (size - 32) + (rand() - 0.5) * 6;
    const tipX = baseX + (baseX - size * 0.5) * 0.55 + (rand() - 0.5) * 14;
    const tipY = 12 + rand() * 38;
    const halfBase = 3 + rand() * 2.5;

    const grad = ctx.createLinearGradient(baseX, size, tipX, tipY);
    grad.addColorStop(0, '#0f331e');
    grad.addColorStop(0.6, '#1f5e36');
    grad.addColorStop(1, '#3c8c53');

    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(baseX - halfBase, size);
    ctx.quadraticCurveTo((baseX + tipX) * 0.5, (size + tipY) * 0.55, tipX, tipY);
    ctx.quadraticCurveTo((baseX + tipX) * 0.5 + 3, (size + tipY) * 0.55, baseX + halfBase, size);
    ctx.closePath();
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * PILLAR 7 & 8: Recursive Mathematical Fractal Branching Tree Builder!
 * Recursively splits trunk -> primary boughs -> secondary branches and spawns
 * crossed alpha-masked leaf-cluster cards directly at every secondary branch tip.
 */
function buildFractalTreeMeshes(): {
  branchGeo: THREE.BufferGeometry;
  leafCardsGeo: THREE.BufferGeometry;
} {
  const branchParts: THREE.BufferGeometry[] = [];
  const leafCardParts: THREE.BufferGeometry[] = [];

  const up = new THREE.Vector3(0, 1, 0);
  const tmpQuat = new THREE.Quaternion();
  const tmpMat = new THREE.Matrix4();
  const tmpScale = new THREE.Vector3(1, 1, 1);

  let seed = 202707;
  const rand = (): number => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967295;
  };

  const addBranchSegment = (
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    length: number,
    rBottom: number,
    rTop: number,
    depth: number
  ): void => {
    const radialSegs = depth === 0 ? 6 : 5;
    const cyl = new THREE.CylinderGeometry(rTop, rBottom, length, radialSegs, 1);
    cyl.translate(0, length * 0.5, 0);

    tmpQuat.setFromUnitVectors(up, dir.clone().normalize());
    tmpMat.compose(origin, tmpQuat, tmpScale);
    cyl.applyMatrix4(tmpMat);

    const ni = cyl.index ? cyl.toNonIndexed() : cyl;
    if (ni !== cyl) cyl.dispose();
    if (ni.attributes.uv) ni.deleteAttribute('uv');
    ni.computeVertexNormals();
    branchParts.push(ni);

    const tip = origin.clone().addScaledVector(dir, length);

    if (depth >= 2) {
      // Spawn 3 crossed alpha-tested leaf cluster cards around each terminal fractal twig
      const cardSize = 2.45 + rand() * 0.85;
      for (let c = 0; c < 3; c++) {
        const card = new THREE.PlaneGeometry(cardSize, cardSize);
        card.rotateY((c / 3) * Math.PI + rand() * 0.4);
        card.rotateX((rand() - 0.5) * 0.55);
        card.translate(
          tip.x + (rand() - 0.5) * 0.5,
          tip.y + (rand() - 0.3) * 0.4,
          tip.z + (rand() - 0.5) * 0.5
        );
        const cardNi = card.index ? card.toNonIndexed() : card;
        if (cardNi !== card) card.dispose();
        cardNi.computeVertexNormals();
        leafCardParts.push(cardNi);
      }
      return;
    }

    // Recursive fractal split: trunk splits into 4 primary limbs, each into 3 secondary branches
    const childCount = depth === 0 ? 4 : 3;
    const baseAzimuth = rand() * Math.PI * 2;
    for (let i = 0; i < childCount; i++) {
      const az = baseAzimuth + (i / childCount) * Math.PI * 2 + (rand() - 0.5) * 0.45;
      const spread = depth === 0 ? 0.52 + rand() * 0.24 : 0.46 + rand() * 0.28;

      const childDir = new THREE.Vector3(
        Math.sin(spread) * Math.cos(az),
        Math.cos(spread),
        Math.sin(spread) * Math.sin(az)
      )
        .addScaledVector(dir, 0.35)
        .normalize();

      addBranchSegment(
        tip,
        childDir,
        length * (0.64 + rand() * 0.14),
        rTop * 0.92,
        rTop * 0.56,
        depth + 1
      );
    }
  };

  addBranchSegment(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 1, 0), 2.85, 0.34, 0.21, 0);

  const branchGeo = mergeGeometries(branchParts, false) ?? new THREE.CylinderGeometry(0.18, 0.32, 3, 6);
  const leafCardsGeo = mergeGeometries(leafCardParts, false) ?? new THREE.PlaneGeometry(2, 2);

  for (const p of branchParts) p.dispose();
  for (const p of leafCardParts) p.dispose();

  return { branchGeo, leafCardsGeo };
}

function createCrossedGrassTuftGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 2; i++) {
    const g = new THREE.PlaneGeometry(1.15, 0.65);
    g.translate(0, 0.31, 0);
    g.rotateY((i * Math.PI) / 2 + 0.3);
    const ni = g.index ? g.toNonIndexed() : g;
    if (ni !== g) g.dispose();
    ni.computeVertexNormals();
    parts.push(ni);
  }
  const merged = mergeGeometries(parts, false) ?? new THREE.PlaneGeometry(1, 0.6);
  for (const p of parts) p.dispose();
  return merged;
}

/**
 * Fractal Branching Trees + Alpha-Masked Leaf Canopies + Alpha-Masked Grass Tufts (Pillars 7 & 8).
 * Strictly InstancedMesh (3 draw calls total) and strictly cleared from inside Alun-Alun Tugu.
 */
export class FoliageSystem {
  public readonly group = new THREE.Group();
  public treeCount = 0;

  private trunksMesh: THREE.InstancedMesh | null = null;
  private canopiesMesh: THREE.InstancedMesh | null = null;
  private grassTuftsMesh: THREE.InstancedMesh | null = null;

  private readonly leafTexture: THREE.CanvasTexture;
  private readonly grassTexture: THREE.CanvasTexture;

  private readonly trunkMat: THREE.MeshStandardMaterial;
  private readonly canopyMat: THREE.MeshStandardMaterial;
  private readonly grassMat: THREE.MeshStandardMaterial;

  private readonly trunkFlatMat: THREE.MeshStandardMaterial;
  private readonly canopyFlatMat: THREE.MeshStandardMaterial;
  private readonly grassFlatMat: THREE.MeshStandardMaterial;

  private readonly trunkWireMat: THREE.MeshBasicMaterial;
  private readonly canopyWireMat: THREE.MeshBasicMaterial;

  private readonly trunkGeo: THREE.BufferGeometry;
  private readonly canopyGeo: THREE.BufferGeometry;
  private readonly grassGeo: THREE.BufferGeometry;

  private placements: TreePlacement[] = [];
  private readonly swayDummy = new THREE.Object3D();

  constructor() {
    this.group.name = 'FoliageSystem';

    const { branchGeo, leafCardsGeo } = buildFractalTreeMeshes();
    this.trunkGeo = branchGeo;
    this.canopyGeo = leafCardsGeo;
    this.grassGeo = createCrossedGrassTuftGeometry();

    this.leafTexture = createLeafClusterAlphaTexture();
    this.grassTexture = createGrassTuftAlphaTexture();

    this.trunkMat = new THREE.MeshStandardMaterial({
      color: 0x452f20,
      roughness: 0.92,
      metalness: 0.03,
    });

    // Alpha-tested leaf cluster cards (alphaTest: 0.5) for crisp organic silhouettes
    this.canopyMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: this.leafTexture,
      alphaTest: 0.5,
      side: THREE.DoubleSide,
      roughness: 0.82,
      metalness: 0.04,
    });

    this.grassMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: this.grassTexture,
      alphaTest: 0.5,
      side: THREE.DoubleSide,
      roughness: 0.88,
      metalness: 0.02,
    });

    this.trunkFlatMat = new THREE.MeshStandardMaterial({
      color: 0x5c3d28,
      roughness: 0.95,
      metalness: 0.0,
      flatShading: true,
    });
    this.canopyFlatMat = new THREE.MeshStandardMaterial({
      color: 0x1e5c3a,
      map: this.leafTexture,
      alphaTest: 0.5,
      side: THREE.DoubleSide,
      roughness: 0.92,
      metalness: 0.0,
      flatShading: true,
    });
    this.grassFlatMat = new THREE.MeshStandardMaterial({
      color: 0x22663c,
      map: this.grassTexture,
      alphaTest: 0.5,
      side: THREE.DoubleSide,
      flatShading: true,
    });

    this.trunkWireMat = new THREE.MeshBasicMaterial({ color: 0xa16207, wireframe: true });
    this.canopyWireMat = new THREE.MeshBasicMaterial({ color: 0x22c55e, wireframe: true });
  }

  public populate(
    parks: OsmArea[],
    roads: OsmRoad[] = [],
    buildings: OsmBuilding[] = [],
    brantasCurve?: THREE.CatmullRomCurve3
  ): void {
    const buildingBounds = buildings.map((b) => {
      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (const [x, z] of b.points) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (z < minZ) minZ = z;
        if (z > maxZ) maxZ = z;
      }
      return {
        minX: minX - 1.5,
        maxX: maxX + 1.5,
        minZ: minZ - 1.5,
        maxZ: maxZ + 1.5,
        pts: b.points,
      };
    });

    const roadSegments: Array<{ ax: number; az: number; bx: number; bz: number; clearSq: number }> = [];
    for (const r of roads) {
      const halfW = ROAD_HALF_WIDTH[r.type] ?? 2.8;
      const clear = halfW + 1.8;
      const clearSq = clear * clear;
      for (let i = 0; i < r.points.length - 1; i++) {
        roadSegments.push({
          ax: r.points[i][0],
          az: r.points[i][1],
          bx: r.points[i + 1][0],
          bz: r.points[i + 1][1],
          clearSq,
        });
      }
    }

    let seed = 772027;
    const rand = (): number => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967295;
    };

    const placements: TreePlacement[] = [];
    const minSpacingSq = MIN_TREE_SPACING * MIN_TREE_SPACING;

    const canopyPalette = [
      new THREE.Color(0x164a2c),
      new THREE.Color(0x1d5b36),
      new THREE.Color(0x23693f),
      new THREE.Color(0x133f25),
      new THREE.Color(0x287346),
    ];

    const isValidSpot = (x: number, z: number): boolean => {
      if (x * x + z * z > 660 * 660) return false;

      // Strictly clear ALL tall trees from inside Alun-Alun Tugu roundabout
      const dxPark = x - ALUN_ALUN_CENTER_X;
      const dzPark = z - ALUN_ALUN_CENTER_Z;
      if (dxPark * dxPark + dzPark * dzPark < ALUN_ALUN_CLEAR_RADIUS * ALUN_ALUN_CLEAR_RADIUS) {
        return false;
      }

      const dxB = x - BALAI_KOTA_POSITION.x;
      const dzB = z - BALAI_KOTA_POSITION.z;
      if (Math.abs(dxB) < 42 && Math.abs(dzB) < 22) return false;

      for (const seg of roadSegments) {
        if (distToSegmentSq(x, z, seg.ax, seg.az, seg.bx, seg.bz) < seg.clearSq) return false;
      }
      for (const b of buildingBounds) {
        if (x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ) {
          if (pointInPolygon(x, z, b.pts)) return false;
        }
      }
      for (const existing of placements) {
        const dx = existing.x - x;
        const dz = existing.z - z;
        if (dx * dx + dz * dz < minSpacingSq) return false;
      }
      return true;
    };

    const addTree = (x: number, z: number): boolean => {
      if (!isValidSpot(x, z)) return false;
      const scale = 0.78 + rand() * 0.58;
      const rotY = rand() * Math.PI * 2;
      const baseColor = canopyPalette[Math.floor(rand() * canopyPalette.length)].clone();
      baseColor.offsetHSL((rand() - 0.5) * 0.03, (rand() - 0.5) * 0.05, (rand() - 0.5) * 0.03);
      placements.push({ x, z, scale, rotY, tint: baseColor });
      return true;
    };

    // 1. Outer parks (excluding Alun-Alun Bundar Malang)
    const parkTarget = 85;
    const parkMeta = parks
      .filter((p) => p.points.length >= 3 && p.id !== 149724749 && !p.name?.includes('Alun'))
      .map((p) => {
        let minX = Infinity;
        let maxX = -Infinity;
        let minZ = Infinity;
        let maxZ = -Infinity;
        for (const [x, z] of p.points) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (z < minZ) minZ = z;
          if (z > maxZ) maxZ = z;
        }
        return { poly: p.points, minX, maxX, minZ, maxZ };
      });

    let parkAttempts = 0;
    while (placements.length < parkTarget && parkMeta.length > 0 && parkAttempts < 2800) {
      parkAttempts++;
      const park = parkMeta[Math.floor(rand() * parkMeta.length)];
      const x = park.minX + rand() * (park.maxX - park.minX);
      const z = park.minZ + rand() * (park.maxZ - park.minZ);
      if (pointInPolygon(x, z, park.poly)) addTree(x, z);
    }

    // 2. Main road outer boulevards
    const mainRoads = roads.filter(
      (r) => r.type === 'primary' || r.type === 'secondary' || r.type === 'tertiary'
    );
    for (const road of mainRoads) {
      if (placements.length >= TARGET_TREE_COUNT) break;
      const halfW = ROAD_HALF_WIDTH[road.type] ?? 4.5;
      for (let i = 0; i < road.points.length - 1; i++) {
        if (placements.length >= TARGET_TREE_COUNT) break;
        const [ax, az] = road.points[i];
        const [bx, bz] = road.points[i + 1];
        const segLen = Math.hypot(bx - ax, bz - az);
        if (segLen < 8) continue;
        const nx = -(bz - az) / segLen;
        const nz = (bx - ax) / segLen;
        const steps = Math.max(1, Math.floor(segLen / 16));

        for (let s = 0; s < steps; s++) {
          if (placements.length >= TARGET_TREE_COUNT) break;
          const t = (s + 0.3 + rand() * 0.4) / steps;
          const baseX = ax + (bx - ax) * t;
          const baseZ = az + (bz - az) * t;
          for (const side of [-1, 1]) {
            if (placements.length >= TARGET_TREE_COUNT) break;
            if (rand() > 0.65) continue;
            const offset = halfW + 3.0 + rand() * 2.2;
            addTree(baseX + nx * side * offset, baseZ + nz * side * offset);
          }
        }
      }
    }

    let extraAttempts = 0;
    while (placements.length < TARGET_TREE_COUNT && mainRoads.length > 0 && extraAttempts < 1400) {
      extraAttempts++;
      const road = mainRoads[Math.floor(rand() * mainRoads.length)];
      if (road.points.length < 2) continue;
      const idx = Math.floor(rand() * (road.points.length - 1));
      const [ax, az] = road.points[idx];
      const [bx, bz] = road.points[idx + 1];
      const segLen = Math.hypot(bx - ax, bz - az) || 1;
      const nx = -(bz - az) / segLen;
      const nz = (bx - ax) / segLen;
      const t = rand();
      const side = rand() > 0.5 ? 1 : -1;
      const halfW = ROAD_HALF_WIDTH[road.type] ?? 4.5;
      addTree(
        ax + (bx - ax) * t + nx * side * (halfW + 2.8 + rand() * 3.0),
        az + (bz - az) * t + nz * side * (halfW + 2.8 + rand() * 3.0)
      );
    }

    this.placements = placements;
    this.treeCount = placements.length;

    const dummy = new THREE.Object3D();
    if (this.treeCount > 0) {
      this.trunksMesh = new THREE.InstancedMesh(this.trunkGeo, this.trunkMat, this.treeCount);
      this.trunksMesh.name = 'FractalTreeTrunks';
      this.trunksMesh.castShadow = true;
      this.trunksMesh.receiveShadow = true;

      this.canopiesMesh = new THREE.InstancedMesh(this.canopyGeo, this.canopyMat, this.treeCount);
      this.canopiesMesh.name = 'FractalTreeLeafCards';
      this.canopiesMesh.castShadow = true;

      for (let i = 0; i < this.treeCount; i++) {
        const p = placements[i];
        dummy.position.set(p.x, 0, p.z);
        dummy.rotation.set(0, p.rotY, 0);
        dummy.scale.setScalar(p.scale);
        dummy.updateMatrix();
        this.trunksMesh.setMatrixAt(i, dummy.matrix);
        this.canopiesMesh.setMatrixAt(i, dummy.matrix);
        this.canopiesMesh.setColorAt(i, p.tint);
      }

      this.trunksMesh.instanceMatrix.needsUpdate = true;
      this.canopiesMesh.instanceMatrix.needsUpdate = true;
      if (this.canopiesMesh.instanceColor) this.canopiesMesh.instanceColor.needsUpdate = true;
      this.group.add(this.trunksMesh, this.canopiesMesh);
    }

    // 3. Pillar 8: Alpha-Masked Grass-Blade Tufts along Alun-Alun lawn perimeter & Brantas riverbanks
    this.populateGrassTufts(rand, brantasCurve);
  }

  private populateGrassTufts(rand: () => number, brantasCurve?: THREE.CatmullRomCurve3): void {
    const tuftCount = 420;
    this.grassTuftsMesh = new THREE.InstancedMesh(this.grassGeo, this.grassMat, tuftCount);
    this.grassTuftsMesh.name = 'AlphaGrassTufts';

    const dummy = new THREE.Object3D();
    const tmpPos = new THREE.Vector3();
    const tmpTan = new THREE.Vector3();
    const tmpRight = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);

    for (let i = 0; i < tuftCount; i++) {
      let x = 0;
      let y = 0.2;
      let z = 0;

      if (i < 160) {
        // Outer Alun-Alun manicured grass edge bordering the patterned paving track
        const a = (i / 160) * Math.PI * 2 + (rand() - 0.5) * 0.05;
        const r = 48.2 + rand() * 1.8;
        x = ALUN_ALUN_CENTER_X + Math.cos(a) * r;
        z = ALUN_ALUN_CENTER_Z + Math.sin(a) * r;
        y = 0.2;
      } else if (i < 260) {
        // Inner Kolam Teratai grass rim
        const a = ((i - 160) / 100) * Math.PI * 2 + (rand() - 0.5) * 0.06;
        const r = 22.9 + rand() * 1.8;
        x = Math.cos(a) * r;
        z = Math.sin(a) * r;
        y = 0.2;
      } else if (brantasCurve) {
        // Sungai Brantas north & south displaced riverbanks
        const t = 0.1 + rand() * 0.8;
        const side = i % 2 === 0 ? 1 : -1;
        const off = 14.5 + rand() * 4.5;
        brantasCurve.getPointAt(t, tmpPos);
        brantasCurve.getTangentAt(t, tmpTan).normalize();
        tmpRight.crossVectors(up, tmpTan).normalize();
        x = tmpPos.x + tmpRight.x * side * off;
        z = tmpPos.z + tmpRight.z * side * off;
        y = 0.8 + rand() * 1.1;
      } else {
        const a = rand() * Math.PI * 2;
        const r = 32 + rand() * 14;
        x = ALUN_ALUN_CENTER_X + Math.cos(a) * r;
        z = ALUN_ALUN_CENTER_Z + Math.sin(a) * r;
        y = 0.2;
      }

      dummy.position.set(x, y, z);
      dummy.rotation.set(0, rand() * Math.PI * 2, 0);
      dummy.scale.setScalar(0.65 + rand() * 0.65);
      dummy.updateMatrix();
      this.grassTuftsMesh.setMatrixAt(i, dummy.matrix);
    }

    this.grassTuftsMesh.instanceMatrix.needsUpdate = true;
    this.group.add(this.grassTuftsMesh);
  }

  public applyGraphicStage(stage: number): void {
    this.group.visible = true;
    if (this.trunksMesh && this.canopiesMesh) {
      if (stage === 1) {
        this.trunksMesh.material = this.trunkWireMat;
        this.canopiesMesh.material = this.canopyWireMat;
      } else if (stage === 2) {
        this.trunksMesh.material = this.trunkFlatMat;
        this.canopiesMesh.material = this.canopyFlatMat;
      } else {
        this.trunksMesh.material = this.trunkMat;
        this.canopiesMesh.material = this.canopyMat;
      }
    }
    if (this.grassTuftsMesh) {
      if (stage === 1) this.grassTuftsMesh.material = this.canopyWireMat;
      else if (stage === 2) this.grassTuftsMesh.material = this.grassFlatMat;
      else this.grassTuftsMesh.material = this.grassMat;
    }
  }

  public update(_delta: number, elapsed: number): void {
    if (!this.group.visible || !this.canopiesMesh || this.treeCount === 0) return;

    const dummy = this.swayDummy;
    for (let i = 0; i < this.treeCount; i++) {
      const p = this.placements[i];
      const swayX = Math.sin(elapsed * 0.9 + p.x * 0.08 + p.z * 0.05) * 0.022;
      const swayZ = Math.cos(elapsed * 0.75 + p.z * 0.07) * 0.018;

      dummy.position.set(p.x, 0, p.z);
      dummy.rotation.set(swayX, p.rotY, swayZ);
      dummy.scale.setScalar(p.scale);
      dummy.updateMatrix();
      this.canopiesMesh.setMatrixAt(i, dummy.matrix);
    }
    this.canopiesMesh.instanceMatrix.needsUpdate = true;
  }

  public dispose(): void {
    this.trunkGeo.dispose();
    this.canopyGeo.dispose();
    this.grassGeo.dispose();
    this.leafTexture.dispose();
    this.grassTexture.dispose();
    this.trunkMat.dispose();
    this.canopyMat.dispose();
    this.grassMat.dispose();
    this.trunkFlatMat.dispose();
    this.canopyFlatMat.dispose();
    this.grassFlatMat.dispose();
    this.trunkWireMat.dispose();
    this.canopyWireMat.dispose();
  }
}
