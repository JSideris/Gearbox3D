# Gearbox3D website roadmap

**Status** — Proposed December 13, 2026. This plan covers the project website. The [engine roadmap](roadmap.md) is separate.

The site should be the first place we go after changing the physics engine. Two workflows have priority.

1. **Find and reproduce a regression.** Open a scene, disturb it, stop at the first suspicious step, inspect the physics, and share a replay that another developer can run.
2. **Compare engines fairly.** Pick a workload, watch how each engine behaves, then measure how much CPU time each needs to achieve a given physical accuracy.

A visitor learning the engine should be able to go from either workflow to the relevant documentation, inspect the code that ran, and use it in a game.

## Starting point

The December 2026 local Gearbox2D reference has 58 examples across seven categories, 14 benchmark scenarios, and 31 documentation navigation entries. Borrow its categorized browser, source panels, engine adapters, live charts, build comparisons, and Markdown navigation. Extend them with replay, numerical inspection, and comparisons at matched accuracy.

Gearbox3D's local homepage has three live demos. The separate [showcase](../examples/showcase.html) adds six scenes covering stacking, KRB, joints, terrain, buoyancy, and flight. Bring them into the site. The [native starter benchmark](../cpp/benchmarks/benchmark-runner.cpp) steps 2,000 separated spheres in free fall for 300 steps. Retain that baseline and add contact, constraint, and query workloads before drawing conclusions about game performance.

The homepage and Pages workflow were untracked at the time of review. Preserve and version that work before extending it. Verify the rendered site on desktop and mobile as part of the first milestone. The initial audit covered source only.

## Delivery sequence

Each milestone ends with a working capability. Keep the documentation and automated checks for each feature in the same change. The first release combines A–G with a basic homepage and Pages deployment. H–J deepen the comparisons and expand the catalogue.

| Phase | Deliverable | Exit check |
| --- | --- | --- |
| A | Shared runner, navigation, renderer, telemetry | Run the same seeded stack in a browser and without rendering. Compare the same physical measurements at the same step. |
| B | Examples browser and first eight scenes | Deep-link, reset, pause, single-step, inspect a body, and read the running source. Migrate any remaining showcase scenes. |
| C | Regression tools and 30 examples | Trigger a controlled failure in a test fixture, export it, and reproduce the same failed check from a fresh page. |
| D | Three engines and 12 benchmarks | Run the initial suite, inspect the settings, and download raw trials with failures and unsupported cases identified. |
| E | Build comparison and automated sweeps | Replay a scene against a baseline and candidate. Open the first failed invariant directly from a sweep report. |
| F | Searchable documentation | Find a public API, open its working example, and run its snippet in CI. |
| G | Two flagship demonstrations | Launch the marble machine and harbour from Home and inspect their physics in Examples. |
| H | Accuracy and scaling studies | Plot cost against error across solver settings and publish reproducible reference measurements. |
| I | Homepage, research, and releases | Link every numerical claim to data, methodology, and a runnable benchmark. |
| J | Broader coverage | Grow toward 80–100 distinct examples and evaluate more engines based on gaps in coverage. |

## A. Share one scenario definition

Use npm, TypeScript, Three.js, and static GitHub Pages output. Keep relative asset URLs, bundled dependencies, and the existing WASM pipeline. Retain esbuild while it meets the need. Consider Vite if multiple entry points, Markdown imports, and lazy loading justify a migration.

A versioned scenario registry supplies Examples, Benchmarks, documentation embeds, homepage previews, and headless tests. Each entry defines the following.

- Stable ID, revision, title, searchable tags, learning objective, and required capabilities.
- Parameter schema with units, defaults, valid ranges, fixed timestep, seed, and a named reference preset.
- Setup, step-indexed inputs, measurement functions, expected invariants, and teardown.
- Camera, optional overlays, source files, documentation links, and related tests.

Keep world stepping independent of rendering. Render the same state in showcase, interactive, and debug modes. Reuse the [debug renderer](../typescript/src/DebugRenderer.ts), instance repeated geometry, and dispose of worlds, GPU resources, workers, and listeners on scene changes.

Use a typed adapter for shared benchmark operations. Record how each adapter translates shapes, material rules, mass, joints, sleeping, and queries. Keep access to the full Gearbox3D API in engine-specific examples. Disable unsupported combinations with an explanation. Never silently substitute a different physical problem.

## B–C. Examples and regression investigation

### First eight scenes

Start with small cases that exercise different parts of the viewer. Preserve a named reference preset alongside freely editable controls. Show when a change invalidates a reference tolerance.

