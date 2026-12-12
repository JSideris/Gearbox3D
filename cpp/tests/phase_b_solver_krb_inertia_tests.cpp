#include <gtest/gtest.h>
#include <cmath>
#include <vector>
#include "world.h"
#include "body.h"
#include "fixture.h"
#include "joint.h"
#include "contact-constraint.h"

namespace {

MockVal makePlaneOpts(float y, float rest = 0.0f, float sFric = 0.6f, float kFric = 0.5f) {
    MockVal o;
    o["type"] = static_cast<int>(ObjectType::FIXED_OBJECT);
    o["x"] = 0.0f; o["y"] = y; o["z"] = 0.0f;
    o["shape"] = static_cast<int>(ObjectShape::PLANE);
    o["nx"] = 0.0f; o["ny"] = 1.0f; o["nz"] = 0.0f;
    o["restitution"] = rest;
    o["sFriction"] = sFric;
    o["kFriction"] = kFric;
    return o;
}

MockVal makeBoxOpts(float x, float y, float z, float w, float h, float d,
                    float rest = 0.0f, float sFric = 0.6f, float kFric = 0.5f,
                    bool canSleep = false, ObjectType type = ObjectType::DYNAMIC_OBJECT) {
    MockVal o;
    o["type"] = static_cast<int>(type);
    o["x"] = x; o["y"] = y; o["z"] = z;
    o["shape"] = static_cast<int>(ObjectShape::BOX);
    o["width"] = w; o["height"] = h; o["depth"] = d;
    o["density"] = 1.0f;
    o["restitution"] = rest;
    o["sFriction"] = sFric;
    o["kFriction"] = kFric;
    o["canSleep"] = canSleep;
    return o;
}

float computeRigidBodyMechanicalEnergy(const Body* b, float gravityMag) {
    const float m = b->getMass();
    const Vec3 v = b->getVelocity();
    const Vec3 w = b->getAngularVelocity();
    const Quat q = b->getOrientation();
    const Vec3 invI = b->getLocalInverseInertia();
    const Vec3 wLocal = q.inverseRotate(w);

    float rotKE = 0.0f;
    if (invI.x > 1e-8f) rotKE += 0.5f * (wLocal.x * wLocal.x) / invI.x;
    if (invI.y > 1e-8f) rotKE += 0.5f * (wLocal.y * wLocal.y) / invI.y;
    if (invI.z > 1e-8f) rotKE += 0.5f * (wLocal.z * wLocal.z) / invI.z;

    const float linKE = 0.5f * m * v.magnitudeSquared();
    const float potE = m * gravityMag * b->getY();
    return potE + linKE + rotKE;
}

Quat eulerXYZ(float rx, float ry, float rz) {
    Quat qx = Quat::fromAxisAngle({1.0f, 0.0f, 0.0f}, rx);
    Quat qy = Quat::fromAxisAngle({0.0f, 1.0f, 0.0f}, ry);
    Quat qz = Quat::fromAxisAngle({0.0f, 0.0f, 1.0f}, rz);
    return (qz * qy * qx).normalized();
}

} // namespace

// ============================================================================
// 1. 3D Rotational & Oblique KRB Energy Conservation + Ablation
// ============================================================================

