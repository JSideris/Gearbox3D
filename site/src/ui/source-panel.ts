import { SCENARIO_SOURCES } from "virtual:scenario-sources";
import type { ScenarioDefinition } from "../scenarios/types.js";
import { resolveSiteUrl } from "../shell/navigation.js";

export class SourcePanel {
  private readonly container: HTMLElement;
  private currentScenario: ScenarioDefinition | null = null;
  private selectedFile = "";

  constructor(container: HTMLElement) {
    this.container = container;
  }

  setScenario(scenario: ScenarioDefinition): void {
    this.currentScenario = scenario;
    const embeddedFirst =
      scenario.sourceFiles.find((f) => f in SCENARIO_SOURCES) ??
      scenario.sourceFiles[0] ??
      "";
    this.selectedFile = embeddedFirst;
    this.render();
  }

  private render(): void {
    const scenario = this.currentScenario;
    if (!scenario) {
      this.container.innerHTML = "";
      return;
    }

    const sourceText =
      SCENARIO_SOURCES[this.selectedFile] ??
      `// Source file "${this.selectedFile}" is outside site/src/scenarios/ and not embedded in the static browser bundle.`;

    const lines = sourceText.split("\n");
    const numberedHtml = lines
      .map((line, idx) => {
        const escaped = line
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;");
        return `<span class="src-line"><span class="src-ln">${idx + 1}</span><span class="src-tx">${escaped || " "}</span></span>`;
      })
      .join("\n");

    const fileSelectOptions = scenario.sourceFiles
      .map(
        (f) =>
          `<option value="${f}"${f === this.selectedFile ? " selected" : ""}>${f}${f in SCENARIO_SOURCES ? "" : " (external)"}</option>`,
      )
      .join("");

    const docLinksHtml = scenario.docLinks
      .map((link) => {
        const href = resolveSiteUrl(link.href);
        const isExt = /^https?:\/\//i.test(href);
        return `<a class="pill-btn" href="${href}"${isExt ? ' target="_blank" rel="noopener"' : ""}>${link.label}${isExt ? " ↗" : ""}</a>`;
      })
      .join("");

    const testsHtml = scenario.relatedTests
      .map((t) => `<code class="test-ref">${t}</code>`)
      .join(" ");

    const failureSigHtml = scenario.failureSignature
      ? `<div class="source-failure-sig"><strong>What Failure Looks Like:</strong> <span>${scenario.failureSignature}</span></div>`
      : "";

    this.container.innerHTML = `
      <div class="source-meta">
        <div>
          <strong>Learning Objective:</strong>
          <span>${scenario.learningObjective}</span>
        </div>
        ${failureSigHtml}
        <div class="source-links">${docLinksHtml}</div>
        ${testsHtml ? `<div class="source-tests"><strong>Related Tests:</strong> ${testsHtml}</div>` : ""}
      </div>
      <div class="source-toolbar">
        <label class="field-inline">
          <span>File</span>
          <select id="ex-source-file" aria-label="Scenario source file">${fileSelectOptions}</select>
        </label>
        <button type="button" class="pill-btn" id="ex-copy-source">Copy Source</button>
      </div>
      <pre class="source-viewer" id="ex-source-code"><code>${numberedHtml}</code></pre>
    `;

    const fileSel = this.container.querySelector<HTMLSelectElement>("#ex-source-file");
    fileSel?.addEventListener("change", () => {
      this.selectedFile = fileSel.value;
      this.render();
    });

    const copyBtn = this.container.querySelector<HTMLButtonElement>("#ex-copy-source");
    copyBtn?.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(sourceText);
        copyBtn.textContent = "Copied!";
      } catch {
        copyBtn.textContent = "Copy failed";
      }
      setTimeout(() => {
        copyBtn.textContent = "Copy Source";
      }, 1500);
    });
  }
}
