import * as fs from "fs";
import * as path from "path";
import { BufferView, RowView } from "../src/BufferAccessor";
import * as C from "../src/constants";

describe("Gearbox3D SoA Layout & BufferAccessor", () => {
  test("BufferView and RowView read/write strided SoA columns accurately", () => {
    const backing = new Float32Array(C.MAX_BODIES * C.BODY_SIZE_F);
    const view = new BufferView(backing, C.MAX_BODIES);
    let slotIndex = 42;
    const row = new RowView(
      () => backing,
      C.MAX_BODIES,
      () => slotIndex,
    );

    row.set(C.BODY_X_OFFSET, 1.5);
    row.set(C.BODY_Y_OFFSET, 2.5);
    row.set(C.BODY_Z_OFFSET, -3.5);
    row.add(C.BODY_NFY_OFFSET, 9.81);

    expect(view.get(42, C.BODY_X_OFFSET)).toBeCloseTo(1.5);
    expect(view.get(42, C.BODY_Y_OFFSET)).toBeCloseTo(2.5);
    expect(view.get(42, C.BODY_Z_OFFSET)).toBeCloseTo(-3.5);
    expect(view.get(42, C.BODY_NFY_OFFSET)).toBeCloseTo(9.81);

    // Moving slotIndex (as happens during swap-and-pop) transparently tracks the new slot
    slotIndex = 7;
    view.set(7, C.BODY_Z_OFFSET, 12.0);
    expect(row.get(C.BODY_Z_OFFSET)).toBeCloseTo(12.0);
  });

  test("TypeScript SoA constants match cpp/include/constants.h", () => {
    const headerPath = path.resolve(__dirname, "../../cpp/include/constants.h");
    const header = fs.readFileSync(headerPath, "utf8");

    const readMacro = (name: string): number => {
      const match = header.match(new RegExp(`#define\\s+${name}\\s+(\\d+)`));
      if (!match) throw new Error(`Macro ${name} not found in constants.h`);
      return Number(match[1]);
    };

    expect(C.MAX_BODIES).toBe(readMacro("MAX_BODIES"));
    expect(C.MAX_FIXTURES).toBe(readMacro("MAX_FIXTURES"));
    expect(C.BODY_SIZE_I).toBe(readMacro("BODY_IDATA_EPO"));
    expect(C.BODY_SIZE_F).toBe(readMacro("BODY_FDATA_EPO"));
    expect(C.FIXTURE_SIZE_I).toBe(readMacro("FIXTURE_IDATA_EPO"));
    expect(C.FIXTURE_SIZE_F).toBe(readMacro("FIXTURE_FDATA_EPO"));

    expect(C.BODY_QW_OFFSET).toBe(readMacro("BODY_FDATA_QW"));
    expect(C.BODY_WZ_OFFSET).toBe(readMacro("BODY_FDATA_WZ"));
    expect(C.BODY_W_INV_IYZ_OFFSET).toBe(readMacro("BODY_FDATA_W_INV_IYZ"));
    expect(C.BODY_INV_IXY_OFFSET).toBe(readMacro("BODY_FDATA_INV_IXY"));
    expect(C.BODY_INV_IXZ_OFFSET).toBe(readMacro("BODY_FDATA_INV_IXZ"));
    expect(C.BODY_INV_IYZ_OFFSET).toBe(readMacro("BODY_FDATA_INV_IYZ"));
    expect(C.BODY_PREV_QW_OFFSET).toBe(readMacro("BODY_FDATA_PREV_QW"));
    expect(C.FIXTURE_AZ2_OFFSET).toBe(readMacro("FIXTURE_FDATA_AZ2"));
  });
});
