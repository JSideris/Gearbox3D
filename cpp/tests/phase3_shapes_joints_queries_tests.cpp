#include <gtest/gtest.h>
#include <cmath>
#include "world.h"
#include "body.h"
#include "fixture.h"
#include "joint.h"

namespace {

MockVal makeGroundPlane() {
    MockVal o;
    o["type"] = static_cast<int>(ObjectType::FIXED_OBJECT);
    o["x"] = 0.0f; o["y"] = 0.0f; o["z"] = 0.0f;
    o["shape"] = static_cast<int>(ObjectShape::PLANE);
    o["nx"] = 0.0f; o["ny"] = 1.0f; o["nz"] = 0.0f;
    o["restitution"] = 0.0f;
    o["sFriction"] = 0.6f;
    o["kFriction"] = 0.5f;
    return o;
}

ConvexHullData makeUnitCubeHull(float half = 0.5f) {
    ConvexHullData d;
    d.vertices = {
        {-half, -half, -half}, { half, -half, -half}, { half,  half, -half}, {-half,  half, -half},
        {-half, -half,  half}, { half, -half,  half}, { half,  half,  half}, {-half,  half,  half}
    };
    d.indices = {
        0,2,1, 0,3,2,  4,5,6, 4,6,7,
        0,1,5, 0,5,4,  2,3,7, 2,7,6,
        0,4,7, 0,7,3,  1,2,6, 1,6,5
    };
    d.recomputeBounds();
    return d;
}

} // namespace

TEST(Phase3ShapesJointsQueriesTests, CapsuleCylinderAndConvexHullCollisions) {
    World world;
    world.setGravity(0.0f, -9.81f, 0.0f);
    world.createBody(1, makeGroundPlane());

    // Capsule (radius=0.3, halfHeight=0.5 -> bottom at y - 0.8)
    MockVal cap;
    cap["x"] = -3.0f; cap["y"] = 1.5f; cap["z"] = 0.0f;
    cap["shape"] = static_cast<int>(ObjectShape::CAPSULE);
    cap["radius"] = 0.3f; cap["halfHeight"] = 0.5f;
    cap["restitution"] = 0.0f; cap["canSleep"] = false;
    world.createBody(2, cap);

    // Cylinder (radius=0.5, halfHeight=0.5 -> rests at y = 0.5)
    MockVal cyl;
    cyl["x"] = 0.0f; cyl["y"] = 1.5f; cyl["z"] = 0.0f;
    cyl["shape"] = static_cast<int>(ObjectShape::CYLINDER);
    cyl["radius"] = 0.5f; cyl["halfHeight"] = 0.5f;
    cyl["restitution"] = 0.0f; cyl["canSleep"] = false;
    world.createBody(3, cyl);

    // ConvexHull cube (half=0.5 -> rests at y = 0.5)
    int hullHandle = world.shapePool.allocateHull(makeUnitCubeHull(0.5f));
    MockVal hull;
    hull["x"] = 3.0f; hull["y"] = 1.5f; hull["z"] = 0.0f;
    hull["shape"] = static_cast<int>(ObjectShape::CONVEX_HULL);
    hull["shapeHandle"] = hullHandle;
    hull["restitution"] = 0.0f; hull["canSleep"] = false;
    world.createBody(4, hull);

    for (int i = 0; i < 180; ++i) world.step();

    EXPECT_GT(world.getBody(2)->getY(), 0.25f);
    EXPECT_LT(world.getBody(2)->getY(), 0.95f);
    EXPECT_NEAR(world.getBody(3)->getY(), 0.5f, 0.08f);
    EXPECT_NEAR(world.getBody(4)->getY(), 0.5f, 0.08f);

    // GJK/EPA convex-vs-convex: drop a capsule onto the resting convex hull
    MockVal cap2;
    cap2["x"] = 3.0f; cap2["y"] = 2.0f; cap2["z"] = 0.0f;
    cap2["shape"] = static_cast<int>(ObjectShape::CAPSULE);
    cap2["radius"] = 0.3f; cap2["halfHeight"] = 0.4f;
    cap2["restitution"] = 0.0f; cap2["canSleep"] = false;
    world.createBody(5, cap2);

    for (int i = 0; i < 60; ++i) world.step();
    // Should be supported above the hull (not fallen through to y=0)
    EXPECT_GT(world.getBody(5)->getY(), 1.1f);
}

