#include "world.h"
#include "body.h"
#include "fixture.h"
#include "joint.h"
#include <algorithm>
#include <cmath>

// Main 3D Simulation Step — mirrors Gearbox2D's single-pass Sequential Impulse pipeline:
//   1. Joint wake propagation & per-step flag/diagnostic resets + previous transform capture
//   2. Per-substep:
//      a. Wake on queued forces/impulses, sample ForceFields, Buoyancy, Aerodynamics
//      b. Apply discrete linear & angular impulses (sparse SIMD skip)
//      c. 4-wide Highway SIMD velocity integration (gravity, forces, torques, damping)
//      d. Sync fixtures & 3D BVH leaves
//      e. Broadphase pair generation (3D mask-pruned BVH)
//      f. Narrowphase 3D contact manifold generation (stub)
//      g. Island DFS -> PreSolve (KRB + warm start) -> Velocity PGS -> SIMD Position Integration -> Position PGS -> Sleep evaluation
//   3. Contact lifecycle events (COLLISION_START / COLLISION_END)
void World::step() {
    currentPairs.clear();

    // 1. Propagate wakefulness along joints when any body is asleep
    if (!jointsMap.empty() && std::any_of(bodiesList.begin(), bodiesList.end(), [](Body* b) {
            return b->isSleeping && b->type != ObjectType::FIXED_OBJECT;
        })) {
        bool changed = true;
        while (changed) {
            changed = false;
            for (auto& pair : jointsMap) {
                Joint* j = pair.second.get();
                Body* connected[4] = {j->bodyA, j->bodyB, nullptr, nullptr};
                int count = 2;
                if (j->getType() == JointType::GEAR) {
                    auto* gj = static_cast<GearJoint*>(j);
                    connected[2] = gj->bodyC;
                    connected[3] = gj->bodyD;
                    count = 4;
                }
                bool anyAwake = false;
                for (int k = 0; k < count; ++k) {
                    Body* b = connected[k];
                    if (b && !b->isSleeping && b->type != ObjectType::FIXED_OBJECT) {
                        anyAwake = true;
                        break;
                    }
                }
                if (anyAwake) {
                    for (int k = 0; k < count; ++k) {
                        Body* b = connected[k];
                        if (b && b->isSleeping && b->type != ObjectType::FIXED_OBJECT) {
                            b->wakeUp();
                            changed = true;
                        }
                    }
                }
            }
        }
    }

    struct QueuedLoad { int index; float fx, fy, fz, tx, ty, tz; };
    std::vector<QueuedLoad> stepLoads;

    const int bodyCount = static_cast<int>(bodiesList.size());
    for (int i = 0; i < bodyCount; ++i) {
        liveBodyIntData[GET_BODY_IDATA_INDEX(i, BODY_IDATA_FLAGS)] &= ~(HAS_AABB_COLLISION | HAS_PHYSICAL_COLLISION);

        if (velocitySubSteps > 1) {
            float fx = liveBodyFloatData[GET_BODY_FDATA_INDEX(i, BODY_FDATA_NFX)];
            float fy = liveBodyFloatData[GET_BODY_FDATA_INDEX(i, BODY_FDATA_NFY)];
            float fz = liveBodyFloatData[GET_BODY_FDATA_INDEX(i, BODY_FDATA_NFZ)];
            float tx = liveBodyFloatData[GET_BODY_FDATA_INDEX(i, BODY_FDATA_NTX)];
            float ty = liveBodyFloatData[GET_BODY_FDATA_INDEX(i, BODY_FDATA_NTY)];
            float tz = liveBodyFloatData[GET_BODY_FDATA_INDEX(i, BODY_FDATA_NTZ)];
            if (fx != 0 || fy != 0 || fz != 0 || tx != 0 || ty != 0 || tz != 0) {
                stepLoads.push_back({i, fx, fy, fz, tx, ty, tz});
            }
        }

        // Clear per-step diagnostic accumulators
        liveBodyFloatData[GET_BODY_FDATA_INDEX(i, BODY_FDATA_FX)] = 0.0f;
        liveBodyFloatData[GET_BODY_FDATA_INDEX(i, BODY_FDATA_FY)] = 0.0f;
        liveBodyFloatData[GET_BODY_FDATA_INDEX(i, BODY_FDATA_FZ)] = 0.0f;
        liveBodyFloatData[GET_BODY_FDATA_INDEX(i, BODY_FDATA_TX)] = 0.0f;
        liveBodyFloatData[GET_BODY_FDATA_INDEX(i, BODY_FDATA_TY)] = 0.0f;
        liveBodyFloatData[GET_BODY_FDATA_INDEX(i, BODY_FDATA_TZ)] = 0.0f;
        liveBodyFloatData[GET_BODY_FDATA_INDEX(i, BODY_FDATA_IX)] = 0.0f;
        liveBodyFloatData[GET_BODY_FDATA_INDEX(i, BODY_FDATA_IY)] = 0.0f;
        liveBodyFloatData[GET_BODY_FDATA_INDEX(i, BODY_FDATA_IZ)] = 0.0f;
        liveBodyFloatData[GET_BODY_FDATA_INDEX(i, BODY_FDATA_IAX)] = 0.0f;
        liveBodyFloatData[GET_BODY_FDATA_INDEX(i, BODY_FDATA_IAY)] = 0.0f;
        liveBodyFloatData[GET_BODY_FDATA_INDEX(i, BODY_FDATA_IAZ)] = 0.0f;

        // Snapshot previous transform for render interpolation
        liveBodyFloatData[GET_BODY_FDATA_INDEX(i, BODY_FDATA_PREV_X)] = liveBodyFloatData[GET_BODY_FDATA_INDEX(i, BODY_FDATA_X)];
        liveBodyFloatData[GET_BODY_FDATA_INDEX(i, BODY_FDATA_PREV_Y)] = liveBodyFloatData[GET_BODY_FDATA_INDEX(i, BODY_FDATA_Y)];
        liveBodyFloatData[GET_BODY_FDATA_INDEX(i, BODY_FDATA_PREV_Z)] = liveBodyFloatData[GET_BODY_FDATA_INDEX(i, BODY_FDATA_Z)];
        liveBodyFloatData[GET_BODY_FDATA_INDEX(i, BODY_FDATA_PREV_QX)] = liveBodyFloatData[GET_BODY_FDATA_INDEX(i, BODY_FDATA_QX)];
        liveBodyFloatData[GET_BODY_FDATA_INDEX(i, BODY_FDATA_PREV_QY)] = liveBodyFloatData[GET_BODY_FDATA_INDEX(i, BODY_FDATA_QY)];
        liveBodyFloatData[GET_BODY_FDATA_INDEX(i, BODY_FDATA_PREV_QZ)] = liveBodyFloatData[GET_BODY_FDATA_INDEX(i, BODY_FDATA_QZ)];
        liveBodyFloatData[GET_BODY_FDATA_INDEX(i, BODY_FDATA_PREV_QW)] = liveBodyFloatData[GET_BODY_FDATA_INDEX(i, BODY_FDATA_QW)];
    }

    for (int i = 0; i < static_cast<int>(fixturesList.size()); ++i) {
        liveFixtureIntData[GET_FIXTURE_IDATA_INDEX(i, FIXTURE_IDATA_FLAGS)] &= ~(HAS_AABB_COLLISION | HAS_PHYSICAL_COLLISION);
    }

    eventData.clear();

    const float subStepDt = timeStep / static_cast<float>(velocitySubSteps);
    for (int s = 0; s < velocitySubSteps; ++s) {
        if (s > 0) {
            for (const auto& load : stepLoads) {
                liveBodyFloatData[GET_BODY_FDATA_INDEX(load.index, BODY_FDATA_NFX)] += load.fx;
                liveBodyFloatData[GET_BODY_FDATA_INDEX(load.index, BODY_FDATA_NFY)] += load.fy;
                liveBodyFloatData[GET_BODY_FDATA_INDEX(load.index, BODY_FDATA_NFZ)] += load.fz;
                liveBodyFloatData[GET_BODY_FDATA_INDEX(load.index, BODY_FDATA_NTX)] += load.tx;
                liveBodyFloatData[GET_BODY_FDATA_INDEX(load.index, BODY_FDATA_NTY)] += load.ty;
                liveBodyFloatData[GET_BODY_FDATA_INDEX(load.index, BODY_FDATA_NTZ)] += load.tz;
            }
        }

        _integrateVelocitiesSubStep(subStepDt);
        _syncFixturesAndBvh();
        _doBroadPhase();
        _doNarrowPhase(subStepDt);
        _buildAndSolveIslands(subStepDt);
    }

    _doContactManagement();
}

