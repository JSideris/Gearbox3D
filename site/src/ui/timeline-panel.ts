import type { StepInputAction } from "../scenarios/types.js";

export interface TimelinePanelOptions {
  container: HTMLElement;
  onReplayActions: () => void;
  onClearActions: () => void;
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function formatPayload(payload: Record<string, unknown>): string {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(payload)) {
    if (Array.isArray(v)) {
      const nums = v.map((n) => (typeof n === "number" ? n.toFixed(2) : String(n)));
      parts.push(`${k}=[${nums.join(", ")}]`);
    } else if (typeof v === "number") {
      parts.push(`${k}=${Number.isInteger(v) ? v : v.toFixed(3)}`);
    } else {
      parts.push(`${k}=${String(v)}`);
    }
  }
  return parts.join(", ");
}

export class TimelinePanel {
  private readonly container: HTMLElement;
  private readonly onReplayActions: () => void;
  private readonly onClearActions: () => void;
  private lastRenderSignature = "";

  constructor(options: TimelinePanelOptions) {
    this.container = options.container;
    this.onReplayActions = options.onReplayActions;
    this.onClearActions = options.onClearActions;

    this.container.innerHTML = `
      <div class="subpanel-toolbar">
        <span class="subpanel-count" id="ex-timeline-count">0 recorded actions</span>
        <div class="subpanel-btns">
          <button type="button" class="pill-btn" id="ex-replay-actions">Replay from Step 0</button>
          <button type="button" class="pill-btn" id="ex-clear-actions">Clear Actions &amp; Reset</button>
        </div>
      </div>
      <div class="table-wrap">
        <table class="compact-table">
          <thead>
            <tr>
              <th>#</th>
              <th>Step</th>
              <th>Type</th>
              <th>Payload</th>
            </tr>
          </thead>
          <tbody id="ex-timeline-body"></tbody>
        </table>
      </div>
    `;

    this.container
      .querySelector<HTMLButtonElement>("#ex-replay-actions")
      ?.addEventListener("click", () => this.onReplayActions());
    this.container
      .querySelector<HTMLButtonElement>("#ex-clear-actions")
      ?.addEventListener("click", () => this.onClearActions());
  }

  update(actions: StepInputAction[]): void {
    const sig = `${actions.length}:${actions[actions.length - 1]?.step ?? -1}:${actions[actions.length - 1]?.type ?? ""}`;
    if (sig === this.lastRenderSignature) return;
    this.lastRenderSignature = sig;

    const countEl = this.container.querySelector("#ex-timeline-count");
    if (countEl) {
      countEl.textContent = `${actions.length} recorded action${actions.length === 1 ? "" : "s"}`;
    }

    const tbody = this.container.querySelector("#ex-timeline-body");
    if (!tbody) return;

    if (actions.length === 0) {
      tbody.innerHTML = `<tr><td colspan="4" class="empty-cell">No step-indexed actions recorded yet. Interact with the viewport or inspector to record replayable actions.</td></tr>`;
      return;
    }

    tbody.innerHTML = actions
      .map(
        (a, idx) => `
          <tr>
            <td>${idx + 1}</td>
            <td><code>${a.step}</code></td>
            <td><code>${escapeHtml(a.type)}</code></td>
            <td><code>${escapeHtml(formatPayload(a.payload))}</code></td>
          </tr>`,
      )
      .join("");
  }

  reset(): void {
    this.lastRenderSignature = "";
    this.update([]);
  }
}
