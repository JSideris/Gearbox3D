#include "world.h"
#include "body.h"
#include "fixture.h"
#include <algorithm>
#include <array>
#include <cmath>
#include <vector>

namespace {

constexpr float PI = 3.14159265358979323846f;
constexpr double PI_D = 3.14159265358979323846;

// 16-point Gauss-Legendre positive nodes and weights on [-1, 1] (symmetric pairs)
constexpr double GL16_X[8] = {
    0.09501250983763744019,
    0.28160355077925891323,
    0.45801677765722738634,
    0.61787624440264374845,
    0.75540440835500303390,
    0.86563120238783174388,
    0.94457502307323257608,
    0.98940093499164993260
};
constexpr double GL16_W[8] = {
    0.18945061045506849629,
    0.18260341504492358887,
    0.16915651939500253819,
    0.14959598881657673208,
    0.12462897125553387205,
    0.09515851168249278481,
    0.06225352393864789286,
    0.02715245941175409485
};

struct DVec3 {
    double x = 0.0, y = 0.0, z = 0.0;
    constexpr DVec3() = default;
    constexpr DVec3(double x, double y, double z) : x(x), y(y), z(z) {}
    explicit DVec3(const Vec3& v) : x(v.x), y(v.y), z(v.z) {}

    DVec3 operator+(const DVec3& o) const { return {x + o.x, y + o.y, z + o.z}; }
    DVec3 operator-(const DVec3& o) const { return {x - o.x, y - o.y, z - o.z}; }
    DVec3 operator-() const { return {-x, -y, -z}; }
    DVec3 operator*(double s) const { return {x * s, y * s, z * s}; }
    DVec3& operator+=(const DVec3& o) { x += o.x; y += o.y; z += o.z; return *this; }
    DVec3& operator*=(double s) { x *= s; y *= s; z *= s; return *this; }

