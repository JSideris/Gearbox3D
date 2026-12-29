#pragma once
#include "aabb.h"

class Fixture;

inline constexpr float SWEEP_TOLERANCE = 1e-5f;

struct SweepHit {
    float fraction = 1;
    Vec3 point;
    Vec3 normal; // From B toward A. Initial overlaps use a fallback direction.
};

// Motions are world-space body deltas (v * dt, omega * dt), not fixture deltas.
// The caller handles collision filtering. Initial overlaps return fraction zero.
Aabb sweptAabb(const Fixture& f, const Vec3& delta, const Vec3& angularDelta);
bool sweepFixtures(const Fixture& a, const Fixture& b,
                   const Vec3& deltaA, const Vec3& angularDeltaA,
                   const Vec3& deltaB, const Vec3& angularDeltaB, SweepHit& hit);