TEST(PhaseBSolverKrbInertiaTests, ObliqueTiltedBoxElasticBounceConservesEnergyUnderKrb) {
    World world;
    world.setGravity(0.0f, -9.81f, 0.0f);
    world.setTimeStep(1.0f / 60.0f);
    world.setHasKrb(true);

    world.createBody(1, makePlaneOpts(0.0f, 1.0f, 0.0f, 0.0f));

    Quat q0 = eulerXYZ(0.35f, 0.20f, 0.45f);
    auto boxOpt = makeBoxOpts(0.0f, 4.0f, 0.0f, 1.5f, 0.6f, 0.8f, 1.0f, 0.0f, 0.0f, false);
    boxOpt["qx"] = q0.x; boxOpt["qy"] = q0.y; boxOpt["qz"] = q0.z; boxOpt["qw"] = q0.w;
    world.createBody(2, boxOpt);

    Body* brick = world.getBody(2);
    const float initEnergy = computeRigidBodyMechanicalEnergy(brick, 9.81f);
    float peakEnergy = 0.0f;
    float minEnergy = initEnergy;
    bool bounced = false;
    float maxYAfterBounce = 0.0f;

    for (int step = 0; step < 450; ++step) {
        world.step();
        if (brick->getVelocity().y > 0.5f) bounced = true;
        if (bounced && brick->getY() > maxYAfterBounce) {
            maxYAfterBounce = brick->getY();
        }
        float e = computeRigidBodyMechanicalEnergy(brick, 9.81f);
        peakEnergy = std::max(peakEnergy, e);
        minEnergy = std::min(minEnergy, e);
    }

    EXPECT_TRUE(bounced);
    EXPECT_LE(peakEnergy, initEnergy * 1.03f);
    EXPECT_GT(minEnergy, initEnergy * 0.65f);
    EXPECT_GT(maxYAfterBounce, 2.0f);
}

TEST(PhaseBSolverKrbInertiaTests, SpinningObliqueBoxElasticBounceConservesEnergyUnderKrb) {
    World world;
    world.setGravity(0.0f, -9.81f, 0.0f);
    world.setTimeStep(1.0f / 60.0f);
    world.setHasKrb(true);

    world.createBody(1, makePlaneOpts(0.0f, 1.0f, 0.0f, 0.0f));

    Quat q0 = eulerXYZ(0.4f, -0.3f, 0.55f);
    auto boxOpt = makeBoxOpts(0.0f, 3.5f, 0.0f, 1.4f, 0.5f, 0.9f, 1.0f, 0.0f, 0.0f, false);
    boxOpt["qx"] = q0.x; boxOpt["qy"] = q0.y; boxOpt["qz"] = q0.z; boxOpt["qw"] = q0.w;
    boxOpt["wx"] = 2.0f; boxOpt["wy"] = 3.0f; boxOpt["wz"] = -1.5f;
    world.createBody(2, boxOpt);

    Body* brick = world.getBody(2);
    const float initEnergy = computeRigidBodyMechanicalEnergy(brick, 9.81f);
    float peakEnergy = 0.0f;
    float minEnergy = initEnergy;

    for (int step = 0; step < 450; ++step) {
        world.step();
        float e = computeRigidBodyMechanicalEnergy(brick, 9.81f);
        peakEnergy = std::max(peakEnergy, e);
        minEnergy = std::min(minEnergy, e);
    }

    EXPECT_LE(peakEnergy, initEnergy * 1.03f);
    EXPECT_GT(minEnergy, initEnergy * 0.65f);
}

TEST(PhaseBSolverKrbInertiaTests, ObliqueTiltedBoxElasticBounceGainsEnergyWithoutKrb) {
    World world;
    world.setGravity(0.0f, -9.81f, 0.0f);
    world.setTimeStep(1.0f / 60.0f);
    world.setHasKrb(false);

    world.createBody(1, makePlaneOpts(0.0f, 1.0f, 0.0f, 0.0f));

    Quat q0 = eulerXYZ(0.35f, 0.20f, 0.45f);
    auto boxOpt = makeBoxOpts(0.0f, 4.0f, 0.0f, 1.5f, 0.6f, 0.8f, 1.0f, 0.0f, 0.0f, false);
    boxOpt["qx"] = q0.x; boxOpt["qy"] = q0.y; boxOpt["qz"] = q0.z; boxOpt["qw"] = q0.w;
    world.createBody(2, boxOpt);

    Body* brick = world.getBody(2);
    const float initEnergy = computeRigidBodyMechanicalEnergy(brick, 9.81f);
    float peakEnergy = 0.0f;

    for (int step = 0; step < 450; ++step) {
        world.step();
        float e = computeRigidBodyMechanicalEnergy(brick, 9.81f);
        peakEnergy = std::max(peakEnergy, e);
    }

    // Ablation: without KRB, elastic bounces inject artificial energy above initial E
    EXPECT_GT(peakEnergy, initEnergy * 1.03f);
}

