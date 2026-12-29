#include "collision-solver.h"
#include "world.h"
#include "fixture.h"
#include "body.h"
#include <algorithm>
#include <array>
#include <cmath>
#include <limits>

namespace {

struct FixtureTransform {
    Vec3 pos;
    Quat rot;
    Mat3 R;
};

FixtureTransform getWorldTransform(const Fixture* f) {
    Vec3 bPos = f->body ? f->body->getPosition() : Vec3{};
    Quat bRot = f->body ? f->body->getOrientation() : Quat::identity();
    Vec3 wPos = bPos + bRot.rotate(f->getLocalPosition());
    Quat wRot = (bRot * f->getLocalOrientation()).normalized();
    return {wPos, wRot, Mat3::fromQuat(wRot)};
}

Vec3 getPlaneWorldNormal(const Fixture* f, const FixtureTransform& tf) {
    const auto& fdata = f->world.liveFixtureFloatData;
    Vec3 localN{
        fdata[GET_FIXTURE_FDATA_INDEX(f->worldIndex, FIXTURE_FDATA_EXTRA_0)],
        fdata[GET_FIXTURE_FDATA_INDEX(f->worldIndex, FIXTURE_FDATA_EXTRA_1)],
        fdata[GET_FIXTURE_FDATA_INDEX(f->worldIndex, FIXTURE_FDATA_EXTRA_2)]
    };
    Vec3 n = tf.rot.rotate(localN).normalized();
    if (n.magnitudeSquared() < 1e-6f) n = {0.0f, 1.0f, 0.0f};
    return n;
}

Vec3 matCol(const Mat3& R, int col) {
    if (col == 0) return {R.m00, R.m10, R.m20};
    if (col == 1) return {R.m01, R.m11, R.m21};
    return {R.m02, R.m12, R.m22};
}

float vecComp(const Vec3& v, int i) {
    return i == 0 ? v.x : (i == 1 ? v.y : v.z);
}

void setVecComp(Vec3& v, int i, float val) {
    if (i == 0) v.x = val;
    else if (i == 1) v.y = val;
    else v.z = val;
}

struct RawContactPoint {
    Vec3 point;
    float depth;
    uint32_t id;
};

template<typename T, int N>
struct SmallBuffer {
    T inlineData[N];
    int count = 0;
    std::vector<T> heapData;
    bool usingHeap = false;

