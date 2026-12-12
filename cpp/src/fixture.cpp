#include "fixture.h"
#include "body.h"
#include "world.h"
#include <cmath>
#include <algorithm>

namespace {
constexpr float PI = 3.14159265358979323846f;

template<typename T>
T readOpt(emscripten_val& options, const char* key, T fallback) {
    if (!options[key].isUndefined()) return options[key].as<T>();
    return fallback;
}
} // namespace

Fixture::Fixture(World& world, int id, int worldIndex, Body* body, emscripten_val options)
    : id(id), body(body), world(world), worldIndex(worldIndex) {
    int shapeVal = readOpt<int>(options, "shape", static_cast<int>(ObjectShape::SPHERE));
    shape = static_cast<ObjectShape>(shapeVal);

    uint32_t categoryBits = readOpt<uint32_t>(options, "categoryBits", 0x0001u);
    uint32_t maskBits = readOpt<uint32_t>(options, "maskBits", 0xFFFFFFFFu);
    bool isSensorFlag = readOpt<bool>(options, "isSensor", false);
    bool wantsEventsFlag = readOpt<bool>(options, "wantsEvents", false);
    bool sensorContactsFlag = readOpt<bool>(options, "sensorContacts", false);

    float localX = readOpt<float>(options, "localX", 0.0f);
    float localY = readOpt<float>(options, "localY", 0.0f);
    float localZ = readOpt<float>(options, "localZ", 0.0f);
    Quat localQ = Quat(
        readOpt<float>(options, "localQx", 0.0f),
        readOpt<float>(options, "localQy", 0.0f),
        readOpt<float>(options, "localQz", 0.0f),
        readOpt<float>(options, "localQw", 1.0f)
    ).normalized();

    float hx = 0.5f, hy = 0.5f, hz = 0.5f;
    if (shape == ObjectShape::SPHERE) {
        hx = readOpt<float>(options, "radius", 0.5f);
        hy = hx;
        hz = hx;
    } else if (shape == ObjectShape::BOX) {
        // Support Gearbox2D-style width/height/depth as well as halfExtents hx/hy/hz
        hx = !options["hx"].isUndefined() ? readOpt<float>(options, "hx", 0.5f) : (readOpt<float>(options, "width", 1.0f) * 0.5f);
        hy = !options["hy"].isUndefined() ? readOpt<float>(options, "hy", 0.5f) : (readOpt<float>(options, "height", 1.0f) * 0.5f);
        hz = !options["hz"].isUndefined() ? readOpt<float>(options, "hz", 0.5f) : (readOpt<float>(options, "depth", 1.0f) * 0.5f);
    } else if (shape == ObjectShape::CAPSULE || shape == ObjectShape::CYLINDER) {
        hx = readOpt<float>(options, "radius", 0.5f);
        hy = !options["halfHeight"].isUndefined() ? readOpt<float>(options, "halfHeight", 0.5f) : (readOpt<float>(options, "height", 1.0f) * 0.5f);
        hz = hx;
    } else if (shape == ObjectShape::POINT) {
        hx = hy = hz = 0.0f;
    }

    float nx = readOpt<float>(options, "nx", 0.0f);
    float ny = readOpt<float>(options, "ny", 1.0f);
    float nz = readOpt<float>(options, "nz", 0.0f);
    if (shape == ObjectShape::PLANE) {
        Vec3 n = Vec3(nx, ny, nz).normalized();
        if (n.magnitudeSquared() < 1e-6f) n = {0.0f, 1.0f, 0.0f};
        nx = n.x; ny = n.y; nz = n.z;
    }

    float restitution = readOpt<float>(options, "restitution", 0.2f);
    float sFriction = readOpt<float>(options, "sFriction", 0.5f);
    float kFriction = readOpt<float>(options, "kFriction", 0.3f);
    float density = readOpt<float>(options, "density", 1.0f);

    int flags = 0;
    if (isSensorFlag) flags |= FIXTURE_FLAG_IS_SENSOR;
    if (wantsEventsFlag) flags |= FIXTURE_FLAG_WANTS_EVENTS;
    if (sensorContactsFlag) flags |= FIXTURE_FLAG_SENSOR_CONTACTS;

    shapeHandle = readOpt<int>(options, "shapeHandle", -1);

    auto& idata = world.liveFixtureIntData;
    auto& fdata = world.liveFixtureFloatData;

    idata[GET_FIXTURE_IDATA_INDEX(worldIndex, FIXTURE_IDATA_ID)] = id;
    idata[GET_FIXTURE_IDATA_INDEX(worldIndex, FIXTURE_IDATA_BODY_INDEX)] = body ? body->worldIndex : -1;
    idata[GET_FIXTURE_IDATA_INDEX(worldIndex, FIXTURE_IDATA_SHAPE)] = static_cast<int>(shape);
    idata[GET_FIXTURE_IDATA_INDEX(worldIndex, FIXTURE_IDATA_CATEGORY_BITS)] = static_cast<int>(categoryBits);
    idata[GET_FIXTURE_IDATA_INDEX(worldIndex, FIXTURE_IDATA_MASK_BITS)] = static_cast<int>(maskBits);
    idata[GET_FIXTURE_IDATA_INDEX(worldIndex, FIXTURE_IDATA_FLAGS)] = flags;
    idata[GET_FIXTURE_IDATA_INDEX(worldIndex, FIXTURE_IDATA_SHAPE_HANDLE)] = shapeHandle;
    idata[GET_FIXTURE_IDATA_INDEX(worldIndex, FIXTURE_IDATA_RESERVED)] = 0;

    for (int f = 0; f < FIXTURE_FDATA_EPO; ++f) {
        fdata[GET_FIXTURE_FDATA_INDEX(worldIndex, f)] = 0.0f;
    }

    fdata[GET_FIXTURE_FDATA_INDEX(worldIndex, FIXTURE_FDATA_LOCAL_X)] = localX;
    fdata[GET_FIXTURE_FDATA_INDEX(worldIndex, FIXTURE_FDATA_LOCAL_Y)] = localY;
    fdata[GET_FIXTURE_FDATA_INDEX(worldIndex, FIXTURE_FDATA_LOCAL_Z)] = localZ;
    fdata[GET_FIXTURE_FDATA_INDEX(worldIndex, FIXTURE_FDATA_LOCAL_QX)] = localQ.x;
    fdata[GET_FIXTURE_FDATA_INDEX(worldIndex, FIXTURE_FDATA_LOCAL_QY)] = localQ.y;
    fdata[GET_FIXTURE_FDATA_INDEX(worldIndex, FIXTURE_FDATA_LOCAL_QZ)] = localQ.z;
    fdata[GET_FIXTURE_FDATA_INDEX(worldIndex, FIXTURE_FDATA_LOCAL_QW)] = localQ.w;

    fdata[GET_FIXTURE_FDATA_INDEX(worldIndex, FIXTURE_FDATA_HX)] = hx;
    fdata[GET_FIXTURE_FDATA_INDEX(worldIndex, FIXTURE_FDATA_HY)] = hy;
    fdata[GET_FIXTURE_FDATA_INDEX(worldIndex, FIXTURE_FDATA_HZ)] = hz;

    fdata[GET_FIXTURE_FDATA_INDEX(worldIndex, FIXTURE_FDATA_RESTITUTION)] = restitution;
    fdata[GET_FIXTURE_FDATA_INDEX(worldIndex, FIXTURE_FDATA_S_FRICTION)] = sFriction;
    fdata[GET_FIXTURE_FDATA_INDEX(worldIndex, FIXTURE_FDATA_K_FRICTION)] = kFriction;
    fdata[GET_FIXTURE_FDATA_INDEX(worldIndex, FIXTURE_FDATA_DENSITY)] = density;

    fdata[GET_FIXTURE_FDATA_INDEX(worldIndex, FIXTURE_FDATA_EXTRA_0)] = nx;
    fdata[GET_FIXTURE_FDATA_INDEX(worldIndex, FIXTURE_FDATA_EXTRA_1)] = ny;
    fdata[GET_FIXTURE_FDATA_INDEX(worldIndex, FIXTURE_FDATA_EXTRA_2)] = nz;
}

