#include "world.h"
#include "body.h"
#include "fixture.h"
#include "joint.h"
#include "vec3.h"
#include "quat.h"

#ifdef __EMSCRIPTEN__
#include <emscripten/bind.h>

int main() {
    return 0;
}

EMSCRIPTEN_BINDINGS(gearbox3d_general) {
    emscripten::register_vector<float>("vector<float>");
    emscripten::register_vector<int>("vector<int>");

    emscripten::value_object<Vec3>("Vec3")
        .field("x", &Vec3::x)
        .field("y", &Vec3::y)
        .field("z", &Vec3::z);

    emscripten::value_object<Quat>("Quat")
        .field("x", &Quat::x)
        .field("y", &Quat::y)
        .field("z", &Quat::z)
        .field("w", &Quat::w);

    emscripten::value_object<ForceFieldDef>("ForceFieldDef")
        .field("sphere", &ForceFieldDef::sphere)
        .field("x", &ForceFieldDef::x)
        .field("y", &ForceFieldDef::y)
        .field("z", &ForceFieldDef::z)
        .field("endX", &ForceFieldDef::endX)
        .field("endY", &ForceFieldDef::endY)
        .field("endZ", &ForceFieldDef::endZ)
        .field("fx", &ForceFieldDef::fx)
        .field("fy", &ForceFieldDef::fy)
        .field("fz", &ForceFieldDef::fz)
        .field("filtered", &ForceFieldDef::filtered)
        .field("mask", &ForceFieldDef::mask);
}

