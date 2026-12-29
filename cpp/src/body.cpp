#include "body.h"
#include "world.h"
#include "fixture.h"
#include <algorithm>
#include <cmath>

namespace {
template<typename T>
T readOpt(emscripten_val& options, const char* key, T fallback) {
    if (!options[key].isUndefined()) return options[key].as<T>();
    return fallback;
}
} // namespace

Body::Body(World& world, int id, int worldIndex, emscripten_val options)
    : id(id), world(world), worldIndex(worldIndex) {
    int typeVal = readOpt<int>(options, "type", static_cast<int>(ObjectType::DYNAMIC_OBJECT));
    type = static_cast<ObjectType>(typeVal);

    float x = readOpt<float>(options, "x", 0.0f);
    float y = readOpt<float>(options, "y", 0.0f);
    float z = readOpt<float>(options, "z", 0.0f);

    float qx = readOpt<float>(options, "qx", 0.0f);
    float qy = readOpt<float>(options, "qy", 0.0f);
    float qz = readOpt<float>(options, "qz", 0.0f);
    float qw = readOpt<float>(options, "qw", 1.0f);
    Quat q = Quat(qx, qy, qz, qw).normalized();

    float vx = readOpt<float>(options, "vx", 0.0f);
    float vy = readOpt<float>(options, "vy", 0.0f);
    float vz = readOpt<float>(options, "vz", 0.0f);

    float wx = readOpt<float>(options, "wx", 0.0f);
    float wy = readOpt<float>(options, "wy", 0.0f);
    float wz = readOpt<float>(options, "wz", 0.0f);

    float gScale = readOpt<float>(options, "gscale", 1.0f);
    float linearDamping = readOpt<float>(options, "linearDamping", 0.0f);
    float angularDamping = readOpt<float>(options, "angularDamping", 0.0f);

    canSleep = readOpt<bool>(options, "canSleep", true);
    isSleeping = readOpt<bool>(options, "isSleeping", false);
    sleepTimeRequired = readOpt<float>(options, "sleepTimeRequired", 1.0f);
    bool wantsEv = readOpt<bool>(options, "wantsEvents", false);

    bool hasFixedMass = !options["mass"].isUndefined();
    float mass = hasFixedMass ? readOpt<float>(options, "mass", 1.0f) : 1.0f;
    if (type != ObjectType::DYNAMIC_OBJECT) {
        mass = 0.0f;
    }

    int flags = readOpt<bool>(options, "enabled", true) ? 0 : IS_DISABLED;
    if (isSleeping && type == ObjectType::DYNAMIC_OBJECT) flags |= IS_SLEEPING;
    else isSleeping = false;
    if (hasFixedMass) flags |= HAS_FIXED_MASS;
    if (readOpt<bool>(options, "ccd", false)) flags |= CCD_ENABLED;
    if (wantsEv) flags |= WANTS_EVENTS;

    auto& idata = world.liveBodyIntData;
    auto& fdata = world.liveBodyFloatData;

    idata[GET_BODY_IDATA_INDEX(worldIndex, BODY_IDATA_ID)] = id;
    idata[GET_BODY_IDATA_INDEX(worldIndex, BODY_IDATA_TYPE)] = static_cast<int>(type);
    idata[GET_BODY_IDATA_INDEX(worldIndex, BODY_IDATA_FLAGS)] = flags;
    idata[GET_BODY_IDATA_INDEX(worldIndex, BODY_IDATA_FIXTURE_COUNT)] = 0;

    // Zero all float slots for this body first
    for (int f = 0; f < BODY_FDATA_EPO; ++f) {
        fdata[GET_BODY_FDATA_INDEX(worldIndex, f)] = 0.0f;
    }

    fdata[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_X)] = x;
    fdata[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_Y)] = y;
    fdata[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_Z)] = z;
    fdata[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_QX)] = q.x;
    fdata[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_QY)] = q.y;
    fdata[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_QZ)] = q.z;
    fdata[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_QW)] = q.w;

    fdata[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_PREV_X)] = x;
    fdata[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_PREV_Y)] = y;
    fdata[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_PREV_Z)] = z;
    fdata[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_PREV_QX)] = q.x;
    fdata[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_PREV_QY)] = q.y;
    fdata[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_PREV_QZ)] = q.z;
    fdata[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_PREV_QW)] = q.w;

    fdata[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_VX)] = vx;
    fdata[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_VY)] = vy;
    fdata[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_VZ)] = vz;
    fdata[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_WX)] = wx;
    fdata[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_WY)] = wy;
    fdata[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_WZ)] = wz;

    fdata[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_M)] = mass;
    fdata[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_IM)] = (mass > 0.0f && type == ObjectType::DYNAMIC_OBJECT) ? (1.0f / mass) : 0.0f;
    fdata[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_G_SCALE)] = gScale;
    fdata[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_DAMPING)] = linearDamping;
    fdata[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_ANGULAR_DAMPING)] = angularDamping;

    // Default unit sphere inertia until fixtures are added
    float invI = (mass > 0.0f && type == ObjectType::DYNAMIC_OBJECT) ? (2.5f / mass) : 0.0f;
    fdata[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_INV_IX)] = invI;
    fdata[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_INV_IY)] = invI;
    fdata[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_INV_IZ)] = invI;

    updateWorldInverseInertia();
}

