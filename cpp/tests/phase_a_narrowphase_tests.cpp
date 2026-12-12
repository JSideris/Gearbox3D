#include <gtest/gtest.h>
#include <cmath>
#include <vector>
#include "world.h"
#include "body.h"
#include "fixture.h"

namespace {

MockVal makePlane(float y = 0.0f, float nx = 0.0f, float ny = 1.0f, float nz = 0.0f,
                  float restitution = 0.0f, float sFriction = 0.5f, float kFriction = 0.4f) {
    MockVal o;
    o["type"] = static_cast<int>(ObjectType::FIXED_OBJECT);
    o["x"] = 0.0f; o["y"] = y; o["z"] = 0.0f;
    o["shape"] = static_cast<int>(ObjectShape::PLANE);
    o["nx"] = nx; o["ny"] = ny; o["nz"] = nz;
    o["restitution"] = restitution;
    o["sFriction"] = sFriction;
    o["kFriction"] = kFriction;
    return o;
}

} // namespace

// Requirement 1: Fix EPA normal orientation bug (remove center-to-center flip hack).
TEST(PhaseANarrowphaseTests, EpaNormalOrientationOffCenterConvexHullDoesNotInvert) {
    World world;
    world.setGravity(0.0f, 0.0f, 0.0f);

    // Off-origin convex hull box occupying x in [2, 4], y in [-0.5, 0.5], z in [-0.5, 0.5]
    // while its body transform is at (0, 0, 0).
    std::vector<float> shiftedBoxVerts = {
        2.0f, -0.5f, -0.5f,   4.0f, -0.5f, -0.5f,
        4.0f,  0.5f, -0.5f,   2.0f,  0.5f, -0.5f,
        2.0f, -0.5f,  0.5f,   4.0f, -0.5f,  0.5f,
        4.0f,  0.5f,  0.5f,   2.0f,  0.5f,  0.5f
    };
    int hullHandle = world.createConvexHullShape(shiftedBoxVerts, {});
    ASSERT_GE(hullHandle, 0);

    MockVal hullBody;
    hullBody["type"] = static_cast<int>(ObjectType::FIXED_OBJECT);
    hullBody["x"] = 0.0f; hullBody["y"] = 0.0f; hullBody["z"] = 0.0f;
    hullBody["shape"] = static_cast<int>(ObjectShape::CONVEX_HULL);
    hullBody["shapeHandle"] = hullHandle;
    world.createBody(1, hullBody);

    // Dynamic sphere overlapping the LEFT face (x = 2.0) from x = 1.65 (radius 0.5 -> penetration 0.15).
    // Note: b.center() - a.center() = (1.65, 0, 0) points +X, OPPOSING the true push normal (-1, 0, 0) from hull -> sphere!
    MockVal sphere;
    sphere["x"] = 1.65f; sphere["y"] = 0.0f; sphere["z"] = 0.0f;
    sphere["shape"] = static_cast<int>(ObjectShape::SPHERE);
    sphere["radius"] = 0.5f;
    sphere["restitution"] = 0.0f;
    sphere["canSleep"] = false;
    world.createBody(2, sphere);

    Body* bHull = world.getBody(1);
    Body* bSph = world.getBody(2);
    ASSERT_NE(bHull, nullptr);
    ASSERT_NE(bSph, nullptr);
    Fixture* fHull = bHull->fixtures[0];
    Fixture* fSph = bSph->fixtures[0];

    std::vector<ContactConstraint> contacts;
    bool hit = world.collisionSolver.solvePair(fHull, fSph, world.getTimeStep(), contacts);
    ASSERT_TRUE(hit);
    ASSERT_EQ(contacts.size(), 1u);

    // Compute push direction on sphere: if sphere is cc.b, push is +normal; if sphere is cc.a, push is -normal.
    const ContactConstraint& cc = contacts[0];
    Vec3 pushOnSphere = (cc.b == bSph) ? cc.normal : -cc.normal;
    EXPECT_LT(pushOnSphere.x, -0.95f) << "EPA normal inverted! Push on sphere should be -X, got ("
                                      << pushOnSphere.x << ", " << pushOnSphere.y << ", " << pushOnSphere.z << ")";
    EXPECT_NEAR(cc.points[0].depth, 0.15f, 0.02f);

    // Stepping the world must push the sphere OUT to x <= 1.52, never suck it into [2, 4].
    for (int i = 0; i < 15; ++i) world.step();
    EXPECT_LE(bSph->getX(), 1.55f);
}

