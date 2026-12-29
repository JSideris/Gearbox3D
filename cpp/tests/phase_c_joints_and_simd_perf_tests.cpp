#include <gtest/gtest.h>
#include <cmath>
#include <vector>
#include "world.h"
#include "body.h"
#include "fixture.h"
#include "joint.h"
#include "contact-constraint.h"
#include "solver-data.h"

namespace {

constexpr float kPi = 3.14159265359f;

MockVal makeGroundPlane(float y = 0.0f) {
    MockVal o;
    o["type"] = static_cast<int>(ObjectType::FIXED_OBJECT);
    o["x"] = 0.0f; o["y"] = y; o["z"] = 0.0f;
    o["shape"] = static_cast<int>(ObjectShape::PLANE);
    o["nx"] = 0.0f; o["ny"] = 1.0f; o["nz"] = 0.0f;
    o["restitution"] = 0.0f;
    o["sFriction"] = 0.6f;
    o["kFriction"] = 0.5f;
    return o;
}

MockVal makeBox(float x, float y, float z, float w, float h, float d,
                ObjectType type = ObjectType::DYNAMIC_OBJECT, bool canSleep = false) {
    MockVal o;
    o["type"] = static_cast<int>(type);
    o["x"] = x; o["y"] = y; o["z"] = z;
    o["shape"] = static_cast<int>(ObjectShape::BOX);
    o["width"] = w; o["height"] = h; o["depth"] = d;
    o["density"] = 1.0f;
    o["restitution"] = 0.0f;
    o["sFriction"] = 0.6f;
    o["kFriction"] = 0.5f;
    o["canSleep"] = canSleep;
    o["sleepTimeRequired"] = 0.25f;
    return o;
}

MockVal makeSphere(float x, float y, float z, float r = 0.4f,
                   ObjectType type = ObjectType::DYNAMIC_OBJECT, bool canSleep = false) {
    MockVal o;
    o["type"] = static_cast<int>(type);
    o["x"] = x; o["y"] = y; o["z"] = z;
    o["shape"] = static_cast<int>(ObjectShape::SPHERE);
    o["radius"] = r;
    o["density"] = 1.0f;
    o["restitution"] = 0.1f;
    o["sFriction"] = 0.5f;
    o["kFriction"] = 0.4f;
    o["canSleep"] = canSleep;
    o["sleepTimeRequired"] = 0.25f;
    return o;
}

MockVal makeCapsule(float x, float y, float z, float r = 0.3f, float hh = 0.4f,
                    bool canSleep = false) {
    MockVal o;
    o["type"] = static_cast<int>(ObjectType::DYNAMIC_OBJECT);
    o["x"] = x; o["y"] = y; o["z"] = z;
    o["shape"] = static_cast<int>(ObjectShape::CAPSULE);
    o["radius"] = r; o["halfHeight"] = hh;
    o["density"] = 1.0f;
    o["restitution"] = 0.0f;
    o["sFriction"] = 0.5f;
    o["kFriction"] = 0.4f;
    o["canSleep"] = canSleep;
    o["sleepTimeRequired"] = 0.25f;
    return o;
}

ConvexHullData makeCubeHull(float half = 0.5f) {
    ConvexHullData d;
    d.vertices = {
        {-half, -half, -half}, { half, -half, -half}, { half,  half, -half}, {-half,  half, -half},
        {-half, -half,  half}, { half, -half,  half}, { half,  half,  half}, {-half,  half,  half}
    };
    d.indices = {
        0,2,1, 0,3,2,  4,5,6, 4,6,7,
        0,1,5, 0,5,4,  2,3,7, 2,7,6,
        0,4,7, 0,7,3,  1,2,6, 1,6,5
    };
    d.recomputeBounds();
    return d;
}

bool isFiniteVec3(const Vec3& v) {
    return std::isfinite(v.x) && std::isfinite(v.y) && std::isfinite(v.z);
}

bool isFiniteQuat(const Quat& q) {
    return std::isfinite(q.x) && std::isfinite(q.y) && std::isfinite(q.z) && std::isfinite(q.w);
}

} // namespace

