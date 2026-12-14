import { IframeRuntimeClient } from "../../compare/iframe-runtime-client.js";
import { parseSweepReport, runSweep } from "../../compare/sweep-runner.js";
import {
  isComparisonMode,
  type ComparisonMode,
  type ComparisonSummary,
  type DualComparisonRequest,
  type SweepCaseResult,
  type SweepReportV1,
} from "../../compare/types.js";
import type { WorldSolverOverrides } from "../../runner/scenario-runner.js";
import { getScenario } from "../../scenarios/registry.js";
import type { BuildCatalog } from "./config-and-builds.js";
import type { CompareDom } from "./dom.js";

export interface SweepPanelControllerOptions {
  dom: CompareDom;
  catalog: BuildCatalog;
  getCurrentRequest: () => DualComparisonRequest;
  onOpenComparison: (
    request: DualComparisonRequest,
    opts?: { autoJumpToFirstFailure?: boolean },
  ) => Promise<ComparisonSummary>;
}

export class SweepPanelController {
  private readonly dom: CompareDom;
  private readonly catalog: BuildCatalog;
  private readonly getCurrentRequest: () => DualComparisonRequest;
  private readonly onOpenComparison: (
    request: DualComparisonRequest,
    opts?: { autoJumpToFirstFailure?: boolean },
  ) => Promise<ComparisonSummary>;

  private loadedSweepReport: SweepReportV1 | null = null;

  constructor(opts: SweepPanelControllerOptions) {
    this.dom = opts.dom;
    this.catalog = opts.catalog;
    this.getCurrentRequest = opts.getCurrentRequest;
    this.onOpenComparison = opts.onOpenComparison;
  }

  loadSweepReport(input: string | SweepReportV1): SweepReportV1["summary"] {
    const parsed = parseSweepReport(input);
    if (!parsed.ok) {
      this.dom.sweepErrorEl.textContent = parsed.error;
      this.dom.sweepErrorEl.hidden = false;
      throw new Error(parsed.error);
    }
    this.dom.sweepErrorEl.hidden = true;
    this.loadedSweepReport = parsed.report;
    this.renderSweepReport(parsed.report);
    return parsed.report.summary;
  }

  renderSweepReport(report: SweepReportV1): void {
    const s = report.summary;
    this.dom.sweepSummaryEl.innerHTML = "";
    const addBadge = (txt: string) => {
      const b = document.createElement("span");
      b.className = "badge";
      b.textContent = txt;
      this.dom.sweepSummaryEl.appendChild(b);
    };
    addBadge(`${s.totalCases} cases`);
    addBadge(`${s.passedCases} passed`);
    if (s.failedCases > 0) addBadge(`${s.failedCases} failed`);
    if (s.regressionCases > 0) addBadge(`${s.regressionCases} regressions`);
    if (s.chaoticDivergenceCases > 0) {
      addBadge(`${s.chaoticDivergenceCases} chaotic`);
    }
    if (s.unavailableCases > 0) addBadge(`${s.unavailableCases} unavailable`);

    this.dom.sweepTbody.innerHTML = "";
    for (const c of report.cases) {
      const tr = document.createElement("tr");
      tr.setAttribute("data-case-id", c.caseId);

      const failedText =
        c.failedInvariants.length > 0
          ? c.failedInvariants.map((f) => `${f.id}@${f.step}`).join(", ")
          : c.errorMessage ?? "—";

      const tdCase = document.createElement("td");
      tdCase.innerHTML = `<strong>${c.scenarioTitle}</strong><div class="mono mono-dim">${c.caseId}</div>`;

      const tdStatus = document.createElement("td");
      const pill = document.createElement("span");
      pill.className = `cmp-status-pill cmp-status-${c.status}`;
      pill.textContent = c.status;
      tdStatus.appendChild(pill);

      const tdClass = document.createElement("td");
      tdClass.className = "mono";
      tdClass.textContent = c.classification ?? "single";

      const tdFail = document.createElement("td");
      tdFail.className = "mono";
      tdFail.textContent =
        c.firstFailureStep !== null ? String(c.firstFailureStep) : "—";

      const tdDiff = document.createElement("td");
      tdDiff.className = "mono";
      tdDiff.textContent = c.maxPositionDiffM.toExponential(2);

      const tdChecks = document.createElement("td");
      tdChecks.className = "mono";
      tdChecks.textContent = failedText;

      const tdAct = document.createElement("td");
      const actWrap = document.createElement("div");
      actWrap.className = "cmp-row-actions";

      const openBtn = document.createElement("button");
      openBtn.type = "button";
      openBtn.className = "pill-btn btn-xs pill-primary";
      openBtn.setAttribute("data-open-case", c.caseId);
      openBtn.textContent =
        c.firstFailureStep !== null
          ? "Open First Failure in Compare"
          : "Open in Compare";
      actWrap.appendChild(openBtn);

      const exLink = document.createElement("a");
      exLink.className = "pill-btn btn-xs";
      exLink.href =
        c.examplesReproLink ??
        `../examples/?scene=${encodeURIComponent(c.scenarioId)}&preset=${encodeURIComponent(c.presetId)}&seed=${c.seed}`;
      exLink.textContent = "Open in Examples";
      actWrap.appendChild(exLink);

      tdAct.appendChild(actWrap);
      tr.append(tdCase, tdStatus, tdClass, tdFail, tdDiff, tdChecks, tdAct);
      this.dom.sweepTbody.appendChild(tr);
    }
  }

