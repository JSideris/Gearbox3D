import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import type { Gearbox3D } from "../../../../typescript/src/engine.js";
import type { World } from "../../../../typescript/src/world.js";
import {
  PLAYGROUND_PRESETS,
  getPlaygroundPreset,
  resolvePlaygroundParams,
} from "../../docs/playground-presets.js";
import type {
  PlaygroundParamValue,
  PlaygroundPreset,
  PlaygroundQueryOverlay,
} from "../../docs/types.js";
import type {
  QueryVisuals,
  TrackedResourceCounts,
} from "../../renderer/types.js";
import { ViewportRenderer } from "../../renderer/viewport-renderer.js";
import { loadBrowserEngine } from "../../runner/engine-loader.js";
import type { ScenarioRunner } from "../../runner/scenario-runner.js";
import type { VisualHint } from "../../scenarios/types.js";

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function queryOverlayToVisuals(
  overlay: PlaygroundQueryOverlay | undefined,
): QueryVisuals | null {
  if (!overlay) return null;
  const segments: Array<[[number, number, number], [number, number, number]]> = [];
  const points: Array<[number, number, number]> = [];
  if (overlay.ray) {
    segments.push([overlay.ray.origin, overlay.ray.hitPoint ?? overlay.ray.end]);
    if (overlay.ray.hitPoint) {
      points.push(overlay.ray.hitPoint);
    }
  }
  if (overlay.radiusProbe) {
    const [cx, cy, cz] = overlay.radiusProbe.center;
    const r = overlay.radiusProbe.radius;
    const steps = 24;
    for (let i = 0; i < steps; i++) {
      const a0 = (i * 2 * Math.PI) / steps;
      const a1 = ((i + 1) * 2 * Math.PI) / steps;
      segments.push([
        [cx + r * Math.cos(a0), cy, cz + r * Math.sin(a0)],
        [cx + r * Math.cos(a1), cy, cz + r * Math.sin(a1)],
      ]);
      segments.push([
        [cx + r * Math.cos(a0), cy + r * Math.sin(a0), cz],
        [cx + r * Math.cos(a1), cy + r * Math.sin(a1), cz],
      ]);
    }
  }
  return { segments, points };
}

/**
 * Minimal duck-typed adapter exposing the exact read-only ScenarioRunner surface
 * consumed by ViewportRenderer without polluting SCENARIO_REGISTRY.
 */
class PlaygroundViewportAdapter {
  private readonly preset: PlaygroundPreset;
  private world: World | null = null;
  private visualHints = new Map<number, VisualHint>();
  private sceneRevision = 0;
  private queryVisuals: QueryVisuals | null = null;

  constructor(preset: PlaygroundPreset) {
    this.preset = preset;
  }

  setWorld(world: World | null, hints: Map<number, VisualHint>): void {
    this.world = world;
    this.visualHints = hints;
    this.sceneRevision++;
  }

  setQueryVisuals(qv: QueryVisuals | null): void {
    this.queryVisuals = qv;
  }

  getScenario() {
    return { camera: this.preset.camera };
  }

  getWorld(): World | null {
    return this.world;
  }

  getVisualHints(): ReadonlyMap<number, VisualHint> {
    return this.visualHints;
  }

  getSceneRevision(): number {
    return this.sceneRevision;
  }

  getDiagnosticsEnabled(): boolean {
    return false;
  }

  getDiagnosticsSnapshot(): null {
    return null;
  }

  getActiveDragLine(): null {
    return null;
  }

  getQueryVisuals(): QueryVisuals | null {
    return this.queryVisuals;
  }
}

export interface PlaygroundControllerOptions {
  container: HTMLElement;
  onSelectPreset: (presetId: string) => void;
  onOpenGuide: (slug: string) => void;
}

export class DocsPlaygroundView {
  private readonly container: HTMLElement;
  private readonly onSelectPreset: (presetId: string) => void;
  private readonly onOpenGuide: (slug: string) => void;