Body::~Body() = default;

float Body::getX() const { return world.liveBodyFloatData[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_X)]; }
float Body::getY() const { return world.liveBodyFloatData[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_Y)]; }
float Body::getZ() const { return world.liveBodyFloatData[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_Z)]; }

void Body::setX(float x) {
    world.liveBodyFloatData[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_X)] = x;
    recomputeAabb();
    wakeUp();
    for (Body* c : contacts) if (c && c->isSleeping) c->wakeUp();
}
void Body::setY(float y) {
    world.liveBodyFloatData[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_Y)] = y;
    recomputeAabb();
    wakeUp();
    for (Body* c : contacts) if (c && c->isSleeping) c->wakeUp();
}
void Body::setZ(float z) {
    world.liveBodyFloatData[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_Z)] = z;
    recomputeAabb();
    wakeUp();
    for (Body* c : contacts) if (c && c->isSleeping) c->wakeUp();
}

Vec3 Body::getPosition() const { return {getX(), getY(), getZ()}; }
void Body::setPosition(const Vec3& p) {
    setPositionInternal(p);
    recomputeAabb();
    wakeUp();
    for (Body* c : contacts) if (c && c->isSleeping) c->wakeUp();
}
void Body::setPositionInternal(const Vec3& p) {
    world.liveBodyFloatData[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_X)] = p.x;
    world.liveBodyFloatData[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_Y)] = p.y;
    world.liveBodyFloatData[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_Z)] = p.z;
}

float Body::getQx() const { return world.liveBodyFloatData[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_QX)]; }
float Body::getQy() const { return world.liveBodyFloatData[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_QY)]; }
float Body::getQz() const { return world.liveBodyFloatData[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_QZ)]; }
float Body::getQw() const { return world.liveBodyFloatData[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_QW)]; }

Quat Body::getOrientation() const { return {getQx(), getQy(), getQz(), getQw()}; }
void Body::setOrientation(float qx, float qy, float qz, float qw) {
    setOrientation(Quat(qx, qy, qz, qw));
}
void Body::setOrientation(const Quat& qIn) {
    setOrientationInternal(qIn);
    recomputeAabb();
    wakeUp();
    for (Body* c : contacts) if (c && c->isSleeping) c->wakeUp();
}
void Body::setOrientationInternal(const Quat& qIn) {
    Quat q = qIn.normalized();
    world.liveBodyFloatData[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_QX)] = q.x;
    world.liveBodyFloatData[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_QY)] = q.y;
    world.liveBodyFloatData[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_QZ)] = q.z;
    world.liveBodyFloatData[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_QW)] = q.w;
    updateWorldInverseInertia();
}

Vec3 Body::getVelocity() const {
    return {
        world.liveBodyFloatData[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_VX)],
        world.liveBodyFloatData[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_VY)],
        world.liveBodyFloatData[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_VZ)]
    };
}
void Body::setVelocity(const Vec3& v) {
    setVelocityInternal(v);
    wakeUp();
}
void Body::setVelocityInternal(const Vec3& v) {
    world.liveBodyFloatData[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_VX)] = v.x;
    world.liveBodyFloatData[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_VY)] = v.y;
    world.liveBodyFloatData[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_VZ)] = v.z;
}

