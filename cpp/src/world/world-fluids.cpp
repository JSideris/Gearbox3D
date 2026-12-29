// Fluid dynamics & spatial force fields entry point.
// Fluid subsystem implementations live in cpp/src/world/fluids/:
//   - fluids/submersion.cpp   : double-precision 3D fixture submersion geometry
//   - fluids/buoyancy.cpp     : water plane, Archimedes buoyancy & hydrodynamic drag
//   - fluids/aerodynamics.cpp : uniform/grid atmosphere, drag panels & lifting wings
//   - fluids/fluids-internal.h: package-internal math & submersion helpers

#include "world.h"
#include "body.h"
#include "fixture.h"

// --- Force Fields ---
void ForceFieldRegistry::sample(Body& body, float dt) const {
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
        if (body.world.loadReports.enabled)
            body.world.loadReports.append(LoadKind::Field, body.id, p,
                Vec3{f.fx, f.fy, f.fz} * dt, {}, dt, -1, -1, kv.first);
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
