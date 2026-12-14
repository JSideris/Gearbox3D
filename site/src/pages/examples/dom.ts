import type { LowerPanelTab } from "../../shell/url-state.js";

export interface ExamplesDom {
  // Required workbench elements
  workbench: HTMLElement;
  canvas: HTMLCanvasElement;
  searchInput: HTMLInputElement;
  categoriesEl: HTMLElement;
  scenarioListEl: HTMLElement;
  presetSelect: HTMLSelectElement;
  seedInput: HTMLInputElement;
  playBtn: HTMLButtonElement;
  step1Btn: HTMLButtonElement;
  step10Btn: HTMLButtonElement;
  resetBtn: HTMLButtonElement;
  titleEl: HTMLElement;
  summaryEl: HTMLElement;
  runtimeBadge: HTMLElement;
  statusEl: HTMLElement;
  telemetryEl: HTMLElement;
  invariantsEl: HTMLElement;
  chartsTabEl: HTMLElement;
  sourceTabEl: HTMLElement;
  timelineTabEl: HTMLElement;
  eventsTabEl: HTMLElement;
  bodyInspEl: HTMLElement;
  worldCtrlEl: HTMLElement;

  // Optional layout & drawer elements
  sidebarEl: HTMLElement | null;
  inspectorEl: HTMLElement | null;
  backdropEl: HTMLElement | null;
  toggleSidebarBtn: HTMLButtonElement | null;
  toggleInspectorBtn: HTMLButtonElement | null;
  closeSidebarBtn: HTMLButtonElement | null;
  closeInspectorBtn: HTMLButtonElement | null;
  collapseInspectorBtn: HTMLButtonElement | null;

  // Optional scenario & toolbar controls
  sceneSelect: HTMLSelectElement | null;
  randomSeedBtn: HTMLButtonElement | null;
  cameraSelect: HTMLSelectElement | null;
  copyLinkBtn: HTMLButtonElement | null;
  step100Btn: HTMLButtonElement | null;
  speedSelect: HTMLSelectElement | null;
  followBtn: HTMLButtonElement | null;
  fullscreenBtn: HTMLButtonElement | null;
  exitFullscreenBtn: HTMLButtonElement | null;

  // Optional manipulator inputs
  toolStrengthInput: HTMLInputElement | null;
  spawnShapeSelect: HTMLSelectElement | null;
  spawnNowBtn: HTMLButtonElement | null;

  // Optional overlay checkboxes
  axesCheck: HTMLInputElement | null;
  wireCheck: HTMLInputElement | null;
  jointsCheck: HTMLInputElement | null;
  waterCheck: HTMLInputElement | null;
  sleepTintCheck: HTMLInputElement | null;
  gridCheck: HTMLInputElement | null;
  ovContactsCheck: HTMLInputElement | null;
  ovIslandsCheck: HTMLInputElement | null;
  ovBvhCheck: HTMLInputElement | null;
  ovInertiaCheck: HTMLInputElement | null;
  ovBuoyancyCheck: HTMLInputElement | null;
  ovAeroCheck: HTMLInputElement | null;

  // Optional Phase 3 regression, rewind & reproduction controls
  pauseOnFailCheck: HTMLInputElement | null;
  stepBack1Btn: HTMLButtonElement | null;
  stepBack10Btn: HTMLButtonElement | null;
  rewindSlider: HTMLInputElement | null;
  rewindStatus: HTMLElement | null;
  resumeReplayBtn: HTMLButtonElement | null;
  returnLiveBtn: HTMLButtonElement | null;
  exportReproJsonBtn: HTMLButtonElement | null;
  copyReproUrlBtn: HTMLButtonElement | null;
  importReproBtn: HTMLButtonElement | null;
  importDrawer: HTMLElement | null;
  importText: HTMLTextAreaElement | null;
  importFile: HTMLInputElement | null;
  importApplyBtn: HTMLButtonElement | null;
  importError: HTMLElement | null;
  failureBanner: HTMLElement | null;

