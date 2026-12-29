"use strict";

const API_GROUPS = [
  "Engine & World",
  "Bodies & Fixtures",
  "Joints",
  "Fluids & Force Fields",
  "Spatial Queries & Diagnostics",
  "Memory & Rendering",
  "Types & Options",
  "Constants",
];

const GROUP_DEFAULTS = {
  "Engine & World": {
    relatedGuides: ["first-world", "overview"],
    relatedScenarios: ["interactive-sandbox"],
    relatedBenchmarks: ["elastic-sphere-bounce"],
  },
  "Bodies & Fixtures": {
    relatedGuides: ["bodies", "fixtures"],
    relatedScenarios: ["seven-box-stack"],
    relatedBenchmarks: ["box-pyramid"],
  },
  Joints: {
    relatedGuides: ["joints"],
    relatedScenarios: ["joints-showcase", "marble-machine"],
    relatedBenchmarks: ["spring-lattice"],
  },
  "Fluids & Force Fields": {
    relatedGuides: ["fluids", "forces"],
    relatedScenarios: ["floating-hull", "cargo-harbour"],
    relatedBenchmarks: ["separated-free-fall"],
  },
  "Spatial Queries & Diagnostics": {
    relatedGuides: ["queries", "troubleshooting"],
    relatedScenarios: ["batch-spatial-queries"],
    relatedBenchmarks: ["batched-spatial-queries"],
  },
  "Memory & Rendering": {
    relatedGuides: ["architecture-wasm-memory", "rendering"],
    relatedScenarios: ["swap-and-pop-identity"],
    relatedBenchmarks: ["separated-free-fall"],
  },
  "Types & Options": {
    relatedGuides: ["overview", "first-world"],
    relatedScenarios: ["interactive-sandbox"],
    relatedBenchmarks: [],
  },
  Constants: {
    relatedGuides: ["shapes", "architecture-wasm-memory"],
    relatedScenarios: ["terrain-and-shapes"],
    relatedBenchmarks: [],
  },
};

function classifySymbolGroup(name, kind, sourceFile) {
  if (
    name === "Gearbox3D" ||
    name === "gearbox" ||
    name === "World" ||
    name === "GearboxMode"
  ) {
    return "Engine & World";
  }
  if (name === "Body" || name === "Fixture") {
    return "Bodies & Fixtures";
  }
  if (name.endsWith("Joint")) {
    return "Joints";
  }
  if (
    name === "ForceField" ||
    name === "ForceFieldOptions" ||
    name === "uniformAirProperties" ||
    sourceFile.endsWith("Aerodynamics.ts") ||
    sourceFile.endsWith("Buoyancy.ts") ||
    sourceFile.endsWith("ForceField.ts")
  ) {
    return "Fluids & Force Fields";
  }
  if (
    name.startsWith("Diagnostic") ||
    name.includes("Query") ||
    name.includes("RayHit")
  ) {
    return "Spatial Queries & Diagnostics";
  }
  if (
    name === "BufferView" ||
    name === "RowView" ||
    name === "Gearbox3DDebugRenderer" ||
    name === "DebugRendererOptions" ||
    name === "ThreeLike" ||
    sourceFile.endsWith("BufferAccessor.ts") ||
    sourceFile.endsWith("DebugRenderer.ts")
  ) {
    return "Memory & Rendering";
  }
  if (sourceFile.endsWith("constants.ts")) {
    return "Constants";
  }
  if (kind === "interface" || kind === "type") {
    return "Types & Options";
  }
  return "Engine & World";
}

