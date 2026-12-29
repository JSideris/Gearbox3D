#include <gtest/gtest.h>
#include "world.h"
#include "body.h"

namespace {
Body* cube(World& w, int id, float x, bool fixed=false) {
    MockVal o;
    o["type"] = int(fixed ? ObjectType::FIXED_OBJECT : ObjectType::DYNAMIC_OBJECT);
    o["shape"] = int(ObjectShape::BOX);
    o["x"] = x;
    o["mass"] = 2.f;
    o["maskBits"] = 0;
    o["canSleep"] = false;
    w.createBody(id,o);
    return w.getBody(id);
}

TEST(FixedJoint, OffsetLoadAtMountAndNoReleaseKick) {
    for (int sub : {1,4}) {
        World w;
        w.setVelocitySubSteps(sub);
        w.setVelocityIterations(1);
        w.setGravity(0,-10,0);
        cube(w,1,0,true);
        auto* b = cube(w,2,2);
        w.createFixedJoint(3,1,2,0,0,0,-2,0,0);
        const auto* j = w.getJoint(3);
        ASSERT_NE(j,nullptr);
        for (int step=0; step<8; ++step) {
            w.step();
            EXPECT_NEAR(j->getReactionForce(60).y,20,1e-4f);
            EXPECT_NEAR(j->getReactionTorque(60).z,40,1e-4f);
        }
        w.setGravity(0,0,0);
        b->applyTorque(12,0,0);
        w.step();
        EXPECT_NEAR(j->getReactionTorque(60).x,-12,1e-4f);
        EXPECT_NEAR(j->getReactionForce(60).magnitude(),0,1e-4f);
        w.removeJoint(3);
        w.step();
        EXPECT_LT(b->getVelocity().magnitude(),1e-5f);
        EXPECT_LT(b->getAngularVelocity().magnitude(),1e-5f);
        EXPECT_FLOAT_EQ(b->getX(),2);
    }
}

TEST(FixedJoint, FreeFallRotationAndRollback) {
    World w;
    w.setGravity(0,-10,0);
    auto* a = cube(w,1,-1);
    auto* b = cube(w,2,1);
    const Quat q = Quat::fromAxisAngle({1,0,0},.8f);
    b->setOrientation(q);
    w.createFixedJoint(3,1,2,1,0,0,-1,0,0);
    w.step();
    EXPECT_LT(w.getJoint(3)->getReactionForce(60).magnitude(),1e-5f);
    w.setGravity(0,0,0);
    b->applyImpulse(0,1,0);
    w.step();
    EXPECT_NEAR(a->getVelocity().y+b->getVelocity().y, .5f-20.f/60.f,1e-4f);
    World clone;
    ASSERT_TRUE(clone.restoreSnapshot(w.takeSnapshot()));
    ASSERT_EQ(clone.getJoint(3)->getType(),JointType::FIXED);
    for (int i=0;i<100;++i) {
        w.step();
        clone.step();
        ASSERT_FLOAT_EQ(b->getY(),clone.getBody(2)->getY());
        EXPECT_LT((a->localToWorld({1,0,0})-b->localToWorld({-1,0,0})).magnitude(),1e-3f);
        auto err = a->getOrientation().conjugate()*b->getOrientation()*q.conjugate();
        EXPECT_NEAR(std::fabs(err.w),1,1e-5f);
    }
}

TEST(FixedJoint, MotorAndLimitTelemetryAreSeparate) {
    World w;
    w.setLoadReportingEnabled(true);
    w.setGravity(0,0,0);
    w.setVelocitySubSteps(4);
    cube(w,1,0,true);
    cube(w,2,2);
    cube(w,3,4);
    w.createHingeJoint(1,1,2,2,0,0,0,0,0,1,0,0,1,0,0);
    w.createSliderJoint(2,1,3,4,0,0,0,0,0,1,0,0);
    for (int id : {1,2}) {
        w.getJoint(id)->setMotor(10,3);
        w.getJoint(id)->setLimits(-1,0);
    }
    w.step();
    EXPECT_NEAR(w.getJoint(1)->getMotorTorque(60).x,3,1e-4f);
    EXPECT_NEAR(w.getJoint(1)->getLimitTorque(60).x,-3,1e-4f);
    EXPECT_NEAR(w.getJoint(2)->getMotorForce(60).x,3,1e-4f);
    EXPECT_NEAR(w.getJoint(2)->getLimitForce(60).x,-3,1e-4f);
    int seen = 0;
    for (const auto& row : w.loadReports.rows) {
        if (row.kind != LoadKind::Joint) continue;
        const float motor = row.jointId == 1 ? row.motorAngularImpulse.x : row.motorLinearImpulse.x;
        const float limit = row.jointId == 1 ? row.limitAngularImpulse.x : row.limitLinearImpulse.x;
        const float expected = (row.bodyId == 1 ? -3.f : 3.f) * row.duration;
        EXPECT_NEAR(motor, expected, 1e-6f);
        EXPECT_NEAR(limit, -expected, 1e-6f);
        EXPECT_NEAR(row.linearImpulse.x + row.angularImpulse.x, 0, 1e-6f);
        ++seen;
    }
    EXPECT_EQ(seen,16); // two joints, both bodies, four substeps
    World clone;
    ASSERT_TRUE(clone.restoreSnapshot(w.takeSnapshot()));
    EXPECT_NEAR(clone.getJoint(2)->getMotorForce(60).x,3,1e-4f);
    EXPECT_NEAR(clone.getJoint(1)->getLimitTorque(60).x,-3,1e-4f);
}
}

