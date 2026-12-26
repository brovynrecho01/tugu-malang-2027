import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { OsmRoad, Point2D } from './MapBuilder';

/**
 * Extracts the real Kayutangan Heritage corridor (Jalan Jenderal Basuki Rachmat,
 * OSM ways 1171458359 + 1171458358) as a smooth CatmullRomCurve3 running South -> North.
 * Shared across KayutanganDistrict, CrowdSystem, and TrafficSystem for exact alignment.
 */
export function extractKayutanganCurve(roads: OsmRoad[]): THREE.CatmullRomCurve3 {
  const southSeg = roads.find((r) => r.id === 1171458359);
  const mainSeg = roads.find((r) => r.id === 1171458358);

  const pts: Point2D[] = [];
  if (southSeg) pts.push(...southSeg.points);
  if (mainSeg) pts.push(...(pts.length > 0 ? mainSeg.points.slice(1) : mainSeg.points));

  if (pts.length >= 6) {
    // Subsample gently for ultra-smooth spline tangents
    const vecs: THREE.Vector3[] = [];
    for (let i = 0; i < pts.length; i++) {
      const [x, z] = pts[i];
      if (
        vecs.length === 0 ||
        Math.hypot(x - vecs[vecs.length - 1].x, z - vecs[vecs.length - 1].z) > 4.0
      ) {
        vecs.push(new THREE.Vector3(x, 0.08, z));
      }
    }
    if (vecs.length >= 4) {
      return new THREE.CatmullRomCurve3(vecs, false, 'centripetal', 0.4);
    }
  }

  // Fallback aligned to real Basuki Rachmat coordinates
  return new THREE.CatmullRomCurve3(
    [
      new THREE.Vector3(-391, 0.08, 373),
      new THREE.Vector3(-420, 0.08, 332),
      new THREE.Vector3(-455, 0.08, 165),
      new THREE.Vector3(-499, 0.08, -67),
    ],
    false,
    'centripetal',
    0.4
  );
}

function prepGeo(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const ni = geo.index ? geo.toNonIndexed() : geo;
  if (ni !== geo) geo.dispose();
  if (ni.attributes.uv) ni.deleteAttribute('uv');
  ni.computeVertexNormals();
  return ni;
}

function createParkedCarGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const body = new THREE.BoxGeometry(1.75, 0.62, 4.0);
  body.translate(0, 0.52, 0);
  parts.push(prepGeo(body));

  const cabin = new THREE.BoxGeometry(1.5, 0.52, 2.05);
  cabin.translate(0, 1.04, -0.15);
  parts.push(prepGeo(cabin));

  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  return merged ?? new THREE.BoxGeometry(1.75, 1.25, 4.0);
}

function createParkedMotoGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const body = new THREE.BoxGeometry(0.52, 0.58, 1.75);
  body.translate(0, 0.45, 0);
  parts.push(prepGeo(body));

  const handle = new THREE.BoxGeometry(0.66, 0.36, 0.28);
  handle.translate(0, 0.88, 0.56);
  parts.push(prepGeo(handle));

  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  return merged ?? new THREE.BoxGeometry(0.55, 0.95, 1.75);
}

function createCafeClusterGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  // Bistro table
  const pole = new THREE.CylinderGeometry(0.05, 0.07, 0.78, 6);
  pole.translate(0, 0.39, 0);
  parts.push(prepGeo(pole));

  const top = new THREE.CylinderGeometry(0.55, 0.55, 0.06, 8);
  top.translate(0, 0.8, 0);
  parts.push(prepGeo(top));

  // Two cafe chairs flanking table
  for (const side of [-0.72, 0.72]) {
    const seat = new THREE.BoxGeometry(0.42, 0.46, 0.42);
    seat.translate(side, 0.23, 0);
    parts.push(prepGeo(seat));

    const back = new THREE.BoxGeometry(0.08, 0.48, 0.42);
    back.translate(side + (side > 0 ? 0.18 : -0.18), 0.65, 0);
    parts.push(prepGeo(back));
  }

  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  return merged ?? new THREE.CylinderGeometry(0.55, 0.55, 0.8, 8);
}

interface SwappableInstanced {
  mesh: THREE.InstancedMesh;
  wireframe: THREE.Material;
  flat: THREE.Material;
  pbr: THREE.Material;
}

