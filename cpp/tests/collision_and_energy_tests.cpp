#include <gtest/gtest.h>
#include <cmath>
#include "world.h"
#include "body.h"
#include "fixture.h"

namespace {

MockVal makePlaneOpts(float y, float nx, float ny, float nz, float sFric = 0.6f, float kFric = 0.5f, float rest = 0.0f) {
    MockVal o;
    o["type"] = static_cast<int>(ObjectType::FIXED_OBJECT);
    o["x"] = 0.0f; o["y"] = y; o["z"] = 0.0f;
    o["shape"] = static_cast<int>(ObjectShape::PLANE);
    o["nx"] = nx; o["ny"] = ny; o["nz"] = nz;
    o["sFriction"] = sFric;
    o["kFriction"] = kFric;
    o["restitution"] = rest;
    return o;
}

MockVal makeBoxOpts(float x, float y, float z, float w, float h, float d,
                    float sFric = 0.6f, float kFric = 0.5f, float rest = 0.0f,
                    ObjectType type = ObjectType::DYNAMIC_OBJECT) {
    MockVal o;
    o["type"] = static_cast<int>(type);
    o["x"] = x; o["y"] = y; o["z"] = z;
    o["shape"] = static_cast<int>(ObjectShape::BOX);
    o["width"] = w; o["height"] = h; o["depth"] = d;
    o["density"] = 1.0f;
    o["sFriction"] = sFric;
    o["kFriction"] = kFric;
    o["restitution"] = rest;
    o["canSleep"] = false;
    return o;
}

MockVal makeSphereOpts(float x, float y, float z, float r, float rest = 1.0f,
                       float sFric = 0.0f, float kFric = 0.0f,
                       ObjectType type = ObjectType::DYNAMIC_OBJECT) {
    MockVal o;
    o["type"] = static_cast<int>(type);
    o["x"] = x; o["y"] = y; o["z"] = z;
    o["shape"] = static_cast<int>(ObjectShape::SPHERE);
    o["radius"] = r;
    o["density"] = 1.0f;
    o["restitution"] = rest;
    o["sFriction"] = sFric;
    o["kFriction"] = kFric;
    o["canSleep"] = false;
    return o;
}

} // namespace

TEST(Phase1CollisionAndEnergyTests, SphereSphereHeadOnElasticCollision) {
    World world;
    world.setGravity(0.0f, 0.0f, 0.0f);
    world.setTimeStep(1.0f / 60.0f);

    auto optA = makeSphereOpts(-2.0f, 0.0f, 0.0f, 0.5f, 1.0f);
    optA["vx"] = 5.0f;
    auto optB = makeSphereOpts(2.0f, 0.0f, 0.0f, 0.5f, 1.0f);
    optB["vx"] = -5.0f;

    world.createBody(1, optA);
    world.createBody(2, optB);

    Body* a = world.getBody(1);
    Body* b = world.getBody(2);
    float initialMomentum = a->getMass() * a->getVelocity().x + b->getMass() * b->getVelocity().x;

    for (int i = 0; i < 60; ++i) {
        world.step();
    }

    EXPECT_LT(a->getVelocity().x, -4.5f);
    EXPECT_GT(b->getVelocity().x, 4.5f);
    float finalMomentum = a->getMass() * a->getVelocity().x + b->getMass() * b->getVelocity().x;
    EXPECT_NEAR(finalMomentum, initialMomentum, 1e-2f);
}

