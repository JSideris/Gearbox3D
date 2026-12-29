import assert from "node:assert/strict";
import { getScenario, ScenarioRunner } from "../../dist/site-node/headless.mjs";

export function testEarthquakeTable(engine) {
  const scene = getScenario("earthquake-table");
  const runner = new ScenarioRunner(engine, scene, {
    presetId: "resonant-quake",
  });
  try {
    const initial = runner.init().measurements;
    const { targetSteps, params, preset } = runner.getConfig();
    const run = runner.stepMany(targetSteps, { collectHistory: true });
    const firstDrop = (key) =>
      run.history.find((frame) => initial[key] - frame.measurements[key] >= 0.8)
        ?.step ?? 0;
    const rigid = firstDrop("rigidTopY");
    const isolated = firstDrop("isolatedTopY");
    console.log("Strong quake first 0.8 m roof losses", { rigid, isolated });
    assert.ok(rigid > 0 && (!isolated || rigid < isolated));
    assert.ok(
      run.allInvariantsPassed,
      JSON.stringify(run.firstFailure?.failedChecks),
    );
    assert.equal(run.finalMeasurements.rigidRoofDropStep, rigid);
    assert.equal(run.finalMeasurements.isolatedRoofDropStep, isolated);

    const world = runner.getWorld();
    const orderCheck = (rigidRoofDropStep, isolatedRoofDropStep) =>
      scene
        .checkInvariants({ world, params, preset }, targetSteps, {
          ...run.finalMeasurements,
          rigidRoofDropStep,
          isolatedRoofDropStep,
        })
        .find((check) => check.id === "rigid-tower-drops-first").passed;
    assert.equal(orderCheck(74, 265), true);
    assert.equal(orderCheck(74, 0), true);
    assert.equal(orderCheck(targetSteps + 1, 0), false);
    assert.equal(orderCheck(0, 0), false);
    assert.equal(orderCheck(0, 74), false);
    assert.equal(orderCheck(74, 74), false);
    assert.equal(orderCheck(120, 74), false);

    // Drop a probe outside the moving platform to verify physical support.
    const probe = world.createBody({
      id: 999,
      shape: engine.shapes.SPHERE,
      radius: 0.5,
      density: 1,
      x: 12,
      y: 2,
      z: 8,
      restitution: 0,
    });
    runner.stepMany(120);
    assert.ok(Math.abs(probe.y) < 0.05, "probe should rest on the catch floor");

    // An out-of-bounds body must still trigger the global monitor.
    world.getBodyById(104).x = 300;
    assert.ok(
      runner
        .stepOnce()
        .invariants.some((i) => i.id === "monitor-escape" && !i.passed),
    );
  } finally {
    runner.dispose();
  }

  for (const presetId of ["reference", "calm-baseline"]) {
    const r = new ScenarioRunner(engine, scene, { presetId });
    try {
      r.init();
      const { params, targetSteps, preset } = r.getConfig();
      const run = r.stepMany(targetSteps);
      assert.ok(run.allInvariantsPassed);
      const checks = scene.checkInvariants(
        { world: r.getWorld(), params, preset },
        targetSteps,
        {
          ...run.finalMeasurements,
          isolatedTopY: 4.2,
        },
      );
      assert.ok(
        checks.some((i) => i.id === "isolated-tower-standing" && !i.passed),
      );
    } finally {
      r.dispose();
    }
  }
}
