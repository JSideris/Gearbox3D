#pragma once

#include <vector>
#include <cstdint>
#include <algorithm>
#include <cmath>
#include <limits>
#include <unordered_map>
#include <utility>
#include "vec3.h"
#include "aabb.h"

// Variable-size 3D shape payloads live outside the fixed-stride Fixture SoA buffers
// and are referenced via FIXTURE_IDATA_SHAPE_HANDLE.
struct ConvexHullData {
    std::vector<Vec3> vertices;
    std::vector<Vec3> faceNormals;
    std::vector<uint32_t> indices; // Optional triangle indices (3 per face)
    Aabb localAabb;
    float boundingRadius = 0.0f;

    void buildHullIfNeeded() {
        if (!indices.empty() || vertices.size() < 4) return;
        const size_t n = vertices.size();

        // 1. Find extreme vertex i0 (min x, then y, then z)
        size_t i0 = 0;
        for (size_t i = 1; i < n; ++i) {
            const Vec3& v = vertices[i];
            const Vec3& best = vertices[i0];
            if (v.x < best.x || (v.x == best.x && (v.y < best.y || (v.y == best.y && v.z < best.z)))) {
                i0 = i;
            }
        }

        // 2. Farthest vertex i1 from i0
        size_t i1 = i0;
        float maxDistSq = -1.0f;
        for (size_t i = 0; i < n; ++i) {
            if (i == i0) continue;
            float d2 = (vertices[i] - vertices[i0]).magnitudeSquared();
            if (d2 > maxDistSq) { maxDistSq = d2; i1 = i; }
        }
        if (maxDistSq < 1e-10f) return;

        // 3. Farthest vertex i2 from line (i0, i1)
        Vec3 e01 = vertices[i1] - vertices[i0];
        size_t i2 = i0;
        float maxAreaSq = -1.0f;
        for (size_t i = 0; i < n; ++i) {
            if (i == i0 || i == i1) continue;
            float a2 = e01.cross(vertices[i] - vertices[i0]).magnitudeSquared();
            if (a2 > maxAreaSq) { maxAreaSq = a2; i2 = i; }
        }
        if (maxAreaSq < 1e-10f) return;

        // 4. Farthest vertex i3 from plane (i0, i1, i2)
        Vec3 baseN = e01.cross(vertices[i2] - vertices[i0]).normalized();
        size_t i3 = i0;
        float maxPlaneDist = -1.0f;
        for (size_t i = 0; i < n; ++i) {
            if (i == i0 || i == i1 || i == i2) continue;
            float d = std::fabs((vertices[i] - vertices[i0]).dot(baseN));
            if (d > maxPlaneDist) { maxPlaneDist = d; i3 = i; }
        }
        if (maxPlaneDist < 1e-6f) return;

        struct HullFace {
            uint32_t a, b, c;
            Vec3 normal;
            float offset;
        };

        Vec3 interiorPt = (vertices[i0] + vertices[i1] + vertices[i2] + vertices[i3]) * 0.25f;
        auto makeFace = [&](uint32_t a, uint32_t b, uint32_t c, HullFace& out) -> bool {
            const Vec3& va = vertices[a];
            const Vec3& vb = vertices[b];
            const Vec3& vc = vertices[c];
            Vec3 fn = (vb - va).cross(vc - va);
            float len = fn.magnitude();
            if (len < 1e-10f) return false;
            fn *= (1.0f / len);
            if (fn.dot(va - interiorPt) < 0.0f) {
                std::swap(b, c);
                fn = -fn;
            }
            out = {a, b, c, fn, fn.dot(va)};
            return true;
        };

        std::vector<HullFace> faces;
        faces.reserve(n * 2);
        const uint32_t initTris[4][3] = {
            {static_cast<uint32_t>(i0), static_cast<uint32_t>(i1), static_cast<uint32_t>(i2)},
            {static_cast<uint32_t>(i0), static_cast<uint32_t>(i1), static_cast<uint32_t>(i3)},
            {static_cast<uint32_t>(i0), static_cast<uint32_t>(i2), static_cast<uint32_t>(i3)},
            {static_cast<uint32_t>(i1), static_cast<uint32_t>(i2), static_cast<uint32_t>(i3)}
        };
        for (int f = 0; f < 4; ++f) {
            HullFace hf;
            if (makeFace(initTris[f][0], initTris[f][1], initTris[f][2], hf)) {
                faces.push_back(hf);
            }
        }
        if (faces.size() < 4) return;

        float scale = std::max(1.0f, boundingRadius);
        const float eps = 1e-5f * scale;
        const float visTol = 1e-6f * scale;

        std::vector<uint8_t> used(n, 0);
        used[i0] = used[i1] = used[i2] = used[i3] = 1;

        for (size_t step = 0; step < n; ++step) {
            int bestV = -1;
            float bestDist = eps;
            for (size_t vi = 0; vi < n; ++vi) {
                if (used[vi]) continue;
                const Vec3& p = vertices[vi];
                for (const auto& f : faces) {
                    float d = f.normal.dot(p) - f.offset;
                    if (d > bestDist) {
                        bestDist = d;
                        bestV = static_cast<int>(vi);
                    }
                }
            }
            if (bestV < 0) break;
            used[bestV] = 1;
            const Vec3& p = vertices[bestV];

            std::vector<std::pair<uint32_t, uint32_t>> horizon;
            std::vector<HullFace> remaining;
            remaining.reserve(faces.size());

            auto addEdge = [&](uint32_t u, uint32_t v) {
                for (auto it = horizon.begin(); it != horizon.end(); ++it) {
                    if (it->first == v && it->second == u) {
                        horizon.erase(it);
                        return;
                    }
                }
                horizon.emplace_back(u, v);
            };

            for (const auto& f : faces) {
                if (f.normal.dot(p) - f.offset > visTol) {
                    addEdge(f.a, f.b);
                    addEdge(f.b, f.c);
                    addEdge(f.c, f.a);
                } else {
                    remaining.push_back(f);
                }
            }
            if (horizon.empty()) continue;

            for (const auto& e : horizon) {
                HullFace nf;
                if (makeFace(e.first, e.second, static_cast<uint32_t>(bestV), nf)) {
                    remaining.push_back(nf);
                }
            }
            if (!remaining.empty()) {
                faces = std::move(remaining);
            }
        }

        indices.clear();
        faceNormals.clear();
        indices.reserve(faces.size() * 3);
        faceNormals.reserve(faces.size());
        for (const auto& f : faces) {
            indices.push_back(f.a);
            indices.push_back(f.b);
            indices.push_back(f.c);
            faceNormals.push_back(f.normal);
        }
    }

