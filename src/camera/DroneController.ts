import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { OsmRoad, Point2D } from '../world/MapBuilder';
import { extractKayutanganCurve } from '../world/KayutanganDistrict';

export type CameraMode = 'DRONE' | 'ORBIT';

const INTRO_DURATION_SECONDS = 20.0;
const MIN_FLIGHT_ALTITUDE = 12.0;
const MAX_BANK_ROLL_RAD = THREE.MathUtils.degToRad(3.0);
const LOOKAT_DAMP_RATE = 5.5;
const ROLL_DAMP_RATE = 4.2;

function easeInOutCubic(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

/**
 * Cinema S-curve pacing: launches smoothly without stalling at t=0, maintains a steady
 * editorial glide down Kayutangan & Kahuripan, and decelerates gracefully into Hero Hover.
 */
function cinemaEase(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  const smooth = x * x * (3 - 2 * x);
  return 0.55 * x + 0.45 * smooth;
}

/**
 * Extracts the real Jalan Kahuripan centerline (West -> East from northern Kayutangan
 * straight into the western rim of Alun-Alun Tugu) from OSM road geometry.
 */
function extractKahuripanCurve(roads: OsmRoad[]): THREE.CatmullRomCurve3 {
  const orderedIds = [232756455, 185318309, 981660206, 259232745, 125286506];
  const pts: Point2D[] = [];

  for (const id of orderedIds) {
    const seg = roads.find((r) => r.id === id);
    if (!seg || seg.points.length === 0) continue;
    for (const pt of seg.points) {
      const prev = pts[pts.length - 1];
      if (!prev || Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) > 4.0) {
        pts.push(pt);
      }
    }
  }

  if (pts.length >= 6) {
    return new THREE.CatmullRomCurve3(
      pts.map(([x, z]) => new THREE.Vector3(x, 0, z)),
      false,
      'centripetal',
      0.5
    );
  }

  // Exact OSM fallback matching Jalan Kahuripan (North Kayutangan -> West Tugu)
  return new THREE.CatmullRomCurve3(
    [
      new THREE.Vector3(-499.09, 0, -67.22),
      new THREE.Vector3(-436.88, 0, -62.79),
      new THREE.Vector3(-384.09, 0, -56.52),
      new THREE.Vector3(-311.52, 0, -55.61),
      new THREE.Vector3(-260.86, 0, -52.55),
      new THREE.Vector3(-172.49, 0, -33.64),
      new THREE.Vector3(-108.2, 0, -20.87),
      new THREE.Vector3(-60.78, 0, -11.45),
    ],
    false,
    'centripetal',
    0.5
  );
}

/**
 * Resolves the active Kota Malang sector label for the 3-segment sequential intro flight.
 */
export function resolveFlightSector(flightProgress: number): string {
  if (flightProgress < 0.45) return 'KAYUTANGAN HERITAGE STREET';
  if (flightProgress < 0.75) return 'MENUJU BALAI KOTA MALANG';
  return 'ALUN-ALUN TUGU MALANG';
}

/**
 * Cinema-Stabilized 20-Second Malang NYE Drone Flight & Orbit Controller:
 * Strictly anchored to real OSM road centerlines (Kayutangan -> Jl. Kahuripan -> Jl. Tugu):
 *   Segment 1 (t = 0.00 - 0.45): Low-medium street glide straight down Kayutangan Heritage Street (y = 14.5m-16m)
 *   Segment 2 (t = 0.45 - 0.75): Climb (y = 28m-32m) & gentle East turn along Jl. Kahuripan toward Balai Kota & Grand Stage
 *   Segment 3 (t = 0.75 - 1.00): Arc smoothly around Alun-Alun Tugu roundabout & settle at Hero Hover Point (ALT ~22.2m)
 *
 * Stabilization:
 * - Two synchronized 21-knot centripetal CatmullRomCurve3 splines (exact 1:1 position/lookAt pairing)
 * - Exponentially damped gimbal lookAt target (`Vector3.lerp`) for zero jerks or sudden snaps
 * - Subtle cinema banking roll clamped strictly to ±3°
 * - Hard altitude floor `y >= 12m` throughout flight so camera never clips vehicles, lamps, or roofs
 */
export class DroneController {
  public readonly controls: OrbitControls;

  private readonly camera: THREE.PerspectiveCamera;
  private positionCurve!: THREE.CatmullRomCurve3;
  private targetCurve!: THREE.CatmullRomCurve3;

  // Aligned along the Balai Kota (-12.5, 111.5) -> Grand Stage (-8.5, 80.5) -> Monumen Tugu (0, 0) axis
  private readonly heroPosition = new THREE.Vector3(14, 22.2, -92);
  private readonly heroTarget = new THREE.Vector3(0, 14, 0);

