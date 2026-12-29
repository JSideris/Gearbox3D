#include "fluids-internal.h"
#include "world.h"
#include "body.h"
#include "fixture.h"
#include <algorithm>
#include <cmath>
#include <vector>

namespace {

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
        fluids_detail::getFixturePose(f, pos, rot);
        Vec3 localDir = rot.inverseRotate(flowDir);
        switch (f->shape) {
            case ObjectShape::SPHERE: {
                float r = f->getRadius();
                area += fluids_detail::PI * r * r;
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
                float endArea = fluids_detail::PI * r * r;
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

PolarPoint3D interpolate(const PolarPoint3D& a, const PolarPoint3D& b, float t) {
    return {0, a.cl + (b.cl - a.cl) * t, a.cd + (b.cd - a.cd) * t, a.cm + (b.cm - a.cm) * t};
}

PolarPoint3D samplePolar(const std::vector<PolarPoint3D>& polar, float alpha) {
    if (polar.empty()) {
        float s = std::sin(alpha);
        return {alpha, std::sin(2.0f * alpha), 0.02f + 1.2f * s * s, 0};
    }
    auto upper = std::lower_bound(polar.begin(), polar.end(), alpha,
        [](const auto& pt, float x) { return pt.alpha < x; });
    if (upper == polar.begin()) return polar.front();
    if (upper == polar.end()) return polar.back();
    const auto& a = *(upper - 1);
    return interpolate(a, *upper, (alpha - a.alpha) / (upper->alpha - a.alpha));
}

PolarPoint3D coefficients(const LiftingSurface3D& wing, float alpha) {
    const auto& rows = wing.flapPolars;
    if (rows.empty()) return samplePolar(wing.polar, alpha);
    auto upper = std::lower_bound(rows.begin(), rows.end(), wing.deflection,
        [](const auto& row, float x) { return row.deflection < x; });
    if (upper == rows.begin()) return samplePolar(rows.front().polar, alpha);
    if (upper == rows.end()) return samplePolar(rows.back().polar, alpha);
    const auto& a = *(upper - 1);
    return interpolate(samplePolar(a.polar, alpha), samplePolar(upper->polar, alpha),
                       (wing.deflection - a.deflection) / (upper->deflection - a.deflection));
}

bool validPolar(const std::vector<PolarPoint3D>& polar) {
    float last = -INFINITY;
    for (const auto& p : polar) {
        if (!std::isfinite(p.alpha) || p.alpha <= last || !std::isfinite(p.cl) ||
            !std::isfinite(p.cd) || !std::isfinite(p.cm)) return false;
        last = p.alpha;
    }
    return true;
}

} // namespace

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
    auto prepared = wings;
    for (auto& wing : prepared) {
        if (wing.id == -1) wing.id = int(&wing - prepared.data());
        if (wing.id < 0 || !std::isfinite(wing.area) || wing.area < 0 ||
            !std::isfinite(wing.chordLength) || wing.chordLength <= 0 ||
            !std::isfinite(wing.deflection) || !std::isfinite(wing.localCenter.magnitudeSquared()) ||
            !std::isfinite(wing.hingeOrigin.magnitudeSquared()) || !validPolar(wing.polar)) return false;
        for (const auto& other : prepared) if (&other != &wing && other.id == wing.id) return false;
        Vec3 span = wing.localChordAxis.cross(wing.localNormalAxis);
        if (!std::isfinite(span.magnitudeSquared()) || span.magnitudeSquared() <= 1e-12f) return false;
        if (wing.hingeAxis.magnitudeSquared() == 0) wing.hingeAxis = span;
        if (!std::isfinite(wing.hingeAxis.magnitudeSquared()) || wing.hingeAxis.magnitudeSquared() <= 1e-12f)
            return false;
        wing.hingeAxis.normalize();
        float last = -INFINITY;
        for (const auto& row : wing.flapPolars) {
            if (!std::isfinite(row.deflection) || row.deflection <= last ||
                row.polar.empty() || !validPolar(row.polar)) return false;
            last = row.deflection;
        }
    }
    BodyAerodynamics3D& cfg = aeroBodies[b];
    cfg.liftingSurfaces = std::move(prepared);
    liveBodyIntData[GET_BODY_IDATA_INDEX(b->worldIndex, BODY_IDATA_FLAGS)] |= HAS_AERODYNAMICS;
    return true;
}

float World::getSurfaceDeflection(int bodyId, int id) const {
    const auto it = aeroBodies.find(getBody(bodyId));
    if (it != aeroBodies.end())
        for (const auto& wing : it->second.liftingSurfaces)
            if (wing.id == id) return wing.deflection;
    return NAN;
}

bool World::setSurfaceDeflection(int bodyId, int id, float angle) {
    auto* body = getBody(bodyId);
    auto it = aeroBodies.find(body);
    if (it == aeroBodies.end() || !std::isfinite(angle)) return false;
    for (auto& wing : it->second.liftingSurfaces) {
        if (wing.id != id) continue;
        if (wing.deflection != angle && body->isEnabled()) body->wakeUp();
        wing.deflection = angle;
        return true;
    }
    return false;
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
        if (!b || !b->isEnabled() || b->isSleeping || b->type != ObjectType::DYNAMIC_OBJECT) continue;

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
                    if (loadReports.enabled) loadReports.append(LoadKind::AeroDrag, b->id, bodyPos, fDrag * dt, {}, dt);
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
                if (loadReports.enabled) loadReports.append(LoadKind::AeroDrag, b->id, worldPos, F * dt, {}, dt,
                    -1, -1, int(&panel - cfg.dragSurfaces.data()));
                if (diagnosticsEnabled) {
                    pushAeroDiag(b->id, 1, worldPos, Vec3{}, F, vRel, 0.0f, 0.0f, cfg.cd, panel.area);
                }
            }
        }

        // 3. Explicit 3D LiftingSurface3D wings with angle-of-attack polars
        for (const auto& wing : cfg.liftingSurfaces) {
            if (wing.area <= 0.0f) continue;
            // Flap polars describe a fixed parent wing. All-moving panels
            // rotate about their hinge from neutral, never incrementally.
            Vec3 center = wing.localCenter, chordAxis = wing.localChordAxis, normalAxis = wing.localNormalAxis;
            if (wing.deflection != 0 && wing.flapPolars.empty()) {
                const Quat rotation = Quat::fromAxisAngle(wing.hingeAxis, wing.deflection);
                center = wing.hingeOrigin + rotation.rotate(center - wing.hingeOrigin);
                chordAxis = rotation.rotate(chordAxis);
                normalAxis = rotation.rotate(normalAxis);
            }
            Vec3 r = bodyQ.rotate(center);
            Vec3 worldPos = bodyPos + r;
            Vec3 chord = bodyQ.rotate(chordAxis).normalized();
            Vec3 rawNormal = bodyQ.rotate(normalAxis).normalized();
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

            const auto polar = coefficients(wing, alpha);
            const float cl = polar.cl, cd = polar.cd;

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
            const float qLift = 0.5f * rho * (liftLen * liftLen) * wing.area;
            if (liftLen > 1e-6f) {
                float maxLift = effectiveMassCap(liftDir, 0.45f);
                liftMag = std::clamp(qLift * cl, -maxLift, maxLift);
            }

            Vec3 liftF = liftDir * liftMag;
            Vec3 dragF = dragDir * dragMag;
            Vec3 F = liftF + dragF;
            b->applyForce(F);
            const Vec3 pitch = span * (polar.cm * qLift * wing.chordLength);
            b->applyTorque(r.cross(F) + pitch);
            if (loadReports.enabled) {
                loadReports.append(LoadKind::Lift, b->id, worldPos, liftF * dt, pitch * dt, dt, -1, -1, -1, wing.id);
                loadReports.append(LoadKind::AeroDrag, b->id, worldPos, dragF * dt, {}, dt, -1, -1, -1, wing.id);
                const Vec3 arm = bodyQ.rotate(center - wing.hingeOrigin);
                const float moment = (arm.cross(F) + pitch).dot(bodyQ.rotate(wing.hingeAxis));
                const bool limited = liftMag != qLift * cl || dragMag != qDrag * std::max(0.f, cd);
                loadReports.surfaces.push_back({b->id, wing.id, loadReports.substep, limited,
                    loadReports.timeOffset, dt, wing.deflection, alpha, .5f * rho * speed * speed, moment,
                    worldPos, liftF, dragF, bodyQ.inverseRotate(-vRel), pitch});
            }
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