Fixture::~Fixture() {
    if (shapeHandle >= 0) {
        world.shapePool.release(shapeHandle);
        shapeHandle = -1;
    }
}

Vec3 Fixture::getLocalPosition() const {
    auto& f = world.liveFixtureFloatData;
    return {
        f[GET_FIXTURE_FDATA_INDEX(worldIndex, FIXTURE_FDATA_LOCAL_X)],
        f[GET_FIXTURE_FDATA_INDEX(worldIndex, FIXTURE_FDATA_LOCAL_Y)],
        f[GET_FIXTURE_FDATA_INDEX(worldIndex, FIXTURE_FDATA_LOCAL_Z)]
    };
}

Quat Fixture::getLocalOrientation() const {
    auto& f = world.liveFixtureFloatData;
    return {
        f[GET_FIXTURE_FDATA_INDEX(worldIndex, FIXTURE_FDATA_LOCAL_QX)],
        f[GET_FIXTURE_FDATA_INDEX(worldIndex, FIXTURE_FDATA_LOCAL_QY)],
        f[GET_FIXTURE_FDATA_INDEX(worldIndex, FIXTURE_FDATA_LOCAL_QZ)],
        f[GET_FIXTURE_FDATA_INDEX(worldIndex, FIXTURE_FDATA_LOCAL_QW)]
    };
}

