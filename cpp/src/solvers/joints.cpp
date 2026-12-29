#include "joint.h"
#include "body.h"
#include "solver-data.h"
#include "constants.h"
#include "simd-math.h"
#include <algorithm>
#include <cmath>

namespace {

constexpr float TWO_PI = 6.28318530718f;

inline float wrapAngleDelta(float delta) {
    return std::remainder(delta, TWO_PI);
}

// Compute inverse of symmetric 2x2 angular effective mass matrix in (u, v) plane:
// K = [ u^T (invIA + invIB) u,  u^T (invIA + invIB) v ]
//     [ v^T (invIA + invIB) u,  v^T (invIA + invIB) v ]
// Stored as [M00, M01, M11].
void computeAngular2x2Inv(const Vec3& u, const Vec3& v,
                          const SymMat3& invIA, const SymMat3& invIB,
                          float outInv[3]) {
    Vec3 iu = (invIA * u) + (invIB * u);
    Vec3 iv = (invIA * v) + (invIB * v);
    float k00 = u.dot(iu);
    float k01 = u.dot(iv);
    float k11 = v.dot(iv);
    float det = k00 * k11 - k01 * k01;
    if (det > 1e-10f) {
        float invDet = 1.0f / det;
        outInv[0] = k11 * invDet;
        outInv[1] = -k01 * invDet;
        outInv[2] = k00 * invDet;
    } else {
        outInv[0] = (k00 > 1e-8f) ? (1.0f / k00) : 0.0f;
        outInv[1] = 0.0f;
        outInv[2] = (k11 > 1e-8f) ? (1.0f / k11) : 0.0f;
    }
}

inline void simdSymMat3Mul(
    V128 ixx, V128 iyy, V128 izz, V128 ixy, V128 ixz, V128 iyz,
    V128 vx, V128 vy, V128 vz,
    V128& ox, V128& oy, V128& oz) {
    ox = v128_add_f32(v128_add_f32(v128_mul_f32(ixx, vx), v128_mul_f32(ixy, vy)), v128_mul_f32(ixz, vz));
    oy = v128_add_f32(v128_add_f32(v128_mul_f32(ixy, vx), v128_mul_f32(iyy, vy)), v128_mul_f32(iyz, vz));
    oz = v128_add_f32(v128_add_f32(v128_mul_f32(ixz, vx), v128_mul_f32(iyz, vy)), v128_mul_f32(izz, vz));
}

// Build orthonormal basis (u, v) perpendicular to unit axis n.
void buildOrthonormalBasis(const Vec3& n, Vec3& u, Vec3& v) {
    if (std::fabs(n.x) >= 0.57735f) u = Vec3(n.y, -n.x, 0.0f).normalized();
    else u = Vec3(0.0f, n.z, -n.y).normalized();
    v = n.cross(u);
}

// Compute symmetric 3x3 effective mass matrix K = (imA + imB)*I - [rA]_x * invIA * [rA]_x - [rB]_x * invIB * [rB]_x
// and invert it into outInv[9] (row-major).
bool invertSym3x3(const float m[9], float out[9]) {
    float c00 = m[4] * m[8] - m[5] * m[7];
    float c01 = m[5] * m[6] - m[3] * m[8];
    float c02 = m[3] * m[7] - m[4] * m[6];
    float det = m[0] * c00 + m[1] * c01 + m[2] * c02;
    if (std::fabs(det) < 1e-10f) {
        for (int i = 0; i < 9; ++i) out[i] = 0.0f;
        return false;
    }
    float invDet = 1.0f / det;
    out[0] = c00 * invDet;
    out[1] = (m[2] * m[7] - m[1] * m[8]) * invDet;
    out[2] = (m[1] * m[5] - m[2] * m[4]) * invDet;
    out[3] = c01 * invDet;
    out[4] = (m[0] * m[8] - m[2] * m[6]) * invDet;
    out[5] = (m[2] * m[3] - m[0] * m[5]) * invDet;
    out[6] = c02 * invDet;
    out[7] = (m[1] * m[6] - m[0] * m[7]) * invDet;
    out[8] = (m[0] * m[4] - m[1] * m[3]) * invDet;
    return true;
}

Vec3 mulMat3(const float m[9], const Vec3& v) {
    return {
        m[0] * v.x + m[1] * v.y + m[2] * v.z,
        m[3] * v.x + m[4] * v.y + m[5] * v.z,
        m[6] * v.x + m[7] * v.y + m[8] * v.z
    };
}

void computePointToPointK(float imA, const SymMat3& invIA, const Vec3& rA,
                          float imB, const SymMat3& invIB, const Vec3& rB,
                          float outKInv[9]) {
    auto addSkewTerm = [](float K[9], const Vec3& r, const SymMat3& I) {
        // K += -[r]_x * I * [r]_x = (r x e_j)^T * I * (r x e_i)
        const Vec3 e[3] = {{1, 0, 0}, {0, 1, 0}, {0, 0, 1}};
        Vec3 c[3] = {r.cross(e[0]), r.cross(e[1]), r.cross(e[2])};
        Vec3 Ic[3] = {I * c[0], I * c[1], I * c[2]};
        for (int i = 0; i < 3; ++i) {
            for (int j = 0; j < 3; ++j) {
                K[i * 3 + j] += c[i].dot(Ic[j]);
            }
        }
    };

    float im = imA + imB;
    float K[9] = {im, 0, 0, 0, im, 0, 0, 0, im};
    if (imA > 0.0f) addSkewTerm(K, rA, invIA);
    if (imB > 0.0f) addSkewTerm(K, rB, invIB);
    invertSym3x3(K, outKInv);
}

void computeAngularSumK(const SymMat3& invIA, const SymMat3& invIB, float outKInv[9]) {
    float K[9] = {
        invIA.xx + invIB.xx, invIA.xy + invIB.xy, invIA.xz + invIB.xz,
        invIA.xy + invIB.xy, invIA.yy + invIB.yy, invIA.yz + invIB.yz,
        invIA.xz + invIB.xz, invIA.yz + invIB.yz, invIA.zz + invIB.zz
    };
    invertSym3x3(K, outKInv);
}

inline float angEffMass(const Vec3& axis, const SymMat3& invIA, const SymMat3& invIB) {
    float k = axis.dot(invIA * axis) + axis.dot(invIB * axis);
    return (k > 1e-8f) ? (1.0f / k) : 0.0f;
}

inline float linEffMass(const Vec3& axis, float imA, const SymMat3& invIA, const Vec3& rA,
                        float imB, const SymMat3& invIB, const Vec3& rB) {
    Vec3 rnA = rA.cross(axis);
    Vec3 rnB = rB.cross(axis);
    float k = imA + imB + rnA.dot(invIA * rnA) + rnB.dot(invIB * rnB);
    return (k > 1e-8f) ? (1.0f / k) : 0.0f;
}

void applyLinearImpulsePair(SolverData* sA, SolverData* sB, const Vec3& rA, const Vec3& rB, const Vec3& P) {
    if (sA && sA->im > 0.0f) {
        sA->v -= P * sA->im;
        sA->w -= sA->invI * rA.cross(P);
    }
    if (sB && sB->im > 0.0f) {
        sB->v += P * sB->im;
        sB->w += sB->invI * rB.cross(P);
    }
}

void applyAngularImpulsePair(SolverData* sA, SolverData* sB, const Vec3& tau) {
    if (sA && sA->im > 0.0f) sA->w -= sA->invI * tau;
    if (sB && sB->im > 0.0f) sB->w += sB->invI * tau;
}

void solvePointToPointPosition(Body* a, Body* b, const Vec3& localA, const Vec3& localB) {
    if (!a || !b) return;
    float imA = a->getInverseMass(), imB = b->getInverseMass();
    if (imA + imB <= 0.0f) return;

    Vec3 posA = a->getPosition(), posB = b->getPosition();
    Quat qA = a->getOrientation(), qB = b->getOrientation();
    SymMat3 invIA = a->getWorldInverseInertia(), invIB = b->getWorldInverseInertia();

    Vec3 rA = qA.rotate(localA);
    Vec3 rB = qB.rotate(localB);
    Vec3 C = (posB + rB) - (posA + rA);
    float err = C.magnitude();
    if (err <= 1e-5f) return;

    float KInv[9];
    computePointToPointK(imA, invIA, rA, imB, invIB, rB, KInv);
    Vec3 impulse = mulMat3(KInv, -C * BAUMGARTE_FACTOR);

    if (imA > 0.0f) {
        a->setPositionInternal(posA - impulse * imA);
        a->setOrientationInternal(qA.integrate(-(invIA * rA.cross(impulse)), 1.0f));
    }
    if (imB > 0.0f) {
        b->setPositionInternal(posB + impulse * imB);
        b->setOrientationInternal(qB.integrate(invIB * rB.cross(impulse), 1.0f));
    }
}

} // namespace

