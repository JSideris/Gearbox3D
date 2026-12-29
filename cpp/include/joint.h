#pragma once

#include "vec3.h"
#include "quat.h"

class Body;
struct SolverData;
class SpringJoint;

struct alignas(16) SpringSimdBatch {
    alignas(16) float rAx[4] = {}, rAy[4] = {}, rAz[4] = {};
    alignas(16) float rBx[4] = {}, rBy[4] = {}, rBz[4] = {};
    alignas(16) float ax[4] = {}, ay[4] = {}, az[4] = {};
    alignas(16) float imA[4] = {}, imB[4] = {};
    alignas(16) float iAxx[4] = {}, iAyy[4] = {}, iAzz[4] = {}, iAxy[4] = {}, iAxz[4] = {}, iAyz[4] = {};
    alignas(16) float iBxx[4] = {}, iByy[4] = {}, iBzz[4] = {}, iBxy[4] = {}, iBxz[4] = {}, iByz[4] = {};
    alignas(16) float effectiveMass[4] = {};
    alignas(16) float gamma[4] = {};
    alignas(16) float bias[4] = {};
    alignas(16) float accumulatedImpulse[4] = {};

    SpringJoint* ptrs[4] = {nullptr, nullptr, nullptr, nullptr};
    SolverData* sA[4] = {nullptr, nullptr, nullptr, nullptr};
    SolverData* sB[4] = {nullptr, nullptr, nullptr, nullptr};
    int count = 0;
};

enum class JointType {
    UNKNOWN = 0,
    HINGE = 1,
    BALL_SOCKET = 2,
    DISTANCE = 3,
    SPRING = 4,
    SLIDER = 5,
    GEAR = 6,
    FIXED = 7
};

// Net physical impulses on body B at its anchor, in world axes. Angular
// excludes the lever arm of the linear component.
struct JointReaction {
    Vec3 linear{};
    Vec3 angular{};
};

// Controller parameters and last-step measurements for driven axes.
// startRate is transient and is sampled before external loads or warm starts.
struct MotorDrive {
    bool servo = false;
    float target = 0, maxSpeed = 0;
    float startRate = 0, stepWork = 0;
    bool stalled = false;

    float command(float position, float dt, float effectiveMass, float effort) const;
    void record(float rate, float impulse, float commandRate, float maxImpulse);
};

// Wire values mirrored by JointBreakMode in TypeScript.
enum class JointBreakMode { Force, Torque, Impulse, AngularImpulse };

struct JointBreakEvent {
    int jointId, mode;
    float measuredLoad, limit;
    float timeOffset, duration; // seconds from step start and sample length
    bool autoRemove;
};

struct JointBreakLimits {
    float force = -1, torque = -1, impulse = -1, angularImpulse = -1;
    bool autoRemove = false;
    bool triggered = false;
    bool valid() const;
};

// Base 3D constraint mirroring Gearbox2D's Joint interface.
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

    // Keep the public reading separate from the per-solve warm-start cache.
    JointBreakLimits breakLimits{};
    bool setBreakLimits(float force, float torque, float impulse, float angularImpulse, bool autoRemove);

    JointReaction stepReaction{};
    Vec3 stepMotorImpulse{}, stepLimitImpulse{};
    virtual MotorDrive* motorDrive() { return nullptr; }
    virtual void sampleMotorStart() {}
    virtual void recordMotorWork() {}
    void setServo(float target, float maxSpeed, float maxEffort, bool enabled = true);
    float getMotorWork() { auto* m = motorDrive(); return m ? m->stepWork : 0.f; }
    bool isMotorStalled() { auto* m = motorDrive(); return m && m->stalled; }
    void clearReactions() {
        stepReaction = {};
        stepMotorImpulse = stepLimitImpulse = {};
        if (auto* m = motorDrive()) {
            m->stepWork = 0;
            m->stalled = false;
        }
    }
    virtual JointReaction intervalMotorReaction() const { return {}; }
    virtual JointReaction intervalLimitReaction() const { return {}; }
    Vec3 getMotorForce(float invDt) const { return getType() == JointType::SLIDER ? stepMotorImpulse * invDt : Vec3{}; }
    Vec3 getMotorTorque(float invDt) const { return getType() == JointType::HINGE ? stepMotorImpulse * invDt : Vec3{}; }
    Vec3 getLimitForce(float invDt) const { return getType() == JointType::SLIDER ? stepLimitImpulse * invDt : Vec3{}; }
    Vec3 getLimitTorque(float invDt) const { return getType() == JointType::HINGE ? stepLimitImpulse * invDt : Vec3{}; }
    virtual JointReaction intervalReaction() const = 0;
    Vec3 getReactionForce(float invDt) const { return stepReaction.linear * invDt; }
    Vec3 getReactionTorque(float invDt) const { return stepReaction.angular * invDt; }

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

    virtual void setLimits(float lower, float upper, bool enabled = true) {
        (void)lower; (void)upper; (void)enabled;
    }
    virtual void setMotor(float speed, float maxEffort, bool enabled = true) {
        (void)speed; (void)maxEffort; (void)enabled;
    }
    virtual float getJointAngle() const { return 0.0f; }
    virtual float getJointTranslation() const { return 0.0f; }

    virtual bool isConnectedTo(Body* body) const {
        return bodyA == body || bodyB == body;
    }

    virtual void clearAccumulatedImpulse() {}
};

