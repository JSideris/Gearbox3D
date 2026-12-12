#include <gtest/gtest.h>
#include <cmath>
#include <vector>
#include "world.h"
#include "body.h"
#include "fixture.h"

namespace {

constexpr double PI_D = 3.14159265358979323846;
constexpr float PI_F = 3.14159265358979323846f;

// Independent high-resolution reference integrator for cylinder/capsule submersion
// using 4000 axial midpoint slices with exact analytical circular-segment cross sections.
void referenceCapsuleOrCylinderSubmersion(bool isCapsule, float r, float hh,
                                          const Vec3& pos, const Quat& rot,
                                          const WaterPlane3D& water,
                                          double& outVol, Vec3& outCenter) {
    const double rd = r;
    const double hhd = hh;
    const double totalHalf = hhd + (isCapsule ? rd : 0.0);
    const int N = 4000;
    const double dy = (2.0 * totalHalf) / static_cast<double>(N);

    Vec3 axisY = rot.rotate({0.0f, 1.0f, 0.0f});
    Vec3 n = water.normal;
    double cosTheta = static_cast<double>(axisY.x) * n.x +
                      static_cast<double>(axisY.y) * n.y +
                      static_cast<double>(axisY.z) * n.z;
    double nx = n.x - cosTheta * axisY.x;
    double ny = n.y - cosTheta * axisY.y;
    double nz = n.z - cosTheta * axisY.z;
    double sinTheta = std::sqrt(nx * nx + ny * ny + nz * nz);
    double npx = 0.0, npy = 0.0, npz = 0.0;
    if (sinTheta > 1e-12) {
        npx = nx / sinTheta;
        npy = ny / sinTheta;
        npz = nz / sinTheta;
    }

    double c0 = (static_cast<double>(pos.x) - water.surfacePoint.x) * n.x +
                (static_cast<double>(pos.y) - water.surfacePoint.y) * n.y +
                (static_cast<double>(pos.z) - water.surfacePoint.z) * n.z;

    double vol = 0.0;
    double mx = 0.0, my = 0.0, mz = 0.0;

    for (int i = 0; i < N; ++i) {
        double y = -totalHalf + (static_cast<double>(i) + 0.5) * dy;
        double sliceR = rd;
        if (isCapsule && std::fabs(y) > hhd) {
            double dCap = std::fabs(y) - hhd;
            sliceR = std::sqrt(std::max(0.0, rd * rd - dCap * dCap));
        }
        if (sliceR <= 0.0) continue;

        double d = c0 + cosTheta * y;
        double area = 0.0;
        double mPerp = 0.0; // first moment along +n_perp

        if (sinTheta <= 1e-12) {
            if (d <= 0.0) area = PI_D * sliceR * sliceR;
        } else {
            double u = d / sinTheta;
            if (u <= -sliceR) {
                area = PI_D * sliceR * sliceR;
            } else if (u < sliceR) {
                double root = std::sqrt(std::max(0.0, sliceR * sliceR - u * u));
                area = sliceR * sliceR * std::acos(std::clamp(u / sliceR, -1.0, 1.0)) - u * root;
                mPerp = -(2.0 / 3.0) * root * root * root;
            }
        }

        if (area > 0.0) {
            double dv = area * dy;
            double scx = pos.x + axisY.x * y;
            double scy = pos.y + axisY.y * y;
            double scz = pos.z + axisY.z * y;
            vol += dv;
            mx += scx * dv + npx * (mPerp * dy);
            my += scy * dv + npy * (mPerp * dy);
            mz += scz * dv + npz * (mPerp * dy);
        }
    }

    outVol = vol;
    if (vol > 1e-12) {
        outCenter = {static_cast<float>(mx / vol), static_cast<float>(my / vol), static_cast<float>(mz / vol)};
    } else {
        outCenter = {0.0f, 0.0f, 0.0f};
    }
}

} // namespace