  // Optional status & badges
  banner: HTMLElement | null;
  refBadge: HTMLElement | null;
  invSummaryEl: HTMLElement | null;

  // Button collections
  modeButtons: HTMLButtonElement[];
  toolButtons: HTMLButtonElement[];
  lowerTabButtons: HTMLButtonElement[];
  inspTabButtons: HTMLButtonElement[];
}

export function queryExamplesDom(root: Document = document): ExamplesDom | null {
  const workbench = root.querySelector<HTMLElement>("#ex-workbench");
  const sidebarEl = root.querySelector<HTMLElement>("#ex-sidebar");
  const inspectorEl = root.querySelector<HTMLElement>("#ex-inspector");
  const backdropEl = root.querySelector<HTMLElement>("#ex-drawer-backdrop");
  const toggleSidebarBtn =
    root.querySelector<HTMLButtonElement>("#ex-toggle-sidebar");
  const toggleInspectorBtn = root.querySelector<HTMLButtonElement>(
    "#ex-toggle-inspector",
  );
  const closeSidebarBtn =
    root.querySelector<HTMLButtonElement>("#ex-close-sidebar");
  const closeInspectorBtn = root.querySelector<HTMLButtonElement>(
    "#ex-close-inspector",
  );
  const collapseInspectorBtn = root.querySelector<HTMLButtonElement>(
    "#ex-collapse-inspector",
  );

  const searchInput = root.querySelector<HTMLInputElement>("#ex-search");
  const categoriesEl = root.querySelector<HTMLElement>("#ex-categories");
  const scenarioListEl = root.querySelector<HTMLElement>("#ex-scenario-list");
  const sceneSelect = root.querySelector<HTMLSelectElement>("#ex-scene");

  const canvas = root.querySelector<HTMLCanvasElement>("#ex-canvas");
  const presetSelect = root.querySelector<HTMLSelectElement>("#ex-preset");
  const seedInput = root.querySelector<HTMLInputElement>("#ex-seed");
  const randomSeedBtn =
    root.querySelector<HTMLButtonElement>("#ex-randomize-seed");
  const cameraSelect =
    root.querySelector<HTMLSelectElement>("#ex-camera-preset");
  const copyLinkBtn = root.querySelector<HTMLButtonElement>("#ex-copy-link");

  const playBtn = root.querySelector<HTMLButtonElement>("#ex-play");
  const step1Btn = root.querySelector<HTMLButtonElement>("#ex-step1");
  const step10Btn = root.querySelector<HTMLButtonElement>("#ex-step10");
  const step100Btn = root.querySelector<HTMLButtonElement>("#ex-step100");
  const speedSelect = root.querySelector<HTMLSelectElement>("#ex-speed");
  const resetBtn = root.querySelector<HTMLButtonElement>("#ex-reset");

  const followBtn = root.querySelector<HTMLButtonElement>("#ex-follow");
  const fullscreenBtn = root.querySelector<HTMLButtonElement>("#ex-fullscreen");
  const exitFullscreenBtn =
    root.querySelector<HTMLButtonElement>("#ex-exit-fullscreen");

  const toolStrengthInput =
    root.querySelector<HTMLInputElement>("#ex-tool-strength");
  const spawnShapeSelect =
    root.querySelector<HTMLSelectElement>("#ex-spawn-shape");
  const spawnNowBtn = root.querySelector<HTMLButtonElement>("#ex-spawn-now");

  const axesCheck = root.querySelector<HTMLInputElement>("#ex-axes");
  const wireCheck = root.querySelector<HTMLInputElement>("#ex-wireframe");
  const jointsCheck = root.querySelector<HTMLInputElement>("#ex-joints");
  const waterCheck = root.querySelector<HTMLInputElement>("#ex-water");
  const sleepTintCheck = root.querySelector<HTMLInputElement>("#ex-sleep-tint");
  const gridCheck = root.querySelector<HTMLInputElement>("#ex-grid");
  const ovContactsCheck = root.querySelector<HTMLInputElement>("#ex-ov-contacts");
  const ovIslandsCheck = root.querySelector<HTMLInputElement>("#ex-ov-islands");
  const ovBvhCheck = root.querySelector<HTMLInputElement>("#ex-ov-bvh");
  const ovInertiaCheck = root.querySelector<HTMLInputElement>("#ex-ov-inertia");
  const ovBuoyancyCheck = root.querySelector<HTMLInputElement>("#ex-ov-buoyancy");
  const ovAeroCheck = root.querySelector<HTMLInputElement>("#ex-ov-aero");

  const pauseOnFailCheck = root.querySelector<HTMLInputElement>("#ex-pause-on-fail");
  const stepBack1Btn = root.querySelector<HTMLButtonElement>("#ex-step-back1");
  const stepBack10Btn = root.querySelector<HTMLButtonElement>("#ex-step-back10");
  const rewindSlider = root.querySelector<HTMLInputElement>("#ex-rewind-slider");
  const rewindStatus = root.querySelector<HTMLElement>("#ex-rewind-status");
  const resumeReplayBtn = root.querySelector<HTMLButtonElement>("#ex-resume-replay");
  const returnLiveBtn = root.querySelector<HTMLButtonElement>("#ex-return-live");
  const exportReproJsonBtn = root.querySelector<HTMLButtonElement>("#ex-export-repro-json");
  const copyReproUrlBtn = root.querySelector<HTMLButtonElement>("#ex-copy-repro-url");
  const importReproBtn = root.querySelector<HTMLButtonElement>("#ex-import-repro-btn");
  const importDrawer = root.querySelector<HTMLElement>("#ex-import-repro-drawer");
  const importText = root.querySelector<HTMLTextAreaElement>("#ex-import-repro-text");
  const importFile = root.querySelector<HTMLInputElement>("#ex-import-repro-file");
  const importApplyBtn = root.querySelector<HTMLButtonElement>("#ex-import-repro-apply");
  const importError = root.querySelector<HTMLElement>("#ex-import-repro-error");
  const failureBanner = root.querySelector<HTMLElement>("#ex-failure-banner");

  const banner = root.querySelector<HTMLElement>("#ex-banner");
  const titleEl = root.querySelector<HTMLElement>("#ex-title");
  const summaryEl = root.querySelector<HTMLElement>("#ex-summary");
  const refBadge = root.querySelector<HTMLElement>("#ex-ref-badge");
  const runtimeBadge = root.querySelector<HTMLElement>("#ex-runtime");
  const statusEl = root.querySelector<HTMLElement>("#ex-status");
  const telemetryEl = root.querySelector<HTMLElement>("#ex-telemetry");
  const invariantsEl = root.querySelector<HTMLElement>("#ex-invariants");
  const invSummaryEl = root.querySelector<HTMLElement>("#ex-inv-summary");

  const chartsTabEl = root.querySelector<HTMLElement>("#ex-tab-charts");
  const sourceTabEl = root.querySelector<HTMLElement>("#ex-tab-source");
  const timelineTabEl = root.querySelector<HTMLElement>("#ex-tab-timeline");
  const eventsTabEl = root.querySelector<HTMLElement>("#ex-tab-events");

  const bodyInspEl = root.querySelector<HTMLElement>("#ex-body-inspector");
  const worldCtrlEl = root.querySelector<HTMLElement>("#ex-world-controls");

  const modeButtons = Array.from(
    root.querySelectorAll<HTMLButtonElement>("[data-mode]"),
  );
  const toolButtons = Array.from(
    root.querySelectorAll<HTMLButtonElement>("[data-tool]"),
  );
  const lowerTabButtons = Array.from(
    root.querySelectorAll<HTMLButtonElement>("[data-tab]"),
  );
  const inspTabButtons = Array.from(
    root.querySelectorAll<HTMLButtonElement>("[data-insp-tab]"),
  );

  if (
    !workbench ||
    !canvas ||
    !searchInput ||
    !categoriesEl ||
    !scenarioListEl ||
    !presetSelect ||
    !seedInput ||
    !playBtn ||
    !step1Btn ||
    !step10Btn ||
    !resetBtn ||
    !titleEl ||
    !summaryEl ||
    !runtimeBadge ||
    !statusEl ||
    !telemetryEl ||
    !invariantsEl ||
    !chartsTabEl ||
    !sourceTabEl ||
    !timelineTabEl ||
    !eventsTabEl ||
    !bodyInspEl ||
    !worldCtrlEl
  ) {
    return null;
  }

  return {
    workbench,
    canvas,
    searchInput,
    categoriesEl,
    scenarioListEl,
    presetSelect,
    seedInput,
    playBtn,
    step1Btn,
    step10Btn,
    resetBtn,
    titleEl,
    summaryEl,
    runtimeBadge,
    statusEl,
    telemetryEl,
    invariantsEl,
    chartsTabEl,
    sourceTabEl,
    timelineTabEl,
    eventsTabEl,
    bodyInspEl,
    worldCtrlEl,
    sidebarEl,
    inspectorEl,
    backdropEl,
    toggleSidebarBtn,
    toggleInspectorBtn,
    closeSidebarBtn,
    closeInspectorBtn,
    collapseInspectorBtn,
    sceneSelect,
    randomSeedBtn,
    cameraSelect,
    copyLinkBtn,
    step100Btn,
    speedSelect,
    followBtn,
    fullscreenBtn,
    exitFullscreenBtn,
    toolStrengthInput,
    spawnShapeSelect,
    spawnNowBtn,
    axesCheck,
    wireCheck,
    jointsCheck,
    waterCheck,
    sleepTintCheck,
    gridCheck,
    ovContactsCheck,
    ovIslandsCheck,
    ovBvhCheck,
    ovInertiaCheck,
    ovBuoyancyCheck,
    ovAeroCheck,
    pauseOnFailCheck,
    stepBack1Btn,
    stepBack10Btn,
    rewindSlider,
    rewindStatus,
    resumeReplayBtn,
    returnLiveBtn,
    exportReproJsonBtn,
    copyReproUrlBtn,
    importReproBtn,
    importDrawer,
    importText,
    importFile,
    importApplyBtn,
    importError,
    failureBanner,
    banner,
    refBadge,
    invSummaryEl,
    modeButtons,
    toolButtons,
    lowerTabButtons,
    inspTabButtons,
  };
}

