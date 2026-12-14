import {
  BODY_METRIC_DEFS,
  type BodyInspectionSnapshot,
  type BodyMetricQuantity,
} from "../runner/body-inspector.js";
import type { ScenarioRunner } from "../runner/scenario-runner.js";

export interface BodyInspectorOptions {
  container: HTMLElement;
  getRunner: () => ScenarioRunner | null;
  onSelectBody: (bodyId: number | null) => void;
  onFollowToggle: (bodyId: number) => void;
  isFollowingBody: (bodyId: number) => boolean;
  onPinMetric: (bodyId: number, quantity: BodyMetricQuantity) => void;
  onActionMutated: (opts?: { resumeIfPaused?: boolean; flush?: boolean }) => void;
}

function fmt(n: number, digits = 3): string {
  if (!Number.isFinite(n)) return "NaN";
  return n.toFixed(digits);
}

function fmtVec3(v: [number, number, number], digits = 2): string {
  return `(${fmt(v[0], digits)}, ${fmt(v[1], digits)}, ${fmt(v[2], digits)})`;
}

export class BodyInspectorPanel {
  private readonly container: HTMLElement;
  private readonly getRunner: () => ScenarioRunner | null;
  private readonly onSelectBody: (bodyId: number | null) => void;
  private readonly onFollowToggle: (bodyId: number) => void;
  private readonly isFollowingBody: (bodyId: number) => boolean;
  private readonly onPinMetric: (
    bodyId: number,
    quantity: BodyMetricQuantity,
  ) => void;
  private readonly onActionMutated: (opts?: {
    resumeIfPaused?: boolean;
    flush?: boolean;
  }) => void;

  private selectedBodyId: number | null = null;
  private lastStructureSig = "";
  private lastBodyListSig = "";

  private selectEl: HTMLSelectElement;
  private detailEl: HTMLElement;

  constructor(options: BodyInspectorOptions) {
    this.container = options.container;
    this.getRunner = options.getRunner;
    this.onSelectBody = options.onSelectBody;
    this.onFollowToggle = options.onFollowToggle;
    this.isFollowingBody = options.isFollowingBody;
    this.onPinMetric = options.onPinMetric;
    this.onActionMutated = options.onActionMutated;

    this.container.innerHTML = `
      <div class="insp-section">
        <label class="field">
          <span>Selected Body (Stable ID)</span>
          <select id="ex-body-select" aria-label="Select body to inspect"></select>
        </label>
        <div id="ex-body-detail" class="insp-detail"></div>
      </div>
    `;

    this.selectEl = this.container.querySelector<HTMLSelectElement>("#ex-body-select")!;
    this.detailEl = this.container.querySelector<HTMLElement>("#ex-body-detail")!;

    this.selectEl.addEventListener("change", () => {
      const raw = this.selectEl.value;
      if (raw === "") {
        this.onSelectBody(null);
      } else {
        const id = Number(raw);
        this.onSelectBody(Number.isFinite(id) ? id : null);
      }
    });
  }

  setSelectedBody(bodyId: number | null): void {
    this.selectedBodyId = bodyId;
    this.lastStructureSig = "";
    this.refresh();
  }

  getSelectedBodyId(): number | null {
    return this.selectedBodyId;
  }

