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

    emscripten::value_object<JointBreakEvent>("JointBreakEvent")
        .field("jointId", &JointBreakEvent::jointId)
        .field("mode", &JointBreakEvent::mode)
        .field("measuredLoad", &JointBreakEvent::measuredLoad)
        .field("limit", &JointBreakEvent::limit)
        .field("timeOffset", &JointBreakEvent::timeOffset)
        .field("duration", &JointBreakEvent::duration)
        .field("autoRemove", &JointBreakEvent::autoRemove);

    emscripten::value_object<Vec3>("Vec3")
        .field("x", &Vec3::x)
        .field("y", &Vec3::y)
        .field("z", &Vec3::z);

    emscripten::value_object<SymMat3>("SymMat3")
        .field("xx", &SymMat3::xx)
        .field("yy", &SymMat3::yy)
        .field("zz", &SymMat3::zz)
        .field("xy", &SymMat3::xy)
        .field("xz", &SymMat3::xz)
        .field("yz", &SymMat3::yz);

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
        .function("setEnabled", &Body::setEnabled)
        .function("getCCDEnabled", &Body::getCCDEnabled)
        .function("setCCDEnabled", &Body::setCCDEnabled)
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
        .function("setMassProperties", &Body::setMassProperties)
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
        .function("setBreakLimits", &Joint::setBreakLimits)
        .function("getReactionForce", &Joint::getReactionForce)
        .function("getReactionTorque", &Joint::getReactionTorque)
        .function("getMotorTorque", &Joint::getMotorTorque)
        .function("getLimitTorque", &Joint::getLimitTorque)
        .function("getMotorForce", &Joint::getMotorForce)
        .function("getLimitForce", &Joint::getLimitForce)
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
        .function("getLocalAnchorB", &Joint::getLocalAnchorB)
        .function("setLimits", &Joint::setLimits)
        .function("setMotor", &Joint::setMotor)
        .function("setServo", &Joint::setServo)
        .function("getMotorWork", &Joint::getMotorWork)
        .function("isMotorStalled", &Joint::isMotorStalled)
        .function("getJointAngle", &Joint::getJointAngle)
        .function("getJointTranslation", &Joint::getJointTranslation);

    emscripten::class_<HingeJoint, emscripten::base<Joint>>("HingeJoint");
    emscripten::class_<FixedJoint, emscripten::base<Joint>>("FixedJoint");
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
        .function("getJointBreakCount", &World::getJointBreakCount)
        .function("getJointBreak", &World::getJointBreak)
        // Bodies & Fixtures
        .function("createBody", &World::createBody)
        .function("createFixture", &World::createFixture)
        .function("removeObject", &World::removeObject)
        .function("getBody", &World::getBody, emscripten::allow_raw_pointers())
        .function("getFixture", &World::getFixture, emscripten::allow_raw_pointers())
        .function("getBodyCount", &World::getBodyCount)
        .function("getFixtureCount", &World::getFixtureCount)
        .function("findFixtureIndex", &World::findFixtureIndex)
        // Pooled 3D Shapes
        .function("createConvexHullShape", emscripten::optional_override([](World& w, emscripten::val vertsVal, emscripten::val idxVal) {
            std::vector<float> verts = emscripten::vecFromJSArray<float>(vertsVal);
            std::vector<int> idx;
            if (!idxVal.isUndefined() && !idxVal.isNull()) {
                idx = emscripten::vecFromJSArray<int>(idxVal);
            }
            return w.createConvexHullShape(verts, idx);
        }))
        .function("createTriangleMeshShape", emscripten::optional_override([](World& w, emscripten::val vertsVal, emscripten::val idxVal) {
            std::vector<float> verts = emscripten::vecFromJSArray<float>(vertsVal);
            std::vector<int> idx = emscripten::vecFromJSArray<int>(idxVal);
            return w.createTriangleMeshShape(verts, idx);
        }))
        .function("createHeightfieldShape", emscripten::optional_override([](World& w, int rows, int cols, float cellSizeX, float cellSizeZ, emscripten::val heightsVal) {
            std::vector<float> heights = emscripten::vecFromJSArray<float>(heightsVal);
            return w.createHeightfieldShape(rows, cols, cellSizeX, cellSizeZ, heights);
        }))
        .function("releaseShape", &World::releaseShape)
        // ID Defragmentation
        .function("updateBodyId", &World::updateBodyId)
        .function("updateFixtureId", &World::updateFixtureId)
        .function("updateJointId", &World::updateJointId)
        .function("syncDefragmentedIds", &World::syncDefragmentedIds)
        // Joints
        .function("createHingeJoint", &World::createHingeJoint)
        .function("createFixedJoint", &World::createFixedJoint)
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
        .function("setAirGrid", emscripten::optional_override([](World& w, int nx, int ny, int nz, float ox, float oy, float oz, float spacing, emscripten::val samplesVal, float speedOfSound) {
            AirGrid3D grid;
            grid.nx = nx;
            grid.ny = ny;
            grid.nz = nz;
            grid.origin = {ox, oy, oz};
            grid.spacing = spacing;
            grid.samples = emscripten::vecFromJSArray<float>(samplesVal);
            return w.setAirGrid(std::move(grid), speedOfSound);
        }))
        .function("setAutomaticDrag", &World::setAutomaticDrag)
        .function("setDragSurfaces", emscripten::optional_override([](World& w, int bodyId, float cd, emscripten::val surfacesVal, float shear) {
            std::vector<DragSurface3D> surfaces;
            unsigned len = surfacesVal["length"].as<unsigned>();
            surfaces.reserve(len);
            for (unsigned i = 0; i < len; ++i) {
                emscripten::val item = surfacesVal[i];
                emscripten::val lc = item["localCenter"];
                emscripten::val ln = item["localNormal"];
                DragSurface3D s;
                s.localCenter = {lc["x"].as<float>(), lc["y"].as<float>(), lc["z"].as<float>()};
                s.localNormal = {ln["x"].as<float>(), ln["y"].as<float>(), ln["z"].as<float>()};
                s.area = item["area"].as<float>();
                surfaces.push_back(s);
            }
            return w.setDragSurfaces(bodyId, cd, surfaces, shear);
        }))
        .function("setLiftingSurfaces", emscripten::optional_override([](World& w, int bodyId, emscripten::val wingsVal) {
            std::vector<LiftingSurface3D> wings;
            unsigned len = wingsVal["length"].as<unsigned>();
            wings.reserve(len);
            for (unsigned i = 0; i < len; ++i) {
                emscripten::val item = wingsVal[i];
                emscripten::val lc = item["localCenter"];
                emscripten::val chord = item["localChordAxis"];
                emscripten::val norm = item["localNormalAxis"];
                LiftingSurface3D wing;
                wing.localCenter = {lc["x"].as<float>(), lc["y"].as<float>(), lc["z"].as<float>()};
                wing.localChordAxis = {chord["x"].as<float>(), chord["y"].as<float>(), chord["z"].as<float>()};
                wing.localNormalAxis = {norm["x"].as<float>(), norm["y"].as<float>(), norm["z"].as<float>()};
                wing.area = item["area"].as<float>();
                const auto readPolar = [](emscripten::val value) {
                    std::vector<PolarPoint3D> result;
                    if (value.isUndefined() || value.isNull()) return result;
                    const unsigned n = value["length"].as<unsigned>();
                    result.reserve(n);
                    for (unsigned p = 0; p < n; ++p) {
                        auto pt = value[p];
                        result.push_back({pt["alpha"].as<float>(), pt["cl"].as<float>(), pt["cd"].as<float>(),
                                          pt["cm"].isUndefined() ? 0.f : pt["cm"].as<float>()});
                    }
                    return result;
                };
                wing.polar = readPolar(item["polar"]);
                if (!item["id"].isUndefined()) wing.id = item["id"].as<int>();
                if (!item["deflection"].isUndefined()) wing.deflection = item["deflection"].as<float>();
                if (!item["chordLength"].isUndefined()) wing.chordLength = item["chordLength"].as<float>();
                wing.hingeOrigin = item["hingeOrigin"].isUndefined() ? wing.localCenter : item["hingeOrigin"].as<Vec3>();
                if (!item["hingeAxis"].isUndefined()) wing.hingeAxis = item["hingeAxis"].as<Vec3>();
                auto rows = item["flapPolars"];
                if (!rows.isUndefined()) {
                    unsigned count = rows["length"].as<unsigned>();
                    wing.flapPolars.reserve(count);
                    for (unsigned r = 0; r < count; ++r) {
                        auto row = rows[r];
                        wing.flapPolars.push_back({row["deflection"].as<float>(), readPolar(row["polar"])});
                    }
                }
                wings.push_back(std::move(wing));
            }
            return w.setLiftingSurfaces(bodyId, wings);
        }))
        .function("setSurfaceDeflection", &World::setSurfaceDeflection)
        .function("getSurfaceDeflection", &World::getSurfaceDeflection)
        .function("getSurfaceLoadView", emscripten::optional_override([](World& w) {
            auto& rows = w.loadReports.surfaces;
            return emscripten::val(emscripten::typed_memory_view(
                rows.size() * sizeof(SurfaceLoad), reinterpret_cast<uint8_t*>(rows.data())));
        }))
        .function("disableAerodynamics", &World::disableAerodynamics)
        .function("createForceField", &World::createForceField)
        .function("updateForceField", &World::updateForceField)
        .function("removeForceField", &World::removeForceField)
        // Spatial Queries
        .function("queryAABB", &World::queryAABB)
        .function("queryRadius", &World::queryRadius)
        .function("reserveShapeCastBatch", &World::reserveShapeCastBatch)
        .function("shapeCastBatch", &World::shapeCastBatch)
        .function("raycast", &World::raycast)
        .function("reserveQueryBatch", &World::reserveQueryBatch)
        .function("queryRadiusBatch", &World::queryRadiusBatch)
        .function("getQueryHeader", &World::getQueryHeader)
        .function("getQueryHitsView", &World::getQueryHitsView)
        .function("getRayHitsView", &World::getRayHitsView)
        .function("getBatchOffsetsView", &World::getBatchOffsetsView)
        .function("getBatchInputView", &World::getBatchInputView)
        .function("getBatchExcludeView", &World::getBatchExcludeView)
        .function("setContactReportingEnabled", &World::setContactReportingEnabled)
        .function("getContactReportingEnabled", &World::getContactReportingEnabled)
        .function("setLoadReportingEnabled", &World::setLoadReportingEnabled)
        .function("getLoadReportingEnabled", &World::getLoadReportingEnabled)
        .function("getLoadView", &World::getLoadView)
        .function("recordAppliedLoad", &World::recordAppliedLoad)
        .function("getContactIntsView", &World::getContactIntsView)
        .function("getContactFloatsView", &World::getContactFloatsView)

        // Opt-In Read-Only Diagnostics
        .function("setDiagnosticsEnabled", &World::setDiagnosticsEnabled)
        .function("getDiagnosticsEnabled", &World::getDiagnosticsEnabled)
        .function("collectContactDiagnostics", &World::collectContactDiagnostics)
        .function("collectIslandDiagnostics", &World::collectIslandDiagnostics)
        .function("collectBvhDiagnostics", &World::collectBvhDiagnostics)
        .function("collectInertiaDiagnostics", &World::collectInertiaDiagnostics)
        .function("getAeroDiagnosticCount", &World::getAeroDiagnosticCount)
        .function("getBuoyancyDiagnosticCount", &World::getBuoyancyDiagnosticCount)
        .function("getDiagHeader", &World::getDiagHeader)
        .function("getDiagContactIntsView", &World::getDiagContactIntsView)
        .function("getDiagContactFloatsView", &World::getDiagContactFloatsView)
        .function("getDiagIslandIntsView", &World::getDiagIslandIntsView)
        .function("getDiagBvhIntsView", &World::getDiagBvhIntsView)
        .function("getDiagBvhFloatsView", &World::getDiagBvhFloatsView)
        .function("getDiagInertiaIntsView", &World::getDiagInertiaIntsView)
        .function("getDiagInertiaFloatsView", &World::getDiagInertiaFloatsView)
        .function("getDiagAeroIntsView", &World::getDiagAeroIntsView)
        .function("getDiagAeroFloatsView", &World::getDiagAeroFloatsView)
        .function("getDiagBuoyancyIntsView", &World::getDiagBuoyancyIntsView)
        .function("getDiagBuoyancyFloatsView", &World::getDiagBuoyancyFloatsView)
        // Configuration & Simulation Step
        .function("setTimeStep", &World::setTimeStep)
        .function("setGravity", &World::setGravity)
        .function("setVelocityIterations", &World::setVelocityIterations)
        .function("setPositionIterations", &World::setPositionIterations)
        .function("getMaxCCDSubSteps", &World::getMaxCCDSubSteps)
        .function("setMaxCCDSubSteps", &World::setMaxCCDSubSteps)
        .function("setVelocitySubSteps", &World::setVelocitySubSteps)
        .function("setHasPenetrationResolution", &World::setHasPenetrationResolution)
        .function("setHasRestitution", &World::setHasRestitution)
        .function("setHasFriction", &World::setHasFriction)
        .function("setHasKrb", &World::setHasKrb)
        .function("setSpeculativeMargin", &World::setSpeculativeMargin)
        .function("getSpeculativeMargin", &World::getSpeculativeMargin)
        .function("clear", &World::clear)
        .function("snapshotView", &World::snapshotView)
        .function("snapshotInput", &World::snapshotInput)
        .function("restoreSnapshotInput", &World::restoreSnapshotInput)
        .function("step", &World::step);
}
#endif
