#include <gtest/gtest.h>
#include <cmath>
#include "world.h"
#include "body.h"
#include "fixture.h"
#include "contact-constraint.h"

namespace {

MockVal makePlane(float y, float rest = 0.0f) {
    MockVal o;
    o["type"] = static_cast<int>(ObjectType::FIXED_OBJECT);
    o["x"] = 0.0f; o["y"] = y; o["z"] = 0.0f;
    o["shape"] = static_cast<int>(ObjectShape::PLANE);
    o["nx"] = 0.0f; o["ny"] = 1.0f; o["nz"] = 0.0f;
    o["restitution"] = rest;
    o["sFriction"] = 0.6f;
    o["kFriction"] = 0.5f;
    return o;
}

MockVal makeBox(float x, float y, float z, float size = 1.0f, bool canSleep = true,
                ObjectType type = ObjectType::DYNAMIC_OBJECT) {
    MockVal o;
    o["type"] = static_cast<int>(type);
    o["x"] = x; o["y"] = y; o["z"] = z;
    o["shape"] = static_cast<int>(ObjectShape::BOX);
    o["width"] = size; o["height"] = size; o["depth"] = size;
    o["density"] = 1.0f;
    o["restitution"] = 0.0f;
    o["sFriction"] = 0.6f;
    o["kFriction"] = 0.5f;
    o["canSleep"] = canSleep;
    o["sleepTimeRequired"] = 0.3f;
    return o;
}

} // namespace

TEST(Phase2KrbIslandsSimdTests, KrbBounceEnergyConservationAndLoadedStack) {
    // 1. Elastic bounce under KRB must not gain artificial energy over many bounces
    World w;
    w.setGravity(0.0f, -9.81f, 0.0f);
    w.setTimeStep(1.0f / 60.0f);
    w.setHasKrb(true);
    w.createBody(1, makePlane(0.0f, 1.0f));

    MockVal s;
    s["x"] = 0.0f; s["y"] = 4.0f; s["z"] = 0.0f;
    s["shape"] = static_cast<int>(ObjectShape::SPHERE);
    s["radius"] = 0.5f;
    s["restitution"] = 1.0f;
    s["sFriction"] = 0.0f;
    s["kFriction"] = 0.0f;
    s["canSleep"] = false;
    w.createBody(2, s);

    Body* ball = w.getBody(2);
    const float initEnergy = ball->getMass() * 9.81f * ball->getY();
    float peakEnergy = 0.0f;
    for (int i = 0; i < 400; ++i) {
        w.step();
        float e = ball->getMass() * (9.81f * ball->getY() + 0.5f * ball->getVelocity().magnitudeSquared());
        peakEnergy = std::max(peakEnergy, e);
    }
    EXPECT_LE(peakEnergy, initEnergy * 1.05f);

    // 2. Loaded stack with heavy top box remains stable under KRB
    World stackWorld;
    stackWorld.setGravity(0.0f, -9.81f, 0.0f);
    stackWorld.setHasKrb(true);
    stackWorld.createBody(1, makePlane(0.0f, 0.0f));
    stackWorld.createBody(2, makeBox(0.0f, 0.5f, 0.0f, 1.0f, false));
    auto heavyTop = makeBox(0.0f, 1.5f, 0.0f, 1.0f, false);
    heavyTop["density"] = 5.0f;
    stackWorld.createBody(3, heavyTop);

    for (int i = 0; i < 180; ++i) stackWorld.step();
    EXPECT_NEAR(stackWorld.getBody(2)->getY(), 0.5f, 0.06f);
    EXPECT_NEAR(stackWorld.getBody(3)->getY(), 1.5f, 0.08f);
}