// ==================== BallSocketJoint ====================

BallSocketJoint::BallSocketJoint(int id, Body* a, Body* b, Vec3 anchorA, Vec3 anchorB)
    : Joint(id, a, b), localAnchorA(anchorA), localAnchorB(anchorB) {}

void BallSocketJoint::preSolve(float dt) {
    (void)dt;
    if (!bodyA || !bodyB) return;
    SolverData* sA = static_cast<SolverData*>(context.a);
    SolverData* sB = static_cast<SolverData*>(context.b);
    if (!sA || !sB) return;

    rA = bodyA->getOrientation().rotate(localAnchorA);
    rB = bodyB->getOrientation().rotate(localAnchorB);
    computePointToPointK(sA->im, sA->invI, rA, sB->im, sB->invI, rB, kLinearInv);
    applyLinearImpulsePair(sA, sB, rA, rB, accumulatedImpulse);
}

void BallSocketJoint::solve() { solveFast(); }

void BallSocketJoint::solveFast() {
    SolverData* sA = static_cast<SolverData*>(context.a);
    SolverData* sB = static_cast<SolverData*>(context.b);
    if (!sA || !sB) return;

    Vec3 Cdot = (sB->v + sB->w.cross(rB)) - (sA->v + sA->w.cross(rA));
    Vec3 dLambda = mulMat3(kLinearInv, -Cdot);
    accumulatedImpulse += dLambda;
    applyLinearImpulsePair(sA, sB, rA, rB, dLambda);
}

void BallSocketJoint::solvePosition() {
    solvePointToPointPosition(bodyA, bodyB, localAnchorA, localAnchorB);
}

// ==================== HingeJoint ====================

void Joint::setServo(float target, float maxSpeed, float maxEffort, bool enabled) {
    auto* drive = motorDrive();
    if (!drive || !std::isfinite(target) || !std::isfinite(maxSpeed) ||
        !std::isfinite(maxEffort) || maxSpeed < 0 || maxEffort < 0) return;
    setMotor(0, maxEffort, enabled && maxEffort > 0);
    drive->servo = true;
    drive->target = target;
    drive->maxSpeed = maxSpeed;
    if (bodyA && bodyA->isEnabled()) bodyA->wakeUp();
    if (bodyB && bodyB->isEnabled()) bodyB->wakeUp();
}

float MotorDrive::command(float position, float dt, float effectiveMass, float effort) const {
    if (dt <= 0 || effectiveMass <= 0 || effort <= 0) return 0;
    const double error = double(target) - position;
    // Reserve a stopping distance at the available acceleration, including
    // this interval's travel. Rationalize the positive quadratic root near zero.
    const double accel = double(effort) / effectiveMass;
    const double dv = accel * dt;
    const double twiceAD = 2 * accel * std::abs(error);
    const double brakeSpeed = twiceAD / (std::sqrt(dv * dv + twiceAD) + dv);
    return float(std::copysign(std::min(double(maxSpeed), brakeSpeed), error));
}

void MotorDrive::record(float rate, float impulse, float requested, float maxImpulse) {
    // Integrate signed mechanical work with the midpoint generalized speed.
    // The final multiplier already includes the warm start and every PGS delta.
    stepWork += impulse * .5f * (startRate + rate);
    stalled = maxImpulse > 0 && std::abs(impulse) >= maxImpulse &&
              std::abs(requested) > 1e-5f && std::abs(rate) <= 1e-5f;
}

void HingeJoint::sampleMotorStart() {
    if (!enableMotor) return;
    const Vec3 axis = bodyA->getOrientation().rotate(localAxisA).normalized();
    drive.startRate = (bodyB->getAngularVelocity() - bodyA->getAngularVelocity()).dot(axis);
}

void HingeJoint::recordMotorWork() {
    if (!enableMotor) return;
    const float rate = (bodyB->getAngularVelocity() - bodyA->getAngularVelocity()).dot(worldAxisA);
    drive.record(rate, motorImpulse, motorSpeed, maxMotorTorque * currentDt);
}

void SliderJoint::sampleMotorStart() {
    if (!enableMotor) return;
    const Vec3 axis = bodyA->getOrientation().rotate(localAxisA).normalized();
    const Vec3 va = bodyA->getVelocity() + bodyA->getAngularVelocity().cross(bodyA->getOrientation().rotate(localAnchorA));
    const Vec3 vb = bodyB->getVelocity() + bodyB->getAngularVelocity().cross(bodyB->getOrientation().rotate(localAnchorB));
    drive.startRate = (vb - va).dot(axis);
}

void SliderJoint::recordMotorWork() {
    if (!enableMotor) return;
    const Vec3 va = bodyA->getVelocity() + bodyA->getAngularVelocity().cross(rA);
    const Vec3 vb = bodyB->getVelocity() + bodyB->getAngularVelocity().cross(rB);
    drive.record((vb - va).dot(worldAxis), motorImpulse, motorSpeed, maxMotorForce * currentDt);
}

HingeJoint::HingeJoint(int id, Body* a, Body* b, Vec3 anchorA, Vec3 anchorB, Vec3 axisA, Vec3 axisB)
    : Joint(id, a, b), localAnchorA(anchorA), localAnchorB(anchorB),
      localAxisA(axisA.normalized()), localAxisB(axisB.normalized()) {
    if (localAxisA.magnitudeSquared() < 1e-6f) localAxisA = {0, 1, 0};
    if (localAxisB.magnitudeSquared() < 1e-6f) localAxisB = {0, 1, 0};
    if (bodyA && bodyB) {
        refRelQuat = (bodyA->getOrientation().conjugate() * bodyB->getOrientation()).normalized();
    }
}

float HingeJoint::computeRawAngle() const {
    if (!bodyA || !bodyB) return 0.0f;
    Quat qRel = (bodyA->getOrientation().conjugate() * bodyB->getOrientation()).normalized();
    Quat qErr = (refRelQuat.conjugate() * qRel).normalized();
    if (qErr.w < 0.0f) { qErr.x = -qErr.x; qErr.y = -qErr.y; qErr.z = -qErr.z; qErr.w = -qErr.w; }
    Vec3 qv{qErr.x, qErr.y, qErr.z};
    float sinHalf = qv.dot(localAxisA);
    return 2.0f * std::atan2(sinHalf, qErr.w);
}

float HingeJoint::getJointAngle() const {
    if (!bodyA || !bodyB) return unwrappedAngle;
    float raw = computeRawAngle();
    return unwrappedAngle + wrapAngleDelta(raw - prevRawAngle);
}

void HingeJoint::preSolve(float dt) {
    currentDt = dt;
    if (!bodyA || !bodyB) return;
    SolverData* sA = static_cast<SolverData*>(context.a);
    SolverData* sB = static_cast<SolverData*>(context.b);
    if (!sA || !sB) return;

    // Advance continuous multi-turn unwrapped angle via shortest-arc delta
    float raw = computeRawAngle();
    unwrappedAngle += wrapAngleDelta(raw - prevRawAngle);
    prevRawAngle = raw;

    Quat qA = bodyA->getOrientation();
    Quat qB = bodyB->getOrientation();
    rA = qA.rotate(localAnchorA);
    rB = qB.rotate(localAnchorB);
    worldAxisA = qA.rotate(localAxisA).normalized();
    worldAxisB = qB.rotate(localAxisB).normalized();
    buildOrthonormalBasis(worldAxisA, perp1, perp2);

    computePointToPointK(sA->im, sA->invI, rA, sB->im, sB->invI, rB, kLinearInv);
    computeAngular2x2Inv(perp1, perp2, sA->invI, sB->invI, angMassInv);
    axisAngMass = angEffMass(worldAxisA, sA->invI, sB->invI);
    if (enableMotor && drive.servo)
        motorSpeed = drive.command(unwrappedAngle, dt, axisAngMass, maxMotorTorque);

    limitState = 0;
    if (enableLimit) {
        float angle = unwrappedAngle;
        if (angle <= lowerAngle) limitState = -1;
        else if (angle >= upperAngle) limitState = 1;
        else limitImpulse = 0.0f;
    } else {
        limitImpulse = 0.0f;
    }
    if (!enableMotor) motorImpulse = 0.0f;

    // Warm start
    applyLinearImpulsePair(sA, sB, rA, rB, linearImpulse);
    Vec3 warmAng = perp1 * angImpulse1 + perp2 * angImpulse2 + worldAxisA * (motorImpulse + limitImpulse);
    applyAngularImpulsePair(sA, sB, warmAng);
}