export interface WorkbenchChromeOptions {
  dom: ExamplesDom;
  onViewportResizeNeeded: () => void;
  onLowerTabChanged: (tab: LowerPanelTab, syncUrl: boolean) => void;
}

export class WorkbenchChrome {
  private readonly dom: ExamplesDom;
  private readonly onViewportResizeNeeded: () => void;
  private readonly onLowerTabChanged: (
    tab: LowerPanelTab,
    syncUrl: boolean,
  ) => void;

  constructor(options: WorkbenchChromeOptions) {
    this.dom = options.dom;
    this.onViewportResizeNeeded = options.onViewportResizeNeeded;
    this.onLowerTabChanged = options.onLowerTabChanged;

    this.bindChromeEvents();
  }

  closeDrawers(): void {
    const {
      sidebarEl,
      inspectorEl,
      toggleSidebarBtn,
      toggleInspectorBtn,
      backdropEl,
    } = this.dom;
    sidebarEl?.classList.remove("is-open");
    inspectorEl?.classList.remove("is-open");
    toggleSidebarBtn?.setAttribute("aria-expanded", "false");
    toggleInspectorBtn?.setAttribute("aria-expanded", "false");
    if (backdropEl) backdropEl.hidden = true;
  }

  openDrawer(which: "sidebar" | "inspector"): void {
    const {
      sidebarEl,
      inspectorEl,
      toggleSidebarBtn,
      toggleInspectorBtn,
      backdropEl,
    } = this.dom;
    this.closeDrawers();
    if (which === "sidebar") {
      sidebarEl?.classList.add("is-open");
      toggleSidebarBtn?.setAttribute("aria-expanded", "true");
    } else {
      inspectorEl?.classList.add("is-open");
      toggleInspectorBtn?.setAttribute("aria-expanded", "true");
    }
    if (backdropEl) backdropEl.hidden = false;
  }

