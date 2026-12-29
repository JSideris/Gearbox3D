#include <gtest/gtest.h>
#include "world.h"
#include "body.h"

namespace {
Body* addCube(World& w, int id, float x, bool fixed = false) {
    MockVal opts;
    opts["type"] = int(fixed ? ObjectType::FIXED_OBJECT : ObjectType::DYNAMIC_OBJECT);
    opts["shape"] = int(ObjectShape::BOX);
    opts["mass"] = 2.f;
    opts["x"] = x;
    opts["canSleep"] = false;
    opts["maskBits"] = 0;
    w.createBody(id, opts);
    return w.getBody(id);
}

TEST(JointReactions, DistanceReportsFullStepAndRestores) {
    for (int hz : {60,120}) for (int steps : {1,2,4,8}) {
        World w;
        w.setGravity(0,0,0);
        w.setTimeStep(1.f/hz);
        w.setVelocitySubSteps(steps);
        addCube(w, 1, 0, true);
        auto* b = addCube(w, 2, 2);
        w.createDistanceJoint(1, 1,2, 0,0,0, 0,0,0, 2);
        auto* j = w.getJoint(1);
        for (float force : {120.f,120.f,-60.f,0.f,30.f}) {
            b->applyForce(force,0,0);
            w.step();
            ASSERT_NEAR(j->getReactionForce(hz).x, -force, 1e-4f) << hz << " Hz, " << steps << " substeps";
        }
        World other;
        ASSERT_TRUE(other.restoreSnapshot(w.takeSnapshot()));
        EXPECT_NEAR(other.getJoint(1)->getReactionForce(hz).x, -30, 1e-4f);
        other.step();
        EXPECT_NEAR(other.getJoint(1)->getReactionForce(hz).x, 0, 1e-4f);
        b->sleep();
        w.step();
        EXPECT_FLOAT_EQ(j->getReactionForce(hz).x, 0);
    }
}

TEST(JointReactions, SingleShockIsCountedOnceAcrossCCD) {
    World w;
    w.setGravity(0,0,0);
    addCube(w, 1, 0, true);
    auto* b = addCube(w, 2, 2);
    w.createBallSocketJoint(1, 1,2, 2,0,0, 0,0,0);
    MockVal ball;
    ball["shape"] = int(ObjectShape::SPHERE);
    ball["radius"] = .25f;
    ball["x"] = 10.f;
    ball["vx"] = 300.f;
    ball["ccd"] = true;
    w.createBody(3, ball);
    ball["x"] = 12.f;
    ball["vx"] = 0.f;
    ball["type"] = int(ObjectType::FIXED_OBJECT);
    w.createBody(4, ball);
    b->applyImpulse(0,2,0);
    w.step();
    ASSERT_LT(w.getBody(3)->getVelocity().x, 1);
    EXPECT_NEAR(w.getJoint(1)->getReactionForce(60).y, -120, 1e-4f);
}

TEST(JointReactions, HingeAndSliderReportConstrainedAxes) {
    World w;
    w.setVelocitySubSteps(4);
    w.setGravity(0,-10,0);
    addCube(w,1,0,true);
    auto* b = addCube(w,2,2);
    auto* c = addCube(w,3,4);
    w.createHingeJoint(1,1,2, 2,0,0, 0,0,0, 1,0,0, 1,0,0);
    w.createSliderJoint(2,1,3, 4,0,0, 0,0,0, 1,0,0);
    b->applyTorque(0,5,0);
    c->applyTorque(0,5,0);
    w.step();
    for (int id : {1,2}) {
        const auto* j = w.getJoint(id);
        EXPECT_NEAR(j->getReactionForce(60).y, 20, 1e-4f);
        EXPECT_NEAR(j->getReactionTorque(60).y, -5, 1e-4f);
    }
    EXPECT_FLOAT_EQ(w.getJoint(1)->getReactionTorque(60).x, 0);
    EXPECT_FLOAT_EQ(w.getJoint(2)->getReactionForce(60).x, 0);
}
}

TEST(JointReactions, SoftSpringMatchesMomentumAndFreeFall) {
    World w;
    w.setVelocitySubSteps(4);
    w.setGravity(0,-10,0);
    addCube(w, 1, 0);
    auto* b = addCube(w, 2, 2);
    w.createSpringJoint(1,1,2, 0,0,0, 0,0,0, 2,4,.3f);
    w.step();
    auto* j = w.getJoint(1);
    EXPECT_NEAR(j->getReactionForce(60).magnitude(), 0, 1e-5f);
    b->applyForce(120,0,0);
    w.step();
    EXPECT_LT(j->getReactionForce(60).x, 0);
    EXPECT_NEAR(j->getReactionForce(60).x, 60*b->getMass()*b->getVelocity().x - 120, 1e-4f);
}

TEST(JointReactions, GearReportsOnlyItsFirstSliderPort) {
    World w;
    w.setVelocitySubSteps(4);
    w.setGravity(0,0,0);
    addCube(w, 1, 0, true);
    auto* b = addCube(w, 2, 2);
    auto* d = addCube(w, 3, 4);
    w.createSliderJoint(1,1,2, 2,0,0, 0,0,0, 1,0,0);
    w.createSliderJoint(2,1,3, 4,0,0, 0,0,0, 1,0,0);
    w.createGearJoint(3,1,2,2);
    b->applyForce(100,0,0);
    w.step();
    auto* gear = w.getJoint(3);
    EXPECT_NEAR(gear->getReactionForce(60).x, -20, 1e-4f);
    EXPECT_NEAR(gear->getReactionForce(60).x * 2, 60*d->getMass()*d->getVelocity().x, 1e-4f);
    EXPECT_FLOAT_EQ(gear->getReactionTorque(60).magnitude(), 0);
}
