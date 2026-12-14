import type { ViewportRenderer } from "../../../renderer/viewport-renderer.js";
import type { ScenarioRunner } from "../../../runner/scenario-runner.js";
import type { ExamplesDom } from "../dom.js";

export interface PlaybackLoopOptions {
  dom: ExamplesDom;
  viewport: ViewportRenderer;
  getRunner: () => ScenarioRunner | null;
  getSelectedBodyId: () => number | null;
  getFollowBodyId: () => number | null;
  renderAllUi: () => void;
}

export class PlaybackLoop {
  private readonly dom: ExamplesDom;
  private readonly viewport: ViewportRenderer;
  private readonly getRunner: () => ScenarioRunner | null;
  private readonly getSelectedBodyId: () => number | null;
  private readonly getFollowBodyId: () => number | null;
  private readonly renderAllUi: () => void;

  private speedMultiplier = 1;
  private paused = false;
  private pauseOnFail = true;
  private rewindStep: number | null = null;
  private dirty = true;
  private visible = true;
  private rafId = 0;
  private lastRenderUi = 0;
  private elapsed = 0;

  constructor(options: PlaybackLoopOptions) {
    this.dom = options.dom;
    this.viewport = options.viewport;
    this.getRunner = options.getRunner;
    this.getSelectedBodyId = options.getSelectedBodyId;
    this.getFollowBodyId = options.getFollowBodyId;
    this.renderAllUi = options.renderAllUi;
  }

  startLoop(): void {
    let last = performance.now();

    const frame = (now: number): void => {
      const dtFrameMs = Math.max(0.1, now - last);
      const runner = this.getRunner();
      if (this.visible && !this.paused && runner) {
        this.elapsed += Math.min(dtFrameMs / 1000, 0.1) * this.speedMultiplier;
        const dt = runner.getConfig().dt;
        let stepsThisFrame = 0;
        while (this.elapsed >= dt && stepsThisFrame < 8) {
          runner.stepOnce();
          this.elapsed -= dt;
          stepsThisFrame++;
          this.dirty = true;
          if (runner.isPausedOnFailure()) {
            this.elapsed = 0;
            this.setPaused(true);
            this.renderAllUi();
            break;
          }
        }
        if (stepsThisFrame >= 8 && this.elapsed > dt) {
          this.elapsed = 0;
        }
      }
      if (this.visible && this.dirty) {
        const renderMs = this.viewport.render(1.0);
        this.getRunner()?.getTelemetry().recordRenderFrame(renderMs, dtFrameMs);
        this.dirty = false;
        if (now - this.lastRenderUi > 120) {
          this.renderAllUi();
          this.lastRenderUi = now;
        }
      }
      last = now;
      this.rafId = requestAnimationFrame(frame);
    };

    this.rafId = requestAnimationFrame(frame);
  }

  stop(): void {
    if (this.rafId !== 0) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
  }

  setPaused(on: boolean): void {
    if (!on && this.rewindStep !== null) {
      this.exitVisualRewind(false);
    }
    const runner = this.getRunner();
    if (!on && runner?.isPausedOnFailure()) {
      runner.clearPausedOnFailure();
    }
    this.paused = on;
    this.dom.playBtn.textContent = on ? "Play" : "Pause";
    this.dom.playBtn.setAttribute("aria-pressed", String(!on));
    this.dom.statusEl.textContent = on ? "Paused" : "Live";
    this.dom.statusEl.classList.toggle("live", !on);
  }

  togglePaused(): void {
    this.setPaused(!this.paused);
  }

  isPaused(): boolean {
    return this.paused;
  }

  setSpeedMultiplier(val: number): void {
    this.speedMultiplier = Number.isFinite(val) && val > 0 ? val : 1;
  }

  setPauseOnFailure(enabled: boolean): void {
    this.pauseOnFail = enabled;
    this.getRunner()?.setPauseOnFirstFailure(enabled);
    this.renderAllUi();
  }

  getPauseOnFailure(): boolean {
    return this.pauseOnFail;
  }

