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

// Reduce arbitrary polygon clip points (up to 16) to at most 4 points maximizing support area.
void reduceManifoldPoints(const std::vector<RawContactPoint>& candidates, const Vec3& normal, ManifoldResult& out) {
    out.count = 0;
    if (candidates.empty()) return;
    if (candidates.size() <= 4) {
        for (const auto& c : candidates) out.points[out.count++] = c;
        return;
    }

    // 1. Deepest point
    int idx0 = 0;
    for (int i = 1; i < static_cast<int>(candidates.size()); ++i) {
        if (candidates[i].depth > candidates[idx0].depth) idx0 = i;
    }

    // 2. Farthest from idx0
    int idx1 = idx0;
    float maxDistSq = -1.0f;
    for (int i = 0; i < static_cast<int>(candidates.size()); ++i) {
        float d2 = (candidates[i].point - candidates[idx0].point).magnitudeSquared();
        if (d2 > maxDistSq) { maxDistSq = d2; idx1 = i; }
    }

    // 3. Largest signed triangle area with (idx0, idx1)
    int idx2 = idx0;
    float maxArea = -1.0f;
    Vec3 e01 = candidates[idx1].point - candidates[idx0].point;
    for (int i = 0; i < static_cast<int>(candidates.size()); ++i) {
        if (i == idx0 || i == idx1) continue;
        Vec3 c = e01.cross(candidates[i].point - candidates[idx0].point);
        float a = std::fabs(c.dot(normal));
        if (a > maxArea) { maxArea = a; idx2 = i; }
    }

    // 4. Largest area expanding triangle (idx0, idx1, idx2)
    int idx3 = idx0;
    float maxQuad = -1.0f;
    for (int i = 0; i < static_cast<int>(candidates.size()); ++i) {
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

    std::vector<RawContactPoint> candidates;
    candidates.reserve(8);
    for (int i = 0; i < 8; ++i) {
        float sx = (i & 1) ? 1.0f : -1.0f;
        float sy = (i & 2) ? 1.0f : -1.0f;
        float sz = (i & 4) ? 1.0f : -1.0f;
        Vec3 v = tfBox.pos + ax * sx + ay * sy + az * sz;
        float dist = (v - tfP.pos).dot(planeN);
        float depth = -dist;
        if (depth >= -margin) {
            Vec3 contactPt = v + planeN * (0.5f * depth);
            candidates.push_back({contactPt, depth, static_cast<uint32_t>(100 + i)});
        }
    }

    if (candidates.empty()) return res;
    res.hit = true;
    res.normal = -planeN; // A (Box) -> B (Plane)
    reduceManifoldPoints(candidates, res.normal, res);
    return res;
}

// --- 5. Box - Box (15-axis SAT + Sutherland-Hodgman face clipping -> 4-pt manifold) ---
struct ClipVertex {
    Vec3 pos;
    uint32_t id;
};

std::vector<ClipVertex> clipPolygonAgainstPlane(const std::vector<ClipVertex>& poly,
                                                const Vec3& planeNormal,
                                                float planeOffset,
                                                uint32_t edgeTag) {
    std::vector<ClipVertex> out;
    if (poly.empty()) return out;
    out.reserve(poly.size() + 1);

    const size_t n = poly.size();
    for (size_t i = 0; i < n; ++i) {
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
            out.push_back({a.pos + (b.pos - a.pos) * t, (a.id & 0xFFFFu) | (edgeTag << 16)});
        } else if (!aIn && bIn) {
            float t = da / (da - db);
            out.push_back({a.pos + (b.pos - a.pos) * t, (b.id & 0xFFFFu) | (edgeTag << 16)});
            out.push_back(b);
        }
    }
    return out;
}

