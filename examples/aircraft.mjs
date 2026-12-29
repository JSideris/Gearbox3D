// Shared by the browser demo and the real-WASM regression suite.
// The engine supplies moments. The application owns strengths and topology.
export const TAIL = 2,
  MOUNT = 10,
  SURFACE = 42,
  DT = 1 / 60;

export function createAircraft(engine) {
  const world = engine.createWorld();
  world.setTimeStep(DT);
  world.setVelocitySubSteps(2);
  world.setGravity(0, 0, 0);
  world.setAir({ density: 1, velocity: { x: 0, y: 0, z: 0 } });
  world.setLoadReportingEnabled(true);
  // Suppress self-collision between adjacent boxes, even after release.
  const common = {
    shape: engine.shapes.BOX,
    vx: 20,
    maskBits: 0,
    canSleep: false,
  };
  const fuselage = world.createBody({
    ...common,
    id: 1,
    width: 4,
    height: 0.8,
    depth: 1,
    mass: 80,
  });
  const tail = world.createBody({
    ...common,
    id: TAIL,
    x: -3,
    width: 2,
    height: 0.2,
    depth: 1,
    mass: 4,
  });
  world.createFixedJoint(fuselage, tail, {
    id: MOUNT,
    worldAnchor: { x: -2, y: 0, z: 0 },
  });
  tail.setLiftingSurfaces([
    {
      id: SURFACE,
      area: 1,
      localCenter: { x: -0.4, y: 0, z: 0 },
      localChordAxis: { x: 1, y: 0, z: 0 },
      localNormalAxis: { x: 0, y: 1, z: 0 },
      hingeOrigin: { x: 0, y: 0, z: 0 },
      hingeAxis: { x: 0, y: 0, z: 1 },
      polar: [-0.3, 0, 0.3].map((alpha) => ({
        alpha,
        cl: 5 * alpha,
        cd: 0.02,
      })),
    },
  ]);
  return world;
}

// Queue IDs during observation, then commit all releases between steps.
// The two bodies already carry their velocities. Fracture adds no impulse.
export function releaseMounts(world, ids) {
  const removed = [];
  for (const id of [...new Set(ids)].sort((a, b) => a - b)) {
    if (!world.getJointById(id)) continue;
    world.removeJoint(id);
    removed.push(id);
  }
  return removed;
}

export function flyTick(world, angle, strength) {
  const mount = world.getJointById(MOUNT);
  const tail = world.getBodyById(TAIL);
  if (mount) tail.setSurfaceDeflection(SURFACE, angle);
  world.step();

  // Integrate on just the tail side. Surface readback is an alternate view,
  // not a second load. Copy scalars before removing the mount.
  let lift = 0,
    bending = 0;
  for (const sample of world.getLoads()) {
    if (sample.bodyId !== TAIL) continue;
    if (sample.kind === "lift" && sample.surfaceId === SURFACE)
      lift += sample.linearImpulse.y / DT;
    if (sample.kind === "joint" && sample.jointId === MOUNT)
      bending += sample.angularImpulse.z / DT;
  }
  const surface = world.getSurfaceLoads().at(-1);
  const arrow = surface && {
    x: surface.point.x,
    y: surface.point.y,
    fx: surface.liftForce.x,
    fy: surface.liftForce.y,
  };
  return {
    arrow,
    lift,
    bending,
    removed:
      mount && Math.abs(bending) > strength
        ? releaseMounts(world, [MOUNT])
        : [],
  };
}
