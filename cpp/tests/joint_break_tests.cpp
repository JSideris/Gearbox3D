#include <gtest/gtest.h>
#include "world.h"
#include "body.h"

namespace {
Body* cube(World& world, int id, bool fixed = false) {
    MockVal o;
    o["shape"] = int(ObjectShape::BOX);
    o["type"] = int(fixed ? ObjectType::FIXED_OBJECT : ObjectType::DYNAMIC_OBJECT);
    o["mass"] = 1.f;
    o["canSleep"] = false;
    o["maskBits"] = 0;
    world.createBody(id, o);
    return world.getBody(id);
}

TEST(JointBreaks, StepMeansAreLatchedRestorableAndOrdered) {
    for (int steps : {1, 4}) {
        World w;
        w.setGravity(0,0,0);
        w.setVelocitySubSteps(steps);
        cube(w,1,true);
        for(int id : {7,3}) {
            auto* b = cube(w,id);
            w.createFixedJoint(id,1,id,0,0,0,0,0,0);
            ASSERT_TRUE(w.getJoint(id)->setBreakLimits(100,-1,-1,-1,false));
            b->applyForce(120,0,0);
        }
        const auto before = w.takeSnapshot();
        for(int run=0; run<2; ++run) {
            if (run) ASSERT_TRUE(w.restoreSnapshot(before));
            w.step();
            ASSERT_EQ(w.jointBreakEvents.size(),2u);
            EXPECT_EQ(w.jointBreakEvents[0].jointId,3);
            EXPECT_EQ(w.jointBreakEvents[1].jointId,7);
            for (auto& e : w.jointBreakEvents) {
                EXPECT_EQ(e.mode,int(JointBreakMode::Force));
                EXPECT_NEAR(e.measuredLoad,120,1e-4);
                EXPECT_FLOAT_EQ(e.duration,w.timeStep);
                EXPECT_FALSE(e.autoRemove);
                EXPECT_NE(w.getJoint(e.jointId),nullptr);
            }
            const auto after = w.takeSnapshot();
            ASSERT_TRUE(w.restoreSnapshot(after));
            w.getBody(3)->applyForce(120,0,0);
            w.step();
            EXPECT_TRUE(w.jointBreakEvents.empty());
        }
    }
}

TEST(JointBreaks, ShockPrecedesMeanAndRemovalIsDeferredToStepEnd) {
    World w;
    w.setGravity(0,0,0);
    w.setVelocitySubSteps(4);
    cube(w,1,true);
    auto* b = cube(w,2);
    w.createFixedJoint(1,1,2,0,0,0,0,0,0);
    ASSERT_TRUE(w.getJoint(1)->setBreakLimits(10,-1,1,-1,true));
    b->applyImpulse(2,0,0);
    b->applyForce(120,0,0);
    w.step();
    ASSERT_EQ(w.jointBreakEvents.size(),1u);
    auto& e = w.jointBreakEvents[0];
    EXPECT_EQ(e.mode,int(JointBreakMode::Impulse));
    EXPECT_NEAR(e.measuredLoad,2.5,1e-5);
    EXPECT_FLOAT_EQ(e.timeOffset,0);
    EXPECT_FLOAT_EQ(e.duration,w.timeStep/4);
    EXPECT_TRUE(e.autoRemove);
    EXPECT_EQ(w.getJoint(1),nullptr);
    EXPECT_TRUE(b->joints.empty());
    EXPECT_NEAR(b->getVelocity().x,0,1e-6);
    w.step();
    EXPECT_TRUE(w.jointBreakEvents.empty());
}

TEST(JointBreaks, AngularModesAndDependentGearCleanup) {
    World w;
    w.setGravity(0,0,0);
    cube(w,1,true);
    auto* b = cube(w,2);
    cube(w,3);
    w.createHingeJoint(1,1,2,0,0,0,0,0,0,0,1,0,0,1,0);
    w.createHingeJoint(2,1,3,0,0,0,0,0,0,0,1,0,0,1,0);
    w.createGearJoint(3,1,2,1);
    ASSERT_TRUE(w.getJoint(1)->setBreakLimits(-1,5,-1,-1,false));
    b->applyTorque(10,0,0);
    w.step();
    ASSERT_EQ(w.jointBreakEvents.size(),1u);
    EXPECT_EQ(w.jointBreakEvents[0].mode,int(JointBreakMode::Torque));
    EXPECT_NEAR(w.jointBreakEvents[0].measuredLoad,10,1e-4);
    ASSERT_TRUE(w.getJoint(1)->setBreakLimits(-1,-1,-1,.1f,true));
    b->applyAngularImpulse(1,0,0);
    w.step();
    ASSERT_EQ(w.jointBreakEvents.size(),1u);
    EXPECT_EQ(w.jointBreakEvents[0].mode,int(JointBreakMode::AngularImpulse));
    EXPECT_NEAR(w.jointBreakEvents[0].measuredLoad,1,1e-5);
    EXPECT_EQ(w.getJoint(1),nullptr);
    EXPECT_NE(w.getJoint(2),nullptr);
    EXPECT_EQ(w.getJoint(3),nullptr);
    w.step();
}
} // namespace
