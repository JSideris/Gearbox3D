#include "joint.h"
#include "body.h"

// Stubs for 3D constraints. Each will implement single-pass PGS velocity + position
// resolution matching Gearbox2D's interleave solver policy (joints -> contacts -> springs).

HingeJoint::HingeJoint(int id, Body* a, Body* b, Vec3 anchorA, Vec3 anchorB, Vec3 axisA, Vec3 axisB)
    : Joint(id, a, b), localAnchorA(anchorA), localAnchorB(anchorB),
      localAxisA(axisA.normalized()), localAxisB(axisB.normalized()) {}
void HingeJoint::preSolve(float) {}
void HingeJoint::solve() {}
void HingeJoint::solveFast() {}
void HingeJoint::solvePosition() {}

BallSocketJoint::BallSocketJoint(int id, Body* a, Body* b, Vec3 anchorA, Vec3 anchorB)
    : Joint(id, a, b), localAnchorA(anchorA), localAnchorB(anchorB) {}
void BallSocketJoint::preSolve(float) {}
void BallSocketJoint::solve() {}
void BallSocketJoint::solveFast() {}
void BallSocketJoint::solvePosition() {}

DistanceJoint::DistanceJoint(int id, Body* a, Body* b, Vec3 anchorA, Vec3 anchorB, float length)
    : Joint(id, a, b), localAnchorA(anchorA), localAnchorB(anchorB), length(length) {}
void DistanceJoint::preSolve(float) {}
void DistanceJoint::solve() {}
void DistanceJoint::solveFast() {}
void DistanceJoint::solvePosition() {}

SpringJoint::SpringJoint(int id, Body* a, Body* b, Vec3 anchorA, Vec3 anchorB, float length, float freqHz, float damping)
    : Joint(id, a, b), localAnchorA(anchorA), localAnchorB(anchorB),
      length(length), frequencyHz(freqHz), dampingRatio(damping) {}
void SpringJoint::preSolve(float) {}
void SpringJoint::solve() {}
void SpringJoint::solveFast() {}
void SpringJoint::solvePosition() {}

SliderJoint::SliderJoint(int id, Body* a, Body* b, Vec3 anchorA, Vec3 anchorB, Vec3 axisA)
    : Joint(id, a, b), localAnchorA(anchorA), localAnchorB(anchorB), localAxisA(axisA.normalized()) {}
void SliderJoint::preSolve(float) {}
void SliderJoint::solve() {}
void SliderJoint::solveFast() {}
void SliderJoint::solvePosition() {}

GearJoint::GearJoint(int id, Joint* j1, Joint* j2, float ratio)
    : Joint(id, j1 ? j1->bodyA : nullptr, j2 ? j2->bodyA : nullptr),
      joint1(j1), joint2(j2), ratio(ratio) {}
void GearJoint::preSolve(float) {}
void GearJoint::solve() {}
void GearJoint::solveFast() {}
void GearJoint::solvePosition() {}
