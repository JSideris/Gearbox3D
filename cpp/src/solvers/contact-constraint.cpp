#include "contact-constraint.h"
#include "body.h"
#include <cmath>

void ContactConstraint::buildTangentBasis() {
    // Erin Catto's orthonormal basis construction from unit normal
    if (std::fabs(normal.x) >= 0.57735f) {
        tangent1 = Vec3(normal.y, -normal.x, 0.0f).normalized();
    } else {
        tangent1 = Vec3(0.0f, normal.z, -normal.y).normalized();
    }
    tangent2 = normal.cross(tangent1);
}

void ContactConstraint::preSolve(float dt, bool enableRestitution, bool enablePenetration, bool enableFriction, bool enableKrb) {
    (void)dt;
    (void)enableRestitution;
    (void)enablePenetration;
    (void)enableFriction;
    (void)enableKrb;
    // STUB: Compute 3D effective normal/tangent masses using body->getWorldInverseInertia(),
    // Baumgarte bias, restitution velocity bias, 3D Kinematic Restitution Balancing (KRB)
    // energy tax on position correction, and apply 4-point warm-start impulses.
    buildTangentBasis();
}

void ContactConstraint::solve(bool enableNormal, bool enableFriction) {
    (void)enableNormal;
    (void)enableFriction;
    // STUB: Scalar 3D sequential-impulse PGS normal + 2-axis Coulomb friction cone iteration.
}

void ContactConstraint::solveFast() {
    // STUB: Fast inner-loop PGS using SolverData* pointers in context.a / context.b.
}

void ContactConstraint::solvePosition() {
    // STUB: Non-linear position correction scaled by krbPositionScale.
}

void ContactConstraint::preSolveSIMD(ContactConstraint** batch, float dt, bool enableRestitution, bool enablePenetration, bool enableFriction, bool enableKrb) {
    // STUB: 4-wide Highway SIMD preSolve across graph-colored independent contacts.
    for (int i = 0; i < 4; ++i) {
        if (batch[i]) batch[i]->preSolve(dt, enableRestitution, enablePenetration, enableFriction, enableKrb);
    }
}

void ContactConstraint::solveFastSIMD(ContactConstraint** batch) {
    // STUB: 4-wide Highway SIMD velocity solve across graph-colored independent contacts.
    for (int i = 0; i < 4; ++i) {
        if (batch[i]) batch[i]->solveFast();
    }
}