TEST(PhaseDFluidsFidelityTests, CylinderExactHorizontalVerticalAndTiltedSubmersion) {
    World world;
    ASSERT_TRUE(world.setWater(0.0f, 0.0f, 0.0f, 0.0f, 1.0f, 0.0f, 1000.0f, false));

    const float r = 1.0f;
    const float hh = 2.0f;
    const float fullVol = PI_F * r * r * (2.0f * hh);
    const Quat horiz = Quat::fromAxisAngle({0.0f, 0.0f, 1.0f}, 0.5f * PI_F);

    // 1. Horizontal cylinder half-submerged at y = 0
    {
        MockVal cyl;
        cyl["x"] = 0.0f; cyl["y"] = 0.0f; cyl["z"] = 0.0f;
        cyl["qx"] = horiz.x; cyl["qy"] = horiz.y; cyl["qz"] = horiz.z; cyl["qw"] = horiz.w;
        cyl["shape"] = static_cast<int>(ObjectShape::CYLINDER);
        cyl["radius"] = r; cyl["halfHeight"] = hh;
        cyl["density"] = 500.0f;
        world.createBody(1, cyl);

        Submersion3D sub = world.getSubmersion(1);
        EXPECT_NEAR(sub.fraction, 0.5f, 1e-3f);
        EXPECT_NEAR(sub.volume, 0.5f * fullVol, 1e-3f);
        EXPECT_NEAR(sub.center.x, 0.0f, 1e-3f);
        EXPECT_NEAR(sub.center.y, -4.0f * r / (3.0f * PI_F), 1e-3f);
        EXPECT_NEAR(sub.center.z, 0.0f, 1e-3f);
    }

    // 2. Horizontal cylinder partially submerged at y = +0.5 (chord distance u = +0.5)
    {
        MockVal cyl;
        cyl["x"] = 0.0f; cyl["y"] = 0.5f; cyl["z"] = 0.0f;
        cyl["qx"] = horiz.x; cyl["qy"] = horiz.y; cyl["qz"] = horiz.z; cyl["qw"] = horiz.w;
        cyl["shape"] = static_cast<int>(ObjectShape::CYLINDER);
        cyl["radius"] = r; cyl["halfHeight"] = hh;
        cyl["density"] = 500.0f;
        world.createBody(2, cyl);

        const double u = 0.5;
        const double segArea = std::acos(u) - u * std::sqrt(1.0 - u * u);
        const double expectedVol = (2.0 * hh) * segArea;
        const double expectedCbY = 0.5 - (2.0 / 3.0) * std::pow(1.0 - u * u, 1.5) / segArea;

        Submersion3D sub = world.getSubmersion(2);
        EXPECT_NEAR(sub.volume, static_cast<float>(expectedVol), 1e-3f);
        EXPECT_NEAR(sub.fraction, static_cast<float>(expectedVol / fullVol), 1e-3f);
        EXPECT_NEAR(sub.center.y, static_cast<float>(expectedCbY), 1e-3f);
    }

    // 3. Vertical (upright) cylinder at y = +0.5 -> submerged from y = -1.5 to 0 (height = 1.5)
    {
        MockVal cyl;
        cyl["x"] = 2.0f; cyl["y"] = 0.5f; cyl["z"] = -1.0f;
        cyl["shape"] = static_cast<int>(ObjectShape::CYLINDER);
        cyl["radius"] = r; cyl["halfHeight"] = hh;
        cyl["density"] = 500.0f;
        world.createBody(3, cyl);

        Submersion3D sub = world.getSubmersion(3);
        EXPECT_NEAR(sub.volume, PI_F * r * r * 1.5f, 1e-3f);
        EXPECT_NEAR(sub.fraction, 1.5f / (2.0f * hh), 1e-4f);
        EXPECT_NEAR(sub.center.x, 2.0f, 1e-4f);
        EXPECT_NEAR(sub.center.y, -0.75f, 1e-4f);
        EXPECT_NEAR(sub.center.z, -1.0f, 1e-4f);
    }

    // 4. 45-degree tilted cylinder at y = 0.0 and y = +0.6
    {
        const Quat tilt45 = Quat::fromAxisAngle({0.0f, 0.0f, 1.0f}, 0.25f * PI_F);
        MockVal cyl;
        cyl["x"] = 0.0f; cyl["y"] = 0.0f; cyl["z"] = 0.0f;
        cyl["qx"] = tilt45.x; cyl["qy"] = tilt45.y; cyl["qz"] = tilt45.z; cyl["qw"] = tilt45.w;
        cyl["shape"] = static_cast<int>(ObjectShape::CYLINDER);
        cyl["radius"] = r; cyl["halfHeight"] = hh;
        cyl["density"] = 500.0f;
        world.createBody(4, cyl);

        double refVol0 = 0.0;
        Vec3 refCenter0{};
        referenceCapsuleOrCylinderSubmersion(false, r, hh, {0.0f, 0.0f, 0.0f}, tilt45, world.water, refVol0, refCenter0);
        Submersion3D sub0 = world.getSubmersion(4);
        EXPECT_NEAR(sub0.fraction, 0.5f, 1e-3f);
        EXPECT_NEAR(sub0.volume, static_cast<float>(refVol0), 1e-3f);
        EXPECT_NEAR(sub0.center.x, refCenter0.x, 1e-3f);
        EXPECT_NEAR(sub0.center.y, refCenter0.y, 1e-3f);
        EXPECT_NEAR(sub0.center.z, refCenter0.z, 1e-3f);

        world.getBody(4)->setPosition({0.0f, 0.6f, 0.0f});
        double refVol1 = 0.0;
        Vec3 refCenter1{};
        referenceCapsuleOrCylinderSubmersion(false, r, hh, {0.0f, 0.6f, 0.0f}, tilt45, world.water, refVol1, refCenter1);
        Submersion3D sub1 = world.getSubmersion(4);
        EXPECT_NEAR(sub1.volume, static_cast<float>(refVol1), 1e-3f);
        EXPECT_NEAR(sub1.center.x, refCenter1.x, 1e-3f);
        EXPECT_NEAR(sub1.center.y, refCenter1.y, 1e-3f);
        EXPECT_NEAR(sub1.center.z, refCenter1.z, 1e-3f);
    }
}

