#pragma once

#include <unordered_map>
#include <map>
#include <unordered_set>
#include <vector>
#include <array>
#include <utility>
#include <memory>

#ifdef GEARBOX_MT
#include <mutex>
#include "thread-pool.h"
#endif

#include "debug.h"
#include "constants.h"
#include "vec3.h"
#include "quat.h"
#include "mat3.h"
#include "aabb.h"
#include "simd-math.h"
#include "solver-data.h"
#include "shape-pool.h"
#include "bvh.h"
#include "contact-constraint.h"
#include "collision-solver.h"
#include "joint.h"
#include "force-field.h"
#include "aerodynamics.h"
#include "buoyancy.h"
#include "spatial-query.h"
#include "diagnostics.h"
#include "contact-reports.h"
#include "load-reports.h"

class Body;
class Fixture;

struct PairHash {
    size_t operator()(const std::pair<int, int>& p) const {
        int a = p.first, b = p.second;
        if (a > b) std::swap(a, b);
        return std::hash<int>()(a) ^ (std::hash<int>()(b) << 1);
    }
};

struct PairEqual {
    bool operator()(const std::pair<int, int>& a, const std::pair<int, int>& b) const {
        int a1 = a.first, a2 = a.second;
        int b1 = b.first, b2 = b.second;
        if (a1 > a2) std::swap(a1, a2);
        if (b1 > b2) std::swap(b1, b2);
        return a1 == b1 && a2 == b2;
    }
};

struct ContactBatch4 {
    std::array<ContactConstraint*, 4> ptrs = {nullptr, nullptr, nullptr, nullptr};
    int count = 0;
};

struct SpringBatch4 {
    std::array<SpringJoint*, 4> ptrs = {nullptr, nullptr, nullptr, nullptr};
    int count = 0;
};

struct Island {
    std::vector<Body*> bodies;
    std::vector<ContactConstraint*> contacts;
    std::vector<Joint*> joints;
    std::vector<Joint*> nonSpringJoints;
    std::vector<SpringJoint*> springJoints;
    std::vector<ContactBatch4> contactBatches;
    std::vector<ContactSimdBatch> simdContactBatches;
    std::vector<ContactConstraint*> scalarContacts;
    std::vector<SpringBatch4> springBatches;
    std::vector<SpringSimdBatch> simdSpringBatches;
    std::vector<SpringJoint*> scalarSprings;
    bool canSleep = false;

    void clear() {
        bodies.clear();
        contacts.clear();
        joints.clear();
        nonSpringJoints.clear();
        springJoints.clear();
        contactBatches.clear();
        simdContactBatches.clear();
        scalarContacts.clear();
        springBatches.clear();
        simdSpringBatches.clear();
        scalarSprings.clear();
        canSleep = false;
    }
};

class World {
public:
    // --- Dense SoA Shared Memory Buffers (Zero-copy with TypeScript) ---
    std::vector<float> liveBodyFloatData;
    std::vector<int> liveBodyIntData;
    std::vector<float> liveFixtureFloatData;
    std::vector<int> liveFixtureIntData;

    // Event ring buffer: 6 floats per event [type, bodyA, bodyB, fixtureA, fixtureB, impulse]
    std::vector<float> eventData;

    // Hot per-body solver scratchpad (indexed by body->worldIndex)
    std::vector<SolverData> solverBodies;

    // Variable-size 3D shape pool (ConvexHull, TriangleMesh, Heightfield)
    ShapePool shapePool;

    // 3D Dynamic BVH broadphase
    Bvh bvh;
    CollisionSolver collisionSolver;

    // Dense slot lists & ID registries (mirrors Gearbox2D slot architecture)
    std::vector<Body*> bodiesList;
    std::vector<Fixture*> fixturesList;
    std::unordered_map<int, Body*> bodiesMap;
    std::unordered_map<int, Fixture*> fixturesMap;
    std::vector<Body*> _idToBody;
    std::vector<Fixture*> _idToFixture;

    // Stable solver traversal regardless of insertion history or restoration.
    std::map<int, std::unique_ptr<Joint>> jointsMap;
    std::vector<JointBreakEvent> jointBreakEvents;
    int getJointBreakCount() const { return static_cast<int>(jointBreakEvents.size()); }
    JointBreakEvent getJointBreak(int index) const {
        return index >= 0 && index < getJointBreakCount() ? jointBreakEvents[index] : JointBreakEvent{};
    }
    void _checkJointBreak(Joint& joint, const JointReaction& impulse, bool shock, float start, float dt);
    void _finishJointBreaks();