  private engine: Gearbox3D | null = null;
  private world: World | null = null;
  private renderer: ViewportRenderer | null = null;
  private adapter: PlaygroundViewportAdapter | null = null;
  private activePreset: PlaygroundPreset | null = null;
  private params: Record<string, PlaygroundParamValue> = {};
  private meta = new Map<string, unknown>();
  private codeFormat: "npm" | "standalone" = "npm";
  private stepCount = 0;
  private lastReadouts: Record<string, number> = {};
  private playing = true;
  private rafId: number | null = null;
  private lastFrameMs = 0;
  private accumulator = 0;
  private disposed = false;

  private cleanupFns: Array<() => void> = [];
  private readoutsEl: HTMLElement | null = null;
  private codeEl: HTMLElement | null = null;
  private playBtn: HTMLButtonElement | null = null;
  private statusEl: HTMLElement | null = null;

  constructor(options: PlaygroundControllerOptions) {
    this.container = options.container;
    this.onSelectPreset = options.onSelectPreset;
    this.onOpenGuide = options.onOpenGuide;
  }

  getPresetId(): string | null {
    return this.activePreset?.id ?? null;
  }

  getStep(): number {
    return this.stepCount;
  }

  getCode(): string {
    if (!this.activePreset) return "";
    return this.activePreset.generateCode(this.params, this.codeFormat);
  }

  getResourceCounts(): TrackedResourceCounts {
    const base: TrackedResourceCounts = this.renderer
      ? this.renderer.getTrackedResourceCounts()
      : { geometries: 0, materials: 0, textures: 0, listeners: 0, observers: 0 };
    return {
      ...base,
      listeners: base.listeners + this.cleanupFns.length,
    };
  }

  private addTrackedListener(
    target: EventTarget,
    event: string,
    handler: EventListenerOrEventListenerObject,
  ): void {
    target.addEventListener(event, handler);
    this.cleanupFns.push(() => target.removeEventListener(event, handler));
  }

  private clearListeners(): void {
    for (const fn of this.cleanupFns) {
      fn();
    }
    this.cleanupFns = [];
  }

  private stopLoop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private destroyWorld(): void {
    if (this.world) {
      try {
        this.world.destroy();
      } catch {
        // ignore if already destroyed
      }
      this.world = null;
    }
  }

  private destroyRenderer(): void {
    if (this.renderer) {
      this.renderer.dispose();
      this.renderer = null;
    }
  }

  async mount(presetId: string): Promise<void> {
    this.disposed = false;
    this.stopLoop();
    this.clearListeners();
    this.destroyRenderer();
    this.destroyWorld();

    const preset = getPlaygroundPreset(presetId) ?? PLAYGROUND_PRESETS[0];
    this.activePreset = preset;
    this.params = resolvePlaygroundParams(preset);
    this.stepCount = 0;
    this.playing = true;
    this.accumulator = 0;

    this.renderShell(preset);

    if (!this.engine) {
      const loaded = await loadBrowserEngine({ mode: "st" });
      if (this.disposed) return;
      this.engine = loaded.engine;
    }

    const canvas = this.container.querySelector<HTMLCanvasElement>(
      "#docs-pg-canvas",
    );
    if (!canvas) return;

    this.adapter = new PlaygroundViewportAdapter(preset);
    this.renderer = new ViewportRenderer({
      THREE: THREE as unknown as ConstructorParameters<
        typeof ViewportRenderer
      >[0]["THREE"],
      canvas,
      RoundedBoxGeometry,
      RoomEnvironment,
      mode: "interactive",
      overlays: {
        showWater: Boolean(preset.showWater),
        showJoints: Boolean(preset.showJoints),
        queryHits: true,
        grid: true,
      },
      enablePointerControls: true,
    });

    this.rebuildSimulation();
    this.startLoop();
  }

