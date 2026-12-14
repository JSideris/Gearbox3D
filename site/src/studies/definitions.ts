import type { AdapterWorldConfig, EngineId } from "../adapters/types.js";
import type { SolverTuningCandidate } from "../benchmarks/types.js";
import type { StudyKind } from "./types.js";

export interface AccuracyStudyDefinition {
  readonly id: string;
  readonly kind: "accuracy";
  readonly title: string;
  readonly summary: string;
  readonly workloadId: string;
  readonly primaryErrorKey: string;
  readonly primaryErrorLabel: string;
  readonly primaryErrorUnit: string;
  readonly primaryTolerance: number;
  readonly secondaryErrorKey?: string;
  readonly secondaryErrorLabel?: string;
  readonly secondaryErrorUnit?: string;
  readonly runnableHref: string;
  readonly methodologyAnchor: string;
  readonly quickRungLimit: number;
  readonly rungsByEngine: Record<EngineId, SolverTuningCandidate[]>;
}

export interface ScalingStudyDefinition {
  readonly id: string;
  readonly kind: "scaling";
  readonly title: string;
  readonly summary: string;
  readonly bodyCounts: readonly number[];
  readonly quickBodyCounts: readonly number[];
  readonly budgetsMs: readonly number[];
  readonly warmupSteps: number;
  readonly steadySteps: number;
  readonly quickSteadySteps: number;
  readonly runnableHref: string;
  readonly methodologyAnchor: string;
}

export interface StudyCatalogEntry {
  readonly id: string;
  readonly kind: StudyKind;
  readonly title: string;
  readonly summary: string;
}

function buildSweepRungs(
  base: Partial<AdapterWorldConfig>,
  extraGearbox?: SolverTuningCandidate[],
): Record<EngineId, SolverTuningCandidate[]> {
  return {
    gearbox3d: [
      {
        id: "gb-2v-1p-1s",
        label: "2 vel / 1 pos / 1 sub",
        config: { ...base, velocityIterations: 2, positionIterations: 1, substeps: 1 },
      },
      {
        id: "gb-4v-2p-1s",
        label: "4 vel / 2 pos / 1 sub",
        config: { ...base, velocityIterations: 4, positionIterations: 2, substeps: 1 },
      },
      {
        id: "gb-6v-2p-1s",
        label: "6 vel / 2 pos / 1 sub",
        config: { ...base, velocityIterations: 6, positionIterations: 2, substeps: 1 },
      },
      {
        id: "gb-8v-3p-1s",
        label: "8 vel / 3 pos / 1 sub",
        config: { ...base, velocityIterations: 8, positionIterations: 3, substeps: 1 },
      },
      {
        id: "gb-12v-4p-1s",
        label: "12 vel / 4 pos / 1 sub",
        config: { ...base, velocityIterations: 12, positionIterations: 4, substeps: 1 },
      },
      {
        id: "gb-16v-6p-1s",
        label: "16 vel / 6 pos / 1 sub",
        config: { ...base, velocityIterations: 16, positionIterations: 6, substeps: 1 },
      },
      {
        id: "gb-16v-6p-2s",
        label: "16 vel / 6 pos / 2 sub",
        config: { ...base, velocityIterations: 16, positionIterations: 6, substeps: 2 },
      },
      ...(extraGearbox ?? []),
    ],
    rapier3d: [
      { id: "rp-1i-1s", label: "1 iter / 1 sub", config: { ...base, velocityIterations: 1, substeps: 1 } },
      { id: "rp-2i-1s", label: "2 iters / 1 sub", config: { ...base, velocityIterations: 2, substeps: 1 } },
      { id: "rp-4i-1s", label: "4 iters / 1 sub", config: { ...base, velocityIterations: 4, substeps: 1 } },
      { id: "rp-8i-1s", label: "8 iters / 1 sub", config: { ...base, velocityIterations: 8, substeps: 1 } },
      { id: "rp-12i-1s", label: "12 iters / 1 sub", config: { ...base, velocityIterations: 12, substeps: 1 } },
      { id: "rp-12i-2s", label: "12 iters / 2 sub", config: { ...base, velocityIterations: 12, substeps: 2 } },
    ],
    jolt: [
      { id: "jl-2v-1p-1s", label: "2 vel / 1 pos / 1 sub", config: { ...base, velocityIterations: 2, positionIterations: 1, substeps: 1 } },
      { id: "jl-4v-1p-1s", label: "4 vel / 1 pos / 1 sub", config: { ...base, velocityIterations: 4, positionIterations: 1, substeps: 1 } },
      { id: "jl-6v-2p-1s", label: "6 vel / 2 pos / 1 sub", config: { ...base, velocityIterations: 6, positionIterations: 2, substeps: 1 } },
      { id: "jl-10v-2p-1s", label: "10 vel / 2 pos / 1 sub", config: { ...base, velocityIterations: 10, positionIterations: 2, substeps: 1 } },
      { id: "jl-16v-4p-1s", label: "16 vel / 4 pos / 1 sub", config: { ...base, velocityIterations: 16, positionIterations: 4, substeps: 1 } },
      { id: "jl-16v-4p-2s", label: "16 vel / 4 pos / 2 sub", config: { ...base, velocityIterations: 16, positionIterations: 4, substeps: 2 } },
    ],
    "cannon-es": [
      { id: "ce-2i-1s", label: "2 iters / 1 sub", config: { ...base, velocityIterations: 2, substeps: 1 } },
      { id: "ce-4i-1s", label: "4 iters / 1 sub", config: { ...base, velocityIterations: 4, substeps: 1 } },
      { id: "ce-10i-1s", label: "10 iters / 1 sub", config: { ...base, velocityIterations: 10, substeps: 1 } },
      { id: "ce-15i-1s", label: "15 iters / 1 sub", config: { ...base, velocityIterations: 15, substeps: 1 } },
      { id: "ce-20i-1s", label: "20 iters / 1 sub", config: { ...base, velocityIterations: 20, substeps: 1 } },
      { id: "ce-20i-2s", label: "20 iters / 2 sub", config: { ...base, velocityIterations: 20, substeps: 2 } },
    ],
  };
}

