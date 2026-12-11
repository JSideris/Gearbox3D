#pragma once

#include <cstdint>
#include <unordered_map>
#include <vector>
#include "vec3.h"

class Body;

struct ForceFieldDef {
    bool sphere = false;
    float x = 0.0f, y = 0.0f, z = 0.0f;
    float endX = 0.0f, endY = 0.0f, endZ = 0.0f; // AABB max corner (or radius in endX when sphere == true)
    float fx = 0.0f, fy = 0.0f, fz = 0.0f;
    bool filtered = false;
    uint32_t mask = 0xFFFFFFFF;
};

// 3D ForceField registry stub (mirrors Gearbox2D's ForceFieldRegistry).
struct ForceFieldRegistry {
    int nextId = 1;
    std::unordered_map<int, ForceFieldDef> fields;

    int create(const ForceFieldDef& def) {
        int id = nextId++;
        fields[id] = def;
        return id;
    }

    bool update(int id, const ForceFieldDef& def) {
        auto it = fields.find(id);
        if (it == fields.end()) return false;
        it->second = def;
        return true;
    }

    bool remove(int id) {
        return fields.erase(id) > 0;
    }

    // Stub: samples active force fields onto a body during velocity integration.
    void sample(Body& body) const;
};