    void recomputeBounds() {
        if (vertices.empty()) {
            localAabb = {};
            boundingRadius = 0.0f;
            return;
        }
        Vec3 mn = vertices[0];
        Vec3 mx = vertices[0];
        float r2 = 0.0f;
        for (const auto& v : vertices) {
            mn.x = std::min(mn.x, v.x); mn.y = std::min(mn.y, v.y); mn.z = std::min(mn.z, v.z);
            mx.x = std::max(mx.x, v.x); mx.y = std::max(mx.y, v.y); mx.z = std::max(mx.z, v.z);
            r2 = std::max(r2, v.magnitudeSquared());
        }
        localAabb = {mn, mx};
        boundingRadius = std::sqrt(r2);
        buildHullIfNeeded();
    }
};

struct StaticMeshBvhNode {
    Aabb aabb;
    int32_t left = -1;
    int32_t right = -1;
    uint32_t triStart = 0;
    uint32_t triCount = 0;
    bool isLeaf() const { return triCount > 0; }
};

struct TriangleMeshData {
    std::vector<Vec3> vertices;
    std::vector<uint32_t> indices; // 3 vertex indices per triangle
    Aabb localAabb;

    // Static midphase BVH over triangles
    std::vector<StaticMeshBvhNode> bvhNodes;
    std::vector<uint32_t> triOrder; // Reordered triangle indices (0..numTris-1)
    // Per-triangle bitmask: bit 0 = edge (v0,v1), bit 1 = edge (v1,v2), bit 2 = edge (v2,v0).
    // Set when an edge is shared with an adjacent triangle forming a flat or concave seam.
    std::vector<uint8_t> triInternalEdgeMask;