Vec3 Body::getAngularVelocity() const {
    return {
        world.liveBodyFloatData[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_WX)],
        world.liveBodyFloatData[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_WY)],
        world.liveBodyFloatData[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_WZ)]
    };
}
void Body::setAngularVelocity(const Vec3& w) {
    setAngularVelocityInternal(w);
    wakeUp();
}
void Body::setAngularVelocityInternal(const Vec3& w) {
    world.liveBodyFloatData[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_WX)] = w.x;
    world.liveBodyFloatData[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_WY)] = w.y;
    world.liveBodyFloatData[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_WZ)] = w.z;
}

Vec3 Body::getForceVelocity() const {
    return {
        world.liveBodyFloatData[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_FORCE_VX)],
        world.liveBodyFloatData[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_FORCE_VY)],
        world.liveBodyFloatData[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_FORCE_VZ)]
    };
}

float Body::getMass() const { return world.liveBodyFloatData[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_M)]; }
float Body::getInverseMass() const { return world.liveBodyFloatData[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_IM)]; }

void Body::setMass(float m) {
    if (type != ObjectType::DYNAMIC_OBJECT) return;
    int& flags = world.liveBodyIntData[GET_BODY_IDATA_INDEX(worldIndex, BODY_IDATA_FLAGS)];
    flags |= HAS_FIXED_MASS;
    float clamped = (m > 0.0f) ? m : 0.0f;
    world.liveBodyFloatData[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_M)] = clamped;
    world.liveBodyFloatData[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_IM)] = (clamped > 0.0f) ? (1.0f / clamped) : 0.0f;
    recomputeMassProperties();
}

Vec3 Body::getLocalInverseInertia() const {
    return {
        world.liveBodyFloatData[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_INV_IX)],
        world.liveBodyFloatData[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_INV_IY)],
        world.liveBodyFloatData[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_INV_IZ)]
    };
}

SymMat3 Body::getLocalInverseInertiaTensor() const {
    const Vec3 d = getLocalInverseInertia();
    const auto& f = world.liveBodyFloatData;
    return {d.x, d.y, d.z,
        f[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_INV_IXY)],
        f[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_INV_IXZ)],
        f[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_INV_IYZ)]};
}

void Body::setLocalInverseInertiaTensor(const SymMat3& tensor) {
    auto& f = world.liveBodyFloatData;
    f[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_INV_IX)] = tensor.xx;
    f[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_INV_IY)] = tensor.yy;
    f[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_INV_IZ)] = tensor.zz;
    f[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_INV_IXY)] = tensor.xy;
    f[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_INV_IXZ)] = tensor.xz;
    f[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_INV_IYZ)] = tensor.yz;
    updateWorldInverseInertia();
}

SymMat3 Body::getWorldInverseInertia() const {
    auto& f = world.liveBodyFloatData;
    return {
        f[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_W_INV_IXX)],
        f[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_W_INV_IYY)],
        f[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_W_INV_IZZ)],
        f[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_W_INV_IXY)],
        f[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_W_INV_IXZ)],
        f[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_W_INV_IYZ)]
    };
}

void Body::updateWorldInverseInertia() {
    auto& f = world.liveBodyFloatData;
    if (type != ObjectType::DYNAMIC_OBJECT) {
        f[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_W_INV_IXX)] = 0.0f;
        f[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_W_INV_IYY)] = 0.0f;
        f[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_W_INV_IZZ)] = 0.0f;
        f[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_W_INV_IXY)] = 0.0f;
        f[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_W_INV_IXZ)] = 0.0f;
        f[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_W_INV_IYZ)] = 0.0f;
        return;
    }
    Mat3 R = Mat3::fromQuat(getOrientation());
    SymMat3 worldInvI = R.transformSymMat3(getLocalInverseInertiaTensor());
    f[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_W_INV_IXX)] = worldInvI.xx;
    f[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_W_INV_IYY)] = worldInvI.yy;
    f[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_W_INV_IZZ)] = worldInvI.zz;
    f[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_W_INV_IXY)] = worldInvI.xy;
    f[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_W_INV_IXZ)] = worldInvI.xz;
    f[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_W_INV_IYZ)] = worldInvI.yz;
}

