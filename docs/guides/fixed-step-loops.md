---
id: fixed-step-loops
title: Fixed-Step Loops & Interpolation
section: Getting Started
order: 4
summary: Deterministic fixed-timestep accumulator pattern, render-pose interpolation with prevX..prevQw, and frame-clamp safeguards.
tags: [timestep, accumulator, interpolation, determinism, loop]
examples:
  - id: seven-box-stack
    label: Seven-Box Stack
  - id: spinning-oblique-bounce
    label: Spinning Oblique Bounce
benchmarks:
  - id: separated-free-fall
    label: Separated Free-Fall
api:
  - World.setTimeStep
  - World.step
  - Body.prevX
  - Body.prevY
  - Body.prevZ
  - Body.prevQw
---

# Fixed-Step Loops & Interpolation

Gearbox3D expects a constant simulation timestep `dt` (typically `1 / 60` s or `1 / 120` s). Varying `dt` every frame breaks warm-starting caches, spring damping ratios, and deterministic replays across 60 Hz, 120 Hz, and 144 Hz displays.

## Fixed-Timestep Accumulator Pattern

Clamp incoming wall-clock deltas (e.g., to `0.1` s) so background tab switches never trigger a spiral of death, step physics in fixed increments of `FIXED_DT`, and compute the interpolation fraction `alpha = accumulator / FIXED_DT` in `[0, 1]`:

```ts exec
import gearbox, { BODY_TYPES, SHAPES } from "gearbox3d";

await gearbox.init({ mode: "st" });
const world = gearbox.createWorld();
const FIXED_DT = 1 / 60;
world.setTimeStep(FIXED_DT);
world.setGravity(0, -9.81, 0);

const body = world.createBody({
  id: 1,
  type: BODY_TYPES.DYNAMIC_OBJECT,
  y: 10,
  shape: SHAPES.SPHERE,
  radius: 0.5,
  density: 1,
});

// Simulate a variable-rate display loop (~144 Hz frame deltas)
let accumulator = 0;
const frameDeltas = [0.007, 0.007, 0.007, 0.007, 0.007, 0.007];
for (const rawDt of frameDeltas) {
  accumulator += Math.min(rawDt, 0.1);
  while (accumulator >= FIXED_DT) {
    world.step();
    accumulator -= FIXED_DT;
  }
  const alpha = accumulator / FIXED_DT;
  const renderY = body.prevY + (body.y - body.prevY) * alpha;
  if (!Number.isFinite(renderY)) throw new Error("Non-finite interpolated pose");
}

if (!(body.prevY > body.y)) {
  throw new Error("Expected prevY snapshot to lead current y while falling");
}
world.destroy();
```

## Defaults & Units

- Default `dt`: `1 / 60` s (`world.setTimeStep(1 / 60)`).
- Maximum recommended frame delta clamp: `0.1` s (`6` physics steps per frame at `60 Hz`).
- `prevX`, `prevY`, `prevZ`, `prevQx`, `prevQy`, `prevQz`, `prevQw` are snapshotted in SI meters and unit quaternion components at the start of every `world.step()`.

## View Lifetimes & Lifecycle

`prevX..prevQw` live in the same dense `bodyFloats` SoA buffer as current poses (`BODY_PREV_X_OFFSET` through `BODY_PREV_QW_OFFSET`). Before the first `world.step()`, previous pose equals initial spawn pose. `Gearbox3DDebugRenderer.sync(alpha)` automatically performs linear position lerp and shortest-path quaternion slerp from `prev*` to current pose.

## Common Mistakes

- **Calling `world.setTimeStep(frameDelta)` every frame:** Causes spring stiffness (`frequencyHz`) and contact warm starting to drift between monitors.
- **Linearly interpolating quaternions without hemisphere sign flip (`dot < 0`):** Always negate the target quaternion when `dot(qPrev, qCurr) < 0` before slerp/nlerp so bodies take the shortest arc.
- **Unbounded accumulator catch-up after tab resume:** Always cap `rawDt` (e.g., `Math.min(rawDt, 0.1)`) so returning from an inactive tab cannot stall the main thread.

## Performance Implications

In single-threaded WASM mode with the same seed, body creation order, and fixed `dt`, Gearbox3D produces bit-exact deterministic trajectories across headless Node and Chromium. Keeping `FIXED_DT = 1 / 60` with `velocitySubSteps = 1` (or `2` for fast machinery) balances fidelity and CPU budget.
