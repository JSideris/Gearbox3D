#include <gtest/gtest.h>
#include "world.h"
#include "body.h"

namespace {
MockVal floatBox(float x, float y = 0) {
    MockVal f;
    f["shape"] = int(ObjectShape::BOX);
    f["width"] = f["height"] = f["depth"] = 1.f;
    f["density"] = 500.f;
    f["localX"] = x;
    f["localY"] = y;
    return f;
}

TEST(FixtureWaterLoads, AggregateMotionAndAppliedWrenchArePreserved) {
    World w;
    w.setTimeStep(1.f/60);
    w.setGravity(0,-10,0);
    w.setWater(0,0,0,0,1,0,1000,true,0,0,0);
    MockVal body;
    body["vx"] = 2.f;
    body["wz"] = .25f;
    w.createBody(7, body);
    w.createFixture(7,11,floatBox(-1));
    w.createFixture(7,12,floatBox(1,.25f));
    auto sensor = floatBox(4);
    sensor["isSensor"] = true;
    w.createFixture(7,13,sensor);
    w.createFixture(7,14,floatBox(5,3));
    w.setBuoyancy(7,1000,2);
    w.setLoadReportingEnabled(true);
    World clone;
    ASSERT_TRUE(clone.restoreSnapshot(w.takeSnapshot()));
    clone.setLoadReportingEnabled(false);
    auto* b = w.getBody(7);
    Vec3 v = b->getVelocity(), omega = b->getAngularVelocity();
    auto invI = b->getWorldInverseInertia();
    w.step();
    clone.step();
    EXPECT_EQ(w.liveBodyFloatData, clone.liveBodyFloatData);
    Vec3 j{}, moment{};
    int buoyant = 0, drag = 0;
    for (auto& row : w.loadReports.rows) {
        j += row.linearImpulse;
        moment += row.point.cross(row.linearImpulse) + row.angularImpulse;
        if (row.kind != LoadKind::Buoyancy && row.kind != LoadKind::WaterDrag) continue;
        ASSERT_TRUE(row.fixtureId == 11 || row.fixtureId == 12);
        const bool left = row.fixtureId == 11;
        EXPECT_NEAR(row.point.x,left ? -1 : 1,1e-6);
        EXPECT_NEAR(row.point.y,left ? -.25f : -.125f,1e-6);
        if (row.kind == LoadKind::Buoyancy) {
            ++buoyant;
            EXPECT_FLOAT_EQ(row.displacedVolume, left ? .5f : .25f);
            EXPECT_FLOAT_EQ(row.submergedFraction, left ? .5f : .25f);
            EXPECT_NEAR(row.linearImpulse.y, (left ? 5000.f : 2500.f) / 60, 1e-5);
        } else {
            ++drag;
            EXPECT_LT(row.linearImpulse.x, 0);
            EXPECT_LT(row.angularImpulse.z, 0);
        }
    }
    EXPECT_EQ(buoyant, 2);
    EXPECT_EQ(drag, 2);
    EXPECT_LT((v + j * b->getInverseMass() - b->getVelocity()).magnitude(), 1e-5f);
    EXPECT_LT((omega + invI * moment - b->getAngularVelocity()).magnitude(), 1e-5f);
}

TEST(FixtureWaterLoads, SeparatedFloatsReceiveEachSubstepExactlyOnceAfterReplay) {
    World w;
    w.setVelocitySubSteps(4);
    w.setGravity(0,-10,0);
    w.setWater(0,0,0,0,1,0,1000,false,0,0,0);
    w.createBody(1, MockVal{});
    w.createFixture(1,11,floatBox(-1));
    w.createFixture(1,12,floatBox(1));
    w.setBuoyancy(1,0,0);
    w.setLoadReportingEnabled(true);
    const auto snapshot = w.takeSnapshot();
    for (int attempt = 0; attempt < 3; ++attempt) {
        ASSERT_TRUE(w.restoreSnapshot(snapshot));
        ASSERT_EQ(w.loadReports.count(), 0u);
        if (attempt) {
            w.removeObject(1);
            for (int i=0; i<2; ++i) {
                MockVal opts;
                opts["x"] = i ? 1.f : -1.f;
                w.createBody(i+2,opts);
                w.createFixture(i+2,i+11,floatBox(0));
                w.setBuoyancy(i+2,0,0);
            }
        }
        w.step();
        int seen[2][4] = {};
        for (auto& row : w.loadReports.rows) {
            if (row.kind != LoadKind::Buoyancy) continue;
            const int i = row.fixtureId - 11;
            ASSERT_TRUE(i == 0 || i == 1);
            ASSERT_LT(unsigned(row.substep),4u);
            ++seen[i][row.substep];
            EXPECT_EQ(row.bodyId, attempt ? i+2 : 1);
            EXPECT_NEAR(row.displacedVolume,.5f,1e-6f);
            EXPECT_NEAR(row.linearImpulse.y,5000.f/240,1e-5f);
        }
        for (auto& fixture : seen)
            for (int count : fixture) EXPECT_EQ(count,1);
    }
}
}