// Requirement 2a: Multi-manifold TriangleMesh concave L-shaped corner emits both floor and wall contacts.
TEST(PhaseANarrowphaseTests, MultiManifoldConcaveCornerFloorAndWall) {
    World world;
    world.setGravity(0.0f, -9.81f, 0.0f);

    // Single TriangleMesh with horizontal floor at y = 0 (x in [-4, 2], z in [-4, 4])
    // and vertical wall at x = 2 (y in [0, 4], z in [-4, 4]) meeting at concave seam (x = 2, y = 0).
    // Outward normals: floor = (0, +1, 0), wall = (-1, 0, 0).
    std::vector<float> verts = {
        -4.0f, 0.0f, -4.0f, // 0
         2.0f, 0.0f, -4.0f, // 1
         2.0f, 0.0f,  4.0f, // 2
        -4.0f, 0.0f,  4.0f, // 3
         2.0f, 4.0f, -4.0f, // 4
         2.0f, 4.0f,  4.0f  // 5
    };
    std::vector<int> idx = {
        0, 2, 1,  0, 3, 2, // Floor (+Y normal)
        1, 2, 5,  1, 5, 4  // Wall (-X normal)
    };
    int meshHandle = world.createTriangleMeshShape(verts, idx);
    ASSERT_GE(meshHandle, 0);

    MockVal corner;
    corner["type"] = static_cast<int>(ObjectType::FIXED_OBJECT);
    corner["shape"] = static_cast<int>(ObjectShape::TRIANGLE_MESH);
    corner["shapeHandle"] = meshHandle;
    corner["restitution"] = 0.0f;
    corner["sFriction"] = 0.1f;
    corner["kFriction"] = 0.1f;
    world.createBody(1, corner);

    // Dynamic box placed right in the concave corner, overlapping both floor (y=0) and wall (x=2)
    MockVal box;
    box["x"] = 1.54f; box["y"] = 0.46f; box["z"] = 0.0f;
    box["shape"] = static_cast<int>(ObjectShape::BOX);
    box["hx"] = 0.5f; box["hy"] = 0.5f; box["hz"] = 0.5f;
    box["restitution"] = 0.0f;
    box["sFriction"] = 0.1f;
    box["kFriction"] = 0.1f;
    box["canSleep"] = false;
    world.createBody(2, box);

    Fixture* fMesh = world.getBody(1)->fixtures[0];
    Fixture* fBox = world.getBody(2)->fixtures[0];
    std::vector<ContactConstraint> contacts;
    bool hit = world.collisionSolver.solvePair(fMesh, fBox, world.getTimeStep(), contacts);
    ASSERT_TRUE(hit);
    ASSERT_GE(contacts.size(), 2u) << "Concave corner must emit separate manifolds for floor and wall";

    bool hasFloorNormal = false;
    bool hasWallNormal = false;
    for (const auto& cc : contacts) {
        Vec3 pushOnBox = (cc.b == world.getBody(2)) ? cc.normal : -cc.normal;
        if (pushOnBox.y > 0.95f) hasFloorNormal = true;
        if (pushOnBox.x < -0.95f) hasWallNormal = true;
    }
    EXPECT_TRUE(hasFloorNormal) << "Missing upward floor contact normal in L-corner";
    EXPECT_TRUE(hasWallNormal) << "Missing -X wall contact normal in L-corner";

    // Now simulate pushing the box hard into the corner (+X, -Y)
    Body* bBox = world.getBody(2);
    bBox->setPosition({0.8f, 0.55f, 0.0f});
    bBox->setVelocity({4.0f, -2.0f, 0.0f});
    for (int i = 0; i < 90; ++i) {
        bBox->applyForce(10.0f, 0.0f, 0.0f);
        world.step();
    }
    // Box must be stopped by BOTH floor (y ~ 0.5) and wall (x ~ 1.5)
    EXPECT_GT(bBox->getY(), 0.45f);
    EXPECT_LT(bBox->getY(), 0.65f);
    EXPECT_LT(bBox->getX(), 1.56f);
    EXPECT_GT(bBox->getX(), 1.35f);
}

