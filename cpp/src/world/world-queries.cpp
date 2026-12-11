#include "world.h"
#include "body.h"
#include "fixture.h"
#include <unordered_set>

// BVH-backed spatial query stubs using Gearbox2D's zero-copy TypedArray view protocol.
int World::queryAABB(float minX, float minY, float minZ, float maxX, float maxY, float maxZ,
                     uint32_t mask, int flags) {
    queryBuffers.queryHits.clear();
    const bool uniqueBodies = (flags & QUERY_FLAG_UNIQUE_BODIES) != 0;
    const bool skipSensors = (flags & QUERY_FLAG_SKIP_SENSORS) != 0;
    std::unordered_set<int> seenBodies;

    const void* prevPtr = queryBuffers.queryHits.data();
    Aabb queryBox{{minX, minY, minZ}, {maxX, maxY, maxZ}};
    bvh.queryAabb(queryBox, mask, [&](Fixture* f) {
        if (!f || !f->body) return;
        if (skipSensors && f->isSensor()) return;
        if (!f->aabb.overlaps(queryBox)) return;
        if (uniqueBodies && !seenBodies.insert(f->body->id).second) return;
        queryBuffers.queryHits.push_back(f->id);
        queryBuffers.queryHits.push_back(f->body->id);
    });
    if (queryBuffers.queryHits.data() != prevPtr) queryBuffers.bumpGeneration();
    return static_cast<int>(queryBuffers.queryHits.size()) / 2;
}

int World::queryRadius(float x, float y, float z, float radius, uint32_t mask, int flags) {
    // Broadphase AABB query; exact sphere-shape overlap tests will narrow this in v1.
    return queryAABB(x - radius, y - radius, z - radius, x + radius, y + radius, z + radius, mask, flags);
}

int World::raycast(float x1, float y1, float z1, float x2, float y2, float z2,
                   uint32_t mask, int flags, int excludeBodyId) {
    (void)flags;
    queryBuffers.queryHits.clear();
    queryBuffers.rayHits.clear();

    Vec3 origin{x1, y1, z1};
    Vec3 dir{x2 - x1, y2 - y1, z2 - z1};
    const void* prevQ = queryBuffers.queryHits.data();
    const void* prevR = queryBuffers.rayHits.data();

    // STUB: BVH ray walk returning AABB candidates (exact ray-shape intersection to be implemented).
    bvh.queryRay(origin, dir, 1.0f, mask, [&](Fixture* f) {
        if (!f || !f->body) return;
        if (excludeBodyId >= 0 && f->body->id == excludeBodyId) return;
        if ((flags & QUERY_FLAG_SKIP_SENSORS) && f->isSensor()) return;
        queryBuffers.queryHits.push_back(f->id);
        queryBuffers.queryHits.push_back(f->body->id);
        // [fraction, x, y, z, nx, ny, nz]
        Vec3 c = f->aabb.center();
        queryBuffers.rayHits.push_back(0.5f);
        queryBuffers.rayHits.push_back(c.x);
        queryBuffers.rayHits.push_back(c.y);
        queryBuffers.rayHits.push_back(c.z);
        queryBuffers.rayHits.push_back(0.0f);
        queryBuffers.rayHits.push_back(1.0f);
        queryBuffers.rayHits.push_back(0.0f);
    });

    if (queryBuffers.queryHits.data() != prevQ || queryBuffers.rayHits.data() != prevR) {
        queryBuffers.bumpGeneration();
    }
    return static_cast<int>(queryBuffers.queryHits.size()) / 2;
}

void World::reserveQueryBatch(int count) {
    if (count < 0) return;
    queryBuffers.batchInput.resize(static_cast<size_t>(count) * 4, 0.0f);
    queryBuffers.batchExclude.resize(static_cast<size_t>(count), -1);
    queryBuffers.batchOffsets.resize(static_cast<size_t>(count) + 1, 0);
    queryBuffers.bumpGeneration();
}

int World::queryRadiusBatch(int count, uint32_t mask, int flags) {
    queryBuffers.queryHits.clear();
    queryBuffers.batchOffsets.resize(static_cast<size_t>(count) + 1, 0);
    const bool uniqueBodies = (flags & QUERY_FLAG_UNIQUE_BODIES) != 0;
    const bool skipSensors = (flags & QUERY_FLAG_SKIP_SENSORS) != 0;

    const void* prevQ = queryBuffers.queryHits.data();
    const void* prevO = queryBuffers.batchOffsets.data();

    for (int q = 0; q < count; ++q) {
        queryBuffers.batchOffsets[q] = static_cast<int32_t>(queryBuffers.queryHits.size() / 2);
        float x = queryBuffers.batchInput[q * 4 + 0];
        float y = queryBuffers.batchInput[q * 4 + 1];
        float z = queryBuffers.batchInput[q * 4 + 2];
        float r = queryBuffers.batchInput[q * 4 + 3];
        int excludeId = queryBuffers.batchExclude[q];
        Aabb box{{x - r, y - r, z - r}, {x + r, y + r, z + r}};
        std::unordered_set<int> seenBodies;
        bvh.queryAabb(box, mask, [&](Fixture* f) {
            if (!f || !f->body) return;
            if (excludeId >= 0 && f->body->id == excludeId) return;
            if (skipSensors && f->isSensor()) return;
            if (!f->aabb.overlaps(box)) return;
            if (uniqueBodies && !seenBodies.insert(f->body->id).second) return;
            queryBuffers.queryHits.push_back(f->id);
            queryBuffers.queryHits.push_back(f->body->id);
        });
    }
    queryBuffers.batchOffsets[count] = static_cast<int32_t>(queryBuffers.queryHits.size() / 2);

    if (queryBuffers.queryHits.data() != prevQ || queryBuffers.batchOffsets.data() != prevO) {
        queryBuffers.bumpGeneration();
    }
    return static_cast<int>(queryBuffers.queryHits.size()) / 2;
}