TEST(FixedJoint, CoupledProjectionConservesMomentumAndMatchesScalar) {
    World w;
    auto* a = cube(w,1,-1);
    auto* b = cube(w,2,1);
    const Vec3 ra{1,2,3}, rb{-1,2,3};
    FixedJoint scalar(1,a,b,ra,rb), fast(2,a,b,ra,rb);
    auto sa = a->getSolverData();
    auto sb = b->getSolverData();
    sa.v = {1,3,2};
    sb.v = {-3,1,4};
    sa.w = {1,2,3};
    sb.w = {-2,4,-1};
    sa.invI = sb.invI = SymMat3{1,1,1,0,0,0};
    auto fa = sa, fb = sb;
    auto angular = [&]() {
        return a->getPosition().cross(sa.v*2) + sa.w +
               b->getPosition().cross(sb.v*2) + sb.w;
    };
    auto twiceEnergy = [&]() {
        return 2*(sa.v.magnitudeSquared()+sb.v.magnitudeSquared()) +
               sa.w.magnitudeSquared()+sb.w.magnitudeSquared();
    };
    const Vec3 initialP = sa.v*2+sb.v*2, initialL = angular();
    const float initialE = twiceEnergy();
    scalar.context = {&sa,&sb};
    fast.context = {&fa,&fb};
    scalar.preSolve(1.f/60);
    fast.preSolve(1.f/60);
    scalar.solve();
    fast.solveFast();
    EXPECT_LT((sa.v*2+sb.v*2-initialP).magnitude(),1e-5f);
    EXPECT_LT((angular()-initialL).magnitude(),1e-5f);
    EXPECT_LT(twiceEnergy(),initialE);
    EXPECT_LT((sa.v+sa.w.cross(ra)-sb.v-sb.w.cross(rb)).magnitude(),1e-4f);
    EXPECT_LT((sa.w-sb.w).magnitude(),1e-4f);
    EXPECT_LT((sa.v-fa.v).magnitude(),1e-5f);
    EXPECT_LT((sb.v-fb.v).magnitude(),1e-5f);
    EXPECT_LT((sa.w-fa.w).magnitude(),1e-5f);
    EXPECT_LT((sb.w-fb.w).magnitude(),1e-5f);
}