    // Contact & warm-start tracking
    std::unordered_set<std::pair<int, int>, PairHash, PairEqual> disabledPairs;
    std::unordered_set<std::pair<int, int>, PairHash, PairEqual> currentPairs;
    std::unordered_set<std::pair<int, int>, PairHash, PairEqual> prevPairs;
    std::unordered_map<std::pair<int, int>, int, PairHash, PairEqual> bodyContactCounts;
    std::unordered_map<std::pair<int, int>, float, PairHash, PairEqual> resolvedImpulses;
    std::unordered_map<std::pair<int, int>, WarmStartData, PairHash, PairEqual> warmStartImpulses;

    std::vector<std::pair<Fixture*, Fixture*>> broadPhasePairs;
    std::vector<ContactConstraint> contactConstraints;
    std::vector<Island> islandScratch;

    // Reusable per-step & island-coloring scratchpads (zero hot-path heap allocations)
    struct QueuedLoad { int index; float fx, fy, fz, tx, ty, tz; };
    std::vector<QueuedLoad> stepLoadsScratch;
    std::vector<std::vector<ContactConstraint*>> bodyContactsScratch;
    std::vector<std::vector<Joint*>> bodyJointsScratch;
    std::vector<uint8_t> visitedScratch;
    std::vector<Body*> dfsStackScratch;
    std::vector<uint64_t> colorMaskScratch;
    std::vector<uint32_t> colorGenScratch;
    uint32_t colorGenCounter = 0;
#ifdef GEARBOX_MT
    std::vector<Bvh::BroadphaseTask> broadphaseTasksScratch;
    std::vector<std::vector<std::pair<Fixture*, Fixture*>>> broadphaseLocalPairsScratch;
#endif

    // Temporary maps used during ID defragmentation
    std::unordered_map<int, int> tempBodyIdMap;
    std::unordered_map<int, int> tempFixtureIdMap;

    // Fluid dynamics & Force Fields (stubs ready for 3D physics implementation)
    WaterPlane3D water;
    std::unordered_map<Body*, BodyBuoyancy3D> buoyantBodies;
    bool hasActiveBuoyancy = false;

    UniformAir3D air;
    std::unique_ptr<AirGrid3D> airGrid;
    std::unordered_map<Body*, BodyAerodynamics3D> aeroBodies;

    std::unique_ptr<ForceFieldRegistry> forceFields;

    // Zero-copy spatial query buffers
    SpatialQueryBuffers queryBuffers;

    // Opt-in, read-only diagnostic buffers (disabled by default for zero overhead)
    DiagnosticBuffers diagBuffers;
    LoadReports loadReports;
    void setLoadReportingEnabled(bool enabled) {
        loadReports.enabled = enabled;
        if (!enabled) loadReports.clear();
    }
    bool getLoadReportingEnabled() const { return loadReports.enabled; }
    void recordAppliedLoad(int bodyId, int kind, float x, float y, float z,
                           float rx, float ry, float rz, int fixtureId, int sourceId);
    ContactReports contactReports;
    void setContactReportingEnabled(bool enabled) {
        contactReports.enabled = enabled;
        if (!enabled) contactReports.clear();
    }
    bool getContactReportingEnabled() const { return contactReports.enabled; }
    bool diagnosticsEnabled = false;
    size_t lastIslandCount = 0;

    // Simulation parameters (default right-handed Y-up gravity: 0, -9.81, 0)
    Vec3 gravity = {0.0f, -9.81f, 0.0f};
    float timeStep = 1.0f / 60.0f;
    float invTimeStep = 60.0f;
    int velocityIterations = 8;
    int positionIterations = 3;
    int velocitySubSteps = 1;
    int maxCCDSubSteps = 4;
    struct SweepMotion { Vec3 delta, angular; Aabb bounds; };
    std::vector<SweepMotion> sweepScratch;
    float speculativeMargin = 0.01f;

    bool hasPenetrationResolution = true;
    bool hasRestitution = true;
    bool hasFriction = true;
#ifdef GEARBOX_DISABLE_KRB
    bool hasKrb = false;
#else
    bool hasKrb = true;
#endif

    int nextFixtureId = 1;

#ifdef GEARBOX_MT
    ThreadPool* threadPool = nullptr;
    std::unique_ptr<ThreadPool> ownedThreadPool;
    std::mutex eventMutex;
#endif

    World();
    ~World();

