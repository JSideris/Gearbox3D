#pragma once
#include "shape-pool.h"
#include "constants.h"

// Shared support map and simplex reduction for discrete and swept collision.
namespace gjk {
template<class Shape>
Vec3 localSupport(const Shape* fixture, const Vec3& dir) {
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
    return localPt;
}

struct MinkowskiVertex {
    Vec3 p;  // pA - pB
    Vec3 pA;
    Vec3 pB;
};

template<class Support>
MinkowskiVertex minkowskiSupport(const Support& a, const Support& b, const Vec3& dir) {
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

inline Vec3 closestPointOnTriangleSimplex(GjkSimplex& s, float w[4]) {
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

inline Vec3 closestPointOnSimplex(GjkSimplex& s, float w[4]) {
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

} // namespace gjk
