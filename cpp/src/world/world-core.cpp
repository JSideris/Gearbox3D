#include "world.h"
#include "body.h"
#include "fixture.h"
#include <algorithm>
#include <cmath>

World::World() : collisionSolver(*this) {
    liveBodyFloatData.resize(MAX_BODIES * BODY_FDATA_EPO, 0.0f);
    liveBodyIntData.resize(MAX_BODIES * BODY_IDATA_EPO, 0);
    liveFixtureFloatData.resize(MAX_FIXTURES * FIXTURE_FDATA_EPO, 0.0f);
    liveFixtureIntData.resize(MAX_FIXTURES * FIXTURE_IDATA_EPO, 0);

    solverBodies.resize(MAX_BODIES);
    contactConstraints.reserve(1024);
    broadPhasePairs.reserve(1024);
    nextFixtureId = 1;

#ifdef GEARBOX_MT
#ifdef __EMSCRIPTEN__
    // Salvaged from Gearbox2D: share the pthread pool across World instances
    // so a second World does not deadlock the browser main thread.
    static ThreadPool sharedPool(4);
    threadPool = &sharedPool;
#else
    ownedThreadPool = std::make_unique<ThreadPool>(4);
    threadPool = ownedThreadPool.get();
#endif
#endif
}

World::~World() {
    clear();
}

int World::createBody(int id, emscripten_val options) {
    if (static_cast<int>(bodiesList.size()) >= MAX_BODIES) return -1;

    int bIdx = static_cast<int>(bodiesList.size());
    auto* body = new Body(*this, id, bIdx, options);
    body->worldIndex = bIdx;
    bodiesMap[id] = body;
    if (id >= static_cast<int>(_idToBody.size())) _idToBody.resize(id + 1, nullptr);
    _idToBody[id] = body;
    bodiesList.push_back(body);

    // Optional atomic creation of multiple fixtures
    if (!options["fixtures"].isUndefined()) {
        emscripten_val fixtures = options["fixtures"];
        int length = fixtures["length"].as<int>();
        for (int i = 0; i < length; ++i) {
            createFixture(id, 0, fixtures[i], true);
        }
    }

    // Optional single initial fixture
    if (!options["shape"].isUndefined()) {
        int fId = !options["fixtureId"].isUndefined() ? options["fixtureId"].as<int>() : 0;
        createFixture(id, fId, options, true);
    }

    return body->worldIndex;
}

int World::createFixture(int bodyId, int fixtureId, emscripten_val options, bool recomputeMass) {
    if (static_cast<int>(fixturesList.size()) >= MAX_FIXTURES) return -1;

    auto it = bodiesMap.find(bodyId);
    if (it == bodiesMap.end()) return -1;
    Body* body = it->second;

    int fId = fixtureId;
    if (fId <= 0 || getFixture(fId)) {
        while (getFixture(nextFixtureId)) ++nextFixtureId;
        fId = nextFixtureId++;
    }

    int fIdx = static_cast<int>(fixturesList.size());
    auto* fixture = new Fixture(*this, fId, fIdx, body, options);
    fixture->worldIndex = fIdx;
    fixturesMap[fId] = fixture;
    if (fId >= static_cast<int>(_idToFixture.size())) _idToFixture.resize(fId + 1, nullptr);
    _idToFixture[fId] = fixture;
    fixturesList.push_back(fixture);

    body->addFixture(fixture, recomputeMass);
    fixture->updateAabb();
    if (body->isEnabled()) fixture->bvhNode = bvh.insert(fixture->aabb, fixture, fixture->getCollisionProperties());

    return fixture->worldIndex;
}

