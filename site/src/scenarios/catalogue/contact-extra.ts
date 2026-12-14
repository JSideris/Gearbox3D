import { BODY_TYPES, SHAPES } from "../../../../typescript/src/constants.js";
import { checkAllBodiesFinite, quatFromAxisAngle } from "../metrics.js";
import type { ScenarioDefinition } from "../types.js";

const SOURCE = "site/src/scenarios/catalogue/contact-extra.ts";

export const boxPyramidCollapseScenario: ScenarioDefinition = {
  id: "box-pyramid-collapse",
  revision: 1,
  title: "5-Row Box Pyramid & Wrecking Ball Impact",
  summary:
    "15-box triangular pyramid resting stably under persistent 4-point manifolds, optionally breached by a heavy impact sphere.",
  category: "contact",
  tags: ["contact", "pyramid", "stacking", "manifolds"],
  learningObjective:
    "Verify resting pyramid stability under multi-point box contacts and momentum transfer on impact.",
  requiredCapabilities: ["rigid-body-3d"],
  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    { key: "fireImpactor", label: "Fire impactor ball", type: "boolean", default: false },
  ],
  presets: [
    { id: "reference", label: "Reference (Static Pyramid)", seed: 1, dt: 1 / 60, targetSteps: 180, params: { fireImpactor: false }, isReference: true },
    { id: "collapse", label: "Wrecking Ball Breach", seed: 1, dt: 1 / 60, targetSteps: 200, params: { fireImpactor: true }, isReference: false },
  ],
  camera: { id: "front", label: "Front 3/4", projection: "perspective", position: [4, 4.5, 11], target: [0, 2.2, 0], fov: 44 },
  sourceFiles: [SOURCE],
  docLinks: [{ label: "Persistent Contact Manifolds", href: "research/?article=persistent-contact-manifolds" }],
  relatedTests: ["cpp/tests/solver_tests.cpp"],
  setup(ctx) {
    const { world, params } = ctx;
    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);
    world.setVelocityIterations(12);
    world.setPositionIterations(4);

    world.createBody({ id: 1, type: BODY_TYPES.FIXED_OBJECT, shape: SHAPES.PLANE, nx: 0, ny: 1, nz: 0, sFriction: 0.8, kFriction: 0.75 });
    ctx.registerVisual({ bodyId: 1, shape: "plane", colorHex: 0x334155 });

    let id = 10;
    let apexId = 10;
    for (let row = 0; row < 5; row++) {
      const n = 5 - row;
      for (let i = 0; i < n; i++) {
        const cur = id++;
        apexId = cur;
        const x = (i - (n - 1) * 0.5) * 1.04;
        const y = 0.5 + row * 1.0;
        world.createBody({
          id: cur,
          type: BODY_TYPES.DYNAMIC_OBJECT,
          shape: SHAPES.BOX,
          x,
          y,
          z: 0,
          width: 1.0,
          height: 1.0,
          depth: 1.0,
          mass: 1.0,
          sFriction: 0.8,
          kFriction: 0.75,
          restitution: 0.0,
          canSleep: false,
        });
        ctx.registerVisual({ bodyId: cur, shape: "box", size: [1, 1, 1], colorHex: row === 4 ? 0xf59e0b : 0x38bdf8 });
      }
    }

    const fire = Boolean(params.fireImpactor ?? false);
    if (fire) {
      world.createBody({
        id: 200,
        type: BODY_TYPES.DYNAMIC_OBJECT,
        shape: SHAPES.SPHERE,
        x: 0,
        y: 2.0,
        z: 7.0,
        vz: -14.0,
        radius: 0.7,
        mass: 8.0,
        canSleep: false,
      });
      ctx.registerVisual({ bodyId: 200, shape: "sphere", radius: 0.7, colorHex: 0xf43f5e });
    }
    ctx.setMeta("apexId", apexId);
    ctx.setMeta("fire", fire);
  },
  measure(ctx) {
    const apex = ctx.world.getBodyById(ctx.getMeta<number>("apexId") ?? 24);
    return { apexY: apex?.y ?? 0 };
  },
  checkInvariants(ctx, step, m) {
    const invs = [checkAllBodiesFinite(ctx.world, step)];
    if (step >= 120 && !(ctx.getMeta<boolean>("fire") ?? false)) {
      invs.push({
        id: "pyramid-standing",
        label: "Static pyramid apex remains upright (y > 4.2 m)",
        passed: (m.apexY ?? 0) > 4.2,
        step,
        observed: m.apexY ?? 0,
        expected: "> 4.2 m",
        unit: "m",
      });
    }
    return invs;
  },
};

