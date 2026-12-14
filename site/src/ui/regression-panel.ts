import type { ReproVerificationResult } from "../runner/repro-report.js";
import type { FirstFailureRecord } from "../runner/scenario-runner.js";

export interface RegressionPanelElements {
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
}

export interface RegressionPanelCallbacks {
  onTogglePauseOnFail: (enabled: boolean) => void;
  onStepBack: (delta: number) => void;
  onScrubRewind: (step: number) => void;
  onResumeReplayFromRewind: () => void;
  onReturnToLive: () => void;
  onExportReproJson: () => void;
  onCopyReproUrl: () => Promise<{ copied: boolean; tooLarge: boolean }>;
  onImportReproInput: (text: string) => { ok: boolean; error?: string };
  onInspectBody: (bodyId: number) => void;
}

export interface RegressionPanelState {
  currentStep: number;
  rewindStep: number | null;
  rewindRange: { minStep: number; maxStep: number; count: number };
  pauseOnFail: boolean;
  firstFailure: FirstFailureRecord | null;
  reproVerification: ReproVerificationResult | null;
  reproImportError: string | null;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function formatObs(n: number): string {
  if (!Number.isFinite(n)) return "NaN";
  if (Math.abs(n) >= 100 || Number.isInteger(n)) {
    return n.toFixed(Math.abs(n) >= 100 ? 1 : 0);
  }
  return n.toFixed(4);
}

export class RegressionPanel {
  private readonly els: RegressionPanelElements;
  private readonly cbs: RegressionPanelCallbacks;
  private lastBannerSig = "";

  constructor(els: RegressionPanelElements, cbs: RegressionPanelCallbacks) {
    this.els = els;
    this.cbs = cbs;
    this.bindEvents();
  }

  private bindEvents(): void {
    this.els.pauseOnFailCheck?.addEventListener("change", () => {
      this.cbs.onTogglePauseOnFail(Boolean(this.els.pauseOnFailCheck?.checked));
    });

    this.els.stepBack1Btn?.addEventListener("click", () => {
      this.cbs.onStepBack(1);
    });
    this.els.stepBack10Btn?.addEventListener("click", () => {
      this.cbs.onStepBack(10);
    });

    this.els.rewindSlider?.addEventListener("input", () => {
      const step = Number(this.els.rewindSlider?.value);
      if (Number.isFinite(step)) {
        this.cbs.onScrubRewind(Math.trunc(step));
      }
    });

    this.els.resumeReplayBtn?.addEventListener("click", () => {
      this.cbs.onResumeReplayFromRewind();
    });
    this.els.returnLiveBtn?.addEventListener("click", () => {
      this.cbs.onReturnToLive();
    });

    this.els.exportReproJsonBtn?.addEventListener("click", () => {
      this.cbs.onExportReproJson();
    });

    this.els.copyReproUrlBtn?.addEventListener("click", async () => {
      const btn = this.els.copyReproUrlBtn;
      const res = await this.cbs.onCopyReproUrl();
      if (btn) {
        btn.textContent = res.tooLarge
          ? "Copied (Long — Use JSON)"
          : res.copied
            ? "Copied Repro URL!"
            : "Built Repro URL";
        setTimeout(() => {
          btn.textContent = "Copy Repro URL";
        }, 2000);
      }
    });

    this.els.importReproBtn?.addEventListener("click", () => {
      if (!this.els.importDrawer) return;
      const nextHidden = !this.els.importDrawer.hidden;
      this.els.importDrawer.hidden = nextHidden;
      this.els.importReproBtn?.setAttribute(
        "aria-expanded",
        String(!nextHidden),
      );
      if (!nextHidden && this.els.importError) {
        this.els.importError.hidden = true;
        this.els.importError.textContent = "";
      }
    });

    this.els.importFile?.addEventListener("change", async () => {
      const file = this.els.importFile?.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        if (this.els.importText) this.els.importText.value = text;
        this.applyImportText(text);
      } catch (err) {
        this.showImportError(
          `Failed to read file: ${(err as Error).message}`,
        );
      }
    });

    this.els.importApplyBtn?.addEventListener("click", () => {
      const text = this.els.importText?.value ?? "";
      this.applyImportText(text);
    });
  }

  private applyImportText(text: string): void {
    const res = this.cbs.onImportReproInput(text);
    if (!res.ok) {
      this.showImportError(res.error ?? "Invalid reproduction input.");
      return;
    }
    if (this.els.importError) {
      this.els.importError.hidden = true;
      this.els.importError.textContent = "";
    }
    if (this.els.importDrawer) {
      this.els.importDrawer.hidden = true;
      this.els.importReproBtn?.setAttribute("aria-expanded", "false");
    }
  }

  private showImportError(msg: string): void {
    if (!this.els.importError) return;
    this.els.importError.hidden = false;
    this.els.importError.textContent = msg;
  }

