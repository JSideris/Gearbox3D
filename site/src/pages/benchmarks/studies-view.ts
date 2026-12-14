import { ADAPTER_DESCRIPTORS } from "../../adapters/registry.js";
import type { EngineId } from "../../adapters/types.js";
import { resolveSiteUrl } from "../../shell/navigation.js";
import { ALL_STUDY_CATALOG } from "../../studies/definitions.js";
import {
  serializeStudyDatasetJson,
  studyDatasetToCsv,
} from "../../studies/export.js";
import type {
  AccuracyStudyPoint,
  AccuracyStudyResult,
  ScalingStudyResult,
  StudyDatasetV1,
  SustainableBudgetEstimate,
} from "../../studies/types.js";

const ENGINE_COLORS: Record<EngineId, string> = {
  gearbox3d: "#0ea5e9",
  rapier3d: "#f59e0b",
  jolt: "#8b5cf6",
  "cannon-es": "#10b981",
};

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function triggerDownload(
  filename: string,
  content: string,
  mimeType: string,
): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function formatBudgetCell(b: SustainableBudgetEstimate | undefined): string {
  if (!b) return "—";
  if (b.status === "below-min-tested") {
    return `<span class="mono-dim">&lt; ${b.upperBracket?.bodyCount ?? "min"}</span>`;
  }
  if (b.status === "at-or-above-max-tested") {
    return `<strong class="mono">&ge; ${b.sustainableBodies.toLocaleString()}</strong>`;
  }
  return `<strong class="mono">~${b.sustainableBodies.toLocaleString()}</strong>`;
}

