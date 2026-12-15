#include "contact-constraint.h"
#include "body.h"
#include "world.h"
#include "solver-data.h"
#include "constants.h"
#include "simd-math.h"
#include <algorithm>
#include <cmath>

namespace {

inline float angularEffectiveMass(const Vec3& r, const Vec3& axis, const SymMat3& invI) {
    Vec3 rn = r.cross(axis);
    Vec3 invIrn = invI * rn;
    return rn.dot(invIrn);
}

// A speculative point can only rebound if the gap closes within this step.
inline bool impactThisStep(float depth, float vn, float relativeVn, float dt) {
    return relativeVn < -RESTITUTION_THRESHOLD && (depth >= 0.0f || vn * dt <= depth);
}

inline float krbRestingPositionScale(float relativeVn, float forceVn, float expectedDisplacement, float dt) {
    if (expectedDisplacement <= 1e-8f || dt <= 0.0f) return 1.0f;
    const float accVn = forceVn / dt;
    const float vImpactSq = relativeVn * relativeVn;
    if (vImpactSq <= 1e-8f || accVn >= 0.0f) return 0.0f;
    const float dhAfford = vImpactSq / (-2.0f * accVn);
    return std::min(1.0f, dhAfford / expectedDisplacement);
}

inline float supportedWakeWindow(const ContactConstraint& c) {
    if (!c.a) return 0.0f;
    return 25.0f * c.a->world.getTimeStep() + 1e-12f;
}

inline bool contactRecentlyAwakened(const ContactConstraint& c) {
    if (!c.a || !c.b) return false;
    return std::min(c.a->timeSinceWake, c.b->timeSinceWake) < supportedWakeWindow(c);
}

inline bool suppressBounceOnSupportedWake(const ContactConstraint& c) {
    if (!c.a || !c.b) return false;
    if (!c.a->sleptOnSupport && !c.b->sleptOnSupport) return false;
    const float window = supportedWakeWindow(c);
    auto wakingOrFixed = [window](const Body* b) {
        return b->type == ObjectType::FIXED_OBJECT || b->timeSinceWake < window;
    };
    return wakingOrFixed(c.a) && wakingOrFixed(c.b);
}

} // namespace

void ContactConstraint::buildTangentBasis() {
    // Erin Catto's orthonormal basis construction from unit normal
    if (std::fabs(normal.x) >= 0.57735f) {
        tangent1 = Vec3(normal.y, -normal.x, 0.0f).normalized();
    } else {
        tangent1 = Vec3(0.0f, normal.z, -normal.y).normalized();
    }
    tangent2 = normal.cross(tangent1);
}

void ContactConstraint::preSolve(float dt, bool enableRestitution, bool enablePenetration, bool enableFriction, bool enableKrb) {
    (void)enablePenetration;
    if (!a || !b || pointCount <= 0) return;

    buildTangentBasis();

    SolverData* sA = static_cast<SolverData*>(context.a);
    SolverData* sB = static_cast<SolverData*>(context.b);
    const Vec3 posA = a->getPosition();
    const Vec3 posB = b->getPosition();
    const float imA = sA ? sA->im : a->getInverseMass();
    const float imB = sB ? sB->im : b->getInverseMass();
    const SymMat3 invIA = sA ? sA->invI : a->getWorldInverseInertia();
    const SymMat3 invIB = sB ? sB->invI : b->getWorldInverseInertia();
    // Body velocities are the pre-solve snapshot. SolverData already includes
    // warm starts from earlier constraints, which must never drive restitution.
    const Vec3 vA = a->getVelocity();
    const Vec3 vB = b->getVelocity();
    const Vec3 wA = a->getAngularVelocity();
    const Vec3 wB = b->getAngularVelocity();

    const Vec3 forceDiff = b->getForceVelocity() - a->getForceVelocity();
    Vec3 forceWA{0.0f, 0.0f, 0.0f};
    if (imA > 0.0f) {
        const auto& fd = a->world.liveBodyFloatData;
        const Vec3 tauA{
            fd[GET_BODY_FDATA_INDEX(a->worldIndex, BODY_FDATA_TX)],
            fd[GET_BODY_FDATA_INDEX(a->worldIndex, BODY_FDATA_TY)],
            fd[GET_BODY_FDATA_INDEX(a->worldIndex, BODY_FDATA_TZ)]
        };
        forceWA = (invIA * tauA) * dt;
    }
    Vec3 forceWB{0.0f, 0.0f, 0.0f};
    if (imB > 0.0f) {
        const auto& fd = b->world.liveBodyFloatData;
        const Vec3 tauB{
            fd[GET_BODY_FDATA_INDEX(b->worldIndex, BODY_FDATA_TX)],
            fd[GET_BODY_FDATA_INDEX(b->worldIndex, BODY_FDATA_TY)],
            fd[GET_BODY_FDATA_INDEX(b->worldIndex, BODY_FDATA_TZ)]
        };
        forceWB = (invIB * tauB) * dt;
    }

#ifdef GEARBOX_DISABLE_KRB
    const bool useKrb = false;
#else
    const bool useKrb = enableKrb;
#endif

    const int posIters = a->world.positionIterations;
    const float cumulativeCorrectionFactor =
        (posIters > 0) ? (1.0f - std::pow(1.0f - BAUMGARTE_FACTOR, static_cast<float>(posIters))) : 0.0f;

    const bool suppressWakeBounce = suppressBounceOnSupportedWake(*this);
    const bool recentlyAwakened = contactRecentlyAwakened(*this);

    for (int i = 0; i < pointCount; ++i) {
        ContactPoint& cp = points[i];
        cp.rA = cp.point - posA;
        cp.rB = cp.point - posB;

        const float kNormal = imA + imB +
            angularEffectiveMass(cp.rA, normal, invIA) +
            angularEffectiveMass(cp.rB, normal, invIB);
        cp.normalMass = (kNormal > 1e-6f) ? (1.0f / kNormal) : 0.0f;

        const float kT1 = imA + imB +
            angularEffectiveMass(cp.rA, tangent1, invIA) +
            angularEffectiveMass(cp.rB, tangent1, invIB);
        cp.tangentMass1 = (kT1 > 1e-6f) ? (1.0f / kT1) : 0.0f;

        const float kT2 = imA + imB +
            angularEffectiveMass(cp.rA, tangent2, invIA) +
            angularEffectiveMass(cp.rB, tangent2, invIB);
        cp.tangentMass2 = (kT2 > 1e-6f) ? (1.0f / kT2) : 0.0f;

        const Vec3 velA = vA + wA.cross(cp.rA);
        const Vec3 velB = vB + wB.cross(cp.rB);
        const float vn = (velB - velA).dot(normal);
        const float forceVn = (forceDiff + forceWB.cross(cp.rB) - forceWA.cross(cp.rA)).dot(normal);

        cp.krbPositionScale = 1.0f;
        bool shouldBounce = false;

        if (useKrb) {
            const float relativeVn = vn - forceVn;
            const float vBounce = -restitution * relativeVn;
            shouldBounce = enableRestitution && restitution > 0.0f &&
                impactThisStep(cp.depth, vn, relativeVn, dt);
            if (suppressWakeBounce) shouldBounce = false;

            if (shouldBounce) {
                float expectedDisplacement = 0.0f;
                if (cp.depth > 0.0f && enablePenetration) {
                    float depthAfterVel = std::max(0.0f, (cp.depth - PENETRATION_SLOP) - vBounce * dt);
                    expectedDisplacement = std::min(depthAfterVel, MAX_POSITION_CORRECTION) * cumulativeCorrectionFactor;
                }
                const float accVn = (dt > 0.0f) ? (forceVn / dt) : 0.0f;
                const float workTerm = 2.0f * accVn * expectedDisplacement;
                const float vSurfSq = relativeVn * relativeVn + workTerm;
                const float vFinal = restitution * std::sqrt(std::max(0.0f, vSurfSq));
                cp.bias = -vFinal;
            } else {
                if (cp.depth < 0.0f) {
                    cp.bias = suppressWakeBounce ? 0.0f : (-cp.depth / dt);
                } else {
                    cp.bias = 0.0f;
                    if (cp.depth > 0.0f && enablePenetration && recentlyAwakened) {
                        float expectedDisplacement =
                            std::min(std::max(0.0f, cp.depth - PENETRATION_SLOP), MAX_POSITION_CORRECTION) *
                            cumulativeCorrectionFactor;
                        cp.krbPositionScale = krbRestingPositionScale(relativeVn, forceVn, expectedDisplacement, dt);
                    }
                }
            }
            if (suppressWakeBounce && cp.depth > 0.0f) {
                cp.krbPositionScale = 0.0f;
            }
        } else {
            const float relativeVn = vn;
            shouldBounce = enableRestitution && restitution > 0.0f &&
                impactThisStep(cp.depth, vn, relativeVn, dt);

            const float scaleA = imA > 0.0f ? a->getGravityScale() : 0.0f;
            const float scaleB = imB > 0.0f ? b->getGravityScale() : 0.0f;
            const float closingGravityStep = (scaleA - scaleB) * a->world.getGravity().dot(normal) * dt;
            const float launchSpeed = restitution * std::max(0.0f, -relativeVn);
            if (launchSpeed > 0.0f && launchSpeed <= closingGravityStep) {
                shouldBounce = false;
            }
            if (suppressWakeBounce) shouldBounce = false;

            if (shouldBounce) {
                cp.bias = -launchSpeed;
            } else {
                cp.bias = (cp.depth < 0.0f) ? (suppressWakeBounce ? 0.0f : (-cp.depth / dt)) : 0.0f;
            }
        }

        // Disable friction on speculative (non-penetrating) contacts
        if (cp.depth < 0.0f) {
            cp.tangentImpulse1 = 0.0f;
            cp.tangentImpulse2 = 0.0f;
        }
        if (!enableFriction) {
            cp.tangentImpulse1 = 0.0f;
            cp.tangentImpulse2 = 0.0f;
        }

        // Apply warm-start impulse directly to SolverData
        if (sA && sB && cp.depth >= 0.0f && !shouldBounce) {
            Vec3 P = normal * cp.normalImpulse +
                     tangent1 * cp.tangentImpulse1 +
                     tangent2 * cp.tangentImpulse2;
            if (imA > 0.0f) {
                sA->v -= P * imA;
                sA->w -= invIA * cp.rA.cross(P);
            }
            if (imB > 0.0f) {
                sB->v += P * imB;
                sB->w += invIB * cp.rB.cross(P);
            }
        } else if (shouldBounce || cp.depth < 0.0f) {
            cp.normalImpulse = 0.0f;
            cp.tangentImpulse1 = 0.0f;
            cp.tangentImpulse2 = 0.0f;
        }
    }
}

