#include "world.h"
#include "body.h"
#include "fixture.h"
#include "joint.h"

// Salvaged directly from Gearbox2D: keeps internal IDs compact for long-running worlds.
void World::updateBodyId(int oldId, int newId) {
    if (oldId == newId) return;
    auto it = bodiesMap.find(oldId);
    if (it != bodiesMap.end()) {
        Body* b = it->second;
        bodiesMap.erase(it);
        if (oldId >= 0 && oldId < static_cast<int>(_idToBody.size())) _idToBody[oldId] = nullptr;
        b->id = newId;
        liveBodyIntData[GET_BODY_IDATA_INDEX(b->worldIndex, BODY_IDATA_ID)] = newId;
        bodiesMap[newId] = b;
        if (newId >= static_cast<int>(_idToBody.size())) _idToBody.resize(newId + 1, nullptr);
        _idToBody[newId] = b;
        tempBodyIdMap[oldId] = newId;
    }
}

void World::updateFixtureId(int oldId, int newId) {
    if (oldId == newId) return;
    auto it = fixturesMap.find(oldId);
    if (it != fixturesMap.end()) {
        Fixture* f = it->second;
        fixturesMap.erase(it);
        if (oldId >= 0 && oldId < static_cast<int>(_idToFixture.size())) _idToFixture[oldId] = nullptr;
        f->id = newId;
        liveFixtureIntData[GET_FIXTURE_IDATA_INDEX(f->worldIndex, FIXTURE_IDATA_ID)] = newId;
        fixturesMap[newId] = f;
        if (newId >= static_cast<int>(_idToFixture.size())) _idToFixture.resize(newId + 1, nullptr);
        _idToFixture[newId] = f;
        tempFixtureIdMap[oldId] = newId;
    }
}

void World::updateJointId(int oldId, int newId) {
    if (oldId == newId) return;
    auto it = jointsMap.find(oldId);
    if (it != jointsMap.end()) {
        std::unique_ptr<Joint> j = std::move(it->second);
        jointsMap.erase(it);
        for (auto& row : loadReports.rows)
            if (row.jointId == oldId) row.jointId = newId;
        j->id = newId;
        jointsMap[newId] = std::move(j);
    }
}

void World::syncDefragmentedIds() {
    auto remapPair = [](const std::unordered_map<int, int>& map, int id) {
        auto it = map.find(id);
        return (it != map.end()) ? it->second : id;
    };

    for (size_t offset = 0; offset < contactReports.ints.size(); offset += ContactReports::INT_STRIDE) {
        auto* ids = &contactReports.ints[offset];
        for (int i = 0; i < 2; ++i) {
            ids[i] = remapPair(tempBodyIdMap, ids[i]);
            ids[i+2] = remapPair(tempFixtureIdMap, ids[i+2]);
        }
    }

    auto remapLoad = [&](auto& load) {
        load.bodyId = remapPair(tempBodyIdMap, load.bodyId);
        load.fixtureId = remapPair(tempFixtureIdMap, load.fixtureId);
    };
    for (auto& row : loadReports.surfaces) row.bodyId = remapPair(tempBodyIdMap, row.bodyId);
    for (auto& row : loadReports.rows) remapLoad(row);
    for (auto& load : loadReports.pending) remapLoad(load);

    if (!tempBodyIdMap.empty()) {
        if (!disabledPairs.empty()) {
            std::unordered_set<std::pair<int, int>, PairHash, PairEqual> nextSet;
            nextSet.reserve(disabledPairs.size());
            for (const auto& p : disabledPairs) {
                nextSet.insert({remapPair(tempBodyIdMap, p.first), remapPair(tempBodyIdMap, p.second)});
            }
            disabledPairs = std::move(nextSet);
        }

        for (Body* body : bodiesList) body->_disabledBodyIds.clear();
        for (const auto& p : disabledPairs) {
            Body* bA = getBody(p.first);
            Body* bB = getBody(p.second);
            if (bA && bB) {
                bA->disableCollisionWith(bB->id);
                bB->disableCollisionWith(bA->id);
            }
        }

        if (!bodyContactCounts.empty()) {
            std::unordered_map<std::pair<int, int>, int, PairHash, PairEqual> nextMap;
            nextMap.reserve(bodyContactCounts.size());
            for (const auto& e : bodyContactCounts) {
                nextMap[{remapPair(tempBodyIdMap, e.first.first), remapPair(tempBodyIdMap, e.first.second)}] = e.second;
            }
            bodyContactCounts = std::move(nextMap);
        }
    }

    if (!tempFixtureIdMap.empty()) {
        auto remapSet = [&](auto& s) {
            if (s.empty()) return;
            std::unordered_set<std::pair<int, int>, PairHash, PairEqual> nextSet;
            nextSet.reserve(s.size());
            for (const auto& p : s) {
                nextSet.insert({remapPair(tempFixtureIdMap, p.first), remapPair(tempFixtureIdMap, p.second)});
            }
            s = std::move(nextSet);
        };
        remapSet(currentPairs);
        remapSet(prevPairs);

        if (!resolvedImpulses.empty()) {
            std::unordered_map<std::pair<int, int>, float, PairHash, PairEqual> nextMap;
            nextMap.reserve(resolvedImpulses.size());
            for (const auto& e : resolvedImpulses) {
                nextMap[{remapPair(tempFixtureIdMap, e.first.first), remapPair(tempFixtureIdMap, e.first.second)}] = e.second;
            }
            resolvedImpulses = std::move(nextMap);
        }

        if (!warmStartImpulses.empty()) {
            std::unordered_map<std::pair<int, int>, WarmStartData, PairHash, PairEqual> nextMap;
            nextMap.reserve(warmStartImpulses.size());
            for (const auto& e : warmStartImpulses) {
                nextMap[{remapPair(tempFixtureIdMap, e.first.first), remapPair(tempFixtureIdMap, e.first.second)}] = e.second;
            }
            warmStartImpulses = std::move(nextMap);
        }
    }

    tempBodyIdMap.clear();
    tempFixtureIdMap.clear();
}
