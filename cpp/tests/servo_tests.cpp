#include <gtest/gtest.h>
#include "world.h"
#include "body.h"

namespace {
Joint* mount(World& w, bool hinge) {
    w.setGravity(0,0,0);
    MockVal box;
    box["type"] = int(ObjectType::FIXED_OBJECT);
    box["shape"] = int(ObjectShape::BOX);
    box["mass"] = 2.f;
    box["maskBits"] = 0;
    box["canSleep"] = false;
    w.createBody(1,box);
    box["type"] = int(ObjectType::DYNAMIC_OBJECT);
    w.createBody(2,box);
    if (hinge) w.createHingeJoint(1,1,2,0,0,0,0,0,0,1,0,0,1,0,0);
    else w.createSliderJoint(1,1,2,0,0,0,0,0,0,1,0,0);
    return w.getJoint(1);
}
float speed(Body* b, bool hinge) {
    return hinge ? b->getAngularVelocity().x : b->getVelocity().x;
}

TEST(Servo, WorkIsSignedAndTracksKineticEnergyAcrossSubsteps) {
    for (bool hinge : {true,false}) for (int splits : {1,4}) for (int iterations : {1,8}) {
        World w;
        auto* joint = mount(w,hinge);
        auto* b = w.getBody(2);
        w.setVelocitySubSteps(splits);
        w.setVelocityIterations(iterations);
        joint->setServo(.4f,1.f,4.f,true);
        const float mass = hinge ? 1.f / b->getLocalInverseInertia().x : b->getMass();
        bool drove = false, braked = false;
        for (int i=0;i<150;++i) {
            const float before = speed(b,hinge);
            w.step();
            const float after = speed(b,hinge);
            const float effort = hinge ? joint->getMotorTorque(60).x : joint->getMotorForce(60).x;
            EXPECT_LE(std::abs(effort),4.0001f);
            EXPECT_LE(std::abs(after),1.0001f);
            EXPECT_NEAR(joint->getMotorWork(),.5f*mass*(after*after-before*before),2e-6f);
            drove |= joint->getMotorWork() > 0;
            braked |= joint->getMotorWork() < 0;
        }
        EXPECT_TRUE(drove && braked);
        EXPECT_NEAR(hinge ? joint->getJointAngle() : joint->getJointTranslation(),.4f,1e-5f);
        EXPECT_NEAR(speed(b,hinge),0,1e-4f);
    }
}

TEST(Servo, StopStallsWithoutWorkAndPowerOffReleasesTheDrive) {
    for (bool hinge : {true,false}) {
        World w;
        auto* j = mount(w,hinge);
        j->setLimits(-1.f,0.f,true);
        j->setServo(.4f,1.f,3.f,true);
        for(int i=0;i<3;++i) {
            w.step();
            EXPECT_TRUE(j->isMotorStalled());
            EXPECT_NEAR(j->getMotorWork(),0,1e-6f);
            EXPECT_NEAR(hinge ? j->getMotorTorque(60).x : j->getMotorForce(60).x,3,1e-5f);
        }
        j->setLimits(-1.f,1.f,false);
        j->setServo(.4f,1.f,3.f,false);
        w.step();
        EXPECT_FALSE(j->isMotorStalled());
        EXPECT_FLOAT_EQ(j->getMotorWork(),0);
        EXPECT_NEAR(speed(w.getBody(2),hinge),0,1e-6f);
        j->setMotor(-1,100,true);
        w.step();
        EXPECT_LT(speed(w.getBody(2),hinge),0);
        EXPECT_GT(j->getMotorWork(),0);
    }
}

TEST(Servo, RestoreRetainsTargetAndLastStepReadings) {
    for (bool hinge : {true,false}) {
        World w, copy;
        auto* j = mount(w,hinge);
        j->setServo(-.75f,.8f,8,true);
        w.step();
        ASSERT_TRUE(copy.restoreSnapshot(w.takeSnapshot()));
        for(int i=0;i<120;++i) {
            EXPECT_FLOAT_EQ(j->getMotorWork(), copy.getJoint(1)->getMotorWork());
            EXPECT_FLOAT_EQ(speed(w.getBody(2),hinge), speed(copy.getBody(2),hinge));
            w.step();
            copy.step();
        }
        EXPECT_NEAR(hinge ? j->getJointAngle() : j->getJointTranslation(),-.75f,1e-5f);
    }
}
}