void HingeJoint::solve() { solveFast(); }

void HingeJoint::solveFast() {
    SolverData* sA = static_cast<SolverData*>(context.a);
    SolverData* sB = static_cast<SolverData*>(context.b);
    if (!sA || !sB) return;

    // 1. Motor along hinge axis
    if (enableMotor && axisAngMass > 0.0f) {
        float Cdot = (sB->w - sA->w).dot(worldAxisA) - motorSpeed;
        float dLambda = -axisAngMass * Cdot;
        float old = motorImpulse;
        float maxImp = maxMotorTorque * currentDt;
        motorImpulse = std::clamp(old + dLambda, -maxImp, maxImp);
        dLambda = motorImpulse - old;
        applyAngularImpulsePair(sA, sB, worldAxisA * dLambda);
    }

    // 2. Angular limit along hinge axis
    if (enableLimit && limitState != 0 && axisAngMass > 0.0f) {
        float Cdot = (sB->w - sA->w).dot(worldAxisA);
        float dLambda = -axisAngMass * Cdot;
        float old = limitImpulse;
        if (limitState < 0) limitImpulse = std::max(0.0f, old + dLambda);
        else limitImpulse = std::min(0.0f, old + dLambda);
        dLambda = limitImpulse - old;
        applyAngularImpulsePair(sA, sB, worldAxisA * dLambda);
    }

    // 3. Coupled 2x2 angular axis alignment (perp1, perp2)
    Vec3 dw = sB->w - sA->w;
    float c1 = dw.dot(perp1);
    float c2 = dw.dot(perp2);
    float d1 = -(angMassInv[0] * c1 + angMassInv[1] * c2);
    float d2 = -(angMassInv[1] * c1 + angMassInv[2] * c2);
    if (d1 != 0.0f || d2 != 0.0f) {
        angImpulse1 += d1;
        angImpulse2 += d2;
        applyAngularImpulsePair(sA, sB, perp1 * d1 + perp2 * d2);
    }

    // 4. 3-DOF point-to-point linear anchor lock
    Vec3 Cdot = (sB->v + sB->w.cross(rB)) - (sA->v + sA->w.cross(rA));
    Vec3 dP = mulMat3(kLinearInv, -Cdot);
    linearImpulse += dP;
    applyLinearImpulsePair(sA, sB, rA, rB, dP);
}

void HingeJoint::solvePosition() {
    solvePointToPointPosition(bodyA, bodyB, localAnchorA, localAnchorB);
    if (!bodyA || !bodyB) return;

    float imA = bodyA->getInverseMass(), imB = bodyB->getInverseMass();
    if (imA + imB <= 0.0f) return;

    Quat qA = bodyA->getOrientation();
    Quat qB = bodyB->getOrientation();
    SymMat3 invIA = bodyA->getWorldInverseInertia();
    SymMat3 invIB = bodyB->getWorldInverseInertia();

    // Coupled 2x2 axis alignment correction
    Vec3 aA = qA.rotate(localAxisA).normalized();
    Vec3 aB = qB.rotate(localAxisB).normalized();
    Vec3 axisErr = aA.cross(aB);
    if (axisErr.magnitudeSquared() > 1e-10f) {
        Vec3 u, v;
        buildOrthonormalBasis(aA, u, v);
        float mInv[3];
        computeAngular2x2Inv(u, v, invIA, invIB, mInv);
        float e1 = axisErr.dot(u);
        float e2 = axisErr.dot(v);
        float l1 = -(mInv[0] * e1 + mInv[1] * e2) * BAUMGARTE_FACTOR;
        float l2 = -(mInv[1] * e1 + mInv[2] * e2) * BAUMGARTE_FACTOR;
        Vec3 imp = u * l1 + v * l2;
        if (imA > 0.0f) qA = qA.integrate(-(invIA * imp), 1.0f);
        if (imB > 0.0f) qB = qB.integrate(invIB * imp, 1.0f);
        if (imA > 0.0f) bodyA->setOrientationInternal(qA);
        if (imB > 0.0f) bodyB->setOrientationInternal(qB);
    }

    // Limit angle position correction (uses continuous unwrapped angle)
    if (enableLimit) {
        float angle = getJointAngle();
        float C = 0.0f;
        if (angle < lowerAngle) C = angle - lowerAngle;
        else if (angle > upperAngle) C = angle - upperAngle;
        if (std::fabs(C) > 1e-4f) {
            Vec3 ax = bodyA->getOrientation().rotate(localAxisA).normalized();
            float m = angEffMass(ax, bodyA->getWorldInverseInertia(), bodyB->getWorldInverseInertia());
            Vec3 imp = ax * (-C * BAUMGARTE_FACTOR * m);
            if (imA > 0.0f) bodyA->setOrientationInternal(bodyA->getOrientation().integrate(-(invIA * imp), 1.0f));
            if (imB > 0.0f) bodyB->setOrientationInternal(bodyB->getOrientation().integrate(invIB * imp, 1.0f));
        }
    }

    // Keep unwrapped tracking synchronized after position integration/correction
    float raw = computeRawAngle();
    unwrappedAngle += wrapAngleDelta(raw - prevRawAngle);
    prevRawAngle = raw;
}

// ==================== DistanceJoint ====================

DistanceJoint::DistanceJoint(int id, Body* a, Body* b, Vec3 anchorA, Vec3 anchorB, float length)
    : Joint(id, a, b), localAnchorA(anchorA), localAnchorB(anchorB), length(length) {}

void DistanceJoint::preSolve(float dt) {
    (void)dt;
    if (!bodyA || !bodyB) return;
    SolverData* sA = static_cast<SolverData*>(context.a);
    SolverData* sB = static_cast<SolverData*>(context.b);
    if (!sA || !sB) return;

    rA = bodyA->getOrientation().rotate(localAnchorA);
    rB = bodyB->getOrientation().rotate(localAnchorB);
    Vec3 d = (bodyB->getPosition() + rB) - (bodyA->getPosition() + rA);
    float dist = d.magnitude();
    axis = (dist > 1e-6f) ? (d * (1.0f / dist)) : Vec3{1.0f, 0.0f, 0.0f};
    effectiveMass = linEffMass(axis, sA->im, sA->invI, rA, sB->im, sB->invI, rB);
    applyLinearImpulsePair(sA, sB, rA, rB, axis * accumulatedImpulse);
}

void DistanceJoint::solve() { solveFast(); }

void DistanceJoint::solveFast() {
    SolverData* sA = static_cast<SolverData*>(context.a);
    SolverData* sB = static_cast<SolverData*>(context.b);
    if (!sA || !sB || effectiveMass <= 0.0f) return;

    Vec3 relV = (sB->v + sB->w.cross(rB)) - (sA->v + sA->w.cross(rA));
    float Cdot = relV.dot(axis);
    float dLambda = -effectiveMass * Cdot;
    accumulatedImpulse += dLambda;
    applyLinearImpulsePair(sA, sB, rA, rB, axis * dLambda);
}

void DistanceJoint::solvePosition() {
    if (!bodyA || !bodyB) return;
    float imA = bodyA->getInverseMass(), imB = bodyB->getInverseMass();
    if (imA + imB <= 0.0f) return;

    Vec3 posA = bodyA->getPosition(), posB = bodyB->getPosition();
    Quat qA = bodyA->getOrientation(), qB = bodyB->getOrientation();
    SymMat3 invIA = bodyA->getWorldInverseInertia(), invIB = bodyB->getWorldInverseInertia();

    Vec3 curRA = qA.rotate(localAnchorA);
    Vec3 curRB = qB.rotate(localAnchorB);
    Vec3 d = (posB + curRB) - (posA + curRA);
    float dist = d.magnitude();
    if (dist <= 1e-6f) return;

    Vec3 n = d * (1.0f / dist);
    float C = dist - length;
    if (std::fabs(C) <= 1e-5f) return;

    float m = linEffMass(n, imA, invIA, curRA, imB, invIB, curRB);
    float imp = -C * BAUMGARTE_FACTOR * m;
    Vec3 P = n * imp;
    if (imA > 0.0f) {
        bodyA->setPositionInternal(posA - P * imA);
        bodyA->setOrientationInternal(qA.integrate(-(invIA * curRA.cross(P)), 1.0f));
    }
    if (imB > 0.0f) {
        bodyB->setPositionInternal(posB + P * imB);
        bodyB->setOrientationInternal(qB.integrate(invIB * curRB.cross(P), 1.0f));
    }
}

