#pragma once

#include <cstdint>
#include <vector>

// Opt-in, read-only diagnostic buffers (zero-copy with TypeScript via typed_memory_view).
// Default disabled (World::diagnosticsEnabled == false) so hot paths allocate nothing.
//
// Packed layouts:
//   header[2]:      [reallocationGen, flagsBitmask] (bit 0 = diagnosticsEnabled)
//   contactInts:    5 ints/pt    [bodyIdA, bodyIdB, fixtureIdA, fixtureIdB, contactKey]
//   contactFloats: 16 floats/pt  [px, py, pz, nx, ny, nz, depth, normalImpulse,
//                                 tangentImpulse1, tangentImpulse2, t1x, t1y, t1z, t2x, t2y, t2z]
//   islandInts:     4 ints/body  [bodyId, islandIndex (-1 if sleeping/fixed), isSleeping, islandBodyCount]
//   bvhInts:        6 ints/node  [nodeIndex, depth, height, isLeaf, bodyId (-1), fixtureId (-1)]
//   bvhFloats:      6 floats/node [minX, minY, minZ, maxX, maxY, maxZ]
//   inertiaInts:    1 int/body   [bodyId] (dynamic bodies only)
//   inertiaFloats: 16 floats/body [cx, cy, cz, mass, axX, axY, axZ, Ix, ayX, ayY, ayZ, Iy, azX, azY, azZ, Iz]
//   aeroInts:       2 ints/rec   [bodyId, kind (0=autoDrag, 1=dragPanel, 2=liftingSurface)]
//   aeroFloats:    16 floats/rec [posX, posY, posZ, liftX, liftY, liftZ, dragX, dragY, dragZ,
//                                 relVx, relVy, relVz, alpha, cl, cd, area]
//   buoyancyInts:   1 int/rec    [bodyId]
//   buoyancyFloats:14 floats/rec [volume, fraction, cobX, cobY, cobZ, fbX, fbY, fbZ,
//                                 tbX, tbY, tbZ, fdX, fdY, fdZ]
struct DiagnosticBuffers {
    static constexpr int32_t FLAG_ENABLED = 1 << 0;

    int32_t header[2] = {0, 0};

    std::vector<int32_t> contactInts;
    std::vector<float> contactFloats;

    std::vector<int32_t> islandInts;

    std::vector<int32_t> bvhInts;
    std::vector<float> bvhFloats;

    std::vector<int32_t> inertiaInts;
    std::vector<float> inertiaFloats;

    std::vector<int32_t> aeroInts;
    std::vector<float> aeroFloats;

    std::vector<int32_t> buoyancyInts;
    std::vector<float> buoyancyFloats;

    void bumpGeneration() { ++header[0]; }

    void setEnabledFlag(bool enabled) {
        if (enabled) header[1] |= FLAG_ENABLED;
        else header[1] &= ~FLAG_ENABLED;
    }

    void clearFluidStepData() {
        aeroInts.clear();
        aeroFloats.clear();
        buoyancyInts.clear();
        buoyancyFloats.clear();
    }

    void clearStepData() {
        contactInts.clear();
        contactFloats.clear();
        islandInts.clear();
        bvhInts.clear();
        bvhFloats.clear();
        inertiaInts.clear();
        inertiaFloats.clear();
        clearFluidStepData();
    }

    void clearAll() {
        clearStepData();
        contactInts.shrink_to_fit();
        contactFloats.shrink_to_fit();
        islandInts.shrink_to_fit();
        bvhInts.shrink_to_fit();
        bvhFloats.shrink_to_fit();
        inertiaInts.shrink_to_fit();
        inertiaFloats.shrink_to_fit();
        aeroInts.shrink_to_fit();
        aeroFloats.shrink_to_fit();
        buoyancyInts.shrink_to_fit();
        buoyancyFloats.shrink_to_fit();
        bumpGeneration();
    }
};
