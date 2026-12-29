#include <cmath>
#include <string>
#include <gtest/gtest.h>
#include "world.h"
#include "body.h"

namespace {
Body* setupImpact(World& world, float x, float speed, int substeps) {
    world.setTimeStep(1.0f / 60);
    world.setGravity(0, 0, 0);
    world.setVelocitySubSteps(substeps);
    MockVal wall;
    wall["type"] = static_cast<int>(ObjectType::FIXED_OBJECT);
    wall["shape"] = static_cast<int>(ObjectShape::BOX);
    wall["width"] = 0.1f;
    wall["height"] = 4.0f;
    wall["depth"] = 4.0f;
    wall["restitution"] = 0.0f;
    world.createBody(1, wall);

    MockVal ball;
    ball["shape"] = static_cast<int>(ObjectShape::SPHERE);
    ball["radius"] = 0.2f;
    ball["density"] = 1.0f;
    ball["x"] = x;
    ball["vx"] = speed;
    ball["canSleep"] = false;
    ball["wantsEvents"] = true;
    ball["restitution"] = 0.0f;
    world.createBody(2, ball);
    return world.getBody(2);
}

TEST(MilestoneBaseline, ThinWallResolution) {
    for (int steps : {1, 50}) {
        World world;
        Body* ball = setupImpact(world, -2.5f, 300.0f, steps);
        world.step();
        // Record coarse tunnelling without making a missed collision mandatory.
        RecordProperty(steps == 1 ? "coarse_x" : "fine_x", std::to_string(ball->getX()));
        EXPECT_TRUE(std::isfinite(ball->getX()));
        if (steps == 50) EXPECT_LT(ball->getX(), -0.19f);
    }
}

TEST(MilestoneBaseline, NormalImpulseAndContactHistory) {
    World world;
    Body* ball = setupImpact(world, -0.25f, 5.0f, 1);
    world.step();
    ASSERT_EQ(world.eventData.size(), 6u);
    EXPECT_EQ(world.eventData[0], static_cast<int>(EventType::COLLISION_START));
    EXPECT_GT(world.eventData[5], 0);
    EXPECT_NEAR(world.eventData[5], ball->getMass() * (5.0f - ball->getVelocity().x), 1e-5f);

    // Rebuilding just the transforms and velocities repeats the start event.
    World rebuilt;
    setupImpact(rebuilt, ball->getX(), ball->getVelocity().x, 1);
    world.eventData.clear();
    world.step();
    rebuilt.step();
    EXPECT_TRUE(world.eventData.empty());
    ASSERT_EQ(rebuilt.eventData.size(), 6u);
    EXPECT_EQ(rebuilt.eventData[0], static_cast<int>(EventType::COLLISION_START));
}
} // namespace
