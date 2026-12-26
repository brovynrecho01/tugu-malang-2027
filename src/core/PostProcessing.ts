import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

/**
 * Post-Processing Pipeline (Graphic Term 11):
 * EffectComposer (HalfFloatType HDR target) -> RenderPass -> UnrealBloomPass -> OutputPass.
 */
export class PostProcessing {
  public readonly composer: EffectComposer;
  public readonly bloomPass: UnrealBloomPass;

  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.Camera;
  private readonly renderTarget: THREE.WebGLRenderTarget;
  private enabled = true;

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera
  ) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;

    const pixelRatio = Math.min(window.devicePixelRatio, 2);
    const rtWidth = Math.max(1, Math.floor(window.innerWidth * pixelRatio));
    const rtHeight = Math.max(1, Math.floor(window.innerHeight * pixelRatio));

    // Explicit HalfFloatType render target for clean HDR bloom without 8-bit banding or NaN artifacts
    this.renderTarget = new THREE.WebGLRenderTarget(rtWidth, rtHeight, {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      stencilBuffer: false,
    });

    this.composer = new EffectComposer(renderer, this.renderTarget);
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(window.innerWidth, window.innerHeight);

    const renderPass = new RenderPass(scene, camera);
    this.composer.addPass(renderPass);

    // Balanced UnrealBloomPass so streetlamps, windows, SPBU, vehicles & fireworks glow cleanly
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(window.innerWidth, window.innerHeight),
      0.56,
      0.4,
      0.8
    );
    this.composer.addPass(this.bloomPass);

    const outputPass = new OutputPass();
    this.composer.addPass(outputPass);
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  /**
   * Toggle post-processing cleanly via Graphic Stage (enabled at Stage 11+).
   */
  public applyGraphicStage(stage: number): void {
    this.enabled = stage >= 11;
  }

  public resize(width: number, height: number): void {
    if (width <= 0 || height <= 0) return;
    const pixelRatio = Math.min(window.devicePixelRatio, 2);
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(width, height);
    this.bloomPass.setSize(width, height);
  }

  public render(): void {
    if (this.enabled) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  public dispose(): void {
    this.bloomPass.dispose();
    this.composer.dispose();
    this.renderTarget.dispose();
  }
}