/**
 * Koridor Kayutangan Heritage Nightlife District (Phase 7):
 * Strictly InstancedMesh architecture for 60 FPS:
 * - 44 Colonial Shophouses & Cafes (walls, pitched terracotta roofs, glowing storefront windows,
 *   vintage café awnings & illuminated heritage fascia signs)
 * - 56 Outdoor Street Cafe Seating Clusters + warm glowing bistro string/table lights
 * - 28 Roadside Parked Cars + 60 Parked Motorcycles neatly arranged along Kayutangan shoulders
 */
export class KayutanganDistrict {
  public readonly group = new THREE.Group();
  public curve: THREE.CatmullRomCurve3 | null = null;

  private readonly swappable: SwappableInstanced[] = [];
  private readonly ownedMaterials: THREE.Material[] = [];

  private readonly matTintedPbr: THREE.MeshStandardMaterial;
  private readonly matTintedFlat: THREE.MeshStandardMaterial;
  private readonly matTintedWire: THREE.MeshBasicMaterial;

  private readonly matRoofPbr: THREE.MeshStandardMaterial;
  private readonly matRoofFlat: THREE.MeshStandardMaterial;
  private readonly matRoofWire: THREE.MeshBasicMaterial;

  private readonly matAwningPbr: THREE.MeshStandardMaterial;
  private readonly matCafeFurniturePbr: THREE.MeshStandardMaterial;
  private readonly matWarmStorefrontPbr: THREE.MeshStandardMaterial;
  private readonly matCafeStringLightPbr: THREE.MeshStandardMaterial;
  private readonly matParkedCarPbr: THREE.MeshStandardMaterial;
  private readonly matParkedMotoPbr: THREE.MeshStandardMaterial;

  private cafeStringLightsMesh: THREE.InstancedMesh | null = null;

