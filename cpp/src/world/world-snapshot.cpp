#include "world.h"
#include "body.h"
#include "fixture.h"
#include <cstring>
#include <type_traits>

namespace {
constexpr uint32_t magic = 0x53334247; // GB3S
constexpr uint32_t version = 9;
constexpr size_t header = 16;
uint32_t checksum(const std::vector<uint8_t>& bytes) {
    uint32_t hash = 2166136261u;
    for (size_t i = header; i < bytes.size(); ++i)
        hash = (hash ^ bytes[i]) * 16777619u;
    return hash;
}
}

// One schema in both directions. Only scalar values, packed math data and
// indices cross the boundary. Never persist a vtable, pointer or solver scratch.
struct SnapshotArchive {
    const std::vector<uint8_t>& bytes;
    std::vector<uint8_t>* output = nullptr;
    size_t pos = 0;
    bool ok = true;

    bool reading() const { return !output; }
    bool check(bool good) { return ok = ok && good; }

    template<class T> void raw(T* data, size_t n) {
        static_assert(std::is_trivially_copyable_v<T> && !std::is_pointer_v<T>);
        if (!ok || !n) return;
        if (output) {
            output->resize(pos + n * sizeof(T));
            std::memcpy(output->data() + pos, data, n * sizeof(T));
        } else {
            if (!check(n <= (bytes.size() - pos) / sizeof(T))) return;
            std::memcpy(data, bytes.data() + pos, n * sizeof(T));
        }
        pos += n * sizeof(T);
    }
    void field(bool& flag) {
        uint8_t b = flag;
        raw(&b, 1);
        if (reading() && check(b <= 1)) flag = b != 0;
    }
    template<class T> void field(T& value) { raw(&value, 1); }
    template<class... T> void io(T&... fields) { (field(fields), ...); }

    uint32_t count(size_t n, size_t limit = UINT32_MAX, size_t stride = 1) {
        uint32_t size = static_cast<uint32_t>(n);
        io(size);
        return check(size <= limit && (!reading() || size <= (bytes.size() - pos) / stride)) ? size : 0;
    }

    template<class T> void vec(std::vector<T>& v, size_t max = UINT32_MAX) {
        auto n = count(v.size(), max, sizeof(T));
        if (reading()) v.resize(n);
        raw(v.data(), n);
    }

    void pool(ShapePool& p) {
        auto n = count(p.entries.size(), 1000000);
        if (reading()) p.entries.resize(n);
        for (auto& e : p.entries) {
            io(e.kind);
            if (reading()) e.active = e.kind != PooledShapeKind::NONE;
            if (e.kind == PooledShapeKind::NONE) continue;
            if (e.kind == PooledShapeKind::HEIGHTFIELD) {
                auto& h = e.heightfield;
                io(h.rows, h.cols, h.cellSizeX, h.cellSizeZ, h.localAabb);
                vec(h.heights);
                if (!check(h.rows >= 2 && h.cols >= 2 && h.cellSizeX > 0 && h.cellSizeZ > 0 &&
                           uint64_t(h.rows) * h.cols == h.heights.size())) return;
                continue;
            }
            bool hull = e.kind == PooledShapeKind::CONVEX_HULL;
            if (!check(hull || e.kind == PooledShapeKind::TRIANGLE_MESH)) return;
            auto& vertices = hull ? e.hull.vertices : e.mesh.vertices;
            auto& indices = hull ? e.hull.indices : e.mesh.indices;
            vec(vertices);
            vec(indices);
            if (!check(indices.size() % 3 == 0)) return;
            if (reading()) for (auto index : indices) if (!check(index < vertices.size())) return;
            if (hull) {
                io(e.hull.localAabb, e.hull.boundingRadius);
                vec(e.hull.faceNormals);
            } else if (reading()) {
                e.mesh.buildBvh();
            }
        }
        vec(p.freeList, n);
        if (reading()) {
            std::vector<bool> seen(n);
            for (int slot : p.freeList) {
                if (!check(unsigned(slot) < n && !p.entries[slot].active && !seen[slot])) return;
                seen[slot] = true;
            }
        }
    }