void World::_integrateVelocitiesSubStep(float dt) {
    // 1. Wake sleeping bodies with pending external forces/torques/impulses and sample force fields
    for (Body* body : bodiesList) {
        int bIdx = body->worldIndex;
        if (body->isSleeping && body->type == ObjectType::DYNAMIC_OBJECT) {
            bool hasInput =
                liveBodyFloatData[GET_BODY_FDATA_INDEX(bIdx, BODY_FDATA_NIX)] != 0.0f ||
                liveBodyFloatData[GET_BODY_FDATA_INDEX(bIdx, BODY_FDATA_NIY)] != 0.0f ||
                liveBodyFloatData[GET_BODY_FDATA_INDEX(bIdx, BODY_FDATA_NIZ)] != 0.0f ||
                liveBodyFloatData[GET_BODY_FDATA_INDEX(bIdx, BODY_FDATA_NIAX)] != 0.0f ||
                liveBodyFloatData[GET_BODY_FDATA_INDEX(bIdx, BODY_FDATA_NIAY)] != 0.0f ||
                liveBodyFloatData[GET_BODY_FDATA_INDEX(bIdx, BODY_FDATA_NIAZ)] != 0.0f ||
                liveBodyFloatData[GET_BODY_FDATA_INDEX(bIdx, BODY_FDATA_NFX)] != 0.0f ||
                liveBodyFloatData[GET_BODY_FDATA_INDEX(bIdx, BODY_FDATA_NFY)] != 0.0f ||
                liveBodyFloatData[GET_BODY_FDATA_INDEX(bIdx, BODY_FDATA_NFZ)] != 0.0f ||
                liveBodyFloatData[GET_BODY_FDATA_INDEX(bIdx, BODY_FDATA_NTX)] != 0.0f ||
                liveBodyFloatData[GET_BODY_FDATA_INDEX(bIdx, BODY_FDATA_NTY)] != 0.0f ||
                liveBodyFloatData[GET_BODY_FDATA_INDEX(bIdx, BODY_FDATA_NTZ)] != 0.0f;
            if (hasInput) body->wakeUp();
        }
        if (forceFields) forceFields->sample(*body);
        if (!body->isSleeping && body->type != ObjectType::FIXED_OBJECT) {
            body->timeSinceWake += dt;
        }
    }

    // 2. Fluid dynamics hooks (Buoyancy & Aerodynamics stubs)
    if (hasActiveBuoyancy) _applyBuoyancy(dt);
    if (!aeroBodies.empty()) _applyAerodynamics(dt);

    // 3. Apply discrete linear & angular impulses (SIMD-accelerated empty-block skip)
    const int bodyCount = static_cast<int>(bodiesList.size());
    const V128 zero = v128_splat_f32(0.0f);
    for (int first = 0; first < bodyCount; first += SIMD_LANE_COUNT) {
        auto pending = [&](int field) {
            return v128_ne_f32(v128_load_f32(&liveBodyFloatData[GET_BODY_FDATA_INDEX(first, field)]), zero);
        };
        V128 anyLin = v128_or(pending(BODY_FDATA_NIX), v128_or(pending(BODY_FDATA_NIY), pending(BODY_FDATA_NIZ)));
        V128 anyAng = v128_or(pending(BODY_FDATA_NIAX), v128_or(pending(BODY_FDATA_NIAY), pending(BODY_FDATA_NIAZ)));
        if (!v128_any_true(v128_or(anyLin, anyAng))) continue;

        for (int i = first; i < std::min(bodyCount, first + SIMD_LANE_COUNT); ++i) {
            Body* body = bodiesList[i];
            if (body->isSleeping || body->type != ObjectType::DYNAMIC_OBJECT) continue;

            float im = liveBodyFloatData[GET_BODY_FDATA_INDEX(i, BODY_FDATA_IM)];
            float nix = liveBodyFloatData[GET_BODY_FDATA_INDEX(i, BODY_FDATA_NIX)];
            float niy = liveBodyFloatData[GET_BODY_FDATA_INDEX(i, BODY_FDATA_NIY)];
            float niz = liveBodyFloatData[GET_BODY_FDATA_INDEX(i, BODY_FDATA_NIZ)];
            if (nix != 0.0f || niy != 0.0f || niz != 0.0f) {
                liveBodyFloatData[GET_BODY_FDATA_INDEX(i, BODY_FDATA_IX)] += nix;
                liveBodyFloatData[GET_BODY_FDATA_INDEX(i, BODY_FDATA_IY)] += niy;
                liveBodyFloatData[GET_BODY_FDATA_INDEX(i, BODY_FDATA_IZ)] += niz;
                liveBodyFloatData[GET_BODY_FDATA_INDEX(i, BODY_FDATA_VX)] += nix * im;
                liveBodyFloatData[GET_BODY_FDATA_INDEX(i, BODY_FDATA_VY)] += niy * im;
                liveBodyFloatData[GET_BODY_FDATA_INDEX(i, BODY_FDATA_VZ)] += niz * im;
                liveBodyFloatData[GET_BODY_FDATA_INDEX(i, BODY_FDATA_NIX)] = 0.0f;
                liveBodyFloatData[GET_BODY_FDATA_INDEX(i, BODY_FDATA_NIY)] = 0.0f;
                liveBodyFloatData[GET_BODY_FDATA_INDEX(i, BODY_FDATA_NIZ)] = 0.0f;
            }

            float niax = liveBodyFloatData[GET_BODY_FDATA_INDEX(i, BODY_FDATA_NIAX)];
            float niay = liveBodyFloatData[GET_BODY_FDATA_INDEX(i, BODY_FDATA_NIAY)];
            float niaz = liveBodyFloatData[GET_BODY_FDATA_INDEX(i, BODY_FDATA_NIAZ)];
            if (niax != 0.0f || niay != 0.0f || niaz != 0.0f) {
                liveBodyFloatData[GET_BODY_FDATA_INDEX(i, BODY_FDATA_IAX)] += niax;
                liveBodyFloatData[GET_BODY_FDATA_INDEX(i, BODY_FDATA_IAY)] += niay;
                liveBodyFloatData[GET_BODY_FDATA_INDEX(i, BODY_FDATA_IAZ)] += niaz;
                Vec3 dw = body->getWorldInverseInertia() * Vec3{niax, niay, niaz};
                liveBodyFloatData[GET_BODY_FDATA_INDEX(i, BODY_FDATA_WX)] += dw.x;
                liveBodyFloatData[GET_BODY_FDATA_INDEX(i, BODY_FDATA_WY)] += dw.y;
                liveBodyFloatData[GET_BODY_FDATA_INDEX(i, BODY_FDATA_WZ)] += dw.z;
                liveBodyFloatData[GET_BODY_FDATA_INDEX(i, BODY_FDATA_NIAX)] = 0.0f;
                liveBodyFloatData[GET_BODY_FDATA_INDEX(i, BODY_FDATA_NIAY)] = 0.0f;
                liveBodyFloatData[GET_BODY_FDATA_INDEX(i, BODY_FDATA_NIAZ)] = 0.0f;
            }
        }
    }

    // 4. Vectorized velocity integration (gravity, continuous forces, torques, damping)
    _integrateVelocitiesSIMD(dt);
}

