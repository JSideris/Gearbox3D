import { AERODYNAMICS_EXTRA_SCENARIOS } from "./catalogue/aerodynamics-extra.js";
import { airGridWindShearScenario } from "./catalogue/air-grid-wind-shear.js";
import { anisotropicHingeAxisScenario } from "./catalogue/anisotropic-hinge-axis.js";
import { ARCHITECTURE_EXTRA_SCENARIOS } from "./catalogue/architecture-extra.js";
import { ballSocketChainScenario } from "./catalogue/ball-socket-chain.js";
import { BUOYANCY_EXTRA_SCENARIOS } from "./catalogue/buoyancy-extra.js";
import { COLLISION_EXTRA_SCENARIOS } from "./catalogue/collision-extra.js";
import { CONTACT_EXTRA_SCENARIOS } from "./catalogue/contact-extra.js";
import { cylinderRollAndRestScenario } from "./catalogue/cylinder-roll-and-rest.js";
import { elasticHeadOnSpheresScenario } from "./catalogue/elastic-head-on-spheres.js";
import { ENERGY_EXTRA_SCENARIOS } from "./catalogue/energy-extra.js";
import { gearRackAndPinionScenario } from "./catalogue/gear-rack-and-pinion.js";
import { heavyOnLightStackScenario } from "./catalogue/heavy-on-light-stack.js";
import { heightfieldBowlCascadeScenario } from "./catalogue/heightfield-bowl-cascade.js";
import { inclinedFrictionRampScenario } from "./catalogue/inclined-friction-ramp.js";
import { inertiaAwareHydroDragScenario } from "./catalogue/inertia-aware-hydro-drag.js";
import { INTRO_EXTRA_SCENARIOS } from "./catalogue/intro-extra.js";
import { MACHINERY_EXTRA_SCENARIOS } from "./catalogue/machinery-extra.js";
import { multiIslandSleepStressScenario } from "./catalogue/multi-island-sleep-stress.js";
import { QUERIES_EXTRA_SCENARIOS } from "./catalogue/queries-extra.js";
import { speculativeBoxContactsScenario } from "./catalogue/speculative-box-contacts.js";
import { STRESS_EXTRA_SCENARIOS } from "./catalogue/stress-extra.js";
import { TERRAIN_EXTRA_SCENARIOS } from "./catalogue/terrain-extra.js";
import { disappearingFloorScenario } from "./disappearing-floor.js";
import { cargoHarbourScenario } from "./flagship/cargo-harbour.js";
import { earthquakeTableScenario } from "./flagship/earthquake-table.js";
import { marbleMachineScenario } from "./flagship/marble-machine.js";
import { towerCraneScenario } from "./flagship/tower-crane.js";
import { vehicleSuspensionScenario } from "./flagship/vehicle-suspension.js";
import { windTunnelScenario } from "./flagship/wind-tunnel.js";
import { floatingHullScenario } from "./floating-hull.js";
import { gliderScenario } from "./glider.js";
import {
  boxTowerScenario,
  sphereDropScenario,
  zeroGravityScenario,
} from "./home-scenes.js";
import { interactiveSandboxScenario } from "./interactive-sandbox.js";
import { loadedSpringScenario } from "./loaded-spring.js";
import { batchSpatialQueriesScenario } from "./regression/batch-spatial-queries.js";
import { concaveCornerTrapScenario } from "./regression/concave-corner-trap.js";
import { multiTurnGearsScenario } from "./regression/multi-turn-gears.js";
import { offCenterHullNormalsScenario } from "./regression/off-center-hull-normals.js";
import { rotatedFixtureInertiaScenario } from "./regression/rotated-fixture-inertia.js";
import { swapAndPopIdentityScenario } from "./regression/swap-and-pop-identity.js";
import { tiltedCylinderSubmersionScenario } from "./regression/tilted-cylinder-submersion.js";
import { sevenBoxStackScenario } from "./seven-box-stack.js";
import {
  jointsShowcaseScenario,
  terrainAndShapesScenario,
} from "./showcase-migrated.js";
import { spinningObliqueBounceScenario } from "./spinning-oblique-bounce.js";
import { triangleSeamTraversalScenario } from "./triangle-seam-traversal.js";
import type {
  ParameterSpec,
  ParameterValue,
  ResolvedScenarioConfig,
  ScenarioDefinition,
  ScenarioFilter,
  ScenarioOverrides,
} from "./types.js";