// Requirement 2b: Smooth sliding across flat multi-triangle mesh & heightfield without seam snagging.
TEST(PhaseANarrowphaseTests, SmoothSlidingAcrossMultiTriangleFlatFloorAndHeightfield) {
    // 1. Subdivided flat TriangleMesh (12 strips along X = 24 triangles, seams every 1.0m)
    {
        World world;
        world.setGravity(0.0f, -9.81f, 0.0f);

        std::vector<float> verts;
        std::vector<int> idx;
        const int cols = 13;
        for (int c = 0; c < cols; ++c) {
            float x = -2.0f + static_cast<float>(c);
            verts.push_back(x); verts.push_back(0.0f); verts.push_back(-3.0f);
            verts.push_back(x); verts.push_back(0.0f); verts.push_back( 3.0f);
        }
        for (int c = 0; c < cols - 1; ++c) {
            int i00 = c * 2 + 0;
            int i01 = c * 2 + 1;
            int i10 = (c + 1) * 2 + 0;
            int i11 = (c + 1) * 2 + 1;
            // CCW with +Y normal: (i01 - i00) x (i10 - i00) = (0,0,6) x (1,0,0) = (0,+6,0)
            idx.push_back(i00); idx.push_back(i01); idx.push_back(i10);
            idx.push_back(i10); idx.push_back(i01); idx.push_back(i11);
        }
        int meshHandle = world.createTriangleMeshShape(verts, idx);
        ASSERT_GE(meshHandle, 0);

        MockVal floor;
        floor["type"] = static_cast<int>(ObjectType::FIXED_OBJECT);
        floor["shape"] = static_cast<int>(ObjectShape::TRIANGLE_MESH);
        floor["shapeHandle"] = meshHandle;
        floor["restitution"] = 0.0f;
        floor["sFriction"] = 0.0f;
        floor["kFriction"] = 0.0f;
        world.createBody(1, floor);

        MockVal slider;
        slider["x"] = 0.0f; slider["y"] = 0.495f; slider["z"] = 0.0f;
        slider["vx"] = 4.0f;
        slider["shape"] = static_cast<int>(ObjectShape::BOX);
        slider["hx"] = 0.5f; slider["hy"] = 0.5f; slider["hz"] = 0.5f;
        slider["restitution"] = 0.0f;
        slider["sFriction"] = 0.0f;
        slider["kFriction"] = 0.0f;
        slider["canSleep"] = false;
        world.createBody(2, slider);

        Body* b = world.getBody(2);
        float maxAbsVy = 0.0f;
        float minVx = 100.0f;
        for (int i = 0; i < 90; ++i) {
            world.step();
            maxAbsVy = std::max(maxAbsVy, std::fabs(b->getVelocity().y));
            minVx = std::min(minVx, b->getVelocity().x);
        }
        // Frictionless slide at vx=4 for 1.5s should reach x ~ 6.0 without snagging or bouncing
        EXPECT_GT(b->getX(), 5.5f);
        EXPECT_GT(minVx, 3.6f) << "Box snagged on internal triangle mesh seam";
        EXPECT_LT(maxAbsVy, 0.25f) << "Box bounced on internal triangle mesh seam";
        EXPECT_NEAR(b->getY(), 0.5f, 0.05f);
    }

    // 2. Flat Heightfield with 1.0m cells
    {
        World world;
        world.setGravity(0.0f, -9.81f, 0.0f);
        std::vector<float> heights(5 * 13, 0.0f);
        int hfHandle = world.createHeightfieldShape(5, 13, 1.0f, 1.0f, heights);
        ASSERT_GE(hfHandle, 0);

        MockVal terrain;
        terrain["type"] = static_cast<int>(ObjectType::FIXED_OBJECT);
        terrain["shape"] = static_cast<int>(ObjectShape::HEIGHTFIELD);
        terrain["shapeHandle"] = hfHandle;
        terrain["restitution"] = 0.0f;
        terrain["sFriction"] = 0.0f;
        terrain["kFriction"] = 0.0f;
        world.createBody(1, terrain);

        MockVal ball;
        ball["x"] = -4.0f; ball["y"] = 0.495f; ball["z"] = 0.0f;
        ball["vx"] = 4.0f;
        ball["shape"] = static_cast<int>(ObjectShape::SPHERE);
        ball["radius"] = 0.5f;
        ball["restitution"] = 0.0f;
        ball["sFriction"] = 0.0f;
        ball["kFriction"] = 0.0f;
        ball["canSleep"] = false;
        world.createBody(2, ball);

        Body* b = world.getBody(2);
        float maxAbsVy = 0.0f;
        float minVx = 100.0f;
        for (int i = 0; i < 90; ++i) {
            world.step();
            maxAbsVy = std::max(maxAbsVy, std::fabs(b->getVelocity().y));
            minVx = std::min(minVx, b->getVelocity().x);
        }
        EXPECT_GT(b->getX(), 1.5f);
        EXPECT_GT(minVx, 3.6f) << "Sphere snagged on internal heightfield seam";
        EXPECT_LT(maxAbsVy, 0.25f) << "Sphere bounced on internal heightfield seam";
    }
}