  refresh(): void {
    const runner = this.getRunner();
    const world = runner?.getWorld();
    if (!runner || !world) {
      this.detailEl.innerHTML = `<p class="insp-empty">Simulation not initialized.</p>`;
      return;
    }

    // 1. Sync live body dropdown without resetting while user is focused on it
    const liveBodies: Array<{ id: number; slot: number; type: string }> = [];
    world.iterateBodies((b) => {
      const id = b.id ?? b.internalId;
      const typeLabel =
        b.type === 1 ? "Fixed" : b.type === 2 ? "Kinematic" : "Dynamic";
      liveBodies.push({ id, slot: b.index, type: typeLabel });
    });
    liveBodies.sort((a, b) => a.id - b.id);

    const listSig =
      liveBodies.map((b) => `${b.id}@${b.slot}`).join(",") +
      `|sel=${this.selectedBodyId ?? ""}`;
    if (listSig !== this.lastBodyListSig && document.activeElement !== this.selectEl) {
      this.lastBodyListSig = listSig;
      const opts = ['<option value="">None (click a body)</option>'];
      for (const b of liveBodies) {
        opts.push(
          `<option value="${b.id}"${b.id === this.selectedBodyId ? " selected" : ""}>ID #${b.id} (slot ${b.slot}) · ${b.type}</option>`,
        );
      }
      this.selectEl.innerHTML = opts.join("");
      if (
        this.selectedBodyId !== null &&
        liveBodies.some((b) => b.id === this.selectedBodyId)
      ) {
        this.selectEl.value = String(this.selectedBodyId);
      } else {
        this.selectEl.value = "";
      }
    }

    // 2. Inspect freshly by stable ID
    if (this.selectedBodyId === null) {
      if (this.lastStructureSig !== "none") {
        this.lastStructureSig = "none";
        this.detailEl.innerHTML = `<p class="insp-empty">Click any body in the viewport or pick one above to inspect pose, velocities, inertia, contacts, joints, and live materials.</p>`;
      }
      return;
    }

    const snap = runner.inspectBody(this.selectedBodyId);
    if (!snap) {
      const removedSig = `removed:${this.selectedBodyId}`;
      if (this.lastStructureSig !== removedSig) {
        this.lastStructureSig = removedSig;
        this.detailEl.innerHTML = `
          <div class="insp-removed" id="ex-body-removed">
            <strong>Body #${this.selectedBodyId} removed</strong>
            <p>This body was removed from the world. Surviving bodies retain their stable external IDs across SoA swap-and-pop; select another body above.</p>
          </div>
        `;
      }
      return;
    }

    const hasDiag =
      snap.islandId !== undefined ||
      snap.contactManifolds !== undefined ||
      snap.buoyancyForces !== undefined ||
      snap.aeroVectors !== undefined;
    const structSig = `body:${snap.stableId}:rev=${runner.getSceneRevision()}:f=${snap.fixtures.length}:j=${snap.joints.length}:sub=${snap.submersion ? 1 : 0}:diag=${hasDiag ? 1 : 0}`;
    if (structSig !== this.lastStructureSig) {
      this.lastStructureSig = structSig;
      this.buildDetailDom(snap);
    }
    this.updateLiveReadouts(snap);
  }