    double dot(const DVec3& o) const { return x * o.x + y * o.y + z * o.z; }
    DVec3 cross(const DVec3& o) const {
        return {y * o.z - z * o.y, z * o.x - x * o.z, x * o.y - y * o.x};
    }
    double magSq() const { return x * x + y * y + z * z; }
    double mag() const { return std::sqrt(magSq()); }
    DVec3 normalized() const {
        double m = mag();
        return (m > 1e-15) ? (*this * (1.0 / m)) : DVec3{};
    }
    Vec3 toVec3() const {
        return {static_cast<float>(x), static_cast<float>(y), static_cast<float>(z)};
    }
};

void getFixturePose(const Fixture* f, Vec3& pos, Quat& rot) {
    Vec3 bPos = f->body ? f->body->getPosition() : Vec3{};
    Quat bRot = f->body ? f->body->getOrientation() : Quat::identity();
    pos = bPos + bRot.rotate(f->getLocalPosition());
    rot = (bRot * f->getLocalOrientation()).normalized();
}

// Compute submerged volume & center-of-buoyancy first moment (in double precision)
// for a closed triangulated polyhedron clipped against the half-space (p - planePt) . planeN <= 0.
void clipPolyhedronAgainstPlane(const std::vector<DVec3>& verts,
                                const std::vector<uint32_t>& indices,
                                const DVec3& planePt, const DVec3& planeN,
                                bool flipInputWinding,
                                double& outSubVol, DVec3& outSubMoment) {
    outSubVol = 0.0;
    outSubMoment = {};
    if (verts.empty() || indices.size() < 3) return;

    // Reference origin near polyhedron center eliminates catastrophic cancellation far from origin
    DVec3 refOrigin{};
    for (const auto& v : verts) refOrigin += v;
    refOrigin *= (1.0 / static_cast<double>(verts.size()));

    double subVol = 0.0;
    DVec3 subMomentRel{};

    auto addTet = [&](const DVec3& a, const DVec3& b, const DVec3& c) {
        DVec3 ra = a - refOrigin;
        DVec3 rb = b - refOrigin;
        DVec3 rc = c - refOrigin;
        double vol = ra.dot(rb.cross(rc)) / 6.0;
        DVec3 centroidRel = (ra + rb + rc) * 0.25;
        subVol += vol;
        subMomentRel += centroidRel * vol;
    };

    std::vector<DVec3> capPtsRaw;
    capPtsRaw.reserve(16);

    for (size_t i = 0; i + 2 < indices.size(); i += 3) {
        const DVec3& v0 = verts[indices[i + 0]];
        const DVec3& v1 = verts[indices[i + (flipInputWinding ? 2 : 1)]];
        const DVec3& v2 = verts[indices[i + (flipInputWinding ? 1 : 2)]];

        double d0 = (v0 - planePt).dot(planeN);
        double d1 = (v1 - planePt).dot(planeN);
        double d2 = (v2 - planePt).dot(planeN);

        // Clip triangle against plane d <= 0 (Sutherland-Hodgman)
        DVec3 inV[3] = {v0, v1, v2};
        double inD[3] = {d0, d1, d2};
        DVec3 poly[4];
        int polyCount = 0;

        for (int e = 0; e < 3; ++e) {
            int next = (e + 1) % 3;
            bool curIn = inD[e] <= 0.0;
            bool nxtIn = inD[next] <= 0.0;
            if (curIn) poly[polyCount++] = inV[e];
            if (curIn != nxtIn) {
                double denom = inD[e] - inD[next];
                double t = (std::fabs(denom) > 1e-15) ? (inD[e] / denom) : 0.0;
                DVec3 inter = inV[e] + (inV[next] - inV[e]) * t;
                poly[polyCount++] = inter;
                capPtsRaw.push_back(inter);
            }
        }

        if (polyCount >= 3) {
            addTet(poly[0], poly[1], poly[2]);
            if (polyCount == 4) {
                addTet(poly[0], poly[2], poly[3]);
            }
        }
    }

    // Deduplicate water-surface intersection vertices within 1e-5 squared distance
    std::vector<DVec3> capPts;
    capPts.reserve(capPtsRaw.size());
    for (const auto& p : capPtsRaw) {
        bool dup = false;
        for (const auto& q : capPts) {
            if ((p - q).magSq() <= 1e-5) {
                dup = true;
                break;
            }
        }
        if (!dup) capPts.push_back(p);
    }

    // Close the water-surface cap polygon with explicit outward +planeN winding
    if (capPts.size() >= 3) {
        DVec3 capCenter{};
        for (const auto& p : capPts) capCenter += p;
        capCenter *= (1.0 / static_cast<double>(capPts.size()));

        DVec3 u = (std::fabs(planeN.x) >= 0.57735)
                      ? DVec3(planeN.y, -planeN.x, 0.0).normalized()
                      : DVec3(0.0, planeN.z, -planeN.y).normalized();
        DVec3 v = planeN.cross(u);

        std::sort(capPts.begin(), capPts.end(), [&](const DVec3& a, const DVec3& b) {
            DVec3 da = a - capCenter;
            DVec3 db = b - capCenter;
            return std::atan2(da.dot(v), da.dot(u)) < std::atan2(db.dot(v), db.dot(u));
        });

        for (size_t i = 0; i < capPts.size(); ++i) {
            const DVec3& p0 = capPts[i];
            const DVec3& p1 = capPts[(i + 1) % capPts.size()];
            // Ensure cap fan triangle has outward normal +planeN
            if ((p0 - capCenter).cross(p1 - capCenter).dot(planeN) >= 0.0) {
                addTet(capCenter, p0, p1);
            } else {
                addTet(capCenter, p1, p0);
            }
        }
    }

    if (subVol < 0.0) {
        subVol = -subVol;
        subMomentRel = -subMomentRel;
    }

    outSubVol = subVol;
    outSubMoment = refOrigin * subVol + subMomentRel;
}

void computeFixtureSubmersion(const Fixture* f, const WaterPlane3D& water,
                              double& outSubVol, DVec3& outSubMoment, double& outTotalVol) {
    outSubVol = 0.0;
    outSubMoment = {};
    outTotalVol = 0.0;

    Vec3 pos;
    Quat rot;
    getFixturePose(f, pos, rot);
    const DVec3 posD(pos);
    const DVec3 planePtD(water.surfacePoint);
    const DVec3 planeND = DVec3(water.normal).normalized();

    switch (f->shape) {
        case ObjectShape::SPHERE: {
            double r = static_cast<double>(f->getRadius());
            outTotalVol = (4.0 / 3.0) * PI_D * r * r * r;
            double dist = (posD - planePtD).dot(planeND);
            if (dist >= r) return;
            if (dist <= -r) {
                outSubVol = outTotalVol;
                outSubMoment = posD * outTotalVol;
                return;
            }
            // Exact spherical cap of height h = r - dist
            double h = r - dist;
            double vol = (PI_D * h * h / 3.0) * (3.0 * r - h);
            double zc = (3.0 * (2.0 * r - h) * (2.0 * r - h)) / (4.0 * (3.0 * r - h));
            DVec3 cb = posD - planeND * zc;
            outSubVol = vol;
            outSubMoment = cb * vol;
            return;
        }
        case ObjectShape::BOX: {
            Vec3 h = f->getHalfExtents();
            outTotalVol = 8.0 * static_cast<double>(h.x) * static_cast<double>(h.y) * static_cast<double>(h.z);
            std::vector<DVec3> relVerts(8);
            for (int i = 0; i < 8; ++i) {
                Vec3 lv{
                    (i & 1) ? h.x : -h.x,
                    (i & 2) ? h.y : -h.y,
                    (i & 4) ? h.z : -h.z
                };
                relVerts[i] = DVec3(rot.rotate(lv));
            }
            // Outward-wound 12 triangles of the box
            static const std::vector<uint32_t> boxIdx = {
                0, 2, 3,  0, 3, 1, // -Z
                4, 5, 7,  4, 7, 6, // +Z
                0, 1, 5,  0, 5, 4, // -Y
                2, 6, 7,  2, 7, 3, // +Y
                0, 4, 6,  0, 6, 2, // -X
                1, 3, 7,  1, 7, 5  // +X
            };
            double subVol = 0.0;
            DVec3 subMomRel{};
            clipPolyhedronAgainstPlane(relVerts, boxIdx, planePtD - posD, planeND, false, subVol, subMomRel);
            subVol = std::clamp(subVol, 0.0, outTotalVol);
            outSubVol = subVol;
            outSubMoment = posD * subVol + subMomRel;
            return;
        }
        case ObjectShape::CONVEX_HULL: {
            const auto* entry = f->world.shapePool.get(f->shapeHandle);
            if (!entry || entry->kind != PooledShapeKind::CONVEX_HULL || entry->hull.vertices.empty()) return;
            const auto& hull = entry->hull;
            if (hull.indices.size() >= 3) {
                DVec3 localRef{};
                for (const auto& lv : hull.vertices) localRef += DVec3(lv);
                localRef *= (1.0 / static_cast<double>(hull.vertices.size()));

                double signedFullVol = 0.0;
                for (size_t i = 0; i + 2 < hull.indices.size(); i += 3) {
                    DVec3 a = DVec3(hull.vertices[hull.indices[i + 0]]) - localRef;
                    DVec3 b = DVec3(hull.vertices[hull.indices[i + 1]]) - localRef;
                    DVec3 c = DVec3(hull.vertices[hull.indices[i + 2]]) - localRef;
                    signedFullVol += a.dot(b.cross(c)) / 6.0;
                }
                outTotalVol = std::fabs(signedFullVol);
                bool flipWinding = (signedFullVol < 0.0);

                std::vector<DVec3> relVerts(hull.vertices.size());
                for (size_t i = 0; i < hull.vertices.size(); ++i) {
                    relVerts[i] = DVec3(rot.rotate(hull.vertices[i]));
                }
                double subVol = 0.0;
                DVec3 subMomRel{};
                clipPolyhedronAgainstPlane(relVerts, hull.indices, planePtD - posD, planeND, flipWinding, subVol, subMomRel);
                subVol = std::clamp(subVol, 0.0, outTotalVol);
                outSubVol = subVol;
                outSubMoment = posD * subVol + subMomRel;
            }
            return;
        }
        case ObjectShape::CAPSULE:
        case ObjectShape::CYLINDER: {
            const double rd = static_cast<double>(f->getRadius());
            const double hhd = static_cast<double>(f->getHalfHeight());
            const bool isCap = (f->shape == ObjectShape::CAPSULE);
            const double cylVol = PI_D * rd * rd * (2.0 * hhd);
            const double sphVol = isCap ? ((4.0 / 3.0) * PI_D * rd * rd * rd) : 0.0;
            outTotalVol = cylVol + sphVol;
            if (rd <= 0.0 || outTotalVol <= 0.0) return;

            const DVec3 axisY = DVec3(rot.rotate({0.0f, 1.0f, 0.0f})).normalized();
            const double c0 = (posD - planePtD).dot(planeND);
            const double cosTheta = axisY.dot(planeND);
            const DVec3 nPerpRaw = planeND - axisY * cosTheta;
            const double sinTheta = nPerpRaw.mag();

            // Exact analytical upright/vertical case (cylinder + hemispherical caps)
            if (sinTheta < 1e-6) {
                const DVec3 axisUp = (cosTheta >= 0.0) ? axisY : -axisY;
                const double yMax = -c0;
                double subVol = 0.0;
                double subMomY = 0.0;

                if (hhd > 0.0 && yMax > -hhd) {
                    double y0 = -hhd;
                    double y1 = std::min(hhd, yMax);
                    double v = PI_D * rd * rd * (y1 - y0);
                    subVol += v;
                    subMomY += v * 0.5 * (y0 + y1);
                }

                auto addVerticalHemi = [&](double yc, double tMin, double tMax) {
                    double t1 = std::min(tMax, yMax - yc);
                    if (t1 <= tMin) return;
                    double t0 = tMin;
                    double r2 = rd * rd;
                    double v = PI_D * (r2 * (t1 - t0) - (t1 * t1 * t1 - t0 * t0 * t0) / 3.0);
                    double mt = PI_D * (0.5 * r2 * (t1 * t1 - t0 * t0) -
                                        0.25 * (t1 * t1 * t1 * t1 - t0 * t0 * t0 * t0));
                    subVol += v;
                    subMomY += mt + yc * v;
                };
                if (isCap) {
                    addVerticalHemi(-hhd, -rd, 0.0);
                    addVerticalHemi(+hhd, 0.0, +rd);
                }

                subVol = std::clamp(subVol, 0.0, outTotalVol);
                outSubVol = subVol;
                outSubMoment = posD * subVol + axisUp * subMomY;
                return;
            }

            // General horizontal / tilted case: exact circular-segment integration along local Y
            // split at exact plane-intersection breakpoints with smooth cosine-substituted 16-pt Gauss-Legendre.
            const DVec3 nPerp = nPerpRaw * (1.0 / sinTheta);
            double subVol = 0.0;
            double subMomY = 0.0;
            double subMomPerp = 0.0;

            auto evalSlice = [](double sliceR, double u, double& area, double& mPerp) {
                if (sliceR <= 0.0 || u >= sliceR) {
                    area = 0.0;
                    mPerp = 0.0;
                    return;
                }
                if (u <= -sliceR) {
                    area = PI_D * sliceR * sliceR;
                    mPerp = 0.0;
                    return;
                }
                double root = std::sqrt(std::max(0.0, sliceR * sliceR - u * u));
                double ratio = std::clamp(u / sliceR, -1.0, 1.0);
                area = sliceR * sliceR * std::acos(ratio) - u * root;
                mPerp = -(2.0 / 3.0) * root * root * root;
            };

            auto integratePartialInterval = [&](double a, double b, auto sliceRadiusFn) {
                if (b <= a) return;
                const double mid = 0.5 * (a + b);
                const double half = 0.5 * (b - a);
                const double scale = half * (0.5 * PI_D);
                for (int i = 0; i < 8; ++i) {
                    for (int sgn = -1; sgn <= 1; sgn += 2) {
                        double xi = sgn * GL16_X[i];
                        double theta = 0.5 * PI_D * (xi + 1.0);
                        double y = mid - half * std::cos(theta);
                        double weight = GL16_W[i] * scale * std::sin(theta);
                        double sliceR = sliceRadiusFn(y);
                        double u = (c0 + cosTheta * y) / sinTheta;
                        double area = 0.0, mPerp = 0.0;
                        evalSlice(sliceR, u, area, mPerp);
                        double dv = area * weight;
                        subVol += dv;
                        subMomY += y * dv;
                        subMomPerp += mPerp * weight;
                    }
                }
            };

            // 1. Cylindrical barrel [-hhd, +hhd]
            if (hhd > 0.0) {
                if (std::fabs(cosTheta) <= 1e-12) {
                    // Purely horizontal barrel: constant cross-section across [-hhd, +hhd]
                    double area = 0.0, mPerp = 0.0;
                    evalSlice(rd, c0 / sinTheta, area, mPerp);
                    double len = 2.0 * hhd;
                    subVol += area * len;
                    subMomPerp += mPerp * len;
                } else {
                    double pts[4];
                    int count = 0;
                    pts[count++] = -hhd;
                    double yNeg = (-rd * sinTheta - c0) / cosTheta;
                    double yPos = (+rd * sinTheta - c0) / cosTheta;
                    if (yNeg > -hhd + 1e-12 && yNeg < hhd - 1e-12) pts[count++] = yNeg;
                    if (yPos > -hhd + 1e-12 && yPos < hhd - 1e-12) pts[count++] = yPos;
                    pts[count++] = +hhd;
                    std::sort(pts, pts + count);

                    for (int k = 0; k + 1 < count; ++k) {
                        double a = pts[k];
                        double b = pts[k + 1];
                        if (b - a <= 1e-14) continue;
                        double ym = 0.5 * (a + b);
                        double um = (c0 + cosTheta * ym) / sinTheta;
                        if (um >= rd) {
                            continue;
                        } else if (um <= -rd) {
                            double v = PI_D * rd * rd * (b - a);
                            subVol += v;
                            subMomY += v * 0.5 * (a + b);
                        } else {
                            integratePartialInterval(a, b, [&](double) { return rd; });
                        }
                    }
                }
            }

            // 2. Hemispherical end-caps for capsules
            if (isCap) {
                auto integrateHemi = [&](double yc, double tMin, double tMax) {
                    double dc = c0 + cosTheta * yc;
                    if (dc >= rd) return;
                    if (dc <= -rd) {
                        double r2 = rd * rd;
                        double v = PI_D * (r2 * (tMax - tMin) - (tMax * tMax * tMax - tMin * tMin * tMin) / 3.0);
                        double mt = PI_D * (0.5 * r2 * (tMax * tMax - tMin * tMin) -
                                            0.25 * (tMax * tMax * tMax * tMax - tMin * tMin * tMin * tMin));
                        subVol += v;
                        subMomY += mt + yc * v;
                        return;
                    }

                    double disc = sinTheta * std::sqrt(std::max(0.0, rd * rd - dc * dc));
                    double t1 = -dc * cosTheta - disc;
                    double t2 = -dc * cosTheta + disc;

                    double pts[4];
                    int count = 0;
                    pts[count++] = tMin;
                    if (t1 > tMin + 1e-12 && t1 < tMax - 1e-12) pts[count++] = t1;
                    if (t2 > tMin + 1e-12 && t2 < tMax - 1e-12) pts[count++] = t2;
                    pts[count++] = tMax;
                    std::sort(pts, pts + count);

                    for (int k = 0; k + 1 < count; ++k) {
                        double a = pts[k];
                        double b = pts[k + 1];
                        if (b - a <= 1e-14) continue;
                        double tm = 0.5 * (a + b);
                        double rm = std::sqrt(std::max(0.0, rd * rd - tm * tm));
                        double um = (dc + cosTheta * tm) / sinTheta;
                        if (um >= rm) {
                            continue;
                        } else if (um <= -rm) {
                            double r2 = rd * rd;
                            double v = PI_D * (r2 * (b - a) - (b * b * b - a * a * a) / 3.0);
                            double mt = PI_D * (0.5 * r2 * (b * b - a * a) -
                                                0.25 * (b * b * b * b - a * a * a * a));
                            subVol += v;
                            subMomY += mt + yc * v;
                        } else {
                            integratePartialInterval(yc + a, yc + b, [&](double y) {
                                double t = y - yc;
                                return std::sqrt(std::max(0.0, rd * rd - t * t));
                            });
                        }
                    }
                };

                integrateHemi(-hhd, -rd, 0.0);
                integrateHemi(+hhd, 0.0, +rd);
            }

            subVol = std::clamp(subVol, 0.0, outTotalVol);
            outSubVol = subVol;
            outSubMoment = posD * subVol + axisY * subMomY + nPerp * subMomPerp;
            return;
        }
        default:
            return;
    }
}

void sampleAirField(const World& world, const Vec3& p, Vec3& outVel, float& outDensity) {
    if (!world.airGrid) {
        outVel = world.air.velocity;
        outDensity = world.air.density;
        return;
    }
    const AirGrid3D& g = *world.airGrid;
    if (g.nx < 1 || g.ny < 1 || g.nz < 1 || g.spacing <= 0.0f || g.samples.empty() ||
        !std::isfinite(p.x) || !std::isfinite(p.y) || !std::isfinite(p.z)) {
        outVel = {};
        outDensity = 0.0f;
        return;
    }
    float gx = std::clamp((p.x - g.origin.x) / g.spacing, 0.0f, static_cast<float>(g.nx - 1));
    float gy = std::clamp((p.y - g.origin.y) / g.spacing, 0.0f, static_cast<float>(g.ny - 1));
    float gz = std::clamp((p.z - g.origin.z) / g.spacing, 0.0f, static_cast<float>(g.nz - 1));

    int x0 = std::min(static_cast<int>(std::floor(gx)), g.nx - 1);
    int y0 = std::min(static_cast<int>(std::floor(gy)), g.ny - 1);
    int z0 = std::min(static_cast<int>(std::floor(gz)), g.nz - 1);
    int x1 = std::min(x0 + 1, g.nx - 1);
    int y1 = std::min(y0 + 1, g.ny - 1);
    int z1 = std::min(z0 + 1, g.nz - 1);

    float tx = gx - static_cast<float>(x0);
    float ty = gy - static_cast<float>(y0);
    float tz = gz - static_cast<float>(z0);

    auto fetch = [&](int x, int y, int z, int c) -> float {
        size_t idx = (static_cast<size_t>(z) * g.ny * g.nx + static_cast<size_t>(y) * g.nx + x) * 4 + c;
        return g.samples[idx];
    };

    float vals[4];
    for (int c = 0; c < 4; ++c) {
        float c000 = fetch(x0, y0, z0, c), c100 = fetch(x1, y0, z0, c);
        float c010 = fetch(x0, y1, z0, c), c110 = fetch(x1, y1, z0, c);
        float c001 = fetch(x0, y0, z1, c), c101 = fetch(x1, y0, z1, c);
        float c011 = fetch(x0, y1, z1, c), c111 = fetch(x1, y1, z1, c);

        float c00 = c000 + (c100 - c000) * tx;
        float c10 = c010 + (c110 - c010) * tx;
        float c01 = c001 + (c101 - c001) * tx;
        float c11 = c011 + (c111 - c011) * tx;
        float c0 = c00 + (c10 - c00) * ty;
        float c1 = c01 + (c11 - c01) * ty;
        vals[c] = c0 + (c1 - c0) * tz;
    }

    outVel = {vals[0], vals[1], vals[2]};
    outDensity = std::max(0.0f, vals[3]);
}

float estimateProjectedArea(const Body& body, const Vec3& flowDir) {
    float area = 0.0f;
    for (const Fixture* f : body.fixtures) {
        if (!f || f->isSensor()) continue;
        Vec3 pos;
        Quat rot;
        getFixturePose(f, pos, rot);
        Vec3 localDir = rot.inverseRotate(flowDir);
        switch (f->shape) {
            case ObjectShape::SPHERE: {
                float r = f->getRadius();
                area += PI * r * r;
                break;
            }
            case ObjectShape::BOX: {
                Vec3 h = f->getHalfExtents();
                area += std::fabs(localDir.x) * (4.0f * h.y * h.z) +
                        std::fabs(localDir.y) * (4.0f * h.x * h.z) +
                        std::fabs(localDir.z) * (4.0f * h.x * h.y);
                break;
            }
            case ObjectShape::CAPSULE:
            case ObjectShape::CYLINDER: {
                float r = f->getRadius();
                float hh = f->getHalfHeight();
                float endArea = PI * r * r;
                float sideArea = 4.0f * r * hh + (f->shape == ObjectShape::CAPSULE ? endArea : 0.0f);
                float axial = std::fabs(localDir.y);
                float radial = std::sqrt(std::max(0.0f, 1.0f - axial * axial));
                area += axial * endArea + radial * sideArea;
                break;
            }
            default: {
                Vec3 ext = f->aabb.extents();
                area += 2.0f * (ext.x * ext.y + ext.y * ext.z + ext.z * ext.x) * (1.0f / 3.0f);
                break;
            }
        }
    }
    return area;
}

void samplePolar(const std::vector<PolarPoint3D>& polar, float alpha, float& outCl, float& outCd) {
    if (polar.empty()) {
        // Thin-airfoil analytical fallback
        outCl = std::sin(2.0f * alpha);
        float s = std::sin(alpha);
        outCd = 0.02f + 1.2f * s * s;
        return;
    }
    if (alpha <= polar.front().alpha) {
        outCl = polar.front().cl;
        outCd = polar.front().cd;
        return;
    }
    if (alpha >= polar.back().alpha) {
        outCl = polar.back().cl;
        outCd = polar.back().cd;
        return;
    }
    for (size_t i = 0; i + 1 < polar.size(); ++i) {
        if (alpha >= polar[i].alpha && alpha <= polar[i + 1].alpha) {
            float span = polar[i + 1].alpha - polar[i].alpha;
            float t = (span > 1e-6f) ? ((alpha - polar[i].alpha) / span) : 0.0f;
            outCl = polar[i].cl + (polar[i + 1].cl - polar[i].cl) * t;
            outCd = polar[i].cd + (polar[i + 1].cd - polar[i].cd) * t;
            return;
        }
    }
    outCl = polar.back().cl;
    outCd = polar.back().cd;
}

} // namespace

