import { BUILD_METADATA } from "virtual:build-metadata";
import { ENGINE_EVALUATIONS } from "../adapters/engine-evaluations.js";
import {
  ADAPTER_DESCRIPTORS,
  ALL_ENGINE_CAPABILITIES,
  ENGINE_IDS,
  disposeAllAdapters,
  isAdapterLoaded,
} from "../adapters/registry.js";
import type { EngineId } from "../adapters/types.js";
import {
  benchmarkReportToCsv,
  serializeBenchmarkReportJson,
} from "../benchmarks/export.js";
import {
  detectBenchmarkEnvironment,
  runBenchmarkSuite,
} from "../benchmarks/protocol-runner.js";
import type {
  BenchmarkProfile,
  BenchmarkResultRecord,
  BenchmarkSuiteOptions,
  BenchmarkSuiteReportV1,
} from "../benchmarks/types.js";
import {
  ALL_BENCHMARK_WORKLOADS,
  BENCHMARK_WORKLOADS,
  EXTENDED_BENCHMARK_WORKLOADS,
  getBenchmarkWorkload,
} from "../benchmarks/workloads/index.js";
import type { BenchmarkCompareViewer } from "../renderer/benchmark-compare-viewer.js";
import type { TrackedResourceCounts } from "../renderer/types.js";
import type { CameraPreset } from "../scenarios/types.js";
import { initSiteNavigation } from "../shell/navigation.js";
import { StudiesViewController } from "./benchmarks/studies-view.js";

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function badgeClassForStatus(status: string): string {
  if (status === "supported" || status === "passed") return "badge-pass";
  if (status === "partial" || status === "unsupported") return "badge-warn";
  return "badge-fail";
}

function statusLabel(status: BenchmarkResultRecord["status"]): string {
  switch (status) {
    case "passed":
      return "PASS";
    case "failed-tolerance":
      return "FAIL";
    case "failed-validation":
      return "INVALID";
    case "unsupported":
      return "UNSUPPORTED";
    case "runtime-error":
      return "ERROR";
  }
}