| Scene | Experiment | Inspect |
| --- | --- | --- |
| Interactive sandbox | Spawn, drag, duplicate, remove, and apply an off-centre impulse | Body IDs, mass, inertia, linear and angular response |
| Seven-box stack | Disturb the stack or vary the mass ratio | Lateral drift, top height, residual velocity |
| Spinning oblique bounce | Repeat the same impact with KRB on and off | Translational, rotational, and potential energy over time |
| Triangle seam traversal | Slide shapes across a coplanar mesh | Contact normals and unwanted vertical or lateral motion |
| Loaded spring | Vary load, damping, and frequency under contact | Spring error and penetration together |
| Disappearing floor | Remove support at a specified step | Island membership, wake latency, unrelated sleepers |
| Floating hull | Move ballast and tilt the hull | Draft, displaced volume, centre of buoyancy, righting torque |
| Glider | Vary trim and wind | Pitch, trajectory, lift, and drag |

For the [seven-box reference](../cpp/tests/phase_b_solver_krb_inertia_tests.cpp), match the native geometry, materials, gravity, and sleep settings. Run 300 steps at 1/60 s with 10 velocity and 4 position iterations. At the final step, each box must have absolute X and Z drift below 0.12 m, the top centre must be within 0.15 m of 6.5 m, and its speed must be below 0.25 m/s. Plot the full history separately from this final-step verdict.

Use the [native tests](../cpp/tests) to add concave corners, off-centre hull normals, rotated fixture inertia, multi-turn gears, tilted-cylinder submersion, batch queries, and swap-and-pop object identity. Link each regression scene to its test and document what failure looks like.

### Viewer and diagnostics

- **Layout.** Searchable categories on the left, a large orbitable viewport, a collapsible inspector, and a lower panel for source, charts, timeline, and events. Offer keyboard controls, touch-friendly drawers, fullscreen, camera presets, and follow-selection.
- **Playback.** Play, pause, advance 1/10/100 steps, slow down, fast-forward, reset, and randomize with an explicit seed. Preserve the simulation when changing camera or display mode.
- **Manipulation.** Drag with a constraint, apply impulses and torque, spawn or remove bodies, change gravity, and edit materials, filters, joints, water, and wind. Record physical actions at the step where they take effect.
- **Inspector.** Show stable body ID, fixtures, pose, velocities, mass properties, forces, sleep state, contacts, and joints. Pin quantities to charts. Resolve IDs again after removals because dense slots can move.
- **Overlays.** Start with collision geometry, body axes, joint anchors, query hits, and sleeping state. Add contact points, normals, penetration, impulses, island colours, BVH bounds, inertia axes, submerged volumes, and aerodynamic vectors as instrumentation becomes available.
- **Telemetry.** Separate physics time, render time, FPS, and memory. Plot physical measurements against simulated time. Allow sample inspection, zoom, and CSV export.

Keep additional engine diagnostics opt-in and read-only. Measure their overhead and disable them in formal timing runs. Preserve solver policy and scalar/SIMD parity. A failing scene should produce evidence for a general fix.

### Reproduce a failure

1. Monitor nonfinite state, escapes, excessive velocity, penetration, joint error, and scenario-specific energy or wake checks. Define thresholds, units, and observation windows per experiment. Account for external work and dissipation.
2. Pause on the first failed check and retain preceding samples, events, and the affected IDs. Offer visual rewind using recorded history. Resume by replaying from the initial state where reproducible. Exact restoration would also require contact caches, constraints, sleep state, and other solver internals.
3. Copy a URL for small configurations or export a versioned JSON file with scenario revision, seed, settings, build hashes, runtime capabilities, step-indexed inputs, failure step, selected object, and observed values.
4. Import the report in a fresh session or headless runner. Warn about unavailable builds and incompatible revisions. Compare physical tolerances and report when a failure does not reproduce.

## D–E. Benchmarks and build comparisons

Evaluate Rapier 3D and Jolt WASM first alongside Gearbox3D. Verify licensing, redistribution, supported features, and adapter semantics before shipping. Consider Cannon-es and Ammo.js/Bullet next, then Havok and PhysX WASM if feasible.

### First 12 benchmarks

| Performance workload | Measure | Fidelity workload | Measure |
| --- | --- | --- | --- |
| Separated free fall | Integration and world overhead | Elastic sphere bounce | Peak height and energy drift |
| Independent collision pairs | Active contact throughput | Spinning box impact | Peak energy gain and loss |
| Dense sphere pile | Step cost during impact and settling | Heavy-on-light stack | Penetration, jitter, and drift |
| Box pyramid | Persistent contact cost | Friction ramp | Error in critical sliding angle |
| Spring lattice | Constraint throughput | Damped oscillator | RMS displacement and decay error against the analytical solution |
| Batched spatial queries | Queries per second and hit correctness | Coplanar seam traversal | Spurious velocity and displacement |

Expand into mixed convex shapes, terrain, ragdolls, large versus independent islands, sleeping cities, wake cascades, body churn, raycasts, and memory scaling. Add pendulums, rolling cylinders, joint stretch, gear phase error, free rotation, high-speed misses, floating equilibrium, and drag curves. Keep Gearbox-only studies available when another engine lacks a capability.

### Measurement protocol