void World::releaseFixtureSlot(Fixture* fixture) {
    int fIdx = fixture->worldIndex;
    if (fIdx != -1 && fIdx < static_cast<int>(fixturesList.size())) {
        int lastIdx = static_cast<int>(fixturesList.size()) - 1;
        if (fIdx != lastIdx) {
            // Dense swap-and-pop in pointer list and SoA buffers (salvaged from Gearbox2D)
            std::swap(fixturesList[fIdx], fixturesList[lastIdx]);
            for (int i = 0; i < FIXTURE_IDATA_EPO; ++i) {
                liveFixtureIntData[GET_FIXTURE_IDATA_INDEX(fIdx, i)] =
                    liveFixtureIntData[GET_FIXTURE_IDATA_INDEX(lastIdx, i)];
            }
            for (int i = 0; i < FIXTURE_FDATA_EPO; ++i) {
                liveFixtureFloatData[GET_FIXTURE_FDATA_INDEX(fIdx, i)] =
                    liveFixtureFloatData[GET_FIXTURE_FDATA_INDEX(lastIdx, i)];
            }
            fixturesList[fIdx]->worldIndex = fIdx;
        }
        fixturesList.pop_back();
    }
    for (auto& load : loadReports.pending)
        if (load.fixtureId == fixture->id) load.fixtureId = -1;
    fixturesMap.erase(fixture->id);
    if (fixture->id >= 0 && fixture->id < static_cast<int>(_idToFixture.size())) {
        _idToFixture[fixture->id] = nullptr;
    }
    delete fixture;
}

// Used for both temporary exclusion and permanent removal. A sleeping
// neighbor may retain a support link after the awake side cleared its list.
void World::_detachFromBroadphase(Body* body) {
    const int id = body->id;
    for (Body* other : bodiesList) {
        if (other == body) continue;
        const int count = other->getContactCount();
        other->removeContact(body);
        if (other->getContactCount() != count) other->wakeUp();
    }
    body->clearContacts();
    for (Fixture* fixture : body->fixtures) {
        if (fixture->bvhNode >= 0) {
            bvh.remove(fixture->bvhNode);
            fixture->bvhNode = -1;
        }
        liveFixtureIntData[GET_FIXTURE_IDATA_INDEX(fixture->worldIndex, FIXTURE_IDATA_FLAGS)] &=
            ~(HAS_AABB_COLLISION | HAS_PHYSICAL_COLLISION);
    }

    // Scrub contact & warm-start entries referencing this body or its fixtures
    for (auto it = bodyContactCounts.begin(); it != bodyContactCounts.end(); ) {
        if (it->first.first == id || it->first.second == id) it = bodyContactCounts.erase(it);
        else ++it;
    }
    for (Fixture* fixture : body->fixtures) {
        int fId = fixture->id;
        auto scrubSet = [fId](auto& s) {
            for (auto it = s.begin(); it != s.end(); ) {
                if (it->first == fId || it->second == fId) it = s.erase(it);
                else ++it;
            }
        };
        auto scrubMap = [fId](auto& m) {
            for (auto it = m.begin(); it != m.end(); ) {
                if (it->first.first == fId || it->first.second == fId) it = m.erase(it);
                else ++it;
            }
        };
        scrubSet(currentPairs);
        scrubSet(prevPairs);
        scrubMap(resolvedImpulses);
        scrubMap(warmStartImpulses);
    }

    contactConstraints.clear();
    lastIslandCount = 0;
    diagBuffers.clearStepData();
}

int World::removeObject(int id) {
    auto itBody = bodiesMap.find(id);
    if (itBody == bodiesMap.end()) return -1;

    Body* body = itBody->second;
    int bIdx = body->worldIndex;

    loadReports.discardBody(id);
    buoyantBodies.erase(body);
    hasActiveBuoyancy = water.density > 0.0f && !buoyantBodies.empty();
    aeroBodies.erase(body);

    // Remove joints attached to this body
    std::vector<int> jointsToRemove;
    for (auto& pair : jointsMap) {
        if (pair.second->isConnectedTo(body)) jointsToRemove.push_back(pair.first);
    }
    for (int jId : jointsToRemove) removeJoint(jId);

    _detachFromBroadphase(body);
    for (Fixture* f : body->fixtures) releaseFixtureSlot(f);
    body->fixtures.clear();

    // Dense swap-and-pop for the Body slot and SoA rows
    if (bIdx != -1 && bIdx < static_cast<int>(bodiesList.size())) {
        int lastIdx = static_cast<int>(bodiesList.size()) - 1;
        if (bIdx != lastIdx) {
            std::swap(bodiesList[bIdx], bodiesList[lastIdx]);
            for (int i = 0; i < BODY_IDATA_EPO; ++i) {
                liveBodyIntData[GET_BODY_IDATA_INDEX(bIdx, i)] =
                    liveBodyIntData[GET_BODY_IDATA_INDEX(lastIdx, i)];
            }
            for (int i = 0; i < BODY_FDATA_EPO; ++i) {
                liveBodyFloatData[GET_BODY_FDATA_INDEX(bIdx, i)] =
                    liveBodyFloatData[GET_BODY_FDATA_INDEX(lastIdx, i)];
            }
            bodiesList[bIdx]->worldIndex = bIdx;
            for (Fixture* f : bodiesList[bIdx]->fixtures) {
                liveFixtureIntData[GET_FIXTURE_IDATA_INDEX(f->worldIndex, FIXTURE_IDATA_BODY_INDEX)] = bIdx;
            }
        }
        bodiesList.pop_back();
    }

    bodiesMap.erase(itBody);
    if (id >= 0 && id < static_cast<int>(_idToBody.size())) {
        _idToBody[id] = nullptr;
    }
    delete body;
    return bIdx;
}