    // Same-build binary snapshots taken at simulation boundaries.
    std::vector<uint8_t> takeSnapshot();
    void writeSnapshot(std::vector<uint8_t>& bytes);
    bool restoreSnapshot(const std::vector<uint8_t>& bytes);
#ifdef __EMSCRIPTEN__
    emscripten_val snapshotView();
    emscripten_val snapshotInput(unsigned size);
    bool restoreSnapshotInput() { return restoreSnapshot(snapshotBytes); }
private:
    std::vector<uint8_t> snapshotBytes;
public:
#endif

    // --- Slot & Object Lifecycle ---
    int createBody(int id, emscripten_val options);
    int createFixture(int bodyId, int fixtureId, emscripten_val options, bool recomputeMass = true);
    int removeObject(int id);
    void releaseFixtureSlot(Fixture* fixture);
    void clear();

    Body* getBody(int id) const;
    Body* getBodyAtIndex(int index) const;
    Fixture* getFixture(int id) const;
    int getBodyCount() const;
    int getFixtureCount() const;
    int findFixtureIndex(int id) const;

    // --- Pooled 3D Shapes (ConvexHull, TriangleMesh, Heightfield) ---
    int createConvexHullShape(const std::vector<float>& flatVertices, const std::vector<int>& indices);
    int createTriangleMeshShape(const std::vector<float>& flatVertices, const std::vector<int>& indices);
    int createHeightfieldShape(int rows, int cols, float cellSizeX, float cellSizeZ, const std::vector<float>& heights);
    void releaseShape(int handle);

    // --- ID Defragmentation (salvaged from Gearbox2D) ---
    void updateBodyId(int oldId, int newId);
    void updateFixtureId(int oldId, int newId);
    void updateJointId(int oldId, int newId);
    void syncDefragmentedIds();

    // --- Joints ---
    void createHingeJoint(int id, int bodyAId, int bodyBId,
                          float ax, float ay, float az,
                          float bx, float by, float bz,
                          float axisAx, float axisAy, float axisAz,
                          float axisBx, float axisBy, float axisBz);
    void createFixedJoint(int id, int bodyAId, int bodyBId,
                          float ax, float ay, float az, float bx, float by, float bz);
    void createBallSocketJoint(int id, int bodyAId, int bodyBId,
                               float ax, float ay, float az,
                               float bx, float by, float bz);
    void createDistanceJoint(int id, int bodyAId, int bodyBId,
                             float ax, float ay, float az,
                             float bx, float by, float bz,
                             float length);
    void createSpringJoint(int id, int bodyAId, int bodyBId,
                           float ax, float ay, float az,
                           float bx, float by, float bz,
                           float length, float frequencyHz, float dampingRatio);
    void createSliderJoint(int id, int bodyAId, int bodyBId,
                           float ax, float ay, float az,
                           float bx, float by, float bz,
                           float axisX, float axisY, float axisZ);
    void createGearJoint(int id, int joint1Id, int joint2Id, float ratio);
    void removeJoint(int id);
    Joint* getJoint(int id) const;

    // --- Fluid Dynamics & Force Fields (API-compatible stubs) ---
    bool setWater(float px, float py, float pz, float nx, float ny, float nz,
                  float density, bool drag = false, float vx = 0.0f, float vy = 0.0f, float vz = 0.0f);
    void clearWater();
    bool setBuoyancy(int bodyId, float linearDrag = 0.0f, float angularDrag = 0.0f);
    void clearBuoyancy(int bodyId);
    Submersion3D getSubmersion(int bodyId) const;

    void setAir(float vx, float vy, float vz, float density, float speedOfSound = 343.0f);
    bool setAirGrid(AirGrid3D grid, float speedOfSound = 343.0f);
    bool setAutomaticDrag(int bodyId, float cd, float referenceArea = 0.0f, float shear = 0.0f);
    bool setDragSurfaces(int bodyId, float cd, const std::vector<DragSurface3D>& surfaces, float shear = 0.0f);
    bool setLiftingSurfaces(int bodyId, const std::vector<LiftingSurface3D>& wings);
    bool setSurfaceDeflection(int bodyId, int id, float angle);
    float getSurfaceDeflection(int bodyId, int id) const;
    void disableAerodynamics(int bodyId);

    int createForceField(const ForceFieldDef& def);
    bool updateForceField(int id, const ForceFieldDef& def);
    bool removeForceField(int id);

