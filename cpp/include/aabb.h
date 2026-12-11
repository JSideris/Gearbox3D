#pragma once

#include <cmath>
#include <algorithm>
#include "vec3.h"

struct Aabb {
    Vec3 min;
    Vec3 max;

    constexpr Aabb() : min(0, 0, 0), max(0, 0, 0) {}
    constexpr Aabb(const Vec3& min, const Vec3& max) : min(min), max(max) {}

    bool overlaps(const Aabb& other) const {
        return (min.x <= other.max.x && max.x >= other.min.x) &&
               (min.y <= other.max.y && max.y >= other.min.y) &&
               (min.z <= other.max.z && max.z >= other.min.z);
    }

    bool contains(const Aabb& other) const {
        return min.x <= other.min.x && min.y <= other.min.y && min.z <= other.min.z &&
               max.x >= other.max.x && max.y >= other.max.y && max.z >= other.max.z;
    }

    bool containsPoint(const Vec3& p) const {
        return p.x >= min.x && p.x <= max.x &&
               p.y >= min.y && p.y <= max.y &&
               p.z >= min.z && p.z <= max.z;
    }

    static Aabb merge(const Aabb& a, const Aabb& b) {
        return {Vec3::min(a.min, b.min), Vec3::max(a.max, b.max)};
    }

    Aabb expanded(float margin) const {
        Vec3 m{margin, margin, margin};
        return {min - m, max + m};
    }

    // Half surface area (SAH metric for 3D BVH)
    float surfaceArea() const {
        Vec3 d = max - min;
        return d.x * d.y + d.y * d.z + d.z * d.x;
    }

    Vec3 center() const { return (min + max) * 0.5f; }
    Vec3 extents() const { return (max - min) * 0.5f; }

    bool intersectsRay(const Vec3& origin, const Vec3& invDir, float maxT = 1.0f) const {
        float tx1 = (min.x - origin.x) * invDir.x;
        float tx2 = (max.x - origin.x) * invDir.x;
        float tmin = std::fmin(tx1, tx2);
        float tmax = std::fmax(tx1, tx2);

        float ty1 = (min.y - origin.y) * invDir.y;
        float ty2 = (max.y - origin.y) * invDir.y;
        tmin = std::fmax(tmin, std::fmin(ty1, ty2));
        tmax = std::fmin(tmax, std::fmax(ty1, ty2));

        float tz1 = (min.z - origin.z) * invDir.z;
        float tz2 = (max.z - origin.z) * invDir.z;
        tmin = std::fmax(tmin, std::fmin(tz1, tz2));
        tmax = std::fmin(tmax, std::fmax(tz1, tz2));

        return tmax >= std::fmax(0.0f, tmin) && tmin <= maxT;
    }
};