void World::clear() {
    buoyantBodies.clear();
    water = {};
    hasActiveBuoyancy = false;
    aeroBodies.clear();
    airGrid.reset();
    air = {};
    forceFields.reset();

    jointBreakEvents.clear();
    jointsMap.clear();
    disabledPairs.clear();
    currentPairs.clear();
    prevPairs.clear();
    bodyContactCounts.clear();
    resolvedImpulses.clear();
    warmStartImpulses.clear();
    broadPhasePairs.clear();
    contactConstraints.clear();
    islandScratch.clear();
    lastIslandCount = 0;
    diagBuffers.clearStepData();

    bvh.clear();
    for (Fixture* f : fixturesList) delete f;
    fixturesList.clear();
    fixturesMap.clear();
    _idToFixture.clear();

    for (Body* b : bodiesList) delete b;
    bodiesList.clear();
    bodiesMap.clear();
    _idToBody.clear();

    shapePool.clear();
    queryBuffers.clear();

    // Keep SoA buffers fixed at MAX_BODIES / MAX_FIXTURES capacity
    std::fill(liveBodyFloatData.begin(), liveBodyFloatData.end(), 0.0f);
    std::fill(liveBodyIntData.begin(), liveBodyIntData.end(), 0);
    std::fill(liveFixtureFloatData.begin(), liveFixtureFloatData.end(), 0.0f);
    std::fill(liveFixtureIntData.begin(), liveFixtureIntData.end(), 0);
    eventData.clear();
    contactReports.clear();
    loadReports.clear();
    nextFixtureId = 1;
}

Body* World::getBody(int id) const {
    if (id >= 0 && id < static_cast<int>(_idToBody.size())) return _idToBody[id];
    return nullptr;
}

Body* World::getBodyAtIndex(int index) const {
    return (index >= 0 && index < static_cast<int>(bodiesList.size())) ? bodiesList[index] : nullptr;
}

Fixture* World::getFixture(int id) const {
    if (id >= 0 && id < static_cast<int>(_idToFixture.size())) return _idToFixture[id];
    return nullptr;
}

int World::getBodyCount() const { return static_cast<int>(bodiesList.size()); }
int World::getFixtureCount() const { return static_cast<int>(fixturesList.size()); }

int World::findFixtureIndex(int id) const {
    Fixture* f = getFixture(id);
    return f ? f->worldIndex : -1;
}

int World::createConvexHullShape(const std::vector<float>& flatVertices, const std::vector<int>& indices) {
    if (flatVertices.size() < 9 || (flatVertices.size() % 3) != 0) return -1;
    ConvexHullData data;
    const size_t vCount = flatVertices.size() / 3;
    data.vertices.reserve(vCount);
    for (size_t i = 0; i < vCount; ++i) {
        data.vertices.push_back({flatVertices[i * 3 + 0], flatVertices[i * 3 + 1], flatVertices[i * 3 + 2]});
    }
    data.indices.reserve(indices.size());
    for (int idx : indices) {
        if (idx >= 0 && static_cast<size_t>(idx) < vCount) {
            data.indices.push_back(static_cast<uint32_t>(idx));
        }
    }
    data.recomputeBounds();
    return shapePool.allocateHull(std::move(data));
}

