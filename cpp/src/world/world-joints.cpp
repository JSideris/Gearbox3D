#include "world.h"
#include "body.h"
#include "joint.h"
#include <algorithm>

namespace {
void registerJoint(World& w, int id, std::unique_ptr<Joint> joint) {
    Joint* raw = joint.get();
    if (raw->bodyA) raw->bodyA->joints.push_back(raw);
    if (raw->bodyB && raw->bodyB != raw->bodyA) raw->bodyB->joints.push_back(raw);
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
    if (!j1 || !j2) return;
    registerJoint(*this, id, std::make_unique<GearJoint>(id, j1, j2, ratio));
}

void World::removeJoint(int id) {
    auto it = jointsMap.find(id);
    if (it == jointsMap.end()) return;
    Joint* raw = it->second.get();
    auto detach = [raw](Body* b) {
        if (!b) return;
        b->joints.erase(std::remove(b->joints.begin(), b->joints.end(), raw), b->joints.end());
    };
    detach(raw->bodyA);
    detach(raw->bodyB);
    jointsMap.erase(it);
}

Joint* World::getJoint(int id) const {
    auto it = jointsMap.find(id);
    return (it != jointsMap.end()) ? it->second.get() : nullptr;
}
