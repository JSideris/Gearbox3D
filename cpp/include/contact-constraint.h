#pragma once

#include <cstdint>
#include "vec3.h"

class Body;
class Fixture;
struct SolverData;
struct ContactConstraint;

struct alignas(16) ContactSimdBatch {
    static constexpr int MAX_PTS = 4;

    alignas(16) float nx[4] = {}, ny[4] = {}, nz[4] = {};
    alignas(16) float t1x[4] = {}, t1y[4] = {}, t1z[4] = {};
    alignas(16) float t2x[4] = {}, t2y[4] = {}, t2z[4] = {};
    alignas(16) float imA[4] = {}, imB[4] = {};
    alignas(16) float iAxx[4] = {}, iAyy[4] = {}, iAzz[4] = {}, iAxy[4] = {}, iAxz[4] = {}, iAyz[4] = {};
    alignas(16) float iBxx[4] = {}, iByy[4] = {}, iBzz[4] = {}, iBxy[4] = {}, iBxz[4] = {}, iByz[4] = {};
    alignas(16) float sFric[4] = {}, kFric[4] = {};

    alignas(16) float rAx[MAX_PTS][4] = {}, rAy[MAX_PTS][4] = {}, rAz[MAX_PTS][4] = {};
    alignas(16) float rBx[MAX_PTS][4] = {}, rBy[MAX_PTS][4] = {}, rBz[MAX_PTS][4] = {};
    alignas(16) float nm[MAX_PTS][4] = {}, tm1[MAX_PTS][4] = {}, tm2[MAX_PTS][4] = {};
    alignas(16) float bias[MAX_PTS][4] = {};
    alignas(16) float depth[MAX_PTS][4] = {};
    alignas(16) float active[MAX_PTS][4] = {};
    alignas(16) float normalImpulse[MAX_PTS][4] = {};
    alignas(16) float tangentImpulse1[MAX_PTS][4] = {};
    alignas(16) float tangentImpulse2[MAX_PTS][4] = {};

    ContactConstraint* ptrs[4] = {nullptr, nullptr, nullptr, nullptr};
    SolverData* sA[4] = {nullptr, nullptr, nullptr, nullptr};
    SolverData* sB[4] = {nullptr, nullptr, nullptr, nullptr};
    int maxPts = 0;
    bool enableFriction = false;
};

// Persistent feature key for 4-point 3D manifold warm-starting.
struct ContactID {
    uint32_t key = 0;
    bool operator==(const ContactID& other) const { return key == other.key; }
};

// Single contact point inside a 3D persistent manifold.
// Designed for 2-axis friction (tangent1, tangent2) and 3D Kinematic Restitution Balancing (KRB).
struct ContactPoint {
    Vec3 point;          // World contact position
    Vec3 localAnchorA;   // Body A local contact anchor
    Vec3 localAnchorB;   // Body B local contact anchor
    Vec3 rA, rB;         // Moment arms from body centers
    float depth = 0.0f;  // Penetration depth (> 0 overlapping)
    float normalMass = 0.0f;
    float tangentMass1 = 0.0f;
    float tangentMass2 = 0.0f;
    float bias = 0.0f;
    float krbPositionScale = 1.0f;
    float normalImpulse = 0.0f;
    float tangentImpulse1 = 0.0f;
    float tangentImpulse2 = 0.0f;
    ContactID id;
};

struct ContactConstraint {
    static constexpr int MAX_MANIFOLD_POINTS = 4;

    Body* a = nullptr;
    Body* b = nullptr;
    Fixture* fA = nullptr;
    Fixture* fB = nullptr;

    Vec3 normal;    // Unit contact normal (from A to B)
    Vec3 tangent1;  // Orthonormal friction tangent basis 1
    Vec3 tangent2;  // Orthonormal friction tangent basis 2

    float restitution = 0.0f;
    float staticFriction = 0.5f;
    float kineticFriction = 0.3f;

    ContactPoint points[MAX_MANIFOLD_POINTS];
    int pointCount = 0;
    bool inIsland = false;

    struct SolverContext {
        void* a = nullptr;
        void* b = nullptr;
    } context;

    void buildTangentBasis();
    void preSolve(float dt, bool enableRestitution, bool enablePenetration, bool enableFriction, bool enableKrb);
    void solve(bool enableNormal, bool enableFriction, bool finalIteration = true);
    void solveFast(bool finalIteration = true);
    void solvePosition(bool reverse = false);

    static void preSolveSIMD(ContactConstraint** batch, float dt, bool enableRestitution, bool enablePenetration, bool enableFriction, bool enableKrb);
    static void solveFastSIMD(ContactConstraint** batch, bool finalIteration = true);
    static void preSolveBatchSIMD(ContactSimdBatch& batch, float dt, bool enableRestitution, bool enablePenetration, bool enableFriction, bool enableKrb);
    static void solveFastBatchSIMD(ContactSimdBatch& batch, bool writeBackImpulses = true);
};

struct StoredImpulse {
    ContactID id;
    Vec3 localAnchorA;
    Vec3 localAnchorB;
    float normalImpulse = 0.0f;
    float tangentImpulse1 = 0.0f;
    float tangentImpulse2 = 0.0f;
};

struct WarmStartData {
    static constexpr int MAX_STORED_IMPULSES = 16;
    StoredImpulse impulses[MAX_STORED_IMPULSES];
    int count = 0;
};