// ==================== SpringJoint (CFM / Baumgarte+gamma) ====================

SpringJoint::SpringJoint(int id, Body* a, Body* b, Vec3 anchorA, Vec3 anchorB, float length, float freqHz, float damping)
    : Joint(id, a, b), localAnchorA(anchorA), localAnchorB(anchorB),
      length(length), frequencyHz(freqHz), dampingRatio(damping) {}

void SpringJoint::preSolve(float dt) {
    if (!bodyA || !bodyB || dt <= 0.0f) return;
    SolverData* sA = static_cast<SolverData*>(context.a);
    SolverData* sB = static_cast<SolverData*>(context.b);
    if (!sA || !sB) return;

    rA = bodyA->getOrientation().rotate(localAnchorA);
    rB = bodyB->getOrientation().rotate(localAnchorB);
    Vec3 d = (bodyB->getPosition() + rB) - (bodyA->getPosition() + rA);
    float dist = d.magnitude();
    axis = (dist > 1e-6f) ? (d * (1.0f / dist)) : Vec3{0.0f, 1.0f, 0.0f};

    Vec3 rnA = rA.cross(axis);
    Vec3 rnB = rB.cross(axis);
    float invM = sA->im + sB->im + rnA.dot(sA->invI * rnA) + rnB.dot(sB->invI * rnB);
    if (invM <= 1e-8f) {
        accumulatedImpulse = 0.0f;
        effectiveMass = 0.0f;
        gamma = 0.0f;
        bias = 0.0f;
        return;
    }

    float mass = 1.0f / invM;
    float C = dist - length;

    if (frequencyHz > 0.0f) {
        float omega = TWO_PI * frequencyHz;
        float damp = 2.0f * mass * dampingRatio * omega;
        float stiff = mass * omega * omega;
        float denom = dt * (damp + dt * stiff);
        gamma = (denom > 1e-8f) ? (1.0f / denom) : 0.0f;
        bias = C * dt * stiff * gamma;
        effectiveMass = 1.0f / (invM + gamma);
    } else {
        gamma = 0.0f;
        bias = 0.0f;
        effectiveMass = mass;
    }

    // Soft springs start fresh each substep to prevent stale impulse overshoot across interleaved passes
    accumulatedImpulse = 0.0f;
}

void SpringJoint::solve() { solveFast(); }

void SpringJoint::solveFast() {
    SolverData* sA = static_cast<SolverData*>(context.a);
    SolverData* sB = static_cast<SolverData*>(context.b);
    if (!sA || !sB || effectiveMass <= 0.0f) return;

    Vec3 relV = (sB->v + sB->w.cross(rB)) - (sA->v + sA->w.cross(rA));
    float Cdot = relV.dot(axis);
    float dLambda = -effectiveMass * (Cdot + bias + gamma * accumulatedImpulse);
    accumulatedImpulse += dLambda;
    applyLinearImpulsePair(sA, sB, rA, rB, axis * dLambda);
}

void SpringJoint::solvePosition() {
    // Soft springs (frequencyHz > 0) are fully resolved in velocity space via CFM/Baumgarte+gamma.
    if (frequencyHz > 0.0f) return;
    if (!bodyA || !bodyB) return;
    float imA = bodyA->getInverseMass(), imB = bodyB->getInverseMass();
    if (imA + imB <= 0.0f) return;
    Vec3 curRA = bodyA->getOrientation().rotate(localAnchorA);
    Vec3 curRB = bodyB->getOrientation().rotate(localAnchorB);
    Vec3 d = (bodyB->getPosition() + curRB) - (bodyA->getPosition() + curRA);
    float dist = d.magnitude();
    if (dist <= 1e-6f) return;
    float C = dist - length;
    if (std::fabs(C) <= 1e-5f) return;
    Vec3 n = d * (1.0f / dist);
    float m = linEffMass(n, imA, bodyA->getWorldInverseInertia(), curRA, imB, bodyB->getWorldInverseInertia(), curRB);
    Vec3 P = n * (-C * BAUMGARTE_FACTOR * m);
    if (imA > 0.0f) bodyA->setPositionInternal(bodyA->getPosition() - P * imA);
    if (imB > 0.0f) bodyB->setPositionInternal(bodyB->getPosition() + P * imB);
}

