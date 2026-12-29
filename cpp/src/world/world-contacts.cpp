#include "world.h"
#include "body.h"
#include "fixture.h"

void ContactReports::append(Fixture* a, Fixture* b, const Vec3& normal, const Vec3& point,
                            float depth, uint32_t key, bool sensor) {
    auto velocityAt = [&point](Body* body) {
        return body->getVelocity() + body->getAngularVelocity().cross(point - body->getPosition());
    };
    const float speed = std::max(0.f, normal.dot(velocityAt(a->body) - velocityAt(b->body)));
    ints.insert(ints.end(), {a->body->id, b->body->id, a->id, b->id,
                             static_cast<int32_t>(key), substep, sensor ? 1 : 0});
    floats.insert(floats.end(), {point.x, point.y, point.z, normal.x, normal.y, normal.z, depth,
                                 0, 0, 0, 0, 0, 0, 0, 0, 0, speed, 0});
}

void ContactReports::resolve(size_t row, const ContactConstraint& c, const ContactPoint& pt) {
    float* p = &floats[row * FLOAT_STRIDE];
    p[7] = pt.normalImpulse;
    p[8] = pt.tangentImpulse1;
    p[9] = pt.tangentImpulse2;
    p[10] = c.tangent1.x;
    p[11] = c.tangent1.y;
    p[12] = c.tangent1.z;
    p[13] = c.tangent2.x;
    p[14] = c.tangent2.y;
    p[15] = c.tangent2.z;
}

#ifdef __EMSCRIPTEN__
emscripten_val World::getContactIntsView() {
    return emscripten_val(emscripten::typed_memory_view(contactReports.ints.size(), contactReports.ints.data()));
}
emscripten_val World::getContactFloatsView() {
    return emscripten_val(emscripten::typed_memory_view(contactReports.floats.size(), contactReports.floats.data()));
}
#endif
