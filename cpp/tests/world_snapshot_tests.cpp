#include <gtest/gtest.h>
#include "world.h"
#include "body.h"
#include "fixture.h"

TEST(WorldSnapshot, RestoreAndCloneContinueWithContactsSpringsAndQueuedLoads) {
    World w;
    w.setMaxCCDSubSteps(7);
    MockVal ball;
    ball["shape"] = static_cast<int>(ObjectShape::SPHERE);
    ball["radius"] = 0.5f;
    ball["density"] = 1.0f;
    ball["wantsEvents"] = true;
    for (int id = 1; id <= 5; ++id) {
        ball["y"] = float(id);
        w.createBody(id, ball);
    }
    w.removeObject(2);
    w.createSpringJoint(42, 3, 4, 0,0,0, 0,0,0, 0.7f, 5, 0.2f);
    w.createDistanceJoint(44, 4, 5, 0,0,0, 0,0,0, 1);
    w.createDistanceJoint(48, 1, 5, 0,0,0, 0,0,0, 3.8f);
    w.createDistanceJoint(41, 3, 1, 0,0,0, 0,0,0, 2.1f);
    for (int i = 0; i < 6; ++i) w.step();
    ASSERT_FALSE(w.warmStartImpulses.empty());
    w.getBody(3)->applyTorque(2, 3, 4);
    w.getBody(4)->applyImpulse(0.1f, 0, 0);
    auto bytes = w.takeSnapshot();
    World copy;
    ASSERT_TRUE(copy.restoreSnapshot(bytes));
    EXPECT_EQ(copy.getMaxCCDSubSteps(), 7);
    ASSERT_EQ(copy.getBody(5)->worldIndex, 1);
    ASSERT_EQ(copy.getJoint(42)->bodyA, copy.getBody(3));
    ASSERT_EQ(copy.warmStartImpulses.size(), w.warmStartImpulses.size());
    for (int i = 0; i < 60; ++i) {
        w.step();
        copy.step();
        for (int offset = 0; offset < BODY_FDATA_EPO; ++offset)
            for (int b = 0; b < 4; ++b) {
                const int index = GET_BODY_FDATA_INDEX(b, offset);
                ASSERT_EQ(w.liveBodyFloatData[index], copy.liveBodyFloatData[index]);
            }
    }
    copy.removeObject(3);
    ASSERT_TRUE(copy.restoreSnapshot(bytes));
    EXPECT_EQ(copy.getMaxCCDSubSteps(), 7);
    ASSERT_NE(copy.getBody(3), nullptr);
    EXPECT_NE(copy.getBody(3)->getY(), w.getBody(3)->getY());
}

TEST(WorldSnapshot, RejectedBytesDoNotMutateWorld) {
    World w;
    w.createBody(3, MockVal{});
    auto bytes = w.takeSnapshot();
    auto* body = w.getBody(3);
    ASSERT_GT(bytes.size(), 32u);
    bytes[25] ^= 1;
    EXPECT_FALSE(w.restoreSnapshot(bytes));
    bytes.pop_back();
    EXPECT_FALSE(w.restoreSnapshot(bytes));
    EXPECT_EQ(w.getBody(3), body);
}