TEST(Phase3ShapesJointsQueriesTests, TriangleMeshAndHeightfieldTerrainCollisions) {
    // 1. Static TriangleMesh floor at y = 0
    {
        World world;
        world.setGravity(0.0f, -9.81f, 0.0f);

        TriangleMeshData mesh;
        mesh.vertices = {{-5, 0, -5}, {5, 0, -5}, {5, 0, 5}, {-5, 0, 5}};
        mesh.indices = {0, 2, 1, 0, 3, 2};
        int meshHandle = world.shapePool.allocateMesh(std::move(mesh));

        MockVal floor;
        floor["type"] = static_cast<int>(ObjectType::FIXED_OBJECT);
        floor["shape"] = static_cast<int>(ObjectShape::TRIANGLE_MESH);
        floor["shapeHandle"] = meshHandle;
        world.createBody(1, floor);

        MockVal ball;
        ball["x"] = 0.0f; ball["y"] = 2.0f; ball["z"] = 0.0f;
        ball["shape"] = static_cast<int>(ObjectShape::SPHERE);
        ball["radius"] = 0.5f; ball["restitution"] = 0.0f; ball["canSleep"] = false;
        world.createBody(2, ball);

        for (int i = 0; i < 120; ++i) world.step();
        EXPECT_NEAR(world.getBody(2)->getY(), 0.5f, 0.08f);
    }

    // 2. Static Heightfield terrain at y = 1.0
    {
        World world;
        world.setGravity(0.0f, -9.81f, 0.0f);

        HeightfieldData hf;
        hf.rows = 5; hf.cols = 5;
        hf.cellSizeX = 2.0f; hf.cellSizeZ = 2.0f;
        hf.heights.assign(25, 1.0f);
        int hfHandle = world.shapePool.allocateHeightfield(std::move(hf));

        MockVal terrain;
        terrain["type"] = static_cast<int>(ObjectType::FIXED_OBJECT);
        terrain["shape"] = static_cast<int>(ObjectShape::HEIGHTFIELD);
        terrain["shapeHandle"] = hfHandle;
        world.createBody(1, terrain);

        MockVal ball;
        ball["x"] = 0.2f; ball["y"] = 3.0f; ball["z"] = 0.2f;
        ball["shape"] = static_cast<int>(ObjectShape::SPHERE);
        ball["radius"] = 0.5f; ball["restitution"] = 0.0f; ball["canSleep"] = false;
        world.createBody(2, ball);

        for (int i = 0; i < 120; ++i) world.step();
        EXPECT_NEAR(world.getBody(2)->getY(), 1.5f, 0.08f);
    }
}

