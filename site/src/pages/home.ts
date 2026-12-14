import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { ViewportRenderer } from "../renderer/viewport-renderer.js";
import { loadBrowserEngine } from "../runner/engine-loader.js";
import { ScenarioRunner } from "../runner/scenario-runner.js";
import { getScenario } from "../scenarios/registry.js";
import {
  initCopyButtons,
  initSiteNavigation,
  resolveSiteUrl,
} from "../shell/navigation.js";

const HOME_SCENE_IDS = ["zero-gravity", "box-tower", "sphere-drop"] as const;

function initQuickstartSwitcher(): void {
  const example = document.querySelector<HTMLElement>("pre code");
  const npmBtn = document.querySelector<HTMLButtonElement>("#npm");
  const standaloneBtn =
    document.querySelector<HTMLButtonElement>("#standalone");
  const instructions = document.querySelector<HTMLElement>("#instructions");
  const link = document.querySelector<HTMLAnchorElement>("#package");

  if (!example || !npmBtn || !standaloneBtn || !instructions || !link) return;

  const htmlCode = example.textContent ?? "";
  const moduleCode =
    'import engine from "gearbox3d";\n\n' +
    htmlCode
      .split("\n")
      .slice(3, -1)
      .map((line) => line.slice(2))
      .join("\n");
  const npmInstructions = instructions.innerHTML;
  const npmUrl = link.href;

  function showExample(useNpm: boolean): void {
    example!.textContent = useNpm ? moduleCode : htmlCode;
    npmBtn!.setAttribute("aria-pressed", String(useNpm));
    standaloneBtn!.setAttribute("aria-pressed", String(!useNpm));
    instructions!.innerHTML = useNpm
      ? npmInstructions
      : "Download the standalone engine and save this example as <code>index.html</code> beside it. Open the page to see the ball’s height after one second.";
    link!.href = useNpm ? npmUrl : resolveSiteUrl("gearbox3d.js");
    link!.toggleAttribute("download", !useNpm);
    link!.textContent = useNpm ? "View on npm ↗" : "Download gearbox3d.js ↓";
  }

  npmBtn.onclick = () => showExample(true);
  standaloneBtn.onclick = () => showExample(false);
  showExample(true);
}

function setButtonLabel(button: HTMLElement, text: string): void {
  button.title = text;
  button.setAttribute("aria-label", text);
}

