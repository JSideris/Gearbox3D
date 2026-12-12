import type { World } from "./world.js";
import type { CppForceFieldDef } from "./wasm-types.js";
import type { Vec3Like } from "./types.js";

export interface ForceFieldOptions {
  shape?: "box" | "sphere";
  min?: Vec3Like;
  max?: Vec3Like;
  center?: Vec3Like;
  radius?: number;
  force: Vec3Like;
  mask?: number;
}

function toCppDef(options: ForceFieldOptions): CppForceFieldDef {
  const sphere = options.shape === "sphere" || options.radius !== undefined;
  const filtered = options.mask !== undefined;
  const mask = (options.mask ?? 0xffffffff) >>> 0;
  if (sphere) {
    const c = options.center ?? { x: 0, y: 0, z: 0 };
    return {
      sphere: true,
      x: c.x,
      y: c.y,
      z: c.z,
      endX: options.radius ?? 1,
      endY: 0,
      endZ: 0,
      fx: options.force.x,
      fy: options.force.y,
      fz: options.force.z,
      filtered,
      mask,
    };
  }
  const min = options.min ?? { x: -1, y: -1, z: -1 };
  const max = options.max ?? { x: 1, y: 1, z: 1 };
  return {
    sphere: false,
    x: min.x,
    y: min.y,
    z: min.z,
    endX: max.x,
    endY: max.y,
    endZ: max.z,
    fx: options.force.x,
    fy: options.force.y,
    fz: options.force.z,
    filtered,
    mask,
  };
}

export class ForceField {
  readonly id: number;
  private world: World;
  private removed = false;

  constructor(world: World, options: ForceFieldOptions) {
    this.world = world;
    this.id = world.world.createForceField(toCppDef(options));
  }

  update(options: ForceFieldOptions) {
    if (this.removed) return;
    this.world.world.updateForceField(this.id, toCppDef(options));
  }

  remove() {
    if (this.removed) return;
    this.world.world.removeForceField(this.id);
    this.removed = true;
  }
}
