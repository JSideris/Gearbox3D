#include "world.h"
#include "body.h"
#include "fixture.h"
#include <unordered_set>
#include <algorithm>
#include <cmath>
#include <limits>

namespace {

void getFixtureWorldPose(const Fixture* f, Vec3& outPos, Quat& outRot) {
    Vec3 bPos = f->body ? f->body->getPosition() : Vec3{};
    Quat bRot = f->body ? f->body->getOrientation() : Quat::identity();
    outPos = bPos + bRot.rotate(f->getLocalPosition());
    outRot = (bRot * f->getLocalOrientation()).normalized();
}

bool rayTriangleMT(const Vec3& orig, const Vec3& dir,
                   const Vec3& v0, const Vec3& v1, const Vec3& v2,
                   float maxT, float& outT, Vec3& outNormal) {
    Vec3 e1 = v1 - v0;
    Vec3 e2 = v2 - v0;
    Vec3 h = dir.cross(e2);
    float a = e1.dot(h);
    if (std::fabs(a) < 1e-8f) return false;
    float f = 1.0f / a;
    Vec3 s = orig - v0;
    float u = f * s.dot(h);
    if (u < 0.0f || u > 1.0f) return false;
    Vec3 q = s.cross(e1);
    float v = f * dir.dot(q);
    if (v < 0.0f || u + v > 1.0f) return false;
    float t = f * e2.dot(q);
    if (t < 0.0f || t > maxT) return false;
    Vec3 n = e1.cross(e2).normalized();
    if (n.dot(dir) > 0.0f) n = -n;
    outT = t;
    outNormal = n;
    return true;
}

bool raySphereLocal(const Vec3& o, const Vec3& d, float r, float maxT, float& outT, Vec3& outN) {
    float a = d.dot(d);
    if (a < 1e-12f) return false;
    float b = o.dot(d);
    float c = o.dot(o) - r * r;
    if (c <= 0.0f) {
        outT = 0.0f;
        outN = (o.magnitudeSquared() > 1e-8f) ? o.normalized() : (-d).normalized();
        return true;
    }
    float disc = b * b - a * c;
    if (disc < 0.0f) return false;
    float t = (-b - std::sqrt(disc)) / a;
    if (t < 0.0f || t > maxT) return false;
    outT = t;
    outN = (o + d * t).normalized();
    return true;
}

bool rayBoxLocal(const Vec3& o, const Vec3& d, const Vec3& h, float maxT, float& outT, Vec3& outN) {
    float tmin = 0.0f;
    float tmax = maxT;
    Vec3 hitN{0.0f, 1.0f, 0.0f};

    auto slab = [&](float origin, float dir, float half, int axis) -> bool {
        if (std::fabs(dir) < 1e-8f) {
            return std::fabs(origin) <= half;
        }
        float invD = 1.0f / dir;
        float t1 = (-half - origin) * invD;
        float t2 = (half - origin) * invD;
        float sign = -1.0f;
        if (t1 > t2) { std::swap(t1, t2); sign = 1.0f; }
        if (t1 > tmin) {
            tmin = t1;
            hitN = {axis == 0 ? sign : 0.0f, axis == 1 ? sign : 0.0f, axis == 2 ? sign : 0.0f};
        }
        tmax = std::min(tmax, t2);
        return tmin <= tmax;
    };

    if (!slab(o.x, d.x, h.x, 0)) return false;
    if (!slab(o.y, d.y, h.y, 1)) return false;
    if (!slab(o.z, d.z, h.z, 2)) return false;
    if (tmin < 0.0f || tmin > maxT) return false;

    outT = tmin;
    outN = hitN;
    return true;
}

bool rayCylinderLocal(const Vec3& o, const Vec3& d, float r, float hh, float maxT, float& outT, Vec3& outN) {
    float bestT = maxT + 1.0f;
    Vec3 bestN{0.0f, 1.0f, 0.0f};
    bool hit = false;

    // 1. Infinite cylinder barrel x^2 + z^2 = r^2 clipped to |y| <= hh
    float a = d.x * d.x + d.z * d.z;
    float b = o.x * d.x + o.z * d.z;
    float c = o.x * o.x + o.z * o.z - r * r;
    if (a > 1e-10f) {
        float disc = b * b - a * c;
        if (disc >= 0.0f) {
            float t = (-b - std::sqrt(disc)) / a;
            if (t >= 0.0f && t <= bestT) {
                float y = o.y + d.y * t;
                if (std::fabs(y) <= hh) {
                    bestT = t;
                    bestN = Vec3{o.x + d.x * t, 0.0f, o.z + d.z * t}.normalized();
                    hit = true;
                }
            }
        }
    }

    // 2. Top & bottom caps
    if (std::fabs(d.y) > 1e-8f) {
        for (int s = -1; s <= 1; s += 2) {
            float capY = static_cast<float>(s) * hh;
            float t = (capY - o.y) / d.y;
            if (t >= 0.0f && t <= bestT) {
                float px = o.x + d.x * t;
                float pz = o.z + d.z * t;
                if (px * px + pz * pz <= r * r) {
                    bestT = t;
                    bestN = {0.0f, static_cast<float>(s), 0.0f};
                    hit = true;
                }
            }
        }
    }

    if (hit && bestT <= maxT) {
        outT = bestT;
        outN = bestN;
        return true;
    }
    return false;
}

bool rayCapsuleLocal(const Vec3& o, const Vec3& d, float r, float hh, float maxT, float& outT, Vec3& outN) {
    float bestT = maxT + 1.0f;
    Vec3 bestN{0.0f, 1.0f, 0.0f};
    bool hit = false;

    // 1. Barrel
    float a = d.x * d.x + d.z * d.z;
    float b = o.x * d.x + o.z * d.z;
    float c = o.x * o.x + o.z * o.z - r * r;
    if (a > 1e-10f) {
        float disc = b * b - a * c;
        if (disc >= 0.0f) {
            float t = (-b - std::sqrt(disc)) / a;
            if (t >= 0.0f && t <= bestT) {
                float y = o.y + d.y * t;
                if (std::fabs(y) <= hh) {
                    bestT = t;
                    bestN = Vec3{o.x + d.x * t, 0.0f, o.z + d.z * t}.normalized();
                    hit = true;
                }
            }
        }
    }

    // 2. Top and bottom spheres
    for (int s = -1; s <= 1; s += 2) {
        float st;
        Vec3 sn;
        Vec3 capO{o.x, o.y - static_cast<float>(s) * hh, o.z};
        if (raySphereLocal(capO, d, r, std::min(maxT, bestT), st, sn)) {
            bestT = st;
            bestN = sn;
            hit = true;
        }
    }

    if (hit && bestT <= maxT) {
        outT = bestT;
        outN = bestN;
        return true;
    }
    return false;
}

bool raycastFixture(const Fixture* f, const Vec3& origin, const Vec3& dir,
                    float maxT, float& outT, Vec3& outNormal) {
    Vec3 fPos;
    Quat fRot;
    getFixtureWorldPose(f, fPos, fRot);

    Vec3 lo = fRot.inverseRotate(origin - fPos);
    Vec3 ld = fRot.inverseRotate(dir);
    float t = 0.0f;
    Vec3 ln{0.0f, 1.0f, 0.0f};
    bool hit = false;

    switch (f->shape) {
        case ObjectShape::SPHERE:
            hit = raySphereLocal(lo, ld, f->getRadius(), maxT, t, ln);
            break;
        case ObjectShape::BOX:
            hit = rayBoxLocal(lo, ld, f->getHalfExtents(), maxT, t, ln);
            break;
        case ObjectShape::CAPSULE:
            hit = rayCapsuleLocal(lo, ld, f->getRadius(), f->getHalfHeight(), maxT, t, ln);
            break;
        case ObjectShape::CYLINDER:
            hit = rayCylinderLocal(lo, ld, f->getRadius(), f->getHalfHeight(), maxT, t, ln);
            break;
        case ObjectShape::PLANE: {
            const auto& fd = f->world.liveFixtureFloatData;
            Vec3 pn{
                fd[GET_FIXTURE_FDATA_INDEX(f->worldIndex, FIXTURE_FDATA_EXTRA_0)],
                fd[GET_FIXTURE_FDATA_INDEX(f->worldIndex, FIXTURE_FDATA_EXTRA_1)],
                fd[GET_FIXTURE_FDATA_INDEX(f->worldIndex, FIXTURE_FDATA_EXTRA_2)]
            };
            float denom = pn.dot(ld);
            if (std::fabs(denom) > 1e-8f) {
                float rt = -pn.dot(lo) / denom;
                if (rt >= 0.0f && rt <= maxT) {
                    t = rt;
                    ln = (denom < 0.0f) ? pn : -pn;
                    hit = true;
                }
            }
            break;
        }
        case ObjectShape::CONVEX_HULL: {
            const auto* entry = f->world.shapePool.get(f->shapeHandle);
            if (entry && entry->kind == PooledShapeKind::CONVEX_HULL) {
                const auto& hull = entry->hull;
                if (hull.indices.size() >= 3) {
                    float bestT = maxT + 1.0f;
                    for (size_t i = 0; i + 2 < hull.indices.size(); i += 3) {
                        float triT;
                        Vec3 triN;
                        if (rayTriangleMT(lo, ld,
                                          hull.vertices[hull.indices[i]],
                                          hull.vertices[hull.indices[i + 1]],
                                          hull.vertices[hull.indices[i + 2]],
                                          std::min(maxT, bestT), triT, triN)) {
                            bestT = triT;
                            ln = triN;
                            hit = true;
                        }
                    }
                    if (hit) t = bestT;
                } else {
                    Vec3 c = hull.localAabb.center();
                    hit = rayBoxLocal(lo - c, ld, hull.localAabb.extents(), maxT, t, ln);
                }
            }
            break;
        }
        case ObjectShape::TRIANGLE_MESH: {
            const auto* entry = f->world.shapePool.get(f->shapeHandle);
            if (entry && entry->kind == PooledShapeKind::TRIANGLE_MESH) {
                const auto& mesh = entry->mesh;
                float bestT = maxT + 1.0f;
                mesh.queryRay(lo, ld, maxT, [&](uint32_t tIdx) {
                    float triT;
                    Vec3 triN;
                    if (rayTriangleMT(lo, ld,
                                      mesh.vertices[mesh.indices[tIdx * 3 + 0]],
                                      mesh.vertices[mesh.indices[tIdx * 3 + 1]],
                                      mesh.vertices[mesh.indices[tIdx * 3 + 2]],
                                      std::min(maxT, bestT), triT, triN)) {
                        bestT = triT;
                        ln = triN;
                        hit = true;
                    }
                });
                if (hit) t = bestT;
            }
            break;
        }
        case ObjectShape::HEIGHTFIELD: {
            const auto* entry = f->world.shapePool.get(f->shapeHandle);
            if (entry && entry->kind == PooledShapeKind::HEIGHTFIELD) {
                const auto& hf = entry->heightfield;
                Vec3 pEnd = lo + ld * maxT;
                Aabb rayBox{
                    {std::min(lo.x, pEnd.x), std::min(lo.y, pEnd.y), std::min(lo.z, pEnd.z)},
                    {std::max(lo.x, pEnd.x), std::max(lo.y, pEnd.y), std::max(lo.z, pEnd.z)}
                };
                float bestT = maxT + 1.0f;
                hf.queryAabbTriangles(rayBox, [&](const Vec3& v0, const Vec3& v1, const Vec3& v2, uint32_t) {
                    float triT;
                    Vec3 triN;
                    if (rayTriangleMT(lo, ld, v0, v1, v2, std::min(maxT, bestT), triT, triN)) {
                        bestT = triT;
                        ln = triN;
                        hit = true;
                    }
                });
                if (hit) t = bestT;
            }
            break;
        }
        default:
            break;
    }

    if (!hit) return false;
    outT = t;
    outNormal = fRot.rotate(ln).normalized();
    return true;
}

Vec3 closestPointOnTriangle(const Vec3& p, const Vec3& a, const Vec3& b, const Vec3& c) {
    Vec3 ab = b - a;
    Vec3 ac = c - a;
    Vec3 ap = p - a;
    float d1 = ab.dot(ap);
    float d2 = ac.dot(ap);
    if (d1 <= 0.0f && d2 <= 0.0f) return a;

    Vec3 bp = p - b;
    float d3 = ab.dot(bp);
    float d4 = ac.dot(bp);
    if (d3 >= 0.0f && d4 <= d3) return b;

    float vc = d1 * d4 - d3 * d2;
    if (vc <= 0.0f && d1 >= 0.0f && d3 <= 0.0f) {
        float v = d1 / (d1 - d3);
        return a + ab * v;
    }

    Vec3 cp = p - c;
    float d5 = ab.dot(cp);
    float d6 = ac.dot(cp);
    if (d6 >= 0.0f && d5 <= d6) return c;

    float vb = d5 * d2 - d1 * d6;
    if (vb <= 0.0f && d2 >= 0.0f && d6 <= 0.0f) {
        float w = d2 / (d2 - d6);
        return a + ac * w;
    }

    float va = d3 * d6 - d5 * d4;
    if (va <= 0.0f && (d4 - d3) >= 0.0f && (d5 - d6) >= 0.0f) {
        float w = (d4 - d3) / ((d4 - d3) + (d5 - d6));
        return b + (c - b) * w;
    }

    float denom = 1.0f / (va + vb + vc);
    float v = vb * denom;
    float w = vc * denom;
    return a + ab * v + ac * w;
}

template <typename SupportFn>
bool gjkIntersect(SupportFn&& supportDiff, Vec3 dir) {
    if (dir.magnitudeSquared() < 1e-8f) dir = {1.0f, 0.0f, 0.0f};

    Vec3 s[4];
    int count = 0;
    s[count++] = supportDiff(dir);
    if (s[0].dot(dir) < 0.0f) return false;
    dir = -s[0];

    for (int iter = 0; iter < 32; ++iter) {
        if (dir.magnitudeSquared() < 1e-12f) return true;
        Vec3 a = supportDiff(dir);
        if (a.dot(dir) < 0.0f) return false;
        for (int i = std::min(count, 3); i > 0; --i) s[i] = s[i - 1];
        s[0] = a;
        if (count < 4) ++count;

        if (count == 2) {
            Vec3 ab = s[1] - s[0];
            Vec3 ao = -s[0];
            if (ab.dot(ao) > 0.0f) {
                dir = ab.cross(ao).cross(ab);
                if (dir.magnitudeSquared() < 1e-12f) return true;
            } else {
                count = 1;
                dir = ao;
            }
        } else if (count == 3) {
            Vec3 ab = s[1] - s[0];
            Vec3 ac = s[2] - s[0];
            Vec3 ao = -s[0];
            Vec3 abc = ab.cross(ac);
            if (abc.cross(ac).dot(ao) > 0.0f) {
                if (ac.dot(ao) > 0.0f) {
                    s[1] = s[2]; count = 2;
                    dir = ac.cross(ao).cross(ac);
                } else {
                    count = 2;
                    dir = ab.cross(ao).cross(ab);
                }
            } else if (ab.cross(abc).dot(ao) > 0.0f) {
                count = 2;
                dir = ab.cross(ao).cross(ab);
            } else if (abc.dot(ao) > 0.0f) {
                dir = abc;
            } else {
                std::swap(s[1], s[2]);
                dir = -abc;
            }
        } else {
            Vec3 ab = s[1] - s[0];
            Vec3 ac = s[2] - s[0];
            Vec3 ad = s[3] - s[0];
            Vec3 ao = -s[0];
            Vec3 abc = ab.cross(ac);
            Vec3 acd = ac.cross(ad);
            Vec3 adb = ad.cross(ab);
            if (abc.dot(ao) > 0.0f) {
                count = 3; dir = abc;
            } else if (acd.dot(ao) > 0.0f) {
                s[1] = s[2]; s[2] = s[3]; count = 3; dir = acd;
            } else if (adb.dot(ao) > 0.0f) {
                s[2] = s[1]; s[1] = s[3]; count = 3; dir = adb;
            } else {
                return true;
            }
        }
    }
    return false;
}

bool sphereOverlapsAabbLocal(const Vec3& lc, float radius, const Aabb& lb) {
    Vec3 clamped{
        std::clamp(lc.x, lb.min.x, lb.max.x),
        std::clamp(lc.y, lb.min.y, lb.max.y),
        std::clamp(lc.z, lb.min.z, lb.max.z)
    };
    return (lc - clamped).magnitudeSquared() <= radius * radius;
}

bool gjkSphereOverlapsConvexHull(const ConvexHullData& hull, const Vec3& lc, float radius) {
    if (hull.vertices.empty()) return false;
    if (!sphereOverlapsAabbLocal(lc, radius, hull.localAabb)) return false;

    const auto& verts = hull.vertices;
    auto supportDiff = [&](const Vec3& d) -> Vec3 {
        float bestDot = -std::numeric_limits<float>::infinity();
        size_t bestIdx = 0;
        for (size_t i = 0; i < verts.size(); ++i) {
            float dot = verts[i].dot(d);
            if (dot > bestDot) { bestDot = dot; bestIdx = i; }
        }
        Vec3 pHull = verts[bestIdx];
        float lenSq = d.magnitudeSquared();
        Vec3 pSphere = lc;
        if (radius > 0.0f) {
            pSphere = (lenSq > 1e-12f)
                ? (lc - d * (radius / std::sqrt(lenSq)))
                : (lc - Vec3{radius, 0.0f, 0.0f});
        }
        return pHull - pSphere;
    };

    Vec3 hullCenter = (hull.localAabb.min + hull.localAabb.max) * 0.5f;
    return gjkIntersect(supportDiff, hullCenter - lc);
}

bool sphereOverlapsFixture(const Fixture* f, const Vec3& center, float radius) {
    Vec3 fPos;
    Quat fRot;
    getFixtureWorldPose(f, fPos, fRot);
    Vec3 lc = fRot.inverseRotate(center - fPos);

    switch (f->shape) {
        case ObjectShape::POINT:
            return lc.magnitudeSquared() <= radius * radius;
        case ObjectShape::SPHERE: {
            float rSum = radius + f->getRadius();
            return lc.magnitudeSquared() <= rSum * rSum;
        }
        case ObjectShape::BOX: {
            Vec3 h = f->getHalfExtents();
            Vec3 clamped{
                std::clamp(lc.x, -h.x, h.x),
                std::clamp(lc.y, -h.y, h.y),
                std::clamp(lc.z, -h.z, h.z)
            };
            return (lc - clamped).magnitudeSquared() <= radius * radius;
        }
        case ObjectShape::CAPSULE: {
            float hh = f->getHalfHeight();
            float cy = std::clamp(lc.y, -hh, hh);
            Vec3 d{lc.x, lc.y - cy, lc.z};
            float rSum = radius + f->getRadius();
            return d.magnitudeSquared() <= rSum * rSum;
        }
        case ObjectShape::CYLINDER: {
            float r = f->getRadius();
            float hh = f->getHalfHeight();
            float dy = std::max(0.0f, std::fabs(lc.y) - hh);
            float rad = std::sqrt(lc.x * lc.x + lc.z * lc.z);
            float dr = std::max(0.0f, rad - r);
            return (dy * dy + dr * dr) <= radius * radius;
        }
        case ObjectShape::PLANE: {
            const auto& fd = f->world.liveFixtureFloatData;
            Vec3 pn{
                fd[GET_FIXTURE_FDATA_INDEX(f->worldIndex, FIXTURE_FDATA_EXTRA_0)],
                fd[GET_FIXTURE_FDATA_INDEX(f->worldIndex, FIXTURE_FDATA_EXTRA_1)],
                fd[GET_FIXTURE_FDATA_INDEX(f->worldIndex, FIXTURE_FDATA_EXTRA_2)]
            };
            return lc.dot(pn) <= radius;
        }
        case ObjectShape::CONVEX_HULL: {
            const auto* entry = f->world.shapePool.get(f->shapeHandle);
            if (!entry || entry->kind != PooledShapeKind::CONVEX_HULL) return false;
            return gjkSphereOverlapsConvexHull(entry->hull, lc, radius);
        }
        case ObjectShape::TRIANGLE_MESH: {
            const auto* entry = f->world.shapePool.get(f->shapeHandle);
            if (!entry || entry->kind != PooledShapeKind::TRIANGLE_MESH) return false;
            const auto& mesh = entry->mesh;
            if (!sphereOverlapsAabbLocal(lc, radius, mesh.localAabb)) return false;
            Aabb localQuery{
                {lc.x - radius, lc.y - radius, lc.z - radius},
                {lc.x + radius, lc.y + radius, lc.z + radius}
            };
            const float rSq = radius * radius;
            bool hit = false;
            mesh.queryAabb(localQuery, [&](uint32_t tIdx) {
                if (hit) return;
                const Vec3& v0 = mesh.vertices[mesh.indices[tIdx * 3 + 0]];
                const Vec3& v1 = mesh.vertices[mesh.indices[tIdx * 3 + 1]];
                const Vec3& v2 = mesh.vertices[mesh.indices[tIdx * 3 + 2]];
                if ((lc - closestPointOnTriangle(lc, v0, v1, v2)).magnitudeSquared() <= rSq) {
                    hit = true;
                }
            });
            return hit;
        }
        case ObjectShape::HEIGHTFIELD: {
            const auto* entry = f->world.shapePool.get(f->shapeHandle);
            if (!entry || entry->kind != PooledShapeKind::HEIGHTFIELD) return false;
            const auto& hf = entry->heightfield;
            if (!sphereOverlapsAabbLocal(lc, radius, hf.localAabb)) return false;
            Aabb localQuery{
                {lc.x - radius, lc.y - radius, lc.z - radius},
                {lc.x + radius, lc.y + radius, lc.z + radius}
            };
            const float rSq = radius * radius;
            bool hit = false;
            hf.queryAabbTriangles(localQuery, [&](const Vec3& v0, const Vec3& v1, const Vec3& v2, uint32_t) {
                if (hit) return;
                if ((lc - closestPointOnTriangle(lc, v0, v1, v2)).magnitudeSquared() <= rSq) {
                    hit = true;
                }
            });
            return hit;
        }
        default:
            return false;
    }
}

bool obbOverlapsAabb(const Vec3& obbC, const Vec3& obbH, const Quat& obbRot, const Aabb& box) {
    Vec3 boxC = (box.min + box.max) * 0.5f;
    Vec3 boxH = (box.max - box.min) * 0.5f;
    Vec3 t = obbC - boxC;

    Vec3 obbAxes[3] = {
        obbRot.rotate({1.0f, 0.0f, 0.0f}),
        obbRot.rotate({0.0f, 1.0f, 0.0f}),
        obbRot.rotate({0.0f, 0.0f, 1.0f})
    };
    const float eps = 1e-6f;
    float R[3][3], AbsR[3][3];
    for (int i = 0; i < 3; ++i) {
        const Vec3& a = obbAxes[i];
        R[0][i] = a.x; R[1][i] = a.y; R[2][i] = a.z;
        AbsR[0][i] = std::fabs(a.x) + eps;
        AbsR[1][i] = std::fabs(a.y) + eps;
        AbsR[2][i] = std::fabs(a.z) + eps;
    }

    float tArr[3] = {t.x, t.y, t.z};
    float aH[3] = {boxH.x, boxH.y, boxH.z};
    float bH[3] = {obbH.x, obbH.y, obbH.z};

    // 3 AABB world axes
    for (int i = 0; i < 3; ++i) {
        float ra = aH[i];
        float rb = bH[0] * AbsR[i][0] + bH[1] * AbsR[i][1] + bH[2] * AbsR[i][2];
        if (std::fabs(tArr[i]) > ra + rb) return false;
    }
    // 3 OBB local axes
    for (int j = 0; j < 3; ++j) {
        float ra = aH[0] * AbsR[0][j] + aH[1] * AbsR[1][j] + aH[2] * AbsR[2][j];
        float rb = bH[j];
        float proj = std::fabs(t.dot(obbAxes[j]));
        if (proj > ra + rb) return false;
    }
    // 9 cross-product axes
    for (int i = 0; i < 3; ++i) {
        int i1 = (i + 1) % 3, i2 = (i + 2) % 3;
        for (int j = 0; j < 3; ++j) {
            int j1 = (j + 1) % 3, j2 = (j + 2) % 3;
            float ra = aH[i1] * AbsR[i2][j] + aH[i2] * AbsR[i1][j];
            float rb = bH[j1] * AbsR[i][j2] + bH[j2] * AbsR[i][j1];
            float proj = std::fabs(tArr[i2] * R[i1][j] - tArr[i1] * R[i2][j]);
            if (proj > ra + rb) return false;
        }
    }
    return true;
}

bool triangleOverlapsAabb(const Vec3& v0, const Vec3& v1, const Vec3& v2, const Aabb& box) {
    Vec3 c = (box.min + box.max) * 0.5f;
    Vec3 h = (box.max - box.min) * 0.5f;
    Vec3 p0 = v0 - c, p1 = v1 - c, p2 = v2 - c;
    Vec3 e0 = p1 - p0, e1 = p2 - p1, e2 = p0 - p2;

    auto testAxis = [&](const Vec3& axis) -> bool {
        float pA = p0.dot(axis);
        float pB = p1.dot(axis);
        float pC = p2.dot(axis);
        float mn = std::min({pA, pB, pC});
        float mx = std::max({pA, pB, pC});
        float r = h.x * std::fabs(axis.x) + h.y * std::fabs(axis.y) + h.z * std::fabs(axis.z);
        return !(mn > r || mx < -r);
    };

    // 3 AABB axes
    if (std::min({p0.x, p1.x, p2.x}) > h.x || std::max({p0.x, p1.x, p2.x}) < -h.x) return false;
    if (std::min({p0.y, p1.y, p2.y}) > h.y || std::max({p0.y, p1.y, p2.y}) < -h.y) return false;
    if (std::min({p0.z, p1.z, p2.z}) > h.z || std::max({p0.z, p1.z, p2.z}) < -h.z) return false;

    // Triangle normal
    Vec3 n = e0.cross(e1);
    if (n.magnitudeSquared() > 1e-12f && !testAxis(n)) return false;

    // 9 edge-axis cross products
    Vec3 edges[3] = {e0, e1, e2};
    for (int i = 0; i < 3; ++i) {
        const Vec3& e = edges[i];
        if (!testAxis({0.0f, -e.z, e.y})) return false;
        if (!testAxis({e.z, 0.0f, -e.x})) return false;
        if (!testAxis({-e.y, e.x, 0.0f})) return false;
    }
    return true;
}

Vec3 supportFixtureWorld(const Fixture* f, const Vec3& fPos, const Quat& fRot, const Vec3& worldDir) {
    Vec3 dir = fRot.inverseRotate(worldDir);
    Vec3 localPt{};
    switch (f->shape) {
        case ObjectShape::CAPSULE: {
            float r = f->getRadius();
            float hh = f->getHalfHeight();
            float len = dir.magnitude();
            Vec3 sph = (len > 1e-8f) ? (dir * (r / len)) : Vec3{0.0f, r, 0.0f};
            localPt = sph + Vec3{0.0f, dir.y >= 0.0f ? hh : -hh, 0.0f};
            break;
        }
        case ObjectShape::CYLINDER: {
            float r = f->getRadius();
            float hh = f->getHalfHeight();
            float radLen = std::sqrt(dir.x * dir.x + dir.z * dir.z);
            float sx = (radLen > 1e-8f) ? (dir.x * (r / radLen)) : r;
            float sz = (radLen > 1e-8f) ? (dir.z * (r / radLen)) : 0.0f;
            localPt = {sx, dir.y >= 0.0f ? hh : -hh, sz};
            break;
        }
        case ObjectShape::CONVEX_HULL: {
            const auto* entry = f->world.shapePool.get(f->shapeHandle);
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
    return fPos + fRot.rotate(localPt);
}

bool gjkConvexOverlapsAabb(const Fixture* f, const Vec3& fPos, const Quat& fRot, const Aabb& box) {
    Vec3 boxC = (box.min + box.max) * 0.5f;
    Vec3 boxH = (box.max - box.min) * 0.5f;
    auto supportDiff = [&](const Vec3& d) -> Vec3 {
        Vec3 pA = supportFixtureWorld(f, fPos, fRot, d);
        Vec3 pB{
            boxC.x + (d.x <= 0.0f ? boxH.x : -boxH.x),
            boxC.y + (d.y <= 0.0f ? boxH.y : -boxH.y),
            boxC.z + (d.z <= 0.0f ? boxH.z : -boxH.z)
        };
        return pA - pB;
    };
    return gjkIntersect(supportDiff, fPos - boxC);
}

bool aabbOverlapsFixture(const Fixture* f, const Aabb& queryBox) {
    Vec3 fPos;
    Quat fRot;
    getFixtureWorldPose(f, fPos, fRot);

    switch (f->shape) {
        case ObjectShape::POINT:
            return fPos.x >= queryBox.min.x && fPos.x <= queryBox.max.x &&
                   fPos.y >= queryBox.min.y && fPos.y <= queryBox.max.y &&
                   fPos.z >= queryBox.min.z && fPos.z <= queryBox.max.z;
        case ObjectShape::SPHERE: {
            Vec3 clamped{
                std::clamp(fPos.x, queryBox.min.x, queryBox.max.x),
                std::clamp(fPos.y, queryBox.min.y, queryBox.max.y),
                std::clamp(fPos.z, queryBox.min.z, queryBox.max.z)
            };
            float r = f->getRadius();
            return (fPos - clamped).magnitudeSquared() <= r * r;
        }
        case ObjectShape::BOX: {
            return obbOverlapsAabb(fPos, f->getHalfExtents(), fRot, queryBox);
        }
        case ObjectShape::PLANE: {
            const auto& fd = f->world.liveFixtureFloatData;
            Vec3 ln{
                fd[GET_FIXTURE_FDATA_INDEX(f->worldIndex, FIXTURE_FDATA_EXTRA_0)],
                fd[GET_FIXTURE_FDATA_INDEX(f->worldIndex, FIXTURE_FDATA_EXTRA_1)],
                fd[GET_FIXTURE_FDATA_INDEX(f->worldIndex, FIXTURE_FDATA_EXTRA_2)]
            };
            Vec3 wn = fRot.rotate(ln).normalized();
            Vec3 qC = (queryBox.min + queryBox.max) * 0.5f;
            Vec3 qH = (queryBox.max - queryBox.min) * 0.5f;
            float r = qH.x * std::fabs(wn.x) + qH.y * std::fabs(wn.y) + qH.z * std::fabs(wn.z);
            return (qC - fPos).dot(wn) - r <= 0.0f;
        }
        case ObjectShape::CAPSULE:
        case ObjectShape::CYLINDER:
        case ObjectShape::CONVEX_HULL: {
            return gjkConvexOverlapsAabb(f, fPos, fRot, queryBox);
        }
        case ObjectShape::TRIANGLE_MESH:
        case ObjectShape::HEIGHTFIELD: {
            const auto* entry = f->world.shapePool.get(f->shapeHandle);
            if (!entry) return false;
            Vec3 corners[8] = {
                {queryBox.min.x, queryBox.min.y, queryBox.min.z}, {queryBox.max.x, queryBox.min.y, queryBox.min.z},
                {queryBox.min.x, queryBox.max.y, queryBox.min.z}, {queryBox.max.x, queryBox.max.y, queryBox.min.z},
                {queryBox.min.x, queryBox.min.y, queryBox.max.z}, {queryBox.max.x, queryBox.min.y, queryBox.max.z},
                {queryBox.min.x, queryBox.max.y, queryBox.max.z}, {queryBox.max.x, queryBox.max.y, queryBox.max.z}
            };
            Vec3 lMin{1e30f, 1e30f, 1e30f}, lMax{-1e30f, -1e30f, -1e30f};
            for (int i = 0; i < 8; ++i) {
                Vec3 lc = fRot.inverseRotate(corners[i] - fPos);
                lMin.x = std::min(lMin.x, lc.x); lMin.y = std::min(lMin.y, lc.y); lMin.z = std::min(lMin.z, lc.z);
                lMax.x = std::max(lMax.x, lc.x); lMax.y = std::max(lMax.y, lc.y); lMax.z = std::max(lMax.z, lc.z);
            }
            Aabb localQuery{lMin, lMax};
            bool hit = false;
            if (entry->kind == PooledShapeKind::TRIANGLE_MESH) {
                const auto& mesh = entry->mesh;
                mesh.queryAabb(localQuery, [&](uint32_t tIdx) {
                    if (hit) return;
                    Vec3 w0 = fPos + fRot.rotate(mesh.vertices[mesh.indices[tIdx * 3 + 0]]);
                    Vec3 w1 = fPos + fRot.rotate(mesh.vertices[mesh.indices[tIdx * 3 + 1]]);
                    Vec3 w2 = fPos + fRot.rotate(mesh.vertices[mesh.indices[tIdx * 3 + 2]]);
                    if (triangleOverlapsAabb(w0, w1, w2, queryBox)) hit = true;
                });
            } else if (entry->kind == PooledShapeKind::HEIGHTFIELD) {
                entry->heightfield.queryAabbTriangles(localQuery, [&](const Vec3& lv0, const Vec3& lv1, const Vec3& lv2, uint32_t) {
                    if (hit) return;
                    Vec3 w0 = fPos + fRot.rotate(lv0);
                    Vec3 w1 = fPos + fRot.rotate(lv1);
                    Vec3 w2 = fPos + fRot.rotate(lv2);
                    if (triangleOverlapsAabb(w0, w1, w2, queryBox)) hit = true;
                });
            }
            return hit;
        }
        default:
            return true;
    }
}

} // namespace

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
        if (!aabbOverlapsFixture(f, queryBox)) return;
        if (uniqueBodies && !seenBodies.insert(f->body->id).second) return;
        queryBuffers.queryHits.push_back(f->id);
        queryBuffers.queryHits.push_back(f->body->id);
    });
    if (queryBuffers.queryHits.data() != prevPtr) queryBuffers.bumpGeneration();
    return static_cast<int>(queryBuffers.queryHits.size()) / 2;
}

