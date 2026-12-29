---
id: collisions
title: Collisions, Filtering & 3D KRB
section: Contacts, Constraints & Forces
order: 11
summary: 4-point persistent contact manifolds, categoryBits/maskBits filtering, 2-axis Coulomb friction, speculative margins, and 3D Kinematic Restitution Balancing.
tags: [collisions, contacts, manifold, friction, restitution, krb, filtering, speculative]
examples:
  - id: seven-box-stack
    label: Seven-Box Stack
  - id: spinning-oblique-bounce
    label: Spinning Oblique Bounce (KRB)
  - id: inclined-friction-ramp
    label: Inclined Friction Ramp
  - id: speculative-box-contacts
    label: Speculative Box Contacts
benchmarks:
  - id: elastic-sphere-bounce
    label: Elastic Sphere Bounce
  - id: friction-ramp
    label: Friction Ramp
api:
  - Body.setCCDEnabled
  - World.setMaxCCDSubSteps
  - World.setHasKrb
  - World.setSpeculativeMargin
  - World.setVelocityIterations
  - World.setPositionIterations
  - Fixture.categoryBits
  - Fixture.maskBits
---

# Collisions, Filtering & 3D KRB

Gearbox3D resolves solid contacts as **hard unilateral constraints** with up to **4 persistent manifold points** per fixture pair, warm-started across steps via `ContactID` feature matching, and paired with **2-axis coupled Coulomb friction** (`sFriction`, `kFriction`) and **3D Kinematic Restitution Balancing (KRB)**.

## Continuous collision detection

At 300 m/s a projectile travels 5 m in a 60 Hz tick. If both sampled poses miss a thin wall, discrete collision detection can miss the wall entirely. Add `ccd: true` to the body options or toggle `body.setCCDEnabled(true)` at runtime. Check the setting with `body.getCCDEnabled()`.

```ts exec
import gearbox, { BODY_TYPES, SHAPES } from "gearbox3d";

await gearbox.init({ mode: "st" });
const world = gearbox.createWorld();
world.setTimeStep(1 / 60);
world.setGravity(0, 0, 0);
world.setMaxCCDSubSteps(4);
world.createBody({
  shape: SHAPES.BOX, type: BODY_TYPES.FIXED_OBJECT,
  width: 0.1, height: 4, depth: 4, restitution: 0,
});
const ball = world.createBody({
  shape: SHAPES.SPHERE, radius: 0.2, x: -2.5, vx: 300,
  density: 1, restitution: 0, ccd: true,
});
world.step();
if (ball.x >= 0) throw new Error("Projectile crossed the wall");
world.destroy();
```

The sweep accounts for translation and rotation. At least one fixture must be convex. Against concave scenery, keep triangle meshes and heightfields on fixed bodies. Sensor overlaps still use discrete sampling.

The world budget defaults to four CCD splits per velocity substep. Inspect it with `world.getMaxCCDSubSteps()`. After the budget runs out, the whole world stops position integration at the next impact for the remainder of that velocity substep. CCD checks each enabled fixture against all fixtures, then rejects disjoint bounds. Rechecking motion after the solver can change joint timing. Start with CCD on fast bodies and measure your scene before raising the budget.

## Collision Filtering (`categoryBits` & `maskBits`)

Two fixtures `A` and `B` can collide if and only if BOTH bitmask checks pass:

```text
(A.categoryBits & B.maskBits) !== 0  &&  (B.categoryBits & A.maskBits) !== 0
```

Because `categoryBits` and `maskBits` are aggregated upward into 3D BVH internal nodes, non-interacting layers are pruned early in broadphase!

```ts exec
import gearbox, { BODY_TYPES, SHAPES } from "gearbox3d";

await gearbox.init({ mode: "st" });
const world = gearbox.createWorld();
world.setGravity(0, -9.81, 0);
world.setSpeculativeMargin(0.02);

const LAYER_FLOOR = 0x0001;
const LAYER_BALL_A = 0x0002;
const LAYER_BALL_B = 0x0004;

world.createBody({
  id: 1,
  type: BODY_TYPES.FIXED_OBJECT,
  shape: SHAPES.PLANE,
  categoryBits: LAYER_FLOOR,
  maskBits: LAYER_BALL_A | LAYER_BALL_B,
});

// Ball A and Ball B collide with floor, but pass cleanly through each other
const ballA = world.createBody({
  id: 2,
  type: BODY_TYPES.DYNAMIC_OBJECT,
  y: 2.0,
  shape: SHAPES.SPHERE,
  radius: 0.5,
  categoryBits: LAYER_BALL_A,
  maskBits: LAYER_FLOOR,
});
const ballB = world.createBody({
  id: 3,
  type: BODY_TYPES.DYNAMIC_OBJECT,
  y: 2.2,
  shape: SHAPES.SPHERE,
  radius: 0.5,
  categoryBits: LAYER_BALL_B,
  maskBits: LAYER_FLOOR,
});

for (let i = 0; i < 90; i++) world.step();
// Both settle onto the floor at y ≈ 0.5 m without colliding with each other
if (Math.abs(ballA.y - 0.5) > 0.08 || Math.abs(ballB.y - 0.5) > 0.08) {
  throw new Error(`Expected both filtered balls at y ≈ 0.5, got ${ballA.y}, ${ballB.y}`);
}
world.destroy();
```

## Defaults & Units

- `sFriction = 0.5`, `kFriction = 0.4` (dimensionless Coulomb coefficients, combined geometrically `sqrt(muA * muB)`).
- `restitution = 0.0` (dimensionless `[0, 1]`, combined via `max(eA, eB)`).
- `speculativeMargin = 0.01` m (`world.setSpeculativeMargin(m)`).
- `hasKrb = true` (`world.setHasKrb(bool)`).
- `categoryBits = 0x0001`, `maskBits = 0xFFFF`.

## View Lifetimes & Lifecycle

Changing `fixture.categoryBits` or `fixture.maskBits` updates the fixture SoA buffer immediately and takes effect in the next broadphase pass. Contact manifolds persist internally across steps while features remain within contact tolerance and are automatically pruned when bodies separate or are removed.

## Common Mistakes

- **Setting `maskBits` on only one side:** Filtering is symmetric; if `A` masks out `B`, neither collides with the other.
- **Using `restitution = 1.0` with `linearDamping > 0` and expecting exact energy conservation:** Damping dissipates kinetic energy every step; set `linearDamping: 0` and `angularDamping: 0` for pure elastic conservation tests.
- **Setting huge `speculativeMargin` (> 0.2 m):** Can create premature ghost contacts on nearby non-touching bodies; prefer `velocitySubSteps = 2` for fast objects.

## Performance Implications

Layer filtering via `categoryBits`/`maskBits` prunes entire BVH subtrees at zero narrowphase cost. In dense multi-body piles, graph coloring packs independent contacts into 4-wide Highway SIMD lanes automatically.