void buildIncidentFace(const FixtureTransform& tf, const Vec3& h, const Vec3& refNormal,
                       std::vector<ClipVertex>& outVerts, uint32_t& outFaceIdx) {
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

    outVerts.resize(4);
    outVerts[0] = {faceCenter - u - v, (outFaceIdx << 4) | 0u};
    outVerts[1] = {faceCenter + u - v, (outFaceIdx << 4) | 1u};
    outVerts[2] = {faceCenter + u + v, (outFaceIdx << 4) | 2u};
    outVerts[3] = {faceCenter - u + v, (outFaceIdx << 4) | 3u};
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

    // Prefer face axes slightly over edge-edge axes to avoid numerical chatter
    constexpr float EDGE_BIAS = 1.02f;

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
        if (pen < bestPen - 1e-4f) {
            bestPen = pen;
            bestCode = 3 + i;
            bestAxis = (toB.dot(axis) >= 0.0f) ? axis : -axis;
        }
    }

    // Edge-edge cross axes (6..14)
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
            if (pen * EDGE_BIAS < bestPen) {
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

    std::vector<ClipVertex> poly;
    uint32_t incFaceIdx = 0;
    buildIncidentFace(tfInc, hInc, refNormal, poly, incFaceIdx);

    Vec3 refAxes[3] = {matCol(tfRef.R, 0), matCol(tfRef.R, 1), matCol(tfRef.R, 2)};
    int uAxis = (refAxisIdx + 1) % 3;
    int vAxis = (refAxisIdx + 2) % 3;
    Vec3 refFaceCenter = tfRef.pos + refNormal * vecComp(hRef, refAxisIdx);

    // Clip incident quad against the 4 side planes of the reference face
    poly = clipPolygonAgainstPlane(poly,  refAxes[uAxis],  refAxes[uAxis].dot(refFaceCenter) + vecComp(hRef, uAxis), 1u);
    poly = clipPolygonAgainstPlane(poly, -refAxes[uAxis], -refAxes[uAxis].dot(refFaceCenter) + vecComp(hRef, uAxis), 2u);
    poly = clipPolygonAgainstPlane(poly,  refAxes[vAxis],  refAxes[vAxis].dot(refFaceCenter) + vecComp(hRef, vAxis), 3u);
    poly = clipPolygonAgainstPlane(poly, -refAxes[vAxis], -refAxes[vAxis].dot(refFaceCenter) + vecComp(hRef, vAxis), 4u);

    float refPlaneOffset = refNormal.dot(refFaceCenter);
    std::vector<RawContactPoint> candidates;
    candidates.reserve(poly.size());
    for (const auto& cv : poly) {
        float dist = refNormal.dot(cv.pos) - refPlaneOffset;
        float depth = -dist;
        if (depth >= -margin) {
            // Project onto reference plane midpoint for balanced torque arms
            Vec3 contactPt = cv.pos + refNormal * (0.5f * depth);
            uint32_t key = (static_cast<uint32_t>(bestCode) << 24) ^ cv.id;
            candidates.push_back({contactPt, depth, key});
        }
    }

    if (candidates.empty()) {
        res.hit = false;
        return res;
    }

    reduceManifoldPoints(candidates, res.normal, res);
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
    Vec3 up = tfC.rot.rotate({0.0f, 1.0f, 0.0f});
    Vec3 u = tfC.rot.rotate({1.0f, 0.0f, 0.0f});
    Vec3 v = tfC.rot.rotate({0.0f, 0.0f, 1.0f});

    // Sample 8 rim points on both caps + deepest radial point
    std::vector<RawContactPoint> candidates;
    candidates.reserve(16);
    constexpr float TWO_PI = 6.28318530718f;
    for (int cap = 0; cap < 2; ++cap) {
        Vec3 capCenter = tfC.pos + up * (cap == 0 ? -hh : hh);
        for (int k = 0; k < 8; ++k) {
            float ang = TWO_PI * static_cast<float>(k) / 8.0f;
            Vec3 pt = capCenter + (u * std::cos(ang) + v * std::sin(ang)) * r;
            float depth = -(pt - tfP.pos).dot(planeN);
            if (depth >= -margin) {
                candidates.push_back({pt + planeN * (0.5f * depth), depth, static_cast<uint32_t>(300 + cap * 8 + k)});
            }
        }
    }
    if (candidates.empty()) return res;
    res.hit = true;
    res.normal = -planeN;
    reduceManifoldPoints(candidates, res.normal, res);
    return res;
}

