#pragma once

#include <vector>
#include <cstdint>
#include "debug.h"
#include "vec3.h"
#include "quat.h"
#include "mat3.h"
#include "constants.h"
#include "solver-data.h"

class World;
class Fixture;
class Joint;

class Body {
    friend struct SnapshotArchive;
    Body(World& w, int id, int index) : id(id), world(w), worldIndex(index) {}
private:
    std::vector<Body*> contacts;

public:
    std::vector<int> _disabledBodyIds;
    std::vector<Joint*> joints;
    int id;
    World& world;
    int worldIndex = -1;
    ObjectType type = ObjectType::DYNAMIC_OBJECT;
    std::vector<Fixture*> fixtures;

    // Sleep state (mirrors Gearbox2D)
    bool isSleeping = false;
    bool isEnabled() const;
    void setEnabled(bool enabled);
    bool getCCDEnabled() const;
    void setCCDEnabled(bool enabled);
    bool canSleep = true;
    float sleepTimeRequired = 1.0f;
    float timeSinceWake = 1e9f;
    bool sleptOnSupport = false;
    bool sleptOnWorldContact = false;

    Body(World& world, int id, int worldIndex, emscripten_val options);
    ~Body();

    // Position
    float getX() const;
    void setX(float x);
    float getY() const;
    void setY(float y);
    float getZ() const;
    void setZ(float z);
    Vec3 getPosition() const;
    void setPosition(const Vec3& p);
    void setPositionInternal(const Vec3& p);

    // Orientation quaternion
    float getQx() const;
    float getQy() const;
    float getQz() const;
    float getQw() const;
    Quat getOrientation() const;
    void setOrientation(float qx, float qy, float qz, float qw);
    void setOrientation(const Quat& q);
    void setOrientationInternal(const Quat& q);

    // Linear & angular velocity
    Vec3 getVelocity() const;
    void setVelocity(const Vec3& v);
    void setVelocityInternal(const Vec3& v);
    Vec3 getAngularVelocity() const;
    void setAngularVelocity(const Vec3& w);
    void setAngularVelocityInternal(const Vec3& w);
    Vec3 getForceVelocity() const;

    // Mass & inertia tensor
    float getMass() const;
    void setMass(float m);
    bool setMassProperties(float mass, Vec3 centerOfMass, SymMat3 inertiaTensor);
    float getInverseMass() const;
    Vec3 getLocalInverseInertia() const;
    SymMat3 getLocalInverseInertiaTensor() const;
    void setLocalInverseInertiaTensor(const SymMat3& tensor);
    SymMat3 getWorldInverseInertia() const;
    void updateWorldInverseInertia();
    void recomputeMassProperties();

    // Dynamics params
    float getGravityScale() const;
    void setGravityScale(float s);
    float getLinearDamping() const;
    void setLinearDamping(float d);
    float getAngularDamping() const;
    void setAngularDamping(float d);

    // Sleep & flags
    float getSleepTimer() const;
    void setSleepTimer(float t);
    bool wantsEvents() const;
    int getId() const { return id; }

    // Forces, torques, impulses (queued into SoA next-step buffers)
    void applyForce(float fx, float fy, float fz);
    void applyForce(const Vec3& force);
    void applyTorque(float tx, float ty, float tz);
    void applyTorque(const Vec3& torque);
    void applyImpulse(float ix, float iy, float iz, float px = 0.0f, float py = 0.0f, float pz = 0.0f);
    void applyAngularImpulse(float ix, float iy, float iz);

    // Coordinate conversions
    Vec3 localToWorld(const Vec3& localPoint) const;
    Vec3 worldToLocal(const Vec3& worldPoint) const;

    // Lifecycle & sleep
    void sleep();
    void wakeUp();
    void forceWakeUp();
    void addContact(Body* other);
    void removeContact(Body* other);
    void clearContacts() { contacts.clear(); }
    const std::vector<Body*>& getContacts() const { return contacts; }
    int getContactCount() const { return static_cast<int>(contacts.size()); }
    void recomputeAabb();

    // Solver interface
    SolverData getSolverData() const;
    void setSolverData(const SolverData& data);

    // Fixtures & collision filtering
    void addFixture(Fixture* fixture, bool recomputeMass = true);
    void setCategoryBits(uint32_t bits);
    void setMaskBits(uint32_t bits);
    void disableCollisionWith(int otherId);
    void enableCollisionWith(int otherId);
    bool isCollisionDisabledWith(int otherId) const;
};