Vec3 Fixture::getHalfExtents() const {
    auto& f = world.liveFixtureFloatData;
    return {
        f[GET_FIXTURE_FDATA_INDEX(worldIndex, FIXTURE_FDATA_HX)],
        f[GET_FIXTURE_FDATA_INDEX(worldIndex, FIXTURE_FDATA_HY)],
        f[GET_FIXTURE_FDATA_INDEX(worldIndex, FIXTURE_FDATA_HZ)]
    };
}

float Fixture::getRadius() const { return world.liveFixtureFloatData[GET_FIXTURE_FDATA_INDEX(worldIndex, FIXTURE_FDATA_RADIUS)]; }
float Fixture::getHalfHeight() const { return world.liveFixtureFloatData[GET_FIXTURE_FDATA_INDEX(worldIndex, FIXTURE_FDATA_HALF_HEIGHT)]; }
float Fixture::getRestitution() const { return world.liveFixtureFloatData[GET_FIXTURE_FDATA_INDEX(worldIndex, FIXTURE_FDATA_RESTITUTION)]; }
float Fixture::getStaticFriction() const { return world.liveFixtureFloatData[GET_FIXTURE_FDATA_INDEX(worldIndex, FIXTURE_FDATA_S_FRICTION)]; }
float Fixture::getKineticFriction() const { return world.liveFixtureFloatData[GET_FIXTURE_FDATA_INDEX(worldIndex, FIXTURE_FDATA_K_FRICTION)]; }
float Fixture::getDensity() const { return world.liveFixtureFloatData[GET_FIXTURE_FDATA_INDEX(worldIndex, FIXTURE_FDATA_DENSITY)]; }

uint32_t Fixture::getCategoryBits() const {
    return static_cast<uint32_t>(world.liveFixtureIntData[GET_FIXTURE_IDATA_INDEX(worldIndex, FIXTURE_IDATA_CATEGORY_BITS)]);
}
uint32_t Fixture::getMaskBits() const {
    return static_cast<uint32_t>(world.liveFixtureIntData[GET_FIXTURE_IDATA_INDEX(worldIndex, FIXTURE_IDATA_MASK_BITS)]);
}

uint32_t Fixture::getSystemCategory() const {
    uint32_t cat = (body && body->type == ObjectType::FIXED_OBJECT) ? CATEGORY_STATIC : CATEGORY_DYNAMIC;
    if (isSensor()) cat |= CATEGORY_SENSOR;
    if (shape == ObjectShape::POINT) cat |= CATEGORY_POINT;
    return cat;
}

