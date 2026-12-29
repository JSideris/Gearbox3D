#include "shape-cast.h"
#include "world.h"
#include "body.h"
#include "fixture.h"
#include "gjk-distance.h"

namespace {
constexpr float tolerance = SWEEP_TOLERANCE;

struct Geometry {
    const World& world;
    ObjectShape shape;
    int shapeHandle;
    float radius;
    float halfHeight;
    Vec3 half;
    const Vec3* triangle = nullptr;
    Vec3 planeNormal;

    // Treat spheres and capsules as rounded points/segments. Removing the
    // radius from GJK keeps the nearest-point simplex well conditioned.
    float skin() const {
        return shape == ObjectShape::SPHERE || shape == ObjectShape::CAPSULE ? radius : 0;
    }
    float getRadius() const { return radius - skin(); }
    float getHalfHeight() const { return halfHeight; }
    Vec3 getHalfExtents() const { return half; }

    float bound() const {
        switch (shape) {
            case ObjectShape::SPHERE: return radius;
            case ObjectShape::BOX: return half.magnitude();
            case ObjectShape::CYLINDER:
            case ObjectShape::CAPSULE: return halfHeight + radius;
            case ObjectShape::CONVEX_HULL: {
                auto* entry = world.shapePool.get(shapeHandle);
                return entry ? entry->hull.boundingRadius : 0;
            }
            default: return 0;
        }
    }
};

struct Pose {
    const Geometry& g;
    Vec3 position;
    Quat rotation;

    Vec3 support(const Vec3& dir) const {
        const Vec3 d = rotation.inverseRotate(dir);
        Vec3 v;
        if (g.triangle) {
            v = g.triangle[0];
            for (int i = 1; i < 3; ++i) {
                if (g.triangle[i].dot(d) > v.dot(d)) v = g.triangle[i];
            }
        } else {
            v = gjk::localSupport(&g, d);
        }
        return position + rotation.rotate(v);
    }
};

struct Motion {
    Geometry geometry;
    Vec3 start, delta, angular;
    Quat rotation;
    Vec3 offset;
    Quat local;
    float radius;

    Pose at(float t) const {
        const Quat q = rotation.integrate(angular, t);
        return {geometry, start + delta*t + q.rotate(offset), (q * local).normalized()};
    }

