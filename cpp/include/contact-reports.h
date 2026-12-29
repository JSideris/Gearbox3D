#pragma once
#include <vector>
#include <cstdint>
#include "contact-constraint.h"

// Append-only per-step stream. Rows never hold pointers to mutable body slots.
// Grow to high-water mark rather than silently dropping contacts.
struct ContactReports {
    static constexpr size_t INT_STRIDE = 7;
    static constexpr size_t FLOAT_STRIDE = 18;
    bool enabled = false;
    int substep = 0;
    std::vector<int32_t> ints;
    std::vector<float> floats;
    size_t count() const { return ints.size() / INT_STRIDE; }
    void clear() { ints.clear(); floats.clear(); }
    void append(Fixture* a, Fixture* b, const Vec3& normal, const Vec3& point,
                float depth, uint32_t key, bool sensor);
    void resolve(size_t row, const ContactConstraint& c, const ContactPoint& pt);
};
