#pragma once

#include "vec3.h"
#include "mat3.h"

// Hot per-body solver state used inside PGS / Sequential Impulse velocity iterations.
// Mirrors Gearbox2D's SolverData, extended to 3D with a symmetric world inverse inertia tensor.
struct alignas(16) SolverData {
    Vec3 v;
    float im;
    Vec3 w;
    float pad0;
    SymMat3 invI; // World-space inverse inertia tensor (xx, yy, zz, xy, xz, yz)
    float pad1[2];
};