void ContactConstraint::solve(bool enableNormal, bool enableFriction) {
    SolverData* sA = static_cast<SolverData*>(context.a);
    SolverData* sB = static_cast<SolverData*>(context.b);
    if (!sA || !sB) return;

    const float imA = sA->im;
    const float imB = sB->im;
    const SymMat3& invIA = sA->invI;
    const SymMat3& invIB = sB->invI;

    // Pass 1: Coupled 2-axis Coulomb friction cone across all manifold points.
    // Decoupling friction from normal prevents single-corner temporary tilt during a
    // sequential normal pass from inducing phantom lateral friction on symmetric stacks.
    if (enableFriction && staticFriction > 0.0f) {
        for (int i = 0; i < pointCount; ++i) {
            ContactPoint& cp = points[i];
            // A separating point must unwind any previously applied friction
            // when its normal impulse drops to zero.
            if (cp.depth < 0.0f) continue;

            Vec3 dv = (sB->v + sB->w.cross(cp.rB)) - (sA->v + sA->w.cross(cp.rA));
            float vt1 = dv.dot(tangent1);
            float vt2 = dv.dot(tangent2);

            float djt1 = -vt1 * cp.tangentMass1;
            float djt2 = -vt2 * cp.tangentMass2;

            float oldT1 = cp.tangentImpulse1;
            float oldT2 = cp.tangentImpulse2;
            float newT1 = oldT1 + djt1;
            float newT2 = oldT2 + djt2;

            float maxStatic = staticFriction * cp.normalImpulse;
            float magSq = newT1 * newT1 + newT2 * newT2;
            if (magSq > maxStatic * maxStatic) {
                float maxKinetic = kineticFriction * cp.normalImpulse;
                float invMag = 1.0f / std::sqrt(magSq);
                newT1 *= maxKinetic * invMag;
                newT2 *= maxKinetic * invMag;
            }

            cp.tangentImpulse1 = newT1;
            cp.tangentImpulse2 = newT2;
            float applyT1 = newT1 - oldT1;
            float applyT2 = newT2 - oldT2;

            if (applyT1 != 0.0f || applyT2 != 0.0f) {
                Vec3 Pt = tangent1 * applyT1 + tangent2 * applyT2;
                if (imA > 0.0f) {
                    sA->v -= Pt * imA;
                    sA->w -= invIA * cp.rA.cross(Pt);
                }
                if (imB > 0.0f) {
                    sB->v += Pt * imB;
                    sB->w += invIB * cp.rB.cross(Pt);
                }
            }
        }
    }

    // Pass 2: Normal impulses across all manifold points (satisfies non-penetration last)
    if (enableNormal) {
        for (int i = 0; i < pointCount; ++i) {
            ContactPoint& cp = points[i];
            Vec3 dv = (sB->v + sB->w.cross(cp.rB)) - (sA->v + sA->w.cross(cp.rA));
            float vn = dv.dot(normal);
            float dLambda = -(vn + cp.bias) * cp.normalMass;
            float oldImpulse = cp.normalImpulse;
            cp.normalImpulse = std::max(0.0f, oldImpulse + dLambda);
            dLambda = cp.normalImpulse - oldImpulse;

            if (dLambda != 0.0f) {
                Vec3 Pn = normal * dLambda;
                if (imA > 0.0f) {
                    sA->v -= Pn * imA;
                    sA->w -= invIA * cp.rA.cross(Pn);
                }
                if (imB > 0.0f) {
                    sB->v += Pn * imB;
                    sB->w += invIB * cp.rB.cross(Pn);
                }
            }
        }
    }
}

void ContactConstraint::solveFast() {
    bool useFriction = a ? a->world.hasFriction : true;
    solve(true, useFriction);
}

void ContactConstraint::solvePosition(bool reverse) {
    if (!a || !b || pointCount <= 0) return;
    const float imA = a->getInverseMass();
    const float imB = b->getInverseMass();
    if (imA + imB <= 0.0f) return;

    Vec3 posA = a->getPosition();
    Vec3 posB = b->getPosition();
    Quat qA = a->getOrientation();
    Quat qB = b->getOrientation();
    SymMat3 invIA = a->getWorldInverseInertia();
    SymMat3 invIB = b->getWorldInverseInertia();

    bool movedA = false;
    bool movedB = false;

    for (int idx = 0; idx < pointCount; ++idx) {
        const int i = reverse ? (pointCount - 1 - idx) : idx;
        const ContactPoint& cp = points[i];
        if (cp.krbPositionScale <= 0.0f) continue;

        Vec3 rA = qA.rotate(cp.localAnchorA);
        Vec3 rB = qB.rotate(cp.localAnchorB);
        Vec3 pA = posA + rA;
        Vec3 pB = posB + rB;

        // Positive separation means penetrating (pA is past pB along normal A->B)
        float currentDepth = (pA - pB).dot(normal);
        float C = std::max(0.0f, currentDepth - PENETRATION_SLOP);
        if (C <= 0.0f) continue;

        float correction = std::min(C, MAX_POSITION_CORRECTION) * BAUMGARTE_FACTOR * cp.krbPositionScale;
        float k = imA + imB +
                  angularEffectiveMass(rA, normal, invIA) +
                  angularEffectiveMass(rB, normal, invIB);
        if (k <= 1e-6f) continue;

        float impulse = correction / k;
        Vec3 P = normal * impulse;

        if (imA > 0.0f) {
            posA -= P * imA;
            Vec3 dThetaA = -(invIA * rA.cross(P));
            qA = qA.integrate(dThetaA, 1.0f);
            movedA = true;
        }
        if (imB > 0.0f) {
            posB += P * imB;
            Vec3 dThetaB = invIB * rB.cross(P);
            qB = qB.integrate(dThetaB, 1.0f);
            movedB = true;
        }
    }

    if (movedA) {
        a->setPositionInternal(posA);
        a->setOrientationInternal(qA);
    }
    if (movedB) {
        b->setPositionInternal(posB);
        b->setOrientationInternal(qB);
    }
}

namespace {

inline void simdSymMat3Mul(
    V128 ixx, V128 iyy, V128 izz, V128 ixy, V128 ixz, V128 iyz,
    V128 vx, V128 vy, V128 vz,
    V128& ox, V128& oy, V128& oz) {
    ox = v128_add_f32(v128_add_f32(v128_mul_f32(ixx, vx), v128_mul_f32(ixy, vy)), v128_mul_f32(ixz, vz));
    oy = v128_add_f32(v128_add_f32(v128_mul_f32(ixy, vx), v128_mul_f32(iyy, vy)), v128_mul_f32(iyz, vz));
    oz = v128_add_f32(v128_add_f32(v128_mul_f32(ixz, vx), v128_mul_f32(iyz, vy)), v128_mul_f32(izz, vz));
}

inline V128 simdAngEffMass(
    V128 rx, V128 ry, V128 rz,
    V128 ax, V128 ay, V128 az,
    V128 ixx, V128 iyy, V128 izz, V128 ixy, V128 ixz, V128 iyz) {
    V128 rnx = v128_cross3_x(rx, ry, rz, ax, ay, az);
    V128 rny = v128_cross3_y(rx, ry, rz, ax, ay, az);
    V128 rnz = v128_cross3_z(rx, ry, rz, ax, ay, az);
    V128 ix, iy, iz;
    simdSymMat3Mul(ixx, iyy, izz, ixy, ixz, iyz, rnx, rny, rnz, ix, iy, iz);
    return v128_dot3_f32(rnx, rny, rnz, ix, iy, iz);
}

} // namespace

