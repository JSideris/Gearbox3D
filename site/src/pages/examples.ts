import { loadBrowserEngine } from "../runner/engine-loader.js";
import { initSiteNavigation } from "../shell/navigation.js";
import { parseExamplesUrlState } from "../shell/url-state.js";
import { bindExamplesControls } from "./examples/controls.js";
import { queryExamplesDom } from "./examples/dom.js";
import { createExamplesTestHook } from "./examples/test-hook.js";
import { ExamplesWorkbench } from "./examples/workbench-controller.js";

async function startExamples(): Promise<void> {
  const dom = queryExamplesDom();
  if (!dom) return;

  const initialUrl = parseExamplesUrlState(
    window.location.search,
    "seven-box-stack",
  );
  const loaded = await loadBrowserEngine({ mode: "auto" });

  const workbench = new ExamplesWorkbench({ dom, loaded, initialUrl });
  const unbindControls = bindExamplesControls(dom, workbench);
  workbench.registerCleanup(unbindControls);

  workbench.startInitialLoad(initialUrl);
  window.__gearboxSiteTest = createExamplesTestHook(workbench);

  window.addEventListener("pagehide", () => workbench.dispose(), {
    once: true,
  });
}

initSiteNavigation("examples");

startExamples().catch((error) => {
  console.error(error);
  const status = document.querySelector<HTMLElement>("#ex-status");
  if (status) status.textContent = "Error";
  const banner = document.querySelector<HTMLElement>("#ex-banner");
  if (banner) {
    banner.hidden = false;
    banner.textContent = `Unable to initialize WebGL2/WASM playground: ${(error as Error).message}`;
  }
});