  private buildDetailDom(snap: BodyInspectionSnapshot): void {
    const isDyn = snap.type === "dynamic";
    const pinBtn = (q: BodyMetricQuantity) =>
      `<button type="button" class="pin-btn" data-pin-metric="${q}" title="Pin ${BODY_METRIC_DEFS[q].label} to chart">+</button>`;

    const fixturesHtml = snap.fixtures
      .map(
        (f) => `
      <div class="insp-subcard" data-fixture-idx="${f.fixtureIndex}">
        <div class="insp-subhead">
          <span>Fixture #${f.fixtureIndex} · ${f.shapeName}</span>
          <code>slot ${f.slotIndex}</code>
        </div>
        <div class="insp-edit-grid">
          <label><span>Restitution</span><input type="number" step="0.05" min="0" max="1" data-mat="restitution" value="${f.restitution.toFixed(2)}" /></label>
          <label><span>sFriction</span><input type="number" step="0.05" min="0" max="2" data-mat="sFriction" value="${f.sFriction.toFixed(2)}" /></label>
          <label><span>kFriction</span><input type="number" step="0.05" min="0" max="2" data-mat="kFriction" value="${f.kFriction.toFixed(2)}" /></label>
          <label><span>Density</span><input type="number" step="0.25" min="0.01" max="20000" data-mat="density" value="${f.density.toFixed(2)}" /></label>
          <label><span>Category (hex)</span><input type="text" data-filter="categoryBits" value="0x${f.categoryBits.toString(16)}" /></label>
          <label><span>Mask (hex)</span><input type="text" data-filter="maskBits" value="0x${f.maskBits.toString(16)}" /></label>
        </div>
        <div class="insp-edit-row">
          <label class="insp-check"><input type="checkbox" data-filter="isSensor"${f.isSensor ? " checked" : ""} /> Sensor</label>
          <button type="button" class="pill-btn btn-xs" data-apply-fixture="${f.fixtureIndex}">Apply Material/Filter</button>
        </div>
      </div>`,
      )
      .join("");

    const jointsHtml =
      snap.joints.length === 0
        ? ""
        : `<div class="insp-block">
            <h4>Connected Joints (${snap.joints.length})</h4>
            ${snap.joints
              .map(
                (j) => `
              <div class="insp-subcard" data-joint-id="${j.jointId}">
                <div class="insp-subhead">
                  <span>Joint #${j.jointId} · ${j.kind}</span>
                  <button type="button" class="pill-btn btn-xs btn-danger" data-remove-joint="${j.jointId}">Remove</button>
                </div>
                <div class="insp-kv"><span>Reaction F</span><code data-jrf="${j.jointId}"></code></div>
                <div class="insp-kv"><span>Reaction τ</span><code data-jrt="${j.jointId}"></code></div>
                ${
                  j.kind === "spring"
                    ? `<div class="insp-edit-grid">
                        <label><span>Length</span><input type="number" step="0.1" min="0" data-jfield="length" value="${(j.length ?? 1).toFixed(2)}" /></label>
                        <label><span>Freq (Hz)</span><input type="number" step="0.25" min="0" data-jfield="frequencyHz" value="${(j.frequencyHz ?? 3).toFixed(2)}" /></label>
                        <label><span>Damping</span><input type="number" step="0.05" min="0" data-jfield="dampingRatio" value="${(j.dampingRatio ?? 0.5).toFixed(2)}" /></label>
                       </div>
                       <button type="button" class="pill-btn btn-xs" data-apply-joint="${j.jointId}">Update Joint</button>`
                    : j.kind === "distance"
                      ? `<div class="insp-edit-grid">
                          <label><span>Length</span><input type="number" step="0.1" min="0" data-jfield="length" value="${(j.length ?? 1).toFixed(2)}" /></label>
                         </div>
                         <button type="button" class="pill-btn btn-xs" data-apply-joint="${j.jointId}">Update Joint</button>`
                      : j.kind === "gear"
                        ? `<div class="insp-edit-grid">
                            <label><span>Ratio</span><input type="number" step="0.25" data-jfield="ratio" value="${(j.ratio ?? 1).toFixed(2)}" /></label>
                           </div>
                           <button type="button" class="pill-btn btn-xs" data-apply-joint="${j.jointId}">Update Joint</button>`
                        : ""
                }
              </div>`,
              )
              .join("")}
          </div>`;

    this.detailEl.innerHTML = `
      <div class="insp-id-strip">
        <span class="badge" data-r="id">ID #${snap.stableId}</span>
        <span class="badge" data-r="slot">slot ${snap.slotIndex}</span>
        <span class="badge" data-r="type">${snap.type}</span>
        <span class="badge" data-r="sleep">${snap.isSleeping ? "Sleeping" : "Awake"}</span>
      </div>

      <div class="insp-actions">
        <button type="button" class="pill-btn btn-xs" id="ex-insp-follow" aria-pressed="${this.isFollowingBody(snap.stableId)}">Follow</button>
        ${isDyn ? `<button type="button" class="pill-btn btn-xs" id="ex-insp-wake">Wake/Sleep</button>` : ""}
        ${isDyn ? `<button type="button" class="pill-btn btn-xs" id="ex-insp-impulse">Off-Center Impulse</button>` : ""}
        ${isDyn ? `<button type="button" class="pill-btn btn-xs" id="ex-insp-torque">Torque</button>` : ""}
        <button type="button" class="pill-btn btn-xs" id="ex-insp-duplicate">Duplicate</button>
        <button type="button" class="pill-btn btn-xs btn-danger" id="ex-insp-remove">Remove</button>
      </div>

      <div class="insp-block">
        <h4>Kinematics &amp; Inertia</h4>
        <div class="insp-kv"><span>Pos (x,y,z)</span><code data-r="pos"></code><span class="pin-group">${pinBtn("x")}${pinBtn("y")}${pinBtn("z")}</span></div>
        <div class="insp-kv"><span>Euler (°)</span><code data-r="euler"></code></div>
        <div class="insp-kv"><span>Lin Vel</span><code data-r="vel"></code><span class="pin-group">${pinBtn("speed")}</span></div>
        <div class="insp-kv"><span>Ang Vel</span><code data-r="angVel"></code><span class="pin-group">${pinBtn("angSpeed")}</span></div>
        <div class="insp-kv"><span>Mass / KE</span><code data-r="massKe"></code><span class="pin-group">${pinBtn("keLin")}${pinBtn("keRot")}</span></div>
        <div class="insp-kv"><span>Inertia (Ix,Iy,Iz)</span><code data-r="inertia"></code></div>
        <div class="insp-kv"><span>Force / Torque</span><code data-r="force"></code></div>
        <div class="insp-kv"><span>Contacts</span><code data-r="contacts"></code></div>
        ${
          snap.submersion
            ? `<div class="insp-kv"><span>Submersion</span><code data-r="submersion"></code><span class="pin-group">${pinBtn("submersionFraction")}</span></div>`
            : ""
        }
      </div>

      ${jointsHtml}

      ${
        snap.islandId !== undefined ||
        snap.contactManifolds !== undefined ||
        snap.buoyancyForces !== undefined ||
        snap.aeroVectors !== undefined
          ? `<div class="insp-block" id="ex-insp-diagnostics">
              <h4>Engine Diagnostics</h4>
              <div class="insp-kv"><span>Island ID</span><code data-r="diagIsland"></code></div>
              <div class="insp-diag-list" data-r="diagManifolds"></div>
              <div class="insp-diag-list" data-r="diagBuoyancy"></div>
              <div class="insp-diag-list" data-r="diagAero"></div>
            </div>`
          : ""
      }

      <div class="insp-block">
        <h4>Fixtures (${snap.fixtures.length})</h4>
        ${fixturesHtml}
      </div>
    `;

    this.bindDetailEvents(snap.stableId);
  }

