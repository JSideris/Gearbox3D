#include <gtest/gtest.h>
#include "world.h"
#include "body.h"
#include "fixture.h"

namespace {
MockVal exclusionSphere(float x, float vx, bool enabled = true) {
    MockVal opts;
    opts["shape"] = int(ObjectShape::SPHERE);
    opts["radius"] = 0.5f;
    opts["mass"] = 1.f;
    opts["x"] = x;
    opts["vx"] = vx;
    opts["enabled"] = enabled;
    opts["ccd"] = true;
    return opts;
}

TEST(BodyExclusion, DisabledAtCreationIsInvisibleToSweepsAndQueries) {
    World world;
    world.setGravity(0,0,0);
    world.setContactReportingEnabled(true);
    world.createBody(1, exclusionSphere(0, 1, false));
    world.createBody(2, exclusionSphere(-2, 240));
    EXPECT_EQ(world.queryRadius(0,0,0,.25f,~0u,0), 0);
    world.step();
    EXPECT_FLOAT_EQ(world.getBody(1)->getX(), 0);
    EXPECT_FLOAT_EQ(world.getBody(1)->getVelocity().x, 1);
    EXPECT_FLOAT_EQ(world.getBody(2)->getX(), 2);
    EXPECT_FLOAT_EQ(world.getBody(2)->getVelocity().x, 240);
    EXPECT_EQ(world.contactReports.count(), 0u);
}
}

TEST(BodyExclusion, FrozenMotionLoadsQueriesAndReplay) {
    World w;
    w.setVelocitySubSteps(4);
    w.setDiagnosticsEnabled(true);
    w.createBody(1, exclusionSphere(20, 0));
    w.createBody(2, exclusionSphere(0, 3));
    Body* b = w.getBody(2);
    b->setAngularVelocity({0,0,2});
    b->applyForce(10,0,0);
    b->applyImpulse(3,0,0);
    b->setEnabled(false);
    b->setEnabled(false);
    w.removeObject(1);
    w.createFixture(2, 99, exclusionSphere(0,0));
    EXPECT_FALSE(b->isEnabled());
    EXPECT_EQ(w.queryAABB(-2,-2,-2,2,2,2,~0u,0),0);
    EXPECT_EQ(w.raycast(-5,0,0,5,0,0,~0u,0,-1),0);
    w.setWater(0,1,0,0,1,0,1000);
    w.setBuoyancy(2);
    w.setAir(0,0,0,1);
    w.setAutomaticDrag(2,1,1);
    ForceFieldDef field;
    field.sphere = true;
    field.endX = 5;
    field.fx = 20;
    w.createForceField(field);
    for (int i=0; i<20; ++i) {
        b->applyTorque(1,2,3);
        b->applyAngularImpulse(0,0,1);
        w.step();
    }
    EXPECT_EQ(w.lastIslandCount, 0u);
    EXPECT_TRUE(w.diagBuffers.aeroInts.empty());
    EXPECT_TRUE(w.diagBuffers.buoyancyInts.empty());
    EXPECT_EQ(b->getPosition().magnitudeSquared(), 0);
    EXPECT_EQ(b->getVelocity().x,3);
    EXPECT_EQ(b->getQw(),1);
    EXPECT_EQ(b->getAngularVelocity().z,2);
    World copy;
    ASSERT_TRUE(copy.restoreSnapshot(w.takeSnapshot()));
    for (World* world : {&w,&copy}) {
        Body* held = world->getBody(2);
        ASSERT_FALSE(held->isEnabled());
        world->clearWater();
        world->disableAerodynamics(2);
        world->setGravity(0,0,0);
        held->setX(10);
        held->setEnabled(true);
        held->setEnabled(true);
        EXPECT_EQ(world->queryRadius(10,0,0,1,~0u,0), 2);
        world->step();
        EXPECT_NEAR(held->getX(),10.05f,2e-6f);
        EXPECT_EQ(held->getAngularVelocity().z,2);
    }
    EXPECT_EQ(w.getBody(2)->getQz(),copy.getBody(2)->getQz());
}

TEST(BodyExclusion, SuspensionDropsContactAndJointWarmStarts) {
    World w;
    w.setGravity(0,0,0);
    auto fixed = exclusionSphere(0,0);
    fixed["type"] = int(ObjectType::FIXED_OBJECT);
    w.createBody(1,fixed);
    w.createBody(2,exclusionSphere(1,-1));
    w.step();
    ASSERT_FALSE(w.warmStartImpulses.empty());
    w.getBody(1)->setEnabled(false);
    EXPECT_TRUE(w.warmStartImpulses.empty());
    EXPECT_TRUE(w.currentPairs.empty());
    EXPECT_TRUE(w.prevPairs.empty());
    EXPECT_EQ(w.getBody(2)->getContactCount(),0);
    w.getBody(2)->setX(2);
    w.getBody(1)->setEnabled(true);
    w.createDistanceJoint(5,1,2,0,0,0,0,0,0,2);
    auto* joint = static_cast<DistanceJoint*>(w.getJoint(5));
    w.getBody(2)->applyForce(120,0,0);
    w.step();
    ASSERT_NE(joint->accumulatedImpulse,0);
    ASSERT_NE(joint->getReactionForce(60).x,0);
    w.getBody(1)->setEnabled(false);
    EXPECT_EQ(joint->accumulatedImpulse,0);
    EXPECT_EQ(joint->getReactionForce(60).x,0);
    w.getBody(2)->setVelocity({3,0,0});
    w.step();
    EXPECT_NEAR(w.getBody(2)->getX(),2.05f,1e-5f);
    EXPECT_FALSE(joint->inIsland);
    w.getBody(1)->setEnabled(true);
    w.step();
    EXPECT_TRUE(joint->inIsland);
    EXPECT_NEAR(w.getBody(2)->getVelocity().x,0,1e-5f);
}

TEST(BodyExclusion, EmptyBvhAndDisabledKinematicRestore) {
    World w;
    auto opts = exclusionSphere(0,5,false);
    opts["type"] = int(ObjectType::KINEMATIC_OBJECT);
    w.createBody(1,opts);
    w.step();
    EXPECT_EQ(w.getBody(1)->getX(),0);
    ASSERT_TRUE(w.restoreSnapshot(w.takeSnapshot()));
    EXPECT_EQ(w.queryRadius(0,0,0,2,~0u,0),0);
    w.getBody(1)->setEnabled(true);
    w.step();
    EXPECT_NEAR(w.getBody(1)->getX(),5.f/60,1e-6f);
}