// --- Force Fields ---
void ForceFieldRegistry::sample(Body& body) const {
    if (body.type != ObjectType::DYNAMIC_OBJECT || body.isSleeping) return;
    Vec3 p = body.getPosition();
    for (const auto& kv : fields) {
        const ForceFieldDef& f = kv.second;
        bool inside = false;
        if (f.sphere) {
            Vec3 d = p - Vec3{f.x, f.y, f.z};
            float r = f.endX;
            inside = d.magnitudeSquared() <= r * r;
        } else {
            inside = p.x >= f.x && p.x <= f.endX &&
                     p.y >= f.y && p.y <= f.endY &&
                     p.z >= f.z && p.z <= f.endZ;
        }
        if (!inside) continue;
        if (f.filtered) {
            bool matched = false;
            for (Fixture* fix : body.fixtures) {
                if (fix && (fix->getCategoryBits() & f.mask) != 0) {
                    matched = true;
                    break;
                }
            }
            if (!matched) continue;
        }
        body.applyForce(f.fx, f.fy, f.fz);
    }
}

int World::createForceField(const ForceFieldDef& def) {
    if (!forceFields) forceFields = std::make_unique<ForceFieldRegistry>();
    return forceFields->create(def);
}

bool World::updateForceField(int id, const ForceFieldDef& def) {
    return forceFields && forceFields->update(id, def);
}

