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
};
static_assert(sizeof(LoadRecord) == 30 * 4, "Update Load.ts when changing the row layout");

// Metadata for the SoA application queues. Offsets and force axes are
// world-oriented and remain fixed over the velocity substeps of a tick.
struct PendingLoad {
    LoadKind kind;
    int32_t bodyId, fixtureId, sourceId;
    Vec3 offset, value;
};

struct LoadReports {
    bool enabled = false;
    bool sampling = false;
    int substep = 0;
    float timeOffset = 0;
    std::vector<LoadRecord> rows;
    std::vector<PendingLoad> pending;
    size_t count() const { return rows.size(); }
    const LoadRecord& row(size_t i) const { return rows[i]; }
    void clear() { rows.clear(); pending.clear(); }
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
