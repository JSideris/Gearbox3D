import { BUILD_METADATA } from "virtual:build-metadata";
import { ENGINE_EVALUATIONS } from "../../adapters/engine-evaluations.js";
import {
  ADAPTER_DESCRIPTORS,
  ALL_ENGINE_CAPABILITIES,
  ENGINE_IDS,
  isAdapterLoaded,
} from "../../adapters/registry.js";
import type { EngineId } from "../../adapters/types.js";
import { detectBenchmarkEnvironment } from "../../benchmarks/protocol-runner.js";
import {
  BENCHMARK_WORKLOADS,
  EXTENDED_BENCHMARK_WORKLOADS,
} from "../../benchmarks/workloads/index.js";

export interface ReferencePanelsDom {
  runtimeEl: HTMLElement;
  capBody: HTMLElement;
  evalBody: HTMLElement | null;
  transTabsEl: HTMLElement | null;
  transEl: HTMLElement;
  buildMetaEl: HTMLElement | null;
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function badgeClassForStatus(status: string): string {
  if (status === "supported" || status === "passed") return "badge-pass";
  if (status === "partial" || status === "unsupported") return "badge-warn";
  return "badge-fail";
}

export function populateWorkloadSelectors(
  workloadFilterSel: HTMLSelectElement,
  cmpWorkloadSel: HTMLSelectElement | null,
): void {
  const optGroupPerf = document.createElement("optgroup");
  optGroupPerf.label = "Core Performance Workloads (6)";
  const optGroupFid = document.createElement("optgroup");
  optGroupFid.label = "Core Fidelity Workloads (6)";
  const optGroupExt = document.createElement("optgroup");
  optGroupExt.label = "Extended Workloads (12)";

  for (const w of BENCHMARK_WORKLOADS) {
    const opt = document.createElement("option");
    opt.value = w.id;
    opt.textContent = `${w.id} — ${w.title}`;
    if (w.category === "performance") optGroupPerf.appendChild(opt);
    else optGroupFid.appendChild(opt);

    if (cmpWorkloadSel) {
      const cOpt = document.createElement("option");
      cOpt.value = w.id;
      cOpt.textContent = `[${w.category}] ${w.title}`;
      cmpWorkloadSel.appendChild(cOpt);
    }
  }
  for (const w of EXTENDED_BENCHMARK_WORKLOADS) {
    const opt = document.createElement("option");
    opt.value = w.id;
    opt.textContent = `${w.id} — ${w.title}`;
    optGroupExt.appendChild(opt);

    if (cmpWorkloadSel) {
      const cOpt = document.createElement("option");
      cOpt.value = w.id;
      cOpt.textContent = `[ext · ${w.category}] ${w.title}`;
      cmpWorkloadSel.appendChild(cOpt);
    }
  }
  workloadFilterSel.appendChild(optGroupPerf);
  workloadFilterSel.appendChild(optGroupFid);
  workloadFilterSel.appendChild(optGroupExt);
  if (cmpWorkloadSel) cmpWorkloadSel.value = "elastic-sphere-bounce";
}

export function initReferencePanels(dom: ReferencePanelsDom): {
  renderRuntimeStrip: () => void;
} {
  const { runtimeEl, capBody, evalBody, transTabsEl, transEl, buildMetaEl } =
    dom;

  if (buildMetaEl) {
    buildMetaEl.textContent = `commit ${BUILD_METADATA.gitCommit.slice(0, 8)} · ${BUILD_METADATA.toolchain}`;
  }

  const envInfo = detectBenchmarkEnvironment();
  function renderRuntimeStrip(): void {
    const modeLabel =
      envInfo.crossOriginIsolated &&
      envInfo.sharedArrayBuffer &&
      envInfo.workerAvailable
        ? "ST / MT ready"
        : "ST only (no COOP/COEP)";
    runtimeEl.innerHTML = `
      <span class="badge">${escapeHtml(modeLabel)}</span>
      <span class="badge">crossOriginIsolated: ${String(envInfo.crossOriginIsolated)}</span>
      <span class="badge">SharedArrayBuffer: ${envInfo.sharedArrayBuffer ? "yes" : "no"}</span>
      <span class="badge">Worker: ${envInfo.workerAvailable ? "yes" : "no"}</span>
      <span class="badge">Cores: ${envInfo.hardwareConcurrency}</span>
      <span class="badge">Timer Res: ~${envInfo.timerResolutionUs.toFixed(1)} µs</span>
      ${ENGINE_IDS.map((id) => {
        const d = ADAPTER_DESCRIPTORS[id];
        const loaded = isAdapterLoaded(id);
        return `<span class="badge ${loaded ? "badge-pass" : ""}" data-engine-status="${id}">${escapeHtml(d.name)} v${escapeHtml(d.version)}: ${loaded ? "loaded" : "lazy"}</span>`;
      }).join("")}
    `;
  }
  renderRuntimeStrip();

  // Render 4-engine capability matrix synchronously (zero eager third-party WASM download)
  capBody.innerHTML = ALL_ENGINE_CAPABILITIES.map((cap) => {
    const cells = ENGINE_IDS.map((eid) => {
      const rep = ADAPTER_DESCRIPTORS[eid].capabilities[cap];
      return `
        <td>
          <span class="badge ${badgeClassForStatus(rep.status)}">${escapeHtml(rep.status)}</span>
          <span class="cap-note-mini">${escapeHtml(rep.notes)}</span>
        </td>
      `;
    }).join("");
    return `<tr><td><code>${escapeHtml(cap)}</code></td>${cells}</tr>`;
  }).join("");

  // Render Candidate Engine Evaluation & Coverage-Gap Matrix
  if (evalBody) {
    evalBody.innerHTML = ENGINE_EVALUATIONS.map((ev) => {
      const badgeCls =
        ev.decision === "integrated"
          ? "badge-pass"
          : ev.decision === "evaluated-blocked-license"
            ? "badge-fail"
            : "badge-warn";
      return `
        <tr data-eval-engine="${escapeHtml(ev.id)}" data-eval-decision="${escapeHtml(ev.decision)}">
          <td><strong>${escapeHtml(ev.name)}</strong><span class="cap-note-mini">${escapeHtml(ev.runtimeCategory)} (${escapeHtml(ev.payloadEstimate)})</span></td>
          <td><code>${escapeHtml(ev.upstream)}</code></td>
          <td>${escapeHtml(ev.license)}</td>
          <td><span class="badge ${ev.redistributionSafe ? "badge-pass" : "badge-fail"}">${ev.redistributionSafe ? "Yes" : "No"}</span></td>
          <td><span class="badge ${badgeCls}">${escapeHtml(ev.decisionLabel)}</span></td>
          <td>${escapeHtml(ev.rationale)}</td>
        </tr>
      `;
    }).join("");
  }

  // Render translation spec tabs
  let activeTransEngine: EngineId = "gearbox3d";
  function renderTranslation(engineId: EngineId): void {
    activeTransEngine = engineId;
    if (transTabsEl) {
      transTabsEl.innerHTML = ENGINE_IDS.map((id) => {
        const d = ADAPTER_DESCRIPTORS[id];
        return `<button type="button" role="tab" data-trans-engine="${id}" aria-selected="${id === engineId}">${escapeHtml(d.name)} (${escapeHtml(d.license)})</button>`;
      }).join("");
      for (const btn of transTabsEl.querySelectorAll<HTMLButtonElement>("button")) {
        btn.onclick = () => {
          const id = btn.dataset.transEngine as EngineId;
          if (id) renderTranslation(id);
        };
      }
    }
    const spec = ADAPTER_DESCRIPTORS[engineId].translation;
    const entries: Array<[string, string]> = [
      ["Material mixing", spec.materialMixing],
      ["Mass & inertia", spec.massAndInertia],
      ["Sleeping", spec.sleeping],
      ["Joints & solver", spec.joints],
      ["Spatial queries", spec.queries],
      ["Determinism", spec.determinism],
    ];
    transEl.innerHTML = entries
      .map(
        ([label, desc]) => `
        <article class="translation-card">
          <h3>${escapeHtml(label)}</h3>
          <p>${escapeHtml(desc)}</p>
        </article>`,
      )
      .join("");
  }
  renderTranslation(activeTransEngine);

  return { renderRuntimeStrip };
}
