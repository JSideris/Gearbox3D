#include <gtest/gtest.h>
#include "world.h"
#include "body.h"
#include "fixture.h"

namespace {
MockVal ball(float x, float vx, bool sensor = false) {
    MockVal o;
    o["type"] = static_cast<int>(ObjectType::DYNAMIC_OBJECT);
    o["shape"] = static_cast<int>(ObjectShape::SPHERE);
    o["radius"] = 0.5f;
    o["density"] = 1.f;
    o["x"] = x;
    o["vx"] = vx;
    o["restitution"] = 1.f;
    o["isSensor"] = sensor;
    o["sensorContacts"] = true;
    return o;
}
}

TEST(ContactReports, TransientImpactMatchesMomentumAcrossSubsteps) {
    World world;
    world.setGravity(0, 0, 0);
    world.setVelocitySubSteps(4);
    world.createBody(11, ball(-0.5f, 6));
    world.createBody(22, ball(0.5f, -6));
    EXPECT_FALSE(world.getContactReportingEnabled());
    world.setContactReportingEnabled(true);
    world.step();
    const auto& reports = world.contactReports;
    ASSERT_EQ(reports.count(), 1u);
    EXPECT_EQ(reports.ints[0], 11);
    EXPECT_EQ(reports.ints[1], 22);
    EXPECT_EQ(reports.ints[2], world.getBody(11)->fixtures.front()->id);
    EXPECT_EQ(reports.ints[3], world.getBody(22)->fixtures.front()->id);
    EXPECT_EQ(reports.ints[5], 0);
    EXPECT_EQ(reports.ints[6], 0);
    auto* a = world.getBody(11);
    EXPECT_NEAR(reports.floats[7], (6 - a->getVelocity().x) * a->getMass(), 1e-5f);
    EXPECT_NEAR(reports.floats[16], 12, 1e-5f);
    EXPECT_FLOAT_EQ(reports.floats[17], reports.floats[7]);
    world.step();
    EXPECT_EQ(reports.count(), 0u);
}

TEST(ContactReports, SensorsAreObservableWithoutImpulses) {
    World world;
    world.setGravity(0, 0, 0);
    world.createBody(1, ball(-0.4f, 1, true));
    world.createBody(2, ball(0.4f, -1));
    world.step();
    EXPECT_EQ(world.contactReports.count(), 0u);
    world.setContactReportingEnabled(true);
    world.step();
    ASSERT_EQ(world.contactReports.count(), 1u);
    EXPECT_EQ(world.contactReports.ints[6], 1);
    EXPECT_FLOAT_EQ(world.contactReports.floats[7], 0);
    EXPECT_FLOAT_EQ(world.getBody(1)->getVelocity().x, 1);
    world.setContactReportingEnabled(false);
    EXPECT_EQ(world.contactReports.count(), 0u);
}

TEST(ContactReports, SustainedSupportAccumulatesAcrossSolves) {
    World world;
    world.setGravity(0, -9.81f, 0);
    world.setVelocitySubSteps(4);
    world.setContactReportingEnabled(true);
    auto floor = ball(0, 0);
    floor["type"] = static_cast<int>(ObjectType::FIXED_OBJECT);
    floor["restitution"] = 0.f;
    auto top = ball(0, 0);
    top["y"] = 1.f;
    top["restitution"] = 0.f;
    world.createBody(1, floor);
    world.createBody(2, top);
    const auto& reports = world.contactReports;
    for (int step = 0; step < 2; ++step) {
        world.step();
        ASSERT_EQ(reports.count(), 4u);
        float total = 0.f;
        for (size_t i = 0; i < reports.count(); ++i) {
            total += reports.floats[i * ContactReports::FLOAT_STRIDE + 7];
            EXPECT_EQ(reports.ints[i * ContactReports::INT_STRIDE + 5], i);
        }
        EXPECT_NEAR(total, world.getBody(2)->getMass() * 9.81f * world.timeStep, 1e-5f);
        EXPECT_NEAR(reports.floats[17], total, 1e-5f);
    }
    world.clear();
    EXPECT_EQ(reports.count(), 0u);
}