TEST(PhaseDFluidsFidelityTests, CapsuleExactHorizontalVerticalTiltedAndSphereLimit) {
    World world;
    ASSERT_TRUE(world.setWater(0.0f, 0.0f, 0.0f, 0.0f, 1.0f, 0.0f, 1000.0f, false));

    const float r = 0.5f;
    const float hh = 1.0f;
    const double cylVol = PI_D * r * r * (2.0 * hh);
    const double sphVol = (4.0 / 3.0) * PI_D * r * r * r;
    const double fullVol = cylVol + sphVol;
    const Quat horiz = Quat::fromAxisAngle({0.0f, 0.0f, 1.0f}, 0.5f * PI_F);

    // 1. Horizontal capsule half-submerged at y = 0
    {
        MockVal cap;
        cap["x"] = 0.0f; cap["y"] = 0.0f; cap["z"] = 0.0f;
        cap["qx"] = horiz.x; cap["qy"] = horiz.y; cap["qz"] = horiz.z; cap["qw"] = horiz.w;
        cap["shape"] = static_cast<int>(ObjectShape::CAPSULE);
        cap["radius"] = r; cap["halfHeight"] = hh;
        cap["density"] = 500.0f;
        world.createBody(1, cap);

        const double vHalf = 0.5 * fullVol;
        const double mCyl = -(2.0 / 3.0) * r * r * r * (2.0 * hh);
        const double mSph = (0.5 * sphVol) * (-0.375 * r);
        const double expectedCbY = (mCyl + mSph) / vHalf;

        Submersion3D sub = world.getSubmersion(1);
        EXPECT_NEAR(sub.fraction, 0.5f, 1e-3f);
        EXPECT_NEAR(sub.volume, static_cast<float>(vHalf), 1e-3f);
        EXPECT_NEAR(sub.center.y, static_cast<float>(expectedCbY), 1e-3f);
    }

    // 2. Horizontal capsule partially submerged at y = +0.25 (exact cylinder segment + spherical cap)
    {
        world.getBody(1)->setPosition({0.0f, 0.25f, 0.0f});
        const double u = 0.25;
        const double root = std::sqrt(r * r - u * u);
        const double segArea = r * r * std::acos(u / r) - u * root;
        const double vBarrel = (2.0 * hh) * segArea;
        const double mBarrelY = vBarrel * 0.25 - (2.0 * hh) * (2.0 / 3.0) * root * root * root;

        const double hCap = r - u;
        const double vSph = (PI_D * hCap * hCap / 3.0) * (3.0 * r - hCap);
        const double zcSph = (3.0 * (2.0 * r - hCap) * (2.0 * r - hCap)) / (4.0 * (3.0 * r - hCap));
        const double mSphY = vSph * (0.25 - zcSph);

        const double expectedVol = vBarrel + vSph;
        const double expectedCbY = (mBarrelY + mSphY) / expectedVol;

        Submersion3D sub = world.getSubmersion(1);
        EXPECT_NEAR(sub.volume, static_cast<float>(expectedVol), 1e-3f);
        EXPECT_NEAR(sub.center.y, static_cast<float>(expectedCbY), 1e-3f);
    }

    // 3. Vertical capsule with only bottom hemispherical cap submerged (y = +1.1 -> cap center at +0.1, h = 0.4)
    {
        MockVal cap;
        cap["x"] = 0.0f; cap["y"] = 1.1f; cap["z"] = 0.0f;
        cap["shape"] = static_cast<int>(ObjectShape::CAPSULE);
        cap["radius"] = r; cap["halfHeight"] = hh;
        cap["density"] = 500.0f;
        world.createBody(2, cap);

        const double hCap = 0.4;
        const double expectedVol = (PI_D * hCap * hCap / 3.0) * (3.0 * r - hCap);
        const double zc = (3.0 * (2.0 * r - hCap) * (2.0 * r - hCap)) / (4.0 * (3.0 * r - hCap));
        const double expectedCbY = 0.1 - zc;

        Submersion3D sub = world.getSubmersion(2);
        EXPECT_NEAR(sub.volume, static_cast<float>(expectedVol), 1e-4f);
        EXPECT_NEAR(sub.center.y, static_cast<float>(expectedCbY), 1e-4f);
    }

    // 4. 45-degree tilted capsule at y = 0.0 (half-submerged) and y = +0.4 (partially submerged)
    {
        const Quat tilt45 = Quat::fromAxisAngle({0.0f, 0.0f, 1.0f}, 0.25f * PI_F);
        MockVal cap;
        cap["x"] = 0.0f; cap["y"] = 0.0f; cap["z"] = 0.0f;
        cap["qx"] = tilt45.x; cap["qy"] = tilt45.y; cap["qz"] = tilt45.z; cap["qw"] = tilt45.w;
        cap["shape"] = static_cast<int>(ObjectShape::CAPSULE);
        cap["radius"] = r; cap["halfHeight"] = hh;
        cap["density"] = 500.0f;
        world.createBody(3, cap);

        double refVol0 = 0.0;
        Vec3 refCenter0{};
        referenceCapsuleOrCylinderSubmersion(true, r, hh, {0.0f, 0.0f, 0.0f}, tilt45, world.water, refVol0, refCenter0);
        Submersion3D sub0 = world.getSubmersion(3);
        EXPECT_NEAR(sub0.fraction, 0.5f, 1e-3f);
        EXPECT_NEAR(sub0.volume, static_cast<float>(refVol0), 1e-3f);
        EXPECT_NEAR(sub0.center.x, refCenter0.x, 1e-3f);
        EXPECT_NEAR(sub0.center.y, refCenter0.y, 1e-3f);
        EXPECT_NEAR(sub0.center.z, refCenter0.z, 1e-3f);

        world.getBody(3)->setPosition({0.0f, 0.4f, 0.0f});
        double refVol1 = 0.0;
        Vec3 refCenter1{};
        referenceCapsuleOrCylinderSubmersion(true, r, hh, {0.0f, 0.4f, 0.0f}, tilt45, world.water, refVol1, refCenter1);
        Submersion3D sub1 = world.getSubmersion(3);
        EXPECT_NEAR(sub1.volume, static_cast<float>(refVol1), 1e-3f);
        EXPECT_NEAR(sub1.center.x, refCenter1.x, 1e-3f);
        EXPECT_NEAR(sub1.center.y, refCenter1.y, 1e-3f);
        EXPECT_NEAR(sub1.center.z, refCenter1.z, 1e-3f);
    }

    // 5. Degenerate capsule (halfHeight = 0) tilted arbitrarily must match analytical sphere submersion
    {
        const Quat tilt = Quat::fromAxisAngle({0.6f, 0.2f, 0.7746f}, 0.65f);
        MockVal cap;
        cap["x"] = 0.0f; cap["y"] = 0.3f; cap["z"] = 0.0f;
        cap["qx"] = tilt.x; cap["qy"] = tilt.y; cap["qz"] = tilt.z; cap["qw"] = tilt.w;
        cap["shape"] = static_cast<int>(ObjectShape::CAPSULE);
        cap["radius"] = 1.0f; cap["halfHeight"] = 0.0f;
        cap["density"] = 500.0f;
        world.createBody(4, cap);

        MockVal sph;
        sph["x"] = 0.0f; sph["y"] = 0.3f; sph["z"] = 0.0f;
        sph["shape"] = static_cast<int>(ObjectShape::SPHERE);
        sph["radius"] = 1.0f;
        sph["density"] = 500.0f;
        world.createBody(5, sph);

        Submersion3D subCap = world.getSubmersion(4);
        Submersion3D subSph = world.getSubmersion(5);
        EXPECT_NEAR(subCap.volume, subSph.volume, 1e-4f);
        EXPECT_NEAR(subCap.fraction, subSph.fraction, 1e-4f);
        EXPECT_NEAR(subCap.center.x, subSph.center.x, 1e-4f);
        EXPECT_NEAR(subCap.center.y, subSph.center.y, 1e-4f);
        EXPECT_NEAR(subCap.center.z, subSph.center.z, 1e-4f);
    }
}

