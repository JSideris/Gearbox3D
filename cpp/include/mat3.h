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

    // Positive-definite symmetric inverse, using double cofactors to avoid
    // overflow in float determinant products. Invalid input leaves out intact.
    bool tryInverse(SymMat3& out) const {
        const double a = xx, b = yy, c = zz, d = xy, e = xz, f = yz;
        const double A = b*c - f*f, B = a*c - e*e, C = a*b - d*d;
        const double D = e*f - c*d, E = d*f - b*e, F = d*e - a*f;
        const double det = a*A + d*D + e*E;
        if (!(a > 0 && C > 0 && det > 0)) return false;
        const SymMat3 inv{float(A/det), float(B/det), float(C/det),
                          float(D/det), float(E/det), float(F/det)};
        if (!std::isfinite(inv.xx) || !std::isfinite(inv.yy) || !std::isfinite(inv.zz) ||
            !std::isfinite(inv.xy) || !std::isfinite(inv.xz) || !std::isfinite(inv.yz)) return false;
        out = inv;
        return true;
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

    // Rotate a general symmetric 3x3 tensor S by this rotation matrix: R * S * R^T.
    SymMat3 transformSymMat3(const SymMat3& S) const {
        float a00 = m00 * S.xx + m01 * S.xy + m02 * S.xz;
        float a01 = m00 * S.xy + m01 * S.yy + m02 * S.yz;
        float a02 = m00 * S.xz + m01 * S.yz + m02 * S.zz;

        float a10 = m10 * S.xx + m11 * S.xy + m12 * S.xz;
        float a11 = m10 * S.xy + m11 * S.yy + m12 * S.yz;
        float a12 = m10 * S.xz + m11 * S.yz + m12 * S.zz;

        float a20 = m20 * S.xx + m21 * S.xy + m22 * S.xz;
        float a21 = m20 * S.xy + m21 * S.yy + m22 * S.yz;
        float a22 = m20 * S.xz + m21 * S.yz + m22 * S.zz;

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
