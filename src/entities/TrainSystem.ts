import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { STASIUN_POSITION } from '../world/Landmarks';

// North-South railway track corridor passing directly behind Stasiun Malang Kota Baru
const TRACK_X = STASIUN_POSITION.x + 34; // x ≈ 366.8 (between Old & New station halls)
const STATION_STOP_Z = STASIUN_POSITION.z; // z ≈ 60.5
const TRACK_HALF_LENGTH = 620;
const CARRIAGE_COUNT = 6;
const CARRIAGE_LENGTH = 17.5;
const CARRIAGE_GAP = 1.1;
const CYCLE_SECONDS = 34.0;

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

function smoothStep(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return x * x * (3 - 2 * x);
}

interface SwappableItem {
  mesh: THREE.Mesh;
  wireframe: THREE.Material;
  flat: THREE.Material;
  pbr: THREE.Material;
}

/**
 * Animated Indonesian Passenger Train & Railway System through Stasiun Malang Kota Baru:
 * - Dual steel rails, ballast bed, instanced sleepers, and covered station platform
 * - Low-poly KAI CC206-inspired locomotive with bright warm headlight + 6 glowing passenger carriages
 * - Smooth timed loop that decelerates into Stasiun Kota Baru, pauses briefly, and departs
 */
export class TrainSystem {
  public readonly group = new THREE.Group();
  private readonly trainGroup = new THREE.Group();

  private readonly swappable: SwappableItem[] = [];
  private readonly ownedMaterials: THREE.Material[] = [];

  private readonly matSteelPbr: THREE.MeshStandardMaterial;
  private readonly matBallastPbr: THREE.MeshStandardMaterial;
  private readonly matSleeperPbr: THREE.MeshStandardMaterial;
  private readonly matPlatformPbr: THREE.MeshStandardMaterial;
  private readonly matTrainBodyPbr: THREE.MeshStandardMaterial;
  private readonly matTrainAccentPbr: THREE.MeshStandardMaterial;
  private readonly matTrainDarkPbr: THREE.MeshStandardMaterial;
  private readonly matTrainWindowPbr: THREE.MeshStandardMaterial;
  private readonly matHeadlightPbr: THREE.MeshStandardMaterial;
  private readonly matTaillightPbr: THREE.MeshStandardMaterial;

  private readonly headlightPoint: THREE.PointLight;
  private cycleTime = 0;
  private lastZ = 0;
  private currentSpeed = 0;
  private departedThisCycle = false;
  private readonly departureListeners = new Set<() => void>();