// 1a. Multi-turn unwrapped HingeJoint angle & multi-revolution GearJoint tracking
TEST(PhaseCJointsAndSimdPerfTests, HingeMultiTurnUnwrappedAngleAndGearCoupling) {
    World world;
    world.setGravity(0.0f, 0.0f, 0.0f);
    world.setTimeStep(1.0f / 60.0f);

    // Hinge 1: motorized spinner
    world.createBody(1, makeBox(0.0f, 0.0f, 0.0f, 0.4f, 0.4f, 0.4f, ObjectType::FIXED_OBJECT));
    world.createBody(2, makeBox(0.0f, 0.0f, 0.0f, 1.2f, 0.2f, 0.2f, ObjectType::DYNAMIC_OBJECT, false));
    world.getBody(1)->disableCollisionWith(2);
    world.createHingeJoint(10, 1, 2, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0);

    // Hinge 2: coupled via GearJoint (ratio = 1.5 -> q1 + 1.5 * q2 ≈ 0)
    world.createBody(3, makeBox(5.0f, 0.0f, 0.0f, 0.4f, 0.4f, 0.4f, ObjectType::FIXED_OBJECT));
    world.createBody(4, makeBox(5.0f, 0.0f, 0.0f, 1.2f, 0.2f, 0.2f, ObjectType::DYNAMIC_OBJECT, false));
    world.getBody(3)->disableCollisionWith(4);
    world.createHingeJoint(11, 3, 4, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0);

    constexpr float ratio = 1.5f;
    world.createGearJoint(12, 10, 11, ratio);

    auto* h1 = static_cast<HingeJoint*>(world.getJoint(10));
    auto* h2 = static_cast<HingeJoint*>(world.getJoint(11));
    auto* gear = static_cast<GearJoint*>(world.getJoint(12));
    ASSERT_NE(h1, nullptr);
    ASSERT_NE(h2, nullptr);
    ASSERT_NE(gear, nullptr);

    const float initialConst = h1->getJointAngle() + ratio * h2->getJointAngle();
    h1->setMotor(6.0f, 200.0f, true); // ~6 rad/s -> ~9 rad in 90 steps (> 2.5*pi = 7.85 rad)

    float prevAngle = h1->getJointAngle();
    for (int s = 0; s < 95; ++s) {
        world.step();
        float curAngle = h1->getJointAngle();
        // Must increase smoothly with NO +/-pi wrap discontinuity
        EXPECT_GE(curAngle, prevAngle - 0.02f) << "Angle wrapped or jumped backward at step " << s;
        EXPECT_LT(curAngle - prevAngle, 0.5f) << "Angle jumped forward discontinuously at step " << s;
        prevAngle = curAngle;

        float q2 = h2->getJointAngle();
        EXPECT_NEAR(curAngle + ratio * q2, initialConst, 0.15f)
            << "Gear coupling drifted at step " << s << " (q1=" << curAngle << ", q2=" << q2 << ")";
    }

    // Must have rotated past 2.5 * pi (> 7.5 rad) continuously
    EXPECT_GT(h1->getJointAngle(), 7.5f);
    // Coupled hinge 2 must also have rotated smoothly past -pi (< -5.0 rad)
    EXPECT_LT(h2->getJointAngle(), -5.0f);
    EXPECT_NEAR(h1->getJointAngle() + ratio * h2->getJointAngle(), initialConst, 0.15f);
}

// 1b. HingeJoint coupled 2x2 angular alignment on anisotropic rotated body
TEST(PhaseCJointsAndSimdPerfTests, HingeAnisotropicCoupled2x2AxisAlignment) {
    // Direct single-iteration velocity coupling invariant:
    // A rotated anisotropic body has strong off-diagonal world invI in the (perp1, perp2) plane.
    // A coupled 2x2 solve eliminates BOTH perp1 and perp2 angular velocity error in ONE solveFast() pass!
    {
        World w;
        w.setGravity(0.0f, 0.0f, 0.0f);
        w.createBody(1, makeBox(0.0f, 0.0f, 0.0f, 0.5f, 0.5f, 0.5f, ObjectType::FIXED_OBJECT));

        auto rod = makeBox(0.0f, 0.0f, 0.0f, 4.0f, 0.2f, 0.2f, ObjectType::DYNAMIC_OBJECT, false);
        // Rotate rod 45 deg around Y and 35 deg around Z so world invI has large off-diagonal coupling
        Quat q = (Quat::fromAxisAngle({0, 1, 0}, 0.785398f) * Quat::fromAxisAngle({0, 0, 1}, 0.6f)).normalized();
        rod["qx"] = q.x; rod["qy"] = q.y; rod["qz"] = q.z; rod["qw"] = q.w;
        rod["wx"] = 3.0f; rod["wy"] = 1.5f; rod["wz"] = -2.5f;
        w.createBody(2, rod);

        // Hinge axis = world (0, 1, 0) mapped to local axis of rotated body
        Vec3 localAxisB = q.inverseRotate({0.0f, 1.0f, 0.0f}).normalized();
        w.createHingeJoint(1, 1, 2, 0, 0, 0, 0, 0, 0, 0, 1, 0, localAxisB.x, localAxisB.y, localAxisB.z);
        auto* hinge = static_cast<HingeJoint*>(w.getJoint(1));
        ASSERT_NE(hinge, nullptr);

        SolverData sdA = w.getBody(1)->getSolverData();
        SolverData sdB = w.getBody(2)->getSolverData();
        hinge->context.a = &sdA;
        hinge->context.b = &sdB;

        hinge->preSolve(1.0f / 60.0f);
        hinge->solveFast(); // Single iteration MUST zero both perpendicular components!

        Vec3 dw = sdB.w - sdA.w;
        EXPECT_NEAR(dw.dot(hinge->perp1), 0.0f, 1e-4f);
        EXPECT_NEAR(dw.dot(hinge->perp2), 0.0f, 1e-4f);
    }

    // Dynamic simulation: elongated anisotropic box subjected to strong off-axis torque maintains axis alignment
    {
        World world;
        world.setGravity(0.0f, -9.81f, 0.0f);
        world.setTimeStep(1.0f / 60.0f);

        world.createBody(1, makeBox(0.0f, 2.0f, 0.0f, 0.4f, 0.4f, 0.4f, ObjectType::FIXED_OBJECT));
        auto rod = makeBox(1.5f, 2.0f, 0.0f, 3.0f, 0.18f, 0.18f, ObjectType::DYNAMIC_OBJECT, false);
        Quat qInit = Quat::fromAxisAngle({0.0f, 1.0f, 0.0f}, 0.6f);
        rod["qx"] = qInit.x; rod["qy"] = qInit.y; rod["qz"] = qInit.z; rod["qw"] = qInit.w;
        world.createBody(2, rod);
        world.getBody(1)->disableCollisionWith(2);

        // Anchor at (0, 2, 0) -> local anchor B = qInit^-1 * (-1.5, 0, 0)
        Vec3 localB = qInit.inverseRotate({-1.5f, 0.0f, 0.0f});
        Vec3 worldAxis = Vec3{0.0f, 1.0f, 0.0f};
        Vec3 localAxisB = qInit.inverseRotate(worldAxis).normalized();
        world.createHingeJoint(1, 1, 2, 0, 0, 0, localB.x, localB.y, localB.z,
                               worldAxis.x, worldAxis.y, worldAxis.z,
                               localAxisB.x, localAxisB.y, localAxisB.z);
        auto* hinge = static_cast<HingeJoint*>(world.getJoint(1));
        ASSERT_NE(hinge, nullptr);

        Body* bodyA = world.getBody(1);
        Body* bodyB = world.getBody(2);
        for (int s = 0; s < 120; ++s) {
            // Apply persistent off-axis torque perpendicular to hinge Y axis
            bodyB->applyTorque(4.0f, 0.0f, -3.5f);
            world.step();
            Vec3 axA = bodyA->getOrientation().rotate(hinge->localAxisA).normalized();
            Vec3 axB = bodyB->getOrientation().rotate(hinge->localAxisB).normalized();
            EXPECT_GT(axA.dot(axB), 0.999f) << "Hinge axis alignment drifted at step " << s;
        }
    }
}