  private bindDetailEvents(bodyId: number): void {
    const runner = this.getRunner();
    if (!runner) return;

    this.detailEl
      .querySelector<HTMLButtonElement>("#ex-insp-follow")
      ?.addEventListener("click", () => {
        this.onFollowToggle(bodyId);
        this.refresh();
      });

    this.detailEl
      .querySelector<HTMLButtonElement>("#ex-insp-wake")
      ?.addEventListener("click", () => {
        const cur = this.getRunner()?.inspectBody(bodyId);
        if (!cur) return;
        this.getRunner()?.enqueueAction({
          type: cur.isSleeping ? "wakeBody" : "sleepBody",
          payload: { bodyId },
        });
        this.getRunner()?.flushCurrentStepActions();
        this.onActionMutated({ flush: true });
      });

    this.detailEl
      .querySelector<HTMLButtonElement>("#ex-insp-impulse")
      ?.addEventListener("click", () => {
        this.getRunner()?.enqueueAction({
          type: "impulse",
          payload: {
            bodyId,
            jx: 4.5,
            jy: 3.0,
            jz: 0,
            px: 0.25,
            py: 0.3,
            pz: 0.15,
          },
        });
        this.onActionMutated({ resumeIfPaused: true });
      });

    this.detailEl
      .querySelector<HTMLButtonElement>("#ex-insp-torque")
      ?.addEventListener("click", () => {
        this.getRunner()?.enqueueAction({
          type: "torque",
          payload: { bodyId, iax: 0, iay: 3.5, iaz: 1.2 },
        });
        this.onActionMutated({ resumeIfPaused: true });
      });

    this.detailEl
      .querySelector<HTMLButtonElement>("#ex-insp-duplicate")
      ?.addEventListener("click", () => {
        const r = this.getRunner();
        if (!r) return;
        r.enqueueAction({
          type: "duplicateBody",
          payload: { sourceBodyId: bodyId, offset: [0.85, 0.85, 0] },
        });
        r.flushCurrentStepActions();
        this.onActionMutated({ flush: true });
      });

    this.detailEl
      .querySelector<HTMLButtonElement>("#ex-insp-remove")
      ?.addEventListener("click", () => {
        const r = this.getRunner();
        if (!r) return;
        r.enqueueAction({
          type: "removeBody",
          payload: { bodyId },
        });
        r.flushCurrentStepActions();
        this.onActionMutated({ flush: true });
      });

    for (const btn of Array.from(
      this.detailEl.querySelectorAll<HTMLButtonElement>("[data-pin-metric]"),
    )) {
      btn.addEventListener("click", () => {
        const q = btn.dataset.pinMetric as BodyMetricQuantity | undefined;
        if (q) this.onPinMetric(bodyId, q);
      });
    }

    for (const btn of Array.from(
      this.detailEl.querySelectorAll<HTMLButtonElement>("[data-apply-fixture]"),
    )) {
      btn.addEventListener("click", () => {
        const idx = Number(btn.dataset.applyFixture);
        const card = this.detailEl.querySelector<HTMLElement>(
          `[data-fixture-idx="${idx}"]`,
        );
        const r = this.getRunner();
        if (!card || !r) return;

        const rest = Number(
          card.querySelector<HTMLInputElement>('[data-mat="restitution"]')?.value,
        );
        const sf = Number(
          card.querySelector<HTMLInputElement>('[data-mat="sFriction"]')?.value,
        );
        const kf = Number(
          card.querySelector<HTMLInputElement>('[data-mat="kFriction"]')?.value,
        );
        const dens = Number(
          card.querySelector<HTMLInputElement>('[data-mat="density"]')?.value,
        );

        r.enqueueAction({
          type: "setMaterial",
          payload: {
            bodyId,
            fixtureIndex: idx,
            restitution: rest,
            sFriction: sf,
            kFriction: kf,
            density: dens,
          },
        });

        const catRaw =
          card.querySelector<HTMLInputElement>('[data-filter="categoryBits"]')
            ?.value ?? "0x1";
        const maskRaw =
          card.querySelector<HTMLInputElement>('[data-filter="maskBits"]')
            ?.value ?? "0xffffffff";
        const isSensor = Boolean(
          card.querySelector<HTMLInputElement>('[data-filter="isSensor"]')
            ?.checked,
        );
        const cat = parseInt(catRaw, 16);
        const mask = parseInt(maskRaw, 16);
        r.enqueueAction({
          type: "setFilter",
          payload: {
            bodyId,
            fixtureIndex: idx,
            categoryBits: Number.isFinite(cat) ? cat >>> 0 : 1,
            maskBits: Number.isFinite(mask) ? mask >>> 0 : 0xffffffff,
            isSensor,
          },
        });
        r.flushCurrentStepActions();
        this.onActionMutated({ flush: true });
      });
    }

    for (const btn of Array.from(
      this.detailEl.querySelectorAll<HTMLButtonElement>("[data-apply-joint]"),
    )) {
      btn.addEventListener("click", () => {
        const jointId = Number(btn.dataset.applyJoint);
        const card = this.detailEl.querySelector<HTMLElement>(
          `[data-joint-id="${jointId}"]`,
        );
        const r = this.getRunner();
        if (!card || !r) return;
        const payload: Record<string, unknown> = { jointId };
        for (const inp of Array.from(
          card.querySelectorAll<HTMLInputElement>("[data-jfield]"),
        )) {
          const field = inp.dataset.jfield;
          if (field) payload[field] = Number(inp.value);
        }
        r.enqueueAction({ type: "updateJoint", payload });
        r.flushCurrentStepActions();
        this.onActionMutated({ flush: true });
      });
    }

    for (const btn of Array.from(
      this.detailEl.querySelectorAll<HTMLButtonElement>("[data-remove-joint]"),
    )) {
      btn.addEventListener("click", () => {
        const jointId = Number(btn.dataset.removeJoint);
        const r = this.getRunner();
        if (!r) return;
        r.enqueueAction({ type: "removeJoint", payload: { jointId } });
        r.flushCurrentStepActions();
        this.onActionMutated({ flush: true });
      });
    }
  }