void World::_syncFixturesAndBvh() {
    for (Fixture* f : fixturesList) {
        if (!f || !f->body) continue;
        if (f->body->isSleeping) continue;
        f->updateAabb();
        if (f->bvhNode >= 0) {
            f->bvhNode = bvh.moveLeaf(f->bvhNode, f->aabb, f->getCollisionProperties());
        }
    }
}

void World::_doBroadPhase() {
    broadPhasePairs.clear();
#ifdef GEARBOX_MT
    if (threadPool && fixturesList.size() >= 64) {
        std::vector<Bvh::BroadphaseTask> tasks;
        bvh.collectParallelTasks(tasks, 2);
        if (tasks.size() > 1) {
            std::vector<std::vector<std::pair<Fixture*, Fixture*>>> localPairs(tasks.size());
            for (size_t t = 0; t < tasks.size(); ++t) {
                threadPool->enqueueJob([this, &tasks, &localPairs, t]() {
                    bvh.executeTask(tasks[t], [&localPairs, t](Fixture* fA, Fixture* fB) {
                        localPairs[t].emplace_back(fA, fB);
                    });
                });
            }
            threadPool->wait();
            for (const auto& lp : localPairs) {
                for (const auto& p : lp) {
                    broadPhasePairs.push_back(p);
                    Fixture* fA = p.first;
                    Fixture* fB = p.second;
                    liveFixtureIntData[GET_FIXTURE_IDATA_INDEX(fA->worldIndex, FIXTURE_IDATA_FLAGS)] |= HAS_AABB_COLLISION;
                    liveFixtureIntData[GET_FIXTURE_IDATA_INDEX(fB->worldIndex, FIXTURE_IDATA_FLAGS)] |= HAS_AABB_COLLISION;
                    liveBodyIntData[GET_BODY_IDATA_INDEX(fA->body->worldIndex, BODY_IDATA_FLAGS)] |= HAS_AABB_COLLISION;
                    liveBodyIntData[GET_BODY_IDATA_INDEX(fB->body->worldIndex, BODY_IDATA_FLAGS)] |= HAS_AABB_COLLISION;
                }
            }
            return;
        }
    }
#endif
    bvh.queryPairs([this](Fixture* fA, Fixture* fB) {
        broadPhasePairs.emplace_back(fA, fB);
        liveFixtureIntData[GET_FIXTURE_IDATA_INDEX(fA->worldIndex, FIXTURE_IDATA_FLAGS)] |= HAS_AABB_COLLISION;
        liveFixtureIntData[GET_FIXTURE_IDATA_INDEX(fB->worldIndex, FIXTURE_IDATA_FLAGS)] |= HAS_AABB_COLLISION;
        liveBodyIntData[GET_BODY_IDATA_INDEX(fA->body->worldIndex, BODY_IDATA_FLAGS)] |= HAS_AABB_COLLISION;
        liveBodyIntData[GET_BODY_IDATA_INDEX(fB->body->worldIndex, BODY_IDATA_FLAGS)] |= HAS_AABB_COLLISION;
    });
}