// 2a. GearJoint validation rejects non-hinge/slider joints and self-coupling
TEST(PhaseCJointsAndSimdPerfTests, GearJointValidationRejectsInvalidTypes) {
    World world;
    world.createBody(1, makeBox(0, 0, 0, 1, 1, 1, ObjectType::FIXED_OBJECT));
    world.createBody(2, makeBox(2, 0, 0, 1, 1, 1, ObjectType::DYNAMIC_OBJECT, false));
    world.createBody(3, makeBox(4, 0, 0, 1, 1, 1, ObjectType::DYNAMIC_OBJECT, false));

    world.createHingeJoint(1, 1, 2, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0);
    world.createSliderJoint(2, 1, 3, 0, 0, 0, 0, 0, 0, 1, 0, 0);
    world.createDistanceJoint(3, 1, 2, 0, 0, 0, 0, 0, 0, 2.0f);
    world.createBallSocketJoint(4, 1, 3, 0, 0, 0, 0, 0, 0);
    world.createSpringJoint(5, 1, 2, 0, 0, 0, 0, 0, 0, 2.0f, 3.0f, 0.5f);

    // Invalid targets must be rejected cleanly
    world.createGearJoint(100, 3, 1, 1.0f); // Distance + Hinge
    EXPECT_EQ(world.getJoint(100), nullptr);

    world.createGearJoint(101, 1, 4, 1.0f); // Hinge + BallSocket
    EXPECT_EQ(world.getJoint(101), nullptr);

    world.createGearJoint(102, 5, 2, 1.0f); // Spring + Slider
    EXPECT_EQ(world.getJoint(102), nullptr);

    world.createGearJoint(103, 1, 1, 1.0f); // Self-coupling (j1 == j2)
    EXPECT_EQ(world.getJoint(103), nullptr);

    // Valid Hinge + Slider must succeed
    world.createGearJoint(104, 1, 2, 2.0f);
    EXPECT_NE(world.getJoint(104), nullptr);
}