  private updateLiveReadouts(snap: BodyInspectionSnapshot): void {
    const set = (key: string, text: string) => {
      const el = this.detailEl.querySelector<HTMLElement>(`[data-r="${key}"]`);
      if (el) el.textContent = text;
    };

    set("slot", `slot ${snap.slotIndex}`);
    set("sleep", snap.isSleeping ? "Sleeping" : "Awake");
    set("pos", fmtVec3(snap.position, 2));
    set("euler", fmtVec3(snap.eulerDeg, 1));
    set("vel", `${fmtVec3(snap.linearVelocity, 2)} |${fmt(snap.speed, 2)}|`);
    set(
      "angVel",
      `${fmtVec3(snap.angularVelocity, 2)} |${fmt(snap.angularSpeed, 2)}|`,
    );
    set(
      "massKe",
      `${fmt(snap.mass, 2)} kg · ${fmt(snap.keLinJ + snap.keRotJ, 2)} J`,
    );
    set("inertia", fmtVec3(snap.localInertia, 2));
    set("force", `${fmtVec3(snap.force, 1)} / ${fmtVec3(snap.torque, 1)}`);
    set(
      "contacts",
      snap.contacts.inContact
        ? snap.contacts.partnerBodyIds.length > 0
          ? `Active (${snap.contacts.partnerBodyIds.map((id) => `#${id}`).join(", ")})`
          : "Active"
        : "None",
    );
    if (snap.submersion) {
      set(
        "submersion",
        `${(snap.submersion.fraction * 100).toFixed(1)}% · ${fmt(snap.submersion.volume, 2)} m³`,
      );
    }

    const followBtn = this.detailEl.querySelector<HTMLButtonElement>("#ex-insp-follow");
    if (followBtn) {
      followBtn.setAttribute(
        "aria-pressed",
        String(this.isFollowingBody(snap.stableId)),
      );
    }

    for (const j of snap.joints) {
      const rf = this.detailEl.querySelector<HTMLElement>(
        `[data-jrf="${j.jointId}"]`,
      );
      if (rf) rf.textContent = fmtVec3(j.reactionForce, 1);
      const rt = this.detailEl.querySelector<HTMLElement>(
        `[data-jrt="${j.jointId}"]`,
      );
      if (rt) rt.textContent = fmtVec3(j.reactionTorque, 1);
    }

    // Opt-in diagnostic readouts (only present when diagnostics are enabled)
    if (snap.islandId !== undefined) {
      set(
        "diagIsland",
        snap.islandId !== null ? `#${snap.islandId}` : "None (sleeping/fixed)",
      );
    }
    const manifoldsEl = this.detailEl.querySelector<HTMLElement>(
      '[data-r="diagManifolds"]',
    );
    if (manifoldsEl && snap.contactManifolds) {
      if (snap.contactManifolds.length === 0) {
        manifoldsEl.innerHTML =
          '<div class="insp-kv"><span>Manifolds</span><code>0 active</code></div>';
      } else {
        manifoldsEl.innerHTML = snap.contactManifolds
          .map(
            (m) =>
              `<div class="insp-kv"><span>vs #${m.partnerBodyId} (${m.pointCount}pt)</span><code>depth=${fmt(m.maxDepth, 4)}m · J=${fmt(m.totalNormalImpulse, 2)}</code></div>`,
          )
          .join("");
      }
    }
    const buoyEl = this.detailEl.querySelector<HTMLElement>(
      '[data-r="diagBuoyancy"]',
    );
    if (buoyEl && snap.buoyancyForces !== undefined) {
      const bf = snap.buoyancyForces;
      buoyEl.innerHTML = bf
        ? `<div class="insp-kv"><span>Buoyancy F / τ</span><code>F=${fmtVec3([bf.buoyantForce.x, bf.buoyantForce.y, bf.buoyantForce.z], 1)} · τ=${fmtVec3([bf.rightingTorque.x, bf.rightingTorque.y, bf.rightingTorque.z], 1)}</code></div>`
        : "";
    }
    const aeroEl = this.detailEl.querySelector<HTMLElement>(
      '[data-r="diagAero"]',
    );
    if (aeroEl && snap.aeroVectors) {
      aeroEl.innerHTML = snap.aeroVectors
        .map((a, idx) => {
          const lift = Math.hypot(a.liftForce.x, a.liftForce.y, a.liftForce.z);
          const drag = Math.hypot(a.dragForce.x, a.dragForce.y, a.dragForce.z);
          const aoaDeg = (a.alpha * 180) / Math.PI;
          return `<div class="insp-kv"><span>Aero[${idx}] ${a.kind}</span><code>L=${fmt(lift, 2)}N · D=${fmt(drag, 2)}N · α=${fmt(aoaDeg, 1)}°</code></div>`;
        })
        .join("");
    }
  }
}
