#include "fluids-internal.h"
#include "world.h"
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <vector>

namespace {

using fluids_detail::DVec3;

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

} // namespace

namespace fluids_detail {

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

} // namespace fluids_detail