    void buildInternalEdgeMask() {
        const uint32_t numTris = static_cast<uint32_t>(indices.size() / 3);
        triInternalEdgeMask.assign(numTris, 0u);
        if (numTris < 2 || vertices.empty()) return;

        std::vector<Vec3> triNormals(numTris);
        for (uint32_t t = 0; t < numTris; ++t) {
            const Vec3& v0 = vertices[indices[t * 3 + 0]];
            const Vec3& v1 = vertices[indices[t * 3 + 1]];
            const Vec3& v2 = vertices[indices[t * 3 + 2]];
            Vec3 n = (v1 - v0).cross(v2 - v0);
            float len = n.magnitude();
            triNormals[t] = (len > 1e-8f) ? (n * (1.0f / len)) : Vec3{0.0f, 0.0f, 0.0f};
        }

        struct QVert {
            int64_t x, y, z;
            bool operator==(const QVert& o) const { return x == o.x && y == o.y && z == o.z; }
            bool operator<(const QVert& o) const {
                if (x != o.x) return x < o.x;
                if (y != o.y) return y < o.y;
                return z < o.z;
            }
        };
        auto quantize = [](const Vec3& v) -> QVert {
            return {
                static_cast<int64_t>(std::llround(static_cast<double>(v.x) * 10000.0)),
                static_cast<int64_t>(std::llround(static_cast<double>(v.y) * 10000.0)),
                static_cast<int64_t>(std::llround(static_cast<double>(v.z) * 10000.0))
            };
        };
        struct EdgeKey {
            QVert a, b;
            bool operator==(const EdgeKey& o) const { return a == o.a && b == o.b; }
        };
        struct EdgeKeyHash {
            size_t operator()(const EdgeKey& k) const {
                size_t h = std::hash<int64_t>()(k.a.x);
                auto mix = [&](int64_t val) {
                    h ^= std::hash<int64_t>()(val) + 0x9e3779b97f4a7c15ULL + (h << 6) + (h >> 2);
                };
                mix(k.a.y); mix(k.a.z); mix(k.b.x); mix(k.b.y); mix(k.b.z);
                return h;
            }
        };
        struct EdgeUse {
            uint32_t triIdx;
            uint8_t edgeIdx;
            uint32_t vaIdx;
            uint32_t oppIdx;
        };

        std::unordered_map<EdgeKey, std::vector<EdgeUse>, EdgeKeyHash> edgeMap;
        edgeMap.reserve(numTris * 2);

        for (uint32_t t = 0; t < numTris; ++t) {
            uint32_t vi[3] = {indices[t * 3 + 0], indices[t * 3 + 1], indices[t * 3 + 2]};
            for (uint8_t e = 0; e < 3; ++e) {
                uint32_t ia = vi[e];
                uint32_t ib = vi[(e + 1) % 3];
                uint32_t iOpp = vi[(e + 2) % 3];
                QVert qa = quantize(vertices[ia]);
                QVert qb = quantize(vertices[ib]);
                EdgeKey key = (qa < qb) ? EdgeKey{qa, qb} : EdgeKey{qb, qa};
                edgeMap[key].push_back({t, e, ia, iOpp});
            }
        }

        for (const auto& kv : edgeMap) {
            const auto& uses = kv.second;
            if (uses.size() < 2) continue;
            for (size_t a = 0; a < uses.size(); ++a) {
                const EdgeUse& u1 = uses[a];
                const Vec3& n1 = triNormals[u1.triIdx];
                if (n1.magnitudeSquared() < 1e-6f) continue;
                const Vec3& va = vertices[u1.vaIdx];
                for (size_t b = 0; b < uses.size(); ++b) {
                    if (a == b) continue;
                    const EdgeUse& u2 = uses[b];
                    if (u1.triIdx == u2.triIdx) continue;
                    const Vec3& n2 = triNormals[u2.triIdx];
                    if (n2.magnitudeSquared() < 1e-6f) continue;
                    const Vec3& vOpp2 = vertices[u2.oppIdx];
                    float cosAng = n1.dot(n2);
                    // Flat coplanar seam or concave corner (neighbor bends onto front +n1 side)
                    if (std::fabs(cosAng) > 0.99f || (vOpp2 - va).dot(n1) > 1e-4f) {
                        triInternalEdgeMask[u1.triIdx] |= static_cast<uint8_t>(1u << u1.edgeIdx);
                        break;
                    }
                }
            }
        }
    }