    void tree(World& w) {
        auto& b = w.bvh;
        io(b.root, b.fatMargin, b.velocityLeadScale);
        auto n = count(b.nodes.size(), 2 * MAX_FIXTURES);
        if (reading()) b.nodes.resize(n);
        for (auto& node : b.nodes) {
            int fid = node.fixture ? node.fixture->id : -1;
            io(node.aabb, fid, node.parent, node.left, node.right, node.height);
            auto& l = node.leafProps;
            io(l.userCategory, l.userMask, l.systemCategory, l.isSleeping, l.isRigid,
               l.sensorContacts, l.bodyId, l.velocity);
            auto& a = node.aggProps;
            io(a.containsSystemCategories, a.containsUserCategories, a.mayCollideWithUserMask,
               a.containsAwake, a.containsSleep, a.containsRigid, a.containsSensorContacts,
               a.bodyId, a.isMultiBody, a.avgVelocity, a.leafCount, a.mayContainSelfCollisions);
            if (reading()) node.fixture = w.getFixture(fid);
        }
        vec(b.freeList, n);
        if (!reading() || !ok) return;
        std::vector<bool> seen(n);
        for (int i : b.freeList) {
            if (!check(unsigned(i) < n && !seen[i] && b.nodes[i].height == -1)) return;
            seen[i] = true;
        }
        std::vector<int> stack;
        if (b.root != -1) {
            if (!check(unsigned(b.root) < n && b.nodes[b.root].parent == -1)) return;
            stack.push_back(b.root);
        }
        size_t leaves = 0;
        while (!stack.empty()) {
            int i = stack.back();
            stack.pop_back();
            if (!check(!seen[i])) return;
            seen[i] = true;
            auto& node = b.nodes[i];
            if (node.isLeaf()) {
                if (!check(node.fixture && node.fixture->bvhNode == i && node.height == 0)) return;
                ++leaves;
            } else {
                if (!check(!node.fixture && node.height > 0 && node.height < 64)) return;
                for (int child : {node.left, node.right}) {
                    if (!check(unsigned(child) < n && b.nodes[child].parent == i &&
                               b.nodes[child].height < node.height)) return;
                    stack.push_back(child);
                }
            }
        }
        size_t expectedLeaves = 0;
        for (const Fixture* f : w.fixturesList) {
            if (f->body->isEnabled()) ++expectedLeaves;
            else if (!check(f->bvhNode == -1)) return;
        }
        check(leaves == expectedLeaves && std::find(seen.begin(), seen.end(), false) == seen.end());
    }

    template<class T> void columns(std::vector<T>& v, int stride, int width, size_t n) {
        for (int i = 0; i < width; ++i) raw(v.data() + i * stride, n);
    }

    void objects(World& w) {
        auto nb = count(w.bodiesList.size(), MAX_BODIES);
        auto nf = count(w.fixturesList.size(), MAX_FIXTURES);
        columns(w.liveBodyFloatData, MAX_BODIES, BODY_FDATA_EPO, nb);
        columns(w.liveBodyIntData, MAX_BODIES, BODY_IDATA_EPO, nb);
        columns(w.liveFixtureFloatData, MAX_FIXTURES, FIXTURE_FDATA_EPO, nf);
        columns(w.liveFixtureIntData, MAX_FIXTURES, FIXTURE_IDATA_EPO, nf);
        for (uint32_t i = 0; i < nb && ok; ++i) {
            if (reading()) {
                int id = w.liveBodyIntData[GET_BODY_IDATA_INDEX(i, BODY_IDATA_ID)];
                int type = w.liveBodyIntData[GET_BODY_IDATA_INDEX(i, BODY_IDATA_TYPE)];
                if (!check(unsigned(id) < 16777216 && !w.getBody(id) && unsigned(type) <= 2)) return;
                Body* body = new Body(w, id, i);
                body->type = ObjectType(type);
                w.bodiesList.push_back(body);
                w.bodiesMap[id] = body;
                if (w._idToBody.size() <= unsigned(id)) w._idToBody.resize(id + 1);
                w._idToBody[id] = body;
            }
            auto& b = *w.bodiesList[i];
            io(b.isSleeping, b.canSleep, b.sleepTimeRequired, b.timeSinceWake,
               b.sleptOnSupport, b.sleptOnWorldContact);
            vec(b._disabledBodyIds);
        }
        for (uint32_t i = 0; i < nf && ok; ++i) {
            if (reading()) {
                int id = w.liveFixtureIntData[GET_FIXTURE_IDATA_INDEX(i, FIXTURE_IDATA_ID)];
                int bi = w.liveFixtureIntData[GET_FIXTURE_IDATA_INDEX(i, FIXTURE_IDATA_BODY_INDEX)];
                int shape = w.liveFixtureIntData[GET_FIXTURE_IDATA_INDEX(i, FIXTURE_IDATA_SHAPE)];
                if (!check(id > 0 && id < 16777216 && !w.getFixture(id) && unsigned(bi) < nb &&
                           unsigned(shape) <= unsigned(ObjectShape::HEIGHTFIELD))) return;
                auto* f = new Fixture(w, id, i, w.bodiesList[bi]);
                f->shape = ObjectShape(shape);
                f->shapeHandle = w.liveFixtureIntData[GET_FIXTURE_IDATA_INDEX(i, FIXTURE_IDATA_SHAPE_HANDLE)];
                w.fixturesList.push_back(f);
                w.fixturesMap[id] = f;
                if (w._idToFixture.size() <= unsigned(id)) w._idToFixture.resize(id + 1);
                w._idToFixture[id] = f;
            }
            auto& f = *w.fixturesList[i];
            io(f.aabb, f.bvhNode);
        }
        size_t total = 0;
        for (auto* b : w.bodiesList) {
            auto n = count(b->fixtures.size(), nf);
            if (!check((total += n) <= nf)) return;
            for (uint32_t i = 0; i < n; ++i) {
                int id = reading() ? 0 : b->fixtures[i]->id;
                io(id);
                if (reading()) {
                    auto* f = w.getFixture(id);
                    if (!check(f && f->body == b)) return;
                    b->fixtures.push_back(f);
                }
            }
            n = count(b->contacts.size(), nb);
            for (uint32_t i = 0; i < n; ++i) {
                int id = reading() ? 0 : b->contacts[i]->id;
                io(id);
                if (reading()) {
                    if (!check(w.getBody(id))) return;
                    b->contacts.push_back(w.getBody(id));
                }
            }
        }
        check(total == nf);
    }

