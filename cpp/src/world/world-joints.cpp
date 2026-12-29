#include "world.h"
#include "body.h"
#include "joint.h"
#include <algorithm>

namespace {
template <typename Fn>
void forEachJointBody(Joint* raw, Fn&& fn) {
    Body* bodies[4] = {raw->bodyA, raw->bodyB, nullptr, nullptr};
    int count = 2;
    if (raw->getType() == JointType::GEAR) {
        auto* gj = static_cast<GearJoint*>(raw);
        bodies[2] = gj->bodyC;
        bodies[3] = gj->bodyD;
        count = 4;
    }
    for (int i = 0; i < count; ++i) {
        Body* b = bodies[i];
        if (!b) continue;
        bool duplicate = false;
        for (int j = 0; j < i; ++j) {
            if (bodies[j] == b) { duplicate = true; break; }
        }
        if (!duplicate) fn(b);
    }
}

void registerJoint(World& w, int id, std::unique_ptr<Joint> joint) {
    Joint* raw = joint.get();
    forEachJointBody(raw, [raw](Body* b) {
        b->joints.push_back(raw);
    });
    w.jointsMap[id] = std::move(joint);
}
} // namespace

void World::createHingeJoint(int id, int bodyAId, int bodyBId,
                             float ax, float ay, float az,
                             float bx, float by, float bz,
                             float axisAx, float axisAy, float axisAz,
                             float axisBx, float axisBy, float axisBz) {
    Body* a = getBody(bodyAId);
    Body* b = getBody(bodyBId);
    if (!a || !b) return;
    registerJoint(*this, id, std::make_unique<HingeJoint>(
        id, a, b, Vec3{ax, ay, az}, Vec3{bx, by, bz},
        Vec3{axisAx, axisAy, axisAz}, Vec3{axisBx, axisBy, axisBz}));
}

void World::createFixedJoint(int id, int bodyAId, int bodyBId,
                             float ax, float ay, float az, float bx, float by, float bz) {
    Body* a = getBody(bodyAId);
    Body* b = getBody(bodyBId);
    if (!a || !b || a == b || getJoint(id)) return;
    registerJoint(*this, id, std::make_unique<FixedJoint>(
        id, a, b, Vec3{ax, ay, az}, Vec3{bx, by, bz}));
}

void World::createBallSocketJoint(int id, int bodyAId, int bodyBId,
                                  float ax, float ay, float az,
                                  float bx, float by, float bz) {
    Body* a = getBody(bodyAId);
    Body* b = getBody(bodyBId);
    if (!a || !b) return;
    registerJoint(*this, id, std::make_unique<BallSocketJoint>(
        id, a, b, Vec3{ax, ay, az}, Vec3{bx, by, bz}));
}

void World::createDistanceJoint(int id, int bodyAId, int bodyBId,
                                float ax, float ay, float az,
                                float bx, float by, float bz,
                                float length) {
    Body* a = getBody(bodyAId);
    Body* b = getBody(bodyBId);
    if (!a || !b) return;
    registerJoint(*this, id, std::make_unique<DistanceJoint>(
        id, a, b, Vec3{ax, ay, az}, Vec3{bx, by, bz}, length));
}

void World::createSpringJoint(int id, int bodyAId, int bodyBId,
                              float ax, float ay, float az,
                              float bx, float by, float bz,
                              float length, float frequencyHz, float dampingRatio) {
    Body* a = getBody(bodyAId);
    Body* b = getBody(bodyBId);
    if (!a || !b) return;
    registerJoint(*this, id, std::make_unique<SpringJoint>(
        id, a, b, Vec3{ax, ay, az}, Vec3{bx, by, bz}, length, frequencyHz, dampingRatio));
}

void World::createSliderJoint(int id, int bodyAId, int bodyBId,
                              float ax, float ay, float az,
                              float bx, float by, float bz,
                              float axisX, float axisY, float axisZ) {
    Body* a = getBody(bodyAId);
    Body* b = getBody(bodyBId);
    if (!a || !b) return;
    registerJoint(*this, id, std::make_unique<SliderJoint>(
        id, a, b, Vec3{ax, ay, az}, Vec3{bx, by, bz}, Vec3{axisX, axisY, axisZ}));
}

void World::createGearJoint(int id, int joint1Id, int joint2Id, float ratio) {
    Joint* j1 = getJoint(joint1Id);
    Joint* j2 = getJoint(joint2Id);
    if (!j1 || !j2 || j1 == j2) return;
    auto isValidGearTarget = [](const Joint* j) {
        JointType t = j->getType();
        return t == JointType::HINGE || t == JointType::SLIDER;
    };
    if (!isValidGearTarget(j1) || !isValidGearTarget(j2)) return;
    registerJoint(*this, id, std::make_unique<GearJoint>(id, j1, j2, ratio));
}

void World::removeJoint(int id) {
    auto it = jointsMap.find(id);
    if (it == jointsMap.end()) return;
    Joint* raw = it->second.get();

    // Clean up any GearJoints referencing this joint before erasing it so no dangling pointers remain.
    std::vector<int> dependentGearIds;
    for (const auto& pair : jointsMap) {
        if (pair.first == id) continue;
        if (pair.second->getType() == JointType::GEAR) {
            auto* gj = static_cast<GearJoint*>(pair.second.get());
            if (gj->joint1 == raw || gj->joint2 == raw) {
                dependentGearIds.push_back(pair.first);
            }
        }
    }
    for (int depId : dependentGearIds) {
        removeJoint(depId);
    }

    it = jointsMap.find(id);
    if (it == jointsMap.end()) return;
    raw = it->second.get();
    forEachJointBody(raw, [raw](Body* b) {
        if (raw->getType() == JointType::FIXED && b->isEnabled()) b->wakeUp();
        b->joints.erase(std::remove(b->joints.begin(), b->joints.end(), raw), b->joints.end());
    });
    jointsMap.erase(it);
}

Joint* World::getJoint(int id) const {
    auto it = jointsMap.find(id);
    return (it != jointsMap.end()) ? it->second.get() : nullptr;
}