TEST(PhaseDFluidsFidelityTests, IndexlessConvexHullCapClippingFarOriginAndRightingTorque) {
    // 1. Indexless octahedron half-submerged, partially submerged, and far from origin
    {
        World world;
        ASSERT_TRUE(world.setWater(0.0f, 0.0f, 0.0f, 0.0f, 1.0f, 0.0f, 1000.0f, false));

        std::vector<float> octVerts = {
             1.0f,  0.0f,  0.0f,
            -1.0f,  0.0f,  0.0f,
             0.0f,  1.0f,  0.0f,
             0.0f, -1.0f,  0.0f,
             0.0f,  0.0f,  1.0f,
             0.0f,  0.0f, -1.0f
        };
        int octHandle = world.createConvexHullShape(octVerts, {});
        ASSERT_GE(octHandle, 0);

        MockVal hull;
        hull["x"] = 0.0f; hull["y"] = 0.0f; hull["z"] = 0.0f;
        hull["shape"] = static_cast<int>(ObjectShape::CONVEX_HULL);
        hull["shapeHandle"] = octHandle;
        hull["density"] = 500.0f;
        world.createBody(1, hull);

        // Half-submerged octahedron: total vol = 4/3, submerged vol = 2/3, cb.y = -0.25
        Submersion3D subHalf = world.getSubmersion(1);
        EXPECT_NEAR(subHalf.fraction, 0.5f, 1e-4f);
        EXPECT_NEAR(subHalf.volume, 2.0f / 3.0f, 1e-4f);
        EXPECT_NEAR(subHalf.center.x, 0.0f, 1e-4f);
        EXPECT_NEAR(subHalf.center.y, -0.25f, 1e-4f);
        EXPECT_NEAR(subHalf.center.z, 0.0f, 1e-4f);

        // Partially submerged at y = +0.5 -> lower pyramid height 0.5, vol = 1/12, cb.y = -0.125
        world.getBody(1)->setPosition({0.0f, 0.5f, 0.0f});
        Submersion3D subPart = world.getSubmersion(1);
        EXPECT_NEAR(subPart.volume, 1.0f / 12.0f, 1e-4f);
        EXPECT_NEAR(subPart.fraction, 1.0f / 16.0f, 1e-4f);
        EXPECT_NEAR(subPart.center.y, -0.125f, 1e-4f);

        // Far-from-origin precision test (coordinates ~ 50000) with non-trivial water cap
        const float farCoord = 50000.0f;
        ASSERT_TRUE(world.setWater(farCoord, farCoord, farCoord, 0.0f, 1.0f, 0.0f, 1000.0f, false));
        world.getBody(1)->setPosition({farCoord, farCoord + 0.5f, farCoord});
        Submersion3D subFar = world.getSubmersion(1);
        EXPECT_NEAR(subFar.volume, 1.0f / 12.0f, 1e-3f);
        EXPECT_NEAR(subFar.center.x - farCoord, 0.0f, 1e-3f);
        EXPECT_NEAR(subFar.center.y - farCoord, -0.125f, 1e-3f);
        EXPECT_NEAR(subFar.center.z - farCoord, 0.0f, 1e-3f);

        // Inward-wound indexed octahedron must still yield exact positive volume & centroid
        ASSERT_TRUE(world.setWater(0.0f, 0.0f, 0.0f, 0.0f, 1.0f, 0.0f, 1000.0f, false));
        std::vector<int> inwardIdx = {
            // Reversed winding of all 8 faces of octahedron
            0, 4, 2,  4, 1, 2,  1, 5, 2,  5, 0, 2,
            0, 3, 4,  4, 3, 1,  1, 3, 5,  5, 3, 0
        };
        int inwardHandle = world.createConvexHullShape(octVerts, inwardIdx);
        ASSERT_GE(inwardHandle, 0);
        MockVal inHull;
        inHull["x"] = 0.0f; inHull["y"] = 0.5f; inHull["z"] = 0.0f;
        inHull["shape"] = static_cast<int>(ObjectShape::CONVEX_HULL);
        inHull["shapeHandle"] = inwardHandle;
        inHull["density"] = 500.0f;
        world.createBody(2, inHull);

        Submersion3D subIn = world.getSubmersion(2);
        EXPECT_NEAR(subIn.volume, 1.0f / 12.0f, 1e-4f);
        EXPECT_NEAR(subIn.center.y, -0.125f, 1e-4f);
    }

    // 2. Floating compound hull + ballast keel tilted by 30 degrees experiences righting torque and stabilizes upright
    {
        World world;
        world.setGravity(0.0f, -9.81f, 0.0f);
        world.setTimeStep(1.0f / 60.0f);
        ASSERT_TRUE(world.setWater(0.0f, 0.0f, 0.0f, 0.0f, 1.0f, 0.0f, 1000.0f, true));

        const float tiltRad = 30.0f * PI_F / 180.0f;
        const Quat tiltQ = Quat::fromAxisAngle({0.0f, 0.0f, 1.0f}, tiltRad);

        // Upper buoyant hull box (1x1x1 at localY = +0.5, density = 150 -> mass = 150)
        MockVal boat;
        boat["x"] = 0.0f; boat["y"] = -0.2f; boat["z"] = 0.0f;
        boat["qx"] = tiltQ.x; boat["qy"] = tiltQ.y; boat["qz"] = tiltQ.z; boat["qw"] = tiltQ.w;
        boat["shape"] = static_cast<int>(ObjectShape::BOX);
        boat["width"] = 1.0f; boat["height"] = 1.0f; boat["depth"] = 1.0f;
        boat["localY"] = 0.5f;
        boat["density"] = 150.0f;
        boat["canSleep"] = false;
        world.createBody(1, boat);

        // Dense ballast keel box (0.5x0.5x0.5 at localY = -0.5, density = 1200 -> mass = 150, COM stays at localY = 0)
        MockVal keel;
        keel["shape"] = static_cast<int>(ObjectShape::BOX);
        keel["width"] = 0.5f; keel["height"] = 0.5f; keel["depth"] = 0.5f;
        keel["localY"] = -0.5f;
        keel["density"] = 1200.0f;
        world.createFixture(1, 200, keel, true);

        ASSERT_TRUE(world.setBuoyancy(1, 3.0f, 3.0f));

        // First step must immediately apply negative-Z righting torque opposing the +30° Z tilt
        world.step();
        Body* b = world.getBody(1);
        EXPECT_LT(b->getAngularVelocity().z, -0.01f);

        // After settling, boat should float upright (local +Y aligned with world +Y)
        for (int i = 0; i < 360; ++i) world.step();

        Vec3 localUp = b->getOrientation().rotate({0.0f, 1.0f, 0.0f});
        EXPECT_GT(localUp.y, 0.99f);
        EXPECT_LT(b->getAngularVelocity().magnitude(), 0.1f);
        EXPECT_GT(world.getSubmersion(1).fraction, 0.1f);
        EXPECT_LT(world.getSubmersion(1).fraction, 0.9f);
    }
}