void SpringJoint::preSolveBatchSIMD(SpringSimdBatch& batch, float dt) {
    alignas(16) float posAxA[4] = {}, posAyA[4] = {}, posAzA[4] = {};
    alignas(16) float posBxA[4] = {}, posByA[4] = {}, posBzA[4] = {};
    alignas(16) float lenA[4] = {}, freqA[4] = {}, dampA[4] = {}, actA[4] = {};

    for (int k = 0; k < 4; ++k) {
        SpringJoint* sp = batch.ptrs[k];
        batch.sA[k] = nullptr;
        batch.sB[k] = nullptr;
        batch.imA[k] = 0.0f; batch.imB[k] = 0.0f;
        batch.iAxx[k] = batch.iAyy[k] = batch.iAzz[k] = batch.iAxy[k] = batch.iAxz[k] = batch.iAyz[k] = 0.0f;
        batch.iBxx[k] = batch.iByy[k] = batch.iBzz[k] = batch.iBxy[k] = batch.iBxz[k] = batch.iByz[k] = 0.0f;
        batch.rAx[k] = batch.rAy[k] = batch.rAz[k] = 0.0f;
        batch.rBx[k] = batch.rBy[k] = batch.rBz[k] = 0.0f;
        batch.accumulatedImpulse[k] = 0.0f;

        if (!sp || !sp->bodyA || !sp->bodyB || dt <= 0.0f) continue;
        SolverData* sA = static_cast<SolverData*>(sp->context.a);
        SolverData* sB = static_cast<SolverData*>(sp->context.b);
        if (!sA || !sB) continue;

        batch.sA[k] = sA;
        batch.sB[k] = sB;
        actA[k] = 1.0f;

        Vec3 rA = sp->bodyA->getOrientation().rotate(sp->localAnchorA);
        Vec3 rB = sp->bodyB->getOrientation().rotate(sp->localAnchorB);
        batch.rAx[k] = rA.x; batch.rAy[k] = rA.y; batch.rAz[k] = rA.z;
        batch.rBx[k] = rB.x; batch.rBy[k] = rB.y; batch.rBz[k] = rB.z;

        Vec3 pA = sp->bodyA->getPosition();
        Vec3 pB = sp->bodyB->getPosition();
        posAxA[k] = pA.x; posAyA[k] = pA.y; posAzA[k] = pA.z;
        posBxA[k] = pB.x; posByA[k] = pB.y; posBzA[k] = pB.z;

        batch.imA[k] = sA->im;
        batch.imB[k] = sB->im;
        batch.iAxx[k] = sA->invI.xx; batch.iAyy[k] = sA->invI.yy; batch.iAzz[k] = sA->invI.zz;
        batch.iAxy[k] = sA->invI.xy; batch.iAxz[k] = sA->invI.xz; batch.iAyz[k] = sA->invI.yz;
        batch.iBxx[k] = sB->invI.xx; batch.iByy[k] = sB->invI.yy; batch.iBzz[k] = sB->invI.zz;
        batch.iBxy[k] = sB->invI.xy; batch.iBxz[k] = sB->invI.xz; batch.iByz[k] = sB->invI.yz;

        lenA[k] = sp->length;
        freqA[k] = sp->frequencyHz;
        dampA[k] = sp->dampingRatio;
    }

    const V128 vZero = v128_splat_f32(0.0f);
    const V128 vOne = v128_splat_f32(1.0f);
    const V128 vTwo = v128_splat_f32(2.0f);
    const V128 vTwoPi = v128_splat_f32(TWO_PI);
    const V128 vDt = v128_splat_f32(dt);
    const V128 vEpsDist = v128_splat_f32(1e-6f);
    const V128 vEpsMass = v128_splat_f32(1e-8f);

    V128 active = v128_gt_f32(v128_load_f32(actA), vZero);
    V128 rAx = v128_load_f32(batch.rAx), rAy = v128_load_f32(batch.rAy), rAz = v128_load_f32(batch.rAz);
    V128 rBx = v128_load_f32(batch.rBx), rBy = v128_load_f32(batch.rBy), rBz = v128_load_f32(batch.rBz);
    V128 posAx = v128_load_f32(posAxA), posAy = v128_load_f32(posAyA), posAz = v128_load_f32(posAzA);
    V128 posBx = v128_load_f32(posBxA), posBy = v128_load_f32(posByA), posBz = v128_load_f32(posBzA);
    V128 imA = v128_load_f32(batch.imA), imB = v128_load_f32(batch.imB);
    V128 iAxx = v128_load_f32(batch.iAxx), iAyy = v128_load_f32(batch.iAyy), iAzz = v128_load_f32(batch.iAzz);
    V128 iAxy = v128_load_f32(batch.iAxy), iAxz = v128_load_f32(batch.iAxz), iAyz = v128_load_f32(batch.iAyz);
    V128 iBxx = v128_load_f32(batch.iBxx), iByy = v128_load_f32(batch.iByy), iBzz = v128_load_f32(batch.iBzz);
    V128 iBxy = v128_load_f32(batch.iBxy), iBxz = v128_load_f32(batch.iBxz), iByz = v128_load_f32(batch.iByz);
    V128 len = v128_load_f32(lenA), freq = v128_load_f32(freqA), dampRatio = v128_load_f32(dampA);

    V128 dx = v128_sub_f32(v128_add_f32(posBx, rBx), v128_add_f32(posAx, rAx));
    V128 dy = v128_sub_f32(v128_add_f32(posBy, rBy), v128_add_f32(posAy, rAy));
    V128 dz = v128_sub_f32(v128_add_f32(posBz, rBz), v128_add_f32(posAz, rAz));
    V128 dist = v128_mag3_f32(dx, dy, dz);
    V128 hasDist = v128_gt_f32(dist, vEpsDist);
    V128 invDist = v128_div_f32(vOne, v128_select(hasDist, dist, vOne));
    V128 ax = v128_select(hasDist, v128_mul_f32(dx, invDist), vZero);
    V128 ay = v128_select(hasDist, v128_mul_f32(dy, invDist), vOne);
    V128 az = v128_select(hasDist, v128_mul_f32(dz, invDist), vZero);

    V128 rnAx = v128_cross3_x(rAx, rAy, rAz, ax, ay, az);
    V128 rnAy = v128_cross3_y(rAx, rAy, rAz, ax, ay, az);
    V128 rnAz = v128_cross3_z(rAx, rAy, rAz, ax, ay, az);
    V128 rnBx = v128_cross3_x(rBx, rBy, rBz, ax, ay, az);
    V128 rnBy = v128_cross3_y(rBx, rBy, rBz, ax, ay, az);
    V128 rnBz = v128_cross3_z(rBx, rBy, rBz, ax, ay, az);

    V128 iRnAx, iRnAy, iRnAz, iRnBx, iRnBy, iRnBz;
    simdSymMat3Mul(iAxx, iAyy, iAzz, iAxy, iAxz, iAyz, rnAx, rnAy, rnAz, iRnAx, iRnAy, iRnAz);
    simdSymMat3Mul(iBxx, iByy, iBzz, iBxy, iBxz, iByz, rnBx, rnBy, rnBz, iRnBx, iRnBy, iRnBz);

    V128 angA = v128_dot3_f32(rnAx, rnAy, rnAz, iRnAx, iRnAy, iRnAz);
    V128 angB = v128_dot3_f32(rnBx, rnBy, rnBz, iRnBx, iRnBy, iRnBz);
    V128 invM = v128_add_f32(v128_add_f32(imA, imB), v128_add_f32(angA, angB));

    V128 validM = v128_and(active, v128_gt_f32(invM, vEpsMass));
    V128 safeInvM = v128_select(validM, invM, vOne);
    V128 mass = v128_div_f32(vOne, safeInvM);
    V128 C = v128_sub_f32(dist, len);

    V128 isSoft = v128_gt_f32(freq, vZero);
    V128 omega = v128_mul_f32(vTwoPi, freq);
    V128 damp = v128_mul_f32(v128_mul_f32(vTwo, mass), v128_mul_f32(dampRatio, omega));
    V128 stiff = v128_mul_f32(mass, v128_mul_f32(omega, omega));
    V128 denom = v128_mul_f32(vDt, v128_add_f32(damp, v128_mul_f32(vDt, stiff)));
    V128 validDenom = v128_gt_f32(denom, vEpsMass);
    V128 gammaSoft = v128_select(validDenom, v128_div_f32(vOne, v128_select(validDenom, denom, vOne)), vZero);
    V128 biasSoft = v128_mul_f32(v128_mul_f32(C, vDt), v128_mul_f32(stiff, gammaSoft));
    V128 effSoft = v128_div_f32(vOne, v128_add_f32(safeInvM, gammaSoft));

    V128 gamma = v128_select(validM, v128_select(isSoft, gammaSoft, vZero), vZero);
    V128 bias = v128_select(validM, v128_select(isSoft, biasSoft, vZero), vZero);
    V128 effMass = v128_select(validM, v128_select(isSoft, effSoft, mass), vZero);

    v128_store_f32(batch.ax, ax);
    v128_store_f32(batch.ay, ay);
    v128_store_f32(batch.az, az);
    v128_store_f32(batch.effectiveMass, effMass);
    v128_store_f32(batch.gamma, gamma);
    v128_store_f32(batch.bias, bias);

    for (int k = 0; k < 4; ++k) {
        SpringJoint* sp = batch.ptrs[k];
        if (!sp || !batch.sA[k] || !batch.sB[k]) continue;
        sp->rA = {batch.rAx[k], batch.rAy[k], batch.rAz[k]};
        sp->rB = {batch.rBx[k], batch.rBy[k], batch.rBz[k]};
        sp->axis = {batch.ax[k], batch.ay[k], batch.az[k]};
        sp->effectiveMass = batch.effectiveMass[k];
        sp->gamma = batch.gamma[k];
        sp->bias = batch.bias[k];
        sp->accumulatedImpulse = 0.0f;
    }
}

