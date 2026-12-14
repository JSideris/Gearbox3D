import type { PhysicsEventRecord } from "../runner/scenario-runner.js";

type EventFilter = "all" | "collision" | "sleep";

export class EventsPanel {
  private readonly container: HTMLElement;
  private filter: EventFilter = "all";
  private lastEvents: PhysicsEventRecord[] = [];
  private lastSig = "";

  constructor(container: HTMLElement) {
    this.container = container;
    this.container.innerHTML = `
      <div class="subpanel-toolbar">
        <div class="mode-tabs" role="group" aria-label="Filter physics events">
          <button type="button" data-ev-filter="all" aria-pressed="true">All</button>
          <button type="button" data-ev-filter="collision" aria-pressed="false">Collision</button>
          <button type="button" data-ev-filter="sleep" aria-pressed="false">Sleep/Wake</button>
        </div>
        <span class="subpanel-count" id="ex-events-count">0 events</span>
      </div>
      <div class="table-wrap">
        <table class="compact-table">
          <thead>
            <tr>
              <th>Step</th>
              <th>Time (s)</th>
              <th>Event</th>
              <th>Bodies</th>
              <th>Impulse (N·s)</th>
            </tr>
          </thead>
          <tbody id="ex-events-body"></tbody>
        </table>
      </div>
    `;

    for (const btn of Array.from(
      this.container.querySelectorAll<HTMLButtonElement>("[data-ev-filter]"),
    )) {
      btn.addEventListener("click", () => {
        const f = btn.dataset.evFilter as EventFilter | undefined;
        if (!f) return;
        this.filter = f;
        for (const b of Array.from(
          this.container.querySelectorAll<HTMLButtonElement>("[data-ev-filter]"),
        )) {
          b.setAttribute("aria-pressed", String(b.dataset.evFilter === f));
        }
        this.lastSig = "";
        this.update(this.lastEvents);
      });
    }
  }

  update(events: PhysicsEventRecord[]): void {
    this.lastEvents = events;
    const filtered = events.filter((ev) => {
      if (this.filter === "collision") {
        return ev.type === "collisionStart" || ev.type === "collisionEnd";
      }
      if (this.filter === "sleep") {
        return ev.type === "sleep" || ev.type === "wake";
      }
      return true;
    });

    const tail = filtered[filtered.length - 1];
    const sig = `${this.filter}:${filtered.length}:${tail?.step ?? -1}:${tail?.type ?? ""}:${tail?.bodyIdA ?? -1}`;
    if (sig === this.lastSig) return;
    this.lastSig = sig;

    const countEl = this.container.querySelector("#ex-events-count");
    if (countEl) {
      countEl.textContent = `${filtered.length} event${filtered.length === 1 ? "" : "s"}`;
    }

    const tbody = this.container.querySelector("#ex-events-body");
    if (!tbody) return;

    if (filtered.length === 0) {
      tbody.innerHTML = `<tr><td colspan="5" class="empty-cell">No matching physics events captured yet.</td></tr>`;
      return;
    }

    // Show most recent 120 events newest-first for crisp live scanning
    const slice = filtered.slice(-120).reverse();
    tbody.innerHTML = slice
      .map((ev) => {
        const bodies =
          ev.bodyIdB !== undefined
            ? `#${ev.bodyIdA} ↔ #${ev.bodyIdB}`
            : `#${ev.bodyIdA}`;
        const imp =
          ev.impulse !== undefined ? ev.impulse.toFixed(3) : "—";
        return `
          <tr>
            <td><code>${ev.step}</code></td>
            <td><code>${ev.simTimeSec.toFixed(2)}</code></td>
            <td><span class="ev-badge ev-${ev.type}">${ev.type}</span></td>
            <td><code>${bodies}</code></td>
            <td><code>${imp}</code></td>
          </tr>`;
      })
      .join("");
  }

  reset(): void {
    this.lastEvents = [];
    this.lastSig = "";
    this.update([]);
  }
}