// Requirement 3: Speculative Box-Box prefers face axis over edge-edge axis when pen < 0.
TEST(PhaseANarrowphaseTests, SpeculativeBoxBoxPrefersFaceAxisOverEdgeAxis) {
    World world;
    world.speculativeMargin = 0.01f;

    MockVal boxA;
    boxA["type"] = static_cast<int>(ObjectType::FIXED_OBJECT);
    boxA["x"] = 0.0f; boxA["y"] = 0.0f; boxA["z"] = 0.0f;
    boxA["shape"] = static_cast<int>(ObjectShape::BOX);
    boxA["hx"] = 0.5f; boxA["hy"] = 0.5f; boxA["hz"] = 0.5f;
    world.createBody(1, boxA);

    // Box B rotated 20 degrees around Y, separated vertically by gap = 0.005 (< speculativeMargin = 0.01).
    // All cross-products of horizontal edges axA[x/z] x axB[x/z] are parallel to Y, producing
    // edge-edge axes with the exact same pen = -0.005! With the old `pen * 1.02f < bestPen` bug,
    // `-0.005 * 1.02 = -0.0051 < -0.005`, wrongly choosing a 1-point edge-edge contact over the 4-point face manifold!
    Quat yaw = Quat::fromAxisAngle({0.0f, 1.0f, 0.0f}, 0.35f);
    MockVal boxB;
    boxB["x"] = 0.0f; boxB["y"] = 1.005f; boxB["z"] = 0.0f;
    boxB["qx"] = yaw.x; boxB["qy"] = yaw.y; boxB["qz"] = yaw.z; boxB["qw"] = yaw.w;
    boxB["shape"] = static_cast<int>(ObjectShape::BOX);
    boxB["hx"] = 0.5f; boxB["hy"] = 0.5f; boxB["hz"] = 0.5f;
    world.createBody(2, boxB);

    Fixture* fA = world.getBody(1)->fixtures[0];
    Fixture* fB = world.getBody(2)->fixtures[0];
    std::vector<ContactConstraint> contacts;
    bool overlapping = world.collisionSolver.solvePair(fA, fB, world.getTimeStep(), contacts);
    EXPECT_FALSE(overlapping);
    ASSERT_EQ(contacts.size(), 1u);
    EXPECT_GT(std::fabs(contacts[0].normal.y), 0.99f);
    EXPECT_GE(contacts[0].pointCount, 3) << "Expected multi-point face manifold, got 1-point edge contact";
    for (int i = 0; i < contacts[0].pointCount; ++i) {
        EXPECT_NEAR(contacts[0].points[i].depth, -0.005f, 1e-3f);
    }
}

// Requirement 4: Support speculative margin in GJK/EPA for convex pairs.
TEST(PhaseANarrowphaseTests, GjkSpeculativeMarginForCapsuleAndConvexHull) {
    World world;
    world.speculativeMargin = 0.02f;

    // Static unit cube ConvexHull centered at (0, 0, 0), top face at y = +0.5
    std::vector<float> cubeVerts = {
        -0.5f,-0.5f,-0.5f,  0.5f,-0.5f,-0.5f,  0.5f, 0.5f,-0.5f, -0.5f, 0.5f,-0.5f,
        -0.5f,-0.5f, 0.5f,  0.5f,-0.5f, 0.5f,  0.5f, 0.5f, 0.5f, -0.5f, 0.5f, 0.5f
    };
    int hullHandle = world.createConvexHullShape(cubeVerts, {});
    ASSERT_GE(hullHandle, 0);

    MockVal hull;
    hull["type"] = static_cast<int>(ObjectType::FIXED_OBJECT);
    hull["x"] = 0.0f; hull["y"] = 0.0f; hull["z"] = 0.0f;
    hull["shape"] = static_cast<int>(ObjectShape::CONVEX_HULL);
    hull["shapeHandle"] = hullHandle;
    world.createBody(1, hull);

    // Capsule (radius = 0.3, halfHeight = 0.4 -> bottom at y - 0.7).
    // Place center at y = 1.2 + 0.5 * speculativeMargin = 1.21 -> gap = 0.01 = 0.5 * margin.
    const float gap = 0.5f * world.speculativeMargin;
    MockVal cap;
    cap["x"] = 0.0f; cap["y"] = 0.5f + 0.7f + gap; cap["z"] = 0.0f;
    cap["shape"] = static_cast<int>(ObjectShape::CAPSULE);
    cap["radius"] = 0.3f; cap["halfHeight"] = 0.4f;
    world.createBody(2, cap);

    Fixture* fHull = world.getBody(1)->fixtures[0];
    Fixture* fCap = world.getBody(2)->fixtures[0];
    std::vector<ContactConstraint> contacts;
    bool overlapping = world.collisionSolver.solvePair(fHull, fCap, world.getTimeStep(), contacts);
    EXPECT_FALSE(overlapping);
    ASSERT_EQ(contacts.size(), 1u) << "Separated convex pair within speculativeMargin must emit speculative contact";
    ASSERT_GE(contacts[0].pointCount, 1);
    EXPECT_LT(contacts[0].points[0].depth, 0.0f);
    EXPECT_GE(contacts[0].points[0].depth, -world.speculativeMargin - 1e-4f);
    EXPECT_NEAR(contacts[0].points[0].depth, -gap, 2e-3f);
    EXPECT_NEAR(contacts[0].normal.magnitude(), 1.0f, 1e-4f);
    Vec3 dirAtoB = (contacts[0].b == world.getBody(2)) ? contacts[0].normal : -contacts[0].normal;
    EXPECT_GT(dirAtoB.y, 0.95f);

    // Move capsule outside speculativeMargin (gap = 2.0 * margin) -> must NOT emit a contact
    world.getBody(2)->setPosition({0.0f, 0.5f + 0.7f + 2.0f * world.speculativeMargin, 0.0f});
    contacts.clear();
    overlapping = world.collisionSolver.solvePair(fHull, fCap, world.getTimeStep(), contacts);
    EXPECT_FALSE(overlapping);
    EXPECT_TRUE(contacts.empty());
}