const SYMBOL_ENRICHMENT = {
  // --- Top-level Classes & Singleton ---
  Gearbox3D: {
    summary:
      "Top-level WASM runtime manager responsible for initializing Emscripten ST/MT WebAssembly modules and constructing World instances.",
    defaults: 'mode = "auto" (selects MT when crossOriginIsolated + SharedArrayBuffer, else ST)',
    relatedGuides: ["installation", "threading", "first-world"],
    relatedScenarios: ["interactive-sandbox", "marble-machine"],
    relatedBenchmarks: ["separated-free-fall"],
  },
  gearbox: {
    summary:
      "Default singleton Gearbox3D instance exported as the package default export (`import gearbox from \"gearbox3d\"`).",
    defaults: 'mode = "auto"',
    relatedGuides: ["installation", "first-world"],
    relatedScenarios: ["interactive-sandbox"],
    relatedBenchmarks: ["elastic-sphere-bounce"],
  },
  World: {
    summary:
      "Owns a self-contained 3D rigid-body simulation, dense SoA buffers, ShapePool, 3D BVH, joints, force fields, and fluid environments.",
    defaults:
      "gravity = (0, -9.81, 0) m/s^2, dt = 1/60 s, velocityIterations = 8, positionIterations = 3, hasKrb = true",
    units: "SI (m, kg, s, rad)",
    relatedGuides: ["first-world", "architecture-pipeline", "lifecycle"],
    relatedScenarios: ["seven-box-stack", "marble-machine", "cargo-harbour"],
    relatedBenchmarks: ["box-pyramid", "elastic-sphere-bounce"],
  },
  Body: {
    summary:
      "Zero-copy wrapper over a single rigid body's dense SoA slot, exposing live transforms, velocities, mass properties, impulses, buoyancy, and aerodynamics.",
    defaults: "type = DYNAMIC_OBJECT, mass from fixture volume * density, canSleep = true",
    units: "m, m/s, rad/s, kg, N, N*m",
    relatedGuides: ["bodies", "quaternions", "forces"],
    relatedScenarios: ["seven-box-stack", "spinning-oblique-bounce", "disappearing-floor"],
    relatedBenchmarks: ["spinning-box-impact"],
  },
  Fixture: {
    summary:
      "Attaches a collision shape, local pose offset, material coefficients, sensor flag, and collision bitmasks to a parent Body.",
    defaults: "density = 1.0 kg/m^3, restitution = 0.0, sFriction = 0.5, kFriction = 0.4",
    units: "m, kg/m^3",
    relatedGuides: ["fixtures", "shapes", "collisions"],
    relatedScenarios: ["rotated-fixture-inertia", "floating-hull", "cargo-harbour"],
    relatedBenchmarks: ["friction-ramp"],
  },
  JointBreakLimits: {
    summary: "Choose one-shot step-mean force or torque limits and interval linear or angular impulse limits.",
    defaults: "All limits disabled, autoRemove false",
    units: "N, N*m, N*s, N*m*s",
    relatedGuides: ["joints"],
  },
  JointBreakEvent: {
    summary: "Identifies the overloaded joint, triggering mode, measured load, threshold and sample interval.",
    units: "timeOffset and duration in seconds",
    relatedGuides: ["joints"],
  },
  JointBreakMode: {
    summary: "Identifies whether force, torque, impulse or angularImpulse exceeded the limit.",
    relatedGuides: ["joints"],
  },
  BaseJoint: {
    summary:
      "Abstract base class shared by all 3D joint types, exposing connected bodies and world-space reaction forces and torques.",
    units: "Reaction force in N; reaction torque in N*m",
    relatedGuides: ["joints"],
    relatedScenarios: ["joints-showcase", "marble-machine"],
    relatedBenchmarks: ["spring-lattice"],
  },
  HingeJoint: {
    summary:
      "1-DOF revolute joint constraining relative rotation around a local axis, with unwrapped multi-turn getJointAngle(), angular limits, torque-limited velocity or position control, and signed motor work.",
    defaults: "limitEnabled = false, motor disabled",
    units: "angle in rad, motorSpeed in rad/s, maxMotorTorque in N*m, motor work in J",
    relatedGuides: ["joints"],
    relatedScenarios: ["multi-turn-gears", "anisotropic-hinge-axis", "marble-machine"],
    relatedBenchmarks: ["spring-lattice"],
  },
  FixedJoint: {
    summary: "Constrains three translations and three rotations while retaining independent body identities.",
    units: "local anchor positions in meters",
    relatedGuides: ["joints"],
  },
  BallSocketJoint: {
    summary:
      "3-DOF spherical point-to-point constraint pinning two local body anchors together while permitting free 3D rotation.",
    units: "anchorA/anchorB in local meters",
    relatedGuides: ["joints"],
    relatedScenarios: ["ball-socket-chain", "joints-showcase"],
    relatedBenchmarks: ["spring-lattice"],
  },
  DistanceJoint: {
    summary:
      "Hard bilateral constraint maintaining a fixed distance between two local anchors on bodyA and bodyB.",
    units: "length in meters",
    relatedGuides: ["joints"],
    relatedScenarios: ["joints-showcase"],
    relatedBenchmarks: ["spring-lattice"],
  },
  SpringJoint: {
    summary:
      "Soft velocity-space CFM/Baumgarte spring constraint solved in interleaved PGS order (joints -> contacts -> soft springs).",
    defaults: "frequencyHz = 5.0 Hz, dampingRatio = 0.7",
    units: "length in m, frequencyHz in Hz, dampingRatio dimensionless",
    relatedGuides: ["joints", "architecture-pipeline"],
    relatedScenarios: ["loaded-spring", "marble-machine", "cargo-harbour"],
    relatedBenchmarks: ["spring-lattice", "damped-oscillator"],
  },
  SliderJoint: {
    summary:
      "1-DOF prismatic joint restricting relative motion to translation along a local axis with optional travel limits, force-limited velocity or position control, and signed motor work.",
    units: "translation in m, motorSpeed in m/s, maxMotorForce in N, motor work in J",
    relatedGuides: ["joints"],
    relatedScenarios: ["gear-rack-and-pinion", "marble-machine"],
    relatedBenchmarks: ["spring-lattice"],
  },
  GearJoint: {
    summary:
      "Couples two HingeJoint or SliderJoint instances via a linear gear ratio (q1 + ratio * q2 = constant), supporting continuous multi-turn operation.",
    defaults: "ratio = 1.0",
    relatedGuides: ["joints"],
    relatedScenarios: ["multi-turn-gears", "gear-rack-and-pinion", "marble-machine"],
    relatedBenchmarks: ["spring-lattice"],
  },
  ForceField: {
    summary:
      "Persistent box or sphere spatial region applying continuous world-space force to matching dynamic bodies every step.",
    defaults: "mask = 0xFFFFFFFF",
    units: "force in N, bounds/radius in m",
    relatedGuides: ["forces"],
    relatedScenarios: ["zero-gravity", "interactive-sandbox"],
    relatedBenchmarks: ["separated-free-fall"],
  },
  BufferView: {
    summary:
      "Zero-copy accessor over a strided Structure-of-Arrays (SoA) TypedArray backed directly by the WASM linear heap.",
    relatedGuides: ["architecture-wasm-memory", "rendering"],
    relatedScenarios: ["swap-and-pop-identity"],
    relatedBenchmarks: ["separated-free-fall"],
  },
  RowView: {
    summary:
      "Per-object view into a single dense slot within a BufferView, automatically updated when swap-and-pop shifts slot indices.",
    relatedGuides: ["architecture-wasm-memory", "lifecycle"],
    relatedScenarios: ["swap-and-pop-identity"],
    relatedBenchmarks: ["separated-free-fall"],
  },
  Gearbox3DDebugRenderer: {
    summary:
      "Zero-dependency Three.js / WebGPU debug renderer syncing body fixtures, pooled shapes, water plane, and joint anchor lines directly from SoA memory.",
    defaults: "wireframe = false, showWater = true, showJoints = true",
    relatedGuides: ["rendering"],
    relatedScenarios: ["interactive-sandbox", "terrain-and-shapes", "cargo-harbour"],
    relatedBenchmarks: ["box-pyramid"],
  },
  uniformAirProperties: {
    summary:
      "Validates and normalizes uniform atmosphere options, returning finite air density (kg/m^3) and speed of sound (m/s).",
    defaults: "density = 1.225 kg/m^3, speedOfSound = 343 m/s",
    units: "kg/m^3, m/s",
    relatedGuides: ["fluids"],
    relatedScenarios: ["glider", "air-grid-wind-shear"],
    relatedBenchmarks: [],
  },

  // --- Key Constants ---
  SHAPES: {
    summary:
      "Numeric enum of all 9 supported 3D collision shape types: POINT, SPHERE, BOX, CAPSULE, CYLINDER, PLANE, CONVEX_HULL, TRIANGLE_MESH, HEIGHTFIELD.",
    relatedGuides: ["shapes", "fixtures"],
    relatedScenarios: ["terrain-and-shapes", "heightfield-bowl-cascade"],
    relatedBenchmarks: ["coplanar-seam-traversal"],
  },
  BODY_TYPES: {
    summary:
      "Rigid-body motion categories: FIXED_OBJECT (0), DYNAMIC_OBJECT (1), and KINEMATIC_OBJECT (2).",
    relatedGuides: ["bodies", "first-world"],
    relatedScenarios: ["interactive-sandbox", "seven-box-stack"],
    relatedBenchmarks: ["separated-free-fall"],
  },
  JOINT_TYPES: {
    summary:
      "Numeric enum identifying Gearbox3D joint types (HINGE, BALL_SOCKET, DISTANCE, SPRING, SLIDER, GEAR).",
    relatedGuides: ["joints"],
    relatedScenarios: ["joints-showcase", "marble-machine"],
    relatedBenchmarks: ["spring-lattice"],
  },
  QUERY_FLAGS: {
    summary:
      "Bitmask flags controlling BVH spatial queries and raycasts (CLOSEST_HIT, IGNORE_SENSORS, STATIC_ONLY, DYNAMIC_ONLY).",
    relatedGuides: ["queries"],
    relatedScenarios: ["batch-spatial-queries"],
    relatedBenchmarks: ["batched-spatial-queries"],
  },
  FIXTURE_FLAGS: {
    summary:
      "Bitmask flags on fixture integer state (IS_SENSOR, SENSOR_CONTACTS).",
    relatedGuides: ["fixtures", "events"],
    relatedScenarios: ["cargo-harbour", "loaded-spring"],
    relatedBenchmarks: [],
  },
  EVENT_TYPES: {
    summary:
      "Event codes emitted into world.eventData (COLLISION_START, COLLISION_END, SLEEP, WAKE).",
    relatedGuides: ["events"],
    relatedScenarios: ["disappearing-floor"],
    relatedBenchmarks: [],
  },
  MAX_BODIES: {
    summary:
      "Compile-time fixed SoA capacity for live bodies per World (10,000), synchronized with cpp/include/constants.h.",
    defaults: "10000",
    relatedGuides: ["architecture-wasm-memory", "limitations"],
    relatedScenarios: ["swap-and-pop-identity"],
    relatedBenchmarks: ["separated-free-fall"],
  },
  MAX_FIXTURES: {
    summary:
      "Compile-time fixed SoA capacity for live fixtures per World (10,000), synchronized with cpp/include/constants.h.",
    defaults: "10000",
    relatedGuides: ["architecture-wasm-memory", "limitations"],
    relatedScenarios: ["swap-and-pop-identity"],
    relatedBenchmarks: ["separated-free-fall"],
  },

  // --- Key Member Enrichments (Class.member) ---
  "Gearbox3D.init": {
    summary:
      "Loads and instantiates the Gearbox3D WebAssembly module in 'auto', 'st', or 'mt' mode. Idempotent after first call.",
    defaults: '{ mode: "auto" }',
    relatedGuides: ["installation", "threading"],
    relatedScenarios: ["interactive-sandbox"],
    relatedBenchmarks: ["separated-free-fall"],
  },
  "Gearbox3D.createWorld": {
    summary:
      "Allocates a new C++ World and binds zero-copy SoA BufferView accessors.",
    relatedGuides: ["first-world", "lifecycle"],
    relatedScenarios: ["interactive-sandbox"],
    relatedBenchmarks: ["elastic-sphere-bounce"],
  },
  "World.step": {
    summary:
      "Advances the physics simulation by one fixed timestep dt (substeps, forces/fluids, SIMD integration, BVH/narrowphase, interleaved PGS + KRB, sleep & events).",
    defaults: "dt = 1/60 s",
    units: "seconds",
    relatedGuides: ["architecture-pipeline", "fixed-step-loops"],
    relatedScenarios: ["seven-box-stack", "marble-machine"],
    relatedBenchmarks: ["box-pyramid"],
  },
  "World.createBody": {
    summary:
      "Creates a rigid body with an optional inline primary fixture or compound fixtures array and inserts its leaves into the 3D BVH.",
    defaults: "type = DYNAMIC_OBJECT, shape = SPHERE, density = 1.0",
    relatedGuides: ["first-world", "bodies", "fixtures"],
    relatedScenarios: ["seven-box-stack", "cargo-harbour"],
    relatedBenchmarks: ["box-pyramid"],
  },
  "World.removeBody": {
    summary:
      "Removes a body in O(1) via swap-and-pop, detaching connected joints, waking resting neighbors, and updating moved wrapper slot indices.",
    relatedGuides: ["lifecycle", "architecture-wasm-memory"],
    relatedScenarios: ["swap-and-pop-identity", "disappearing-floor"],
    relatedBenchmarks: ["separated-free-fall"],
  },
  "World.clear": {
    summary:
      "Removes all bodies, fixtures, joints, force fields, and fluid settings while keeping the underlying WASM World allocation ready for reuse.",
    relatedGuides: ["lifecycle"],
    relatedScenarios: ["swap-and-pop-identity"],
    relatedBenchmarks: [],
  },
  "World.destroy": {
    summary:
      "Frees the underlying C++ Embind World instance and its WASM heap allocations. Must be called when disposing a World.",
    relatedGuides: ["lifecycle", "first-world"],
    relatedScenarios: ["interactive-sandbox"],
    relatedBenchmarks: [],
  },
  "World.setGravity": {
    summary: "Sets global world gravity acceleration vector (gx, gy, gz).",
    defaults: "(0, -9.81, 0)",
    units: "m/s^2",
    relatedGuides: ["first-world", "units"],
    relatedScenarios: ["zero-gravity", "sphere-drop"],
    relatedBenchmarks: ["separated-free-fall"],
  },
  "World.setTimeStep": {
    summary: "Sets the fixed simulation timestep dt executed per world.step().",
    defaults: "1 / 60 (0.016667)",
    units: "seconds",
    relatedGuides: ["fixed-step-loops", "units"],
    relatedScenarios: ["seven-box-stack"],
    relatedBenchmarks: ["elastic-sphere-bounce"],
  },
  "World.setHasKrb": {
    summary:
      "Enables or disables 3D Kinematic Restitution Balancing (KRB) for A/B energy-conservation ablation studies.",
    defaults: "true",
    relatedGuides: ["architecture-pipeline", "collisions"],
    relatedScenarios: ["spinning-oblique-bounce", "elastic-head-on-spheres"],
    relatedBenchmarks: ["spinning-box-impact", "elastic-sphere-bounce"],
  },
  "World.setSpeculativeMargin": {
    summary:
      "Sets the speculative contact generation distance margin used to catch fast approaching contacts before penetration.",
    defaults: "0.02",
    units: "meters",
    relatedGuides: ["collisions", "limitations", "troubleshooting"],
    relatedScenarios: ["speculative-box-contacts"],
    relatedBenchmarks: ["elastic-sphere-bounce"],
  },
  "World.setVelocityIterations": {
    summary: "Sets the number of interleaved PGS velocity constraint solver iterations per substep.",
    defaults: "8",
    relatedGuides: ["performance", "architecture-pipeline"],
    relatedScenarios: ["heavy-on-light-stack", "seven-box-stack"],
    relatedBenchmarks: ["heavy-on-light-stack", "box-pyramid"],
  },
  "World.setPositionIterations": {
    summary: "Sets the number of non-linear position correction iterations per substep.",
    defaults: "3",
    relatedGuides: ["performance", "architecture-pipeline"],
    relatedScenarios: ["seven-box-stack"],
    relatedBenchmarks: ["box-pyramid"],
  },
  "World.setVelocitySubSteps": {
    summary: "Splits each world.step() into N internal substeps of dt/N for stiffer springs or fast impacts.",
    defaults: "1",
    relatedGuides: ["performance", "troubleshooting", "limitations"],
    relatedScenarios: ["speculative-box-contacts"],
    relatedBenchmarks: ["heavy-on-light-stack"],
  },
  "World.createHingeJoint": {
    summary:
      "Creates a 1-DOF revolute HingeJoint with local anchors/axes, optional angular limits, and optional torque-limited motor.",
    units: "anchors in local m, angles in rad, motorSpeed in rad/s, maxMotorTorque in N*m, motor work in J",
    relatedGuides: ["joints"],
    relatedScenarios: ["joints-showcase", "multi-turn-gears", "marble-machine"],
    relatedBenchmarks: ["spring-lattice"],
  },
  "BaseJoint.setBreakLimits": {
    summary: "Replace and rearm the joint's limits or pass null to disable them. Optional removal happens after the solve.",
    relatedGuides: ["joints"],
  },
  "World.getJointBreaks": {
    summary: "Returns one copied event per newly overloaded joint in internal ID order for the last step.",
    relatedGuides: ["joints"],
  },
  "World.onJointBreak": {
    summary: "Receives each one-shot overload event after the step and any deferred removals.",
    relatedGuides: ["joints"],
  },
  "World.createFixedJoint": {
    summary: "Welds two distinct bodies at a common anchor and preserves their initial relative orientation.",
    defaults: "Anchor at body B's center",
    units: "anchors in meters",
    relatedGuides: ["joints"],
  },
  "World.createBallSocketJoint": {
    summary: "Creates a 3-DOF spherical BallSocketJoint joining anchorA on bodyA to anchorB on bodyB.",
    units: "anchors in local meters",
    relatedGuides: ["joints"],
    relatedScenarios: ["ball-socket-chain", "joints-showcase"],
    relatedBenchmarks: ["spring-lattice"],
  },
  "World.createDistanceJoint": {
    summary: "Creates a hard fixed-length DistanceJoint between anchorA and anchorB.",
    units: "length in meters",
    relatedGuides: ["joints"],
    relatedScenarios: ["joints-showcase"],
    relatedBenchmarks: ["spring-lattice"],
  },
  "World.createSpringJoint": {
    summary:
      "Creates a soft velocity-space SpringJoint with natural frequency (Hz) and damping ratio solved in interleaved PGS order.",
    defaults: "frequencyHz = 5.0 Hz, dampingRatio = 0.7",
    units: "length in m, frequencyHz in Hz",
    relatedGuides: ["joints"],
    relatedScenarios: ["loaded-spring", "marble-machine", "cargo-harbour"],
    relatedBenchmarks: ["spring-lattice", "damped-oscillator"],
  },
  "World.createSliderJoint": {
    summary: "Creates a 1-DOF prismatic SliderJoint along local axisA with optional travel limits, force-limited velocity or position control, and signed motor work.",
    units: "translation in m, motorSpeed in m/s, maxMotorForce in N, motor work in J",
    relatedGuides: ["joints"],
    relatedScenarios: ["gear-rack-and-pinion", "marble-machine"],
    relatedBenchmarks: ["spring-lattice"],
  },
  "World.createGearJoint": {
    summary: "Couples two HingeJoint or SliderJoint constraints with a fixed gear ratio.",
    defaults: "ratio = 1.0",
    relatedGuides: ["joints"],
    relatedScenarios: ["multi-turn-gears", "gear-rack-and-pinion", "marble-machine"],
    relatedBenchmarks: ["spring-lattice"],
  },
  "World.setWater": {
    summary:
      "Configures a 3D flat water plane for Archimedes buoyancy and hydrodynamic drag, or disables water when passed null.",
    defaults: "normal = (0, 1, 0), density = 1000 kg/m^3, drag = true",
    units: "m, kg/m^3, m/s",
    relatedGuides: ["fluids", "limitations"],
    relatedScenarios: ["floating-hull", "cargo-harbour", "tilted-cylinder-submersion"],
    relatedBenchmarks: ["separated-free-fall"],
  },
  "World.setAir": {
    summary: "Configures a uniform 3D atmosphere (density, velocity, speedOfSound) for aerodynamic drag and lifting surfaces.",
    defaults: "density = 1.225 kg/m^3, speedOfSound = 343 m/s",
    units: "kg/m^3, m/s",
    relatedGuides: ["fluids"],
    relatedScenarios: ["glider"],
    relatedBenchmarks: [],
  },
  "World.setAirGrid": {
    summary: "Uploads a 3D trilinear wind/density grid (AirGrid3D) for spatially varying atmospheric flow and wind shear.",
    units: "origin & spacing in m; samples [vx, vy, vz, density] per voxel",
    relatedGuides: ["fluids"],
    relatedScenarios: ["air-grid-wind-shear"],
    relatedBenchmarks: [],
  },
  "World.createForceField": {
    summary: "Creates a persistent box or sphere ForceField applying continuous world-space force to dynamic bodies.",
    units: "force in N, coordinates/radius in m",
    relatedGuides: ["forces"],
    relatedScenarios: ["zero-gravity", "interactive-sandbox"],
    relatedBenchmarks: ["separated-free-fall"],
  },
  "World.queryAABB": {
    summary: "Queries the 3D BVH for fixtures overlapping an axis-aligned box, writing results to zero-copy world.queryHits.",
    units: "bounds in meters",
    relatedGuides: ["queries"],
    relatedScenarios: ["batch-spatial-queries"],
    relatedBenchmarks: ["batched-spatial-queries"],
  },
  "World.queryRadius": {
    summary: "Queries the 3D BVH for exact sphere overlaps around (x, y, z, radius), writing results to zero-copy world.queryHits.",
    units: "center & radius in meters",
    relatedGuides: ["queries"],
    relatedScenarios: ["batch-spatial-queries"],
    relatedBenchmarks: ["batched-spatial-queries"],
  },
  "World.queryRadiusBatch": {
    summary:
      "Executes N sphere overlap probes in a single JS/WASM boundary crossing via zero-copy scratch buffers and returns matching Body[][] per probe.",
    units: "center & radius in meters",
    relatedGuides: ["queries", "performance"],
    relatedScenarios: ["batch-spatial-queries"],
    relatedBenchmarks: ["batched-spatial-queries"],
  },
  "World.raycast": {
    summary:
      "Casts a 3D segment from (x1, y1, z1) to (x2, y2, z2) against exact fixture geometry in the BVH, returning { body, fixture, fraction, x, y, z, nx, ny, nz } | null.",
    units: "endpoints & hit point in meters, fraction in [0, 1]",
    relatedGuides: ["queries"],
    relatedScenarios: ["batch-spatial-queries", "interactive-sandbox"],
    relatedBenchmarks: ["batched-spatial-queries"],
  },
  "World.createConvexHullShape": {
    summary: "Allocates a reference-counted 3D convex hull in ShapePool from a flat vertex array [x0, y0, z0, ...].",
    units: "vertices in local meters",
    relatedGuides: ["shapes", "architecture-wasm-memory"],
    relatedScenarios: ["off-center-hull-normals", "floating-hull", "terrain-and-shapes"],
    relatedBenchmarks: [],
  },
  "World.createTriangleMeshShape": {
    summary: "Allocates a static BVH-accelerated triangle mesh in ShapePool for FIXED_OBJECT terrain and architecture.",
    units: "vertices in local meters",
    relatedGuides: ["shapes", "limitations"],
    relatedScenarios: ["triangle-seam-traversal", "concave-corner-trap", "terrain-and-shapes"],
    relatedBenchmarks: ["coplanar-seam-traversal"],
  },
  "World.createHeightfieldShape": {
    summary: "Allocates a static grid heightfield terrain shape in ShapePool centered horizontally at the body origin.",
    units: "cellSizeX/Z and heights in meters",
    relatedGuides: ["shapes", "limitations"],
    relatedScenarios: ["heightfield-bowl-cascade", "terrain-and-shapes"],
    relatedBenchmarks: [],
  },
  "World.releaseShape": {
    summary: "Frees a pooled shape handle in ShapePool after all fixtures referencing it have been removed.",
    relatedGuides: ["shapes", "lifecycle"],
    relatedScenarios: ["terrain-and-shapes"],
    relatedBenchmarks: [],
  },
  "World.setDiagnosticsEnabled": {
    summary: "Enables or disables opt-in read-only diagnostic snapshot collection (contacts, islands, BVH, inertia, aero, buoyancy).",
    defaults: "false",
    relatedGuides: ["troubleshooting", "performance"],
    relatedScenarios: ["seven-box-stack"],
    relatedBenchmarks: [],
  },
  "World.getDiagnosticContacts": {
    summary: "Returns read-only contact point diagnostics (positions, normals, depths, impulses) when diagnostics are enabled.",
    relatedGuides: ["troubleshooting"],
    relatedScenarios: ["seven-box-stack"],
    relatedBenchmarks: [],
  },
  "World.getMemoryUsage": {
    summary: "Reports current WASM heap, estimated C++ World storage, and JS wrapper memory usage in bytes.",
    units: "bytes",
    relatedGuides: ["architecture-wasm-memory", "performance"],
    relatedScenarios: ["swap-and-pop-identity"],
    relatedBenchmarks: ["separated-free-fall"],
  },
  "World.defragmentInternalIds": {
    summary: "Compacts monotonic internal IDs in-place after heavy spawn/despawn churn while preserving user external IDs.",
    relatedGuides: ["lifecycle", "architecture-wasm-memory"],
    relatedScenarios: ["swap-and-pop-identity"],
    relatedBenchmarks: [],
  },
  "Body.setBuoyancy": {
    summary:
      "Opts a dynamic body into 3D Archimedes buoyancy and hydrodynamic linear/angular drag against the active world water plane.",
    defaults: "{ linearDrag: 0, angularDrag: 0 }",
    relatedGuides: ["fluids"],
    relatedScenarios: ["floating-hull", "cargo-harbour", "tilted-cylinder-submersion", "inertia-aware-hydro-drag"],
    relatedBenchmarks: [],
  },
  "Body.submersion": {
    summary:
      "Read-only getter returning current { volume, fraction, center } displaced below the world water plane.",
    units: "volume in m^3, fraction in [0, 1], center in world m",
    relatedGuides: ["fluids"],
    relatedScenarios: ["floating-hull", "cargo-harbour", "tilted-cylinder-submersion"],
    relatedBenchmarks: [],
  },
  "Body.setAerodynamics": {
    summary: "Opts a dynamic body into 3D atmospheric drag and aerodynamic forces against setAir() / setAirGrid().",
    defaults: "{ cd: 0.47 }",
    relatedGuides: ["fluids"],
    relatedScenarios: ["glider", "air-grid-wind-shear"],
    relatedBenchmarks: [],
  },
  "Body.setDragSurfaces": {
    summary: "Attaches explicit oriented 3D flat drag panels (DragSurface3D) to a dynamic body for anisotropic aerodynamic drag.",
    units: "area in m^2, localCenter in m",
    relatedGuides: ["fluids"],
    relatedScenarios: ["air-grid-wind-shear"],
    relatedBenchmarks: [],
  },
  "Body.setLiftingSurfaces": {
    summary: "Attaches 3D aerodynamic wings/fins (LiftingSurface3D) with angle-of-attack (Cl, Cd) polars for realistic flight and gliding.",
    units: "area in m^2, alpha in rad",
    relatedGuides: ["fluids"],
    relatedScenarios: ["glider"],
    relatedBenchmarks: [],
  },
  "Body.setMassProperties": {
    summary: "Updates mass, center offset and inertia atomically while preserving the rigid velocity field.",
    relatedGuides: ["bodies"],
    relatedScenarios: [],
    relatedBenchmarks: [],
  },
  "Body.setEnabled": {
    summary: "Suspend a body or return it to integration, contacts, queries and connected joints.",
    relatedGuides: ["bodies"],
    relatedScenarios: [],
    relatedBenchmarks: [],
  },
  "World.setBodiesEnabled": {
    summary: "Validate and toggle a group of bodies together between steps.",
    relatedGuides: ["bodies"],
    relatedScenarios: [],
    relatedBenchmarks: [],
  },
  "Body.applyForceAtPoint": {
    summary: "Queue a world-space force at a world point with optional fixture and source attribution.",
    relatedGuides: ["forces"],
    relatedScenarios: [],
    relatedBenchmarks: [],
  },
  "World.setLoadReportingEnabled": {
    summary: "Enable reporting before applying loads to preserve individual source IDs.",
    relatedGuides: ["forces"],
    relatedScenarios: [],
    relatedBenchmarks: [],
  },
  "World.getLoads": {
    summary: "Read reusable impulse samples from the latest step. Copy values before mutation.",
    relatedGuides: ["forces"],
    relatedScenarios: [],
    relatedBenchmarks: [],
  },
  "Body.setSurfaceDeflection": {
    summary: "Move an identified aerodynamic surface by its signed deflection in radians.",
    relatedGuides: ["fluids"],
    relatedScenarios: [],
    relatedBenchmarks: [],
  },
  "Body.setSurfaceDeflections": {
    summary: "Update multiple deflections without resubmitting coefficient tables.",
    relatedGuides: ["fluids"],
    relatedScenarios: [],
    relatedBenchmarks: [],
  },
  "World.getSurfaceLoads": {
    summary: "Read per-panel lift, drag, flow and estimated hinge moments from the latest step.",
    relatedGuides: ["fluids"],
    relatedScenarios: [],
    relatedBenchmarks: [],
  },
  "Body.applyImpulse": {
    summary: "Queues an instantaneous linear impulse (ix, iy, iz) in N*s, with optional world-space offset (px, py, pz) generating torque.",
    units: "N*s, optional world offset in m",
    relatedGuides: ["forces", "bodies"],
    relatedScenarios: ["zero-gravity", "interactive-sandbox"],
    relatedBenchmarks: [],
  },
  "Body.applyForce": {
    summary: "Queues a continuous world-space force (fx, fy, fz) in Newtons integrated over the next step.",
    units: "Newtons (N)",
    relatedGuides: ["forces", "bodies"],
    relatedScenarios: ["zero-gravity"],
    relatedBenchmarks: [],
  },
  "Body.applyTorque": {
    summary: "Queues a continuous world-space torque (tx, ty, tz) in N*m integrated over the next step.",
    units: "Newton-meters (N*m)",
    relatedGuides: ["forces"],
    relatedScenarios: ["spinning-oblique-bounce"],
    relatedBenchmarks: [],
  },
  "Body.applyAngularImpulse": {
    summary: "Queues an instantaneous world-space angular impulse (ax, ay, az) in N*m*s.",
    units: "N*m*s",
    relatedGuides: ["forces"],
    relatedScenarios: ["spinning-oblique-bounce"],
    relatedBenchmarks: [],
  },
  "Body.setOrientation": {
    summary: "Sets a body's unit quaternion (qx, qy, qz, qw), normalizing it and refreshing the 3x3 world inverse inertia tensor.",
    defaults: "identity (0, 0, 0, 1)",
    relatedGuides: ["quaternions", "bodies"],
    relatedScenarios: ["rotated-fixture-inertia", "spinning-oblique-bounce"],
    relatedBenchmarks: ["spinning-box-impact"],
  },
  "Body.localToWorld": {
    summary: "Transforms a body-local 3D point into world coordinates using the current live SoA pose.",
    units: "meters",
    relatedGuides: ["quaternions"],
    relatedScenarios: ["cargo-harbour", "joints-showcase"],
    relatedBenchmarks: [],
  },
  "Body.worldToLocal": {
    summary: "Transforms a world-space 3D point into body-local coordinates.",
    units: "meters",
    relatedGuides: ["quaternions", "joints"],
    relatedScenarios: ["cargo-harbour"],
    relatedBenchmarks: [],
  },
  "Body.recomputeMassProperties": {
    summary: "Recomputes total mass and principal inertia tensor from all non-sensor fixtures via the 3D parallel-axis theorem.",
    relatedGuides: ["fixtures", "bodies"],
    relatedScenarios: ["rotated-fixture-inertia", "floating-hull"],
    relatedBenchmarks: [],
  },
  "Body.wakeUp": {
    summary: "Wakes a sleeping dynamic body and resets its sleep timer so it participates in the next step.",
    relatedGuides: ["bodies", "events"],
    relatedScenarios: ["disappearing-floor", "multi-island-sleep-stress"],
    relatedBenchmarks: [],
  },
  "Body.forceSleep": {
    summary: "Puts a dynamic body into sleeping state immediately until woken by contact, joint, or impulse.",
    relatedGuides: ["bodies", "performance"],
    relatedScenarios: ["multi-island-sleep-stress"],
    relatedBenchmarks: [],
  },
};

