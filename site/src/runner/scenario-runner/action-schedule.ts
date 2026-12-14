import type {
  ScenarioContext,
  StepInputAction,
  VisualHint,
} from "../../scenarios/types.js";
import {
  ActionDispatcher,
  type ActionEnvironmentHooks,
  type DragLineState,
} from "../action-dispatcher.js";

interface InternalScheduledAction extends StepInputAction {
  origin: "user" | "scenario";
  executed: boolean;
}

export interface ExecuteActionsCallbacks {
  captureEvents: boolean;
  envHooks: Omit<ActionEnvironmentHooks, "captureEvents" | "getVisualHint">;
  getVisualHint(bodyId: number): VisualHint | undefined;
  onBodyRemoved(bodyId: number): void;
  applyScenarioAction?: (ctx: ScenarioContext, action: StepInputAction) => void;
  onUserMutation(): void;
}

export class ActionSchedule {
  private dispatcher = new ActionDispatcher();
  private actions: InternalScheduledAction[] = [];
  private sceneRevision = 0;
  private referenceInvalidatedByActions = false;

  constructor(initialUserActions?: StepInputAction[]) {
    this.replaceUserActions(initialUserActions ?? []);
  }

  replaceUserActions(actions: StepInputAction[]): void {
    this.actions = actions.map((a) => ({
      step: a.step,
      type: a.type,
      payload: { ...a.payload },
      origin: "user",
      executed: false,
    }));
  }

  prepareForInit(): void {
    this.dispatcher.reset();
    this.referenceInvalidatedByActions = false;
    for (const a of this.actions) {
      a.executed = false;
    }
  }

  resetDispatcher(): void {
    this.dispatcher.reset();
  }

  bumpSceneRevision(): void {
    this.sceneRevision += 1;
  }

  getSceneRevision(): number {
    return this.sceneRevision;
  }

  isReferenceInvalidated(): boolean {
    return this.referenceInvalidatedByActions;
  }

  scheduleScenarioAction(action: StepInputAction): void {
    const keyPayload = JSON.stringify(action.payload ?? {});
    const exists = this.actions.some(
      (a) =>
        a.step === action.step &&
        a.type === action.type &&
        JSON.stringify(a.payload) === keyPayload,
    );
    if (!exists) {
      this.actions.push({
        step: action.step,
        type: action.type,
        payload: { ...action.payload },
        origin: "scenario",
        executed: false,
      });
    }
  }

  enqueueUserAction(
    action: Omit<StepInputAction, "step"> & { step?: number },
    currentStep: number,
  ): StepInputAction {
    const scheduled: InternalScheduledAction = {
      step: action.step ?? currentStep,
      type: action.type,
      payload: { ...action.payload },
      origin: "user",
      executed: false,
    };
    this.actions.push(scheduled);
    return {
      step: scheduled.step,
      type: scheduled.type,
      payload: { ...scheduled.payload },
    };
  }

  executeForStep(
    ctx: ScenarioContext,
    step: number,
    callbacks: ExecuteActionsCallbacks,
  ): boolean {
    let anyStructural = false;

    for (const action of this.actions) {
      if (action.step !== step || action.executed) continue;
      action.executed = true;

      const res = this.dispatcher.dispatch(ctx, action, {
        captureEvents: callbacks.captureEvents,
        ...callbacks.envHooks,
        getVisualHint: callbacks.getVisualHint,
      });

      if (res.removedBodyId !== undefined) {
        callbacks.onBodyRemoved(res.removedBodyId);
      }

      if (!res.handled && callbacks.applyScenarioAction) {
        callbacks.applyScenarioAction(ctx, action);
        if (action.origin === "user") {
          this.referenceInvalidatedByActions = true;
          callbacks.onUserMutation();
        }
      } else if (res.mutated && action.origin === "user") {
        this.referenceInvalidatedByActions = true;
        callbacks.onUserMutation();
      }

      if (res.structural) {
        anyStructural = true;
      }
    }

    if (anyStructural) {
      this.sceneRevision += 1;
    }
    return anyStructural;
  }

  getActiveDragLine(ctx: ScenarioContext | null): DragLineState | null {
    return this.dispatcher.getActiveDragLine(ctx);
  }

  getActions(): StepInputAction[] {
    return this.actions.map((a) => ({
      step: a.step,
      type: a.type,
      payload: { ...a.payload },
    }));
  }

  getUserActions(): StepInputAction[] {
    return this.actions
      .filter((a) => a.origin === "user")
      .map((a) => ({
        step: a.step,
        type: a.type,
        payload: { ...a.payload },
      }));
  }

  filterActionsForReplayToStep(
    targetStep: number,
    explicitActions?: StepInputAction[],
  ): { safeTarget: number; actions: StepInputAction[] } {
    const safeTarget = Math.max(0, Math.trunc(targetStep));
    const sourceActions = explicitActions ?? this.getUserActions();
    const actions = sourceActions.filter((a) =>
      safeTarget === 0 ? a.step === 0 : a.step < safeTarget,
    );
    return { safeTarget, actions };
  }
}
