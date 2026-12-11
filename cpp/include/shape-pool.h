#pragma once

#include <vector>
#include <cstdint>
#include "vec3.h"
#include "aabb.h"

// Variable-size 3D shape payloads live outside the fixed-stride Fixture SoA buffers
// and are referenced via FIXTURE_IDATA_SHAPE_HANDLE.
struct ConvexHullData {
    std::vector<Vec3> vertices;
    std::vector<Vec3> faceNormals;
    std::vector<uint32_t> indices;
    Aabb localAabb;
    float boundingRadius = 0.0f;
};

struct TriangleMeshData {
    std::vector<Vec3> vertices;
    std::vector<uint32_t> indices;
    Aabb localAabb;
    // Future: internal static midphase BVH
};

struct HeightfieldData {
    int rows = 0;
    int cols = 0;
    float cellSizeX = 1.0f;
    float cellSizeZ = 1.0f;
    std::vector<float> heights;
    Aabb localAabb;
};

enum class PooledShapeKind : uint8_t {
    NONE = 0,
    CONVEX_HULL = 1,
    TRIANGLE_MESH = 2,
    HEIGHTFIELD = 3
};

// Free-list handle pool so fixtures can reference arbitrary 3D geometry without
// bloating the hot 24-float Fixture SoA rows.
class ShapePool {
public:
    struct Entry {
        PooledShapeKind kind = PooledShapeKind::NONE;
        bool active = false;
        ConvexHullData hull;
        TriangleMeshData mesh;
        HeightfieldData heightfield;
    };

    int allocateHull(ConvexHullData data) {
        int handle = acquireSlot();
        Entry& e = entries[handle];
        e.kind = PooledShapeKind::CONVEX_HULL;
        e.active = true;
        e.hull = std::move(data);
        return handle;
    }

    int allocateMesh(TriangleMeshData data) {
        int handle = acquireSlot();
        Entry& e = entries[handle];
        e.kind = PooledShapeKind::TRIANGLE_MESH;
        e.active = true;
        e.mesh = std::move(data);
        return handle;
    }

    int allocateHeightfield(HeightfieldData data) {
        int handle = acquireSlot();
        Entry& e = entries[handle];
        e.kind = PooledShapeKind::HEIGHTFIELD;
        e.active = true;
        e.heightfield = std::move(data);
        return handle;
    }

    void release(int handle) {
        if (handle < 0 || handle >= static_cast<int>(entries.size())) return;
        if (!entries[handle].active) return;
        entries[handle] = Entry{};
        freeList.push_back(handle);
    }

    const Entry* get(int handle) const {
        if (handle < 0 || handle >= static_cast<int>(entries.size())) return nullptr;
        return entries[handle].active ? &entries[handle] : nullptr;
    }

    void clear() {
        entries.clear();
        freeList.clear();
    }

    size_t activeCount() const {
        return entries.size() - freeList.size();
    }

private:
    int acquireSlot() {
        if (!freeList.empty()) {
            int idx = freeList.back();
            freeList.pop_back();
            return idx;
        }
        int idx = static_cast<int>(entries.size());
        entries.emplace_back();
        return idx;
    }

    std::vector<Entry> entries;
    std::vector<int> freeList;
};