TEST(Phase3ShapesJointsQueriesTests, BallSocketDistanceAndSpringJoints) {
    World world;
    world.setGravity(0.0f, -9.81f, 0.0f);

    MockVal anchor;
    anchor["type"] = static_cast<int>(ObjectType::FIXED_OBJECT);
    anchor["x"] = 0.0f; anchor["y"] = 5.0f; anchor["z"] = 0.0f;
    anchor["shape"] = static_cast<int>(ObjectShape::SPHERE); anchor["radius"] = 0.2f;
    world.createBody(1, anchor);

    MockVal bob1;
    bob1["x"] = 2.0f; bob1["y"] = 5.0f; bob1["z"] = 0.0f;
    bob1["shape"] = static_cast<int>(ObjectShape::SPHERE); bob1["radius"] = 0.3f; bob1["canSleep"] = false;
    world.createBody(2, bob1);

    // BallSocketJoint holding bob1 at local anchor (-2, 0, 0) -> distance 2 from anchor
    world.createBallSocketJoint(100, 1, 2, 0.0f, 0.0f, 0.0f, -2.0f, 0.0f, 0.0f);

    // DistanceJoint with length 3.0
    MockVal anchor2 = anchor; anchor2["x"] = 10.0f;
    world.createBody(3, anchor2);
    MockVal bob2 = bob1; bob2["x"] = 13.0f;
    world.createBody(4, bob2);
    world.createDistanceJoint(101, 3, 4, 0.0f, 0.0f, 0.0f, 0.0f, 0.0f, 0.0f, 3.0f);

    // SpringJoint hanging vertically
    MockVal anchor3 = anchor; anchor3["x"] = 20.0f;
    world.createBody(5, anchor3);
    MockVal bob3 = bob1; bob3["x"] = 20.0f; bob3["y"] = 3.0f;
    world.createBody(6, bob3);
    world.createSpringJoint(102, 5, 6, 0.0f, 0.0f, 0.0f, 0.0f, 0.0f, 0.0f, 2.0f, 3.0f, 0.7f);

    for (int i = 0; i < 120; ++i) world.step();

    // BallSocket anchor should remain attached
    Vec3 wAnchorB = world.getBody(2)->localToWorld({-2.0f, 0.0f, 0.0f});
    EXPECT_LT((wAnchorB - world.getBody(1)->getPosition()).magnitude(), 0.1f);

    // DistanceJoint should preserve length ~3.0
    float dDist = (world.getBody(4)->getPosition() - world.getBody(3)->getPosition()).magnitude();
    EXPECT_NEAR(dDist, 3.0f, 0.08f);

    // SpringJoint should sag slightly below rest length 2.0 and settle (not explode)
    float sDist = (world.getBody(6)->getPosition() - world.getBody(5)->getPosition()).magnitude();
    EXPECT_GT(sDist, 2.0f);
    EXPECT_LT(sDist, 2.6f);
}

TEST(Phase3ShapesJointsQueriesTests, HingeMotorLimitsSliderAndGearJoints) {
    World world;
    world.setGravity(0.0f, 0.0f, 0.0f);

    // Hinge with motor & limits
    MockVal fixed;
    fixed["type"] = static_cast<int>(ObjectType::FIXED_OBJECT);
    fixed["shape"] = static_cast<int>(ObjectShape::BOX);
    fixed["width"] = 0.5f; fixed["height"] = 0.5f; fixed["depth"] = 0.5f;
    world.createBody(1, fixed);

    MockVal arm;
    arm["x"] = 0.0f; arm["y"] = 0.0f; arm["z"] = 0.0f;
    arm["shape"] = static_cast<int>(ObjectShape::BOX);
    arm["width"] = 1.0f; arm["height"] = 0.2f; arm["depth"] = 0.2f;
    arm["canSleep"] = false;
    world.createBody(2, arm);

    world.createHingeJoint(1, 1, 2, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0);
    auto* hinge1 = static_cast<HingeJoint*>(world.getJoint(1));
    ASSERT_NE(hinge1, nullptr);
    hinge1->setMotor(2.0f, 50.0f, true);
    hinge1->setLimits(-0.5f, 0.5f, true);

    // Second hinge coupled to hinge1 via GearJoint (ratio = 2.0)
    MockVal fixed2 = fixed; fixed2["x"] = 5.0f;
    world.createBody(3, fixed2);
    MockVal arm2 = arm; arm2["x"] = 5.0f;
    world.createBody(4, arm2);
    world.createHingeJoint(2, 3, 4, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0);
    world.createGearJoint(3, 1, 2, 2.0f);

    // Slider along X axis
    MockVal rail = fixed; rail["x"] = 10.0f;
    world.createBody(5, rail);
    MockVal cart = arm; cart["x"] = 10.0f; cart["vx"] = 2.0f; cart["vy"] = 3.0f; cart["vz"] = -2.0f;
    world.createBody(6, cart);
    world.getBody(1)->disableCollisionWith(2);
    world.getBody(3)->disableCollisionWith(4);
    world.getBody(5)->disableCollisionWith(6);
    world.createSliderJoint(4, 5, 6, 0, 0, 0, 0, 0, 0, 1, 0, 0);

    for (int i = 0; i < 60; ++i) world.step();

    // Hinge1 should hit upper limit ~0.5 rad
    EXPECT_NEAR(hinge1->getJointAngle(), 0.5f, 0.1f);
    // GearJoint should have rotated hinge2 in opposite direction (q1 + 2*q2 ≈ 0 -> q2 ≈ -0.25)
    auto* hinge2 = static_cast<HingeJoint*>(world.getJoint(2));
    EXPECT_LT(hinge2->getJointAngle(), -0.1f);
    // Slider cart should move along +X while staying near Y=0, Z=0
    Body* cartBody = world.getBody(6);
    EXPECT_GT(cartBody->getX(), 10.5f);
    EXPECT_NEAR(cartBody->getY(), 0.0f, 0.05f);
    EXPECT_NEAR(cartBody->getZ(), 0.0f, 0.05f);
}