  stepManual(count: number): void {
    const runner = this.getRunner();
    if (!runner) return;
    if (this.rewindStep !== null) {
      this.exitVisualRewind(false);
    }
    this.setPaused(true);
    if (count === 1) runner.stepOnce();
    else runner.stepMany(count);
    const renderMs = this.viewport.render(1.0);
    runner.getTelemetry().recordRenderFrame(renderMs, 16.67);
    this.renderAllUi();
  }

  stepTo(targetStep: number) {
    const runner = this.getRunner();
    if (!runner) {
      throw new Error("ScenarioRunner not initialized");
    }
    if (this.rewindStep !== null) {
      this.exitVisualRewind(false);
    }
    this.setPaused(true);
    if (runner.getStep() > targetStep) {
      runner.reset();
      this.viewport.setScenario(runner);
    }
    const remaining = targetStep - runner.getStep();
    if (remaining > 0) {
      runner.stepMany(remaining);
    }
    const renderMs = this.viewport.render(1.0);
    runner.getTelemetry().recordRenderFrame(renderMs, 16.67);
    this.renderAllUi();
    return {
      step: runner.getStep(),
      measurements: runner.getLatestMeasurements(),
      invariants: runner.getAllInvariants(),
      bodies: runner.getBodyStates(),
    };
  }

  rewindTo(step: number): boolean {
    const runner = this.getRunner();
    if (!runner) return false;
    const frame = runner.getRewindFrame(step);
    if (!frame) return false;
    this.setPaused(true);
    this.rewindStep = frame.step;
    this.viewport.setRewindFrame(frame);
    this.viewport.render(1.0);
    this.dirty = false;
    this.renderAllUi();
    return true;
  }

  exitVisualRewind(rerender = true): void {
    if (this.rewindStep === null) return;
    this.rewindStep = null;
    this.viewport.setRewindFrame(null);
    if (rerender && this.getRunner()) {
      this.viewport.render(1.0);
      this.dirty = false;
      this.renderAllUi();
    }
  }

  resumeFromRewind(): void {
    const runner = this.getRunner();
    if (!runner || this.rewindStep === null) return;
    const target = this.rewindStep;
    this.rewindStep = null;
    this.viewport.setRewindFrame(null);
    this.setPaused(true);
    runner.replayToStep(target);
    this.viewport.setScenario(runner);
    this.viewport.setSelectedBody(this.getSelectedBodyId());
    this.viewport.setFollowBody(this.getFollowBodyId());
    const renderMs = this.viewport.render(1.0);
    runner.getTelemetry().recordRenderFrame(renderMs, 16.67);
    this.dirty = false;
    this.renderAllUi();
  }

  replayRecordedActions(): void {
    const runner = this.getRunner();
    if (!runner) return;
    const recorded = runner.getUserActions();
    const targetStep = runner.getStep();
    this.exitVisualRewind(false);
    this.setPaused(true);
    runner.replayToStep(targetStep, recorded);
    this.viewport.setScenario(runner);
    this.viewport.setSelectedBody(this.getSelectedBodyId());
    this.viewport.setFollowBody(this.getFollowBodyId());
    const renderMs = this.viewport.render(1.0);
    runner.getTelemetry().recordRenderFrame(renderMs, 16.67);
    this.dirty = false;
    this.renderAllUi();
  }

  getRewindState(): {
    active: boolean;
    rewindStep: number | null;
    range: { minStep: number; maxStep: number; count: number };
  } {
    return {
      active: this.rewindStep !== null,
      rewindStep: this.rewindStep,
      range: this.getRunner()?.getRewindRange() ?? {
        minStep: 0,
        maxStep: 0,
        count: 0,
      },
    };
  }

  getRewindStep(): number | null {
    return this.rewindStep;
  }

  clearRewindState(): void {
    this.rewindStep = null;
  }

  markDirty(): void {
    this.dirty = true;
  }

  clearDirty(): void {
    this.dirty = false;
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
  }

  resetAccumulator(): void {
    this.elapsed = 0;
  }
}
