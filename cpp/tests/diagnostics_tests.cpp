#include <gtest/gtest.h>
#include <cmath>
#include <vector>
#include "world.h"
#include "body.h"
#include "fixture.h"

namespace {

void populateDiagnosticTestScene(World& w, bool enableDiagnostics) {
    w.setDiagnosticsEnabled(enableDiagnostics);
    w.setTimeStep(1.0f / 60.0f);
    w.setGravity(0.0f, -9.81f, 0.0f);

    // Static floor plane
    MockVal floor;
    floor["type"] = static_cast<int>(ObjectType::FIXED_OBJECT);
    floor["shape"] = static_cast<int>(ObjectShape::PLANE);
    floor["nx"] = 0.0f;
    floor["ny"] = 1.0f;
    floor["nz"] = 0.0f;
    floor["sFriction"] = 0.6f;
    floor["kFriction"] = 0.5f;
    w.createBody(1, floor);

    // Island 1: 5 stacked boxes (exercises 4-wide SIMD contact batches + scalar remainder)
    for (int i = 0; i < 5; ++i) {
        MockVal b;
        b["x"] = 0.0f;
        b["y"] = 0.5f + i * 1.001f;
        b["z"] = 0.0f;
        b["shape"] = static_cast<int>(ObjectShape::BOX);
        b["width"] = 1.0f;
        b["height"] = 1.0f;
        b["depth"] = 1.0f;
        b["density"] = 1.0f;
        b["sFriction"] = 0.6f;
        b["kFriction"] = 0.5f;
        b["canSleep"] = false;
        w.createBody(10 + i, b);
    }

    // Island 2: Buoyant box partially submerged in water at y = 1.0
    w.setWater(0.0f, 1.0f, 0.0f, 0.0f, 1.0f, 0.0f, 1000.0f, true);
    MockVal boat;
    boat["x"] = 8.0f;
    boat["y"] = 0.9f;
    boat["z"] = 0.0f;
    boat["qx"] = 0.0f;
    boat["qy"] = 0.0f;
    boat["qz"] = 0.15f;
    boat["qw"] = std::sqrt(1.0f - 0.15f * 0.15f);
    boat["shape"] = static_cast<int>(ObjectShape::BOX);
    boat["width"] = 2.0f;
    boat["height"] = 1.0f;
    boat["depth"] = 1.2f;
    boat["density"] = 450.0f;
    boat["canSleep"] = false;
    w.createBody(20, boat);
    w.setBuoyancy(20, 1.2f, 0.8f);

    // Island 3: Gliding body with lifting surface + auto-drag in uniform air
    w.setAir(0.0f, 0.0f, 0.0f, 1.225f);
    MockVal wingBody;
    wingBody["x"] = -8.0f;
    wingBody["y"] = 6.0f;
    wingBody["z"] = 0.0f;
    wingBody["vx"] = 12.0f;
    wingBody["vy"] = -0.5f;
    wingBody["shape"] = static_cast<int>(ObjectShape::BOX);
    wingBody["width"] = 1.6f;
    wingBody["height"] = 0.2f;
    wingBody["depth"] = 0.6f;
    wingBody["density"] = 1.0f;
    wingBody["canSleep"] = false;
    w.createBody(30, wingBody);
    w.setAutomaticDrag(30, 0.5f, 0.2f, 0.0f);
    LiftingSurface3D wing;
    wing.localCenter = {0.0f, 0.0f, 0.0f};
    wing.localChordAxis = {1.0f, 0.0f, 0.0f};
    wing.localNormalAxis = {0.0f, 1.0f, 0.0f};
    wing.area = 1.5f;
    w.setLiftingSurfaces(30, {wing});
}

} // namespace

TEST(DiagnosticsTests, DisabledByDefaultZeroAllocationsAndZeroCounts) {
    World w;
    EXPECT_FALSE(w.getDiagnosticsEnabled());
    populateDiagnosticTestScene(w, false);

    for (int i = 0; i < 15; ++i) {
        w.step();
    }

    EXPECT_EQ(w.collectContactDiagnostics(), 0);
    EXPECT_EQ(w.collectIslandDiagnostics(), 0);
    EXPECT_EQ(w.collectBvhDiagnostics(), 0);
    EXPECT_EQ(w.collectInertiaDiagnostics(), 0);
    EXPECT_EQ(w.getAeroDiagnosticCount(), 0);
    EXPECT_EQ(w.getBuoyancyDiagnosticCount(), 0);

    EXPECT_EQ(w.diagBuffers.contactInts.capacity(), 0u);
    EXPECT_EQ(w.diagBuffers.contactFloats.capacity(), 0u);
    EXPECT_EQ(w.diagBuffers.islandInts.capacity(), 0u);
    EXPECT_EQ(w.diagBuffers.bvhInts.capacity(), 0u);
    EXPECT_EQ(w.diagBuffers.bvhFloats.capacity(), 0u);
    EXPECT_EQ(w.diagBuffers.inertiaInts.capacity(), 0u);
    EXPECT_EQ(w.diagBuffers.inertiaFloats.capacity(), 0u);
    EXPECT_EQ(w.diagBuffers.aeroInts.capacity(), 0u);
    EXPECT_EQ(w.diagBuffers.aeroFloats.capacity(), 0u);
    EXPECT_EQ(w.diagBuffers.buoyancyInts.capacity(), 0u);
    EXPECT_EQ(w.diagBuffers.buoyancyFloats.capacity(), 0u);
}