Provide synchronized cameras and step counts for visual inspection. For formal measurements, run engines separately with rendering disabled. Time the same boundary in every adapter and disclose whether the result includes wrapper calls, event extraction, or queries.

| Profile | Question |
| --- | --- |
| Defaults | What will a developer see with each engine's normal settings? |
| Matched workload | How do engines handle equivalent geometry, mass, materials, initial conditions, and timestep? |
| Matched accuracy | What is the lowest measured cost that satisfies the same published physical tolerance? |

- Validate the initial state and expected outcomes before timing. Disclose solver iterations, substeps, damping, material mixing, sleep, collision settings, and any differences. Equal iteration counts do not guarantee equal accuracy.
- Separate startup, warm-up, and steady-state measurements. Reset to the reference state after warm-up. Use seeded inputs, repeated trials, and rotated engine order. Record active and sleeping populations.
- Report median, p95, p99, sample count, and variability across trials. Batch short steps when timer resolution requires it and label batch averages separately from individual-step latency.
- Separate single-threaded and multithreaded results. Check isolation and worker availability at runtime. Keep single-threaded operation accessible on Pages and label the actual execution mode.
- Publish failures and unsupported cases alongside the results. Exclude invalid runs from speed rankings. Preserve raw JSON and CSV with scenario revision, settings, package versions, commit and WASM hashes, toolchain, browser, platform, reference hardware, date, and run order.

### Compare builds

Load a pinned baseline and candidate in isolated runtimes. Apply the same actions at the same steps. Provide a shared camera, split view, optional ghost overlay, difference plots, and a jump to the first failed check. Distinguish chaotic divergence from violations of a physical invariant.

Support release versus current, local experiment versus baseline, KRB on/off, thread count, timestep, and iteration sweeps. Add scalar/SIMD comparisons with suitable diagnostic builds. For KRB, use the same binary and change only the setting.

Run automated sweeps by tag, seed, and preset. Link each failure to the exact interactive reproduction. Run noisy performance comparisons on controlled hardware, with repeated baselines before setting regression thresholds.

## F–J. Documentation, showcases, and growth

**Documentation.** Build searchable, versioned navigation from Markdown and generate the API reference from TypeScript. Cover installation through npm and standalone HTML, the first world, fixed-step loops, units, quaternions, lifecycle, bodies, fixtures, shapes, collisions, events, joints, forces, fluids, queries, rendering, memory, threading, performance, troubleshooting, limitations, and migration from Gearbox2D. Start from the [overview](overview.md), [pipeline](architecture-pipeline.md), and [WASM memory guide](architecture-wasm-memory.md). Reconcile outdated roadmap claims with tested capabilities.

Each feature page should explain defaults, units, view lifetimes, common mistakes, and performance implications. Compile snippets and link directly to the running scene, source, and applicable benchmark. Add a parameter-driven playground and machine-readable documentation.

**Showcases.** Start with a recirculating marble machine exercising gears, gates, springs, and contacts, then a harbour with movable cargo, draft markers, and ballast. Follow with vehicle suspension, a wind tunnel, a crane, and an earthquake table. Each should expose a controlled experiment through the same viewer.

**Accuracy studies.** Sweep workload size and solver settings. Plot physical error against milliseconds per step and report sustainable body counts at 2, 4, and 8 ms budgets. Publish the underlying data, including settings that failed. Let visitors rerun the same experiment locally.

**Home and research.** Keep Examples, Benchmarks, Docs, Research, Releases, and GitHub accessible throughout. Use one live hero, lightweight previews, actual measured findings, and a first-world snippet. Link articles about KRB, inertia, manifolds, spring interleaving, fluids, and SIMD to experiments. Include release notes, limitations, downloads, and build comparisons.

**Catalogue growth.** A possible 92-scene mix is 5 introductory, 10 collision, 9 contact mechanics, 8 energy, 12 machinery, 7 terrain, 7 buoyancy, 7 aerodynamic, 5 query, 7 architecture, 9 stress, and 6 flagship scenes. Count distinct lessons or failure modes. Treat parameter variations as presets.

## First release checklist

- [ ] Deploy Home, Examples, Benchmarks, and searchable Docs under the GitHub Pages project path. Verify direct links, desktop and mobile layouts, keyboard access, and runtime fallbacks.
- [ ] Ship at least 30 examples including two flagship demonstrations. Test scene switching, reset, teardown, and reference presets in CI.
- [ ] Support single-step, slow motion, fast-forward, seeded resets, object inspection, collision visualization, graphs, and inspectable source.
- [ ] Export and reimport a reproduction. Open a failed sweep result against a baseline and candidate.
- [ ] Ship 12 benchmarks across performance and fidelity with three integrated engines, a published capability matrix, and downloadable measurements.
- [ ] Validate adapter behaviour, documentation links, executable snippets, and browser smoke tests. Retain screenshots and failure reports.
- [ ] Follow [engine testing requirements](../AGENTS.md) for any instrumentation that changes layout, slots, integration, or constraints.
