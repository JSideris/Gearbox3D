---
id: troubleshooting
title: Troubleshooting & Diagnostics
section: Diagnostics, Limits & Migration
order: 22
summary: Diagnosing tunneling, mass-ratio jitter, detached TypedArray views, opt-in read-only diagnostics getters, and deterministic reproduction reports.
tags: [troubleshooting, diagnostics, tunneling, jitter, detached-buffer, debugging]
examples:
  - id: speculative-box-contacts
    label: Speculative Box Contacts
  - id: heavy-on-light-stack
    label: Heavy-on-Light Stack
  - id: concave-corner-trap
    label: Concave Corner Trap
benchmarks:
  - id: heavy-on-light-stack
    label: Heavy-on-Light Stack
api:
  - World.setDiagnosticsEnabled
  - World.getDiagnosticsEnabled
  - World.getDiagnosticContacts
  - World.getDiagnosticIslands
  - World.setSpeculativeMargin
  - World.setVelocitySubSteps
---

# Troubleshooting & Diagnostics

When a 3D physics scene behaves unexpectedly, use Gearbox3D's opt-in read-only diagnostics and targeted solver knobs instead of ad-hoc velocity clamping or artificial damping.

## Common Symptoms & Fixes

| Symptom | Root Cause | Fix |
| --- | --- | --- |
| Fast thin body tunnels through a wall | Displacement `v * dt` exceeds thickness + `speculativeMargin` | Enable `body.setCCDEnabled(true)` for fast solid bodies. For sensors, test the path with `world.shapeCast()` or use smaller timesteps. |
| Stack squishes or jitters under heavy top load | Large mass ratio (`> 10:1`) under default iterations | Increase `world.setVelocityIterations(12)` and `world.setPositionIterations(4)`, or moderate mass ratios |
| `TypeError: Cannot perform ... on a detached ArrayBuffer` | Raw `Float32Array` cached across WASM heap growth | Read via `world.bodyFloats` / `Body` getters or call `world.ensureViews()` before accessing `.data` |
| Ballistic launch in water | Using default `density: 1` in `1000 kg/m³` water | Set realistic SI densities (`300–800 kg/m³` for hulls) |
| Events never fire | `wantsEvents` left `false` | Pass `wantsEvents: true` in `createBody()` options |

## Opt-In Read-Only Diagnostics

Enable read-only diagnostic snapshots to inspect live contact points, normals, penetration depths, and DFS islands without perturbing physics:

```ts exec
import gearbox, { BODY_TYPES, SHAPES } from "gearbox3d";

await gearbox.init({ mode: "st" });
const world = gearbox.createWorld();
world.setGravity(0, -9.81, 0);
world.setDiagnosticsEnabled(true);

world.createBody({ id: 1, type: BODY_TYPES.FIXED_OBJECT, shape: SHAPES.PLANE });
world.createBody({
  id: 2,
  type: BODY_TYPES.DYNAMIC_OBJECT,
  y: 0.55,
  shape: SHAPES.BOX,
  width: 1,
  height: 1,
  depth: 1,
  canSleep: false,
});

for (let i = 0; i < 20; i++) world.step();
const contacts = world.getDiagnosticContacts();
const islands = world.getDiagnosticIslands();
if (contacts.length === 0 || islands.length === 0) {
  throw new Error("Expected diagnostic contacts and islands");
}

world.setDiagnosticsEnabled(false);
world.destroy();
```

## Defaults & Units

- `diagnosticsEnabled`: `false` by default (`world.setDiagnosticsEnabled(true)` enables collection).
- Contact depths in `DiagnosticContactPoint` are in **meters**, impulses in **N·s**, positions in world **meters**.

## View Lifetimes & Lifecycle

`getDiagnosticContacts()`, `getDiagnosticIslands()`, `getDiagnosticBvhNodes()`, and `getDiagnosticInertiaAxes()` return fresh JS arrays populated from internal diagnostic TypedArrays synchronized on every call. They return `[]` immediately when `diagnosticsEnabled` is `false`.

## Common Mistakes

- **Debugging without fixed `dt` and fixed seed:** Always reproduce bugs with a fixed timestep (`1/60`) and deterministic seed; in Examples you can copy a repro URL or download a JSON repro report directly.
- **Disabling KRB to hide jitter:** Turning off KRB hides nothing and causes elastic energy blowup; inspect contacts and mass ratios instead.

## Performance Implications

Opt-in diagnostics have zero overhead when disabled (`false`). Enable them in editor overlays, automated tests, or while stepping paused frames, and disable them for production frame loops.