  update(state: RegressionPanelState): void {
    if (this.els.pauseOnFailCheck) {
      this.els.pauseOnFailCheck.checked = state.pauseOnFail;
    }

    const { minStep, maxStep, count } = state.rewindRange;
    const isRewinding = state.rewindStep !== null;
    const activeStep = state.rewindStep ?? state.currentStep;

    if (this.els.rewindSlider) {
      this.els.rewindSlider.min = String(minStep);
      this.els.rewindSlider.max = String(Math.max(minStep, maxStep));
      this.els.rewindSlider.value = String(
        Math.max(minStep, Math.min(maxStep, activeStep)),
      );
      this.els.rewindSlider.disabled = count <= 1;
    }

    const canStepBack = count > 1 && activeStep > minStep;
    if (this.els.stepBack1Btn) this.els.stepBack1Btn.disabled = !canStepBack;
    if (this.els.stepBack10Btn) this.els.stepBack10Btn.disabled = !canStepBack;
    if (this.els.resumeReplayBtn) {
      this.els.resumeReplayBtn.hidden = !isRewinding;
    }
    if (this.els.returnLiveBtn) {
      this.els.returnLiveBtn.hidden = !isRewinding;
    }

    if (this.els.rewindStatus) {
      if (isRewinding) {
        this.els.rewindStatus.textContent = `Rewind: step ${state.rewindStep} / ${maxStep}`;
        this.els.rewindStatus.className = "badge badge-warn";
      } else {
        this.els.rewindStatus.textContent =
          count > 0 ? `History: ${minStep}–${maxStep}` : "History: 0";
        this.els.rewindStatus.className = "badge";
      }
    }

    this.updateBanner(state);
  }

  private updateBanner(state: RegressionPanelState): void {
    const banner = this.els.failureBanner;
    if (!banner) return;

    const fail = state.firstFailure;
    const repro = state.reproVerification;
    const err = state.reproImportError;

    if (!fail && !repro && !err) {
      if (!banner.hidden) {
        banner.hidden = true;
        banner.innerHTML = "";
        this.lastBannerSig = "";
      }
      return;
    }

    const sig = JSON.stringify({
      err,
      failStep: fail?.step ?? null,
      failIds: fail?.failedChecks.map((c) => `${c.id}:${c.observed}`),
      reproStatus: repro?.status ?? null,
      reproWarns: repro?.warnings.map((w) => w.code),
      reproDiff: repro?.maxMeasurementDiff ?? null,
    });
    if (sig === this.lastBannerSig) return;
    this.lastBannerSig = sig;

    const parts: string[] = [];

    if (err) {
      parts.push(`
        <div class="repro-banner-head">
          <span class="badge badge-fail">Import Error</span>
          <strong>${escapeHtml(err)}</strong>
        </div>
      `);
    }

    if (repro) {
      const verdictClass = repro.reproduced ? "badge-pass" : "badge-fail";
      const verdictLabel =
        repro.status === "reproduced-failure"
          ? "Failure Reproduced"
          : repro.status === "failure-did-not-reproduce"
            ? "Failure Did Not Reproduce"
            : repro.status === "reproduced-pass"
              ? "Pass Reproduced"
              : "Unexpected Failure";
      parts.push(`
        <div class="repro-banner-head">
          <span class="badge ${verdictClass}" data-repro-status="${repro.status}">${verdictLabel}</span>
          <span>maxΔ = <code>${formatObs(repro.maxMeasurementDiff)}</code>${
            repro.matchedFailedIds.length > 0
              ? ` · matched: <code>${escapeHtml(repro.matchedFailedIds.join(", "))}</code>`
              : ""
          }${
            repro.unreproducedFailedIds.length > 0
              ? ` · missing: <code>${escapeHtml(repro.unreproducedFailedIds.join(", "))}</code>`
              : ""
          }</span>
        </div>
      `);
      if (repro.warnings.length > 0) {
        parts.push(
          `<div class="repro-warnings">${repro.warnings
            .map(
              (w) =>
                `<div class="repro-warn-item" data-warn-code="${escapeHtml(w.code)}"><span class="badge badge-warn">${escapeHtml(w.code)}</span> ${escapeHtml(w.message)}</div>`,
            )
            .join("")}</div>`,
        );
      }
    }

    if (fail) {
      const checkRows = fail.failedChecks
        .map(
          (c) =>
            `<div class="repro-fail-check"><strong>${escapeHtml(c.label)}</strong>: observed <code>${formatObs(c.observed)}${c.unit ? " " + escapeHtml(c.unit) : ""}</code> (expected <code>${escapeHtml(c.expected)}</code>) at step <code>${c.step}</code></div>`,
        )
        .join("");

      const bodyBtns = fail.affectedBodyIds
        .slice(0, 4)
        .map(
          (id) =>
            `<button type="button" class="pill-btn btn-xs" data-banner-inspect="${id}">Inspect Body #${id}</button>`,
        )
        .join("");

      parts.push(`
        <div class="repro-banner-fail">
          <div class="repro-banner-head">
            <span class="badge badge-fail">First Failure @ Step ${fail.step}</span>
            <div class="repro-banner-actions">
              ${bodyBtns}
              <button type="button" class="pill-btn btn-xs" data-banner-export-json>Export JSON</button>
              <button type="button" class="pill-btn btn-xs" data-banner-copy-url>Copy Repro URL</button>
            </div>
          </div>
          ${checkRows}
        </div>
      `);
    }

    banner.hidden = false;
    banner.innerHTML = parts.join("");

    for (const btn of Array.from(
      banner.querySelectorAll<HTMLButtonElement>("[data-banner-inspect]"),
    )) {
      btn.addEventListener("click", () => {
        const id = Number(btn.dataset.bannerInspect);
        if (Number.isFinite(id)) this.cbs.onInspectBody(id);
      });
    }
    banner
      .querySelector<HTMLButtonElement>("[data-banner-export-json]")
      ?.addEventListener("click", () => this.cbs.onExportReproJson());
    banner
      .querySelector<HTMLButtonElement>("[data-banner-copy-url]")
      ?.addEventListener("click", () => {
        void this.cbs.onCopyReproUrl();
      });
  }
}