void Fixture::setCategoryBits(uint32_t bits) {
    world.liveFixtureIntData[GET_FIXTURE_IDATA_INDEX(worldIndex, FIXTURE_IDATA_CATEGORY_BITS)] = static_cast<int>(bits);
    if (bvhNode >= 0) bvhNode = world.bvh.moveLeaf(bvhNode, aabb, getCollisionProperties());
}

void Fixture::setMaskBits(uint32_t bits) {
    world.liveFixtureIntData[GET_FIXTURE_IDATA_INDEX(worldIndex, FIXTURE_IDATA_MASK_BITS)] = static_cast<int>(bits);
    if (bvhNode >= 0) bvhNode = world.bvh.moveLeaf(bvhNode, aabb, getCollisionProperties());
}

void Fixture::setDensity(float density) {
    world.liveFixtureFloatData[GET_FIXTURE_FDATA_INDEX(worldIndex, FIXTURE_FDATA_DENSITY)] = density;
    if (body) body->recomputeMassProperties();
}

void Fixture::setSensor(bool s) {
    int& flags = world.liveFixtureIntData[GET_FIXTURE_IDATA_INDEX(worldIndex, FIXTURE_IDATA_FLAGS)];
    if (s) flags |= FIXTURE_FLAG_IS_SENSOR;
    else flags &= ~FIXTURE_FLAG_IS_SENSOR;
    if (body) body->recomputeMassProperties();
    if (bvhNode >= 0) bvhNode = world.bvh.moveLeaf(bvhNode, aabb, getCollisionProperties());
}

bool Fixture::isSensor() const {
    return (world.liveFixtureIntData[GET_FIXTURE_IDATA_INDEX(worldIndex, FIXTURE_IDATA_FLAGS)] & FIXTURE_FLAG_IS_SENSOR) != 0;
}

bool Fixture::wantsEvents() const {
    return (world.liveFixtureIntData[GET_FIXTURE_IDATA_INDEX(worldIndex, FIXTURE_IDATA_FLAGS)] & FIXTURE_FLAG_WANTS_EVENTS) != 0;
}

void Fixture::setSensorContacts(bool enabled) {
    int& flags = world.liveFixtureIntData[GET_FIXTURE_IDATA_INDEX(worldIndex, FIXTURE_IDATA_FLAGS)];
    if (enabled) flags |= FIXTURE_FLAG_SENSOR_CONTACTS;
    else flags &= ~FIXTURE_FLAG_SENSOR_CONTACTS;
    if (bvhNode >= 0) bvhNode = world.bvh.moveLeaf(bvhNode, aabb, getCollisionProperties());
}

bool Fixture::getSensorContacts() const {
    return (world.liveFixtureIntData[GET_FIXTURE_IDATA_INDEX(worldIndex, FIXTURE_IDATA_FLAGS)] & FIXTURE_FLAG_SENSOR_CONTACTS) != 0;
}

