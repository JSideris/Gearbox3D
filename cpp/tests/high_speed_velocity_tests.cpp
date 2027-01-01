#include <gtest/gtest.h>
#include <cmath>
#include "world.h"
#include "body.h"
#include "fixture.h"

namespace {

MockVal sphere(float x, float y, float z) {
    MockVal opts;
    opts["shape"] = static_cast<int>(ObjectShape::SPHERE);
    opts["radius"] = 0.5f;
    opts["mass"] = 1.0f;
    opts["x"] = x;
    opts["y"] = y;
    opts["z"] = z;
    return opts;
}

}  // namespace

// Orbital-speed bodies (e.g. Transfer Window) must keep their velocity.
// Six bodies span a full 4-wide SIMD block plus two tail lanes.
TEST(HighSpeedVelocity, LinearVelocityAboveFormerLimitIsPreservedAcrossSteps) {
    World world;
    world.setGravity(0.0f, 0.0f, 0.0f);
    world.setTimeStep(1.0f / 60.0f);

    const Vec3 v0{12000.0f, -7500.0f, 3000.0f};
    for (int i = 1; i <= 6; ++i) {
        world.createBody(i, sphere(0.0f, static_cast<float>(i) * 1000.0f, 0.0f));
        world.getBody(i)->setVelocity(v0);
    }

    const int steps = 30;
    for (int s = 0; s < steps; ++s) world.step();

    const float dt = 1.0f / 60.0f;
    for (int i = 1; i <= 6; ++i) {
        Body* b = world.getBody(i);
        Vec3 v = b->getVelocity();
        EXPECT_NEAR(v.x, v0.x, 1e-2f) << "body " << i;
        EXPECT_NEAR(v.y, v0.y, 1e-2f) << "body " << i;
        EXPECT_NEAR(v.z, v0.z, 1e-2f) << "body " << i;
        EXPECT_NEAR(b->getX(), v0.x * dt * steps, 1.0f) << "body " << i;
        EXPECT_NEAR(b->getY() - static_cast<float>(i) * 1000.0f, v0.y * dt * steps, 1.0f) << "body " << i;
        EXPECT_NEAR(b->getZ(), v0.z * dt * steps, 1.0f) << "body " << i;
    }
}

TEST(HighSpeedVelocity, AngularVelocityAboveFormerLimitIsPreservedAcrossSteps) {
    World world;
    world.setGravity(0.0f, 0.0f, 0.0f);
    world.setTimeStep(1.0f / 60.0f);

    for (int i = 1; i <= 6; ++i) {
        world.createBody(i, sphere(static_cast<float>(i) * 100.0f, 0.0f, 0.0f));
        world.getBody(i)->setAngularVelocity({250.0f, -180.0f, 400.0f});
    }
    for (int s = 0; s < 10; ++s) world.step();

    for (int i = 1; i <= 6; ++i) {
        Vec3 w = world.getBody(i)->getAngularVelocity();
        EXPECT_NEAR(w.x, 250.0f, 1e-3f) << "body " << i;
        EXPECT_NEAR(w.y, -180.0f, 1e-3f) << "body " << i;
        EXPECT_NEAR(w.z, 400.0f, 1e-3f) << "body " << i;
        EXPECT_NEAR(world.getBody(i)->getOrientation().normSquared(), 1.0f, 1e-4f) << "body " << i;
    }
}

// Forces keep accelerating a body that is already above the former limit.
TEST(HighSpeedVelocity, ForcesStillAccelerateBodiesAboveFormerLimit) {
    World world;
    world.setGravity(0.0f, 0.0f, 0.0f);
    world.setTimeStep(1.0f / 60.0f);
    world.createBody(1, sphere(0.0f, 0.0f, 0.0f));
    Body* b = world.getBody(1);
    b->setVelocity({5000.0f, 0.0f, 0.0f});
    for (int s = 0; s < 60; ++s) {
        b->applyForce(100.0f, 0.0f, 0.0f);
        world.step();
    }
    EXPECT_NEAR(b->getVelocity().x, 5100.0f, 1e-1f);
}

// Kinematic bodies move by their set velocity during position integration.
TEST(HighSpeedVelocity, KinematicBodyTravelsAtHighSpeed) {
    World world;
    world.setGravity(0.0f, 0.0f, 0.0f);
    world.setTimeStep(1.0f / 60.0f);
    MockVal opts = sphere(0.0f, 0.0f, 0.0f);
    opts["type"] = static_cast<int>(ObjectType::KINEMATIC_OBJECT);
    world.createBody(1, opts);
    Body* b = world.getBody(1);
    b->setVelocity({0.0f, 0.0f, -20000.0f});
    for (int s = 0; s < 60; ++s) world.step();
    EXPECT_NEAR(b->getVelocity().z, -20000.0f, 1e-2f);
    EXPECT_NEAR(b->getZ(), -20000.0f, 1.0f);
}
