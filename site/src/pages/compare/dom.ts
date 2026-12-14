import { listAllScenarioTags } from "../../compare/sweep-runner.js";
import type {
  BaselineManifestEntry,
  ComparisonMode,
  ComparisonSummary,
  IterationRungResult,
} from "../../compare/types.js";
import { getScenario, listScenarios } from "../../scenarios/registry.js";

export interface LocalBuildBlob {
  url: string;
  label: string;
  sha256: string;
}

export function qs<T extends HTMLElement>(
  sel: string,
  root: ParentNode = document,
): T {
  const el = root.querySelector<T>(sel);
  if (!el) throw new Error(`Missing required element ${sel} on /compare/`);
  return el;
}

export interface CompareDom {
  modeSel: HTMLSelectElement;
  sceneSel: HTMLSelectElement;
  presetSel: HTMLSelectElement;
  seedInput: HTMLInputElement;
  stepsInput: HTMLInputElement;
  baseBuildSel: HTMLSelectElement;
  candBuildSel: HTMLSelectElement;
  baseFileInput: HTMLInputElement;
  candFileInput: HTMLInputElement;
  candKrbSel: HTMLSelectElement;
  candVelInput: HTMLInputElement;
  candPosInput: HTMLInputElement;
  candDtInput: HTMLInputElement;
  candModeSel: HTMLSelectElement;
  applyBtn: HTMLButtonElement;
  ladderBtn: HTMLButtonElement;
  badgesEl: HTMLElement;

  verdictBanner: HTMLElement;
  verdictPill: HTMLElement;
  verdictTitle: HTMLElement;
  verdictDetail: HTMLElement;
  exportReproBtn: HTMLButtonElement;
  copyUrlBtn: HTMLButtonElement;

  viewSplitBtn: HTMLButtonElement;
  viewGhostBtn: HTMLButtonElement;
  cameraSel: HTMLSelectElement;
  playBtn: HTMLButtonElement;
  step1Btn: HTMLButtonElement;
  step10Btn: HTMLButtonElement;
  step100Btn: HTMLButtonElement;
  resetBtn: HTMLButtonElement;
  jumpFailBtn: HTMLButtonElement;
  scrubber: HTMLInputElement;
  stepReadout: HTMLElement;
  impulseBtn: HTMLButtonElement;
  gravityBtn: HTMLButtonElement;

  viewerContainer: HTMLElement;
  diffChartsContainer: HTMLElement;
  ladderCard: HTMLElement;
  ladderBody: HTMLElement;

  sweepSummaryEl: HTMLElement;
  sweepText: HTMLTextAreaElement;
  sweepFileInput: HTMLInputElement;
  sweepLoadBtn: HTMLButtonElement;
  sweepErrorEl: HTMLElement;
  sweepTagSel: HTMLSelectElement;
  sweepPresetsSel: HTMLSelectElement;
  sweepSeedsInput: HTMLInputElement;
  sweepRunBtn: HTMLButtonElement;
  sweepProgressEl: HTMLElement;
  sweepTbody: HTMLElement;
}