// Requirement 5: Exact analytical Cylinder-Plane contact (smooth horizontal roll + stable upright cap).
TEST(PhaseANarrowphaseTests, ExactAnalyticalCylinderPlaneRollAndUprightRest) {
    // 1. Horizontal cylinder rolling smoothly along +Z without octagonal bounce
    {
        World world;
        world.setGravity(0.0f, -9.81f, 0.0f);
        world.createBody(1, makePlane(0.0f, 0.0f, 1.0f, 0.0f, 0.0f, 0.6f, 0.5f));

        // Rotate cylinder 90 deg around Z so its symmetry axis (local +Y) aligns with world X
        Quat horiz = Quat::fromAxisAngle({0.0f, 0.0f, 1.0f}, 1.57079632679f);
        const float radius = 0.5f;
        MockVal cyl;
        cyl["x"] = 0.0f; cyl["y"] = radius; cyl["z"] = 0.0f;
        cyl["qx"] = horiz.x; cyl["qy"] = horiz.y; cyl["qz"] = horiz.z; cyl["qw"] = horiz.w;
        cyl["vz"] = 3.0f;
        cyl["wx"] = 3.0f / radius; // Pure rolling w = v / r around +X moves along +Z
        cyl["shape"] = static_cast<int>(ObjectShape::CYLINDER);
        cyl["radius"] = radius; cyl["halfHeight"] = 0.6f;
        cyl["restitution"] = 0.0f;
        cyl["sFriction"] = 0.6f; cyl["kFriction"] = 0.5f;
        cyl["canSleep"] = false;
        world.createBody(2, cyl);

        Body* b = world.getBody(2);
        float minY = 1e9f, maxY = -1e9f;
        for (int i = 0; i < 120; ++i) {
            world.step();
            float y = b->getY();
            minY = std::min(minY, y);
            maxY = std::max(maxY, y);
        }
        // Must roll well past one circumference (2*pi*0.5 = 3.14m) with nearly constant height y = radius
        EXPECT_GT(b->getZ(), 4.0f);
        EXPECT_LT(maxY - minY, 0.008f) << "Horizontal cylinder bounced like an octagon! minY=" << minY << " maxY=" << maxY;
        EXPECT_NEAR(minY, radius, 0.015f);
        EXPECT_NEAR(maxY, radius, 0.015f);
    }

    // 2. Upright cylinder resting stably on plane with balanced 4-point cap manifold
    {
        World world;
        world.setGravity(0.0f, -9.81f, 0.0f);
        world.createBody(1, makePlane(0.0f));

        MockVal cyl;
        cyl["x"] = 0.0f; cyl["y"] = 0.8f; cyl["z"] = 0.0f;
        cyl["shape"] = static_cast<int>(ObjectShape::CYLINDER);
        cyl["radius"] = 0.5f; cyl["halfHeight"] = 0.5f;
        cyl["restitution"] = 0.0f;
        cyl["canSleep"] = false;
        world.createBody(2, cyl);

        for (int i = 0; i < 120; ++i) world.step();
        Body* b = world.getBody(2);
        EXPECT_NEAR(b->getY(), 0.5f, 0.02f);
        Vec3 up = b->getOrientation().rotate({0.0f, 1.0f, 0.0f});
        EXPECT_GT(up.y, 0.995f);

        std::vector<ContactConstraint> contacts;
        bool hit = world.collisionSolver.solvePair(world.getBody(1)->fixtures[0], b->fixtures[0], world.getTimeStep(), contacts);
        ASSERT_TRUE(hit);
        ASSERT_EQ(contacts.size(), 1u);
        EXPECT_EQ(contacts[0].pointCount, 4);
    }
}