void World::_doNarrowPhase(float dt) {
    contactConstraints.clear();
    for (Body* b : bodiesList) {
        if (b && !b->isSleeping) b->clearContacts();
    }
    for (const auto& pair : broadPhasePairs) {
        Fixture* fA = pair.first;
        Fixture* fB = pair.second;
        if (collisionSolver.solvePair(fA, fB, dt, contactConstraints)) {
            int idA = std::min(fA->id, fB->id);
            int idB = std::max(fA->id, fB->id);
            currentPairs.insert({idA, idB});
            // Wake sleeping dynamic body if touched by an awake non-static body
            if (fA->body->isSleeping && !fB->body->isSleeping && fB->body->type != ObjectType::FIXED_OBJECT) {
                fA->body->wakeUp();
            }
            if (fB->body->isSleeping && !fA->body->isSleeping && fA->body->type != ObjectType::FIXED_OBJECT) {
                fB->body->wakeUp();
            }
            fA->body->addContact(fB->body);
            fB->body->addContact(fA->body);
            liveFixtureIntData[GET_FIXTURE_IDATA_INDEX(fA->worldIndex, FIXTURE_IDATA_FLAGS)] |= HAS_PHYSICAL_COLLISION;
            liveFixtureIntData[GET_FIXTURE_IDATA_INDEX(fB->worldIndex, FIXTURE_IDATA_FLAGS)] |= HAS_PHYSICAL_COLLISION;
            liveBodyIntData[GET_BODY_IDATA_INDEX(fA->body->worldIndex, BODY_IDATA_FLAGS)] |= HAS_PHYSICAL_COLLISION;
            liveBodyIntData[GET_BODY_IDATA_INDEX(fB->body->worldIndex, BODY_IDATA_FLAGS)] |= HAS_PHYSICAL_COLLISION;
        }
    }
}