  private mode: CameraMode = 'DRONE';
  private flightElapsed = 0;
  private flightProgress = 0;
  private isFlyingIntro = true;
  private hoverElapsed = 0;
  private returnBlend = 1;
  private currentRoll = 0;
  private currentSpeed = 0;

  private readonly returnStartPos = new THREE.Vector3();
  private readonly returnStartTarget = new THREE.Vector3();
  private readonly currentPos = new THREE.Vector3();
  private readonly prevFramePos = new THREE.Vector3();
  private readonly rawTarget = new THREE.Vector3();
  private readonly dampedTarget = new THREE.Vector3();
  private readonly desiredHoverPos = new THREE.Vector3();
  private readonly desiredHoverTarget = new THREE.Vector3();
  private readonly tanPrev = new THREE.Vector3();
  private readonly tanNext = new THREE.Vector3();

  private readonly modeListeners = new Set<(mode: CameraMode) => void>();

  constructor(camera: THREE.PerspectiveCamera, domElement: HTMLElement) {
    this.camera = camera;

    // Build initial street-anchored curves using exact OSM fallback coordinates
    this.buildFlightCurves(extractKayutanganCurve([]), extractKahuripanCurve([]));

    this.controls = new OrbitControls(camera, domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.maxPolarAngle = Math.PI / 2 - 0.05; // Never clip underground
    this.controls.minDistance = 18;
    this.controls.maxDistance = 850;
    this.controls.enabled = false;

    this.replayFlight();
  }

  /**
   * Anchors the drone flight splines directly to the live OSM road centerlines loaded
   * from `malang-tugu.json` (Kayutangan Heritage Street + Jalan Kahuripan) and restarts
   * cleanly from the south Kayutangan entry if the intro hasn't been interrupted.
   */
  public setStreetGeometry(kayutanganCurve: THREE.CatmullRomCurve3, roads: OsmRoad[]): void {
    const kahuripanCurve = extractKahuripanCurve(roads);
    this.buildFlightCurves(kayutanganCurve, kahuripanCurve);
    if (this.mode === 'DRONE' && this.isFlyingIntro) {
      this.replayFlight();
    }
  }

  /**
   * Constructs two synchronized 21-knot (20 equal intervals of 0.05) centripetal
   * CatmullRomCurve3 splines so segment boundaries map cleanly to:
   * - Knots 0..9   -> u = 0.00..0.45: Kayutangan Heritage Street glide
   * - Knots 9..15  -> u = 0.45..0.75: Climb & turn East toward Balai Kota Malang & Grand Stage
   * - Knots 15..20 -> u = 0.75..1.00: Reveal Alun-Alun Tugu & settle at Hero Hover Point
   */
  private buildFlightCurves(
    kayutanganCurve: THREE.CatmullRomCurve3,
    kahuripanCurve: THREE.CatmullRomCurve3
  ): void {
    const posKnots: THREE.Vector3[] = [];
    const tgtKnots: THREE.Vector3[] = [];

    const kayuLen = Math.max(120, kayutanganCurve.getLength());
    const kahLen = Math.max(120, kahuripanCurve.getLength());
    const lookAheadFrac = Math.min(0.38, 120 / kayuLen);

    // -------------------------------------------------------------------------
    // SEGMENT 1 (Knots 0..9 | u = 0.00 to 0.45):
    // Strictly anchored to the real Kayutangan Heritage Street centerline.
    // Smooth corridor altitude (14.5m - 16.0m) lifting gently at the north exit.
    // LookAt stays steadily ~120m ahead down the open street corridor (y = 6m).
    // -------------------------------------------------------------------------
    const seg1Altitudes = [14.5, 14.7, 14.9, 15.1, 15.3, 15.6, 15.8, 16.0, 17.8, 21.2];
    const tmpPt = new THREE.Vector3();

    for (let i = 0; i <= 9; i++) {
      const frac = i / 9;
      const k = 0.02 + frac * 0.94; // 0.02 (south entry) -> 0.96 (north intersection)
      kayutanganCurve.getPointAt(k, tmpPt);
      posKnots.push(new THREE.Vector3(tmpPt.x, seg1Altitudes[i], tmpPt.z));

      const aheadK = k + lookAheadFrac;
      if (aheadK <= 1.0) {
        kayutanganCurve.getPointAt(aheadK, tmpPt);
        tgtKnots.push(new THREE.Vector3(tmpPt.x, 6.0, tmpPt.z));
      } else {
        // Gently lead around the north corner into Jl. Kahuripan without sideways whip
        const overflowMeters = (aheadK - 1.0) * kayuLen;
        const kahU = Math.min(0.32, Math.max(0.02, overflowMeters / kahLen));
        kahuripanCurve.getPointAt(kahU, tmpPt);
        const leadY = 6.5 + (kahU / 0.32) * 3.0;
        tgtKnots.push(new THREE.Vector3(tmpPt.x, leadY, tmpPt.z));
      }
    }

    // -------------------------------------------------------------------------
    // SEGMENT 2 (Knots 10..15 | u = 0.50 to 0.75):
    // Climb smoothly to y = 28m - 32m and bank gently East along Jl. Kahuripan
    // toward Balai Kota Malang & the Grand NYE Concert Stage sky-beams.
    // -------------------------------------------------------------------------
    const seg2Samples: Array<{ kahU: number; alt: number; lookAt: [number, number, number] }> = [
      { kahU: 0.12, alt: 27.6, lookAt: [-280, 10.5, -34] },
      { kahU: 0.29, alt: 30.2, lookAt: [-172, 12.4, 10] },
      { kahU: 0.46, alt: 31.8, lookAt: [-82, 14.0, 52] },
      { kahU: 0.64, alt: 31.2, lookAt: [-28, 15.0, 84] },
      { kahU: 0.81, alt: 29.6, lookAt: [-12, 15.8, 102] }, // Illuminated Balai Kota & Grand Stage
      { kahU: 0.96, alt: 27.8, lookAt: [-8.5, 15.4, 80] }, // Grand Stage LED & sweeping sky-beams
    ];

    for (const s of seg2Samples) {
      kahuripanCurve.getPointAt(s.kahU, tmpPt);
      posKnots.push(new THREE.Vector3(tmpPt.x, s.alt, tmpPt.z));
      tgtKnots.push(new THREE.Vector3(s.lookAt[0], s.lookAt[1], s.lookAt[2]));
    }

    // -------------------------------------------------------------------------
    // SEGMENT 3 (Knots 16..20 | u = 0.80 to 1.00):
    // Smooth arc around the northern perimeter of Jl. Tugu roundabout,
    // settling seamlessly at Hero Hover Point (14, 22.2, -92) framing
    // Monumen Tugu (0, 14, 0) in center with Grand Stage & Balai Kota directly behind.
    // -------------------------------------------------------------------------
    const seg3Waypoints: Array<{ pos: [number, number, number]; lookAt: [number, number, number] }> = [
      { pos: [-54, 26.2, -46], lookAt: [-5.5, 15.0, 52] },
      { pos: [-32, 24.6, -68], lookAt: [-2.8, 14.6, 26] },
      { pos: [-12, 23.4, -82], lookAt: [-1.0, 14.3, 10] },
      { pos: [3, 22.6, -89], lookAt: [-0.2, 14.1, 2.5] },
      {
        pos: [this.heroPosition.x, this.heroPosition.y, this.heroPosition.z],
        lookAt: [this.heroTarget.x, this.heroTarget.y, this.heroTarget.z],
      },
    ];

    for (const wp of seg3Waypoints) {
      posKnots.push(new THREE.Vector3(wp.pos[0], wp.pos[1], wp.pos[2]));
      tgtKnots.push(new THREE.Vector3(wp.lookAt[0], wp.lookAt[1], wp.lookAt[2]));
    }

    this.positionCurve = new THREE.CatmullRomCurve3(posKnots, false, 'centripetal', 0.5);
    this.targetCurve = new THREE.CatmullRomCurve3(tgtKnots, false, 'centripetal', 0.5);
  }

  public getMode(): CameraMode {
    return this.mode;
  }

  public isIntroActive(): boolean {
    return this.mode === 'DRONE' && this.isFlyingIntro;
  }

  public getFlightProgress(): number {
    return this.flightProgress;
  }

  public getAltitude(): number {
    return Math.max(0, this.camera.position.y);
  }

  /**
   * Returns smoothed real-time drone movement speed in meters/second for dynamic audio mixing.
   */
  public getSpeed(): number {
    return this.currentSpeed;
  }

  /**
   * Resolves the active Kota Malang drone sector label from the 3-segment intro sequence
   * or live camera coordinates in Orbit/Hover mode.
   */
  public getCurrentSector(): string {
    if (this.mode === 'DRONE' && this.isFlyingIntro) {
      return resolveFlightSector(this.flightProgress);
    }

    const x = this.camera.position.x;
    const z = this.camera.position.z;

    if (x < -360 && z > -110 && z < 430) {
      return 'KAYUTANGAN HERITAGE STREET';
    }
    if (x >= -360 && x < -70 && z > -130 && z < 150) {
      return 'MENUJU BALAI KOTA MALANG';
    }
    if (x > 160 && z > 325) {
      return 'KAMPUNG WARNA-WARNI JODIPAN';
    }
    if (x > 210 && z > -60 && z <= 325) {
      return 'BUK GLUDUK & STASIUN KOTA BARU';
    }
    return 'ALUN-ALUN TUGU MALANG';
  }

  public onModeChange(listener: (mode: CameraMode) => void): () => void {
    this.modeListeners.add(listener);
    return () => {
      this.modeListeners.delete(listener);
    };
  }

  public setMode(nextMode: CameraMode): void {
    if (this.mode === nextMode) return;
    this.mode = nextMode;

    if (nextMode === 'ORBIT') {
      this.isFlyingIntro = false;
      this.currentRoll = 0;
      this.controls.target.copy(this.dampedTarget);
      this.controls.enabled = true;
      this.controls.update();
    } else {
      this.controls.enabled = false;
      this.isFlyingIntro = false;
      this.returnStartPos.copy(this.camera.position);
      this.returnStartTarget.copy(this.controls.target);
      this.dampedTarget.copy(this.controls.target);
      this.returnBlend = 0;
    }

    for (const cb of this.modeListeners) {
      cb(nextMode);
    }
  }

  public toggleMode(): CameraMode {
    const next: CameraMode = this.mode === 'DRONE' ? 'ORBIT' : 'DRONE';
    this.setMode(next);
    return next;
  }

  /**
   * Restarts the smooth 20-second Kayutangan -> Balai Kota -> Alun-Alun Tugu drone flight.
   */
  public replayFlight(): void {
    const modeChanged = this.mode !== 'DRONE';
    this.mode = 'DRONE';
    this.controls.enabled = false;

    this.flightElapsed = 0;
    this.flightProgress = 0;
    this.hoverElapsed = 0;
    this.isFlyingIntro = true;
    this.returnBlend = 1;
    this.currentRoll = 0;

    this.positionCurve.getPoint(0, this.currentPos);
    this.currentPos.y = Math.max(MIN_FLIGHT_ALTITUDE, this.currentPos.y);
    this.prevFramePos.copy(this.currentPos);
    this.currentSpeed = 0;
    this.targetCurve.getPoint(0, this.rawTarget);
    this.dampedTarget.copy(this.rawTarget);

    this.camera.up.set(0, 1, 0);
    this.camera.position.copy(this.currentPos);
    this.camera.lookAt(this.dampedTarget);
    this.controls.target.copy(this.dampedTarget);

    if (modeChanged) {
      for (const cb of this.modeListeners) {
        cb('DRONE');
      }
    }
  }

  public update(delta: number, _elapsed: number): void {
    const safeDelta = Math.min(0.1, Math.max(0.0001, delta));
    const speedDamp = 1 - Math.exp(-6.0 * safeDelta);

    if (this.mode === 'ORBIT') {
      this.controls.update();
      const moved = this.camera.position.distanceTo(this.prevFramePos);
      this.prevFramePos.copy(this.camera.position);
      this.currentSpeed = THREE.MathUtils.lerp(
        this.currentSpeed,
        Math.min(120, moved / safeDelta),
        speedDamp
      );
      this.currentPos.copy(this.camera.position);
      this.dampedTarget.copy(this.controls.target);
      this.rawTarget.copy(this.controls.target);
      this.currentRoll = 0;
      return;
    }

    const lookDamp = 1 - Math.exp(-LOOKAT_DAMP_RATE * safeDelta);
    const rollDamp = 1 - Math.exp(-ROLL_DAMP_RATE * safeDelta);

    // DRONE MODE: Phase 1 — Smooth 20s Kayutangan -> Balai Kota -> Alun-Alun Tugu Tour
    if (this.isFlyingIntro) {
      this.flightElapsed += safeDelta;
      const rawT = Math.min(1, this.flightElapsed / INTRO_DURATION_SECONDS);
      const u = cinemaEase(rawT);
      this.flightProgress = u;

      // Knot-synchronized evaluation ensures position & lookAt never drift out of phase
      this.positionCurve.getPoint(u, this.currentPos);
      this.currentPos.y = Math.max(MIN_FLIGHT_ALTITUDE, this.currentPos.y);

      this.targetCurve.getPoint(u, this.rawTarget);
      this.dampedTarget.lerp(this.rawTarget, lookDamp);

      // Compute subtle cinema banking roll (strictly clamped to ±3°, zeroed at launch & hover settle)
      const eps = 0.015;
      const uPrev = Math.max(0, u - eps);
      const uNext = Math.min(1, u + eps);
      this.positionCurve.getTangent(uPrev, this.tanPrev);
      this.positionCurve.getTangent(uNext, this.tanNext);
      this.tanPrev.y = 0;
      this.tanNext.y = 0;
      if (this.tanPrev.lengthSq() > 1e-6) this.tanPrev.normalize();
      if (this.tanNext.lengthSq() > 1e-6) this.tanNext.normalize();

      // Signed horizontal curvature (+ right turn, - left turn)
      const turnRate = this.tanPrev.x * this.tanNext.z - this.tanPrev.z * this.tanNext.x;
      const edgeFade = Math.min(1, u / 0.08) * Math.min(1, (1 - u) / 0.14);
      const desiredRoll = THREE.MathUtils.clamp(
        -turnRate * 0.24 * edgeFade,
        -MAX_BANK_ROLL_RAD,
        MAX_BANK_ROLL_RAD
      );
      this.currentRoll = THREE.MathUtils.lerp(this.currentRoll, desiredRoll, rollDamp);

      this.camera.up.set(0, 1, 0);
      this.camera.position.copy(this.currentPos);
      this.camera.lookAt(this.dampedTarget);
      if (Math.abs(this.currentRoll) > 1e-5) {
        this.camera.rotateZ(this.currentRoll);
      }

      const instSpeed = Math.min(120, this.currentPos.distanceTo(this.prevFramePos) / safeDelta);
      this.prevFramePos.copy(this.currentPos);
      this.currentSpeed = THREE.MathUtils.lerp(this.currentSpeed, instSpeed, speedDamp);

      if (rawT >= 1) {
        this.isFlyingIntro = false;
        this.flightProgress = 1;
        this.hoverElapsed = 0;
      }
      return;
    }

    // DRONE MODE: Phase 2 — Settled Hero Hover Point at Alun-Alun Tugu (~22.2m) with micro-drift
    this.hoverElapsed += safeDelta;
    const ramp = Math.min(1, this.hoverElapsed / 2.2);

    const driftX =
      (Math.sin(this.hoverElapsed * 0.52) * 0.85 + Math.cos(this.hoverElapsed * 0.26) * 0.36) *
      ramp;
    const driftY =
      (Math.sin(this.hoverElapsed * 0.78 + 0.7) * 0.38 +
        Math.cos(this.hoverElapsed * 0.34) * 0.18) *
      ramp;
    const driftZ = Math.sin(this.hoverElapsed * 0.39 + 1.4) * 0.3 * ramp;

    this.desiredHoverPos.set(
      this.heroPosition.x + driftX,
      Math.max(MIN_FLIGHT_ALTITUDE, this.heroPosition.y + driftY),
      this.heroPosition.z + driftZ
    );
    this.desiredHoverTarget.set(
      this.heroTarget.x + driftX * 0.18,
      this.heroTarget.y + driftY * 0.24,
      this.heroTarget.z
    );

    if (this.returnBlend < 1) {
      this.returnBlend = Math.min(1, this.returnBlend + safeDelta / 1.5);
      const k = easeInOutCubic(this.returnBlend);
      this.currentPos.lerpVectors(this.returnStartPos, this.desiredHoverPos, k);
      this.currentPos.y = Math.max(MIN_FLIGHT_ALTITUDE, this.currentPos.y);
      this.rawTarget.lerpVectors(this.returnStartTarget, this.desiredHoverTarget, k);
      this.dampedTarget.lerp(this.rawTarget, lookDamp);
    } else {
      this.currentPos.copy(this.desiredHoverPos);
      this.dampedTarget.lerp(this.desiredHoverTarget, lookDamp);
    }

    // Smoothly level out any residual banking roll to 0° during hover
    this.currentRoll = THREE.MathUtils.lerp(this.currentRoll, 0, rollDamp);

    this.camera.up.set(0, 1, 0);
    this.camera.position.copy(this.currentPos);
    this.camera.lookAt(this.dampedTarget);
    if (Math.abs(this.currentRoll) > 1e-5) {
      this.camera.rotateZ(this.currentRoll);
    }

    const hoverSpeed = Math.min(120, this.currentPos.distanceTo(this.prevFramePos) / safeDelta);
    this.prevFramePos.copy(this.currentPos);
    this.currentSpeed = THREE.MathUtils.lerp(this.currentSpeed, hoverSpeed, speedDamp);
  }

  public dispose(): void {
    this.modeListeners.clear();
    this.controls.dispose();
  }
}