  isFullscreen(): boolean {
    return this.dom.workbench.classList.contains("is-fullscreen");
  }

  setFullscreen(on: boolean): void {
    const { workbench, fullscreenBtn, exitFullscreenBtn } = this.dom;
    workbench.classList.toggle("is-fullscreen", on);
    fullscreenBtn?.setAttribute("aria-pressed", String(on));
    if (exitFullscreenBtn) exitFullscreenBtn.hidden = !on;
    requestAnimationFrame(() => {
      this.onViewportResizeNeeded();
    });
  }

  toggleFullscreen(): void {
    this.setFullscreen(!this.isFullscreen());
  }

  setLowerTab(tab: LowerPanelTab, syncUrl = true): void {
    const {
      lowerTabButtons,
      chartsTabEl,
      sourceTabEl,
      timelineTabEl,
      eventsTabEl,
    } = this.dom;
    for (const btn of lowerTabButtons) {
      btn.setAttribute("aria-selected", String(btn.dataset.tab === tab));
    }
    chartsTabEl.hidden = tab !== "charts";
    sourceTabEl.hidden = tab !== "source";
    timelineTabEl.hidden = tab !== "timeline";
    eventsTabEl.hidden = tab !== "events";
    this.onLowerTabChanged(tab, syncUrl);
  }