MassData3D Fixture::getMassData() const {
    MassData3D md;
    float d = getDensity();
    if (d <= 0.0f) return md;

    switch (shape) {
        case ObjectShape::POINT: {
            md.mass = d;
            md.inertiaDiag = {0.0f, 0.0f, 0.0f};
            break;
        }
        case ObjectShape::SPHERE: {
            float r = getRadius();
            md.mass = (4.0f / 3.0f) * PI * r * r * r * d;
            float i = 0.4f * md.mass * r * r;
            md.inertiaDiag = {i, i, i};
            break;
        }
        case ObjectShape::BOX: {
            Vec3 h = getHalfExtents();
            float w = 2.0f * h.x, ht = 2.0f * h.y, dep = 2.0f * h.z;
            md.mass = w * ht * dep * d;
            md.inertiaDiag = {
                (1.0f / 12.0f) * md.mass * (ht * ht + dep * dep),
                (1.0f / 12.0f) * md.mass * (w * w + dep * dep),
                (1.0f / 12.0f) * md.mass * (w * w + ht * ht)
            };
            break;
        }
        case ObjectShape::CYLINDER: {
            float r = getRadius();
            float hh = getHalfHeight();
            float h = 2.0f * hh;
            md.mass = PI * r * r * h * d;
            float iy = 0.5f * md.mass * r * r;
            float ixz = (1.0f / 12.0f) * md.mass * (3.0f * r * r + h * h);
            md.inertiaDiag = {ixz, iy, ixz};
            break;
        }
        case ObjectShape::CAPSULE: {
            float r = getRadius();
            float hh = getHalfHeight();
            float h = 2.0f * hh;
            float cylMass = PI * r * r * h * d;
            float sphMass = (4.0f / 3.0f) * PI * r * r * r * d;
            md.mass = cylMass + sphMass;
            float iy = 0.5f * cylMass * r * r + 0.4f * sphMass * r * r;
            float ixz = cylMass * (h * h / 12.0f + r * r * 0.25f) +
                        sphMass * (0.4f * r * r + hh * hh + 0.375f * r * h);
            md.inertiaDiag = {ixz, iy, ixz};
            break;
        }
        case ObjectShape::CONVEX_HULL: {
            const auto* entry = world.shapePool.get(shapeHandle);
            if (entry && entry->kind == PooledShapeKind::CONVEX_HULL && !entry->hull.vertices.empty()) {
                const auto& hull = entry->hull;
                float vol = 0.0f;
                if (hull.indices.size() >= 3) {
                    // Exact signed tetrahedral volume sum
                    for (size_t i = 0; i + 2 < hull.indices.size(); i += 3) {
                        const Vec3& v0 = hull.vertices[hull.indices[i]];
                        const Vec3& v1 = hull.vertices[hull.indices[i + 1]];
                        const Vec3& v2 = hull.vertices[hull.indices[i + 2]];
                        vol += v0.dot(v1.cross(v2)) / 6.0f;
                    }
                    vol = std::fabs(vol);
                }
                Vec3 ext = hull.localAabb.extents();
                if (vol <= 1e-6f) {
                    vol = std::max(1e-4f, (2.0f * ext.x) * (2.0f * ext.y) * (2.0f * ext.z));
                }
                md.mass = vol * d;
                float w = 2.0f * ext.x, ht = 2.0f * ext.y, dep = 2.0f * ext.z;
                md.inertiaDiag = {
                    (1.0f / 12.0f) * md.mass * (ht * ht + dep * dep),
                    (1.0f / 12.0f) * md.mass * (w * w + dep * dep),
                    (1.0f / 12.0f) * md.mass * (w * w + ht * ht)
                };
            }
            break;
        }
        default:
            md.mass = 0.0f;
            md.inertiaDiag = {0.0f, 0.0f, 0.0f};
            break;
    }
    return md;
}