// ============================================================================
// 2. Tall-Stack Stability (7 Boxes) & Zero Lateral Drift
// ============================================================================

TEST(PhaseBSolverKrbInertiaTests, SevenBoxTallStackRemainsStable) {
    World world;
    world.setGravity(0.0f, -9.81f, 0.0f);
    world.setTimeStep(1.0f / 60.0f);
    world.setVelocityIterations(10);
    world.setPositionIterations(4);

    world.createBody(1, makePlaneOpts(0.0f, 0.0f, 0.7f, 0.6f));
    constexpr int N = 7;
    for (int i = 0; i < N; ++i) {
        world.createBody(10 + i, makeBoxOpts(0.0f, 0.5f + static_cast<float>(i), 0.0f,
                                             1.0f, 1.0f, 1.0f, 0.0f, 0.7f, 0.6f, false));
    }

    for (int step = 0; step < 300; ++step) {
        world.step();
    }

    for (int i = 0; i < N; ++i) {
        Body* b = world.getBody(10 + i);
        EXPECT_LT(std::fabs(b->getX()), 0.12f) << "Box " << i << " drifted in X";
        EXPECT_LT(std::fabs(b->getZ()), 0.12f) << "Box " << i << " drifted in Z";
    }

    Body* top = world.getBody(10 + N - 1);
    EXPECT_NEAR(top->getY(), 6.5f, 0.15f);
    EXPECT_LT(top->getVelocity().magnitude(), 0.25f);
}

// ============================================================================
// 3. Decouple Joint Position Correction from hasPenetrationResolution
// ============================================================================

TEST(PhaseBSolverKrbInertiaTests, JointPositionCorrectionIndependentOfPenetrationResolution) {
    World world;
    world.setGravity(0.0f, 0.0f, 0.0f);
    world.setTimeStep(1.0f / 60.0f);
    world.setVelocityIterations(8);
    world.setPositionIterations(4);
    world.setHasPenetrationResolution(false);

    // Part A1: BallSocketJoint with large initial position error (1.0 m)
    MockVal anchor1;
    anchor1["type"] = static_cast<int>(ObjectType::FIXED_OBJECT);
    anchor1["x"] = 0.0f; anchor1["y"] = 0.0f; anchor1["z"] = 0.0f;
    anchor1["shape"] = static_cast<int>(ObjectShape::SPHERE);
    anchor1["radius"] = 0.1f;
    anchor1["categoryBits"] = 0u; anchor1["maskBits"] = 0u;
    world.createBody(1, anchor1);

    MockVal bob1;
    bob1["x"] = 1.0f; bob1["y"] = 0.0f; bob1["z"] = 0.0f;
    bob1["shape"] = static_cast<int>(ObjectShape::SPHERE);
    bob1["radius"] = 0.1f; bob1["canSleep"] = false;
    bob1["categoryBits"] = 0u; bob1["maskBits"] = 0u;
    world.createBody(2, bob1);
    world.createBallSocketJoint(100, 1, 2, 0.0f, 0.0f, 0.0f, 0.0f, 0.0f, 0.0f);

    // Part A2: DistanceJoint with initial separation 3.0 m vs target length 1.0 m
    MockVal anchor2 = anchor1;
    anchor2["x"] = 5.0f;
    world.createBody(3, anchor2);

    MockVal bob2 = bob1;
    bob2["x"] = 8.0f;
    world.createBody(4, bob2);
    world.createDistanceJoint(101, 3, 4, 0.0f, 0.0f, 0.0f, 0.0f, 0.0f, 0.0f, 1.0f);

    // Part B: Two overlapping dynamic spheres at y=10 (overlap = 0.5 m, zero velocity)
    MockVal sA;
    sA["x"] = 0.0f; sA["y"] = 10.0f; sA["z"] = 0.0f;
    sA["shape"] = static_cast<int>(ObjectShape::SPHERE);
    sA["radius"] = 0.5f; sA["restitution"] = 0.0f; sA["canSleep"] = false;
    world.createBody(5, sA);

    MockVal sB = sA;
    sB["x"] = 0.5f;
    world.createBody(6, sB);

    for (int i = 0; i < 30; ++i) {
        world.step();
    }

    // Joints MUST have corrected position drift despite hasPenetrationResolution == false
    float ballSocketErr = (world.getBody(2)->getPosition() - world.getBody(1)->getPosition()).magnitude();
    EXPECT_LT(ballSocketErr, 0.05f);

    float distErr = std::fabs((world.getBody(4)->getPosition() - world.getBody(3)->getPosition()).magnitude() - 1.0f);
    EXPECT_LT(distErr, 0.05f);

    // Overlapping contact MUST have skipped position correction (separation remains near 0.5 m)
    float sphereSep = (world.getBody(6)->getPosition() - world.getBody(5)->getPosition()).magnitude();
    EXPECT_LT(sphereSep, 0.55f);
}