TEST(Phase3ShapesJointsQueriesTests, ExactRaycastAndSphereOverlapQueries) {
    World world;
    world.setGravity(0.0f, 0.0f, 0.0f);

    MockVal sphere;
    sphere["type"] = static_cast<int>(ObjectType::FIXED_OBJECT);
    sphere["x"] = 0.0f; sphere["y"] = 0.0f; sphere["z"] = 0.0f;
    sphere["shape"] = static_cast<int>(ObjectShape::SPHERE);
    sphere["radius"] = 1.0f;
    world.createBody(1, sphere);

    MockVal box;
    box["type"] = static_cast<int>(ObjectType::FIXED_OBJECT);
    box["x"] = 5.0f; box["y"] = 0.0f; box["z"] = 0.0f;
    box["shape"] = static_cast<int>(ObjectShape::BOX);
    box["width"] = 2.0f; box["height"] = 2.0f; box["depth"] = 2.0f;
    world.createBody(2, box);

    // Closest raycast from x=-5 to x=10 should hit sphere at x=-1 (t = 4/15) with normal (-1, 0, 0)
    int hits = world.raycast(-5.0f, 0.0f, 0.0f, 10.0f, 0.0f, 0.0f, 0xFFFFFFFFu, 0, -1);
    ASSERT_EQ(hits, 1);
    EXPECT_EQ(world.queryBuffers.queryHits[1], 1);
    EXPECT_NEAR(world.queryBuffers.rayHits[0], 4.0f / 15.0f, 1e-4f);
    EXPECT_NEAR(world.queryBuffers.rayHits[1], -1.0f, 1e-4f);
    EXPECT_NEAR(world.queryBuffers.rayHits[4], -1.0f, 1e-4f);

    // RAY_ALL should return both hits sorted by distance (sphere then box)
    int allHits = world.raycast(-5.0f, 0.0f, 0.0f, 10.0f, 0.0f, 0.0f, 0xFFFFFFFFu, QUERY_FLAG_RAY_ALL, -1);
    ASSERT_EQ(allHits, 2);
    EXPECT_EQ(world.queryBuffers.queryHits[1], 1);
    EXPECT_EQ(world.queryBuffers.queryHits[3], 2);
    EXPECT_NEAR(world.queryBuffers.rayHits[7], 9.0f / 15.0f, 1e-4f); // box hit at x=4 -> t=9/15

    // queryRadius at corner of sphere's AABB (0.95, 0.95, 0.95) with r=0.1:
    // dist to origin = sqrt(3)*0.95 ≈ 1.645 > 1.0 + 0.1 = 1.1 -> MUST return 0 (exact sphere test, not AABB!)
    int rMiss = world.queryRadius(0.95f, 0.95f, 0.95f, 0.1f, 0xFFFFFFFFu, 0);
    EXPECT_EQ(rMiss, 0);
    int rHit = world.queryRadius(1.05f, 0.0f, 0.0f, 0.1f, 0xFFFFFFFFu, 0);
    EXPECT_EQ(rHit, 1);

    // queryAABB at corner of sphere's AABB [0.85, 0.85, 0.85]..[1.1, 1.1, 1.1]:
    // closest point on box to origin is (0.85, 0.85, 0.85), dist = sqrt(3)*0.85 ≈ 1.472 > 1.0 -> MUST return 0!
    int aabbMiss = world.queryAABB(0.85f, 0.85f, 0.85f, 1.1f, 1.1f, 1.1f, 0xFFFFFFFFu, 0);
    EXPECT_EQ(aabbMiss, 0);
    int aabbHit = world.queryAABB(0.5f, 0.5f, 0.5f, 1.1f, 1.1f, 1.1f, 0xFFFFFFFFu, 0);
    EXPECT_EQ(aabbHit, 1);

    // 45-degree rotated box at (10, 0, 0) with half-extents (1, 1, 1):
    // world AABB spans [10 - sqrt(2), 10 + sqrt(2)] in X and Y, but corner (11.35, 1.35, 0) is outside the OBB.
    emscripten_val rotBox;
    rotBox["type"] = static_cast<int>(ObjectType::FIXED_OBJECT);
    rotBox["x"] = 10.0f; rotBox["y"] = 0.0f; rotBox["z"] = 0.0f;
    Quat q45 = Quat::fromAxisAngle({0.0f, 0.0f, 1.0f}, 3.14159265f * 0.25f);
    rotBox["qx"] = q45.x; rotBox["qy"] = q45.y; rotBox["qz"] = q45.z; rotBox["qw"] = q45.w;
    rotBox["shape"] = static_cast<int>(ObjectShape::BOX);
    rotBox["width"] = 2.0f; rotBox["height"] = 2.0f; rotBox["depth"] = 2.0f;
    world.createBody(3, rotBox);

    int obbMiss = world.queryAABB(11.2f, 1.2f, -0.2f, 11.4f, 1.4f, 0.2f, 0xFFFFFFFFu, 0);
    EXPECT_EQ(obbMiss, 0);
    int obbHit = world.queryAABB(10.5f, 0.0f, -0.2f, 11.4f, 0.2f, 0.2f, 0xFFFFFFFFu, 0);
    EXPECT_EQ(obbHit, 1);
}