bool World::removeForceField(int id) {
    return forceFields && forceFields->remove(id);
}

// --- Water & 3D Buoyancy ---
bool World::setWater(float px, float py, float pz, float nx, float ny, float nz,
                     float density, bool drag, float vx, float vy, float vz) {
    if (!std::isfinite(px) || !std::isfinite(py) || !std::isfinite(pz) ||
        !std::isfinite(nx) || !std::isfinite(ny) || !std::isfinite(nz) ||
        !std::isfinite(density) || density < 0.0f ||
        !std::isfinite(vx) || !std::isfinite(vy) || !std::isfinite(vz)) {
        return false;
    }
    Vec3 n = Vec3{nx, ny, nz}.normalized();
    if (n.magnitudeSquared() < 1e-6f) n = {0.0f, 1.0f, 0.0f};
    water.surfacePoint = {px, py, pz};
    water.normal = n;
    water.density = density;
    water.drag = drag;
    water.velocity = {vx, vy, vz};
    hasActiveBuoyancy = (water.density > 0.0f) && !buoyantBodies.empty();
    return true;
}

void World::clearWater() {
    water = {};
    hasActiveBuoyancy = false;
}

bool World::setBuoyancy(int bodyId, float linearDrag, float angularDrag) {
    Body* b = getBody(bodyId);
    if (!b || b->type != ObjectType::DYNAMIC_OBJECT) return false;
    buoyantBodies[b] = BodyBuoyancy3D{linearDrag, angularDrag, true};
    liveBodyIntData[GET_BODY_IDATA_INDEX(b->worldIndex, BODY_IDATA_FLAGS)] |= HAS_BUOYANCY;
    hasActiveBuoyancy = (water.density > 0.0f) && !buoyantBodies.empty();
    return true;
}

