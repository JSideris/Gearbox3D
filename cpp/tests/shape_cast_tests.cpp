#include <gtest/gtest.h>
#include "shape-cast.h"
#include "world.h"
#include "body.h"
#include "fixture.h"

namespace {
Fixture& add(World& w, int id, ObjectShape shape, Vec3 position, int handle = -1) {
    MockVal options;
    options["shape"] = int(shape);
    options["x"] = position.x;
    options["y"] = position.y;
    options["z"] = position.z;
    options["hx"] = 2.f;
    options["hy"] = .025f;
    options["hz"] = 1.f;
    options["radius"] = .25f;
    options["type"] = int(ObjectType::FIXED_OBJECT);
    if (handle >= 0) options["shapeHandle"] = handle;
    w.createBody(id, options);
    return *w.getBody(id)->fixtures.front();
}

TEST(ShapeCast, RelativeMotionAndInitialOverlap) {
    World w;
    auto& a = add(w, 1, ObjectShape::SPHERE, {-5, 0, 0});
    auto& b = add(w, 2, ObjectShape::SPHERE, {5, 0, 0});
    SweepHit hit;
    ASSERT_TRUE(sweepFixtures(a, b, {5,0,0}, {}, {-5,0,0}, {}, hit));
    EXPECT_NEAR(hit.fraction, .95f, 1e-5f);
    EXPECT_NEAR(hit.normal.x, -1, 1e-5f);
    EXPECT_NEAR(hit.point.x, 0, 1e-5f);
    EXPECT_FALSE(sweepFixtures(a, b, {5,0,0}, {}, {5,0,0}, {}, hit));
    b.body->setPosition({0,.5f,0});
    ASSERT_TRUE(sweepFixtures(a, b, {10,0,0}, {}, {}, {}, hit));
    EXPECT_NEAR(hit.fraction, .5f, 1e-5f);
    EXPECT_NEAR(hit.normal.y, -1, 1e-5f);
    b.body->setPosition({0,.501f,0});
    EXPECT_FALSE(sweepFixtures(a, b, {10,0,0}, {}, {}, {}, hit));
    b.body->setPosition({-5,0,0});
    ASSERT_TRUE(sweepFixtures(a, b, {5,0,0}, {}, {}, {}, hit));
    EXPECT_EQ(hit.fraction, 0);
}

TEST(ShapeCast, RotationSweepsBladePastSphere) {
    World w;
    auto& a = add(w, 1, ObjectShape::BOX, {});
    auto& b = add(w, 2, ObjectShape::SPHERE, {0,1.5f,0});
    SweepHit hit;
    EXPECT_TRUE(sweptAabb(a, {}, {0,0,4}).overlaps(b.computeAabb()));
    ASSERT_TRUE(sweepFixtures(a, b, {}, {0,0,4}, {}, {}, hit));
    // q.integrate rotates by 2 atan(omega*t/2).
    EXPECT_NEAR(hit.fraction, std::tan(std::acos(.275f/1.5f)/2)/2, .001f);
    EXPECT_EQ(a.body->getQw(), 1);
}

TEST(ShapeCast, ThinBoxMeshAndHeightfield) {
    World w;
    auto& a = add(w, 1, ObjectShape::SPHERE, {0,5,0});
    auto& box = add(w, 2, ObjectShape::BOX, {});
    int mesh = w.createTriangleMeshShape({-3,0,-3, 3,0,-3, 0,0,3}, {0,1,2});
    auto& sheet = add(w, 3, ObjectShape::TRIANGLE_MESH, {}, mesh);
    int hf = w.createHeightfieldShape(2, 2, 5, 5, {0,0,0,0});
    auto& grid = add(w, 4, ObjectShape::HEIGHTFIELD, {}, hf);
    for (Fixture* b : {&box, &sheet, &grid}) {
        SweepHit hit;
        ASSERT_TRUE(sweepFixtures(a, *b, {0,-10,0}, {}, {}, {}, hit));
        EXPECT_NEAR(hit.fraction, b == &box ? .4725f : .475f, .0001f);
        EXPECT_GT(hit.normal.y, .99f);
        EXPECT_NEAR(hit.point.y, b == &box ? .025f : 0, .001f);
        EXPECT_FALSE(sweepFixtures(a, *b, {0,10,0}, {}, {}, {}, hit));
    }
}

TEST(ShapeCast, BatchRespectsClosestExcludeAndMaxFraction) {
    World w;
    add(w, 1, ObjectShape::BOX, {});
    add(w, 2, ObjectShape::BOX, {0,2,0});
    w.reserveShapeCastBatch(3);
    for (int i = 0; i < 3; ++i) {
        float* row = w.queryBuffers.batchInput.data() + i * 20;
        row[0] = int(ObjectShape::SPHERE);
        row[1] = .25f;
        row[7] = 5;
        row[12] = 1;
        row[14] = -10;
        row[19] = i == 2 ? .2f : 1;
    }
    w.queryBuffers.batchExclude[1] = 2;
    ASSERT_EQ(w.shapeCastBatch(3, ~0u, 0), 2);
    EXPECT_EQ(w.queryBuffers.batchOffsets, (std::vector<int>{0,1,2,2}));
    EXPECT_EQ(w.queryBuffers.queryHits[1], 2);
    EXPECT_EQ(w.queryBuffers.queryHits[3], 1);
    EXPECT_NEAR(w.queryBuffers.rayHits[0], .2725f, .0001f);
    EXPECT_NEAR(w.queryBuffers.rayHits[7], .4725f, .0001f);
    EXPECT_EQ(w.shapeCastBatch(3, 0u, 0), 0);
}
}