Aabb Fixture::computeAabb() const {
    Vec3 bodyPos = body ? body->getPosition() : Vec3{};
    Quat bodyQ = body ? body->getOrientation() : Quat::identity();
    Vec3 worldPos = bodyPos + bodyQ.rotate(getLocalPosition());
    Quat worldQ = (bodyQ * getLocalOrientation()).normalized();

    switch (shape) {
        case ObjectShape::POINT:
            return {worldPos, worldPos};
        case ObjectShape::SPHERE: {
            float r = getRadius();
            Vec3 e{r, r, r};
            return {worldPos - e, worldPos + e};
        }
        case ObjectShape::BOX: {
            Mat3 R = Mat3::fromQuat(worldQ);
            Vec3 e = R.absMul(getHalfExtents());
            return {worldPos - e, worldPos + e};
        }
        case ObjectShape::CAPSULE: {
            float r = getRadius();
            float hh = getHalfHeight();
            Vec3 axis = worldQ.rotate({0.0f, hh, 0.0f});
            Vec3 e{std::fabs(axis.x) + r, std::fabs(axis.y) + r, std::fabs(axis.z) + r};
            return {worldPos - e, worldPos + e};
        }
        case ObjectShape::CYLINDER: {
            float r = getRadius();
            float hh = getHalfHeight();
            Mat3 R = Mat3::fromQuat(worldQ);
            Vec3 e = R.absMul({r, hh, r});
            return {worldPos - e, worldPos + e};
        }
        case ObjectShape::PLANE: {
            constexpr float BIG = 1e6f;
            return {worldPos - Vec3{BIG, BIG, BIG}, worldPos + Vec3{BIG, BIG, BIG}};
        }
        default: {
            const auto* entry = world.shapePool.get(shapeHandle);
            if (entry) {
                Aabb localBox;
                if (entry->kind == PooledShapeKind::CONVEX_HULL) localBox = entry->hull.localAabb;
                else if (entry->kind == PooledShapeKind::TRIANGLE_MESH) localBox = entry->mesh.localAabb;
                else if (entry->kind == PooledShapeKind::HEIGHTFIELD) localBox = entry->heightfield.localAabb;
                Mat3 R = Mat3::fromQuat(worldQ);
                Vec3 center = worldPos + worldQ.rotate(localBox.center());
                Vec3 e = R.absMul(localBox.extents());
                return {center - e, center + e};
            }
            return {worldPos, worldPos};
        }
    }
}

void Fixture::updateAabb() {
    aabb = computeAabb();
    auto& f = world.liveFixtureFloatData;
    f[GET_FIXTURE_FDATA_INDEX(worldIndex, FIXTURE_FDATA_AX1)] = aabb.min.x;
    f[GET_FIXTURE_FDATA_INDEX(worldIndex, FIXTURE_FDATA_AY1)] = aabb.min.y;
    f[GET_FIXTURE_FDATA_INDEX(worldIndex, FIXTURE_FDATA_AZ1)] = aabb.min.z;
    f[GET_FIXTURE_FDATA_INDEX(worldIndex, FIXTURE_FDATA_AX2)] = aabb.max.x;
    f[GET_FIXTURE_FDATA_INDEX(worldIndex, FIXTURE_FDATA_AY2)] = aabb.max.y;
    f[GET_FIXTURE_FDATA_INDEX(worldIndex, FIXTURE_FDATA_AZ2)] = aabb.max.z;
    Vec3 ext = aabb.extents();
    f[GET_FIXTURE_FDATA_INDEX(worldIndex, FIXTURE_FDATA_MAX_EXTENT)] = ext.magnitude();
}