TEST(Phase3ShapesTest, GjkEpaFaceClippingProducesMultiPointManifold) {
    World world;
    world.setTimeStep(1.0f / 60.0f);
    world.setGravity(0.0f, 0.0f, 0.0f);

    // Fixed box floor with top at y = 0
    emscripten_val floor;
    floor["type"] = static_cast<int>(ObjectType::FIXED_OBJECT);
    floor["x"] = 0.0f; floor["y"] = -0.5f; floor["z"] = 0.0f;
    floor["shape"] = static_cast<int>(ObjectShape::BOX);
    floor["width"] = 10.0f; floor["height"] = 1.0f; floor["depth"] = 10.0f;
    world.createBody(1, floor);

    // Upright cylinder slightly penetrating the box floor -> should generate >= 3 clipped cap contacts
    emscripten_val cyl;
    cyl["x"] = 0.0f; cyl["y"] = 0.48f; cyl["z"] = 0.0f;
    cyl["shape"] = static_cast<int>(ObjectShape::CYLINDER);
    cyl["radius"] = 0.5f; cyl["halfHeight"] = 0.5f;
    world.createBody(2, cyl);

    // Convex hull cube slightly penetrating the box floor -> should generate 4 clipped face contacts
    std::vector<float> cubeVerts = {
        -0.5f, -0.5f, -0.5f,  0.5f, -0.5f, -0.5f,  0.5f,  0.5f, -0.5f, -0.5f,  0.5f, -0.5f,
        -0.5f, -0.5f,  0.5f,  0.5f, -0.5f,  0.5f,  0.5f,  0.5f,  0.5f, -0.5f,  0.5f,  0.5f
    };
    int hullHandle = world.createConvexHullShape(cubeVerts, {});
    ASSERT_GE(hullHandle, 0);
    emscripten_val hull;
    hull["x"] = 3.0f; hull["y"] = 0.48f; hull["z"] = 0.0f;
    hull["shape"] = static_cast<int>(ObjectShape::CONVEX_HULL);
    hull["shapeHandle"] = hullHandle;
    world.createBody(3, hull);

    world.step();

    int cylContacts = 0;
    int hullContacts = 0;
    for (const auto& c : world.contactConstraints) {
        if (c.a->id == 2 || c.b->id == 2) cylContacts += c.pointCount;
        if (c.a->id == 3 || c.b->id == 3) hullContacts += c.pointCount;
    }
    EXPECT_GE(cylContacts, 3);
    EXPECT_EQ(hullContacts, 4);
}