void World::clearBuoyancy(int bodyId) {
    Body* b = getBody(bodyId);
    if (!b) return;
    buoyantBodies.erase(b);
    liveBodyIntData[GET_BODY_IDATA_INDEX(b->worldIndex, BODY_IDATA_FLAGS)] &= ~HAS_BUOYANCY;
    hasActiveBuoyancy = (water.density > 0.0f) && !buoyantBodies.empty();
}

Submersion3D World::getSubmersion(int bodyId) const {
    Submersion3D res;
    if (water.density <= 0.0f) return res;
    Body* b = getBody(bodyId);
    if (!b) return res;

    double totalSubVol = 0.0;
    double totalBodyVol = 0.0;
    DVec3 totalMoment{};

    for (const Fixture* f : b->fixtures) {
        if (!f || f->isSensor()) continue;
        double sv = 0.0, tv = 0.0;
        DVec3 sm{};
        computeFixtureSubmersion(f, water, sv, sm, tv);
        totalSubVol += sv;
        totalBodyVol += tv;
        totalMoment += sm;
    }

    if (totalSubVol > 1e-10) {
        res.volume = static_cast<float>(totalSubVol);
        res.center = (totalMoment * (1.0 / totalSubVol)).toVec3();
        res.fraction = (totalBodyVol > 1e-10)
                           ? static_cast<float>(std::clamp(totalSubVol / totalBodyVol, 0.0, 1.0))
                           : 0.0f;
    }
    return res;
}