function triggerDownload(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function formatKeyMeasurements(res: BenchmarkResultRecord): string {
  const m = res.aggregate?.measurements;
  if (!m) return res.rankingExclusionReason ?? "—";
  const skip = new Set([
    "stepMedianMs",
    "stepP95Ms",
    "stepP99Ms",
    "batchMedianMs",
    "batchP95Ms",
    "batchP99Ms",
    "activeBodies",
    "sleepingBodies",
    "bodyCount",
    "queriesPerBatch",
  ]);
  const entries = Object.entries(m)
    .filter(([k, v]) => !skip.has(k) && Number.isFinite(v))
    .slice(0, 3);
  if (entries.length === 0) return "—";
  return entries
    .map(([k, v]) => `${k}: ${Math.abs(v) >= 100 ? v.toFixed(1) : v.toFixed(3)}`)
    .join(" · ");
}

function renderInspectorHtml(res: BenchmarkResultRecord): string {
  const ds = res.disclosedSettings;
  const settingsHtml = ds
    ? `
      <dl class="bench-kv">
        <dt>Engine / Version</dt><dd>${escapeHtml(ds.engineId)} v${escapeHtml(ds.engineVersion)}</dd>
        <dt>Mode / Threads</dt><dd>${ds.actualMode.toUpperCase()} (${ds.threads} thread${ds.threads === 1 ? "" : "s"})</dd>
        <dt>dt / Gravity</dt><dd>${ds.dt.toFixed(5)} s / [${ds.gravity.join(", ")}]</dd>
        <dt>Iterations</dt><dd>vel=${ds.velocityIterations ?? "n/a"}, pos=${ds.positionIterations ?? "n/a"}, substeps=${ds.substeps}</dd>
        <dt>Damping</dt><dd>lin=${ds.linearDamping}, ang=${ds.angularDamping}</dd>
        <dt>Sleeping / KRB</dt><dd>sleep=${String(ds.allowSleeping)}, KRB=${String(ds.hasKrb)}</dd>
        <dt>Restitution Threshold</dt><dd>${ds.restitutionVelocityThreshold ?? "engine-internal"}</dd>
        <dt>Combine Rules</dt><dd>friction=${escapeHtml(ds.frictionCombineRule)}; restitution=${escapeHtml(ds.restitutionCombineRule)}</dd>
        <dt>Margin / Slop</dt><dd>${escapeHtml(ds.collisionMarginOrSlop)}</dd>
        <dt>Timing Boundary</dt><dd>${escapeHtml(ds.timingBoundary)}</dd>
      </dl>
      ${
        ds.differencesFromRequested.length > 0
          ? `<ul class="bench-diff-list">${ds.differencesFromRequested.map((d) => `<li>${escapeHtml(d)}</li>`).join("")}</ul>`
          : `<p class="mono-dim" style="margin:6px 0 0">No undisclosed deviations from requested workload config.</p>`
      }
    `
    : `<p class="mono-dim">World was not created (${escapeHtml(res.rankingExclusionReason ?? res.status)}).</p>`;

  const invariants = res.aggregate?.invariants ?? [];
  const invHtml =
    invariants.length > 0
      ? `<dl class="bench-kv">${invariants
          .map(
            (inv) =>
              `<dt>${escapeHtml(inv.label)}</dt><dd><span class="badge ${inv.passed ? "badge-pass" : "badge-fail"}">${inv.passed ? "PASS" : "FAIL"}</span> obs=${Number.isFinite(inv.observed) ? inv.observed.toFixed(4) : "NaN"} (exp ${escapeHtml(inv.expected)})</dd>`,
          )
          .join("")}</dl>`
      : `<p class="mono-dim">${escapeHtml(res.rankingExclusionReason ?? "No trials completed.")}</p>`;

  const ladderHtml =
    res.ladderAttempts && res.ladderAttempts.length > 0
      ? `
        <div class="bench-inspector-card">
          <h4>Matched Accuracy Ladder (${res.ladderAttempts.length} rungs)</h4>
          <dl class="bench-kv">
            ${res.ladderAttempts
              .map(
                (att) => `
                  <dt>${escapeHtml(att.label)}${att.candidateId === res.selectedCandidateId ? " ★" : ""}</dt>
                  <dd><span class="badge ${att.passed ? "badge-pass" : "badge-fail"}">${att.passed ? "PASS" : "FAIL"}</span> ${att.medianMs !== null ? `${att.medianMs.toFixed(3)} ms` : "n/a"}${att.failedInvariants.length ? ` (${escapeHtml(att.failedInvariants.join(", "))})` : ""}</dd>
                `,
              )
              .join("")}
          </dl>
        </div>
      `
      : "";

  const trialsHtml =
    res.trials.length > 0
      ? `
        <div class="bench-inspector-card">
          <h4>Raw Trials (${res.trials.length}) &amp; Startup</h4>
          <dl class="bench-kv">
            <dt>Startup / Warmup</dt><dd>startup=${res.startupMs.toFixed(2)} ms, warmup=${res.warmupMs.toFixed(2)} ms</dd>
            ${res.trials
              .map(
                (tr) => `
                  <dt>Trial #${tr.trialIndex} (pos ${tr.runOrderPosition})</dt>
                  <dd>med=${tr.medianMs.toFixed(3)} ms, p95=${tr.p95Ms.toFixed(3)} ms, n=${tr.sampleCount} (${tr.timingGranularity}${tr.batchSize > 1 ? ` ×${tr.batchSize}` : ""})</dd>
                `,
              )
              .join("")}
          </dl>
        </div>
      `
      : "";

  return `
    <div class="bench-inspector-grid">
      <div class="bench-inspector-card">
        <h4>Disclosed Engine Settings</h4>
        ${settingsHtml}
      </div>
      <div class="bench-inspector-card">
        <h4>Physical Invariants &amp; Status</h4>
        ${invHtml}
      </div>
      ${trialsHtml}
      ${ladderHtml}
    </div>
  `;
}

function drawSummaryChart(
  canvas: HTMLCanvasElement,
  report: BenchmarkSuiteReportV1,
): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const workloadIds = report.workloads.map((w) => w.id);
  const engines = ENGINE_IDS.filter((id) =>
    report.results.some((r) => r.engineId === id),
  );
  const rowH = 34;
  const padTop = 34;
  const padBottom = 26;
  const padLeft = 175;
  const padRight = 24;
  const width = 960;
  const height = Math.max(220, padTop + padBottom + workloadIds.length * rowH);
  canvas.width = width;
  canvas.height = height;

  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);

  const colors: Record<EngineId, string> = {
    gearbox3d: "#0ea5e9",
    rapier3d: "#f59e0b",
    jolt: "#8b5cf6",
    "cannon-es": "#10b981",
  };

  // Legend
  let lx = padLeft;
  ctx.font = "600 12px Inter, Arial, sans-serif";
  for (const eid of engines) {
    ctx.fillStyle = colors[eid];
    ctx.fillRect(lx, 10, 12, 12);
    ctx.fillStyle = "#1e293b";
    ctx.fillText(ADAPTER_DESCRIPTORS[eid].name, lx + 16, 20);
    lx += 110;
  }

  let maxVal = 0.5;
  for (const r of report.results) {
    if (r.status === "passed" && r.aggregate) {
      if (r.aggregate.medianMs > maxVal) maxVal = r.aggregate.medianMs;
    }
  }
  const plotW = width - padLeft - padRight;
  const barH = Math.max(5, Math.floor((rowH - 8) / Math.max(1, engines.length)));

  workloadIds.forEach((wid, wi) => {
    const yBase = padTop + wi * rowH;
    ctx.fillStyle = wi % 2 === 0 ? "#f8fafc" : "#ffffff";
    ctx.fillRect(0, yBase, width, rowH);

    ctx.fillStyle = "#334155";
    ctx.font = "500 11px 'JetBrains Mono', monospace";
    ctx.fillText(wid, 8, yBase + rowH * 0.62);

    engines.forEach((eid, ei) => {
      const rec = report.results.find(
        (r) => r.workloadId === wid && r.engineId === eid,
      );
      const by = yBase + 4 + ei * barH;
      if (!rec) return;

      if (rec.status === "passed" && rec.aggregate) {
        const w = Math.max(3, (rec.aggregate.medianMs / maxVal) * (plotW - 70));
        ctx.fillStyle = colors[eid];
        ctx.fillRect(padLeft, by, w, barH - 1);
        ctx.fillStyle = "#0f172a";
        ctx.font = "500 10px 'JetBrains Mono', monospace";
        ctx.fillText(
          `${rec.aggregate.medianMs.toFixed(2)}ms`,
          padLeft + w + 5,
          by + barH - 1,
        );
      } else {
        // Hatched indicator for excluded/failed/unsupported cell
        const barW = 44;
        const barHeight = Math.max(2, barH - 1);
        ctx.fillStyle = "#e2e8f0";
        ctx.fillRect(padLeft, by, barW, barHeight);
        ctx.save();
        ctx.beginPath();
        ctx.rect(padLeft, by, barW, barHeight);
        ctx.clip();
        ctx.strokeStyle = "#94a3b8";
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let hx = -barHeight; hx < barW + barHeight; hx += 6) {
          ctx.moveTo(padLeft + hx, by + barHeight);
          ctx.lineTo(padLeft + hx + barHeight, by);
        }
        ctx.stroke();
        ctx.restore();
        ctx.strokeStyle = "#cbd5e1";
        ctx.lineWidth = 1;
        ctx.strokeRect(
          padLeft + 0.5,
          by + 0.5,
          barW - 1,
          Math.max(1, barHeight - 1),
        );
        ctx.fillStyle = "#991b1b";
        ctx.font = "600 9px Inter, Arial, sans-serif";
        ctx.fillText(statusLabel(rec.status), padLeft + 48, by + barH - 1);
      }
    });
  });
}