    void clear() {
        count = 0;
        if (usingHeap) {
            heapData.clear();
            usingHeap = false;
        }
    }
    int size() const { return usingHeap ? static_cast<int>(heapData.size()) : count; }
    bool empty() const { return size() == 0; }
    T* data() { return usingHeap ? heapData.data() : inlineData; }
    const T* data() const { return usingHeap ? heapData.data() : inlineData; }
    T& operator[](int i) { return usingHeap ? heapData[i] : inlineData[i]; }
    const T& operator[](int i) const { return usingHeap ? heapData[i] : inlineData[i]; }
    T& back() { return (*this)[size() - 1]; }
    const T& back() const { return (*this)[size() - 1]; }
    void pop_back() {
        if (usingHeap) heapData.pop_back();
        else --count;
    }
    void push_back(const T& val) {
        if (!usingHeap) {
            if (count < N) {
                inlineData[count++] = val;
                return;
            }
            heapData.reserve(N * 2);
            heapData.insert(heapData.end(), inlineData, inlineData + count);
            usingHeap = true;
        }
        heapData.push_back(val);
    }
    T* begin() { return data(); }
    T* end() { return data() + size(); }
    const T* begin() const { return data(); }
    const T* end() const { return data() + size(); }
};

struct ManifoldResult {
    Vec3 normal; // Unit normal from A to B
    RawContactPoint points[4];
    int count = 0;
    bool hit = false;
};

void flipManifold(ManifoldResult& m) {
    m.normal = -m.normal;
}

void addManifoldPoint(ManifoldResult& m, const Vec3& pt, float depth, uint32_t id) {
    if (m.count < 4) {
        m.points[m.count++] = {pt, depth, id};
        return;
    }
    // Replace point if deeper than shallowest
    int minIdx = 0;
    for (int i = 1; i < 4; ++i) {
        if (m.points[i].depth < m.points[minIdx].depth) minIdx = i;
    }
    if (depth > m.points[minIdx].depth) {
        m.points[minIdx] = {pt, depth, id};
    }
}

// Reduce arbitrary polygon clip points to at most 4 points maximizing support area.
void reduceManifoldPoints(const RawContactPoint* candidates, int candCount, const Vec3& normal, ManifoldResult& out) {
    out.count = 0;
    if (candCount <= 0) return;
    if (candCount <= 4) {
        for (int i = 0; i < candCount; ++i) out.points[out.count++] = candidates[i];
        return;
    }

    // 1. Deepest point
    int idx0 = 0;
    for (int i = 1; i < candCount; ++i) {
        if (candidates[i].depth > candidates[idx0].depth) idx0 = i;
    }

    // 2. Farthest from idx0
    int idx1 = idx0;
    float maxDistSq = -1.0f;
    for (int i = 0; i < candCount; ++i) {
        float d2 = (candidates[i].point - candidates[idx0].point).magnitudeSquared();
        if (d2 > maxDistSq) { maxDistSq = d2; idx1 = i; }
    }

    // 3. Largest signed triangle area with (idx0, idx1)
    int idx2 = idx0;
    float maxArea = -1.0f;
    Vec3 e01 = candidates[idx1].point - candidates[idx0].point;
    for (int i = 0; i < candCount; ++i) {
        if (i == idx0 || i == idx1) continue;
        Vec3 c = e01.cross(candidates[i].point - candidates[idx0].point);
        float a = std::fabs(c.dot(normal));
        if (a > maxArea) { maxArea = a; idx2 = i; }
    }

    // 4. Largest area expanding triangle (idx0, idx1, idx2)
    int idx3 = idx0;
    float maxQuad = -1.0f;
    for (int i = 0; i < candCount; ++i) {
        if (i == idx0 || i == idx1 || i == idx2) continue;
        const Vec3& p = candidates[i].point;
        float a0 = std::fabs((candidates[idx1].point - candidates[idx0].point).cross(p - candidates[idx0].point).dot(normal));
        float a1 = std::fabs((candidates[idx2].point - candidates[idx1].point).cross(p - candidates[idx1].point).dot(normal));
        float a2 = std::fabs((candidates[idx0].point - candidates[idx2].point).cross(p - candidates[idx2].point).dot(normal));
        float best = std::min({a0, a1, a2});
        // Prefer exterior points that maximize total quad spread
        float total = a0 + a1 + a2;
        float score = total + best;
        if (score > maxQuad) { maxQuad = score; idx3 = i; }
    }

    int chosen[4] = {idx0, idx1, idx2, idx3};
    for (int k = 0; k < 4; ++k) {
        bool dup = false;
        for (int j = 0; j < k; ++j) {
            if (chosen[j] == chosen[k]) { dup = true; break; }
        }
        if (!dup) out.points[out.count++] = candidates[chosen[k]];
    }
}

// --- 1. Sphere - Sphere ---
ManifoldResult collideSphereSphere(const Fixture* fA, const FixtureTransform& tfA,
                                   const Fixture* fB, const FixtureTransform& tfB,
                                   float margin) {
    ManifoldResult res;
    float rA = fA->getRadius();
    float rB = fB->getRadius();
    float rSum = rA + rB;
    Vec3 d = tfB.pos - tfA.pos;
    float distSq = d.magnitudeSquared();
    float maxDist = rSum + margin;
    if (distSq > maxDist * maxDist) return res;

    float dist = std::sqrt(distSq);
    Vec3 n = (dist > 1e-6f) ? (d * (1.0f / dist)) : Vec3{0.0f, 1.0f, 0.0f};
    float depth = rSum - dist;
    Vec3 contactPt = tfA.pos + n * (rA - 0.5f * depth);

    res.hit = true;
    res.normal = n;
    addManifoldPoint(res, contactPt, depth, 1u);
    return res;
}

// --- 2. Sphere - Plane (A = Sphere, B = Plane) ---
ManifoldResult collideSpherePlane(const Fixture* fSphere, const FixtureTransform& tfS,
                                  const Fixture* fPlane, const FixtureTransform& tfP,
                                  float margin) {
    ManifoldResult res;
    Vec3 planeN = getPlaneWorldNormal(fPlane, tfP);
    float r = fSphere->getRadius();
    float dist = (tfS.pos - tfP.pos).dot(planeN);
    float depth = r - dist;
    if (depth < -margin) return res;

    // Normal from A (Sphere) to B (Plane) is -planeN
    res.hit = true;
    res.normal = -planeN;
    Vec3 contactPt = tfS.pos - planeN * (r - 0.5f * depth);
    addManifoldPoint(res, contactPt, depth, 2u);
    return res;
}

// --- 3. Sphere - Box (A = Sphere, B = Box) ---
ManifoldResult collideSphereBox(const Fixture* fSphere, const FixtureTransform& tfS,
                                const Fixture* fBox, const FixtureTransform& tfB,
                                float margin) {
    ManifoldResult res;
    float r = fSphere->getRadius();
    Vec3 h = fBox->getHalfExtents();

    Vec3 localCenter = tfB.rot.inverseRotate(tfS.pos - tfB.pos);
    Vec3 clamped{
        std::clamp(localCenter.x, -h.x, h.x),
        std::clamp(localCenter.y, -h.y, h.y),
        std::clamp(localCenter.z, -h.z, h.z)
    };

    Vec3 diff = localCenter - clamped;
    float distSq = diff.magnitudeSquared();

    if (distSq > 1e-12f) {
        float maxDist = r + margin;
        if (distSq > maxDist * maxDist) return res;
        float dist = std::sqrt(distSq);
        // localN points from closest point on box toward sphere center (B -> A)
        Vec3 localN = diff * (1.0f / dist);
        // Normal from A (Sphere) to B (Box) is -world(localN)
        Vec3 worldN = tfB.rot.rotate(-localN);
        float depth = r - dist;
        Vec3 worldClosest = tfB.pos + tfB.rot.rotate(clamped);
        Vec3 contactPt = worldClosest - worldN * (0.5f * depth);
        res.hit = true;
        res.normal = worldN;
        addManifoldPoint(res, contactPt, depth, 3u);
        return res;
    }

    // Sphere center is inside box: find nearest face
    float dx = h.x - std::fabs(localCenter.x);
    float dy = h.y - std::fabs(localCenter.y);
    float dz = h.z - std::fabs(localCenter.z);

    Vec3 localOutN{};
    float facePen = dx;
    uint32_t faceId = 10u;
    if (dx <= dy && dx <= dz) {
        localOutN = {localCenter.x >= 0.0f ? 1.0f : -1.0f, 0.0f, 0.0f};
        facePen = dx;
        faceId = localCenter.x >= 0.0f ? 10u : 11u;
    } else if (dy <= dz) {
        localOutN = {0.0f, localCenter.y >= 0.0f ? 1.0f : -1.0f, 0.0f};
        facePen = dy;
        faceId = localCenter.y >= 0.0f ? 12u : 13u;
    } else {
        localOutN = {0.0f, 0.0f, localCenter.z >= 0.0f ? 1.0f : -1.0f};
        facePen = dz;
        faceId = localCenter.z >= 0.0f ? 14u : 15u;
    }

    Vec3 worldN = tfB.rot.rotate(-localOutN); // A -> B
    float depth = r + facePen;
    Vec3 worldFacePt = tfB.pos + tfB.rot.rotate(localCenter + localOutN * facePen);
    res.hit = true;
    res.normal = worldN;
    addManifoldPoint(res, worldFacePt, depth, faceId);
    return res;
}

// --- 4. Box - Plane (A = Box, B = Plane) ---
ManifoldResult collideBoxPlane(const Fixture* fBox, const FixtureTransform& tfBox,
                               const Fixture* fPlane, const FixtureTransform& tfP,
                               float margin) {
    ManifoldResult res;
    Vec3 planeN = getPlaneWorldNormal(fPlane, tfP);
    Vec3 h = fBox->getHalfExtents();

    Vec3 ax = matCol(tfBox.R, 0) * h.x;
    Vec3 ay = matCol(tfBox.R, 1) * h.y;
    Vec3 az = matCol(tfBox.R, 2) * h.z;

    float centerDist = (tfBox.pos - tfP.pos).dot(planeN);
    float projectedRadius = std::fabs(ax.dot(planeN)) + std::fabs(ay.dot(planeN)) + std::fabs(az.dot(planeN));
    if (centerDist - projectedRadius > margin) return res;

    RawContactPoint candidates[8];
    int candCount = 0;
    for (int i = 0; i < 8; ++i) {
        float sx = (i & 1) ? 1.0f : -1.0f;
        float sy = (i & 2) ? 1.0f : -1.0f;
        float sz = (i & 4) ? 1.0f : -1.0f;
        Vec3 v = tfBox.pos + ax * sx + ay * sy + az * sz;
        float dist = (v - tfP.pos).dot(planeN);
        float depth = -dist;
        if (depth >= -margin) {
            Vec3 contactPt = v + planeN * (0.5f * depth);
            candidates[candCount++] = {contactPt, depth, static_cast<uint32_t>(100 + i)};
        }
    }

    if (candCount == 0) return res;
    res.hit = true;
    res.normal = -planeN; // A (Box) -> B (Plane)
    reduceManifoldPoints(candidates, candCount, res.normal, res);
    return res;
}

// --- 5. Box - Box (15-axis SAT + Sutherland-Hodgman face clipping -> 4-pt manifold) ---
struct ClipVertex {
    Vec3 pos;
    uint32_t id; // Low byte: incoming edge/vertex tag, next byte: outgoing edge tag
};

using ClipPoly = SmallBuffer<ClipVertex, 32>;

void clipPolygonAgainstPlane(const ClipPoly& poly,
                             const Vec3& planeNormal,
                             float planeOffset,
                             uint32_t planeEdgeTag,
                             ClipPoly& out) {
    out.clear();
    const int n = poly.size();
    if (n == 0) return;

    const uint32_t tag = planeEdgeTag & 0xFFu;
    for (int i = 0; i < n; ++i) {
        const ClipVertex& a = poly[i];
        const ClipVertex& b = poly[(i + 1) % n];
        float da = planeNormal.dot(a.pos) - planeOffset;
        float db = planeNormal.dot(b.pos) - planeOffset;

        bool aIn = da <= 1e-5f;
        bool bIn = db <= 1e-5f;

        if (aIn && bIn) {
            out.push_back(b);
        } else if (aIn && !bIn) {
            float t = da / (da - db);
            // Exiting plane: incoming edge is (a->b) == a.outEdge (or a.id low byte), outgoing edge is planeEdgeTag
            uint32_t inEdge = ((a.id >> 8) & 0xFFu) ? ((a.id >> 8) & 0xFFu) : (a.id & 0xFFu);
            out.push_back({a.pos + (b.pos - a.pos) * t, (tag << 8) | inEdge});
        } else if (!aIn && bIn) {
            float t = da / (da - db);
            // Entering plane: incoming edge is planeEdgeTag, outgoing edge is (a->b) == b.inEdge
            uint32_t outEdge = b.id & 0xFFu;
            out.push_back({a.pos + (b.pos - a.pos) * t, (outEdge << 8) | tag});
            out.push_back(b);
        }
    }
}

void buildIncidentFace(const FixtureTransform& tf, const Vec3& h, const Vec3& refNormal,
                       ClipPoly& outVerts, uint32_t& outFaceIdx) {
    Vec3 axes[3] = {matCol(tf.R, 0), matCol(tf.R, 1), matCol(tf.R, 2)};
    int bestAxis = 0;
    float minDot = std::numeric_limits<float>::infinity();
    bool positive = true;

    for (int i = 0; i < 3; ++i) {
        float d = axes[i].dot(refNormal);
        if (d < minDot) { minDot = d; bestAxis = i; positive = true; }
        if (-d < minDot) { minDot = -d; bestAxis = i; positive = false; }
    }

    int uAxis = (bestAxis + 1) % 3;
    int vAxis = (bestAxis + 2) % 3;
    float sign = positive ? 1.0f : -1.0f;
    outFaceIdx = static_cast<uint32_t>(bestAxis * 2 + (positive ? 0 : 1));

    Vec3 faceCenter = tf.pos + axes[bestAxis] * (sign * vecComp(h, bestAxis));
    Vec3 u = axes[uAxis] * vecComp(h, uAxis);
    Vec3 v = axes[vAxis] * vecComp(h, vAxis);

    // Incident edges 1..4 connect v0->v1 (1), v1->v2 (2), v2->v3 (3), v3->v0 (4);
    // vertex id packs (outEdge << 8) | inEdge (non-zero bytes).
    outVerts.clear();
    outVerts.push_back({faceCenter - u - v, (1u << 8) | 4u});
    outVerts.push_back({faceCenter + u - v, (2u << 8) | 1u});
    outVerts.push_back({faceCenter + u + v, (3u << 8) | 2u});
    outVerts.push_back({faceCenter - u + v, (4u << 8) | 3u});
}

Vec3 closestPointsOnSegments(const Vec3& p1, const Vec3& d1, float halfLen1,
                             const Vec3& p2, const Vec3& d2, float halfLen2) {
    Vec3 r = p1 - p2;
    float b = d1.dot(d2);
    float c = d1.dot(r);
    float f = d2.dot(r);
    float denom = 1.0f - b * b;

    float s = 0.0f, t = 0.0f;
    if (denom > 1e-6f) {
        s = std::clamp((b * f - c) / denom, -halfLen1, halfLen1);
    }
    t = std::clamp(b * s + f, -halfLen2, halfLen2);
    s = std::clamp(b * t - c, -halfLen1, halfLen1);

    Vec3 c1 = p1 + d1 * s;
    Vec3 c2 = p2 + d2 * t;
    return (c1 + c2) * 0.5f;
}

ManifoldResult collideBoxBox(const Fixture* fA, const FixtureTransform& tfA,
                             const Fixture* fB, const FixtureTransform& tfB,
                             float margin) {
    ManifoldResult res;
    Vec3 hA = fA->getHalfExtents();
    Vec3 hB = fB->getHalfExtents();
    Vec3 axA[3] = {matCol(tfA.R, 0), matCol(tfA.R, 1), matCol(tfA.R, 2)};
    Vec3 axB[3] = {matCol(tfB.R, 0), matCol(tfB.R, 1), matCol(tfB.R, 2)};

    Vec3 toB = tfB.pos - tfA.pos;

    float bestPen = std::numeric_limits<float>::infinity();
    int bestCode = -1; // 0..2: face A, 3..5: face B, 6..14: edge i x j
    Vec3 bestAxis{0.0f, 1.0f, 0.0f};

    auto projectBox = [](const Vec3 ax[3], const Vec3& h, const Vec3& axis) -> float {
        return std::fabs(ax[0].dot(axis)) * h.x +
               std::fabs(ax[1].dot(axis)) * h.y +
               std::fabs(ax[2].dot(axis)) * h.z;
    };

    // Face axes of A (0..2)
    for (int i = 0; i < 3; ++i) {
        Vec3 axis = axA[i];
        float rA = vecComp(hA, i);
        float rB = projectBox(axB, hB, axis);
        float dist = std::fabs(toB.dot(axis));
        float pen = (rA + rB) - dist;
        if (pen < -margin) return res;
        if (pen < bestPen) {
            bestPen = pen;
            bestCode = i;
            bestAxis = (toB.dot(axis) >= 0.0f) ? axis : -axis;
        }
    }

    // Face axes of B (3..5)
    for (int i = 0; i < 3; ++i) {
        Vec3 axis = axB[i];
        float rA = projectBox(axA, hA, axis);
        float rB = vecComp(hB, i);
        float dist = std::fabs(toB.dot(axis));
        float pen = (rA + rB) - dist;
        if (pen < -margin) return res;
        if (pen < bestPen - 1e-3f) {
            bestPen = pen;
            bestCode = 3 + i;
            bestAxis = (toB.dot(axis) >= 0.0f) ? axis : -axis;
        }
    }

    // Edge-edge cross axes (6..14)
    // Prefer face axes over edge-edge axes consistently for both positive and negative (speculative) pen
    for (int i = 0; i < 3; ++i) {
        for (int j = 0; j < 3; ++j) {
            Vec3 raw = axA[i].cross(axB[j]);
            float lenSq = raw.magnitudeSquared();
            if (lenSq < 1e-6f) continue; // Parallel edges
            Vec3 axis = raw * (1.0f / std::sqrt(lenSq));
            float rA = projectBox(axA, hA, axis);
            float rB = projectBox(axB, hB, axis);
            float dist = std::fabs(toB.dot(axis));
            float pen = (rA + rB) - dist;
            if (pen < -margin) return res;
            float biasedPen = pen + 0.002f + 0.02f * std::max(0.0f, pen);
            if (biasedPen < bestPen) {
                bestPen = pen;
                bestCode = 6 + i * 3 + j;
                bestAxis = (toB.dot(axis) >= 0.0f) ? axis : -axis;
            }
        }
    }

    if (bestCode < 0) return res;
    res.hit = true;
    res.normal = bestAxis; // Points from A to B

    // Edge-edge contact
    if (bestCode >= 6) {
        int edgeCode = bestCode - 6;
        int eA = edgeCode / 3;
        int eB = edgeCode % 3;

        Vec3 pA = tfA.pos;
        for (int k = 0; k < 3; ++k) {
            if (k == eA) continue;
            float s = (axA[k].dot(bestAxis) >= 0.0f) ? 1.0f : -1.0f;
            pA += axA[k] * (s * vecComp(hA, k));
        }
        Vec3 pB = tfB.pos;
        for (int k = 0; k < 3; ++k) {
            if (k == eB) continue;
            float s = (axB[k].dot(bestAxis) >= 0.0f) ? -1.0f : 1.0f;
            pB += axB[k] * (s * vecComp(hB, k));
        }

        Vec3 pt = closestPointsOnSegments(pA, axA[eA], vecComp(hA, eA),
                                          pB, axB[eB], vecComp(hB, eB));
        addManifoldPoint(res, pt, bestPen, static_cast<uint32_t>(1000 + bestCode));
        return res;
    }

    // Face-face contact via Sutherland-Hodgman clipping
    const bool refIsA = (bestCode < 3);
    const FixtureTransform& tfRef = refIsA ? tfA : tfB;
    const FixtureTransform& tfInc = refIsA ? tfB : tfA;
    const Vec3& hRef = refIsA ? hA : hB;
    const Vec3& hInc = refIsA ? hB : hA;
    const int refAxisIdx = refIsA ? bestCode : (bestCode - 3);
    // Outward normal of reference face
    const Vec3 refNormal = refIsA ? bestAxis : -bestAxis;

    ClipPoly polyA, polyB;
    uint32_t incFaceIdx = 0;
    buildIncidentFace(tfInc, hInc, refNormal, polyA, incFaceIdx);

    Vec3 refAxes[3] = {matCol(tfRef.R, 0), matCol(tfRef.R, 1), matCol(tfRef.R, 2)};
    int uAxis = (refAxisIdx + 1) % 3;
    int vAxis = (refAxisIdx + 2) % 3;
    Vec3 refFaceCenter = tfRef.pos + refNormal * vecComp(hRef, refAxisIdx);

    // Clip incident quad against the 4 side planes of the reference face (tags 16..19 distinct from incident edges 1..4)
    clipPolygonAgainstPlane(polyA,  refAxes[uAxis],  refAxes[uAxis].dot(refFaceCenter) + vecComp(hRef, uAxis), 16u, polyB);
    clipPolygonAgainstPlane(polyB, -refAxes[uAxis], -refAxes[uAxis].dot(refFaceCenter) + vecComp(hRef, uAxis), 17u, polyA);
    clipPolygonAgainstPlane(polyA,  refAxes[vAxis],  refAxes[vAxis].dot(refFaceCenter) + vecComp(hRef, vAxis), 18u, polyB);
    clipPolygonAgainstPlane(polyB, -refAxes[vAxis], -refAxes[vAxis].dot(refFaceCenter) + vecComp(hRef, vAxis), 19u, polyA);

    float refPlaneOffset = refNormal.dot(refFaceCenter);
    SmallBuffer<RawContactPoint, 16> candidates;
    for (const auto& cv : polyA) {
        float dist = refNormal.dot(cv.pos) - refPlaneOffset;
        float depth = -dist;
        if (depth >= -margin) {
            // Project onto reference plane midpoint for balanced torque arms
            Vec3 contactPt = cv.pos + refNormal * (0.5f * depth);
            uint32_t key = (static_cast<uint32_t>(bestCode) << 24) |
                           ((incFaceIdx & 0xFFu) << 16) |
                           (cv.id & 0xFFFFu);
            candidates.push_back({contactPt, depth, key});
        }
    }

    if (candidates.empty()) {
        res.hit = false;
        return res;
    }

    reduceManifoldPoints(candidates.data(), candidates.size(), res.normal, res);
    return res;
}

// --- 6. Analytical Convex-vs-Plane (Capsule, Cylinder, ConvexHull) ---
ManifoldResult collideCapsulePlane(const Fixture* fCap, const FixtureTransform& tfC,
                                   const Fixture* fPlane, const FixtureTransform& tfP,
                                   float margin) {
    ManifoldResult res;
    Vec3 planeN = getPlaneWorldNormal(fPlane, tfP);
    float r = fCap->getRadius();
    float hh = fCap->getHalfHeight();
    Vec3 axis = tfC.rot.rotate({0.0f, hh, 0.0f});
    Vec3 ends[2] = {tfC.pos - axis, tfC.pos + axis};

    for (int i = 0; i < 2; ++i) {
        float dist = (ends[i] - tfP.pos).dot(planeN);
        float depth = r - dist;
        if (depth >= -margin) {
            Vec3 contactPt = ends[i] - planeN * (r - 0.5f * depth);
            addManifoldPoint(res, contactPt, depth, static_cast<uint32_t>(200 + i));
        }
    }
    if (res.count > 0) {
        res.hit = true;
        res.normal = -planeN; // A (Capsule) -> B (Plane)
    }
    return res;
}

ManifoldResult collideCylinderPlane(const Fixture* fCyl, const FixtureTransform& tfC,
                                    const Fixture* fPlane, const FixtureTransform& tfP,
                                    float margin) {
    ManifoldResult res;
    Vec3 planeN = getPlaneWorldNormal(fPlane, tfP);
    float r = fCyl->getRadius();
    float hh = fCyl->getHalfHeight();
    Vec3 up = tfC.rot.rotate({0.0f, 1.0f, 0.0f}).normalized();
    float dotUp = up.dot(planeN);

    // Project -planeN into the cylinder's radial plane (orthogonal to up)
    Vec3 radial = -planeN + up * dotUp;
    float radLenSq = radial.magnitudeSquared();

    if (std::fabs(dotUp) > 0.995f) {
        // Cap is nearly parallel to the plane: emit a balanced 4-point rim manifold on the facing cap
        float capSign = (dotUp >= 0.0f) ? -1.0f : 1.0f;
        Vec3 capCenter = tfC.pos + up * (capSign * hh);
        Vec3 b1, b2;
        if (radLenSq > 1e-10f) {
            b1 = radial * (1.0f / std::sqrt(radLenSq));
            b2 = up.cross(b1).normalized();
        } else {
            b1 = tfC.rot.rotate({1.0f, 0.0f, 0.0f});
            b2 = tfC.rot.rotate({0.0f, 0.0f, 1.0f});
        }
        Vec3 offsets[4] = {b1 * r, b2 * r, -b1 * r, -b2 * r};
        uint32_t capBase = (capSign < 0.0f) ? 300u : 304u;
        for (int k = 0; k < 4; ++k) {
            Vec3 pt = capCenter + offsets[k];
            float depth = -(pt - tfP.pos).dot(planeN);
            if (depth >= -margin) {
                addManifoldPoint(res, pt + planeN * (0.5f * depth), depth, capBase + static_cast<uint32_t>(k));
            }
        }
    } else {
        // Tilted or horizontal cylinder: exact deepest rim point on each cap along radialDir
        Vec3 radialDir = radial * (1.0f / std::sqrt(radLenSq));
        for (int cap = 0; cap < 2; ++cap) {
            Vec3 capCenter = tfC.pos + up * (cap == 0 ? -hh : hh);
            Vec3 pt = capCenter + radialDir * r;
            float depth = -(pt - tfP.pos).dot(planeN);
            if (depth >= -margin) {
                addManifoldPoint(res, pt + planeN * (0.5f * depth), depth, 310u + static_cast<uint32_t>(cap));
            }
        }
    }

    if (res.count > 0) {
        res.hit = true;
        res.normal = -planeN; // A (Cylinder) -> B (Plane)
    }
    return res;
}

ManifoldResult collideConvexHullPlane(const Fixture* fHull, const FixtureTransform& tfH,
                                      const Fixture* fPlane, const FixtureTransform& tfP,
                                      float margin) {
    ManifoldResult res;
    const auto* entry = fHull->world.shapePool.get(fHull->shapeHandle);
    if (!entry || entry->kind != PooledShapeKind::CONVEX_HULL || entry->hull.vertices.empty()) return res;

    Vec3 planeN = getPlaneWorldNormal(fPlane, tfP);
    SmallBuffer<RawContactPoint, 32> candidates;
    const auto& verts = entry->hull.vertices;
    for (size_t i = 0; i < verts.size(); ++i) {
        Vec3 wv = tfH.pos + tfH.rot.rotate(verts[i]);
        float depth = -(wv - tfP.pos).dot(planeN);
        if (depth >= -margin) {
            candidates.push_back({wv + planeN * (0.5f * depth), depth, static_cast<uint32_t>(400 + i)});
        }
    }
    if (candidates.empty()) return res;
    res.hit = true;
    res.normal = -planeN;
    reduceManifoldPoints(candidates.data(), candidates.size(), res.normal, res);
    return res;
}

// --- 7. General 3D Convex Support + GJK + EPA ---
struct ConvexSupport {
    const Fixture* fixture = nullptr;
    FixtureTransform tf;
    bool isTriangle = false;
    Vec3 tri[3] = {};

