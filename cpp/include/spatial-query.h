#pragma once

#include <vector>
#include <cstdint>

// Zero-copy spatial query output buffers (mirrors Gearbox2D's PER-856 query architecture).
// Layout:
//   queryHits:    [internalFixtureId, internalBodyId] pairs (2 ints per hit)
//   rayHits:      [fraction, x, y, z, nx, ny, nz] (7 floats per hit)
//   batchOffsets: [start_0, start_1, ..., totalHits] (count + 1 ints)
//   batchInput:   [x, y, z, radius] (4 floats per sphere query)
//   batchExclude: [internalBodyId] (1 int per query, -1 = none)
struct SpatialQueryBuffers {
    // Header[0] increments whenever any backing vector reallocates so TS refreshes its TypedArray views.
    int32_t header[2] = {0, 0};
    std::vector<int32_t> queryHits;
    std::vector<float> rayHits;
    std::vector<int32_t> batchOffsets;
    std::vector<float> batchInput;
    std::vector<int32_t> batchExclude;

    void bumpGeneration() { ++header[0]; }

    void clear() {
        queryHits.clear();
        rayHits.clear();
        batchOffsets.clear();
    }
};