TEST(Phase1CollisionAndEnergyTests, BouncingSphereConservesEnergyUnderKrb) {
    World world;
    world.setGravity(0.0f, -9.81f, 0.0f);
    world.setTimeStep(1.0f / 60.0f);
    world.setHasKrb(true);

    world.createBody(1, makePlaneOpts(0.0f, 0.0f, 1.0f, 0.0f, 0.0f, 0.0f, 1.0f));
    const float dropY = 5.0f;
    world.createBody(2, makeSphereOpts(0.0f, dropY, 0.0f, 0.5f, 1.0f));

    Body* ball = world.getBody(2);
    float maxApexAfterBounce = 0.0f;
    bool bounced = false;

    for (int step = 0; step < 300; ++step) {
        world.step();
        if (ball->getVelocity().y > 0.5f) bounced = true;
        if (bounced && ball->getY() > maxApexAfterBounce) {
            maxApexAfterBounce = ball->getY();
        }
        EXPECT_LE(ball->getY(), dropY + 0.15f);
        EXPECT_GE(ball->getY(), 0.35f);
    }

    EXPECT_TRUE(bounced);
    EXPECT_GT(maxApexAfterBounce, dropY * 0.85f);
    EXPECT_LT(maxApexAfterBounce, dropY + 0.15f);
}

TEST(Phase1CollisionAndEnergyTests, RestingBoxStackRemainsStable) {
    World world;
    world.setGravity(0.0f, -9.81f, 0.0f);
    world.setTimeStep(1.0f / 60.0f);
    world.setVelocityIterations(10);
    world.setPositionIterations(4);

    world.createBody(1, makePlaneOpts(0.0f, 0.0f, 1.0f, 0.0f, 0.7f, 0.6f, 0.0f));
    world.createBody(2, makeBoxOpts(0.0f, 0.5f, 0.0f, 1.0f, 1.0f, 1.0f, 0.7f, 0.6f, 0.0f));
    world.createBody(3, makeBoxOpts(0.0f, 1.5f, 0.0f, 1.0f, 1.0f, 1.0f, 0.7f, 0.6f, 0.0f));
    world.createBody(4, makeBoxOpts(0.0f, 2.5f, 0.0f, 1.0f, 1.0f, 1.0f, 0.7f, 0.6f, 0.0f));

    for (int i = 0; i < 240; ++i) {
        world.step();
    }

    Body* b1 = world.getBody(2);
    Body* b2 = world.getBody(3);
    Body* b3 = world.getBody(4);

    EXPECT_NEAR(b1->getY(), 0.5f, 0.05f);
    EXPECT_NEAR(b2->getY(), 1.5f, 0.08f);
    EXPECT_NEAR(b3->getY(), 2.5f, 0.10f);
    EXPECT_LT(std::fabs(b3->getX()), 0.15f);
    EXPECT_LT(std::fabs(b3->getZ()), 0.15f);
    EXPECT_LT(b3->getVelocity().magnitude(), 0.15f);
}

TEST(Phase1CollisionAndEnergyTests, InclinedPlaneFrictionHoldsHighFrictionAndSlidesLowFriction) {
    const float angle = 20.0f * 3.14159265f / 180.0f;
    const float nx = std::sin(angle);
    const float ny = std::cos(angle);
    const Quat tilt = Quat::fromAxisAngle({0.0f, 0.0f, -1.0f}, angle);

    {
        World world;
        world.setGravity(0.0f, -9.81f, 0.0f);
        world.createBody(1, makePlaneOpts(0.0f, nx, ny, 0.0f, 0.8f, 0.7f, 0.0f));
        auto boxOpt = makeBoxOpts(nx * 0.5f, ny * 0.5f, 0.0f, 1.0f, 1.0f, 1.0f, 0.8f, 0.7f, 0.0f);
        boxOpt["qx"] = tilt.x; boxOpt["qy"] = tilt.y; boxOpt["qz"] = tilt.z; boxOpt["qw"] = tilt.w;
        world.createBody(2, boxOpt);

        Vec3 startPos = world.getBody(2)->getPosition();
        for (int i = 0; i < 120; ++i) world.step();
        Vec3 endPos = world.getBody(2)->getPosition();
        EXPECT_LT((endPos - startPos).magnitude(), 0.15f);
    }

    {
        World world;
        world.setGravity(0.0f, -9.81f, 0.0f);
        world.createBody(1, makePlaneOpts(0.0f, nx, ny, 0.0f, 0.05f, 0.05f, 0.0f));
        auto boxOpt = makeBoxOpts(nx * 0.5f, ny * 0.5f, 0.0f, 1.0f, 1.0f, 1.0f, 0.05f, 0.05f, 0.0f);
        boxOpt["qx"] = tilt.x; boxOpt["qy"] = tilt.y; boxOpt["qz"] = tilt.z; boxOpt["qw"] = tilt.w;
        world.createBody(2, boxOpt);

        Vec3 startPos = world.getBody(2)->getPosition();
        for (int i = 0; i < 120; ++i) world.step();
        Vec3 endPos = world.getBody(2)->getPosition();
        EXPECT_GT(endPos.x - startPos.x, 1.5f);
    }
}

