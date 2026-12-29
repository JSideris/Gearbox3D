#include <gtest/gtest.h>
#include "world.h"
#include "body.h"

namespace {
Body* craft(World& w) {
    w.setGravity(0,0,0);
    w.setAir(0,0,0,1,343);
    w.setLoadReportingEnabled(true);
    MockVal options;
    options["shape"] = int(ObjectShape::SPHERE);
    options["mass"] = 100.f;
    options["radius"] = 1.f;
    options["vx"] = 20.f;
    w.createBody(1,options);
    return w.getBody(1);
}

LiftingSurface3D panel(int id, float z = 0) {
    LiftingSurface3D wing{{-2,0,z},{1,0,0},{0,1,0},1,{{-.2f,-1,.02f},{.2f,1,.02f}}};
    wing.id = id;
    wing.hingeAxis = {0,0,1};
    wing.hingeOrigin = {-1,0,z};
    return wing;
}

TEST(ControlSurface, RotateAboutHingeAndReplay) {
    World w;
    auto* b = craft(w);
    ASSERT_TRUE(w.setLiftingSurfaces(1,{panel(42)}));
    auto* polar = w.aeroBodies[b].liftingSurfaces[0].polar.data();
    ASSERT_TRUE(w.setSurfaceDeflection(1,42,.1f));
    EXPECT_EQ(polar,w.aeroBodies[b].liftingSurfaces[0].polar.data());
    EXPECT_FALSE(w.setSurfaceDeflection(1,999,.3f));
    EXPECT_FALSE(w.setSurfaceDeflection(1,42,NAN));
    EXPECT_FALSE(w.setLiftingSurfaces(1,{panel(1),panel(1)}));
    World copy;
    ASSERT_TRUE(copy.restoreSnapshot(w.takeSnapshot()));
    w.step(); copy.step();
    EXPECT_EQ(w.liveBodyFloatData,copy.liveBodyFloatData);
    ASSERT_EQ(w.loadReports.surfaces.size(),1u);
    const auto& s=w.loadReports.surfaces[0];
    EXPECT_EQ(s.surfaceId,42);
    EXPECT_NEAR(s.alpha,.1f,1e-5f);
    EXPECT_NEAR(s.point.x,-1-std::cos(.1f),1e-5f);
    EXPECT_NEAR(s.point.y,-std::sin(.1f),1e-5f);
    EXPECT_NEAR(s.liftForce.y,100,1e-4f);
    EXPECT_NEAR(s.dragForce.x,-4,1e-5f);
    EXPECT_NEAR(s.hingeMoment,-100*std::cos(.1f)-4*std::sin(.1f),1e-4f);
    EXPECT_FLOAT_EQ(s.dynamicPressure,200);
    EXPECT_EQ(s.limited,0);
    EXPECT_EQ(w.loadReports.count(),2u);
    EXPECT_EQ(w.loadReports.row(0).surfaceId,42);
    EXPECT_NEAR(w.loadReports.row(0).linearImpulse.y,b->getVelocity().y*100,1e-5f);
    w.setAir(0,0,0,0,343);
    w.step();
    EXPECT_TRUE(w.loadReports.surfaces.empty());
}

TEST(ControlSurface, FlapPolarKeepsWingFixedAndAppliesPitchOnce) {
    World w;
    auto* body = craft(w);
    auto wing = panel(20);
    wing.chordLength = 2;
    wing.flapPolars = {{0,{{0,0,0,0}}},{.2f,{{-.2f,0,.04f,.1f},{.2f,2,.04f,.3f}}}};
    ASSERT_TRUE(w.setLiftingSurfaces(1,{wing}));
    ASSERT_TRUE(w.setSurfaceDeflection(1,20,.1f));
    World copy;
    ASSERT_TRUE(copy.restoreSnapshot(w.takeSnapshot()));
    w.step(); copy.step();
    EXPECT_EQ(w.liveBodyFloatData, copy.liveBodyFloatData);
    ASSERT_EQ(w.loadReports.surfaces.size(),1u);
    const auto& s=w.loadReports.surfaces[0];
    EXPECT_FLOAT_EQ(s.point.x,-2);
    EXPECT_FLOAT_EQ(s.point.y,0);
    EXPECT_NEAR(s.liftForce.y,100,1e-5);
    EXPECT_NEAR(s.intrinsicMoment.z,40,1e-5);
    EXPECT_NEAR(s.hingeMoment,-60,1e-5);
    EXPECT_NEAR(w.loadReports.row(0).angularImpulse.z,40.f/60,1e-5);
    EXPECT_NEAR(body->getAngularVelocity().z,-160.f/60/40,1e-5);
}

TEST(ControlSurface, LocalFlowAndForceLimit) {
    World w;
    auto* b = craft(w);
    b->setAngularVelocity({0,1,0});
    auto huge = panel(9,2);
    huge.area = 1e6f;
    huge.deflection = .1f;
    ASSERT_TRUE(w.setLiftingSurfaces(1,{panel(8,-2),huge}));
    w.step();
    ASSERT_EQ(w.loadReports.surfaces.size(),2u);
    const auto& s=w.loadReports.surfaces;
    EXPECT_NEAR(s[0].localAirflow.x,-18,1e-5);
    EXPECT_NEAR(s[1].localAirflow.x,-22,1e-5);
    EXPECT_NE(s[1].limited,0);
    EXPECT_NEAR(s[1].liftForce.y/60,w.loadReports.row(2).linearImpulse.y,1e-4);
}

TEST(ControlSurface, RebaseKeepsHingeAndDeflectedPanelFixedInWorld) {
    World w;
    auto* body = craft(w);
    auto wing = panel(12);
    wing.deflection = .1f;
    ASSERT_TRUE(w.setLiftingSurfaces(1,{wing}));
    ASSERT_TRUE(body->setMassProperties(100,{.5f,0,0},SymMat3::diagonal(40,40,40)));
    EXPECT_FLOAT_EQ(w.aeroBodies.at(body).liftingSurfaces[0].hingeOrigin.x,-1.5f);
    w.step();
    ASSERT_EQ(w.loadReports.surfaces.size(),1u);
    const auto& s = w.loadReports.surfaces[0];
    EXPECT_NEAR(s.point.x,-1-std::cos(.1f),1e-5f);
    EXPECT_NEAR(s.point.y,-std::sin(.1f),1e-5f);
    EXPECT_NEAR(s.hingeMoment,-100*std::cos(.1f)-4*std::sin(.1f),1e-4f);
}
}