class HingeJoint : public Joint {
public:
    Vec3 localAnchorA, localAnchorB;
    Vec3 localAxisA, localAxisB;
    Quat refRelQuat = Quat::identity();

    // Limits & motor
    bool enableLimit = false;
    float lowerAngle = 0.0f;
    float upperAngle = 0.0f;
    MotorDrive drive;
    MotorDrive* motorDrive() override { return &drive; }
    void sampleMotorStart() override;
    void recordMotorWork() override;
    bool enableMotor = false;
    float motorSpeed = 0.0f;
    float maxMotorTorque = 0.0f;

    // Solver cache
    Vec3 rA{}, rB{};
    Vec3 worldAxisA{0, 1, 0}, worldAxisB{0, 1, 0};
    Vec3 perp1{1, 0, 0}, perp2{0, 0, 1};
    float kLinearInv[9] = {};
    float angMassInv[3] = {0.0f, 0.0f, 0.0f}; // Coupled 2x2 symmetric inverse effective mass [M00, M01, M11]
    float axisAngMass = 0.0f;
    Vec3 linearImpulse{};
    float angImpulse1 = 0.0f, angImpulse2 = 0.0f;
    float motorImpulse = 0.0f;
    float limitImpulse = 0.0f;
    int limitState = 0; // 0 = inactive, -1 = at lower, +1 = at upper
    float currentDt = 1.0f / 60.0f;
    float prevRawAngle = 0.0f;
    float unwrappedAngle = 0.0f;

    HingeJoint(int id, Body* a, Body* b, Vec3 anchorA, Vec3 anchorB, Vec3 axisA, Vec3 axisB);
    JointType getType() const override { return JointType::HINGE; }
    void preSolve(float dt) override;
    void solve() override;
    void solveFast() override;
    void solvePosition() override;
    JointReaction intervalReaction() const override {
        return {linearImpulse, perp1 * angImpulse1 + perp2 * angImpulse2 + worldAxisA * (motorImpulse + limitImpulse)};
    }
    void setLocalAnchorA(Vec3 a) override { localAnchorA = a; }
    Vec3 getLocalAnchorA() const override { return localAnchorA; }
    void setLocalAnchorB(Vec3 b) override { localAnchorB = b; }
    Vec3 getLocalAnchorB() const override { return localAnchorB; }
    void clearAccumulatedImpulse() override {
        linearImpulse = {};
        angImpulse1 = angImpulse2 = motorImpulse = limitImpulse = 0.0f;
    }

    JointReaction intervalMotorReaction() const override { return {{}, worldAxisA * motorImpulse}; }
    JointReaction intervalLimitReaction() const override { return {{}, worldAxisA * limitImpulse}; }
    float computeRawAngle() const;
    float getJointAngle() const override;
    void setLimits(float lower, float upper, bool enabled = true) override {
        lowerAngle = lower; upperAngle = upper; enableLimit = enabled;
    }
    void setMotor(float speed, float maxTorque, bool enabled = true) override {
        drive.servo = false;
        motorSpeed = speed; maxMotorTorque = maxTorque; enableMotor = enabled;
    }
};