namespace {

void colorIslandContacts(Island& island, int bodyCount) {
    island.contactBatches.clear();
    if (island.contacts.empty()) return;

    // Greedy graph coloring: two contacts conflict if they share any dynamic body.
    std::vector<std::vector<ContactConstraint*>> colors;
    std::vector<std::vector<int>> colorUsedStamp;
    std::vector<int> bodyStamp(bodyCount, -1);

    for (ContactConstraint* c : island.contacts) {
        int idxA = (c->a && c->a->type == ObjectType::DYNAMIC_OBJECT) ? c->a->worldIndex : -1;
        int idxB = (c->b && c->b->type == ObjectType::DYNAMIC_OBJECT) ? c->b->worldIndex : -1;

        int chosen = -1;
        for (int col = 0; col < static_cast<int>(colors.size()); ++col) {
            bool conflict = false;
            if (idxA >= 0 && colorUsedStamp[col][idxA] == 1) conflict = true;
            if (idxB >= 0 && colorUsedStamp[col][idxB] == 1) conflict = true;
            if (!conflict) {
                chosen = col;
                break;
            }
        }
        if (chosen < 0) {
            chosen = static_cast<int>(colors.size());
            colors.emplace_back();
            colorUsedStamp.emplace_back(bodyCount, 0);
        }
        colors[chosen].push_back(c);
        if (idxA >= 0) colorUsedStamp[chosen][idxA] = 1;
        if (idxB >= 0) colorUsedStamp[chosen][idxB] = 1;
    }

    for (auto& colorGroup : colors) {
        for (size_t i = 0; i < colorGroup.size(); i += 4) {
            std::vector<ContactConstraint*> batch;
            batch.reserve(4);
            for (size_t k = 0; k < 4 && (i + k) < colorGroup.size(); ++k) {
                batch.push_back(colorGroup[i + k]);
            }
            island.contactBatches.push_back(std::move(batch));
        }
    }
}

} // namespace