TEST(DiagnosticsTests, BitExactParityBetweenDisabledAndEnabled) {
    World wOff;
    World wOn;
    populateDiagnosticTestScene(wOff, false);
    populateDiagnosticTestScene(wOn, true);

    for (int i = 0; i < 60; ++i) {
        wOff.step();
        wOn.step();
        // Exercise on-demand collectors mid-run to prove read-only behavior
        if (i % 15 == 0) {
            wOn.collectContactDiagnostics();
            wOn.collectIslandDiagnostics();
            wOn.collectBvhDiagnostics();
            wOn.collectInertiaDiagnostics();
        }
    }

    ASSERT_EQ(wOff.getBodyCount(), wOn.getBodyCount());
    for (int idx = 0; idx < wOff.getBodyCount(); ++idx) {
        Body* a = wOff.getBodyAtIndex(idx);
        Body* b = wOn.getBodyAtIndex(idx);
        ASSERT_NE(a, nullptr);
        ASSERT_NE(b, nullptr);
        EXPECT_EQ(a->id, b->id);
        EXPECT_EQ(a->isSleeping, b->isSleeping);
        EXPECT_EQ(a->getX(), b->getX());
        EXPECT_EQ(a->getY(), b->getY());
        EXPECT_EQ(a->getZ(), b->getZ());
        EXPECT_EQ(a->getQx(), b->getQx());
        EXPECT_EQ(a->getQy(), b->getQy());
        EXPECT_EQ(a->getQz(), b->getQz());
        EXPECT_EQ(a->getQw(), b->getQw());
        Vec3 va = a->getVelocity();
        Vec3 vb = b->getVelocity();
        EXPECT_EQ(va.x, vb.x);
        EXPECT_EQ(va.y, vb.y);
        EXPECT_EQ(va.z, vb.z);
        Vec3 wa = a->getAngularVelocity();
        Vec3 wb = b->getAngularVelocity();
        EXPECT_EQ(wa.x, wb.x);
        EXPECT_EQ(wa.y, wb.y);
        EXPECT_EQ(wa.z, wb.z);
    }
}