  private renderShell(preset: PlaygroundPreset): void {
    const presetButtons = PLAYGROUND_PRESETS.map(
      (p) =>
        `<button type="button" class="docs-pg-preset-btn" data-pg-preset="${escapeHtml(p.id)}" aria-pressed="${p.id === preset.id}">${escapeHtml(p.title)}</button>`,
    ).join("");

    const controlsHtml = preset.params
      .map((spec) => {
        const val = this.params[spec.key];
        if (spec.type === "boolean") {
          return `
            <label class="docs-pg-field docs-pg-field-check">
              <input type="checkbox" data-pg-param="${escapeHtml(spec.key)}" ${val ? "checked" : ""} />
              <span>${escapeHtml(spec.label)}</span>
            </label>
          `;
        }
        const unit = spec.unit ? ` ${escapeHtml(spec.unit)}` : "";
        return `
          <label class="docs-pg-field">
            <span class="docs-pg-field-head">
              <span>${escapeHtml(spec.label)}</span>
              <code data-pg-val="${escapeHtml(spec.key)}">${escapeHtml(String(val))}${unit}</code>
            </span>
            <input
              type="range"
              data-pg-param="${escapeHtml(spec.key)}"
              min="${spec.min ?? 0}"
              max="${spec.max ?? 10}"
              step="${spec.step ?? 0.1}"
              value="${escapeHtml(String(val))}"
            />
          </label>
        `;
      })
      .join("");

    this.container.innerHTML = `
      <div class="docs-pg-wrap">
        <div class="docs-pg-header">
          <div>
            <div class="label">Interactive Playground</div>
            <h1>${escapeHtml(preset.title)}</h1>
            <p class="docs-lead">${escapeHtml(preset.summary)}</p>
          </div>
          <div class="docs-action-strip">
            <a class="btn primary" href="${escapeHtml(preset.linkedExampleHref)}">Open Full Example →</a>
            <button type="button" class="btn" id="docs-pg-guide-btn">Read Guide</button>
          </div>
        </div>

        <div class="docs-pg-presets" role="group" aria-label="Playground presets">
          ${presetButtons}
        </div>

        <div class="docs-pg-grid">
          <div class="docs-pg-left">
            <div class="docs-playground-stage">
              <div class="docs-pg-status" id="docs-pg-status">Loading WASM…</div>
              <canvas id="docs-pg-canvas" aria-label="Gearbox3D Docs Playground 3D viewport"></canvas>
            </div>
            <div class="docs-pg-toolbar">
              <button type="button" class="docs-btn" id="docs-pg-play">Pause</button>
              <button type="button" class="docs-btn" id="docs-pg-step">Step +1</button>
              <button type="button" class="docs-btn" id="docs-pg-step10">Step +10</button>
              <button type="button" class="docs-btn" id="docs-pg-reset">Reset</button>
            </div>
            <div class="docs-pg-readouts" id="docs-pg-readouts" aria-live="polite"></div>
          </div>

          <div class="docs-pg-right">
            <section class="docs-pg-panel">
              <h3>Parameters</h3>
              <div class="docs-pg-controls">${controlsHtml}</div>
            </section>

            <section class="docs-pg-panel">
              <div class="docs-pg-code-head">
                <h3>Generated Code</h3>
                <div class="docs-pg-format-tabs">
                  <button type="button" class="docs-btn" id="docs-pg-fmt-npm" aria-pressed="${this.codeFormat === "npm"}">npm TypeScript</button>
                  <button type="button" class="docs-btn" id="docs-pg-fmt-html" aria-pressed="${this.codeFormat === "standalone"}">Standalone HTML</button>
                  <button type="button" class="docs-btn" id="docs-pg-copy">Copy</button>
                </div>
              </div>
              <pre class="docs-pg-code"><code id="docs-pg-code"></code></pre>
            </section>
          </div>
        </div>
      </div>
    `;

    this.readoutsEl = this.container.querySelector("#docs-pg-readouts");
    this.codeEl = this.container.querySelector("#docs-pg-code");
    this.playBtn = this.container.querySelector("#docs-pg-play");
    this.statusEl = this.container.querySelector("#docs-pg-status");

    const guideBtn = this.container.querySelector("#docs-pg-guide-btn");
    if (guideBtn) {
      this.addTrackedListener(guideBtn, "click", () => {
        this.onOpenGuide(preset.linkedGuideSlug);
      });
    }

    for (const btn of this.container.querySelectorAll<HTMLButtonElement>(
      "[data-pg-preset]",
    )) {
      this.addTrackedListener(btn, "click", () => {
        const pid = btn.dataset.pgPreset;
        if (pid && pid !== this.activePreset?.id) {
          this.onSelectPreset(pid);
        }
      });
    }

    for (const input of this.container.querySelectorAll<HTMLInputElement>(
      "[data-pg-param]",
    )) {
      const key = input.dataset.pgParam!;
      const evt = input.type === "checkbox" ? "change" : "input";
      this.addTrackedListener(input, evt, () => {
        const val =
          input.type === "checkbox" ? input.checked : Number(input.value);
        this.setParam(key, val);
      });
    }

    const playBtn = this.playBtn;
    if (playBtn) {
      this.addTrackedListener(playBtn, "click", () => {
        this.playing = !this.playing;
        playBtn.textContent = this.playing ? "Pause" : "Play";
      });
    }

    const step1 = this.container.querySelector("#docs-pg-step");
    if (step1) {
      this.addTrackedListener(step1, "click", () => {
        this.playing = false;
        if (this.playBtn) this.playBtn.textContent = "Play";
        this.stepMany(1);
      });
    }

    const step10 = this.container.querySelector("#docs-pg-step10");
    if (step10) {
      this.addTrackedListener(step10, "click", () => {
        this.playing = false;
        if (this.playBtn) this.playBtn.textContent = "Play";
        this.stepMany(10);
      });
    }

    const resetBtn = this.container.querySelector("#docs-pg-reset");
    if (resetBtn) {
      this.addTrackedListener(resetBtn, "click", () => {
        this.rebuildSimulation();
      });
    }

    const fmtNpm = this.container.querySelector("#docs-pg-fmt-npm");
    const fmtHtml = this.container.querySelector("#docs-pg-fmt-html");
    if (fmtNpm && fmtHtml) {
      this.addTrackedListener(fmtNpm, "click", () => {
        this.codeFormat = "npm";
        fmtNpm.setAttribute("aria-pressed", "true");
        fmtHtml.setAttribute("aria-pressed", "false");
        this.updateCodeDisplay();
      });
      this.addTrackedListener(fmtHtml, "click", () => {
        this.codeFormat = "standalone";
        fmtNpm.setAttribute("aria-pressed", "false");
        fmtHtml.setAttribute("aria-pressed", "true");
        this.updateCodeDisplay();
      });
    }

    const copyBtn = this.container.querySelector<HTMLButtonElement>("#docs-pg-copy");
    if (copyBtn) {
      this.addTrackedListener(copyBtn, "click", () => {
        const text = this.getCode();
        navigator.clipboard?.writeText(text).catch(() => {});
        const orig = copyBtn.textContent;
        copyBtn.textContent = "Copied";
        setTimeout(() => {
          if (!this.disposed) copyBtn.textContent = orig;
        }, 1200);
      });
    }

    this.updateCodeDisplay();
  }

