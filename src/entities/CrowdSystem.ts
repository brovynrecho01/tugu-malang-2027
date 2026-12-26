import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { BALAI_KOTA_POSITION } from '../world/Landmarks';
import { STAGE_POSITION } from '../world/NewYearStage';

const CROWD_COUNT = 500;
const WALKER_COUNT = 40;
const KAYUTANGAN_CROWD_COUNT = 360; // Dense Kayutangan Heritage nightlife crowd (300-400 range)
const STAGE_AUDIENCE_COUNT = 340; // Dense concert crowd on sterilized Balai Kota / DPRD road (300+)
const TUGU_PHONE_COUNT = 54;
const KAYUTANGAN_PHONE_COUNT = 46;
const STAGE_PHONE_COUNT = 52;

const ROUNDABOUT_CENTER_X = 3.7;
const ROUNDABOUT_CENTER_Z = 5.7;

interface CrowdNpc {
  x: number;
  z: number;
  rotY: number;
  scaleY: number;
  scaleXZ: number;
  bobSpeed: number;
  bobPhase: number;
  bobAmp: number;
}

interface WalkerNpc {
  radius: number;
  angle: number;
  angularSpeed: number;
  direction: 1 | -1;
  scaleY: number;
  scaleXZ: number;
  bobPhase: number;
  centerX: number;
  centerZ: number;
}

interface KayutanganNpc {
  stroller: boolean;
  t: number;
  speed: number; // Curve progress/sec for strollers
  direction: 1 | -1;
  side: 1 | -1;
  lateralOffset: number;
  x: number;
  z: number;
  rotY: number;
  scaleY: number;
  scaleXZ: number;
  bobSpeed: number;
  bobPhase: number;
}

function createLowPolyHumanGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  const legs = new THREE.CylinderGeometry(0.16, 0.13, 0.82, 6);
  legs.translate(0, 0.41, 0);
  parts.push(legs.index ? legs.toNonIndexed() : legs);

  const torso = new THREE.CylinderGeometry(0.24, 0.18, 0.64, 6);
  torso.translate(0, 1.12, 0);
  parts.push(torso.index ? torso.toNonIndexed() : torso);

  const head = new THREE.IcosahedronGeometry(0.16, 0);
  head.translate(0, 1.6, 0);
  parts.push(head.index ? head.toNonIndexed() : head);

  for (const p of parts) {
    if (p.attributes.uv) p.deleteAttribute('uv');
    p.computeVertexNormals();
  }

  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  return merged ?? new THREE.CylinderGeometry(0.2, 0.18, 1.7, 6);
}

export class CrowdSystem {
  public readonly group = new THREE.Group();
  public readonly crowdCount = CROWD_COUNT;
  public readonly walkerCount = WALKER_COUNT;
  public kayutanganCount = 0;
  public stageAudienceCount = 0;

  private readonly humanGeo: THREE.BufferGeometry;
  private readonly crowdMat: THREE.MeshStandardMaterial;
  private readonly walkerMat: THREE.MeshStandardMaterial;
  private readonly kayutanganMat: THREE.MeshStandardMaterial;
  private readonly stageAudienceMat: THREE.MeshStandardMaterial;
  private readonly npcFlatMat: THREE.MeshStandardMaterial;
  private readonly npcWireMat: THREE.MeshBasicMaterial;

  private crowdMesh: THREE.InstancedMesh | null = null;
  private walkersMesh: THREE.InstancedMesh | null = null;
  private kayutanganMesh: THREE.InstancedMesh | null = null;
  private stageAudienceMesh: THREE.InstancedMesh | null = null;
  private phonesPoints: THREE.Points | null = null;
  private phonePositionsAttr: THREE.BufferAttribute | null = null;
  private kayutanganPhonesPoints: THREE.Points | null = null;
  private kayutanganPhonePosAttr: THREE.BufferAttribute | null = null;
  private stagePhonesPoints: THREE.Points | null = null;
  private stagePhonePosAttr: THREE.BufferAttribute | null = null;

