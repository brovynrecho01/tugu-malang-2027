import { SceneManager } from './core/SceneManager';
import { PostProcessing } from './core/PostProcessing';
import { TimeEngine } from './core/TimeEngine';
import { AudioEngine } from './core/AudioEngine';
import { MapBuilder } from './world/MapBuilder';
import { Landmarks } from './world/Landmarks';
import { BrantasRiver } from './world/BrantasRiver';
import { Mountains } from './world/Mountains';
import { KayutanganDistrict } from './world/KayutanganDistrict';
import { NewYearStage } from './world/NewYearStage';
import { LightingSky } from './world/LightingSky';
import { FoliageSystem } from './world/FoliageSystem';
import { CrowdSystem } from './entities/CrowdSystem';
import { TrafficSystem } from './entities/TrafficSystem';
import { TrainSystem } from './entities/TrainSystem';
import { FireworksSystem } from './vfx/FireworksSystem';
import { DroneController } from './camera/DroneController';
import { HudController } from './ui/HudController';

export async function launchLiveExperience(
  canvas: HTMLCanvasElement,
  hudRoot: HTMLElement,
  debugMode: boolean
): Promise<void> {
  const sceneManager = new SceneManager(canvas);
  const postProcessing = new PostProcessing(
    sceneManager.renderer,
    sceneManager.scene,
    sceneManager.camera
  );
  const timeEngine = new TimeEngine();
  const audioEngine = new AudioEngine();
  audioEngine.setCamera(sceneManager.camera);
  const drone = new DroneController(sceneManager.camera, canvas);

  const lightingSky = new LightingSky();
  const mapBuilder = new MapBuilder();
  const landmarks = new Landmarks();
  const brantas = new BrantasRiver();
  const mountains = new Mountains();
  const kayutangan = new KayutanganDistrict();
  const newYearStage = new NewYearStage();
  const foliage = new FoliageSystem();
  const crowd = new CrowdSystem();
  const traffic = new TrafficSystem();
  const train = new TrainSystem();
  const fireworks = new FireworksSystem();

  sceneManager.onResize((width, height) => {
    postProcessing.resize(width, height);
  });

  // Tugu-focused 3-zone spatialized ElevenLabs fireworks burst SFX
  fireworks.onExplosion((pos, zone, intensity) => {
    audioEngine.playFireworkExplosion(pos, zone, intensity);
  });

  timeEngine.onMidnightReached(() => {
    fireworks.startCelebration();
  });

  // Gracefully stop spawning new rockets at 00:20:00 WIB while letting active particles fade out
  timeEngine.onFireworksEnd(() => {
    fireworks.stopCelebration();
  });

  timeEngine.onReset(() => {
    fireworks.stopCelebration();
  });

  const stepStage = (delta: number): void => {
    const current = sceneManager.getGraphicStage();
    const next = ((current - 1 + delta + 12) % 12) + 1;
    sceneManager.setGraphicStage(next);
  };

  const toggleAudio = (): void => {
    const isMuted = audioEngine.toggleMute();
    hud.setAudioMuted(isMuted);
  };

  const hud = new HudController(
    hudRoot,
    {
      onTogglePreview: () => {
        if (timeEngine.getMode() === 'preview') {
          timeEngine.resetToLive();
        } else {
          if (sceneManager.getGraphicStage() < 10) {
            sceneManager.setGraphicStage(12);
          }
          timeEngine.triggerPreviewMode();
        }
      },
      onTestFireworks: () => {
        if (sceneManager.getGraphicStage() < 10) {
          sceneManager.setGraphicStage(12);
        }
        fireworks.launchCelebratoryBurst();
      },
      onToggleCamera: () => {
        drone.toggleMode();
      },
      onToggleAudio: () => {
        toggleAudio();
      },
      onReplayFlight: () => {
        drone.replayFlight();
      },
      onCycleStage: (step) => {
        stepStage(step);
      },
    },
    debugMode
  );

  drone.onModeChange((mode) => {
    hud.setCameraMode(mode);
  });

  // Global 12-stage visual pipeline applied uniformly across EVERY scene system without exception
  sceneManager.onStageChange((stage, meta) => {
    mapBuilder.applyGraphicStage(stage);
    landmarks.applyGraphicStage(stage);
    brantas.applyGraphicStage(stage);
    mountains.applyGraphicStage(stage);
    kayutangan.applyGraphicStage(stage);
    newYearStage.applyGraphicStage(stage);
    lightingSky.applyGraphicStage(stage, sceneManager.scene, sceneManager.renderer);
    foliage.applyGraphicStage(stage);
    crowd.applyGraphicStage(stage);
    traffic.applyGraphicStage(stage);
    train.applyGraphicStage(stage);
    fireworks.applyGraphicStage(stage);
    postProcessing.applyGraphicStage(stage);
    hud.setStage(stage, meta);
  });

  window.addEventListener('keydown', (event) => {
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) {
      return;
    }
    if (event.key === '[') {
      stepStage(-1);
    } else if (event.key === ']') {
      stepStage(1);
    } else if (event.key >= '1' && event.key <= '9') {
      sceneManager.setGraphicStage(Number(event.key));
    } else if (event.key === '0') {
      sceneManager.setGraphicStage(10);
    } else if (event.key === '-') {
      sceneManager.setGraphicStage(11);
    } else if (event.key === '=') {
      sceneManager.setGraphicStage(12);
    } else if (event.key.toLowerCase() === 'c') {
      drone.toggleMode();
    } else if (event.key.toLowerCase() === 'r') {
      drone.replayFlight();
    } else if (event.key.toLowerCase() === 'm') {
      toggleAudio();
    } else if (event.code === 'Space') {
      event.preventDefault();
      if (sceneManager.getGraphicStage() < 10) {
        sceneManager.setGraphicStage(12);
      }
      fireworks.launchCelebratoryBurst();
    }
  });

  landmarks.build();
  brantas.build();
  mountains.build();
  newYearStage.build();
  crowd.init();
  crowd.initStageAudience();
  train.init();

  sceneManager.scene.add(
    lightingSky.group,
    mountains.group,
    mapBuilder.group,
    landmarks.group,
    brantas.group,
    kayutangan.group,
    newYearStage.group,
    foliage.group,
    crowd.group,
    traffic.group,
    train.group,
    fireworks.group
  );

  try {
    const mapData = await mapBuilder.load('/data/malang-tugu.json');
    const kayutanganCurve = kayutangan.init(mapData.roads);
    drone.setStreetGeometry(kayutanganCurve, mapData.roads);
    lightingSky.initStreetlamps(mapData.roads);
    foliage.populate(mapData.parks, mapData.roads, mapData.buildings, brantas.riverCurve);
    crowd.initKayutanganCrowd(kayutanganCurve);
    traffic.init(mapData.roads);
    traffic.initTrafficJams(mapData.roads, kayutanganCurve);
  } catch (err) {
    console.error('Failed to initialize OSM map data:', err);
    const fallbackCurve = kayutangan.init([]);
    drone.setStreetGeometry(fallbackCurve, []);
    lightingSky.initStreetlamps([]);
    foliage.populate([], [], [], brantas.riverCurve);
    crowd.initKayutanganCrowd(fallbackCurve);
    traffic.init([]);
    traffic.initTrafficJams([], fallbackCurve);
  }

  hud.setCameraMode(drone.getMode());
  hud.setAudioMuted(audioEngine.isMuted());
  sceneManager.setGraphicStage(12);

  const tuguReflectiveMeshes = landmarks.getReflectiveMeshes();
  const brantasReflectiveMeshes = brantas.getWaterMeshes();
  const allReflectiveMeshes = [...tuguReflectiveMeshes, ...brantasReflectiveMeshes];

  let frameIndex = 0;

  const animate = (timestamp: number): void => {
    requestAnimationFrame(animate);

    const time = timeEngine.tick(timestamp);
    mapBuilder.update(time.delta);
    landmarks.update(time.delta, time.elapsed);
    brantas.update(time.delta, time.elapsed);
    newYearStage.update(time.delta, time.elapsed, time);
    lightingSky.update(time.elapsed);
    foliage.update(time.delta, time.elapsed);
    crowd.update(time.delta, time.elapsed);
    traffic.update(time.delta, time.elapsed);
    train.update(time.delta);
    fireworks.update(time.delta, time.elapsed);
    drone.update(time.delta, time.elapsed);

    // Update dynamic spatial ElevenLabs + procedural street SFX mix
    audioEngine.update(
      sceneManager.camera.position,
      drone.getSpeed(),
      drone.isIntroActive(),
      time.delta
    );

    // Real-time half-res Planar Reflection pass (active Stage 9+)
    if (sceneManager.getGraphicStage() >= 9) {
      const camPos = sceneManager.camera.position;
      const nearBrantas = Math.hypot(camPos.x - 256, camPos.z - 504) < Math.hypot(camPos.x, camPos.z);

      if (nearBrantas) {
        brantas.reflector.renderReflection(
          sceneManager.renderer,
          sceneManager.scene,
          sceneManager.camera,
          allReflectiveMeshes
        );
        if (frameIndex % 3 === 0) {
          landmarks.tuguReflector.renderReflection(
            sceneManager.renderer,
            sceneManager.scene,
            sceneManager.camera,
            allReflectiveMeshes
          );
        }
      } else {
        landmarks.tuguReflector.renderReflection(
          sceneManager.renderer,
          sceneManager.scene,
          sceneManager.camera,
          allReflectiveMeshes
        );
        if (frameIndex % 3 === 0) {
          brantas.reflector.renderReflection(
            sceneManager.renderer,
            sceneManager.scene,
            sceneManager.camera,
            allReflectiveMeshes
          );
        }
      }
    }

    frameIndex++;
    postProcessing.render();

    hud.update(time, {
      altitudeMeters: drone.getAltitude(),
      cameraMode: drone.getMode(),
      isFlyingIntro: drone.isIntroActive(),
      flightProgress: drone.getFlightProgress(),
      sector: drone.getCurrentSector(),
    });
  };

  requestAnimationFrame(animate);
}
