#pragma once

// --- Global Capacities for SoA ---
#define MAX_BODIES 10000
#define MAX_FIXTURES 10000

// --- Body Data Layout ---
// IMPORTANT: These constants define the shared memory layout between C++ and TypeScript.
// Any changes here MUST be mirrored in typescript/src/constants.ts or the simulation will corrupt memory.
#define BODY_IDATA_EPO 4
#define BODY_IDATA_ID 0
#define BODY_IDATA_TYPE 1
#define BODY_IDATA_FLAGS 2
#define BODY_IDATA_FIXTURE_COUNT 3

#define BODY_FDATA_EPO 67
// Position (world)
#define BODY_FDATA_X 0
#define BODY_FDATA_Y 1
#define BODY_FDATA_Z 2
// Orientation quaternion (x, y, z, w; identity = 0, 0, 0, 1)
#define BODY_FDATA_QX 3
#define BODY_FDATA_QY 4
#define BODY_FDATA_QZ 5
#define BODY_FDATA_QW 6
// Linear velocity
#define BODY_FDATA_VX 7
#define BODY_FDATA_VY 8
#define BODY_FDATA_VZ 9
// Angular velocity (world space rad/s)
#define BODY_FDATA_WX 10
#define BODY_FDATA_WY 11
#define BODY_FDATA_WZ 12
// Mass & integration scalars
#define BODY_FDATA_M 13
#define BODY_FDATA_IM 14
#define BODY_FDATA_G_SCALE 15
#define BODY_FDATA_DAMPING 16
#define BODY_FDATA_ANGULAR_DAMPING 17
// Local principal inverse inertia diagonal
#define BODY_FDATA_INV_IX 18
#define BODY_FDATA_INV_IY 19
#define BODY_FDATA_INV_IZ 20
// World-space symmetric 3x3 inverse inertia tensor (R * I_local^-1 * R^T)
#define BODY_FDATA_W_INV_IXX 21
#define BODY_FDATA_W_INV_IYY 22
#define BODY_FDATA_W_INV_IZZ 23
#define BODY_FDATA_W_INV_IXY 24
#define BODY_FDATA_W_INV_IXZ 25
#define BODY_FDATA_W_INV_IYZ 26
// Applied forces and torques during the current step (read-only diagnostics)
#define BODY_FDATA_FX 27
#define BODY_FDATA_FY 28
#define BODY_FDATA_FZ 29
#define BODY_FDATA_TX 30
#define BODY_FDATA_TY 31
#define BODY_FDATA_TZ 32
// Applied impulses during the current step (read-only diagnostics)
#define BODY_FDATA_IX 33
#define BODY_FDATA_IY 34
#define BODY_FDATA_IZ 35
#define BODY_FDATA_IAX 36
#define BODY_FDATA_IAY 37
#define BODY_FDATA_IAZ 38
// Queued forces & torques for next substep (written by JS / fields / fluids)
#define BODY_FDATA_NFX 39
#define BODY_FDATA_NFY 40
#define BODY_FDATA_NFZ 41
#define BODY_FDATA_NTX 42
#define BODY_FDATA_NTY 43
#define BODY_FDATA_NTZ 44
// Queued discrete linear & angular impulses for next step
#define BODY_FDATA_NIX 45
#define BODY_FDATA_NIY 46
#define BODY_FDATA_NIZ 47
#define BODY_FDATA_NIAX 48
#define BODY_FDATA_NIAY 49
#define BODY_FDATA_NIAZ 50
// Previous transform for render interpolation
#define BODY_FDATA_PREV_X 51
#define BODY_FDATA_PREV_Y 52
#define BODY_FDATA_PREV_Z 53
#define BODY_FDATA_PREV_QX 54
#define BODY_FDATA_PREV_QY 55
#define BODY_FDATA_PREV_QZ 56
#define BODY_FDATA_PREV_QW 57
// Sleep & KRB force-velocity scratch
#define BODY_FDATA_SLEEP_TIMER 58
#define BODY_FDATA_FORCE_VX 59
#define BODY_FDATA_FORCE_VY 60
#define BODY_FDATA_FORCE_VZ 61
#define BODY_FDATA_SLEEP_MOTION 62
#define BODY_FDATA_RESERVED 63
#define BODY_FDATA_INV_IXY 64
#define BODY_FDATA_INV_IXZ 65
#define BODY_FDATA_INV_IYZ 66

#define GET_BODY_IDATA_INDEX(idx, offset) ((offset) * MAX_BODIES + (idx))
#define GET_BODY_FDATA_INDEX(idx, offset) ((offset) * MAX_BODIES + (idx))

// --- Solver Constants ---
// Hand-tuned solver knobs mirrored from Gearbox2D. Do not retune to mask a single test.
#define BAUMGARTE_FACTOR 0.2f
#define PENETRATION_SLOP 0.016f
#define RESTITUTION_THRESHOLD 0.01f
#define MAX_POSITION_CORRECTION 0.2f