TEST(DiagnosticsTests, CollectsContactsIslandsBvhInertiaAeroAndBuoyancy) {
    World w;
    populateDiagnosticTestScene(w, true);

    for (int i = 0; i < 25; ++i) {
        w.step();
    }

    // 1. Contacts (includes SIMD-batched and scalar contacts on the 5-box stack)
    int contactCount = w.collectContactDiagnostics();
    ASSERT_GT(contactCount, 0);
    ASSERT_EQ(w.diagBuffers.contactInts.size(), static_cast<size_t>(contactCount * 5));
    ASSERT_EQ(w.diagBuffers.contactFloats.size(), static_cast<size_t>(contactCount * 16));
    float totalImpulse = 0.0f;
    for (int i = 0; i < contactCount; ++i) {
        float nx = w.diagBuffers.contactFloats[i * 16 + 3];
        float ny = w.diagBuffers.contactFloats[i * 16 + 4];
        float nz = w.diagBuffers.contactFloats[i * 16 + 5];
        float nLen = std::sqrt(nx * nx + ny * ny + nz * nz);
        EXPECT_NEAR(nLen, 1.0f, 1e-3f);
        float impulse = w.diagBuffers.contactFloats[i * 16 + 7];
        EXPECT_GE(impulse, 0.0f);
        totalImpulse += impulse;
    }
    EXPECT_GT(totalImpulse, 0.1f);

    // 2. Islands (5-box stack + boat + wing = 3 distinct awake islands, static floor = -1)
    int islandEntries = w.collectIslandDiagnostics();
    ASSERT_EQ(islandEntries, w.getBodyCount());
    int floorIsland = 999;
    int stackIsland = -2;
    int boatIsland = -2;
    int wingIsland = -2;
    for (int i = 0; i < islandEntries; ++i) {
        int id = w.diagBuffers.islandInts[i * 4 + 0];
        int isl = w.diagBuffers.islandInts[i * 4 + 1];
        if (id == 1) floorIsland = isl;
        if (id == 10) stackIsland = isl;
        if (id == 20) boatIsland = isl;
        if (id == 30) wingIsland = isl;
    }
    EXPECT_EQ(floorIsland, -1);
    EXPECT_GE(stackIsland, 0);
    EXPECT_GE(boatIsland, 0);
    EXPECT_GE(wingIsland, 0);
    EXPECT_NE(stackIsland, boatIsland);
    EXPECT_NE(stackIsland, wingIsland);
    EXPECT_NE(boatIsland, wingIsland);

    // 3. BVH nodes
    int bvhCount = w.collectBvhDiagnostics();
    ASSERT_GE(bvhCount, w.getFixtureCount());
    int leafCount = 0;
    for (int i = 0; i < bvhCount; ++i) {
        int isLeaf = w.diagBuffers.bvhInts[i * 6 + 3];
        if (isLeaf) {
            ++leafCount;
            EXPECT_GT(w.diagBuffers.bvhInts[i * 6 + 4], 0); // bodyInternalId
            EXPECT_GT(w.diagBuffers.bvhInts[i * 6 + 5], 0); // fixtureInternalId
        }
        EXPECT_LE(w.diagBuffers.bvhFloats[i * 6 + 0], w.diagBuffers.bvhFloats[i * 6 + 3]);
        EXPECT_LE(w.diagBuffers.bvhFloats[i * 6 + 1], w.diagBuffers.bvhFloats[i * 6 + 4]);
        EXPECT_LE(w.diagBuffers.bvhFloats[i * 6 + 2], w.diagBuffers.bvhFloats[i * 6 + 5]);
    }
    EXPECT_EQ(leafCount, w.getFixtureCount());

    // 4. Inertia axes (dynamic bodies only: 7 dynamic bodies)
    int inertiaCount = w.collectInertiaDiagnostics();
    EXPECT_EQ(inertiaCount, 7);
    for (int i = 0; i < inertiaCount; ++i) {
        float mass = w.diagBuffers.inertiaFloats[i * 16 + 3];
        float ix = w.diagBuffers.inertiaFloats[i * 16 + 7];
        float iy = w.diagBuffers.inertiaFloats[i * 16 + 11];
        float iz = w.diagBuffers.inertiaFloats[i * 16 + 15];
        EXPECT_GT(mass, 0.0f);
        EXPECT_GT(ix, 0.0f);
        EXPECT_GT(iy, 0.0f);
        EXPECT_GT(iz, 0.0f);
    }

    // 5. Aerodynamics (autoDrag + liftingSurface = 2 records for body 30)
    int aeroCount = w.getAeroDiagnosticCount();
    EXPECT_EQ(aeroCount, 2);
    ASSERT_EQ(w.diagBuffers.aeroInts.size(), 4u);
    ASSERT_EQ(w.diagBuffers.aeroFloats.size(), 32u);
    EXPECT_EQ(w.diagBuffers.aeroInts[0], 30);
    EXPECT_EQ(w.diagBuffers.aeroInts[1], 0); // autoDrag
    EXPECT_EQ(w.diagBuffers.aeroInts[2], 30);
    EXPECT_EQ(w.diagBuffers.aeroInts[3], 2); // liftingSurface

    // 6. Buoyancy (1 record for body 20)
    int buoyCount = w.getBuoyancyDiagnosticCount();
    EXPECT_EQ(buoyCount, 1);
    ASSERT_EQ(w.diagBuffers.buoyancyInts.size(), 1u);
    ASSERT_EQ(w.diagBuffers.buoyancyFloats.size(), 14u);
    EXPECT_EQ(w.diagBuffers.buoyancyInts[0], 20);
    EXPECT_GT(w.diagBuffers.buoyancyFloats[0], 0.0f); // volume
    EXPECT_GT(w.diagBuffers.buoyancyFloats[6], 0.0f); // upward Fb.y
}

TEST(DiagnosticsTests, SafeAfterBodyRemovalAndClear) {
    World w;
    populateDiagnosticTestScene(w, true);
    for (int i = 0; i < 10; ++i) w.step();

    EXPECT_GT(w.collectContactDiagnostics(), 0);
    EXPECT_GT(w.collectIslandDiagnostics(), 0);

    // Removing a body must scrub transient caches so collectors never touch freed pointers
    w.removeObject(10);
    EXPECT_EQ(w.collectContactDiagnostics(), 0);
    EXPECT_EQ(w.getAeroDiagnosticCount(), 0);
    EXPECT_EQ(w.getBuoyancyDiagnosticCount(), 0);
    // Island & BVH & inertia collectors still safely inspect surviving bodies
    EXPECT_EQ(w.collectIslandDiagnostics(), w.getBodyCount());
    EXPECT_GE(w.collectBvhDiagnostics(), w.getFixtureCount());
    EXPECT_EQ(w.collectInertiaDiagnostics(), 6);

    // Next step repopulates diagnostics cleanly
    w.step();
    EXPECT_GT(w.collectContactDiagnostics(), 0);
    EXPECT_GT(w.getAeroDiagnosticCount(), 0);
    EXPECT_GT(w.getBuoyancyDiagnosticCount(), 0);

    // Clear resets everything without crashing while preserving diagnosticsEnabled
    w.clear();
    EXPECT_TRUE(w.getDiagnosticsEnabled());
    EXPECT_EQ(w.collectContactDiagnostics(), 0);
    EXPECT_EQ(w.collectIslandDiagnostics(), 0);
    EXPECT_EQ(w.collectBvhDiagnostics(), 0);
    EXPECT_EQ(w.collectInertiaDiagnostics(), 0);
    EXPECT_EQ(w.getAeroDiagnosticCount(), 0);
    EXPECT_EQ(w.getBuoyancyDiagnosticCount(), 0);
}
