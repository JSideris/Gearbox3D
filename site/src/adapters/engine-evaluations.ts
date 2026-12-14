/**
 * Formal Phase-J Candidate Engine Evaluation & Coverage-Gap Matrix.
 * Pure TypeScript module (100% DOM-free and Three.js-free).
 */

export type EngineEvaluationDecision =
  | "integrated"
  | "evaluated-deferred"
  | "evaluated-blocked-license";

export interface EngineEvaluationEntry {
  readonly id: "cannon-es" | "ammo-js" | "havok-wasm" | "physx-wasm";
  readonly name: string;
  readonly upstream: string;
  readonly license: string;
  readonly redistributionSafe: boolean;
  readonly decision: EngineEvaluationDecision;
  readonly decisionLabel: string;
  readonly runtimeCategory: string;
  readonly payloadEstimate: string;
  readonly coverageGap: string;
  readonly rationale: string;
}

export const ENGINE_EVALUATIONS: readonly EngineEvaluationEntry[] = [
  {
    id: "cannon-es",
    name: "Cannon-es",
    upstream: "cannon-es@0.20.0",
    license: "MIT",
    redistributionSafe: true,
    decision: "integrated",
    decisionLabel: "Integrated (4th live adapter)",
    runtimeCategory: "Pure JavaScript ESM (zero WASM)",
    payloadEstimate: "~180 KB ESM",
    coverageGap:
      "Pure-JS baseline widely deployed in Three.js / React Three Fiber web apps",
    rationale:
      "Fills the pure-JS (non-WASM) baseline gap widely used in Three.js / React Three Fiber web apps; ~180 KB ESM, zero WASM payload, deterministic in browser & Node.",
  },
  {
    id: "ammo-js",
    name: "Ammo.js (Bullet)",
    upstream: "kripken/ammo.js (Bullet 2.82)",
    license: "zlib",
    redistributionSafe: true,
    decision: "evaluated-deferred",
    decisionLabel: "Evaluated — Deferred",
    runtimeCategory: "Legacy C++ Emscripten WASM",
    payloadEstimate: "~1.6 MB WASM + glue",
    coverageGap: "Legacy C++ Bullet 2.82 port",
    rationale:
      "Legacy C++ Bullet 2.82 Emscripten build (~1.6 MB), fragmented unofficial npm packages, manual Ammo.destroy() for every temporary math object, no standard SIMD128 build; modern C++/Emscripten WASM slot is already covered by Jolt WASM.",
  },
  {
    id: "havok-wasm",
    name: "Havok WASM",
    upstream: "@babylonjs/havok",
    license: "MIT wrapper + Proprietary binary EULA",
    redistributionSafe: false,
    decision: "evaluated-blocked-license",
    decisionLabel: "Evaluated — Blocked (License)",
    runtimeCategory: "Closed-source C++ WASM binary",
    payloadEstimate: "~1.9 MB proprietary WASM",
    coverageGap: "Commercial AAA closed-source WASM engine",
    rationale:
      "Closed-source HavokPhysics.wasm binary license restricts open-source static-Pages redistribution and prevents independent solver/setting auditing; excluded by roadmap licensing gate.",
  },
  {
    id: "physx-wasm",
    name: "PhysX WASM",
    upstream: "physx-js-webidl (PhysX 5)",
    license: "BSD-3-Clause",
    redistributionSafe: true,
    decision: "evaluated-deferred",
    decisionLabel: "Evaluated — Deferred",
    runtimeCategory: "C++ WebIDL Emscripten WASM",
    payloadEstimate: "~3–5 MB WASM",
    coverageGap: "Heavyweight C++ PhysX 5 WebIDL port",
    rationale:
      "Permissive license, but ~3–5 MB WASM payload and fragmented community WebIDL npm maintenance outweigh incremental coverage over Jolt + Rapier; re-evaluate if an official lightweight SIMD build publishes to npm.",
  },
] as const;

export function getEngineEvaluation(
  id: EngineEvaluationEntry["id"],
): EngineEvaluationEntry | undefined {
  return ENGINE_EVALUATIONS.find((entry) => entry.id === id);
}