    void buildBvh() {
        bvhNodes.clear();
        triOrder.clear();
        triInternalEdgeMask.clear();
        const uint32_t numTris = static_cast<uint32_t>(indices.size() / 3);
        if (numTris == 0 || vertices.empty()) {
            localAabb = {};
            return;
        }
        buildInternalEdgeMask();

        triOrder.resize(numTris);
        std::vector<Aabb> triBounds(numTris);
        std::vector<Vec3> triCentroids(numTris);
        for (uint32_t t = 0; t < numTris; ++t) {
            triOrder[t] = t;
            const Vec3& v0 = vertices[indices[t * 3 + 0]];
            const Vec3& v1 = vertices[indices[t * 3 + 1]];
            const Vec3& v2 = vertices[indices[t * 3 + 2]];
            Vec3 mn{
                std::min({v0.x, v1.x, v2.x}),
                std::min({v0.y, v1.y, v2.y}),
                std::min({v0.z, v1.z, v2.z})
            };
            Vec3 mx{
                std::max({v0.x, v1.x, v2.x}),
                std::max({v0.y, v1.y, v2.y}),
                std::max({v0.z, v1.z, v2.z})
            };
            triBounds[t] = {mn, mx};
            triCentroids[t] = (v0 + v1 + v2) * (1.0f / 3.0f);
        }

        bvhNodes.reserve(numTris * 2);
        int32_t rootIdx = buildRec(0, numTris, triBounds, triCentroids);
        if (rootIdx >= 0) localAabb = bvhNodes[rootIdx].aabb;
    }

    template<typename Callback>
    void queryAabb(const Aabb& box, Callback&& onTriangle) const {
        if (bvhNodes.empty()) return;
        int32_t stack[64];
        int sp = 0;
        stack[sp++] = 0;
        while (sp > 0) {
            const StaticMeshBvhNode& n = bvhNodes[stack[--sp]];
            if (!n.aabb.overlaps(box)) continue;
            if (n.isLeaf()) {
                for (uint32_t i = 0; i < n.triCount; ++i) {
                    onTriangle(triOrder[n.triStart + i]);
                }
            } else {
                if (n.left >= 0 && sp < 64) stack[sp++] = n.left;
                if (n.right >= 0 && sp < 64) stack[sp++] = n.right;
            }
        }
    }

    template<typename Callback>
    void queryRay(const Vec3& origin, const Vec3& dir, float maxT, Callback&& onTriangle) const {
        if (bvhNodes.empty()) return;
        Vec3 invDir{
            (std::fabs(dir.x) > 1e-8f) ? (1.0f / dir.x) : 1e30f,
            (std::fabs(dir.y) > 1e-8f) ? (1.0f / dir.y) : 1e30f,
            (std::fabs(dir.z) > 1e-8f) ? (1.0f / dir.z) : 1e30f
        };
        int32_t stack[64];
        int sp = 0;
        stack[sp++] = 0;
        while (sp > 0) {
            const StaticMeshBvhNode& n = bvhNodes[stack[--sp]];
            if (!n.aabb.intersectsRay(origin, invDir, maxT)) continue;
            if (n.isLeaf()) {
                for (uint32_t i = 0; i < n.triCount; ++i) {
                    onTriangle(triOrder[n.triStart + i]);
                }
            } else {
                if (n.left >= 0 && sp < 64) stack[sp++] = n.left;
                if (n.right >= 0 && sp < 64) stack[sp++] = n.right;
            }
        }
    }

private:
    int32_t buildRec(uint32_t start, uint32_t count,
                     const std::vector<Aabb>& triBounds,
                     const std::vector<Vec3>& triCentroids) {
        int32_t nodeIdx = static_cast<int32_t>(bvhNodes.size());
        bvhNodes.emplace_back();

        Aabb box = triBounds[triOrder[start]];
        Vec3 cMin = triCentroids[triOrder[start]];
        Vec3 cMax = cMin;
        for (uint32_t i = 1; i < count; ++i) {
            uint32_t t = triOrder[start + i];
            box = Aabb::merge(box, triBounds[t]);
            const Vec3& c = triCentroids[t];
            cMin.x = std::min(cMin.x, c.x); cMin.y = std::min(cMin.y, c.y); cMin.z = std::min(cMin.z, c.z);
            cMax.x = std::max(cMax.x, c.x); cMax.y = std::max(cMax.y, c.y); cMax.z = std::max(cMax.z, c.z);
        }
        bvhNodes[nodeIdx].aabb = box;

        constexpr uint32_t MAX_LEAF_TRIS = 4;
        if (count <= MAX_LEAF_TRIS) {
            bvhNodes[nodeIdx].triStart = start;
            bvhNodes[nodeIdx].triCount = count;
            return nodeIdx;
        }

        Vec3 span = cMax - cMin;
        int axis = 0;
        if (span.y > span.x && span.y >= span.z) axis = 1;
        else if (span.z > span.x && span.z > span.y) axis = 2;

        float mid = (axis == 0 ? 0.5f * (cMin.x + cMax.x)
                   : (axis == 1 ? 0.5f * (cMin.y + cMax.y)
                                : 0.5f * (cMin.z + cMax.z)));

        auto midIt = std::partition(triOrder.begin() + start, triOrder.begin() + start + count,
            [&](uint32_t t) {
                const Vec3& c = triCentroids[t];
                float v = (axis == 0 ? c.x : (axis == 1 ? c.y : c.z));
                return v < mid;
            });

        uint32_t leftCount = static_cast<uint32_t>(midIt - (triOrder.begin() + start));
        if (leftCount == 0 || leftCount == count) {
            leftCount = count / 2;
        }

        int32_t l = buildRec(start, leftCount, triBounds, triCentroids);
        int32_t r = buildRec(start + leftCount, count - leftCount, triBounds, triCentroids);
        bvhNodes[nodeIdx].left = l;
        bvhNodes[nodeIdx].right = r;
        return nodeIdx;
    }
};