void SpringJoint::solveFastBatchSIMD(SpringSimdBatch& batch, bool writeBackImpulses) {
    alignas(16) float vAxA[4] = {}, vAyA[4] = {}, vAzA[4] = {};
    alignas(16) float wAxA[4] = {}, wAyA[4] = {}, wAzA[4] = {};
    alignas(16) float vBxA[4] = {}, vByA[4] = {}, vBzA[4] = {};
    alignas(16) float wBxA[4] = {}, wByA[4] = {}, wBzA[4] = {};

    for (int k = 0; k < 4; ++k) {
        if (batch.sA[k]) {
            vAxA[k] = batch.sA[k]->v.x; vAyA[k] = batch.sA[k]->v.y; vAzA[k] = batch.sA[k]->v.z;
            wAxA[k] = batch.sA[k]->w.x; wAyA[k] = batch.sA[k]->w.y; wAzA[k] = batch.sA[k]->w.z;
        }
        if (batch.sB[k]) {
            vBxA[k] = batch.sB[k]->v.x; vByA[k] = batch.sB[k]->v.y; vBzA[k] = batch.sB[k]->v.z;
            wBxA[k] = batch.sB[k]->w.x; wByA[k] = batch.sB[k]->w.y; wBzA[k] = batch.sB[k]->w.z;
        }
    }

    const V128 vZero = v128_splat_f32(0.0f);
    V128 rAx = v128_load_f32(batch.rAx), rAy = v128_load_f32(batch.rAy), rAz = v128_load_f32(batch.rAz);
    V128 rBx = v128_load_f32(batch.rBx), rBy = v128_load_f32(batch.rBy), rBz = v128_load_f32(batch.rBz);
    V128 ax = v128_load_f32(batch.ax), ay = v128_load_f32(batch.ay), az = v128_load_f32(batch.az);
    V128 imA = v128_load_f32(batch.imA), imB = v128_load_f32(batch.imB);
    V128 iAxx = v128_load_f32(batch.iAxx), iAyy = v128_load_f32(batch.iAyy), iAzz = v128_load_f32(batch.iAzz);
    V128 iAxy = v128_load_f32(batch.iAxy), iAxz = v128_load_f32(batch.iAxz), iAyz = v128_load_f32(batch.iAyz);
    V128 iBxx = v128_load_f32(batch.iBxx), iByy = v128_load_f32(batch.iByy), iBzz = v128_load_f32(batch.iBzz);
    V128 iBxy = v128_load_f32(batch.iBxy), iBxz = v128_load_f32(batch.iBxz), iByz = v128_load_f32(batch.iByz);
    V128 effMass = v128_load_f32(batch.effectiveMass);
    V128 gamma = v128_load_f32(batch.gamma);
    V128 bias = v128_load_f32(batch.bias);
    V128 accImp = v128_load_f32(batch.accumulatedImpulse);

    V128 vAx = v128_load_f32(vAxA), vAy = v128_load_f32(vAyA), vAz = v128_load_f32(vAzA);
    V128 wAx = v128_load_f32(wAxA), wAy = v128_load_f32(wAyA), wAz = v128_load_f32(wAzA);
    V128 vBx = v128_load_f32(vBxA), vBy = v128_load_f32(vByA), vBz = v128_load_f32(vBzA);
    V128 wBx = v128_load_f32(wBxA), wBy = v128_load_f32(wByA), wBz = v128_load_f32(wBzA);

    V128 relVx = v128_sub_f32(v128_add_f32(vBx, v128_cross3_x(wBx, wBy, wBz, rBx, rBy, rBz)),
                              v128_add_f32(vAx, v128_cross3_x(wAx, wAy, wAz, rAx, rAy, rAz)));
    V128 relVy = v128_sub_f32(v128_add_f32(vBy, v128_cross3_y(wBx, wBy, wBz, rBx, rBy, rBz)),
                              v128_add_f32(vAy, v128_cross3_y(wAx, wAy, wAz, rAx, rAy, rAz)));
    V128 relVz = v128_sub_f32(v128_add_f32(vBz, v128_cross3_z(wBx, wBy, wBz, rBx, rBy, rBz)),
                              v128_add_f32(vAz, v128_cross3_z(wAx, wAy, wAz, rAx, rAy, rAz)));
    V128 Cdot = v128_dot3_f32(relVx, relVy, relVz, ax, ay, az);

    V128 active = v128_gt_f32(effMass, vZero);
    V128 rhs = v128_add_f32(Cdot, v128_add_f32(bias, v128_mul_f32(gamma, accImp)));
    V128 dLambda = v128_select(active, v128_mul_f32(v128_neg_f32(effMass), rhs), vZero);
    V128 newAcc = v128_add_f32(accImp, dLambda);

    V128 Px = v128_mul_f32(ax, dLambda);
    V128 Py = v128_mul_f32(ay, dLambda);
    V128 Pz = v128_mul_f32(az, dLambda);

    vAx = v128_sub_f32(vAx, v128_mul_f32(Px, imA));
    vAy = v128_sub_f32(vAy, v128_mul_f32(Py, imA));
    vAz = v128_sub_f32(vAz, v128_mul_f32(Pz, imA));
    V128 dwAx, dwAy, dwAz;
    simdSymMat3Mul(iAxx, iAyy, iAzz, iAxy, iAxz, iAyz,
                   v128_cross3_x(rAx, rAy, rAz, Px, Py, Pz),
                   v128_cross3_y(rAx, rAy, rAz, Px, Py, Pz),
                   v128_cross3_z(rAx, rAy, rAz, Px, Py, Pz),
                   dwAx, dwAy, dwAz);
    wAx = v128_sub_f32(wAx, dwAx);
    wAy = v128_sub_f32(wAy, dwAy);
    wAz = v128_sub_f32(wAz, dwAz);

    vBx = v128_add_f32(vBx, v128_mul_f32(Px, imB));
    vBy = v128_add_f32(vBy, v128_mul_f32(Py, imB));
    vBz = v128_add_f32(vBz, v128_mul_f32(Pz, imB));
    V128 dwBx, dwBy, dwBz;
    simdSymMat3Mul(iBxx, iByy, iBzz, iBxy, iBxz, iByz,
                   v128_cross3_x(rBx, rBy, rBz, Px, Py, Pz),
                   v128_cross3_y(rBx, rBy, rBz, Px, Py, Pz),
                   v128_cross3_z(rBx, rBy, rBz, Px, Py, Pz),
                   dwBx, dwBy, dwBz);
    wBx = v128_add_f32(wBx, dwBx);
    wBy = v128_add_f32(wBy, dwBy);
    wBz = v128_add_f32(wBz, dwBz);

    v128_store_f32(batch.accumulatedImpulse, newAcc);

    alignas(16) float outVAx[4], outVAy[4], outVAz[4], outWAx[4], outWAy[4], outWAz[4];
    alignas(16) float outVBx[4], outVBy[4], outVBz[4], outWBx[4], outWBy[4], outWBz[4];
    v128_store_f32(outVAx, vAx); v128_store_f32(outVAy, vAy); v128_store_f32(outVAz, vAz);
    v128_store_f32(outWAx, wAx); v128_store_f32(outWAy, wAy); v128_store_f32(outWAz, wAz);
    v128_store_f32(outVBx, vBx); v128_store_f32(outVBy, vBy); v128_store_f32(outVBz, vBz);
    v128_store_f32(outWBx, wBx); v128_store_f32(outWBy, wBy); v128_store_f32(outWBz, wBz);

    for (int k = 0; k < 4; ++k) {
        if (batch.sA[k] && batch.sA[k]->im > 0.0f) {
            batch.sA[k]->v = {outVAx[k], outVAy[k], outVAz[k]};
            batch.sA[k]->w = {outWAx[k], outWAy[k], outWAz[k]};
        }
        if (batch.sB[k] && batch.sB[k]->im > 0.0f) {
            batch.sB[k]->v = {outVBx[k], outVBy[k], outVBz[k]};
            batch.sB[k]->w = {outWBx[k], outWBy[k], outWBz[k]};
        }
        if (writeBackImpulses && batch.ptrs[k] && batch.effectiveMass[k] > 0.0f) {
            batch.ptrs[k]->accumulatedImpulse = batch.accumulatedImpulse[k];
        }
    }
}

void SpringJoint::preSolveSIMD(SpringJoint** ptrs, float dt) {
    SpringSimdBatch batch;
    batch.count = 4;
    for (int k = 0; k < 4; ++k) batch.ptrs[k] = ptrs ? ptrs[k] : nullptr;
    preSolveBatchSIMD(batch, dt);
}

void SpringJoint::solveFastSIMD(SpringJoint** ptrs) {
    if (!ptrs) return;
    SpringSimdBatch batch;
    batch.count = 4;
    for (int k = 0; k < 4; ++k) {
        SpringJoint* sp = ptrs[k];
        batch.ptrs[k] = sp;
        if (!sp || !sp->context.a || !sp->context.b || sp->effectiveMass <= 0.0f) continue;
        SolverData* sA = static_cast<SolverData*>(sp->context.a);
        SolverData* sB = static_cast<SolverData*>(sp->context.b);
        batch.sA[k] = sA;
        batch.sB[k] = sB;
        batch.rAx[k] = sp->rA.x; batch.rAy[k] = sp->rA.y; batch.rAz[k] = sp->rA.z;
        batch.rBx[k] = sp->rB.x; batch.rBy[k] = sp->rB.y; batch.rBz[k] = sp->rB.z;
        batch.ax[k] = sp->axis.x; batch.ay[k] = sp->axis.y; batch.az[k] = sp->axis.z;
        batch.imA[k] = sA->im;
        batch.imB[k] = sB->im;
        batch.iAxx[k] = sA->invI.xx; batch.iAyy[k] = sA->invI.yy; batch.iAzz[k] = sA->invI.zz;
        batch.iAxy[k] = sA->invI.xy; batch.iAxz[k] = sA->invI.xz; batch.iAyz[k] = sA->invI.yz;
        batch.iBxx[k] = sB->invI.xx; batch.iByy[k] = sB->invI.yy; batch.iBzz[k] = sB->invI.zz;
        batch.iBxy[k] = sB->invI.xy; batch.iBxz[k] = sB->invI.xz; batch.iByz[k] = sB->invI.yz;
        batch.effectiveMass[k] = sp->effectiveMass;
        batch.gamma[k] = sp->gamma;
        batch.bias[k] = sp->bias;
        batch.accumulatedImpulse[k] = sp->accumulatedImpulse;
    }
    solveFastBatchSIMD(batch, true);
}