  private readonly crowdData: CrowdNpc[] = [];
  private readonly walkerData: WalkerNpc[] = [];
  private readonly kayutanganData: KayutanganNpc[] = [];
  private readonly stageAudienceData: CrowdNpc[] = [];
  private readonly phoneOwnerIndices: number[] = [];
  private readonly kayutanganPhoneOwners: number[] = [];
  private readonly stagePhoneOwners: number[] = [];
  private kayutanganCurve: THREE.CatmullRomCurve3 | null = null;

  private readonly dummy = new THREE.Object3D();
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpTan = new THREE.Vector3();
  private readonly tmpRight = new THREE.Vector3();
  private readonly up = new THREE.Vector3(0, 1, 0);

  constructor() {
    this.group.name = 'CrowdSystem';
    this.humanGeo = createLowPolyHumanGeometry();

    this.crowdMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.78,
      metalness: 0.1,
    });
    this.walkerMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.78,
      metalness: 0.1,
    });
    this.kayutanganMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.78,
      metalness: 0.1,
    });
    this.stageAudienceMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.78,
      metalness: 0.1,
    });
    this.npcFlatMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.94,
      metalness: 0.0,
      flatShading: true,
    });
    this.npcWireMat = new THREE.MeshBasicMaterial({
      color: 0xe879f9,
      wireframe: true,
    });
  }

  public init(): void {
    let seed = 20271231;
    const rand = (): number => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967295;
    };

    const jacketPalette = [
      new THREE.Color(0x2b3342),
      new THREE.Color(0x3a4354),
      new THREE.Color(0x4c2d35),
      new THREE.Color(0x2c3f38),
      new THREE.Color(0x524433),
      new THREE.Color(0x334866),
      new THREE.Color(0x5d4a2d),
      new THREE.Color(0x232933),
      new THREE.Color(0x56394c),
      new THREE.Color(0x64748b),
    ];

    // 1. Countdown Crowd (500 NPCs) around Taman Tugu & Balai Kota
    this.crowdMesh = new THREE.InstancedMesh(this.humanGeo, this.crowdMat, CROWD_COUNT);
    this.crowdMesh.name = 'CountdownCrowd500';
    this.crowdMesh.castShadow = true;
    this.crowdMesh.receiveShadow = true;

    const balaiForward = new THREE.Vector3(0, 0, 0)
      .sub(BALAI_KOTA_POSITION)
      .setY(0)
      .normalize();
    const balaiRight = new THREE.Vector3(-balaiForward.z, 0, balaiForward.x);

    for (let i = 0; i < CROWD_COUNT; i++) {
      let x = 0;
      let z = 0;
      let lookTargetX = 0;
      let lookTargetZ = 0;

      if (i < 170) {
        const angle = rand() * Math.PI * 2;
        const r = 18.0 + rand() * 6.5;
        x = Math.cos(angle) * r;
        z = Math.sin(angle) * r;
      } else if (i < 350) {
        const biasToBalai = rand() < 0.65;
        const angle = biasToBalai
          ? Math.PI * 0.5 + (rand() - 0.5) * Math.PI * 0.9
          : rand() * Math.PI * 2;
        const r = 49.0 + rand() * 8.5;
        x = ROUNDABOUT_CENTER_X + Math.cos(angle) * r;
        z = ROUNDABOUT_CENTER_Z + Math.sin(angle) * r;
      } else {
        const lateral = (rand() - 0.5) * 74;
        const depth = 16 + rand() * 14;
        x = BALAI_KOTA_POSITION.x + balaiForward.x * depth + balaiRight.x * lateral;
        z = BALAI_KOTA_POSITION.z + balaiForward.z * depth + balaiRight.z * lateral;
        if (rand() < 0.4) {
          lookTargetX = BALAI_KOTA_POSITION.x;
          lookTargetZ = BALAI_KOTA_POSITION.z;
        }
      }

      const rotY = Math.atan2(lookTargetX - x, lookTargetZ - z) + (rand() - 0.5) * 0.65;
      const scaleY = 0.88 + rand() * 0.22;
      const scaleXZ = 0.88 + rand() * 0.24;

      this.crowdData.push({
        x,
        z,
        rotY,
        scaleY,
        scaleXZ,
        bobSpeed: 2.2 + rand() * 2.4,
        bobPhase: rand() * Math.PI * 2,
        bobAmp: 0.04 + rand() * 0.06,
      });

      this.dummy.position.set(x, 0, z);
      this.dummy.rotation.set(0, rotY, 0);
      this.dummy.scale.set(scaleXZ, scaleY, scaleXZ);
      this.dummy.updateMatrix();
      this.crowdMesh.setMatrixAt(i, this.dummy.matrix);

      const col = jacketPalette[Math.floor(rand() * jacketPalette.length)].clone();
      col.offsetHSL((rand() - 0.5) * 0.03, (rand() - 0.5) * 0.05, (rand() - 0.5) * 0.06);
      this.crowdMesh.setColorAt(i, col);
    }

    this.crowdMesh.instanceMatrix.needsUpdate = true;
    if (this.crowdMesh.instanceColor) this.crowdMesh.instanceColor.needsUpdate = true;
    this.group.add(this.crowdMesh);

    // 2. Tugu Crowd Smartphones (54 glowing dots)
    const phonePositions = new Float32Array(TUGU_PHONE_COUNT * 3);
    const phoneColors = new Float32Array(TUGU_PHONE_COUNT * 3);
    const phonePalette = [
      new THREE.Color(0xffffff),
      new THREE.Color(0xdbeafe),
      new THREE.Color(0x93c5fd),
      new THREE.Color(0xe0f2fe),
    ];

    for (let p = 0; p < TUGU_PHONE_COUNT; p++) {
      const ownerIdx = Math.floor((p / TUGU_PHONE_COUNT) * CROWD_COUNT + rand() * 5) % CROWD_COUNT;
      this.phoneOwnerIndices.push(ownerIdx);

      const npc = this.crowdData[ownerIdx];
      phonePositions[p * 3] = npc.x + Math.sin(npc.rotY) * 0.28;
      phonePositions[p * 3 + 1] = 1.62 * npc.scaleY + 0.14;
      phonePositions[p * 3 + 2] = npc.z + Math.cos(npc.rotY) * 0.28;

      const c = phonePalette[Math.floor(rand() * phonePalette.length)];
      phoneColors[p * 3] = c.r;
      phoneColors[p * 3 + 1] = c.g;
      phoneColors[p * 3 + 2] = c.b;
    }

    const phoneGeo = new THREE.BufferGeometry();
    this.phonePositionsAttr = new THREE.BufferAttribute(phonePositions, 3);
    phoneGeo.setAttribute('position', this.phonePositionsAttr);
    phoneGeo.setAttribute('color', new THREE.BufferAttribute(phoneColors, 3));

    const phoneMat = new THREE.PointsMaterial({
      size: 0.65,
      sizeAttenuation: true,
      vertexColors: true,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.phonesPoints = new THREE.Points(phoneGeo, phoneMat);
    this.phonesPoints.name = 'CrowdSmartphones';
    this.group.add(this.phonesPoints);

    // 3. Ambient Walkers (40 NPCs) around Tugu outer sidewalks
    this.walkersMesh = new THREE.InstancedMesh(this.humanGeo, this.walkerMat, WALKER_COUNT);
    this.walkersMesh.name = 'AmbientWalkers40';
    this.walkersMesh.castShadow = true;
    this.walkersMesh.receiveShadow = true;

    for (let i = 0; i < WALKER_COUNT; i++) {
      const outerLoop = i % 2 === 0;
      const radius = outerLoop ? 77.5 + (rand() - 0.5) * 2.5 : 59.4 + (rand() - 0.5) * 1.4;
      const direction: 1 | -1 = rand() > 0.5 ? 1 : -1;
      const speedMetersPerSec = 1.05 + rand() * 0.65;

      this.walkerData.push({
        radius,
        angle: (i / WALKER_COUNT) * Math.PI * 2 + rand() * 0.3,
        angularSpeed: speedMetersPerSec / radius,
        direction,
        scaleY: 0.9 + rand() * 0.18,
        scaleXZ: 0.9 + rand() * 0.18,
        bobPhase: rand() * Math.PI * 2,
        centerX: ROUNDABOUT_CENTER_X,
        centerZ: ROUNDABOUT_CENTER_Z,
      });

      this.walkersMesh.setColorAt(i, jacketPalette[Math.floor(rand() * jacketPalette.length)]);
    }

    if (this.walkersMesh.instanceColor) this.walkersMesh.instanceColor.needsUpdate = true;
    this.group.add(this.walkersMesh);
  }

  /**
   * Populates 360 densely packed pedestrians along both sidewalks of Koridor Kayutangan
   * (strolling, gathering near cafés, and holding 46 subtle glowing smartphone screens).
   */
  public initKayutanganCrowd(curve: THREE.CatmullRomCurve3): void {
    this.kayutanganCurve = curve;
    this.kayutanganData.length = 0;
    this.kayutanganPhoneOwners.length = 0;

    const curveLen = Math.max(100, curve.getLength());

    let seed = 662027;
    const rand = (): number => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967295;
    };

    const nightlifePalette = [
      new THREE.Color(0x334155),
      new THREE.Color(0x523142),
      new THREE.Color(0x283d3b),
      new THREE.Color(0x5c4734),
      new THREE.Color(0x2e4369),
      new THREE.Color(0x6b3a2e),
      new THREE.Color(0x475569),
      new THREE.Color(0x27272a),
      new THREE.Color(0x645238),
    ];

    this.kayutanganMesh = new THREE.InstancedMesh(
      this.humanGeo,
      this.kayutanganMat,
      KAYUTANGAN_CROWD_COUNT
    );
    this.kayutanganMesh.name = 'KayutanganCrowd360';
    this.kayutanganMesh.castShadow = true;
    this.kayutanganMesh.receiveShadow = true;

    for (let i = 0; i < KAYUTANGAN_CROWD_COUNT; i++) {
      const side: 1 | -1 = i % 2 === 0 ? -1 : 1;
      const stroller = i % 3 === 0; // ~120 strolling along sidewalks, ~240 mingling near cafés
      const t = 0.03 + rand() * 0.94;
      const lateralOffset = stroller ? 7.9 + rand() * 1.3 : 8.5 + rand() * 2.5;
      const direction: 1 | -1 = rand() > 0.5 ? 1 : -1;

      curve.getPointAt(t, this.tmpPos);
      curve.getTangentAt(t, this.tmpTan).normalize();
      this.tmpRight.crossVectors(this.up, this.tmpTan).normalize();

      const x = this.tmpPos.x + this.tmpRight.x * side * lateralOffset;
      const z = this.tmpPos.z + this.tmpRight.z * side * lateralOffset;
      const rotY = stroller
        ? Math.atan2(this.tmpTan.x * direction, this.tmpTan.z * direction)
        : Math.atan2(-this.tmpRight.x * side, -this.tmpRight.z * side) + (rand() - 0.5) * 1.4;

      const scaleY = 0.88 + rand() * 0.22;
      const scaleXZ = 0.88 + rand() * 0.22;

      this.kayutanganData.push({
        stroller,
        t,
        speed: (0.85 + rand() * 0.65) / curveLen,
        direction,
        side,
        lateralOffset,
        x,
        z,
        rotY,
        scaleY,
        scaleXZ,
        bobSpeed: 2.0 + rand() * 2.5,
        bobPhase: rand() * Math.PI * 2,
      });

      this.dummy.position.set(x, 0, z);
      this.dummy.rotation.set(0, rotY, 0);
      this.dummy.scale.set(scaleXZ, scaleY, scaleXZ);
      this.dummy.updateMatrix();
      this.kayutanganMesh.setMatrixAt(i, this.dummy.matrix);

      const col = nightlifePalette[Math.floor(rand() * nightlifePalette.length)].clone();
      col.offsetHSL((rand() - 0.5) * 0.04, (rand() - 0.5) * 0.06, (rand() - 0.5) * 0.05);
      this.kayutanganMesh.setColorAt(i, col);
    }

    this.kayutanganMesh.instanceMatrix.needsUpdate = true;
    if (this.kayutanganMesh.instanceColor) this.kayutanganMesh.instanceColor.needsUpdate = true;
    this.kayutanganCount = KAYUTANGAN_CROWD_COUNT;
    this.group.add(this.kayutanganMesh);

    // 46 subtle glowing smartphone screens along Kayutangan sidewalks
    const kPhonePos = new Float32Array(KAYUTANGAN_PHONE_COUNT * 3);
    const kPhoneCol = new Float32Array(KAYUTANGAN_PHONE_COUNT * 3);
    const phonePalette = [
      new THREE.Color(0xffffff),
      new THREE.Color(0xdbeafe),
      new THREE.Color(0x93c5fd),
    ];

    for (let p = 0; p < KAYUTANGAN_PHONE_COUNT; p++) {
      const ownerIdx = Math.floor((p / KAYUTANGAN_PHONE_COUNT) * KAYUTANGAN_CROWD_COUNT);
      this.kayutanganPhoneOwners.push(ownerIdx);
      const npc = this.kayutanganData[ownerIdx];
      kPhonePos[p * 3] = npc.x;
      kPhonePos[p * 3 + 1] = 1.62 * npc.scaleY + 0.12;
      kPhonePos[p * 3 + 2] = npc.z;

      const c = phonePalette[p % phonePalette.length];
      kPhoneCol[p * 3] = c.r;
      kPhoneCol[p * 3 + 1] = c.g;
      kPhoneCol[p * 3 + 2] = c.b;
    }

    const kPhoneGeo = new THREE.BufferGeometry();
    this.kayutanganPhonePosAttr = new THREE.BufferAttribute(kPhonePos, 3);
    kPhoneGeo.setAttribute('position', this.kayutanganPhonePosAttr);
    kPhoneGeo.setAttribute('color', new THREE.BufferAttribute(kPhoneCol, 3));

    const kPhoneMat = new THREE.PointsMaterial({
      size: 0.62,
      sizeAttenuation: true,
      vertexColors: true,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.kayutanganPhonesPoints = new THREE.Points(kPhoneGeo, kPhoneMat);
    this.kayutanganPhonesPoints.name = 'KayutanganSmartphones';
    this.group.add(this.kayutanganPhonesPoints);
  }

  /**
   * Populates the newly sterilized Car-Free road directly in front of the Grand NYE Stage,
   * Balai Kota Malang, and Gedung DPRD with 340 lively concert spectators facing the stage,
   * complete with rhythmic bobbing and 52 glowing raised smartphone screens.
   */
  public initStageAudience(): void {
    this.stageAudienceData.length = 0;
    this.stagePhoneOwners.length = 0;

    let seed = 992027;
    const rand = (): number => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967295;
    };

    const concertPalette = [
      new THREE.Color(0x334155),
      new THREE.Color(0x523142),
      new THREE.Color(0x283d3b),
      new THREE.Color(0x5c4734),
      new THREE.Color(0x2e4369),
      new THREE.Color(0x6b2f3a),
      new THREE.Color(0x3f4e63),
      new THREE.Color(0x1f2937),
      new THREE.Color(0x5d4a2d),
    ];

    this.stageAudienceMesh = new THREE.InstancedMesh(
      this.humanGeo,
      this.stageAudienceMat,
      STAGE_AUDIENCE_COUNT
    );
    this.stageAudienceMesh.name = 'GrandStageAudience340';
    this.stageAudienceMesh.castShadow = true;
    this.stageAudienceMesh.receiveShadow = true;

    // Stage forward vector points from STAGE_POSITION toward Monumen Tugu (0, 0, 0)
    const stageForward = new THREE.Vector3(0, 0, 0)
      .sub(STAGE_POSITION)
      .setY(0)
      .normalize();
    const stageRight = new THREE.Vector3(-stageForward.z, 0, stageForward.x);

    for (let i = 0; i < STAGE_AUDIENCE_COUNT; i++) {
      let x = 0;
      let z = 0;

      if (i < 245) {
        // Dense main concert mosh/viewing zone on sterilized road directly in front of the stage
        const depth = 9.8 + rand() * 19.5; // Clear of thrust runway & stairs, filling road + park edge
        const spread = 24 + (depth - 9.8) * 1.15; // Fans outward cleanly
        const lateral = (rand() - 0.5) * spread * 2;
        x = STAGE_POSITION.x + stageForward.x * depth + stageRight.x * lateral;
        z = STAGE_POSITION.z + stageForward.z * depth + stageRight.z * lateral;
      } else {
        // Overflow crowd along sterilized DPRD road arc (east of stage facing toward stage)
        const angle = 0.72 + rand() * 0.62; // SE roundabout arc in front of Gedung DPRD
        const r = 63.5 + rand() * 10.5;
        x = ROUNDABOUT_CENTER_X + Math.cos(angle) * r;
        z = ROUNDABOUT_CENTER_Z + Math.sin(angle) * r;
      }

      // Face directly toward the Grand Concert Stage center
      const rotY =
        Math.atan2(STAGE_POSITION.x - x, STAGE_POSITION.z - z) + (rand() - 0.5) * 0.42;
      const scaleY = 0.88 + rand() * 0.22;
      const scaleXZ = 0.88 + rand() * 0.22;

      this.stageAudienceData.push({
        x,
        z,
        rotY,
        scaleY,
        scaleXZ,
        bobSpeed: 3.4 + rand() * 2.8, // Lively concert rhythm bobbing
        bobPhase: rand() * Math.PI * 2,
        bobAmp: 0.055 + rand() * 0.075,
      });

      this.dummy.position.set(x, 0, z);
      this.dummy.rotation.set(0, rotY, 0);
      this.dummy.scale.set(scaleXZ, scaleY, scaleXZ);
      this.dummy.updateMatrix();
      this.stageAudienceMesh.setMatrixAt(i, this.dummy.matrix);

      const col = concertPalette[Math.floor(rand() * concertPalette.length)].clone();
      col.offsetHSL((rand() - 0.5) * 0.04, (rand() - 0.5) * 0.06, (rand() - 0.5) * 0.06);
      this.stageAudienceMesh.setColorAt(i, col);
    }

    this.stageAudienceMesh.instanceMatrix.needsUpdate = true;
    if (this.stageAudienceMesh.instanceColor) this.stageAudienceMesh.instanceColor.needsUpdate = true;
    this.stageAudienceCount = STAGE_AUDIENCE_COUNT;
    this.group.add(this.stageAudienceMesh);

    // 52 raised glowing smartphones filming the NYE concert stage
    const sPhonePos = new Float32Array(STAGE_PHONE_COUNT * 3);
    const sPhoneCol = new Float32Array(STAGE_PHONE_COUNT * 3);
    const phonePalette = [
      new THREE.Color(0xffffff),
      new THREE.Color(0xbae6fd),
      new THREE.Color(0xfef08a),
      new THREE.Color(0xf5d0fe),
    ];

    for (let p = 0; p < STAGE_PHONE_COUNT; p++) {
      const ownerIdx = Math.floor((p / STAGE_PHONE_COUNT) * STAGE_AUDIENCE_COUNT);
      this.stagePhoneOwners.push(ownerIdx);
      const npc = this.stageAudienceData[ownerIdx];
      sPhonePos[p * 3] = npc.x + Math.sin(npc.rotY) * 0.28;
      sPhonePos[p * 3 + 1] = 1.66 * npc.scaleY + 0.18;
      sPhonePos[p * 3 + 2] = npc.z + Math.cos(npc.rotY) * 0.28;

      const c = phonePalette[p % phonePalette.length];
      sPhoneCol[p * 3] = c.r;
      sPhoneCol[p * 3 + 1] = c.g;
      sPhoneCol[p * 3 + 2] = c.b;
    }

    const sPhoneGeo = new THREE.BufferGeometry();
    this.stagePhonePosAttr = new THREE.BufferAttribute(sPhonePos, 3);
    sPhoneGeo.setAttribute('position', this.stagePhonePosAttr);
    sPhoneGeo.setAttribute('color', new THREE.BufferAttribute(sPhoneCol, 3));

    const sPhoneMat = new THREE.PointsMaterial({
      size: 0.68,
      sizeAttenuation: true,
      vertexColors: true,
      transparent: true,
      opacity: 0.96,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.stagePhonesPoints = new THREE.Points(sPhoneGeo, sPhoneMat);
    this.stagePhonesPoints.name = 'StageAudienceSmartphones';
    this.group.add(this.stagePhonesPoints);
  }

  public applyGraphicStage(stage: number): void {
    this.group.visible = true;
    const matFor = (pbr: THREE.Material) =>
      stage === 1 ? this.npcWireMat : stage === 2 ? this.npcFlatMat : pbr;

    if (this.crowdMesh) this.crowdMesh.material = matFor(this.crowdMat);
    if (this.walkersMesh) this.walkersMesh.material = matFor(this.walkerMat);
    if (this.kayutanganMesh) this.kayutanganMesh.material = matFor(this.kayutanganMat);
    if (this.stageAudienceMesh) this.stageAudienceMesh.material = matFor(this.stageAudienceMat);

    const phonesVisible = stage >= 4;
    if (this.phonesPoints) this.phonesPoints.visible = phonesVisible;
    if (this.kayutanganPhonesPoints) this.kayutanganPhonesPoints.visible = phonesVisible;
    if (this.stagePhonesPoints) this.stagePhonesPoints.visible = phonesVisible;
  }

  public update(delta: number, elapsed: number): void {
    if (!this.group.visible) return;
    const dummy = this.dummy;

    // 1. Tugu Countdown Crowd idle bobbing
    if (this.crowdMesh) {
      for (let i = 0; i < this.crowdData.length; i++) {
        const npc = this.crowdData[i];
        const bob = Math.abs(Math.sin(elapsed * npc.bobSpeed + npc.bobPhase)) * npc.bobAmp;
        const sway = Math.sin(elapsed * 1.3 + npc.bobPhase) * 0.04;

        dummy.position.set(npc.x, bob, npc.z);
        dummy.rotation.set(0, npc.rotY + sway, 0);
        dummy.scale.set(npc.scaleXZ, npc.scaleY, npc.scaleXZ);
        dummy.updateMatrix();
        this.crowdMesh.setMatrixAt(i, dummy.matrix);
      }
      this.crowdMesh.instanceMatrix.needsUpdate = true;
    }

    // 2. Tugu Crowd Smartphones sync
    if (this.phonePositionsAttr && this.phonesPoints?.visible) {
      const arr = this.phonePositionsAttr.array as Float32Array;
      for (let p = 0; p < this.phoneOwnerIndices.length; p++) {
        const npc = this.crowdData[this.phoneOwnerIndices[p]];
        const bob = Math.abs(Math.sin(elapsed * npc.bobSpeed + npc.bobPhase)) * npc.bobAmp;
        arr[p * 3 + 1] = 1.62 * npc.scaleY + 0.14 + bob + Math.sin(elapsed * 1.8 + p * 0.9) * 0.05;
      }
      this.phonePositionsAttr.needsUpdate = true;
    }

    // 3. Tugu Outer Sidewalk Walkers
    if (this.walkersMesh) {
      for (let i = 0; i < this.walkerData.length; i++) {
        const w = this.walkerData[i];
        w.angle += delta * w.angularSpeed * w.direction;
        const x = w.centerX + Math.cos(w.angle) * w.radius;
        const z = w.centerZ + Math.sin(w.angle) * w.radius;
        const heading = Math.atan2(-Math.sin(w.angle) * w.direction, Math.cos(w.angle) * w.direction);
        const stepBob = Math.abs(Math.sin(elapsed * 5.2 + w.bobPhase)) * 0.06;

        dummy.position.set(x, stepBob, z);
        dummy.rotation.set(0, heading, 0);
        dummy.scale.set(w.scaleXZ, w.scaleY, w.scaleXZ);
        dummy.updateMatrix();
        this.walkersMesh.setMatrixAt(i, dummy.matrix);
      }
      this.walkersMesh.instanceMatrix.needsUpdate = true;
    }

    // 4. Dense Kayutangan Nightlife Pedestrians (strollers + café crowd)
    if (this.kayutanganMesh && this.kayutanganCurve) {
      for (let i = 0; i < this.kayutanganData.length; i++) {
        const k = this.kayutanganData[i];
        let bob = 0;

        if (k.stroller) {
          k.t += delta * k.speed * k.direction;
          if (k.t > 0.97) {
            k.t = 0.97;
            k.direction = -1;
          } else if (k.t < 0.03) {
            k.t = 0.03;
            k.direction = 1;
          }

          this.kayutanganCurve.getPointAt(k.t, this.tmpPos);
          this.kayutanganCurve.getTangentAt(k.t, this.tmpTan).normalize();
          this.tmpRight.crossVectors(this.up, this.tmpTan).normalize();

          k.x = this.tmpPos.x + this.tmpRight.x * k.side * k.lateralOffset;
          k.z = this.tmpPos.z + this.tmpRight.z * k.side * k.lateralOffset;
          k.rotY = Math.atan2(this.tmpTan.x * k.direction, this.tmpTan.z * k.direction);
          bob = Math.abs(Math.sin(elapsed * 5.0 + k.bobPhase)) * 0.055;
        } else {
          bob = Math.abs(Math.sin(elapsed * k.bobSpeed + k.bobPhase)) * 0.035;
        }

        dummy.position.set(k.x, bob, k.z);
        dummy.rotation.set(0, k.rotY, 0);
        dummy.scale.set(k.scaleXZ, k.scaleY, k.scaleXZ);
        dummy.updateMatrix();
        this.kayutanganMesh.setMatrixAt(i, dummy.matrix);
      }
      this.kayutanganMesh.instanceMatrix.needsUpdate = true;

      if (this.kayutanganPhonePosAttr && this.kayutanganPhonesPoints?.visible) {
        const arr = this.kayutanganPhonePosAttr.array as Float32Array;
        for (let p = 0; p < this.kayutanganPhoneOwners.length; p++) {
          const npc = this.kayutanganData[this.kayutanganPhoneOwners[p]];
          arr[p * 3] = npc.x + Math.sin(npc.rotY) * 0.25;
          arr[p * 3 + 1] = 1.62 * npc.scaleY + 0.14 + Math.sin(elapsed * 2.1 + p) * 0.04;
          arr[p * 3 + 2] = npc.z + Math.cos(npc.rotY) * 0.25;
        }
        this.kayutanganPhonePosAttr.needsUpdate = true;
      }
    }

    // 5. Dense Concert Stage Audience rhythmic bobbing & raised smartphones
    if (this.stageAudienceMesh && this.stageAudienceData.length > 0) {
      for (let i = 0; i < this.stageAudienceData.length; i++) {
        const npc = this.stageAudienceData[i];
        const bob = Math.abs(Math.sin(elapsed * npc.bobSpeed + npc.bobPhase)) * npc.bobAmp;
        const sway = Math.sin(elapsed * 2.1 + npc.bobPhase) * 0.06;

        dummy.position.set(npc.x, bob, npc.z);
        dummy.rotation.set(0, npc.rotY + sway, 0);
        dummy.scale.set(npc.scaleXZ, npc.scaleY, npc.scaleXZ);
        dummy.updateMatrix();
        this.stageAudienceMesh.setMatrixAt(i, dummy.matrix);
      }
      this.stageAudienceMesh.instanceMatrix.needsUpdate = true;

      if (this.stagePhonePosAttr && this.stagePhonesPoints?.visible) {
        const arr = this.stagePhonePosAttr.array as Float32Array;
        for (let p = 0; p < this.stagePhoneOwners.length; p++) {
          const npc = this.stageAudienceData[this.stagePhoneOwners[p]];
          const bob = Math.abs(Math.sin(elapsed * npc.bobSpeed + npc.bobPhase)) * npc.bobAmp;
          arr[p * 3 + 1] =
            1.66 * npc.scaleY + 0.18 + bob + Math.sin(elapsed * 2.6 + p * 0.8) * 0.06;
        }
        this.stagePhonePosAttr.needsUpdate = true;
      }
    }
  }

  public dispose(): void {
    this.humanGeo.dispose();
    this.crowdMat.dispose();
    this.walkerMat.dispose();
    this.kayutanganMat.dispose();
    this.stageAudienceMat.dispose();
    this.npcFlatMat.dispose();
    this.npcWireMat.dispose();
    if (this.phonesPoints) {
      this.phonesPoints.geometry.dispose();
      (this.phonesPoints.material as THREE.Material).dispose();
    }
    if (this.kayutanganPhonesPoints) {
      this.kayutanganPhonesPoints.geometry.dispose();
      (this.kayutanganPhonesPoints.material as THREE.Material).dispose();
    }
    if (this.stagePhonesPoints) {
      this.stagePhonesPoints.geometry.dispose();
      (this.stagePhonesPoints.material as THREE.Material).dispose();
    }
  }
}