// ============================================================================
// 4. Rotated-Fixture Compound Inertia & Exact Tetrahedral ConvexHull Inertia
// ============================================================================

TEST(PhaseBSolverKrbInertiaTests, RotatedFixtureInertiaMatchesPrincipalAxes) {
    World world;

    const float w = 4.0f, h = 0.2f, d = 0.2f, density = 1.0f;
    const float mass = w * h * d * density;
    const float IxUnrot = (1.0f / 12.0f) * mass * (h * h + d * d);
    const float IyUnrot = (1.0f / 12.0f) * mass * (w * w + d * d);
    const float IzUnrot = (1.0f / 12.0f) * mass * (w * w + h * h);

    // Rotate 90 degrees around Z: local X maps to body Y, local Y maps to body -X
    Quat rotZ90 = Quat::fromAxisAngle({0.0f, 0.0f, 1.0f}, 3.14159265358979323846f * 0.5f);

    MockVal opt;
    opt["type"] = static_cast<int>(ObjectType::DYNAMIC_OBJECT);
    opt["shape"] = static_cast<int>(ObjectShape::BOX);
    opt["width"] = w; opt["height"] = h; opt["depth"] = d;
    opt["density"] = density;
    opt["localQx"] = rotZ90.x;
    opt["localQy"] = rotZ90.y;
    opt["localQz"] = rotZ90.z;
    opt["localQw"] = rotZ90.w;
    world.createBody(1, opt);

    Body* rod = world.getBody(1);
    EXPECT_NEAR(rod->getMass(), mass, 1e-5f);
    Vec3 invI = rod->getLocalInverseInertia();

    // Ix and Iy MUST swap cleanly
    EXPECT_NEAR(invI.x, 1.0f / IyUnrot, 1e-3f);
    EXPECT_NEAR(invI.y, 1.0f / IxUnrot, 1e-2f);
    EXPECT_NEAR(invI.z, 1.0f / IzUnrot, 1e-3f);

    // Compound body: add a second identical rod rotated 90° around Z at localX = 2.0
    MockVal f2;
    f2["shape"] = static_cast<int>(ObjectShape::BOX);
    f2["width"] = w; f2["height"] = h; f2["depth"] = d;
    f2["density"] = density;
    f2["localX"] = 2.0f;
    f2["localQx"] = rotZ90.x; f2["localQy"] = rotZ90.y; f2["localQz"] = rotZ90.z; f2["localQw"] = rotZ90.w;
    world.createFixture(1, 200, f2, true);

    const float expectedIx = 2.0f * IyUnrot;
    const float expectedIy = 2.0f * IxUnrot + mass * (2.0f * 2.0f);
    const float expectedIz = 2.0f * IzUnrot + mass * (2.0f * 2.0f);
    Vec3 compInvI = rod->getLocalInverseInertia();
    EXPECT_NEAR(rod->getMass(), 2.0f * mass, 1e-5f);
    EXPECT_NEAR(compInvI.x, 1.0f / expectedIx, 1e-3f);
    EXPECT_NEAR(compInvI.y, 1.0f / expectedIy, 1e-3f);
    EXPECT_NEAR(compInvI.z, 1.0f / expectedIz, 1e-3f);
}