    Vec3 center() const {
        if (isTriangle) return (tri[0] + tri[1] + tri[2]) * (1.0f / 3.0f);
        return tf.pos;
    }

    Vec3 support(const Vec3& worldDir) const {
        if (isTriangle) {
            float d0 = tri[0].dot(worldDir);
            float d1 = tri[1].dot(worldDir);
            float d2 = tri[2].dot(worldDir);
            if (d0 >= d1 && d0 >= d2) return tri[0];
            if (d1 >= d2) return tri[1];
            return tri[2];
        }

        Vec3 dir = tf.rot.inverseRotate(worldDir);
        Vec3 localPt{};
        switch (fixture->shape) {
            case ObjectShape::POINT: {
                localPt = {0.0f, 0.0f, 0.0f};
                break;
            }
            case ObjectShape::SPHERE: {
                float len = dir.magnitude();
                float r = fixture->getRadius();
                localPt = (len > 1e-8f) ? (dir * (r / len)) : Vec3{r, 0.0f, 0.0f};
                break;
            }
            case ObjectShape::BOX: {
                Vec3 h = fixture->getHalfExtents();
                localPt = {
                    dir.x >= 0.0f ? h.x : -h.x,
                    dir.y >= 0.0f ? h.y : -h.y,
                    dir.z >= 0.0f ? h.z : -h.z
                };
                break;
            }
            case ObjectShape::CAPSULE: {
                float r = fixture->getRadius();
                float hh = fixture->getHalfHeight();
                float len = dir.magnitude();
                Vec3 sph = (len > 1e-8f) ? (dir * (r / len)) : Vec3{0.0f, r, 0.0f};
                localPt = sph + Vec3{0.0f, dir.y >= 0.0f ? hh : -hh, 0.0f};
                break;
            }
            case ObjectShape::CYLINDER: {
                float r = fixture->getRadius();
                float hh = fixture->getHalfHeight();
                float radLen = std::sqrt(dir.x * dir.x + dir.z * dir.z);
                float sx = (radLen > 1e-8f) ? (dir.x * (r / radLen)) : r;
                float sz = (radLen > 1e-8f) ? (dir.z * (r / radLen)) : 0.0f;
                localPt = {sx, dir.y >= 0.0f ? hh : -hh, sz};
                break;
            }
            case ObjectShape::CONVEX_HULL: {
                const auto* entry = fixture->world.shapePool.get(fixture->shapeHandle);
                if (entry && entry->kind == PooledShapeKind::CONVEX_HULL && !entry->hull.vertices.empty()) {
                    const auto& verts = entry->hull.vertices;
                    float bestDot = -std::numeric_limits<float>::infinity();
                    size_t bestIdx = 0;
                    for (size_t i = 0; i < verts.size(); ++i) {
                        float d = verts[i].dot(dir);
                        if (d > bestDot) { bestDot = d; bestIdx = i; }
                    }
                    localPt = verts[bestIdx];
                }
                break;
            }
            default:
                break;
        }
        return tf.pos + tf.rot.rotate(localPt);
    }
};

struct MinkowskiVertex {
    Vec3 p;  // pA - pB
    Vec3 pA;
    Vec3 pB;
};

MinkowskiVertex minkowskiSupport(const ConvexSupport& a, const ConvexSupport& b, const Vec3& dir) {
    Vec3 pA = a.support(dir);
    Vec3 pB = b.support(-dir);
    return {pA - pB, pA, pB};
}

struct GjkSimplex {
    MinkowskiVertex v[4];
    int count = 0;
    void pushFront(const MinkowskiVertex& mv) {
        for (int i = std::min(count, 3); i > 0; --i) v[i] = v[i - 1];
        v[0] = mv;
        if (count < 4) ++count;
    }
};

bool updateSimplex(GjkSimplex& s, Vec3& dir) {
    if (s.count == 2) {
        Vec3 ab = s.v[1].p - s.v[0].p;
        Vec3 ao = -s.v[0].p;
        if (ab.dot(ao) > 0.0f) {
            dir = ab.cross(ao).cross(ab);
            if (dir.magnitudeSquared() < 1e-12f) {
                dir = std::fabs(ab.x) < 0.9f ? ab.cross({1, 0, 0}) : ab.cross({0, 1, 0});
            }
        } else {
            s.count = 1;
            dir = ao;
        }
        return false;
    }
    if (s.count == 3) {
        Vec3 ab = s.v[1].p - s.v[0].p;
        Vec3 ac = s.v[2].p - s.v[0].p;
        Vec3 ao = -s.v[0].p;
        Vec3 abc = ab.cross(ac);

        if (abc.cross(ac).dot(ao) > 0.0f) {
            if (ac.dot(ao) > 0.0f) {
                s.v[1] = s.v[2];
                s.count = 2;
                dir = ac.cross(ao).cross(ac);
            } else {
                s.count = 2;
                return updateSimplex(s, dir);
            }
        } else if (ab.cross(abc).dot(ao) > 0.0f) {
            s.count = 2;
            return updateSimplex(s, dir);
        } else {
            if (abc.dot(ao) > 0.0f) {
                dir = abc;
            } else {
                std::swap(s.v[1], s.v[2]);
                dir = -abc;
            }
        }
        return false;
    }
    if (s.count == 4) {
        Vec3 ab = s.v[1].p - s.v[0].p;
        Vec3 ac = s.v[2].p - s.v[0].p;
        Vec3 ad = s.v[3].p - s.v[0].p;
        Vec3 ao = -s.v[0].p;

        Vec3 abc = ab.cross(ac);
        Vec3 acd = ac.cross(ad);
        Vec3 adb = ad.cross(ab);

        if (abc.dot(ao) > 0.0f) {
            s.count = 3;
            return updateSimplex(s, dir);
        }
        if (acd.dot(ao) > 0.0f) {
            s.v[1] = s.v[2];
            s.v[2] = s.v[3];
            s.count = 3;
            return updateSimplex(s, dir);
        }
        if (adb.dot(ao) > 0.0f) {
            s.v[2] = s.v[1];
            s.v[1] = s.v[3];
            s.count = 3;
            return updateSimplex(s, dir);
        }
        return true; // Origin enclosed!
    }
    return false;
}

Vec3 closestPointOnTriangleSimplex(GjkSimplex& s, float w[4]) {
    const MinkowskiVertex va = s.v[0];
    const MinkowskiVertex vb = s.v[1];
    const MinkowskiVertex vc = s.v[2];
    const Vec3 a = va.p, b = vb.p, c = vc.p;
    const Vec3 ab = b - a;
    const Vec3 ac = c - a;
    const Vec3 ap = -a;
    const float d1 = ab.dot(ap);
    const float d2 = ac.dot(ap);
    if (d1 <= 0.0f && d2 <= 0.0f) {
        s.count = 1; s.v[0] = va; w[0] = 1.0f;
        return a;
    }

    const Vec3 bp = -b;
    const float d3 = ab.dot(bp);
    const float d4 = ac.dot(bp);
    if (d3 >= 0.0f && d4 <= d3) {
        s.count = 1; s.v[0] = vb; w[0] = 1.0f;
        return b;
    }

    const float vcDet = d1 * d4 - d3 * d2;
    if (vcDet <= 0.0f && d1 >= 0.0f && d3 <= 0.0f) {
        float t = d1 / (d1 - d3);
        s.count = 2; s.v[0] = va; s.v[1] = vb;
        w[0] = 1.0f - t; w[1] = t;
        return a + ab * t;
    }

    const Vec3 cp = -c;
    const float d5 = ab.dot(cp);
    const float d6 = ac.dot(cp);
    if (d6 >= 0.0f && d5 <= d6) {
        s.count = 1; s.v[0] = vc; w[0] = 1.0f;
        return c;
    }

    const float vbDet = d5 * d2 - d1 * d6;
    if (vbDet <= 0.0f && d2 >= 0.0f && d6 <= 0.0f) {
        float t = d2 / (d2 - d6);
        s.count = 2; s.v[0] = va; s.v[1] = vc;
        w[0] = 1.0f - t; w[1] = t;
        return a + ac * t;
    }

    const float vaDet = d3 * d6 - d5 * d4;
    if (vaDet <= 0.0f && (d4 - d3) >= 0.0f && (d5 - d6) >= 0.0f) {
        float t = (d4 - d3) / ((d4 - d3) + (d5 - d6));
        s.count = 2; s.v[0] = vb; s.v[1] = vc;
        w[0] = 1.0f - t; w[1] = t;
        return b + (c - b) * t;
    }

    const float denom = 1.0f / (vaDet + vbDet + vcDet);
    const float bw = vbDet * denom;
    const float cw = vcDet * denom;
    const float aw = 1.0f - bw - cw;
    s.count = 3; s.v[0] = va; s.v[1] = vb; s.v[2] = vc;
    w[0] = aw; w[1] = bw; w[2] = cw;
    return a * aw + b * bw + c * cw;
}

Vec3 closestPointOnSimplex(GjkSimplex& s, float w[4]) {
    if (s.count == 1) {
        w[0] = 1.0f;
        return s.v[0].p;
    }
    if (s.count == 2) {
        const Vec3 a = s.v[0].p;
        const Vec3 b = s.v[1].p;
        const Vec3 ab = b - a;
        const float lenSq = ab.magnitudeSquared();
        if (lenSq < 1e-12f) {
            s.count = 1;
            w[0] = 1.0f;
            return a;
        }
        float t = (-a).dot(ab) / lenSq;
        if (t <= 0.0f) {
            s.count = 1;
            w[0] = 1.0f;
            return a;
        }
        if (t >= 1.0f) {
            s.v[0] = s.v[1];
            s.count = 1;
            w[0] = 1.0f;
            return b;
        }
        w[0] = 1.0f - t;
        w[1] = t;
        return a + ab * t;
    }
    if (s.count == 3) {
        return closestPointOnTriangleSimplex(s, w);
    }
    // Tetrahedron (count == 4): check origin against each outward-facing triangle
    static const int faceIdx[4][4] = {
        {0, 1, 2, 3},
        {0, 2, 3, 1},
        {0, 3, 1, 2},
        {1, 3, 2, 0}
    };
    bool outsideAny = false;
    float bestDistSq = std::numeric_limits<float>::infinity();
    Vec3 bestPt{};
    GjkSimplex bestSimplex;
    float bestW[4] = {1.0f, 0.0f, 0.0f, 0.0f};

    for (int f = 0; f < 4; ++f) {
        int i0 = faceIdx[f][0], i1 = faceIdx[f][1], i2 = faceIdx[f][2], iOpp = faceIdx[f][3];
        Vec3 n = (s.v[i1].p - s.v[i0].p).cross(s.v[i2].p - s.v[i0].p);
        if (n.dot(s.v[iOpp].p - s.v[i0].p) > 0.0f) n = -n;
        if (n.dot(-s.v[i0].p) > 0.0f) {
            outsideAny = true;
            GjkSimplex tri;
            tri.count = 3;
            tri.v[0] = s.v[i0];
            tri.v[1] = s.v[i1];
            tri.v[2] = s.v[i2];
            float tw[4] = {};
            Vec3 q = closestPointOnTriangleSimplex(tri, tw);
            float d2 = q.magnitudeSquared();
            if (d2 < bestDistSq) {
                bestDistSq = d2;
                bestPt = q;
                bestSimplex = tri;
                for (int k = 0; k < 4; ++k) bestW[k] = tw[k];
            }
        }
    }
    if (!outsideAny) {
        return {0.0f, 0.0f, 0.0f};
    }
    s = bestSimplex;
    for (int k = 0; k < 4; ++k) w[k] = bestW[k];
    return bestPt;
}

bool runGjkDistance(const ConvexSupport& a, const ConvexSupport& b,
                    const MinkowskiVertex& seed, float margin,
                    Vec3& outNormalAB, Vec3& outContactPt, float& outDepth) {
    GjkSimplex simplex;
    simplex.count = 1;
    simplex.v[0] = seed;
    float w[4] = {1.0f, 0.0f, 0.0f, 0.0f};
    Vec3 q = seed.p;

    for (int iter = 0; iter < 32; ++iter) {
        q = closestPointOnSimplex(simplex, w);
        float distSq = q.magnitudeSquared();
        if (distSq < 1e-12f) return false;
        float dist = std::sqrt(distSq);

        Vec3 searchDir = -q;
        MinkowskiVertex next = minkowskiSupport(a, b, searchDir);

        // Lower bound on separating distance along q / dist: if > margin, separated beyond speculative margin
        if (next.p.dot(q) > margin * dist) {
            return false;
        }

        bool duplicate = false;
        for (int i = 0; i < simplex.count; ++i) {
            if ((next.p - simplex.v[i].p).magnitudeSquared() < 1e-10f) {
                duplicate = true;
                break;
            }
        }
        float progress = (next.p - q).dot(searchDir);
        if (duplicate || progress <= 1e-5f * distSq + 1e-7f) {
            break;
        }

        if (simplex.count < 4) {
            simplex.v[simplex.count++] = next;
        } else {
            break;
        }
    }

    float distSq = q.magnitudeSquared();
    if (distSq < 1e-12f) return false;
    float dist = std::sqrt(distSq);
    if (dist > margin) return false;

    Vec3 ptA{}, ptB{};
    for (int i = 0; i < simplex.count; ++i) {
        ptA += simplex.v[i].pA * w[i];
        ptB += simplex.v[i].pB * w[i];
    }
    // q = ptA - ptB; unit normal A -> B is (ptB - ptA) / dist = -q / dist
    outNormalAB = (-q) * (1.0f / dist);
    outContactPt = (ptA + ptB) * 0.5f;
    outDepth = -dist;
    return true;
}

void buildSupportFace(const ConvexSupport& s, const Vec3& worldDir,
                      ClipPoly& outPoly,
                      Vec3& outFaceNormal, uint32_t& outFaceId) {
    outPoly.clear();
    outFaceNormal = worldDir;
    outFaceId = 0u;

    if (s.isTriangle) {
        Vec3 n = (s.tri[1] - s.tri[0]).cross(s.tri[2] - s.tri[0]);
        float nLen = n.magnitude();
        if (nLen > 1e-6f) {
            n *= (1.0f / nLen);
            if (n.dot(worldDir) < 0.0f) {
                n = -n;
                outPoly.push_back({s.tri[0], 0u});
                outPoly.push_back({s.tri[2], 2u});
                outPoly.push_back({s.tri[1], 1u});
            } else {
                outPoly.push_back({s.tri[0], 0u});
                outPoly.push_back({s.tri[1], 1u});
                outPoly.push_back({s.tri[2], 2u});
            }
            outFaceNormal = n;
            outFaceId = 1u;
        }
        return;
    }
    if (!s.fixture) return;

    Vec3 ld = s.tf.rot.inverseRotate(worldDir);
    float ldLen = ld.magnitude();
    if (ldLen > 1e-8f) ld *= (1.0f / ldLen);

    switch (s.fixture->shape) {
        case ObjectShape::BOX: {
            Vec3 h = s.fixture->getHalfExtents();
            Vec3 axes[3] = {matCol(s.tf.R, 0), matCol(s.tf.R, 1), matCol(s.tf.R, 2)};
            int bestAxis = 0;
            float maxDot = -std::numeric_limits<float>::infinity();
            bool positive = true;
            for (int i = 0; i < 3; ++i) {
                float d = axes[i].dot(worldDir);
                if (d > maxDot) { maxDot = d; bestAxis = i; positive = true; }
                if (-d > maxDot) { maxDot = -d; bestAxis = i; positive = false; }
            }
            int uAxis = (bestAxis + 1) % 3;
            int vAxis = (bestAxis + 2) % 3;
            float sign = positive ? 1.0f : -1.0f;
            outFaceId = static_cast<uint32_t>(bestAxis * 2 + (positive ? 0 : 1));
            outFaceNormal = axes[bestAxis] * sign;
            Vec3 fc = s.tf.pos + outFaceNormal * vecComp(h, bestAxis);
            Vec3 u = axes[uAxis] * vecComp(h, uAxis);
            Vec3 v = axes[vAxis] * vecComp(h, vAxis);
            if (positive) {
                outPoly.push_back({fc - u - v, (outFaceId << 4) | 0u});
                outPoly.push_back({fc + u - v, (outFaceId << 4) | 1u});
                outPoly.push_back({fc + u + v, (outFaceId << 4) | 2u});
                outPoly.push_back({fc - u + v, (outFaceId << 4) | 3u});
            } else {
                outPoly.push_back({fc - u - v, (outFaceId << 4) | 0u});
                outPoly.push_back({fc - u + v, (outFaceId << 4) | 3u});
                outPoly.push_back({fc + u + v, (outFaceId << 4) | 2u});
                outPoly.push_back({fc + u - v, (outFaceId << 4) | 1u});
            }
            break;
        }
        case ObjectShape::CYLINDER: {
            float r = s.fixture->getRadius();
            float hh = s.fixture->getHalfHeight();
            if (std::fabs(ld.y) > 0.70710678f) {
                float sign = ld.y >= 0.0f ? 1.0f : -1.0f;
                outFaceNormal = s.tf.rot.rotate({0.0f, sign, 0.0f}).normalized();
                outFaceId = (sign > 0.0f) ? 10u : 11u;
                constexpr int N = 8;
                constexpr float TWO_PI = 6.28318530718f;
                for (int k = 0; k < N; ++k) {
                    float a = (TWO_PI * static_cast<float>(k)) / static_cast<float>(N);
                    Vec3 lp = (sign > 0.0f)
                        ? Vec3{r * std::sin(a), hh, r * std::cos(a)}
                        : Vec3{r * std::cos(a), -hh, r * std::sin(a)};
                    outPoly.push_back({s.tf.pos + s.tf.rot.rotate(lp), (outFaceId << 4) | static_cast<uint32_t>(k)});
                }
            } else {
                float radLen = std::sqrt(ld.x * ld.x + ld.z * ld.z);
                float rx = (radLen > 1e-6f) ? (ld.x / radLen) : 1.0f;
                float rz = (radLen > 1e-6f) ? (ld.z / radLen) : 0.0f;
                outFaceNormal = s.tf.rot.rotate({rx, 0.0f, rz}).normalized();
                outFaceId = 12u;
                outPoly.push_back({s.tf.pos + s.tf.rot.rotate({r * rx, -hh, r * rz}), (outFaceId << 4) | 0u});
                outPoly.push_back({s.tf.pos + s.tf.rot.rotate({r * rx,  hh, r * rz}), (outFaceId << 4) | 1u});
            }
            break;
        }
        case ObjectShape::CAPSULE: {
            float r = s.fixture->getRadius();
            float hh = s.fixture->getHalfHeight();
            if (std::fabs(ld.y) <= 0.70710678f && hh > 1e-5f) {
                float radLen = std::sqrt(ld.x * ld.x + ld.z * ld.z);
                float rx = (radLen > 1e-6f) ? (ld.x / radLen) : 1.0f;
                float rz = (radLen > 1e-6f) ? (ld.z / radLen) : 0.0f;
                outFaceNormal = s.tf.rot.rotate({rx, 0.0f, rz}).normalized();
                outFaceId = 13u;
                outPoly.push_back({s.tf.pos + s.tf.rot.rotate({r * rx, -hh, r * rz}), (outFaceId << 4) | 0u});
                outPoly.push_back({s.tf.pos + s.tf.rot.rotate({r * rx,  hh, r * rz}), (outFaceId << 4) | 1u});
            }
            break;
        }
        case ObjectShape::CONVEX_HULL: {
            const auto* entry = s.fixture->world.shapePool.get(s.fixture->shapeHandle);
            if (!entry || entry->kind != PooledShapeKind::CONVEX_HULL || entry->hull.vertices.empty()) break;
            const auto& verts = entry->hull.vertices;
            float maxDot = -std::numeric_limits<float>::infinity();
            for (const auto& v : verts) {
                maxDot = std::max(maxDot, v.dot(ld));
            }
            float tol = std::max(1e-3f, 2e-3f * entry->hull.boundingRadius);
            struct FaceVert { Vec3 w; uint32_t idx; float u, v; };
            SmallBuffer<FaceVert, 32> coplanar;
            for (size_t i = 0; i < verts.size(); ++i) {
                if (verts[i].dot(ld) >= maxDot - tol) {
                    coplanar.push_back({s.tf.pos + s.tf.rot.rotate(verts[i]), static_cast<uint32_t>(i), 0.0f, 0.0f});
                }
            }
            if (coplanar.size() == 2) {
                outFaceId = 20u + (coplanar[0].idx & 0xFu);
                outPoly.push_back({coplanar[0].w, coplanar[0].idx});
                outPoly.push_back({coplanar[1].w, coplanar[1].idx});
            } else if (coplanar.size() >= 3) {
                Vec3 ref = (std::fabs(worldDir.x) < 0.8f) ? Vec3{1.0f, 0.0f, 0.0f} : Vec3{0.0f, 1.0f, 0.0f};
                Vec3 t1 = ref.cross(worldDir).normalized();
                Vec3 t2 = worldDir.cross(t1).normalized();
                Vec3 centroid{};
                for (const auto& fv : coplanar) centroid += fv.w;
                centroid *= (1.0f / static_cast<float>(coplanar.size()));
                for (auto& fv : coplanar) {
                    Vec3 rel = fv.w - centroid;
                    fv.u = rel.dot(t1);
                    fv.v = rel.dot(t2);
                }
                std::sort(coplanar.begin(), coplanar.end(), [](const FaceVert& p, const FaceVert& q) {
                    if (std::fabs(p.u - q.u) > 1e-5f) return p.u < q.u;
                    return p.v < q.v;
                });
                auto cross2D = [](const FaceVert& o, const FaceVert& p, const FaceVert& q) {
                    return (p.u - o.u) * (q.v - o.v) - (p.v - o.v) * (q.u - o.u);
                };
                SmallBuffer<FaceVert, 64> hull2d;
                for (const auto& pt : coplanar) {
                    while (hull2d.size() >= 2 && cross2D(hull2d[hull2d.size() - 2], hull2d.back(), pt) <= 1e-6f) {
                        hull2d.pop_back();
                    }
                    hull2d.push_back(pt);
                }
                int lowerSize = hull2d.size();
                for (int i = coplanar.size() - 2; i >= 0; --i) {
                    while (hull2d.size() > lowerSize && cross2D(hull2d[hull2d.size() - 2], hull2d.back(), coplanar[i]) <= 1e-6f) {
                        hull2d.pop_back();
                    }
                    hull2d.push_back(coplanar[i]);
                }
                if (hull2d.size() > 1) hull2d.pop_back();
                if (hull2d.size() >= 3) {
                    Vec3 fn = (hull2d[1].w - hull2d[0].w).cross(hull2d[2].w - hull2d[0].w);
                    float fnLen = fn.magnitude();
                    if (fnLen > 1e-6f) {
                        fn *= (1.0f / fnLen);
                        if (fn.dot(worldDir) < 0.0f) fn = -fn;
                        outFaceNormal = fn;
                    }
                    uint32_t fHash = 0u;
                    for (const auto& hv : hull2d) {
                        fHash ^= (hv.idx + 1u);
                        outPoly.push_back({hv.w, hv.idx});
                    }
                    outFaceId = 30u + (fHash & 0x3Fu);
                }
            }
            break;
        }
        default:
            break;
    }
}

void buildClippedManifold(const ConvexSupport& a, const ConvexSupport& b,
                          const Vec3& normalAB, float depth, const Vec3& fallbackPt,
                          float margin, uint32_t baseId, ManifoldResult& out) {
    out = ManifoldResult{};
    ClipPoly polyA, polyB;
    Vec3 faceNormalA = normalAB, faceNormalB = -normalAB;
    uint32_t faceIdA = 0u, faceIdB = 0u;
    buildSupportFace(a, normalAB, polyA, faceNormalA, faceIdA);
    buildSupportFace(b, -normalAB, polyB, faceNormalB, faceIdB);

    bool clipped = false;
    if ((polyA.size() >= 3 && polyB.size() >= 2) || (polyB.size() >= 3 && polyA.size() >= 2)) {
        bool refIsA = false;
        if (polyA.size() >= 3 && polyB.size() >= 3) {
            refIsA = std::fabs(faceNormalA.dot(normalAB)) >= std::fabs(faceNormalB.dot(normalAB));
        } else {
            refIsA = (polyA.size() >= 3);
        }

        const ClipPoly& refPoly = refIsA ? polyA : polyB;
        const Vec3& refNormal = refIsA ? faceNormalA : faceNormalB;
        const uint32_t refFaceId = refIsA ? faceIdA : faceIdB;
        ClipPoly clipBuf[2];
        int curBuf = 0;
        const ClipPoly& srcInc = refIsA ? polyB : polyA;
        for (int i = 0; i < srcInc.size(); ++i) clipBuf[0].push_back(srcInc[i]);

        // For speculative (separated) contacts, only clip when the reference face is closely aligned
        // with the separating normal so tilted faces cannot produce spurious positive depths.
        const bool isSpeculative = (depth < 0.0f);
        if (!isSpeculative || std::fabs(refNormal.dot(normalAB)) > 0.995f) {
            const int refN = refPoly.size();
            for (int i = 0; i < refN && !clipBuf[curBuf].empty(); ++i) {
                const Vec3& e0 = refPoly[i].pos;
                const Vec3& e1 = refPoly[(i + 1) % refN].pos;
                Vec3 sideNormal = (e1 - e0).cross(refNormal);
                float snLen = sideNormal.magnitude();
                if (snLen < 1e-6f) continue;
                sideNormal *= (1.0f / snLen);
                float sideOffset = sideNormal.dot(e0);
                clipPolygonAgainstPlane(clipBuf[curBuf], sideNormal, sideOffset, static_cast<uint32_t>(i + 1), clipBuf[1 - curBuf]);
                curBuf = 1 - curBuf;
            }

            const ClipPoly& incPoly = clipBuf[curBuf];
            float refOffset = refNormal.dot(refPoly[0].pos);
            SmallBuffer<RawContactPoint, 32> candidates;
            const float minKeepDepth = isSpeculative ? -(margin + 1e-4f) : -1e-4f;
            for (const auto& cv : incPoly) {
                float pen = refOffset - refNormal.dot(cv.pos);
                if (pen >= minKeepDepth) {
                    float d = isSpeculative ? std::min(pen, depth) : std::max(0.0f, pen);
                    Vec3 pos = cv.pos + refNormal * (0.5f * d);
                    uint32_t cid = ((baseId & 0xFFFFu) << 16) | ((refFaceId & 0xFFu) << 8) | (cv.id & 0xFFu);
                    candidates.push_back({pos, d, cid});
                }
            }
            if (!candidates.empty()) {
                out.hit = true;
                out.normal = normalAB;
                reduceManifoldPoints(candidates.data(), candidates.size(), normalAB, out);
                clipped = (out.count > 0);
            }
        }
    }

    if (!clipped) {
        out.hit = true;
        out.normal = normalAB;
        addManifoldPoint(out, fallbackPt, depth, baseId);
    }
}

bool runGjkEpa(const ConvexSupport& a, const ConvexSupport& b, ManifoldResult& out,
               uint32_t baseId = 500u, float margin = 0.0f) {
    Vec3 dir = b.center() - a.center();
    if (dir.magnitudeSquared() < 1e-10f) dir = {1.0f, 0.0f, 0.0f};

    GjkSimplex simplex;
    simplex.pushFront(minkowskiSupport(a, b, dir));
    dir = -simplex.v[0].p;
    if (dir.magnitudeSquared() < 1e-12f) dir = {0.0f, 1.0f, 0.0f};

    bool hit = false;
    MinkowskiVertex lastSup = simplex.v[0];
    for (int iter = 0; iter < 32; ++iter) {
        MinkowskiVertex sup = minkowskiSupport(a, b, dir);
        lastSup = sup;
        float supDot = sup.p.dot(dir);
        if (supDot < 0.0f) {
            if (margin <= 0.0f) return false;
            // Fast lower-bound distance reject: dist >= -supDot / |dir|
            float dirLen = dir.magnitude();
            if (-supDot > margin * dirLen) return false;

            Vec3 specNormalAB{}, specContactPt{};
            float specDepth = 0.0f;
            if (!runGjkDistance(a, b, sup, margin, specNormalAB, specContactPt, specDepth)) {
                return false;
            }
            buildClippedManifold(a, b, specNormalAB, specDepth, specContactPt, margin, baseId, out);
            return true;
        }
        simplex.pushFront(sup);
        if (updateSimplex(simplex, dir)) {
            hit = true;
            break;
        }
        if (dir.magnitudeSquared() < 1e-12f) {
            hit = true;
            break;
        }
    }
    if (!hit) {
        if (margin > 0.0f) {
            Vec3 specNormalAB{}, specContactPt{};
            float specDepth = 0.0f;
            if (runGjkDistance(a, b, lastSup, margin, specNormalAB, specContactPt, specDepth)) {
                buildClippedManifold(a, b, specNormalAB, specDepth, specContactPt, margin, baseId, out);
                return true;
            }
        }
        return false;
    }

    // Ensure full non-degenerate 4-vertex tetrahedron before EPA
    static const Vec3 fallbackDirs[6] = {
        {1, 0, 0}, {-1, 0, 0}, {0, 1, 0}, {0, -1, 0}, {0, 0, 1}, {0, 0, -1}
    };
    auto tryAddVertex = [&](const MinkowskiVertex& mv) -> bool {
        for (int j = 0; j < simplex.count; ++j) {
            if ((mv.p - simplex.v[j].p).magnitudeSquared() < 1e-8f) return false;
        }
        if (simplex.count == 2) {
            Vec3 e = simplex.v[1].p - simplex.v[0].p;
            if (e.cross(mv.p - simplex.v[0].p).magnitudeSquared() < 1e-10f) return false;
        } else if (simplex.count == 3) {
            Vec3 n = (simplex.v[1].p - simplex.v[0].p).cross(simplex.v[2].p - simplex.v[0].p);
            if (std::fabs(n.dot(mv.p - simplex.v[0].p)) < 1e-8f) return false;
        }
        simplex.v[simplex.count++] = mv;
        return true;
    };
    if (simplex.count == 3) {
        Vec3 triN = (simplex.v[1].p - simplex.v[0].p).cross(simplex.v[2].p - simplex.v[0].p);
        if (triN.magnitudeSquared() > 1e-12f) {
            if (!tryAddVertex(minkowskiSupport(a, b, triN))) {
                tryAddVertex(minkowskiSupport(a, b, -triN));
            }
        }
    }
    for (int k = 0; simplex.count < 4 && k < 6; ++k) {
        tryAddVertex(minkowskiSupport(a, b, fallbackDirs[k]));
    }
    if (simplex.count < 4) return false;

    // EPA expanding polytope on M = A - B (stack-allocated, zero heap allocations)
    constexpr int MAX_EPA_VERTS = 64;
    constexpr int MAX_EPA_FACES = 192;
    constexpr int MAX_EPA_HORIZON = 128;

    MinkowskiVertex verts[MAX_EPA_VERTS];
    int vertCount = 4;
    for (int i = 0; i < 4; ++i) verts[i] = simplex.v[i];

    struct EpaFace {
        int i0, i1, i2;
        Vec3 normal;
        float dist;
    };
    struct EpaEdge {
        int u, v;
    };
    auto makeFace = [&](int i0, int i1, int i2, const Vec3& interiorPt, EpaFace& f) -> bool {
        Vec3 v0 = verts[i0].p;
        Vec3 v1 = verts[i1].p;
        Vec3 v2 = verts[i2].p;
        Vec3 n = (v1 - v0).cross(v2 - v0);
        float len = n.magnitude();
        if (len < 1e-8f) return false;
        n *= (1.0f / len);
        if (n.dot(v0 - interiorPt) < 0.0f) {
            std::swap(i1, i2);
            n = -n;
        }
        f = {i0, i1, i2, n, n.dot(v0)};
        return true;
    };

    Vec3 centroid = (verts[0].p + verts[1].p + verts[2].p + verts[3].p) * 0.25f;
    EpaFace faceBuf[2][MAX_EPA_FACES];
    int curBuf = 0;
    int faceCount = 0;
    const int initIdx[4][3] = {{0, 1, 2}, {0, 3, 1}, {0, 2, 3}, {1, 3, 2}};
    for (int f = 0; f < 4; ++f) {
        EpaFace ef;
        if (makeFace(initIdx[f][0], initIdx[f][1], initIdx[f][2], centroid, ef)) {
            faceBuf[curBuf][faceCount++] = ef;
        }
    }
    if (faceCount == 0) return false;

    auto findClosestFace = [&]() -> int {
        const EpaFace* faces = faceBuf[curBuf];
        int best = 0;
        float minDist = faces[0].dist;
        for (int i = 1; i < faceCount; ++i) {
            if (faces[i].dist < minDist) {
                minDist = faces[i].dist;
                best = i;
            }
        }
        return best;
    };

    EpaEdge horizon[MAX_EPA_HORIZON];

    for (int iter = 0; iter < 32; ++iter) {
        const EpaFace* faces = faceBuf[curBuf];
        int bestFace = findClosestFace();
        float minDist = faces[bestFace].dist;

        Vec3 searchDir = faces[bestFace].normal;
        MinkowskiVertex sup = minkowskiSupport(a, b, searchDir);
        float supDist = sup.p.dot(searchDir);
        if (supDist - minDist < 1e-4f || vertCount >= MAX_EPA_VERTS) {
            break;
        }

        // Remove faces visible from sup and collect horizon edges on stack
        int horizonCount = 0;
        int remainingCount = 0;
        EpaFace* remaining = faceBuf[1 - curBuf];
        bool overflow = false;

        auto addEdge = [&](int u, int v) {
            for (int i = 0; i < horizonCount; ++i) {
                if (horizon[i].u == v && horizon[i].v == u) {
                    horizon[i] = horizon[--horizonCount];
                    return;
                }
            }
            if (horizonCount < MAX_EPA_HORIZON) {
                horizon[horizonCount++] = {u, v};
            } else {
                overflow = true;
            }
        };

        for (int i = 0; i < faceCount; ++i) {
            const EpaFace& f = faces[i];
            if (f.normal.dot(sup.p - verts[f.i0].p) > 1e-6f) {
                addEdge(f.i0, f.i1);
                addEdge(f.i1, f.i2);
                addEdge(f.i2, f.i0);
            } else {
                if (remainingCount < MAX_EPA_FACES) {
                    remaining[remainingCount++] = f;
                } else {
                    overflow = true;
                }
            }
        }
        if (horizonCount == 0 || overflow) break;

        int newIdx = vertCount++;
        verts[newIdx] = sup;
        for (int i = 0; i < horizonCount; ++i) {
            EpaFace nf;
            if (makeFace(horizon[i].u, horizon[i].v, newIdx, centroid, nf)) {
                if (remainingCount < MAX_EPA_FACES) {
                    remaining[remainingCount++] = nf;
                } else {
                    overflow = true;
                    break;
                }
            }
        }
        if (remainingCount == 0 || overflow) break;
        curBuf = 1 - curBuf;
        faceCount = remainingCount;
    }

    const int finalBest = findClosestFace();
    const EpaFace& bf = faceBuf[curBuf][finalBest];
    float depth = bf.dist;
    if (depth < -1e-5f) return false;
    if (depth < 0.0f) depth = 0.0f;

    // Barycentric coordinates of origin projected onto best face
    Vec3 p0 = verts[bf.i0].p, p1 = verts[bf.i1].p, p2 = verts[bf.i2].p;
    Vec3 proj = bf.normal * bf.dist;
    Vec3 v0 = p1 - p0, v1 = p2 - p0, v2 = proj - p0;
    float d00 = v0.dot(v0), d01 = v0.dot(v1), d11 = v1.dot(v1);
    float d20 = v2.dot(v0), d21 = v2.dot(v1);
    float denom = d00 * d11 - d01 * d01;
    float w1 = 0.0f, w2 = 0.0f;
    if (std::fabs(denom) > 1e-8f) {
        w1 = (d11 * d20 - d01 * d21) / denom;
        w2 = (d00 * d21 - d01 * d20) / denom;
    }
    w1 = std::clamp(w1, 0.0f, 1.0f);
    w2 = std::clamp(w2, 0.0f, 1.0f - w1);
    float w0 = 1.0f - w1 - w2;

    Vec3 ptA = verts[bf.i0].pA * w0 + verts[bf.i1].pA * w1 + verts[bf.i2].pA * w2;
    Vec3 ptB = verts[bf.i0].pB * w0 + verts[bf.i1].pB * w1 + verts[bf.i2].pB * w2;
    Vec3 contactPt = (ptA + ptB) * 0.5f;

    // Exact EPA sign derivation on M = A - B (minkowskiSupport = pA(dir) - pB(-dir)):
    // Closest boundary point on M to origin is q = pA* - pB* = +depth * bf.normal.
    // Separating A and B ((pA* + dA) - (pB* + dB) = 0) requires dB - dA = +depth * bf.normal,
    // i.e. move A by -bf.normal and B by +bf.normal.
    // ContactConstraint::solvePosition applies posA -= normal * ... and posB += normal * ...,
    // so normalAB = bf.normal directly (never flip based on center-to-center vector).
    const Vec3 normalAB = bf.normal;
    buildClippedManifold(a, b, normalAB, depth, contactPt, margin, baseId, out);
    return true;
}

// --- 8. Analytical POINT Narrowphase (A = POINT, B = Other Shape) ---
Vec3 closestPointOnTri3D(const Vec3& p, const Vec3& a, const Vec3& b, const Vec3& c) {
    Vec3 ab = b - a, ac = c - a, ap = p - a;
    float d1 = ab.dot(ap), d2 = ac.dot(ap);
    if (d1 <= 0.0f && d2 <= 0.0f) return a;
    Vec3 bp = p - b;
    float d3 = ab.dot(bp), d4 = ac.dot(bp);
    if (d3 >= 0.0f && d4 <= d3) return b;
    float vc = d1 * d4 - d3 * d2;
    if (vc <= 0.0f && d1 >= 0.0f && d3 <= 0.0f) {
        return a + ab * (d1 / (d1 - d3));
    }
    Vec3 cp = p - c;
    float d5 = ab.dot(cp), d6 = ac.dot(cp);
    if (d6 >= 0.0f && d5 <= d6) return c;
    float vb = d5 * d2 - d1 * d6;
    if (vb <= 0.0f && d2 >= 0.0f && d6 <= 0.0f) {
        return a + ac * (d2 / (d2 - d6));
    }
    float va = d3 * d6 - d5 * d4;
    if (va <= 0.0f && (d4 - d3) >= 0.0f && (d5 - d6) >= 0.0f) {
        return b + (c - b) * ((d4 - d3) / ((d4 - d3) + (d5 - d6)));
    }
    float denom = 1.0f / (va + vb + vc);
    return a + ab * (vb * denom) + ac * (vc * denom);
}

ManifoldResult collidePointShape(const Fixture* fPoint, const FixtureTransform& tfPt,
                                 const Fixture* fOther, const FixtureTransform& tfOther,
                                 float margin) {
    (void)fPoint;
    ManifoldResult res;
    const Vec3 p = tfPt.pos;

    switch (fOther->shape) {
        case ObjectShape::PLANE: {
            Vec3 planeN = getPlaneWorldNormal(fOther, tfOther);
            float dist = (p - tfOther.pos).dot(planeN);
            float depth = -dist;
            if (depth < -margin) return res;
            res.hit = true;
            res.normal = -planeN; // A (Point) -> B (Plane)
            addManifoldPoint(res, p + planeN * (0.5f * depth), depth, 800u);
            return res;
        }
        case ObjectShape::SPHERE: {
            float r = fOther->getRadius();
            Vec3 d = tfOther.pos - p; // A -> B
            float distSq = d.magnitudeSquared();
            float maxDist = r + margin;
            if (distSq > maxDist * maxDist) return res;
            float dist = std::sqrt(distSq);
            Vec3 n = (dist > 1e-6f) ? (d * (1.0f / dist)) : Vec3{0.0f, 1.0f, 0.0f};
            float depth = r - dist;
            res.hit = true;
            res.normal = n;
            addManifoldPoint(res, p - n * (0.5f * depth), depth, 801u);
            return res;
        }
        case ObjectShape::BOX: {
            Vec3 h = fOther->getHalfExtents();
            Vec3 lp = tfOther.rot.inverseRotate(p - tfOther.pos);
            Vec3 clamped{
                std::clamp(lp.x, -h.x, h.x),
                std::clamp(lp.y, -h.y, h.y),
                std::clamp(lp.z, -h.z, h.z)
            };
            Vec3 diff = lp - clamped;
            float distSq = diff.magnitudeSquared();
            if (distSq > 1e-12f) {
                if (distSq > margin * margin) return res;
                float dist = std::sqrt(distSq);
                Vec3 localOutN = diff * (1.0f / dist);
                Vec3 worldN = tfOther.rot.rotate(-localOutN); // A -> B
                Vec3 worldClosest = tfOther.pos + tfOther.rot.rotate(clamped);
                res.hit = true;
                res.normal = worldN;
                addManifoldPoint(res, (p + worldClosest) * 0.5f, -dist, 802u);
                return res;
            }
            float dx = h.x - std::fabs(lp.x);
            float dy = h.y - std::fabs(lp.y);
            float dz = h.z - std::fabs(lp.z);
            Vec3 localOutN{};
            float facePen = dx;
            uint32_t faceId = 810u;
            if (dx <= dy && dx <= dz) {
                localOutN = {lp.x >= 0.0f ? 1.0f : -1.0f, 0.0f, 0.0f};
                facePen = dx;
                faceId = lp.x >= 0.0f ? 810u : 811u;
            } else if (dy <= dz) {
                localOutN = {0.0f, lp.y >= 0.0f ? 1.0f : -1.0f, 0.0f};
                facePen = dy;
                faceId = lp.y >= 0.0f ? 812u : 813u;
            } else {
                localOutN = {0.0f, 0.0f, lp.z >= 0.0f ? 1.0f : -1.0f};
                facePen = dz;
                faceId = lp.z >= 0.0f ? 814u : 815u;
            }
            Vec3 worldN = tfOther.rot.rotate(-localOutN); // A -> B
            res.hit = true;
            res.normal = worldN;
            addManifoldPoint(res, p - worldN * (0.5f * facePen), facePen, faceId);
            return res;
        }
        case ObjectShape::CAPSULE: {
            float r = fOther->getRadius();
            float hh = fOther->getHalfHeight();
            Vec3 lp = tfOther.rot.inverseRotate(p - tfOther.pos);
            Vec3 segPt{0.0f, std::clamp(lp.y, -hh, hh), 0.0f};
            Vec3 diff = lp - segPt;
            float distSq = diff.magnitudeSquared();
            float maxDist = r + margin;
            if (distSq > maxDist * maxDist) return res;
            float dist = std::sqrt(distSq);
            Vec3 localOutN = (dist > 1e-6f) ? (diff * (1.0f / dist)) : Vec3{1.0f, 0.0f, 0.0f};
            Vec3 worldN = tfOther.rot.rotate(-localOutN); // A -> B
            float depth = r - dist;
            res.hit = true;
            res.normal = worldN;
            addManifoldPoint(res, p - worldN * (0.5f * depth), depth, 803u);
            return res;
        }
        case ObjectShape::CYLINDER: {
            float r = fOther->getRadius();
            float hh = fOther->getHalfHeight();
            Vec3 lp = tfOther.rot.inverseRotate(p - tfOther.pos);
            float rad = std::sqrt(lp.x * lp.x + lp.z * lp.z);
            if (std::fabs(lp.y) > hh || rad > r) {
                float cy = std::clamp(lp.y, -hh, hh);
                float scale = (rad > r && rad > 1e-8f) ? (r / rad) : 1.0f;
                Vec3 clamped{lp.x * scale, cy, lp.z * scale};
                Vec3 diff = lp - clamped;
                float distSq = diff.magnitudeSquared();
                if (distSq > margin * margin) return res;
                float dist = std::sqrt(distSq);
                Vec3 localOutN = (dist > 1e-6f) ? (diff * (1.0f / dist)) : Vec3{0.0f, 1.0f, 0.0f};
                Vec3 worldN = tfOther.rot.rotate(-localOutN);
                Vec3 worldClosest = tfOther.pos + tfOther.rot.rotate(clamped);
                res.hit = true;
                res.normal = worldN;
                addManifoldPoint(res, (p + worldClosest) * 0.5f, -dist, 804u);
                return res;
            }
            float dCap = hh - std::fabs(lp.y);
            float dRad = r - rad;
            Vec3 localOutN{};
            float depth = 0.0f;
            if (dCap <= dRad) {
                localOutN = {0.0f, lp.y >= 0.0f ? 1.0f : -1.0f, 0.0f};
                depth = dCap;
            } else {
                localOutN = (rad > 1e-6f) ? Vec3{lp.x / rad, 0.0f, lp.z / rad} : Vec3{1.0f, 0.0f, 0.0f};
                depth = dRad;
            }
            Vec3 worldN = tfOther.rot.rotate(-localOutN);
            res.hit = true;
            res.normal = worldN;
            addManifoldPoint(res, p - worldN * (0.5f * depth), depth, 805u);
            return res;
        }
        case ObjectShape::CONVEX_HULL: {
            const auto* entry = fOther->world.shapePool.get(fOther->shapeHandle);
            if (!entry || entry->kind != PooledShapeKind::CONVEX_HULL || entry->hull.indices.size() < 3) return res;
            const auto& hull = entry->hull;
            Vec3 lp = tfOther.rot.inverseRotate(p - tfOther.pos);

            float maxSd = -std::numeric_limits<float>::infinity();
            Vec3 bestLocalN{0.0f, 1.0f, 0.0f};
            for (size_t i = 0; i + 2 < hull.indices.size(); i += 3) {
                const Vec3& v0 = hull.vertices[hull.indices[i]];
                const Vec3& v1 = hull.vertices[hull.indices[i + 1]];
                const Vec3& v2 = hull.vertices[hull.indices[i + 2]];
                Vec3 n = (v1 - v0).cross(v2 - v0);
                float nLen = n.magnitude();
                if (nLen < 1e-8f) continue;
                n *= (1.0f / nLen);
                float sd = n.dot(lp - v0);
                if (sd > maxSd) {
                    maxSd = sd;
                    bestLocalN = n;
                }
            }
            if (maxSd <= 0.0f) {
                float depth = -maxSd;
                Vec3 worldN = tfOther.rot.rotate(-bestLocalN); // A -> B
                res.hit = true;
                res.normal = worldN;
                addManifoldPoint(res, p - worldN * (0.5f * depth), depth, 806u);
                return res;
            }
            if (maxSd > margin) return res;
            float bestDistSq = margin * margin + 1.0f;
            Vec3 bestClosest = lp;
            for (size_t i = 0; i + 2 < hull.indices.size(); i += 3) {
                Vec3 cp = closestPointOnTri3D(lp, hull.vertices[hull.indices[i]],
                                              hull.vertices[hull.indices[i + 1]],
                                              hull.vertices[hull.indices[i + 2]]);
                float d2 = (lp - cp).magnitudeSquared();
                if (d2 < bestDistSq) { bestDistSq = d2; bestClosest = cp; }
            }
            if (bestDistSq <= margin * margin && bestDistSq > 1e-12f) {
                float dist = std::sqrt(bestDistSq);
                Vec3 localOutN = (lp - bestClosest) * (1.0f / dist);
                Vec3 worldN = tfOther.rot.rotate(-localOutN);
                Vec3 worldClosest = tfOther.pos + tfOther.rot.rotate(bestClosest);
                res.hit = true;
                res.normal = worldN;
                addManifoldPoint(res, (p + worldClosest) * 0.5f, -dist, 807u);
            }
            return res;
        }
        case ObjectShape::HEIGHTFIELD: {
            const auto* entry = fOther->world.shapePool.get(fOther->shapeHandle);
            if (!entry || entry->kind != PooledShapeKind::HEIGHTFIELD) return res;
            const auto& hf = entry->heightfield;
            if (hf.rows < 2 || hf.cols < 2 || static_cast<int>(hf.heights.size()) < hf.rows * hf.cols) return res;
            Vec3 lp = tfOther.rot.inverseRotate(p - tfOther.pos);
            float halfX = 0.5f * static_cast<float>(hf.cols - 1) * hf.cellSizeX;
            float halfZ = 0.5f * static_cast<float>(hf.rows - 1) * hf.cellSizeZ;
            if (lp.x < -halfX || lp.x > halfX || lp.z < -halfZ || lp.z > halfZ) return res;

            float gx = (lp.x + halfX) / hf.cellSizeX;
            float gz = (lp.z + halfZ) / hf.cellSizeZ;
            int c = std::clamp(static_cast<int>(std::floor(gx)), 0, hf.cols - 2);
            int r = std::clamp(static_cast<int>(std::floor(gz)), 0, hf.rows - 2);
            float u = std::clamp(gx - static_cast<float>(c), 0.0f, 1.0f);
            float v = std::clamp(gz - static_cast<float>(r), 0.0f, 1.0f);
            Vec3 v00 = hf.sampleVertex(r, c);
            Vec3 v10 = hf.sampleVertex(r, c + 1);
            Vec3 v01 = hf.sampleVertex(r + 1, c);
            Vec3 v11 = hf.sampleVertex(r + 1, c + 1);
            Vec3 triN = (u + v <= 1.0f)
                ? (v01 - v00).cross(v10 - v00).normalized()
                : (v01 - v10).cross(v11 - v10).normalized();
            Vec3 refV = (u + v <= 1.0f) ? v00 : v11;
            float depth = -(lp - refV).dot(triN);
            if (depth < -margin) return res;
            Vec3 worldN = tfOther.rot.rotate(-triN); // A -> B
            res.hit = true;
            res.normal = worldN;
            addManifoldPoint(res, p - worldN * (0.5f * depth), depth, 808u);
            return res;
        }
        case ObjectShape::TRIANGLE_MESH: {
            const auto* entry = fOther->world.shapePool.get(fOther->shapeHandle);
            if (!entry || entry->kind != PooledShapeKind::TRIANGLE_MESH) return res;
            const auto& mesh = entry->mesh;
            Vec3 lp = tfOther.rot.inverseRotate(p - tfOther.pos);
            float tol = std::max(margin, 1e-4f);
            Aabb localQuery{{lp.x - tol, lp.y - tol, lp.z - tol}, {lp.x + tol, lp.y + tol, lp.z + tol}};
            float bestDistSq = tol * tol + 1.0f;
            Vec3 bestClosest = lp;
            Vec3 bestTriN{0.0f, 1.0f, 0.0f};
            bool found = false;
            mesh.queryAabb(localQuery, [&](uint32_t tIdx) {
                const Vec3& v0 = mesh.vertices[mesh.indices[tIdx * 3 + 0]];
                const Vec3& v1 = mesh.vertices[mesh.indices[tIdx * 3 + 1]];
                const Vec3& v2 = mesh.vertices[mesh.indices[tIdx * 3 + 2]];
                Vec3 cp = closestPointOnTri3D(lp, v0, v1, v2);
                float d2 = (lp - cp).magnitudeSquared();
                if (d2 < bestDistSq) {
                    bestDistSq = d2;
                    bestClosest = cp;
                    Vec3 tn = (v1 - v0).cross(v2 - v0);
                    float tnLen = tn.magnitude();
                    if (tnLen > 1e-8f) bestTriN = tn * (1.0f / tnLen);
                    found = true;
                }
            });
            if (!found || bestDistSq > margin * margin) return res;
            float dist = std::sqrt(bestDistSq);
            Vec3 localOutN = (dist > 1e-6f) ? ((lp - bestClosest) * (1.0f / dist)) : bestTriN;
            Vec3 worldN = tfOther.rot.rotate(-localOutN);
            Vec3 worldClosest = tfOther.pos + tfOther.rot.rotate(bestClosest);
            res.hit = true;
            res.normal = worldN;
            addManifoldPoint(res, (p + worldClosest) * 0.5f, -dist, 809u);
            return res;
        }
        default:
            return res;
    }
}

// --- 9. Static Midphase BVH / Grid for TriangleMesh & Heightfield (Multi-Manifold + Internal Edge Filtering) ---
bool isConvexShape(ObjectShape s) {
    return s == ObjectShape::SPHERE || s == ObjectShape::BOX ||
           s == ObjectShape::CAPSULE || s == ObjectShape::CYLINDER ||
           s == ObjectShape::CONVEX_HULL;
}

using ManifoldList = SmallBuffer<ManifoldResult, 4>;

void collideConvexWithTriangles(const Fixture* fConvex, const FixtureTransform& tfC,
                                const Fixture* fStatic, const FixtureTransform& tfS,
                                bool isHeightfield, float margin,
                                ManifoldList& outManifolds) {
    const auto* entry = fStatic->world.shapePool.get(fStatic->shapeHandle);
    if (!entry) return;

    // Transform convex world AABB (expanded by speculative margin) into static local space
    Aabb wBox = fConvex->aabb.expanded(margin);
    Vec3 corners[8] = {
        {wBox.min.x, wBox.min.y, wBox.min.z}, {wBox.max.x, wBox.min.y, wBox.min.z},
        {wBox.min.x, wBox.max.y, wBox.min.z}, {wBox.max.x, wBox.max.y, wBox.min.z},
        {wBox.min.x, wBox.min.y, wBox.max.z}, {wBox.max.x, wBox.min.y, wBox.max.z},
        {wBox.min.x, wBox.max.y, wBox.max.z}, {wBox.max.x, wBox.max.y, wBox.max.z}
    };
    Vec3 lMin{1e30f, 1e30f, 1e30f}, lMax{-1e30f, -1e30f, -1e30f};
    for (int i = 0; i < 8; ++i) {
        Vec3 lc = tfS.rot.inverseRotate(corners[i] - tfS.pos);
        lMin.x = std::min(lMin.x, lc.x); lMin.y = std::min(lMin.y, lc.y); lMin.z = std::min(lMin.z, lc.z);
        lMax.x = std::max(lMax.x, lc.x); lMax.y = std::max(lMax.y, lc.y); lMax.z = std::max(lMax.z, lc.z);
    }
    Aabb localQuery{lMin, lMax};

    ConvexSupport supA;
    supA.fixture = fConvex;
    supA.tf = tfC;
    supA.isTriangle = false;

    const Vec3 hfWorldUp = tfS.rot.rotate({0.0f, 1.0f, 0.0f});

    struct NormalCluster {
        Vec3 normal;
        float deepest;
        std::vector<RawContactPoint> points;
    };
    std::vector<NormalCluster> clusters;

    auto testTri = [&](const Vec3& lv0, const Vec3& lv1, const Vec3& lv2, uint32_t triId, uint8_t internalEdgeMask) {
        Vec3 wv0 = tfS.pos + tfS.rot.rotate(lv0);
        Vec3 wv1 = tfS.pos + tfS.rot.rotate(lv1);
        Vec3 wv2 = tfS.pos + tfS.rot.rotate(lv2);

        Vec3 triN = (wv1 - wv0).cross(wv2 - wv0);
        float nLen = triN.magnitude();
        if (nLen < 1e-8f) return;
        triN *= (1.0f / nLen);

        // Consistent outward face normal for the triangle
        Vec3 faceN = triN;
        if (isHeightfield) {
            if (faceN.dot(hfWorldUp) < 0.0f) faceN = -faceN;
        } else {
            // Orient face normal toward the approaching convex body center so double-sided / CW sheets never invert
            if ((tfC.pos - wv0).dot(faceN) < 0.0f) faceN = -faceN;
        }

        ConvexSupport supB;
        supB.isTriangle = true;
        supB.tri[0] = wv0;
        supB.tri[1] = wv1;
        supB.tri[2] = wv2;

        ManifoldResult triRes;
        if (!runGjkEpa(supA, supB, triRes, 7000u + triId, margin)) return;

        // Check for backface inversion or internal flat/concave seam snagging
        const Vec3 pushDir = -triRes.normal; // Direction pushing convex A out of triangle B
        bool snapToFaceNormal = (pushDir.dot(faceN) < 0.0f);

        if (!snapToFaceNormal && internalEdgeMask != 0u && pushDir.dot(faceN) < 0.995f) {
            const Vec3 tv[3] = {wv0, wv1, wv2};
            for (int e = 0; e < 3; ++e) {
                if ((internalEdgeMask & static_cast<uint8_t>(1u << e)) == 0u) continue;
                const Vec3& ea = tv[e];
                const Vec3& eb = tv[(e + 1) % 3];
                const Vec3& eOpp = tv[(e + 2) % 3];
                Vec3 edgeOut = (eb - ea).cross(faceN);
                if (edgeOut.dot(eOpp - ea) > 0.0f) edgeOut = -edgeOut;
                float eoLen = edgeOut.magnitude();
                if (eoLen < 1e-8f) continue;
                edgeOut *= (1.0f / eoLen);
                if (pushDir.dot(edgeOut) > 1e-3f) {
                    snapToFaceNormal = true;
                    break;
                }
            }
        }

        if (snapToFaceNormal) {
            const Vec3 faceNormalAB = -faceN;
            Vec3 pA = supA.support(faceNormalAB);
            float planeDepth = (wv0 - pA).dot(faceN);
            if (planeDepth < -margin) return;

            Vec3 fallbackPt = (triRes.count > 0) ? triRes.points[0].point : pA;
            float fallbackDepth = (triRes.count > 0)
                ? std::min(planeDepth, triRes.points[0].depth)
                : planeDepth;
            if (fallbackDepth < -margin) return;
            buildClippedManifold(supA, supB, faceNormalAB, fallbackDepth, fallbackPt, margin, 7000u + triId, triRes);
        }

        if (!triRes.hit || triRes.count == 0) return;

        // Cluster contacts by normal similarity (dot > 0.95) so distinct planes (e.g. floor + wall) stay separate
        int targetCluster = -1;
        for (int ci = 0; ci < static_cast<int>(clusters.size()); ++ci) {
            if (clusters[ci].normal.dot(triRes.normal) > 0.95f) {
                targetCluster = ci;
                break;
            }
        }
        if (targetCluster < 0) {
            targetCluster = static_cast<int>(clusters.size());
            clusters.push_back({triRes.normal, -std::numeric_limits<float>::infinity(), {}});
        }
        NormalCluster& cl = clusters[targetCluster];
        for (int i = 0; i < triRes.count; ++i) {
            cl.points.push_back(triRes.points[i]);
            if (triRes.points[i].depth > cl.deepest) {
                cl.deepest = triRes.points[i].depth;
                cl.normal = triRes.normal;
            }
        }
    };

    if (isHeightfield && entry->kind == PooledShapeKind::HEIGHTFIELD) {
        entry->heightfield.queryAabbTrianglesWithEdges(localQuery, testTri);
    } else if (!isHeightfield && entry->kind == PooledShapeKind::TRIANGLE_MESH) {
        const auto& mesh = entry->mesh;
        mesh.queryAabb(localQuery, [&](uint32_t tIdx) {
            uint32_t i0 = mesh.indices[tIdx * 3 + 0];
            uint32_t i1 = mesh.indices[tIdx * 3 + 1];
            uint32_t i2 = mesh.indices[tIdx * 3 + 2];
            uint8_t mask = (tIdx < mesh.triInternalEdgeMask.size()) ? mesh.triInternalEdgeMask[tIdx] : 0u;
            testTri(mesh.vertices[i0], mesh.vertices[i1], mesh.vertices[i2], tIdx, mask);
        });
    }

    for (const auto& cl : clusters) {
        if (cl.points.empty()) continue;
        ManifoldResult m;
        m.hit = true;
        m.normal = cl.normal;
        reduceManifoldPoints(cl.points.data(), static_cast<int>(cl.points.size()), m.normal, m);
        if (m.count > 0) {
            outManifolds.push_back(m);
        }
    }
}

} // namespace

