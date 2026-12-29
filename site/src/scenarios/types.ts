import type { Gearbox3D } from "../../../typescript/src/engine.js";
import type { World } from "../../../typescript/src/world.js";
import type { PartialAnomalyMonitorConfig } from "../runner/anomaly-monitor.js";
import type { SeededRng } from "./prng.js";

export type ScenarioCategory =
  | "intro"
  | "collision"
  | "contact"
  | "energy"
  | "machinery"
  | "terrain"
  | "buoyancy"
  | "aerodynamics"
  | "queries"
  | "architecture"
  | "stress"
  | "flagship";

export type EngineCapability =
  | "rigid-body-3d"
  | "krb"
  | "joints-hinge"
  | "joints-ball-socket"
  | "joints-distance"
  | "joints-spring"
  | "joints-slider"
  | "joints-gear"
  | "shape-convex-hull"
  | "shape-triangle-mesh"
  | "shape-heightfield"
  | "buoyancy"
  | "aerodynamics"
  | "spatial-queries"
  | "batch-queries";

export type ParameterValue = number | boolean | string;

export interface ParameterSpec {
  key: string;
  label: string;
  type: "number" | "boolean" | "enum";
  unit?: string;
  default: ParameterValue;
  min?: number;
  max?: number;
  step?: number;
  options?: Array<{ value: string; label: string }>;
  invalidatesReference?: boolean;
}

export interface ScenarioPreset {
  id: string;
  label: string;
  description?: string;
  seed: number;
  dt: number;
  targetSteps: number;
  params: Record<string, ParameterValue>;
  isReference?: boolean;
}

export interface StepInputAction {
  step: number;
  type: string;
  payload: Record<string, unknown>;
}

export interface InvariantResult {
  id: string;
  label: string;
  passed: boolean;
  step: number;
  observed: number;
  expected: string;
  unit?: string;
  bodyId?: number;
  message?: string;
  source?: "scenario" | "monitor";
  affectedBodyIds?: number[];
  threshold?: number;
  window?: string;
}

export interface CameraPreset {
  id: string;
  label: string;
  projection: "perspective" | "orthographic";
  position: [number, number, number];
  target: [number, number, number];
  fov?: number;
  orthoHeight?: number;
}

export interface VisualHint {
  bodyId: number;
  colorIndex?: number;
  colorHex?: number;
  shape:
    | "box"
    | "sphere"
    | "plane"
    | "capsule"
    | "cylinder"
    | "hull"
    | "mesh"
    | "heightfield"
    | "compound";
  size?: [number, number, number];
  radius?: number;
  halfHeight?: number;
  hiddenInShowcase?: boolean;
  instanceGroup?: string;
}

export interface ScenarioContext {
  preset: ScenarioPreset;
  engine: Gearbox3D;
  world: World;
  seed: number;
  rng: SeededRng;
  dt: number;
  params: Record<string, ParameterValue>;
  registerVisual(hint: VisualHint): void;
  unregisterVisual(bodyId: number): void;
  scheduleScenarioAction(action: StepInputAction): void;
  setMeta(key: string, value: unknown): void;
  getMeta<T = unknown>(key: string): T | undefined;
}

export interface ScenarioDefinition {
  id: string;
  revision: number;
  title: string;
  summary: string;
  category: ScenarioCategory;
  tags: string[];
  learningObjective: string;
  requiredCapabilities: EngineCapability[];

  defaultDt: number;
  defaultSeed: number;
  referencePresetId: string;
  parameters: ParameterSpec[];
  presets: ScenarioPreset[];

  camera: CameraPreset;
  cameraPresets?: CameraPreset[];
  defaultOverlays?: {
    collisionShapes?: boolean;
    bodyAxes?: boolean;
    jointAnchors?: boolean;
    sleepingState?: boolean;
    waterPlane?: boolean;
    queryHits?: boolean;
    contacts?: boolean;
    islands?: boolean;
    bvhBounds?: boolean;
    inertiaAxes?: boolean;
    submergedVolumes?: boolean;
    aerodynamics?: boolean;
  };
  failureSignature?: string;
  monitors?: PartialAnomalyMonitorConfig;
  sourceFiles: string[];
  docLinks: Array<{ label: string; href: string }>;
  relatedTests: string[];

  setup(ctx: ScenarioContext): void;
  applyAction?(ctx: ScenarioContext, action: StepInputAction): void;
  measure(ctx: ScenarioContext, step: number): Record<string, number>;
  checkInvariants?(
    ctx: ScenarioContext,
    step: number,
    measurements: Record<string, number>,
  ): InvariantResult[];
  teardown?(ctx: ScenarioContext): void;
}

export interface ScenarioOverrides {
  presetId?: string;
  seed?: number;
  dt?: number;
  targetSteps?: number;
  params?: Record<string, ParameterValue>;
}

export interface ResolvedScenarioConfig {
  scenario: ScenarioDefinition;
  preset: ScenarioPreset;
  presetId: string;
  seed: number;
  dt: number;
  targetSteps: number;
  params: Record<string, ParameterValue>;
  referenceValid: boolean;
}

export interface ScenarioFilter {
  category?: ScenarioCategory;
  tag?: string;
  capability?: EngineCapability;
}