EMSCRIPTEN_BINDINGS(gearbox3d_world) {
    emscripten::class_<Body>("Body")
        .function("sleep", &Body::sleep)
        .function("wakeUp", &Body::wakeUp)
        .function("forceWakeUp", &Body::forceWakeUp)
        .property("canSleep", &Body::canSleep)
        .property("sleepTimeRequired", &Body::sleepTimeRequired)
        .function("getX", &Body::getX)
        .function("setX", &Body::setX)
        .function("getY", &Body::getY)
        .function("setY", &Body::setY)
        .function("getZ", &Body::getZ)
        .function("setZ", &Body::setZ)
        .function("setOrientation", emscripten::select_overload<void(float, float, float, float)>(&Body::setOrientation))
        .function("setMass", &Body::setMass)
        .function("recomputeMassProperties", &Body::recomputeMassProperties);

    emscripten::class_<Fixture>("Fixture")
        .function("setCategoryBits", &Fixture::setCategoryBits)
        .function("setMaskBits", &Fixture::setMaskBits)
        .function("setDensity", &Fixture::setDensity)
        .function("getCategoryBits", &Fixture::getCategoryBits)
        .function("getMaskBits", &Fixture::getMaskBits)
        .function("getDensity", &Fixture::getDensity)
        .function("setSensor", &Fixture::setSensor)
        .function("setSensorContacts", &Fixture::setSensorContacts)
        .function("getSensorContacts", &Fixture::getSensorContacts)
        .function("testPoint", &Fixture::testPoint);

    emscripten::class_<Joint>("Joint")
        .function("getReactionForce", &Joint::getReactionForce)
        .function("getReactionTorque", &Joint::getReactionTorque)
        .function("setLength", &Joint::setLength)
        .function("getLength", &Joint::getLength)
        .function("setFrequencyHz", &Joint::setFrequencyHz)
        .function("getFrequencyHz", &Joint::getFrequencyHz)
        .function("setDampingRatio", &Joint::setDampingRatio)
        .function("getDampingRatio", &Joint::getDampingRatio)
        .function("setRatio", &Joint::setRatio)
        .function("getRatio", &Joint::getRatio)
        .function("setLocalAnchorA", &Joint::setLocalAnchorA)
        .function("getLocalAnchorA", &Joint::getLocalAnchorA)
        .function("setLocalAnchorB", &Joint::setLocalAnchorB)
        .function("getLocalAnchorB", &Joint::getLocalAnchorB);

    emscripten::class_<HingeJoint, emscripten::base<Joint>>("HingeJoint");
    emscripten::class_<BallSocketJoint, emscripten::base<Joint>>("BallSocketJoint");
    emscripten::class_<DistanceJoint, emscripten::base<Joint>>("DistanceJoint");
    emscripten::class_<SpringJoint, emscripten::base<Joint>>("SpringJoint");
    emscripten::class_<SliderJoint, emscripten::base<Joint>>("SliderJoint");
    emscripten::class_<GearJoint, emscripten::base<Joint>>("GearJoint");

    emscripten::class_<World>("World")
        .constructor<>()
        // Shared memory views
        .function("getLiveBodyFloatData", &World::getLiveBodyFloatData)
        .function("getLiveBodyIntData", &World::getLiveBodyIntData)
        .function("getLiveFixtureFloatData", &World::getLiveFixtureFloatData)
        .function("getLiveFixtureIntData", &World::getLiveFixtureIntData)
        .function("getEventData", &World::getEventData)
        .function("getEventCount", &World::getEventCount)
        // Bodies & Fixtures
        .function("createBody", &World::createBody)
        .function("createFixture", &World::createFixture)
        .function("removeObject", &World::removeObject)
        .function("getBody", &World::getBody, emscripten::allow_raw_pointers())
        .function("getFixture", &World::getFixture, emscripten::allow_raw_pointers())
        .function("getBodyCount", &World::getBodyCount)
        .function("getFixtureCount", &World::getFixtureCount)
        .function("findFixtureIndex", &World::findFixtureIndex)
        // ID Defragmentation
        .function("updateBodyId", &World::updateBodyId)
        .function("updateFixtureId", &World::updateFixtureId)
        .function("updateJointId", &World::updateJointId)
        .function("syncDefragmentedIds", &World::syncDefragmentedIds)
        // Joints
        .function("createHingeJoint", &World::createHingeJoint)
        .function("createBallSocketJoint", &World::createBallSocketJoint)
        .function("createDistanceJoint", &World::createDistanceJoint)
        .function("createSpringJoint", &World::createSpringJoint)
        .function("createSliderJoint", &World::createSliderJoint)
        .function("createGearJoint", &World::createGearJoint)
        .function("removeJoint", &World::removeJoint)
        .function("getJoint", &World::getJoint, emscripten::allow_raw_pointers())
        // Fluids & Force Fields
        .function("setWater", &World::setWater)
        .function("clearWater", &World::clearWater)
        .function("setBuoyancy", &World::setBuoyancy)
        .function("clearBuoyancy", &World::clearBuoyancy)
        .function("getSubmersion", emscripten::optional_override([](World& w, int id) {
            auto s = w.getSubmersion(id);
            auto result = emscripten::val::object();
            result.set("volume", s.volume);
            result.set("fraction", s.fraction);
            if (s.volume > 0.0f) {
                auto center = emscripten::val::object();
                center.set("x", s.center.x);
                center.set("y", s.center.y);
                center.set("z", s.center.z);
                result.set("center", center);
            } else {
                result.set("center", emscripten::val::null());
            }
            return result;
        }))
        .function("setAir", &World::setAir)
        .function("setAutomaticDrag", &World::setAutomaticDrag)
        .function("disableAerodynamics", &World::disableAerodynamics)
        .function("createForceField", &World::createForceField)
        .function("updateForceField", &World::updateForceField)
        .function("removeForceField", &World::removeForceField)
        // Spatial Queries
        .function("queryAABB", &World::queryAABB)
        .function("queryRadius", &World::queryRadius)
        .function("raycast", &World::raycast)
        .function("reserveQueryBatch", &World::reserveQueryBatch)
        .function("queryRadiusBatch", &World::queryRadiusBatch)
        .function("getQueryHeader", &World::getQueryHeader)
        .function("getQueryHitsView", &World::getQueryHitsView)
        .function("getRayHitsView", &World::getRayHitsView)
        .function("getBatchOffsetsView", &World::getBatchOffsetsView)
        .function("getBatchInputView", &World::getBatchInputView)
        .function("getBatchExcludeView", &World::getBatchExcludeView)
        // Configuration & Simulation Step
        .function("setTimeStep", &World::setTimeStep)
        .function("setGravity", &World::setGravity)
        .function("setVelocityIterations", &World::setVelocityIterations)
        .function("setPositionIterations", &World::setPositionIterations)
        .function("setVelocitySubSteps", &World::setVelocitySubSteps)
        .function("setHasPenetrationResolution", &World::setHasPenetrationResolution)
        .function("setHasRestitution", &World::setHasRestitution)
        .function("setHasFriction", &World::setHasFriction)
        .function("setHasKrb", &World::setHasKrb)
        .function("setSpeculativeMargin", &World::setSpeculativeMargin)
        .function("getSpeculativeMargin", &World::getSpeculativeMargin)
        .function("clear", &World::clear)
        .function("step", &World::step);
}
#endif