async function startPlayground(): Promise<void> {
  const lab = document.querySelector<HTMLElement>("#lab");
  const canvas = document.querySelector<HTMLCanvasElement>("canvas");
  const statusEl = document.querySelector<HTMLElement>("#status");
  const statsEl = document.querySelector<HTMLElement>("#stats");
  const chooser = document.querySelector<HTMLSelectElement>("select");
  const pauseBtn = document.querySelector<HTMLButtonElement>("#pause");
  const gravityBtn = document.querySelector<HTMLButtonElement>("#gravity");
  const resetBtn = document.querySelector<HTMLButtonElement>("#reset");
  const expandBtn = document.querySelector<HTMLButtonElement>("#expand");

  if (
    !lab ||
    !canvas ||
    !statusEl ||
    !statsEl ||
    !chooser ||
    !pauseBtn ||
    !gravityBtn ||
    !resetBtn ||
    !expandBtn
  ) {
    return;
  }

  const { engine } = await loadBrowserEngine({ mode: "st" });

  let runner: ScenarioRunner | null = null;
  let paused = false;
  let falling = false;
  let dirty = true;
  let visible = true;
  let activeIndex = 0;
  let rafId = 0;

  const viewport = new ViewportRenderer({
    THREE,
    canvas,
    RoundedBoxGeometry,
    RoomEnvironment,
    mode: "showcase",
    onPickBody: (hit) => {
      if (!runner) return;
      runner.enqueueAction({
        type: "impulse",
        payload: {
          bodyId: hit.bodyId,
          vx: hit.direction.x * 5,
          vy: hit.direction.y * 5 + 2,
          vz: hit.direction.z * 5,
        },
      });
      setPause(false);
    },
    onVisibilityChange: (v) => {
      visible = v;
    },
    onCameraDirty: () => {
      dirty = true;
    },
  });

  function setGravityUi(on: boolean, enqueue: boolean): void {
    falling = on;
    gravityBtn!.setAttribute("aria-pressed", String(on));
    viewport.setOrthoHeight(on || activeIndex !== 0 ? 9.1 : 7.6);
    if (enqueue && runner) {
      runner.enqueueAction({
        type: "setGravity",
        payload: { enabled: on },
      });
    }
    dirty = true;
  }

  function setPause(on: boolean): void {
    paused = on;
    statusEl!.textContent = on ? "Paused" : "Live";
    statusEl!.classList.toggle("live", !on);
    setButtonLabel(pauseBtn!, on ? "Play" : "Pause");
    pauseBtn!.innerHTML = on
      ? '<svg><use href="#play"/></svg>'
      : '<svg><path d="M8 5v14m8-14v14" stroke-width="3"/></svg>';
  }

  function loadScene(index = chooser!.selectedIndex): void {
    const safeIndex = Math.max(0, Math.min(HOME_SCENE_IDS.length - 1, index));
    activeIndex = safeIndex;
    chooser!.selectedIndex = safeIndex;

    const sceneId = HOME_SCENE_IDS[safeIndex];
    const scenario = getScenario(sceneId);
    if (!scenario) return;

    if (runner) {
      runner.dispose();
      runner = null;
    }

    runner = new ScenarioRunner(engine, scenario);
    const initial = runner.init();
    viewport.setScenario(runner);
    viewport.resize(canvas!.clientWidth || 640, canvas!.clientHeight || 520);
    viewport.setOrbit(0.68, 0.46);

    const gravDefault = Boolean(runner.getConfig().params.gravityEnabled);
    setGravityUi(gravDefault, false);

    const reducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    setPause(reducedMotion);

    const dynCount =
      initial.measurements.dynamicBodyCount ??
      initial.measurements.bodyCount ??
      0;
    statsEl!.textContent = `${dynCount} bodies`;
    dirty = true;
  }

  gravityBtn.onclick = () => {
    setGravityUi(!falling, true);
    setPause(false);
  };
  pauseBtn.onclick = () => setPause(!paused);
  resetBtn.onclick = () => loadScene(chooser.selectedIndex);
  chooser.onchange = () => loadScene(chooser.selectedIndex);

  let origin: HTMLElement | null = null;
  function enlarge(on: boolean): void {
    lab!.classList.toggle("big", on);
    for (const el of document.querySelectorAll<HTMLElement>(
      "header,.intro,main>section:not(.hero),footer",
    )) {
      el.inert = on;
    }
    setButtonLabel(expandBtn!, on ? "Close" : "Expand");
    expandBtn!.innerHTML = on
      ? '<svg><path d="m5 5 14 14M5 19 19 5"/></svg>'
      : '<svg><path d="M4 10V4h6m4 0h6v6m0 4v6h-6m-4 0H4v-6"/></svg>';
    if (on) expandBtn!.focus();
    else origin?.focus();
    dirty = true;
  }

  expandBtn.onclick = () => {
    if (!lab.classList.contains("big")) origin = expandBtn;
    enlarge(!lab.classList.contains("big"));
  };

  const onWindowKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape" && lab.classList.contains("big")) {
      enlarge(false);
    }
  };
  window.addEventListener("keydown", onWindowKeyDown);

  document
    .querySelectorAll<HTMLButtonElement>(".cards button")
    .forEach((btn, index) => {
      btn.onclick = () => {
        origin = btn;
        loadScene(index);
        enlarge(true);
      };
    });

  loadScene(0);

  let last = performance.now();
  let elapsed = 0;

  function frame(now: number): void {
    if (visible && !paused && runner) {
      elapsed += Math.min((now - last) / 1000, 0.1);
      const dt = runner.getConfig().dt;
      while (elapsed >= dt) {
        runner.stepOnce();
        elapsed -= dt;
        dirty = true;
      }
    }
    if (visible && dirty) {
      const renderMs = viewport.render(1.0);
      runner?.getTelemetry().recordRenderFrame(renderMs, now - last);
      dirty = false;
    }
    last = now;
    rafId = requestAnimationFrame(frame);
  }
  rafId = requestAnimationFrame(frame);

  window.addEventListener(
    "pagehide",
    () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener("keydown", onWindowKeyDown);
      viewport.dispose();
      runner?.dispose();
    },
    { once: true },
  );
}