void Body::recomputeMassProperties() {
    auto& f = world.liveBodyFloatData;
    if (type != ObjectType::DYNAMIC_OBJECT) {
        f[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_M)] = 0.0f;
        f[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_IM)] = 0.0f;
        setLocalInverseInertiaTensor({});
        return;
    }

    float totalMass = 0.0f;
    SymMat3 totalInertia;
    for (Fixture* fix : fixtures) {
        if (!fix || fix->isSensor()) continue;
        MassData3D md = fix->getMassData();
        totalMass += md.mass;
        // Rotate fixture COM inertia tensor by fixture localOrientation, then apply parallel-axis theorem
        // from the fixture's body-local center of mass to the body origin.
        const Quat localQ = fix->getLocalOrientation();
        const Mat3 R = Mat3::fromQuat(localQ);
        const SymMat3 rotI = R.transformSymMat3(md.inertiaCom);
        const Vec3 p = fix->getLocalPosition() + localQ.rotate(md.center);
        totalInertia.xx += rotI.xx + md.mass * (p.y * p.y + p.z * p.z);
        totalInertia.yy += rotI.yy + md.mass * (p.x * p.x + p.z * p.z);
        totalInertia.zz += rotI.zz + md.mass * (p.x * p.x + p.y * p.y);
        totalInertia.xy += rotI.xy - md.mass * p.x * p.y;
        totalInertia.xz += rotI.xz - md.mass * p.x * p.z;
        totalInertia.yz += rotI.yz - md.mass * p.y * p.z;
    }

    bool fixedMass = (world.liveBodyIntData[GET_BODY_IDATA_INDEX(worldIndex, BODY_IDATA_FLAGS)] & HAS_FIXED_MASS) != 0;
    float finalMass = fixedMass ? getMass() : totalMass;
    if (fixedMass && totalMass > 1e-6f) {
        float scale = finalMass / totalMass;
        totalInertia.xx *= scale;
        totalInertia.yy *= scale;
        totalInertia.zz *= scale;
        totalInertia.xy *= scale;
        totalInertia.xz *= scale;
        totalInertia.yz *= scale;
    } else if (finalMass > 0.0f && totalMass <= 1e-6f) {
        // Fallback unit sphere inertia when mass is explicit without solid fixtures
        float i = 0.4f * finalMass;
        totalInertia = SymMat3::diagonal(i, i, i);
    }

    f[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_M)] = finalMass;
    f[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_IM)] = (finalMass > 1e-6f) ? (1.0f / finalMass) : 0.0f;
    SymMat3 inverse;
    // A degenerate mass distribution has no invertible angular response.
    totalInertia.tryInverse(inverse);
    setLocalInverseInertiaTensor(inverse);
}

float Body::getGravityScale() const { return world.liveBodyFloatData[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_G_SCALE)]; }
void Body::setGravityScale(float s) { world.liveBodyFloatData[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_G_SCALE)] = s; }
float Body::getLinearDamping() const { return world.liveBodyFloatData[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_DAMPING)]; }
void Body::setLinearDamping(float d) { world.liveBodyFloatData[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_DAMPING)] = d; }
float Body::getAngularDamping() const { return world.liveBodyFloatData[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_ANGULAR_DAMPING)]; }
void Body::setAngularDamping(float d) { world.liveBodyFloatData[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_ANGULAR_DAMPING)] = d; }

float Body::getSleepTimer() const { return world.liveBodyFloatData[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_SLEEP_TIMER)]; }
void Body::setSleepTimer(float t) { world.liveBodyFloatData[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_SLEEP_TIMER)] = t; }
bool Body::wantsEvents() const { return (world.liveBodyIntData[GET_BODY_IDATA_INDEX(worldIndex, BODY_IDATA_FLAGS)] & WANTS_EVENTS) != 0; }

void Body::applyForce(float fx, float fy, float fz) {
    if (!isEnabled()) return;
    if (world.loadReports.enabled && !world.loadReports.sampling)
        world.recordAppliedLoad(id, int(LoadKind::Force), fx,fy,fz, 0,0,0, -1, -1);
    world.liveBodyFloatData[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_NFX)] += fx;
    world.liveBodyFloatData[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_NFY)] += fy;
    world.liveBodyFloatData[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_NFZ)] += fz;
    wakeUp();
}
void Body::applyForce(const Vec3& force) { applyForce(force.x, force.y, force.z); }

void Body::applyTorque(float tx, float ty, float tz) {
    if (!isEnabled()) return;
    if (world.loadReports.enabled && !world.loadReports.sampling)
        world.recordAppliedLoad(id, int(LoadKind::Torque), tx,ty,tz, 0,0,0, -1, -1);
    world.liveBodyFloatData[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_NTX)] += tx;
    world.liveBodyFloatData[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_NTY)] += ty;
    world.liveBodyFloatData[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_NTZ)] += tz;
    wakeUp();
}
void Body::applyTorque(const Vec3& torque) { applyTorque(torque.x, torque.y, torque.z); }

