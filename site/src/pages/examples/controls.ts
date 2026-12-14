import type { RenderMode } from "../../renderer/viewport-renderer.js";
import type { ExamplesDom } from "./dom.js";
import type { ExamplesWorkbench } from "./workbench-controller.js";

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    target.isContentEditable
  );
}

export function bindExamplesControls(
  dom: ExamplesDom,
  workbench: ExamplesWorkbench,
): () => void {
  const {
    modeButtons,
    presetSelect,
    seedInput,
    randomSeedBtn,
    cameraSelect,
    copyLinkBtn,
    playBtn,
    step1Btn,
    step10Btn,
    step100Btn,
    speedSelect,
    resetBtn,
    followBtn,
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
  } = dom;

  for (const btn of modeButtons) {
    btn.onclick = () => {
      const nextMode = btn.dataset.mode as RenderMode | undefined;
      if (!nextMode) return;
      workbench.setMode(nextMode, true);
    };
  }

  presetSelect.onchange = () => {
    workbench.loadScenario(workbench.getActiveScenario().id, {
      presetId: presetSelect.value,
    });
  };

  seedInput.onchange = () => {
    const seedVal = Math.max(0, Math.trunc(Number(seedInput.value) || 0));
    workbench.loadScenario(workbench.getActiveScenario().id, {
      presetId: presetSelect.value,
      seed: seedVal,
      params: workbench.getParamOverrides(),
      preservePaused: true,
    });
  };

  randomSeedBtn?.addEventListener("click", () => {
    const current = Number(seedInput.value) || 1;
    let next = Math.floor(Math.random() * 99999) + 1;
    if (next === current) next = current + 1;
    seedInput.value = String(next);
    workbench.loadScenario(workbench.getActiveScenario().id, {
      presetId: presetSelect.value,
      seed: next,
      params: workbench.getParamOverrides(),
      preservePaused: true,
    });
  });

  cameraSelect?.addEventListener("change", () => {
    workbench.selectCameraPreset(cameraSelect.value);
  });

  copyLinkBtn?.addEventListener("click", async () => {
    const fullUrl = workbench.buildShareUrl();
    try {
      await navigator.clipboard.writeText(fullUrl);
      copyLinkBtn.textContent = "Copied!";
    } catch {
      copyLinkBtn.textContent = "Copied URL";
    }
    setTimeout(() => {
      copyLinkBtn.textContent = "Copy Link";
    }, 1500);
  });

  playBtn.onclick = () => workbench.togglePaused();
  step1Btn.onclick = () => workbench.stepManual(1);
  step10Btn.onclick = () => workbench.stepManual(10);
  step100Btn?.addEventListener("click", () => workbench.stepManual(100));

  speedSelect?.addEventListener("change", () => {
    workbench.setSpeedMultiplier(Number(speedSelect.value));
  });

  resetBtn.onclick = () => {
    const activeScenario = workbench.getActiveScenario();
    workbench.loadScenario(activeScenario.id, {
      presetId: presetSelect.value,
      seed: Number(seedInput.value) || activeScenario.defaultSeed,
      params: workbench.getParamOverrides(),
      preservePaused: true,
    });
  };

  followBtn?.addEventListener("click", () => {
    workbench.toggleFollowSelected();
  });

  axesCheck?.addEventListener("change", () => {
    workbench.setOverlays({ bodyAxes: axesCheck.checked });
  });
  wireCheck?.addEventListener("change", () => {
    workbench.setOverlays({ wireframe: wireCheck.checked });
  });
  jointsCheck?.addEventListener("change", () => {
    workbench.setOverlays({ showJoints: jointsCheck.checked });
  });
  waterCheck?.addEventListener("change", () => {
    workbench.setOverlays({ showWater: waterCheck.checked });
  });
  sleepTintCheck?.addEventListener("change", () => {
    workbench.setOverlays({ sleepingState: sleepTintCheck.checked });
  });
  gridCheck?.addEventListener("change", () => {
    workbench.setOverlays({ grid: gridCheck.checked });
  });
  ovContactsCheck?.addEventListener("change", () => {
    workbench.setDiagnosticOverlay("contacts", ovContactsCheck.checked);
  });
  ovIslandsCheck?.addEventListener("change", () => {
    workbench.setDiagnosticOverlay("islands", ovIslandsCheck.checked);
  });
  ovBvhCheck?.addEventListener("change", () => {
    workbench.setDiagnosticOverlay("bvhBounds", ovBvhCheck.checked);
  });
  ovInertiaCheck?.addEventListener("change", () => {
    workbench.setDiagnosticOverlay("inertiaAxes", ovInertiaCheck.checked);
  });
  ovBuoyancyCheck?.addEventListener("change", () => {
    workbench.setDiagnosticOverlay("submergedVolumes", ovBuoyancyCheck.checked);
  });
  ovAeroCheck?.addEventListener("change", () => {
    workbench.setDiagnosticOverlay("aerodynamics", ovAeroCheck.checked);
  });

  const onKeyDown = (ev: KeyboardEvent): void => {
    if (ev.key === "Escape") {
      workbench.endDrag();
      if (workbench.chrome.isFullscreen()) {
        workbench.chrome.setFullscreen(false);
      }
      workbench.chrome.closeDrawers();
      return;
    }

    if (isEditableElement(ev.target)) return;
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;

    if (ev.key === " ") {
      ev.preventDefault();
      workbench.togglePaused();
    } else if (ev.key === "." || ev.key === ">") {
      ev.preventDefault();
      workbench.stepManual(ev.shiftKey ? 10 : 1);
    } else if (ev.key === "r" || ev.key === "R") {
      ev.preventDefault();
      resetBtn.click();
    } else if (ev.key === "f" || ev.key === "F") {
      ev.preventDefault();
      workbench.chrome.toggleFullscreen();
    } else if (ev.key === "g" || ev.key === "G") {
      ev.preventDefault();
      followBtn?.click();
    } else if (ev.key === "1") {
      modeButtons.find((b) => b.dataset.mode === "showcase")?.click();
    } else if (ev.key === "2") {
      modeButtons.find((b) => b.dataset.mode === "interactive")?.click();
    } else if (ev.key === "3") {
      modeButtons.find((b) => b.dataset.mode === "debug")?.click();
    }
  };

  window.addEventListener("keydown", onKeyDown);
  return () => {
    window.removeEventListener("keydown", onKeyDown);
  };
}