TEST(PhaseDFluidsFidelityTests, InertiaAwareHydrodynamicAngularDrag) {
    World world;
    world.setGravity(0.0f, 0.0f, 0.0f);
    const float dt = 1.0f / 60.0f;
    world.setTimeStep(dt);
    ASSERT_TRUE(world.setWater(0.0f, 0.0f, 0.0f, 0.0f, 1.0f, 0.0f, 1000.0f, false));

    // Two fully submerged spheres with identical mass (10 kg) and angularDrag (4.0),
    // but 10x different radii (0.2 m vs 2.0 m -> 100x different inertia!)
    MockVal sSmall;
    sSmall["x"] = -10.0f; sSmall["y"] = -10.0f; sSmall["z"] = 0.0f;
    sSmall["shape"] = static_cast<int>(ObjectShape::SPHERE);
    sSmall["radius"] = 0.2f;
    sSmall["density"] = 1.0f;
    sSmall["canSleep"] = false;
    world.createBody(1, sSmall);
    world.getBody(1)->setMass(10.0f);
    world.getBody(1)->setAngularVelocity({0.0f, 5.0f, 0.0f});
    ASSERT_TRUE(world.setBuoyancy(1, 0.0f, 4.0f));

    MockVal sLarge;
    sLarge["x"] = 10.0f; sLarge["y"] = -10.0f; sLarge["z"] = 0.0f;
    sLarge["shape"] = static_cast<int>(ObjectShape::SPHERE);
    sLarge["radius"] = 2.0f;
    sLarge["density"] = 1.0f;
    sLarge["canSleep"] = false;
    world.createBody(2, sLarge);
    world.getBody(2)->setMass(10.0f);
    world.getBody(2)->setAngularVelocity({0.0f, 5.0f, 0.0f});
    ASSERT_TRUE(world.setBuoyancy(2, 0.0f, 4.0f));

    // Anisotropic tilted box to verify full world inertia tensor R * I_local * R^T
    Quat boxQ = (Quat::fromAxisAngle({0.0f, 0.0f, 1.0f}, 0.6f) *
                 Quat::fromAxisAngle({1.0f, 0.0f, 0.0f}, 0.4f)).normalized();
    MockVal box;
    box["x"] = 0.0f; box["y"] = -10.0f; box["z"] = 0.0f;
    box["qx"] = boxQ.x; box["qy"] = boxQ.y; box["qz"] = boxQ.z; box["qw"] = boxQ.w;
    box["shape"] = static_cast<int>(ObjectShape::BOX);
    box["width"] = 4.0f; box["height"] = 0.4f; box["depth"] = 0.4f;
    box["density"] = 1000.0f;
    box["canSleep"] = false;
    world.createBody(3, box);
    const Vec3 initWBox{3.0f, 4.0f, 5.0f};
    world.getBody(3)->setAngularVelocity(initWBox);
    ASSERT_TRUE(world.setBuoyancy(3, 0.0f, 4.0f));

    const float expectedFactor = std::pow(1.0f - 4.0f * dt, 30.0f);
    for (int step = 0; step < 30; ++step) {
        world.step();
        EXPECT_GT(world.getBody(1)->getAngularVelocity().y, 0.0f);
        EXPECT_GT(world.getBody(2)->getAngularVelocity().y, 0.0f);
    }

    float wySmall = world.getBody(1)->getAngularVelocity().y;
    float wyLarge = world.getBody(2)->getAngularVelocity().y;
    EXPECT_NEAR(wySmall, wyLarge, 0.02f * wyLarge);
    EXPECT_NEAR(wySmall, 5.0f * expectedFactor, 0.05f);
    EXPECT_NEAR(wyLarge, 5.0f * expectedFactor, 0.05f);

    // Anisotropic box angular velocity must decay uniformly across all 3 axes at the same rate
    Vec3 wBox = world.getBody(3)->getAngularVelocity();
    EXPECT_NEAR(wBox.x, initWBox.x * expectedFactor, 0.05f);
    EXPECT_NEAR(wBox.y, initWBox.y * expectedFactor, 0.05f);
    EXPECT_NEAR(wBox.z, initWBox.z * expectedFactor, 0.05f);
}