// 2b. GearJoint off-center SliderJoint lever-arm coupling
TEST(PhaseCJointsAndSimdPerfTests, GearJointOffCenterSliderLeverArmCoupling) {
    // Part A: Direct Jacobian & lever-arm impulse check on an off-center slider
    {
        World world;
        world.setGravity(0.0f, 0.0f, 0.0f);
        world.createBody(1, makeBox(0, 0, 0, 0.5f, 0.5f, 0.5f, ObjectType::FIXED_OBJECT));
        world.createBody(2, makeBox(0, 0, 0, 1.0f, 0.3f, 0.3f, ObjectType::DYNAMIC_OBJECT, false));
        world.createBody(3, makeBox(5, 0, 0, 0.5f, 0.5f, 0.5f, ObjectType::FIXED_OBJECT));
        world.createBody(4, makeBox(5, 0, 0, 1.0f, 1.0f, 1.0f, ObjectType::DYNAMIC_OBJECT, false));

        // Hinge on (1, 2) about Y
        world.createHingeJoint(1, 1, 2, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0);
        // Slider on (3, 4) along X with OFF-CENTER localAnchorB = (0, 1.5, 0)
        world.createSliderJoint(2, 3, 4, 0, 0, 0, 0, 1.5f, 0, 1, 0, 0);
        world.createGearJoint(3, 1, 2, 2.0f);

        auto* gear = static_cast<GearJoint*>(world.getJoint(3));
        ASSERT_NE(gear, nullptr);

        SolverData sA = world.getBody(1)->getSolverData();
        SolverData sB = world.getBody(2)->getSolverData();
        SolverData sC = world.getBody(3)->getSolverData();
        SolverData sD = world.getBody(4)->getSolverData();
        sB.w = {0.0f, 2.0f, 0.0f}; // Spinning hinge creates gear impulse on off-center slider body D
        gear->context.a = &sA;
        gear->context.b = &sB;
        gear->context.c = &sC;
        gear->context.d = &sD;

        gear->preSolve(1.0f / 60.0f);
        // rD = (0, 1.5, 0), ax = (1, 0, 0), ratio = 2.0 -> rD x ax = (0, 0, -1.5) -> j2AngD = (0, 0, -3.0)
        EXPECT_NEAR(gear->j2AngD.x, 0.0f, 1e-4f);
        EXPECT_NEAR(gear->j2AngD.y, 0.0f, 1e-4f);
        EXPECT_NEAR(gear->j2AngD.z, -3.0f, 1e-4f);

        gear->solveFast();
        // Because of lever arm rD = (0, 1.5, 0) and linear impulse along X, body D MUST receive non-zero wz!
        EXPECT_GT(std::fabs(sD.w.z), 0.1f);
        // Verify exact Cdot == 0 after single solveFast()
        float cdot = gear->j1AngB.dot(sB.w) + gear->j2LinD.dot(sD.v) + gear->j2AngD.dot(sD.w);
        EXPECT_NEAR(cdot, 0.0f, 1e-4f);
    }

    // Part B: Dynamic simulation of motorized hinge coupled to off-center slider
    {
        World world;
        world.setGravity(0.0f, 0.0f, 0.0f);
        world.setTimeStep(1.0f / 60.0f);

        world.createBody(1, makeBox(0, 0, 0, 0.4f, 0.4f, 0.4f, ObjectType::FIXED_OBJECT));
        world.createBody(2, makeBox(0, 0, 0, 1.0f, 0.3f, 0.3f, ObjectType::DYNAMIC_OBJECT, false));
        world.getBody(1)->disableCollisionWith(2);

        world.createBody(3, makeBox(5, 0, 0, 0.4f, 0.4f, 0.4f, ObjectType::FIXED_OBJECT));
        world.createBody(4, makeBox(5, -0.8f, 0, 0.8f, 0.8f, 0.8f, ObjectType::DYNAMIC_OBJECT, false));
        world.getBody(3)->disableCollisionWith(4);

        world.createHingeJoint(1, 1, 2, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0);
        // Anchor on cart is off-center at local (0, 0.8, 0) so it meets rail anchor (0, 0, 0)
        world.createSliderJoint(2, 3, 4, 0, 0, 0, 0, 0.8f, 0, 1, 0, 0);
        constexpr float ratio = 2.0f;
        world.createGearJoint(3, 1, 2, ratio);

        auto* hinge = static_cast<HingeJoint*>(world.getJoint(1));
        auto* slider = static_cast<SliderJoint*>(world.getJoint(2));
        ASSERT_NE(hinge, nullptr);
        ASSERT_NE(slider, nullptr);

        const float initConst = hinge->getJointAngle() + ratio * slider->getJointTranslation();
        hinge->setMotor(3.0f, 120.0f, true);

        for (int s = 0; s < 80; ++s) {
            world.step();
        }

        float qHinge = hinge->getJointAngle();
        float dSlider = slider->getJointTranslation();
        EXPECT_GT(qHinge, 2.0f);
        EXPECT_LT(dSlider, -1.0f);
        EXPECT_NEAR(qHinge + ratio * dSlider, initConst, 0.08f);
    }
}