  async openSweepCase(caseId: string): Promise<ComparisonSummary> {
    const report = this.loadedSweepReport;
    if (!report) {
      throw new Error("No sweep report is loaded.");
    }
    const found: SweepCaseResult | undefined = report.cases.find(
      (c) => c.caseId === caseId,
    );
    if (!found) {
      throw new Error(`Sweep case "${caseId}" not found.`);
    }

    const mode: ComparisonMode =
      found.compareQuery?.mode ??
      (found.compareMode !== "none"
        ? found.compareMode
        : found.presetId === "krb-off"
          ? "krb-ablation"
          : "release-vs-current");

    const baseId =
      found.compareQuery?.bBuild ??
      (mode === "release-vs-current" ? "pinned-baseline" : "current-simd");
    const candId =
      found.compareQuery?.cBuild ??
      (mode === "simd-vs-scalar" ? "current-scalar" : "current-simd");
    const candMode =
      found.compareQuery?.cMode ?? (mode === "thread-count" ? "mt" : "st");

    let candidateOverrides: WorldSolverOverrides | undefined =
      found.reproReport?.settings.worldOverrides
        ? { ...found.reproReport.settings.worldOverrides }
        : undefined;
    if (found.compareQuery?.cKrb !== undefined) {
      candidateOverrides = {
        ...(candidateOverrides ?? {}),
        hasKrb: found.compareQuery.cKrb,
      };
    }
    if (found.compareQuery?.cVel !== undefined) {
      candidateOverrides = {
        ...(candidateOverrides ?? {}),
        velocityIterations: found.compareQuery.cVel,
      };
    }
    if (found.compareQuery?.cPos !== undefined) {
      candidateOverrides = {
        ...(candidateOverrides ?? {}),
        positionIterations: found.compareQuery.cPos,
      };
    }

    const presetId =
      mode === "krb-ablation" && found.presetId === "krb-off"
        ? getScenario(found.scenarioId)?.referencePresetId ?? found.presetId
        : found.presetId;

    const req: DualComparisonRequest = {
      mode,
      scenarioId: found.scenarioId,
      presetId,
      seed: found.seed,
      targetSteps: found.firstFailureStep ?? found.targetSteps,
      baselineBuild: this.catalog.resolveBuildSpec(baseId, "st"),
      candidateBuild: this.catalog.resolveBuildSpec(candId, candMode),
      candidateDt: found.compareQuery?.cDt,
      candidateOverrides,
      actions: found.reproReport?.actions,
      pauseOnFirstFailure: found.firstFailureStep !== null,
    };

    return this.onOpenComparison(req, {
      autoJumpToFirstFailure: found.firstFailureStep !== null,
    });
  }

  async runInteractiveBrowserSweep(): Promise<void> {
    this.dom.sweepRunBtn.disabled = true;
    this.dom.sweepProgressEl.textContent = "Running sweep…";
    try {
      const tag = this.dom.sweepTagSel.value;
      const presets =
        this.dom.sweepPresetsSel.value === "all" ? "all" : "reference";
      const seeds = this.dom.sweepSeedsInput.value
        .split(",")
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isInteger(n) && n >= 0);

      const mode = isComparisonMode(this.dom.modeSel.value)
        ? this.dom.modeSel.value
        : "krb-ablation";
      const currentReq = this.getCurrentRequest();

      const report = await runSweep(
        {
          tags: tag ? [tag] : undefined,
          presets,
          seeds: seeds.length > 0 ? seeds : undefined,
          compareMode: mode,
          baselineBuild: currentReq.baselineBuild,
          candidateBuild: currentReq.candidateBuild,
          baselineOverrides: currentReq.baselineOverrides,
          candidateOverrides: currentReq.candidateOverrides,
          candidateDt: currentReq.candidateDt,
          siteBaseUrl: "../",
          onCaseProgress: ({ index, total, caseId, status }) => {
            this.dom.sweepProgressEl.textContent = `${index}/${total} ${caseId} (${status})`;
          },
        },
        {
          createClient: (side) => new IframeRuntimeClient(side),
        },
      );
      this.loadedSweepReport = report;
      this.renderSweepReport(report);
      this.dom.sweepProgressEl.textContent = `Done (${report.summary.totalCases} cases in ${(report.summary.durationMs / 1000).toFixed(1)}s)`;
    } catch (err) {
      this.dom.sweepErrorEl.textContent = (err as Error).message;
      this.dom.sweepErrorEl.hidden = false;
    } finally {
      this.dom.sweepRunBtn.disabled = false;
    }
  }
}
