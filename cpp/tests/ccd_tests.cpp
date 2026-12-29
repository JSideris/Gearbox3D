#include <gtest/gtest.h>
#include "world.h"
#include "body.h"

namespace {
Body* ball(World& w, int id, float x, float vx, bool ccd = true) {
    MockVal o;
    o["shape"] = int(ObjectShape::SPHERE);
    o["radius"] = .2f;
    o["mass"] = 1.f;
    o["x"] = x;
    o["vx"] = vx;
    o["restitution"] = 1.f;
    o["ccd"] = ccd;
    w.createBody(id, o);
    return w.getBody(id);
}

Body* wall(World& w, int id, float x, bool kinematic = false) {
    MockVal o;
    o["shape"] = int(ObjectShape::BOX);
    o["type"] = int(kinematic ? ObjectType::KINEMATIC_OBJECT : ObjectType::FIXED_OBJECT);
    o["hx"] = .05f;
    o["hy"] = 2.f;
    o["hz"] = 2.f;
    o["x"] = x;
    o["restitution"] = 1.f;
    w.createBody(id, o);
    return w.getBody(id);
}

TEST(CCD, ThinWallReboundAndSingleApplicationOfLoads) {
    World w;
    w.setGravity(0,0,0);
    w.setContactReportingEnabled(true);
    wall(w, 1, 0);
    auto* p = ball(w, 2, -2.5f, 297);
    p->applyForce(120,0,0);
    p->applyImpulse(1,0,0);
    w.step();
    // KRB excludes the force increment (2 m/s) from the bounce speed.
    const float impactTime = 2.25f / 300;
    EXPECT_NEAR(p->getX(), -.25f - 298 * (w.getTimeStep() - impactTime), .001);
    EXPECT_NEAR(p->getVelocity().x, -298, .001);
    ASSERT_GT(w.contactReports.count(), 0u);
    EXPECT_NEAR(w.contactReports.floats[17], 598, .001);
}

TEST(CCD, RelativeMotionAndMomentum) {
    World w;
    w.setGravity(0,0,0);
    auto* a = ball(w, 1, -2, 240);
    auto* b = ball(w, 2, 2, -120, false);
    w.step();
    EXPECT_NEAR(a->getVelocity().x, -120, .001);
    EXPECT_NEAR(b->getVelocity().x, 240, .001);
    EXPECT_NEAR(a->getX()+b->getX(), 2, .001);
}

TEST(CCD, MovingWallAndRuntimeToggle) {
    World w;
    w.setGravity(0,0,0);
    auto* a = ball(w, 1, 0, 0, false);
    EXPECT_FALSE(a->getCCDEnabled());
    a->setCCDEnabled(true);
    wall(w, 2, 2, true)->setVelocity({-180,0,0});
    w.step();
    EXPECT_NEAR(a->getVelocity().x, -360, .001);
}

TEST(CCD, MultipleImpactsAndBudget) {
    for (int budget : {1, 4}) {
        World w;
        w.setGravity(0,0,0);
        w.setMaxCCDSubSteps(budget);
        wall(w, 1, -1.25f);
        wall(w, 2, 1.25f);
        auto* p = ball(w, 3, 0, 270);
        w.step();
        EXPECT_NEAR(p->getX(), budget == 1 ? -1 : .5f, .001);
        EXPECT_NEAR(std::abs(p->getVelocity().x), 270, .001);
    }
}

TEST(CCD, FiltersAndOptIn) {
    for (int mode : {0,1,2}) {
        World w;
        w.setGravity(0,0,0);
        auto* obstacle = wall(w, 1, 0);
        auto* p = ball(w, 2, -2.5f, 300, mode != 0);
        if (mode == 1) obstacle->setMaskBits(0);
        if (mode == 2) p->disableCollisionWith(1);
        w.step();
        EXPECT_NEAR(p->getX(), 2.5f, .001);
    }
}

TEST(CCD, TriangleTerrain) {
    World w;
    w.setGravity(0,0,0);
    MockVal terrain;
    terrain["type"] = int(ObjectType::FIXED_OBJECT);
    terrain["shape"] = int(ObjectShape::TRIANGLE_MESH);
    terrain["shapeHandle"] = w.createTriangleMeshShape({-3,0,-3, 0,0,3, 3,0,-3}, {0,1,2});
    w.createBody(1, terrain);
    auto* p = ball(w, 2, 0, 0);
    p->setPosition({0,2.5f,0});
    p->setVelocity({0,-300,0});
    w.step();
    EXPECT_GE(p->getY(), .199f);
    EXPECT_GE(p->getVelocity().y, -.001f);
}

TEST(CCD, RotatingBlade) {
    World w;
    w.setSpeculativeMargin(0);
    w.setGravity(0,0,0);
    w.setTimeStep(.05f);
    w.setContactReportingEnabled(true);
    auto* blade = wall(w, 1, 0, true);
    blade->setAngularVelocity({0,0,80});
    auto* p = ball(w, 2, -1.5f, 0);
    w.step();
    EXPECT_GT(w.contactReports.count(), 0u);
    EXPECT_GT(p->getVelocity().magnitude(), 1);
}
}