// 3a. 4-wide Highway SIMD SpringJoint vs scalar parity
TEST(PhaseCJointsAndSimdPerfTests, SpringJointSimdVsScalarParity) {
    auto setupWorld = [](World& w, std::vector<SolverData>& sd, std::vector<SpringJoint*>& springs) {
        w.setGravity(0.0f, -9.81f, 0.0f);
        for (int i = 0; i < 4; ++i) {
            float xOff = static_cast<float>(i * 6);
            auto bA = makeBox(xOff, 3.0f, 0.0f, 1.0f + 0.3f * i, 0.5f, 0.8f,
                              (i == 0) ? ObjectType::FIXED_OBJECT : ObjectType::DYNAMIC_OBJECT, false);
            Quat qA = Quat::fromAxisAngle(Vec3{1.0f, 0.5f * i, -0.3f}.normalized(), 0.35f * (i + 1));
            bA["qx"] = qA.x; bA["qy"] = qA.y; bA["qz"] = qA.z; bA["qw"] = qA.w;
            if (i > 0) {
                bA["density"] = 1.0f + 0.7f * i;
                bA["vx"] = 0.5f * i; bA["vy"] = -1.2f; bA["vz"] = 0.4f;
                bA["wx"] = -0.3f * i; bA["wy"] = 0.6f; bA["wz"] = 0.2f * i;
            }
            w.createBody(10 + 2 * i, bA);

            auto bB = makeBox(xOff + 0.4f * (i + 1), 0.5f - 0.2f * i, 0.3f * i,
                              0.6f, 1.4f + 0.2f * i, 0.4f, ObjectType::DYNAMIC_OBJECT, false);
            Quat qB = Quat::fromAxisAngle(Vec3{-0.4f, 1.0f, 0.6f}.normalized(), 0.5f * (i + 1));
            bB["qx"] = qB.x; bB["qy"] = qB.y; bB["qz"] = qB.z; bB["qw"] = qB.w;
            bB["density"] = 2.0f - 0.25f * i;
            bB["vx"] = -0.8f + 0.3f * i; bB["vy"] = 1.5f - 0.4f * i; bB["vz"] = -0.5f;
            bB["wx"] = 0.7f; bB["wy"] = -0.4f * i; bB["wz"] = 0.9f;
            w.createBody(11 + 2 * i, bB);

            const float lengths[4] = {1.8f, 2.2f, 1.5f, 2.6f};
            const float freqs[4] = {3.0f, 6.5f, 10.0f, 0.0f}; // Includes both soft CFM and stiff spring
            const float damps[4] = {0.3f, 0.7f, 1.1f, 0.5f};
            w.createSpringJoint(100 + i, 10 + 2 * i, 11 + 2 * i,
                                0.3f * (i - 1), -0.2f, 0.15f,
                                -0.25f, 0.4f, -0.2f * i,
                                lengths[i], freqs[i], damps[i]);
        }

        sd.resize(w.bodiesList.size());
        for (size_t i = 0; i < w.bodiesList.size(); ++i) {
            sd[i] = w.bodiesList[i]->getSolverData();
        }
        springs.resize(4);
        for (int i = 0; i < 4; ++i) {
            springs[i] = static_cast<SpringJoint*>(w.getJoint(100 + i));
            springs[i]->context.a = &sd[springs[i]->bodyA->worldIndex];
            springs[i]->context.b = &sd[springs[i]->bodyB->worldIndex];
        }
    };

    World wScalar, wSimd, wBatch;
    std::vector<SolverData> sdScalar, sdSimd, sdBatch;
    std::vector<SpringJoint*> spScalar, spSimd, spBatch;
    setupWorld(wScalar, sdScalar, spScalar);
    setupWorld(wSimd, sdSimd, spSimd);
    setupWorld(wBatch, sdBatch, spBatch);

    const float dt = 1.0f / 60.0f;

    // Scalar reference
    for (int i = 0; i < 4; ++i) spScalar[i]->preSolve(dt);
    for (int iter = 0; iter < 8; ++iter) {
        for (int i = 0; i < 4; ++i) spScalar[i]->solveFast();
    }

    // Direct SpringJoint::preSolveSIMD / solveFastSIMD
    SpringJoint* ptrs[4] = {spSimd[0], spSimd[1], spSimd[2], spSimd[3]};
    SpringJoint::preSolveSIMD(ptrs, dt);
    for (int iter = 0; iter < 8; ++iter) {
        SpringJoint::solveFastSIMD(ptrs);
    }

    // Pre-packed SpringSimdBatch
    SpringSimdBatch sBatch;
    sBatch.count = 4;
    for (int i = 0; i < 4; ++i) sBatch.ptrs[i] = spBatch[i];
    SpringJoint::preSolveBatchSIMD(sBatch, dt);
    for (int iter = 0; iter < 8; ++iter) {
        SpringJoint::solveFastBatchSIMD(sBatch, iter == 7);
    }

    for (size_t b = 0; b < sdScalar.size(); ++b) {
        EXPECT_NEAR(sdSimd[b].v.x, sdScalar[b].v.x, 1e-4f);
        EXPECT_NEAR(sdSimd[b].v.y, sdScalar[b].v.y, 1e-4f);
        EXPECT_NEAR(sdSimd[b].v.z, sdScalar[b].v.z, 1e-4f);
        EXPECT_NEAR(sdSimd[b].w.x, sdScalar[b].w.x, 1e-4f);
        EXPECT_NEAR(sdSimd[b].w.y, sdScalar[b].w.y, 1e-4f);
        EXPECT_NEAR(sdSimd[b].w.z, sdScalar[b].w.z, 1e-4f);

        EXPECT_NEAR(sdBatch[b].v.x, sdScalar[b].v.x, 1e-4f);
        EXPECT_NEAR(sdBatch[b].v.y, sdScalar[b].v.y, 1e-4f);
        EXPECT_NEAR(sdBatch[b].v.z, sdScalar[b].v.z, 1e-4f);
        EXPECT_NEAR(sdBatch[b].w.x, sdScalar[b].w.x, 1e-4f);
        EXPECT_NEAR(sdBatch[b].w.y, sdScalar[b].w.y, 1e-4f);
        EXPECT_NEAR(sdBatch[b].w.z, sdScalar[b].w.z, 1e-4f);
    }
    for (int i = 0; i < 4; ++i) {
        EXPECT_GT(std::fabs(spScalar[i]->accumulatedImpulse), 1e-3f);
        EXPECT_NEAR(spSimd[i]->accumulatedImpulse, spScalar[i]->accumulatedImpulse, 1e-4f);
        EXPECT_NEAR(spBatch[i]->accumulatedImpulse, spScalar[i]->accumulatedImpulse, 1e-4f);
    }
}