void World::_applyBuoyancy(float dt) {
    if (water.density <= 0.0f || buoyantBodies.empty() || dt <= 0.0f) return;

    const void* prevI = diagnosticsEnabled ? diagBuffers.buoyancyInts.data() : nullptr;
    const void* prevF = diagnosticsEnabled ? diagBuffers.buoyancyFloats.data() : nullptr;
    const size_t prevISize = diagnosticsEnabled ? diagBuffers.buoyancyInts.size() : 0;
    const size_t prevFSize = diagnosticsEnabled ? diagBuffers.buoyancyFloats.size() : 0;

    for (const auto& kv : buoyantBodies) {
        Body* b = kv.first;
        const BodyBuoyancy3D& cfg = kv.second;
        if (!b || !cfg.enabled || b->isSleeping || b->type != ObjectType::DYNAMIC_OBJECT) continue;

        Submersion3D sub = getSubmersion(b->id);
        if (sub.volume <= 1e-7f) continue;

        // Archimedes buoyant lift: F_b = -g * gScale * rho_water * V_sub
        Vec3 effG = gravity * b->getGravityScale();
        Vec3 Fb = (-effG) * (water.density * sub.volume);
        Vec3 rCb = sub.center - b->getPosition();
        Vec3 Tb = rCb.cross(Fb);

        b->applyForce(Fb);
        b->applyTorque(Tb);

        // Hydrodynamic linear & angular drag (clamped to avoid single-step velocity reversal)
        float linDrag = cfg.linearDrag > 0.0f ? cfg.linearDrag : (water.drag ? 1.5f : 0.0f);
        float angDrag = cfg.angularDrag > 0.0f ? cfg.angularDrag : (water.drag ? 1.5f : 0.0f);
        Vec3 dragForceApplied{};

        if (linDrag > 0.0f) {
            Vec3 vRel = (b->getVelocity() + b->getAngularVelocity().cross(rCb)) - water.velocity;
            float vMag = vRel.magnitude();
            if (vMag > 1e-6f) {
                float maxRate = 0.9f / dt;
                float k = std::min(linDrag * sub.fraction, maxRate);
                Vec3 fDrag = -vRel * (k * b->getMass());
                float fMag = fDrag.magnitude();
                if (fMag > 1e-8f) {
                    Vec3 dir = fDrag * (1.0f / fMag);
                    Vec3 rCrossDir = rCb.cross(dir);
                    float invEffMass = b->getInverseMass() + rCrossDir.dot(b->getWorldInverseInertia() * rCrossDir);
                    if (invEffMass > 1e-8f) {
                        float maxForce = 0.9f * vMag / (invEffMass * dt);
                        if (fMag > maxForce) fDrag *= (maxForce / fMag);
                    }
                    b->applyForce(fDrag);
                    b->applyTorque(rCb.cross(fDrag));
                    dragForceApplied = fDrag;
                }
            }
        }

        if (angDrag > 0.0f) {
            Vec3 w = b->getAngularVelocity();
            float maxRate = 0.9f / dt;
            float k = std::min(angDrag * sub.fraction, maxRate);
            // Inertia-aware world torque: T = -(I_world * w) * k => dw = -w * (k * dt)
            Vec3 invI = b->getLocalInverseInertia();
            Vec3 localI{
                (invI.x > 1e-8f) ? (1.0f / invI.x) : 0.0f,
                (invI.y > 1e-8f) ? (1.0f / invI.y) : 0.0f,
                (invI.z > 1e-8f) ? (1.0f / invI.z) : 0.0f
            };
            SymMat3 worldI = Mat3::fromQuat(b->getOrientation()).transformDiagonalInertia(localI);
            Vec3 tDrag = -(worldI * w) * k;
            b->applyTorque(tDrag);
        }

        if (diagnosticsEnabled) {
            diagBuffers.buoyancyInts.push_back(b->id);
            diagBuffers.buoyancyFloats.push_back(sub.volume);
            diagBuffers.buoyancyFloats.push_back(sub.fraction);
            diagBuffers.buoyancyFloats.push_back(sub.center.x);
            diagBuffers.buoyancyFloats.push_back(sub.center.y);
            diagBuffers.buoyancyFloats.push_back(sub.center.z);
            diagBuffers.buoyancyFloats.push_back(Fb.x);
            diagBuffers.buoyancyFloats.push_back(Fb.y);
            diagBuffers.buoyancyFloats.push_back(Fb.z);
            diagBuffers.buoyancyFloats.push_back(Tb.x);
            diagBuffers.buoyancyFloats.push_back(Tb.y);
            diagBuffers.buoyancyFloats.push_back(Tb.z);
            diagBuffers.buoyancyFloats.push_back(dragForceApplied.x);
            diagBuffers.buoyancyFloats.push_back(dragForceApplied.y);
            diagBuffers.buoyancyFloats.push_back(dragForceApplied.z);
        }
    }

    if (diagnosticsEnabled &&
        (diagBuffers.buoyancyInts.data() != prevI ||
         diagBuffers.buoyancyFloats.data() != prevF ||
         diagBuffers.buoyancyInts.size() > prevISize ||
         diagBuffers.buoyancyFloats.size() > prevFSize)) {
        diagBuffers.bumpGeneration();
    }
}

