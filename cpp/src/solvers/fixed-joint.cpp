#include "joint.h"
#include "body.h"
#include "solver-data.h"
#include "constants.h"
#include "simd-math.h"

namespace {
// The six rows constrain relative point velocity and relative angular velocity.
// Solve them as one block: independently solving translation and rotation
// converges very slowly for long arms relative to a payload's inertia.
bool buildInverse(const SolverData& a, const SolverData& b, Vec3 ra, Vec3 rb,
                  float inverse[6][8]) {
    double aug[6][12]{};
    auto addBody = [&](const SolverData& body, Vec3 r) {
        if (body.im <= 0) return;
        const auto& I = body.invI;
        const double tensor[3][3] = {{I.xx,I.xy,I.xz},{I.xy,I.yy,I.yz},{I.xz,I.yz,I.zz}};
        // Rows are r cross e_i and e_i. The sign of both rows reverses on A.
        const double J[6][3] = {{0,r.z,-r.y},{-r.z,0,r.x},{r.y,-r.x,0},
                                {1,0,0},{0,1,0},{0,0,1}};
        for (int i=0; i<6; ++i) {
            if (i<3) aug[i][i] += body.im;
            for (int k=0; k<3; ++k) {
                double t = 0;
                for (int l=0; l<3; ++l) t += J[i][l]*tensor[l][k];
                for (int j=0; j<6; ++j) aug[i][j] += t*J[j][k];
            }
        }
    };
    addBody(a,ra);
    addBody(b,rb);
    // J M^-1 J^T is positive definite when either body has finite mass
    // and inertia. Use double precision here to retain small COM terms.
    for (int i=0; i<6; ++i) aug[i][6+i] = 1;
    for (int i=0; i<6; ++i) {
        const double pivot = aug[i][i];
        if (!(pivot>0)) return false;
        for (int j=i; j<12; ++j) aug[i][j] /= pivot;
        for (int row=0; row<6; ++row) {
            if (row==i) continue;
            const double f = aug[row][i];
            for (int j=i; j<12; ++j) aug[row][j] -= f*aug[i][j];
        }
    }
    for (int i=0; i<6; ++i)
        for (int j=0; j<6; ++j)
            inverse[j][i] = static_cast<float>(aug[i][6+j]);
    return true;
}

template<bool simd>
JointReaction project(const float inverse[6][8], Vec3 linear, Vec3 angular) {
    const float rhs[6] = {linear.x,linear.y,linear.z,angular.x,angular.y,angular.z};
    float result[8]{};
    if constexpr (simd) {
        // Four independent output rows per vector. No reordering of joints.
        for (int row : {0,4}) {
            V128 sum = v128_splat_f32(0);
            for (int j=0; j<6; ++j) {
                sum = v128_add_f32(sum, v128_mul_f32(v128_load_f32(inverse[j]+row), v128_splat_f32(rhs[j])));
            }
            v128_store_f32(result+row, sum);
        }
    } else {
        for (int row=0; row<6; ++row)
            for (int j=0; j<6; ++j)
                result[row] += inverse[j][row]*rhs[j];
    }
    return {{result[0],result[1],result[2]}, {result[3],result[4],result[5]}};
}

void apply(SolverData& body, Vec3 arm, JointReaction change, float sign) {
    if (body.im <= 0) return;
    body.v += change.linear * (sign * body.im);
    body.w += (body.invI * (arm.cross(change.linear) + change.angular)) * sign;
}
}

FixedJoint::FixedJoint(int id, Body* a, Body* b, Vec3 anchorA, Vec3 anchorB)
    : Joint(id,a,b), localAnchorA(anchorA), localAnchorB(anchorB),
      refRelQuat((a->getOrientation().conjugate()*b->getOrientation()).normalized()) {}

void FixedJoint::preSolve(float) {
    auto& a = *static_cast<SolverData*>(context.a);
    auto& b = *static_cast<SolverData*>(context.b);
    rA = bodyA->getOrientation().rotate(localAnchorA);
    rB = bodyB->getOrientation().rotate(localAnchorB);
    if (!buildInverse(a,b,rA,rB,inverse)) {
        for (auto& col : inverse) for (float& item : col) item = 0;
        clearAccumulatedImpulse();
        return;
    }
    apply(a,rA,impulse,-1);
    apply(b,rB,impulse,1);
}

template<bool simd>
void FixedJoint::solveVelocity() {
    auto& a = *static_cast<SolverData*>(context.a);
    auto& b = *static_cast<SolverData*>(context.b);
    const Vec3 relative = (a.v + a.w.cross(rA)) - (b.v + b.w.cross(rB));
    const JointReaction delta = project<simd>(inverse,relative,a.w-b.w);
    impulse.linear += delta.linear;
    impulse.angular += delta.angular;
    apply(a,rA,delta,-1);
    apply(b,rB,delta,1);
}

void FixedJoint::solve() { solveVelocity<false>(); }
void FixedJoint::solveFast() { solveVelocity<true>(); }

void FixedJoint::solvePosition() {
    const Quat qa = bodyA->getOrientation(), qb = bodyB->getOrientation();
    const Vec3 ra = qa.rotate(localAnchorA), rb = qb.rotate(localAnchorB);
    const Vec3 offset = (bodyA->getPosition()+ra) - (bodyB->getPosition()+rb);
    const Quat error = qa*refRelQuat*qb.conjugate();
    const Vec3 rotation = Vec3{error.x,error.y,error.z} * (error.w < 0 ? -2.f : 2.f);
    if (offset.magnitudeSquared()+rotation.magnitudeSquared() < 1e-12f) return;
    // Refresh the block for the current orientation without modifying the
    // warm-start cache or reporting geometric corrections as physical loads.
    float K[6][8]{};
    if (!buildInverse(bodyA->getSolverData(),bodyB->getSolverData(),ra,rb,K)) return;
    const auto correction = project<true>(K,offset,rotation);
    auto move = [&](Body* body, Quat q, Vec3 arm, float sign) {
        const float im = body->getInverseMass();
        if (im <= 0) return;
        const Vec3 angular = body->getWorldInverseInertia() *
                             (arm.cross(correction.linear) + correction.angular);
        body->setPositionInternal(body->getPosition() + correction.linear * (im*sign*BAUMGARTE_FACTOR));
        body->setOrientationInternal(q.integrate(angular,sign*BAUMGARTE_FACTOR));
    };
    move(bodyA,qa,ra,-1);
    move(bodyB,qb,rb,1);
}