bool Fixture::testPoint(float x, float y, float z) const {
    Vec3 p{x, y, z};
    if (!aabb.containsPoint(p)) return false;

    Vec3 bodyPos = body ? body->getPosition() : Vec3{};
    Quat bodyQ = body ? body->getOrientation() : Quat::identity();
    Vec3 worldCenter = bodyPos + bodyQ.rotate(getLocalPosition());
    Quat worldQ = (bodyQ * getLocalOrientation()).normalized();
    Vec3 local = worldQ.inverseRotate(p - worldCenter);

    switch (shape) {
        case ObjectShape::SPHERE: {
            float r = getRadius();
            return local.magnitudeSquared() <= r * r;
        }
        case ObjectShape::BOX: {
            Vec3 h = getHalfExtents();
            return std::fabs(local.x) <= h.x && std::fabs(local.y) <= h.y && std::fabs(local.z) <= h.z;
        }
        case ObjectShape::CYLINDER: {
            float r = getRadius();
            float hh = getHalfHeight();
            return std::fabs(local.y) <= hh && (local.x * local.x + local.z * local.z) <= r * r;
        }
        case ObjectShape::CAPSULE: {
            float r = getRadius();
            float hh = getHalfHeight();
            float clampedY = std::clamp(local.y, -hh, hh);
            float dy = local.y - clampedY;
            return (local.x * local.x + dy * dy + local.z * local.z) <= r * r;
        }
        case ObjectShape::PLANE: {
            const auto& fdata = world.liveFixtureFloatData;
            Vec3 localN{
                fdata[GET_FIXTURE_FDATA_INDEX(worldIndex, FIXTURE_FDATA_EXTRA_0)],
                fdata[GET_FIXTURE_FDATA_INDEX(worldIndex, FIXTURE_FDATA_EXTRA_1)],
                fdata[GET_FIXTURE_FDATA_INDEX(worldIndex, FIXTURE_FDATA_EXTRA_2)]
            };
            return local.dot(localN) <= 0.0f;
        }
        case ObjectShape::POINT: {
            return local.magnitudeSquared() <= 1e-12f;
        }
        case ObjectShape::CONVEX_HULL: {
            const auto* entry = world.shapePool.get(shapeHandle);
            if (!entry || entry->kind != PooledShapeKind::CONVEX_HULL) return false;
            const auto& hull = entry->hull;
            if (!hull.localAabb.containsPoint(local)) return false;
            if (hull.indices.size() >= 3) {
                for (size_t i = 0; i + 2 < hull.indices.size(); i += 3) {
                    const Vec3& v0 = hull.vertices[hull.indices[i]];
                    const Vec3& v1 = hull.vertices[hull.indices[i + 1]];
                    const Vec3& v2 = hull.vertices[hull.indices[i + 2]];
                    Vec3 n = (v1 - v0).cross(v2 - v0);
                    float nLen = n.magnitude();
                    if (nLen > 1e-8f && n.dot(local - v0) > 1e-4f * nLen) return false;
                }
                return true;
            }
            return false;
        }
        case ObjectShape::TRIANGLE_MESH: {
            return false;
        }
        case ObjectShape::HEIGHTFIELD: {
            const auto* entry = world.shapePool.get(shapeHandle);
            if (!entry || entry->kind != PooledShapeKind::HEIGHTFIELD) return false;
            const auto& hf = entry->heightfield;
            if (hf.rows < 2 || hf.cols < 2 || static_cast<int>(hf.heights.size()) < hf.rows * hf.cols) return false;
            float halfX = 0.5f * static_cast<float>(hf.cols - 1) * hf.cellSizeX;
            float halfZ = 0.5f * static_cast<float>(hf.rows - 1) * hf.cellSizeZ;
            if (local.x < -halfX || local.x > halfX || local.z < -halfZ || local.z > halfZ) return false;

            float gx = (local.x + halfX) / hf.cellSizeX;
            float gz = (local.z + halfZ) / hf.cellSizeZ;
            int c = std::clamp(static_cast<int>(std::floor(gx)), 0, hf.cols - 2);
            int r = std::clamp(static_cast<int>(std::floor(gz)), 0, hf.rows - 2);
            float u = std::clamp(gx - static_cast<float>(c), 0.0f, 1.0f);
            float v = std::clamp(gz - static_cast<float>(r), 0.0f, 1.0f);

            float h00 = hf.heights[r * hf.cols + c];
            float h10 = hf.heights[r * hf.cols + (c + 1)];
            float h01 = hf.heights[(r + 1) * hf.cols + c];
            float h11 = hf.heights[(r + 1) * hf.cols + (c + 1)];

            // Matches HeightfieldData::queryAabbTriangles diagonal (v01 - v10)
            float surfY = (u + v <= 1.0f)
                ? (h00 + u * (h10 - h00) + v * (h01 - h00))
                : (h11 + (1.0f - u) * (h01 - h11) + (1.0f - v) * (h10 - h11));
            return local.y <= surfY + 1e-5f;
        }
        default:
            return false;
    }
}

CollisionProperties Fixture::getCollisionProperties() const {
    CollisionProperties p;
    p.userCategory = getCategoryBits();
    p.userMask = getMaskBits();
    p.systemCategory = getSystemCategory();
    p.isSleeping = body ? body->isSleeping : false;
    p.isRigid = !isSensor();
    p.sensorContacts = getSensorContacts();
    p.bodyId = body ? body->id : -1;
    p.velocity = body ? body->getVelocity() : Vec3{};
    return p;
}