// --- Atmosphere & 3D Aerodynamics ---
void World::setAir(float vx, float vy, float vz, float density, float speedOfSound) {
    airGrid.reset();
    air.velocity = {vx, vy, vz};
    air.density = density > 0.0f ? density : 0.0f;
    air.speedOfSound = speedOfSound > 0.0f ? speedOfSound : 343.0f;
}

bool World::setAirGrid(AirGrid3D grid, float speedOfSound) {
    if (grid.nx < 1 || grid.ny < 1 || grid.nz < 1 ||
        !std::isfinite(grid.spacing) || grid.spacing <= 0.0f ||
        !std::isfinite(grid.origin.x) || !std::isfinite(grid.origin.y) || !std::isfinite(grid.origin.z)) {
        return false;
    }
    size_t expected = static_cast<size_t>(grid.nx) * grid.ny * grid.nz * 4;
    if (grid.samples.size() != expected) return false;
    airGrid = std::make_unique<AirGrid3D>(std::move(grid));
    air.speedOfSound = speedOfSound > 0.0f ? speedOfSound : 343.0f;
    return true;
}

bool World::setAutomaticDrag(int bodyId, float cd, float referenceArea, float shear) {
    Body* b = getBody(bodyId);
    if (!b || b->type != ObjectType::DYNAMIC_OBJECT) return false;
    BodyAerodynamics3D& cfg = aeroBodies[b];
    cfg.cd = cd;
    cfg.referenceArea = referenceArea;
    cfg.shear = shear;
    cfg.automatic = true;
    liveBodyIntData[GET_BODY_IDATA_INDEX(b->worldIndex, BODY_IDATA_FLAGS)] |= HAS_AERODYNAMICS;
    return true;
}

bool World::setDragSurfaces(int bodyId, float cd, const std::vector<DragSurface3D>& surfaces, float shear) {
    Body* b = getBody(bodyId);
    if (!b || b->type != ObjectType::DYNAMIC_OBJECT) return false;
    BodyAerodynamics3D& cfg = aeroBodies[b];
    cfg.cd = cd;
    cfg.shear = shear;
    cfg.automatic = false;
    cfg.dragSurfaces = surfaces;
    liveBodyIntData[GET_BODY_IDATA_INDEX(b->worldIndex, BODY_IDATA_FLAGS)] |= HAS_AERODYNAMICS;
    return true;
}

bool World::setLiftingSurfaces(int bodyId, const std::vector<LiftingSurface3D>& wings) {
    Body* b = getBody(bodyId);
    if (!b || b->type != ObjectType::DYNAMIC_OBJECT) return false;
    BodyAerodynamics3D& cfg = aeroBodies[b];
    cfg.liftingSurfaces = wings;
    liveBodyIntData[GET_BODY_IDATA_INDEX(b->worldIndex, BODY_IDATA_FLAGS)] |= HAS_AERODYNAMICS;
    return true;
}

void World::disableAerodynamics(int bodyId) {
    Body* b = getBody(bodyId);
    if (!b) return;
    aeroBodies.erase(b);
    liveBodyIntData[GET_BODY_IDATA_INDEX(b->worldIndex, BODY_IDATA_FLAGS)] &= ~HAS_AERODYNAMICS;
}

