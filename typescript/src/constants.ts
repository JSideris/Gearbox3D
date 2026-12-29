// --- Global Capacities for SoA ---
export const MAX_BODIES = 10000;
export const MAX_FIXTURES = 10000;

// --- Body Data Layout ---
// IMPORTANT: Must stay 1:1 synchronized with cpp/include/constants.h.
export const BODY_SIZE_I = 4;
export const BODY_ID_OFFSET = 0;
export const BODY_TYPE_OFFSET = 1;
export const BODY_FLAGS_OFFSET = 2;
export const BODY_FIXTURE_COUNT_OFFSET = 3;

export const BODY_SIZE_F = 67; // MUST match BODY_FDATA_EPO in cpp/include/constants.h
export const BODY_X_OFFSET = 0;
export const BODY_Y_OFFSET = 1;
export const BODY_Z_OFFSET = 2;
export const BODY_QX_OFFSET = 3;
export const BODY_QY_OFFSET = 4;
export const BODY_QZ_OFFSET = 5;
export const BODY_QW_OFFSET = 6;
export const BODY_VX_OFFSET = 7;
export const BODY_VY_OFFSET = 8;
export const BODY_VZ_OFFSET = 9;
export const BODY_WX_OFFSET = 10;
export const BODY_WY_OFFSET = 11;
export const BODY_WZ_OFFSET = 12;
export const BODY_MASS_OFFSET = 13;
export const BODY_INV_MASS_OFFSET = 14;
export const BODY_G_SCALE_OFFSET = 15;
export const BODY_DAMPING_OFFSET = 16;
export const BODY_ANGULAR_DAMPING_OFFSET = 17;
export const BODY_INV_IX_OFFSET = 18;
export const BODY_INV_IY_OFFSET = 19;
export const BODY_INV_IZ_OFFSET = 20;
export const BODY_W_INV_IXX_OFFSET = 21;
export const BODY_W_INV_IYY_OFFSET = 22;
export const BODY_W_INV_IZZ_OFFSET = 23;
export const BODY_W_INV_IXY_OFFSET = 24;
export const BODY_W_INV_IXZ_OFFSET = 25;
export const BODY_W_INV_IYZ_OFFSET = 26;
export const BODY_FX_OFFSET = 27;
export const BODY_FY_OFFSET = 28;
export const BODY_FZ_OFFSET = 29;
export const BODY_TX_OFFSET = 30;
export const BODY_TY_OFFSET = 31;
export const BODY_TZ_OFFSET = 32;
export const BODY_IX_OFFSET = 33;
export const BODY_IY_OFFSET = 34;
export const BODY_IZ_OFFSET = 35;
export const BODY_IAX_OFFSET = 36;
export const BODY_IAY_OFFSET = 37;
export const BODY_IAZ_OFFSET = 38;
export const BODY_NFX_OFFSET = 39;
export const BODY_NFY_OFFSET = 40;
export const BODY_NFZ_OFFSET = 41;
export const BODY_NTX_OFFSET = 42;
export const BODY_NTY_OFFSET = 43;
export const BODY_NTZ_OFFSET = 44;
export const BODY_NIX_OFFSET = 45;
export const BODY_NIY_OFFSET = 46;
export const BODY_NIZ_OFFSET = 47;
export const BODY_NIAX_OFFSET = 48;
export const BODY_NIAY_OFFSET = 49;
export const BODY_NIAZ_OFFSET = 50;
export const BODY_PREV_X_OFFSET = 51;
export const BODY_PREV_Y_OFFSET = 52;
export const BODY_PREV_Z_OFFSET = 53;
export const BODY_PREV_QX_OFFSET = 54;
export const BODY_PREV_QY_OFFSET = 55;
export const BODY_PREV_QZ_OFFSET = 56;
export const BODY_PREV_QW_OFFSET = 57;
export const BODY_SLEEP_TIMER_OFFSET = 58;
export const BODY_FORCE_VX_OFFSET = 59;
export const BODY_FORCE_VY_OFFSET = 60;
export const BODY_FORCE_VZ_OFFSET = 61;
export const BODY_SLEEP_MOTION_OFFSET = 62;
export const BODY_RESERVED_OFFSET = 63;
export const BODY_INV_IXY_OFFSET = 64;
export const BODY_INV_IXZ_OFFSET = 65;
export const BODY_INV_IYZ_OFFSET = 66;