    float angularSpeedBound() const {
        return angular.magnitude() * std::max(0.f, radius - geometry.skin());
    }
};

Motion motion(const Fixture& f, Vec3 delta, Vec3 angular) {
    Geometry g{f.world, f.shape, f.shapeHandle, f.getRadius(), f.getHalfHeight(), f.getHalfExtents()};
    if (f.shape == ObjectShape::PLANE) {
        const auto& data = f.world.liveFixtureFloatData;
        g.planeNormal = Vec3{
            data[GET_FIXTURE_FDATA_INDEX(f.worldIndex, FIXTURE_FDATA_EXTRA_0)],
            data[GET_FIXTURE_FDATA_INDEX(f.worldIndex, FIXTURE_FDATA_EXTRA_1)],
            data[GET_FIXTURE_FDATA_INDEX(f.worldIndex, FIXTURE_FDATA_EXTRA_2)]}.normalized();
        if (!g.planeNormal.magnitudeSquared()) g.planeNormal = {0,1,0};
    }
    const Vec3 offset = f.getLocalPosition();
    return {g, f.body->getPosition(), delta, angular, f.body->getOrientation(), offset,
            f.getLocalOrientation(), offset.magnitude() + g.bound()};
}

// The witness distance is an upper bound. Only advance by the lower bound
// from the support plane, even if the GJK iteration budget is exhausted.
float separation(const Pose& a, const Pose& b, SweepHit& hit) {
    if (b.g.shape == ObjectShape::PLANE) {
        hit.normal = b.rotation.rotate(b.g.planeNormal);
        hit.point = a.support(-hit.normal) - hit.normal * a.g.skin();
        return (hit.point - b.position).dot(hit.normal);
    }
    Vec3 axis = b.position - a.position;
    if (axis.magnitudeSquared() < 1e-12f) axis = {1,0,0};
    gjk::GjkSimplex simplex;
    simplex.pushFront(gjk::minkowskiSupport(a, b, axis));
    const float skin = a.g.skin() + b.g.skin();
    float lower = -std::numeric_limits<float>::infinity();
    for (int i = 0; i < 32; ++i) {
        float w[4] = {};
        const Vec3 q = gjk::closestPointOnSimplex(simplex, w);
        const float distance = q.magnitude();
        if (distance <= tolerance || simplex.count == 4) {
            if (hit.fraction == 0) {
                hit.normal = (-axis).normalized();
            }
            if (simplex.count == 4) {
                hit.point = a.support(-hit.normal) - hit.normal * a.g.skin();
            } else {
                hit.point = {};
                for (int j = 0; j < simplex.count; ++j) hit.point += simplex.v[j].pB * w[j];
                hit.point += hit.normal * b.g.skin();
            }
            return 0;
        }
        const Vec3 normal = q / distance;
        const auto next = gjk::minkowskiSupport(a, b, -normal);
        const float gap = next.p.dot(normal) - skin;
        if (gap > lower) {
            lower = gap;
            hit.normal = normal;
        }
        hit.point = {};
        for (int j = 0; j < simplex.count; ++j) hit.point += simplex.v[j].pB * w[j];
        hit.point += hit.normal * b.g.skin();
        if (distance - skin <= tolerance || distance - skin - lower <= tolerance * .1f) break;
        simplex.pushFront(next);
    }
    return lower;
}

bool linearSphere(const Motion& m) {
    return (m.geometry.shape == ObjectShape::SPHERE || m.geometry.shape == ObjectShape::POINT) &&
           (m.offset.magnitudeSquared() == 0 || m.angular.magnitudeSquared() == 0);
}

bool sphereCast(const Motion& a, const Motion& b, SweepHit& hit) {
    const Vec3 centerB = b.at(0).position;
    const Vec3 p = a.at(0).position - centerB;
    const Vec3 v = a.delta - b.delta;
    const double radius = double(a.geometry.skin()) + b.geometry.skin();
    auto dot = [](Vec3 x, Vec3 y) {
        return double(x.x)*y.x + double(x.y)*y.y + double(x.z)*y.z;
    };
    const double c = dot(p,p) - radius * radius;
    hit.fraction = 0;
    if (c > 0) {
        const double approach = -dot(p,v);
        const double discriminant = approach * approach - dot(v,v) * c;
        if (approach <= 0 || discriminant < 0) return false;
        // Stable form of the smaller root, including tangent hits.
        hit.fraction = float(c / (approach + std::sqrt(discriminant)));
        if (hit.fraction > 1) return false;
    }
    hit.normal = (p + v * hit.fraction).normalized();
    if (!hit.normal.magnitudeSquared()) hit.normal = v.magnitudeSquared() > 1e-12f ? (-v).normalized() : Vec3{1,0,0};
    hit.point = centerB + b.delta * hit.fraction + hit.normal * b.geometry.skin();
    return true;
}

bool advance(const Motion& a, const Motion& b, SweepHit& hit) {
    hit = {};
    hit.fraction = 0;
    const Vec3 relative = a.delta - b.delta;
    float angularBound = a.angularSpeedBound() + b.angularSpeedBound();
    if (b.geometry.shape == ObjectShape::PLANE) {
        // The rotating plane's lever arm is bounded over the moving shape.
        angularBound += b.angular.magnitude() * ((a.start - b.start).magnitude() + relative.magnitude() + a.radius);
    }
    for (int iteration = 0; iteration < 64; ++iteration) {
        const float gap = separation(a.at(hit.fraction), b.at(hit.fraction), hit);
        if (gap <= tolerance) return true;
        const float speed = angularBound - relative.dot(hit.normal);
        if (speed <= 0 || hit.fraction == 1) return false;
        const float next = hit.fraction + gap / speed;
        if (next > 1 + 1e-6f) return false;
        // Return the last safe pose conservatively for stalled or exhausted casts.
        if (next <= hit.fraction || iteration == 63) return true;
        hit.fraction = std::min(next, 1.f);
    }
    return false;
}

bool convex(ObjectShape s) {
    return (s >= ObjectShape::POINT && s <= ObjectShape::CYLINDER) || s == ObjectShape::CONVEX_HULL;
}

bool cast(const Motion& a, const Motion& b, SweepHit& hit) {
    if (!convex(a.geometry.shape)) return false;
    if (linearSphere(a) && linearSphere(b)) return sphereCast(a, b, hit);
    if (convex(b.geometry.shape) || b.geometry.shape == ObjectShape::PLANE) return advance(a, b, hit);
    const auto* entry = b.geometry.world.shapePool.get(b.geometry.shapeHandle);
    if (!entry) return false;

    // Bound the moving body in the target's initial local space, adding
    // rotational travel when the mesh is attached to a moving body.
    const Pose target = b.at(0);
    const Vec3 start = target.rotation.inverseRotate(a.start - target.position);
    const Vec3 end = start + target.rotation.inverseRotate(a.delta - b.delta);
    const float reach = std::max(start.magnitude(), end.magnitude()) + b.offset.magnitude();
    const Aabb bounds = Aabb{Vec3::min(start,end), Vec3::max(start,end)}.expanded(
        a.radius + tolerance + std::min(2.f, b.angular.magnitude()) * reach);

    bool found = false;
    auto testTriangle = [&](Vec3 x, Vec3 y, Vec3 z, uint32_t) {
        if ((y-x).cross(z-x).magnitudeSquared() < 1e-16f) return;
        const Vec3 vertices[] = {x,y,z};
        Motion triangle = b;
        triangle.geometry.triangle = vertices;
        triangle.radius = b.offset.magnitude() + std::max({x.magnitude(),y.magnitude(),z.magnitude()});
        SweepHit candidate;
        if (advance(a, triangle, candidate) && (!found || candidate.fraction < hit.fraction)) {
            found = true;
            hit = candidate;
        }
    };
    if (entry->kind == PooledShapeKind::TRIANGLE_MESH) {
        const auto& mesh = entry->mesh;
        mesh.queryAabb(bounds, [&](uint32_t i) {
            const auto* indices = mesh.indices.data() + i * 3;
            testTriangle(mesh.vertices[indices[0]], mesh.vertices[indices[1]], mesh.vertices[indices[2]], i);
        });
    } else if (entry->kind == PooledShapeKind::HEIGHTFIELD) {
        entry->heightfield.queryAabbTriangles(bounds, testTriangle);
    }
    return found;
}

constexpr size_t stride = 20;
} // namespace