class FixedJoint final : public Joint {
public:
    Vec3 localAnchorA, localAnchorB;
    Quat refRelQuat;
    JointReaction impulse{};

    FixedJoint(int id, Body* a, Body* b, Vec3 anchorA, Vec3 anchorB);
    JointType getType() const override { return JointType::FIXED; }
    void preSolve(float dt) override;
    void solve() override;
    void solveFast() override;
    void solvePosition() override;
    JointReaction intervalReaction() const override { return impulse; }
    void setLocalAnchorA(Vec3 a) override { localAnchorA = a; }
    Vec3 getLocalAnchorA() const override { return localAnchorA; }
    void setLocalAnchorB(Vec3 b) override { localAnchorB = b; }
    Vec3 getLocalAnchorB() const override { return localAnchorB; }
    void clearAccumulatedImpulse() override { impulse = {}; }

private:
    Vec3 rA{}, rB{};
    alignas(16) float inverse[6][8]{}; // Columns padded for two SIMD loads.
    template<bool simd> void solveVelocity();
};

class BallSocketJoint : public Joint {
public:
    Vec3 localAnchorA, localAnchorB;
    Vec3 rA{}, rB{};
    float kLinearInv[9] = {};
    Vec3 accumulatedImpulse{};

    BallSocketJoint(int id, Body* a, Body* b, Vec3 anchorA, Vec3 anchorB);
    JointType getType() const override { return JointType::BALL_SOCKET; }
    void preSolve(float dt) override;
    void solve() override;
    void solveFast() override;
    void solvePosition() override;
    JointReaction intervalReaction() const override { return {accumulatedImpulse, {}}; }
    void setLocalAnchorA(Vec3 a) override { localAnchorA = a; }
    Vec3 getLocalAnchorA() const override { return localAnchorA; }
    void setLocalAnchorB(Vec3 b) override { localAnchorB = b; }
    Vec3 getLocalAnchorB() const override { return localAnchorB; }
    void clearAccumulatedImpulse() override { accumulatedImpulse = {}; }
};

class DistanceJoint : public Joint {
public:
    Vec3 localAnchorA, localAnchorB;
    float length;
    Vec3 rA{}, rB{}, axis{1, 0, 0};
    float effectiveMass = 0.0f;
    float accumulatedImpulse = 0.0f;

    DistanceJoint(int id, Body* a, Body* b, Vec3 anchorA, Vec3 anchorB, float length);
    JointType getType() const override { return JointType::DISTANCE; }
    void preSolve(float dt) override;
    void solve() override;
    void solveFast() override;
    void solvePosition() override;
    JointReaction intervalReaction() const override { return {axis * accumulatedImpulse, {}}; }
    void setLength(float l) override { length = l; }
    float getLength() const override { return length; }
    void setLocalAnchorA(Vec3 a) override { localAnchorA = a; }
    Vec3 getLocalAnchorA() const override { return localAnchorA; }
    void setLocalAnchorB(Vec3 b) override { localAnchorB = b; }
    Vec3 getLocalAnchorB() const override { return localAnchorB; }
    void clearAccumulatedImpulse() override { accumulatedImpulse = 0.0f; }
};

class SpringJoint : public Joint {
public:
    Vec3 localAnchorA, localAnchorB;
    float length;
    float frequencyHz;
    float dampingRatio;
    Vec3 rA{}, rB{}, axis{1, 0, 0};
    float effectiveMass = 0.0f;
    float gamma = 0.0f;
    float bias = 0.0f;
    float accumulatedImpulse = 0.0f;

    SpringJoint(int id, Body* a, Body* b, Vec3 anchorA, Vec3 anchorB, float length, float freqHz, float damping);
    JointType getType() const override { return JointType::SPRING; }
    void preSolve(float dt) override;
    void solve() override;
    void solveFast() override;
    void solvePosition() override;
    JointReaction intervalReaction() const override { return {axis * accumulatedImpulse, {}}; }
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
    void clearAccumulatedImpulse() override { accumulatedImpulse = 0.0f; }

    static void preSolveSIMD(SpringJoint** batch, float dt);
    static void solveFastSIMD(SpringJoint** batch);
    static void preSolveBatchSIMD(SpringSimdBatch& batch, float dt);
    static void solveFastBatchSIMD(SpringSimdBatch& batch, bool writeBackImpulses = true);
};