int World::createTriangleMeshShape(const std::vector<float>& flatVertices, const std::vector<int>& indices) {
    if (flatVertices.size() < 9 || (flatVertices.size() % 3) != 0) return -1;
    if (indices.size() < 3 || (indices.size() % 3) != 0) return -1;
    TriangleMeshData data;
    const size_t vCount = flatVertices.size() / 3;
    data.vertices.reserve(vCount);
    for (size_t i = 0; i < vCount; ++i) {
        data.vertices.push_back({flatVertices[i * 3 + 0], flatVertices[i * 3 + 1], flatVertices[i * 3 + 2]});
    }
    data.indices.reserve(indices.size());
    for (int idx : indices) {
        if (idx < 0 || static_cast<size_t>(idx) >= vCount) return -1;
        data.indices.push_back(static_cast<uint32_t>(idx));
    }
    data.buildBvh();
    return shapePool.allocateMesh(std::move(data));
}

int World::createHeightfieldShape(int rows, int cols, float cellSizeX, float cellSizeZ, const std::vector<float>& heights) {
    if (rows < 2 || cols < 2 || cellSizeX <= 0.0f || cellSizeZ <= 0.0f) return -1;
    if (static_cast<int>(heights.size()) < rows * cols) return -1;
    HeightfieldData data;
    data.rows = rows;
    data.cols = cols;
    data.cellSizeX = cellSizeX;
    data.cellSizeZ = cellSizeZ;
    data.heights = heights;
    data.recomputeBounds();
    return shapePool.allocateHeightfield(std::move(data));
}

void World::releaseShape(int handle) {
    shapePool.release(handle);
}

void World::setTimeStep(float dt) {
    timeStep = dt;
    invTimeStep = (dt > 0.0f) ? (1.0f / dt) : 0.0f;
}

void World::setGravity(float x, float y, float z) {
    gravity = {x, y, z};
}

int World::getEventCount() const {
    return static_cast<int>(eventData.size()) / 6;
}

void World::addEvent(int type, int bodyA, int bodyB, int fixtureA, int fixtureB, float impulse) {
#ifdef GEARBOX_MT
    std::lock_guard<std::mutex> lock(eventMutex);
#endif
    eventData.push_back(static_cast<float>(type));
    eventData.push_back(static_cast<float>(bodyA));
    eventData.push_back(static_cast<float>(bodyB));
    eventData.push_back(static_cast<float>(fixtureA));
    eventData.push_back(static_cast<float>(fixtureB));
    eventData.push_back(impulse);
}

#ifdef __EMSCRIPTEN__
emscripten_val World::getLiveBodyFloatData() { return emscripten_val(emscripten::typed_memory_view(liveBodyFloatData.size(), liveBodyFloatData.data())); }
emscripten_val World::getLiveBodyIntData() { return emscripten_val(emscripten::typed_memory_view(liveBodyIntData.size(), liveBodyIntData.data())); }
emscripten_val World::getLiveFixtureFloatData() { return emscripten_val(emscripten::typed_memory_view(liveFixtureFloatData.size(), liveFixtureFloatData.data())); }
emscripten_val World::getLiveFixtureIntData() { return emscripten_val(emscripten::typed_memory_view(liveFixtureIntData.size(), liveFixtureIntData.data())); }
emscripten_val World::getEventData() { return emscripten_val(emscripten::typed_memory_view(eventData.size(), eventData.data())); }
emscripten_val World::getQueryHeader() { return emscripten_val(emscripten::typed_memory_view(2, queryBuffers.header)); }
emscripten_val World::getQueryHitsView() { return emscripten_val(emscripten::typed_memory_view(queryBuffers.queryHits.size(), queryBuffers.queryHits.data())); }
emscripten_val World::getRayHitsView() { return emscripten_val(emscripten::typed_memory_view(queryBuffers.rayHits.size(), queryBuffers.rayHits.data())); }
emscripten_val World::getBatchOffsetsView() { return emscripten_val(emscripten::typed_memory_view(queryBuffers.batchOffsets.size(), queryBuffers.batchOffsets.data())); }
emscripten_val World::getBatchInputView() { return emscripten_val(emscripten::typed_memory_view(queryBuffers.batchInput.size(), queryBuffers.batchInput.data())); }
emscripten_val World::getBatchExcludeView() { return emscripten_val(emscripten::typed_memory_view(queryBuffers.batchExclude.size(), queryBuffers.batchExclude.data())); }
#endif