export const masonryArchBridgeScenario: ScenarioDefinition = {
  id: "masonry-arch-bridge",
  revision: 1,
  title: "Dry-Stone Masonry Arch & Keystone Compression",
  summary:
    "Self-supporting dry-stone voussoir arch held in compression solely by Coulomb friction and angled contact normals between abutments.",
  category: "contact",
  tags: ["contact", "arch", "masonry", "friction", "compression"],
  learningObjective:
    "Observe compression-only structural stability emerging purely from rigid contact constraints and friction.",
  requiredCapabilities: ["rigid-body-3d"],
  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    { key: "friction", label: "Stone friction μ", type: "number", default: 0.85, min: 0.05, max: 1.2, step: 0.05 },
  ],
  presets: [
    { id: "reference", label: "Reference (Dry Stone μ = 0.85)", seed: 1, dt: 1 / 60, targetSteps: 180, params: { friction: 0.85 }, isReference: true },
    { id: "icy-stone", label: "Slippery Stone (μ = 0.08)", seed: 1, dt: 1 / 60, targetSteps: 180, params: { friction: 0.08 }, isReference: false },
  ],
  camera: { id: "front", label: "Front", projection: "perspective", position: [0, 3.8, 10.5], target: [0, 2.2, 0], fov: 44 },
  sourceFiles: [SOURCE],
  docLinks: [{ label: "Persistent Contact Manifolds", href: "research/?article=persistent-contact-manifolds" }],
  relatedTests: ["cpp/tests/solver_tests.cpp"],
  setup(ctx) {
    const { world, params } = ctx;
    const mu = Number(params.friction ?? 0.85);
    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);
    world.setVelocityIterations(24);
    world.setPositionIterations(8);
    world.setVelocitySubSteps(2);

    world.createBody({ id: 1, type: BODY_TYPES.FIXED_OBJECT, shape: SHAPES.PLANE, nx: 0, ny: 1, nz: 0, sFriction: mu, kFriction: mu });
    ctx.registerVisual({ bodyId: 1, shape: "plane", colorHex: 0x334155 });

    // Segmental dry-stone keystone arch: 3 deep tapered voussoirs spanning -36°..+36° between ±48° abutments
    const R = 3.2;
    const dTheta = (24 * Math.PI) / 180;
    const rIn = R - 0.55;
    const rOut = R + 0.55;
    const halfD = 0.9;
    const halfA = dTheta * 0.5;
    const sA = Math.sin(halfA);
    const cA = Math.cos(halfA);
    const xIn = rIn * sA;
    const yIn = rIn * cA - R;
    const xOut = rOut * sA;
    const yOut = rOut * cA - R;
    const voussoirHandle = world.createConvexHullShape([
      -xIn, yIn, -halfD, xIn, yIn, -halfD, xOut, yOut, -halfD, -xOut, yOut, -halfD,
      -xIn, yIn, halfD, xIn, yIn, halfD, xOut, yOut, halfD, -xOut, yOut, halfD,
    ]);

    const yCenter = 0.0;
    // Fixed springer abutments at ±2 * dTheta (±48°)
    for (const [id, sign] of [[2, -1], [3, 1]] as const) {
      const ang = sign * 2 * dTheta;
      const x = R * Math.sin(ang);
      const y = yCenter + R * Math.cos(ang);
      const q = quatFromAxisAngle(0, 0, 1, -ang);
      world.createBody({
        id,
        type: BODY_TYPES.FIXED_OBJECT,
        shape: SHAPES.CONVEX_HULL,
        shapeHandle: voussoirHandle,
        x,
        y,
        z: 0,
        qx: q[0],
        qy: q[1],
        qz: q[2],
        qw: q[3],
        sFriction: mu,
        kFriction: mu,
      });
      ctx.registerVisual({ bodyId: id, shape: "hull", colorHex: 0x475569 });
    }

    // 3 dynamic tapered voussoir blocks (-24° haunch, 0° keystone, +24° haunch)
    for (let i = 0; i < 3; i++) {
      const id = 12 + i;
      const rad = (i - 1) * dTheta;
      const x = R * Math.sin(rad);
      const y = yCenter + R * Math.cos(rad);
      const q = quatFromAxisAngle(0, 0, 1, -rad);
      world.createBody({
        id,
        type: BODY_TYPES.DYNAMIC_OBJECT,
        shape: SHAPES.CONVEX_HULL,
        shapeHandle: voussoirHandle,
        x,
        y,
        z: 0,
        qx: q[0],
        qy: q[1],
        qz: q[2],
        qw: q[3],
        mass: 2.0,
        sFriction: mu,
        kFriction: mu,
        restitution: 0.0,
        canSleep: false,
      });
      ctx.registerVisual({ bodyId: id, shape: "hull", colorHex: i === 1 ? 0xf59e0b : 0x38bdf8 });
    }
    ctx.setMeta("mu", mu);
  },
  measure(ctx) {
    const keystone = ctx.world.getBodyById(13);
    return { keystoneY: keystone?.y ?? 0 };
  },
  checkInvariants(ctx, step, m) {
    const invs = [checkAllBodiesFinite(ctx.world, step)];
    if (step >= 120 && (ctx.getMeta<number>("mu") ?? 0.85) >= 0.7) {
      invs.push({
        id: "arch-stands",
        label: "Keystone remains elevated above y = 2.6 m",
        passed: (m.keystoneY ?? 0) > 2.6,
        step,
        observed: m.keystoneY ?? 0,
        expected: "> 2.6 m",
        unit: "m",
      });
    }
    return invs;
  },
};

