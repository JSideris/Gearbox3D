#pragma once

#include <cmath>
#include "vec3.h"

struct Quat {
    float x, y, z, w;

    constexpr Quat() : x(0.0f), y(0.0f), z(0.0f), w(1.0f) {}
    constexpr Quat(float x, float y, float z, float w) : x(x), y(y), z(z), w(w) {}

    static constexpr Quat identity() { return {0.0f, 0.0f, 0.0f, 1.0f}; }

    static Quat fromAxisAngle(const Vec3& axis, float radians) {
        Vec3 n = axis.normalized();
        float half = 0.5f * radians;
        float s = std::sin(half);
        float c = std::cos(half);
        return {n.x * s, n.y * s, n.z * s, c};
    }

    float normSquared() const { return x * x + y * y + z * z + w * w; }

    Quat normalized() const {
        float n2 = normSquared();
        if (n2 <= 1e-12f) return identity();
        float inv = 1.0f / std::sqrt(n2);
        return {x * inv, y * inv, z * inv, w * inv};
    }

    void normalize() {
        float n2 = normSquared();
        if (n2 <= 1e-12f) {
            x = 0.0f; y = 0.0f; z = 0.0f; w = 1.0f;
            return;
        }
        float inv = 1.0f / std::sqrt(n2);
        x *= inv; y *= inv; z *= inv; w *= inv;
    }

    Quat conjugate() const { return {-x, -y, -z, w}; }

    Quat operator*(const Quat& q) const {
        return {
            w * q.x + x * q.w + y * q.z - z * q.y,
            w * q.y - x * q.z + y * q.w + z * q.x,
            w * q.z + x * q.y - y * q.x + z * q.w,
            w * q.w - x * q.x - y * q.y - z * q.z
        };
    }

    // Rotate vector v by unit quaternion q: v + 2 * cross(q.xyz, cross(q.xyz, v) + q.w * v)
    Vec3 rotate(const Vec3& v) const {
        Vec3 u{x, y, z};
        Vec3 t = u.cross(v) * 2.0f;
        return v + t * w + u.cross(t);
    }

    Vec3 inverseRotate(const Vec3& v) const {
        return conjugate().rotate(v);
    }

    // Integrate unit quaternion by world-space angular velocity w over dt:
    // q' = normalize(q + 0.5 * dt * (wx, wy, wz, 0) * q)
    Quat integrate(const Vec3& angularVelocity, float dt) const {
        float halfDt = 0.5f * dt;
        float dx = halfDt * ( angularVelocity.x * w + angularVelocity.y * z - angularVelocity.z * y);
        float dy = halfDt * (-angularVelocity.x * z + angularVelocity.y * w + angularVelocity.z * x);
        float dz = halfDt * ( angularVelocity.x * y - angularVelocity.y * x + angularVelocity.z * w);
        float dw = halfDt * (-angularVelocity.x * x - angularVelocity.y * y - angularVelocity.z * z);
        return Quat(x + dx, y + dy, z + dz, w + dw).normalized();
    }
};
