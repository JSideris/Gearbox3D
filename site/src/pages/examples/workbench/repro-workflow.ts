import type { ViewportRenderer } from "../../../renderer/viewport-renderer.js";
import type { LoadedEngineResult } from "../../../runner/engine-loader.js";
import {
  createReproReport,
  decodeCompactReproUrlToken,
  encodeCompactReproUrlToken,
  parseReproReport,
  verifyReproduction,
  type ReproReportV1,
  type ReproVerificationResult,
} from "../../../runner/repro-report.js";
import type { ScenarioRunner } from "../../../runner/scenario-runner.js";
import { getScenario } from "../../../scenarios/registry.js";
import type { ExamplesUrlState } from "../../../shell/url-state.js";
import type {
  AdoptReplayedRunnerArgs,
  LoadScenarioOptions,
} from "./scenario-session.js";

export interface ReproWorkflowOptions {
  loaded: LoadedEngineResult;
  viewport: ViewportRenderer;
  getRunner: () => ScenarioRunner | null;
  getSelectedBodyId: () => number | null;
  getActiveCameraId: () => string;
  clearRewindState: () => void;
  adoptReplayedRunner: (args: AdoptReplayedRunnerArgs) => void;
  loadScenario: (scenarioId: string, opts?: LoadScenarioOptions) => void;
  renderAllUi: () => void;
}

export class ReproWorkflow {
  private readonly loaded: LoadedEngineResult;
  private readonly viewport: ViewportRenderer;
  private readonly getRunner: () => ScenarioRunner | null;
  private readonly getSelectedBodyId: () => number | null;
  private readonly getActiveCameraId: () => string;
  private readonly clearRewindState: () => void;
  private readonly adoptReplayedRunner: (args: AdoptReplayedRunnerArgs) => void;
  private readonly loadScenario: (
    scenarioId: string,
    opts?: LoadScenarioOptions,
  ) => void;
  private readonly renderAllUi: () => void;

  private lastReproVerification: ReproVerificationResult | null = null;
  private reproImportError: string | null = null;

  constructor(options: ReproWorkflowOptions) {
    this.loaded = options.loaded;
    this.viewport = options.viewport;
    this.getRunner = options.getRunner;
    this.getSelectedBodyId = options.getSelectedBodyId;
    this.getActiveCameraId = options.getActiveCameraId;
    this.clearRewindState = options.clearRewindState;
    this.adoptReplayedRunner = options.adoptReplayedRunner;
    this.loadScenario = options.loadScenario;
    this.renderAllUi = options.renderAllUi;
  }

  exportReproReport(): ReproReportV1 | null {
    const runner = this.getRunner();
    if (!runner) return null;
    return createReproReport(runner, {
      runtime: this.loaded.runtime,
      selectedBodyId: this.getSelectedBodyId(),
      cameraPresetId: this.getActiveCameraId(),
      renderMode: this.viewport.getMode(),
    });
  }

  buildReproUrl(): {
    url: string;
    token: string;
    tooLarge: boolean;
    byteLength: number;
  } {
    const report = this.exportReproReport();
    if (!report) {
      return {
        url: window.location.href,
        token: "",
        tooLarge: false,
        byteLength: 0,
      };
    }
    const encoded = encodeCompactReproUrlToken(report);
    const params = new URLSearchParams();
    params.set("repro", encoded.token);
    const url = new URL(`?${params.toString()}`, window.location.href).href;
    return { url, ...encoded };
  }

  downloadReproJson(): void {
    const report = this.exportReproReport();
    if (!report) return;
    const json = JSON.stringify(report, null, 2) + "\n";
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${report.scenario.id}-step-${report.targetStep}.repro.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  importReproText(text: string): { ok: boolean; error?: string } {
    const trimmed = text.trim();
    if (!trimmed) {
      return {
        ok: false,
        error: "Paste a ReproReportV1 JSON or ?repro=... URL first.",
      };
    }
    const parsed = trimmed.startsWith("{")
      ? parseReproReport(trimmed)
      : decodeCompactReproUrlToken(trimmed);
    if (!parsed.ok) {
      this.reproImportError = parsed.error;
      this.renderAllUi();
      return { ok: false, error: parsed.error };
    }
    return this.importReproReport(parsed.report);
  }

  importReproReport(
    reportInput: ReproReportV1 | unknown,
  ): { ok: boolean; error?: string; verification?: ReproVerificationResult } {
    const parsed = parseReproReport(reportInput);
    if (!parsed.ok) {
      this.reproImportError = parsed.error;
      this.renderAllUi();
      return { ok: false, error: parsed.error };
    }
    const report = parsed.report;
    const scenario = getScenario(report.scenario.id);
    if (!scenario) {
      const msg = `Unknown scenario "${report.scenario.id}" in reproduction report.`;
      this.reproImportError = msg;
      this.renderAllUi();
      return { ok: false, error: msg };
    }

    let verification: ReproVerificationResult;
    try {
      verification = verifyReproduction(
        this.loaded.engine,
        report,
        this.loaded.runtime,
        {
          keepRunner: true,
          historyCapacity: 600,
          captureEvents: true,
        },
      );
    } catch (err) {
      const msg = `Reproduction failed: ${(err as Error).message}`;
      this.reproImportError = msg;
      this.renderAllUi();
      return { ok: false, error: msg };
    }

    const replayedRunner = verification.runner!;
    this.clearRewindState();
    this.viewport.setRewindFrame(null);
    this.reproImportError = null;
    this.lastReproVerification = verification;

    this.adoptReplayedRunner({
      report,
      scenario,
      verification,
      replayedRunner,
    });

    return { ok: true, verification };
  }

  loadInitialUrl(initialUrl: ExamplesUrlState): void {
    if (initialUrl.repro) {
      const decoded = decodeCompactReproUrlToken(initialUrl.repro);
      if (decoded.ok) {
        const res = this.importReproReport(decoded.report);
        if (!res.ok) {
          this.loadScenario(initialUrl.scenarioId, {
            presetId: initialUrl.presetId,
            seed: initialUrl.seed,
            autoSteps: initialUrl.steps,
            cameraId: initialUrl.camera,
            bodyId: initialUrl.body,
            params: initialUrl.params,
          });
          this.reproImportError = res.error ?? "Failed to import repro URL.";
          this.renderAllUi();
        }
      } else {
        this.loadScenario(initialUrl.scenarioId, {
          presetId: initialUrl.presetId,
          seed: initialUrl.seed,
          autoSteps: initialUrl.steps,
          cameraId: initialUrl.camera,
          bodyId: initialUrl.body,
          params: initialUrl.params,
        });
        this.reproImportError = decoded.error;
        this.renderAllUi();
      }
    } else {
      this.loadScenario(initialUrl.scenarioId, {
        presetId: initialUrl.presetId,
        seed: initialUrl.seed,
        autoSteps: initialUrl.steps,
        cameraId: initialUrl.camera,
        bodyId: initialUrl.body,
        params: initialUrl.params,
      });
    }
  }

  clearStatus(): void {
    this.lastReproVerification = null;
    this.reproImportError = null;
  }

  getReproVerification(): ReproVerificationResult | null {
    return this.lastReproVerification;
  }

  getReproImportError(): string | null {
    return this.reproImportError;
  }
}