export const tableAndChairsOffsetComScenario: ScenarioDefinition = {
  id: "table-and-chairs-offset-com",
  revision: 1,
  title: "Offset-COM Table & Stacked Crates",
  summary:
    "Four-legged compound table supporting off-center crates, testing multi-contact load distribution and tipping stability.",
  category: "contact",
  tags: ["contact", "compound", "offset-com", "table"],
  learningObjective:
    "Verify compound multi-leg support polygon stability and overturning moment when crates are placed off-center.",
  requiredCapabilities: ["rigid-body-3d"],
  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    { key: "crateOffsetX", label: "Crate X offset", type: "number", unit: "m", default: 0.0, min: -1.4, max: 1.4, step: 0.2 },
  ],
  presets: [
    { id: "reference", label: "Reference (Centered Load)", seed: 1, dt: 1 / 60, targetSteps: 180, params: { crateOffsetX: 0.0 }, isReference: true },
    { id: "edge-load", label: "Edge Overhang Load (+1.2 m)", seed: 1, dt: 1 / 60, targetSteps: 180, params: { crateOffsetX: 1.2 }, isReference: false },
  ],
  camera: { id: "quarter", label: "3/4 View", projection: "perspective", position: [5.5, 4.5, 7.5], target: [0, 1.5, 0], fov: 44 },
  sourceFiles: [SOURCE],
  docLinks: [{ label: "Fixtures & Compound Bodies", href: "docs/?doc=fixtures" }],
  relatedTests: ["cpp/tests/phase_b_fidelity_tests.cpp"],
  setup(ctx) {
    const { world, params } = ctx;
    const offX = Number(params.crateOffsetX ?? 0);
    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);
    world.setVelocityIterations(12);
    world.setPositionIterations(4);

    world.createBody({ id: 1, type: BODY_TYPES.FIXED_OBJECT, shape: SHAPES.PLANE, nx: 0, ny: 1, nz: 0, sFriction: 0.75, kFriction: 0.7 });
    ctx.registerVisual({ bodyId: 1, shape: "plane", colorHex: 0x334155 });

    // Compound table (top + 4 legs)
    world.createBody({
      id: 10,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      x: 0,
      y: 1.35,
      z: 0,
      canSleep: false,
      fixtures: [
        { shape: SHAPES.BOX, localX: 0, localY: 0, localZ: 0, width: 3.2, height: 0.24, depth: 2.0, density: 400, sFriction: 0.75, kFriction: 0.7 },
        { shape: SHAPES.BOX, localX: -1.35, localY: -0.72, localZ: -0.75, width: 0.22, height: 1.22, depth: 0.22, density: 500, sFriction: 0.75, kFriction: 0.7 },
        { shape: SHAPES.BOX, localX: 1.35, localY: -0.72, localZ: -0.75, width: 0.22, height: 1.22, depth: 0.22, density: 500, sFriction: 0.75, kFriction: 0.7 },
        { shape: SHAPES.BOX, localX: -1.35, localY: -0.72, localZ: 0.75, width: 0.22, height: 1.22, depth: 0.22, density: 500, sFriction: 0.75, kFriction: 0.7 },
        { shape: SHAPES.BOX, localX: 1.35, localY: -0.72, localZ: 0.75, width: 0.22, height: 1.22, depth: 0.22, density: 500, sFriction: 0.75, kFriction: 0.7 },
      ],
    });
    ctx.registerVisual({ bodyId: 10, shape: "compound", colorHex: 0x94a3b8 });

    world.createBody({
      id: 11,
      type: BODY_TYPES.DYNAMIC_OBJECT,
      shape: SHAPES.BOX,
      x: offX,
      y: 1.9,
      z: 0,
      width: 0.85,
      height: 0.85,
      depth: 0.85,
      mass: 6.0,
      sFriction: 0.75,
      kFriction: 0.7,
      canSleep: false,
    });
    ctx.registerVisual({ bodyId: 11, shape: "box", size: [0.85, 0.85, 0.85], colorHex: 0xf59e0b });
  },
  measure(ctx) {
    const table = ctx.world.getBodyById(10);
    const crate = ctx.world.getBodyById(11);
    return { tableY: table?.y ?? 0, crateY: crate?.y ?? 0 };
  },
  checkInvariants(ctx, step, m) {
    return [
      checkAllBodiesFinite(ctx.world, step),
      {
        id: "crate-on-table",
        label: "Crate remains supported on table (y > 1.5 m)",
        passed: (m.crateY ?? 0) > 1.5,
        step,
        observed: m.crateY ?? 0,
        expected: "> 1.5 m",
        unit: "m",
      },
    ];
  },
};