void ContactConstraint::preSolveBatchSIMD(ContactSimdBatch& batch, float dt, bool enableRestitution, bool enablePenetration, bool enableFriction, bool enableKrb) {
    // 4-wide Highway SIMD preSolve that populates a pre-packed ContactSimdBatch ONCE
    // so solveFastBatchSIMD does zero per-iteration gather of static contact/body constants.
    alignas(16) float posAxA[4] = {}, posAyA[4] = {}, posAzA[4] = {};
    alignas(16) float posBxA[4] = {}, posByA[4] = {}, posBzA[4] = {};
    alignas(16) float vAxA[4] = {}, vAyA[4] = {}, vAzA[4] = {};
    alignas(16) float wAxA[4] = {}, wAyA[4] = {}, wAzA[4] = {};
    alignas(16) float vBxA[4] = {}, vByA[4] = {}, vBzA[4] = {};
    alignas(16) float wBxA[4] = {}, wByA[4] = {}, wBzA[4] = {};
    alignas(16) float fDiffxA[4] = {}, fDiffyA[4] = {}, fDiffzA[4] = {};
    alignas(16) float fwAxA[4] = {}, fwAyA[4] = {}, fwAzA[4] = {};
    alignas(16) float fwBxA[4] = {}, fwByA[4] = {}, fwBzA[4] = {};
    alignas(16) float restA[4] = {}, cumCorrA[4] = {}, closingGravA[4] = {};

    bool suppressWake[4] = {};
    bool recentWake[4] = {};
    int maxPts = 0;
    bool anyFriction = false;

    for (int k = 0; k < 4; ++k) {
        batch.sA[k] = nullptr;
        batch.sB[k] = nullptr;
        batch.nx[k] = batch.ny[k] = batch.nz[k] = 0.0f;
        batch.t1x[k] = batch.t1y[k] = batch.t1z[k] = 0.0f;
        batch.t2x[k] = batch.t2y[k] = batch.t2z[k] = 0.0f;
        batch.imA[k] = batch.imB[k] = 0.0f;
        batch.iAxx[k] = batch.iAyy[k] = batch.iAzz[k] = batch.iAxy[k] = batch.iAxz[k] = batch.iAyz[k] = 0.0f;
        batch.iBxx[k] = batch.iByy[k] = batch.iBzz[k] = batch.iBxy[k] = batch.iBxz[k] = batch.iByz[k] = 0.0f;
        batch.sFric[k] = batch.kFric[k] = 0.0f;

        ContactConstraint* c = batch.ptrs[k];
        if (!c || !c->a || !c->b || c->pointCount <= 0) continue;
        c->buildTangentBasis();
        maxPts = std::max(maxPts, c->pointCount);

        SolverData* sA = static_cast<SolverData*>(c->context.a);
        SolverData* sB = static_cast<SolverData*>(c->context.b);
        batch.sA[k] = sA;
        batch.sB[k] = sB;

        batch.nx[k] = c->normal.x; batch.ny[k] = c->normal.y; batch.nz[k] = c->normal.z;
        batch.t1x[k] = c->tangent1.x; batch.t1y[k] = c->tangent1.y; batch.t1z[k] = c->tangent1.z;
        batch.t2x[k] = c->tangent2.x; batch.t2y[k] = c->tangent2.y; batch.t2z[k] = c->tangent2.z;

        bool fric = enableFriction && (c->a ? c->a->world.hasFriction : true);
        if (fric && c->staticFriction > 0.0f) anyFriction = true;
        batch.sFric[k] = fric ? c->staticFriction : 0.0f;
        batch.kFric[k] = fric ? c->kineticFriction : 0.0f;

        batch.imA[k] = sA ? sA->im : c->a->getInverseMass();
        batch.imB[k] = sB ? sB->im : c->b->getInverseMass();
        SymMat3 invIA = sA ? sA->invI : c->a->getWorldInverseInertia();
        SymMat3 invIB = sB ? sB->invI : c->b->getWorldInverseInertia();
        batch.iAxx[k] = invIA.xx; batch.iAyy[k] = invIA.yy; batch.iAzz[k] = invIA.zz;
        batch.iAxy[k] = invIA.xy; batch.iAxz[k] = invIA.xz; batch.iAyz[k] = invIA.yz;
        batch.iBxx[k] = invIB.xx; batch.iByy[k] = invIB.yy; batch.iBzz[k] = invIB.zz;
        batch.iBxy[k] = invIB.xy; batch.iBxz[k] = invIB.xz; batch.iByz[k] = invIB.yz;

        Vec3 pA = c->a->getPosition();
        Vec3 pB = c->b->getPosition();
        posAxA[k] = pA.x; posAyA[k] = pA.y; posAzA[k] = pA.z;
        posBxA[k] = pB.x; posByA[k] = pB.y; posBzA[k] = pB.z;

        Vec3 vA = c->a->getVelocity();
        Vec3 wA = c->a->getAngularVelocity();
        Vec3 vB = c->b->getVelocity();
        Vec3 wB = c->b->getAngularVelocity();
        vAxA[k] = vA.x; vAyA[k] = vA.y; vAzA[k] = vA.z;
        wAxA[k] = wA.x; wAyA[k] = wA.y; wAzA[k] = wA.z;
        vBxA[k] = vB.x; vByA[k] = vB.y; vBzA[k] = vB.z;
        wBxA[k] = wB.x; wByA[k] = wB.y; wBzA[k] = wB.z;

        Vec3 fDiff = c->b->getForceVelocity() - c->a->getForceVelocity();
        fDiffxA[k] = fDiff.x; fDiffyA[k] = fDiff.y; fDiffzA[k] = fDiff.z;
        if (batch.imA[k] > 0.0f) {
            const auto& fd = c->a->world.liveBodyFloatData;
            Vec3 tauA{
                fd[GET_BODY_FDATA_INDEX(c->a->worldIndex, BODY_FDATA_TX)],
                fd[GET_BODY_FDATA_INDEX(c->a->worldIndex, BODY_FDATA_TY)],
                fd[GET_BODY_FDATA_INDEX(c->a->worldIndex, BODY_FDATA_TZ)]
            };
            Vec3 fwA = (invIA * tauA) * dt;
            fwAxA[k] = fwA.x; fwAyA[k] = fwA.y; fwAzA[k] = fwA.z;
        }
        if (batch.imB[k] > 0.0f) {
            const auto& fd = c->b->world.liveBodyFloatData;
            Vec3 tauB{
                fd[GET_BODY_FDATA_INDEX(c->b->worldIndex, BODY_FDATA_TX)],
                fd[GET_BODY_FDATA_INDEX(c->b->worldIndex, BODY_FDATA_TY)],
                fd[GET_BODY_FDATA_INDEX(c->b->worldIndex, BODY_FDATA_TZ)]
            };
            Vec3 fwB = (invIB * tauB) * dt;
            fwBxA[k] = fwB.x; fwByA[k] = fwB.y; fwBzA[k] = fwB.z;
        }
        restA[k] = c->restitution;
        int posIters = c->a->world.positionIterations;
        cumCorrA[k] = (posIters > 0) ? (1.0f - std::pow(1.0f - BAUMGARTE_FACTOR, static_cast<float>(posIters))) : 0.0f;

        float scaleA = batch.imA[k] > 0.0f ? c->a->getGravityScale() : 0.0f;
        float scaleB = batch.imB[k] > 0.0f ? c->b->getGravityScale() : 0.0f;
        closingGravA[k] = (scaleA - scaleB) * c->a->world.getGravity().dot(c->normal) * dt;
        suppressWake[k] = suppressBounceOnSupportedWake(*c);
        recentWake[k] = contactRecentlyAwakened(*c);
    }

    batch.maxPts = maxPts;
    batch.enableFriction = anyFriction;
    if (maxPts == 0) return;

    V128 nx = v128_load_f32(batch.nx), ny = v128_load_f32(batch.ny), nz = v128_load_f32(batch.nz);
    V128 t1x = v128_load_f32(batch.t1x), t1y = v128_load_f32(batch.t1y), t1z = v128_load_f32(batch.t1z);
    V128 t2x = v128_load_f32(batch.t2x), t2y = v128_load_f32(batch.t2y), t2z = v128_load_f32(batch.t2z);
    V128 imA = v128_load_f32(batch.imA), imB = v128_load_f32(batch.imB);
    V128 imSum = v128_add_f32(imA, imB);
    V128 iAxx = v128_load_f32(batch.iAxx), iAyy = v128_load_f32(batch.iAyy), iAzz = v128_load_f32(batch.iAzz);
    V128 iAxy = v128_load_f32(batch.iAxy), iAxz = v128_load_f32(batch.iAxz), iAyz = v128_load_f32(batch.iAyz);
    V128 iBxx = v128_load_f32(batch.iBxx), iByy = v128_load_f32(batch.iByy), iBzz = v128_load_f32(batch.iBzz);
    V128 iBxy = v128_load_f32(batch.iBxy), iBxz = v128_load_f32(batch.iBxz), iByz = v128_load_f32(batch.iByz);
    V128 posAx = v128_load_f32(posAxA), posAy = v128_load_f32(posAyA), posAz = v128_load_f32(posAzA);
    V128 posBx = v128_load_f32(posBxA), posBy = v128_load_f32(posByA), posBz = v128_load_f32(posBzA);
    V128 vAx = v128_load_f32(vAxA), vAy = v128_load_f32(vAyA), vAz = v128_load_f32(vAzA);
    V128 wAx = v128_load_f32(wAxA), wAy = v128_load_f32(wAyA), wAz = v128_load_f32(wAzA);
    V128 vBx = v128_load_f32(vBxA), vBy = v128_load_f32(vByA), vBz = v128_load_f32(vBzA);
    V128 wBx = v128_load_f32(wBxA), wBy = v128_load_f32(wByA), wBz = v128_load_f32(wBzA);
    V128 fDiffx = v128_load_f32(fDiffxA), fDiffy = v128_load_f32(fDiffyA), fDiffz = v128_load_f32(fDiffzA);
    V128 fwAx = v128_load_f32(fwAxA), fwAy = v128_load_f32(fwAyA), fwAz = v128_load_f32(fwAzA);
    V128 fwBx = v128_load_f32(fwBxA), fwBy = v128_load_f32(fwByA), fwBz = v128_load_f32(fwBzA);
    const V128 vEps = v128_splat_f32(1e-6f);
    const V128 vOne = v128_splat_f32(1.0f);
    const V128 vZero = v128_splat_f32(0.0f);

#ifdef GEARBOX_DISABLE_KRB
    const bool useKrb = false;
#else
    const bool useKrb = enableKrb;
#endif

    // Gather impact velocities from the body snapshot above. Accumulate only
    // warm-start deltas here so earlier batches retain their solver impulses.
    V128 curVAx = vZero, curVAy = vZero, curVAz = vZero;
    V128 curWAx = vZero, curWAy = vZero, curWAz = vZero;
    V128 curVBx = vZero, curVBy = vZero, curVBz = vZero;
    V128 curWBx = vZero, curWBy = vZero, curWBz = vZero;

    for (int p = 0; p < maxPts; ++p) {
        alignas(16) float ptxA[4] = {}, ptyA[4] = {}, ptzA[4] = {};
        for (int k = 0; k < 4; ++k) {
            if (batch.ptrs[k] && p < batch.ptrs[k]->pointCount) {
                ptxA[k] = batch.ptrs[k]->points[p].point.x;
                ptyA[k] = batch.ptrs[k]->points[p].point.y;
                ptzA[k] = batch.ptrs[k]->points[p].point.z;
            }
        }
        V128 ptx = v128_load_f32(ptxA), pty = v128_load_f32(ptyA), ptz = v128_load_f32(ptzA);
        V128 rAx = v128_sub_f32(ptx, posAx), rAy = v128_sub_f32(pty, posAy), rAz = v128_sub_f32(ptz, posAz);
        V128 rBx = v128_sub_f32(ptx, posBx), rBy = v128_sub_f32(pty, posBy), rBz = v128_sub_f32(ptz, posBz);

        V128 kN = v128_add_f32(imSum, v128_add_f32(
            simdAngEffMass(rAx, rAy, rAz, nx, ny, nz, iAxx, iAyy, iAzz, iAxy, iAxz, iAyz),
            simdAngEffMass(rBx, rBy, rBz, nx, ny, nz, iBxx, iByy, iBzz, iBxy, iBxz, iByz)));
        V128 kT1 = v128_add_f32(imSum, v128_add_f32(
            simdAngEffMass(rAx, rAy, rAz, t1x, t1y, t1z, iAxx, iAyy, iAzz, iAxy, iAxz, iAyz),
            simdAngEffMass(rBx, rBy, rBz, t1x, t1y, t1z, iBxx, iByy, iBzz, iBxy, iBxz, iByz)));
        V128 kT2 = v128_add_f32(imSum, v128_add_f32(
            simdAngEffMass(rAx, rAy, rAz, t2x, t2y, t2z, iAxx, iAyy, iAzz, iAxy, iAxz, iAyz),
            simdAngEffMass(rBx, rBy, rBz, t2x, t2y, t2z, iBxx, iByy, iBzz, iBxy, iBxz, iByz)));

        V128 nm = v128_select(v128_gt_f32(kN, vEps), v128_div_f32(vOne, kN), vZero);
        V128 tm1 = v128_select(v128_gt_f32(kT1, vEps), v128_div_f32(vOne, kT1), vZero);
        V128 tm2 = v128_select(v128_gt_f32(kT2, vEps), v128_div_f32(vOne, kT2), vZero);

        V128 dvx = v128_sub_f32(v128_add_f32(vBx, v128_cross3_x(wBx, wBy, wBz, rBx, rBy, rBz)),
                                v128_add_f32(vAx, v128_cross3_x(wAx, wAy, wAz, rAx, rAy, rAz)));
        V128 dvy = v128_sub_f32(v128_add_f32(vBy, v128_cross3_y(wBx, wBy, wBz, rBx, rBy, rBz)),
                                v128_add_f32(vAy, v128_cross3_y(wAx, wAy, wAz, rAx, rAy, rAz)));
        V128 dvz = v128_sub_f32(v128_add_f32(vBz, v128_cross3_z(wBx, wBy, wBz, rBx, rBy, rBz)),
                                v128_add_f32(vAz, v128_cross3_z(wAx, wAy, wAz, rAx, rAy, rAz)));
        V128 vnV = v128_dot3_f32(dvx, dvy, dvz, nx, ny, nz);

        V128 fpx = v128_sub_f32(v128_add_f32(fDiffx, v128_cross3_x(fwBx, fwBy, fwBz, rBx, rBy, rBz)),
                                v128_cross3_x(fwAx, fwAy, fwAz, rAx, rAy, rAz));
        V128 fpy = v128_sub_f32(v128_add_f32(fDiffy, v128_cross3_y(fwBx, fwBy, fwBz, rBx, rBy, rBz)),
                                v128_cross3_y(fwAx, fwAy, fwAz, rAx, rAy, rAz));
        V128 fpz = v128_sub_f32(v128_add_f32(fDiffz, v128_cross3_z(fwBx, fwBy, fwBz, rBx, rBy, rBz)),
                                v128_cross3_z(fwAx, fwAy, fwAz, rAx, rAy, rAz));
        V128 forceVnV = v128_dot3_f32(fpx, fpy, fpz, nx, ny, nz);

        v128_store_f32(batch.rAx[p], rAx); v128_store_f32(batch.rAy[p], rAy); v128_store_f32(batch.rAz[p], rAz);
        v128_store_f32(batch.rBx[p], rBx); v128_store_f32(batch.rBy[p], rBy); v128_store_f32(batch.rBz[p], rBz);
        v128_store_f32(batch.nm[p], nm); v128_store_f32(batch.tm1[p], tm1); v128_store_f32(batch.tm2[p], tm2);

        alignas(16) float vnO[4], forceVnO[4];
        v128_store_f32(vnO, vnV);
        v128_store_f32(forceVnO, forceVnV);

        alignas(16) float wsNA[4] = {}, wsT1A[4] = {}, wsT2A[4] = {};
        for (int k = 0; k < 4; ++k) {
            ContactConstraint* c = batch.ptrs[k];
            if (!c || p >= c->pointCount) {
                batch.active[p][k] = 0.0f;
                batch.bias[p][k] = 0.0f;
                batch.depth[p][k] = -1.0f;
                batch.normalImpulse[p][k] = 0.0f;
                batch.tangentImpulse1[p][k] = 0.0f;
                batch.tangentImpulse2[p][k] = 0.0f;
                continue;
            }
            ContactPoint& cp = c->points[p];
            cp.rA = {batch.rAx[p][k], batch.rAy[p][k], batch.rAz[p][k]};
            cp.rB = {batch.rBx[p][k], batch.rBy[p][k], batch.rBz[p][k]};
            cp.normalMass = batch.nm[p][k];
            cp.tangentMass1 = batch.tm1[p][k];
            cp.tangentMass2 = batch.tm2[p][k];
            cp.krbPositionScale = 1.0f;

            float vn = vnO[k];
            float forceVn = forceVnO[k];
            bool shouldBounce = false;
            if (useKrb) {
                float relativeVn = vn - forceVn;
                float vBounce = -restA[k] * relativeVn;
                shouldBounce = enableRestitution && restA[k] > 0.0f &&
                    impactThisStep(cp.depth, vn, relativeVn, dt);
                if (suppressWake[k]) shouldBounce = false;
                if (shouldBounce) {
                    float expectedDisp = 0.0f;
                    if (cp.depth > 0.0f && enablePenetration) {
                        float depthAfterVel = std::max(0.0f, (cp.depth - PENETRATION_SLOP) - vBounce * dt);
                        expectedDisp = std::min(depthAfterVel, MAX_POSITION_CORRECTION) * cumCorrA[k];
                    }
                    float accVn = (dt > 0.0f) ? (forceVn / dt) : 0.0f;
                    float vSurfSq = relativeVn * relativeVn + 2.0f * accVn * expectedDisp;
                    float vFinal = restA[k] * std::sqrt(std::max(0.0f, vSurfSq));
                    cp.bias = -vFinal;
                } else {
                    if (cp.depth < 0.0f) {
                        cp.bias = suppressWake[k] ? 0.0f : (-cp.depth / dt);
                    } else {
                        cp.bias = 0.0f;
                        if (cp.depth > 0.0f && enablePenetration && recentWake[k]) {
                            float expectedDisp = std::min(std::max(0.0f, cp.depth - PENETRATION_SLOP), MAX_POSITION_CORRECTION) * cumCorrA[k];
                            cp.krbPositionScale = krbRestingPositionScale(relativeVn, forceVn, expectedDisp, dt);
                        }
                    }
                }
                if (suppressWake[k] && cp.depth > 0.0f) cp.krbPositionScale = 0.0f;
            } else {
                float relativeVn = vn;
                shouldBounce = enableRestitution && restA[k] > 0.0f &&
                    impactThisStep(cp.depth, vn, relativeVn, dt);
                float launchSpeed = restA[k] * std::max(0.0f, -relativeVn);
                if (launchSpeed > 0.0f && launchSpeed <= closingGravA[k]) shouldBounce = false;
                if (suppressWake[k]) shouldBounce = false;
                if (shouldBounce) {
                    cp.bias = -launchSpeed;
                } else {
                    cp.bias = (cp.depth < 0.0f) ? (suppressWake[k] ? 0.0f : (-cp.depth / dt)) : 0.0f;
                }
            }

            if (cp.depth < 0.0f || !enableFriction) {
                cp.tangentImpulse1 = 0.0f;
                cp.tangentImpulse2 = 0.0f;
            }
            if (batch.sA[k] && batch.sB[k] && cp.depth >= 0.0f && !shouldBounce) {
                wsNA[k] = cp.normalImpulse;
                wsT1A[k] = cp.tangentImpulse1;
                wsT2A[k] = cp.tangentImpulse2;
            } else if (shouldBounce || cp.depth < 0.0f) {
                cp.normalImpulse = 0.0f;
                cp.tangentImpulse1 = 0.0f;
                cp.tangentImpulse2 = 0.0f;
            }

            batch.active[p][k] = (batch.sA[k] && batch.sB[k]) ? 1.0f : 0.0f;
            batch.bias[p][k] = cp.bias;
            batch.depth[p][k] = cp.depth;
            batch.normalImpulse[p][k] = cp.normalImpulse;
            batch.tangentImpulse1[p][k] = cp.tangentImpulse1;
            batch.tangentImpulse2[p][k] = cp.tangentImpulse2;
        }

        // Vectorized warm-start impulse application
        V128 wsN = v128_load_f32(wsNA), wsT1 = v128_load_f32(wsT1A), wsT2 = v128_load_f32(wsT2A);
        V128 Px = v128_add_f32(v128_mul_f32(nx, wsN), v128_add_f32(v128_mul_f32(t1x, wsT1), v128_mul_f32(t2x, wsT2)));
        V128 Py = v128_add_f32(v128_mul_f32(ny, wsN), v128_add_f32(v128_mul_f32(t1y, wsT1), v128_mul_f32(t2y, wsT2)));
        V128 Pz = v128_add_f32(v128_mul_f32(nz, wsN), v128_add_f32(v128_mul_f32(t1z, wsT1), v128_mul_f32(t2z, wsT2)));

        curVAx = v128_sub_f32(curVAx, v128_mul_f32(Px, imA));
        curVAy = v128_sub_f32(curVAy, v128_mul_f32(Py, imA));
        curVAz = v128_sub_f32(curVAz, v128_mul_f32(Pz, imA));
        V128 tAx = v128_cross3_x(rAx, rAy, rAz, Px, Py, Pz);
        V128 tAy = v128_cross3_y(rAx, rAy, rAz, Px, Py, Pz);
        V128 tAz = v128_cross3_z(rAx, rAy, rAz, Px, Py, Pz);
        V128 dwAx, dwAy, dwAz;
        simdSymMat3Mul(iAxx, iAyy, iAzz, iAxy, iAxz, iAyz, tAx, tAy, tAz, dwAx, dwAy, dwAz);
        curWAx = v128_sub_f32(curWAx, dwAx);
        curWAy = v128_sub_f32(curWAy, dwAy);
        curWAz = v128_sub_f32(curWAz, dwAz);

        curVBx = v128_add_f32(curVBx, v128_mul_f32(Px, imB));
        curVBy = v128_add_f32(curVBy, v128_mul_f32(Py, imB));
        curVBz = v128_add_f32(curVBz, v128_mul_f32(Pz, imB));
        V128 tBx = v128_cross3_x(rBx, rBy, rBz, Px, Py, Pz);
        V128 tBy = v128_cross3_y(rBx, rBy, rBz, Px, Py, Pz);
        V128 tBz = v128_cross3_z(rBx, rBy, rBz, Px, Py, Pz);
        V128 dwBx, dwBy, dwBz;
        simdSymMat3Mul(iBxx, iByy, iBzz, iBxy, iBxz, iByz, tBx, tBy, tBz, dwBx, dwBy, dwBz);
        curWBx = v128_add_f32(curWBx, dwBx);
        curWBy = v128_add_f32(curWBy, dwBy);
        curWBz = v128_add_f32(curWBz, dwBz);
    }

    alignas(16) float outVAx[4], outVAy[4], outVAz[4], outWAx[4], outWAy[4], outWAz[4];
    alignas(16) float outVBx[4], outVBy[4], outVBz[4], outWBx[4], outWBy[4], outWBz[4];
    v128_store_f32(outVAx, curVAx); v128_store_f32(outVAy, curVAy); v128_store_f32(outVAz, curVAz);
    v128_store_f32(outWAx, curWAx); v128_store_f32(outWAy, curWAy); v128_store_f32(outWAz, curWAz);
    v128_store_f32(outVBx, curVBx); v128_store_f32(outVBy, curVBy); v128_store_f32(outVBz, curVBz);
    v128_store_f32(outWBx, curWBx); v128_store_f32(outWBy, curWBy); v128_store_f32(outWBz, curWBz);

    for (int k = 0; k < 4; ++k) {
        if (!batch.ptrs[k]) continue;
        if (batch.sA[k] && batch.sA[k]->im > 0.0f) {
            batch.sA[k]->v += Vec3{outVAx[k], outVAy[k], outVAz[k]};
            batch.sA[k]->w += Vec3{outWAx[k], outWAy[k], outWAz[k]};
        }
        if (batch.sB[k] && batch.sB[k]->im > 0.0f) {
            batch.sB[k]->v += Vec3{outVBx[k], outVBy[k], outVBz[k]};
            batch.sB[k]->w += Vec3{outWBx[k], outWBy[k], outWBz[k]};
        }
    }
}

