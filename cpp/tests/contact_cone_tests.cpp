#include <gtest/gtest.h>
#include "body.h"
#include "world.h"

namespace {
TEST(ContactCone, FinalNormalBoundsBothTangentsAndAppliedMomentum) {
    World world;
    // Touching equal masses with contact arms parallel to the normal.
    // Normal and tangent solves are independent, so the exact final normal
    // impulse is half the initial closing speed, even with a stale warm start.
    constexpr float targets[] = {0, .25f, .75f, 2};
    for (int lane = 0; lane < 4; ++lane) {
        for (int side = 0; side < 2; ++side) {
            MockVal opts;
            opts["shape"] = int(ObjectShape::SPHERE);
            opts["radius"] = 1.f;
            opts["mass"] = 1.f;
            opts["y"] = side ? 1.f : -1.f;
            world.createBody(2 * lane + side + 1, opts);
        }
    }
    for (int iterations : {1, 4}) {
        SolverData states[3][8]{};
        ContactConstraint contacts[3][4];
        ContactConstraint* gathered[4];
        ContactSimdBatch packed;
        for (int lane = 0; lane < 4; ++lane) {
            const int j = lane * 2;
            for (int path = 0; path < 3; ++path) {
                SolverData& a = states[path][j];
                SolverData& b = states[path][j + 1];
                a.im = b.im = 1;
                a.invI = b.invI = SymMat3(1,1,1,0,0,0);
                b.v = {-4, -2 * targets[lane], -3};
                auto& c = contacts[path][lane];
                c.a = world.getBody(j + 1);
                c.b = world.getBody(j + 2);
                c.context = {&a, &b};
                c.normal = {0,1,0};
                c.staticFriction = .5f;
                c.kineticFriction = lane == 2 ? .25f : .5f;
                c.pointCount = 1;
                c.points[0].point = {};
                c.points[0].normalImpulse = 2;
                if (path < 2) c.preSolve(1.f/60, false, true, true, true);
            }
            gathered[lane] = &contacts[1][lane];
            packed.ptrs[lane] = &contacts[2][lane];
        }
        ContactConstraint::preSolveBatchSIMD(packed, 1.f/60, false, true, true, true);
        for (int i = 0; i < iterations; ++i) {
            for (auto& c : contacts[0]) c.solveFast(i == iterations - 1);
            ContactConstraint::solveFastSIMD(gathered, i == iterations - 1);
            ContactConstraint::solveFastBatchSIMD(packed, i == iterations - 1);
        }

        for (int lane = 0; lane < 4; ++lane) {
            const int j = lane * 2;
            const float n = targets[lane];
            const Vec3 incoming{-4,-2*n,-3};
            // First solve projects the stale impulse to the static boundary.
            // With another sliding iteration the kinetic coefficient applies.
            const float tangent = (lane == 2 && iterations > 1 ? .25f : .5f) * n;
            const Vec3 impulse{.8f*tangent,n,.6f*tangent};
            const Vec3 spin = Vec3{0,-1,0}.cross(impulse);
            for (int path = 0; path < 3; ++path) {
                SCOPED_TRACE(testing::Message() << "path=" << path << " lane=" << lane << " iterations=" << iterations);
                const auto& cp = contacts[path][lane].points[0];
                EXPECT_NEAR(cp.normalImpulse, n, 1e-6f);
                EXPECT_NEAR(std::hypot(cp.tangentImpulse1, cp.tangentImpulse2), tangent, 1e-6f);
                const auto& a = states[path][j];
                const auto& b = states[path][j+1];
                EXPECT_LT((a.v + impulse).magnitude(), 1e-6f);
                EXPECT_LT((b.v - incoming - impulse).magnitude(), 1e-6f);
                EXPECT_LT((a.w - spin).magnitude(), 1e-6f);
                EXPECT_LT((b.w - spin).magnitude(), 1e-6f);
                const float twiceEnergy = a.v.magnitudeSquared() + b.v.magnitudeSquared() +
                                          a.w.magnitudeSquared() + b.w.magnitudeSquared();
                EXPECT_LE(twiceEnergy, incoming.magnitudeSquared() + 1e-5f);
            }
            EXPECT_FLOAT_EQ(packed.tangentImpulse1[0][lane], contacts[2][lane].points[0].tangentImpulse1);
            EXPECT_FLOAT_EQ(packed.tangentImpulse2[0][lane], contacts[2][lane].points[0].tangentImpulse2);
        }
    }
}

TEST(ContactCone, FrictionlessMaterialDiscardsCachedTangentsBeforeWarmStart) {
    World world;
    MockVal opts;
    opts["shape"] = int(ObjectShape::SPHERE);
    opts["mass"] = 1.f;
    world.createBody(1, opts);
    world.createBody(2, opts);
    for (bool packed : {false, true}) {
        ContactConstraint c;
        c.a = world.getBody(1);
        c.b = world.getBody(2);
        c.normal = {0,1,0};
        c.staticFriction = c.kineticFriction = 0;
        c.pointCount = 1;
        c.points[0].normalImpulse = 1;
        c.points[0].tangentImpulse1 = .25f;
        c.points[0].tangentImpulse2 = -.1f;
        auto a = c.a->getSolverData();
        auto b = c.b->getSolverData();
        c.context = {&a, &b};
        if (packed) {
            ContactSimdBatch batch;
            batch.ptrs[0] = &c;
            ContactConstraint::preSolveBatchSIMD(batch, 1.f/60, false, true, true, true);
        } else {
            c.preSolve(1.f/60, false, true, true, true);
        }
        EXPECT_FLOAT_EQ(c.points[0].tangentImpulse1, 0);
        EXPECT_FLOAT_EQ(c.points[0].tangentImpulse2, 0);
        EXPECT_FLOAT_EQ(a.v.x, 0);
        EXPECT_FLOAT_EQ(b.v.z, 0);
    }
}
}