interface HomeFindingClaim {
  id: string;
  label: string;
  metricPath: string;
  observedValue: number;
  formattedValue: string;
  context: string;
  dataHref: string;
  methodologyHref: string;
  runnableHref: string;
}

interface HomeFindingsArtifact {
  schemaVersion: number;
  datasetCreatedAt: string;
  claims: HomeFindingClaim[];
}

let homeFindingsState: {
  loaded: boolean;
  claims: HomeFindingClaim[];
} = {
  loaded: false,
  claims: [],
};

function escapeHtml(text: string): string {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

async function initMeasuredFindings(): Promise<void> {
  const grid = document.querySelector<HTMLElement>("#home-findings-grid");
  if (!grid) return;

  try {
    const res = await fetch(resolveSiteUrl("data/home-findings.json"));
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const payload = (await res.json()) as HomeFindingsArtifact;
    const claims = Array.isArray(payload.claims) ? payload.claims : [];
    homeFindingsState = { loaded: true, claims };

    grid.innerHTML = claims
      .map(
        (claim) => `
          <article class="finding-card" data-claim-id="${escapeHtml(claim.id)}">
            <div class="finding-label">${escapeHtml(claim.label)}</div>
            <div class="finding-value">${escapeHtml(claim.formattedValue)}</div>
            <p class="finding-context">${escapeHtml(claim.context)}</p>
            <div class="finding-links">
              <a data-claim-link="data" href="${escapeHtml(resolveSiteUrl(claim.dataHref))}">Data</a>
              <a data-claim-link="methodology" href="${escapeHtml(resolveSiteUrl(claim.methodologyHref))}">Methodology</a>
              <a data-claim-link="runnable" href="${escapeHtml(resolveSiteUrl(claim.runnableHref))}">Run →</a>
            </div>
          </article>
        `,
      )
      .join("");
  } catch (err) {
    console.error("Failed to load measured findings:", err);
    grid.innerHTML =
      '<p class="findings-loading">Measured findings dataset unavailable.</p>';
  }
}

window.__gearboxHomeTest = {
  getFindingsAudit() {
    const flagshipCount = document.querySelectorAll(
      "[data-flagship-launch]",
    ).length;
    return {
      loaded: homeFindingsState.loaded,
      count: homeFindingsState.claims.length,
      flagshipCount,
      claims: homeFindingsState.claims.map((c) => ({
        id: c.id,
        metricPath: c.metricPath,
        observedValue: c.observedValue,
        formattedValue: c.formattedValue,
        dataHref: c.dataHref,
        methodologyHref: c.methodologyHref,
        runnableHref: c.runnableHref,
      })),
    };
  },
};

initSiteNavigation("home");
initCopyButtons();
initQuickstartSwitcher();
void initMeasuredFindings();

startPlayground().catch((error) => {
  console.error(error);
  const hint = document.querySelector<HTMLElement>("#hint");
  const status = document.querySelector<HTMLElement>("#status");
  const canvas = document.querySelector<HTMLCanvasElement>("canvas");
  const controls = document.querySelector<HTMLElement>(".controls");
  if (hint) hint.textContent = "WebGL2 and WebAssembly SIMD required";
  if (status) status.textContent = "Preview";
  if (canvas) {
    canvas.style.background = `center / contain no-repeat url(${resolveSiteUrl("zero.webp")})`;
  }
  if (controls) controls.style.display = "none";
  document
    .querySelectorAll<HTMLButtonElement>(".cards button")
    .forEach((btn) => (btn.disabled = true));
});