export const anisotropicFrictionSkidScenario: ScenarioDefinition = {
  id: "anisotropic-friction-skid",
  revision: 1,
  title: "Static vs. Kinetic Friction Skid Comparison",
  summary:
    "Parallel sliding sleds launched at identical initial velocity across surfaces with distinct kinetic friction coefficients verifying Coulomb stopping distance v₀²/(2μg).",
  category: "contact",
  tags: ["contact", "friction", "coulomb", "stopping-distance"],
  learningObjective:
    "Compare simulated dry-friction stopping distance against analytical d = v₀²/(2μg).",
  requiredCapabilities: ["rigid-body-3d"],
  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    { key: "launchSpeed", label: "Initial slide speed", type: "number", unit: "m/s", default: 6.0, min: 2, max: 12, step: 1 },
  ],
  presets: [
    { id: "reference", label: "Reference (v₀ = 6 m/s)", seed: 1, dt: 1 / 60, targetSteps: 180, params: { launchSpeed: 6.0 }, isReference: true },
    { id: "high-speed", label: "Fast Skid (v₀ = 10 m/s)", seed: 1, dt: 1 / 60, targetSteps: 220, params: { launchSpeed: 10.0 }, isReference: false },
  ],
  camera: { id: "overview", label: "Overview", projection: "perspective", position: [4, 6, 12], target: [2, 0.5, 0], fov: 44 },
  sourceFiles: [SOURCE],
  docLinks: [{ label: "Collisions & Friction", href: "docs/?doc=collisions" }],
  relatedTests: ["cpp/tests/solver_tests.cpp"],
  setup(ctx) {
    const { world, params } = ctx;
    const v0 = Number(params.launchSpeed ?? 6.0);
    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);

    // Three parallel lanes with μ = 0.25, 0.50, 0.80
    const mus = [0.25, 0.5, 0.8];
    const colors = [0x38bdf8, 0xf59e0b, 0x34d399];
    for (let i = 0; i < mus.length; i++) {
      const z = (i - 1) * 2.5;
      const mu = mus[i];
      world.createBody({
        id: 1 + i,
        type: BODY_TYPES.FIXED_OBJECT,
        shape: SHAPES.BOX,
        x: 4,
        y: -0.25,
        z,
        width: 26,
        height: 0.5,
        depth: 1.8,
        sFriction: mu,
        kFriction: mu,
      });
      ctx.registerVisual({ bodyId: 1 + i, shape: "box", size: [26, 0.5, 1.8], colorHex: 0x334155 });

      world.createBody({
        id: 10 + i,
        type: BODY_TYPES.DYNAMIC_OBJECT,
        shape: SHAPES.BOX,
        x: -6.0,
        y: 0.5,
        z,
        vx: v0,
        width: 1.0,
        height: 1.0,
        depth: 1.0,
        mass: 2.0,
        sFriction: mu,
        kFriction: mu,
        restitution: 0,
        canSleep: false,
      });
      ctx.registerVisual({ bodyId: 10 + i, shape: "box", size: [1, 1, 1], colorHex: colors[i] });
    }
  },
  measure(ctx) {
    const b0 = ctx.world.getBodyById(10);
    const b1 = ctx.world.getBodyById(11);
    const b2 = ctx.world.getBodyById(12);
    return {
      lowMuTravelM: b0 ? b0.x + 6 : 0,
      midMuTravelM: b1 ? b1.x + 6 : 0,
      highMuTravelM: b2 ? b2.x + 6 : 0,
    };
  },
  checkInvariants(ctx, step, m) {
    const invs = [checkAllBodiesFinite(ctx.world, step)];
    if (step >= 120) {
      invs.push({
        id: "friction-ordering",
        label: "Lower friction sled slides further than higher friction sleds",
        passed:
          (m.lowMuTravelM ?? 0) > (m.midMuTravelM ?? 0) &&
          (m.midMuTravelM ?? 0) > (m.highMuTravelM ?? 0),
        step,
        observed: m.lowMuTravelM ?? 0,
        expected: "low > mid > high",
        unit: "m",
      });
    }
    return invs;
  },
};