const REGISTERED_SCENARIOS: ScenarioDefinition[] = [
  // Existing 13 scenarios (unchanged IDs)
  interactiveSandboxScenario,
  sevenBoxStackScenario,
  spinningObliqueBounceScenario,
  triangleSeamTraversalScenario,
  loadedSpringScenario,
  disappearingFloorScenario,
  floatingHullScenario,
  gliderScenario,
  jointsShowcaseScenario,
  terrainAndShapesScenario,
  zeroGravityScenario,
  boxTowerScenario,
  sphereDropScenario,
  // 7 Native-test-backed regression scenarios
  concaveCornerTrapScenario,
  offCenterHullNormalsScenario,
  rotatedFixtureInertiaScenario,
  multiTurnGearsScenario,
  tiltedCylinderSubmersionScenario,
  batchSpatialQueriesScenario,
  swapAndPopIdentityScenario,
  // 12 Additional catalogue scenarios (32 total)
  heavyOnLightStackScenario,
  inclinedFrictionRampScenario,
  cylinderRollAndRestScenario,
  speculativeBoxContactsScenario,
  elasticHeadOnSpheresScenario,
  anisotropicHingeAxisScenario,
  gearRackAndPinionScenario,
  ballSocketChainScenario,
  heightfieldBowlCascadeScenario,
  inertiaAwareHydroDragScenario,
  airGridWindShearScenario,
  multiIslandSleepStressScenario,
  // 6 Flagship showcases
  marbleMachineScenario,
  cargoHarbourScenario,
  vehicleSuspensionScenario,
  windTunnelScenario,
  towerCraneScenario,
  earthquakeTableScenario,
  // 54 Phase 7 domain catalogue scenarios (92 total)
  ...INTRO_EXTRA_SCENARIOS,
  ...COLLISION_EXTRA_SCENARIOS,
  ...CONTACT_EXTRA_SCENARIOS,
  ...ENERGY_EXTRA_SCENARIOS,
  ...MACHINERY_EXTRA_SCENARIOS,
  ...TERRAIN_EXTRA_SCENARIOS,
  ...BUOYANCY_EXTRA_SCENARIOS,
  ...AERODYNAMICS_EXTRA_SCENARIOS,
  ...QUERIES_EXTRA_SCENARIOS,
  ...ARCHITECTURE_EXTRA_SCENARIOS,
  ...STRESS_EXTRA_SCENARIOS,
];

export const SCENARIO_REGISTRY: ReadonlyMap<string, ScenarioDefinition> =
  new Map(REGISTERED_SCENARIOS.map((s) => [s.id, s]));

export function getScenario(id: string): ScenarioDefinition | undefined {
  return SCENARIO_REGISTRY.get(id);
}

export function listScenarios(filter?: ScenarioFilter): ScenarioDefinition[] {
  let list = Array.from(SCENARIO_REGISTRY.values());
  if (!filter) return list;
  if (filter.category) {
    list = list.filter((s) => s.category === filter.category);
  }
  if (filter.tag) {
    const tag = filter.tag;
    list = list.filter((s) => s.tags.includes(tag));
  }
  if (filter.capability) {
    const cap = filter.capability;
    list = list.filter((s) => s.requiredCapabilities.includes(cap));
  }
  return list;
}

function coerceParam(
  spec: ParameterSpec,
  raw: ParameterValue | undefined,
): ParameterValue {
  if (raw === undefined) return spec.default;
  if (spec.type === "boolean") {
    if (typeof raw === "boolean") return raw;
    if (typeof raw === "string") return raw === "true" || raw === "1";
    return Boolean(raw);
  }
  if (spec.type === "enum") {
    const str = String(raw);
    if (spec.options && spec.options.some((o) => o.value === str)) {
      return str;
    }
    return spec.default;
  }
  const num = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(num)) return spec.default;
  let clamped = num;
  if (spec.min !== undefined && clamped < spec.min) clamped = spec.min;
  if (spec.max !== undefined && clamped > spec.max) clamped = spec.max;
  return clamped;
}

export function resolveScenarioConfig(
  id: string,
  overrides: ScenarioOverrides = {},
): ResolvedScenarioConfig {
  const scenario = getScenario(id);
  if (!scenario) {
    throw new Error(`Unknown scenario "${id}"`);
  }

  const requestedPresetId = overrides.presetId ?? scenario.referencePresetId;
  const preset = scenario.presets.find((p) => p.id === requestedPresetId);
  if (!preset) {
    throw new Error(
      `Unknown preset "${requestedPresetId}" for scenario "${id}"`,
    );
  }

  const refPreset =
    scenario.presets.find((p) => p.id === scenario.referencePresetId) ??
    scenario.presets[0];

  const resolvedParams: Record<string, ParameterValue> = {};
  for (const spec of scenario.parameters) {
    const baseVal =
      preset.params[spec.key] !== undefined
        ? preset.params[spec.key]
        : spec.default;
    const overrideVal = overrides.params?.[spec.key];
    resolvedParams[spec.key] = coerceParam(
      spec,
      overrideVal !== undefined ? overrideVal : baseVal,
    );
  }

  const seed =
    overrides.seed !== undefined && Number.isFinite(overrides.seed)
      ? Math.trunc(overrides.seed) >>> 0
      : preset.seed >>> 0;

  const dt =
    overrides.dt !== undefined && Number.isFinite(overrides.dt) && overrides.dt > 0
      ? overrides.dt
      : preset.dt || scenario.defaultDt;

  const targetSteps =
    overrides.targetSteps !== undefined &&
    Number.isFinite(overrides.targetSteps) &&
    overrides.targetSteps >= 0
      ? Math.trunc(overrides.targetSteps)
      : preset.targetSteps;

  let referenceValid =
    Boolean(refPreset?.isReference) &&
    seed === (refPreset.seed >>> 0) &&
    Math.abs(dt - refPreset.dt) <= 1e-12;

  if (referenceValid) {
    for (const spec of scenario.parameters) {
      if (spec.invalidatesReference === false) continue;
      const refVal =
        refPreset.params[spec.key] !== undefined
          ? refPreset.params[spec.key]
          : spec.default;
      if (resolvedParams[spec.key] !== refVal) {
        referenceValid = false;
        break;
      }
    }
  }

  return {
    scenario,
    preset,
    presetId: preset.id,
    seed,
    dt,
    targetSteps,
    params: resolvedParams,
    referenceValid,
  };
}
