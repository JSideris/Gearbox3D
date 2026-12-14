import type { RenderMode } from "../renderer/viewport-renderer.js";
import { getScenario } from "../scenarios/registry.js";
import type { ParameterValue } from "../scenarios/types.js";

export type LowerPanelTab = "charts" | "source" | "timeline" | "events";

export interface ExamplesUrlState {
  scenarioId: string;
  presetId?: string;
  seed?: number;
  mode: RenderMode;
  steps?: number;
  camera?: string;
  tab: LowerPanelTab;
  body?: number;
  params?: Record<string, ParameterValue>;
  repro?: string;
  unknownSceneId?: string;
}

const VALID_MODES = new Set<RenderMode>(["showcase", "interactive", "debug"]);
const VALID_TABS = new Set<LowerPanelTab>([
  "charts",
  "source",
  "timeline",
  "events",
]);

export function parseExamplesUrlState(
  search: string,
  defaultScenarioId = "seven-box-stack",
): ExamplesUrlState {
  const params = new URLSearchParams(search);
  const rawScene = params.get("scene")?.trim();

  let scenarioId = defaultScenarioId;
  let unknownSceneId: string | undefined;

  if (rawScene) {
    if (getScenario(rawScene)) {
      scenarioId = rawScene;
    } else {
      unknownSceneId = rawScene;
    }
  }

  const rawPreset = params.get("preset")?.trim() || undefined;
  const rawSeed = params.get("seed");
  let seed: number | undefined;
  if (rawSeed !== null && rawSeed.trim() !== "") {
    const parsed = Number(rawSeed);
    if (Number.isInteger(parsed) && parsed >= 0) {
      seed = parsed;
    }
  }

  const rawMode = params.get("mode")?.trim() as RenderMode | undefined;
  const mode: RenderMode =
    rawMode && VALID_MODES.has(rawMode) ? rawMode : "interactive";

  const rawSteps = params.get("steps");
  let steps: number | undefined;
  if (rawSteps !== null && rawSteps.trim() !== "") {
    const parsed = Number(rawSteps);
    if (Number.isInteger(parsed) && parsed >= 0) {
      steps = parsed;
    }
  }

  const rawCamera = params.get("camera")?.trim() || undefined;

  const rawTab = params.get("tab")?.trim() as LowerPanelTab | undefined;
  const tab: LowerPanelTab =
    rawTab && VALID_TABS.has(rawTab) ? rawTab : "charts";

  const rawBody = params.get("body");
  let body: number | undefined;
  if (rawBody !== null && rawBody.trim() !== "") {
    const parsed = Number(rawBody);
    if (Number.isInteger(parsed) && parsed >= 0) {
      body = parsed;
    }
  }

  let paramOverrides: Record<string, ParameterValue> | undefined;
  for (const [k, v] of params.entries()) {
    if (k.startsWith("p.") && k.length > 2) {
      const key = k.slice(2);
      if (!paramOverrides) paramOverrides = {};
      if (v === "true") paramOverrides[key] = true;
      else if (v === "false") paramOverrides[key] = false;
      else if (v.trim() !== "" && Number.isFinite(Number(v))) {
        paramOverrides[key] = Number(v);
      } else {
        paramOverrides[key] = v;
      }
    }
  }

  const rawRepro = params.get("repro")?.trim() || undefined;

  return {
    scenarioId,
    presetId: rawPreset,
    seed,
    mode,
    steps,
    camera: rawCamera,
    tab,
    body,
    params: paramOverrides,
    repro: rawRepro,
    unknownSceneId,
  };
}

export function buildExamplesSearchParams(state: {
  scenarioId: string;
  presetId?: string;
  seed?: number;
  mode?: RenderMode;
  camera?: string;
  tab?: LowerPanelTab;
  body?: number | null;
  params?: Record<string, ParameterValue>;
}): string {
  const params = new URLSearchParams();
  params.set("scene", state.scenarioId);
  if (state.presetId) params.set("preset", state.presetId);
  if (state.seed !== undefined) params.set("seed", String(state.seed));
  if (state.mode) params.set("mode", state.mode);
  if (state.camera) params.set("camera", state.camera);
  if (state.tab && state.tab !== "charts") params.set("tab", state.tab);
  if (state.body !== undefined && state.body !== null) {
    params.set("body", String(state.body));
  }
  if (state.params) {
    for (const [k, v] of Object.entries(state.params)) {
      params.set(`p.${k}`, String(v));
    }
  }
  return `?${params.toString()}`;
}

export function writeExamplesUrlState(state: {
  scenarioId: string;
  presetId?: string;
  seed?: number;
  mode?: RenderMode;
  camera?: string;
  tab?: LowerPanelTab;
  body?: number | null;
  params?: Record<string, ParameterValue>;
}): void {
  if (typeof window === "undefined" || !window.history?.replaceState) return;
  const next = buildExamplesSearchParams(state);
  window.history.replaceState(null, "", next);
}