struct HeightfieldData {
    int rows = 0; // Along Z (rows samples -> rows - 1 cells)
    int cols = 0; // Along X (cols samples -> cols - 1 cells)
    float cellSizeX = 1.0f;
    float cellSizeZ = 1.0f;
    std::vector<float> heights; // rows * cols, indexed [r * cols + c]
    Aabb localAabb;

    void recomputeBounds() {
        if (rows < 2 || cols < 2 || static_cast<int>(heights.size()) < rows * cols) {
            localAabb = {};
            return;
        }
        float minH = heights[0], maxH = heights[0];
        for (float h : heights) {
            minH = std::min(minH, h);
            maxH = std::max(maxH, h);
        }
        float halfX = 0.5f * static_cast<float>(cols - 1) * cellSizeX;
        float halfZ = 0.5f * static_cast<float>(rows - 1) * cellSizeZ;
        localAabb = {{-halfX, minH, -halfZ}, {halfX, maxH, halfZ}};
    }

    Vec3 sampleVertex(int r, int c) const {
        float halfX = 0.5f * static_cast<float>(cols - 1) * cellSizeX;
        float halfZ = 0.5f * static_cast<float>(rows - 1) * cellSizeZ;
        return {
            static_cast<float>(c) * cellSizeX - halfX,
            heights[r * cols + c],
            static_cast<float>(r) * cellSizeZ - halfZ
        };
    }

    template<typename Callback>
    void queryAabbTriangles(const Aabb& localBox, Callback&& onTri) const {
        if (rows < 2 || cols < 2 || static_cast<int>(heights.size()) < rows * cols) return;
        float halfX = 0.5f * static_cast<float>(cols - 1) * cellSizeX;
        float halfZ = 0.5f * static_cast<float>(rows - 1) * cellSizeZ;
        int c0 = std::max(0, static_cast<int>(std::floor((localBox.min.x + halfX) / cellSizeX)));
        int c1 = std::min(cols - 2, static_cast<int>(std::floor((localBox.max.x + halfX) / cellSizeX)));
        int r0 = std::max(0, static_cast<int>(std::floor((localBox.min.z + halfZ) / cellSizeZ)));
        int r1 = std::min(rows - 2, static_cast<int>(std::floor((localBox.max.z + halfZ) / cellSizeZ)));

        for (int r = r0; r <= r1; ++r) {
            for (int c = c0; c <= c1; ++c) {
                Vec3 v00 = sampleVertex(r, c);
                Vec3 v10 = sampleVertex(r, c + 1);
                Vec3 v01 = sampleVertex(r + 1, c);
                Vec3 v11 = sampleVertex(r + 1, c + 1);
                uint32_t cellId = static_cast<uint32_t>(r * cols + c);
                // Counter-clockwise from +Y (so (v01 - v00) x (v10 - v00) points +Y)
                onTri(v00, v01, v10, cellId * 2u);
                onTri(v10, v01, v11, cellId * 2u + 1u);
            }
        }
    }