export function queryCompareDom(root: ParentNode = document): CompareDom {
  return {
    modeSel: qs<HTMLSelectElement>("#cmp-build-mode", root),
    sceneSel: qs<HTMLSelectElement>("#cmp-build-scene", root),
    presetSel: qs<HTMLSelectElement>("#cmp-build-preset", root),
    seedInput: qs<HTMLInputElement>("#cmp-build-seed", root),
    stepsInput: qs<HTMLInputElement>("#cmp-build-steps", root),
    baseBuildSel: qs<HTMLSelectElement>("#cmp-baseline-build", root),
    candBuildSel: qs<HTMLSelectElement>("#cmp-candidate-build", root),
    baseFileInput: qs<HTMLInputElement>("#cmp-baseline-file", root),
    candFileInput: qs<HTMLInputElement>("#cmp-candidate-file", root),
    candKrbSel: qs<HTMLSelectElement>("#cmp-cand-krb", root),
    candVelInput: qs<HTMLInputElement>("#cmp-cand-vel", root),
    candPosInput: qs<HTMLInputElement>("#cmp-cand-pos", root),
    candDtInput: qs<HTMLInputElement>("#cmp-cand-dt", root),
    candModeSel: qs<HTMLSelectElement>("#cmp-cand-mode", root),
    applyBtn: qs<HTMLButtonElement>("#cmp-apply-config", root),
    ladderBtn: qs<HTMLButtonElement>("#cmp-run-ladder", root),
    badgesEl: qs<HTMLElement>("#cmp-build-badges", root),

    verdictBanner: qs<HTMLElement>("#cmp-verdict-banner", root),
    verdictPill: qs<HTMLElement>("#cmp-verdict-pill", root),
    verdictTitle: qs<HTMLElement>("#cmp-verdict-title", root),
    verdictDetail: qs<HTMLElement>("#cmp-verdict-detail", root),
    exportReproBtn: qs<HTMLButtonElement>("#cmp-export-repro", root),
    copyUrlBtn: qs<HTMLButtonElement>("#cmp-copy-url", root),

    viewSplitBtn: qs<HTMLButtonElement>("#cmp-view-split", root),
    viewGhostBtn: qs<HTMLButtonElement>("#cmp-view-ghost", root),
    cameraSel: qs<HTMLSelectElement>("#cmp-build-camera", root),
    playBtn: qs<HTMLButtonElement>("#cmp-build-play", root),
    step1Btn: qs<HTMLButtonElement>("#cmp-build-step1", root),
    step10Btn: qs<HTMLButtonElement>("#cmp-build-step10", root),
    step100Btn: qs<HTMLButtonElement>("#cmp-build-step100", root),
    resetBtn: qs<HTMLButtonElement>("#cmp-build-reset", root),
    jumpFailBtn: qs<HTMLButtonElement>("#cmp-jump-first-fail", root),
    scrubber: qs<HTMLInputElement>("#cmp-build-scrubber", root),
    stepReadout: qs<HTMLElement>("#cmp-step-readout", root),
    impulseBtn: qs<HTMLButtonElement>("#cmp-action-impulse", root),
    gravityBtn: qs<HTMLButtonElement>("#cmp-action-gravity", root),

    viewerContainer: qs<HTMLElement>("#cmp-viewer-grid", root),
    diffChartsContainer: qs<HTMLElement>("#cmp-diff-charts", root),
    ladderCard: qs<HTMLElement>("#cmp-ladder-card", root),
    ladderBody: qs<HTMLElement>("#cmp-ladder-body", root),

    sweepSummaryEl: qs<HTMLElement>("#cmp-sweep-summary", root),
    sweepText: qs<HTMLTextAreaElement>("#cmp-sweep-text", root),
    sweepFileInput: qs<HTMLInputElement>("#cmp-sweep-file", root),
    sweepLoadBtn: qs<HTMLButtonElement>("#cmp-sweep-load", root),
    sweepErrorEl: qs<HTMLElement>("#cmp-sweep-error", root),
    sweepTagSel: qs<HTMLSelectElement>("#cmp-sweep-tag", root),
    sweepPresetsSel: qs<HTMLSelectElement>("#cmp-sweep-presets", root),
    sweepSeedsInput: qs<HTMLInputElement>("#cmp-sweep-seeds", root),
    sweepRunBtn: qs<HTMLButtonElement>("#cmp-sweep-run", root),
    sweepProgressEl: qs<HTMLElement>("#cmp-sweep-progress", root),
    sweepTbody: qs<HTMLElement>("#cmp-sweep-tbody", root),
  };
}

