#include <gtest/gtest.h>
#include "body.h"
#include "fixture.h"
#include "world.h"

namespace {
Vec3 pointVelocity(Body* body, Vec3 point) {
    return body->getVelocity() + body->getAngularVelocity().cross(point - body->getPosition());
}

TEST(MassProperties, RecenterPreservesMaterialPointsAndLoads) {
    World w;
    w.setGravity(0,0,0);
    MockVal cube;
    cube["shape"] = int(ObjectShape::BOX);
    cube["localX"] = 1.f;
    w.createBody(1,cube);
    w.createFixture(1,55,cube);
    auto* b = w.getBody(1);
    b->setOrientation(Quat::fromAxisAngle({0,0,1},1.57079633f));
    b->setVelocity({5,2,1});
    b->setAngularVelocity({0,0,2});
    auto* f = w.getFixture(55);
    const Vec3 p = b->localToWorld(f->getLocalPosition());
    const Vec3 v = pointVelocity(b,p);
    cube["type"] = int(ObjectType::FIXED_OBJECT);
    w.createBody(2,cube);
    w.createSliderJoint(20,2,1,0,1,0,1,0,0,1,0,0);
    w.createDistanceJoint(21,1,2,1,0,0,0,0,0,1);
    auto& aero = w.aeroBodies[b];
    aero.dragSurfaces.emplace_back().localCenter = {1,0,0};
    aero.liftingSurfaces.emplace_back().localCenter = {1,0,0};
    b->applyImpulse(2,0,0);
    b->applyForce(4,0,0);
    w.warmStartImpulses[{55,2}] = {};
    ASSERT_TRUE(b->setMassProperties(3,{.5f,0,0},{2,3,4,-.25f,0,0}));
    EXPECT_EQ(w.getFixture(55), f);
    EXPECT_NEAR((b->localToWorld(f->getLocalPosition())-p).magnitude(),0,1e-6);
    EXPECT_NEAR((pointVelocity(b,p)-v).magnitude(),0,1e-6);
    EXPECT_NEAR(b->getY(),.5f,1e-6);
    EXPECT_NEAR(b->getMass(),3,1e-6);
    EXPECT_NEAR(b->getLocalInverseInertiaTensor().xy,.25f/5.9375f,1e-6);
    EXPECT_FLOAT_EQ(w.getJoint(20)->getLocalAnchorB().x,.5f);
    EXPECT_FLOAT_EQ(w.getJoint(21)->getLocalAnchorA().x,.5f);
    EXPECT_FLOAT_EQ(aero.dragSurfaces[0].localCenter.x,.5f);
    EXPECT_FLOAT_EQ(aero.liftingSurfaces[0].localCenter.x,.5f);
    EXPECT_NEAR(w.liveBodyFloatData[GET_BODY_FDATA_INDEX(0, BODY_FDATA_NIAZ)],1,1e-6);
    EXPECT_NEAR(w.liveBodyFloatData[GET_BODY_FDATA_INDEX(0, BODY_FDATA_NTZ)],2,1e-6);
    EXPECT_TRUE(w.warmStartImpulses.empty());
}

TEST(MassProperties, RejectsInvalidStateAtomicallyAndSupportsDisabledReplay) {
    World w;
    MockVal ball;
    ball["shape"] = int(ObjectShape::SPHERE);
    ball["radius"] = 1.f;
    w.createBody(1,ball);
    auto* b = w.getBody(1);
    b->setEnabled(false);
    const auto before = w.takeSnapshot();
    auto inertia = SymMat3::diagonal(2,3,4);
    EXPECT_FALSE(b->setMassProperties(0,{.2f,0,0},inertia));
    EXPECT_FALSE(b->setMassProperties(1,{NAN,0,0},inertia));
    EXPECT_FALSE(b->setMassProperties(1,{.2f,0,0},{2,2,2,3,0,0}));
    EXPECT_FALSE(b->setMassProperties(1,{.2f,0,0},{2,2,8,0,0,0}));
    EXPECT_EQ(before,w.takeSnapshot());
    ASSERT_TRUE(b->setMassProperties(4,{.2f,0,0},inertia));
    World copy;
    ASSERT_TRUE(copy.restoreSnapshot(w.takeSnapshot()));
    auto* restored = copy.getBody(1);
    EXPECT_FALSE(restored->isEnabled());
    EXPECT_FLOAT_EQ(restored->getX(),.2f);
    EXPECT_FLOAT_EQ(restored->getMass(),4);
    EXPECT_FLOAT_EQ(restored->getLocalInverseInertiaTensor().zz,.25f);
    EXPECT_FLOAT_EQ(restored->fixtures[0]->getLocalPosition().x,-.2f);
    EXPECT_EQ(restored->fixtures[0]->bvhNode,-1);
}
}