int World::queryRadius(float x, float y, float z, float radius, uint32_t mask, int flags) {
    queryBuffers.queryHits.clear();
    const bool uniqueBodies = (flags & QUERY_FLAG_UNIQUE_BODIES) != 0;
    const bool skipSensors = (flags & QUERY_FLAG_SKIP_SENSORS) != 0;
    std::unordered_set<int> seenBodies;

    const void* prevPtr = queryBuffers.queryHits.data();
    Vec3 center{x, y, z};
    Aabb queryBox{{x - radius, y - radius, z - radius}, {x + radius, y + radius, z + radius}};
    bvh.queryAabb(queryBox, mask, [&](Fixture* f) {
        if (!f || !f->body) return;
        if (skipSensors && f->isSensor()) return;
        if (!f->aabb.overlaps(queryBox)) return;
        if (!sphereOverlapsFixture(f, center, radius)) return;
        if (uniqueBodies && !seenBodies.insert(f->body->id).second) return;
        queryBuffers.queryHits.push_back(f->id);
        queryBuffers.queryHits.push_back(f->body->id);
    });
    if (queryBuffers.queryHits.data() != prevPtr) queryBuffers.bumpGeneration();
    return static_cast<int>(queryBuffers.queryHits.size()) / 2;
}

int World::raycast(float x1, float y1, float z1, float x2, float y2, float z2,
                   uint32_t mask, int flags, int excludeBodyId) {
    queryBuffers.queryHits.clear();
    queryBuffers.rayHits.clear();

    Vec3 origin{x1, y1, z1};
    Vec3 dir{x2 - x1, y2 - y1, z2 - z1};
    const bool rayAll = (flags & QUERY_FLAG_RAY_ALL) != 0;
    const bool skipSensors = (flags & QUERY_FLAG_SKIP_SENSORS) != 0;
    const void* prevQ = queryBuffers.queryHits.data();
    const void* prevR = queryBuffers.rayHits.data();

    struct RayHitRec {
        int fixtureId;
        int bodyId;
        float t;
        Vec3 point;
        Vec3 normal;
    };
    std::vector<RayHitRec> hits;

    bvh.queryRay(origin, dir, 1.0f, mask, [&](Fixture* f) {
        if (!f || !f->body) return;
        if (excludeBodyId >= 0 && f->body->id == excludeBodyId) return;
        if (skipSensors && f->isSensor()) return;
        float t = 0.0f;
        Vec3 n{};
        if (raycastFixture(f, origin, dir, 1.0f, t, n)) {
            hits.push_back({f->id, f->body->id, t, origin + dir * t, n});
        }
    });

    if (!hits.empty()) {
        std::sort(hits.begin(), hits.end(), [](const RayHitRec& a, const RayHitRec& b) {
            return a.t < b.t;
        });
        size_t count = rayAll ? hits.size() : 1;
        for (size_t i = 0; i < count; ++i) {
            const auto& h = hits[i];
            queryBuffers.queryHits.push_back(h.fixtureId);
            queryBuffers.queryHits.push_back(h.bodyId);
            queryBuffers.rayHits.push_back(h.t);
            queryBuffers.rayHits.push_back(h.point.x);
            queryBuffers.rayHits.push_back(h.point.y);
            queryBuffers.rayHits.push_back(h.point.z);
            queryBuffers.rayHits.push_back(h.normal.x);
            queryBuffers.rayHits.push_back(h.normal.y);
            queryBuffers.rayHits.push_back(h.normal.z);
        }
    }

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
        Vec3 center{x, y, z};
        Aabb box{{x - r, y - r, z - r}, {x + r, y + r, z + r}};
        std::unordered_set<int> seenBodies;
        bvh.queryAabb(box, mask, [&](Fixture* f) {
            if (!f || !f->body) return;
            if (excludeId >= 0 && f->body->id == excludeId) return;
            if (skipSensors && f->isSensor()) return;
            if (!f->aabb.overlaps(box)) return;
            if (!sphereOverlapsFixture(f, center, r)) return;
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
