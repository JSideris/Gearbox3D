#include <gtest/gtest.h>
#include <cmath>
#include "vec3.h"
#include "quat.h"
#include "mat3.h"
#include "aabb.h"

namespace {
constexpr float PI = 3.14159265358979323846f;
}

TEST(Math3DTests, Vec3Operations) {
    Vec3 a{1.0f, 2.0f, 3.0f};
    Vec3 b{4.0f, -5.0f, 6.0f};
    EXPECT_FLOAT_EQ(a.dot(b), 12.0f);

    Vec3 c = Vec3{1, 0, 0}.cross(Vec3{0, 1, 0});
    EXPECT_FLOAT_EQ(c.x, 0.0f);
    EXPECT_FLOAT_EQ(c.y, 0.0f);
    EXPECT_FLOAT_EQ(c.z, 1.0f);
}

TEST(Math3DTests, QuatRotationAndIntegration) {
    Quat q = Quat::fromAxisAngle({0, 1, 0}, PI * 0.5f);
    Vec3 rotated = q.rotate({1, 0, 0});
    EXPECT_NEAR(rotated.x, 0.0f, 1e-5f);
    EXPECT_NEAR(rotated.y, 0.0f, 1e-5f);
    EXPECT_NEAR(rotated.z, -1.0f, 1e-5f);

    Vec3 back = q.inverseRotate(rotated);
    EXPECT_NEAR(back.x, 1.0f, 1e-5f);
    EXPECT_NEAR(back.y, 0.0f, 1e-5f);
    EXPECT_NEAR(back.z, 0.0f, 1e-5f);

    // Integrating constant angular velocity preserves unit length
    Quat cur = Quat::identity();
    for (int i = 0; i < 60; ++i) {
        cur = cur.integrate({0.0f, PI, 0.0f}, 1.0f / 60.0f);
    }
    EXPECT_NEAR(cur.normSquared(), 1.0f, 1e-5f);
}

TEST(Math3DTests, WorldInverseInertiaRotation) {
    // Box with different principal inertias rotated 90 deg around Z swaps X and Y diagonal entries
    Quat q = Quat::fromAxisAngle({0, 0, 1}, PI * 0.5f);
    Mat3 R = Mat3::fromQuat(q);
    SymMat3 worldInvI = R.transformDiagonalInertia({2.0f, 5.0f, 7.0f});
    EXPECT_NEAR(worldInvI.xx, 5.0f, 1e-5f);
    EXPECT_NEAR(worldInvI.yy, 2.0f, 1e-5f);
    EXPECT_NEAR(worldInvI.zz, 7.0f, 1e-5f);
    EXPECT_NEAR(worldInvI.xy, 0.0f, 1e-5f);
}

TEST(Math3DTests, Aabb3OverlapAndRay) {
    Aabb a{{0, 0, 0}, {2, 2, 2}};
    Aabb b{{1, 1, 1}, {3, 3, 3}};
    Aabb c{{5, 5, 5}, {6, 6, 6}};
    EXPECT_TRUE(a.overlaps(b));
    EXPECT_FALSE(a.overlaps(c));

    Vec3 invDir{1.0f / 10.0f, 1e30f, 1e30f};
    EXPECT_TRUE(a.intersectsRay({-2, 1, 1}, invDir, 1.0f));
    EXPECT_FALSE(a.intersectsRay({-2, 5, 1}, invDir, 1.0f));
}