void Body::applyImpulse(float ix, float iy, float iz, float px, float py, float pz) {
    if (!isEnabled()) return;
    if (world.loadReports.enabled && !world.loadReports.sampling)
        world.recordAppliedLoad(id, int(LoadKind::Impulse), ix,iy,iz, px,py,pz, -1, -1);
    world.liveBodyFloatData[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_NIX)] += ix;
    world.liveBodyFloatData[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_NIY)] += iy;
    world.liveBodyFloatData[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_NIZ)] += iz;
    if (px != 0.0f || py != 0.0f || pz != 0.0f) {
        Vec3 r{px, py, pz};
        Vec3 J{ix, iy, iz};
        Vec3 angJ = r.cross(J);
        // The point on the linear sample already represents this moment.
        world.liveBodyFloatData[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_NIAX)] += angJ.x;
        world.liveBodyFloatData[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_NIAY)] += angJ.y;
        world.liveBodyFloatData[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_NIAZ)] += angJ.z;
        wakeUp();
    } else {
        wakeUp();
    }
}

void Body::applyAngularImpulse(float ix, float iy, float iz) {
    if (!isEnabled()) return;
    if (world.loadReports.enabled && !world.loadReports.sampling)
        world.recordAppliedLoad(id, int(LoadKind::AngularImpulse), ix,iy,iz, 0,0,0, -1, -1);
    world.liveBodyFloatData[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_NIAX)] += ix;
    world.liveBodyFloatData[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_NIAY)] += iy;
    world.liveBodyFloatData[GET_BODY_FDATA_INDEX(worldIndex, BODY_FDATA_NIAZ)] += iz;
    wakeUp();
}

Vec3 Body::localToWorld(const Vec3& localPoint) const {
    return getPosition() + getOrientation().rotate(localPoint);
}

Vec3 Body::worldToLocal(const Vec3& worldPoint) const {
    return getOrientation().inverseRotate(worldPoint - getPosition());
}

bool Body::isEnabled() const {
    return !(world.liveBodyIntData[GET_BODY_IDATA_INDEX(worldIndex, BODY_IDATA_FLAGS)] & IS_DISABLED);
}

void Body::setEnabled(bool enabled) {
    if (enabled == isEnabled()) return;

    // Drop queued loads at either boundary, including direct writes to the SoA.
    world.loadReports.discardBody(id);
    for (int field = BODY_FDATA_NFX; field <= BODY_FDATA_NIAZ; ++field)
        world.liveBodyFloatData[GET_BODY_FDATA_INDEX(worldIndex, field)] = 0.0f;

    int& flags = world.liveBodyIntData[GET_BODY_IDATA_INDEX(worldIndex, BODY_IDATA_FLAGS)];
    if (enabled) {
        flags &= ~IS_DISABLED;
        forceWakeUp();
        for (Fixture* f : fixtures) {
            f->updateAabb();
            f->bvhNode = world.bvh.insert(f->aabb, f, f->getCollisionProperties());
        }
    } else {
        flags &= ~(HAS_AABB_COLLISION | HAS_PHYSICAL_COLLISION);
        flags |= IS_DISABLED;
        world._detachFromBroadphase(this);
    }

    // A joint remains registered. Wake the other participants when its
    // support disappears or returns, including gear endpoints C and D.
    for (Joint* j : joints) {
        j->clearAccumulatedImpulse();
        j->stepReaction = {};
        auto wake = [this](Body* b) {
            if (b && b != this && b->isEnabled()) b->forceWakeUp();
        };
        wake(j->bodyA);
        wake(j->bodyB);
        if (j->getType() == JointType::GEAR) {
            auto* gear = static_cast<GearJoint*>(j);
            wake(gear->bodyC);
            wake(gear->bodyD);
        }
    }
}