    void joint(World& w, Joint* j) {
        int id = j ? j->id : 0;
        JointType t = j ? j->getType() : JointType::UNKNOWN;
        int a = j ? j->bodyA->id : 0, b = j ? j->bodyB->id : 0;
        if (t == JointType::GEAR) {
            auto* g = static_cast<GearJoint*>(j);
            a = g->joint1->id;
            b = g->joint2->id;
        }
        io(id, t, a, b);
        if (reading()) {
            if (!check(!w.getJoint(id))) return;
            switch (t) {
                case JointType::HINGE: w.createHingeJoint(id,a,b,0,0,0,0,0,0,1,0,0,1,0,0); break;
                case JointType::FIXED: w.createFixedJoint(id,a,b,0,0,0,0,0,0); break;
                case JointType::BALL_SOCKET: w.createBallSocketJoint(id,a,b,0,0,0,0,0,0); break;
                case JointType::DISTANCE: w.createDistanceJoint(id,a,b,0,0,0,0,0,0,0); break;
                case JointType::SPRING: w.createSpringJoint(id,a,b,0,0,0,0,0,0,0,0,0); break;
                case JointType::SLIDER: w.createSliderJoint(id,a,b,0,0,0,0,0,0,1,0,0); break;
                case JointType::GEAR: w.createGearJoint(id,a,b,1); break;
                default: ok = false; return;
            }
            j = w.getJoint(id);
            if (!check(j != nullptr)) return;
        }
        if (auto* d = j->motorDrive())
            io(d->servo,d->target,d->maxSpeed,d->stepWork,d->stalled);
        io(j->stepReaction.linear, j->stepReaction.angular, j->stepMotorImpulse, j->stepLimitImpulse);
        auto& limits = j->breakLimits;
        io(limits.force, limits.torque, limits.impulse, limits.angularImpulse, limits.autoRemove, limits.triggered);
        if (!check(limits.valid())) return;
        switch (t) {
            case JointType::HINGE: {
                auto& h = *static_cast<HingeJoint*>(j);
                io(h.localAnchorA,h.localAnchorB,h.localAxisA,h.localAxisB,h.refRelQuat,
                   h.enableLimit,h.lowerAngle,h.upperAngle,h.enableMotor,h.motorSpeed,h.maxMotorTorque,
                   h.rA,h.rB,h.worldAxisA,h.worldAxisB,h.perp1,h.perp2,h.kLinearInv,h.angMassInv,
                   h.axisAngMass,h.linearImpulse,h.angImpulse1,h.angImpulse2,h.motorImpulse,
                   h.limitImpulse,h.limitState,h.currentDt,h.prevRawAngle,h.unwrappedAngle);
                break;
            }
            case JointType::FIXED: {
                auto& f = *static_cast<FixedJoint*>(j);
                io(f.localAnchorA,f.localAnchorB,f.refRelQuat,f.impulse.linear,f.impulse.angular);
                break;
            }
            case JointType::BALL_SOCKET: {
                auto& s = *static_cast<BallSocketJoint*>(j);
                io(s.localAnchorA,s.localAnchorB,s.rA,s.rB,s.kLinearInv,s.accumulatedImpulse);
                break;
            }
            case JointType::DISTANCE: {
                auto& d = *static_cast<DistanceJoint*>(j);
                io(d.localAnchorA,d.localAnchorB,d.length,d.rA,d.rB,d.axis,d.effectiveMass,d.accumulatedImpulse);
                break;
            }
            case JointType::SPRING: {
                auto& s = *static_cast<SpringJoint*>(j);
                io(s.localAnchorA,s.localAnchorB,s.length,s.frequencyHz,s.dampingRatio,s.rA,s.rB,
                   s.axis,s.effectiveMass,s.gamma,s.bias,s.accumulatedImpulse);
                break;
            }
            case JointType::SLIDER: {
                auto& s = *static_cast<SliderJoint*>(j);
                io(s.localAnchorA,s.localAnchorB,s.localAxisA,s.refRelQuat,s.enableLimit,s.lowerTranslation,
                   s.upperTranslation,s.enableMotor,s.motorSpeed,s.maxMotorForce,s.rA,s.rB,s.worldAxis,
                   s.perp1,s.perp2,s.linMass1,s.linMass2,s.axisMass,s.angMassInv,s.linImpulse1,
                   s.linImpulse2,s.motorImpulse,s.limitImpulse,s.angImpulse,s.limitState,s.currentDt);
                break;
            }
            case JointType::GEAR: {
                auto& g = *static_cast<GearJoint*>(j);
                io(g.ratio,g.constant,g.j1LinA,g.j1AngA,g.j1LinB,g.j1AngB,g.j2LinC,g.j2AngC,
                   g.j2LinD,g.j2AngD,g.effectiveMass,g.accumulatedImpulse);
                break;
            }
            default: ok = false;
        }
    }