  constructor() {
    this.group.name = 'StasiunTrainSystem';
    this.trainGroup.name = 'KAIPassengerTrain';

    this.matSteelPbr = new THREE.MeshStandardMaterial({
      color: 0x94a3b8,
      roughness: 0.3,
      metalness: 0.85,
    });
    this.matBallastPbr = new THREE.MeshStandardMaterial({
      color: 0x1e222b,
      roughness: 0.95,
      metalness: 0.04,
    });
    this.matSleeperPbr = new THREE.MeshStandardMaterial({
      color: 0x3b2c23,
      roughness: 0.9,
      metalness: 0.05,
    });
    this.matPlatformPbr = new THREE.MeshStandardMaterial({
      color: 0x475569,
      roughness: 0.78,
      metalness: 0.1,
    });
    this.matTrainBodyPbr = new THREE.MeshStandardMaterial({
      color: 0xeaf0f6, // Crisp KAI white/silver coach body
      roughness: 0.32,
      metalness: 0.45,
    });
    this.matTrainAccentPbr = new THREE.MeshStandardMaterial({
      color: 0xf97316, // Iconic Indonesian KAI orange/navy livery stripe
      roughness: 0.38,
      metalness: 0.35,
    });
    this.matTrainDarkPbr = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.65,
      metalness: 0.3,
    });
    this.matTrainWindowPbr = new THREE.MeshStandardMaterial({
      color: 0xffe4b3,
      emissive: new THREE.Color(0xffbe5c),
      emissiveIntensity: 2.4,
      roughness: 0.15,
      metalness: 0.1,
      toneMapped: false,
    });
    this.matHeadlightPbr = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: new THREE.Color(0xfff5d6),
      emissiveIntensity: 3.5,
      roughness: 0.1,
      metalness: 0.0,
      toneMapped: false,
    });
    this.matTaillightPbr = new THREE.MeshStandardMaterial({
      color: 0xff2a2a,
      emissive: new THREE.Color(0xff1e1e),
      emissiveIntensity: 3.2,
      roughness: 0.15,
      metalness: 0.0,
      toneMapped: false,
    });

    this.ownedMaterials.push(
      this.matSteelPbr,
      this.matBallastPbr,
      this.matSleeperPbr,
      this.matPlatformPbr,
      this.matTrainBodyPbr,
      this.matTrainAccentPbr,
      this.matTrainDarkPbr,
      this.matTrainWindowPbr,
      this.matHeadlightPbr,
      this.matTaillightPbr
    );

    // Subtle moving warm locomotive headlight pool lighting up the tracks & Stasiun platform
    this.headlightPoint = new THREE.PointLight(0xffe6b3, 85, 58, 1.6);
    this.headlightPoint.position.set(0, 2.4, -14);
    this.trainGroup.add(this.headlightPoint);

    this.group.add(this.trainGroup);
  }

  private registerMesh(
    mesh: THREE.Mesh,
    wireColor: number,
    flatColor: number,
    pbr: THREE.Material
  ): void {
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

  public init(): void {
    this.buildRailwayTracks();
    this.buildTrain();
    // Phase offset so during the Drone Intro Flight (t ≈ 6-11s at Buk Gluduk & Stasiun),
    // the illuminated train is seen smoothly gliding into & past Stasiun Kota Baru!
    this.cycleTime = 5.5;
    this.lastZ = 560;
    this.update(0);
  }

  public onDeparture(cb: () => void): () => void {
    this.departureListeners.add(cb);
    return () => this.departureListeners.delete(cb);
  }

  public getWorldPosition(target: THREE.Vector3): THREE.Vector3 {
    // Return center of the locomotive & front carriages for natural 3D audio spatialization
    return target.set(this.trainGroup.position.x, 2.2, this.trainGroup.position.z + 24);
  }

  public getSpeed(): number {
    return this.currentSpeed;
  }

  private buildRailwayTracks(): void {
    const totalLength = TRACK_HALF_LENGTH * 2;

    // 1. Gravel ballast bed (dual tracks)
    const ballastGeo = new THREE.BoxGeometry(10.5, 0.18, totalLength);
    ballastGeo.translate(TRACK_X, 0.09, 0);
    const ballastMesh = new THREE.Mesh(ballastGeo, this.matBallastPbr);
    ballastMesh.name = 'RailwayBallast';
    ballastMesh.receiveShadow = true;
    this.group.add(ballastMesh);
    this.registerMesh(ballastMesh, 0x475569, 0x272d3b, this.matBallastPbr);

    // 2. Dual parallel steel rail lines (merged into 1 draw call)
    const railParts: THREE.BufferGeometry[] = [];
    for (const trackOffset of [-2.4, 2.4]) {
      for (const railSide of [-0.55, 0.55]) {
        addBox(railParts, 0.1, 0.16, totalLength, TRACK_X + trackOffset + railSide, 0.26, 0);
      }
    }
    const mergedRails = mergeGeometries(railParts, false);
    for (const p of railParts) p.dispose();
    if (mergedRails) {
      const railsMesh = new THREE.Mesh(mergedRails, this.matSteelPbr);
      railsMesh.name = 'RailwaySteelRails';
      this.group.add(railsMesh);
      this.registerMesh(railsMesh, 0x38bdf8, 0x94a3b8, this.matSteelPbr);
    }

    // 3. Instanced railway sleepers along both tracks (1 draw call)
    const sleeperSpacing = 3.2;
    const rows = Math.floor(totalLength / sleeperSpacing);
    const sleeperCount = rows * 2;
    const sleeperGeo = new THREE.BoxGeometry(2.1, 0.12, 0.28);
    const sleepersMesh = new THREE.InstancedMesh(sleeperGeo, this.matSleeperPbr, sleeperCount);
    sleepersMesh.name = 'InstancedRailwaySleepers';

    const dummy = new THREE.Object3D();
    let idx = 0;
    for (let r = 0; r < rows; r++) {
      const z = -TRACK_HALF_LENGTH + r * sleeperSpacing;
      for (const trackOffset of [-2.4, 2.4]) {
        dummy.position.set(TRACK_X + trackOffset, 0.18, z);
        dummy.updateMatrix();
        sleepersMesh.setMatrixAt(idx++, dummy.matrix);
      }
    }
    sleepersMesh.instanceMatrix.needsUpdate = true;
    this.group.add(sleepersMesh);
    this.registerMesh(sleepersMesh, 0x78350f, 0x4b362a, this.matSleeperPbr);

    // 4. Stasiun Kota Baru Platform & Sheltered Platform Canopy alongside Track 1
    const platParts: THREE.BufferGeometry[] = [];
    addBox(platParts, 6.2, 0.95, 118, TRACK_X - 8.4, 0.48, STATION_STOP_Z);
    // Canopy overhang & support pillars
    addBox(platParts, 7.2, 0.35, 112, TRACK_X - 8.2, 5.4, STATION_STOP_Z);
    for (let z = STATION_STOP_Z - 48; z <= STATION_STOP_Z + 48; z += 16) {
      addBox(platParts, 0.38, 4.6, 0.38, TRACK_X - 8.4, 3.1, z);
    }
    const mergedPlat = mergeGeometries(platParts, false);
    for (const p of platParts) p.dispose();
    if (mergedPlat) {
      const platMesh = new THREE.Mesh(mergedPlat, this.matPlatformPbr);
      platMesh.name = 'StasiunPlatformCanopy';
      platMesh.castShadow = true;
      platMesh.receiveShadow = true;
      this.group.add(platMesh);
      this.registerMesh(platMesh, 0x38bdf8, 0x64748b, this.matPlatformPbr);
    }

    // Warm platform ceiling light strip
    const platLightGeo = new THREE.BoxGeometry(0.6, 0.14, 102);
    platLightGeo.translate(TRACK_X - 7.8, 5.18, STATION_STOP_Z);
    const platLightMesh = new THREE.Mesh(platLightGeo, this.matTrainWindowPbr);
    platLightMesh.name = 'StasiunPlatformLightStrip';
    this.group.add(platLightMesh);
    this.registerMesh(platLightMesh, 0xfbbf24, 0xf59e0b, this.matTrainWindowPbr);
  }

  private buildTrain(): void {
    // Merge train components by material (6 draw calls for the entire 7-car train!)
    // Train faces North (-Z) along active west platform track (TRACK_X - 2.4)
    const bodyParts: THREE.BufferGeometry[] = [];
    const accentParts: THREE.BufferGeometry[] = [];
    const darkParts: THREE.BufferGeometry[] = [];
    const windowParts: THREE.BufferGeometry[] = [];
    const headlightParts: THREE.BufferGeometry[] = [];
    const taillightParts: THREE.BufferGeometry[] = [];

    // 1. Locomotive at z = 0 (length 15m, facing -Z)
    addBox(bodyParts, 3.05, 2.7, 14.5, 0, 2.15, 0);
    addBox(bodyParts, 2.75, 1.8, 2.2, 0, 1.75, -8.1); // Aerodynamic sloped front nose
    addBox(accentParts, 3.16, 0.55, 14.7, 0, 1.45, 0); // Iconic KAI orange livery band
    addBox(accentParts, 2.86, 0.45, 2.3, 0, 1.45, -8.1);
    addBox(darkParts, 2.9, 0.72, 15.2, 0, 0.65, -0.3); // Chassis & bogies
    addBox(darkParts, 2.4, 0.42, 9.5, 0, 3.7, 0.6); // Roof radiator housing

    // Locomotive cab windshield & bright dual headlights
    addBox(windowParts, 2.3, 0.78, 0.25, 0, 2.95, -7.25);
    addBox(headlightParts, 0.55, 0.34, 0.22, -0.78, 1.85, -9.25);
    addBox(headlightParts, 0.55, 0.34, 0.22, 0.78, 1.85, -9.25);
    addBox(headlightParts, 0.7, 0.32, 0.22, 0, 3.32, -7.32); // Upper high-beam beacon

    // 2. 6 Passenger Carriages trailing behind locomotive (+Z)
    const firstCarZ = 7.5 + CARRIAGE_GAP + CARRIAGE_LENGTH * 0.5;
    for (let c = 0; c < CARRIAGE_COUNT; c++) {
      const cz = firstCarZ + c * (CARRIAGE_LENGTH + CARRIAGE_GAP);

      // Coach body & roof
      addBox(bodyParts, 3.0, 2.75, CARRIAGE_LENGTH, 0, 2.18, cz);
      addBox(darkParts, 2.6, 0.32, CARRIAGE_LENGTH - 0.6, 0, 3.7, cz); // Roof AC units
      addBox(darkParts, 2.75, 0.68, CARRIAGE_LENGTH - 0.4, 0, 0.65, cz); // Underframe & bogies
      addBox(darkParts, 2.1, 2.2, CARRIAGE_GAP + 0.3, 0, 2.0, cz - CARRIAGE_LENGTH * 0.5 - CARRIAGE_GAP * 0.5); // Gangway connector

      // KAI orange lower livery stripe
      addBox(accentParts, 3.08, 0.42, CARRIAGE_LENGTH + 0.05, 0, 1.38, cz);

      // Continuous warm glowing passenger window strips on both sides!
      for (const side of [-1.52, 1.52]) {
        for (let w = -6.8; w <= 6.8; w += 2.25) {
          addBox(windowParts, 0.1, 0.92, 1.65, side, 2.45, cz + w);
        }
      }

      // Red rear tail marker lamps on the final carriage
      if (c === CARRIAGE_COUNT - 1) {
        const tailZ = cz + CARRIAGE_LENGTH * 0.5 + 0.08;
        addBox(taillightParts, 0.45, 0.3, 0.16, -0.95, 1.65, tailZ);
        addBox(taillightParts, 0.45, 0.3, 0.16, 0.95, 1.65, tailZ);
      }
    }

    const emitTrainMesh = (
      parts: THREE.BufferGeometry[],
      name: string,
      wire: number,
      flat: number,
      pbr: THREE.Material,
      cast = true
    ) => {
      const merged = mergeGeometries(parts, false);
      for (const p of parts) p.dispose();
      if (!merged) return;
      const mesh = new THREE.Mesh(merged, pbr);
      mesh.name = name;
      mesh.castShadow = cast;
      mesh.receiveShadow = cast;
      this.trainGroup.add(mesh);
      this.registerMesh(mesh, wire, flat, pbr);
    };

    emitTrainMesh(bodyParts, 'TrainBody', 0x38bdf8, 0xe2e8f0, this.matTrainBodyPbr);
    emitTrainMesh(accentParts, 'TrainLivery', 0xf97316, 0xf97316, this.matTrainAccentPbr);
    emitTrainMesh(darkParts, 'TrainBogies', 0x64748b, 0x334155, this.matTrainDarkPbr);
    emitTrainMesh(windowParts, 'TrainWindows', 0xfbbf24, 0xf59e0b, this.matTrainWindowPbr, false);
    emitTrainMesh(headlightParts, 'TrainHeadlights', 0xffffff, 0xffffff, this.matHeadlightPbr, false);
    emitTrainMesh(taillightParts, 'TrainTaillights', 0xff2a2a, 0xff2a2a, this.matTaillightPbr, false);

    this.trainGroup.position.set(TRACK_X - 2.4, 0.18, 0);
  }

  public applyGraphicStage(stage: number): void {
    const mode = stage === 1 ? 'wireframe' : stage === 2 ? 'flat' : 'pbr';
    for (const item of this.swappable) {
      item.mesh.material = item[mode];
    }

    this.matTrainWindowPbr.emissiveIntensity = stage >= 4 ? 2.5 : stage >= 3 ? 0.5 : 0.0;
    this.matHeadlightPbr.emissiveIntensity = stage >= 4 ? 3.5 : 0.0;
    this.matTaillightPbr.emissiveIntensity = stage >= 4 ? 3.2 : 0.0;
    this.headlightPoint.visible = stage >= 4;
  }

  /**
   * Smoothly animates the train approaching Stasiun Kota Baru from the South,
   * slowing to a brief platform stop, and accelerating Northward on a continuous loop.
   */
  public update(delta: number): void {
    const prevCycle = this.cycleTime;
    this.cycleTime = (this.cycleTime + delta) % CYCLE_SECONDS;

    // Reset departure flag cleanly when cycle wraps around
    if (this.cycleTime < prevCycle) {
      this.departedThisCycle = false;
    }

    const startZ = 560;
    const stopZ = STATION_STOP_Z - 48; // Center carriages cleanly along Stasiun platform
    const endZ = -620;

    let z: number;
    if (this.cycleTime < 14.0) {
      // Phase 1 (0..14s): Approach from South and smoothly brake into Stasiun Kota Baru
      const t = this.cycleTime / 14.0;
      const eased = 1 - Math.pow(1 - t, 2.35);
      z = THREE.MathUtils.lerp(startZ, stopZ, eased);
    } else if (this.cycleTime < 17.5) {
      // Phase 2 (14..17.5s): Brief platform boarding pause at Stasiun Malang Kota Baru
      z = stopZ;
    } else {
      // Phase 3 (17.5..34s): Smooth acceleration departure heading North (triggers distant horn once!)
      if (!this.departedThisCycle && delta > 0) {
        this.departedThisCycle = true;
        for (const cb of this.departureListeners) cb();
      }
      const t = (this.cycleTime - 17.5) / (CYCLE_SECONDS - 17.5);
      const eased = Math.pow(t, 1.85) * 0.7 + smoothStep(t) * 0.3;
      z = THREE.MathUtils.lerp(stopZ, endZ, eased);
    }

    if (delta > 0.0001) {
      const dz = Math.abs(z - this.lastZ);
      // Ignore wrap-around jump for speed calculation
      this.currentSpeed = dz < 150 ? dz / delta : 0;
    } else {
      this.currentSpeed = 0;
    }
    this.lastZ = z;
    this.trainGroup.position.z = z;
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