  private bindChromeEvents(): void {
    const {
      workbench,
      sidebarEl,
      inspectorEl,
      backdropEl,
      toggleSidebarBtn,
      toggleInspectorBtn,
      closeSidebarBtn,
      closeInspectorBtn,
      collapseInspectorBtn,
      fullscreenBtn,
      exitFullscreenBtn,
      lowerTabButtons,
      inspTabButtons,
      bodyInspEl,
      worldCtrlEl,
    } = this.dom;

    toggleSidebarBtn?.addEventListener("click", () => {
      if (sidebarEl?.classList.contains("is-open")) this.closeDrawers();
      else this.openDrawer("sidebar");
    });
    toggleInspectorBtn?.addEventListener("click", () => {
      if (inspectorEl?.classList.contains("is-open")) this.closeDrawers();
      else this.openDrawer("inspector");
    });
    closeSidebarBtn?.addEventListener("click", () => this.closeDrawers());
    closeInspectorBtn?.addEventListener("click", () => this.closeDrawers());
    backdropEl?.addEventListener("click", () => this.closeDrawers());

    collapseInspectorBtn?.addEventListener("click", () => {
      const collapsed = workbench.classList.toggle("inspector-collapsed");
      collapseInspectorBtn.textContent = collapsed
        ? "Show Inspector"
        : "Hide Inspector";
      collapseInspectorBtn.setAttribute("aria-expanded", String(!collapsed));
      requestAnimationFrame(() => {
        this.onViewportResizeNeeded();
      });
    });

    fullscreenBtn?.addEventListener("click", () => {
      this.toggleFullscreen();
    });
    exitFullscreenBtn?.addEventListener("click", () => {
      this.setFullscreen(false);
    });

    for (const btn of lowerTabButtons) {
      btn.addEventListener("click", () => {
        const t = btn.dataset.tab as LowerPanelTab | undefined;
        if (t) this.setLowerTab(t);
      });
    }

    for (const btn of inspTabButtons) {
      btn.addEventListener("click", () => {
        const t = btn.dataset.inspTab;
        if (!t) return;
        for (const b of inspTabButtons) {
          const active = b.dataset.inspTab === t;
          b.setAttribute("aria-selected", String(active));
          b.setAttribute("aria-pressed", String(active));
        }
        bodyInspEl.hidden = t !== "body";
        worldCtrlEl.hidden = t !== "world";
      });
    }
  }
}