    template<class Set> void pairs(Set& s) {
        auto n = count(s.size(), UINT32_MAX, 8);
        if (reading()) {
            for (uint32_t i = 0; i < n && ok; ++i) {
                int a = 0, b = 0;
                io(a,b);
                s.emplace(a,b);
            }
        } else {
            std::vector<std::pair<int,int>> keys(s.begin(), s.end());
            std::sort(keys.begin(), keys.end());
            for (auto& p : keys) io(p.first,p.second);
        }
    }

    template<class Map> void pairMap(Map& m) {
        auto n = count(m.size(), UINT32_MAX, 12);
        if (reading()) {
            for (uint32_t i = 0; i < n && ok; ++i) {
                int a = 0, b = 0;
                io(a,b);
                io(m[{a,b}]);
            }
        } else {
            std::vector<std::pair<int,int>> keys;
            for (auto& p : m) keys.push_back(p.first);
            std::sort(keys.begin(), keys.end());
            for (auto& p : keys) io(p.first,p.second,m.at(p));
        }
    }

    void field(WarmStartData& ws) {
        io(ws.count);
        if (check(unsigned(ws.count) <= WarmStartData::MAX_STORED_IMPULSES))
            raw(ws.impulses, ws.count);
    }

    void fluids(World& w) {
        io(w.water.surfacePoint,w.water.normal,w.water.velocity,w.water.density,w.water.drag,
           w.hasActiveBuoyancy,w.air);
        bool grid = bool(w.airGrid);
        io(grid);
        if (grid) {
            if (reading()) w.airGrid = std::make_unique<AirGrid3D>();
            auto& g = *w.airGrid;
            io(g.nx,g.ny,g.nz,g.origin,g.spacing);
            vec(g.samples);
            if (!check(g.nx > 0 && g.ny > 0 && g.nz > 0 && g.spacing > 0 &&
                       uint64_t(g.nx)*g.ny <= g.samples.size() / 4 / g.nz &&
                       uint64_t(g.nx)*g.ny*g.nz*4 == g.samples.size())) return;
        }
        for (auto* b : w.bodiesList) {
            bool buoyant = w.buoyantBodies.count(b), aero = w.aeroBodies.count(b);
            io(buoyant,aero);
            if (buoyant) {
                auto& f = w.buoyantBodies[b];
                io(f.linearDrag,f.angularDrag,f.enabled);
            }
            if (aero) {
                auto& f = w.aeroBodies[b];
                io(f.cd,f.referenceArea,f.shear,f.automatic);
                vec(f.dragSurfaces);
                auto n = count(f.liftingSurfaces.size(), UINT32_MAX, 44);
                if (reading()) f.liftingSurfaces.resize(n);
                for (auto& s : f.liftingSurfaces) {
                    io(s.localCenter,s.localChordAxis,s.localNormalAxis,s.area);
                    vec(s.polar);
                    io(s.id,s.hingeOrigin,s.hingeAxis,s.chordLength,s.deflection);
                    auto m = count(s.flapPolars.size(), UINT32_MAX, 8);
                    if (reading()) s.flapPolars.resize(m);
                    for (auto& row : s.flapPolars) {
                        io(row.deflection);
                        vec(row.polar);
                    }
                }
            }
        }
        bool fields = bool(w.forceFields);
        io(fields);
        if (fields) {
            if (reading()) w.forceFields = std::make_unique<ForceFieldRegistry>();
            io(w.forceFields->nextId);
            auto& defs = w.forceFields->fields;
            auto n = count(defs.size(), UINT32_MAX, 46);
            auto it = defs.begin();
            for (uint32_t i = 0; i < n && ok; ++i) {
                int id = reading() ? 0 : (it++)->first;
                io(id);
                auto& f = defs[id];
                io(f.sphere,f.x,f.y,f.z,f.endX,f.endY,f.endZ,f.fx,f.fy,f.fz,f.filtered,f.mask);
            }
        }
    }