// Requirement 6: POINT narrowphase, indexless ConvexHull exact hull/raycast, and Fixture::testPoint fix.
TEST(PhaseANarrowphaseTests, PointNarrowphaseIndexlessHullRaycastAndTestPoint) {
    // 1. Dynamic POINT landing on PLANE and bouncing off BOX and SPHERE
    {
        World world;
        world.setGravity(0.0f, -9.81f, 0.0f);
        world.createBody(1, makePlane(0.0f, 0.0f, 1.0f, 0.0f, 0.0f));

        MockVal pt;
        pt["x"] = 0.0f; pt["y"] = 1.0f; pt["z"] = 0.0f;
        pt["shape"] = static_cast<int>(ObjectShape::POINT);
        pt["mass"] = 1.0f;
        pt["restitution"] = 0.0f;
        pt["canSleep"] = false;
        world.createBody(2, pt);

        for (int i = 0; i < 90; ++i) world.step();
        EXPECT_NEAR(world.getBody(2)->getY(), 0.0f, 0.03f);
    }

    {
        World world;
        world.setGravity(0.0f, 0.0f, 0.0f);

        // Static box at (0, 0, 0) with half-extents (1, 1, 1)
        MockVal box;
        box["type"] = static_cast<int>(ObjectType::FIXED_OBJECT);
        box["x"] = 0.0f; box["y"] = 0.0f; box["z"] = 0.0f;
        box["shape"] = static_cast<int>(ObjectShape::BOX);
        box["hx"] = 1.0f; box["hy"] = 1.0f; box["hz"] = 1.0f;
        box["restitution"] = 0.9f;
        world.createBody(1, box);

        // Dynamic POINT launched toward box from x = -2.0 at vx = +5.0
        MockVal ptBox;
        ptBox["x"] = -2.0f; ptBox["y"] = 0.0f; ptBox["z"] = 0.0f;
        ptBox["vx"] = 5.0f;
        ptBox["shape"] = static_cast<int>(ObjectShape::POINT);
        ptBox["mass"] = 1.0f;
        ptBox["restitution"] = 0.9f;
        ptBox["canSleep"] = false;
        world.createBody(2, ptBox);

        // Static sphere at (10, 0, 0) radius 1.0
        MockVal sph;
        sph["type"] = static_cast<int>(ObjectType::FIXED_OBJECT);
        sph["x"] = 10.0f; sph["y"] = 0.0f; sph["z"] = 0.0f;
        sph["shape"] = static_cast<int>(ObjectShape::SPHERE);
        sph["radius"] = 1.0f;
        sph["restitution"] = 0.9f;
        world.createBody(3, sph);

        // Dynamic POINT launched toward sphere from x = 8.0 at vx = +5.0
        MockVal ptSph;
        ptSph["x"] = 8.0f; ptSph["y"] = 0.0f; ptSph["z"] = 0.0f;
        ptSph["vx"] = 5.0f;
        ptSph["shape"] = static_cast<int>(ObjectShape::POINT);
        ptSph["mass"] = 1.0f;
        ptSph["restitution"] = 0.9f;
        ptSph["canSleep"] = false;
        world.createBody(4, ptSph);

        for (int i = 0; i < 40; ++i) world.step();
        EXPECT_LT(world.getBody(2)->getVelocity().x, -2.0f) << "POINT failed to bounce off BOX";
        EXPECT_LT(world.getBody(2)->getX(), -1.0f);
        EXPECT_LT(world.getBody(4)->getVelocity().x, -2.0f) << "POINT failed to bounce off SPHERE";
        EXPECT_LT(world.getBody(4)->getX(), 9.0f);
    }

    // 2. Indexless octahedron ConvexHull exact triangulation + raycast
    {
        World world;
        std::vector<float> octVerts = {
             1.0f, 0.0f, 0.0f,  -1.0f, 0.0f, 0.0f,
             0.0f, 1.0f, 0.0f,   0.0f,-1.0f, 0.0f,
             0.0f, 0.0f, 1.0f,   0.0f, 0.0f,-1.0f
        };
        int octHandle = world.createConvexHullShape(octVerts, {});
        ASSERT_GE(octHandle, 0);

        const auto* entry = world.shapePool.get(octHandle);
        ASSERT_NE(entry, nullptr);
        EXPECT_EQ(entry->hull.indices.size(), 24u) << "Indexless octahedron must auto-build 8 outward faces";

        MockVal hullBody;
        hullBody["type"] = static_cast<int>(ObjectType::FIXED_OBJECT);
        hullBody["x"] = 0.0f; hullBody["y"] = 0.0f; hullBody["z"] = 0.0f;
        hullBody["shape"] = static_cast<int>(ObjectShape::CONVEX_HULL);
        hullBody["shapeHandle"] = octHandle;
        world.createBody(1, hullBody);

        // Corner ray passes through AABB [-1,1]^3 at (0.85, 0.85, z) but misses octahedron (|x|+|y|+|z| <= 1)
        int cornerHits = world.raycast(0.85f, 0.85f, 2.0f, 0.85f, 0.85f, -2.0f, 0xFFFFFFFFu, 0, -1);
        EXPECT_EQ(cornerHits, 0) << "Corner ray hit AABB fallback instead of exact indexless octahedron hull";

        // Face ray from (1, 1, 1) to (0, 0, 0) hits face x+y+z=1 at (1/3, 1/3, 1/3) -> fraction t = 2/3
        int faceHits = world.raycast(1.0f, 1.0f, 1.0f, 0.0f, 0.0f, 0.0f, 0xFFFFFFFFu, 0, -1);
        ASSERT_EQ(faceHits, 1);
        ASSERT_GE(world.queryBuffers.rayHits.size(), 7u);
        const float expectedT = 2.0f / 3.0f;
        const float invSqrt3 = 1.0f / std::sqrt(3.0f);
        EXPECT_NEAR(world.queryBuffers.rayHits[0], expectedT, 1e-3f);
        EXPECT_NEAR(world.queryBuffers.rayHits[1], 1.0f / 3.0f, 1e-3f);
        EXPECT_NEAR(world.queryBuffers.rayHits[2], 1.0f / 3.0f, 1e-3f);
        EXPECT_NEAR(world.queryBuffers.rayHits[3], 1.0f / 3.0f, 1e-3f);
        EXPECT_NEAR(world.queryBuffers.rayHits[4], invSqrt3, 1e-3f);
        EXPECT_NEAR(world.queryBuffers.rayHits[5], invSqrt3, 1e-3f);
        EXPECT_NEAR(world.queryBuffers.rayHits[6], invSqrt3, 1e-3f);
    }

    // 3. Fixture::testPoint on TRIANGLE_MESH and HEIGHTFIELD
    {
        World world;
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
        meshBody["shape"] = static_cast<int>(ObjectShape::TRIANGLE_MESH);
        meshBody["shapeHandle"] = meshHandle;
        world.createBody(1, meshBody);
        Fixture* fMesh = world.getBody(1)->fixtures[0];
        // Point (1.5, 1.5, 1.5) is inside the mesh AABB [-2..2, 0..2, -2..2] but in empty space
        EXPECT_FALSE(fMesh->testPoint(1.5f, 1.5f, 1.5f));

        // Sloped 2x2 heightfield at (10, 0, 0) with heights [0, 0, 0, 4]
        int hfHandle = world.createHeightfieldShape(2, 2, 2.0f, 2.0f, {0.0f, 0.0f, 0.0f, 4.0f});
        ASSERT_GE(hfHandle, 0);
        MockVal hfBody;
        hfBody["type"] = static_cast<int>(ObjectType::FIXED_OBJECT);
        hfBody["x"] = 10.0f; hfBody["y"] = 0.0f; hfBody["z"] = 0.0f;
        hfBody["shape"] = static_cast<int>(ObjectShape::HEIGHTFIELD);
        hfBody["shapeHandle"] = hfHandle;
        world.createBody(2, hfBody);
        Fixture* fHf = world.getBody(2)->fixtures[0];
        // Local (-0.5, 3.0, -0.5) is inside AABB y in [0, 4], well ABOVE surface y = 0 -> must be false
        EXPECT_FALSE(fHf->testPoint(9.5f, 3.0f, -0.5f));
        // Local (0.5, 0.5, 0.5) is inside AABB and BELOW sloped surface y = 2.0 -> must be true
        EXPECT_TRUE(fHf->testPoint(10.5f, 0.5f, 0.5f));
    }
}

