#include <gtest/gtest.h>
#include "world.h"
#include "body.h"
#include "fixture.h"

namespace {
Body* ball(World& w, int id, float x, bool fixed = false, bool ccd = false) {
    MockVal o;
    o["type"] = int(fixed ? ObjectType::FIXED_OBJECT : ObjectType::DYNAMIC_OBJECT);
    o["shape"] = int(ObjectShape::SPHERE);
    o["radius"] = .25f;
    o["mass"] = 2.f;
    o["canSleep"] = false;
    o["x"] = x;
    o["ccd"] = ccd;
    w.createBody(id, o);
    return w.getBody(id);
}

TEST(LoadReports, PendingSourcesSurviveSnapshotAndImpulsesApplyOnlyOnce) {
    World w;
    w.setVelocitySubSteps(4);
    w.setGravity(0,-10,0);
    auto* b = ball(w, 1, 0);
    w.setLoadReportingEnabled(true);
    b->applyForce(120,0,0);
    b->applyTorque(0,0,6);
    b->applyImpulse(0,2,0, 1,0,0);
    w.createForceField({true,0,0,0, 100,0,0, 0,0,60});
    World clone;
    ASSERT_TRUE(clone.restoreSnapshot(w.takeSnapshot()));
    ASSERT_EQ(clone.loadReports.pending.size(),3u);
    clone.setLoadReportingEnabled(false);
    w.step();
    clone.step();
    EXPECT_EQ(w.liveBodyFloatData, clone.liveBodyFloatData);
    EXPECT_EQ(0u,clone.loadReports.count());
    Vec3 linear{}, angular{};
    int impulses = 0, torques = 0, fields = 0;
    for (size_t i=0; i<w.loadReports.count(); ++i) {
        auto row = w.loadReports.row(i);
        EXPECT_EQ(row.bodyId,1);
        linear += row.linearImpulse;
        angular += row.angularImpulse;
        if (row.kind == LoadKind::Impulse) {
            ++impulses;
            EXPECT_FLOAT_EQ(row.duration,0);
            EXPECT_FLOAT_EQ(row.point.x,1);
        } else {
            EXPECT_FLOAT_EQ(row.duration, 1.f/60/4);
        }
        if (row.kind == LoadKind::Torque) ++torques;
        if (row.kind == LoadKind::Field) ++fields;
    }
    EXPECT_EQ(impulses,1);
    EXPECT_EQ(torques,4);
    EXPECT_EQ(fields,4);
    EXPECT_LT((linear-b->getVelocity()*2).magnitude(),1e-5f);
    EXPECT_NEAR(angular.z,.1,1e-5); // r cross J belongs only to the point
    ASSERT_TRUE(clone.restoreSnapshot(w.takeSnapshot()));
    EXPECT_EQ(0u,clone.loadReports.count());
}

TEST(LoadReports, RecenterPreservesQueuedPointsAndDisableClearsThem) {
    World w;
    w.setVelocitySubSteps(1);
    w.setGravity(0,0,0);
    auto* b = ball(w,1,0);
    w.setLoadReportingEnabled(true);
    b->applyForce(0,600,0);
    b->setEnabled(false);
    b->applyImpulse(0,100,0, 0,0,0);
    b->setEnabled(true);
    b->applyForce(0,60,0);
    b->applyImpulse(0,2,0, 1,0,0);
    ASSERT_TRUE(b->setMassProperties(2,{.5f,0,0},SymMat3::diagonal(1,1,1)));
    w.step();
    ASSERT_EQ(w.loadReports.count(),2u);
    EXPECT_FLOAT_EQ(w.loadReports.row(0).point.x,0);
    EXPECT_FLOAT_EQ(w.loadReports.row(1).point.x,1);
    EXPECT_NEAR(b->getVelocity().y,1.5f,1e-5);
    EXPECT_NEAR(b->getAngularVelocity().z,.5f,1e-5);
}

TEST(LoadReports, CCDContactAndJointReactionsAreBalanced) {
    World w;
    w.setGravity(0,0,0);
    ball(w,1,0,true);
    auto* held = ball(w,2,2);
    w.createDistanceJoint(7,1,2,0,0,0,0,0,0,2);
    auto* shot = ball(w,3,10,false,true);
    shot->setVelocity({300,1,0});
    ball(w,4,12,true);
    w.setLoadReportingEnabled(true);
    held->applyForce(120,0,0);
    w.step();
    Vec3 contact{}, reaction{}, jointSum{}, contactSum{};
    float jointDuration = 0;
    for (size_t i=0; i<w.loadReports.count(); ++i) {
        const auto row = w.loadReports.row(i);
        if (row.kind == LoadKind::Joint) {
            EXPECT_EQ(row.jointId,7);
            jointSum += row.linearImpulse;
            if (row.bodyId == 2) {
                reaction += row.linearImpulse;
                jointDuration += row.duration;
            }
        }
        if (row.kind == LoadKind::Contact) {
            EXPECT_GT(row.timeOffset,0);
            EXPECT_LT(row.timeOffset,1.f/60);
            EXPECT_EQ(row.fixtureId,w.getBody(row.bodyId)->fixtures.front()->id);
            contactSum += row.linearImpulse;
            if (row.bodyId == 3) contact += row.linearImpulse;
        }
    }
    EXPECT_NEAR(jointDuration,1.f/60,1e-6);
    EXPECT_NEAR(reaction.x,-2,1e-5);
    EXPECT_NEAR(jointSum.magnitude(),0,1e-5);
    EXPECT_NEAR(contactSum.magnitude(),0,1e-5);
    EXPECT_LT(contact.x,-100);
    EXPECT_LT((contact - (shot->getVelocity()-Vec3{300,1,0})*2).magnitude(),1e-4);
}
}
