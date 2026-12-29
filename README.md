# Gearbox3D

Web-first 3D rigid-body physics engine with a C++17 / WebAssembly SIMD core and a zero-copy TypeScript API designed as the 3D sibling to **Gearbox2D**.

Part of [Gearbox Physics](https://gearboxphysics.com/), alongside [Gearbox2D](https://gearboxphysics.com/2d/).

Software: [ISC License](LICENSE). Name and logo: [trademark policy](TRADEMARKS.md). Third-party notices: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

> **Status:** Engine Phases 0–4 and the interactive website are implemented and verified across native C++ GTest (MT & ST), Jest TypeScript unit suites, real-WASM smoke tests, cross-engine benchmarks, and headless/Playwright site checks. Analytical + GJK/EPA + face-clipping narrowphase, 4-point persistent manifolds, 2-axis Coulomb friction, interleaved PGS solving, 3D Kinematic Restitution Balancing (KRB) with `world.setHasKrb()` ablation, DFS islands & sleep/wake propagation, 4-wide Highway SIMD with scalar diagnostic parity, Emscripten ST/MT WASM builds, `ShapePool` (`ConvexHull`, `TriangleMesh`, `Heightfield`), seven joint types (`Fixed`, `Hinge`, `BallSocket`, `Distance`, `Spring`, `Slider`, `Gear`), 3D buoyancy & aerodynamics, `ForceField`s, zero-copy BVH & batched spatial queries, opt-in read-only diagnostics, and `Gearbox3DDebugRenderer` are live and tested.

## Flight loads and breakable mounts

After `npm run build`, serve the checkout with `npx esbuild --servedir=. --serve=127.0.0.1:8872`.
Open the [tail mount experiment](http://127.0.0.1:8872/examples/breakable-aircraft.html).
Compare zero and positive elevator deflection, then rewind and increase the mount strength.
The [shared simulation](examples/aircraft.mjs) uses the same physics in the browser and WASM tests.

| Operation | Runnable Node example |
| --- | --- |
| Average reactions across solver intervals | [Joint reactions](examples/joint-reactions.mjs) |
| Suspend and resume a vehicle | [Body exclusion](examples/body-exclusion.mjs) |
| Check angular coupling in an asymmetric vehicle | [Compound inertia](examples/compound-inertia.mjs) |
| Drain an offset tank in place | [Mass properties](examples/mass-properties.mjs) |
| Account for opposing forces and pure torque | [Load reporting](examples/load-reporting.mjs) |
| Measure force and bending at a rigid attachment | [Fixed mount](examples/fixed-mount.mjs) |
| Report overloads or detach after a shock | [Breakable joints](examples/breakable-joints.mjs) |
| Move a panel and measure lift | [Control surfaces](examples/control-surfaces.mjs) |
| Drive a flap and measure landing leg work | [Position servos](examples/servo.mjs) |
| Trace water loads through pontoon separation and replay | [Float loads](examples/float-loads.mjs) |

Run each file with Node from the built checkout. Rebuild TypeScript and WASM together after upgrading.
Local inertia now includes all six symmetric components. Regenerate saved snapshots with the same
engine build and recheck any reaction thresholds calibrated with multiple velocity substeps.

## Upgrading from 0.1.x

Rebuild the TypeScript and WASM outputs together. Existing worlds keep discrete stepping by default.

- For high-speed objects, [enable swept CCD](docs/guides/collisions.md#continuous-collision-detection) or [cast a convex shape](docs/guides/queries.md#shape-casts) before moving.
- For damage and load measurements, [enable contact reporting](docs/guides/events.md#contact-reporting). The collision-start impulse now includes all velocity substeps for the fixture pair. Recheck thresholds previously tuned to a single substep.
- For rewind and prediction, [save or clone a world](docs/guides/lifecycle.md#world-snapshots) between steps. Keep application state alongside each physics snapshot.

After `npm run build`, open [Impact replay](examples/impact-replay.html) in a browser. Compare discrete and swept impacts at 300 m/s, switch to the aircraft and rewind to the saved approach.

## Design Goals

1. **Instant familiarity for Gearbox2D developers** — Same `gearbox.init()`, `createWorld()`, `createBody()`, `createFixture()`, zero-copy `BufferView`/`RowView`, ID defragmentation, event callbacks, spatial queries, and fluid/aero ergonomics.
2. **Web-first performance** — Single-pass Sequential Impulse / PGS pipeline, dense Structure-of-Arrays (SoA) memory, WASM SIMD128 via Google Highway, optional `SharedArrayBuffer` multithreading, and zero-copy GPU-ready TypedArray views.
3. **Physical fidelity without fake energy** — General, constraint-class rules anchored by **3D Kinematic Restitution Balancing (KRB)**, 3D buoyancy, and 3D aerodynamics.

## Quick Start

```bash
# Install TypeScript / test dev dependencies
npm install

# Build native C++ tests (MT & ST)
make test
make test-st

# Build Emscripten WASM (ST + MT)
npm run build:cpp

# Build TypeScript + standalone CDN bundle
npm run build:ts
npm run build:standalone

# Run full test suite (C++ GTest + Jest + real WASM smoke test)
npm test
```

## API Preview (Gearbox2D Symmetry)

```ts
import gearbox from "gearbox3d";

await gearbox.init({ mode: "auto" }); // auto-selects MT (pthreads) or ST
const world = gearbox.createWorld();
world.setGravity(0, -9.81, 0);

const box = world.createBody({
  id: 1,
  x: 0, y: 5, z: 0,
  shape: gearbox.shapes.BOX,
  width: 1, height: 1, depth: 1,
  density: 1.0,
});

box.applyImpulse(0, 10, 0);
world.step();

// Zero-copy reads straight from the WASM SoA heap:
console.log(box.x, box.y, box.z, box.qx, box.qy, box.qz, box.qw);
world.destroy();
```

## Documentation

Browse the searchable documentation portal, generated API reference, interactive parameter playground, and live showcases at the [Gearbox3D Project Website](https://gearboxphysics.com/3d/), or read the versioned Markdown guides directly:

- **Getting Started:** [Overview & Gearbox2D Parity](docs/overview.md) · [Installation & Bundlers](docs/guides/installation.md) · [Your First World](docs/guides/first-world.md) · [Fixed-Step Loops](docs/guides/fixed-step-loops.md)
- **Conventions & Core:** [Units & Scale](docs/guides/units.md) · [Quaternions & Transforms](docs/guides/quaternions.md) · [Lifecycle & Slot Management](docs/guides/lifecycle.md) · [Bodies](docs/guides/bodies.md) · [Fixtures & Compound Bodies](docs/guides/fixtures.md) · [Shapes & ShapePool](docs/guides/shapes.md)
- **Contacts, Constraints & Forces:** [Collisions & 3D KRB](docs/guides/collisions.md) · [Events & Sensors](docs/guides/events.md) · [Joints & Constraints](docs/guides/joints.md) · [Forces, Impulses & ForceFields](docs/guides/forces.md) · [3D Buoyancy & Aerodynamics](docs/guides/fluids.md) · [Spatial Queries & Raycasts](docs/guides/queries.md)
- **Architecture & Integration:** [Rendering & Debug Renderer](docs/guides/rendering.md) · [WASM Memory & SoA Slots](docs/architecture-wasm-memory.md) · [3D Simulation Pipeline](docs/architecture-pipeline.md) · [Threading (ST vs MT)](docs/guides/threading.md) · [Performance & SIMD](docs/guides/performance.md)
- **Diagnostics & Status:** [Troubleshooting & Diagnostics](docs/guides/troubleshooting.md) · [Current Limitations](docs/guides/limitations.md) · [Migrating from Gearbox2D](docs/guides/migration-gearbox2d.md) · [Implementation Roadmap](docs/roadmap.md) · [Engineering & Agent Policy](AGENTS.md)

## License

ISC © 2026 Joshua Sideris. See [LICENSE](LICENSE).

Name and logo are covered by the [trademark policy](TRADEMARKS.md). Third-party licenses for bundled dependencies are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
