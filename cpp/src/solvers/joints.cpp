#include "joint.h"
#include "body.h"
#include "solver-data.h"
#include "constants.h"
#include <algorithm>
#include <cmath>

namespace {

constexpr float TWO_PI = 6.28318530718f;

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

HingeJoint::HingeJoint(int id, Body* a, Body* b, Vec3 anchorA, Vec3 anchorB, Vec3 axisA, Vec3 axisB)
    : Joint(id, a, b), localAnchorA(anchorA), localAnchorB(anchorB),
      localAxisA(axisA.normalized()), localAxisB(axisB.normalized()) {
    if (localAxisA.magnitudeSquared() < 1e-6f) localAxisA = {0, 1, 0};
    if (localAxisB.magnitudeSquared() < 1e-6f) localAxisB = {0, 1, 0};
    if (bodyA && bodyB) {
        refRelQuat = (bodyA->getOrientation().conjugate() * bodyB->getOrientation()).normalized();
    }
}

float HingeJoint::getJointAngle() const {
    if (!bodyA || !bodyB) return 0.0f;
    Quat qRel = (bodyA->getOrientation().conjugate() * bodyB->getOrientation()).normalized();
    Quat qErr = (refRelQuat.conjugate() * qRel).normalized();
    if (qErr.w < 0.0f) { qErr.x = -qErr.x; qErr.y = -qErr.y; qErr.z = -qErr.z; qErr.w = -qErr.w; }
    Vec3 qv{qErr.x, qErr.y, qErr.z};
    float sinHalf = qv.dot(localAxisA);
    return 2.0f * std::atan2(sinHalf, qErr.w);
}

void HingeJoint::preSolve(float dt) {
    currentDt = dt;
    if (!bodyA || !bodyB) return;
    SolverData* sA = static_cast<SolverData*>(context.a);
    SolverData* sB = static_cast<SolverData*>(context.b);
    if (!sA || !sB) return;

    Quat qA = bodyA->getOrientation();
    Quat qB = bodyB->getOrientation();
    rA = qA.rotate(localAnchorA);
    rB = qB.rotate(localAnchorB);
    worldAxisA = qA.rotate(localAxisA).normalized();
    worldAxisB = qB.rotate(localAxisB).normalized();
    buildOrthonormalBasis(worldAxisA, perp1, perp2);

    computePointToPointK(sA->im, sA->invI, rA, sB->im, sB->invI, rB, kLinearInv);
    angMass1 = angEffMass(perp1, sA->invI, sB->invI);
    angMass2 = angEffMass(perp2, sA->invI, sB->invI);
    axisAngMass = angEffMass(worldAxisA, sA->invI, sB->invI);

    limitState = 0;
    if (enableLimit) {
        float angle = getJointAngle();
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

    // 3. 2-DOF angular axis alignment (perp1, perp2)
    Vec3 dw = sB->w - sA->w;
    if (angMass1 > 0.0f) {
        float d1 = -angMass1 * dw.dot(perp1);
        angImpulse1 += d1;
        applyAngularImpulsePair(sA, sB, perp1 * d1);
    }
    dw = sB->w - sA->w;
    if (angMass2 > 0.0f) {
        float d2 = -angMass2 * dw.dot(perp2);
        angImpulse2 += d2;
        applyAngularImpulsePair(sA, sB, perp2 * d2);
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

    // Axis alignment correction
    Vec3 aA = qA.rotate(localAxisA).normalized();
    Vec3 aB = qB.rotate(localAxisB).normalized();
    Vec3 axisErr = aA.cross(aB);
    float errMag = axisErr.magnitude();
    if (errMag > 1e-4f) {
        Vec3 dir = axisErr * (1.0f / errMag);
        float m = angEffMass(dir, invIA, invIB);
        Vec3 imp = dir * (-errMag * BAUMGARTE_FACTOR * m);
        if (imA > 0.0f) qA = qA.integrate(-(invIA * imp), 1.0f);
        if (imB > 0.0f) qB = qB.integrate(invIB * imp, 1.0f);
        if (imA > 0.0f) bodyA->setOrientationInternal(qA);
        if (imB > 0.0f) bodyB->setOrientationInternal(qB);
    }

    // Limit angle position correction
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
        j1LinA = -ax; j1LinB = ax;
    }

    if (joint2->getType() == JointType::HINGE) {
        auto* h = static_cast<HingeJoint*>(joint2);
        Vec3 ax = bodyC->getOrientation().rotate(h->localAxisA).normalized();
        j2AngC = -ax * ratio; j2AngD = ax * ratio;
    } else if (joint2->getType() == JointType::SLIDER) {
        auto* sl = static_cast<SliderJoint*>(joint2);
        Vec3 ax = bodyC->getOrientation().rotate(sl->localAxisA).normalized();
        j2LinC = -ax * ratio; j2LinD = ax * ratio;
    }

    float k = 0.0f;
    k += sA->im * j1LinA.magnitudeSquared() + j1AngA.dot(sA->invI * j1AngA);
    k += sB->im * j1LinB.magnitudeSquared() + j1AngB.dot(sB->invI * j1AngB);
    k += sC->im * j2LinC.magnitudeSquared() + j2AngC.dot(sC->invI * j2AngC);
    k += sD->im * j2LinD.magnitudeSquared() + j2AngD.dot(sD->invI * j2AngD);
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