void World::_buildAndSolveIslands(float dt) {
    const int bodyCount = static_cast<int>(bodiesList.size());
    if (bodyCount == 0) return;

    // Load hot SolverData for all bodies
    for (int i = 0; i < bodyCount; ++i) {
        solverBodies[i] = bodiesList[i]->getSolverData();
    }

    // Build per-body contact & joint adjacency for DFS island splitting
    std::vector<std::vector<ContactConstraint*>> bodyContacts(bodyCount);
    for (auto& c : contactConstraints) {
        c.inIsland = false;
        c.context.a = &solverBodies[c.a->worldIndex];
        c.context.b = &solverBodies[c.b->worldIndex];
        if (c.a->type == ObjectType::DYNAMIC_OBJECT) bodyContacts[c.a->worldIndex].push_back(&c);
        if (c.b->type == ObjectType::DYNAMIC_OBJECT) bodyContacts[c.b->worldIndex].push_back(&c);
    }

    std::vector<std::vector<Joint*>> bodyJoints(bodyCount);
    for (auto& pair : jointsMap) {
        Joint* j = pair.second.get();
        j->inIsland = false;
        if (j->bodyA) {
            j->context.a = &solverBodies[j->bodyA->worldIndex];
            if (j->bodyA->type == ObjectType::DYNAMIC_OBJECT) bodyJoints[j->bodyA->worldIndex].push_back(j);
        }
        if (j->bodyB) {
            j->context.b = &solverBodies[j->bodyB->worldIndex];
            if (j->bodyB->type == ObjectType::DYNAMIC_OBJECT) bodyJoints[j->bodyB->worldIndex].push_back(j);
        }
        if (j->getType() == JointType::GEAR) {
            auto* gj = static_cast<GearJoint*>(j);
            if (gj->bodyC) {
                gj->context.c = &solverBodies[gj->bodyC->worldIndex];
                if (gj->bodyC->type == ObjectType::DYNAMIC_OBJECT) bodyJoints[gj->bodyC->worldIndex].push_back(j);
            }
            if (gj->bodyD) {
                gj->context.d = &solverBodies[gj->bodyD->worldIndex];
                if (gj->bodyD->type == ObjectType::DYNAMIC_OBJECT) bodyJoints[gj->bodyD->worldIndex].push_back(j);
            }
        }
    }

    // DFS island splitting over awake dynamic bodies
    std::vector<uint8_t> visited(bodyCount, 0);
    std::vector<Body*> dfsStack;
    dfsStack.reserve(bodyCount);
    size_t islandCount = 0;

    for (int i = 0; i < bodyCount; ++i) {
        Body* seed = bodiesList[i];
        if (!seed || visited[i] || seed->isSleeping || seed->type != ObjectType::DYNAMIC_OBJECT) {
            continue;
        }

        if (islandCount >= islandScratch.size()) {
            islandScratch.emplace_back();
        }
        Island& island = islandScratch[islandCount++];
        island.clear();

        visited[i] = 1;
        dfsStack.clear();
        dfsStack.push_back(seed);

        while (!dfsStack.empty()) {
            Body* b = dfsStack.back();
            dfsStack.pop_back();
            if (b->isSleeping) b->wakeUp();
            island.bodies.push_back(b);

            for (ContactConstraint* c : bodyContacts[b->worldIndex]) {
                if (c->inIsland) continue;
                c->inIsland = true;
                island.contacts.push_back(c);

                Body* other = (c->a == b) ? c->b : c->a;
                if (other && other->type == ObjectType::DYNAMIC_OBJECT && !visited[other->worldIndex]) {
                    visited[other->worldIndex] = 1;
                    dfsStack.push_back(other);
                }
            }

            for (Joint* j : bodyJoints[b->worldIndex]) {
                if (j->inIsland) continue;
                j->inIsland = true;
                island.joints.push_back(j);

                auto pushOther = [&](Body* other) {
                    if (other && other->type == ObjectType::DYNAMIC_OBJECT && !visited[other->worldIndex]) {
                        visited[other->worldIndex] = 1;
                        dfsStack.push_back(other);
                    }
                };
                pushOther(j->bodyA);
                pushOther(j->bodyB);
                if (j->getType() == JointType::GEAR) {
                    auto* gj = static_cast<GearJoint*>(j);
                    pushOther(gj->bodyC);
                    pushOther(gj->bodyD);
                }
            }
        }

        colorIslandContacts(island, bodyCount);
    }

    // Solve velocity constraints across islands (parallelized via ThreadPool when GEARBOX_MT is active)
#ifdef GEARBOX_MT
    if (threadPool && islandCount > 1) {
        for (size_t idx = 0; idx < islandCount; ++idx) {
            threadPool->enqueueJob([this, idx, dt]() {
                _solveIsland(islandScratch[idx], dt);
            });
        }
        threadPool->wait();
    } else
#endif
    {
        for (size_t idx = 0; idx < islandCount; ++idx) {
            _solveIsland(islandScratch[idx], dt);
        }
    }

    // Store warm-start impulses & resolved impulse magnitudes sequentially (no lock contention)
    // Reset per-pair counts first so multi-manifold pairs (e.g. floor + wall on one TriangleMesh)
    // accumulate all manifold impulses instead of overwriting each other.
    for (size_t idx = 0; idx < islandCount; ++idx) {
        for (ContactConstraint* c : islandScratch[idx].contacts) {
            if (!c->fA || !c->fB) continue;
            std::pair<int, int> key{std::min(c->fA->id, c->fB->id), std::max(c->fA->id, c->fB->id)};
            warmStartImpulses[key].count = 0;
            resolvedImpulses[key] = 0.0f;
        }
    }
    for (size_t idx = 0; idx < islandCount; ++idx) {
        for (ContactConstraint* c : islandScratch[idx].contacts) {
            if (!c->fA || !c->fB) continue;
            std::pair<int, int> key{std::min(c->fA->id, c->fB->id), std::max(c->fA->id, c->fB->id)};
            WarmStartData& ws = warmStartImpulses[key];
            float totalNormalImpulse = 0.0f;
            for (int i = 0; i < c->pointCount; ++i) {
                if (ws.count < WarmStartData::MAX_STORED_IMPULSES) {
                    ws.impulses[ws.count].id = c->points[i].id;
                    ws.impulses[ws.count].localAnchorA = c->points[i].localAnchorA;
                    ws.impulses[ws.count].localAnchorB = c->points[i].localAnchorB;
                    ws.impulses[ws.count].normalImpulse = c->points[i].normalImpulse;
                    ws.impulses[ws.count].tangentImpulse1 = c->points[i].tangentImpulse1;
                    ws.impulses[ws.count].tangentImpulse2 = c->points[i].tangentImpulse2;
                    ++ws.count;
                }
                totalNormalImpulse += c->points[i].normalImpulse;
            }
            resolvedImpulses[key] += totalNormalImpulse;
        }
    }

    // Integrate positions for all awake bodies using 4-wide SIMD
    _integratePositionsSIMD(dt);

    // Position correction iterations per island:
    // Joint position correction always runs when positionIterations > 0, decoupled from
    // contact penetration resolution (hasPenetrationResolution).
    if (positionIterations > 0) {
#ifdef GEARBOX_MT
        if (threadPool && islandCount > 1) {
            for (size_t idx = 0; idx < islandCount; ++idx) {
                threadPool->enqueueJob([this, idx]() {
                    Island& isl = islandScratch[idx];
                    for (int iter = 0; iter < positionIterations; ++iter) {
                        for (Joint* j : isl.joints) j->solvePosition();
                        if (hasPenetrationResolution) {
                            const bool rev = (iter & 1) != 0;
                            if (!rev) {
                                for (ContactConstraint* c : isl.contacts) c->solvePosition(false);
                            } else {
                                for (size_t ci = isl.contacts.size(); ci-- > 0;) isl.contacts[ci]->solvePosition(true);
                            }
                        }
                    }
                });
            }
            threadPool->wait();
        } else
#endif
        {
            for (size_t idx = 0; idx < islandCount; ++idx) {
                Island& isl = islandScratch[idx];
                for (int iter = 0; iter < positionIterations; ++iter) {
                    for (Joint* j : isl.joints) j->solvePosition();
                    if (hasPenetrationResolution) {
                        const bool rev = (iter & 1) != 0;
                        if (!rev) {
                            for (ContactConstraint* c : isl.contacts) c->solvePosition(false);
                        } else {
                            for (size_t ci = isl.contacts.size(); ci-- > 0;) isl.contacts[ci]->solvePosition(true);
                        }
                    }
                }
            }
        }
    }

    // Per-island sleep evaluation
    for (size_t idx = 0; idx < islandCount; ++idx) {
        _evaluateSleeping(islandScratch[idx], dt);
    }
}