ManifoldResult collideConvexHullPlane(const Fixture* fHull, const FixtureTransform& tfH,
                                      const Fixture* fPlane, const FixtureTransform& tfP,
                                      float margin) {
    ManifoldResult res;
    const auto* entry = fHull->world.shapePool.get(fHull->shapeHandle);
    if (!entry || entry->kind != PooledShapeKind::CONVEX_HULL || entry->hull.vertices.empty()) return res;

    Vec3 planeN = getPlaneWorldNormal(fPlane, tfP);
    std::vector<RawContactPoint> candidates;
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
    reduceManifoldPoints(candidates, res.normal, res);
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

bool runGjkEpa(const ConvexSupport& a, const ConvexSupport& b, ManifoldResult& out, uint32_t baseId = 500u) {
    Vec3 dir = b.center() - a.center();
    if (dir.magnitudeSquared() < 1e-10f) dir = {1.0f, 0.0f, 0.0f};

    GjkSimplex simplex;
    simplex.pushFront(minkowskiSupport(a, b, dir));
    dir = -simplex.v[0].p;
    if (dir.magnitudeSquared() < 1e-12f) dir = {0.0f, 1.0f, 0.0f};

    bool hit = false;
    for (int iter = 0; iter < 32; ++iter) {
        MinkowskiVertex sup = minkowskiSupport(a, b, dir);
        if (sup.p.dot(dir) < 0.0f) return false; // Separated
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
    if (!hit) return false;

    // Ensure full 4-vertex tetrahedron before EPA
    static const Vec3 fallbackDirs[6] = {
        {1, 0, 0}, {-1, 0, 0}, {0, 1, 0}, {0, -1, 0}, {0, 0, 1}, {0, 0, -1}
    };
    for (int k = 0; simplex.count < 4 && k < 6; ++k) {
        MinkowskiVertex mv = minkowskiSupport(a, b, fallbackDirs[k]);
        bool dup = false;
        for (int j = 0; j < simplex.count; ++j) {
            if ((mv.p - simplex.v[j].p).magnitudeSquared() < 1e-8f) { dup = true; break; }
        }
        if (!dup) simplex.v[simplex.count++] = mv;
    }
    if (simplex.count < 4) return false;

    // EPA expanding polytope
    std::vector<MinkowskiVertex> verts(simplex.v, simplex.v + 4);
    struct EpaFace {
        int i0, i1, i2;
        Vec3 normal;
        float dist;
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
    std::vector<EpaFace> faces;
    faces.reserve(64);
    const int initIdx[4][3] = {{0, 1, 2}, {0, 3, 1}, {0, 2, 3}, {1, 3, 2}};
    for (int f = 0; f < 4; ++f) {
        EpaFace ef;
        if (makeFace(initIdx[f][0], initIdx[f][1], initIdx[f][2], centroid, ef)) {
            faces.push_back(ef);
        }
    }
    if (faces.empty()) return false;

    int bestFace = 0;
    for (int iter = 0; iter < 32; ++iter) {
        bestFace = 0;
        float minDist = faces[0].dist;
        for (int i = 1; i < static_cast<int>(faces.size()); ++i) {
            if (faces[i].dist < minDist) {
                minDist = faces[i].dist;
                bestFace = i;
            }
        }

        Vec3 searchDir = faces[bestFace].normal;
        MinkowskiVertex sup = minkowskiSupport(a, b, searchDir);
        float supDist = sup.p.dot(searchDir);
        if (supDist - minDist < 1e-4f || verts.size() >= 64) {
            break;
        }

        // Remove faces visible from sup and collect horizon edges
        std::vector<std::pair<int, int>> horizon;
        std::vector<EpaFace> remaining;
        remaining.reserve(faces.size());
        auto addEdge = [&](int u, int v) {
            for (auto it = horizon.begin(); it != horizon.end(); ++it) {
                if (it->first == v && it->second == u) {
                    horizon.erase(it);
                    return;
                }
            }
            horizon.emplace_back(u, v);
        };

        for (const auto& f : faces) {
            if (f.normal.dot(sup.p - verts[f.i0].p) > 1e-6f) {
                addEdge(f.i0, f.i1);
                addEdge(f.i1, f.i2);
                addEdge(f.i2, f.i0);
            } else {
                remaining.push_back(f);
            }
        }
        if (horizon.empty()) break;

        int newIdx = static_cast<int>(verts.size());
        verts.push_back(sup);
        for (const auto& e : horizon) {
            EpaFace nf;
            if (makeFace(e.first, e.second, newIdx, centroid, nf)) {
                remaining.push_back(nf);
            }
        }
        if (remaining.empty()) break;
        faces = std::move(remaining);
    }

    const EpaFace& bf = faces[bestFace];
    float depth = bf.dist;
    if (depth < 0.0f) return false;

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

    // EPA normal on Minkowski difference (A - B) points outward from origin toward A - B,
    // which is the direction to push A away from B, i.e., B -> A; flip to A -> B.
    Vec3 normalAB = bf.normal;
    if (normalAB.dot(b.center() - a.center()) < 0.0f) {
        normalAB = -normalAB;
    }

    auto buildSupportFace = [](const ConvexSupport& s, const Vec3& worldDir,
                               std::vector<ClipVertex>& outPoly,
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
                    outPoly.reserve(N);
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
                std::vector<FaceVert> coplanar;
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
                    // Build tangent frame (t1, t2) with t1 x t2 == worldDir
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
                    // 2D Andrew's monotone chain convex hull in (u, v) -> CCW when viewed from +worldDir
                    std::sort(coplanar.begin(), coplanar.end(), [](const FaceVert& p, const FaceVert& q) {
                        if (std::fabs(p.u - q.u) > 1e-5f) return p.u < q.u;
                        return p.v < q.v;
                    });
                    auto cross2D = [](const FaceVert& o, const FaceVert& p, const FaceVert& q) {
                        return (p.u - o.u) * (q.v - o.v) - (p.v - o.v) * (q.u - o.u);
                    };
                    std::vector<FaceVert> hull2d;
                    hull2d.reserve(coplanar.size() * 2);
                    for (const auto& pt : coplanar) {
                        while (hull2d.size() >= 2 && cross2D(hull2d[hull2d.size() - 2], hull2d.back(), pt) <= 1e-6f) {
                            hull2d.pop_back();
                        }
                        hull2d.push_back(pt);
                    }
                    size_t lowerSize = hull2d.size();
                    for (int i = static_cast<int>(coplanar.size()) - 2; i >= 0; --i) {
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
    };

    std::vector<ClipVertex> polyA, polyB;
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

        const std::vector<ClipVertex>& refPoly = refIsA ? polyA : polyB;
        const Vec3& refNormal = refIsA ? faceNormalA : faceNormalB;
        const uint32_t refFaceId = refIsA ? faceIdA : faceIdB;
        std::vector<ClipVertex> incPoly = refIsA ? polyB : polyA;

        const size_t refN = refPoly.size();
        for (size_t i = 0; i < refN && !incPoly.empty(); ++i) {
            const Vec3& e0 = refPoly[i].pos;
            const Vec3& e1 = refPoly[(i + 1) % refN].pos;
            Vec3 sideNormal = (e1 - e0).cross(refNormal);
            float snLen = sideNormal.magnitude();
            if (snLen < 1e-6f) continue;
            sideNormal *= (1.0f / snLen);
            float sideOffset = sideNormal.dot(e0);
            incPoly = clipPolygonAgainstPlane(incPoly, sideNormal, sideOffset, static_cast<uint32_t>(i + 1));
        }

        float refOffset = refNormal.dot(refPoly[0].pos);
        std::vector<RawContactPoint> candidates;
        candidates.reserve(incPoly.size());
        for (const auto& cv : incPoly) {
            float pen = refOffset - refNormal.dot(cv.pos);
            if (pen >= -1e-4f) {
                float d = std::max(0.0f, pen);
                Vec3 pos = cv.pos + refNormal * (0.5f * d);
                uint32_t cid = ((baseId & 0xFFu) << 16) | ((refFaceId & 0xFFu) << 8) | (cv.id & 0xFFu);
                candidates.push_back({pos, d, cid});
            }
        }
        if (!candidates.empty()) {
            out.hit = true;
            out.normal = normalAB;
            reduceManifoldPoints(candidates, normalAB, out);
            clipped = (out.count > 0);
        }
    }

    if (!clipped) {
        out.hit = true;
        out.normal = normalAB;
        addManifoldPoint(out, contactPt, depth, baseId);
    }
    return true;
}

// --- 8. Static Midphase BVH / Grid for TriangleMesh & Heightfield ---
bool isConvexShape(ObjectShape s) {
    return s == ObjectShape::SPHERE || s == ObjectShape::BOX ||
           s == ObjectShape::CAPSULE || s == ObjectShape::CYLINDER ||
           s == ObjectShape::CONVEX_HULL;
}

ManifoldResult collideConvexWithTriangles(const Fixture* fConvex, const FixtureTransform& tfC,
                                          const Fixture* fStatic, const FixtureTransform& tfS,
                                          bool isHeightfield) {
    ManifoldResult res;
    const auto* entry = fStatic->world.shapePool.get(fStatic->shapeHandle);
    if (!entry) return res;

    // Transform convex world AABB into static mesh/heightfield local space
    Aabb wBox = fConvex->aabb;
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

    std::vector<RawContactPoint> candidates;
    Vec3 bestNormal{};
    float deepest = -1.0f;

    auto testTri = [&](const Vec3& lv0, const Vec3& lv1, const Vec3& lv2, uint32_t triId) {
        Vec3 wv0 = tfS.pos + tfS.rot.rotate(lv0);
        Vec3 wv1 = tfS.pos + tfS.rot.rotate(lv1);
        Vec3 wv2 = tfS.pos + tfS.rot.rotate(lv2);

        Vec3 triN = (wv1 - wv0).cross(wv2 - wv0);
        float nLen = triN.magnitude();
        if (nLen < 1e-8f) return;
        triN *= (1.0f / nLen);

        ConvexSupport supB;
        supB.isTriangle = true;
        supB.tri[0] = wv0;
        supB.tri[1] = wv1;
        supB.tri[2] = wv2;

        ManifoldResult triRes;
        if (!runGjkEpa(supA, supB, triRes, 7000u + triId)) return;

        // Enforce outward/upward triangle normal for heightfields to prevent backface snagging
        if (isHeightfield && triN.dot(Vec3{0.0f, 1.0f, 0.0f}) < 0.0f) triN = -triN;
        if (triRes.normal.dot(triN) > 0.0f) {
            triRes.normal = -triN; // A (convex) -> B (static) should oppose triN
        }

        for (int i = 0; i < triRes.count; ++i) {
            candidates.push_back(triRes.points[i]);
            if (triRes.points[i].depth > deepest) {
                deepest = triRes.points[i].depth;
                bestNormal = triRes.normal;
            }
        }
    };

    if (isHeightfield && entry->kind == PooledShapeKind::HEIGHTFIELD) {
        entry->heightfield.queryAabbTriangles(localQuery, testTri);
    } else if (!isHeightfield && entry->kind == PooledShapeKind::TRIANGLE_MESH) {
        const auto& mesh = entry->mesh;
        mesh.queryAabb(localQuery, [&](uint32_t tIdx) {
            uint32_t i0 = mesh.indices[tIdx * 3 + 0];
            uint32_t i1 = mesh.indices[tIdx * 3 + 1];
            uint32_t i2 = mesh.indices[tIdx * 3 + 2];
            testTri(mesh.vertices[i0], mesh.vertices[i1], mesh.vertices[i2], tIdx);
        });
    }

    if (candidates.empty()) return res;
    res.hit = true;
    res.normal = bestNormal;
    reduceManifoldPoints(candidates, res.normal, res);
    return res;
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

    ManifoldResult manifold;
    if (sA == ObjectShape::SPHERE && sB == ObjectShape::SPHERE) {
        manifold = collideSphereSphere(fA, tfA, fB, tfB, margin);
    } else if (sA == ObjectShape::SPHERE && sB == ObjectShape::PLANE) {
        manifold = collideSpherePlane(fA, tfA, fB, tfB, margin);
    } else if (sA == ObjectShape::PLANE && sB == ObjectShape::SPHERE) {
        manifold = collideSpherePlane(fB, tfB, fA, tfA, margin);
        flipManifold(manifold);
    } else if (sA == ObjectShape::SPHERE && sB == ObjectShape::BOX) {
        manifold = collideSphereBox(fA, tfA, fB, tfB, margin);
    } else if (sA == ObjectShape::BOX && sB == ObjectShape::SPHERE) {
        manifold = collideSphereBox(fB, tfB, fA, tfA, margin);
        flipManifold(manifold);
    } else if (sA == ObjectShape::BOX && sB == ObjectShape::PLANE) {
        manifold = collideBoxPlane(fA, tfA, fB, tfB, margin);
    } else if (sA == ObjectShape::PLANE && sB == ObjectShape::BOX) {
        manifold = collideBoxPlane(fB, tfB, fA, tfA, margin);
        flipManifold(manifold);
    } else if (sA == ObjectShape::BOX && sB == ObjectShape::BOX) {
        manifold = collideBoxBox(fA, tfA, fB, tfB, margin);
    } else if (sA == ObjectShape::CAPSULE && sB == ObjectShape::PLANE) {
        manifold = collideCapsulePlane(fA, tfA, fB, tfB, margin);
    } else if (sA == ObjectShape::PLANE && sB == ObjectShape::CAPSULE) {
        manifold = collideCapsulePlane(fB, tfB, fA, tfA, margin);
        flipManifold(manifold);
    } else if (sA == ObjectShape::CYLINDER && sB == ObjectShape::PLANE) {
        manifold = collideCylinderPlane(fA, tfA, fB, tfB, margin);
    } else if (sA == ObjectShape::PLANE && sB == ObjectShape::CYLINDER) {
        manifold = collideCylinderPlane(fB, tfB, fA, tfA, margin);
        flipManifold(manifold);
    } else if (sA == ObjectShape::CONVEX_HULL && sB == ObjectShape::PLANE) {
        manifold = collideConvexHullPlane(fA, tfA, fB, tfB, margin);
    } else if (sA == ObjectShape::PLANE && sB == ObjectShape::CONVEX_HULL) {
        manifold = collideConvexHullPlane(fB, tfB, fA, tfA, margin);
        flipManifold(manifold);
    } else if (isConvexShape(sA) && (sB == ObjectShape::TRIANGLE_MESH || sB == ObjectShape::HEIGHTFIELD)) {
        manifold = collideConvexWithTriangles(fA, tfA, fB, tfB, sB == ObjectShape::HEIGHTFIELD);
    } else if ((sA == ObjectShape::TRIANGLE_MESH || sA == ObjectShape::HEIGHTFIELD) && isConvexShape(sB)) {
        manifold = collideConvexWithTriangles(fB, tfB, fA, tfA, sA == ObjectShape::HEIGHTFIELD);
        flipManifold(manifold);
    } else if (isConvexShape(sA) && isConvexShape(sB)) {
        ConvexSupport supA{fA, tfA, false, {}};
        ConvexSupport supB{fB, tfB, false, {}};
        runGjkEpa(supA, supB, manifold, 500u);
    }

    if (!manifold.hit || manifold.count == 0) return false;

    float maxDepth = -std::numeric_limits<float>::infinity();
    for (int i = 0; i < manifold.count; ++i) {
        maxDepth = std::max(maxDepth, manifold.points[i].depth);
    }

    const bool physicallyOverlapping = (maxDepth >= 0.0f);
    if (isSensorPair) {
        return physicallyOverlapping;
    }

    ContactConstraint cc;
    cc.a = fA->body;
    cc.b = fB->body;
    cc.fA = fA;
    cc.fB = fB;
    cc.normal = manifold.normal;
    cc.restitution = std::max(fA->getRestitution(), fB->getRestitution());
    cc.staticFriction = std::sqrt(std::max(0.0f, fA->getStaticFriction() * fB->getStaticFriction()));
    cc.kineticFriction = std::sqrt(std::max(0.0f, fA->getKineticFriction() * fB->getKineticFriction()));
    cc.pointCount = manifold.count;

    // Warm-start lookup by canonical fixture ID pair + ContactID feature key
    auto wsIt = world.warmStartImpulses.find({fA->id, fB->id});
    const WarmStartData* ws = (wsIt != world.warmStartImpulses.end()) ? &wsIt->second : nullptr;

    for (int i = 0; i < manifold.count; ++i) {
        ContactPoint& cp = cc.points[i];
        cp.point = manifold.points[i].point;
        cp.depth = manifold.points[i].depth;
        cp.localAnchorA = fA->body->worldToLocal(cp.point + cc.normal * (0.5f * cp.depth));
        cp.localAnchorB = fB->body->worldToLocal(cp.point - cc.normal * (0.5f * cp.depth));
        cp.id.key = manifold.points[i].id;

        if (ws) {
            for (int k = 0; k < ws->count; ++k) {
                if (ws->impulses[k].id == cp.id) {
                    cp.normalImpulse = ws->impulses[k].normalImpulse;
                    cp.tangentImpulse1 = ws->impulses[k].tangentImpulse1;
                    cp.tangentImpulse2 = ws->impulses[k].tangentImpulse2;
                    break;
                }
            }
        }
    }

    outContacts.push_back(cc);
    return physicallyOverlapping;
}