TEST(PhaseDFluidsFidelityTests, AerodynamicsDragShearGliderPitchStabilityAndAirGrid3D) {
    // 1. DragSurface3D tangential skin-friction (shear) and spinning panel stability
    {
        World world;
        world.setGravity(0.0f, 0.0f, 0.0f);
        const float dt = 1.0f / 60.0f;
        world.setTimeStep(dt);
        const float rho = 1.225f;
        world.setAir(0.0f, 0.0f, 0.0f, rho);

        // 1a. Pure tangential flow over panel: vn = 0, shear produces exact drag along -X
        MockVal plate;
        plate["x"] = 0.0f; plate["y"] = 0.0f; plate["z"] = 0.0f;
        plate["vx"] = 10.0f;
        plate["shape"] = static_cast<int>(ObjectShape::SPHERE);
        plate["radius"] = 0.5f; plate["density"] = 1.0f; plate["canSleep"] = false;
        world.createBody(1, plate);
        world.getBody(1)->setMass(5.0f);
        std::vector<DragSurface3D> tangPanel = {{{0.0f, 0.0f, 0.0f}, {0.0f, 1.0f, 0.0f}, 2.0f}};
        ASSERT_TRUE(world.setDragSurfaces(1, 1.0f, tangPanel, 0.5f));

        // 1b. Spinning small-inertia body with large off-center drag paddle must damp smoothly without spin reversal
        MockVal spinner;
        spinner["x"] = 0.0f; spinner["y"] = 10.0f; spinner["z"] = 0.0f;
        spinner["shape"] = static_cast<int>(ObjectShape::SPHERE);
        spinner["radius"] = 0.2f; spinner["density"] = 1.0f; spinner["canSleep"] = false;
        world.createBody(2, spinner);
        world.getBody(2)->setMass(1.0f);
        world.getBody(2)->setAngularVelocity({0.0f, 0.0f, -15.0f});
        std::vector<DragSurface3D> paddle = {{{0.0f, 1.0f, 0.0f}, {1.0f, 0.0f, 0.0f}, 2.0f}};
        ASSERT_TRUE(world.setDragSurfaces(2, 1.5f, paddle, 0.1f));

        // 1c. Moderate spinning panel drag must apply exact unclamped torque r x F
        MockVal modSpin;
        modSpin["x"] = 0.0f; modSpin["y"] = 20.0f; modSpin["z"] = 0.0f;
        modSpin["shape"] = static_cast<int>(ObjectShape::SPHERE);
        modSpin["radius"] = 1.0f; modSpin["density"] = 1.0f; modSpin["canSleep"] = false;
        world.createBody(3, modSpin);
        world.getBody(3)->setMass(10.0f); // I = 0.4 * 10 * 1^2 = 4.0
        world.getBody(3)->setAngularVelocity({0.0f, 0.0f, -5.0f});
        std::vector<DragSurface3D> modPaddle = {{{0.0f, 1.0f, 0.0f}, {1.0f, 0.0f, 0.0f}, 0.5f}};
        ASSERT_TRUE(world.setDragSurfaces(3, 1.0f, modPaddle, 0.0f));

        world.step();

        // Check exact tangential shear deceleration on body 1
        float expectedFx = -0.5f * rho * 10.0f * 10.0f * 0.5f * 2.0f;
        float expectedVx = 10.0f + (expectedFx / 5.0f) * dt;
        EXPECT_NEAR(world.getBody(1)->getVelocity().x, expectedVx, 1e-4f);
        EXPECT_NEAR(world.getBody(1)->getVelocity().y, 0.0f, 1e-5f);

        // Check exact unclamped aerodynamic torque on moderate spinner body 3:
        // vRel = w x r = (0,0,-5) x (0,1,0) = (5,0,0) -> F = (-0.5*rho*25*1*0.5, 0, 0), Tz = +|F| * 1.0
        float fMod = 0.5f * rho * 25.0f * 1.0f * 0.5f;
        float expectedWz3 = -5.0f + (fMod / 4.0f) * dt;
        EXPECT_NEAR(world.getBody(3)->getAngularVelocity().z, expectedWz3, 1e-4f);

        // Spinner must not reverse spin on step 1 or over 30 steps
        EXPECT_LT(world.getBody(2)->getAngularVelocity().z, 0.0f);
        for (int i = 0; i < 30; ++i) {
            world.step();
            EXPECT_LE(world.getBody(2)->getAngularVelocity().z, 1e-4f);
        }
        EXPECT_GT(world.getBody(2)->getAngularVelocity().z, -10.0f);
    }

    // 2. LiftingSurface3D positive/negative AoA symmetry, continuity past 90 deg, and 2-wing glider pitch stability
    {
        World world;
        world.setGravity(0.0f, 0.0f, 0.0f);
        const float dt = 1.0f / 60.0f;
        world.setTimeStep(dt);
        world.setAir(0.0f, 0.0f, 0.0f, 1.225f);

        LiftingSurface3D symWing;
        symWing.localCenter = {0.0f, 0.0f, 0.0f};
        symWing.localChordAxis = {1.0f, 0.0f, 0.0f};
        symWing.localNormalAxis = {0.0f, 1.0f, 0.0f};
        symWing.area = 2.0f;

        auto makeWingBody = [&](int id, float yPos, float pitchRad) {
            Quat q = Quat::fromAxisAngle({0.0f, 0.0f, 1.0f}, pitchRad);
            MockVal opt;
            opt["x"] = 0.0f; opt["y"] = yPos; opt["z"] = 0.0f;
            opt["vx"] = 15.0f;
            opt["qx"] = q.x; opt["qy"] = q.y; opt["qz"] = q.z; opt["qw"] = q.w;
            opt["shape"] = static_cast<int>(ObjectShape::BOX);
            opt["width"] = 1.0f; opt["height"] = 0.2f; opt["depth"] = 2.0f;
            opt["density"] = 25.0f; opt["canSleep"] = false;
            world.createBody(id, opt);
            ASSERT_TRUE(world.setLiftingSurfaces(id, {symWing}));
        };

        makeWingBody(1, 0.0f, +0.15f);
        makeWingBody(2, 5.0f, -0.15f);

        // Continuity across vChord = 0 (88 deg vs 92 deg) with a cambered polar (cl = 0.5 around pi/2)
        LiftingSurface3D camberedWing = symWing;
        camberedWing.polar = {{0.0f, 0.5f, 0.1f}, {PI_F, 0.5f, 0.1f}};
        auto makeSteepBody = [&](int id, float yPos, float pitchRad) {
            Quat q = Quat::fromAxisAngle({0.0f, 0.0f, 1.0f}, pitchRad);
            MockVal opt;
            opt["x"] = 0.0f; opt["y"] = yPos; opt["z"] = 0.0f;
            opt["vx"] = 10.0f;
            opt["qx"] = q.x; opt["qy"] = q.y; opt["qz"] = q.z; opt["qw"] = q.w;
            opt["shape"] = static_cast<int>(ObjectShape::SPHERE);
            opt["radius"] = 0.5f; opt["density"] = 20.0f; opt["canSleep"] = false;
            world.createBody(id, opt);
            ASSERT_TRUE(world.setLiftingSurfaces(id, {camberedWing}));
        };
        makeSteepBody(3, 10.0f, 88.0f * PI_F / 180.0f);
        makeSteepBody(4, 15.0f, 92.0f * PI_F / 180.0f);

        world.step();

        Vec3 vPos = world.getBody(1)->getVelocity();
        Vec3 vNeg = world.getBody(2)->getVelocity();
        EXPECT_GT(vPos.y, 0.1f);
        EXPECT_NEAR(vPos.y, -vNeg.y, 1e-4f);
        EXPECT_NEAR(vPos.x, vNeg.x, 1e-4f);

        // Steep wings at 88 deg and 92 deg must have continuous (+Y) lift with no 180-deg flip!
        Vec3 v88 = world.getBody(3)->getVelocity();
        Vec3 v92 = world.getBody(4)->getVelocity();
        EXPECT_GT(v88.y, 0.05f);
        EXPECT_GT(v92.y, 0.05f);
        EXPECT_NEAR(v88.y, v92.y, 0.05f);
    }

    // 3. 2-wing glider (main wing + rear horizontal stabilizer) pitch stability for both nose-up and nose-down perturbations
    for (float initPitch : {+0.25f, -0.25f}) {
        World world;
        world.setGravity(0.0f, 0.0f, 0.0f);
        world.setTimeStep(1.0f / 60.0f);
        world.setAir(0.0f, 0.0f, 0.0f, 1.225f);

        Quat q = Quat::fromAxisAngle({0.0f, 0.0f, 1.0f}, initPitch);
        MockVal glider;
        glider["x"] = 0.0f; glider["y"] = 0.0f; glider["z"] = 0.0f;
        glider["vx"] = 20.0f;
        glider["qx"] = q.x; glider["qy"] = q.y; glider["qz"] = q.z; glider["qw"] = q.w;
        glider["shape"] = static_cast<int>(ObjectShape::BOX);
        glider["width"] = 2.0f; glider["height"] = 0.25f; glider["depth"] = 0.5f;
        glider["density"] = 40.0f;
        glider["canSleep"] = false;
        world.createBody(1, glider);

        LiftingSurface3D mainWing;
        mainWing.localCenter = {0.0f, 0.0f, 0.0f};
        mainWing.localChordAxis = {1.0f, 0.0f, 0.0f};
        mainWing.localNormalAxis = {0.0f, 1.0f, 0.0f};
        mainWing.area = 2.0f;

        LiftingSurface3D tailPlane;
        tailPlane.localCenter = {-2.0f, 0.0f, 0.0f};
        tailPlane.localChordAxis = {1.0f, 0.0f, 0.0f};
        tailPlane.localNormalAxis = {0.0f, 1.0f, 0.0f};
        tailPlane.area = 0.8f;

        ASSERT_TRUE(world.setLiftingSurfaces(1, {mainWing, tailPlane}));

        for (int i = 0; i < 180; ++i) world.step();

        Body* g = world.getBody(1);
        Vec3 forward = g->getOrientation().rotate({1.0f, 0.0f, 0.0f});
        Vec3 velDir = g->getVelocity().normalized();
        // Relative angle of attack between nose (forward) and velocity vector must stabilize near 0
        float residualAoA = std::fabs(std::asin(std::clamp(forward.cross(velDir).z, -1.0f, 1.0f)));
        EXPECT_LT(residualAoA, 0.04f);
        EXPECT_LT(std::fabs(g->getAngularVelocity().z), 0.15f);
    }

    // 4. Spatially varying non-uniform AirGrid3D trilinear interpolation & edge cases
    {
        World world;
        world.setGravity(0.0f, 0.0f, 0.0f);
        const float dt = 1.0f / 60.0f;
        world.setTimeStep(dt);

        AirGrid3D grid;
        grid.nx = 2; grid.ny = 2; grid.nz = 2;
        grid.origin = {10.0f, -5.0f, 2.0f};
        grid.spacing = 4.0f;
        grid.samples.resize(2 * 2 * 2 * 4);

        auto setCorner = [&](int x, int y, int z, float vx, float vy, float vz, float rho) {
            size_t idx = (static_cast<size_t>(z) * grid.ny * grid.nx + static_cast<size_t>(y) * grid.nx + x) * 4;
            grid.samples[idx + 0] = vx;
            grid.samples[idx + 1] = vy;
            grid.samples[idx + 2] = vz;
            grid.samples[idx + 3] = rho;
        };

        // 8 completely distinct wind & density corners
        setCorner(0, 0, 0,  2.0f,  1.0f, -1.0f, 0.8f);
        setCorner(1, 0, 0, 10.0f,  2.0f,  0.0f, 1.2f);
        setCorner(0, 1, 0,  4.0f,  5.0f,  1.0f, 1.0f);
        setCorner(1, 1, 0, 14.0f,  6.0f,  3.0f, 1.6f);
        setCorner(0, 0, 1,  3.0f, -2.0f,  4.0f, 0.9f);
        setCorner(1, 0, 1, 12.0f,  0.0f,  6.0f, 1.4f);
        setCorner(0, 1, 1,  6.0f,  3.0f,  5.0f, 1.1f);
        setCorner(1, 1, 1, 18.0f,  8.0f,  9.0f, 2.0f);

        // Compute exact analytical trilinear value at (tx, ty, tz) = (0.25, 0.4, 0.75)
        const float tx = 0.25f, ty = 0.4f, tz = 0.75f;
        float expected[4] = {0, 0, 0, 0};
        for (int z = 0; z < 2; ++z) {
            float wz = z ? tz : (1.0f - tz);
            for (int y = 0; y < 2; ++y) {
                float wy = y ? ty : (1.0f - ty);
                for (int x = 0; x < 2; ++x) {
                    float wx = x ? tx : (1.0f - tx);
                    size_t idx = (static_cast<size_t>(z) * 4 + static_cast<size_t>(y) * 2 + x) * 4;
                    for (int c = 0; c < 4; ++c) expected[c] += (wx * wy * wz) * grid.samples[idx + c];
                }
            }
        }

        ASSERT_TRUE(world.setAirGrid(std::move(grid)));

        MockVal probe;
        probe["x"] = 10.0f + tx * 4.0f;
        probe["y"] = -5.0f + ty * 4.0f;
        probe["z"] =  2.0f + tz * 4.0f;
        probe["shape"] = static_cast<int>(ObjectShape::SPHERE);
        probe["radius"] = 0.5f; probe["density"] = 1.0f; probe["canSleep"] = false;
        world.createBody(1, probe);
        world.getBody(1)->setMass(2.0f);
        ASSERT_TRUE(world.setAutomaticDrag(1, 1.0f, 1.0f, 0.0f));

        // Out-of-bounds probe below origin should clamp to corner (0,0,0)
        MockVal oobLow = probe;
        oobLow["x"] = -100.0f; oobLow["y"] = -100.0f; oobLow["z"] = -100.0f;
        world.createBody(2, oobLow);
        world.getBody(2)->setMass(2.0f);
        ASSERT_TRUE(world.setAutomaticDrag(2, 1.0f, 1.0f, 0.0f));

        world.step();

        Vec3 windExp{expected[0], expected[1], expected[2]};
        float rhoExp = expected[3];
        Vec3 dvExp = windExp * (0.5f * rhoExp * windExp.magnitude() * 1.0f * 1.0f / 2.0f) * dt;
        Vec3 dvActual = world.getBody(1)->getVelocity();
        EXPECT_NEAR(dvActual.x, dvExp.x, 1e-4f);
        EXPECT_NEAR(dvActual.y, dvExp.y, 1e-4f);
        EXPECT_NEAR(dvActual.z, dvExp.z, 1e-4f);

        Vec3 wind000{2.0f, 1.0f, -1.0f};
        Vec3 dvLowExp = wind000 * (0.5f * 0.8f * wind000.magnitude() / 2.0f) * dt;
        Vec3 dvLowActual = world.getBody(2)->getVelocity();
        EXPECT_NEAR(dvLowActual.x, dvLowExp.x, 1e-4f);
        EXPECT_NEAR(dvLowActual.y, dvLowExp.y, 1e-4f);
        EXPECT_NEAR(dvLowActual.z, dvLowExp.z, 1e-4f);
    }

    // 5. AirGrid3D edge cases: 1x1x1 singleton grid & zero/negative density
    {
        World world;
        world.setGravity(0.0f, 0.0f, 0.0f);
        AirGrid3D grid;
        grid.nx = 1; grid.ny = 1; grid.nz = 1;
        grid.origin = {0.0f, 0.0f, 0.0f};
        grid.spacing = 1.0f;
        grid.samples = {10.0f, 0.0f, 0.0f, -0.5f}; // Negative density clamped to 0
        ASSERT_TRUE(world.setAirGrid(std::move(grid)));

        MockVal probe;
        probe["x"] = 5.0f; probe["y"] = 5.0f; probe["z"] = 5.0f;
        probe["shape"] = static_cast<int>(ObjectShape::SPHERE);
        probe["radius"] = 0.5f; probe["density"] = 1.0f; probe["canSleep"] = false;
        world.createBody(1, probe);
        ASSERT_TRUE(world.setAutomaticDrag(1, 1.0f, 1.0f, 0.0f));

        world.step();
        EXPECT_EQ(world.getBody(1)->getVelocity().magnitude(), 0.0f);
    }
}