TEST(PhaseBSolverKrbInertiaTests, ConvexHullExactTetrahedralMassAndInertia) {
    World world;
    const float a = 2.0f;
    const float density = 1.5f;
    const float expectedMass = (4.0f / 3.0f) * a * a * a * density;
    const float expectedI = (1.0f / 5.0f) * expectedMass * a * a;

    // 1. Octahedron with explicit outward-wound triangle indices
    std::vector<float> octVerts = {
         a,  0,  0,   -a,  0,  0,
         0,  a,  0,    0, -a,  0,
         0,  0,  a,    0,  0, -a
    };
    std::vector<int> octIndices = {
        0, 2, 4,  4, 2, 1,  1, 2, 5,  5, 2, 0,
        0, 4, 3,  4, 1, 3,  1, 5, 3,  5, 0, 3
    };
    int handleIndexed = world.createConvexHullShape(octVerts, octIndices);

    MockVal opt1;
    opt1["shape"] = static_cast<int>(ObjectShape::CONVEX_HULL);
    opt1["shapeHandle"] = handleIndexed;
    opt1["density"] = density;
    world.createBody(1, opt1);

    Body* b1 = world.getBody(1);
    EXPECT_NEAR(b1->getMass(), expectedMass, 1e-3f);
    Vec3 invI1 = b1->getLocalInverseInertia();
    EXPECT_NEAR(1.0f / invI1.x, expectedI, 1e-2f);
    EXPECT_NEAR(1.0f / invI1.y, expectedI, 1e-2f);
    EXPECT_NEAR(1.0f / invI1.z, expectedI, 1e-2f);

    // 2. Indexless octahedron (built via ConvexHullData::buildHullIfNeeded())
    int handleIndexless = world.createConvexHullShape(octVerts, {});
    MockVal opt2;
    opt2["shape"] = static_cast<int>(ObjectShape::CONVEX_HULL);
    opt2["shapeHandle"] = handleIndexless;
    opt2["density"] = density;
    world.createBody(2, opt2);

    Body* b2 = world.getBody(2);
    EXPECT_NEAR(b2->getMass(), expectedMass, 1e-3f);
    Vec3 invI2 = b2->getLocalInverseInertia();
    EXPECT_NEAR(1.0f / invI2.x, expectedI, 1e-2f);
    EXPECT_NEAR(1.0f / invI2.y, expectedI, 1e-2f);
    EXPECT_NEAR(1.0f / invI2.z, expectedI, 1e-2f);

    // 3. Off-origin hull (2x2x2 cube shifted by +2 along X in local hull vertices)
    const float shiftX = 2.0f;
    std::vector<float> shiftedBoxVerts = {
        shiftX - 1.0f, -1.0f, -1.0f,  shiftX + 1.0f, -1.0f, -1.0f,
        shiftX + 1.0f,  1.0f, -1.0f,  shiftX - 1.0f,  1.0f, -1.0f,
        shiftX - 1.0f, -1.0f,  1.0f,  shiftX + 1.0f, -1.0f,  1.0f,
        shiftX + 1.0f,  1.0f,  1.0f,  shiftX - 1.0f,  1.0f,  1.0f
    };
    int handleShifted = world.createConvexHullShape(shiftedBoxVerts, {});
    MockVal opt3;
    opt3["shape"] = static_cast<int>(ObjectShape::CONVEX_HULL);
    opt3["shapeHandle"] = handleShifted;
    opt3["density"] = 1.0f;
    world.createBody(3, opt3);

    Body* b3 = world.getBody(3);
    const float boxMass = 8.0f;
    const float boxICom = (1.0f / 12.0f) * boxMass * (4.0f + 4.0f);
    const float expectedBoxIx = boxICom;
    const float expectedBoxIy = boxICom + boxMass * shiftX * shiftX;
    const float expectedBoxIz = boxICom + boxMass * shiftX * shiftX;
    EXPECT_NEAR(b3->getMass(), boxMass, 1e-3f);
    Vec3 invI3 = b3->getLocalInverseInertia();
    EXPECT_NEAR(1.0f / invI3.x, expectedBoxIx, 1e-2f);
    EXPECT_NEAR(1.0f / invI3.y, expectedBoxIy, 1e-2f);
    EXPECT_NEAR(1.0f / invI3.z, expectedBoxIz, 1e-2f);
}