export const ACCURACY_STUDY_DEFINITIONS: readonly AccuracyStudyDefinition[] = [
  {
    id: "accuracy-heavy-stack",
    kind: "accuracy",
    title: "Heavy-on-Light 10:1 Stack (Error vs. Cost)",
    summary:
      "Sweeps solver velocity/position iterations and substeps on the 10:1 heavy-on-light box stack, plotting max penetration proxy (< 0.12 m) and RMS jitter against ms/step including failed low-iteration rungs.",
    workloadId: "heavy-on-light-stack",
    primaryErrorKey: "maxPenetrationProxyM",
    primaryErrorLabel: "Max Penetration Proxy",
    primaryErrorUnit: "m",
    primaryTolerance: 0.12,
    secondaryErrorKey: "rmsJitterMps",
    secondaryErrorLabel: "RMS Settling Jitter",
    secondaryErrorUnit: "m/s",
    runnableHref: "benchmarks/?view=studies&study=accuracy-heavy-stack",
    methodologyAnchor: "docs/?doc=benchmark-methodology",
    quickRungLimit: 3,
    rungsByEngine: buildSweepRungs({
      gravity: [0, -9.81, 0],
      dt: 1 / 60,
      allowSleeping: false,
      linearDamping: 0,
      angularDamping: 0,
    }),
  },
  {
    id: "accuracy-spinning-impact",
    kind: "accuracy",
    title: "Spinning Oblique Box Impact & KRB (Energy Gain vs. Cost)",
    summary:
      "Sweeps oblique corner impact across solver rungs plus explicit Gearbox3D KRB-OFF vs KRB-ON settings, plotting peak artificial energy gain (<= 3.0%) against ms/step.",
    workloadId: "spinning-box-impact",
    primaryErrorKey: "peakEnergyGainPct",
    primaryErrorLabel: "Peak Artificial Energy Gain",
    primaryErrorUnit: "%",
    primaryTolerance: 3.0,
    secondaryErrorKey: "peakEnergyLossPct",
    secondaryErrorLabel: "Peak Energy Loss",
    secondaryErrorUnit: "%",
    runnableHref: "benchmarks/?view=studies&study=accuracy-spinning-impact",
    methodologyAnchor: "docs/?doc=benchmark-methodology",
    quickRungLimit: 3,
    rungsByEngine: buildSweepRungs(
      {
        gravity: [0, -9.81, 0],
        dt: 1 / 60,
        allowSleeping: false,
        linearDamping: 0,
        angularDamping: 0,
        restitutionVelocityThreshold: 0,
        restitutionCombineRule: "max",
      },
      [
        {
          id: "gb-8v-3p-1s-krb-off",
          label: "8 vel / 3 pos / 1 sub (KRB OFF)",
          config: {
            gravity: [0, -9.81, 0],
            dt: 1 / 60,
            allowSleeping: false,
            linearDamping: 0,
            angularDamping: 0,
            restitutionVelocityThreshold: 0,
            restitutionCombineRule: "max",
            velocityIterations: 8,
            positionIterations: 3,
            substeps: 1,
            hasKrb: false,
          },
        },
        {
          id: "gb-8v-3p-1s-krb-on",
          label: "8 vel / 3 pos / 1 sub (KRB ON)",
          config: {
            gravity: [0, -9.81, 0],
            dt: 1 / 60,
            allowSleeping: false,
            linearDamping: 0,
            angularDamping: 0,
            restitutionVelocityThreshold: 0,
            restitutionCombineRule: "max",
            velocityIterations: 8,
            positionIterations: 3,
            substeps: 1,
            hasKrb: true,
          },
        },
      ],
    ),
  },
  {
    id: "accuracy-damped-oscillator",
    kind: "accuracy",
    title: "Damped Spring Oscillator (Substep Convergence)",
    summary:
      "Sweeps substeps (1, 2, 4) and iteration counts on the analytical underdamped harmonic oscillator (2 Hz, ζ=0.15), plotting RMS position error against ms/step.",
    workloadId: "damped-oscillator",
    primaryErrorKey: "rmsDisplacementErrorM",
    primaryErrorLabel: "RMS Position Error",
    primaryErrorUnit: "m",
    primaryTolerance: 0.12,
    secondaryErrorKey: "peakEnvelopeErrorPct",
    secondaryErrorLabel: "Peak Envelope Error",
    secondaryErrorUnit: "%",
    runnableHref: "benchmarks/?view=studies&study=accuracy-damped-oscillator",
    methodologyAnchor: "docs/?doc=benchmark-methodology",
    quickRungLimit: 3,
    rungsByEngine: {
      gearbox3d: [
        { id: "gb-4v-1s", label: "4 vel / 1 sub", config: { gravity: [0, 0, 0], dt: 1 / 60, allowSleeping: false, linearDamping: 0, angularDamping: 0, velocityIterations: 4, positionIterations: 2, substeps: 1 } },
        { id: "gb-10v-1s", label: "10 vel / 1 sub", config: { gravity: [0, 0, 0], dt: 1 / 60, allowSleeping: false, linearDamping: 0, angularDamping: 0, velocityIterations: 10, positionIterations: 4, substeps: 1 } },
        { id: "gb-8v-2s", label: "8 vel / 2 sub", config: { gravity: [0, 0, 0], dt: 1 / 60, allowSleeping: false, linearDamping: 0, angularDamping: 0, velocityIterations: 8, positionIterations: 3, substeps: 2 } },
        { id: "gb-8v-4s", label: "8 vel / 4 sub", config: { gravity: [0, 0, 0], dt: 1 / 60, allowSleeping: false, linearDamping: 0, angularDamping: 0, velocityIterations: 8, positionIterations: 3, substeps: 4 } },
      ],
      rapier3d: [
        { id: "rp-4i-1s", label: "4 iters / 1 sub", config: { gravity: [0, 0, 0], dt: 1 / 60, allowSleeping: false, linearDamping: 0, angularDamping: 0, velocityIterations: 4, substeps: 1 } },
        { id: "rp-8i-1s", label: "8 iters / 1 sub", config: { gravity: [0, 0, 0], dt: 1 / 60, allowSleeping: false, linearDamping: 0, angularDamping: 0, velocityIterations: 8, substeps: 1 } },
        { id: "rp-8i-2s", label: "8 iters / 2 sub", config: { gravity: [0, 0, 0], dt: 1 / 60, allowSleeping: false, linearDamping: 0, angularDamping: 0, velocityIterations: 8, substeps: 2 } },
        { id: "rp-8i-4s", label: "8 iters / 4 sub", config: { gravity: [0, 0, 0], dt: 1 / 60, allowSleeping: false, linearDamping: 0, angularDamping: 0, velocityIterations: 8, substeps: 4 } },
      ],
      jolt: [
        { id: "jl-4v-1s", label: "4 vel / 1 sub", config: { gravity: [0, 0, 0], dt: 1 / 60, allowSleeping: false, linearDamping: 0, angularDamping: 0, velocityIterations: 4, positionIterations: 2, substeps: 1 } },
        { id: "jl-10v-1s", label: "10 vel / 1 sub", config: { gravity: [0, 0, 0], dt: 1 / 60, allowSleeping: false, linearDamping: 0, angularDamping: 0, velocityIterations: 10, positionIterations: 2, substeps: 1 } },
        { id: "jl-10v-2s", label: "10 vel / 2 sub", config: { gravity: [0, 0, 0], dt: 1 / 60, allowSleeping: false, linearDamping: 0, angularDamping: 0, velocityIterations: 10, positionIterations: 2, substeps: 2 } },
        { id: "jl-10v-4s", label: "10 vel / 4 sub", config: { gravity: [0, 0, 0], dt: 1 / 60, allowSleeping: false, linearDamping: 0, angularDamping: 0, velocityIterations: 10, positionIterations: 2, substeps: 4 } },
      ],
      "cannon-es": [
        { id: "ce-4i-1s", label: "4 iters / 1 sub", config: { gravity: [0, 0, 0], dt: 1 / 60, allowSleeping: false, linearDamping: 0, angularDamping: 0, velocityIterations: 4, substeps: 1 } },
        { id: "ce-10i-1s", label: "10 iters / 1 sub", config: { gravity: [0, 0, 0], dt: 1 / 60, allowSleeping: false, linearDamping: 0, angularDamping: 0, velocityIterations: 10, substeps: 1 } },
        { id: "ce-10i-2s", label: "10 iters / 2 sub", config: { gravity: [0, 0, 0], dt: 1 / 60, allowSleeping: false, linearDamping: 0, angularDamping: 0, velocityIterations: 10, substeps: 2 } },
        { id: "ce-10i-4s", label: "10 iters / 4 sub", config: { gravity: [0, 0, 0], dt: 1 / 60, allowSleeping: false, linearDamping: 0, angularDamping: 0, velocityIterations: 10, substeps: 4 } },
      ],
    },
  },
  {
    id: "accuracy-friction-ramp",
    kind: "accuracy",
    title: "Coulomb Friction Ramp Sweep (Critical Angle vs. Cost)",
    summary:
      "Sweeps the 11-angle Coulomb friction ramp (μ=0.5, θc≈26.565°) across solver rungs, plotting critical-angle error (<= 4.0°) and hold creep against ms/step.",
    workloadId: "friction-ramp",
    primaryErrorKey: "criticalAngleErrorDeg",
    primaryErrorLabel: "Critical Angle Error",
    primaryErrorUnit: "°",
    primaryTolerance: 4.0,
    secondaryErrorKey: "maxHoldCreepM",
    secondaryErrorLabel: "Max Hold Creep",
    secondaryErrorUnit: "m",
    runnableHref: "benchmarks/?view=studies&study=accuracy-friction-ramp",
    methodologyAnchor: "docs/?doc=benchmark-methodology",
    quickRungLimit: 3,
    rungsByEngine: buildSweepRungs({
      gravity: [0, -9.81, 0],
      dt: 1 / 60,
      allowSleeping: false,
      linearDamping: 0,
      angularDamping: 0,
      frictionCombineRule: "average",
    }),
  },
];

