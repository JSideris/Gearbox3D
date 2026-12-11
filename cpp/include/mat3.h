#pragma once

#include <cmath>
#include "vec3.h"
#include "quat.h"

// Symmetric 3x3 matrix (6 floats) for world-space inverse inertia tensors.
struct SymMat3 {
    float xx, yy, zz;
    float xy, xz, yz;

    constexpr SymMat3() : xx(0), yy(0), zz(0), xy(0), xz(0), yz(0) {}
    constexpr SymMat3(float xx, float yy, float zz, float xy, float xz, float yz)
        : xx(xx), yy(yy), zz(zz), xy(xy), xz(xz), yz(yz) {}

    static constexpr SymMat3 diagonal(float x, float y, float z) {
        return {x, y, z, 0.0f, 0.0f, 0.0f};
    }

    Vec3 operator*(const Vec3& v) const {
        return {
            xx * v.x + xy * v.y + xz * v.z,
            xy * v.x + yy * v.y + yz * v.z,
            xz * v.x + yz * v.y + zz * v.z
        };
    }
};

// Row-major 3x3 rotation matrix derived from a unit quaternion.
struct Mat3 {
    float m00, m01, m02;
    float m10, m11, m12;
    float m20, m21, m22;

    static Mat3 fromQuat(const Quat& q) {
        float xx = q.x * q.x, yy = q.y * q.y, zz = q.z * q.z;
        float xy = q.x * q.y, xz = q.x * q.z, yz = q.y * q.z;
        float wx = q.w * q.x, wy = q.w * q.y, wz = q.w * q.z;
        return {
            1.0f - 2.0f * (yy + zz), 2.0f * (xy - wz),        2.0f * (xz + wy),
            2.0f * (xy + wz),        1.0f - 2.0f * (xx + zz), 2.0f * (yz - wx),
            2.0f * (xz - wy),        2.0f * (yz + wx),        1.0f - 2.0f * (xx + yy)
        };
    }

    Vec3 operator*(const Vec3& v) const {
        return {
            m00 * v.x + m01 * v.y + m02 * v.z,
            m10 * v.x + m11 * v.y + m12 * v.z,
            m20 * v.x + m21 * v.y + m22 * v.z
        };
    }

    // Rotate local diagonal inverse inertia into world space: R * diag(invI) * R^T.
    SymMat3 transformDiagonalInertia(const Vec3& localInvI) const {
        float a00 = m00 * localInvI.x, a01 = m01 * localInvI.y, a02 = m02 * localInvI.z;
        float a10 = m10 * localInvI.x, a11 = m11 * localInvI.y, a12 = m12 * localInvI.z;
        float a20 = m20 * localInvI.x, a21 = m21 * localInvI.y, a22 = m22 * localInvI.z;
        return {
            a00 * m00 + a01 * m01 + a02 * m02,
            a10 * m10 + a11 * m11 + a12 * m12,
            a20 * m20 + a21 * m21 + a22 * m22,
            a00 * m10 + a01 * m11 + a02 * m12,
            a00 * m20 + a01 * m21 + a02 * m22,
            a10 * m20 + a11 * m21 + a12 * m22
        };
    }

    // Absolute-value rotation applied to half-extents (for fast OBB -> AABB).
    Vec3 absMul(const Vec3& halfExtents) const {
        return {
            std::fabs(m00) * halfExtents.x + std::fabs(m01) * halfExtents.y + std::fabs(m02) * halfExtents.z,
            std::fabs(m10) * halfExtents.x + std::fabs(m11) * halfExtents.y + std::fabs(m12) * halfExtents.z,
            std::fabs(m20) * halfExtents.x + std::fabs(m21) * halfExtents.y + std::fabs(m22) * halfExtents.z
        };
    }
};
