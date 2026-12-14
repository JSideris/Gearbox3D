import { ENGINE_EVALUATIONS } from "../adapters/engine-evaluations.js";
import { ENGINE_IDS, disposeAllAdapters } from "../adapters/registry.js";
import type { EngineId } from "../adapters/types.js";
import type { BenchmarkSuiteOptions } from "../benchmarks/types.js";
import {
  BENCHMARK_WORKLOADS,
  getBenchmarkWorkload,
} from "../benchmarks/workloads/index.js";
import { initSiteNavigation } from "../shell/navigation.js";
import { FormalSuitePanel } from "./benchmarks/formal-suite-panel.js";
import {
  initReferencePanels,
  populateWorkloadSelectors,
} from "./benchmarks/reference-panels.js";
import { StudiesViewController } from "./benchmarks/studies-view.js";
import { VisualComparePanel } from "./benchmarks/visual-compare-panel.js";

function startBenchmarksPage(): void {
  const q = <T extends Element>(sel: string) => document.querySelector<T>(sel);

  const runtimeEl = q<HTMLElement>("#bench-runtime");
  const capBody = q<HTMLElement>("#bench-cap-body");
  const transEl = q<HTMLElement>("#bench-translation");
  const resultsRoot = q<HTMLElement>("#bench-results-root");
  const workloadFilterSel = q<HTMLSelectElement>("#bench-workload-filter");

  if (!runtimeEl || !capBody || !transEl || !resultsRoot || !workloadFilterSel) {
    return;
  }

  const profileSel = q<HTMLSelectElement>("#bench-profile");
  const cmpWorkloadSel = q<HTMLSelectElement>("#cmp-workload");
  const cmpProfileSel = q<HTMLSelectElement>("#cmp-profile");
  const formalPanelEl = q<HTMLElement>("#bench-formal-panel");
  const visualPanelEl = q<HTMLElement>("#bench-visual-panel");
  const studiesPanelEl = q<HTMLElement>("#bench-studies-panel");
  const studiesRoot = q<HTMLElement>("#bench-studies-root");
  const tabFormal = q<HTMLButtonElement>("#bench-tab-formal");
  const tabVisual = q<HTMLButtonElement>("#bench-tab-visual");
  const tabStudies = q<HTMLButtonElement>("#bench-tab-studies");

  populateWorkloadSelectors(workloadFilterSel, cmpWorkloadSel);

  const { renderRuntimeStrip } = initReferencePanels({
    runtimeEl,
    capBody,
    evalBody: q<HTMLElement>("#bench-eval-body"),
    transTabsEl: q<HTMLElement>("#bench-trans-tabs"),
    transEl,
    buildMetaEl: q<HTMLElement>("#bench-build-meta"),
  });

  let activeView: "formal" | "visual" | "studies" = "formal";
  const studiesController = studiesRoot
    ? new StudiesViewController(studiesRoot, {
        onEnginesMutated: () => renderRuntimeStrip(),
      })
    : null;

  const formalSuite = new FormalSuitePanel(
    {
      profileSel,
      modeSel: q<HTMLSelectElement>("#bench-mode"),
      workloadFilterSel,
      trialsInput: q<HTMLInputElement>("#bench-trials"),
      seedInput: q<HTMLInputElement>("#bench-seed"),
      runBtn: q<HTMLButtonElement>("#bench-run"),
      cancelBtn: q<HTMLButtonElement>("#bench-cancel"),
      dlJsonBtn: q<HTMLButtonElement>("#bench-download-json"),
      dlCsvBtn: q<HTMLButtonElement>("#bench-download-csv"),
      progressBox: q<HTMLElement>("#bench-progress"),
      progressLabel: q<HTMLElement>("#bench-progress-label"),
      progressOrder: q<HTMLElement>("#bench-progress-order"),
      progressFill: q<HTMLElement>("#bench-progress-fill"),
      statusBanner: q<HTMLElement>("#bench-status-banner"),
      resultsRoot,
      chartWrap: q<HTMLElement>("#bench-chart-wrap"),
      chartCanvas: q<HTMLCanvasElement>("#bench-summary-chart"),
    },
    {
      onBeforeRun: () => switchView("formal"),
      onEnginesMutated: () => renderRuntimeStrip(),
    },
  );

  const visualCompare = new VisualComparePanel(
    {
      cmpWorkloadSel,
      cmpProfileSel,
      cmpSeedInput: q<HTMLInputElement>("#cmp-seed"),
      cmpCameraSel: q<HTMLSelectElement>("#cmp-camera"),
      cmpStartBtn: q<HTMLButtonElement>("#cmp-start"),
      cmpPlayBtn: q<HTMLButtonElement>("#cmp-play"),
      cmpStep1Btn: q<HTMLButtonElement>("#cmp-step1"),
      cmpStep10Btn: q<HTMLButtonElement>("#cmp-step10"),
      cmpResetBtn: q<HTMLButtonElement>("#cmp-reset"),
      cmpGrid: q<HTMLElement>("#cmp-grid"),
    },
    {
      onBeforeStart: () => switchView("visual"),
      onEnginesMutated: () => renderRuntimeStrip(),
    },
  );

  function switchView(
    view: "formal" | "visual" | "studies",
    studyId?: string,
  ): void {
    activeView = view;
    if (view !== "visual") {
      // Never leave a live render loop running during formal timing or local study reruns!
      visualCompare.dispose();
    }
    if (formalPanelEl) formalPanelEl.hidden = view !== "formal";
    if (visualPanelEl) visualPanelEl.hidden = view !== "visual";
    if (studiesPanelEl) studiesPanelEl.hidden = view !== "studies";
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

  // Expose additive browser verification hook
  window.__gearboxBenchTest = {
    listWorkloadIds: () => BENCHMARK_WORKLOADS.map((w) => w.id),
    listEngineIds: () => [...ENGINE_IDS],
    getCapabilityRowsCount: () =>
      document.querySelectorAll("#bench-cap-body tr").length,
    runSuite: (opts?: BenchmarkSuiteOptions) => formalSuite.execute(opts),
    getLastReport: () => formalSuite.getLastReport(),
    getLastCsv: () => formalSuite.getLastCsv(),
    startVisualComparison: (opts) => visualCompare.start(opts),
    stepVisualComparison: (steps: number) => visualCompare.step(steps),
    getVisualResourceCounts: () => visualCompare.getResourceCounts(),
    dispose: () => {
      formalSuite.abort();
      visualCompare.dispose();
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