    // --- Spatial Queries (BVH-backed stubs using zero-copy query buffers) ---
    int queryAABB(float minX, float minY, float minZ, float maxX, float maxY, float maxZ,
                  uint32_t mask, int flags);
    int queryRadius(float x, float y, float z, float radius, uint32_t mask, int flags);
    void reserveShapeCastBatch(int count);
    int shapeCastBatch(int count, uint32_t mask, int flags);
    int raycast(float x1, float y1, float z1, float x2, float y2, float z2,
                uint32_t mask, int flags, int excludeBodyId);
    void reserveQueryBatch(int count);
    int queryRadiusBatch(int count, uint32_t mask, int flags);

    // --- Configuration ---
    void setTimeStep(float dt);
    float getTimeStep() const { return timeStep; }
    void setGravity(float x, float y, float z);
    Vec3 getGravity() const { return gravity; }
    void setVelocityIterations(int iters) { velocityIterations = iters > 0 ? iters : 1; }
    void setPositionIterations(int iters) { positionIterations = iters >= 0 ? iters : 0; }
    void setMaxCCDSubSteps(int n) { maxCCDSubSteps = std::clamp(n, 0, 64); }
    int getMaxCCDSubSteps() const { return maxCCDSubSteps; }
    void setVelocitySubSteps(int steps) { velocitySubSteps = steps > 0 ? steps : 1; }
    void setHasPenetrationResolution(bool v) { hasPenetrationResolution = v; }
    void setHasRestitution(bool v) { hasRestitution = v; }
    void setHasFriction(bool v) { hasFriction = v; }
    void setHasKrb(bool v) { hasKrb = v; }
    void setSpeculativeMargin(float v) { speculativeMargin = v >= 0.0f ? v : 0.0f; }
    float getSpeculativeMargin() const { return speculativeMargin; }

    // --- Events ---
    int getEventCount() const;
    void addEvent(int type, int bodyA, int bodyB, int fixtureA, int fixtureB, float impulse);

    // --- Opt-In Read-Only Diagnostics ---
    void setDiagnosticsEnabled(bool enabled);
    bool getDiagnosticsEnabled() const;
    int collectContactDiagnostics();
    int collectIslandDiagnostics();
    int collectBvhDiagnostics();
    int collectInertiaDiagnostics();
    int getAeroDiagnosticCount() const;
    int getBuoyancyDiagnosticCount() const;

    // --- Main Simulation Step ---
    void step();

#ifdef __EMSCRIPTEN__
    emscripten_val getLiveBodyFloatData();
    emscripten_val getLiveBodyIntData();
    emscripten_val getLiveFixtureFloatData();
    emscripten_val getLiveFixtureIntData();
    emscripten_val getEventData();
    emscripten_val getQueryHeader();
    emscripten_val getQueryHitsView();
    emscripten_val getRayHitsView();
    emscripten_val getBatchOffsetsView();
    emscripten_val getBatchInputView();
    emscripten_val getBatchExcludeView();
    emscripten_val getLoadView();
    emscripten_val getContactIntsView();
    emscripten_val getContactFloatsView();
    emscripten_val getDiagHeader();
    emscripten_val getDiagContactIntsView();
    emscripten_val getDiagContactFloatsView();
    emscripten_val getDiagIslandIntsView();
    emscripten_val getDiagBvhIntsView();
    emscripten_val getDiagBvhFloatsView();
    emscripten_val getDiagInertiaIntsView();
    emscripten_val getDiagInertiaFloatsView();
    emscripten_val getDiagAeroIntsView();
    emscripten_val getDiagAeroFloatsView();
    emscripten_val getDiagBuoyancyIntsView();
    emscripten_val getDiagBuoyancyFloatsView();
#endif

private:
    friend class Body;
    void _detachFromBroadphase(Body* body);
    void _integrateVelocitiesSubStep(float dt);
    void _integrateVelocitiesSIMD(float dt);
    void _integratePositionsSIMD(float dt);
    void _syncFixturesAndBvh();
    void _doBroadPhase();
    void _doNarrowPhase(float dt);
    float _earliestImpactTime(float dt);
    float _buildAndSolveIslands(float dt, bool sweep = false);
    void _colorIslandContacts(Island& island, int bodyCount);
    void _colorIslandSprings(Island& island, int bodyCount);
    void _solveIsland(Island& island, float dt);
    void _evaluateSleeping(Island& island, float dt);
    void _doContactManagement();
    void _applyBuoyancy(float dt);
    void _applyAerodynamics(float dt);
};
