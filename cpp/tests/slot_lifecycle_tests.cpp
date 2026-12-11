#include <gtest/gtest.h>
#include "world.h"
#include "body.h"
#include "fixture.h"

TEST(SlotLifecycleTests, SwapAndPopPreservesDenseSoAData) {
    World world;

    for (int i = 1; i <= 5; ++i) {
        MockVal opts;
        opts["x"] = static_cast<float>(i * 10);
        opts["y"] = static_cast<float>(i * 20);
        opts["z"] = static_cast<float>(i * 30);
        opts["shape"] = static_cast<int>(ObjectShape::SPHERE);
        opts["radius"] = 0.5f * static_cast<float>(i);
        world.createBody(i, opts);
    }

    ASSERT_EQ(world.getBodyCount(), 5);
    ASSERT_EQ(world.getFixtureCount(), 5);

    // Remove slot in the middle (body id=2); body id=5 should swap into index 1
    world.removeObject(2);
    ASSERT_EQ(world.getBodyCount(), 4);
    ASSERT_EQ(world.getFixtureCount(), 4);
    EXPECT_EQ(world.getBody(2), nullptr);

    Body* moved = world.getBody(5);
    ASSERT_NE(moved, nullptr);
    EXPECT_EQ(moved->worldIndex, 1);
    EXPECT_FLOAT_EQ(moved->getX(), 50.0f);
    EXPECT_FLOAT_EQ(moved->getY(), 100.0f);
    EXPECT_FLOAT_EQ(moved->getZ(), 150.0f);

    // Fixture of moved body must point to the updated body slot index
    ASSERT_EQ(moved->fixtures.size(), 1u);
    Fixture* mf = moved->fixtures[0];
    int storedBodyIdx = world.liveFixtureIntData[GET_FIXTURE_IDATA_INDEX(mf->worldIndex, FIXTURE_IDATA_BODY_INDEX)];
    EXPECT_EQ(storedBodyIdx, moved->worldIndex);
    EXPECT_FLOAT_EQ(mf->getRadius(), 2.5f);
}

TEST(SlotLifecycleTests, ShapePoolReleasesOnFixtureRemoval) {
    World world;
    ConvexHullData hull;
    hull.vertices = {{-1, -1, -1}, {1, 1, 1}};
    hull.localAabb = {{-1, -1, -1}, {1, 1, 1}};
    int handle = world.shapePool.allocateHull(hull);
    EXPECT_EQ(world.shapePool.activeCount(), 1u);

    MockVal opts;
    opts["shape"] = static_cast<int>(ObjectShape::CONVEX_HULL);
    opts["shapeHandle"] = handle;
    world.createBody(10, opts);

    world.removeObject(10);
    EXPECT_EQ(world.shapePool.activeCount(), 0u);
}

TEST(SlotLifecycleTests, InternalIdDefragmentation) {
    World world;
    MockVal opts;
    opts["x"] = 3.0f;
    opts["shape"] = static_cast<int>(ObjectShape::BOX);
    world.createBody(100, opts);
    world.createBody(200, opts);

    world.updateBodyId(100, 1);
    world.updateBodyId(200, 2);
    world.syncDefragmentedIds();

    EXPECT_EQ(world.getBody(100), nullptr);
    EXPECT_NE(world.getBody(1), nullptr);
    EXPECT_NE(world.getBody(2), nullptr);
    EXPECT_EQ(world.liveBodyIntData[GET_BODY_IDATA_INDEX(0, BODY_IDATA_ID)], 1);
    EXPECT_EQ(world.liveBodyIntData[GET_BODY_IDATA_INDEX(1, BODY_IDATA_ID)], 2);
}

TEST(SlotLifecycleTests, ClearResetsObjectsWhileKeepingFixedSoACapacity) {
    World world;
    MockVal opts;
    opts["shape"] = static_cast<int>(ObjectShape::SPHERE);
    world.createBody(1, opts);
    world.createBody(2, opts);

    world.clear();
    EXPECT_EQ(world.getBodyCount(), 0);
    EXPECT_EQ(world.getFixtureCount(), 0);
    EXPECT_EQ(world.liveBodyFloatData.size(), static_cast<size_t>(MAX_BODIES * BODY_FDATA_EPO));
    EXPECT_EQ(world.liveFixtureFloatData.size(), static_cast<size_t>(MAX_FIXTURES * FIXTURE_FDATA_EPO));
}