// 3b. Loaded spring + contact interleaving stability & non-starvation (4-wide SIMD spring batch in island)
TEST(PhaseCJointsAndSimdPerfTests, LoadedSpringAndContactInterleaving) {
    World world;
    world.setGravity(0.0f, -9.81f, 0.0f);
    world.setTimeStep(1.0f / 60.0f);
    world.createBody(1, makeGroundPlane(0.0f));

    // 4 independent spring-coupled pairs resting on the ground, all linked into one island via a shared
    // dynamic crossbar or 4 boxes connected in a ring/chain + 4 vertical springs to ceiling so graph coloring
    // forms a 4-wide SIMD spring batch inside the SAME island!
    // Create 4 bottom boxes on ground + 4 top boxes resting on them, each vertical pair connected by a soft spring
    // plus weak horizontal connectors so all 8 bodies are in 1 island, while the 4 vertical springs share no bodies!
    for (int i = 0; i < 4; ++i) {
        float x = static_cast<float>(i) * 2.5f;
        auto bot = makeBox(x, 0.5f, 0.0f, 1.0f, 1.0f, 1.0f, ObjectType::DYNAMIC_OBJECT, false);
        auto top = makeBox(x, 1.55f, 0.0f, 1.0f, 1.0f, 1.0f, ObjectType::DYNAMIC_OBJECT, false);
        bot["sFriction"] = 0.2f; bot["kFriction"] = 0.15f;
        top["sFriction"] = 0.2f; top["kFriction"] = 0.15f;
        world.createBody(10 + 2 * i, bot);
        world.createBody(11 + 2 * i, top);
        // Vertical pre-stretched soft spring pulling top box down onto bottom box (rest length = 0.8 < 1.0)
        world.createSpringJoint(100 + i, 10 + 2 * i, 11 + 2 * i, 0, 0, 0, 0, 0, 0, 0.8f, 4.0f, 0.8f);
    }
    // Couple adjacent bottom boxes horizontally so all 8 dynamic bodies live in one single island
    for (int i = 0; i < 3; ++i) {
        world.createSpringJoint(200 + i, 10 + 2 * i, 10 + 2 * (i + 1), 0, 0, 0, 0, 0, 0, 2.0f, 3.0f, 0.8f);
    }

    for (int s = 0; s < 180; ++s) world.step();

    for (int i = 0; i < 4; ++i) {
        Body* bot = world.getBody(10 + 2 * i);
        Body* top = world.getBody(11 + 2 * i);
        ASSERT_TRUE(isFiniteVec3(bot->getPosition()));
        ASSERT_TRUE(isFiniteVec3(top->getPosition()));
        // Resting stably on ground & on bottom box without penetration blowup
        EXPECT_NEAR(bot->getY(), 0.5f, 0.08f);
        EXPECT_NEAR(top->getY(), 1.5f, 0.10f);
    }
    // Horizontal springs were not starved by ground friction contacts: pairs pulled closer than initial 2.5m
    float spacing = (world.getBody(12)->getPosition() - world.getBody(10)->getPosition()).magnitude();
    EXPECT_LT(spacing, 2.35f);
    EXPECT_GT(spacing, 1.85f);
}

// 4. Pre-packed ContactSimdBatch vs scalar ContactConstraint parity across multi-point contacts with friction & KRB
TEST(PhaseCJointsAndSimdPerfTests, PrePackedContactSimdBatchParity) {
    auto setup = [](World& w, std::vector<SolverData>& sd, std::vector<ContactConstraint>& cc) {
        w.setGravity(0.0f, -9.81f, 0.0f);
        w.createBody(1, makeGroundPlane(0.0f));
        for (int i = 0; i < 4; ++i) {
            auto opt = makeBox(static_cast<float>(i * 4), 0.45f, 0.0f,
                               1.0f + 0.2f * i, 0.8f, 1.2f - 0.1f * i, ObjectType::DYNAMIC_OBJECT, false);
            Quat q = Quat::fromAxisAngle(Vec3{0.2f, 1.0f, 0.3f}.normalized(), 0.25f * i);
            opt["qx"] = q.x; opt["qy"] = q.y; opt["qz"] = q.z; opt["qw"] = q.w;
            opt["vx"] = 1.8f + 0.4f * i;
            opt["vy"] = -2.2f - 0.3f * i;
            opt["vz"] = -0.9f + 0.5f * i;
            opt["wx"] = 0.6f * (i + 1);
            opt["wy"] = -0.4f * i;
            opt["wz"] = -0.5f * (i + 1);
            opt["restitution"] = 0.3f;
            w.createBody(10 + i, opt);
        }
        sd.resize(w.bodiesList.size());
        for (size_t i = 0; i < w.bodiesList.size(); ++i) {
            sd[i] = w.bodiesList[i]->getSolverData();
        }
        Body* floor = w.getBody(1);
        cc.resize(4);
        const int ptCounts[4] = {4, 3, 2, 4};
        for (int i = 0; i < 4; ++i) {
            Body* b = w.getBody(10 + i);
            ContactConstraint& c = cc[i];
            c.a = b;
            c.b = floor;
            c.context.a = &sd[b->worldIndex];
            c.context.b = &sd[floor->worldIndex];
            c.normal = Vec3(0.04f * i, -1.0f, -0.03f * i).normalized();
            c.restitution = 0.15f * i;
            c.staticFriction = 0.65f;
            c.kineticFriction = 0.45f;
            c.pointCount = ptCounts[i];
            const Vec3 offsets[4] = {
                {-0.3f, -0.4f, -0.3f}, {0.3f, -0.4f, -0.3f},
                {0.3f, -0.4f,  0.3f}, {-0.3f, -0.4f,  0.3f}
            };
            for (int p = 0; p < ptCounts[i]; ++p) {
                c.points[p].point = b->getPosition() + offsets[p];
                c.points[p].depth = 0.03f + 0.01f * p;
                c.points[p].normalImpulse = 0.2f + 0.05f * p;
                c.points[p].tangentImpulse1 = 0.04f * ((p & 1) ? 1.0f : -1.0f);
                c.points[p].tangentImpulse2 = -0.03f * ((p & 2) ? 1.0f : -1.0f);
            }
        }
    };

    World wScalar, wBatch;
    std::vector<SolverData> sdScalar, sdBatch;
    std::vector<ContactConstraint> ccScalar, ccBatch;
    setup(wScalar, sdScalar, ccScalar);
    setup(wBatch, sdBatch, ccBatch);

    const float dt = 1.0f / 60.0f;
    for (int i = 0; i < 4; ++i) {
        ccScalar[i].preSolve(dt, true, true, true, true);
    }

    ContactSimdBatch batch;
    for (int i = 0; i < 4; ++i) batch.ptrs[i] = &ccBatch[i];
    ContactConstraint::preSolveBatchSIMD(batch, dt, true, true, true, true);

    for (int iter = 0; iter < 8; ++iter) {
        for (int i = 0; i < 4; ++i) ccScalar[i].solveFast(iter == 7);
        ContactConstraint::solveFastBatchSIMD(batch, iter == 7);
    }

    for (int i = 0; i < 4; ++i) {
        int bIdx = wScalar.getBody(10 + i)->worldIndex;
        EXPECT_NEAR(sdBatch[bIdx].v.x, sdScalar[bIdx].v.x, 1e-4f);
        EXPECT_NEAR(sdBatch[bIdx].v.y, sdScalar[bIdx].v.y, 1e-4f);
        EXPECT_NEAR(sdBatch[bIdx].v.z, sdScalar[bIdx].v.z, 1e-4f);
        EXPECT_NEAR(sdBatch[bIdx].w.x, sdScalar[bIdx].w.x, 1e-4f);
        EXPECT_NEAR(sdBatch[bIdx].w.y, sdScalar[bIdx].w.y, 1e-4f);
        EXPECT_NEAR(sdBatch[bIdx].w.z, sdScalar[bIdx].w.z, 1e-4f);
        float totalNormal = 0.0f;
        for (int p = 0; p < ccScalar[i].pointCount; ++p) {
            totalNormal += ccScalar[i].points[p].normalImpulse;
            EXPECT_NEAR(ccBatch[i].points[p].normalImpulse, ccScalar[i].points[p].normalImpulse, 1e-4f);
            EXPECT_NEAR(ccBatch[i].points[p].tangentImpulse1, ccScalar[i].points[p].tangentImpulse1, 1e-4f);
            EXPECT_NEAR(ccBatch[i].points[p].tangentImpulse2, ccScalar[i].points[p].tangentImpulse2, 1e-4f);
        }
        EXPECT_GT(totalNormal, 0.0f);
    }
}