export function populateScenarioAndTagDropdowns(dom: CompareDom): void {
  const scenarios = listScenarios();
  dom.sceneSel.innerHTML = "";
  for (const sc of scenarios) {
    const opt = document.createElement("option");
    opt.value = sc.id;
    opt.textContent = `${sc.title} (${sc.id})`;
    dom.sceneSel.appendChild(opt);
  }
  dom.sceneSel.value = "spinning-oblique-bounce";
  syncPresetsForScenario(dom, dom.sceneSel.value);

  const tags = listAllScenarioTags();
  dom.sweepTagSel.innerHTML = `<option value="">All Tags (32 scenarios)</option>`;
  for (const tag of tags) {
    const opt = document.createElement("option");
    opt.value = tag;
    opt.textContent = tag;
    dom.sweepTagSel.appendChild(opt);
  }
  if (tags.includes("krb")) {
    dom.sweepTagSel.value = "krb";
  }
}

export function syncPresetsForScenario(
  dom: CompareDom,
  scenarioId: string,
  presetId?: string,
): void {
  const sc = getScenario(scenarioId);
  if (!sc) return;
  dom.presetSel.innerHTML = "";
  for (const p of sc.presets) {
    const opt = document.createElement("option");
    opt.value = p.id;
    opt.textContent = p.label;
    dom.presetSel.appendChild(opt);
  }
  const chosen =
    presetId && sc.presets.some((p) => p.id === presetId)
      ? presetId
      : sc.referencePresetId;
  dom.presetSel.value = chosen;
  const pObj = sc.presets.find((p) => p.id === chosen) ?? sc.presets[0];
  dom.seedInput.value = String(pObj.seed);
  dom.stepsInput.value = String(pObj.targetSteps);

  dom.cameraSel.innerHTML = "";
  const presets =
    sc.cameraPresets && sc.cameraPresets.length > 0
      ? sc.cameraPresets
      : [sc.camera];
  for (const cam of presets) {
    const opt = document.createElement("option");
    opt.value = cam.id;
    opt.textContent = cam.label;
    dom.cameraSel.appendChild(opt);
  }
}

export function populateBuildSelectors(
  dom: CompareDom,
  manifestEntries: readonly BaselineManifestEntry[],
  localBlobs: ReadonlyMap<string, LocalBuildBlob>,
): void {
  const prevBase = dom.baseBuildSel.value;
  const prevCand = dom.candBuildSel.value;
  const fill = (sel: HTMLSelectElement) => {
    sel.innerHTML = "";
    for (const entry of manifestEntries) {
      const opt = document.createElement("option");
      opt.value = entry.id;
      opt.textContent = entry.available
        ? entry.label
        : `${entry.label} [unavailable]`;
      sel.appendChild(opt);
    }
    for (const [id, blob] of localBlobs) {
      const opt = document.createElement("option");
      opt.value = id;
      opt.textContent = `Local: ${blob.label}`;
      sel.appendChild(opt);
    }
  };
  fill(dom.baseBuildSel);
  fill(dom.candBuildSel);
  if (prevBase) dom.baseBuildSel.value = prevBase;
  if (prevCand) dom.candBuildSel.value = prevCand;
}

export function applyModeUiDefaults(
  dom: CompareDom,
  mode: ComparisonMode,
): void {
  const showKnob = (name: string, visible: boolean) => {
    for (const el of document.querySelectorAll<HTMLElement>(
      `[data-knob="${name}"]`,
    )) {
      el.hidden = !visible;
    }
  };
  showKnob("krb", mode === "krb-ablation");
  showKnob("iters", mode === "iteration-sweep");
  showKnob("dt", mode === "timestep-sweep");
  showKnob("mode", mode === "thread-count");
  dom.ladderBtn.hidden = mode !== "iteration-sweep";

  if (
    mode === "krb-ablation" ||
    mode === "iteration-sweep" ||
    mode === "timestep-sweep"
  ) {
    dom.baseBuildSel.value = "current-simd";
    dom.candBuildSel.value = "current-simd";
  } else if (mode === "simd-vs-scalar") {
    dom.baseBuildSel.value = "current-simd";
    dom.candBuildSel.value = "current-scalar";
  } else if (mode === "release-vs-current") {
    dom.baseBuildSel.value = "pinned-baseline";
    dom.candBuildSel.value = "current-simd";
  } else if (mode === "thread-count") {
    dom.baseBuildSel.value = "current-simd";
    dom.candBuildSel.value = "current-simd";
    dom.candModeSel.value = "mt";
  }
}