void ContactConstraint::preSolveSIMD(ContactConstraint** batchPtrs, float dt, bool enableRestitution, bool enablePenetration, bool enableFriction, bool enableKrb) {
    ContactSimdBatch batch;
    for (int k = 0; k < 4; ++k) batch.ptrs[k] = batchPtrs ? batchPtrs[k] : nullptr;
    preSolveBatchSIMD(batch, dt, enableRestitution, enablePenetration, enableFriction, enableKrb);
}

void ContactConstraint::solveFastSIMD(ContactConstraint** batch) {
    // 4-wide Highway SIMD PGS normal + 2-axis coupled friction cone solve.
    alignas(16) float nxA[4] = {}, nyA[4] = {}, nzA[4] = {};
    alignas(16) float t1xA[4] = {}, t1yA[4] = {}, t1zA[4] = {};
    alignas(16) float t2xA[4] = {}, t2yA[4] = {}, t2zA[4] = {};
    alignas(16) float imAA[4] = {}, imBA[4] = {};
    alignas(16) float iAxxA[4] = {}, iAyyA[4] = {}, iAzzA[4] = {}, iAxyA[4] = {}, iAxzA[4] = {}, iAyzA[4] = {};
    alignas(16) float iBxxA[4] = {}, iByyA[4] = {}, iBzzA[4] = {}, iBxyA[4] = {}, iBxzA[4] = {}, iByzA[4] = {};
    alignas(16) float vAxA[4] = {}, vAyA[4] = {}, vAzA[4] = {};
    alignas(16) float wAxA[4] = {}, wAyA[4] = {}, wAzA[4] = {};
    alignas(16) float vBxA[4] = {}, vByA[4] = {}, vBzA[4] = {};
    alignas(16) float wBxA[4] = {}, wByA[4] = {}, wBzA[4] = {};
    alignas(16) float sFricA[4] = {}, kFricA[4] = {};

    SolverData* sAs[4] = {};
    SolverData* sBs[4] = {};
    int maxPts = 0;
    bool enableFriction = false;

    for (int k = 0; k < 4; ++k) {
        ContactConstraint* c = batch[k];
        if (!c || !c->context.a || !c->context.b || c->pointCount <= 0) continue;
        sAs[k] = static_cast<SolverData*>(c->context.a);
        sBs[k] = static_cast<SolverData*>(c->context.b);
        maxPts = std::max(maxPts, c->pointCount);

        bool fric = c->a ? c->a->world.hasFriction : true;
        if (fric) enableFriction = true;

        nxA[k] = c->normal.x; nyA[k] = c->normal.y; nzA[k] = c->normal.z;
        t1xA[k] = c->tangent1.x; t1yA[k] = c->tangent1.y; t1zA[k] = c->tangent1.z;
        t2xA[k] = c->tangent2.x; t2yA[k] = c->tangent2.y; t2zA[k] = c->tangent2.z;
        sFricA[k] = fric ? c->staticFriction : 0.0f;
        kFricA[k] = fric ? c->kineticFriction : 0.0f;

        imAA[k] = sAs[k]->im;
        imBA[k] = sBs[k]->im;
        iAxxA[k] = sAs[k]->invI.xx; iAyyA[k] = sAs[k]->invI.yy; iAzzA[k] = sAs[k]->invI.zz;
        iAxyA[k] = sAs[k]->invI.xy; iAxzA[k] = sAs[k]->invI.xz; iAyzA[k] = sAs[k]->invI.yz;
        iBxxA[k] = sBs[k]->invI.xx; iByyA[k] = sBs[k]->invI.yy; iBzzA[k] = sBs[k]->invI.zz;
        iBxyA[k] = sBs[k]->invI.xy; iBxzA[k] = sBs[k]->invI.xz; iByzA[k] = sBs[k]->invI.yz;

        vAxA[k] = sAs[k]->v.x; vAyA[k] = sAs[k]->v.y; vAzA[k] = sAs[k]->v.z;
        wAxA[k] = sAs[k]->w.x; wAyA[k] = sAs[k]->w.y; wAzA[k] = sAs[k]->w.z;
        vBxA[k] = sBs[k]->v.x; vByA[k] = sBs[k]->v.y; vBzA[k] = sBs[k]->v.z;
        wBxA[k] = sBs[k]->w.x; wByA[k] = sBs[k]->w.y; wBzA[k] = sBs[k]->w.z;
    }

    if (maxPts == 0) return;

    V128 nx = v128_load_f32(nxA), ny = v128_load_f32(nyA), nz = v128_load_f32(nzA);
    V128 t1x = v128_load_f32(t1xA), t1y = v128_load_f32(t1yA), t1z = v128_load_f32(t1zA);
    V128 t2x = v128_load_f32(t2xA), t2y = v128_load_f32(t2yA), t2z = v128_load_f32(t2zA);
    V128 imA = v128_load_f32(imAA), imB = v128_load_f32(imBA);
    V128 iAxx = v128_load_f32(iAxxA), iAyy = v128_load_f32(iAyyA), iAzz = v128_load_f32(iAzzA);
    V128 iAxy = v128_load_f32(iAxyA), iAxz = v128_load_f32(iAxzA), iAyz = v128_load_f32(iAyzA);
    V128 iBxx = v128_load_f32(iBxxA), iByy = v128_load_f32(iByyA), iBzz = v128_load_f32(iBzzA);
    V128 iBxy = v128_load_f32(iBxyA), iBxz = v128_load_f32(iBxzA), iByz = v128_load_f32(iByzA);
    V128 vAx = v128_load_f32(vAxA), vAy = v128_load_f32(vAyA), vAz = v128_load_f32(vAzA);
    V128 wAx = v128_load_f32(wAxA), wAy = v128_load_f32(wAyA), wAz = v128_load_f32(wAzA);
    V128 vBx = v128_load_f32(vBxA), vBy = v128_load_f32(vByA), vBz = v128_load_f32(vBzA);
    V128 wBx = v128_load_f32(wBxA), wBy = v128_load_f32(wByA), wBz = v128_load_f32(wBzA);
    V128 sFric = v128_load_f32(sFricA), kFric = v128_load_f32(kFricA);

    const V128 vZero = v128_splat_f32(0.0f);
    const V128 vEps = v128_splat_f32(1e-12f);

    // Load per-point vectors once for both passes (friction pass, then normal pass)
    V128 activeArr[MAX_MANIFOLD_POINTS];
    V128 rAxArr[MAX_MANIFOLD_POINTS], rAyArr[MAX_MANIFOLD_POINTS], rAzArr[MAX_MANIFOLD_POINTS];
    V128 rBxArr[MAX_MANIFOLD_POINTS], rByArr[MAX_MANIFOLD_POINTS], rBzArr[MAX_MANIFOLD_POINTS];
    V128 nmArr[MAX_MANIFOLD_POINTS], tm1Arr[MAX_MANIFOLD_POINTS], tm2Arr[MAX_MANIFOLD_POINTS];
    V128 biasArr[MAX_MANIFOLD_POINTS], depthArr[MAX_MANIFOLD_POINTS];
    V128 oldNArr[MAX_MANIFOLD_POINTS], oldT1Arr[MAX_MANIFOLD_POINTS], oldT2Arr[MAX_MANIFOLD_POINTS];

    for (int p = 0; p < maxPts; ++p) {
        alignas(16) float rAxA[4] = {}, rAyA[4] = {}, rAzA[4] = {};
        alignas(16) float rBxA[4] = {}, rByA[4] = {}, rBzA[4] = {};
        alignas(16) float nmA[4] = {}, tm1A[4] = {}, tm2A[4] = {};
        alignas(16) float biasA[4] = {}, depthA[4] = {-1.0f, -1.0f, -1.0f, -1.0f};
        alignas(16) float nImpA[4] = {}, t1ImpA[4] = {}, t2ImpA[4] = {};
        alignas(16) float actA[4] = {};

        for (int k = 0; k < 4; ++k) {
            ContactConstraint* c = batch[k];
            if (!c || !sAs[k] || !sBs[k] || p >= c->pointCount) continue;
            const ContactPoint& cp = c->points[p];
            actA[k] = 1.0f;
            rAxA[k] = cp.rA.x; rAyA[k] = cp.rA.y; rAzA[k] = cp.rA.z;
            rBxA[k] = cp.rB.x; rByA[k] = cp.rB.y; rBzA[k] = cp.rB.z;
            nmA[k] = cp.normalMass;
            tm1A[k] = cp.tangentMass1;
            tm2A[k] = cp.tangentMass2;
            biasA[k] = cp.bias;
            depthA[k] = cp.depth;
            nImpA[k] = cp.normalImpulse;
            t1ImpA[k] = cp.tangentImpulse1;
            t2ImpA[k] = cp.tangentImpulse2;
        }

        activeArr[p] = v128_gt_f32(v128_load_f32(actA), vZero);
        rAxArr[p] = v128_load_f32(rAxA); rAyArr[p] = v128_load_f32(rAyA); rAzArr[p] = v128_load_f32(rAzA);
        rBxArr[p] = v128_load_f32(rBxA); rByArr[p] = v128_load_f32(rByA); rBzArr[p] = v128_load_f32(rBzA);
        nmArr[p] = v128_load_f32(nmA); tm1Arr[p] = v128_load_f32(tm1A); tm2Arr[p] = v128_load_f32(tm2A);
        biasArr[p] = v128_load_f32(biasA); depthArr[p] = v128_load_f32(depthA);
        oldNArr[p] = v128_load_f32(nImpA); oldT1Arr[p] = v128_load_f32(t1ImpA); oldT2Arr[p] = v128_load_f32(t2ImpA);
    }

    // Pass 1: Coupled 2-axis Coulomb friction cone across all manifold points
    if (enableFriction) {
        for (int p = 0; p < maxPts; ++p) {
            V128 active = activeArr[p];
            V128 oldN = oldNArr[p];
            V128 depth = depthArr[p];
            V128 fricMask = v128_and(active,
                v128_and(v128_ge_f32(depth, vZero),
                         v128_gt_f32(sFric, vZero)));
            if (!v128_any_true(fricMask)) continue;

            V128 rAx = rAxArr[p], rAy = rAyArr[p], rAz = rAzArr[p];
            V128 rBx = rBxArr[p], rBy = rByArr[p], rBz = rBzArr[p];
            V128 tm1 = tm1Arr[p], tm2 = tm2Arr[p];
            V128 oldT1 = oldT1Arr[p], oldT2 = oldT2Arr[p];

            V128 dvx = v128_sub_f32(v128_add_f32(vBx, v128_cross3_x(wBx, wBy, wBz, rBx, rBy, rBz)),
                                    v128_add_f32(vAx, v128_cross3_x(wAx, wAy, wAz, rAx, rAy, rAz)));
            V128 dvy = v128_sub_f32(v128_add_f32(vBy, v128_cross3_y(wBx, wBy, wBz, rBx, rBy, rBz)),
                                    v128_add_f32(vAy, v128_cross3_y(wAx, wAy, wAz, rAx, rAy, rAz)));
            V128 dvz = v128_sub_f32(v128_add_f32(vBz, v128_cross3_z(wBx, wBy, wBz, rBx, rBy, rBz)),
                                    v128_add_f32(vAz, v128_cross3_z(wAx, wAy, wAz, rAx, rAy, rAz)));

            V128 vt1 = v128_dot3_f32(dvx, dvy, dvz, t1x, t1y, t1z);
            V128 vt2 = v128_dot3_f32(dvx, dvy, dvz, t2x, t2y, t2z);
            V128 candT1 = v128_sub_f32(oldT1, v128_mul_f32(vt1, tm1));
            V128 candT2 = v128_sub_f32(oldT2, v128_mul_f32(vt2, tm2));

            V128 maxS = v128_mul_f32(sFric, oldN);
            V128 magSq = v128_add_f32(v128_mul_f32(candT1, candT1), v128_mul_f32(candT2, candT2));
            V128 over = v128_gt_f32(magSq, v128_mul_f32(maxS, maxS));
            V128 scale = v128_div_f32(v128_mul_f32(kFric, oldN), v128_sqrt_f32(v128_max_f32(magSq, vEps)));

            V128 clampedT1 = v128_select(over, v128_mul_f32(candT1, scale), candT1);
            V128 clampedT2 = v128_select(over, v128_mul_f32(candT2, scale), candT2);
            V128 newT1 = v128_select(fricMask, clampedT1, oldT1);
            V128 newT2 = v128_select(fricMask, clampedT2, oldT2);

            V128 applyT1 = v128_sub_f32(newT1, oldT1);
            V128 applyT2 = v128_sub_f32(newT2, oldT2);
            V128 Ptx = v128_add_f32(v128_mul_f32(t1x, applyT1), v128_mul_f32(t2x, applyT2));
            V128 Pty = v128_add_f32(v128_mul_f32(t1y, applyT1), v128_mul_f32(t2y, applyT2));
            V128 Ptz = v128_add_f32(v128_mul_f32(t1z, applyT1), v128_mul_f32(t2z, applyT2));

            vAx = v128_sub_f32(vAx, v128_mul_f32(Ptx, imA));
            vAy = v128_sub_f32(vAy, v128_mul_f32(Pty, imA));
            vAz = v128_sub_f32(vAz, v128_mul_f32(Ptz, imA));
            V128 dwAx, dwAy, dwAz;
            simdSymMat3Mul(iAxx, iAyy, iAzz, iAxy, iAxz, iAyz,
                           v128_cross3_x(rAx, rAy, rAz, Ptx, Pty, Ptz),
                           v128_cross3_y(rAx, rAy, rAz, Ptx, Pty, Ptz),
                           v128_cross3_z(rAx, rAy, rAz, Ptx, Pty, Ptz),
                           dwAx, dwAy, dwAz);
            wAx = v128_sub_f32(wAx, dwAx);
            wAy = v128_sub_f32(wAy, dwAy);
            wAz = v128_sub_f32(wAz, dwAz);

            vBx = v128_add_f32(vBx, v128_mul_f32(Ptx, imB));
            vBy = v128_add_f32(vBy, v128_mul_f32(Pty, imB));
            vBz = v128_add_f32(vBz, v128_mul_f32(Ptz, imB));
            V128 dwBx, dwBy, dwBz;
            simdSymMat3Mul(iBxx, iByy, iBzz, iBxy, iBxz, iByz,
                           v128_cross3_x(rBx, rBy, rBz, Ptx, Pty, Ptz),
                           v128_cross3_y(rBx, rBy, rBz, Ptx, Pty, Ptz),
                           v128_cross3_z(rBx, rBy, rBz, Ptx, Pty, Ptz),
                           dwBx, dwBy, dwBz);
            wBx = v128_add_f32(wBx, dwBx);
            wBy = v128_add_f32(wBy, dwBy);
            wBz = v128_add_f32(wBz, dwBz);

            alignas(16) float outT1[4], outT2[4];
            v128_store_f32(outT1, newT1);
            v128_store_f32(outT2, newT2);
            for (int k = 0; k < 4; ++k) {
                if (batch[k] && sAs[k] && sBs[k] && p < batch[k]->pointCount) {
                    batch[k]->points[p].tangentImpulse1 = outT1[k];
                    batch[k]->points[p].tangentImpulse2 = outT2[k];
                }
            }
        }
    }

    // Pass 2: Normal impulses across all manifold points
    for (int p = 0; p < maxPts; ++p) {
        V128 active = activeArr[p];
        V128 rAx = rAxArr[p], rAy = rAyArr[p], rAz = rAzArr[p];
        V128 rBx = rBxArr[p], rBy = rByArr[p], rBz = rBzArr[p];
        V128 nm = nmArr[p];
        V128 bias = biasArr[p];
        V128 oldN = oldNArr[p];

        V128 dvx = v128_sub_f32(v128_add_f32(vBx, v128_cross3_x(wBx, wBy, wBz, rBx, rBy, rBz)),
                                v128_add_f32(vAx, v128_cross3_x(wAx, wAy, wAz, rAx, rAy, rAz)));
        V128 dvy = v128_sub_f32(v128_add_f32(vBy, v128_cross3_y(wBx, wBy, wBz, rBx, rBy, rBz)),
                                v128_add_f32(vAy, v128_cross3_y(wAx, wAy, wAz, rAx, rAy, rAz)));
        V128 dvz = v128_sub_f32(v128_add_f32(vBz, v128_cross3_z(wBx, wBy, wBz, rBx, rBy, rBz)),
                                v128_add_f32(vAz, v128_cross3_z(wAx, wAy, wAz, rAx, rAy, rAz)));
        V128 vn = v128_dot3_f32(dvx, dvy, dvz, nx, ny, nz);
        V128 dLambda = v128_mul_f32(v128_neg_f32(v128_add_f32(vn, bias)), nm);
        V128 newN = v128_max_f32(vZero, v128_add_f32(oldN, dLambda));
        V128 applyN = v128_select(active, v128_sub_f32(newN, oldN), vZero);

        V128 Pnx = v128_mul_f32(nx, applyN), Pny = v128_mul_f32(ny, applyN), Pnz = v128_mul_f32(nz, applyN);
        vAx = v128_sub_f32(vAx, v128_mul_f32(Pnx, imA));
        vAy = v128_sub_f32(vAy, v128_mul_f32(Pny, imA));
        vAz = v128_sub_f32(vAz, v128_mul_f32(Pnz, imA));
        V128 dwAx, dwAy, dwAz;
        simdSymMat3Mul(iAxx, iAyy, iAzz, iAxy, iAxz, iAyz,
                       v128_cross3_x(rAx, rAy, rAz, Pnx, Pny, Pnz),
                       v128_cross3_y(rAx, rAy, rAz, Pnx, Pny, Pnz),
                       v128_cross3_z(rAx, rAy, rAz, Pnx, Pny, Pnz),
                       dwAx, dwAy, dwAz);
        wAx = v128_sub_f32(wAx, dwAx);
        wAy = v128_sub_f32(wAy, dwAy);
        wAz = v128_sub_f32(wAz, dwAz);

        vBx = v128_add_f32(vBx, v128_mul_f32(Pnx, imB));
        vBy = v128_add_f32(vBy, v128_mul_f32(Pny, imB));
        vBz = v128_add_f32(vBz, v128_mul_f32(Pnz, imB));
        V128 dwBx, dwBy, dwBz;
        simdSymMat3Mul(iBxx, iByy, iBzz, iBxy, iBxz, iByz,
                       v128_cross3_x(rBx, rBy, rBz, Pnx, Pny, Pnz),
                       v128_cross3_y(rBx, rBy, rBz, Pnx, Pny, Pnz),
                       v128_cross3_z(rBx, rBy, rBz, Pnx, Pny, Pnz),
                       dwBx, dwBy, dwBz);
        wBx = v128_add_f32(wBx, dwBx);
        wBy = v128_add_f32(wBy, dwBy);
        wBz = v128_add_f32(wBz, dwBz);

        alignas(16) float outN[4];
        v128_store_f32(outN, newN);
        for (int k = 0; k < 4; ++k) {
            if (batch[k] && sAs[k] && sBs[k] && p < batch[k]->pointCount) {
                batch[k]->points[p].normalImpulse = outN[k];
            }
        }
    }

    alignas(16) float outVAx[4], outVAy[4], outVAz[4], outWAx[4], outWAy[4], outWAz[4];
    alignas(16) float outVBx[4], outVBy[4], outVBz[4], outWBx[4], outWBy[4], outWBz[4];
    v128_store_f32(outVAx, vAx); v128_store_f32(outVAy, vAy); v128_store_f32(outVAz, vAz);
    v128_store_f32(outWAx, wAx); v128_store_f32(outWAy, wAy); v128_store_f32(outWAz, wAz);
    v128_store_f32(outVBx, vBx); v128_store_f32(outVBy, vBy); v128_store_f32(outVBz, vBz);
    v128_store_f32(outWBx, wBx); v128_store_f32(outWBy, wBy); v128_store_f32(outWBz, wBz);

    for (int k = 0; k < 4; ++k) {
        if (!batch[k]) continue;
        if (sAs[k] && sAs[k]->im > 0.0f) {
            sAs[k]->v = {outVAx[k], outVAy[k], outVAz[k]};
            sAs[k]->w = {outWAx[k], outWAy[k], outWAz[k]};
        }
        if (sBs[k] && sBs[k]->im > 0.0f) {
            sBs[k]->v = {outVBx[k], outVBy[k], outVBz[k]};
            sBs[k]->w = {outWBx[k], outWBy[k], outWBz[k]};
        }
    }
}