// 4b. Stack-allocated BVH queries & stack-allocated EPA/clipping narrowphase
TEST(PhaseCJointsAndSimdPerfTests, BvhStackQueriesAndStackEpaNarrowphase) {
    World world;
    world.setGravity(0.0f, -9.81f, 0.0f);
    world.createBody(1, makeGroundPlane(0.0f));

    // Populate 140 boxes across a grid to exercise deep BVH traversal in queryAabb & queryRay
    for (int i = 0; i < 140; ++i) {
        int gx = i % 14;
        int gz = i / 14;
        world.createBody(10 + i, makeBox(gx * 3.0f, 0.5f, gz * 3.0f, 1.0f, 1.0f, 1.0f, ObjectType::FIXED_OBJECT));
    }

    int aabbHits = world.queryAABB(-1.0f, -1.0f, -1.0f, 7.0f, 2.0f, 7.0f, 0xFFFFFFFFu, 0);
    // Plane + 3x3 boxes at (0,3,6)x(0,3,6) = 10 fixtures
    EXPECT_GE(aabbHits, 9);

    int rayHits = world.raycast(-5.0f, 0.5f, 0.0f, 50.0f, 0.5f, 0.0f, 0xFFFFFFFFu, QUERY_FLAG_RAY_ALL, -1);
    EXPECT_EQ(rayHits, 14); // All 14 boxes along z=0 row

    // Exercise stack-allocated GJK/EPA + clipping: drop convex hull onto resting convex hull & capsule onto cylinder
    int hullHandle = world.shapePool.allocateHull(makeCubeHull(0.5f));
    MockVal h1;
    h1["x"] = -10.0f; h1["y"] = 0.5f; h1["z"] = 0.0f;
    h1["shape"] = static_cast<int>(ObjectShape::CONVEX_HULL);
    h1["shapeHandle"] = hullHandle;
    h1["canSleep"] = false;
    world.createBody(500, h1);

    MockVal h2 = h1;
    h2["y"] = 1.65f;
    world.createBody(501, h2);

    MockVal cyl;
    cyl["x"] = -14.0f; cyl["y"] = 0.5f; cyl["z"] = 0.0f;
    cyl["shape"] = static_cast<int>(ObjectShape::CYLINDER);
    cyl["radius"] = 0.5f; cyl["halfHeight"] = 0.5f; cyl["canSleep"] = false;
    world.createBody(502, cyl);

    world.createBody(503, makeCapsule(-14.0f, 1.9f, 0.0f, 0.3f, 0.4f, false));

    for (int s = 0; s < 90; ++s) world.step();

    EXPECT_NEAR(world.getBody(500)->getY(), 0.5f, 0.08f);
    EXPECT_NEAR(world.getBody(501)->getY(), 1.5f, 0.12f);
    EXPECT_NEAR(world.getBody(502)->getY(), 0.5f, 0.08f);
    EXPECT_GT(world.getBody(503)->getY(), 1.3f);
}

