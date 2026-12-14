import type { RenderMode } from "../../renderer/viewport-renderer.js";
import type { GearboxSiteTestHook } from "../../types/globals.js";
import type { ExamplesWorkbench } from "./workbench-controller.js";

export function createExamplesTestHook(
  workbench: ExamplesWorkbench,
): GearboxSiteTestHook {
  return {
    get scenarioId() {
      return workbench.getActiveScenario().id;
    },
    get presetId() {
      return workbench.getCurrentPresetId();
    },
    get seed() {
      return workbench.getCurrentSeed();
    },
    getStep() {
      return workbench.getRunner()?.getStep() ?? 0;
    },
    stepTo(targetStep: number) {
      return workbench.stepTo(targetStep);
    },
    setMode(mode: RenderMode) {
      workbench.setMode(mode, false);
    },
    getMode() {
      return workbench.getMode();
    },
    selectScenario(id: string) {
      workbench.loadScenario(id);
    },
    getCsv() {
      return workbench.getRunner()?.getTelemetry().toCsv() ?? "";
    },
    getTelemetrySummary() {
      const s = workbench.getRunner()!.getTelemetry().getSummary();
      return {
        sampleCount: s.sampleCount,
        physicsMedianMs: s.physicsMedianMs,
        physicsP95Ms: s.physicsP95Ms,
        physicsMeanMs: s.physicsMeanMs,
        renderMedianMs: s.renderMedianMs,
        renderMeanMs: s.renderMeanMs,
        fps: s.fps,
        wasmHeapBytes: s.wasmHeapBytes,
        worldEstimatedBytes: s.worldEstimatedBytes,
      };
    },
    getResourceCounts() {
      return workbench.getResourceCounts();
    },
    dispose() {
      workbench.dispose();
    },
    listScenarioIds() {
      return workbench.getAllScenarios().map((s) => s.id);
    },
    inspectBody(bodyId: number) {
      return workbench.getRunner()?.inspectBody(bodyId) ?? null;
    },
    getActions() {
      return workbench.getRunner()?.getActions() ?? [];
    },
    getEvents() {
      return workbench.getRunner()?.getEvents() ?? [];
    },
    selectBody(bodyId: number | null) {
      workbench.setSelectedBody(bodyId);
    },
    getSelectedBodyId() {
      return workbench.getSelectedBodyId();
    },
    isReferenceValid() {
      return workbench.getRunner()?.isReferenceValid() ?? false;
    },
    exportReproReport() {
      return workbench.exportReproReport();
    },
    buildReproUrl() {
      return workbench.buildReproUrl();
    },
    importReproReport(report: unknown) {
      const res = workbench.importReproReport(report);
      if (!res.verification) return res;
      const { runner: _unused, ...serializable } = res.verification;
      return { ok: res.ok, error: res.error, verification: serializable };
    },
    getReproVerification() {
      const v = workbench.getReproVerification();
      if (!v) return null;
      const { runner: _unused, ...serializable } = v;
      return serializable;
    },
    setPauseOnFailure(enabled: boolean) {
      workbench.setPauseOnFailure(enabled);
    },
    getFirstFailure() {
      return workbench.getFirstFailure();
    },
    rewindTo(step: number) {
      return workbench.rewindTo(step);
    },
    getRewindState() {
      return workbench.getRewindState();
    },
    resumeFromRewind() {
      workbench.resumeFromRewind();
    },
    setDiagnosticsEnabled(enabled: boolean) {
      workbench.setDiagnosticsEnabled(enabled);
    },
    getDiagnosticsSnapshot() {
      return workbench.getDiagnosticsSnapshot();
    },
    enqueueAction(action: { step?: number; type: string; payload: Record<string, unknown> }) {
      return workbench.enqueueAction(action);
    },
  };
}
