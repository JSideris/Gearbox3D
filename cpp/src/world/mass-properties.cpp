#include "world.h"
#include "body.h"
#include "fixture.h"

namespace {
bool finiteVector(Vec3 v) {
    return std::isfinite(v.x) && std::isfinite(v.y) && std::isfinite(v.z);
}

// A positive definite inertia can still violate the principal triangle
// inequalities. Its second moment matrix 0.5 tr(I) Id - I must be PSD.
// Normalize by the half trace so rounding tolerance is independent of units.
bool physicalInertia(SymMat3 i) {
    double half = (double(i.xx) + i.yy + i.zz) * .5;
    if (!(half > 0)) return false;
    double a = 1 - i.xx / half, b = 1 - i.yy / half, c = 1 - i.zz / half;
    double d = -i.xy / half, e = -i.xz / half, f = -i.yz / half;
    constexpr double tol = 1e-6;
    return a >= -tol && b >= -tol && c >= -tol &&
           a*b - d*d >= -tol && a*c - e*e >= -tol && b*c - f*f >= -tol &&
           a*b*c + 2*d*e*f - a*f*f - b*e*e - c*d*d >= -tol;
}
}

bool Body::setMassProperties(float mass, Vec3 offset, SymMat3 inertia) {
    SymMat3 inverse;
    if (type != ObjectType::DYNAMIC_OBJECT || !(mass > 0) ||
        !std::isfinite(mass) || !std::isfinite(1.f/mass) || !finiteVector(offset) ||
        !inertia.tryInverse(inverse) || !physicalInertia(inertia)) return false;

    auto& data = world.liveBodyFloatData;
    auto field = [&](int slot) -> float& { return data[GET_BODY_FDATA_INDEX(worldIndex, slot)]; };
    auto vectorAt = [&](int slot) { return Vec3{field(slot),field(slot+1),field(slot+2)}; };
    auto store = [&](int slot, Vec3 v) {
        field(slot) = v.x;
        field(slot+1) = v.y;
        field(slot+2) = v.z;
    };

    // Preserve the rigid velocity field and re-express queued wrenches at
    // the new COM. The caller accounts for any momentum carried by lost mass.
    const Vec3 delta = getOrientation().rotate(offset);
    const Vec3 position = getPosition() + delta;
    const Vec3 velocity = getVelocity() + getAngularVelocity().cross(delta);
    const Quat previous{field(BODY_FDATA_PREV_QX), field(BODY_FDATA_PREV_QY),
                        field(BODY_FDATA_PREV_QZ), field(BODY_FDATA_PREV_QW)};
    const Vec3 prevPosition = vectorAt(BODY_FDATA_PREV_X) + previous.rotate(offset);
    const Vec3 torque = vectorAt(BODY_FDATA_NTX) - delta.cross(vectorAt(BODY_FDATA_NFX));
    const Vec3 angular = vectorAt(BODY_FDATA_NIAX) - delta.cross(vectorAt(BODY_FDATA_NIX));
    if (!finiteVector(position) || !finiteVector(prevPosition) || !finiteVector(velocity) ||
        !finiteVector(torque) || !finiteVector(angular)) return false;

    auto aero = world.aeroBodies.find(this);
    if (aero != world.aeroBodies.end()) {
        for (const auto& s : aero->second.dragSurfaces)
            if (!finiteVector(s.localCenter - offset)) return false;
        for (const auto& s : aero->second.liftingSurfaces)
            if (!finiteVector(s.localCenter - offset) || !finiteVector(s.hingeOrigin - offset)) return false;
    }
    for (auto* f : fixtures) if (!finiteVector(f->getLocalPosition() - offset)) return false;
    for (auto* j : joints) {
        if (j->getType() == JointType::GEAR) continue;
        if (j->bodyA == this && !finiteVector(j->getLocalAnchorA() - offset)) return false;
        if (j->bodyB == this && !finiteVector(j->getLocalAnchorB() - offset)) return false;
    }

    world.liveBodyIntData[GET_BODY_IDATA_INDEX(worldIndex, BODY_IDATA_FLAGS)] |= HAS_FIXED_MASS;
    field(BODY_FDATA_M) = mass;
    field(BODY_FDATA_IM) = 1.f / mass;
    setLocalInverseInertiaTensor(inverse);
    setPositionInternal(position);
    setVelocityInternal(velocity);
    store(BODY_FDATA_PREV_X, prevPosition);
    store(BODY_FDATA_NTX, torque);
    store(BODY_FDATA_NIAX, angular);

    // Match the rebased queued moments without moving their application points.
    for (auto& load : world.loadReports.pending) {
        if (load.bodyId == id && (load.kind == LoadKind::Force || load.kind == LoadKind::Impulse))
            load.offset -= delta;
    }

    // Buoyancy derives submersion from the shifted fixtures each step.
    for (auto* f : fixtures) {
        Vec3 p = f->getLocalPosition() - offset;
        auto& rows = world.liveFixtureFloatData;
        rows[GET_FIXTURE_FDATA_INDEX(f->worldIndex, FIXTURE_FDATA_LOCAL_X)] = p.x;
        rows[GET_FIXTURE_FDATA_INDEX(f->worldIndex, FIXTURE_FDATA_LOCAL_Y)] = p.y;
        rows[GET_FIXTURE_FDATA_INDEX(f->worldIndex, FIXTURE_FDATA_LOCAL_Z)] = p.z;
    }
    if (aero != world.aeroBodies.end()) {
        for (auto& s : aero->second.dragSurfaces) s.localCenter -= offset;
        for (auto& s : aero->second.liftingSurfaces) {
            s.localCenter -= offset;
            s.hingeOrigin -= offset;
        }
    }
    for (auto* j : joints) {
        if (j->getType() != JointType::GEAR) {
            if (j->bodyA == this) j->setLocalAnchorA(j->getLocalAnchorA() - offset);
            if (j->bodyB == this) j->setLocalAnchorB(j->getLocalAnchorB() - offset);
        }
        j->clearAccumulatedImpulse();
    }
    // Only solver caches are invalid. Preserve contact lifecycle and the
    // completed step's reports. Unrelated islands keep their warm starts.
    if (!contacts.empty() || !world.warmStartImpulses.empty()) {
        auto belongs = [&](int id) {
            auto* fixture = world.getFixture(id);
            return fixture && fixture->body == this;
        };
        for (auto it = world.warmStartImpulses.begin(); it != world.warmStartImpulses.end();) {
            if (belongs(it->first.first) || belongs(it->first.second))
                it = world.warmStartImpulses.erase(it);
            else ++it;
        }
    }
    recomputeAabb();
    if (isEnabled()) {
        forceWakeUp();
        for (Body* b : contacts) if (b->isEnabled() && b->isSleeping) b->forceWakeUp();
    }
    return true;
}
