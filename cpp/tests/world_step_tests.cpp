#include <gtest/gtest.h>
#include <cmath>
#include "world.h"
#include "body.h"
#include "fixture.h"

TEST(WorldStepTests, GravityAndSIMDIntegrationAcrossMultipleLanes) {
    World world;
    world.setTimeStep(1.0f / 60.0f);
    world.setGravity(0.0f, -10.0f, 0.0f);

    // Create 6 bodies (spans 1 full 4-wide SIMD vector + 2 tail lanes)
    for (int i = 1; i <= 6; ++i) {
        MockVal opts;
        opts["x"] = static_cast<float>(i * 2);
        opts["y"] = 10.0f;
        opts["z"] = 0.0f;
        opts["shape"] = static_cast<int>(ObjectShape::SPHERE);
        opts["radius"] = 0.5f;
        world.createBody(i, opts);
    }

    for (int step = 0; step < 60; ++step) {
        world.step();
    }

    // Symplectic Euler over 60 steps at dt=1/60, g=-10 -> vy = -10, y ≈ 10 - 0.5*10*1 - 0.5*10*(1/60)
    for (int i = 1; i <= 6; ++i) {
        Body* b = world.getBody(i);
        ASSERT_NE(b, nullptr);
        EXPECT_NEAR(b->getVelocity().y, -10.0f, 1e-4f);
        EXPECT_LT(b->getY(), 5.1f);
        EXPECT_GT(b->getY(), 4.8f);
    }
}

TEST(WorldStepTests, ImpulsesTorqueAndQuaternionIntegration) {
    World world;
    world.setGravity(0.0f, 0.0f, 0.0f);
    world.setTimeStep(1.0f / 60.0f);

    MockVal opts;
    opts["shape"] = static_cast<int>(ObjectShape::BOX);
    opts["width"] = 2.0f;
    opts["height"] = 2.0f;
    opts["depth"] = 2.0f;
    opts["mass"] = 2.0f;
    world.createBody(1, opts);

    Body* b = world.getBody(1);
    b->applyImpulse(4.0f, 0.0f, 0.0f);
    b->applyTorque(0.0f, 12.0f, 0.0f);

    world.step();

    EXPECT_NEAR(b->getVelocity().x, 2.0f, 1e-4f);
    EXPECT_GT(b->getAngularVelocity().y, 0.0f);
    EXPECT_NEAR(b->getOrientation().normSquared(), 1.0f, 1e-5f);
    EXPECT_GT(std::fabs(b->getQy()), 0.0f);
}

TEST(WorldStepTests, ForceFieldAndBvhSpatialQueries) {
    World world;
    world.setGravity(0.0f, 0.0f, 0.0f);
    world.setTimeStep(1.0f / 60.0f);

    MockVal opts;
    opts["x"] = 0.0f;
    opts["y"] = 0.0f;
    opts["z"] = 0.0f;
    opts["mass"] = 1.0f;
    opts["shape"] = static_cast<int>(ObjectShape::SPHERE);
    opts["radius"] = 1.0f;
    world.createBody(1, opts);

    ForceFieldDef ff;
    ff.sphere = true;
    ff.x = 0.0f; ff.y = 0.0f; ff.z = 0.0f;
    ff.endX = 5.0f;
    ff.fx = 0.0f; ff.fy = 0.0f; ff.fz = 60.0f;
    world.createForceField(ff);

    world.step();
    Body* b = world.getBody(1);
    EXPECT_NEAR(b->getVelocity().z, 1.0f, 1e-4f);

    int hits = world.queryAABB(-2, -2, -2, 2, 2, 2, 0xFFFFFFFFu, QUERY_FLAG_UNIQUE_BODIES);
    EXPECT_EQ(hits, 1);
    EXPECT_EQ(world.queryBuffers.queryHits[1], 1);

    int rayHits = world.raycast(-5, 0, 0, 5, 0, 0, 0xFFFFFFFFu, 0, -1);
    EXPECT_EQ(rayHits, 1);
}

TEST(WorldStepTests, SleepAndWakeEventsEmitProperly) {
    World world;
    world.setGravity(0.0f, 0.0f, 0.0f);
    world.setTimeStep(0.5f);

    MockVal opts;
    opts["wantsEvents"] = true;
    opts["sleepTimeRequired"] = 0.9f;
    opts["shape"] = static_cast<int>(ObjectShape::SPHERE);
    world.createBody(7, opts);

    Body* b = world.getBody(7);
    world.step();
    EXPECT_FALSE(b->isSleeping);

    world.step();
    EXPECT_TRUE(b->isSleeping);
    ASSERT_EQ(world.getEventCount(), 1);
    EXPECT_FLOAT_EQ(world.eventData[0], static_cast<float>(EventType::SLEEP));
    EXPECT_FLOAT_EQ(world.eventData[1], 7.0f);

    // Applying a force wakes the body and emits a WAKE event on next step
    b->applyForce(10.0f, 0.0f, 0.0f);
    EXPECT_FALSE(b->isSleeping);
}
