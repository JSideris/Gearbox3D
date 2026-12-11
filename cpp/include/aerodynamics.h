#pragma once

#include <vector>
#include "vec3.h"

struct UniformAir3D {
    Vec3 velocity = {0.0f, 0.0f, 0.0f};
    float density = 0.0f;      // kg/m^3 (e.g. 1.225 at sea level)
    float speedOfSound = 343.0f;
};

struct AirGrid3D {
    int nx = 0, ny = 0, nz = 0;
    Vec3 origin = {0.0f, 0.0f, 0.0f};
    float spacing = 1.0f;
    // Packed [vx, vy, vz, density] per voxel (4 floats per cell)
    std::vector<float> samples;
};

struct DragSurface3D {
    Vec3 localCenter;
    Vec3 localNormal;
    float area = 0.0f;
};

struct PolarPoint3D {
    float alpha = 0.0f; // Angle of attack (radians)
    float cl = 0.0f;    // Lift coefficient
    float cd = 0.0f;    // Drag coefficient
};

struct LiftingSurface3D {
    Vec3 localCenter;
    Vec3 localChordAxis;
    Vec3 localNormalAxis;
    float area = 0.0f;
    std::vector<PolarPoint3D> polar;
};

struct BodyAerodynamics3D {
    float cd = 1.0f;
    float referenceArea = 0.0f;
    float shear = 0.0f;
    bool automatic = false;
    std::vector<DragSurface3D> dragSurfaces;
    std::vector<LiftingSurface3D> liftingSurfaces;
};