void ContactConstraint::solveFastBatchSIMD(ContactSimdBatch& batch, bool writeBackImpulses) {
    // 4-wide Highway SIMD PGS normal + 2-axis coupled friction cone solve on pre-packed ContactSimdBatch.
    // Zero per-iteration gather of static contact/body constants!
    const int maxPts = batch.maxPts;
    if (maxPts == 0) return;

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

    V128 nx = v128_load_f32(batch.nx), ny = v128_load_f32(batch.ny), nz = v128_load_f32(batch.nz);
    V128 t1x = v128_load_f32(batch.t1x), t1y = v128_load_f32(batch.t1y), t1z = v128_load_f32(batch.t1z);
    V128 t2x = v128_load_f32(batch.t2x), t2y = v128_load_f32(batch.t2y), t2z = v128_load_f32(batch.t2z);
    V128 imA = v128_load_f32(batch.imA), imB = v128_load_f32(batch.imB);
    V128 iAxx = v128_load_f32(batch.iAxx), iAyy = v128_load_f32(batch.iAyy), iAzz = v128_load_f32(batch.iAzz);
    V128 iAxy = v128_load_f32(batch.iAxy), iAxz = v128_load_f32(batch.iAxz), iAyz = v128_load_f32(batch.iAyz);
    V128 iBxx = v128_load_f32(batch.iBxx), iByy = v128_load_f32(batch.iByy), iBzz = v128_load_f32(batch.iBzz);
    V128 iBxy = v128_load_f32(batch.iBxy), iBxz = v128_load_f32(batch.iBxz), iByz = v128_load_f32(batch.iByz);
    V128 sFric = v128_load_f32(batch.sFric), kFric = v128_load_f32(batch.kFric);

    V128 vAx = v128_load_f32(vAxA), vAy = v128_load_f32(vAyA), vAz = v128_load_f32(vAzA);
    V128 wAx = v128_load_f32(wAxA), wAy = v128_load_f32(wAyA), wAz = v128_load_f32(wAzA);
    V128 vBx = v128_load_f32(vBxA), vBy = v128_load_f32(vByA), vBz = v128_load_f32(vBzA);
    V128 wBx = v128_load_f32(wBxA), wBy = v128_load_f32(wByA), wBz = v128_load_f32(wBzA);

    const V128 vZero = v128_splat_f32(0.0f);
    const V128 vEps = v128_splat_f32(1e-12f);

    // Pass 1: Coupled 2-axis Coulomb friction cone across all manifold points
    if (batch.enableFriction) {
        for (int p = 0; p < maxPts; ++p) {
            V128 active = v128_gt_f32(v128_load_f32(batch.active[p]), vZero);
            V128 oldN = v128_load_f32(batch.normalImpulse[p]);
            V128 depth = v128_load_f32(batch.depth[p]);
            V128 fricMask = v128_and(active,
                v128_and(v128_ge_f32(depth, vZero),
                         v128_gt_f32(sFric, vZero)));
            if (!v128_any_true(fricMask)) continue;

            V128 rAx = v128_load_f32(batch.rAx[p]), rAy = v128_load_f32(batch.rAy[p]), rAz = v128_load_f32(batch.rAz[p]);
            V128 rBx = v128_load_f32(batch.rBx[p]), rBy = v128_load_f32(batch.rBy[p]), rBz = v128_load_f32(batch.rBz[p]);
            V128 tm1 = v128_load_f32(batch.tm1[p]), tm2 = v128_load_f32(batch.tm2[p]);
            V128 oldT1 = v128_load_f32(batch.tangentImpulse1[p]);
            V128 oldT2 = v128_load_f32(batch.tangentImpulse2[p]);

            V128 dvx = v128_sub_f32(v128_add_f32(vBx, v128_cross3_x(wBx, wBy, wBz, rBx, rBy, rBz)),
                                    v128_add_f32(vAx, v128_cross3_x(wAx, wAy, wAz, rAx, rAy, rAz)));
            V128 dvy = v128_sub_f32(v128_add_f32(vBy, v128_cross3_y(wBx, wBy, wBz, rBx, rBy, rBz)),
                                    v128_add_f32(vAy, v128_cross3_y(wAx, wAy, wAz, rAx, rAy, rAz)));
            V128 dvz = v128_sub_f32(v128_add_f32(vBz, v128_cross3_z(wBx, wBy, wBz, rBx, rBy, rBz)),
                                    v128_add_f32(vAz, v128_cross3_z(wAx, wAy, wAz, rAx, rAy, rAz)));

            V128 vt1 = v128_dot3_f32(dvx, dvy, dvz, t1x, t1y, t1z);
            V128 vt2 = v128_dot3_f32(dvx, dvy, dvz, t2x, t2y, t2z);
            V128 candT1 = v128_sub_f32(oldT1, v128_mul_f32(vt1, tm1));
            V128 candT2 = v128_sub_f32(oldT2, v128_mul_f32(vt2, tm2));

            V128 maxS = v128_mul_f32(sFric, oldN);
            V128 magSq = v128_add_f32(v128_mul_f32(candT1, candT1), v128_mul_f32(candT2, candT2));
            V128 over = v128_gt_f32(magSq, v128_mul_f32(maxS, maxS));
            V128 scale = v128_div_f32(v128_mul_f32(kFric, oldN), v128_sqrt_f32(v128_max_f32(magSq, vEps)));

            V128 clampedT1 = v128_select(over, v128_mul_f32(candT1, scale), candT1);
            V128 clampedT2 = v128_select(over, v128_mul_f32(candT2, scale), candT2);
            V128 newT1 = v128_select(fricMask, clampedT1, oldT1);
            V128 newT2 = v128_select(fricMask, clampedT2, oldT2);

            V128 applyT1 = v128_sub_f32(newT1, oldT1);
            V128 applyT2 = v128_sub_f32(newT2, oldT2);
            V128 Ptx = v128_add_f32(v128_mul_f32(t1x, applyT1), v128_mul_f32(t2x, applyT2));
            V128 Pty = v128_add_f32(v128_mul_f32(t1y, applyT1), v128_mul_f32(t2y, applyT2));
            V128 Ptz = v128_add_f32(v128_mul_f32(t1z, applyT1), v128_mul_f32(t2z, applyT2));

            vAx = v128_sub_f32(vAx, v128_mul_f32(Ptx, imA));
            vAy = v128_sub_f32(vAy, v128_mul_f32(Pty, imA));
            vAz = v128_sub_f32(vAz, v128_mul_f32(Ptz, imA));
            V128 dwAx, dwAy, dwAz;
            simdSymMat3Mul(iAxx, iAyy, iAzz, iAxy, iAxz, iAyz,
                           v128_cross3_x(rAx, rAy, rAz, Ptx, Pty, Ptz),
                           v128_cross3_y(rAx, rAy, rAz, Ptx, Pty, Ptz),
                           v128_cross3_z(rAx, rAy, rAz, Ptx, Pty, Ptz),
                           dwAx, dwAy, dwAz);
            wAx = v128_sub_f32(wAx, dwAx);
            wAy = v128_sub_f32(wAy, dwAy);
            wAz = v128_sub_f32(wAz, dwAz);

            vBx = v128_add_f32(vBx, v128_mul_f32(Ptx, imB));
            vBy = v128_add_f32(vBy, v128_mul_f32(Pty, imB));
            vBz = v128_add_f32(vBz, v128_mul_f32(Ptz, imB));
            V128 dwBx, dwBy, dwBz;
            simdSymMat3Mul(iBxx, iByy, iBzz, iBxy, iBxz, iByz,
                           v128_cross3_x(rBx, rBy, rBz, Ptx, Pty, Ptz),
                           v128_cross3_y(rBx, rBy, rBz, Ptx, Pty, Ptz),
                           v128_cross3_z(rBx, rBy, rBz, Ptx, Pty, Ptz),
                           dwBx, dwBy, dwBz);
            wBx = v128_add_f32(wBx, dwBx);
            wBy = v128_add_f32(wBy, dwBy);
            wBz = v128_add_f32(wBz, dwBz);

            v128_store_f32(batch.tangentImpulse1[p], newT1);
            v128_store_f32(batch.tangentImpulse2[p], newT2);
        }
    }

    // Pass 2: Normal impulses across all manifold points
    for (int p = 0; p < maxPts; ++p) {
        V128 active = v128_gt_f32(v128_load_f32(batch.active[p]), vZero);
        V128 rAx = v128_load_f32(batch.rAx[p]), rAy = v128_load_f32(batch.rAy[p]), rAz = v128_load_f32(batch.rAz[p]);
        V128 rBx = v128_load_f32(batch.rBx[p]), rBy = v128_load_f32(batch.rBy[p]), rBz = v128_load_f32(batch.rBz[p]);
        V128 nm = v128_load_f32(batch.nm[p]);
        V128 bias = v128_load_f32(batch.bias[p]);
        V128 oldN = v128_load_f32(batch.normalImpulse[p]);

        V128 dvx = v128_sub_f32(v128_add_f32(vBx, v128_cross3_x(wBx, wBy, wBz, rBx, rBy, rBz)),
                                v128_add_f32(vAx, v128_cross3_x(wAx, wAy, wAz, rAx, rAy, rAz)));
        V128 dvy = v128_sub_f32(v128_add_f32(vBy, v128_cross3_y(wBx, wBy, wBz, rBx, rBy, rBz)),
                                v128_add_f32(vAy, v128_cross3_y(wAx, wAy, wAz, rAx, rAy, rAz)));
        V128 dvz = v128_sub_f32(v128_add_f32(vBz, v128_cross3_z(wBx, wBy, wBz, rBx, rBy, rBz)),
                                v128_add_f32(vAz, v128_cross3_z(wAx, wAy, wAz, rAx, rAy, rAz)));
        V128 vn = v128_dot3_f32(dvx, dvy, dvz, nx, ny, nz);
        V128 dLambda = v128_mul_f32(v128_neg_f32(v128_add_f32(vn, bias)), nm);
        V128 newN = v128_max_f32(vZero, v128_add_f32(oldN, dLambda));
        V128 applyN = v128_select(active, v128_sub_f32(newN, oldN), vZero);

        V128 Pnx = v128_mul_f32(nx, applyN), Pny = v128_mul_f32(ny, applyN), Pnz = v128_mul_f32(nz, applyN);
        vAx = v128_sub_f32(vAx, v128_mul_f32(Pnx, imA));
        vAy = v128_sub_f32(vAy, v128_mul_f32(Pny, imA));
        vAz = v128_sub_f32(vAz, v128_mul_f32(Pnz, imA));
        V128 dwAx, dwAy, dwAz;
        simdSymMat3Mul(iAxx, iAyy, iAzz, iAxy, iAxz, iAyz,
                       v128_cross3_x(rAx, rAy, rAz, Pnx, Pny, Pnz),
                       v128_cross3_y(rAx, rAy, rAz, Pnx, Pny, Pnz),
                       v128_cross3_z(rAx, rAy, rAz, Pnx, Pny, Pnz),
                       dwAx, dwAy, dwAz);
        wAx = v128_sub_f32(wAx, dwAx);
        wAy = v128_sub_f32(wAy, dwAy);
        wAz = v128_sub_f32(wAz, dwAz);

        vBx = v128_add_f32(vBx, v128_mul_f32(Pnx, imB));
        vBy = v128_add_f32(vBy, v128_mul_f32(Pny, imB));
        vBz = v128_add_f32(vBz, v128_mul_f32(Pnz, imB));
        V128 dwBx, dwBy, dwBz;
        simdSymMat3Mul(iBxx, iByy, iBzz, iBxy, iBxz, iByz,
                       v128_cross3_x(rBx, rBy, rBz, Pnx, Pny, Pnz),
                       v128_cross3_y(rBx, rBy, rBz, Pnx, Pny, Pnz),
                       v128_cross3_z(rBx, rBy, rBz, Pnx, Pny, Pnz),
                       dwBx, dwBy, dwBz);
        wBx = v128_add_f32(wBx, dwBx);
        wBy = v128_add_f32(wBy, dwBy);
        wBz = v128_add_f32(wBz, dwBz);

        v128_store_f32(batch.normalImpulse[p], newN);
    }

    alignas(16) float outVAx[4], outVAy[4], outVAz[4], outWAx[4], outWAy[4], outWAz[4];
    alignas(16) float outVBx[4], outVBy[4], outVBz[4], outWBx[4], outWBy[4], outWBz[4];
    v128_store_f32(outVAx, vAx); v128_store_f32(outVAy, vAy); v128_store_f32(outVAz, vAz);
    v128_store_f32(outWAx, wAx); v128_store_f32(outWAy, wAy); v128_store_f32(outWAz, wAz);
    v128_store_f32(outVBx, vBx); v128_store_f32(outVBy, vBy); v128_store_f32(outVBz, vBz);
    v128_store_f32(outWBx, wBx); v128_store_f32(outWBy, wBy); v128_store_f32(outWBz, wBz);

    for (int k = 0; k < 4; ++k) {
        if (!batch.ptrs[k]) continue;
        if (batch.sA[k] && batch.sA[k]->im > 0.0f) {
            batch.sA[k]->v = {outVAx[k], outVAy[k], outVAz[k]};
            batch.sA[k]->w = {outWAx[k], outWAy[k], outWAz[k]};
        }
        if (batch.sB[k] && batch.sB[k]->im > 0.0f) {
            batch.sB[k]->v = {outVBx[k], outVBy[k], outVBz[k]};
            batch.sB[k]->w = {outWBx[k], outWBy[k], outWBz[k]};
        }
        if (writeBackImpulses) {
            ContactConstraint* c = batch.ptrs[k];
            for (int p = 0; p < c->pointCount; ++p) {
                c->points[p].normalImpulse = batch.normalImpulse[p][k];
                c->points[p].tangentImpulse1 = batch.tangentImpulse1[p][k];
                c->points[p].tangentImpulse2 = batch.tangentImpulse2[p][k];
            }
        }
    }
}