CollisionSolver::CollisionSolver(World& world) : world(world) {}

bool CollisionSolver::solvePair(Fixture* fA, Fixture* fB, float dt, std::vector<ContactConstraint>& outContacts) {
    (void)dt;
    if (!fA || !fB || !fA->body || !fB->body) return false;
    if (fA->body == fB->body) return false;
    if (fA->body->isCollisionDisabledWith(fB->body->id)) return false;

    // Canonical fixture ordering ensures consistent ContactIDs and warm-start keys.
    if (fA->id > fB->id) std::swap(fA, fB);

    const bool isSensorPair = fA->isSensor() || fB->isSensor();
    const bool bothNonDynamic =
        fA->body->type != ObjectType::DYNAMIC_OBJECT &&
        fB->body->type != ObjectType::DYNAMIC_OBJECT;
    if (bothNonDynamic && !isSensorPair) return false;

    const float margin = isSensorPair ? 0.0f : world.speculativeMargin;
    const FixtureTransform tfA = getWorldTransform(fA);
    const FixtureTransform tfB = getWorldTransform(fB);

    ObjectShape sA = fA->shape;
    ObjectShape sB = fB->shape;

    ManifoldList manifolds;
    auto pushSingle = [&](const ManifoldResult& m) {
        if (m.hit && m.count > 0) manifolds.push_back(m);
    };

    if (sA == ObjectShape::POINT && sB == ObjectShape::POINT) {
        return false;
    } else if (sA == ObjectShape::POINT) {
        pushSingle(collidePointShape(fA, tfA, fB, tfB, margin));
    } else if (sB == ObjectShape::POINT) {
        ManifoldResult m = collidePointShape(fB, tfB, fA, tfA, margin);
        flipManifold(m);
        pushSingle(m);
    } else if (sA == ObjectShape::SPHERE && sB == ObjectShape::SPHERE) {
        pushSingle(collideSphereSphere(fA, tfA, fB, tfB, margin));
    } else if (sA == ObjectShape::SPHERE && sB == ObjectShape::PLANE) {
        pushSingle(collideSpherePlane(fA, tfA, fB, tfB, margin));
    } else if (sA == ObjectShape::PLANE && sB == ObjectShape::SPHERE) {
        ManifoldResult m = collideSpherePlane(fB, tfB, fA, tfA, margin);
        flipManifold(m);
        pushSingle(m);
    } else if (sA == ObjectShape::SPHERE && sB == ObjectShape::BOX) {
        pushSingle(collideSphereBox(fA, tfA, fB, tfB, margin));
    } else if (sA == ObjectShape::BOX && sB == ObjectShape::SPHERE) {
        ManifoldResult m = collideSphereBox(fB, tfB, fA, tfA, margin);
        flipManifold(m);
        pushSingle(m);
    } else if (sA == ObjectShape::BOX && sB == ObjectShape::PLANE) {
        pushSingle(collideBoxPlane(fA, tfA, fB, tfB, margin));
    } else if (sA == ObjectShape::PLANE && sB == ObjectShape::BOX) {
        ManifoldResult m = collideBoxPlane(fB, tfB, fA, tfA, margin);
        flipManifold(m);
        pushSingle(m);
    } else if (sA == ObjectShape::BOX && sB == ObjectShape::BOX) {
        pushSingle(collideBoxBox(fA, tfA, fB, tfB, margin));
    } else if (sA == ObjectShape::CAPSULE && sB == ObjectShape::PLANE) {
        pushSingle(collideCapsulePlane(fA, tfA, fB, tfB, margin));
    } else if (sA == ObjectShape::PLANE && sB == ObjectShape::CAPSULE) {
        ManifoldResult m = collideCapsulePlane(fB, tfB, fA, tfA, margin);
        flipManifold(m);
        pushSingle(m);
    } else if (sA == ObjectShape::CYLINDER && sB == ObjectShape::PLANE) {
        pushSingle(collideCylinderPlane(fA, tfA, fB, tfB, margin));
    } else if (sA == ObjectShape::PLANE && sB == ObjectShape::CYLINDER) {
        ManifoldResult m = collideCylinderPlane(fB, tfB, fA, tfA, margin);
        flipManifold(m);
        pushSingle(m);
    } else if (sA == ObjectShape::CONVEX_HULL && sB == ObjectShape::PLANE) {
        pushSingle(collideConvexHullPlane(fA, tfA, fB, tfB, margin));
    } else if (sA == ObjectShape::PLANE && sB == ObjectShape::CONVEX_HULL) {
        ManifoldResult m = collideConvexHullPlane(fB, tfB, fA, tfA, margin);
        flipManifold(m);
        pushSingle(m);
    } else if (isConvexShape(sA) && (sB == ObjectShape::TRIANGLE_MESH || sB == ObjectShape::HEIGHTFIELD)) {
        collideConvexWithTriangles(fA, tfA, fB, tfB, sB == ObjectShape::HEIGHTFIELD, margin, manifolds);
    } else if ((sA == ObjectShape::TRIANGLE_MESH || sA == ObjectShape::HEIGHTFIELD) && isConvexShape(sB)) {
        collideConvexWithTriangles(fB, tfB, fA, tfA, sA == ObjectShape::HEIGHTFIELD, margin, manifolds);
        for (auto& m : manifolds) flipManifold(m);
    } else if (isConvexShape(sA) && isConvexShape(sB)) {
        ConvexSupport supA{fA, tfA, false, {}};
        ConvexSupport supB{fB, tfB, false, {}};
        ManifoldResult m;
        if (runGjkEpa(supA, supB, m, 500u, margin)) {
            pushSingle(m);
        }
    }

    if (manifolds.empty()) return false;

    bool anyPhysicallyOverlapping = false;
    for (const auto& manifold : manifolds) {
        for (int i = 0; i < manifold.count; ++i) {
            if (manifold.points[i].depth >= 0.0f) {
                anyPhysicallyOverlapping = true;
                break;
            }
        }
        if (anyPhysicallyOverlapping) break;
    }

    if (isSensorPair) {
        // Sensor manifolds never enter the solver. Only publish simulation contacts.
        if (world.contactReports.enabled && &outContacts == &world.contactConstraints) {
            for (const auto& m : manifolds) {
                for (int i = 0; i < m.count; ++i) {
                    const auto& pt = m.points[i];
                    if (pt.depth >= 0.f)
                        world.contactReports.append(fA, fB, m.normal, pt.point, pt.depth, pt.id, true);
                }
            }
        }
        return anyPhysicallyOverlapping;
    }

    const float combinedRestitution = std::max(fA->getRestitution(), fB->getRestitution());
    const float combinedStaticFriction = std::sqrt(std::max(0.0f, fA->getStaticFriction() * fB->getStaticFriction()));
    const float combinedKineticFriction = std::sqrt(std::max(0.0f, fA->getKineticFriction() * fB->getKineticFriction()));

    // Warm-start lookup by canonical fixture ID pair + ContactID feature key (with 1-to-1 proximity fallback)
    auto wsIt = world.warmStartImpulses.find({fA->id, fB->id});
    const WarmStartData* ws = (wsIt != world.warmStartImpulses.end()) ? &wsIt->second : nullptr;
    bool wsUsed[WarmStartData::MAX_STORED_IMPULSES] = {};

    for (const auto& manifold : manifolds) {
        ContactConstraint cc;
        cc.a = fA->body;
        cc.b = fB->body;
        cc.fA = fA;
        cc.fB = fB;
        cc.normal = manifold.normal;
        cc.restitution = combinedRestitution;
        cc.staticFriction = combinedStaticFriction;
        cc.kineticFriction = combinedKineticFriction;
        cc.pointCount = manifold.count;

        bool ptMatched[ContactConstraint::MAX_MANIFOLD_POINTS] = {};

        for (int i = 0; i < manifold.count; ++i) {
            ContactPoint& cp = cc.points[i];
            cp.point = manifold.points[i].point;
            cp.depth = manifold.points[i].depth;
            cp.localAnchorA = fA->body->worldToLocal(cp.point + cc.normal * (0.5f * cp.depth));
            cp.localAnchorB = fB->body->worldToLocal(cp.point - cc.normal * (0.5f * cp.depth));
            cp.id.key = manifold.points[i].id;

            if (ws) {
                for (int k = 0; k < ws->count; ++k) {
                    if (!wsUsed[k] && ws->impulses[k].id == cp.id) {
                        cp.normalImpulse = ws->impulses[k].normalImpulse;
                        cp.tangentImpulse1 = ws->impulses[k].tangentImpulse1;
                        cp.tangentImpulse2 = ws->impulses[k].tangentImpulse2;
                        wsUsed[k] = true;
                        ptMatched[i] = true;
                        break;
                    }
                }
            }
        }

        // Spatial proximity fallback when a corner crosses a clip boundary or reference face flips
        if (ws) {
            constexpr float kMaxMatchDistSq = 0.04f * 0.04f;
            for (int i = 0; i < manifold.count; ++i) {
                if (ptMatched[i]) continue;
                ContactPoint& cp = cc.points[i];
                int bestK = -1;
                float bestDistSq = kMaxMatchDistSq;
                for (int k = 0; k < ws->count; ++k) {
                    if (wsUsed[k]) continue;
                    float dA = (cp.localAnchorA - ws->impulses[k].localAnchorA).magnitudeSquared();
                    float dB = (cp.localAnchorB - ws->impulses[k].localAnchorB).magnitudeSquared();
                    float d2 = std::max(dA, dB);
                    if (d2 < bestDistSq) {
                        bestDistSq = d2;
                        bestK = k;
                    }
                }
                if (bestK >= 0) {
                    cp.normalImpulse = ws->impulses[bestK].normalImpulse;
                    cp.tangentImpulse1 = ws->impulses[bestK].tangentImpulse1;
                    cp.tangentImpulse2 = ws->impulses[bestK].tangentImpulse2;
                    wsUsed[bestK] = true;
                    ptMatched[i] = true;
                }
            }
        }

        outContacts.push_back(cc);
    }

    return anyPhysicallyOverlapping;
}