class SliderJoint : public Joint {
public:
    Vec3 localAnchorA, localAnchorB;
    Vec3 localAxisA;
    Quat refRelQuat = Quat::identity();

    bool enableLimit = false;
    float lowerTranslation = 0.0f;
    float upperTranslation = 0.0f;
    MotorDrive drive;
    MotorDrive* motorDrive() override { return &drive; }
    void sampleMotorStart() override;
    void recordMotorWork() override;
    bool enableMotor = false;
    float motorSpeed = 0.0f;
    float maxMotorForce = 0.0f;

    Vec3 rA{}, rB{};
    Vec3 worldAxis{1, 0, 0}, perp1{0, 1, 0}, perp2{0, 0, 1};
    float linMass1 = 0.0f, linMass2 = 0.0f, axisMass = 0.0f;
    float angMassInv[9] = {};
    float linImpulse1 = 0.0f, linImpulse2 = 0.0f;
    float motorImpulse = 0.0f, limitImpulse = 0.0f;
    Vec3 angImpulse{};
    int limitState = 0;
    float currentDt = 1.0f / 60.0f;

    SliderJoint(int id, Body* a, Body* b, Vec3 anchorA, Vec3 anchorB, Vec3 axisA);
    JointType getType() const override { return JointType::SLIDER; }
    void preSolve(float dt) override;
    void solve() override;
    void solveFast() override;
    void solvePosition() override;
    JointReaction intervalReaction() const override {
        return {perp1 * linImpulse1 + perp2 * linImpulse2 + worldAxis * (motorImpulse + limitImpulse), angImpulse};
    }
    void setLocalAnchorA(Vec3 a) override { localAnchorA = a; }
    void setLocalAnchorB(Vec3 b) override { localAnchorB = b; }
    Vec3 getLocalAnchorA() const override { return localAnchorA; }
    Vec3 getLocalAnchorB() const override { return localAnchorB; }
    void clearAccumulatedImpulse() override {
        linImpulse1 = linImpulse2 = motorImpulse = limitImpulse = 0.0f;
        angImpulse = {};
    }

    JointReaction intervalMotorReaction() const override { return {worldAxis * motorImpulse, {}}; }
    JointReaction intervalLimitReaction() const override { return {worldAxis * limitImpulse, {}}; }
    float getJointTranslation() const override;
    void setLimits(float lower, float upper, bool enabled = true) override {
        lowerTranslation = lower; upperTranslation = upper; enableLimit = enabled;
    }
    void setMotor(float speed, float maxForce, bool enabled = true) override {
        drive.servo = false;
        motorSpeed = speed; maxMotorForce = maxForce; enableMotor = enabled;
    }
};

class GearJoint : public Joint {
public:
    Joint* joint1;
    Joint* joint2;
    float ratio;
    float constant = 0.0f;

    Body* bodyC = nullptr;
    Body* bodyD = nullptr;
    Vec3 j1LinA{}, j1AngA{}, j1LinB{}, j1AngB{};
    Vec3 j2LinC{}, j2AngC{}, j2LinD{}, j2AngD{};
    float effectiveMass = 0.0f;
    float accumulatedImpulse = 0.0f;

    GearJoint(int id, Joint* j1, Joint* j2, float ratio);
    JointType getType() const override { return JointType::GEAR; }
    void preSolve(float dt) override;
    void solve() override;
    void solveFast() override;
    void solvePosition() override;
    // Report the first port on joint1.bodyB. A slider transmits linear
    // impulse at the anchor, so its r x J term is not a separate couple.
    JointReaction intervalReaction() const override {
        return {j1LinB * accumulatedImpulse,
                joint1->getType() == JointType::HINGE ? j1AngB * accumulatedImpulse : Vec3{}};
    }
    Vec3 getLocalAnchorA() const override { return joint1->getLocalAnchorA(); }
    Vec3 getLocalAnchorB() const override { return joint1->getLocalAnchorB(); }
    void setRatio(float r) override { ratio = r; }
    float getRatio() const override { return ratio; }
    bool isConnectedTo(Body* body) const override {
        return bodyA == body || bodyB == body || bodyC == body || bodyD == body;
    }
    void clearAccumulatedImpulse() override { accumulatedImpulse = 0.0f; }
};