// --- Fixture Data Layout ---
// Hot primitive/transform/material/AABB data lives in dense SoA.
// Variable-size 3D geometry (convex hulls, triangle meshes, heightfields) lives in ShapePool
// and is referenced by FIXTURE_IDATA_SHAPE_HANDLE (-1 for analytical primitives).
#define FIXTURE_IDATA_EPO 8
#define FIXTURE_IDATA_ID 0
#define FIXTURE_IDATA_BODY_INDEX 1
#define FIXTURE_IDATA_SHAPE 2
#define FIXTURE_IDATA_CATEGORY_BITS 3
#define FIXTURE_IDATA_MASK_BITS 4
#define FIXTURE_IDATA_FLAGS 5
#define FIXTURE_IDATA_SHAPE_HANDLE 6
#define FIXTURE_IDATA_RESERVED 7

#define FIXTURE_FDATA_EPO 24
// Local transform relative to owning Body
#define FIXTURE_FDATA_LOCAL_X 0
#define FIXTURE_FDATA_LOCAL_Y 1
#define FIXTURE_FDATA_LOCAL_Z 2
#define FIXTURE_FDATA_LOCAL_QX 3
#define FIXTURE_FDATA_LOCAL_QY 4
#define FIXTURE_FDATA_LOCAL_QZ 5
#define FIXTURE_FDATA_LOCAL_QW 6
// Primitive dimensions (Box: hx/hy/hz; Sphere: radius; Capsule/Cylinder: radius + halfHeight)
#define FIXTURE_FDATA_HX 7
#define FIXTURE_FDATA_RADIUS 7
#define FIXTURE_FDATA_HY 8
#define FIXTURE_FDATA_HALF_HEIGHT 8
#define FIXTURE_FDATA_HZ 9
// Material
#define FIXTURE_FDATA_RESTITUTION 10
#define FIXTURE_FDATA_S_FRICTION 11
#define FIXTURE_FDATA_K_FRICTION 12
#define FIXTURE_FDATA_DENSITY 13
// World AABB
#define FIXTURE_FDATA_AX1 14
#define FIXTURE_FDATA_AY1 15
#define FIXTURE_FDATA_AZ1 16
#define FIXTURE_FDATA_AX2 17
#define FIXTURE_FDATA_AY2 18
#define FIXTURE_FDATA_AZ2 19
#define FIXTURE_FDATA_MAX_EXTENT 20
// Extra shape parameters (e.g., Plane unit normal nx, ny, nz)
#define FIXTURE_FDATA_EXTRA_0 21
#define FIXTURE_FDATA_EXTRA_1 22
#define FIXTURE_FDATA_EXTRA_2 23

#define GET_FIXTURE_IDATA_INDEX(idx, offset) ((offset) * MAX_FIXTURES + (idx))
#define GET_FIXTURE_FDATA_INDEX(idx, offset) ((offset) * MAX_FIXTURES + (idx))

// --- Body Flags ---
#define HAS_AABB_COLLISION 0x1
#define HAS_PHYSICAL_COLLISION 0x2
#define IS_SLEEPING 0x4
#define HAS_FIXED_MASS 0x8
#define WANTS_EVENTS 0x10
#define HAS_AERODYNAMICS 0x20
#define CCD_ENABLED 0x80
#define IS_DISABLED 0x100
#define HAS_BUOYANCY 0x40

#define WAKE_MOVEMENT_THRESHOLD 0.001f
#define SLEEP_VELOCITY_THRESHOLD 0.005f
#define SLEEP_ANGULAR_VELOCITY_THRESHOLD 0.005f
#define MAX_VELOCITY 1000.0f
#define MAX_ANGULAR_VELOCITY 100.0f

enum class ObjectType {
    DYNAMIC_OBJECT = 0,
    FIXED_OBJECT = 1,
    KINEMATIC_OBJECT = 2
};

// --- Fixture Flags ---
#define FIXTURE_FLAG_IS_SENSOR 0x4
#define FIXTURE_FLAG_WANTS_EVENTS 0x8
#define FIXTURE_FLAG_SENSOR_CONTACTS 0x10

// --- Spatial Query Flags ---
#define QUERY_FLAG_UNIQUE_BODIES 0x1
#define QUERY_FLAG_SKIP_SENSORS 0x2
#define QUERY_FLAG_RAY_ALL 0x4

// --- 3D Shapes ---
enum class ObjectShape {
    POINT = 0,
    SPHERE = 1,
    BOX = 2,
    CAPSULE = 3,
    CYLINDER = 4,
    PLANE = 5,
    CONVEX_HULL = 6,
    TRIANGLE_MESH = 7,
    HEIGHTFIELD = 8
};

enum class EventType {
    COLLISION_START = 0,
    COLLISION_END = 1,
    SLEEP = 2,
    WAKE = 3
};
