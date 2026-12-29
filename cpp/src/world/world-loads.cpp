#include "world.h"
#include "body.h"
#include "fixture.h"
#include <algorithm>

void LoadReports::discardBody(int id) {
    pending.erase(std::remove_if(pending.begin(), pending.end(),
        [id](const PendingLoad& p) { return p.bodyId == id; }), pending.end());
}

void World::recordAppliedLoad(int bodyId, int kind, float x, float y, float z,
                              float rx, float ry, float rz, int fixtureId, int sourceId) {
    if (!loadReports.enabled || loadReports.sampling) return;
    const Body* b = getBody(bodyId);
    if (!b || !b->isEnabled() || b->type != ObjectType::DYNAMIC_OBJECT || unsigned(kind) > unsigned(LoadKind::AngularImpulse)) return;
    loadReports.pending.push_back({LoadKind(kind), bodyId, fixtureId, sourceId, {rx,ry,rz}, {x,y,z}});
}

void LoadReports::emitPending(World& world, float dt) {
    for (const auto& p : pending) {
        const bool discrete = p.kind == LoadKind::Impulse || p.kind == LoadKind::AngularImpulse;
        if (discrete && substep != 0) continue;
        const Body* b = world.getBody(p.bodyId);
        if (!b || !b->isEnabled() || b->isSleeping) continue;
        const bool torque = p.kind == LoadKind::Torque || p.kind == LoadKind::AngularImpulse;
        const Vec3 impulse = discrete ? p.value : p.value * dt;
        append(p.kind, p.bodyId, b->getPosition() + p.offset,
               torque ? Vec3{} : impulse, torque ? impulse : Vec3{},
               discrete ? 0.f : dt, p.fixtureId, -1, p.sourceId);
    }
}

void LoadReports::contact(const ContactConstraint& c, float dt) {
    if (!c.fA || !c.fB) return;
    for (int i = 0; i < c.pointCount; ++i) {
        const ContactPoint& pt = c.points[i];
        const Vec3 impulse = c.normal * pt.normalImpulse +
                             c.tangent1 * pt.tangentImpulse1 + c.tangent2 * pt.tangentImpulse2;
        append(LoadKind::Contact, c.a->id, pt.point, -impulse, {}, dt, c.fA->id);
        append(LoadKind::Contact, c.b->id, pt.point,  impulse, {}, dt, c.fB->id);
    }
}

void LoadReports::joint(const Joint& j, const JointReaction& reaction, float dt) {
    if (!enabled) return;
    const auto port = [&](const Joint& link, const JointReaction& value) {
        append(LoadKind::Joint, link.bodyA->id, link.bodyA->localToWorld(link.getLocalAnchorA()),
               -value.linear, -value.angular, dt, -1, j.id);
        append(LoadKind::Joint, link.bodyB->id, link.bodyB->localToWorld(link.getLocalAnchorB()),
               value.linear, value.angular, dt, -1, j.id);
    };
    port(j, reaction);
    if (j.getType() == JointType::HINGE || j.getType() == JointType::SLIDER) {
        // Express the motor and stop components at the same port as the total.
        // A gear row reports only its own transmitted impulse.
        const JointReaction motor = j.intervalMotorReaction();
        const JointReaction limit = j.intervalLimitReaction();
        auto& a = rows[rows.size()-2];
        auto& b = rows.back();
        b.motorLinearImpulse = motor.linear;
        b.motorAngularImpulse = motor.angular;
        b.limitLinearImpulse = limit.linear;
        b.limitAngularImpulse = limit.angular;
        a.motorLinearImpulse = -motor.linear;
        a.motorAngularImpulse = -motor.angular;
        a.limitLinearImpulse = -limit.linear;
        a.limitAngularImpulse = -limit.angular;
    }
    if (j.getType() == JointType::GEAR) {
        const auto& gear = static_cast<const GearJoint&>(j);
        // The slider Jacobian's angular term is already represented by the lever arm.
        port(*gear.joint2, {gear.j2LinD * gear.accumulatedImpulse,
            gear.joint2->getType() == JointType::HINGE ? gear.j2AngD * gear.accumulatedImpulse : Vec3{}});
    }
}

#ifdef __EMSCRIPTEN__
emscripten_val World::getLoadView() {
    return emscripten_val(emscripten::typed_memory_view(
        loadReports.rows.size() * sizeof(LoadRecord),
        reinterpret_cast<uint8_t*>(loadReports.rows.data())));
}
#endif
