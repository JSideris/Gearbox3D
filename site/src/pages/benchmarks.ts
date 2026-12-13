import { Gearbox3DAdapter } from "../adapters/gearbox3d-adapter.js";
import { loadBrowserEngine } from "../runner/engine-loader.js";
import { TelemetryRecorder } from "../telemetry/telemetry-recorder.js";
import { initSiteNavigation } from "../shell/navigation.js";

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatBytesMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

async function startBenchmarks(): Promise<void> {
  const runtimeEl = document.querySelector<HTMLElement>("#bench-runtime");
  const capBody = document.querySelector<HTMLElement>("#bench-cap-body");
  const transEl = document.querySelector<HTMLElement>("#bench-translation");
  const runBtn = document.querySelector<HTMLButtonElement>("#bench-run");
  const csvBtn = document.querySelector<HTMLButtonElement>("#bench-csv");
  const stepsInput = document.querySelector<HTMLInputElement>("#bench-steps");
  const outputEl = document.querySelector<HTMLElement>("#bench-output");

  if (!runtimeEl || !capBody || !transEl || !runBtn || !csvBtn || !stepsInput || !outputEl) {
    return;
  }

  const { engine, runtime } = await loadBrowserEngine({ mode: "auto" });
  const adapter = new Gearbox3DAdapter({ engine });
  await adapter.init({ mode: runtime.actualMode });

  runtimeEl.innerHTML = `
    <span class="badge badge-pass">Engine: ${escapeHtml(adapter.name)} v${escapeHtml(adapter.version)}</span>
    <span class="badge">Execution: ${runtime.actualMode.toUpperCase()}</span>
    <span class="badge">${runtime.crossOriginIsolated ? "crossOriginIsolated: true" : "crossOriginIsolated: false (ST fallback)"}</span>
    <span class="badge">SharedArrayBuffer: ${runtime.sharedArrayBuffer ? "available" : "unavailable"}</span>
  `;

  capBody.innerHTML = Object.entries(adapter.capabilities)
    .map(([cap, report]) => {
      const badgeClass =
        report.status === "supported"
          ? "badge-pass"
          : report.status === "partial"
            ? "badge-warn"
            : "badge-fail";
      return `
        <tr>
          <td><code>${escapeHtml(cap)}</code></td>
          <td><span class="badge ${badgeClass}">${escapeHtml(report.status)}</span></td>
          <td>${escapeHtml(report.notes)}</td>
        </tr>`;
    })
    .join("");

  const translationEntries: Array<[string, string]> = [
    ["Material mixing", adapter.translation.materialMixing],
    ["Mass & inertia", adapter.translation.massAndInertia],
    ["Sleeping", adapter.translation.sleeping],
    ["Joints & solver", adapter.translation.joints],
    ["Spatial queries", adapter.translation.queries],
    ["Determinism", adapter.translation.determinism],
  ];
  transEl.innerHTML = translationEntries
    .map(
      ([label, desc]) => `
      <article class="translation-card">
        <h3>${escapeHtml(label)}</h3>
        <p>${escapeHtml(desc)}</p>
      </article>`,
    )
    .join("");

  let lastTelemetry: TelemetryRecorder | null = null;

  function runSevenBoxProbe(): void {
    const steps = Math.max(
      1,
      Math.min(2000, Math.trunc(Number(stepsInput!.value) || 300)),
    );
    stepsInput!.value = String(steps);

    const support = adapter.supports(["rigid-body-3d"]);
    if (!support.ok) {
      outputEl!.innerHTML = `<div class="status-banner">Unsupported: ${escapeHtml(support.unsupported.map((u) => u.reason).join("; "))}</div>`;
      return;
    }

    const recorder = new TelemetryRecorder({ maxSamples: steps + 2 });
    const world = adapter.createWorld({
      gravity: [0, -9.81, 0],
      dt: 1 / 60,
      velocityIterations: 10,
      positionIterations: 4,
    });

    try {
      world.createBody({
        id: 1,
        type: "fixed",
        shape: "plane",
        normal: [0, 1, 0],
        restitution: 0,
        sFriction: 0.7,
        kFriction: 0.6,
      });
      for (let i = 0; i < 7; i++) {
        world.createBody({
          id: 10 + i,
          type: "dynamic",
          shape: "box",
          position: [0, 0.5 + i, 0],
          size: [1, 1, 1],
          density: 1.0,
          restitution: 0,
          sFriction: 0.7,
          kFriction: 0.6,
          canSleep: false,
        });
      }

      for (let s = 1; s <= steps; s++) {
        const t0 = performance.now();
        world.step();
        const stepMs = Math.max(0, performance.now() - t0);

        let maxDrift = 0;
        for (let i = 0; i < 7; i++) {
          const p = world.getBodyPose(10 + i);
          if (p) {
            maxDrift = Math.max(maxDrift, Math.abs(p.x), Math.abs(p.z));
          }
        }
        const topPose = world.getBodyPose(16);
        const topVel = world.getBodyVelocity(16);
        const topSpeed = topVel
          ? Math.hypot(topVel.vx, topVel.vy, topVel.vz)
          : 0;

        recorder.recordStep({
          step: s,
          simTimeSec: s / 60,
          physicsStepMs: stepMs,
          wasmHeapBytes: adapter.getMemoryBytes(),
          worldEstimatedBytes: world.getMemoryUsage(),
          bodyCount: world.getBodyCount(),
          fixtureCount: world.getBodyCount(),
          sleepingCount: 0,
          measurements: {
            maxLateralDriftM: maxDrift,
            topY: topPose?.y ?? 0,
            topSpeedMps: topSpeed,
          },
        });
      }

      const summary = recorder.getSummary();
      const latest = recorder.getLatest();
      const topY = latest?.measurements.topY ?? 0;
      const drift = latest?.measurements.maxLateralDriftM ?? 0;
      const topSpeed = latest?.measurements.topSpeedMps ?? 0;
      const passed =
        drift < 0.12 && Math.abs(topY - 6.5) < 0.15 && topSpeed < 0.25;

      lastTelemetry = recorder;
      csvBtn!.disabled = false;

      outputEl!.innerHTML = `
        <div class="telemetry-strip">
          <div class="stat-cell"><span>Verdict</span><strong><span class="badge ${passed ? "badge-pass" : "badge-fail"}">${passed ? "PASS" : "FAIL"}</span></strong></div>
          <div class="stat-cell"><span>Steps</span><strong>${steps}</strong></div>
          <div class="stat-cell"><span>Median Step</span><strong>${summary.physicsMedianMs.toFixed(3)} ms</strong></div>
          <div class="stat-cell"><span>P95 Step</span><strong>${summary.physicsP95Ms.toFixed(3)} ms</strong></div>
          <div class="stat-cell"><span>Top Y</span><strong>${topY.toFixed(4)} m</strong></div>
          <div class="stat-cell"><span>Max Drift</span><strong>${drift.toFixed(5)} m</strong></div>
          <div class="stat-cell"><span>Top Speed</span><strong>${topSpeed.toFixed(4)} m/s</strong></div>
          <div class="stat-cell"><span>WASM Heap</span><strong>${formatBytesMb(summary.wasmHeapBytes)}</strong></div>
        </div>
      `;
    } finally {
      world.destroy();
    }
  }

  runBtn.onclick = runSevenBoxProbe;
  csvBtn.onclick = () => {
    lastTelemetry?.downloadCsv("gearbox3d-seven-box-benchmark.csv");
  };

  runSevenBoxProbe();

  window.addEventListener(
    "pagehide",
    () => {
      adapter.dispose();
    },
    { once: true },
  );
}

initSiteNavigation("benchmarks");

startBenchmarks().catch((error) => {
  console.error(error);
  const output = document.querySelector<HTMLElement>("#bench-output");
  if (output) {
    output.innerHTML = `<div class="status-banner">Failed to initialize Gearbox3D adapter: ${(error as Error).message}</div>`;
  }
});
