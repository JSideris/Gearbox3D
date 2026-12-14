import type { ScenarioRunner } from "../runner/scenario-runner.js";
import type {
  ParameterValue,
  ScenarioDefinition,
} from "../scenarios/types.js";

export interface WorldControlsOptions {
  container: HTMLElement;
  getRunner: () => ScenarioRunner | null;
  onScenarioParamChange: (key: string, value: ParameterValue) => void;
  onActionMutated: (opts?: { resumeIfPaused?: boolean; flush?: boolean }) => void;
}

export class WorldControlsPanel {
  private readonly container: HTMLElement;
  private readonly getRunner: () => ScenarioRunner | null;
  private readonly onScenarioParamChange: (
    key: string,
    value: ParameterValue,
  ) => void;
  private readonly onActionMutated: (opts?: {
    resumeIfPaused?: boolean;
    flush?: boolean;
  }) => void;

  constructor(options: WorldControlsOptions) {
    this.container = options.container;
    this.getRunner = options.getRunner;
    this.onScenarioParamChange = options.onScenarioParamChange;
    this.onActionMutated = options.onActionMutated;
  }

  render(
    scenario: ScenarioDefinition,
    resolvedParams: Record<string, ParameterValue>,
  ): void {
    const runner = this.getRunner();
    const env = runner?.getEnvironmentState() ?? {
      gravity: [0, -9.81, 0],
      hasKrb: true,
      velocityIterations: 10,
      positionIterations: 4,
      water: null,
      air: { density: 0, velocity: [0, 0, 0] },
    };

    const paramsHtml =
      scenario.parameters.length === 0
        ? '<p class="insp-empty">No configurable parameters for this scenario.</p>'
        : scenario.parameters
            .map((spec) => {
              const val = resolvedParams[spec.key] ?? spec.default;
              const unitStr = spec.unit ? ` (${spec.unit})` : "";
              if (spec.type === "boolean") {
                return `
                  <label class="insp-check param-row">
                    <input type="checkbox" data-sc-param="${spec.key}"${val ? " checked" : ""} />
                    <span>${spec.label}${unitStr}</span>
                  </label>`;
              }
              if (spec.type === "enum") {
                const opts = (spec.options ?? [])
                  .map(
                    (o) =>
                      `<option value="${o.value}"${String(val) === o.value ? " selected" : ""}>${o.label}</option>`,
                  )
                  .join("");
                return `
                  <label class="field param-row">
                    <span>${spec.label}${unitStr}</span>
                    <select data-sc-param="${spec.key}">${opts}</select>
                  </label>`;
              }
              return `
                <label class="field param-row">
                  <span>${spec.label}${unitStr}</span>
                  <input type="number" data-sc-param="${spec.key}"
                    value="${val}"
                    ${spec.min !== undefined ? `min="${spec.min}"` : ""}
                    ${spec.max !== undefined ? `max="${spec.max}"` : ""}
                    ${spec.step !== undefined ? `step="${spec.step}"` : 'step="any"'} />
                </label>`;
            })
            .join("");

    const waterEnabled = env.water !== null;
    const waterY = env.water?.surfacePoint.y ?? 2.4;
    const waterDensity = env.water?.density ?? 1000;
    const waterDrag = env.water?.drag ?? true;
    const waterFlowX = env.water?.velocity?.x ?? 0;
    const waterFlowZ = env.water?.velocity?.z ?? 0;

    this.container.innerHTML = `
      <div class="insp-block">
        <h4>Scenario Parameters (resets scene)</h4>
        <div class="param-list">${paramsHtml}</div>
      </div>

      <div class="insp-block">
        <h4>Live World Controls (recorded actions)</h4>
        <div class="insp-subcard">
          <div class="insp-subhead"><span>Gravity (m/s²)</span></div>
          <div class="insp-edit-grid cols-3">
            <label><span>X</span><input type="number" step="0.5" id="ex-grav-x" value="${env.gravity[0]}" /></label>
            <label><span>Y</span><input type="number" step="0.5" id="ex-grav-y" value="${env.gravity[1]}" /></label>
            <label><span>Z</span><input type="number" step="0.5" id="ex-grav-z" value="${env.gravity[2]}" /></label>
          </div>
          <button type="button" class="pill-btn btn-xs" id="ex-apply-gravity">Apply Gravity</button>
        </div>

        <div class="insp-subcard">
          <div class="insp-subhead"><span>Solver &amp; KRB</span></div>
          <label class="insp-check"><input type="checkbox" id="ex-world-krb"${env.hasKrb ? " checked" : ""} /> Enable 3D KRB</label>
          <div class="insp-edit-grid">
            <label><span>Vel Iters</span><input type="number" min="1" max="30" step="1" id="ex-vel-iters" value="${env.velocityIterations}" /></label>
            <label><span>Pos Iters</span><input type="number" min="0" max="20" step="1" id="ex-pos-iters" value="${env.positionIterations}" /></label>
          </div>
          <button type="button" class="pill-btn btn-xs" id="ex-apply-solver">Apply Solver</button>
        </div>

        <div class="insp-subcard">
          <div class="insp-subhead"><span>Water / Buoyancy</span></div>
          <div class="insp-edit-grid">
            <label><span>Surface Y</span><input type="number" step="0.2" id="ex-water-y" value="${waterY}" /></label>
            <label><span>Density</span><input type="number" step="50" min="0" id="ex-water-density" value="${waterDensity}" /></label>
            <label><span>Flow X</span><input type="number" step="0.5" id="ex-water-fx" value="${waterFlowX}" /></label>
            <label><span>Flow Z</span><input type="number" step="0.5" id="ex-water-fz" value="${waterFlowZ}" /></label>
          </div>
          <label class="insp-check"><input type="checkbox" id="ex-water-drag"${waterDrag ? " checked" : ""} /> Hydrodynamic drag</label>
          <div class="insp-edit-row">
            <button type="button" class="pill-btn btn-xs" id="ex-apply-water">${waterEnabled ? "Update Water" : "Enable Water"}</button>
            <button type="button" class="pill-btn btn-xs" id="ex-clear-water">Clear Water</button>
          </div>
        </div>

        <div class="insp-subcard">
          <div class="insp-subhead"><span>Atmosphere / Wind</span></div>
          <div class="insp-edit-grid">
            <label><span>Air ρ</span><input type="number" step="0.1" min="0" id="ex-air-density" value="${env.air.density}" /></label>
            <label><span>Wind X</span><input type="number" step="0.5" id="ex-wind-x" value="${env.air.velocity[0]}" /></label>
            <label><span>Wind Y</span><input type="number" step="0.5" id="ex-wind-y" value="${env.air.velocity[1]}" /></label>
            <label><span>Wind Z</span><input type="number" step="0.5" id="ex-wind-z" value="${env.air.velocity[2]}" /></label>
          </div>
          <button type="button" class="pill-btn btn-xs" id="ex-apply-air">Apply Air/Wind</button>
        </div>
      </div>
    `;

    this.bindEvents(scenario);
  }

