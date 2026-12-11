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
                if (!j->bodyA || !j->bodyB) continue;
                if (j->bodyA->isSleeping != j->bodyB->isSleeping) {
                    if (j->bodyA->isSleeping && j->bodyA->type != ObjectType::FIXED_OBJECT) {
                        j->bodyA->wakeUp();
                        changed = true;
                    } else if (j->bodyB->isSleeping && j->bodyB->type != ObjectType::FIXED_OBJECT) {
                        j->bodyB->wakeUp();
                        changed = true;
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
        if (f->bvhNode) {
            f->bvhNode = bvh.moveLeaf(f->bvhNode, f->aabb, f->getCollisionProperties());
        }
    }
}

void World::_doBroadPhase() {
    broadPhasePairs.clear();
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
    for (const auto& pair : broadPhasePairs) {
        Fixture* fA = pair.first;
        Fixture* fB = pair.second;
        if (collisionSolver.solvePair(fA, fB, dt, contactConstraints)) {
            currentPairs.insert({fA->id, fB->id});
            liveFixtureIntData[GET_FIXTURE_IDATA_INDEX(fA->worldIndex, FIXTURE_IDATA_FLAGS)] |= HAS_PHYSICAL_COLLISION;
            liveFixtureIntData[GET_FIXTURE_IDATA_INDEX(fB->worldIndex, FIXTURE_IDATA_FLAGS)] |= HAS_PHYSICAL_COLLISION;
            liveBodyIntData[GET_BODY_IDATA_INDEX(fA->body->worldIndex, BODY_IDATA_FLAGS)] |= HAS_PHYSICAL_COLLISION;
            liveBodyIntData[GET_BODY_IDATA_INDEX(fB->body->worldIndex, BODY_IDATA_FLAGS)] |= HAS_PHYSICAL_COLLISION;
        }
    }
}

void World::_buildAndSolveIslands(float dt) {
    // Load hot SolverData for awake bodies
    const int bodyCount = static_cast<int>(bodiesList.size());
    for (int i = 0; i < bodyCount; ++i) {
        solverBodies[i] = bodiesList[i]->getSolverData();
    }

    // Build a single starter island (to be split into DFS islands + graph-colored SIMD batches)
    if (islandScratch.empty()) islandScratch.emplace_back();
    Island& island = islandScratch[0];
    island.clear();

    for (Body* b : bodiesList) {
        if (!b->isSleeping && b->type != ObjectType::FIXED_OBJECT) {
            island.bodies.push_back(b);
        }
    }
    for (auto& c : contactConstraints) {
        c.context.a = &solverBodies[c.a->worldIndex];
        c.context.b = &solverBodies[c.b->worldIndex];
        island.contacts.push_back(&c);
    }
    for (auto& pair : jointsMap) {
        Joint* j = pair.second.get();
        if (j->bodyA) j->context.a = &solverBodies[j->bodyA->worldIndex];
        if (j->bodyB) j->context.b = &solverBodies[j->bodyB->worldIndex];
        island.joints.push_back(j);
    }

    _solveIsland(island, dt);
    _integratePositionsSIMD(dt);

    // Position correction iterations
    if (hasPenetrationResolution) {
        for (int iter = 0; iter < positionIterations; ++iter) {
            for (Joint* j : island.joints) j->solvePosition();
            for (ContactConstraint* c : island.contacts) c->solvePosition();
        }
    }

    _evaluateSleeping(island, dt);
}

void World::_solveIsland(Island& island, float dt) {
    // Pre-solve constraints (warm start + KRB energy tax + effective mass)
    for (Joint* j : island.joints) j->preSolve(dt);
    for (ContactConstraint* c : island.contacts) {
        c->preSolve(dt, hasRestitution, hasPenetrationResolution, hasFriction, hasKrb);
    }

    // Single-pass PGS velocity loop with Gearbox2D's interleaved order:
    // joints -> contacts -> soft springs (so contacts-last does not starve soft springs).
    for (int iter = 0; iter < velocityIterations; ++iter) {
        for (Joint* j : island.joints) j->solveFast();
        for (ContactConstraint* c : island.contacts) c->solveFast();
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
    const float linThreshSq = SLEEP_VELOCITY_THRESHOLD * SLEEP_VELOCITY_THRESHOLD;
    const float angThreshSq = SLEEP_ANGULAR_VELOCITY_THRESHOLD * SLEEP_ANGULAR_VELOCITY_THRESHOLD;

    for (Body* b : island.bodies) {
        if (!b->canSleep || b->type != ObjectType::DYNAMIC_OBJECT) {
            b->setSleepTimer(0.0f);
            continue;
        }
        // Only sleep if velocity & angular velocity stay below thresholds (and no gravity or supported)
        Vec3 v = b->getVelocity();
        Vec3 w = b->getAngularVelocity();
        bool slow = v.magnitudeSquared() < linThreshSq && w.magnitudeSquared() < angThreshSq;
        bool hasGravity = gravity.magnitudeSquared() > 1e-12f && b->getGravityScale() != 0.0f;
        if (slow && (!hasGravity || b->getContactCount() > 0 || !b->joints.empty())) {
            float t = b->getSleepTimer() + dt;
            b->setSleepTimer(t);
            if (t >= b->sleepTimeRequired) {
                b->sleep();
            }
        } else {
            b->setSleepTimer(0.0f);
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

    // Emit COLLISION_END for separated pairs
    for (const auto& pair : prevPairs) {
        if (currentPairs.find(pair) == currentPairs.end()) {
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