void World::_solveIsland(Island& island, float dt) {
    // Pre-solve constraints (warm start + 3D KRB energy tax + effective mass)
    for (Joint* j : island.joints) j->preSolve(dt);

    for (auto& batch : island.contactBatches) {
        if (batch.size() == 4) {
            ContactConstraint* ptrs[4] = {batch[0], batch[1], batch[2], batch[3]};
            ContactConstraint::preSolveSIMD(ptrs, dt, hasRestitution, hasPenetrationResolution, hasFriction, hasKrb);
        } else {
            for (ContactConstraint* c : batch) {
                c->preSolve(dt, hasRestitution, hasPenetrationResolution, hasFriction, hasKrb);
            }
        }
    }

    // Single-pass PGS velocity loop with Gearbox2D's interleaved order:
    // joints -> contacts -> soft springs (so contacts-last does not starve soft springs).
    for (int iter = 0; iter < velocityIterations; ++iter) {
        for (Joint* j : island.joints) {
            if (j->getType() == JointType::SPRING) continue;
            j->solveFast();
        }
        for (auto& batch : island.contactBatches) {
            if (batch.size() == 4) {
                ContactConstraint* ptrs[4] = {batch[0], batch[1], batch[2], batch[3]};
                ContactConstraint::solveFastSIMD(ptrs);
            } else {
                for (ContactConstraint* c : batch) c->solveFast();
            }
        }
        for (Joint* j : island.joints) {
            if (j->getType() == JointType::SPRING) j->solveFast();
        }
    }

    // Write solved velocities back to SoA buffers
    for (Body* b : island.bodies) {
        b->setSolverData(solverBodies[b->worldIndex]);
    }
}