// ============================================================================
// 5. SIMD vs Scalar Contact Parity for Oblique Tumbling Contacts (KRB on & off)
// ============================================================================

TEST(PhaseBSolverKrbInertiaTests, SimdVsScalarObliqueTumblingContactParity) {
    for (bool enableKrb : {true, false}) {
        World wScalar, wSimd;
        wScalar.setGravity(0.0f, -9.81f, 0.0f);
        wSimd.setGravity(0.0f, -9.81f, 0.0f);

        auto setup = [](World& w, std::vector<SolverData>& sd, std::vector<ContactConstraint>& cc) {
            w.createBody(1, makePlaneOpts(0.0f, 0.8f, 0.5f, 0.35f));
            for (int i = 0; i < 4; ++i) {
                Quat q = eulerXYZ(0.25f * (i + 1), 0.15f * i, -0.35f * (i + 1));
                auto opt = makeBoxOpts(static_cast<float>(i * 5), 0.6f, 0.0f, 1.5f, 0.6f, 0.8f, 0.9f, 0.5f, 0.35f, false);
                opt["qx"] = q.x; opt["qy"] = q.y; opt["qz"] = q.z; opt["qw"] = q.w;
                opt["vx"] = -0.8f + 0.6f * i;
                opt["vy"] = -4.5f + 1.2f * i;
                opt["vz"] = 0.7f - 0.5f * i;
                opt["wx"] = 1.8f - 0.7f * i;
                opt["wy"] = -1.2f + 0.9f * i;
                opt["wz"] = 2.1f - 0.8f * i;
                w.createBody(10 + i, opt);
                Body* b = w.getBody(10 + i);
                // Populate forceVelocity and diagnostic torque to exercise rotational/linear KRB paths
                w.liveBodyFloatData[GET_BODY_FDATA_INDEX(b->worldIndex, BODY_FDATA_FORCE_VX)] = 0.01f * i;
                w.liveBodyFloatData[GET_BODY_FDATA_INDEX(b->worldIndex, BODY_FDATA_FORCE_VY)] = -9.81f / 60.0f;
                w.liveBodyFloatData[GET_BODY_FDATA_INDEX(b->worldIndex, BODY_FDATA_FORCE_VZ)] = -0.005f * i;
                w.liveBodyFloatData[GET_BODY_FDATA_INDEX(b->worldIndex, BODY_FDATA_TX)] = 0.3f * (i - 1);
                w.liveBodyFloatData[GET_BODY_FDATA_INDEX(b->worldIndex, BODY_FDATA_TY)] = -0.2f * i;
                w.liveBodyFloatData[GET_BODY_FDATA_INDEX(b->worldIndex, BODY_FDATA_TZ)] = 0.4f;
            }
            sd.resize(w.bodiesList.size());
            for (size_t i = 0; i < w.bodiesList.size(); ++i) {
                sd[i] = w.bodiesList[i]->getSolverData();
            }
            Body* floor = w.getBody(1);
            cc.resize(4);
            for (int i = 0; i < 4; ++i) {
                Body* b = w.getBody(10 + i);
                ContactConstraint& c = cc[i];
                c.a = b;
                c.b = floor;
                c.context.a = &sd[b->worldIndex];
                c.context.b = &sd[floor->worldIndex];
                c.normal = Vec3(0.12f * (i - 1), -1.0f, 0.08f * (2 - i)).normalized();
                c.restitution = (i % 2 == 0) ? 1.0f : 0.3f;
                c.staticFriction = 0.5f;
                c.kineticFriction = 0.35f;
                c.pointCount = 3 + (i % 2); // 3 or 4 points
                for (int p = 0; p < c.pointCount; ++p) {
                    float sx = (p & 1) ? 0.55f : -0.55f;
                    float sz = (p & 2) ? 0.35f : -0.35f;
                    c.points[p].point = b->getPosition() + Vec3(sx, -0.35f - 0.03f * p, sz);
                    c.points[p].depth = (i == 3 && p == 0) ? -0.004f : (0.025f + 0.015f * p);
                    c.points[p].normalImpulse = 0.1f * (p + 1);
                    c.points[p].tangentImpulse1 = 0.02f * (p - 1);
                    c.points[p].tangentImpulse2 = -0.015f * (p + 1);
                }
            }
        };

        std::vector<SolverData> sdScalar, sdSimd;
        std::vector<ContactConstraint> ccScalar, ccSimd;
        setup(wScalar, sdScalar, ccScalar);
        setup(wSimd, sdSimd, ccSimd);

        const float dt = 1.0f / 60.0f;
        for (int i = 0; i < 4; ++i) {
            ccScalar[i].preSolve(dt, true, true, true, enableKrb);
        }
        ContactConstraint* batch[4] = {&ccSimd[0], &ccSimd[1], &ccSimd[2], &ccSimd[3]};
        ContactConstraint::preSolveSIMD(batch, dt, true, true, true, enableKrb);

        for (int i = 0; i < 4; ++i) {
            for (int p = 0; p < ccScalar[i].pointCount; ++p) {
                EXPECT_NEAR(ccSimd[i].points[p].bias, ccScalar[i].points[p].bias, 1e-4f);
                EXPECT_NEAR(ccSimd[i].points[p].krbPositionScale, ccScalar[i].points[p].krbPositionScale, 1e-4f);
                EXPECT_NEAR(ccSimd[i].points[p].normalMass, ccScalar[i].points[p].normalMass, 1e-4f);
            }
        }

        for (int iter = 0; iter < 10; ++iter) {
            for (int i = 0; i < 4; ++i) ccScalar[i].solveFast();
            ContactConstraint::solveFastSIMD(batch);
        }

        for (int i = 0; i < 4; ++i) {
            int bIdx = wScalar.getBody(10 + i)->worldIndex;
            EXPECT_NEAR(sdSimd[bIdx].v.x, sdScalar[bIdx].v.x, 1e-4f);
            EXPECT_NEAR(sdSimd[bIdx].v.y, sdScalar[bIdx].v.y, 1e-4f);
            EXPECT_NEAR(sdSimd[bIdx].v.z, sdScalar[bIdx].v.z, 1e-4f);
            EXPECT_NEAR(sdSimd[bIdx].w.x, sdScalar[bIdx].w.x, 1e-4f);
            EXPECT_NEAR(sdSimd[bIdx].w.y, sdScalar[bIdx].w.y, 1e-4f);
            EXPECT_NEAR(sdSimd[bIdx].w.z, sdScalar[bIdx].w.z, 1e-4f);
            for (int p = 0; p < ccScalar[i].pointCount; ++p) {
                EXPECT_NEAR(ccSimd[i].points[p].normalImpulse, ccScalar[i].points[p].normalImpulse, 1e-4f);
                EXPECT_NEAR(ccSimd[i].points[p].tangentImpulse1, ccScalar[i].points[p].tangentImpulse1, 1e-4f);
                EXPECT_NEAR(ccSimd[i].points[p].tangentImpulse2, ccScalar[i].points[p].tangentImpulse2, 1e-4f);
            }
        }
    }
}