TEST(PhaseANarrowphaseTests, InternalSeamNoSidewaysNormalPointAllShapesAndCoplanarHull) {
    // 1. Direct solvePair on sphere straddling an internal coplanar seam at x = 0:
    //    must ONLY emit vertical floor normal(s), never a horizontal seam-snagging normal.
    {
        World world;
        std::vector<float> verts = {
            -2.0f, 0.0f, -2.0f,  0.0f, 0.0f, -2.0f,  2.0f, 0.0f, -2.0f,
            -2.0f, 0.0f,  2.0f,  0.0f, 0.0f,  2.0f,  2.0f, 0.0f,  2.0f
        };
        std::vector<int> idx = {
            0, 3, 1,  1, 3, 4, // left strip (x in [-2, 0])
            1, 4, 2,  2, 4, 5  // right strip (x in [0, 2])
        };
        int meshHandle = world.createTriangleMeshShape(verts, idx);
        MockVal floor;
        floor["type"] = static_cast<int>(ObjectType::FIXED_OBJECT);
        floor["shape"] = static_cast<int>(ObjectShape::TRIANGLE_MESH);
        floor["shapeHandle"] = meshHandle;
        world.createBody(1, floor);

        // Sphere center at x = -0.15, y = 0.48 (r = 0.5): leading edge crosses x = 0 seam by 0.35 while y pen = 0.02
        MockVal sph;
        sph["x"] = -0.15f; sph["y"] = 0.48f; sph["z"] = 0.0f;
        sph["shape"] = static_cast<int>(ObjectShape::SPHERE);
        sph["radius"] = 0.5f;
        world.createBody(2, sph);

        std::vector<ContactConstraint> contacts;
        bool hit = world.collisionSolver.solvePair(
            world.getBody(1)->fixtures[0], world.getBody(2)->fixtures[0], world.getTimeStep(), contacts);
        ASSERT_TRUE(hit);
        ASSERT_EQ(contacts.size(), 1u) << "Coplanar triangles across flat seam must cluster into 1 floor manifold";
        Vec3 pushOnSph = (contacts[0].b == world.getBody(2)) ? contacts[0].normal : -contacts[0].normal;
        EXPECT_GT(pushOnSph.y, 0.99f);
        EXPECT_LT(std::fabs(pushOnSph.x), 0.05f);
    }

    // 2. POINT narrowphase against CAPSULE, CYLINDER, and CONVEX_HULL (penetrating & speculative)
    {
        World world;
        world.speculativeMargin = 0.02f;

        MockVal cap;
        cap["type"] = static_cast<int>(ObjectType::FIXED_OBJECT);
        cap["x"] = 0.0f; cap["y"] = 0.0f; cap["z"] = 0.0f;
        cap["shape"] = static_cast<int>(ObjectShape::CAPSULE);
        cap["radius"] = 0.5f; cap["halfHeight"] = 0.5f;
        world.createBody(1, cap);

        MockVal cyl;
        cyl["type"] = static_cast<int>(ObjectType::FIXED_OBJECT);
        cyl["x"] = 5.0f; cyl["y"] = 0.0f; cyl["z"] = 0.0f;
        cyl["shape"] = static_cast<int>(ObjectShape::CYLINDER);
        cyl["radius"] = 0.5f; cyl["halfHeight"] = 0.5f;
        world.createBody(2, cyl);

        std::vector<float> octVerts = {
            1,0,0, -1,0,0, 0,1,0, 0,-1,0, 0,0,1, 0,0,-1
        };
        int octH = world.createConvexHullShape(octVerts, {});
        MockVal hull;
        hull["type"] = static_cast<int>(ObjectType::FIXED_OBJECT);
        hull["x"] = 10.0f; hull["y"] = 0.0f; hull["z"] = 0.0f;
        hull["shape"] = static_cast<int>(ObjectShape::CONVEX_HULL);
        hull["shapeHandle"] = octH;
        world.createBody(3, hull);

        MockVal pt;
        pt["x"] = 0.4f; pt["y"] = 0.0f; pt["z"] = 0.0f;
        pt["shape"] = static_cast<int>(ObjectShape::POINT);
        pt["mass"] = 1.0f;
        world.createBody(4, pt);

        std::vector<ContactConstraint> contacts;
        EXPECT_TRUE(world.collisionSolver.solvePair(world.getBody(1)->fixtures[0], world.getBody(4)->fixtures[0], world.getTimeStep(), contacts));
        ASSERT_EQ(contacts.size(), 1u);
        EXPECT_NEAR(contacts[0].points[0].depth, 0.1f, 1e-3f);

        // Cylinder penetrating from top
        world.getBody(4)->setPosition({5.0f, 0.45f, 0.0f});
        contacts.clear();
        EXPECT_TRUE(world.collisionSolver.solvePair(world.getBody(2)->fixtures[0], world.getBody(4)->fixtures[0], world.getTimeStep(), contacts));
        ASSERT_EQ(contacts.size(), 1u);
        EXPECT_NEAR(contacts[0].points[0].depth, 0.05f, 1e-3f);

        // ConvexHull penetrating inside octahedron near +X/+Y/+Z face
        world.getBody(4)->setPosition({10.3f, 0.3f, 0.3f});
        contacts.clear();
        EXPECT_TRUE(world.collisionSolver.solvePair(world.getBody(3)->fixtures[0], world.getBody(4)->fixtures[0], world.getTimeStep(), contacts));
        ASSERT_EQ(contacts.size(), 1u);
        EXPECT_GT(contacts[0].points[0].depth, 0.0f);
    }

    // 3. Indexless ConvexHull with interior & coplanar vertices builds valid closed outward hull
    {
        World world;
        std::vector<float> noisyCubeVerts = {
            -1,-1,-1,  1,-1,-1,  1, 1,-1, -1, 1,-1,
            -1,-1, 1,  1,-1, 1,  1, 1, 1, -1, 1, 1,
             0, 0, 0,  // interior point
             0, 1, 0   // coplanar point on top face
        };
        int h = world.createConvexHullShape(noisyCubeVerts, {});
        ASSERT_GE(h, 0);
        const auto* entry = world.shapePool.get(h);
        ASSERT_NE(entry, nullptr);
        EXPECT_GE(entry->hull.indices.size(), 36u);

        MockVal b;
        b["type"] = static_cast<int>(ObjectType::FIXED_OBJECT);
        b["shape"] = static_cast<int>(ObjectShape::CONVEX_HULL);
        b["shapeHandle"] = h;
        world.createBody(1, b);
        Fixture* f = world.getBody(1)->fixtures[0];
        EXPECT_TRUE(f->testPoint(0.0f, 0.0f, 0.0f));
        EXPECT_TRUE(f->testPoint(0.9f, 0.9f, 0.9f));
        EXPECT_FALSE(f->testPoint(1.1f, 0.0f, 0.0f));
    }
}

