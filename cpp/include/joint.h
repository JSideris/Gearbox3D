#pragma once

#include "vec3.h"

class Body;

enum class JointType {
    UNKNOWN = 0,
    HINGE = 1,
    BALL_SOCKET = 2,
    DISTANCE = 3,
    SPRING = 4,
    SLIDER = 5,
    GEAR = 6
};

// Base 3D constraint stub mirroring Gearbox2D's Joint interface.
class Joint {
public:
    int id;
    Body* bodyA;
    Body* bodyB;
    bool inIsland = false;

    struct SolverContext {
        void* a = nullptr;
        void* b = nullptr;
        void* c = nullptr;
        void* d = nullptr;
    } context;

    Joint(int id, Body* a, Body* b) : id(id), bodyA(a), bodyB(b) {}
    virtual ~Joint() = default;

    virtual JointType getType() const = 0;
    virtual void preSolve(float dt) = 0;
    virtual void solve() = 0;
    virtual void solveFast() = 0;
    virtual void solvePosition() = 0;

    virtual Vec3 getReactionForce(float invDt) const { (void)invDt; return {}; }
    virtual Vec3 getReactionTorque(float invDt) const { (void)invDt; return {}; }

    virtual void setLength(float) {}
    virtual float getLength() const { return 0.0f; }

    virtual void setFrequencyHz(float) {}
    virtual float getFrequencyHz() const { return 0.0f; }

    virtual void setDampingRatio(float) {}
    virtual float getDampingRatio() const { return 0.0f; }

    virtual void setRatio(float) {}
    virtual float getRatio() const { return 0.0f; }

    virtual void setLocalAnchorA(Vec3) {}
    virtual Vec3 getLocalAnchorA() const { return {}; }
    virtual void setLocalAnchorB(Vec3) {}
    virtual Vec3 getLocalAnchorB() const { return {}; }

    virtual bool isConnectedTo(Body* body) const {
        return bodyA == body || bodyB == body;
    }

    virtual void clearAccumulatedImpulse() {}
};

class HingeJoint : public Joint {
public:
    Vec3 localAnchorA, localAnchorB;
    Vec3 localAxisA, localAxisB;

    HingeJoint(int id, Body* a, Body* b, Vec3 anchorA, Vec3 anchorB, Vec3 axisA, Vec3 axisB);
    JointType getType() const override { return JointType::HINGE; }
    void preSolve(float dt) override;
    void solve() override;
    void solveFast() override;
    void solvePosition() override;
    void setLocalAnchorA(Vec3 a) override { localAnchorA = a; }
    Vec3 getLocalAnchorA() const override { return localAnchorA; }
    void setLocalAnchorB(Vec3 b) override { localAnchorB = b; }
    Vec3 getLocalAnchorB() const override { return localAnchorB; }
};

class BallSocketJoint : public Joint {
public:
    Vec3 localAnchorA, localAnchorB;

    BallSocketJoint(int id, Body* a, Body* b, Vec3 anchorA, Vec3 anchorB);
    JointType getType() const override { return JointType::BALL_SOCKET; }
    void preSolve(float dt) override;
    void solve() override;
    void solveFast() override;
    void solvePosition() override;
    void setLocalAnchorA(Vec3 a) override { localAnchorA = a; }
    Vec3 getLocalAnchorA() const override { return localAnchorA; }
    void setLocalAnchorB(Vec3 b) override { localAnchorB = b; }
    Vec3 getLocalAnchorB() const override { return localAnchorB; }
};

class DistanceJoint : public Joint {
public:
    Vec3 localAnchorA, localAnchorB;
    float length;

    DistanceJoint(int id, Body* a, Body* b, Vec3 anchorA, Vec3 anchorB, float length);
    JointType getType() const override { return JointType::DISTANCE; }
    void preSolve(float dt) override;
    void solve() override;
    void solveFast() override;
    void solvePosition() override;
    void setLength(float l) override { length = l; }
    float getLength() const override { return length; }
    void setLocalAnchorA(Vec3 a) override { localAnchorA = a; }
    Vec3 getLocalAnchorA() const override { return localAnchorA; }
    void setLocalAnchorB(Vec3 b) override { localAnchorB = b; }
    Vec3 getLocalAnchorB() const override { return localAnchorB; }
};

class SpringJoint : public Joint {
public:
    Vec3 localAnchorA, localAnchorB;
    float length;
    float frequencyHz;
    float dampingRatio;

    SpringJoint(int id, Body* a, Body* b, Vec3 anchorA, Vec3 anchorB, float length, float freqHz, float damping);
    JointType getType() const override { return JointType::SPRING; }
    void preSolve(float dt) override;
    void solve() override;
    void solveFast() override;
    void solvePosition() override;
    void setLength(float l) override { length = l; }
    float getLength() const override { return length; }
    void setFrequencyHz(float f) override { frequencyHz = f; }
    float getFrequencyHz() const override { return frequencyHz; }
    void setDampingRatio(float d) override { dampingRatio = d; }
    float getDampingRatio() const override { return dampingRatio; }
    void setLocalAnchorA(Vec3 a) override { localAnchorA = a; }
    Vec3 getLocalAnchorA() const override { return localAnchorA; }
    void setLocalAnchorB(Vec3 b) override { localAnchorB = b; }
    Vec3 getLocalAnchorB() const override { return localAnchorB; }
};

class SliderJoint : public Joint {
public:
    Vec3 localAnchorA, localAnchorB;
    Vec3 localAxisA;

    SliderJoint(int id, Body* a, Body* b, Vec3 anchorA, Vec3 anchorB, Vec3 axisA);
    JointType getType() const override { return JointType::SLIDER; }
    void preSolve(float dt) override;
    void solve() override;
    void solveFast() override;
    void solvePosition() override;
};

class GearJoint : public Joint {
public:
    Joint* joint1;
    Joint* joint2;
    float ratio;

    GearJoint(int id, Joint* j1, Joint* j2, float ratio);
    JointType getType() const override { return JointType::GEAR; }
    void preSolve(float dt) override;
    void solve() override;
    void solveFast() override;
    void solvePosition() override;
    void setRatio(float r) override { ratio = r; }
    float getRatio() const override { return ratio; }
};