  setParam(key: string, value: PlaygroundParamValue): void {
    if (!this.activePreset) return;
    this.params = resolvePlaygroundParams(this.activePreset, {
      ...this.params,
      [key]: value,
    });
    const spec = this.activePreset.params.find((p) => p.key === key);
    const valEl = this.container.querySelector(`[data-pg-val="${key}"]`);
    if (valEl && spec) {
      valEl.textContent = `${this.params[key]}${spec.unit ? ` ${spec.unit}` : ""}`;
    }
    const input = this.container.querySelector<HTMLInputElement>(
      `[data-pg-param="${key}"]`,
    );
    if (input) {
      if (input.type === "checkbox") {
        input.checked = Boolean(this.params[key]);
      } else {
        input.value = String(this.params[key]);
      }
    }
    this.updateCodeDisplay();
    this.rebuildSimulation();
  }

  private updateCodeDisplay(): void {
    if (this.codeEl) {
      this.codeEl.textContent = this.getCode();
    }
  }

  private rebuildSimulation(): void {
    if (!this.engine || !this.activePreset || !this.adapter || !this.renderer) {
      return;
    }
    this.destroyWorld();
    const world = this.engine.createWorld();
    this.world = world;
    this.meta.clear();
    this.stepCount = 0;
    this.accumulator = 0;

    const hints = new Map<number, VisualHint>();
    this.activePreset.setup(
      world,
      this.params,
      (hint) => {
        hints.set(hint.bodyId, hint);
      },
      this.meta,
    );
    this.adapter.setWorld(world, hints);

    const m = this.activePreset.measure(world, this.params, 0, this.meta);
    this.lastReadouts = m.readouts;
    this.adapter.setQueryVisuals(queryOverlayToVisuals(m.queryOverlay));

    this.renderer.setScenario(this.adapter as unknown as ScenarioRunner);
    this.renderer.render(1.0);

    if (this.statusEl) {
      this.statusEl.textContent = `ST WASM · ${world.getBodyCount()} bodies`;
    }
    this.renderReadouts();
  }

