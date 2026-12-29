#include "world.h"
#include "body.h"
#include "fixture.h"
#include "joint.h"
#include <algorithm>
#include <cmath>

namespace {
bool jointEnabled(const Joint& joint) {
    if (!joint.bodyA->isEnabled() || !joint.bodyB->isEnabled()) return false;
    if (joint.getType() != JointType::GEAR) return true;
    const auto& gear = static_cast<const GearJoint&>(joint);
    return gear.bodyC->isEnabled() && gear.bodyD->isEnabled();
}
}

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
    jointBreakEvents.clear();
    for (auto& entry : jointsMap) entry.second->clearReactions();

    // 1. Propagate wakefulness along joints when any body is asleep
    if (!jointsMap.empty() && std::any_of(bodiesList.begin(), bodiesList.end(), [](Body* b) {
            return b->isSleeping && b->type != ObjectType::FIXED_OBJECT;
        })) {
        bool changed = true;
        while (changed) {
            changed = false;
            for (auto& pair : jointsMap) {
                Joint* j = pair.second.get();
                if (!jointEnabled(*j)) continue;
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

    bool hasCCD = false;
    stepLoadsScratch.clear();

    const int bodyCount = static_cast<int>(bodiesList.size());
    for (int i = 0; i < bodyCount; ++i) {
        liveBodyIntData[GET_BODY_IDATA_INDEX(i, BODY_IDATA_FLAGS)] &= ~(HAS_AABB_COLLISION | HAS_PHYSICAL_COLLISION);

        const int flags = liveBodyIntData[GET_BODY_IDATA_INDEX(i, BODY_IDATA_FLAGS)];
        hasCCD |= (flags & (IS_DISABLED | CCD_ENABLED)) == CCD_ENABLED;
        if (velocitySubSteps > 1 && !(flags & IS_DISABLED)) {
            float fx = liveBodyFloatData[GET_BODY_FDATA_INDEX(i, BODY_FDATA_NFX)];
            float fy = liveBodyFloatData[GET_BODY_FDATA_INDEX(i, BODY_FDATA_NFY)];
            float fz = liveBodyFloatData[GET_BODY_FDATA_INDEX(i, BODY_FDATA_NFZ)];
            float tx = liveBodyFloatData[GET_BODY_FDATA_INDEX(i, BODY_FDATA_NTX)];
            float ty = liveBodyFloatData[GET_BODY_FDATA_INDEX(i, BODY_FDATA_NTY)];
            float tz = liveBodyFloatData[GET_BODY_FDATA_INDEX(i, BODY_FDATA_NTZ)];
            if (fx != 0 || fy != 0 || fz != 0 || tx != 0 || ty != 0 || tz != 0) {
                stepLoadsScratch.push_back({i, fx, fy, fz, tx, ty, tz});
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
    contactReports.clear();
    loadReports.rows.clear();
    loadReports.surfaces.clear();

    const float subStepDt = timeStep / static_cast<float>(velocitySubSteps);
    for (int s = 0; s < velocitySubSteps; ++s) {
        contactReports.substep = s;
        if (loadReports.enabled) {
            loadReports.substep = s;
            loadReports.timeOffset = s * subStepDt;
        }
        if (diagnosticsEnabled) {
            diagBuffers.clearFluidStepData();
        }
        if (s > 0) {
            for (const auto& load : stepLoadsScratch) {
                liveBodyFloatData[GET_BODY_FDATA_INDEX(load.index, BODY_FDATA_NFX)] += load.fx;
                liveBodyFloatData[GET_BODY_FDATA_INDEX(load.index, BODY_FDATA_NFY)] += load.fy;
                liveBodyFloatData[GET_BODY_FDATA_INDEX(load.index, BODY_FDATA_NFZ)] += load.fz;
                liveBodyFloatData[GET_BODY_FDATA_INDEX(load.index, BODY_FDATA_NTX)] += load.tx;
                liveBodyFloatData[GET_BODY_FDATA_INDEX(load.index, BODY_FDATA_NTY)] += load.ty;
                liveBodyFloatData[GET_BODY_FDATA_INDEX(load.index, BODY_FDATA_NTZ)] += load.tz;
            }
        }

        for (auto& entry : jointsMap) entry.second->sampleMotorStart();
        _integrateVelocitiesSubStep(subStepDt);
        // External loads were integrated exactly once above. Advance the
        // entire world to each impact so joint-connected bodies stay in sync.
        const bool sweep = hasCCD && maxCCDSubSteps > 0;
        float remaining = subStepDt;
        for (int pass = 0; ; ++pass) {
            // Shared sample clock for joint shocks and optional load reporting.
            loadReports.timeOffset = s * subStepDt + (subStepDt - remaining);
            _syncFixturesAndBvh();
            _doBroadPhase();
            _doNarrowPhase(remaining);
            const float segment = sweep ? _earliestImpactTime(remaining) : remaining;
            const float elapsed = _buildAndSolveIslands(segment, sweep);
            // Exhaustion leaves poses at the next impact. The next velocity
            // substep resolves it normally instead of crossing the obstacle.
            if (!sweep || pass >= maxCCDSubSteps || elapsed >= remaining || elapsed <= 0) break;
            remaining -= elapsed;
            for (auto& entry : jointsMap) entry.second->sampleMotorStart();
        }
    }

    loadReports.pending.clear();
    _doContactManagement();
    _finishJointBreaks();
}

void World::_integrateVelocitiesSubStep(float dt) {
    // Field/fluid contributions have their own post-limit samples.
    loadReports.sampling = true;
    // 1. Wake sleeping bodies with pending external forces/torques/impulses and sample force fields
    for (Body* body : bodiesList) {
        if (!body->isEnabled()) continue;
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
        if (loadReports.enabled && !body->isSleeping && body->type == ObjectType::DYNAMIC_OBJECT) {
            const Vec3 impulse = gravity * (body->getMass() * body->getGravityScale() * dt);
            if (impulse.magnitudeSquared() > 0)
                loadReports.append(LoadKind::Gravity, body->id, body->getPosition(), impulse, {}, dt);
        }
        if (forceFields) forceFields->sample(*body, dt);
        if (!body->isSleeping && body->type != ObjectType::FIXED_OBJECT) {
            body->timeSinceWake += dt;
        }
    }

    // 2. Fluid dynamics hooks (Buoyancy & Aerodynamics stubs)
    if (hasActiveBuoyancy) _applyBuoyancy(dt);
    if (!aeroBodies.empty()) _applyAerodynamics(dt);

    loadReports.sampling = false;
    if (loadReports.enabled) loadReports.emitPending(*this, dt);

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
            if (!body->isEnabled() || body->isSleeping || body->type != ObjectType::DYNAMIC_OBJECT) continue;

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
        if (f->bvhNode < 0 || f->body->isSleeping) continue;
        f->updateAabb();
        f->bvhNode = bvh.moveLeaf(f->bvhNode, f->aabb, f->getCollisionProperties());
    }
}

void World::_doBroadPhase() {
    broadPhasePairs.clear();
#ifdef GEARBOX_MT
    if (threadPool && fixturesList.size() >= 64) {
        bvh.collectParallelTasks(broadphaseTasksScratch, 2);
        const size_t taskCount = broadphaseTasksScratch.size();
        if (taskCount > 1) {
            if (broadphaseLocalPairsScratch.size() < taskCount) {
                broadphaseLocalPairsScratch.resize(taskCount);
            }
            for (size_t t = 0; t < taskCount; ++t) {
                broadphaseLocalPairsScratch[t].clear();
            }
            for (size_t t = 0; t < taskCount; ++t) {
                threadPool->enqueueJob([this, t]() {
                    auto& out = broadphaseLocalPairsScratch[t];
                    bvh.executeTask(broadphaseTasksScratch[t], [&out](Fixture* fA, Fixture* fB) {
                        out.emplace_back(fA, fB);
                    });
                });
            }
            threadPool->wait();
            for (size_t t = 0; t < taskCount; ++t) {
                for (const auto& p : broadphaseLocalPairsScratch[t]) {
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

inline int ctz64(uint64_t x) {
#if defined(__GNUC__) || defined(__clang__)
    return __builtin_ctzll(x);
#else
    int n = 0;
    while ((x & 1ULL) == 0ULL) { x >>= 1; ++n; }
    return n;
#endif
}

} // namespace

void World::_colorIslandContacts(Island& island, int bodyCount) {
    island.contactBatches.clear();
    if (island.contacts.empty()) return;

    if (static_cast<int>(colorMaskScratch.size()) < bodyCount) {
        colorMaskScratch.resize(bodyCount, 0ULL);
        colorGenScratch.resize(bodyCount, 0u);
    }
    if (++colorGenCounter == 0u) {
        std::fill(colorGenScratch.begin(), colorGenScratch.end(), 0u);
        colorGenCounter = 1u;
    }
    const uint32_t gen = colorGenCounter;

    // Zero-allocation O(contacts) greedy graph coloring via 64-bit per-body color bitmasks
    // and stack-allocated 4-wide batch accumulators.
    ContactBatch4 accum[64];
    int maxColor = -1;

    for (ContactConstraint* c : island.contacts) {
        int idxA = (c->a && c->a->type == ObjectType::DYNAMIC_OBJECT) ? c->a->worldIndex : -1;
        int idxB = (c->b && c->b->type == ObjectType::DYNAMIC_OBJECT) ? c->b->worldIndex : -1;

        uint64_t mA = (idxA >= 0 && colorGenScratch[idxA] == gen) ? colorMaskScratch[idxA] : 0ULL;
        uint64_t mB = (idxB >= 0 && colorGenScratch[idxB] == gen) ? colorMaskScratch[idxB] : 0ULL;
        uint64_t avail = ~(mA | mB);

        if (avail != 0ULL) {
            int col = ctz64(avail);
            while (maxColor < col) {
                accum[++maxColor].count = 0;
            }
            uint64_t bit = 1ULL << col;
            if (idxA >= 0) { colorGenScratch[idxA] = gen; colorMaskScratch[idxA] = mA | bit; }
            if (idxB >= 0) { colorGenScratch[idxB] = gen; colorMaskScratch[idxB] = mB | bit; }

            ContactBatch4& acc = accum[col];
            acc.ptrs[acc.count++] = c;
            if (acc.count == 4) {
                island.contactBatches.push_back(acc);
                acc.count = 0;
            }
        } else {
            // Extraordinary fallback (>64 simultaneous contacts on one dynamic body): run as scalar batch
            ContactBatch4 single;
            single.ptrs[0] = c;
            single.count = 1;
            island.contactBatches.push_back(single);
        }
    }

    for (int col = 0; col <= maxColor; ++col) {
        if (accum[col].count > 0) {
            island.contactBatches.push_back(accum[col]);
        }
    }
}

void World::_colorIslandSprings(Island& island, int bodyCount) {
    island.springBatches.clear();
    if (island.springJoints.empty()) return;

    if (static_cast<int>(colorMaskScratch.size()) < bodyCount) {
        colorMaskScratch.resize(bodyCount, 0ULL);
        colorGenScratch.resize(bodyCount, 0u);
    }
    if (++colorGenCounter == 0u) {
        std::fill(colorGenScratch.begin(), colorGenScratch.end(), 0u);
        colorGenCounter = 1u;
    }
    const uint32_t gen = colorGenCounter;

    SpringBatch4 accum[64];
    int maxColor = -1;

    for (SpringJoint* sp : island.springJoints) {
        int idxA = (sp->bodyA && sp->bodyA->type == ObjectType::DYNAMIC_OBJECT) ? sp->bodyA->worldIndex : -1;
        int idxB = (sp->bodyB && sp->bodyB->type == ObjectType::DYNAMIC_OBJECT) ? sp->bodyB->worldIndex : -1;

        uint64_t mA = (idxA >= 0 && colorGenScratch[idxA] == gen) ? colorMaskScratch[idxA] : 0ULL;
        uint64_t mB = (idxB >= 0 && colorGenScratch[idxB] == gen) ? colorMaskScratch[idxB] : 0ULL;
        uint64_t avail = ~(mA | mB);

        if (avail != 0ULL) {
            int col = ctz64(avail);
            while (maxColor < col) {
                accum[++maxColor].count = 0;
            }
            uint64_t bit = 1ULL << col;
            if (idxA >= 0) { colorGenScratch[idxA] = gen; colorMaskScratch[idxA] = mA | bit; }
            if (idxB >= 0) { colorGenScratch[idxB] = gen; colorMaskScratch[idxB] = mB | bit; }

            SpringBatch4& acc = accum[col];
            acc.ptrs[acc.count++] = sp;
            if (acc.count == 4) {
                island.springBatches.push_back(acc);
                acc.count = 0;
            }
        } else {
            SpringBatch4 single;
            single.ptrs[0] = sp;
            single.count = 1;
            island.springBatches.push_back(single);
        }
    }

    for (int col = 0; col <= maxColor; ++col) {
        if (accum[col].count > 0) {
            island.springBatches.push_back(accum[col]);
        }
    }
}

float World::_buildAndSolveIslands(float dt, bool sweep) {
    const int bodyCount = static_cast<int>(bodiesList.size());
    if (bodyCount == 0) {
        lastIslandCount = 0;
        return dt;
    }

    // Load hot SolverData for all bodies
    for (int i = 0; i < bodyCount; ++i) {
        solverBodies[i] = bodiesList[i]->getSolverData();
    }

    // Lazily size reusable per-body adjacency & DFS scratchpads (zero per-step heap allocations)
    if (static_cast<int>(bodyContactsScratch.size()) < bodyCount) {
        bodyContactsScratch.resize(bodyCount);
    }
    if (static_cast<int>(bodyJointsScratch.size()) < bodyCount) {
        bodyJointsScratch.resize(bodyCount);
    }
    if (static_cast<int>(visitedScratch.size()) < bodyCount) {
        visitedScratch.resize(bodyCount, 0);
    }
    for (int i = 0; i < bodyCount; ++i) {
        bodyContactsScratch[i].clear();
        bodyJointsScratch[i].clear();
        visitedScratch[i] = 0;
    }

    for (auto& c : contactConstraints) {
        c.inIsland = false;
        c.context.a = &solverBodies[c.a->worldIndex];
        c.context.b = &solverBodies[c.b->worldIndex];
        if (c.a->type == ObjectType::DYNAMIC_OBJECT) bodyContactsScratch[c.a->worldIndex].push_back(&c);
        if (c.b->type == ObjectType::DYNAMIC_OBJECT) bodyContactsScratch[c.b->worldIndex].push_back(&c);
    }

    for (auto& pair : jointsMap) {
        Joint* j = pair.second.get();
        j->inIsland = false;
        if (!jointEnabled(*j)) continue;
        if (j->bodyA) {
            j->context.a = &solverBodies[j->bodyA->worldIndex];
            if (j->bodyA->type == ObjectType::DYNAMIC_OBJECT) bodyJointsScratch[j->bodyA->worldIndex].push_back(j);
        }
        if (j->bodyB) {
            j->context.b = &solverBodies[j->bodyB->worldIndex];
            if (j->bodyB->type == ObjectType::DYNAMIC_OBJECT) bodyJointsScratch[j->bodyB->worldIndex].push_back(j);
        }
        if (j->getType() == JointType::GEAR) {
            auto* gj = static_cast<GearJoint*>(j);
            if (gj->bodyC) {
                gj->context.c = &solverBodies[gj->bodyC->worldIndex];
                if (gj->bodyC->type == ObjectType::DYNAMIC_OBJECT) bodyJointsScratch[gj->bodyC->worldIndex].push_back(j);
            }
            if (gj->bodyD) {
                gj->context.d = &solverBodies[gj->bodyD->worldIndex];
                if (gj->bodyD->type == ObjectType::DYNAMIC_OBJECT) bodyJointsScratch[gj->bodyD->worldIndex].push_back(j);
            }
        }
    }

    // DFS island splitting over awake dynamic bodies
    dfsStackScratch.clear();
    size_t islandCount = 0;

    for (int i = 0; i < bodyCount; ++i) {
        Body* seed = bodiesList[i];
        if (!seed || visitedScratch[i] || !seed->isEnabled() || seed->isSleeping || seed->type != ObjectType::DYNAMIC_OBJECT) {
            continue;
        }

        if (islandCount >= islandScratch.size()) {
            islandScratch.emplace_back();
        }
        Island& island = islandScratch[islandCount++];
        island.clear();

        visitedScratch[i] = 1;
        dfsStackScratch.clear();
        dfsStackScratch.push_back(seed);

        while (!dfsStackScratch.empty()) {
            Body* b = dfsStackScratch.back();
            dfsStackScratch.pop_back();
            if (b->isSleeping) b->wakeUp();
            island.bodies.push_back(b);

            for (ContactConstraint* c : bodyContactsScratch[b->worldIndex]) {
                if (c->inIsland) continue;
                c->inIsland = true;
                island.contacts.push_back(c);

                Body* other = (c->a == b) ? c->b : c->a;
                if (other && other->type == ObjectType::DYNAMIC_OBJECT && !visitedScratch[other->worldIndex]) {
                    visitedScratch[other->worldIndex] = 1;
                    dfsStackScratch.push_back(other);
                }
            }

            for (Joint* j : bodyJointsScratch[b->worldIndex]) {
                if (j->inIsland) continue;
                j->inIsland = true;
                island.joints.push_back(j);
                if (j->getType() == JointType::SPRING) {
                    island.springJoints.push_back(static_cast<SpringJoint*>(j));
                } else {
                    island.nonSpringJoints.push_back(j);
                }

                auto pushOther = [&](Body* other) {
                    if (other && other->type == ObjectType::DYNAMIC_OBJECT && !visitedScratch[other->worldIndex]) {
                        visitedScratch[other->worldIndex] = 1;
                        dfsStackScratch.push_back(other);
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

        _colorIslandContacts(island, bodyCount);
        _colorIslandSprings(island, bodyCount);
    }

    lastIslandCount = islandCount;

    // Capture point velocities before warm-starting. The post-solve pass below
    // visits the same stable island/contact order after all workers have joined.
    size_t reportRow = contactReports.count();
    if (contactReports.enabled) {
        for (size_t idx = 0; idx < islandCount; ++idx) {
            for (const auto* c : islandScratch[idx].contacts) {
                if (!c->fA || !c->fB) continue;
                for (int i = 0; i < c->pointCount; ++i) {
                    const auto& pt = c->points[i];
                    contactReports.append(c->fA, c->fB, c->normal, pt.point, pt.depth, pt.id.key, false);
                }
            }
        }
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
            // resolvedImpulses accumulates across the entire world step.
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
                if (contactReports.enabled) contactReports.resolve(reportRow++, *c, c->points[i]);
            }
            resolvedImpulses[key] += totalNormalImpulse;
        }
    }

    // A rebound or joint impulse can create a new earlier impact. Recast
    // with the solved velocities before integrating any positions.
    if (sweep && (!contactConstraints.empty() || !jointsMap.empty())) {
        dt = _earliestImpactTime(dt);
    }
    if (loadReports.enabled) {
        for (size_t idx = 0; idx < islandCount; ++idx)
            for (const auto* c : islandScratch[idx].contacts) loadReports.contact(*c, dt);
    }
    // Record each solved interval once, before position correction. The
    // final multipliers include the warm start and all PGS adjustments.
    // Resolve axes now since subsequent CCD splits can rotate the joint.
    if (!jointsMap.empty()) {
        for (size_t idx = 0; idx < islandCount; ++idx) {
            for (Joint* j : islandScratch[idx].joints) {
                j->recordMotorWork();
                const JointReaction impulse = j->intervalReaction();
                if (loadReports.enabled) loadReports.joint(*j, impulse, dt);
                const auto& limits = j->breakLimits;
                if (!limits.triggered && (limits.impulse >= 0 || limits.angularImpulse >= 0))
                    _checkJointBreak(*j, impulse, true, loadReports.timeOffset, dt);
                j->stepReaction.linear += impulse.linear;
                j->stepReaction.angular += impulse.angular;
                if (j->getType() == JointType::HINGE) {
                    j->stepMotorImpulse += j->intervalMotorReaction().angular;
                    j->stepLimitImpulse += j->intervalLimitReaction().angular;
                } else if (j->getType() == JointType::SLIDER) {
                    j->stepMotorImpulse += j->intervalMotorReaction().linear;
                    j->stepLimitImpulse += j->intervalLimitReaction().linear;
                }
            }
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
    return dt;
}

void World::_solveIsland(Island& island, float dt) {
    // 1. Pre-solve non-spring joints
    for (Joint* j : island.nonSpringJoints) {
        j->preSolve(dt);
    }

    // 2. Pre-solve contacts ONCE into pre-packed 4-wide ContactSimdBatch structs (zero per-iter gather)
    island.simdContactBatches.clear();
    island.scalarContacts.clear();
    for (const auto& batch : island.contactBatches) {
        if (batch.count == 4) {
            island.simdContactBatches.emplace_back();
            ContactSimdBatch& sb = island.simdContactBatches.back();
            for (int k = 0; k < 4; ++k) sb.ptrs[k] = batch.ptrs[k];
            ContactConstraint::preSolveBatchSIMD(sb, dt, hasRestitution, hasPenetrationResolution, hasFriction, hasKrb);
        } else {
            for (int k = 0; k < batch.count; ++k) {
                ContactConstraint* c = batch.ptrs[k];
                c->preSolve(dt, hasRestitution, hasPenetrationResolution, hasFriction, hasKrb);
                island.scalarContacts.push_back(c);
            }
        }
    }

    // 3. Pre-solve soft springs ONCE into pre-packed 4-wide SpringSimdBatch structs
    island.simdSpringBatches.clear();
    island.scalarSprings.clear();
    for (const auto& batch : island.springBatches) {
        if (batch.count == 4) {
            island.simdSpringBatches.emplace_back();
            SpringSimdBatch& sb = island.simdSpringBatches.back();
            sb.count = 4;
            for (int k = 0; k < 4; ++k) sb.ptrs[k] = batch.ptrs[k];
            SpringJoint::preSolveBatchSIMD(sb, dt);
        } else {
            for (int k = 0; k < batch.count; ++k) {
                SpringJoint* sp = batch.ptrs[k];
                sp->preSolve(dt);
                island.scalarSprings.push_back(sp);
            }
        }
    }

    // 4. Single-pass PGS velocity loop with interleaved order:
    // non-spring joints -> contacts -> soft springs (so contacts-last does not starve soft springs).
    for (int iter = 0; iter < velocityIterations; ++iter) {
        const bool isLastIter = (iter == velocityIterations - 1);
        for (Joint* j : island.nonSpringJoints) {
            j->solveFast();
        }
        for (auto& sb : island.simdContactBatches) {
            ContactConstraint::solveFastBatchSIMD(sb, isLastIter);
        }
        for (ContactConstraint* c : island.scalarContacts) {
            c->solveFast(isLastIter);
        }
        for (auto& sb : island.simdSpringBatches) {
            SpringJoint::solveFastBatchSIMD(sb, isLastIter);
        }
        for (SpringJoint* sp : island.scalarSprings) {
            sp->solveFast();
        }
    }

    // 5. Write solved velocities back to SoA buffers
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
    for (size_t i = 0; i < contactReports.count(); ++i) {
        const auto* ids = &contactReports.ints[i * ContactReports::INT_STRIDE];
        const auto it = resolvedImpulses.find({ids[2], ids[3]});
        if (it != resolvedImpulses.end())
            contactReports.floats[i * ContactReports::FLOAT_STRIDE + 17] = it->second;
    }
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
