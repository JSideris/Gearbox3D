#include "world.h"
#include "body.h"
#include "fixture.h"
#include <algorithm>
#include <array>
#include <cmath>
#include <vector>

namespace {

constexpr float PI = 3.14159265358979323846f;

void getFixturePose(const Fixture* f, Vec3& pos, Quat& rot) {
    Vec3 bPos = f->body ? f->body->getPosition() : Vec3{};
    Quat bRot = f->body ? f->body->getOrientation() : Quat::identity();
    pos = bPos + bRot.rotate(f->getLocalPosition());
    rot = (bRot * f->getLocalOrientation()).normalized();
}

// Compute submerged volume & world center of buoyancy for a closed triangulated polyhedron
// clipped against the half-space (p - planePt) . planeN <= 0.
void clipPolyhedronAgainstPlane(const std::vector<Vec3>& worldVerts,
                                const std::vector<uint32_t>& indices,
                                const Vec3& planePt, const Vec3& planeN,
                                float& outSubVol, Vec3& outSubMoment) {
    outSubVol = 0.0f;
    outSubMoment = {};
    if (worldVerts.empty() || indices.size() < 3) return;

    // Reference origin near polyhedron center improves floating-point precision
    Vec3 refOrigin{};
    for (const auto& v : worldVerts) refOrigin += v;
    refOrigin *= (1.0f / static_cast<float>(worldVerts.size()));

    auto addTet = [&](const Vec3& a, const Vec3& b, const Vec3& c) {
        Vec3 ra = a - refOrigin;
        Vec3 rb = b - refOrigin;
        Vec3 rc = c - refOrigin;
        float v6 = ra.dot(rb.cross(rc));
        float vol = v6 / 6.0f;
        Vec3 centroid = refOrigin + (ra + rb + rc) * 0.25f;
        outSubVol += vol;
        outSubMoment += centroid * vol;
    };

    std::vector<Vec3> capPts;
    capPts.reserve(16);

    for (size_t i = 0; i + 2 < indices.size(); i += 3) {
        const Vec3& v0 = worldVerts[indices[i + 0]];
        const Vec3& v1 = worldVerts[indices[i + 1]];
        const Vec3& v2 = worldVerts[indices[i + 2]];

        float d0 = (v0 - planePt).dot(planeN);
        float d1 = (v1 - planePt).dot(planeN);
        float d2 = (v2 - planePt).dot(planeN);

        // Clip triangle against plane d <= 0 (Sutherland-Hodgman)
        Vec3 inV[3] = {v0, v1, v2};
        float inD[3] = {d0, d1, d2};
        Vec3 poly[4];
        int polyCount = 0;

        for (int e = 0; e < 3; ++e) {
            int next = (e + 1) % 3;
            bool curIn = inD[e] <= 0.0f;
            bool nxtIn = inD[next] <= 0.0f;
            if (curIn) poly[polyCount++] = inV[e];
            if (curIn != nxtIn) {
                float t = inD[e] / (inD[e] - inD[next]);
                Vec3 inter = inV[e] + (inV[next] - inV[e]) * t;
                poly[polyCount++] = inter;
                capPts.push_back(inter);
            }
        }

        if (polyCount >= 3) {
            addTet(poly[0], poly[1], poly[2]);
            if (polyCount == 4) {
                addTet(poly[0], poly[2], poly[3]);
            }
        }
    }

    // Close the water-surface cap polygon so the submerged region is a closed volume
    if (capPts.size() >= 3) {
        Vec3 capCenter{};
        for (const auto& p : capPts) capCenter += p;
        capCenter *= (1.0f / static_cast<float>(capPts.size()));

        Vec3 u = (std::fabs(planeN.x) >= 0.57735f)
                     ? Vec3(planeN.y, -planeN.x, 0.0f).normalized()
                     : Vec3(0.0f, planeN.z, -planeN.y).normalized();
        Vec3 v = planeN.cross(u);

        std::sort(capPts.begin(), capPts.end(), [&](const Vec3& a, const Vec3& b) {
            Vec3 da = a - capCenter;
            Vec3 db = b - capCenter;
            return std::atan2(da.dot(v), da.dot(u)) < std::atan2(db.dot(v), db.dot(u));
        });

        for (size_t i = 0; i < capPts.size(); ++i) {
            const Vec3& p0 = capPts[i];
            const Vec3& p1 = capPts[(i + 1) % capPts.size()];
            // Outward normal of the cap is +planeN
            addTet(capCenter, p0, p1);
        }
    }

    if (outSubVol < 0.0f) {
        outSubVol = -outSubVol;
        outSubMoment = -outSubMoment;
    }
}

void computeFixtureSubmersion(const Fixture* f, const WaterPlane3D& water,
                              float& outSubVol, Vec3& outSubMoment, float& outTotalVol) {
    outSubVol = 0.0f;
    outSubMoment = {};
    outTotalVol = 0.0f;

    Vec3 pos;
    Quat rot;
    getFixturePose(f, pos, rot);

    switch (f->shape) {
        case ObjectShape::SPHERE: {
            float r = f->getRadius();
            outTotalVol = (4.0f / 3.0f) * PI * r * r * r;
            float dist = (pos - water.surfacePoint).dot(water.normal);
            if (dist >= r) return;
            if (dist <= -r) {
                outSubVol = outTotalVol;
                outSubMoment = pos * outTotalVol;
                return;
            }
            // Exact spherical cap of height h = r - dist
            float h = r - dist;
            float vol = (PI * h * h / 3.0f) * (3.0f * r - h);
            // Distance of spherical cap centroid from sphere center along -water.normal
            float zc = (3.0f * (2.0f * r - h) * (2.0f * r - h)) / (4.0f * (3.0f * r - h));
            Vec3 cb = pos - water.normal * zc;
            outSubVol = vol;
            outSubMoment = cb * vol;
            return;
        }
        case ObjectShape::BOX: {
            Vec3 h = f->getHalfExtents();
            outTotalVol = 8.0f * h.x * h.y * h.z;
            std::vector<Vec3> verts(8);
            for (int i = 0; i < 8; ++i) {
                Vec3 lv{
                    (i & 1) ? h.x : -h.x,
                    (i & 2) ? h.y : -h.y,
                    (i & 4) ? h.z : -h.z
                };
                verts[i] = pos + rot.rotate(lv);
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
            clipPolyhedronAgainstPlane(verts, boxIdx, water.surfacePoint, water.normal, outSubVol, outSubMoment);
            outSubVol = std::clamp(outSubVol, 0.0f, outTotalVol);
            return;
        }
        case ObjectShape::CONVEX_HULL: {
            const auto* entry = f->world.shapePool.get(f->shapeHandle);
            if (!entry || entry->kind != PooledShapeKind::CONVEX_HULL || entry->hull.vertices.empty()) return;
            const auto& hull = entry->hull;
            std::vector<Vec3> wv(hull.vertices.size());
            for (size_t i = 0; i < hull.vertices.size(); ++i) {
                wv[i] = pos + rot.rotate(hull.vertices[i]);
            }
            if (hull.indices.size() >= 3) {
                float fullVol = 0.0f;
                for (size_t i = 0; i + 2 < hull.indices.size(); i += 3) {
                    fullVol += hull.vertices[hull.indices[i]].dot(
                        hull.vertices[hull.indices[i + 1]].cross(hull.vertices[hull.indices[i + 2]])) / 6.0f;
                }
                outTotalVol = std::fabs(fullVol);
                clipPolyhedronAgainstPlane(wv, hull.indices, water.surfacePoint, water.normal, outSubVol, outSubMoment);
                outSubVol = std::clamp(outSubVol, 0.0f, outTotalVol);
            }
            return;
        }
        case ObjectShape::CAPSULE:
        case ObjectShape::CYLINDER: {
            float r = f->getRadius();
            float hh = f->getHalfHeight();
            bool isCap = (f->shape == ObjectShape::CAPSULE);
            float cylVol = PI * r * r * (2.0f * hh);
            float sphVol = isCap ? ((4.0f / 3.0f) * PI * r * r * r) : 0.0f;
            outTotalVol = cylVol + sphVol;

            // Axial slice integration (16 slices along local Y)
            constexpr int SLICES = 16;
            float totalHalf = hh + (isCap ? r : 0.0f);
            float dy = (2.0f * totalHalf) / static_cast<float>(SLICES);
            Vec3 axisY = rot.rotate({0.0f, 1.0f, 0.0f});
            for (int s = 0; s < SLICES; ++s) {
                float y = -totalHalf + (static_cast<float>(s) + 0.5f) * dy;
                float sliceR = r;
                if (isCap && std::fabs(y) > hh) {
                    float d = std::fabs(y) - hh;
                    sliceR = std::sqrt(std::max(0.0f, r * r - d * d));
                }
                float sliceVol = PI * sliceR * sliceR * dy;
                Vec3 sliceCenter = pos + axisY * y;
                float dist = (sliceCenter - water.surfacePoint).dot(water.normal);
                if (dist <= -sliceR) {
                    outSubVol += sliceVol;
                    outSubMoment += sliceCenter * sliceVol;
                } else if (dist < sliceR) {
                    // Linear fraction across circular cross-section
                    float frac = std::clamp((sliceR - dist) / (2.0f * sliceR), 0.0f, 1.0f);
                    float sv = sliceVol * frac;
                    Vec3 sc = sliceCenter - water.normal * (0.25f * sliceR * (1.0f - frac));
                    outSubVol += sv;
                    outSubMoment += sc * sv;
                }
            }
            outSubVol = std::clamp(outSubVol, 0.0f, outTotalVol);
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

    float totalSubVol = 0.0f;
    float totalBodyVol = 0.0f;
    Vec3 totalMoment{};

    for (const Fixture* f : b->fixtures) {
        if (!f || f->isSensor()) continue;
        float sv = 0.0f, tv = 0.0f;
        Vec3 sm{};
        computeFixtureSubmersion(f, water, sv, sm, tv);
        totalSubVol += sv;
        totalBodyVol += tv;
        totalMoment += sm;
    }

    if (totalSubVol > 1e-8f) {
        res.volume = totalSubVol;
        res.center = totalMoment * (1.0f / totalSubVol);
        res.fraction = (totalBodyVol > 1e-8f) ? std::clamp(totalSubVol / totalBodyVol, 0.0f, 1.0f) : 0.0f;
    }
    return res;
}

void World::_applyBuoyancy(float dt) {
    if (water.density <= 0.0f || buoyantBodies.empty() || dt <= 0.0f) return;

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

        if (linDrag > 0.0f) {
            Vec3 vRel = (b->getVelocity() + b->getAngularVelocity().cross(rCb)) - water.velocity;
            float maxRate = 0.9f / dt;
            float k = std::min(linDrag * sub.fraction, maxRate);
            Vec3 fDrag = -vRel * (k * b->getMass());
            b->applyForce(fDrag);
            b->applyTorque(rCb.cross(fDrag));
        }

        if (angDrag > 0.0f) {
            Vec3 w = b->getAngularVelocity();
            float maxRate = 0.9f / dt;
            float k = std::min(angDrag * sub.fraction, maxRate);
            // Scale by approximate inertia magnitude (m * r^2 ~ m)
            Vec3 tDrag = -w * (k * b->getMass());
            b->applyTorque(tDrag);
        }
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
    if (grid.nx < 1 || grid.ny < 1 || grid.nz < 1 || grid.spacing <= 0.0f) return false;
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

    for (const auto& kv : aeroBodies) {
        Body* b = kv.first;
        const BodyAerodynamics3D& cfg = kv.second;
        if (!b || b->isSleeping || b->type != ObjectType::DYNAMIC_OBJECT) continue;

        Vec3 bodyPos = b->getPosition();
        Quat bodyQ = b->getOrientation();
        Vec3 bodyV = b->getVelocity();
        Vec3 bodyW = b->getAngularVelocity();
        float mass = b->getMass();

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
                    b->applyForce(-dir * dragMag);
                }
            }
        }

        // 2. Explicit 3D DragSurface3D panels
        for (const auto& panel : cfg.dragSurfaces) {
            if (panel.area <= 0.0f) continue;
            Vec3 r = bodyQ.rotate(panel.localCenter);
            Vec3 worldPos = bodyPos + r;
            Vec3 worldN = bodyQ.rotate(panel.localNormal).normalized();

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
            if (F.magnitudeSquared() > 0.0f) {
                float fMag = F.magnitude();
                float maxF = 0.9f * mass * speed / dt;
                if (fMag > maxF) F *= (maxF / fMag);
                b->applyForce(F);
                b->applyTorque(r.cross(F));
            }
        }

        // 3. Explicit 3D LiftingSurface3D wings with angle-of-attack polars
        for (const auto& wing : cfg.liftingSurfaces) {
            if (wing.area <= 0.0f) continue;
            Vec3 r = bodyQ.rotate(wing.localCenter);
            Vec3 worldPos = bodyPos + r;
            Vec3 chord = bodyQ.rotate(wing.localChordAxis).normalized();
            Vec3 normal = bodyQ.rotate(wing.localNormalAxis).normalized();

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
            Vec3 span = chord.cross(normal);
            Vec3 liftDir = vRel.cross(span);
            float liftLen = liftDir.magnitude();
            if (liftLen > 1e-6f) {
                liftDir *= (1.0f / liftLen);
                // Orient liftDir consistently with wing normal when vChord > 0
                if (liftDir.dot(normal) < 0.0f && vChord >= 0.0f) liftDir = -liftDir;
            } else {
                liftDir = normal;
            }

            float q = 0.5f * rho * speed * speed * wing.area;
            float maxDrag = 0.9f * mass * speed / dt;
            float maxLift = 0.45f * mass * speed / dt;
            float liftMag = std::clamp(q * cl, -maxLift, maxLift);
            float dragMag = std::min(q * std::max(0.0f, cd), maxDrag);
            Vec3 F = liftDir * liftMag + dragDir * dragMag;
            b->applyForce(F);
            b->applyTorque(r.cross(F));
        }
    }
}
