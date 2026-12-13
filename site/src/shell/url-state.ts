import type { RenderMode } from "../renderer/viewport-renderer.js";
import { getScenario } from "../scenarios/registry.js";

export interface ExamplesUrlState {
  scenarioId: string;
  presetId?: string;
  seed?: number;
  mode: RenderMode;
  steps?: number;
  unknownSceneId?: string;
}

const VALID_MODES = new Set<RenderMode>(["showcase", "interactive", "debug"]);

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

  return {
    scenarioId,
    presetId: rawPreset,
    seed,
    mode,
    steps,
    unknownSceneId,
  };
}

export function writeExamplesUrlState(state: {
  scenarioId: string;
  presetId?: string;
  seed?: number;
  mode?: RenderMode;
}): void {
  if (typeof window === "undefined" || !window.history?.replaceState) return;
  const params = new URLSearchParams();
  params.set("scene", state.scenarioId);
  if (state.presetId) params.set("preset", state.presetId);
  if (state.seed !== undefined) params.set("seed", String(state.seed));
  if (state.mode) params.set("mode", state.mode);
  const next = `?${params.toString()}`;
  window.history.replaceState(null, "", next);
}