// ==================== SliderJoint ====================

SliderJoint::SliderJoint(int id, Body* a, Body* b, Vec3 anchorA, Vec3 anchorB, Vec3 axisA)
    : Joint(id, a, b), localAnchorA(anchorA), localAnchorB(anchorB), localAxisA(axisA.normalized()) {
    if (localAxisA.magnitudeSquared() < 1e-6f) localAxisA = {1, 0, 0};
    if (bodyA && bodyB) {
        refRelQuat = (bodyA->getOrientation().conjugate() * bodyB->getOrientation()).normalized();
    }
}

float SliderJoint::getJointTranslation() const {
    if (!bodyA || !bodyB) return 0.0f;
    Vec3 pA = bodyA->localToWorld(localAnchorA);
    Vec3 pB = bodyB->localToWorld(localAnchorB);
    Vec3 ax = bodyA->getOrientation().rotate(localAxisA).normalized();
    return (pB - pA).dot(ax);
}

void SliderJoint::preSolve(float dt) {
    currentDt = dt;
    if (!bodyA || !bodyB) return;
    SolverData* sA = static_cast<SolverData*>(context.a);
    SolverData* sB = static_cast<SolverData*>(context.b);
    if (!sA || !sB) return;

    rA = bodyA->getOrientation().rotate(localAnchorA);
    rB = bodyB->getOrientation().rotate(localAnchorB);
    worldAxis = bodyA->getOrientation().rotate(localAxisA).normalized();
    buildOrthonormalBasis(worldAxis, perp1, perp2);

    linMass1 = linEffMass(perp1, sA->im, sA->invI, rA, sB->im, sB->invI, rB);
    linMass2 = linEffMass(perp2, sA->im, sA->invI, rA, sB->im, sB->invI, rB);
    axisMass = linEffMass(worldAxis, sA->im, sA->invI, rA, sB->im, sB->invI, rB);
    if (enableMotor && drive.servo)
        motorSpeed = drive.command(getJointTranslation(), dt, axisMass, maxMotorForce);
    computeAngularSumK(sA->invI, sB->invI, angMassInv);

    limitState = 0;
    if (enableLimit) {
        float tr = getJointTranslation();
        if (tr <= lowerTranslation) limitState = -1;
        else if (tr >= upperTranslation) limitState = 1;
        else limitImpulse = 0.0f;
    } else {
        limitImpulse = 0.0f;
    }
    if (!enableMotor) motorImpulse = 0.0f;

    // Warm start
    Vec3 warmLin = perp1 * linImpulse1 + perp2 * linImpulse2 + worldAxis * (motorImpulse + limitImpulse);
    applyLinearImpulsePair(sA, sB, rA, rB, warmLin);
    applyAngularImpulsePair(sA, sB, angImpulse);
}

void SliderJoint::solve() { solveFast(); }

void SliderJoint::solveFast() {
    SolverData* sA = static_cast<SolverData*>(context.a);
    SolverData* sB = static_cast<SolverData*>(context.b);
    if (!sA || !sB) return;

    // 1. Motor along slider axis
    if (enableMotor && axisMass > 0.0f) {
        Vec3 relV = (sB->v + sB->w.cross(rB)) - (sA->v + sA->w.cross(rA));
        float Cdot = relV.dot(worldAxis) - motorSpeed;
        float dL = -axisMass * Cdot;
        float old = motorImpulse;
        float maxImp = maxMotorForce * currentDt;
        motorImpulse = std::clamp(old + dL, -maxImp, maxImp);
        dL = motorImpulse - old;
        applyLinearImpulsePair(sA, sB, rA, rB, worldAxis * dL);
    }

    // 2. Limit along slider axis
    if (enableLimit && limitState != 0 && axisMass > 0.0f) {
        Vec3 relV = (sB->v + sB->w.cross(rB)) - (sA->v + sA->w.cross(rA));
        float Cdot = relV.dot(worldAxis);
        float dL = -axisMass * Cdot;
        float old = limitImpulse;
        if (limitState < 0) limitImpulse = std::max(0.0f, old + dL);
        else limitImpulse = std::min(0.0f, old + dL);
        dL = limitImpulse - old;
        applyLinearImpulsePair(sA, sB, rA, rB, worldAxis * dL);
    }

    // 3. 2-DOF perpendicular linear lock
    if (linMass1 > 0.0f) {
        Vec3 relV = (sB->v + sB->w.cross(rB)) - (sA->v + sA->w.cross(rA));
        float d1 = -linMass1 * relV.dot(perp1);
        linImpulse1 += d1;
        applyLinearImpulsePair(sA, sB, rA, rB, perp1 * d1);
    }
    if (linMass2 > 0.0f) {
        Vec3 relV = (sB->v + sB->w.cross(rB)) - (sA->v + sA->w.cross(rA));
        float d2 = -linMass2 * relV.dot(perp2);
        linImpulse2 += d2;
        applyLinearImpulsePair(sA, sB, rA, rB, perp2 * d2);
    }

    // 4. 3-DOF relative angular lock
    Vec3 dw = sB->w - sA->w;
    Vec3 dTau = mulMat3(angMassInv, -dw);
    angImpulse += dTau;
    applyAngularImpulsePair(sA, sB, dTau);
}

void SliderJoint::solvePosition() {
    if (!bodyA || !bodyB) return;
    float imA = bodyA->getInverseMass(), imB = bodyB->getInverseMass();
    if (imA + imB <= 0.0f) return;

    Vec3 posA = bodyA->getPosition(), posB = bodyB->getPosition();
    Quat qA = bodyA->getOrientation(), qB = bodyB->getOrientation();
    SymMat3 invIA = bodyA->getWorldInverseInertia(), invIB = bodyB->getWorldInverseInertia();

    Vec3 curRA = qA.rotate(localAnchorA);
    Vec3 curRB = qB.rotate(localAnchorB);
    Vec3 ax = qA.rotate(localAxisA).normalized();
    Vec3 u, v;
    buildOrthonormalBasis(ax, u, v);

    Vec3 d = (posB + curRB) - (posA + curRA);
    float c1 = d.dot(u);
    float c2 = d.dot(v);
    float m1 = linEffMass(u, imA, invIA, curRA, imB, invIB, curRB);
    float m2 = linEffMass(v, imA, invIA, curRA, imB, invIB, curRB);
    Vec3 P = u * (-c1 * BAUMGARTE_FACTOR * m1) + v * (-c2 * BAUMGARTE_FACTOR * m2);

    if (enableLimit) {
        float tr = d.dot(ax);
        float cLim = 0.0f;
        if (tr < lowerTranslation) cLim = tr - lowerTranslation;
        else if (tr > upperTranslation) cLim = tr - upperTranslation;
        if (std::fabs(cLim) > 1e-4f) {
            float mAx = linEffMass(ax, imA, invIA, curRA, imB, invIB, curRB);
            P += ax * (-cLim * BAUMGARTE_FACTOR * mAx);
        }
    }

    if (imA > 0.0f) {
        bodyA->setPositionInternal(posA - P * imA);
        qA = qA.integrate(-(invIA * curRA.cross(P)), 1.0f);
    }
    if (imB > 0.0f) {
        bodyB->setPositionInternal(posB + P * imB);
        qB = qB.integrate(invIB * curRB.cross(P), 1.0f);
    }

    // Angular lock correction
    Quat targetQ = (qA * refRelQuat).normalized();
    Quat qErr = (qB * targetQ.conjugate()).normalized();
    if (qErr.w < 0.0f) { qErr.x = -qErr.x; qErr.y = -qErr.y; qErr.z = -qErr.z; qErr.w = -qErr.w; }
    Vec3 angErr{2.0f * qErr.x, 2.0f * qErr.y, 2.0f * qErr.z};
    if (angErr.magnitudeSquared() > 1e-8f) {
        float angInv[9];
        computeAngularSumK(invIA, invIB, angInv);
        Vec3 tau = mulMat3(angInv, -angErr * BAUMGARTE_FACTOR);
        if (imA > 0.0f) qA = qA.integrate(-(invIA * tau), 1.0f);
        if (imB > 0.0f) qB = qB.integrate(invIB * tau, 1.0f);
    }
    if (imA > 0.0f) bodyA->setOrientationInternal(qA);
    if (imB > 0.0f) bodyB->setOrientationInternal(qB);
}