  private bindEvents(scenario: ScenarioDefinition): void {
    for (const el of Array.from(
      this.container.querySelectorAll<HTMLInputElement | HTMLSelectElement>(
        "[data-sc-param]",
      ),
    )) {
      const key = el.dataset.scParam!;
      const spec = scenario.parameters.find((s) => s.key === key);
      if (!spec) continue;
      el.addEventListener("change", () => {
        if (spec.type === "boolean") {
          this.onScenarioParamChange(key, (el as HTMLInputElement).checked);
        } else if (spec.type === "enum") {
          this.onScenarioParamChange(key, el.value);
        } else {
          const num = Number(el.value);
          if (Number.isFinite(num)) {
            this.onScenarioParamChange(key, num);
          }
        }
      });
    }

    this.container
      .querySelector<HTMLButtonElement>("#ex-apply-gravity")
      ?.addEventListener("click", () => {
        const r = this.getRunner();
        if (!r) return;
        const x = Number(
          this.container.querySelector<HTMLInputElement>("#ex-grav-x")?.value ?? 0,
        );
        const y = Number(
          this.container.querySelector<HTMLInputElement>("#ex-grav-y")?.value ??
            -9.81,
        );
        const z = Number(
          this.container.querySelector<HTMLInputElement>("#ex-grav-z")?.value ?? 0,
        );
        r.enqueueAction({ type: "setGravity", payload: { x, y, z } });
        r.flushCurrentStepActions();
        this.onActionMutated({ flush: true });
      });

    this.container
      .querySelector<HTMLInputElement>("#ex-world-krb")
      ?.addEventListener("change", (ev) => {
        const r = this.getRunner();
        if (!r) return;
        const enabled = (ev.target as HTMLInputElement).checked;
        r.enqueueAction({ type: "setKrb", payload: { enabled } });
        r.flushCurrentStepActions();
        this.onActionMutated({ flush: true });
      });

    this.container
      .querySelector<HTMLButtonElement>("#ex-apply-solver")
      ?.addEventListener("click", () => {
        const r = this.getRunner();
        if (!r) return;
        const velocityIterations = Number(
          this.container.querySelector<HTMLInputElement>("#ex-vel-iters")?.value ??
            10,
        );
        const positionIterations = Number(
          this.container.querySelector<HTMLInputElement>("#ex-pos-iters")?.value ??
            4,
        );
        r.enqueueAction({
          type: "setSolverIterations",
          payload: { velocityIterations, positionIterations },
        });
        r.flushCurrentStepActions();
        this.onActionMutated({ flush: true });
      });

    this.container
      .querySelector<HTMLButtonElement>("#ex-apply-water")
      ?.addEventListener("click", () => {
        const r = this.getRunner();
        if (!r) return;
        const surfaceY = Number(
          this.container.querySelector<HTMLInputElement>("#ex-water-y")?.value ??
            2.4,
        );
        const density = Number(
          this.container.querySelector<HTMLInputElement>("#ex-water-density")
            ?.value ?? 1000,
        );
        const fx = Number(
          this.container.querySelector<HTMLInputElement>("#ex-water-fx")?.value ??
            0,
        );
        const fz = Number(
          this.container.querySelector<HTMLInputElement>("#ex-water-fz")?.value ??
            0,
        );
        const drag = Boolean(
          this.container.querySelector<HTMLInputElement>("#ex-water-drag")
            ?.checked,
        );
        r.enqueueAction({
          type: "setWater",
          payload: {
            surfaceY,
            density,
            drag,
            velocity: [fx, 0, fz],
          },
        });
        r.flushCurrentStepActions();
        this.onActionMutated({ flush: true });
      });

    this.container
      .querySelector<HTMLButtonElement>("#ex-clear-water")
      ?.addEventListener("click", () => {
        const r = this.getRunner();
        if (!r) return;
        r.enqueueAction({ type: "clearWater", payload: {} });
        r.flushCurrentStepActions();
        this.onActionMutated({ flush: true });
      });

    this.container
      .querySelector<HTMLButtonElement>("#ex-apply-air")
      ?.addEventListener("click", () => {
        const r = this.getRunner();
        if (!r) return;
        const density = Number(
          this.container.querySelector<HTMLInputElement>("#ex-air-density")
            ?.value ?? 1.225,
        );
        const wx = Number(
          this.container.querySelector<HTMLInputElement>("#ex-wind-x")?.value ?? 0,
        );
        const wy = Number(
          this.container.querySelector<HTMLInputElement>("#ex-wind-y")?.value ?? 0,
        );
        const wz = Number(
          this.container.querySelector<HTMLInputElement>("#ex-wind-z")?.value ?? 0,
        );
        r.enqueueAction({
          type: "setAir",
          payload: { density, velocity: [wx, wy, wz] },
        });
        r.flushCurrentStepActions();
        this.onActionMutated({ flush: true });
      });
  }
}
