import type { ReproReportV1 } from "../runner/repro-report.js";
import type { StepInputAction } from "../scenarios/types.js";
import type {
  ComparisonSide,
  IsolatedRuntimeClient,
  IsolatedRuntimeInitResult,
  RuntimeInfoSummary,
  RuntimeSideConfig,
  RuntimeStepSideData,
} from "./types.js";

interface PendingRpc {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

const activeIframes = new Set<HTMLIFrameElement>();

export function getActiveRuntimeIframeCount(): number {
  return activeIframes.size;
}

export interface IframeRuntimeClientOptions {
  hostUrl?: string;
  timeoutMs?: number;
  hostContainer?: HTMLElement;
}

/**
 * Parent-side typed MessageChannel RPC client managing a completely isolated
 * same-origin <iframe> runtime host (own window.gearbox3d, WASM heap, and ScenarioRunner).
 */
export class IframeRuntimeClient implements IsolatedRuntimeClient {
  readonly side: ComparisonSide;
  private readonly hostUrl: string;
  private readonly timeoutMs: number;
  private readonly hostContainer: HTMLElement | null;

  private iframe: HTMLIFrameElement | null = null;
  private port: MessagePort | null = null;
  private nextRequestId = 1;
  private pending = new Map<number, PendingRpc>();
  private ownedBlobUrls = new Set<string>();
  private runtimeInfo: RuntimeInfoSummary;

  constructor(side: ComparisonSide, options: IframeRuntimeClientOptions = {}) {
    this.side = side;
    this.hostUrl = options.hostUrl ?? "runtime-host.html";
    this.timeoutMs = options.timeoutMs ?? 15000;
    this.hostContainer = options.hostContainer ?? null;
    this.runtimeInfo = {
      side,
      buildId: "uninitialized",
      buildLabel: "Uninitialized",
      buildHash: "missing",
      environment: "browser",
      requestedMode: "st",
      actualMode: "st",
      threads: 1,
      crossOriginIsolated: Boolean(globalThis.crossOriginIsolated),
      sharedArrayBuffer: typeof SharedArrayBuffer !== "undefined",
      available: false,
      dt: 1 / 60,
    };
  }

  registerOwnedBlobUrl(url: string): void {
    this.ownedBlobUrls.add(url);
  }

  private async mountFreshIframe(): Promise<void> {
    await this.teardownIframe();

    const iframe = document.createElement("iframe");
    iframe.src = this.hostUrl;
    iframe.setAttribute("aria-hidden", "true");
    iframe.setAttribute("data-compare-side", this.side);
    iframe.style.display = "none";
    iframe.style.width = "0";
    iframe.style.height = "0";
    iframe.style.border = "0";
    iframe.style.position = "absolute";
    iframe.style.pointerEvents = "none";

    const parentEl = this.hostContainer ?? document.body;

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const cleanup = () => {
        window.removeEventListener("message", onReady);
        clearTimeout(timer);
      };

      const fail = (err: Error) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      };

      const timer = setTimeout(() => {
        fail(
          new Error(
            `Timed out waiting for isolated ${this.side} runtime iframe (${this.hostUrl}).`,
          ),
        );
      }, this.timeoutMs);

      const onReady = (ev: MessageEvent) => {
        if (ev.source !== iframe.contentWindow) return;
        const data = ev.data as { kind?: string } | null;
        if (data?.kind !== "gearbox-compare-host-ready") return;

        const channel = new MessageChannel();
        const port1 = channel.port1;
        this.port = port1;

        const onPortMessage = (portEv: MessageEvent) => {
          const msg = portEv.data as {
            kind?: string;
            id?: number;
            ok?: boolean;
            result?: unknown;
            error?: string;
          };
          if (msg?.kind === "gearbox-compare-port-attached") {
            if (!settled) {
              settled = true;
              cleanup();
              resolve();
            }
            return;
          }
          if (typeof msg?.id === "number") {
            const entry = this.pending.get(msg.id);
            if (!entry) return;
            this.pending.delete(msg.id);
            clearTimeout(entry.timer);
            if (msg.ok) entry.resolve(msg.result);
            else entry.reject(new Error(msg.error || "Isolated runtime RPC failed"));
          }
        };

        port1.onmessage = onPortMessage;
        port1.start();

        const targetOrigin =
          window.location.origin && window.location.origin !== "null"
            ? window.location.origin
            : "*";
        iframe.contentWindow?.postMessage(
          { kind: "gearbox-compare-attach-port", side: this.side },
          targetOrigin,
          [channel.port2],
        );
      };

      window.addEventListener("message", onReady);
      this.iframe = iframe;
      activeIframes.add(iframe);
      parentEl.appendChild(iframe);
    });
  }

  private callRpc<T>(
    method: string,
    params?: Record<string, unknown>,
    timeoutMs = this.timeoutMs,
  ): Promise<T> {
    if (!this.port) {
      return Promise.reject(
        new Error(`IframeRuntimeClient(${this.side}) port is not connected.`),
      );
    }
    const id = this.nextRequestId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(
          new Error(
            `RPC "${method}" timed out after ${timeoutMs}ms on ${this.side} iframe.`,
          ),
        );
      }, timeoutMs);
      this.pending.set(id, {
        resolve: resolve as (v: unknown) => void,
        reject,
        timer,
      });
      this.port!.postMessage({ id, method, params });
    });
  }

  async init(config: RuntimeSideConfig): Promise<IsolatedRuntimeInitResult> {
    await this.mountFreshIframe();
    const res = await this.callRpc<IsolatedRuntimeInitResult>(
      "init",
      config as unknown as Record<string, unknown>,
    );
    this.runtimeInfo = res.runtime;
    return res;
  }

  async step(
    count: number,
    opts?: { stopOnFailure?: boolean },
  ): Promise<RuntimeStepSideData> {
    return this.callRpc<RuntimeStepSideData>("step", {
      count,
      stopOnFailure: Boolean(opts?.stopOnFailure),
    });
  }

  async enqueueAction(
    action: Omit<StepInputAction, "step"> & { step?: number },
  ): Promise<StepInputAction> {
    return this.callRpc<StepInputAction>("enqueueAction", { action });
  }

  async replayToStep(
    targetStep: number,
    actions?: StepInputAction[],
  ): Promise<RuntimeStepSideData> {
    return this.callRpc<RuntimeStepSideData>("replayToStep", {
      targetStep,
      actions,
    });
  }

  async exportReproReport(meta?: {
    selectedBodyId?: number | null;
    cameraPresetId?: string;
  }): Promise<ReproReportV1> {
    return this.callRpc<ReproReportV1>("exportReproReport", meta ?? {});
  }

  getRuntimeInfo(): RuntimeInfoSummary {
    return { ...this.runtimeInfo };
  }

  private async teardownIframe(): Promise<void> {
    if (this.port) {
      try {
        await this.callRpc("dispose", {}, 1200);
      } catch {
        // Ignore teardown RPC errors
      }
    }
    for (const [, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.reject(new Error(`IframeRuntimeClient(${this.side}) disposed.`));
    }
    this.pending.clear();

    if (this.port) {
      this.port.onmessage = null;
      this.port.close();
      this.port = null;
    }

    if (this.iframe) {
      activeIframes.delete(this.iframe);
      this.iframe.remove();
      this.iframe = null;
    }
  }

  async dispose(): Promise<void> {
    await this.teardownIframe();
    for (const url of this.ownedBlobUrls) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Ignore revoke errors
      }
    }
    this.ownedBlobUrls.clear();
  }
}
