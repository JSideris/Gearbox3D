#pragma once

#include "body.h"
#include "buoyancy.h"
#include "fixture.h"
#include "quat.h"
#include "vec3.h"
#include <cmath>

namespace fluids_detail {

inline constexpr float PI = 3.14159265358979323846f;
inline constexpr double PI_D = 3.14159265358979323846;

struct DVec3 {
    double x = 0.0, y = 0.0, z = 0.0;
    constexpr DVec3() = default;
    constexpr DVec3(double x, double y, double z) : x(x), y(y), z(z) {}
    explicit DVec3(const Vec3& v) : x(v.x), y(v.y), z(v.z) {}

    DVec3 operator+(const DVec3& o) const { return {x + o.x, y + o.y, z + o.z}; }
    DVec3 operator-(const DVec3& o) const { return {x - o.x, y - o.y, z - o.z}; }
    DVec3 operator-() const { return {-x, -y, -z}; }
    DVec3 operator*(double s) const { return {x * s, y * s, z * s}; }
    DVec3& operator+=(const DVec3& o) { x += o.x; y += o.y; z += o.z; return *this; }
    DVec3& operator*=(double s) { x *= s; y *= s; z *= s; return *this; }

    double dot(const DVec3& o) const { return x * o.x + y * o.y + z * o.z; }
    DVec3 cross(const DVec3& o) const {
        return {y * o.z - z * o.y, z * o.x - x * o.z, x * o.y - y * o.x};
    }
    double magSq() const { return x * x + y * y + z * z; }
    double mag() const { return std::sqrt(magSq()); }
    DVec3 normalized() const {
        double m = mag();
        return (m > 1e-15) ? (*this * (1.0 / m)) : DVec3{};
    }
    Vec3 toVec3() const {
        return {static_cast<float>(x), static_cast<float>(y), static_cast<float>(z)};
    }
};

inline void getFixturePose(const Fixture* f, Vec3& pos, Quat& rot) {
    Vec3 bPos = f->body ? f->body->getPosition() : Vec3{};
    Quat bRot = f->body ? f->body->getOrientation() : Quat::identity();
    pos = bPos + bRot.rotate(f->getLocalPosition());
    rot = (bRot * f->getLocalOrientation()).normalized();
}

void computeFixtureSubmersion(const Fixture* f, const WaterPlane3D& water,
                              double& outSubVol, DVec3& outSubMoment, double& outTotalVol);

} // namespace fluids_detail
