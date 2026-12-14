import { ComparePageController } from "./compare/controller.js";

export { ComparePageController };

const controller = new ComparePageController();
controller.boot().catch((err) => {
  console.error("Failed to boot /compare/:", err);
});