TEST(Phase1CollisionAndEnergyTests, SphereRestsOnStaticBox) {
    World world;
    world.setGravity(0.0f, -9.81f, 0.0f);
    world.createBody(1, makeBoxOpts(0.0f, -0.5f, 0.0f, 10.0f, 1.0f, 10.0f, 0.5f, 0.4f, 0.0f, ObjectType::FIXED_OBJECT));
    auto sOpt = makeSphereOpts(0.0f, 2.0f, 0.0f, 0.5f, 0.0f, 0.5f, 0.4f);
    sOpt["wantsEvents"] = true;
    world.createBody(2, sOpt);

    bool sawStart = false;
    for (int i = 0; i < 120; ++i) {
        world.step();
        for (int e = 0; e < world.getEventCount(); ++e) {
            int type = static_cast<int>(world.eventData[e * 6 + 0]);
            if (type == static_cast<int>(EventType::COLLISION_START)) sawStart = true;
        }
    }

    EXPECT_TRUE(sawStart);
    Body* sphere = world.getBody(2);
    EXPECT_NEAR(sphere->getY(), 0.5f, 0.05f);
    EXPECT_LT(sphere->getVelocity().magnitude(), 0.1f);
}

TEST(Phase1CollisionAndEnergyTests, SphereChainWarmStartCannotCreateAnotherImpact) {
    for (bool krb : {false, true}) {
        World world;
        world.setGravity(0, 0, 0);
        world.setTimeStep(1.0f / 60);
        world.setHasKrb(krb);
        auto incoming = makeSphereOpts(0, 0, 0, 0.5f);
        incoming["vx"] = 3.0f;
        world.createBody(1, incoming);
        // Start one step into the impact so the separating pair stays in contact.
        world.createBody(2, makeSphereOpts(0.95f, 0, 0, 0.5f));
        world.createBody(3, makeSphereOpts(1.95f, 0, 0, 0.5f));
        for (int step = 0; step < 3; ++step) {
            world.step();
            float speedSquared = 0, momentumPerMass = 0;
            for (int id = 1; id <= 3; ++id) {
                Vec3 v = world.getBody(id)->getVelocity();
                speedSquared += v.magnitudeSquared();
                momentumPerMass += v.x;
            }
            EXPECT_NEAR(momentumPerMass, 3.0f, 1e-4f);
            EXPECT_NEAR(speedSquared, 9.0f, 1e-3f);
        }
    }
}

TEST(Phase1CollisionAndEnergyTests, SpheresCannotBounceAcrossUnreachableGap) {
    for (bool krb : {false, true}) {
        World world;
        world.setGravity(0, 0, 0);
        world.setTimeStep(1.0f / 60);
        world.setHasKrb(krb);
        world.setSpeculativeMargin(0.01f);
        auto incoming = makeSphereOpts(0, 0, 0, 0.5f);
        incoming["vx"] = 0.1f;
        world.createBody(1, incoming);
        world.createBody(2, makeSphereOpts(1.008f, 0, 0, 0.5f));
        for (int i = 0; i < 4; ++i) {
            world.step();
            EXPECT_NEAR(world.getBody(1)->getVelocity().x, 0.1f, 1e-6f);
            EXPECT_NEAR(world.getBody(2)->getVelocity().x, 0, 1e-6f);
        }
        world.step();
        EXPECT_NEAR(world.getBody(2)->getVelocity().x, 0.1f, 1e-6f);
    }
}