void World::_applyAerodynamics(float dt) {
    if (aeroBodies.empty() || dt <= 0.0f) return;
    if (!airGrid && air.density <= 0.0f) return;

    const void* prevI = diagnosticsEnabled ? diagBuffers.aeroInts.data() : nullptr;
    const void* prevF = diagnosticsEnabled ? diagBuffers.aeroFloats.data() : nullptr;
    const size_t prevISize = diagnosticsEnabled ? diagBuffers.aeroInts.size() : 0;
    const size_t prevFSize = diagnosticsEnabled ? diagBuffers.aeroFloats.size() : 0;

    auto pushAeroDiag = [&](int32_t bodyId, int32_t kind, const Vec3& pos,
                            const Vec3& lift, const Vec3& drag, const Vec3& relV,
                            float alpha, float cl, float cd, float area) {
        diagBuffers.aeroInts.push_back(bodyId);
        diagBuffers.aeroInts.push_back(kind);
        diagBuffers.aeroFloats.push_back(pos.x);
        diagBuffers.aeroFloats.push_back(pos.y);
        diagBuffers.aeroFloats.push_back(pos.z);
        diagBuffers.aeroFloats.push_back(lift.x);
        diagBuffers.aeroFloats.push_back(lift.y);
        diagBuffers.aeroFloats.push_back(lift.z);
        diagBuffers.aeroFloats.push_back(drag.x);
        diagBuffers.aeroFloats.push_back(drag.y);
        diagBuffers.aeroFloats.push_back(drag.z);
        diagBuffers.aeroFloats.push_back(relV.x);
        diagBuffers.aeroFloats.push_back(relV.y);
        diagBuffers.aeroFloats.push_back(relV.z);
        diagBuffers.aeroFloats.push_back(alpha);
        diagBuffers.aeroFloats.push_back(cl);
        diagBuffers.aeroFloats.push_back(cd);
        diagBuffers.aeroFloats.push_back(area);
    };

    for (const auto& kv : aeroBodies) {
        Body* b = kv.first;
        const BodyAerodynamics3D& cfg = kv.second;
        if (!b || b->isSleeping || b->type != ObjectType::DYNAMIC_OBJECT) continue;

        Vec3 bodyPos = b->getPosition();
        Quat bodyQ = b->getOrientation();
        Vec3 bodyV = b->getVelocity();
        Vec3 bodyW = b->getAngularVelocity();
        float mass = b->getMass();
        float invMass = b->getInverseMass();
        SymMat3 worldInvI = b->getWorldInverseInertia();

        // 1. Automatic oriented drag
        if (cfg.automatic && cfg.cd > 0.0f) {
            Vec3 airV;
            float rho = 0.0f;
            sampleAirField(*this, bodyPos, airV, rho);
            if (rho > 0.0f) {
                Vec3 vRel = bodyV - airV;
                float speed = vRel.magnitude();
                if (speed > 1e-5f) {
                    Vec3 dir = vRel * (1.0f / speed);
                    float area = (cfg.referenceArea > 0.0f) ? cfg.referenceArea : estimateProjectedArea(*b, dir);
                    float dragMag = 0.5f * rho * speed * speed * cfg.cd * area;
                    float maxForce = 0.9f * mass * speed / dt;
                    dragMag = std::min(dragMag, maxForce);
                    Vec3 fDrag = -dir * dragMag;
                    b->applyForce(fDrag);
                    if (diagnosticsEnabled) {
                        pushAeroDiag(b->id, 0, bodyPos, Vec3{}, fDrag, vRel, 0.0f, 0.0f, cfg.cd, area);
                    }
                }
            }
        }

        // 2. Explicit 3D DragSurface3D panels
        for (const auto& panel : cfg.dragSurfaces) {
            if (panel.area <= 0.0f) continue;
            Vec3 r = bodyQ.rotate(panel.localCenter);
            Vec3 worldPos = bodyPos + r;
            Vec3 worldN = bodyQ.rotate(panel.localNormal).normalized();
            if (worldN.magnitudeSquared() < 1e-6f) continue;

            Vec3 airV;
            float rho = 0.0f;
            sampleAirField(*this, worldPos, airV, rho);
            if (rho <= 0.0f) continue;

            Vec3 vRel = (bodyV + bodyW.cross(r)) - airV;
            float speed = vRel.magnitude();
            if (speed <= 1e-5f) continue;

            float vn = vRel.dot(worldN);
            Vec3 F{};
            if (vn > 0.0f && cfg.cd > 0.0f) {
                F -= worldN * (0.5f * rho * vn * vn * cfg.cd * panel.area);
            }
            if (cfg.shear > 0.0f) {
                Vec3 vTang = vRel - worldN * vn;
                F -= vTang * (0.5f * rho * speed * cfg.shear * panel.area);
            }
            float fMag = F.magnitude();
            if (fMag > 1e-8f) {
                Vec3 dir = F * (1.0f / fMag);
                float vOpp = std::max(0.0f, -vRel.dot(dir));
                Vec3 rCrossDir = r.cross(dir);
                float invEffMass = invMass + rCrossDir.dot(worldInvI * rCrossDir);
                if (invEffMass > 1e-8f) {
                    float maxF = 0.9f * vOpp / (invEffMass * dt);
                    if (fMag > maxF) F *= (maxF / fMag);
                }
                b->applyForce(F);
                b->applyTorque(r.cross(F));
                if (diagnosticsEnabled) {
                    pushAeroDiag(b->id, 1, worldPos, Vec3{}, F, vRel, 0.0f, 0.0f, cfg.cd, panel.area);
                }
            }
        }

        // 3. Explicit 3D LiftingSurface3D wings with angle-of-attack polars
        for (const auto& wing : cfg.liftingSurfaces) {
            if (wing.area <= 0.0f) continue;
            Vec3 r = bodyQ.rotate(wing.localCenter);
            Vec3 worldPos = bodyPos + r;
            Vec3 chord = bodyQ.rotate(wing.localChordAxis).normalized();
            Vec3 rawNormal = bodyQ.rotate(wing.localNormalAxis).normalized();
            Vec3 span = chord.cross(rawNormal);
            float spanLen = span.magnitude();
            if (spanLen < 1e-6f) continue;
            span *= (1.0f / spanLen);
            Vec3 normal = span.cross(chord);

            Vec3 airV;
            float rho = 0.0f;
            sampleAirField(*this, worldPos, airV, rho);
            if (rho <= 0.0f) continue;

            Vec3 vRel = (bodyV + bodyW.cross(r)) - airV;
            float speed = vRel.magnitude();
            if (speed <= 1e-5f) continue;

            // Relative wind flows opposite to wing motion through air
            float vChord = vRel.dot(chord);
            float vNormal = vRel.dot(normal);
            float alpha = std::atan2(-vNormal, vChord);

            float cl = 0.0f, cd = 0.0f;
            samplePolar(wing.polar, alpha, cl, cd);

            Vec3 dragDir = -vRel * (1.0f / speed);
            // Smooth continuous lift axis: span x vRel = vChord * normal - vNormal * chord
            // Always perpendicular to both vRel and span, with no discontinuity across vChord = 0
            Vec3 liftVec = span.cross(vRel);
            float liftLen = liftVec.magnitude();
            Vec3 liftDir = (liftLen > 1e-6f) ? (liftVec * (1.0f / liftLen)) : Vec3{};

            auto effectiveMassCap = [&](const Vec3& dir, float factor) -> float {
                Vec3 rCrossDir = r.cross(dir);
                float invEff = invMass + rCrossDir.dot(worldInvI * rCrossDir);
                return (invEff > 1e-8f) ? (factor * speed / (invEff * dt)) : 0.0f;
            };

            float qDrag = 0.5f * rho * speed * speed * wing.area;
            float maxDrag = effectiveMassCap(dragDir, 0.9f);
            float dragMag = std::min(qDrag * std::max(0.0f, cd), maxDrag);

            float liftMag = 0.0f;
            if (liftLen > 1e-6f) {
                float qLift = 0.5f * rho * (liftLen * liftLen) * wing.area;
                float maxLift = effectiveMassCap(liftDir, 0.45f);
                liftMag = std::clamp(qLift * cl, -maxLift, maxLift);
            }

            Vec3 liftF = liftDir * liftMag;
            Vec3 dragF = dragDir * dragMag;
            Vec3 F = liftF + dragF;
            b->applyForce(F);
            b->applyTorque(r.cross(F));
            if (diagnosticsEnabled) {
                pushAeroDiag(b->id, 2, worldPos, liftF, dragF, vRel, alpha, cl, cd, wing.area);
            }
        }
    }

    if (diagnosticsEnabled &&
        (diagBuffers.aeroInts.data() != prevI ||
         diagBuffers.aeroFloats.data() != prevF ||
         diagBuffers.aeroInts.size() > prevISize ||
         diagBuffers.aeroFloats.size() > prevFSize)) {
        diagBuffers.bumpGeneration();
    }
}