TEST(Phase3JointsTest, GearJointCleanupAndFourBodyLifecycle) {
    World world;
    world.setTimeStep(1.0f / 60.0f);
    world.setGravity(0.0f, 0.0f, 0.0f);

    MockVal g1;
    g1["type"] = static_cast<int>(ObjectType::FIXED_OBJECT);
    g1["x"] = 0.0f; g1["y"] = 0.0f; g1["z"] = 0.0f;
    g1["shape"] = static_cast<int>(ObjectShape::SPHERE);
    g1["radius"] = 0.2f;
    world.createBody(1, g1);
    Body* ground1 = world.getBody(1);

    MockVal w1;
    w1["x"] = 0.0f; w1["y"] = 0.0f; w1["z"] = 0.0f;
    w1["shape"] = static_cast<int>(ObjectShape::SPHERE);
    w1["radius"] = 0.5f; w1["density"] = 1.0f;
    world.createBody(2, w1);
    Body* wheel1 = world.getBody(2);

    MockVal g2;
    g2["type"] = static_cast<int>(ObjectType::FIXED_OBJECT);
    g2["x"] = 5.0f; g2["y"] = 0.0f; g2["z"] = 0.0f;
    g2["shape"] = static_cast<int>(ObjectShape::SPHERE);
    g2["radius"] = 0.2f;
    world.createBody(3, g2);
    Body* ground2 = world.getBody(3);

    MockVal w2;
    w2["x"] = 5.0f; w2["y"] = 0.0f; w2["z"] = 0.0f;
    w2["shape"] = static_cast<int>(ObjectShape::SPHERE);
    w2["radius"] = 0.5f; w2["density"] = 1.0f;
    world.createBody(4, w2);
    Body* wheel2 = world.getBody(4);
    ASSERT_NE(ground1, nullptr);
    ASSERT_NE(wheel1, nullptr);
    ASSERT_NE(ground2, nullptr);
    ASSERT_NE(wheel2, nullptr);

    world.createHingeJoint(10, 1, 2, 0.0f, 0.0f, 0.0f, 0.0f, 0.0f, 0.0f, 0.0f, 0.0f, 1.0f, 0.0f, 0.0f, 1.0f);
    world.createHingeJoint(11, 3, 4, 0.0f, 0.0f, 0.0f, 0.0f, 0.0f, 0.0f, 0.0f, 0.0f, 1.0f, 0.0f, 0.0f, 1.0f);
    world.createGearJoint(12, 10, 11, 1.0f);

    Joint* gear = world.getJoint(12);
    ASSERT_NE(gear, nullptr);

    // GearJoint must be registered on all 4 connected bodies (bodyA..bodyD)
    auto hasJoint = [](Body* b, Joint* j) {
        return std::find(b->joints.begin(), b->joints.end(), j) != b->joints.end();
    };
    EXPECT_TRUE(hasJoint(ground1, gear));
    EXPECT_TRUE(hasJoint(wheel1, gear));
    EXPECT_TRUE(hasJoint(ground2, gear));
    EXPECT_TRUE(hasJoint(wheel2, gear));

    // Wake propagation across GearJoint must wake bodyD (wheel2) when bodyB (wheel1) is awake
    wheel2->sleep();
    ASSERT_TRUE(wheel2->isSleeping);
    wheel1->wakeUp();
    world.step();
    EXPECT_FALSE(wheel2->isSleeping);

    // Removing a referenced joint must automatically clean up the dependent GearJoint
    world.removeJoint(10);
    EXPECT_EQ(world.getJoint(10), nullptr);
    EXPECT_EQ(world.getJoint(12), nullptr);
    EXPECT_FALSE(hasJoint(ground1, gear));
    EXPECT_FALSE(hasJoint(wheel1, gear));
    EXPECT_FALSE(hasJoint(ground2, gear));
    EXPECT_FALSE(hasJoint(wheel2, gear));

    // Stepping after removal must remain safe (no dangling pointers)
    world.step();
}