function getEnrichment(id, group, fallbackParentId) {
  const direct = SYMBOL_ENRICHMENT[id] || {};
  const parent = fallbackParentId ? SYMBOL_ENRICHMENT[fallbackParentId] || {} : {};
  const gDef = GROUP_DEFAULTS[group] || GROUP_DEFAULTS["Engine & World"];
  return {
    summary: direct.summary || "",
    defaults: direct.defaults || undefined,
    units: direct.units || undefined,
    relatedGuides:
      direct.relatedGuides && direct.relatedGuides.length > 0
        ? direct.relatedGuides
        : parent.relatedGuides && parent.relatedGuides.length > 0
          ? parent.relatedGuides
          : gDef.relatedGuides,
    relatedScenarios:
      direct.relatedScenarios && direct.relatedScenarios.length > 0
        ? direct.relatedScenarios
        : parent.relatedScenarios && parent.relatedScenarios.length > 0
          ? parent.relatedScenarios
          : gDef.relatedScenarios,
    relatedBenchmarks:
      direct.relatedBenchmarks !== undefined
        ? direct.relatedBenchmarks
        : parent.relatedBenchmarks !== undefined
          ? parent.relatedBenchmarks
          : gDef.relatedBenchmarks,
  };
}

module.exports = {
  API_GROUPS,
  classifySymbolGroup,
  getEnrichment,
};
