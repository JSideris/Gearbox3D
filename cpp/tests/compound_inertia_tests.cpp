#include <gtest/gtest.h>
#include "world.h"
#include "body.h"

namespace {
Body* compound(World& w, int id) {
    MockVal cube;
    cube["x"] = float(10*id);
    cube["shape"] = int(ObjectShape::BOX);
    cube["width"] = cube["height"] = cube["depth"] = 1.f;
    cube["density"] = 1.f;
    cube["localX"] = -1.f;
    cube["localY"] = -.5f;
    w.createBody(id,cube);
    cube["density"] = 2.f;
    cube["localX"] = .5f;
    cube["localY"] = .25f;
    w.createFixture(id, 100+id, cube);
    return w.getBody(id);
}

TEST(CompoundInertia, CoupledResponseRotationEnergyAndSnapshot) {
    World w;
    w.setGravity(0,0,0);
    // Ixy = -sum(m*x*y), diagonal = central moments + parallel-axis terms.
    const SymMat3 inertia{.875f,2.f,2.375f,-.75f,0,0};
    const Vec3 omega{32.f/19,12.f/19,0};
    EXPECT_NEAR(.5f*omega.dot(inertia*omega),16.f/19,1e-6f);
    // Rotate the same experiment so all world products of inertia are used.
    // Include a four-wide block and a tail. Alternate torque and impulse.
    for (int i=1; i<=5; ++i) {
        Body* b=compound(w,i);
        const Quat q=Quat::fromAxisAngle(Vec3{1,2,3}.normalized(),.37f*(i-1));
        b->setOrientation(q);
        const Vec3 j=q.rotate({1,0,0});
        EXPECT_NEAR(b->getMass(),3,1e-6f);
        EXPECT_NEAR((b->getWorldInverseInertia()*j-q.rotate(omega)).magnitude(),0,2e-6f);
        if (i%2) b->applyAngularImpulse(j.x,j.y,j.z);
        else b->applyTorque(j*60);
    }
    w.setDiagnosticsEnabled(true);
    ASSERT_EQ(w.collectInertiaDiagnostics(),5);
    for(int i=0; i<5; ++i) {
        const auto tensor=w.getBody(i+1)->getWorldInverseInertia();
        for(int axis=0; axis<3; ++axis) {
            const auto* f=w.diagBuffers.inertiaFloats.data()+16*i+4+4*axis;
            const Vec3 v{f[0],f[1],f[2]};
            EXPECT_NEAR(v.magnitude(),1,1e-6f);
            EXPECT_NEAR(((tensor*v)*f[3]-v).magnitude(),0,2e-6f);
        }
    }
    World clone;
    ASSERT_TRUE(clone.restoreSnapshot(w.takeSnapshot()));
    for (World* world : {&w,&clone}) {
        world->step();
        for (int i=1; i<=5; ++i) {
            const Quat q=Quat::fromAxisAngle(Vec3{1,2,3}.normalized(),.37f*(i-1));
            const Vec3 actual=q.inverseRotate(world->getBody(i)->getAngularVelocity());
            EXPECT_NEAR((actual-omega).magnitude(),0,3e-6f);
            EXPECT_NEAR(.5f*actual.dot(inertia*actual),16.f/19,3e-6f);
        }
    }
}
}