TEST(Phase2KrbIslandsSimdTests, SimdVsScalarContactParity) {
    World wScalar, wSimd;
    wScalar.setGravity(0.0f, -9.81f, 0.0f);
    wSimd.setGravity(0.0f, -9.81f, 0.0f);

    auto setup = [](World& w, std::vector<SolverData>& sd, std::vector<ContactConstraint>& cc) {
        w.createBody(1, makePlane(0.0f, 0.3f));
        for (int i = 0; i < 4; ++i) {
            auto opt = makeBox(static_cast<float>(i * 4), 0.45f, 0.0f, 1.0f, false);
            opt["vx"] = 1.5f + 0.5f * i;
            opt["vy"] = -2.0f - 0.3f * i;
            opt["vz"] = -0.8f + 0.4f * i;
            opt["wx"] = 0.5f * (i + 1);
            opt["wz"] = -0.3f * (i + 1);
            opt["restitution"] = 0.25f;
            w.createBody(10 + i, opt);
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
            c.normal = Vec3(0.05f * i, -1.0f, -0.03f * i).normalized();
            c.restitution = 0.25f;
            c.staticFriction = 0.6f;
            c.kineticFriction = 0.4f;
            c.pointCount = 2;
            c.points[0].point = b->getPosition() + Vec3(-0.3f, -0.45f, 0.2f);
            c.points[0].depth = 0.05f;
            c.points[0].normalImpulse = 0.2f;
            c.points[0].tangentImpulse1 = 0.05f;
            c.points[0].tangentImpulse2 = -0.03f;
            c.points[1].point = b->getPosition() + Vec3(0.3f, -0.45f, -0.2f);
            c.points[1].depth = 0.04f;
            c.points[1].normalImpulse = 0.15f;
            c.points[1].tangentImpulse1 = -0.02f;
            c.points[1].tangentImpulse2 = 0.04f;
        }
    };

    std::vector<SolverData> sdScalar, sdSimd;
    std::vector<ContactConstraint> ccScalar, ccSimd;
    setup(wScalar, sdScalar, ccScalar);
    setup(wSimd, sdSimd, ccSimd);

    const float dt = 1.0f / 60.0f;
    for (int i = 0; i < 4; ++i) {
        ccScalar[i].preSolve(dt, true, true, true, true);
    }
    ContactConstraint* batch[4] = {&ccSimd[0], &ccSimd[1], &ccSimd[2], &ccSimd[3]};
    ContactConstraint::preSolveSIMD(batch, dt, true, true, true, true);

    for (int iter = 0; iter < 8; ++iter) {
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
        for (int p = 0; p < 2; ++p) {
            EXPECT_NEAR(ccSimd[i].points[p].normalImpulse, ccScalar[i].points[p].normalImpulse, 1e-4f);
            EXPECT_NEAR(ccSimd[i].points[p].tangentImpulse1, ccScalar[i].points[p].tangentImpulse1, 1e-4f);
            EXPECT_NEAR(ccSimd[i].points[p].tangentImpulse2, ccScalar[i].points[p].tangentImpulse2, 1e-4f);
        }
    }
}

TEST(Phase2KrbIslandsSimdTests, DfsIslandsSleepIndependently) {
    World world;
    world.setGravity(0.0f, -9.81f, 0.0f);
    world.createBody(1, makePlane(0.0f, 0.0f));
    world.createBody(2, makeBox(-5.0f, 0.5f, 0.0f, 1.0f, true));
    world.createBody(3, makeBox(5.0f, 0.5f, 0.0f, 1.0f, true));

    for (int i = 0; i < 120; ++i) world.step();

    Body* left = world.getBody(2);
    Body* right = world.getBody(3);
    EXPECT_TRUE(left->isSleeping);
    EXPECT_TRUE(right->isSleeping);

    // Disturb only the left island
    left->applyImpulse(0.0f, 5.0f, 0.0f);
    for (int i = 0; i < 10; ++i) world.step();

    EXPECT_FALSE(left->isSleeping);
    EXPECT_TRUE(right->isSleeping);
}

TEST(Phase2KrbIslandsSimdTests, WakeOnSupportLoss) {
    World world;
    world.setGravity(0.0f, -9.81f, 0.0f);
    world.createBody(1, makeBox(0.0f, 0.0f, 0.0f, 2.0f, false, ObjectType::FIXED_OBJECT));
    world.createBody(2, makeBox(0.0f, 1.5f, 0.0f, 1.0f, true, ObjectType::DYNAMIC_OBJECT));

    for (int i = 0; i < 120; ++i) world.step();
    Body* top = world.getBody(2);
    ASSERT_TRUE(top->isSleeping);
    float restedY = top->getY();

    // Remove the supporting platform -> top box must wake and fall
    world.removeObject(1);
    for (int i = 0; i < 30; ++i) world.step();

    EXPECT_FALSE(top->isSleeping);
    EXPECT_LT(top->getY(), restedY - 0.5f);
}

TEST(Phase2KrbIslandsSimdTests, FlatBvhRotationsAndParallelDispatch) {
    World world;
    world.setGravity(0.0f, -9.81f, 0.0f);
    world.createBody(1, makePlane(0.0f, 0.1f));

    for (int i = 0; i < 80; ++i) {
        int gx = i % 10;
        int gz = i / 10;
        world.createBody(10 + i, makeBox(gx * 2.5f, 0.5f, gz * 2.5f, 1.0f, false));
    }

    // Balanced AVL-rotated BVH over 81 leaves should stay compact (height <= 12)
    EXPECT_LE(world.bvh.getHeight(), 12);

    for (int s = 0; s < 15; ++s) world.step();
    for (int i = 0; i < 80; ++i) {
        Body* b = world.getBody(10 + i);
        EXPECT_NEAR(b->getY(), 0.5f, 0.1f);
    }
}