void Body::sleep() {
    if (type != ObjectType::DYNAMIC_OBJECT || !canSleep || isSleeping) return;
    isSleeping = true;
    world.liveBodyIntData[GET_BODY_IDATA_INDEX(worldIndex, BODY_IDATA_FLAGS)] |= IS_SLEEPING;
    setVelocityInternal({0.0f, 0.0f, 0.0f});
    setAngularVelocityInternal({0.0f, 0.0f, 0.0f});
    setSleepTimer(0.0f);
    for (Fixture* fix : fixtures) {
        if (fix && fix->bvhNode >= 0) {
            fix->bvhNode = world.bvh.moveLeaf(fix->bvhNode, fix->aabb, fix->getCollisionProperties());
        }
    }
    if (wantsEvents()) {
        world.addEvent(static_cast<int>(EventType::SLEEP), id, 0, 0, 0, 0.0f);
    }
}

void Body::wakeUp() {
    if (!isSleeping) return;
    forceWakeUp();
}

void Body::forceWakeUp() {
    if (!isSleeping) {
        setSleepTimer(0.0f);
        return;
    }
    isSleeping = false;
    timeSinceWake = 0.0f;
    setSleepTimer(0.0f);
    world.liveBodyIntData[GET_BODY_IDATA_INDEX(worldIndex, BODY_IDATA_FLAGS)] &= ~IS_SLEEPING;
    for (Fixture* fix : fixtures) {
        if (fix && fix->bvhNode >= 0) {
            fix->bvhNode = world.bvh.moveLeaf(fix->bvhNode, fix->aabb, fix->getCollisionProperties());
        }
    }
    if (wantsEvents()) {
        world.addEvent(static_cast<int>(EventType::WAKE), id, 0, 0, 0, 0.0f);
    }
}

void Body::addContact(Body* other) {
    if (std::find(contacts.begin(), contacts.end(), other) == contacts.end()) {
        contacts.push_back(other);
    }
}

void Body::removeContact(Body* other) {
    auto it = std::find(contacts.begin(), contacts.end(), other);
    if (it != contacts.end()) contacts.erase(it);
}

void Body::recomputeAabb() {
    for (Fixture* fix : fixtures) {
        if (!fix) continue;
        fix->updateAabb();
        if (fix->bvhNode >= 0) {
            fix->bvhNode = world.bvh.moveLeaf(fix->bvhNode, fix->aabb, fix->getCollisionProperties());
        }
    }
}

SolverData Body::getSolverData() const {
    SolverData sd{};
    sd.v = getVelocity();
    sd.im = getInverseMass();
    sd.w = getAngularVelocity();
    sd.invI = getWorldInverseInertia();
    return sd;
}

void Body::setSolverData(const SolverData& data) {
    setVelocityInternal(data.v);
    setAngularVelocityInternal(data.w);
}

void Body::addFixture(Fixture* fixture, bool recomputeMass) {
    fixtures.push_back(fixture);
    world.liveBodyIntData[GET_BODY_IDATA_INDEX(worldIndex, BODY_IDATA_FIXTURE_COUNT)] = static_cast<int>(fixtures.size());
    if (recomputeMass) recomputeMassProperties();
}

void Body::setCategoryBits(uint32_t bits) {
    for (Fixture* fix : fixtures) {
        if (fix) fix->setCategoryBits(bits);
    }
}

void Body::setMaskBits(uint32_t bits) {
    for (Fixture* fix : fixtures) {
        if (fix) fix->setMaskBits(bits);
    }
}

bool Body::getCCDEnabled() const {
    return (world.liveBodyIntData[GET_BODY_IDATA_INDEX(worldIndex, BODY_IDATA_FLAGS)] & CCD_ENABLED) != 0;
}

void Body::setCCDEnabled(bool enabled) {
    auto& flags = world.liveBodyIntData[GET_BODY_IDATA_INDEX(worldIndex, BODY_IDATA_FLAGS)];
    if (enabled) flags |= CCD_ENABLED;
    else flags &= ~CCD_ENABLED;
}

void Body::disableCollisionWith(int otherId) {
    if (std::find(_disabledBodyIds.begin(), _disabledBodyIds.end(), otherId) == _disabledBodyIds.end()) {
        _disabledBodyIds.push_back(otherId);
    }
}

void Body::enableCollisionWith(int otherId) {
    auto it = std::find(_disabledBodyIds.begin(), _disabledBodyIds.end(), otherId);
    if (it != _disabledBodyIds.end()) _disabledBodyIds.erase(it);
}

bool Body::isCollisionDisabledWith(int otherId) const {
    return std::find(_disabledBodyIds.begin(), _disabledBodyIds.end(), otherId) != _disabledBodyIds.end();
}