// ==================== GearJoint ====================

GearJoint::GearJoint(int id, Joint* j1, Joint* j2, float ratio)
    : Joint(id, j1 ? j1->bodyA : nullptr, j1 ? j1->bodyB : nullptr),
      joint1(j1), joint2(j2), ratio(ratio),
      bodyC(j2 ? j2->bodyA : nullptr), bodyD(j2 ? j2->bodyB : nullptr) {
    float q1 = 0.0f, q2 = 0.0f;
    if (j1 && j1->getType() == JointType::HINGE) q1 = static_cast<HingeJoint*>(j1)->getJointAngle();
    else if (j1 && j1->getType() == JointType::SLIDER) q1 = static_cast<SliderJoint*>(j1)->getJointTranslation();
    if (j2 && j2->getType() == JointType::HINGE) q2 = static_cast<HingeJoint*>(j2)->getJointAngle();
    else if (j2 && j2->getType() == JointType::SLIDER) q2 = static_cast<SliderJoint*>(j2)->getJointTranslation();
    constant = q1 + ratio * q2;
}

void GearJoint::preSolve(float dt) {
    (void)dt;
    if (!joint1 || !joint2) return;
    SolverData* sA = static_cast<SolverData*>(context.a);
    SolverData* sB = static_cast<SolverData*>(context.b);
    SolverData* sC = static_cast<SolverData*>(context.c);
    SolverData* sD = static_cast<SolverData*>(context.d);
    if (!sA || !sB || !sC || !sD) return;

    j1LinA = j1AngA = j1LinB = j1AngB = {};
    j2LinC = j2AngC = j2LinD = j2AngD = {};

    if (joint1->getType() == JointType::HINGE) {
        auto* h = static_cast<HingeJoint*>(joint1);
        Vec3 ax = bodyA->getOrientation().rotate(h->localAxisA).normalized();
        j1AngA = -ax; j1AngB = ax;
    } else if (joint1->getType() == JointType::SLIDER) {
        auto* sl = static_cast<SliderJoint*>(joint1);
        Vec3 ax = bodyA->getOrientation().rotate(sl->localAxisA).normalized();
        Vec3 rA = bodyA->getOrientation().rotate(sl->localAnchorA);
        Vec3 rB = bodyB->getOrientation().rotate(sl->localAnchorB);
        j1LinA = -ax; j1LinB = ax;
        j1AngA = -rA.cross(ax); j1AngB = rB.cross(ax);
    }

    if (joint2->getType() == JointType::HINGE) {
        auto* h = static_cast<HingeJoint*>(joint2);
        Vec3 ax = bodyC->getOrientation().rotate(h->localAxisA).normalized();
        j2AngC = -ax * ratio; j2AngD = ax * ratio;
    } else if (joint2->getType() == JointType::SLIDER) {
        auto* sl = static_cast<SliderJoint*>(joint2);
        Vec3 ax = bodyC->getOrientation().rotate(sl->localAxisA).normalized();
        Vec3 rC = bodyC->getOrientation().rotate(sl->localAnchorA);
        Vec3 rD = bodyD->getOrientation().rotate(sl->localAnchorB);
        j2LinC = -ax * ratio; j2LinD = ax * ratio;
        j2AngC = -rC.cross(ax) * ratio; j2AngD = rD.cross(ax) * ratio;
    }

    // Sum Jacobians for any aliased dynamic bodies so effective mass J M^-1 J^T is exact
    Body* bodies[4] = {bodyA, bodyB, bodyC, bodyD};
    SolverData* sd[4] = {sA, sB, sC, sD};
    Vec3 jLin[4] = {j1LinA, j1LinB, j2LinC, j2LinD};
    Vec3 jAng[4] = {j1AngA, j1AngB, j2AngC, j2AngD};
    float k = 0.0f;
    for (int i = 0; i < 4; ++i) {
        if (!sd[i] || sd[i]->im <= 0.0f) continue;
        bool handled = false;
        for (int p = 0; p < i; ++p) {
            if (bodies[p] == bodies[i]) { handled = true; break; }
        }
        if (handled) continue;
        Vec3 sumLin = jLin[i], sumAng = jAng[i];
        for (int q = i + 1; q < 4; ++q) {
            if (bodies[q] == bodies[i]) {
                sumLin += jLin[q];
                sumAng += jAng[q];
            }
        }
        k += sd[i]->im * sumLin.magnitudeSquared() + sumAng.dot(sd[i]->invI * sumAng);
    }
    effectiveMass = (k > 1e-8f) ? (1.0f / k) : 0.0f;

    // Warm start
    if (sA->im > 0.0f) { sA->v += j1LinA * (sA->im * accumulatedImpulse); sA->w += (sA->invI * j1AngA) * accumulatedImpulse; }
    if (sB->im > 0.0f) { sB->v += j1LinB * (sB->im * accumulatedImpulse); sB->w += (sB->invI * j1AngB) * accumulatedImpulse; }
    if (sC->im > 0.0f) { sC->v += j2LinC * (sC->im * accumulatedImpulse); sC->w += (sC->invI * j2AngC) * accumulatedImpulse; }
    if (sD->im > 0.0f) { sD->v += j2LinD * (sD->im * accumulatedImpulse); sD->w += (sD->invI * j2AngD) * accumulatedImpulse; }
}

void GearJoint::solve() { solveFast(); }

void GearJoint::solveFast() {
    if (effectiveMass <= 0.0f) return;
    SolverData* sA = static_cast<SolverData*>(context.a);
    SolverData* sB = static_cast<SolverData*>(context.b);
    SolverData* sC = static_cast<SolverData*>(context.c);
    SolverData* sD = static_cast<SolverData*>(context.d);
    if (!sA || !sB || !sC || !sD) return;

    float Cdot = j1LinA.dot(sA->v) + j1AngA.dot(sA->w) +
                 j1LinB.dot(sB->v) + j1AngB.dot(sB->w) +
                 j2LinC.dot(sC->v) + j2AngC.dot(sC->w) +
                 j2LinD.dot(sD->v) + j2AngD.dot(sD->w);
    float dL = -effectiveMass * Cdot;
    accumulatedImpulse += dL;

    if (sA->im > 0.0f) { sA->v += j1LinA * (sA->im * dL); sA->w += (sA->invI * j1AngA) * dL; }
    if (sB->im > 0.0f) { sB->v += j1LinB * (sB->im * dL); sB->w += (sB->invI * j1AngB) * dL; }
    if (sC->im > 0.0f) { sC->v += j2LinC * (sC->im * dL); sC->w += (sC->invI * j2AngC) * dL; }
    if (sD->im > 0.0f) { sD->v += j2LinD * (sD->im * dL); sD->w += (sD->invI * j2AngD) * dL; }
}

void GearJoint::solvePosition() {
    if (!joint1 || !joint2 || effectiveMass <= 0.0f) return;
    float q1 = 0.0f, q2 = 0.0f;
    if (joint1->getType() == JointType::HINGE) q1 = static_cast<HingeJoint*>(joint1)->getJointAngle();
    else if (joint1->getType() == JointType::SLIDER) q1 = static_cast<SliderJoint*>(joint1)->getJointTranslation();
    if (joint2->getType() == JointType::HINGE) q2 = static_cast<HingeJoint*>(joint2)->getJointAngle();
    else if (joint2->getType() == JointType::SLIDER) q2 = static_cast<SliderJoint*>(joint2)->getJointTranslation();

    float C = (q1 + ratio * q2) - constant;
    if (std::fabs(C) <= 1e-4f) return;

    float dL = -C * BAUMGARTE_FACTOR * effectiveMass;
    auto applyPos = [&](Body* b, const Vec3& jLin, const Vec3& jAng) {
        if (!b || b->getInverseMass() <= 0.0f) return;
        if (jLin.magnitudeSquared() > 0.0f) b->setPositionInternal(b->getPosition() + jLin * (b->getInverseMass() * dL));
        if (jAng.magnitudeSquared() > 0.0f) {
            b->setOrientationInternal(b->getOrientation().integrate((b->getWorldInverseInertia() * jAng) * dL, 1.0f));
        }
    };
    applyPos(bodyA, j1LinA, j1AngA);
    applyPos(bodyB, j1LinB, j1AngB);
    applyPos(bodyC, j2LinC, j2AngC);
    applyPos(bodyD, j2LinD, j2AngD);
}