TEST(Phase3QueriesTest, ExactSphereOverlapOnConvexHullMeshAndHeightfield) {
    World world;
    world.setTimeStep(1.0f / 60.0f);
    world.setGravity(0.0f, 0.0f, 0.0f);

    // 1. Octahedron ConvexHull at origin: localAabb is [-1, 1]^3, faces satisfy |x|+|y|+|z| = 1
    std::vector<float> octVerts = {
         1.0f, 0.0f, 0.0f,  -1.0f, 0.0f, 0.0f,
         0.0f, 1.0f, 0.0f,   0.0f,-1.0f, 0.0f,
         0.0f, 0.0f, 1.0f,   0.0f, 0.0f,-1.0f
    };
    int octHandle = world.createConvexHullShape(octVerts, {});
    ASSERT_GE(octHandle, 0);
    MockVal hullBody;
    hullBody["type"] = static_cast<int>(ObjectType::FIXED_OBJECT);
    hullBody["x"] = 0.0f; hullBody["y"] = 0.0f; hullBody["z"] = 0.0f;
    hullBody["shape"] = static_cast<int>(ObjectShape::CONVEX_HULL);
    hullBody["shapeHandle"] = octHandle;
    world.createBody(1, hullBody);

    // Corner (0.85, 0.85, 0.85) is inside localAabb [-1, 1]^3, but ~0.895 away from octahedron face
    EXPECT_EQ(world.queryRadius(0.85f, 0.85f, 0.85f, 0.2f, 0xFFFFFFFFu, 0), 0);
    // Point (0.4, 0.4, 0.4) is ~0.115 from face x+y+z=1 -> must hit with r=0.2
    EXPECT_EQ(world.queryRadius(0.4f, 0.4f, 0.4f, 0.2f, 0xFFFFFFFFu, 0), 1);

    // 2. Single sloped TriangleMesh at (10, 0, 0)
    std::vector<float> meshVerts = {
        -2.0f, 0.0f, -2.0f,
         2.0f, 0.0f, -2.0f,
        -2.0f, 2.0f,  2.0f
    };
    std::vector<int> meshIdx = {0, 1, 2};
    int meshHandle = world.createTriangleMeshShape(meshVerts, meshIdx);
    ASSERT_GE(meshHandle, 0);
    MockVal meshBody;
    meshBody["type"] = static_cast<int>(ObjectType::FIXED_OBJECT);
    meshBody["x"] = 10.0f; meshBody["y"] = 0.0f; meshBody["z"] = 0.0f;
    meshBody["shape"] = static_cast<int>(ObjectShape::TRIANGLE_MESH);
    meshBody["shapeHandle"] = meshHandle;
    world.createBody(2, meshBody);

    // Local (1.5, 1.5, 1.5) is inside mesh localAabb [-2..2, 0..2, -2..2] but far from the triangle
    EXPECT_EQ(world.queryRadius(11.5f, 1.5f, 1.5f, 0.2f, 0xFFFFFFFFu, 0), 0);
    // Local (-1.0, 0.5, -1.0) is near the triangle surface -> must hit
    EXPECT_EQ(world.queryRadius(9.0f, 0.5f, -1.0f, 0.3f, 0xFFFFFFFFu, 0), 1);

    // 3. 2x2 Heightfield at (20, 0, 0) with heights [0, 0, 0, 4] (localAabb y in [0, 4])
    int hfHandle = world.createHeightfieldShape(2, 2, 2.0f, 2.0f, {0.0f, 0.0f, 0.0f, 4.0f});
    ASSERT_GE(hfHandle, 0);
    MockVal hfBody;
    hfBody["type"] = static_cast<int>(ObjectType::FIXED_OBJECT);
    hfBody["x"] = 20.0f; hfBody["y"] = 0.0f; hfBody["z"] = 0.0f;
    hfBody["shape"] = static_cast<int>(ObjectShape::HEIGHTFIELD);
    hfBody["shapeHandle"] = hfHandle;
    world.createBody(3, hfBody);

    // Local (-0.8, 3.0, -0.8) is inside localAabb y in [0, 4], but well above the terrain surface
    EXPECT_EQ(world.queryRadius(19.2f, 3.0f, -0.8f, 0.2f, 0xFFFFFFFFu, 0), 0);
    // Local (-0.8, 0.1, -0.8) is right above the low corner -> must hit
    EXPECT_EQ(world.queryRadius(19.2f, 0.1f, -0.8f, 0.2f, 0xFFFFFFFFu, 0), 1);
}