  stepMany(steps: number): {
    step: number;
    readouts: Record<string, number>;
    code: string;
  } {
    if (!this.world || !this.activePreset || !this.adapter) {
      return {
        step: this.stepCount,
        readouts: { ...this.lastReadouts },
        code: this.getCode(),
      };
    }
    const n = Math.max(0, Math.trunc(steps));
    for (let i = 0; i < n; i++) {
      this.world.step();
      this.stepCount++;
    }
    const m = this.activePreset.measure(
      this.world,
      this.params,
      this.stepCount,
      this.meta,
    );
    this.lastReadouts = m.readouts;
    this.adapter.setQueryVisuals(queryOverlayToVisuals(m.queryOverlay));
    this.renderer?.render(1.0);
    this.renderReadouts();
    return {
      step: this.stepCount,
      readouts: { ...this.lastReadouts },
      code: this.getCode(),
    };
  }

  private renderReadouts(): void {
    if (!this.readoutsEl) return;
    this.readoutsEl.innerHTML = Object.entries(this.lastReadouts)
      .map(
        ([k, v]) =>
          `<div class="docs-pg-readout"><span>${escapeHtml(k)}</span><code>${Number.isFinite(v) ? (Math.abs(v) >= 100 || Number.isInteger(v) ? String(v) : v.toFixed(3)) : "NaN"}</code></div>`,
      )
      .join("");
  }

  private startLoop(): void {
    this.lastFrameMs = performance.now();
    const tick = (now: number) => {
      if (this.disposed) return;
      this.rafId = requestAnimationFrame(tick);
      const dtFrame = Math.min(0.05, Math.max(0, (now - this.lastFrameMs) / 1000));
      this.lastFrameMs = now;
      if (this.playing && this.world && this.activePreset && this.adapter) {
        const FIXED_DT = 1 / 60;
        this.accumulator += dtFrame;
        let stepped = false;
        while (this.accumulator >= FIXED_DT) {
          this.world.step();
          this.stepCount++;
          this.accumulator -= FIXED_DT;
          stepped = true;
        }
        if (stepped) {
          const m = this.activePreset.measure(
            this.world,
            this.params,
            this.stepCount,
            this.meta,
          );
          this.lastReadouts = m.readouts;
          this.adapter.setQueryVisuals(queryOverlayToVisuals(m.queryOverlay));
          this.renderReadouts();
        }
        this.renderer?.render(this.accumulator / FIXED_DT);
      } else {
        this.renderer?.render(1.0);
      }
    };
    this.rafId = requestAnimationFrame(tick);
  }

  dispose(): void {
    this.disposed = true;
    this.stopLoop();
    this.clearListeners();
    this.destroyRenderer();
    this.destroyWorld();
    this.adapter = null;
    this.activePreset = null;
  }
}