    template<typename Callback>
    void queryAabbTrianglesWithEdges(const Aabb& localBox, Callback&& onTri) const {
        if (rows < 2 || cols < 2 || static_cast<int>(heights.size()) < rows * cols) return;
        float halfX = 0.5f * static_cast<float>(cols - 1) * cellSizeX;
        float halfZ = 0.5f * static_cast<float>(rows - 1) * cellSizeZ;
        int c0 = std::max(0, static_cast<int>(std::floor((localBox.min.x + halfX) / cellSizeX)));
        int c1 = std::min(cols - 2, static_cast<int>(std::floor((localBox.max.x + halfX) / cellSizeX)));
        int r0 = std::max(0, static_cast<int>(std::floor((localBox.min.z + halfZ) / cellSizeZ)));
        int r1 = std::min(rows - 2, static_cast<int>(std::floor((localBox.max.z + halfZ) / cellSizeZ)));

        for (int r = r0; r <= r1; ++r) {
            for (int c = c0; c <= c1; ++c) {
                Vec3 v00 = sampleVertex(r, c);
                Vec3 v10 = sampleVertex(r, c + 1);
                Vec3 v01 = sampleVertex(r + 1, c);
                Vec3 v11 = sampleVertex(r + 1, c + 1);
                uint32_t cellId = static_cast<uint32_t>(r * cols + c);

                // Tri 0: (v00, v01, v10) with upward normal
                Vec3 n0 = (v01 - v00).cross(v10 - v00).normalized();
                uint8_t mask0 = 0u;
                if (c > 0 && (sampleVertex(r + 1, c - 1) - v00).dot(n0) >= -1e-4f) mask0 |= 1u;
                if ((v11 - v01).dot(n0) >= -1e-4f) mask0 |= 2u;
                if (r > 0 && (sampleVertex(r - 1, c + 1) - v00).dot(n0) >= -1e-4f) mask0 |= 4u;
                onTri(v00, v01, v10, cellId * 2u, mask0);

                // Tri 1: (v10, v01, v11) with upward normal
                Vec3 n1 = (v01 - v10).cross(v11 - v10).normalized();
                uint8_t mask1 = 0u;
                if ((v00 - v10).dot(n1) >= -1e-4f) mask1 |= 1u;
                if (r + 1 < rows - 1 && (sampleVertex(r + 2, c) - v01).dot(n1) >= -1e-4f) mask1 |= 2u;
                if (c + 1 < cols - 1 && (sampleVertex(r, c + 2) - v10).dot(n1) >= -1e-4f) mask1 |= 4u;
                onTri(v10, v01, v11, cellId * 2u + 1u, mask1);
            }
        }
    }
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
    friend struct SnapshotArchive;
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
        if (data.boundingRadius <= 0.0f && !data.vertices.empty()) {
            data.recomputeBounds();
        } else {
            data.buildHullIfNeeded();
        }
        e.hull = std::move(data);
        return handle;
    }

    int allocateMesh(TriangleMeshData data) {
        int handle = acquireSlot();
        Entry& e = entries[handle];
        e.kind = PooledShapeKind::TRIANGLE_MESH;
        e.active = true;
        if (data.bvhNodes.empty() && !data.indices.empty()) {
            data.buildBvh();
        }
        e.mesh = std::move(data);
        return handle;
    }

    int allocateHeightfield(HeightfieldData data) {
        int handle = acquireSlot();
        Entry& e = entries[handle];
        e.kind = PooledShapeKind::HEIGHTFIELD;
        e.active = true;
        if (data.localAabb.min.x == 0.0f && data.localAabb.max.x == 0.0f && !data.heights.empty()) {
            data.recomputeBounds();
        }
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