export function renderComparisonStatus(
  dom: CompareDom,
  summary: ComparisonSummary,
  maxStep: number,
  activeIframeCount: number,
): void {
  const b = summary.baselineRuntime;
  const c = summary.candidateRuntime;
  dom.badgesEl.innerHTML = "";
  const addBadge = (text: string, cls = "badge") => {
    const span = document.createElement("span");
    span.className = cls;
    span.textContent = text;
    dom.badgesEl.appendChild(span);
  };
  addBadge(
    `Baseline: ${b.buildHash.slice(0, 10)} · ${b.actualMode.toUpperCase()} (${b.threads}t) · ${b.available ? "READY" : "UNAVAILABLE"}`,
  );
  addBadge(
    `Candidate: ${c.buildHash.slice(0, 10)} · ${c.actualMode.toUpperCase()} (${c.threads}t) · ${c.available ? "READY" : "UNAVAILABLE"}`,
  );
  addBadge(`COI: ${b.crossOriginIsolated ? "ON" : "OFF"}`);
  addBadge(`Isolated Iframes: ${activeIframeCount}`);
  if (summary.sameBinaryEnforced) {
    addBadge(
      summary.sameBinaryVerified
        ? "Same-Binary Verified"
        : "Same-Binary Unverified",
    );
  }
  if (summary.stepRatioDisclosure) {
    addBadge(
      `Aligned ${summary.stepRatioDisclosure.baselineStepsPerTick}:${summary.stepRatioDisclosure.candidateStepsPerTick}`,
    );
  }

  dom.verdictBanner.setAttribute("data-classification", summary.classification);
  dom.verdictPill.textContent = summary.classification;
  dom.verdictTitle.textContent = summary.reason;

  const details: string[] = [
    `Step ${summary.completedSteps}/${summary.targetSteps}`,
    `Max Δpos: ${summary.peakMaxPositionDiffM.toExponential(2)} m`,
    `Max Δorient: ${summary.peakMaxOrientationDiffDeg.toFixed(2)}°`,
    `First divergence: ${summary.firstDivergenceStep ?? "none"}`,
    `First failed invariant: ${summary.firstFailedInvariantStep ?? "none"}`,
  ];
  if (summary.candidateFailedIds.length > 0) {
    details.push(`Candidate failed: ${summary.candidateFailedIds.join(", ")}`);
  }
  if (summary.baselineFailedIds.length > 0) {
    details.push(`Baseline failed: ${summary.baselineFailedIds.join(", ")}`);
  }
  if (summary.stepRatioDisclosure) {
    details.push(summary.stepRatioDisclosure.note);
  }
  dom.verdictDetail.textContent = details.join(" · ");

  dom.scrubber.max = String(maxStep);
  dom.scrubber.value = String(maxStep);
  dom.stepReadout.textContent = `${maxStep} / ${maxStep}`;
  dom.jumpFailBtn.disabled = summary.firstFailedInvariantStep === null;
}

export function renderIterationLadderResults(
  dom: CompareDom,
  results: readonly IterationRungResult[],
): void {
  dom.ladderCard.hidden = false;
  dom.ladderBody.innerHTML = "";
  for (const r of results) {
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td><strong>${r.rung.label}</strong></td>
      <td class="mono">${r.classification}</td>
      <td>${r.candidatePassed ? "PASS" : "FAIL"}</td>
      <td class="mono">${r.firstFailedInvariantStep ?? "—"}</td>
      <td class="mono">${r.peakMaxPositionDiffM.toExponential(2)}</td>
      <td class="mono">${r.peakMaxMeasurementDiff.toExponential(2)}</td>
      <td class="mono">${r.meanPhysicsStepMs.toFixed(3)}</td>
    `;
    dom.ladderBody.appendChild(tr);
  }
}
