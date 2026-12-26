import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { OsmRoad, Point2D } from '../world/MapBuilder';
import { createContactAoTexture } from '../world/Landmarks';

// Active rerouted Tugu-area flows (Flows A, B, C strictly bypassing sterile Balai Kota / DPRD zone)
const CAR_COUNT = 20;
const MOTORCYCLE_COUNT = 14;

// Aerial drone visibility scale boost (1.15x so vehicles read clearly from 22m-55m)
const VEHICLE_SCALE = 1.15;

// High-Visibility NYE Traffic Jams across 3 Key Intro Sectors:
// Zone 0: Kayutangan Heritage (26 cars + 20 motos = 46)
// Zone 1: Koridor Jodipan / Buk Gluduk (14 cars + 8 motos = 22)
// Zone 2: Depan Stasiun Malang Kota Baru (14 cars + 8 motos = 22)
const JAM_CAR_COUNT = 54;
const JAM_MOTO_COUNT = 36;

interface VehicleAgent {
  kind: 'car' | 'moto';
  index: number;
  curveIndex: number;
  t: number;
  speed: number;
  laneOffset: number;
}

interface JamVehicleAgent {
  kind: 'car' | 'moto';
  index: number;
  curveIndex: number;
  t: number;
  baseSpeed: number;
  direction: 1 | -1;
  laneOffset: number;
  wavePhase: number;
}

function prepGeo(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const ni = geo.index ? geo.toNonIndexed() : geo;
  if (ni !== geo) geo.dispose();
  if (ni.attributes.uv) ni.deleteAttribute('uv');
  ni.computeVertexNormals();
  return ni;
}

function createLowPolyCarGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  const chassis = new THREE.BoxGeometry(1.82, 0.62, 4.15);
  chassis.translate(0, 0.56, 0);
  parts.push(prepGeo(chassis));

  const cabin = new THREE.BoxGeometry(1.56, 0.54, 2.15);
  cabin.translate(0, 1.08, -0.2);
  parts.push(prepGeo(cabin));

  const wheelGeo = new THREE.CylinderGeometry(0.32, 0.32, 0.24, 8);
  wheelGeo.rotateZ(Math.PI / 2);
  for (const [wx, wz] of [
    [-0.9, 1.25],
    [0.9, 1.25],
    [-0.9, -1.25],
    [0.9, -1.25],
  ]) {
    const w = wheelGeo.clone();
    w.translate(wx, 0.32, wz);
    parts.push(prepGeo(w));
  }
  wheelGeo.dispose();

  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  return merged ?? new THREE.BoxGeometry(1.8, 1.3, 4.1);
}

function createLowPolyMotorcycleGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  const body = new THREE.BoxGeometry(0.56, 0.52, 1.85);
  body.translate(0, 0.52, 0);
  parts.push(prepGeo(body));

  const cowl = new THREE.BoxGeometry(0.62, 0.45, 0.32);
  cowl.translate(0, 0.88, 0.62);
  parts.push(prepGeo(cowl));

  const rider = new THREE.CylinderGeometry(0.2, 0.18, 0.62, 6);
  rider.translate(0, 1.08, -0.1);
  parts.push(prepGeo(rider));

  const helmet = new THREE.IcosahedronGeometry(0.17, 0);
  helmet.translate(0, 1.52, -0.05);
  parts.push(prepGeo(helmet));

  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  return merged ?? new THREE.BoxGeometry(0.6, 1.4, 1.9);
}

function createBarricadeFrameGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (const sx of [-0.95, 0.95]) {
    const legA = new THREE.BoxGeometry(0.1, 1.15, 0.1);
    legA.rotateX(0.25);
    legA.translate(sx, 0.55, -0.14);
    parts.push(prepGeo(legA));

    const legB = new THREE.BoxGeometry(0.1, 1.15, 0.1);
    legB.rotateX(-0.25);
    legB.translate(sx, 0.55, 0.14);
    parts.push(prepGeo(legB));
  }
  const lowerBar = new THREE.BoxGeometry(2.2, 0.22, 0.12);
  lowerBar.translate(0, 0.48, 0);
  parts.push(prepGeo(lowerBar));

  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  return merged ?? new THREE.BoxGeometry(2.2, 1.0, 0.35);
}

function createBarricadeBoardTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 32;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, 128, 32);
  ctx.fillStyle = '#dc2626';
  for (let x = -32; x < 160; x += 28) {
    ctx.beginPath();
    ctx.moveTo(x, 32);
    ctx.lineTo(x + 14, 32);
    ctx.lineTo(x + 28, 0);
    ctx.lineTo(x + 14, 0);
    ctx.closePath();
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates an offscreen Canvas radial light-pool texture for additive road glare
 * beneath jammed vehicle headlights (#FFF4D2) and brake lights (#FF1A1A).
 */
function createVehicleGlowPoolTexture(innerRgba: string, midRgba: string): THREE.CanvasTexture {
  const size = 96;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
  grad.addColorStop(0.0, innerRgba);
  grad.addColorStop(0.42, midRgba);
  grad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function toVec3Points(pts: Point2D[]): THREE.Vector3[] {
  const out: THREE.Vector3[] = [];
  for (const [x, z] of pts) {
    if (out.length === 0 || Math.hypot(x - out[out.length - 1].x, z - out[out.length - 1].z) > 1.5) {
      out.push(new THREE.Vector3(x, 0.08, z));
    }
  }
  return out;
}

function getWayPoints(roads: OsmRoad[], id: number, reverse = false): Point2D[] {
  const r = roads.find((way) => way.id === id);
  if (!r) return [];
  return reverse ? [...r.points].reverse() : [...r.points];
}

function concatWayPoints(segments: Point2D[][]): Point2D[] {
  const out: Point2D[] = [];
  for (const seg of segments) {
    for (const pt of seg) {
      if (out.length === 0 || Math.hypot(pt[0] - out[out.length - 1][0], pt[1] - out[out.length - 1][1]) > 1.2) {
        out.push(pt);
      }
    }
  }
  return out;
}

export class TrafficSystem {
  public readonly group = new THREE.Group();
  public readonly carCount = CAR_COUNT;
  public readonly motorcycleCount = MOTORCYCLE_COUNT;
  public jamVehicleCount = 0;

  private readonly carGeo: THREE.BufferGeometry;
  private readonly motoGeo: THREE.BufferGeometry;
  private readonly headlightGeo: THREE.BoxGeometry;
  private readonly taillightGeo: THREE.BoxGeometry;
  private readonly glowPoolGeo: THREE.PlaneGeometry;
  private readonly barricadeFrameGeo: THREE.BufferGeometry;
  private readonly barricadeBoardGeo: THREE.BoxGeometry;
  private readonly hazardBeaconGeo: THREE.SphereGeometry;
  private readonly barricadeTexture: THREE.CanvasTexture;
  private readonly frontPoolTex: THREE.CanvasTexture;
  private readonly rearPoolTex: THREE.CanvasTexture;
  private readonly aoTexture: THREE.CanvasTexture;

  private readonly carMat: THREE.MeshStandardMaterial;
  private readonly motoMat: THREE.MeshStandardMaterial;
  private readonly vehicleFlatMat: THREE.MeshStandardMaterial;
  private readonly vehicleWireMat: THREE.MeshBasicMaterial;
  private readonly headlightMat: THREE.MeshStandardMaterial;
  private readonly taillightMat: THREE.MeshStandardMaterial;
  private readonly jamBrakeMat: THREE.MeshStandardMaterial;
  private readonly frontPoolMat: THREE.MeshBasicMaterial;
  private readonly rearPoolMat: THREE.MeshBasicMaterial;
  private readonly vehicleAoMat: THREE.MeshBasicMaterial;

  private readonly barricadeFramePbr: THREE.MeshStandardMaterial;
  private readonly barricadeBoardPbr: THREE.MeshStandardMaterial;
  private readonly barricadeFlatMat: THREE.MeshStandardMaterial;
  private readonly barricadeWireMat: THREE.MeshBasicMaterial;
  private readonly hazardBeaconPbr: THREE.MeshStandardMaterial;

  private carsMesh: THREE.InstancedMesh | null = null;
  private motosMesh: THREE.InstancedMesh | null = null;
  private headlightsMesh: THREE.InstancedMesh | null = null;
  private taillightsMesh: THREE.InstancedMesh | null = null;

  private barricadeFramesMesh: THREE.InstancedMesh | null = null;
  private barricadeBoardsMesh: THREE.InstancedMesh | null = null;
  private hazardBeaconsMesh: THREE.InstancedMesh | null = null;

  // High-visibility NYE Traffic Jams (3 zones: Kayutangan, Jodipan/Buk Gluduk, Stasiun Kota Baru)
  private jamCarsMesh: THREE.InstancedMesh | null = null;
  private jamMotosMesh: THREE.InstancedMesh | null = null;
  private jamHeadlightsMesh: THREE.InstancedMesh | null = null;
  private jamBrakelightsMesh: THREE.InstancedMesh | null = null;
  private jamFrontPoolsMesh: THREE.InstancedMesh | null = null;
  private jamRearPoolsMesh: THREE.InstancedMesh | null = null;
  private vehicleAoMesh: THREE.InstancedMesh | null = null;
  private jamVehicleAoMesh: THREE.InstancedMesh | null = null;

  private readonly curves: THREE.CatmullRomCurve3[] = [];
  private readonly vehicles: VehicleAgent[] = [];
  private readonly jamCurves: THREE.CatmullRomCurve3[] = [];
  private readonly jamVehicles: JamVehicleAgent[] = [];
  private currentStage = 12;

  private readonly dummy = new THREE.Object3D();
  private readonly lightDummy = new THREE.Object3D();
  private readonly pos = new THREE.Vector3();
  private readonly tangent = new THREE.Vector3();
  private readonly right = new THREE.Vector3();
  private readonly lookTarget = new THREE.Vector3();
  private readonly up = new THREE.Vector3(0, 1, 0);

  constructor() {
    this.group.name = 'TrafficSystem';

    this.carGeo = createLowPolyCarGeometry();
    this.motoGeo = createLowPolyMotorcycleGeometry();
    this.headlightGeo = new THREE.BoxGeometry(0.42, 0.2, 0.16);
    this.taillightGeo = new THREE.BoxGeometry(0.54, 0.2, 0.16);
    this.glowPoolGeo = new THREE.PlaneGeometry(1, 1);
    this.glowPoolGeo.rotateX(-Math.PI / 2);

    this.barricadeFrameGeo = createBarricadeFrameGeometry();
    this.barricadeBoardGeo = new THREE.BoxGeometry(2.35, 0.34, 0.14);
    this.barricadeBoardGeo.translate(0, 0.96, 0);
    this.hazardBeaconGeo = new THREE.SphereGeometry(0.14, 8, 6);
    this.hazardBeaconGeo.translate(0, 1.24, 0);
    this.barricadeTexture = createBarricadeBoardTexture();

    this.frontPoolTex = createVehicleGlowPoolTexture(
      'rgba(255, 244, 210, 0.95)',
      'rgba(255, 232, 175, 0.36)'
    );
    this.rearPoolTex = createVehicleGlowPoolTexture(
      'rgba(255, 26, 26, 0.98)',
      'rgba(255, 20, 30, 0.42)'
    );
    this.aoTexture = createContactAoTexture();

    this.carMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.28,
      metalness: 0.68,
    });
    this.motoMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.42,
      metalness: 0.48,
    });
    this.vehicleFlatMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.92,
      metalness: 0.0,
      flatShading: true,
    });
    this.vehicleWireMat = new THREE.MeshBasicMaterial({
      color: 0xf97316,
      wireframe: true,
    });

    // High-visibility warm-white headlights (#FFF4D2) & red taillights (#FF1A1A), clamped <= 3.5 for clean bloom
    this.headlightMat = new THREE.MeshStandardMaterial({
      color: 0xfff4d2,
      emissive: new THREE.Color(0xfff4d2),
      emissiveIntensity: 3.4,
      roughness: 0.1,
      metalness: 0.0,
      toneMapped: false,
    });
    this.taillightMat = new THREE.MeshStandardMaterial({
      color: 0xff1a1a,
      emissive: new THREE.Color(0xff1a1a),
      emissiveIntensity: 3.2,
      roughness: 0.14,
      metalness: 0.0,
      toneMapped: false,
    });
    this.jamBrakeMat = new THREE.MeshStandardMaterial({
      color: 0xff1a1a,
      emissive: new THREE.Color(0xff1a1a),
      emissiveIntensity: 3.5,
      roughness: 0.1,
      metalness: 0.0,
      toneMapped: false,
    });

    this.frontPoolMat = new THREE.MeshBasicMaterial({
      map: this.frontPoolTex,
      color: 0xfff4d2,
      transparent: true,
      opacity: 0.52,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    this.rearPoolMat = new THREE.MeshBasicMaterial({
      map: this.rearPoolTex,
      color: 0xff1a1a,
      transparent: true,
      opacity: 0.62,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    // Pillar 5: Grounded AO Contact-Shadow Decal beneath every car & motorcycle
    this.vehicleAoMat = new THREE.MeshBasicMaterial({
      map: this.aoTexture,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });

    this.barricadeFramePbr = new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.55,
      metalness: 0.65,
    });
    this.barricadeBoardPbr = new THREE.MeshStandardMaterial({
      map: this.barricadeTexture,
      roughness: 0.45,
      metalness: 0.12,
    });
    this.barricadeFlatMat = new THREE.MeshStandardMaterial({
      color: 0xdc2626,
      roughness: 0.9,
      metalness: 0.0,
      flatShading: true,
    });
    this.barricadeWireMat = new THREE.MeshBasicMaterial({
      color: 0xf59e0b,
      wireframe: true,
    });
    this.hazardBeaconPbr = new THREE.MeshStandardMaterial({
      color: 0xffb300,
      emissive: new THREE.Color(0xff9900),
      emissiveIntensity: 3.4,
      roughness: 0.15,
      metalness: 0.0,
      toneMapped: false,
    });
  }

  public init(roads: OsmRoad[]): void {
    this.curves.length = 0;

    const northTuguWestToNorth = getWayPoints(roads, 364643505);
    const northTuguNorthToEast = getWayPoints(roads, 259232747);
    const northTuguEastToNorth = getWayPoints(roads, 259232747, true);
    const northTuguNorthToWest = getWayPoints(roads, 364643505, true);

    const tumapel = getWayPoints(roads, 149724284);
    const brawijaya = getWayPoints(roads, 244246880);
    const kahuripanInner = getWayPoints(roads, 125286506);
    const kahuripanOuter = concatWayPoints([
      getWayPoints(roads, 232756455),
      getWayPoints(roads, 185318309),
      getWayPoints(roads, 981660206),
      getWayPoints(roads, 259232745),
      kahuripanInner,
    ]);

    const suropatiNorth = getWayPoints(roads, 125164999);
    const suropatiSouth = getWayPoints(roads, 125164999, true);

    const kertanegaraEast = getWayPoints(roads, 120164119);
    const kertanegaraWest = getWayPoints(roads, 57940902);
    const eastBridgeNorth = getWayPoints(roads, 259232746, true);

    const trunojoyoNorth = concatWayPoints([
      getWayPoints(roads, 1084993214, true),
      getWayPoints(roads, 965096279, true),
      getWayPoints(roads, 259232753, true),
    ]);
    const pattimuraWest = concatWayPoints([
      getWayPoints(roads, 752879926),
      getWayPoints(roads, 965096276),
      getWayPoints(roads, 1012395369),
      getWayPoints(roads, 965096275),
    ]);

    const flowA1Pts = concatWayPoints([
      tumapel,
      brawijaya,
      kahuripanInner,
      northTuguWestToNorth,
      suropatiNorth,
    ]);
    if (flowA1Pts.length >= 6) {
      this.curves.push(new THREE.CatmullRomCurve3(toVec3Points(flowA1Pts), false, 'centripetal', 0.35));
    }

    const flowB2Pts = concatWayPoints([
      kahuripanOuter,
      northTuguWestToNorth,
      northTuguNorthToEast,
      kertanegaraEast,
    ]);
    if (flowB2Pts.length >= 6) {
      this.curves.push(new THREE.CatmullRomCurve3(toVec3Points(flowB2Pts), false, 'centripetal', 0.35));
    }

    const flowB1Pts = concatWayPoints([
      kahuripanOuter,
      northTuguWestToNorth,
      suropatiNorth,
      getWayPoints(roads, 583078801),
    ]);
    if (flowB1Pts.length >= 6) {
      this.curves.push(new THREE.CatmullRomCurve3(toVec3Points(flowB1Pts), false, 'centripetal', 0.35));
    }

    const flowC1Pts = concatWayPoints([
      kertanegaraWest,
      eastBridgeNorth,
      northTuguEastToNorth,
      northTuguNorthToWest,
      getWayPoints(roads, 125286506, true),
      getWayPoints(roads, 244246880, true),
      getWayPoints(roads, 149724284, true),
    ]);
    if (flowC1Pts.length >= 6) {
      this.curves.push(new THREE.CatmullRomCurve3(toVec3Points(flowC1Pts), false, 'centripetal', 0.35));
    }

    const flowC2Pts = concatWayPoints([
      suropatiSouth,
      northTuguNorthToEast,
      kertanegaraEast,
      trunojoyoNorth,
      pattimuraWest,
    ]);
    if (flowC2Pts.length >= 8) {
      this.curves.push(new THREE.CatmullRomCurve3(toVec3Points(flowC2Pts), true, 'centripetal', 0.35));
    }

    if (this.curves.length === 0) {
      this.curves.push(
        new THREE.CatmullRomCurve3(
          [
            new THREE.Vector3(-260, 0.08, -50),
            new THREE.Vector3(-60, 0.08, -12),
            new THREE.Vector3(14, 0.08, -62),
            new THREE.Vector3(72, 0.08, 4),
            new THREE.Vector3(310, 0.08, 44),
          ],
          false
        )
      );
    }

    const totalLights = CAR_COUNT * 2 + MOTORCYCLE_COUNT;

    this.carsMesh = new THREE.InstancedMesh(this.carGeo, this.carMat, CAR_COUNT);
    this.carsMesh.name = 'InstancedReroutedCars20';
    this.carsMesh.castShadow = true;
    this.carsMesh.receiveShadow = true;

    this.motosMesh = new THREE.InstancedMesh(this.motoGeo, this.motoMat, MOTORCYCLE_COUNT);
    this.motosMesh.name = 'InstancedReroutedMotos14';
    this.motosMesh.castShadow = true;
    this.motosMesh.receiveShadow = true;

    this.headlightsMesh = new THREE.InstancedMesh(this.headlightGeo, this.headlightMat, totalLights);
    this.headlightsMesh.name = 'VehicleHeadlights';

    this.taillightsMesh = new THREE.InstancedMesh(this.taillightGeo, this.taillightMat, totalLights);
    this.taillightsMesh.name = 'VehicleTaillights';

    this.vehicleAoMesh = new THREE.InstancedMesh(
      this.glowPoolGeo,
      this.vehicleAoMat,
      CAR_COUNT + MOTORCYCLE_COUNT
    );
    this.vehicleAoMesh.name = 'ActiveVehicleContactAO';

    const carPalette = [
      new THREE.Color(0xdbe3ee),
      new THREE.Color(0x1f2633),
      new THREE.Color(0x223859),
      new THREE.Color(0x6b222c),
      new THREE.Color(0x475569),
      new THREE.Color(0xe2e8f0),
    ];
    const motoPalette = [
      new THREE.Color(0x991b1b),
      new THREE.Color(0x1e293b),
      new THREE.Color(0x1d4ed8),
      new THREE.Color(0xe2e8f0),
      new THREE.Color(0x3f6212),
    ];

    let seed = 422027;
    const rand = (): number => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967295;
    };

    const curveCount = this.curves.length;

    for (let i = 0; i < CAR_COUNT; i++) {
      const curveIndex = i % curveCount;
      const curveLen = Math.max(80, this.curves[curveIndex].getLength());
      const metersPerSec = 7.2 + rand() * 3.6;
      const laneOffset = curveIndex === 3 ? -2.2 : 1.8;

      this.vehicles.push({
        kind: 'car',
        index: i,
        curveIndex,
        t: (i / CAR_COUNT + rand() * 0.06) % 1,
        speed: metersPerSec / curveLen,
        laneOffset,
      });
      this.carsMesh.setColorAt(i, carPalette[i % carPalette.length]);
    }

    for (let i = 0; i < MOTORCYCLE_COUNT; i++) {
      const curveIndex = i % curveCount;
      const curveLen = Math.max(80, this.curves[curveIndex].getLength());
      const metersPerSec = 8.6 + rand() * 4.0;
      const laneOffset = curveIndex === 3 ? -3.1 : 2.8;

      this.vehicles.push({
        kind: 'moto',
        index: i,
        curveIndex,
        t: (i / MOTORCYCLE_COUNT + 0.04 + rand() * 0.06) % 1,
        speed: metersPerSec / curveLen,
        laneOffset,
      });
      this.motosMesh.setColorAt(i, motoPalette[i % motoPalette.length]);
    }

    if (this.carsMesh.instanceColor) this.carsMesh.instanceColor.needsUpdate = true;
    if (this.motosMesh.instanceColor) this.motosMesh.instanceColor.needsUpdate = true;

    this.group.add(
      this.carsMesh,
      this.motosMesh,
      this.headlightsMesh,
      this.taillightsMesh,
      this.vehicleAoMesh
    );
    this.buildSterileBarricades();
    this.update(0, 0);
  }

  private buildSterileBarricades(): void {
    const gates: Array<{ cx: number; cz: number; rotY: number; units: number }> = [
      { cx: -57.2, cz: 3.5, rotY: 0.34, units: 5 },
      { cx: 61.5, cz: 37.5, rotY: -0.58, units: 5 },
      { cx: -46.5, cz: 72.5, rotY: 0.78, units: 4 },
      { cx: 40.5, cz: 82.0, rotY: -0.72, units: 4 },
    ];

    const totalUnits = gates.reduce((sum, g) => sum + g.units, 0);

    this.barricadeFramesMesh = new THREE.InstancedMesh(
      this.barricadeFrameGeo,
      this.barricadeFramePbr,
      totalUnits
    );
    this.barricadeFramesMesh.name = 'SterileBarricadeFrames';
    this.barricadeFramesMesh.castShadow = true;

    this.barricadeBoardsMesh = new THREE.InstancedMesh(
      this.barricadeBoardGeo,
      this.barricadeBoardPbr,
      totalUnits
    );
    this.barricadeBoardsMesh.name = 'SterileBarricadeBoards';
    this.barricadeBoardsMesh.castShadow = true;

    this.hazardBeaconsMesh = new THREE.InstancedMesh(
      this.hazardBeaconGeo,
      this.hazardBeaconPbr,
      totalUnits
    );
    this.hazardBeaconsMesh.name = 'SterileBarricadeBeacons';

    const dummy = new THREE.Object3D();
    let idx = 0;

    for (const gate of gates) {
      const cosR = Math.cos(gate.rotY);
      const sinR = Math.sin(gate.rotY);
      const spacing = 2.55;

      for (let u = 0; u < gate.units; u++) {
        const localX = (u - (gate.units - 1) * 0.5) * spacing;
        const wx = gate.cx + localX * cosR;
        const wz = gate.cz - localX * sinR;

        dummy.position.set(wx, 0.06, wz);
        dummy.rotation.set(0, gate.rotY, 0);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();

        this.barricadeFramesMesh.setMatrixAt(idx, dummy.matrix);
        this.barricadeBoardsMesh.setMatrixAt(idx, dummy.matrix);
        this.hazardBeaconsMesh.setMatrixAt(idx, dummy.matrix);
        idx++;
      }
    }

    this.barricadeFramesMesh.instanceMatrix.needsUpdate = true;
    this.barricadeBoardsMesh.instanceMatrix.needsUpdate = true;
    this.hazardBeaconsMesh.instanceMatrix.needsUpdate = true;

    this.group.add(this.barricadeFramesMesh, this.barricadeBoardsMesh, this.hazardBeaconsMesh);
  }

  /**
   * Spawns 90 high-visibility NYE bumper-to-bumper traffic jam vehicles (54 cars + 36 motorcycles)
   * with additive front/rear asphalt glow pools across ALL 3 key Drone Intro sectors:
   * 1. Sepanjang Kayutangan Heritage Street (26 cars + 20 motorcycles)
   * 2. Koridor Jodipan / Buk Gluduk (14 cars + 8 motorcycles)
   * 3. Depan Stasiun Malang Kota Baru (14 cars + 8 motorcycles)
   */
  public initTrafficJams(roads: OsmRoad[], kayutanganCurve: THREE.CatmullRomCurve3): void {
    this.jamCurves.length = 0;
    this.jamVehicles.length = 0;

    // Curve 0: Kayutangan Heritage Street (480m dual-lane corridor)
    this.jamCurves.push(kayutanganCurve);

    // Curve 1: Koridor Jodipan / Buk Gluduk (Jl. Brantas -> Jl. Gatot Subroto approaching bridge)
    const jodipanPts = concatWayPoints([
      getWayPoints(roads, 242482890), // [332.8,299.7] -> [408.6,407.8]
      getWayPoints(roads, 449488382), // -> [431.7,419.6]
      getWayPoints(roads, 234365515), // -> [425.9,437.1]
      getWayPoints(roads, 449488383), // -> [368.9,578.0]
    ]);
    if (jodipanPts.length >= 4) {
      this.jamCurves.push(new THREE.CatmullRomCurve3(toVec3Points(jodipanPts), false, 'centripetal', 0.35));
    } else {
      this.jamCurves.push(
        new THREE.CatmullRomCurve3(
          [
            new THREE.Vector3(332, 0.08, 298),
            new THREE.Vector3(388, 0.08, 378),
            new THREE.Vector3(426, 0.08, 434),
            new THREE.Vector3(372, 0.08, 555),
          ],
          false
        )
      );
    }

    // Curve 2: Depan Stasiun Malang Kota Baru (Jl. Trunojoyo forecourt drop-off queue)
    const stasiunPts = concatWayPoints([
      getWayPoints(roads, 1084993214), // [302.2,-130.7] -> [310.5,43.6]
      getWayPoints(roads, 259232751), // -> [313.2,71.0] (directly in front of Stasiun!)
      getWayPoints(roads, 259232752), // -> [332.8,299.7]
    ]);
    if (stasiunPts.length >= 4) {
      this.jamCurves.push(new THREE.CatmullRomCurve3(toVec3Points(stasiunPts), false, 'centripetal', 0.35));
    } else {
      this.jamCurves.push(
        new THREE.CatmullRomCurve3(
          [
            new THREE.Vector3(305, 0.08, -95),
            new THREE.Vector3(311, 0.08, 44),
            new THREE.Vector3(314, 0.08, 72),
            new THREE.Vector3(332, 0.08, 295),
          ],
          false
        )
      );
    }

    const totalJamLights = JAM_CAR_COUNT * 2 + JAM_MOTO_COUNT;
    const totalJamVehicles = JAM_CAR_COUNT + JAM_MOTO_COUNT;

    this.jamCarsMesh = new THREE.InstancedMesh(this.carGeo, this.carMat, JAM_CAR_COUNT);
    this.jamCarsMesh.name = 'NyeJamCars54';
    this.jamCarsMesh.castShadow = true;
    this.jamCarsMesh.receiveShadow = true;

    this.jamMotosMesh = new THREE.InstancedMesh(this.motoGeo, this.motoMat, JAM_MOTO_COUNT);
    this.jamMotosMesh.name = 'NyeJamMotos36';
    this.jamMotosMesh.castShadow = true;

    this.jamHeadlightsMesh = new THREE.InstancedMesh(
      this.headlightGeo,
      this.headlightMat,
      totalJamLights
    );
    this.jamHeadlightsMesh.name = 'NyeJamHeadlights';

    this.jamBrakelightsMesh = new THREE.InstancedMesh(
      this.taillightGeo,
      this.jamBrakeMat,
      totalJamLights
    );
    this.jamBrakelightsMesh.name = 'NyeJamBrakelights';

    // Additive ground glare decals beneath front & rear of every jammed vehicle
    this.jamFrontPoolsMesh = new THREE.InstancedMesh(
      this.glowPoolGeo,
      this.frontPoolMat,
      totalJamVehicles
    );
    this.jamFrontPoolsMesh.name = 'NyeJamFrontGlowPools';

    this.jamRearPoolsMesh = new THREE.InstancedMesh(
      this.glowPoolGeo,
      this.rearPoolMat,
      totalJamVehicles
    );
    this.jamRearPoolsMesh.name = 'NyeJamRearGlowPools';

    this.jamVehicleAoMesh = new THREE.InstancedMesh(
      this.glowPoolGeo,
      this.vehicleAoMat,
      totalJamVehicles
    );
    this.jamVehicleAoMesh.name = 'JamVehicleContactAO';

    const carPalette = [
      new THREE.Color(0xe2e8f0),
      new THREE.Color(0x1f2633),
      new THREE.Color(0x223859),
      new THREE.Color(0x7f1d1d),
      new THREE.Color(0x475569),
      new THREE.Color(0xcbd5e1),
    ];
    const motoPalette = [
      new THREE.Color(0xb91c1c),
      new THREE.Color(0x1e293b),
      new THREE.Color(0x1d4ed8),
      new THREE.Color(0xf1f5f9),
    ];

    const zoneQuotas: Array<{ curveIndex: number; cars: number; motos: number }> = [
      { curveIndex: 0, cars: 26, motos: 20 }, // Kayutangan Heritage
      { curveIndex: 1, cars: 14, motos: 8 }, // Jodipan / Buk Gluduk
      { curveIndex: 2, cars: 14, motos: 8 }, // Depan Stasiun Malang Kota Baru
    ];

    let carIdx = 0;
    let motoIdx = 0;

    for (const q of zoneQuotas) {
      const curveLen = Math.max(100, this.jamCurves[q.curveIndex].getLength());
      const halfCars = Math.floor(q.cars / 2);
      const halfMotos = Math.floor(q.motos / 2);

      for (let i = 0; i < q.cars; i++) {
        const fwd = i < halfCars;
        const lanePos = fwd ? i : i - halfCars;
        const laneTotal = fwd ? halfCars : q.cars - halfCars;
        const t = (lanePos / Math.max(1, laneTotal) + 0.02) % 1;

        this.jamVehicles.push({
          kind: 'car',
          index: carIdx,
          curveIndex: q.curveIndex,
          t,
          baseSpeed: 1.55 / curveLen,
          direction: fwd ? 1 : -1,
          laneOffset: fwd ? -1.9 : 1.9,
          wavePhase: lanePos * 0.55 + q.curveIndex * 1.4,
        });
        this.jamCarsMesh.setColorAt(carIdx, carPalette[carIdx % carPalette.length]);
        carIdx++;
      }

      for (let i = 0; i < q.motos; i++) {
        const fwd = i < halfMotos;
        const lanePos = fwd ? i : i - halfMotos;
        const laneTotal = fwd ? halfMotos : q.motos - halfMotos;
        const t = (lanePos / Math.max(1, laneTotal) + 0.06) % 1;

        this.jamVehicles.push({
          kind: 'moto',
          index: motoIdx,
          curveIndex: q.curveIndex,
          t,
          baseSpeed: 2.05 / curveLen,
          direction: fwd ? 1 : -1,
          laneOffset: fwd ? -3.3 : 3.3,
          wavePhase: lanePos * 0.7 + q.curveIndex * 2.1,
        });
        this.jamMotosMesh.setColorAt(motoIdx, motoPalette[motoIdx % motoPalette.length]);
        motoIdx++;
      }
    }

    if (this.jamCarsMesh.instanceColor) this.jamCarsMesh.instanceColor.needsUpdate = true;
    if (this.jamMotosMesh.instanceColor) this.jamMotosMesh.instanceColor.needsUpdate = true;

    this.jamVehicleCount = totalJamVehicles;
    this.group.add(
      this.jamCarsMesh,
      this.jamMotosMesh,
      this.jamHeadlightsMesh,
      this.jamBrakelightsMesh,
      this.jamFrontPoolsMesh,
      this.jamRearPoolsMesh,
      this.jamVehicleAoMesh
    );
    this.update(0, 0);
  }

  public applyGraphicStage(stage: number): void {
    this.currentStage = stage;
    this.group.visible = true;

    const carMat = stage === 1 ? this.vehicleWireMat : stage === 2 ? this.vehicleFlatMat : this.carMat;
    const motoMat = stage === 1 ? this.vehicleWireMat : stage === 2 ? this.vehicleFlatMat : this.motoMat;

    if (this.carsMesh) this.carsMesh.material = carMat;
    if (this.motosMesh) this.motosMesh.material = motoMat;
    if (this.jamCarsMesh) this.jamCarsMesh.material = carMat;
    if (this.jamMotosMesh) this.jamMotosMesh.material = motoMat;

    if (this.barricadeFramesMesh && this.barricadeBoardsMesh && this.hazardBeaconsMesh) {
      if (stage === 1) {
        this.barricadeFramesMesh.material = this.barricadeWireMat;
        this.barricadeBoardsMesh.material = this.barricadeWireMat;
        this.hazardBeaconsMesh.material = this.barricadeWireMat;
      } else if (stage === 2) {
        this.barricadeFramesMesh.material = this.barricadeFlatMat;
        this.barricadeBoardsMesh.material = this.barricadeFlatMat;
        this.hazardBeaconsMesh.material = this.barricadeFlatMat;
      } else {
        this.barricadeFramesMesh.material = this.barricadeFramePbr;
        this.barricadeBoardsMesh.material = this.barricadeBoardPbr;
        this.hazardBeaconsMesh.material = this.hazardBeaconPbr;
      }
    }

    const lightsVisible = stage >= 4;
    if (this.headlightsMesh) this.headlightsMesh.visible = lightsVisible;
    if (this.taillightsMesh) this.taillightsMesh.visible = lightsVisible;
    if (this.jamHeadlightsMesh) this.jamHeadlightsMesh.visible = lightsVisible;
    if (this.jamBrakelightsMesh) this.jamBrakelightsMesh.visible = lightsVisible;
    if (this.jamFrontPoolsMesh) this.jamFrontPoolsMesh.visible = lightsVisible;
    if (this.jamRearPoolsMesh) this.jamRearPoolsMesh.visible = lightsVisible;
    if (this.vehicleAoMesh) this.vehicleAoMesh.visible = stage >= 3;
    if (this.jamVehicleAoMesh) this.jamVehicleAoMesh.visible = stage >= 3;

    if (!lightsVisible) {
      this.hazardBeaconPbr.emissiveIntensity = 0.0;
    }
  }

  public update(delta: number, elapsed: number): void {
    if (!this.group.visible) return;

    const dummy = this.dummy;
    const lightDummy = this.lightDummy;

    if (this.currentStage >= 4) {
      const blink = Math.sin(elapsed * 7.2) > 0 ? 3.4 : 0.45;
      this.hazardBeaconPbr.emissiveIntensity = blink;
    }

    // 1. Active Rerouted Northern Tugu Flows A, B, C (scaled 1.15x)
    if (this.curves.length > 0) {
      let lightIdx = 0;
      let aoIdx = 0;

      for (const v of this.vehicles) {
        v.t = (v.t + delta * v.speed) % 1;
        const curve = this.curves[v.curveIndex];

        curve.getPointAt(v.t, this.pos);
        curve.getTangentAt(v.t, this.tangent).normalize();

        this.right.crossVectors(this.up, this.tangent).normalize();
        this.pos.addScaledVector(this.right, v.laneOffset);

        this.lookTarget.copy(this.pos).add(this.tangent);
        dummy.position.copy(this.pos);
        dummy.lookAt(this.lookTarget);
        dummy.scale.setScalar(VEHICLE_SCALE);
        dummy.updateMatrix();

        if (this.vehicleAoMesh) {
          lightDummy.position.set(this.pos.x, 0.075, this.pos.z);
          lightDummy.rotation.set(0, Math.atan2(this.tangent.x, this.tangent.z), 0);
          lightDummy.scale.set(
            v.kind === 'car' ? 2.8 * VEHICLE_SCALE : 1.15 * VEHICLE_SCALE,
            1,
            v.kind === 'car' ? 5.2 * VEHICLE_SCALE : 2.5 * VEHICLE_SCALE
          );
          lightDummy.updateMatrix();
          this.vehicleAoMesh.setMatrixAt(aoIdx++, lightDummy.matrix);
        }

        if (v.kind === 'car' && this.carsMesh) {
          this.carsMesh.setMatrixAt(v.index, dummy.matrix);

          if (this.headlightsMesh && this.taillightsMesh) {
            for (const side of [-0.62 * VEHICLE_SCALE, 0.62 * VEHICLE_SCALE]) {
              lightDummy.position
                .copy(this.pos)
                .addScaledVector(this.tangent, 2.08 * VEHICLE_SCALE)
                .addScaledVector(this.right, side);
              lightDummy.position.y = 0.64 * VEHICLE_SCALE;
              lightDummy.quaternion.copy(dummy.quaternion);
              lightDummy.scale.setScalar(VEHICLE_SCALE);
              lightDummy.updateMatrix();
              this.headlightsMesh.setMatrixAt(lightIdx, lightDummy.matrix);

              lightDummy.position
                .copy(this.pos)
                .addScaledVector(this.tangent, -2.08 * VEHICLE_SCALE)
                .addScaledVector(this.right, side);
              lightDummy.position.y = 0.68 * VEHICLE_SCALE;
              lightDummy.quaternion.copy(dummy.quaternion);
              lightDummy.scale.setScalar(VEHICLE_SCALE);
              lightDummy.updateMatrix();
              this.taillightsMesh.setMatrixAt(lightIdx, lightDummy.matrix);
              lightIdx++;
            }
          }
        } else if (v.kind === 'moto' && this.motosMesh) {
          this.motosMesh.setMatrixAt(v.index, dummy.matrix);

          if (this.headlightsMesh && this.taillightsMesh) {
            lightDummy.position.copy(this.pos).addScaledVector(this.tangent, 0.94 * VEHICLE_SCALE);
            lightDummy.position.y = 0.88 * VEHICLE_SCALE;
            lightDummy.quaternion.copy(dummy.quaternion);
            lightDummy.scale.set(0.75, 1.0, 1.0);
            lightDummy.updateMatrix();
            this.headlightsMesh.setMatrixAt(lightIdx, lightDummy.matrix);

            lightDummy.position.copy(this.pos).addScaledVector(this.tangent, -0.94 * VEHICLE_SCALE);
            lightDummy.position.y = 0.74 * VEHICLE_SCALE;
            lightDummy.quaternion.copy(dummy.quaternion);
            lightDummy.scale.set(0.6, 0.95, 1.0);
            lightDummy.updateMatrix();
            this.taillightsMesh.setMatrixAt(lightIdx, lightDummy.matrix);
            lightIdx++;
          }
        }
      }

      if (this.carsMesh) this.carsMesh.instanceMatrix.needsUpdate = true;
      if (this.motosMesh) this.motosMesh.instanceMatrix.needsUpdate = true;
      if (this.headlightsMesh) this.headlightsMesh.instanceMatrix.needsUpdate = true;
      if (this.taillightsMesh) this.taillightsMesh.instanceMatrix.needsUpdate = true;
      if (this.vehicleAoMesh) this.vehicleAoMesh.instanceMatrix.needsUpdate = true;
    }

    // 2. High-Visibility NYE Traffic Jams (3 Zones: Kayutangan, Jodipan/Buk Gluduk, Stasiun Kota Baru)
    if (this.jamCurves.length > 0 && this.jamVehicles.length > 0) {
      let jLightIdx = 0;
      let jPoolIdx = 0;
      let jAoIdx = 0;

      for (const jv of this.jamVehicles) {
        const wave = Math.max(0.08, 0.55 + 0.45 * Math.sin(elapsed * 0.95 - jv.wavePhase));
        jv.t = (jv.t + delta * jv.baseSpeed * wave * jv.direction + 1) % 1;

        const curve = this.jamCurves[jv.curveIndex];
        curve.getPointAt(jv.t, this.pos);
        curve.getTangentAt(jv.t, this.tangent).normalize();
        if (jv.direction < 0) this.tangent.negate();

        this.right.crossVectors(this.up, this.tangent).normalize();
        const sideSign = jv.direction > 0 ? 1 : -1;
        this.pos.addScaledVector(this.right, jv.laneOffset * sideSign);

        this.lookTarget.copy(this.pos).add(this.tangent);
        dummy.position.copy(this.pos);
        dummy.lookAt(this.lookTarget);
        dummy.scale.setScalar(VEHICLE_SCALE);
        dummy.updateMatrix();

        if (this.jamVehicleAoMesh) {
          lightDummy.position.set(this.pos.x, 0.075, this.pos.z);
          lightDummy.rotation.set(0, Math.atan2(this.tangent.x, this.tangent.z), 0);
          lightDummy.scale.set(
            jv.kind === 'car' ? 2.8 * VEHICLE_SCALE : 1.15 * VEHICLE_SCALE,
            1,
            jv.kind === 'car' ? 5.2 * VEHICLE_SCALE : 2.5 * VEHICLE_SCALE
          );
          lightDummy.updateMatrix();
          this.jamVehicleAoMesh.setMatrixAt(jAoIdx++, lightDummy.matrix);
        }

        const brakeScale = (wave < 0.45 ? 1.32 : 1.05) * VEHICLE_SCALE;

        if (jv.kind === 'car' && this.jamCarsMesh) {
          this.jamCarsMesh.setMatrixAt(jv.index, dummy.matrix);

          if (this.jamHeadlightsMesh && this.jamBrakelightsMesh) {
            for (const side of [-0.62 * VEHICLE_SCALE, 0.62 * VEHICLE_SCALE]) {
              lightDummy.position
                .copy(this.pos)
                .addScaledVector(this.tangent, 2.08 * VEHICLE_SCALE)
                .addScaledVector(this.right, side);
              lightDummy.position.y = 0.65 * VEHICLE_SCALE;
              lightDummy.quaternion.copy(dummy.quaternion);
              lightDummy.scale.setScalar(VEHICLE_SCALE * 1.1);
              lightDummy.updateMatrix();
              this.jamHeadlightsMesh.setMatrixAt(jLightIdx, lightDummy.matrix);

              lightDummy.position
                .copy(this.pos)
                .addScaledVector(this.tangent, -2.08 * VEHICLE_SCALE)
                .addScaledVector(this.right, side);
              lightDummy.position.y = 0.7 * VEHICLE_SCALE;
              lightDummy.quaternion.copy(dummy.quaternion);
              lightDummy.scale.set(brakeScale, brakeScale, 1);
              lightDummy.updateMatrix();
              this.jamBrakelightsMesh.setMatrixAt(jLightIdx, lightDummy.matrix);
              jLightIdx++;
            }
          }

          // Additive warm-white headlight & red brake-light ground glow pools directly on wet asphalt
          if (this.jamFrontPoolsMesh && this.jamRearPoolsMesh) {
            lightDummy.position.copy(this.pos).addScaledVector(this.tangent, 3.6);
            lightDummy.position.y = 0.088;
            lightDummy.rotation.set(0, Math.atan2(this.tangent.x, this.tangent.z), 0);
            lightDummy.scale.set(4.6, 1, 6.2);
            lightDummy.updateMatrix();
            this.jamFrontPoolsMesh.setMatrixAt(jPoolIdx, lightDummy.matrix);

            lightDummy.position.copy(this.pos).addScaledVector(this.tangent, -3.2);
            lightDummy.position.y = 0.089;
            lightDummy.rotation.set(0, Math.atan2(this.tangent.x, this.tangent.z), 0);
            lightDummy.scale.set(4.8, 1, 5.4);
            lightDummy.updateMatrix();
            this.jamRearPoolsMesh.setMatrixAt(jPoolIdx, lightDummy.matrix);
            jPoolIdx++;
          }
        } else if (jv.kind === 'moto' && this.jamMotosMesh) {
          this.jamMotosMesh.setMatrixAt(jv.index, dummy.matrix);

          if (this.jamHeadlightsMesh && this.jamBrakelightsMesh) {
            lightDummy.position.copy(this.pos).addScaledVector(this.tangent, 0.94 * VEHICLE_SCALE);
            lightDummy.position.y = 0.88 * VEHICLE_SCALE;
            lightDummy.quaternion.copy(dummy.quaternion);
            lightDummy.scale.set(0.8, 1.0, 1);
            lightDummy.updateMatrix();
            this.jamHeadlightsMesh.setMatrixAt(jLightIdx, lightDummy.matrix);

            lightDummy.position.copy(this.pos).addScaledVector(this.tangent, -0.94 * VEHICLE_SCALE);
            lightDummy.position.y = 0.74 * VEHICLE_SCALE;
            lightDummy.quaternion.copy(dummy.quaternion);
            lightDummy.scale.set(0.75 * brakeScale, 1.0 * brakeScale, 1);
            lightDummy.updateMatrix();
            this.jamBrakelightsMesh.setMatrixAt(jLightIdx, lightDummy.matrix);
            jLightIdx++;
          }

          if (this.jamFrontPoolsMesh && this.jamRearPoolsMesh) {
            lightDummy.position.copy(this.pos).addScaledVector(this.tangent, 2.2);
            lightDummy.position.y = 0.088;
            lightDummy.rotation.set(0, Math.atan2(this.tangent.x, this.tangent.z), 0);
            lightDummy.scale.set(2.8, 1, 4.2);
            lightDummy.updateMatrix();
            this.jamFrontPoolsMesh.setMatrixAt(jPoolIdx, lightDummy.matrix);

            lightDummy.position.copy(this.pos).addScaledVector(this.tangent, -2.0);
            lightDummy.position.y = 0.089;
            lightDummy.rotation.set(0, Math.atan2(this.tangent.x, this.tangent.z), 0);
            lightDummy.scale.set(2.8, 1, 3.4);
            lightDummy.updateMatrix();
            this.jamRearPoolsMesh.setMatrixAt(jPoolIdx, lightDummy.matrix);
            jPoolIdx++;
          }
        }
      }

      if (this.jamCarsMesh) this.jamCarsMesh.instanceMatrix.needsUpdate = true;
      if (this.jamMotosMesh) this.jamMotosMesh.instanceMatrix.needsUpdate = true;
      if (this.jamHeadlightsMesh) this.jamHeadlightsMesh.instanceMatrix.needsUpdate = true;
      if (this.jamBrakelightsMesh) this.jamBrakelightsMesh.instanceMatrix.needsUpdate = true;
      if (this.jamFrontPoolsMesh) this.jamFrontPoolsMesh.instanceMatrix.needsUpdate = true;
      if (this.jamRearPoolsMesh) this.jamRearPoolsMesh.instanceMatrix.needsUpdate = true;
      if (this.jamVehicleAoMesh) this.jamVehicleAoMesh.instanceMatrix.needsUpdate = true;
    }
  }

  public dispose(): void {
    this.carGeo.dispose();
    this.motoGeo.dispose();
    this.headlightGeo.dispose();
    this.taillightGeo.dispose();
    this.glowPoolGeo.dispose();
    this.barricadeFrameGeo.dispose();
    this.barricadeBoardGeo.dispose();
    this.hazardBeaconGeo.dispose();
    this.barricadeTexture.dispose();
    this.frontPoolTex.dispose();
    this.rearPoolTex.dispose();
    this.aoTexture.dispose();

    this.carMat.dispose();
    this.motoMat.dispose();
    this.vehicleFlatMat.dispose();
    this.vehicleWireMat.dispose();
    this.headlightMat.dispose();
    this.taillightMat.dispose();
    this.jamBrakeMat.dispose();
    this.frontPoolMat.dispose();
    this.rearPoolMat.dispose();
    this.vehicleAoMat.dispose();
    this.barricadeFramePbr.dispose();
    this.barricadeBoardPbr.dispose();
    this.barricadeFlatMat.dispose();
    this.barricadeWireMat.dispose();
    this.hazardBeaconPbr.dispose();
  }
}