Aabb sweptAabb(const Fixture& f, const Vec3& delta, const Vec3& angularDelta) {
    const Aabb box = f.computeAabb();
    const float radius = (box.center() - f.body->getPosition()).magnitude() + box.extents().magnitude();
    const float travel = std::min(2.f, angularDelta.magnitude()) * radius;
    return Aabb::merge(box, {box.min+delta, box.max+delta}).expanded(travel + tolerance);
}

bool sweepFixtures(const Fixture& a, const Fixture& b, const Vec3& deltaA, const Vec3& angularDeltaA,
                   const Vec3& deltaB, const Vec3& angularDeltaB, SweepHit& hit) {
    const Motion first = motion(a, deltaA, angularDeltaA);
    const Motion second = motion(b, deltaB, angularDeltaB);
    if (convex(a.shape)) return cast(first, second, hit);
    if (!cast(second, first, hit)) return false;
    hit.normal = -hit.normal;
    return true;
}

void World::reserveShapeCastBatch(int count) {
    if (count < 0) return;
    queryBuffers.batchInput.resize(size_t(count) * stride);
    queryBuffers.batchExclude.resize(count, -1);
    queryBuffers.batchOffsets.resize(size_t(count) + 1);
    queryBuffers.bumpGeneration();
}

int World::shapeCastBatch(int count, uint32_t mask, int flags) {
    auto& q = queryBuffers;
    q.queryHits.clear();
    q.rayHits.clear();
    if (count < 0 || q.batchInput.size() / stride < size_t(count) ||
        q.batchExclude.size() < size_t(count) || q.batchOffsets.size() <= size_t(count)) return 0;
    for (int i = 0; i < count; ++i) {
        q.batchOffsets[i] = int(q.queryHits.size() / 2);
        const float* r = q.batchInput.data() + i * stride;
        // shape, radius, halfHeight, hx, hy, hz, position[3], rotation[4],
        // translation[3], angularDelta[3], maxFraction. Hull handle replaces radius.
        if (!std::all_of(r, r+stride, [](float x) { return std::isfinite(x); }) ||
            r[0] < 0 || r[0] > 6 || r[1] < 0 || r[1] > 16777215 || r[2] < 0 || r[3] < 0 ||
            r[4] < 0 || r[5] < 0 || r[19] < 0) continue;
        const ObjectShape type = ObjectShape(int(r[0]));
        if (!convex(type)) continue;
        Geometry g{*this, type, int(r[1]), r[1], r[2], {r[3],r[4],r[5]}};
        if (type == ObjectShape::CONVEX_HULL) {
            auto* entry = shapePool.get(g.shapeHandle);
            if (!entry || entry->kind != PooledShapeKind::CONVEX_HULL) continue;
        }
        const Motion a{g, {r[6],r[7],r[8]}, {r[13],r[14],r[15]}, {r[16],r[17],r[18]},
                       Quat{r[9],r[10],r[11],r[12]}.normalized(), {}, {}, g.bound()};
        const Vec3 end = a.start + a.delta * std::min(1.f,r[19]);
        const Aabb box = Aabb{Vec3::min(a.start,end),Vec3::max(a.start,end)}.expanded(a.radius + tolerance);
        SweepHit best;
        best.fraction = std::min(1.f,r[19]);
        const Fixture* closest = nullptr;
        bvh.queryAabb(box, mask, [&](Fixture* f) {
            if (!f || !f->body || f->body->id == q.batchExclude[i]) return;
            if ((flags & QUERY_FLAG_SKIP_SENSORS) && f->isSensor()) return;
            SweepHit hit;
            if (!cast(a, motion(*f, {}, {}), hit) || hit.fraction > best.fraction) return;
            if (closest && hit.fraction == best.fraction && f->id >= closest->id) return;
            best = hit;
            closest = f;
        });
        if (closest) {
            q.queryHits.insert(q.queryHits.end(), {closest->id, closest->body->id});
            q.rayHits.insert(q.rayHits.end(), {best.fraction, best.point.x, best.point.y, best.point.z,
                                               best.normal.x, best.normal.y, best.normal.z});
        }
    }
    q.batchOffsets[count] = int(q.queryHits.size() / 2);
    q.bumpGeneration();
    return q.batchOffsets[count];
}
