#pragma once

#include <cstdint>
#include "debug.h"
#include "vec3.h"
#include "quat.h"
#include "mat3.h"
#include "aabb.h"
#include "constants.h"

class Body;
class World;
struct BvhNode;
struct CollisionProperties;

struct MassData3D {
    float mass = 0.0f;
    Vec3 inertiaDiag = {0.0f, 0.0f, 0.0f}; // Diagonal inertia about fixture local origin
    SymMat3 inertiaCom = {};               // Full symmetric 3x3 inertia tensor about local center of mass
    Vec3 center = {0.0f, 0.0f, 0.0f};      // Local center of mass
};

class Fixture {
    friend struct SnapshotArchive;
    Fixture(World& w, int id, int index, Body* b) : id(id), body(b), world(w), worldIndex(index) {}
public:
    int id;
    Body* body;
    World& world;
    int worldIndex = -1;

    ObjectShape shape = ObjectShape::SPHERE;
    int shapeHandle = -1; // Index into World::shapePool for ConvexHull / Mesh / Heightfield
    Aabb aabb;
    int32_t bvhNode = -1;

    Fixture(World& world, int id, int worldIndex, Body* body, emscripten_val options);
    ~Fixture();

    void updateAabb();
    Aabb computeAabb() const;
    bool testPoint(float x, float y, float z) const;

    // SoA accessors
    Vec3 getLocalPosition() const;
    Quat getLocalOrientation() const;
    Vec3 getHalfExtents() const;
    float getRadius() const;
    float getHalfHeight() const;
    float getRestitution() const;
    float getStaticFriction() const;
    float getKineticFriction() const;
    float getDensity() const;
    uint32_t getCategoryBits() const;
    uint32_t getMaskBits() const;
    uint32_t getSystemCategory() const;
    MassData3D getMassData() const;

    void setCategoryBits(uint32_t bits);
    void setMaskBits(uint32_t bits);
    void setDensity(float density);
    void setSensor(bool isSensor);
    bool isSensor() const;
    bool wantsEvents() const;
    void setSensorContacts(bool enabled);
    bool getSensorContacts() const;

    CollisionProperties getCollisionProperties() const;
};
