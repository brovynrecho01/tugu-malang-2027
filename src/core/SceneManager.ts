import * as THREE from 'three';

export interface GraphicStageMeta {
  stage: number;
  name: string;
  description: string;
}

export const GRAPHIC_STAGES: readonly GraphicStageMeta[] = [
  { stage: 1, name: 'Wireframe', description: 'Raw OSM & landmark mesh topology' },
  { stage: 2, name: 'Flat Shading', description: 'Solid flat-shaded architectural massing' },
  { stage: 3, name: 'PBR & Windows', description: 'Wet asphalt PBR & emissive city windows' },
  { stage: 4, name: 'Night Lighting', description: 'Deep night blue, sodium lamps & hero uplights' },
  { stage: 5, name: 'Soft Shadows', description: 'PCFSoftShadowMap directional moonlight' },
  { stage: 6, name: 'Night Fog', description: 'Exponential night haze (FogExp2)' },
  { stage: 7, name: 'Sky & Stars', description: 'Night sky dome & procedural starfield' },
  { stage: 8, name: 'Instancing', description: 'Instanced trees, 540 crowd NPCs & live traffic' },
  { stage: 9, name: 'Water Reflections', description: 'Reflective animated Kolam Teratai water' },
  { stage: 10, name: 'Fireworks VFX', description: 'Object-pooled rockets, bursts & flash lights' },
  { stage: 11, name: 'Post-Processing', description: 'Subtle UnrealBloomPass & ACES Filmic output' },
  { stage: 12, name: 'Cinematic Drone & HUD', description: 'Drone flight choreography & Tactical Editorial HUD' },
] as const;

type StageChangeListener = (stage: number, meta: GraphicStageMeta) => void;
type ResizeListener = (width: number, height: number) => void;

declare global {
  interface Window {
    setGraphicStage?: (stage: number) => number;
  }
}

export class SceneManager {
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  public readonly renderer: THREE.WebGLRenderer;

  private currentStage = 12;
  private readonly stageListeners = new Set<StageChangeListener>();
  private readonly resizeListeners = new Set<ResizeListener>();
  private readonly boundHandleResize: () => void;

  constructor(canvas: HTMLCanvasElement) {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0b0e14);

    const width = window.innerWidth;
    const height = window.innerHeight;

    this.camera = new THREE.PerspectiveCamera(48, width / height, 1.0, 3500);
    this.camera.position.set(78, 56, -118);
    this.camera.lookAt(0, 8, 18);

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      logarithmicDepthBuffer: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(width, height);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.boundHandleResize = () => {
      this.resize(window.innerWidth, window.innerHeight);
    };
    window.addEventListener('resize', this.boundHandleResize);

    // Expose global helper for interactive inspection & DevTools testing
    window.setGraphicStage = (stage: number) => this.setGraphicStage(stage);
  }

  public getGraphicStage(): number {
    return this.currentStage;
  }

  public getGraphicStageMeta(stage = this.currentStage): GraphicStageMeta {
    const clamped = Math.min(12, Math.max(1, Math.round(stage)));
    return GRAPHIC_STAGES[clamped - 1];
  }

  /**
   * Toggle progressive visual pipeline stages (1 to 12).
   */
  public setGraphicStage(stage: number): number {
    const clamped = Math.min(12, Math.max(1, Math.round(stage)));
    this.currentStage = clamped;
    const meta = this.getGraphicStageMeta(clamped);

    for (const listener of this.stageListeners) {
      listener(clamped, meta);
    }

    return clamped;
  }

  public onStageChange(listener: StageChangeListener): () => void {
    this.stageListeners.add(listener);
    return () => {
      this.stageListeners.delete(listener);
    };
  }

  public onResize(listener: ResizeListener): () => void {
    this.resizeListeners.add(listener);
    return () => {
      this.resizeListeners.delete(listener);
    };
  }

  public resize(width: number, height: number): void {
    if (width <= 0 || height <= 0) return;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(width, height);

    for (const listener of this.resizeListeners) {
      listener(width, height);
    }
  }

  public render(): void {
    this.renderer.render(this.scene, this.camera);
  }

  public dispose(): void {
    window.removeEventListener('resize', this.boundHandleResize);
    if (window.setGraphicStage) {
      delete window.setGraphicStage;
    }
    this.stageListeners.clear();
    this.resizeListeners.clear();
    this.renderer.dispose();
  }
}