TEST(Phase1CollisionAndEnergyTests, SeparatingSpheresReleaseCachedFriction) {
    World world;
    world.setGravity(0, 0, 0);
    world.setTimeStep(1.0f / 60);
    auto incoming = makeSphereOpts(0, 0, 0, 0.5f, 1, 0.7f, 0.6f);
    incoming["vx"] = 2.0f;
    incoming["vy"] = 8.0f;
    world.createBody(1, incoming);
    world.createBody(2, makeSphereOpts(0.95f, 0, 0, 0.5f, 1, 0.7f, 0.6f));
    world.step();
    Body* ball = world.getBody(2);
    Vec3 velocity = ball->getVelocity(), spin = ball->getAngularVelocity();
    ASSERT_GT(velocity.y, 0.0f);
    world.step();
    EXPECT_LT((ball->getVelocity() - velocity).magnitude(), 1e-5f);
    EXPECT_LT((ball->getAngularVelocity() - spin).magnitude(), 1e-5f);
}

TEST(Phase1CollisionAndEnergyTests, SphereImpactUsesPreWarmStartVelocitiesInEveryLane) {
    World world;
    world.setGravity(0, 0, 0);
    ContactConstraint scalar[4], packed[4];
    SolverData states[8], lanes[8];
    ContactSimdBatch batch;
    constexpr float dt = 1.0f / 60;
    // Touching, separated beyond reach, within reach, and separating with friction.
    const float speeds[] = {0, 0.1f, 2, -1};
    const float gaps[] = {0, 0.008f, 0.008f, 0};
    for (int i = 0; i < 4; ++i) {
        int j = 2 * i;
        auto opts = makeSphereOpts(0, i * 2, 0, 0.5f);
        opts["vx"] = speeds[i];
        world.createBody(j + 1, opts);
        world.createBody(j + 2, makeSphereOpts(1 + gaps[i], i * 2, 0, 0.5f));
        auto& c = scalar[i];
        c.a = world.getBody(j + 1);
        c.b = world.getBody(j + 2);
        c.normal = {1, 0, 0};
        c.restitution = 1;
        c.pointCount = 1;
        c.points[0].point = {0.5f + gaps[i] / 2, 2.0f * i, 0};
        c.points[0].depth = -gaps[i];
        states[j] = c.a->getSolverData();
        states[j + 1] = c.b->getSolverData();
        if (i == 0) states[j].v.x += 3; // Previous constraint's warm start.
        if (i == 3) {
            states[j].v.y = 1;
            c.points[0].normalImpulse = 1;
            c.points[0].tangentImpulse1 = 0.2f;
        }
        lanes[j] = states[j];
        lanes[j + 1] = states[j + 1];
        packed[i] = c;
        c.context = {&states[j], &states[j + 1]};
        packed[i].context = {&lanes[j], &lanes[j + 1]};
        batch.ptrs[i] = &packed[i];
        c.preSolve(dt, true, true, true, true);
    }
    ContactConstraint::preSolveBatchSIMD(batch, dt, true, true, true, true);
    for (int i = 0; i < 4; ++i) {
        EXPECT_FLOAT_EQ(scalar[i].points[0].bias, batch.bias[0][i]);
        EXPECT_FLOAT_EQ(batch.bias[0][i], i == 2 ? -2 : gaps[i] / dt);
    }
    for (int iter = 0; iter < 3; ++iter) {
        for (auto& c : scalar) c.solveFast(iter == 2);
        ContactConstraint::solveFastBatchSIMD(batch, iter == 2);
    }
    EXPECT_NEAR(lanes[0].v.x, 1.5f, 1e-5f);
    EXPECT_NEAR(lanes[6].v.y, 1, 1e-5f);
    for (int j = 0; j < 8; ++j) {
        EXPECT_LT((states[j].v - lanes[j].v).magnitude(), 1e-5f);
        EXPECT_LT((states[j].w - lanes[j].w).magnitude(), 1e-5f);
    }
}