void World::_evaluateSleeping(Island& island, float dt) {
    if (island.bodies.empty()) return;
    const float linThreshSq = SLEEP_VELOCITY_THRESHOLD * SLEEP_VELOCITY_THRESHOLD;
    const float angThreshSq = SLEEP_ANGULAR_VELOCITY_THRESHOLD * SLEEP_ANGULAR_VELOCITY_THRESHOLD;
    const bool worldHasGravity = gravity.magnitudeSquared() > 1e-12f;

    bool allEligible = true;
    float minSleepTimeRatio = 1e9f;

    for (Body* b : island.bodies) {
        if (!b->canSleep || b->type != ObjectType::DYNAMIC_OBJECT) {
            b->setSleepTimer(0.0f);
            allEligible = false;
            continue;
        }
        Vec3 v = b->getVelocity();
        Vec3 w = b->getAngularVelocity();
        bool slow = v.magnitudeSquared() < linThreshSq && w.magnitudeSquared() < angThreshSq;
        bool hasGravity = worldHasGravity && b->getGravityScale() != 0.0f;
        bool supported = (b->getContactCount() > 0 || !b->joints.empty());
        if (slow && (!hasGravity || supported)) {
            float t = b->getSleepTimer() + dt;
            b->setSleepTimer(t);
            float ratio = (b->sleepTimeRequired > 1e-6f) ? (t / b->sleepTimeRequired) : 1.0f;
            if (ratio < minSleepTimeRatio) minSleepTimeRatio = ratio;
        } else {
            b->setSleepTimer(0.0f);
            allEligible = false;
        }
    }

    if (allEligible && minSleepTimeRatio >= 1.0f) {
        island.canSleep = true;
        for (Body* b : island.bodies) {
            b->sleptOnSupport = (b->getContactCount() > 0);
            b->sleep();
        }
    }
}

void World::_doContactManagement() {
    // Emit COLLISION_START for new pairs
    for (const auto& pair : currentPairs) {
        if (prevPairs.find(pair) == prevPairs.end()) {
            Fixture* fA = getFixture(pair.first);
            Fixture* fB = getFixture(pair.second);
            if (fA && fB && fA->body && fB->body) {
                if (fA->wantsEvents() || fB->wantsEvents() || fA->body->wantsEvents() || fB->body->wantsEvents()) {
                    float impulse = 0.0f;
                    auto it = resolvedImpulses.find(pair);
                    if (it != resolvedImpulses.end()) impulse = it->second;
                    addEvent(static_cast<int>(EventType::COLLISION_START), fA->body->id, fB->body->id, fA->id, fB->id, impulse);
                }
            }
        }
    }

    // Emit COLLISION_END for separated pairs and prune stale warm-start cache
    for (const auto& pair : prevPairs) {
        if (currentPairs.find(pair) == currentPairs.end()) {
            warmStartImpulses.erase(pair);
            Fixture* fA = getFixture(pair.first);
            Fixture* fB = getFixture(pair.second);
            if (fA && fB && fA->body && fB->body) {
                if (fA->wantsEvents() || fB->wantsEvents() || fA->body->wantsEvents() || fB->body->wantsEvents()) {
                    addEvent(static_cast<int>(EventType::COLLISION_END), fA->body->id, fB->body->id, fA->id, fB->id, 0.0f);
                }
            }
        }
    }

    prevPairs = currentPairs;
    resolvedImpulses.clear();
}