// --- Fixture Data Layout ---
export const FIXTURE_SIZE_I = 8;
export const FIXTURE_ID_OFFSET = 0;
export const FIXTURE_BODY_INDEX_OFFSET = 1;
export const FIXTURE_SHAPE_OFFSET = 2;
export const FIXTURE_CATEGORY_BITS_OFFSET = 3;
export const FIXTURE_MASK_BITS_OFFSET = 4;
export const FIXTURE_FLAGS_OFFSET = 5;
export const FIXTURE_SHAPE_HANDLE_OFFSET = 6;
export const FIXTURE_RESERVED_OFFSET = 7;

export const FIXTURE_SIZE_F = 24;
export const FIXTURE_LOCAL_X_OFFSET = 0;
export const FIXTURE_LOCAL_Y_OFFSET = 1;
export const FIXTURE_LOCAL_Z_OFFSET = 2;
export const FIXTURE_LOCAL_QX_OFFSET = 3;
export const FIXTURE_LOCAL_QY_OFFSET = 4;
export const FIXTURE_LOCAL_QZ_OFFSET = 5;
export const FIXTURE_LOCAL_QW_OFFSET = 6;
export const FIXTURE_HX_OFFSET = 7;
export const FIXTURE_RADIUS_OFFSET = 7;
export const FIXTURE_HY_OFFSET = 8;
export const FIXTURE_HALF_HEIGHT_OFFSET = 8;
export const FIXTURE_HZ_OFFSET = 9;
export const FIXTURE_RESTITUTION_OFFSET = 10;
export const FIXTURE_S_FRICTION_OFFSET = 11;
export const FIXTURE_K_FRICTION_OFFSET = 12;
export const FIXTURE_DENSITY_OFFSET = 13;
export const FIXTURE_AX1_OFFSET = 14;
export const FIXTURE_AY1_OFFSET = 15;
export const FIXTURE_AZ1_OFFSET = 16;
export const FIXTURE_AX2_OFFSET = 17;
export const FIXTURE_AY2_OFFSET = 18;
export const FIXTURE_AZ2_OFFSET = 19;
export const FIXTURE_MAX_EXTENT_OFFSET = 20;
export const FIXTURE_EXTRA_0_OFFSET = 21;
export const FIXTURE_EXTRA_1_OFFSET = 22;
export const FIXTURE_EXTRA_2_OFFSET = 23;

// --- Body Flags ---
export const HAS_AABB_COLLISION = 0x1;
export const HAS_PHYSICAL_COLLISION = 0x2;
export const IS_SLEEPING = 0x4;
export const HAS_FIXED_MASS = 0x8;
export const WANTS_EVENTS = 0x10;
export const HAS_AERODYNAMICS = 0x20;
export const CCD_ENABLED = 0x80;
export const IS_DISABLED = 0x100;
export const HAS_BUOYANCY = 0x40;

export const EVENT_TYPES = {
  COLLISION_START: 0,
  COLLISION_END: 1,
  SLEEP: 2,
  WAKE: 3,
} as const;

export const SHAPES = {
  POINT: 0,
  SPHERE: 1,
  BOX: 2,
  CAPSULE: 3,
  CYLINDER: 4,
  PLANE: 5,
  CONVEX_HULL: 6,
  TRIANGLE_MESH: 7,
  HEIGHTFIELD: 8,
} as const;

export const BODY_TYPES = {
  DYNAMIC_OBJECT: 0,
  FIXED_OBJECT: 1,
  KINEMATIC_OBJECT: 2,
} as const;

export const FIXTURE_FLAGS = {
  IS_SENSOR: 0x4,
  WANTS_EVENTS: 0x8,
  SENSOR_CONTACTS: 0x10,
} as const;

export const QUERY_FLAGS = {
  UNIQUE_BODIES: 0x1,
  SKIP_SENSORS: 0x2,
  RAY_ALL: 0x4,
} as const;

export const JOINT_TYPES = {
  HINGE: 1,
  BALL_SOCKET: 2,
  DISTANCE: 3,
  SPRING: 4,
  SLIDER: 5,
  GEAR: 6,
  FIXED: 7,
} as const;
