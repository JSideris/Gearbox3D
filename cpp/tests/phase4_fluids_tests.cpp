#include <gtest/gtest.h>
#include <cmath>
#include "world.h"
#include "body.h"
#include "fixture.h"

namespace {
constexpr float PI = 3.14159265358979323846f;
}

TEST(Phase4FluidsTests, BuoyancyExactSubmersionAndFloatingEquilibrium) {
    World world;
    world.setGravity(0.0f, -9.81f, 0.0f);
    world.setTimeStep(1.0f / 60.0f);
    ASSERT_TRUE(world.setWater(0.0f, 0.0f, 0.0f, 0.0f, 1.0f, 0.0f, 1000.0f, true));

    // 1. Half-submerged sphere at y=0, r=1 -> exact volume = (2/3)*pi, fraction = 0.5, cb.y = -3/8 = -0.375
    MockVal sph;
    sph["x"] = 0.0f; sph["y"] = 0.0f; sph["z"] = 0.0f;
    sph["shape"] = static_cast<int>(ObjectShape::SPHERE);
    sph["radius"] = 1.0f;
    sph["density"] = 500.0f;
    sph["canSleep"] = false;
    world.createBody(1, sph);
    ASSERT_TRUE(world.setBuoyancy(1, 2.0f, 2.0f));

    Submersion3D subSph = world.getSubmersion(1);
    EXPECT_NEAR(subSph.fraction, 0.5f, 1e-3f);
    EXPECT_NEAR(subSph.volume, (2.0f / 3.0f) * PI, 1e-2f);
    EXPECT_NEAR(subSph.center.y, -0.375f, 1e-3f);

    // 2. Box of density 500 kg/m^3 (half of water 1000 kg/m^3) dropped from y=0.5 should float near y=0 (50% submerged)
    MockVal box;
    box["x"] = 5.0f; box["y"] = 0.5f; box["z"] = 0.0f;
    box["shape"] = static_cast<int>(ObjectShape::BOX);
    box["width"] = 1.0f; box["height"] = 1.0f; box["depth"] = 1.0f;
    box["density"] = 500.0f;
    box["canSleep"] = false;
    world.createBody(2, box);
    ASSERT_TRUE(world.setBuoyancy(2, 3.0f, 3.0f));

    // 3. Capsule half-submerged
    MockVal cap;
    cap["x"] = -5.0f; cap["y"] = 0.0f; cap["z"] = 0.0f;
    cap["shape"] = static_cast<int>(ObjectShape::CAPSULE);
    cap["radius"] = 0.5f; cap["halfHeight"] = 0.5f;
    cap["density"] = 500.0f;
    cap["canSleep"] = false;
    world.createBody(3, cap);
    Submersion3D subCap = world.getSubmersion(3);
    EXPECT_NEAR(subCap.fraction, 0.5f, 0.05f);

    for (int i = 0; i < 300; ++i) world.step();

    Body* bBox = world.getBody(2);
    EXPECT_NEAR(bBox->getY(), 0.0f, 0.08f);
    EXPECT_NEAR(world.getSubmersion(2).fraction, 0.5f, 0.08f);
}

TEST(Phase4FluidsTests, AerodynamicsDragPanelsLiftingWingAndAirGrid3D) {
    // 1. Automatic drag & DragSurface3D panel torque in uniform air
    {
        World world;
        world.setGravity(0.0f, 0.0f, 0.0f);
        world.setAir(0.0f, 0.0f, 0.0f, 1.225f);

        MockVal ball;
        ball["x"] = 0.0f; ball["y"] = 0.0f; ball["z"] = 0.0f;
        ball["vx"] = 20.0f;
        ball["shape"] = static_cast<int>(ObjectShape::SPHERE);
        ball["radius"] = 0.5f;
        ball["density"] = 1.0f;
        ball["canSleep"] = false;
        world.createBody(1, ball);
        ASSERT_TRUE(world.setAutomaticDrag(1, 0.5f, 0.0f, 0.0f));

        // Body with off-center drag panel (at local y = +1) moving +X -> produces drag (-X) and torque (+Z)
        MockVal panelBody = ball;
        panelBody["x"] = 0.0f; panelBody["y"] = 5.0f;
        world.createBody(2, panelBody);
        std::vector<DragSurface3D> panels = {
            {{0.0f, 1.0f, 0.0f}, {1.0f, 0.0f, 0.0f}, 2.0f}
        };
        ASSERT_TRUE(world.setDragSurfaces(2, 1.0f, panels, 0.0f));

        // Lifting wing moving +X with positive pitch (nose up -> alpha > 0 -> +Y lift)
        MockVal glider = ball;
        glider["x"] = 0.0f; glider["y"] = 10.0f;
        glider["density"] = 50.0f;
        Quat pitchUp = Quat::fromAxisAngle({0.0f, 0.0f, 1.0f}, 0.15f);
        glider["qx"] = pitchUp.x; glider["qy"] = pitchUp.y; glider["qz"] = pitchUp.z; glider["qw"] = pitchUp.w;
        world.createBody(3, glider);
        LiftingSurface3D wing;
        wing.localCenter = {0.0f, 0.0f, 0.0f};
        wing.localChordAxis = {1.0f, 0.0f, 0.0f};
        wing.localNormalAxis = {0.0f, 1.0f, 0.0f};
        wing.area = 2.0f;
        wing.polar = {{-0.3f, -1.0f, 0.1f}, {0.0f, 0.0f, 0.02f}, {0.3f, 1.2f, 0.08f}};
        ASSERT_TRUE(world.setLiftingSurfaces(3, {wing}));

        for (int i = 0; i < 30; ++i) world.step();

        // Automatic drag slowed ball 1
        EXPECT_LT(world.getBody(1)->getVelocity().x, 18.0f);
        // Off-center drag panel induced angular velocity about Z
        EXPECT_GT(std::fabs(world.getBody(2)->getAngularVelocity().z), 0.1f);
        // Lifting wing generated positive +Y velocity (upward lift)
        EXPECT_GT(world.getBody(3)->getVelocity().y, 1.0f);
    }

    // 2. AirGrid3D trilinear wind field
    {
        World world;
        world.setGravity(0.0f, 0.0f, 0.0f);
        AirGrid3D grid;
        grid.nx = 2; grid.ny = 2; grid.nz = 2;
        grid.origin = {0.0f, 0.0f, 0.0f};
        grid.spacing = 10.0f;
        grid.samples.resize(2 * 2 * 2 * 4);
        for (int i = 0; i < 8; ++i) {
            grid.samples[i * 4 + 0] = 15.0f; // +X wind
            grid.samples[i * 4 + 1] = 0.0f;
            grid.samples[i * 4 + 2] = 0.0f;
            grid.samples[i * 4 + 3] = 1.225f;
        }
        ASSERT_TRUE(world.setAirGrid(std::move(grid)));

        MockVal ball;
        ball["x"] = 5.0f; ball["y"] = 5.0f; ball["z"] = 5.0f;
        ball["shape"] = static_cast<int>(ObjectShape::SPHERE);
        ball["radius"] = 0.5f; ball["density"] = 1.0f; ball["canSleep"] = false;
        world.createBody(1, ball);
        ASSERT_TRUE(world.setAutomaticDrag(1, 1.0f, 1.0f, 0.0f));

        for (int i = 0; i < 30; ++i) world.step();
        EXPECT_GT(world.getBody(1)->getVelocity().x, 2.0f);
    }
}
