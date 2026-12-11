#include "collision-solver.h"
#include "world.h"
#include "fixture.h"
#include "body.h"

CollisionSolver::CollisionSolver(World& world) : world(world) {}

bool CollisionSolver::solvePair(Fixture* fA, Fixture* fB, float dt, std::vector<ContactConstraint>& outContacts) {
    (void)dt;
    (void)outContacts;
    if (!fA || !fB || !fA->body || !fB->body) return false;
    if (fA->body == fB->body) return false;
    if (fA->body->isCollisionDisabledWith(fB->body->id)) return false;

    // STUB: 3D Narrowphase collision detection goes here.
    // Planned dispatch:
    //   1. Fast analytical pairs: Sphere-Sphere, Sphere-Plane, Sphere-Box, Box-Plane, Capsule-Sphere, Box-Box SAT + clipping
    //   2. General convex shapes: GJK + EPA + Sutherland-Hodgman face clipping -> up to 4 manifold points
    //   3. Static concave shapes: TriangleMesh / Heightfield midphase BVH
    //   4. Speculative contacts within world.speculativeMargin
    return false;
}
