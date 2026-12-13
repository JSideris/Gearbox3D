# Gearbox3D

Web-first 3D rigid-body physics engine with a C++17 / WebAssembly SIMD core and a zero-copy TypeScript API designed as the 3D sibling to **Gearbox2D**.

Software: [ISC License](LICENSE). Name and logo: [trademark policy](TRADEMARKS.md). Third-party notices: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

> **Status:** Architectural foundation & vertical-slice scaffold. Dense SoA memory slots, Emscripten ST/MT WASM builds, Highway 4-wide SIMD integration, 3D BVH broadphase, ID defragmentation, and the Gearbox2D-aligned TypeScript wrapper are live and tested. Narrowphase 3D contact generation, PGS/KRB constraint math, joints, and 3D fluid dynamics are wired as stubs ready for phased implementation.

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
```

## Documentation

- [Overview & Gearbox2D Parity](docs/overview.md)
- [WASM Memory, SoA Slots & ShapePool](docs/architecture-wasm-memory.md)
- [3D Simulation Pipeline, KRB & Fluid Dynamics](docs/architecture-pipeline.md)
- [Implementation Roadmap](docs/roadmap.md)
- [Engineering & Agent Policy](AGENTS.md)

## License

ISC © 2026 Joshua Sideris. See [LICENSE](LICENSE).

Name and logo are covered by the [trademark policy](TRADEMARKS.md). Third-party licenses for bundled dependencies are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

