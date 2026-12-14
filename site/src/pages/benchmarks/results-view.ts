import { ADAPTER_DESCRIPTORS, ENGINE_IDS } from "../../adapters/registry.js";
import type { EngineId } from "../../adapters/types.js";
import type {
  BenchmarkResultRecord,
  BenchmarkSuiteReportV1,
} from "../../benchmarks/types.js";
import { badgeClassForStatus, escapeHtml } from "./reference-panels.js";

export interface ResultsViewDom {
  resultsRoot: HTMLElement;
  chartWrap: HTMLElement | null;
  chartCanvas: HTMLCanvasElement | null;
}

export function statusLabel(status: BenchmarkResultRecord["status"]): string {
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

export function drawSummaryChart(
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
  const barH = Math.max(
    5,
    Math.floor((rowH - 8) / Math.max(1, engines.length)),
  );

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
        const w = Math.max(
          3,
          (rec.aggregate.medianMs / maxVal) * (plotW - 70),
        );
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

export function renderResultsView(
  dom: ResultsViewDom,
  report: BenchmarkSuiteReportV1,
): void {
  const { resultsRoot, chartWrap, chartCanvas } = dom;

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
  resultsRoot.innerHTML =
    perfHtml + fidHtml || `<p class="mono-dim">No results produced.</p>`;

  for (const btn of resultsRoot.querySelectorAll<HTMLButtonElement>(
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