  constructor() {
    this.group.name = 'KayutanganHeritageDistrict';

    this.matTintedPbr = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.72,
      metalness: 0.05,
    });
    this.matTintedFlat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.92,
      metalness: 0.0,
      flatShading: true,
    });
    this.matTintedWire = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      wireframe: true,
    });

    this.matRoofPbr = new THREE.MeshStandardMaterial({
      color: 0x4b281c,
      roughness: 0.78,
      metalness: 0.08,
    });
    this.matRoofFlat = new THREE.MeshStandardMaterial({
      color: 0x623627,
      roughness: 0.92,
      metalness: 0.0,
      flatShading: true,
    });
    this.matRoofWire = new THREE.MeshBasicMaterial({
      color: 0xf59e0b,
      wireframe: true,
    });

    this.matAwningPbr = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.8,
      metalness: 0.05,
    });

    this.matCafeFurniturePbr = new THREE.MeshStandardMaterial({
      color: 0x5c3c24,
      roughness: 0.76,
      metalness: 0.12,
    });

    this.matWarmStorefrontPbr = new THREE.MeshStandardMaterial({
      color: 0xffe4b3,
      emissive: new THREE.Color(0xffb547),
      emissiveIntensity: 2.1,
      roughness: 0.18,
      metalness: 0.1,
      toneMapped: false,
    });

    this.matCafeStringLightPbr = new THREE.MeshStandardMaterial({
      color: 0xfff3cc,
      emissive: new THREE.Color(0xffc966),
      emissiveIntensity: 3.4,
      roughness: 0.1,
      metalness: 0.0,
      toneMapped: false,
    });

    this.matParkedCarPbr = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.32,
      metalness: 0.62,
    });

    this.matParkedMotoPbr = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.45,
      metalness: 0.42,
    });

    this.ownedMaterials.push(
      this.matTintedPbr,
      this.matTintedFlat,
      this.matTintedWire,
      this.matRoofPbr,
      this.matRoofFlat,
      this.matRoofWire,
      this.matAwningPbr,
      this.matCafeFurniturePbr,
      this.matWarmStorefrontPbr,
      this.matCafeStringLightPbr,
      this.matParkedCarPbr,
      this.matParkedMotoPbr
    );
  }

  public init(roads: OsmRoad[]): THREE.CatmullRomCurve3 {
    const curve = extractKayutanganCurve(roads);
    this.curve = curve;

    this.buildShophousesAndCafes(curve);
    this.buildCafeSeatingAndLights(curve);
    this.buildRoadsideParking(curve);

    return curve;
  }

  private register(
    mesh: THREE.InstancedMesh,
    wireColor: number,
    flatMat: THREE.Material,
    pbrMat: THREE.Material
  ): void {
    const wire = new THREE.MeshBasicMaterial({ color: wireColor, wireframe: true });
    this.ownedMaterials.push(wire);
    this.swappable.push({ mesh, wireframe: wire, flat: flatMat, pbr: pbrMat });
  }

  private buildShophousesAndCafes(curve: THREE.CatmullRomCurve3): void {
    const count = 44; // 22 per side along the 450m Kayutangan corridor
    const bodyGeo = new THREE.BoxGeometry(10.5, 8.6, 13.8);
    bodyGeo.translate(0, 4.3, 0);

    const roofGeo = new THREE.ConeGeometry(8.8, 3.1, 4);
    roofGeo.rotateY(Math.PI / 4);
    roofGeo.scale(0.95, 1, 1.15);
    roofGeo.translate(0, 10.15, 0);

    // Ground-floor warm cafe windows + vintage glowing signage strip facing street (+X local)
    const winParts: THREE.BufferGeometry[] = [];
    const cafeGlass = new THREE.BoxGeometry(0.3, 2.9, 9.6);
    cafeGlass.translate(5.32, 1.9, 0);
    winParts.push(prepGeo(cafeGlass));
    const upperWin = new THREE.BoxGeometry(0.3, 1.8, 8.2);
    upperWin.translate(5.32, 6.2, 0);
    winParts.push(prepGeo(upperWin));
    const fasciaSign = new THREE.BoxGeometry(0.45, 0.85, 7.6);
    fasciaSign.translate(5.48, 4.25, 0);
    winParts.push(prepGeo(fasciaSign));
    const winGeo = mergeGeometries(winParts, false)!;
    for (const p of winParts) p.dispose();

    // Sloped colonial cafe awning protruding over the sidewalk (+X local)
    const awningGeo = new THREE.BoxGeometry(2.8, 0.22, 11.4);
    awningGeo.rotateZ(-0.26);
    awningGeo.translate(6.4, 3.45, 0);

    const bodies = new THREE.InstancedMesh(bodyGeo, this.matTintedPbr, count);
    bodies.name = 'KayutanganShophouseWalls';
    bodies.castShadow = true;
    bodies.receiveShadow = true;

    const roofs = new THREE.InstancedMesh(roofGeo, this.matRoofPbr, count);
    roofs.name = 'KayutanganShophouseRoofs';
    roofs.castShadow = true;

    const windows = new THREE.InstancedMesh(winGeo, this.matWarmStorefrontPbr, count);
    windows.name = 'KayutanganCafeWindows';

    const awnings = new THREE.InstancedMesh(awningGeo, this.matAwningPbr, count);
    awnings.name = 'KayutanganCafeAwnings';

    const wallPalette = [
      new THREE.Color(0xeae0c8), // Heritage cream
      new THREE.Color(0xdec7a1), // Warm colonial ochre
      new THREE.Color(0xd5d2c9), // Vintage plaster
      new THREE.Color(0xcab69b), // Sandstone
      new THREE.Color(0xc3d0c7), // Heritage sage green
    ];
    const awningPalette = [
      new THREE.Color(0x881337), // Deep burgundy cafe awning
      new THREE.Color(0x14532d), // Forest green awning
      new THREE.Color(0x7c2d12), // Terracotta awning
      new THREE.Color(0x1e3a5f), // Heritage navy awning
    ];

    const dummy = new THREE.Object3D();
    const pt = new THREE.Vector3();
    const tan = new THREE.Vector3();
    const right = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);

    for (let i = 0; i < count; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const row = Math.floor(i / 2);
      const t = 0.03 + (row / (count / 2 - 1)) * 0.94;

      curve.getPointAt(t, pt);
      curve.getTangentAt(t, tan).normalize();
      right.crossVectors(up, tan).normalize();

      const offset = 15.8;
      const scaleY = 0.86 + ((i * 7) % 5) * 0.1;

      dummy.position.set(pt.x + right.x * side * offset, 0, pt.z + right.z * side * offset);
      // Local +X faces inward toward the street centerline
      const inwardAngle = Math.atan2(-right.z * side, -right.x * side);
      dummy.rotation.set(0, -inwardAngle, 0);
      dummy.scale.set(1, scaleY, 1);
      dummy.updateMatrix();

      bodies.setMatrixAt(i, dummy.matrix);
      bodies.setColorAt(i, wallPalette[i % wallPalette.length]);
      roofs.setMatrixAt(i, dummy.matrix);
      windows.setMatrixAt(i, dummy.matrix);
      awnings.setMatrixAt(i, dummy.matrix);
      awnings.setColorAt(i, awningPalette[i % awningPalette.length]);
    }

    bodies.instanceMatrix.needsUpdate = true;
    if (bodies.instanceColor) bodies.instanceColor.needsUpdate = true;
    roofs.instanceMatrix.needsUpdate = true;
    windows.instanceMatrix.needsUpdate = true;
    awnings.instanceMatrix.needsUpdate = true;
    if (awnings.instanceColor) awnings.instanceColor.needsUpdate = true;

    const winFlat = new THREE.MeshStandardMaterial({ color: 0xf59e0b, flatShading: true });
    this.ownedMaterials.push(winFlat);

    this.group.add(bodies, roofs, windows, awnings);
    this.swappable.push({
      mesh: bodies,
      wireframe: this.matTintedWire,
      flat: this.matTintedFlat,
      pbr: this.matTintedPbr,
    });
    this.swappable.push({
      mesh: roofs,
      wireframe: this.matRoofWire,
      flat: this.matRoofFlat,
      pbr: this.matRoofPbr,
    });
    this.register(windows, 0xfbbf24, winFlat, this.matWarmStorefrontPbr);
    this.register(awnings, 0xf43f5e, this.matTintedFlat, this.matAwningPbr);
  }

  private buildCafeSeatingAndLights(curve: THREE.CatmullRomCurve3): void {
    const tableCount = 56;
    const bulbCount = 112; // 2 warm cafe string/table lights per seating cluster

    const tableGeo = createCafeClusterGeometry();
    const bulbGeo = new THREE.SphereGeometry(0.14, 6, 6);

    const tables = new THREE.InstancedMesh(tableGeo, this.matCafeFurniturePbr, tableCount);
    tables.name = 'KayutanganCafeTables';
    tables.castShadow = true;

    const bulbs = new THREE.InstancedMesh(bulbGeo, this.matCafeStringLightPbr, bulbCount);
    bulbs.name = 'KayutanganCafeStringLights';
    this.cafeStringLightsMesh = bulbs;

    const dummy = new THREE.Object3D();
    const pt = new THREE.Vector3();
    const tan = new THREE.Vector3();
    const right = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);

    let bIdx = 0;
    for (let i = 0; i < tableCount; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const t = 0.04 + (Math.floor(i / 2) / (tableCount / 2 - 1)) * 0.92;

      curve.getPointAt(t, pt);
      curve.getTangentAt(t, tan).normalize();
      right.crossVectors(up, tan).normalize();

      const offset = 9.4 + (i % 3) * 0.45;
      const x = pt.x + right.x * side * offset;
      const z = pt.z + right.z * side * offset;

      dummy.position.set(x, 0.04, z);
      dummy.rotation.set(0, Math.atan2(tan.x, tan.z), 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      tables.setMatrixAt(i, dummy.matrix);

      // Warm tabletop candle orb
      dummy.position.set(x, 0.92, z);
      dummy.scale.setScalar(0.85);
      dummy.updateMatrix();
      bulbs.setMatrixAt(bIdx++, dummy.matrix);

      // Overhead warm cafe festoon bulb hanging beneath the awning
      dummy.position.set(
        pt.x + right.x * side * (offset - 0.8),
        3.25 + (i % 2) * 0.18,
        pt.z + right.z * side * (offset - 0.8)
      );
      dummy.scale.setScalar(1.1);
      dummy.updateMatrix();
      bulbs.setMatrixAt(bIdx++, dummy.matrix);
    }

    tables.instanceMatrix.needsUpdate = true;
    bulbs.instanceMatrix.needsUpdate = true;

    const furnitureFlat = new THREE.MeshStandardMaterial({ color: 0x6b472b, flatShading: true });
    const bulbFlat = new THREE.MeshStandardMaterial({ color: 0xfde047, flatShading: true });
    this.ownedMaterials.push(furnitureFlat, bulbFlat);

    this.group.add(tables, bulbs);
    this.register(tables, 0xd97706, furnitureFlat, this.matCafeFurniturePbr);
    this.register(bulbs, 0xfef08a, bulbFlat, this.matCafeStringLightPbr);
  }

  private buildRoadsideParking(curve: THREE.CatmullRomCurve3): void {
    const parkedCarCount = 28;
    const parkedMotoCount = 60;

    const carGeo = createParkedCarGeometry();
    const motoGeo = createParkedMotoGeometry();

    const parkedCars = new THREE.InstancedMesh(carGeo, this.matParkedCarPbr, parkedCarCount);
    parkedCars.name = 'KayutanganParkedCars';
    parkedCars.castShadow = true;
    parkedCars.receiveShadow = true;

    const parkedMotos = new THREE.InstancedMesh(motoGeo, this.matParkedMotoPbr, parkedMotoCount);
    parkedMotos.name = 'KayutanganParkedMotorcycles';
    parkedMotos.castShadow = true;

    const carColors = [
      new THREE.Color(0xcbd5e1),
      new THREE.Color(0x1e2532),
      new THREE.Color(0x334155),
      new THREE.Color(0x5b2333),
      new THREE.Color(0x243b5e),
      new THREE.Color(0xe2e8f0),
    ];
    const motoColors = [
      new THREE.Color(0x991b1b),
      new THREE.Color(0x1f2937),
      new THREE.Color(0x1d4ed8),
      new THREE.Color(0xdbeafe),
      new THREE.Color(0x4d7c0f),
    ];

    const dummy = new THREE.Object3D();
    const pt = new THREE.Vector3();
    const tan = new THREE.Vector3();
    const right = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);

    // 28 Cars parallel-parked cleanly along outer road shoulders (offset ±5.3m)
    for (let i = 0; i < parkedCarCount; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const t = 0.05 + (Math.floor(i / 2) / (parkedCarCount / 2 - 1)) * 0.9;

      curve.getPointAt(t, pt);
      curve.getTangentAt(t, tan).normalize();
      right.crossVectors(up, tan).normalize();

      dummy.position.set(pt.x + right.x * side * 5.2, 0.06, pt.z + right.z * side * 5.2);
      dummy.rotation.set(0, Math.atan2(tan.x, tan.z) + (side === 1 ? 0 : Math.PI), 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();

      parkedCars.setMatrixAt(i, dummy.matrix);
      parkedCars.setColorAt(i, carColors[i % carColors.length]);
    }

    // 60 Motorcycles neatly angled in clustered parking rows along shoulders (offset ±6.8m)
    for (let i = 0; i < parkedMotoCount; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const bay = Math.floor(i / 10);
      const slotInBay = Math.floor((i % 10) / 2);
      const t = Math.min(0.96, 0.07 + bay * 0.145 + slotInBay * 0.0085);

      curve.getPointAt(t, pt);
      curve.getTangentAt(t, tan).normalize();
      right.crossVectors(up, tan).normalize();

      dummy.position.set(pt.x + right.x * side * 6.8, 0.06, pt.z + right.z * side * 6.8);
      // Angled 45° herringbone scooter parking typical of Kayutangan Heritage!
      dummy.rotation.set(0, Math.atan2(tan.x, tan.z) + side * 0.85, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();

      parkedMotos.setMatrixAt(i, dummy.matrix);
      parkedMotos.setColorAt(i, motoColors[i % motoColors.length]);
    }

    parkedCars.instanceMatrix.needsUpdate = true;
    if (parkedCars.instanceColor) parkedCars.instanceColor.needsUpdate = true;
    parkedMotos.instanceMatrix.needsUpdate = true;
    if (parkedMotos.instanceColor) parkedMotos.instanceColor.needsUpdate = true;

    this.group.add(parkedCars, parkedMotos);
    this.register(parkedCars, 0xf97316, this.matTintedFlat, this.matParkedCarPbr);
    this.register(parkedMotos, 0xfb923c, this.matTintedFlat, this.matParkedMotoPbr);
  }

  public applyGraphicStage(stage: number): void {
    const mode = stage === 1 ? 'wireframe' : stage === 2 ? 'flat' : 'pbr';
    for (const item of this.swappable) {
      item.mesh.material = item[mode];
    }

    this.matWarmStorefrontPbr.emissiveIntensity = stage >= 4 ? 2.2 : stage >= 3 ? 0.55 : 0.0;
    this.matCafeStringLightPbr.emissiveIntensity = stage >= 4 ? 3.4 : 0.0;
    if (this.cafeStringLightsMesh) {
      this.cafeStringLightsMesh.visible = stage !== 1 ? true : true;
    }
  }

  public dispose(): void {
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
