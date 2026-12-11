#pragma once

#include <vector>
#include "contact-constraint.h"

class World;
class Fixture;

// 3D Narrowphase collision dispatch stub.
// Planned architecture:
//   - Fast analytical paths: Sphere-Sphere, Sphere-Box, Sphere-Plane, Box-Plane, Capsule-Sphere, Box-Box (SAT + 4-pt clipping)
//   - General convex path: GJK + EPA + Sutherland-Hodgman face clipping -> 4-point manifold reduction
//   - Concave static path: TriangleMesh / Heightfield midphase BVH -> per-triangle convex contacts
class CollisionSolver {
public:
    explicit CollisionSolver(World& world);

    // Returns true if fixtures A and B overlap (or lie within speculativeMargin),
    // appending a ContactConstraint to `outContacts` when rigid.
    bool solvePair(Fixture* fA, Fixture* fB, float dt, std::vector<ContactConstraint>& outContacts);

private:
    World& world;
};