    bool run(World& w) {
        io(w.gravity,w.timeStep,w.invTimeStep,w.velocityIterations,w.positionIterations,
           w.velocitySubSteps,w.maxCCDSubSteps,w.speculativeMargin,w.hasPenetrationResolution,w.hasRestitution,
           w.hasFriction,w.hasKrb,w.nextFixtureId);
        if (!check(w.velocitySubSteps > 0 && unsigned(w.maxCCDSubSteps) <= 64 && w.nextFixtureId > 0)) return false;
        pool(w.shapePool);
        objects(w);
        tree(w);
        auto n = count(w.jointsMap.size(), UINT32_MAX, 16);
        if (reading()) {
            for (uint32_t i = 0; i < n && ok; ++i) joint(w,nullptr);
        } else {
            for (bool gear : {false,true})
                for (auto& j : w.jointsMap)
                    if ((j.second->getType() == JointType::GEAR) == gear) joint(w,j.second.get());
        }
        pairs(w.disabledPairs);
        pairs(w.currentPairs);
        pairs(w.prevPairs);
        pairMap(w.bodyContactCounts);
        pairMap(w.resolvedImpulses);
        pairMap(w.warmStartImpulses);
        vec(w.eventData);
        fluids(w);
        io(w.loadReports.enabled);
        vec(w.loadReports.pending);
        if (reading()) for (const auto& p : w.loadReports.pending) {
            auto* body = w.getBody(p.bodyId);
            auto* fixture = w.getFixture(p.fixtureId);
            if (!check(w.loadReports.enabled && body && unsigned(p.kind) <= unsigned(LoadKind::AngularImpulse) &&
                       (p.fixtureId == -1 || (fixture && fixture->body == body)))) return false;
        }
        return ok && pos == bytes.size();
    }
};

void World::writeSnapshot(std::vector<uint8_t>& bytes) {
    bytes.clear();
    bytes.resize(header);
    SnapshotArchive writer{bytes, &bytes, header};
    if (!writer.run(*this)) {
        bytes.clear();
        return;
    }
    uint32_t info[] = {magic, version, uint32_t(bytes.size()), checksum(bytes)};
    std::memcpy(bytes.data(), info, header);
}

std::vector<uint8_t> World::takeSnapshot() {
    std::vector<uint8_t> bytes;
    writeSnapshot(bytes);
    return bytes;
}

bool World::restoreSnapshot(const std::vector<uint8_t>& bytes) {
    if (bytes.size() < header) return false;
    uint32_t info[4];
    std::memcpy(info, bytes.data(), header);
    if (info[0] != magic || info[1] != version || info[2] != bytes.size() || info[3] != checksum(bytes))
        return false;
    // Decode once in isolation. Body and Fixture hold World& references, so
    // swapping the temporary into this world would leave dangling references.
    {
        World staging;
        if (!SnapshotArchive{bytes,nullptr,header}.run(staging)) return false;
    }
    clear();
    tempBodyIdMap.clear();
    tempFixtureIdMap.clear();
    return SnapshotArchive{bytes,nullptr,header}.run(*this);
}

#ifdef __EMSCRIPTEN__
emscripten_val World::snapshotView() {
    writeSnapshot(snapshotBytes);
    return emscripten_val(emscripten::typed_memory_view(snapshotBytes.size(), snapshotBytes.data()));
}

emscripten_val World::snapshotInput(unsigned size) {
    snapshotBytes.resize(size);
    return emscripten_val(emscripten::typed_memory_view(snapshotBytes.size(), snapshotBytes.data()));
}
#endif