function drawAccuracyScatter(
  canvas: HTMLCanvasElement,
  study: AccuracyStudyResult,
  localStudy?: AccuracyStudyResult | null,
): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const width = 920;
  const height = 340;
  canvas.width = width;
  canvas.height = height;

  const padL = 72;
  const padR = 26;
  const padT = 42;
  const padB = 46;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);

  const allPts: AccuracyStudyPoint[] = [
    ...study.points,
    ...(localStudy?.points ?? []),
  ].filter(
    (p) =>
      Number.isFinite(p.medianMs) &&
      Number.isFinite(p.primaryError) &&
      p.medianMs >= 0,
  );

  const maxX = Math.max(
    0.05,
    ...allPts.map((p) => p.medianMs),
  ) * 1.12;
  const rawMaxY = Math.max(
    study.primaryTolerance * 1.35,
    ...allPts.map((p) => Math.min(p.primaryError, study.primaryTolerance * 4)),
  );
  const maxY = rawMaxY * 1.1;

  const mapX = (ms: number) => padL + (Math.min(ms, maxX) / maxX) * plotW;
  const mapY = (err: number) =>
    padT + plotH - (Math.min(err, maxY) / maxY) * plotH;

  // Gridlines
  ctx.strokeStyle = "#e2e8f0";
  ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i++) {
    const gy = padT + (plotH * i) / 4;
    ctx.beginPath();
    ctx.moveTo(padL, gy);
    ctx.lineTo(padL + plotW, gy);
    ctx.stroke();

    const yVal = maxY * (1 - i / 4);
    ctx.fillStyle = "#475569";
    ctx.font = "500 11px 'JetBrains Mono', monospace";
    ctx.textAlign = "right";
    ctx.fillText(yVal.toFixed(yVal < 1 ? 3 : 1), padL - 8, gy + 4);
  }
  for (let i = 0; i <= 4; i++) {
    const gx = padL + (plotW * i) / 4;
    ctx.beginPath();
    ctx.moveTo(gx, padT);
    ctx.lineTo(gx, padT + plotH);
    ctx.stroke();

    const xVal = (maxX * i) / 4;
    ctx.fillStyle = "#475569";
    ctx.font = "500 11px 'JetBrains Mono', monospace";
    ctx.textAlign = "center";
    ctx.fillText(`${xVal.toFixed(xVal < 1 ? 3 : 2)} ms`, gx, padT + plotH + 18);
  }

  // Tolerance dashed line
  const tolY = mapY(study.primaryTolerance);
  ctx.save();
  ctx.strokeStyle = "#dc2626";
  ctx.setLineDash([6, 4]);
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(padL, tolY);
  ctx.lineTo(padL + plotW, tolY);
  ctx.stroke();
  ctx.restore();
  ctx.fillStyle = "#b91c1c";
  ctx.font = "600 11px Inter, Arial, sans-serif";
  ctx.textAlign = "right";
  ctx.fillText(
    `Tolerance <= ${study.primaryTolerance} ${study.primaryErrorUnit}`,
    padL + plotW - 4,
    tolY - 6,
  );

  // Pareto frontier polyline
  const paretoPts = study.points
    .filter((p) => p.onParetoFrontier && Number.isFinite(p.medianMs) && Number.isFinite(p.primaryError))
    .sort((a, b) => a.medianMs - b.medianMs);
  if (paretoPts.length >= 2) {
    ctx.save();
    ctx.strokeStyle = "#0f172a";
    ctx.setLineDash([3, 3]);
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    paretoPts.forEach((p, idx) => {
      const px = mapX(p.medianMs);
      const py = mapY(p.primaryError);
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.stroke();
    ctx.restore();
  }

  // Draw published points (circle = PASS, X + ring = FAIL)
  const drawPointSet = (pts: AccuracyStudyPoint[], isLocal: boolean) => {
    for (const p of pts) {
      if (!Number.isFinite(p.medianMs) || !Number.isFinite(p.primaryError)) {
        continue;
      }
      const x = mapX(p.medianMs);
      const y = mapY(p.primaryError);
      const color = ENGINE_COLORS[p.engineId] ?? "#334155";
      if (p.passed) {
        ctx.beginPath();
        ctx.arc(x, y, isLocal ? 7 : 5.5, 0, Math.PI * 2);
        if (isLocal) {
          ctx.strokeStyle = color;
          ctx.lineWidth = 2.5;
          ctx.stroke();
        } else {
          ctx.fillStyle = color;
          ctx.fill();
          if (p.onParetoFrontier) {
            ctx.strokeStyle = "#0f172a";
            ctx.lineWidth = 1.5;
            ctx.stroke();
          }
        }
      } else {
        // Distinct failed/excluded X marker with red halo
        ctx.save();
        ctx.strokeStyle = "#b91c1c";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(x - 5, y - 5);
        ctx.lineTo(x + 5, y + 5);
        ctx.moveTo(x + 5, y - 5);
        ctx.lineTo(x - 5, y + 5);
        ctx.stroke();
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.25;
        ctx.strokeRect(x - 6, y - 6, 12, 12);
        ctx.restore();
      }
    }
  };

  drawPointSet(study.points, false);
  if (localStudy) drawPointSet(localStudy.points, true);

  // Legend
  const engines = Array.from(new Set(study.points.map((p) => p.engineId)));
  let lx = padL;
  ctx.textAlign = "left";
  ctx.font = "600 11px Inter, Arial, sans-serif";
  for (const eid of engines) {
    ctx.fillStyle = ENGINE_COLORS[eid];
    ctx.beginPath();
    ctx.arc(lx + 5, 18, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#1e293b";
    ctx.fillText(ADAPTER_DESCRIPTORS[eid].name, lx + 14, 22);
    lx += 105;
  }
  ctx.fillStyle = "#0f172a";
  ctx.fillText("● PASS   ✕ FAIL/Excluded   ◯ Local Rerun", lx + 8, 22);

  // Axis labels
  ctx.fillStyle = "#334155";
  ctx.font = "600 12px Inter, Arial, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("Median Step Latency (ms/step, lower is faster)", padL + plotW / 2, height - 8);
  ctx.save();
  ctx.translate(16, padT + plotH / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.fillText(`${study.primaryErrorLabel} (${study.primaryErrorUnit})`, 0, 0);
  ctx.restore();
}

function drawScalingCurves(
  canvas: HTMLCanvasElement,
  study: ScalingStudyResult,
  localStudy?: ScalingStudyResult | null,
): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const width = 920;
  const height = 340;
  canvas.width = width;
  canvas.height = height;

  const padL = 72;
  const padR = 26;
  const padT = 42;
  const padB = 46;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);

  const allPts = [...study.points, ...(localStudy?.points ?? [])].filter(
    (p) => Number.isFinite(p.medianMs) && p.bodyCount > 0,
  );
  const maxX = Math.max(100, ...allPts.map((p) => p.bodyCount)) * 1.05;
  const maxY = Math.max(10, ...allPts.map((p) => p.medianMs)) * 1.1;

  const mapX = (n: number) => padL + (n / maxX) * plotW;
  const mapY = (ms: number) => padT + plotH - (Math.min(ms, maxY) / maxY) * plotH;

  // Horizontal grid + labels
  ctx.strokeStyle = "#e2e8f0";
  ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i++) {
    const gy = padT + (plotH * i) / 4;
    ctx.beginPath();
    ctx.moveTo(padL, gy);
    ctx.lineTo(padL + plotW, gy);
    ctx.stroke();
    const yVal = maxY * (1 - i / 4);
    ctx.fillStyle = "#475569";
    ctx.font = "500 11px 'JetBrains Mono', monospace";
    ctx.textAlign = "right";
    ctx.fillText(`${yVal.toFixed(1)} ms`, padL - 8, gy + 4);
  }

  for (const n of study.bodyCounts) {
    const gx = mapX(n);
    ctx.strokeStyle = "#f1f5f9";
    ctx.beginPath();
    ctx.moveTo(gx, padT);
    ctx.lineTo(gx, padT + plotH);
    ctx.stroke();
    ctx.fillStyle = "#475569";
    ctx.font = "500 10px 'JetBrains Mono', monospace";
    ctx.textAlign = "center";
    ctx.fillText(String(n), gx, padT + plotH + 16);
  }

  // Budget threshold lines (2ms, 4ms, 8ms)
  const budgetColors: Record<number, string> = {
    2: "#16a34a",
    4: "#d97706",
    8: "#dc2626",
  };
  for (const bMs of study.budgetsMs) {
    if (bMs > maxY) continue;
    const by = mapY(bMs);
    ctx.save();
    ctx.strokeStyle = budgetColors[bMs] ?? "#64748b";
    ctx.setLineDash([6, 4]);
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(padL, by);
    ctx.lineTo(padL + plotW, by);
    ctx.stroke();
    ctx.restore();
    ctx.fillStyle = budgetColors[bMs] ?? "#64748b";
    ctx.font = "600 10px Inter, Arial, sans-serif";
    ctx.textAlign = "right";
    ctx.fillText(`${bMs} ms budget`, padL + plotW - 4, by - 4);
  }

  const engines = Array.from(new Set(study.points.map((p) => p.engineId)));
  const drawSeries = (target: ScalingStudyResult, dashed: boolean) => {
    for (const eid of engines) {
      const pts = target.points
        .filter((p) => p.engineId === eid && Number.isFinite(p.medianMs))
        .sort((a, b) => a.bodyCount - b.bodyCount);
      if (pts.length === 0) continue;
      const color = ENGINE_COLORS[eid];
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = dashed ? 2 : 2.2;
      if (dashed) ctx.setLineDash([4, 3]);
      ctx.beginPath();
      pts.forEach((p, idx) => {
        const px = mapX(p.bodyCount);
        const py = mapY(p.medianMs);
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.stroke();
      ctx.restore();

      for (const p of pts) {
        const px = mapX(p.bodyCount);
        const py = mapY(p.medianMs);
        if (p.passed) {
          ctx.beginPath();
          ctx.arc(px, py, dashed ? 5.5 : 4, 0, Math.PI * 2);
          if (dashed) {
            ctx.strokeStyle = color;
            ctx.lineWidth = 2;
            ctx.stroke();
          } else {
            ctx.fillStyle = color;
            ctx.fill();
          }
        } else {
          ctx.strokeStyle = "#b91c1c";
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(px - 4, py - 4);
          ctx.lineTo(px + 4, py + 4);
          ctx.moveTo(px + 4, py - 4);
          ctx.lineTo(px - 4, py + 4);
          ctx.stroke();
        }
      }
    }
  };

  drawSeries(study, false);
  if (localStudy) drawSeries(localStudy, true);

  // Legend
  let lx = padL;
  ctx.textAlign = "left";
  ctx.font = "600 11px Inter, Arial, sans-serif";
  for (const eid of engines) {
    ctx.fillStyle = ENGINE_COLORS[eid];
    ctx.fillRect(lx, 13, 12, 10);
    ctx.fillStyle = "#1e293b";
    ctx.fillText(ADAPTER_DESCRIPTORS[eid].name, lx + 16, 22);
    lx += 110;
  }
  ctx.fillStyle = "#475569";
  ctx.fillText("Solid: Published · Dashed: Local Rerun", lx + 8, 22);

  // Axis labels
  ctx.fillStyle = "#334155";
  ctx.font = "600 12px Inter, Arial, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("Active Dynamic Bodies (N)", padL + plotW / 2, height - 8);
  ctx.save();
  ctx.translate(16, padT + plotH / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.fillText("Median Step Latency (ms/step)", 0, 0);
  ctx.restore();
}

export class StudiesViewController {
  private readonly root: HTMLElement;
  private publishedDataset: StudyDatasetV1 | null = null;
  private localOverlay: StudyDatasetV1 | null = null;
  private activeStudyId = ALL_STUDY_CATALOG[0]?.id ?? "accuracy-heavy-stack";
  private isLoading = false;
  private isRerunning = false;
  private onEnginesMutated?: () => void;

  constructor(root: HTMLElement, opts?: { onEnginesMutated?: () => void }) {
    this.root = root;
    this.onEnginesMutated = opts?.onEnginesMutated;
  }

  getState() {
    return {
      datasetLoaded: this.publishedDataset !== null,
      activeStudyId: this.activeStudyId,
      studyCount: ALL_STUDY_CATALOG.length,
      hasLocalOverlay: this.localOverlay !== null,
    };
  }

  async ensureLoaded(studyId?: string): Promise<void> {
    if (studyId && ALL_STUDY_CATALOG.some((s) => s.id === studyId)) {
      this.activeStudyId = studyId;
    }
    if (!this.publishedDataset && !this.isLoading) {
      this.isLoading = true;
      this.root.innerHTML = `<p class="mono-dim">Loading published reference study dataset…</p>`;
      try {
        const res = await fetch(
          resolveSiteUrl("data/studies/reference-dataset.json"),
        );
        if (!res.ok) {
          throw new Error(`HTTP ${res.status} fetching reference-dataset.json`);
        }
        this.publishedDataset = (await res.json()) as StudyDatasetV1;
      } catch (err) {
        this.root.innerHTML = `<div class="status-banner">Could not load published study dataset: ${escapeHtml((err as Error).message)}</div>`;
        this.isLoading = false;
        return;
      }
      this.isLoading = false;
    }
    this.render();
  }

  async rerunLocally(
    studyId?: string,
    opts?: { engines?: EngineId[]; quick?: boolean; trials?: number },
  ): Promise<StudyDatasetV1 | null> {
    if (studyId && ALL_STUDY_CATALOG.some((s) => s.id === studyId)) {
      this.activeStudyId = studyId;
    }
    if (!this.publishedDataset) {
      await this.ensureLoaded(this.activeStudyId);
    }
    if (this.isRerunning) return this.localOverlay;
    this.isRerunning = true;
    const statusEl = this.root.querySelector<HTMLElement>("#studies-rerun-status");
    if (statusEl) {
      statusEl.hidden = false;
      statusEl.textContent = `Running local study "${this.activeStudyId}" in browser…`;
    }
    try {
      const mod = await import("../../studies/runner.js");
      const dataset = await mod.runStudies({
        studyIds: [this.activeStudyId],
        engines: opts?.engines,
        quick: opts?.quick ?? true,
        trials: opts?.trials ?? 1,
        seed: 1,
        onProgress: (ev) => {
          if (statusEl) {
            statusEl.textContent = `[${ev.completedUnits}/${ev.totalUnits}] ${ev.detail}`;
          }
        },
      });
      this.localOverlay = dataset;
      this.onEnginesMutated?.();
      this.render();
      return dataset;
    } catch (err) {
      if (statusEl) {
        statusEl.hidden = false;
        statusEl.textContent = `Local rerun error: ${(err as Error).message}`;
      }
      throw err;
    } finally {
      this.isRerunning = false;
    }
  }

  private render(): void {
    const pub = this.publishedDataset;
    if (!pub) return;

    const optionsHtml = ALL_STUDY_CATALOG.map(
      (entry) =>
        `<option value="${escapeHtml(entry.id)}" ${entry.id === this.activeStudyId ? "selected" : ""}>[${entry.kind.toUpperCase()}] ${escapeHtml(entry.title)}</option>`,
    ).join("");

    const activeAcc = pub.accuracyStudies.find((s) => s.id === this.activeStudyId);
    const localAcc = this.localOverlay?.accuracyStudies.find(
      (s) => s.id === this.activeStudyId,
    );
    const activeScale = pub.scalingStudies.find((s) => s.id === this.activeStudyId);
    const localScale = this.localOverlay?.scalingStudies.find(
      (s) => s.id === this.activeStudyId,
    );

    let detailHtml = "";

    if (activeAcc) {
      const rows = activeAcc.points
        .map((pt) => {
          const badgeCls = pt.passed
            ? "badge-pass"
            : pt.status === "unsupported"
              ? "badge-warn"
              : "badge-fail";
          return `
            <tr data-study-engine="${escapeHtml(pt.engineId)}" data-study-status="${escapeHtml(pt.status)}">
              <td><strong>${escapeHtml(pt.engineName)}</strong></td>
              <td><code>${escapeHtml(pt.rungLabel)}</code></td>
              <td class="mono">${Number.isFinite(pt.medianMs) ? pt.medianMs.toFixed(4) : "—"} ms</td>
              <td class="mono">${Number.isFinite(pt.primaryError) ? pt.primaryError.toFixed(4) : "—"} ${escapeHtml(activeAcc.primaryErrorUnit)}</td>
              <td><span class="badge ${badgeCls}">${escapeHtml(pt.status)}</span></td>
              <td class="mono">${pt.rank !== null ? `#${pt.rank}` : "Excluded"}</td>
              <td>${pt.onParetoFrontier ? `<span class="badge badge-pass">Pareto</span>` : `<span class="mono-dim">—</span>`}</td>
            </tr>
          `;
        })
        .join("");

      detailHtml = `
        <div class="studies-summary-bar">
          <div>
            <h3>${escapeHtml(activeAcc.title)}</h3>
            <p>${escapeHtml(activeAcc.summary)}</p>
          </div>
          <span class="mono-dim">Published commit ${escapeHtml(pub.build.gitCommit.slice(0, 8))} · ${pub.trials} trials · seed ${pub.seed}</span>
        </div>
        <div class="bench-chart-card">
          <canvas id="studies-chart" width="920" height="340"></canvas>
          <p class="bench-chart-note">
            Every tested setting is plotted, including rungs that fail tolerance (red ✕). Only passing points qualify for Pareto frontier and speed rankings.
          </p>
        </div>
        <div class="table-wrap studies-table-wrap">
          <table class="bench-table">
            <thead>
              <tr>
                <th>Engine</th>
                <th>Solver Rung</th>
                <th>Median ms/step</th>
                <th>${escapeHtml(activeAcc.primaryErrorLabel)}</th>
                <th>Status</th>
                <th>Rank</th>
                <th>Frontier</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      `;
    } else if (activeScale) {
      const budgetRows = pub.engines
        .map((eid) => {
          const b = activeScale.budgetsByEngine[eid];
          const localB = localScale?.budgetsByEngine[eid];
          return `
            <tr data-budget-engine="${escapeHtml(eid)}">
              <td><strong>${escapeHtml(ADAPTER_DESCRIPTORS[eid].name)}</strong></td>
              <td>${formatBudgetCell(b?.budget2ms)}${localB ? ` <span class="mono-dim">(local: ${localB.budget2ms.sustainableBodies})</span>` : ""}</td>
              <td>${formatBudgetCell(b?.budget4ms)}${localB ? ` <span class="mono-dim">(local: ${localB.budget4ms.sustainableBodies})</span>` : ""}</td>
              <td>${formatBudgetCell(b?.budget8ms)}${localB ? ` <span class="mono-dim">(local: ${localB.budget8ms.sustainableBodies})</span>` : ""}</td>
              <td class="mono">${b?.maxTestedPassingBodies.toLocaleString() ?? "0"}</td>
              <td class="mono">${b && b.maxTestedMemoryBytes > 0 ? `${(b.maxTestedMemoryBytes / (1024 * 1024)).toFixed(2)} MB` : "—"}</td>
            </tr>
          `;
        })
        .join("");

      detailHtml = `
        <div class="studies-summary-bar">
          <div>
            <h3>${escapeHtml(activeScale.title)}</h3>
            <p>${escapeHtml(activeScale.summary)}</p>
          </div>
          <span class="mono-dim">Published commit ${escapeHtml(pub.build.gitCommit.slice(0, 8))} · ${pub.trials} trials · seed ${pub.seed}</span>
        </div>
        <div class="bench-chart-card">
          <canvas id="studies-chart" width="920" height="340"></canvas>
          <p class="bench-chart-note">
            Horizontal dashed lines mark 2 ms, 4 ms, and 8 ms physics frame budgets. Budgets never extrapolate beyond the maximum tested passing body count.
          </p>
        </div>
        <h4>Sustainable Passing Body Count by Frame Budget</h4>
        <div class="table-wrap studies-table-wrap">
          <table class="bench-table" id="studies-budget-table">
            <thead>
              <tr>
                <th>Engine</th>
                <th>2 ms Budget</th>
                <th>4 ms Budget</th>
                <th>8 ms Budget</th>
                <th>Max Tested Passing</th>
                <th>Peak Memory</th>
              </tr>
            </thead>
            <tbody>${budgetRows}</tbody>
          </table>
        </div>
      `;
    } else if (this.activeStudyId === "simd-parity" && pub.simdStudy) {
      const simd = pub.simdStudy;
      const rows = simd.cases
        .map(
          (c) => `
          <tr>
            <td><strong>${escapeHtml(c.title)}</strong></td>
            <td class="mono">${c.bodyCount}</td>
            <td class="mono">${c.simdMedianMs.toFixed(4)} ms</td>
            <td class="mono">${c.scalarMedianMs.toFixed(4)} ms</td>
            <td class="mono"><strong>${c.speedupRatio.toFixed(2)}×</strong></td>
            <td class="mono">${c.maxPositionDiffM.toExponential(2)} m</td>
            <td><span class="badge ${c.passed ? "badge-pass" : "badge-fail"}">${c.passed ? "PASS" : "FAIL"}</span></td>
          </tr>
        `,
        )
        .join("");
      detailHtml = `
        <div class="studies-summary-bar">
          <div>
            <h3>${escapeHtml(simd.title)}</h3>
            <p>${escapeHtml(simd.summary)}</p>
          </div>
          <a class="pill-btn" href="${resolveSiteUrl(simd.runnableHref)}">Inspect in Build Compare →</a>
        </div>
        <div class="table-wrap studies-table-wrap">
          <table class="bench-table">
            <thead>
              <tr>
                <th>Workload</th>
                <th>Bodies</th>
                <th>SIMD128 Median</th>
                <th>Scalar Median</th>
                <th>Speedup</th>
                <th>Max Pos Diff</th>
                <th>Parity</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
        <p class="mono-dim">SIMD WASM SHA-256: ${escapeHtml(simd.wasmSimdSha256.slice(0, 16))}… · Scalar WASM SHA-256: ${escapeHtml(simd.wasmScalarSha256.slice(0, 16))}…</p>
      `;
    } else if (this.activeStudyId === "krb-ablation" && pub.krbStudy) {
      const krb = pub.krbStudy;
      const rows = krb.cases
        .map(
          (c) => `
          <tr>
            <td><strong>${escapeHtml(c.title)}</strong></td>
            <td class="mono">${c.krbOnPeakEnergyRatio.toFixed(4)}</td>
            <td class="mono">${c.krbOffPeakEnergyRatio.toFixed(4)}</td>
            <td class="mono">${c.krbOnMedianMs.toFixed(4)} ms</td>
            <td class="mono">${c.krbOffMedianMs.toFixed(4)} ms</td>
            <td class="mono">${c.krbOverheadPct >= 0 ? "+" : ""}${c.krbOverheadPct.toFixed(1)}%</td>
            <td><span class="badge ${c.krbOnPassed ? "badge-pass" : "badge-fail"}">ON: ${c.krbOnPassed ? "PASS" : "FAIL"}</span></td>
          </tr>
        `,
        )
        .join("");
      detailHtml = `
        <div class="studies-summary-bar">
          <div>
            <h3>${escapeHtml(krb.title)}</h3>
            <p>${escapeHtml(krb.summary)}</p>
          </div>
          <a class="pill-btn" href="${resolveSiteUrl(krb.runnableHref)}">Run Same-Binary KRB Ablation →</a>
        </div>
        <div class="table-wrap studies-table-wrap">
          <table class="bench-table">
            <thead>
              <tr>
                <th>Scenario</th>
                <th>KRB ON Peak E/E₀</th>
                <th>KRB OFF Peak E/E₀</th>
                <th>KRB ON ms/step</th>
                <th>KRB OFF ms/step</th>
                <th>Overhead</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
        <p class="mono-dim">Same-binary verified: ${String(krb.sameBinaryVerified)} · ST WASM SHA-256: ${escapeHtml(krb.wasmSha256.slice(0, 16))}…</p>
      `;
    }

    const pubJsonUrl = resolveSiteUrl("data/studies/reference-dataset.json");
    const pubCsvUrl = resolveSiteUrl("data/studies/reference-dataset.csv");

    this.root.innerHTML = `
      <div class="bench-controls">
        <div class="bench-control-row">
          <label class="field">
            <span>Published Study</span>
            <select id="studies-select">${optionsHtml}</select>
          </label>
          <div class="playback-group">
            <button type="button" class="pill-btn pill-primary" id="studies-rerun-btn" ${this.isRerunning ? "disabled" : ""}>
              Rerun Selected Study Locally
            </button>
            <a class="pill-btn" href="${pubJsonUrl}" download="reference-dataset.json">Published JSON</a>
            <a class="pill-btn" href="${pubCsvUrl}" download="reference-dataset.csv">Published CSV</a>
            <button type="button" class="pill-btn" id="studies-dl-local-json" ${this.localOverlay ? "" : "disabled"}>Local JSON</button>
            <button type="button" class="pill-btn" id="studies-dl-local-csv" ${this.localOverlay ? "" : "disabled"}>Local CSV</button>
          </div>
        </div>
        <div id="studies-rerun-status" class="mono-dim" ${this.localOverlay ? "" : "hidden"}>
          ${this.localOverlay ? `Local browser rerun overlaid (${this.localOverlay.createdAt}).` : ""}
        </div>
      </div>
      ${detailHtml}
    `;

    const sel = this.root.querySelector<HTMLSelectElement>("#studies-select");
    if (sel) {
      sel.onchange = () => {
        this.activeStudyId = sel.value;
        this.render();
      };
    }

    const rerunBtn = this.root.querySelector<HTMLButtonElement>("#studies-rerun-btn");
    if (rerunBtn) {
      rerunBtn.onclick = () => {
        this.rerunLocally(this.activeStudyId, { quick: true, trials: 1 }).catch(
          (err) => console.error(err),
        );
      };
    }

    const dlLocalJson = this.root.querySelector<HTMLButtonElement>(
      "#studies-dl-local-json",
    );
    if (dlLocalJson) {
      dlLocalJson.onclick = () => {
        if (!this.localOverlay) return;
        triggerDownload(
          `gearbox3d-study-${this.activeStudyId}-local.json`,
          serializeStudyDatasetJson(this.localOverlay),
          "application/json",
        );
      };
    }

    const dlLocalCsv = this.root.querySelector<HTMLButtonElement>(
      "#studies-dl-local-csv",
    );
    if (dlLocalCsv) {
      dlLocalCsv.onclick = () => {
        if (!this.localOverlay) return;
        triggerDownload(
          `gearbox3d-study-${this.activeStudyId}-local.csv`,
          studyDatasetToCsv(this.localOverlay),
          "text/csv;charset=utf-8",
        );
      };
    }

    const chartCanvas =
      this.root.querySelector<HTMLCanvasElement>("#studies-chart");
    if (chartCanvas && activeAcc) {
      drawAccuracyScatter(chartCanvas, activeAcc, localAcc);
    } else if (chartCanvas && activeScale) {
      drawScalingCurves(chartCanvas, activeScale, localScale);
    }
  }
}