function startBenchmarksPage(): void {
  const runtimeEl = document.querySelector<HTMLElement>("#bench-runtime");
  const capBody = document.querySelector<HTMLElement>("#bench-cap-body");
  const transTabsEl = document.querySelector<HTMLElement>("#bench-trans-tabs");
  const transEl = document.querySelector<HTMLElement>("#bench-translation");
  const buildMetaEl = document.querySelector<HTMLElement>("#bench-build-meta");

  const formalPanel = document.querySelector<HTMLElement>("#bench-formal-panel");
  const visualPanel = document.querySelector<HTMLElement>("#bench-visual-panel");
  const studiesPanel = document.querySelector<HTMLElement>("#bench-studies-panel");
  const studiesRoot = document.querySelector<HTMLElement>("#bench-studies-root");
  const evalBody = document.querySelector<HTMLElement>("#bench-eval-body");
  const tabFormal = document.querySelector<HTMLButtonElement>("#bench-tab-formal");
  const tabVisual = document.querySelector<HTMLButtonElement>("#bench-tab-visual");
  const tabStudies = document.querySelector<HTMLButtonElement>("#bench-tab-studies");

  const profileSel = document.querySelector<HTMLSelectElement>("#bench-profile");
  const modeSel = document.querySelector<HTMLSelectElement>("#bench-mode");
  const workloadFilterSel = document.querySelector<HTMLSelectElement>(
    "#bench-workload-filter",
  );
  const trialsInput = document.querySelector<HTMLInputElement>("#bench-trials");
  const seedInput = document.querySelector<HTMLInputElement>("#bench-seed");
  const runBtn = document.querySelector<HTMLButtonElement>("#bench-run");
  const cancelBtn = document.querySelector<HTMLButtonElement>("#bench-cancel");
  const dlJsonBtn = document.querySelector<HTMLButtonElement>(
    "#bench-download-json",
  );
  const dlCsvBtn = document.querySelector<HTMLButtonElement>(
    "#bench-download-csv",
  );
  const progressBox = document.querySelector<HTMLElement>("#bench-progress");
  const progressLabel = document.querySelector<HTMLElement>(
    "#bench-progress-label",
  );
  const progressOrder = document.querySelector<HTMLElement>(
    "#bench-progress-order",
  );
  const progressFill = document.querySelector<HTMLElement>(
    "#bench-progress-fill",
  );
  const statusBanner = document.querySelector<HTMLElement>(
    "#bench-status-banner",
  );
  const resultsRoot = document.querySelector<HTMLElement>("#bench-results-root");
  const chartWrap = document.querySelector<HTMLElement>("#bench-chart-wrap");
  const chartCanvas = document.querySelector<HTMLCanvasElement>(
    "#bench-summary-chart",
  );

  // Visual comparison elements
  const cmpWorkloadSel =
    document.querySelector<HTMLSelectElement>("#cmp-workload");
  const cmpProfileSel =
    document.querySelector<HTMLSelectElement>("#cmp-profile");
  const cmpSeedInput = document.querySelector<HTMLInputElement>("#cmp-seed");
  const cmpCameraSel = document.querySelector<HTMLSelectElement>("#cmp-camera");
  const cmpStartBtn = document.querySelector<HTMLButtonElement>("#cmp-start");
  const cmpPlayBtn = document.querySelector<HTMLButtonElement>("#cmp-play");
  const cmpStep1Btn = document.querySelector<HTMLButtonElement>("#cmp-step1");
  const cmpStep10Btn = document.querySelector<HTMLButtonElement>("#cmp-step10");
  const cmpResetBtn = document.querySelector<HTMLButtonElement>("#cmp-reset");
  const cmpGrid = document.querySelector<HTMLElement>("#cmp-grid");

  if (!runtimeEl || !capBody || !transEl || !resultsRoot || !workloadFilterSel) {
    return;
  }

  // Populate individual workloads into both selectors (Core 12 + Extended 12)
  const optGroupPerf = document.createElement("optgroup");
  optGroupPerf.label = "Core Performance Workloads (6)";
  const optGroupFid = document.createElement("optgroup");
  optGroupFid.label = "Core Fidelity Workloads (6)";
  const optGroupExt = document.createElement("optgroup");
  optGroupExt.label = "Extended Workloads (12)";

  for (const w of BENCHMARK_WORKLOADS) {
    const opt = document.createElement("option");
    opt.value = w.id;
    opt.textContent = `${w.id} — ${w.title}`;
    if (w.category === "performance") optGroupPerf.appendChild(opt);
    else optGroupFid.appendChild(opt);

    if (cmpWorkloadSel) {
      const cOpt = document.createElement("option");
      cOpt.value = w.id;
      cOpt.textContent = `[${w.category}] ${w.title}`;
      cmpWorkloadSel.appendChild(cOpt);
    }
  }
  for (const w of EXTENDED_BENCHMARK_WORKLOADS) {
    const opt = document.createElement("option");
    opt.value = w.id;
    opt.textContent = `${w.id} — ${w.title}`;
    optGroupExt.appendChild(opt);

    if (cmpWorkloadSel) {
      const cOpt = document.createElement("option");
      cOpt.value = w.id;
      cOpt.textContent = `[ext · ${w.category}] ${w.title}`;
      cmpWorkloadSel.appendChild(cOpt);
    }
  }
  workloadFilterSel.appendChild(optGroupPerf);
  workloadFilterSel.appendChild(optGroupFid);
  workloadFilterSel.appendChild(optGroupExt);
  if (cmpWorkloadSel) cmpWorkloadSel.value = "elastic-sphere-bounce";

  if (buildMetaEl) {
    buildMetaEl.textContent = `commit ${BUILD_METADATA.gitCommit.slice(0, 8)} · ${BUILD_METADATA.toolchain}`;
  }

  const envInfo = detectBenchmarkEnvironment();
  function renderRuntimeStrip(): void {
    const modeLabel =
      envInfo.crossOriginIsolated &&
      envInfo.sharedArrayBuffer &&
      envInfo.workerAvailable
        ? "ST / MT ready"
        : "ST only (no COOP/COEP)";
    runtimeEl!.innerHTML = `
      <span class="badge">${escapeHtml(modeLabel)}</span>
      <span class="badge">crossOriginIsolated: ${String(envInfo.crossOriginIsolated)}</span>
      <span class="badge">SharedArrayBuffer: ${envInfo.sharedArrayBuffer ? "yes" : "no"}</span>
      <span class="badge">Worker: ${envInfo.workerAvailable ? "yes" : "no"}</span>
      <span class="badge">Cores: ${envInfo.hardwareConcurrency}</span>
      <span class="badge">Timer Res: ~${envInfo.timerResolutionUs.toFixed(1)} µs</span>
      ${ENGINE_IDS.map((id) => {
        const d = ADAPTER_DESCRIPTORS[id];
        const loaded = isAdapterLoaded(id);
        return `<span class="badge ${loaded ? "badge-pass" : ""}" data-engine-status="${id}">${escapeHtml(d.name)} v${escapeHtml(d.version)}: ${loaded ? "loaded" : "lazy"}</span>`;
      }).join("")}
    `;
  }
  renderRuntimeStrip();

  // Render 4-engine capability matrix synchronously (zero eager third-party WASM download)
  capBody.innerHTML = ALL_ENGINE_CAPABILITIES.map((cap) => {
    const cells = ENGINE_IDS.map((eid) => {
      const rep = ADAPTER_DESCRIPTORS[eid].capabilities[cap];
      return `
        <td>
          <span class="badge ${badgeClassForStatus(rep.status)}">${escapeHtml(rep.status)}</span>
          <span class="cap-note-mini">${escapeHtml(rep.notes)}</span>
        </td>
      `;
    }).join("");
    return `<tr><td><code>${escapeHtml(cap)}</code></td>${cells}</tr>`;
  }).join("");

  // Render Candidate Engine Evaluation & Coverage-Gap Matrix
  if (evalBody) {
    evalBody.innerHTML = ENGINE_EVALUATIONS.map((ev) => {
      const badgeCls =
        ev.decision === "integrated"
          ? "badge-pass"
          : ev.decision === "evaluated-blocked-license"
            ? "badge-fail"
            : "badge-warn";
      return `
        <tr data-eval-engine="${escapeHtml(ev.id)}" data-eval-decision="${escapeHtml(ev.decision)}">
          <td><strong>${escapeHtml(ev.name)}</strong><span class="cap-note-mini">${escapeHtml(ev.runtimeCategory)} (${escapeHtml(ev.payloadEstimate)})</span></td>
          <td><code>${escapeHtml(ev.upstream)}</code></td>
          <td>${escapeHtml(ev.license)}</td>
          <td><span class="badge ${ev.redistributionSafe ? "badge-pass" : "badge-fail"}">${ev.redistributionSafe ? "Yes" : "No"}</span></td>
          <td><span class="badge ${badgeCls}">${escapeHtml(ev.decisionLabel)}</span></td>
          <td>${escapeHtml(ev.rationale)}</td>
        </tr>
      `;
    }).join("");
  }

  // Render translation spec tabs
  let activeTransEngine: EngineId = "gearbox3d";
  function renderTranslation(engineId: EngineId): void {
    activeTransEngine = engineId;
    if (transTabsEl) {
      transTabsEl.innerHTML = ENGINE_IDS.map((id) => {
        const d = ADAPTER_DESCRIPTORS[id];
        return `<button type="button" role="tab" data-trans-engine="${id}" aria-selected="${id === engineId}">${escapeHtml(d.name)} (${escapeHtml(d.license)})</button>`;
      }).join("");
      for (const btn of transTabsEl.querySelectorAll<HTMLButtonElement>("button")) {
        btn.onclick = () => {
          const id = btn.dataset.transEngine as EngineId;
          if (id) renderTranslation(id);
        };
      }
    }
    const spec = ADAPTER_DESCRIPTORS[engineId].translation;
    const entries: Array<[string, string]> = [
      ["Material mixing", spec.materialMixing],
      ["Mass & inertia", spec.massAndInertia],
      ["Sleeping", spec.sleeping],
      ["Joints & solver", spec.joints],
      ["Spatial queries", spec.queries],
      ["Determinism", spec.determinism],
    ];
    transEl!.innerHTML = entries
      .map(
        ([label, desc]) => `
        <article class="translation-card">
          <h3>${escapeHtml(label)}</h3>
          <p>${escapeHtml(desc)}</p>
        </article>`,
      )
      .join("");
  }
  renderTranslation(activeTransEngine);

  // State
  let lastReport: BenchmarkSuiteReportV1 | null = null;
  let lastCsv = "";
  let activeAbort: AbortController | null = null;
  let compareViewer: BenchmarkCompareViewer | null = null;

  async function ensureCompareViewer(): Promise<BenchmarkCompareViewer> {
    if (!compareViewer) {
      const mod = await import("../renderer/benchmark-compare-viewer.js");
      compareViewer = new mod.BenchmarkCompareViewer(cmpGrid!);
    }
    return compareViewer;
  }

  function disposeCompareViewer(): void {
    if (compareViewer) {
      compareViewer.dispose();
    }
    if (cmpPlayBtn) {
      cmpPlayBtn.textContent = "Play";
      cmpPlayBtn.disabled = true;
    }
    if (cmpStep1Btn) cmpStep1Btn.disabled = true;
    if (cmpStep10Btn) cmpStep10Btn.disabled = true;
    if (cmpResetBtn) cmpResetBtn.disabled = true;
  }

  let activeView: "formal" | "visual" | "studies" = "formal";
  const studiesController = studiesRoot
    ? new StudiesViewController(studiesRoot, {
        onEnginesMutated: () => renderRuntimeStrip(),
      })
    : null;

  function switchView(
    view: "formal" | "visual" | "studies",
    studyId?: string,
  ): void {
    activeView = view;
    if (view !== "visual") {
      // Never leave a live render loop running during formal timing or local study reruns!
      disposeCompareViewer();
    }
    if (formalPanel) formalPanel.hidden = view !== "formal";
    if (visualPanel) visualPanel.hidden = view !== "visual";
    if (studiesPanel) studiesPanel.hidden = view !== "studies";
    tabFormal?.setAttribute("aria-pressed", String(view === "formal"));
    tabVisual?.setAttribute("aria-pressed", String(view === "visual"));
    tabStudies?.setAttribute("aria-pressed", String(view === "studies"));

    if (view === "studies" && studiesController) {
      studiesController.ensureLoaded(studyId).catch((err) => console.error(err));
    }
  }

  tabFormal?.addEventListener("click", () => switchView("formal"));
  tabVisual?.addEventListener("click", () => switchView("visual"));
  tabStudies?.addEventListener("click", () => switchView("studies"));

  // Apply additive deep-link query params (?workload=, ?profile=, ?view=, ?study=)
  const urlParams = new URLSearchParams(window.location.search);
  const requestedWorkload = urlParams.get("workload");
  if (
    requestedWorkload &&
    (requestedWorkload === "extended" ||
      requestedWorkload === "all-24" ||
      getBenchmarkWorkload(requestedWorkload))
  ) {
    workloadFilterSel.value = requestedWorkload;
    if (cmpWorkloadSel && getBenchmarkWorkload(requestedWorkload)) {
      cmpWorkloadSel.value = requestedWorkload;
    }
  }
  const requestedProfile = urlParams.get("profile");
  if (
    requestedProfile === "defaults" ||
    requestedProfile === "matched-workload" ||
    requestedProfile === "matched-accuracy"
  ) {
    if (profileSel) profileSel.value = requestedProfile;
    if (cmpProfileSel) cmpProfileSel.value = requestedProfile;
  }
  const requestedView = urlParams.get("view");
  const requestedStudy = urlParams.get("study") ?? undefined;
  if (
    requestedView === "formal" ||
    requestedView === "visual" ||
    requestedView === "studies"
  ) {
    switchView(requestedView, requestedStudy);
  }

  function renderResultsTable(report: BenchmarkSuiteReportV1): void {
    const renderSection = (
      title: string,
      category: "performance" | "fidelity",
    ): string => {
      const rows = report.results.filter((r) => r.category === category);
      if (rows.length === 0) return "";
      const tbody = rows
        .map((res, idx) => {
          const rowKey = `${category}-${idx}`;
          const agg = res.aggregate;
          const timingHtml = agg
            ? `<span class="mono">${agg.medianMs.toFixed(3)} / ${agg.p95Ms.toFixed(3)} / ${agg.p99Ms.toFixed(3)} ms</span>${
                agg.timingGranularity === "batched"
                  ? `<span class="bench-granularity-tag">batch ×${agg.batchSize}</span>`
                  : ""
              }`
            : `<span class="mono-dim">—</span>`;
          const cvHtml = agg
            ? `<span class="mono">${agg.variability.trialCvPct.toFixed(1)}%</span>`
            : `<span class="mono-dim">—</span>`;
          const bodiesHtml = agg
            ? `<span class="mono">${agg.activeBodies} / ${agg.sleepingBodies}</span>`
            : `<span class="mono-dim">—</span>`;
          const rankHtml =
            res.rank !== null
              ? `<span class="bench-rank-pill">#${res.rank}</span>`
              : `<span class="bench-rank-pill bench-rank-excluded" title="${escapeHtml(res.rankingExclusionReason ?? "Excluded")}">Excluded</span>`;

          return `
            <tr data-workload-id="${escapeHtml(res.workloadId)}" data-engine-id="${escapeHtml(res.engineId)}" data-status="${escapeHtml(res.status)}">
              <td><code>${escapeHtml(res.workloadId)}</code></td>
              <td><strong>${escapeHtml(res.engineName)}</strong> <span class="badge">${res.actualMode.toUpperCase()}</span></td>
              <td>${timingHtml}</td>
              <td>${cvHtml}</td>
              <td>${bodiesHtml}</td>
              <td class="mono">${escapeHtml(formatKeyMeasurements(res))}</td>
              <td><span class="badge ${badgeClassForStatus(res.status)}">${statusLabel(res.status)}</span></td>
              <td>${rankHtml}</td>
              <td><button type="button" class="bench-inspect-btn" data-inspect-target="insp-${rowKey}" aria-expanded="false">Inspect</button></td>
            </tr>
            <tr id="insp-${rowKey}" class="bench-inspector-row" hidden>
              <td colspan="9">${renderInspectorHtml(res)}</td>
            </tr>
          `;
        })
        .join("");

      return `
        <div class="bench-section-head">
          <h3>${escapeHtml(title)}</h3>
          <span class="mono-dim">Profile: ${escapeHtml(report.profile)} · Trials: ${report.trials} · Seed: ${report.seed}</span>
        </div>
        <div class="table-wrap">
          <table class="bench-table">
            <thead>
              <tr>
                <th>Workload</th>
                <th>Engine / Mode</th>
                <th>Median / P95 / P99</th>
                <th>CV%</th>
                <th>Active / Sleep</th>
                <th>Key Metrics / Reason</th>
                <th>Status</th>
                <th>Rank</th>
                <th>Details</th>
              </tr>
            </thead>
            <tbody>${tbody}</tbody>
          </table>
        </div>
      `;
    };

    const perfHtml = renderSection("Performance Workloads", "performance");
    const fidHtml = renderSection("Fidelity Workloads", "fidelity");
    resultsRoot!.innerHTML =
      perfHtml + fidHtml || `<p class="mono-dim">No results produced.</p>`;

    for (const btn of resultsRoot!.querySelectorAll<HTMLButtonElement>(
      ".bench-inspect-btn",
    )) {
      btn.onclick = () => {
        const targetId = btn.dataset.inspectTarget;
        if (!targetId) return;
        const row = document.getElementById(targetId);
        if (!row) return;
        const willOpen = row.hidden;
        row.hidden = !willOpen;
        btn.setAttribute("aria-expanded", String(willOpen));
        btn.textContent = willOpen ? "Hide" : "Inspect";
      };
    }

    if (chartWrap && chartCanvas) {
      chartWrap.hidden = false;
      drawSummaryChart(chartCanvas, report);
    }
  }

  function getSelectedEngines(checkboxName: string): EngineId[] {
    const boxes = document.querySelectorAll<HTMLInputElement>(
      `input[name="${checkboxName}"]:checked`,
    );
    return Array.from(boxes).map((b) => b.value as EngineId);
  }

  function resolveWorkloadFilter(filterVal: string): string[] {
    if (filterVal === "all") return BENCHMARK_WORKLOADS.map((w) => w.id);
    if (filterVal === "extended") {
      return EXTENDED_BENCHMARK_WORKLOADS.map((w) => w.id);
    }
    if (filterVal === "all-24") {
      return ALL_BENCHMARK_WORKLOADS.map((w) => w.id);
    }
    if (filterVal === "performance") {
      return BENCHMARK_WORKLOADS.filter((w) => w.category === "performance").map(
        (w) => w.id,
      );
    }
    if (filterVal === "fidelity") {
      return BENCHMARK_WORKLOADS.filter((w) => w.category === "fidelity").map(
        (w) => w.id,
      );
    }
    return [filterVal];
  }

  async function executeFormalSuite(
    overrides?: BenchmarkSuiteOptions,
  ): Promise<BenchmarkSuiteReportV1> {
    switchView("formal");
    if (activeAbort) activeAbort.abort();
    activeAbort = new AbortController();

    const engines =
      overrides?.engines ?? getSelectedEngines("bench-engine");
    if (engines.length === 0) {
      throw new Error("Select at least one physics engine.");
    }

    const workloadIds =
      overrides?.workloadIds ??
      resolveWorkloadFilter(workloadFilterSel!.value || "all");
    const profile =
      overrides?.profile ??
      ((profileSel?.value as BenchmarkProfile) || "matched-workload");
    const requestedMode =
      overrides?.requestedMode ??
      ((modeSel?.value as "auto" | "st" | "mt") || "st");
    const trials =
      overrides?.trials ??
      Math.max(1, Math.min(10, Math.trunc(Number(trialsInput?.value) || 3)));
    const seed =
      overrides?.seed ?? Math.max(0, Math.trunc(Number(seedInput?.value) || 1));

    if (runBtn) runBtn.disabled = true;
    if (cancelBtn) cancelBtn.disabled = false;
    if (statusBanner) statusBanner.hidden = true;
    if (progressBox) progressBox.hidden = false;

    try {
      const report = await runBenchmarkSuite({
        ...overrides,
        workloadIds,
        engines,
        profile,
        requestedMode,
        trials,
        seed,
        signal: overrides?.signal ?? activeAbort.signal,
        onProgress(ev) {
          renderRuntimeStrip();
          const pct =
            ev.totalCells > 0
              ? Math.round((ev.completedCells / ev.totalCells) * 100)
              : 0;
          if (progressFill) progressFill.style.width = `${pct}%`;
          if (progressLabel) {
            progressLabel.textContent =
              ev.phase === "done"
                ? `Completed ${ev.totalCells}/${ev.totalCells} benchmark cells.`
                : `[${ev.completedCells}/${ev.totalCells}] ${ev.workloadId} · ${ev.engineId} · trial ${ev.trialIndex + 1}/${ev.totalTrials} (${ev.phase})`;
          }
          if (progressOrder) {
            progressOrder.textContent = `Order: ${ev.runOrderForTrial.join(" → ")}`;
          }
          overrides?.onProgress?.(ev);
        },
      });

      lastReport = report;
      lastCsv = benchmarkReportToCsv(report);
      renderRuntimeStrip();
      renderResultsTable(report);
      if (dlJsonBtn) dlJsonBtn.disabled = false;
      if (dlCsvBtn) dlCsvBtn.disabled = false;
      return report;
    } catch (err) {
      if (statusBanner) {
        statusBanner.hidden = false;
        statusBanner.textContent =
          (err as Error).name === "AbortError"
            ? "Benchmark run cancelled."
            : `Benchmark error: ${(err as Error).message}`;
      }
      throw err;
    } finally {
      if (runBtn) runBtn.disabled = false;
      if (cancelBtn) cancelBtn.disabled = true;
      activeAbort = null;
    }
  }

  runBtn?.addEventListener("click", () => {
    executeFormalSuite().catch((err) => {
      if ((err as Error).name !== "AbortError") console.error(err);
    });
  });

  cancelBtn?.addEventListener("click", () => {
    activeAbort?.abort();
  });

  dlJsonBtn?.addEventListener("click", () => {
    if (!lastReport) return;
    triggerDownload(
      `gearbox3d-benchmarks-${lastReport.profile}.json`,
      serializeBenchmarkReportJson(lastReport),
      "application/json",
    );
  });

  dlCsvBtn?.addEventListener("click", () => {
    if (!lastCsv || !lastReport) return;
    triggerDownload(
      `gearbox3d-benchmarks-${lastReport.profile}.csv`,
      lastCsv,
      "text/csv;charset=utf-8",
    );
  });

  // Visual Comparison Controls
  async function startVisual(opts?: {
    workloadId?: string;
    engines?: EngineId[];
    profile?: BenchmarkProfile;
    seed?: number;
  }): Promise<{ engines: EngineId[]; step: number }> {
    switchView("visual");
    const wid =
      opts?.workloadId ?? cmpWorkloadSel?.value ?? "elastic-sphere-bounce";
    const workload = getBenchmarkWorkload(wid);
    if (!workload) throw new Error(`Unknown workload: ${wid}`);
    const engines = opts?.engines ?? getSelectedEngines("cmp-engine");
    if (engines.length === 0) {
      throw new Error("Select at least one engine for visual comparison.");
    }
    const profile =
      opts?.profile ??
      ((cmpProfileSel?.value as BenchmarkProfile) || "matched-workload");
    const seed =
      opts?.seed ?? Math.max(0, Math.trunc(Number(cmpSeedInput?.value) || 1));

    const viewer = await ensureCompareViewer();
    const res = await viewer.start({ workload, engines, profile, seed });
    renderRuntimeStrip();

    if (cmpPlayBtn) {
      cmpPlayBtn.disabled = false;
      cmpPlayBtn.textContent = "Play";
    }
    if (cmpStep1Btn) cmpStep1Btn.disabled = false;
    if (cmpStep10Btn) cmpStep10Btn.disabled = false;
    if (cmpResetBtn) cmpResetBtn.disabled = false;
    return res;
  }

  cmpStartBtn?.addEventListener("click", () => {
    startVisual().catch((err) => console.error(err));
  });

  cmpPlayBtn?.addEventListener("click", () => {
    if (!compareViewer) return;
    if (compareViewer.isPlaying()) {
      compareViewer.pause();
      cmpPlayBtn.textContent = "Play";
    } else {
      compareViewer.play();
      cmpPlayBtn.textContent = "Pause";
    }
  });

  cmpStep1Btn?.addEventListener("click", () => {
    compareViewer?.pause();
    if (cmpPlayBtn) cmpPlayBtn.textContent = "Play";
    compareViewer?.stepMany(1);
  });

  cmpStep10Btn?.addEventListener("click", () => {
    compareViewer?.pause();
    if (cmpPlayBtn) cmpPlayBtn.textContent = "Play";
    compareViewer?.stepMany(10);
  });

  cmpResetBtn?.addEventListener("click", () => {
    if (cmpPlayBtn) cmpPlayBtn.textContent = "Play";
    compareViewer?.reset().catch((err) => console.error(err));
  });

  cmpCameraSel?.addEventListener("change", () => {
    if (!compareViewer || !cmpWorkloadSel) return;
    const workload = getBenchmarkWorkload(cmpWorkloadSel.value);
    if (!workload) return;
    const base = workload.camera;
    const mode = cmpCameraSel.value;
    let preset: CameraPreset = base;
    if (mode === "top") {
      preset = {
        ...base,
        id: "top",
        label: "Top-Down",
        position: [base.target[0], base.target[1] + 22, base.target[2] + 0.01],
      };
    } else if (mode === "side") {
      preset = {
        ...base,
        id: "side",
        label: "Side Elevation",
        position: [base.target[0] + 18, base.target[1] + 4, base.target[2]],
      };
    }
    compareViewer.setCameraPreset(preset);
  });

  // Expose additive browser verification hook
  window.__gearboxBenchTest = {
    listWorkloadIds: () => BENCHMARK_WORKLOADS.map((w) => w.id),
    listEngineIds: () => [...ENGINE_IDS],
    getCapabilityRowsCount: () =>
      document.querySelectorAll("#bench-cap-body tr").length,
    runSuite: (opts?: BenchmarkSuiteOptions) => executeFormalSuite(opts),
    getLastReport: () => lastReport,
    getLastCsv: () => lastCsv,
    startVisualComparison: (opts) => startVisual(opts),
    stepVisualComparison: (steps: number) => {
      if (!compareViewer) {
        return { step: 0, perEngineSteps: {}, poses: {} };
      }
      return compareViewer.stepMany(steps);
    },
    getVisualResourceCounts: (): TrackedResourceCounts =>
      compareViewer
        ? compareViewer.getResourceCounts()
        : { geometries: 0, materials: 0, textures: 0, listeners: 0, observers: 0 },
    dispose: () => {
      activeAbort?.abort();
      disposeCompareViewer();
      disposeAllAdapters();
    },
    openStudies: async (studyId?: string) => {
      switchView("studies", studyId);
      if (studiesController) {
        await studiesController.ensureLoaded(studyId);
      }
    },
    getStudiesState: () => {
      const s = studiesController?.getState() ?? {
        datasetLoaded: false,
        activeStudyId: "",
        studyCount: 0,
        hasLocalOverlay: false,
      };
      return {
        activeView,
        ...s,
        evaluationCount: ENGINE_EVALUATIONS.length,
      };
    },
    rerunStudyLocally: async (
      studyId: string,
      opts?: { engines?: EngineId[]; quick?: boolean; trials?: number },
    ) => {
      switchView("studies", studyId);
      if (!studiesController) return null;
      return studiesController.rerunLocally(studyId, opts);
    },
  };

  window.addEventListener(
    "pagehide",
    () => {
      window.__gearboxBenchTest?.dispose();
    },
    { once: true },
  );
}

initSiteNavigation("benchmarks");
startBenchmarksPage();
