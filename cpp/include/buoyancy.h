#pragma once

#include "vec3.h"

struct WaterPlane3D {
    Vec3 surfacePoint = {0.0f, 0.0f, 0.0f};
    Vec3 normal = {0.0f, 1.0f, 0.0f}; // Upward surface normal (default +Y)
    Vec3 velocity = {0.0f, 0.0f, 0.0f};
    float density = 0.0f;             // kg/m^3 (e.g. 1000 for fresh water)
    bool drag = false;
};

struct Submersion3D {
    float volume = 0.0f;
    Vec3 center = {0.0f, 0.0f, 0.0f}; // World-space center of buoyancy
    float fraction = 0.0f;            // Submerged volume fraction [0, 1]
};

struct BodyBuoyancy3D {
    float linearDrag = 0.0f;
    float angularDrag = 0.0f;
    bool enabled = true;
};
