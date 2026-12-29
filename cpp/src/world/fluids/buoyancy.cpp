#include "fluids-internal.h"
#include "world.h"
#include "body.h"
#include "fixture.h"
#include <algorithm>
#include <cmath>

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
    fluids_detail::DVec3 totalMoment{};

    for (const Fixture* f : b->fixtures) {
        if (!f || f->isSensor()) continue;
        double sv = 0.0, tv = 0.0;
        fluids_detail::DVec3 sm{};
        fluids_detail::computeFixtureSubmersion(f, water, sv, sm, tv);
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
        if (!b || !cfg.enabled || !b->isEnabled() || b->isSleeping || b->type != ObjectType::DYNAMIC_OBJECT) continue;

        Submersion3D sub = getSubmersion(b->id);
        if (sub.volume <= 1e-7f) continue;

        // Archimedes buoyant lift: F_b = -g * gScale * rho_water * V_sub
        Vec3 effG = gravity * b->getGravityScale();
        Vec3 Fb = (-effG) * (water.density * sub.volume);
        Vec3 rCb = sub.center - b->getPosition();
        Vec3 Tb = rCb.cross(Fb);

        b->applyForce(Fb);
        b->applyTorque(Tb);
        if (loadReports.enabled) loadReports.append(LoadKind::Buoyancy, b->id, sub.center, Fb * dt, {}, dt);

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
                    if (loadReports.enabled) loadReports.append(LoadKind::WaterDrag, b->id, sub.center, fDrag * dt, {}, dt);
                }
            }
        }

        if (angDrag > 0.0f) {
            Vec3 w = b->getAngularVelocity();
            float maxRate = 0.9f / dt;
            float k = std::min(angDrag * sub.fraction, maxRate);
            // Inertia-aware world torque: T = -(I_world * w) * k => dw = -w * (k * dt)
            SymMat3 localI;
            b->getLocalInverseInertiaTensor().tryInverse(localI);
            SymMat3 worldI = Mat3::fromQuat(b->getOrientation()).transformSymMat3(localI);
            Vec3 tDrag = -(worldI * w) * k;
            b->applyTorque(tDrag);
            if (loadReports.enabled) loadReports.append(LoadKind::WaterDrag, b->id, b->getPosition(), {}, tDrag * dt, dt);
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