// 5. Multi-island MT & ST stress and stability test (160+ dynamic bodies across 25+ independent islands)
TEST(PhaseCJointsAndSimdPerfTests, MultiIslandMtStressAndStability) {
    World world;
    world.setGravity(0.0f, -9.81f, 0.0f);
    world.setTimeStep(1.0f / 60.0f);
    world.createBody(1, makeGroundPlane(0.0f));

    int nextId = 10;
    int nextJointId = 1;
    std::vector<int> dynamicIds;
    std::vector<int> sleepingIslandHeads;
    std::vector<int> hingeIds;

    // 28 spatially separated islands on a 7x4 grid (spacing = 8m so islands never touch each other)
    for (int isl = 0; isl < 28; ++isl) {
        float cx = static_cast<float>(isl % 7) * 8.0f;
        float cz = static_cast<float>(isl / 7) * 8.0f;
        int kind = isl % 4;

        if (kind == 0) {
            // 6-body box + sphere stack island (can sleep)
            for (int k = 0; k < 4; ++k) {
                int id = nextId++;
                world.createBody(id, makeBox(cx, 0.5f + k * 1.01f, cz, 1.0f, 1.0f, 1.0f, ObjectType::DYNAMIC_OBJECT, true));
                dynamicIds.push_back(id);
                if (k == 3) sleepingIslandHeads.push_back(id);
            }
            for (int k = 0; k < 2; ++k) {
                int id = nextId++;
                world.createBody(id, makeSphere(cx + (k == 0 ? -1.4f : 1.4f), 0.6f, cz, 0.4f, ObjectType::DYNAMIC_OBJECT, true));
                dynamicIds.push_back(id);
            }
        } else if (kind == 1) {
            // 6-body spring-coupled island (4+ springs for SIMD spring batching inside island)
            int baseId = nextId;
            for (int k = 0; k < 6; ++k) {
                int id = nextId++;
                float lx = static_cast<float>(k % 3) * 1.4f - 1.4f;
                float ly = (k < 3) ? 0.5f : 1.7f;
                world.createBody(id, makeBox(cx + lx, ly, cz, 0.8f, 0.8f, 0.8f, ObjectType::DYNAMIC_OBJECT, false));
                dynamicIds.push_back(id);
            }
            // 3 vertical + 2 horizontal = 5 springs per island
            for (int k = 0; k < 3; ++k) {
                world.createSpringJoint(nextJointId++, baseId + k, baseId + k + 3, 0, 0, 0, 0, 0, 0, 1.1f, 5.0f, 0.7f);
            }
            world.createSpringJoint(nextJointId++, baseId, baseId + 1, 0, 0, 0, 0, 0, 0, 1.4f, 4.0f, 0.6f);
            world.createSpringJoint(nextJointId++, baseId + 1, baseId + 2, 0, 0, 0, 0, 0, 0, 1.4f, 4.0f, 0.6f);
        } else if (kind == 2) {
            // Motorized hinge spinner + 5 capsules/spheres nearby
            int anchorId = nextId++;
            world.createBody(anchorId, makeBox(cx, 2.5f, cz, 0.4f, 0.4f, 0.4f, ObjectType::FIXED_OBJECT));
            int armId = nextId++;
            world.createBody(armId, makeBox(cx, 2.5f, cz, 1.6f, 0.2f, 0.2f, ObjectType::DYNAMIC_OBJECT, false));
            world.getBody(anchorId)->disableCollisionWith(armId);
            dynamicIds.push_back(armId);

            int hId = nextJointId++;
            world.createHingeJoint(hId, anchorId, armId, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0);
            static_cast<HingeJoint*>(world.getJoint(hId))->setMotor(5.0f, 80.0f, true);
            hingeIds.push_back(hId);

            for (int k = 0; k < 5; ++k) {
                int id = nextId++;
                world.createBody(id, makeCapsule(cx + (k - 2) * 0.9f, 0.9f, cz + 1.5f, 0.25f, 0.35f, false));
                dynamicIds.push_back(id);
            }
        } else {
            // 6-body mixed sphere + box cluster
            for (int k = 0; k < 3; ++k) {
                int id = nextId++;
                world.createBody(id, makeBox(cx + (k - 1) * 1.1f, 0.5f, cz, 0.9f, 0.9f, 0.9f, ObjectType::DYNAMIC_OBJECT, true));
                dynamicIds.push_back(id);
            }
            for (int k = 0; k < 3; ++k) {
                int id = nextId++;
                world.createBody(id, makeSphere(cx + (k - 1) * 1.1f, 1.55f, cz, 0.38f, ObjectType::DYNAMIC_OBJECT, true));
                dynamicIds.push_back(id);
            }
        }
    }

    ASSERT_GE(static_cast<int>(dynamicIds.size()), 160);

    for (int s = 0; s < 60; ++s) {
        if (s == 30) {
            // Wake & disturb selected islands mid-simulation
            for (int id : sleepingIslandHeads) {
                if (Body* b = world.getBody(id)) {
                    b->applyImpulse(1.5f, 2.0f, 0.0f);
                }
            }
        }
        world.step();
    }

    for (int id : dynamicIds) {
        Body* b = world.getBody(id);
        ASSERT_NE(b, nullptr);
        Vec3 pos = b->getPosition();
        Quat q = b->getOrientation();
        Vec3 vel = b->getVelocity();
        Vec3 w = b->getAngularVelocity();
        EXPECT_TRUE(isFiniteVec3(pos)) << "Non-finite position on body " << id;
        EXPECT_TRUE(isFiniteQuat(q)) << "Non-finite orientation on body " << id;
        EXPECT_TRUE(isFiniteVec3(vel)) << "Non-finite velocity on body " << id;
        EXPECT_TRUE(isFiniteVec3(w)) << "Non-finite angular velocity on body " << id;
        EXPECT_GT(pos.y, -0.5f) << "Body " << id << " tunneled below ground plane";
        EXPECT_LT(vel.magnitude(), 100.0f) << "Body " << id << " exploded";
    }

    for (int hId : hingeIds) {
        auto* h = static_cast<HingeJoint*>(world.getJoint(hId));
        ASSERT_NE(h, nullptr);
        EXPECT_GT(h->getJointAngle(), 3.0f);
    }
}