export const restitutionMaterialMixingScenario: ScenarioDefinition = {
  id: "restitution-material-mixing",
  revision: 1,
  title: "Restitution Material Mixing Ladder",
  summary:
    "Five spheres with restitution e = 0.0, 0.25, 0.5, 0.75, 0.95 dropped from 5 m onto a rigid floor demonstrating max(e1, e2) bounce scaling.",
  category: "contact",
  tags: ["contact", "restitution", "bounce", "materials"],
  learningObjective:
    "Verify monotonic bounce apex scaling across restitution coefficients from 0.0 to 0.95.",
  requiredCapabilities: ["rigid-body-3d", "krb"],
  defaultDt: 1 / 60,
  defaultSeed: 1,
  referencePresetId: "reference",
  parameters: [
    { key: "hasKrb", label: "Enable 3D KRB", type: "boolean", default: true },
  ],
  presets: [
    { id: "reference", label: "Reference (KRB ON)", seed: 1, dt: 1 / 60, targetSteps: 180, params: { hasKrb: true }, isReference: true },
    { id: "krb-off", label: "KRB OFF Comparison", seed: 1, dt: 1 / 60, targetSteps: 180, params: { hasKrb: false }, isReference: false },
  ],
  camera: { id: "front", label: "Front", projection: "perspective", position: [0, 3.8, 12], target: [0, 2.5, 0], fov: 44 },
  sourceFiles: [SOURCE],
  docLinks: [{ label: "KRB Energy Conservation", href: "research/?article=krb-energy-conservation" }],
  relatedTests: ["cpp/tests/krb_tests.cpp"],
  setup(ctx) {
    const { world, params } = ctx;
    world.setTimeStep(ctx.dt);
    world.setGravity(0, -9.81, 0);
    world.setHasKrb(Boolean(params.hasKrb ?? true));

    world.createBody({ id: 1, type: BODY_TYPES.FIXED_OBJECT, shape: SHAPES.PLANE, nx: 0, ny: 1, nz: 0, restitution: 0, sFriction: 0.2, kFriction: 0.2 });
    ctx.registerVisual({ bodyId: 1, shape: "plane", colorHex: 0x334155 });

    const es = [0.0, 0.25, 0.5, 0.75, 0.95];
    const colors = [0x64748b, 0x818cf8, 0x38bdf8, 0x34d399, 0xf59e0b];
    for (let i = 0; i < es.length; i++) {
      const id = 10 + i;
      world.createBody({
        id,
        type: BODY_TYPES.DYNAMIC_OBJECT,
        shape: SHAPES.SPHERE,
        x: (i - 2) * 1.6,
        y: 5.0,
        z: 0,
        radius: 0.45,
        mass: 1.0,
        restitution: es[i],
        sFriction: 0,
        kFriction: 0,
        canSleep: false,
      });
      ctx.registerVisual({ bodyId: id, shape: "sphere", radius: 0.45, colorHex: colors[i] });
    }
    ctx.setMeta("postBounceMaxY", [0, 0, 0, 0, 0]);
    ctx.setMeta("bounced", [false, false, false, false, false]);
  },
  measure(ctx) {
    const maxY = ctx.getMeta<number[]>("postBounceMaxY") ?? [0, 0, 0, 0, 0];
    const bounced = ctx.getMeta<boolean[]>("bounced") ?? [false, false, false, false, false];
    for (let i = 0; i < 5; i++) {
      const b = ctx.world.getBodyById(10 + i);
      if (!b) continue;
      if (b.y < 0.7) bounced[i] = true;
      if (bounced[i] && b.y > maxY[i]) maxY[i] = b.y;
    }
    return {
      apexE0: maxY[0],
      apexE50: maxY[2],
      apexE95: maxY[4],
    };
  },
  checkInvariants(ctx, step, m) {
    const invs = [checkAllBodiesFinite(ctx.world, step)];
    if (step >= 140) {
      invs.push({
        id: "monotonic-bounce",
        label: "Higher restitution yields strictly higher bounce apex",
        passed: (m.apexE95 ?? 0) > (m.apexE50 ?? 0) && (m.apexE50 ?? 0) > (m.apexE0 ?? 0),
        step,
        observed: m.apexE95 ?? 0,
        expected: "e95 > e50 > e0",
        unit: "m",
      });
    }
    return invs;
  },
};

export const CONTACT_EXTRA_SCENARIOS: ScenarioDefinition[] = [
  boxPyramidCollapseScenario,
  masonryArchBridgeScenario,
  tableAndChairsOffsetComScenario,
  anisotropicFrictionSkidScenario,
  restitutionMaterialMixingScenario,
];
