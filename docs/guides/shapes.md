---
id: shapes
title: Shapes & ShapePool
section: Conventions & Core
order: 10
summary: Analytical primitives (POINT, SPHERE, BOX, CAPSULE, CYLINDER, PLANE) and pooled 3D geometry (CONVEX_HULL, TRIANGLE_MESH, HEIGHTFIELD) managed via ShapePool handles.
tags: [shapes, sphere, box, capsule, cylinder, plane, convex-hull, triangle-mesh, heightfield, shapepool]
examples:
  - id: terrain-and-shapes
    label: Terrain & Pooled Shapes
  - id: heightfield-bowl-cascade
    label: Heightfield Bowl Cascade
  - id: triangle-seam-traversal
    label: Triangle Seam Traversal
  - id: off-center-hull-normals
    label: Off-Center Convex Hull Normals
benchmarks:
  - id: coplanar-seam-traversal
    label: Coplanar Seam Traversal
api:
  - SHAPES
  - World.createConvexHullShape
  - World.createTriangleMeshShape
  - World.createHeightfieldShape
  - World.releaseShape
  - World.getShapeDescriptor
---

# Shapes & ShapePool

Gearbox3D supports 9 shape types split cleanly between **inline analytical primitives** (zero extra allocation) and **pooled 3D geometry** stored in `World::shapePool` and referenced by integer `shapeHandle`.

| Constant | Kind | Dynamic? | Required Parameters |
| --- | --- | --- | --- |
| `SHAPES.POINT` | Analytical | Yes | None (zero-radius particle) |
| `SHAPES.SPHERE` | Analytical | Yes | `radius` (m) |
| `SHAPES.BOX` | Analytical | Yes | `width, height, depth` or `hx, hy, hz` (m) |
| `SHAPES.CAPSULE` | Analytical | Yes | `radius`, `halfHeight` (Y-axis cylinder half-length, total height `2*(halfHeight + radius)`) |
| `SHAPES.CYLINDER` | Analytical | Yes | `radius`, `halfHeight` (Y-axis half-height, total height `2*halfHeight`) |
| `SHAPES.PLANE` | Analytical | Fixed only | `nx, ny, nz` unit normal (default `(0, 1, 0)`) |
| `SHAPES.CONVEX_HULL` | `ShapePool` | Yes | `shapeHandle` from `world.createConvexHullShape(vertices)` |
| `SHAPES.TRIANGLE_MESH` | `ShapePool` | Fixed only | `shapeHandle` from `world.createTriangleMeshShape(vertices, indices)` |
| `SHAPES.HEIGHTFIELD` | `ShapePool` | Fixed only | `shapeHandle` from `world.createHeightfieldShape(rows, cols, cellSizeX, cellSizeZ, heights)` |

## Creating Pooled 3D Shapes

```ts exec
import gearbox, { BODY_TYPES, SHAPES } from "gearbox3d";

await gearbox.init({ mode: "st" });
const world = gearbox.createWorld();
world.setGravity(0, -9.81, 0);

// 1. Static 3x3 heightfield bowl
const heights = [
  1.0, 0.5, 1.0,
  0.5, 0.0, 0.5,
  1.0, 0.5, 1.0,
];
const hfHandle = world.createHeightfieldShape(3, 3, 2.0, 2.0, heights);
const terrain = world.createBody({
  id: 1,
  type: BODY_TYPES.FIXED_OBJECT,
  shape: SHAPES.HEIGHTFIELD,
  shapeHandle: hfHandle,
});

// 2. Dynamic convex hull (regular octahedron)
const octaVerts = [
  0.6, 0, 0,  -0.6, 0, 0,
  0, 0.6, 0,   0, -0.6, 0,
  0, 0, 0.6,   0, 0, -0.6,
];
const hullHandle = world.createConvexHullShape(octaVerts);
const hullBody = world.createBody({
  id: 2,
  type: BODY_TYPES.DYNAMIC_OBJECT,
  y: 3.0,
  shape: SHAPES.CONVEX_HULL,
  shapeHandle: hullHandle,
  density: 1.5,
});

for (let i = 0; i < 90; i++) world.step();
if (!(hullBody.y > 0.2 && hullBody.y < 3.0)) {
  throw new Error(`Unexpected hull height on heightfield: ${hullBody.y}`);
}

// Release pooled shape handles only after removing bodies that reference them
world.removeBody(hullBody);
world.removeBody(terrain);
world.releaseShape(hullHandle);
world.releaseShape(hfHandle);
world.destroy();
```

## Defaults & Units

- `SHAPES.CAPSULE` and `SHAPES.CYLINDER` are aligned along local `+Y`; `halfHeight` is in meters.
- `createHeightfieldShape(rows, cols, cellSizeX, cellSizeZ, heights)` centers the grid horizontally at `(0, y, 0)` with `rows * cols` elevation samples in meters.
- `createConvexHullShape(vertices)` accepts a flat `Float32Array` or `number[]` of `[x0, y0, z0, ...]` vertices and computes outward-facing convex hull faces automatically.

## View Lifetimes & Lifecycle

`ShapePool` stores pooled geometry inside the C++ `World`. Keep a handle alive while any live fixture references it; call `world.releaseShape(handle)` only **after** removing the fixtures/bodies that reference it (or let `world.clear()` / `world.destroy()` release all pooled shapes automatically).

## Common Mistakes

- **Attaching `TRIANGLE_MESH` or `HEIGHTFIELD` to a `DYNAMIC_OBJECT`:** Concave terrain meshes are static-only (`FIXED_OBJECT`); use `CONVEX_HULL` or multi-box compounds for dynamic objects.
- **Calling `world.releaseShape(handle)` while fixtures still use it:** Releasing a pooled shape immediately frees its entry in `ShapePool`, causing live fixtures referencing that handle to lose their geometry. Always remove referencing bodies first.

## Performance Implications

Analytical primitives (`SPHERE`, `BOX`, `PLANE`) take dedicated analytical narrowphase fast paths. `CONVEX_HULL`, `CAPSULE`, and `CYLINDER` use GJK/EPA + face clipping; `TRIANGLE_MESH` and `HEIGHTFIELD` build internal midphase acceleration structures so queries touch only local triangles near each dynamic AABB.
