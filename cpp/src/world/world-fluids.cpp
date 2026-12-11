#include "world.h"
#include "body.h"
#include "fixture.h"
#include <cmath>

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

// --- Water & Buoyancy (3D Stubs) ---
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
    (void)bodyId;
    // STUB: Exact 3D plane-clipped volume & center of buoyancy calculation
    // (sphere cap, clipped box/polyhedron tetrahedral integration).
    return {};
}

void World::_applyBuoyancy(float dt) {
    (void)dt;
    // STUB: For each active buoyant body, compute submerged volume + center of buoyancy
    // against `water` plane, apply Archimedes upward force (-gravity * rho * V_sub)
    // and restoring torque (r_cb x F_b), plus optional hydrodynamic drag.
}

// --- Atmosphere & Aerodynamics (3D Stubs) ---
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
    (void)dt;
    // STUB: Sample local flow velocity & density (uniform `air` or trilinear `airGrid`),
    // integrate 3D aerodynamic drag & lift forces/torques over body panels / lifting surfaces
    // (with Mach/speed curve and optional occlusion/wake model).
}
