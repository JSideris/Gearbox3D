#pragma once
#include <cstdint>
#include <vector>
#include "vec3.h"

class Joint;
class World;
struct JointReaction;
struct ContactConstraint;

// Wire values and layout mirrored by typescript/src/Load.ts.
enum class LoadKind : int32_t {
    Force, Torque, Impulse, AngularImpulse, Gravity, Field, Contact, Joint,
    Lift, AeroDrag, Buoyancy, WaterDrag
};

struct LoadRecord {
    LoadKind kind;
    int32_t bodyId, fixtureId, jointId, sourceId, surfaceId, substep;
    float timeOffset, duration;
    Vec3 point, linearImpulse, angularImpulse;
    // Included in the totals above. Never sum a component twice.
    Vec3 motorLinearImpulse{}, motorAngularImpulse{}, limitLinearImpulse{}, limitAngularImpulse{};
    // Wet geometry is attached to buoyancy rows only, once per fixture and velocity substep.
    float displacedVolume = 0, submergedFraction = 0;
};
static_assert(sizeof(LoadRecord) == 32 * 4, "Update Load.ts when changing the row layout");

// Metadata for the SoA application queues. Offsets and force axes are
// world-oriented and remain fixed over the velocity substeps of a tick.
struct PendingLoad {
    LoadKind kind;
    int32_t bodyId, fixtureId, sourceId;
    Vec3 offset, value;
};

// SurfaceLoad.ts mirrors this packed layout. Body-local airflow, world-space forces.
struct SurfaceLoad {
    int32_t bodyId, surfaceId, substep, limited;
    float timeOffset, duration, deflection, alpha, dynamicPressure, hingeMoment;
    Vec3 point, liftForce, dragForce, localAirflow, intrinsicMoment;
};
static_assert(sizeof(SurfaceLoad) == 25 * 4, "Update SurfaceLoad.ts when changing the row layout");

struct LoadReports {
    std::vector<SurfaceLoad> surfaces;
    bool enabled = false;
    bool sampling = false;
    int substep = 0;
    float timeOffset = 0;
    std::vector<LoadRecord> rows;
    std::vector<PendingLoad> pending;
    size_t count() const { return rows.size(); }
    const LoadRecord& row(size_t i) const { return rows[i]; }
    void clear() { rows.clear(); surfaces.clear(); pending.clear(); }
    void discardBody(int id);
    void emitPending(World& world, float dt);
    void append(LoadKind kind, int bodyId, Vec3 point, Vec3 linearImpulse,
                Vec3 angularImpulse, float duration, int fixtureId = -1, int jointId = -1,
                int sourceId = -1, int surfaceId = -1) {
        if (!enabled) return;
        rows.push_back({kind, bodyId, fixtureId, jointId, sourceId, surfaceId,
                        substep, timeOffset, duration, point, linearImpulse, angularImpulse});
    }
    void contact(const ContactConstraint& c, float dt);
    void joint(const Joint& j, const JointReaction& reaction, float dt);
};