export const SCALING_STUDY_DEFINITIONS: readonly ScalingStudyDefinition[] = [
  {
    id: "scaling-free-fall",
    kind: "scaling",
    title: "Separated Free-Fall Integration Scaling",
    summary:
      "Measures pure integration and broadphase scaling from 250 to 8,000 non-colliding spheres across all 4 engines, reporting sustainable body counts at 2 ms, 4 ms, and 8 ms budgets.",
    bodyCounts: [250, 500, 1000, 2000, 4000, 8000],
    quickBodyCounts: [250, 500],
    budgetsMs: [2, 4, 8],
    warmupSteps: 5,
    steadySteps: 30,
    quickSteadySteps: 10,
    runnableHref: "benchmarks/?view=studies&study=scaling-free-fall",
    methodologyAnchor: "docs/?doc=benchmark-methodology",
  },
  {
    id: "scaling-dense-pile",
    kind: "scaling",
    title: "Active Dense Sphere Pile Scaling",
    summary:
      "Measures narrowphase and contact-solver scaling for 50 to 750 colliding spheres inside a static bin across all 4 engines at 2 ms, 4 ms, and 8 ms budgets.",
    bodyCounts: [50, 100, 200, 350, 500, 750],
    quickBodyCounts: [50, 100],
    budgetsMs: [2, 4, 8],
    warmupSteps: 10,
    steadySteps: 30,
    quickSteadySteps: 10,
    runnableHref: "benchmarks/?view=studies&study=scaling-dense-pile",
    methodologyAnchor: "docs/?doc=benchmark-methodology",
  },
  {
    id: "scaling-independent-islands",
    kind: "scaling",
    title: "Independent Contact Islands Scaling (4-Box Stacks)",
    summary:
      "Measures contact-island scaling from 40 to 800 dynamic boxes arranged in independent 4-box stacks across all 4 engines at 2 ms, 4 ms, and 8 ms budgets.",
    bodyCounts: [40, 100, 200, 400, 600, 800],
    quickBodyCounts: [40, 100],
    budgetsMs: [2, 4, 8],
    warmupSteps: 10,
    steadySteps: 30,
    quickSteadySteps: 10,
    runnableHref: "benchmarks/?view=studies&study=scaling-independent-islands",
    methodologyAnchor: "docs/?doc=benchmark-methodology",
  },
  {
    id: "scaling-memory-footprint",
    kind: "scaling",
    title: "Memory Footprint & Step Latency Scaling",
    summary:
      "Tracks engine memory bytes and step latency from 100 to 5,000 rigid bodies across all 4 engines to quantify SoA vs. heap-allocated scaling.",
    bodyCounts: [100, 500, 1000, 2500, 5000],
    quickBodyCounts: [100, 500],
    budgetsMs: [2, 4, 8],
    warmupSteps: 4,
    steadySteps: 20,
    quickSteadySteps: 8,
    runnableHref: "benchmarks/?view=studies&study=scaling-memory-footprint",
    methodologyAnchor: "docs/?doc=benchmark-methodology",
  },
];

export const ALL_STUDY_CATALOG: readonly StudyCatalogEntry[] = [
  ...ACCURACY_STUDY_DEFINITIONS.map((d) => ({
    id: d.id,
    kind: d.kind,
    title: d.title,
    summary: d.summary,
  })),
  ...SCALING_STUDY_DEFINITIONS.map((d) => ({
    id: d.id,
    kind: d.kind,
    title: d.title,
    summary: d.summary,
  })),
  {
    id: "simd-parity",
    kind: "simd",
    title: "SIMD128 vs. Scalar Parity & Speedup",
    summary:
      "Compares compiled Highway SIMD128 WASM against the HWY_EMU128 scalar WASM build across free-fall, 7-box stack, and dense sphere pile workloads.",
  },
  {
    id: "krb-ablation",
    kind: "krb",
    title: "Same-Binary 3D KRB Ablation Study",
    summary:
      "Compares hasKrb=true vs hasKrb=false on the identical ST WASM binary across spinning oblique box impact and elastic head-on spheres.",
  },
];
