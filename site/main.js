import * as T from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

const $ = (s) => document.querySelector(s);
const lab = $("#lab"),
  canvas = $("canvas"),
  status = $("#status"),
  chooser = $("select");
const pause = $("#pause"),
  gravity = $("#gravity"),
  expand = $("#expand");
const example = $("pre code");
const html = example.textContent;
const moduleCode =
  'import engine from "gearbox3d";\n\n' +
  html
    .split("\n")
    .slice(3, -1)
    .map((line) => line.slice(2))
    .join("\n");
const instructions = $("#instructions");
const npmInstructions = instructions.innerHTML;
const link = $("#package");
const npmUrl = link.href;
function showExample(useNpm) {
  example.textContent = useNpm ? moduleCode : html;
  $("#npm").setAttribute("aria-pressed", useNpm);
  $("#standalone").setAttribute("aria-pressed", !useNpm);
  instructions.innerHTML = useNpm
    ? npmInstructions
    : "Download the standalone engine and save this example as <code>index.html</code> beside it. Open the page to see the ball’s height after one second.";
  link.href = useNpm ? npmUrl : "gearbox3d.js";
  link.toggleAttribute("download", !useNpm);
  link.textContent = useNpm ? "View on npm ↗" : "Download gearbox3d.js ↓";
}
$("#npm").onclick = () => showExample(true);
$("#standalone").onclick = () => showExample(false);
showExample(true);
for (const button of document.querySelectorAll("[data-copy]")) {
  const feedback =
    button.id === "copy" ? button : document.createElement("span");
  if (feedback !== button) button.append(feedback);
  feedback.setAttribute("aria-live", "polite");
  const initial = feedback.textContent;
  let timer;
  button.onclick = async () => {
    const target = $(button.dataset.copy);
    try {
      await navigator.clipboard.writeText(target.textContent);
      feedback.textContent = "Copied!";
    } catch {
      window.getSelection().selectAllChildren(target);
      feedback.textContent = "Selected";
    }
    clearTimeout(timer);
    timer = setTimeout(() => (feedback.textContent = initial), 1800);
  };
}
function label(button, text) {
  button.title = text;
  button.setAttribute("aria-label", text);
}
async function start() {
  const engine = window.gearbox3d;
  await engine.init({ mode: "st" });
  const world = engine.createWorld();
  const renderer = new T.WebGLRenderer({
    canvas,
    alpha: true,
    antialias: true,
  });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.8));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  const camera = new T.OrthographicCamera(-4, 4, 4, -4, 0.1, 80);
  const scene = new T.Scene();
  const pmrem = new T.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  scene.environment = pmrem.fromScene(room, 0.04).texture;
  scene.environmentIntensity = 0.58;
  room.dispose();
  pmrem.dispose();
  const sun = new T.DirectionalLight(0xfff8ed, 2.15);
  sun.position.set(-4, 10, 4);
  sun.castShadow = true;
  Object.assign(sun.shadow.camera, { left: -6, right: 6, bottom: -6, top: 6 });
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.normalBias = 0.022;
  scene.add(sun);
  const floor = new T.Mesh(
    new T.PlaneGeometry(60, 60),
    new T.ShadowMaterial({ opacity: 0.14 }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);
  const materials = [0xff4b06, 0x252832, 0xe2e4e7].map(
    (color, i) =>
      new T.MeshStandardMaterial({
        color,
        roughness: 0.29,
        metalness: i === 1 ? 0.45 : 0.12,
      }),
  );
  const cube = new RoundedBoxGeometry(1, 1, 1, 4, 0.065),
    sphere = new T.SphereGeometry(0.5, 36, 24);
  const objects = [];
  let yaw,
    pitch,
    paused,
    falling,
    dirty = true,
    visible = true;
  function add(x, y, z, color, size = 1, ball = false) {
    const mesh = new T.Mesh(ball ? sphere : cube, materials[color]);
    mesh.scale.setScalar(size);
    mesh.castShadow = mesh.receiveShadow = true;
    const body = world.createBody({
      id: objects.length + 2,
      x,
      y,
      z,
      density: 1,
      shape: ball ? engine.shapes.SPHERE : engine.shapes.BOX,
      width: size,
      height: size,
      depth: size,
      radius: size / 2,
      restitution: ball ? 0.78 : 0.18,
      sFriction: 0.7,
      kFriction: 0.6,
      canSleep: false,
    });
    mesh.userData.body = body;
    objects.push(mesh);
    scene.add(mesh);
    return body;
  }
  function setGravity(on) {
    falling = on;
    world.setGravity(0, on ? -9.81 : 0, 0);
    gravity.setAttribute("aria-pressed", on);
  }
  function setPause(on) {
    paused = on;
    status.textContent = on ? "Paused" : "Live";
    status.classList.toggle("live", !on);
    label(pause, on ? "Play" : "Pause");
    pause.innerHTML = on
      ? '<svg><use href="#play"/></svg>'
      : '<svg><path d="M8 5v14m8-14v14" stroke-width="3"/></svg>';
  }
  function reset(index = chooser.selectedIndex) {
    chooser.selectedIndex = index;
    world.clear();
    world.setTimeStep(1 / 60);
    for (const mesh of objects) scene.remove(mesh);
    objects.length = 0;
    world.createBody({
      id: 1,
      type: engine.bodyTypes.FIXED_OBJECT,
      shape: engine.shapes.PLANE,
      nx: 0,
      ny: 1,
      nz: 0,
      restitution: 0.8,
    });
    // Keep the bodies inside a transparent, six-sided simulation volume.
    for (const [axis, sign] of [
      ["x", 1],
      ["x", -1],
      ["z", 1],
      ["z", -1],
      ["y", -1],
    ]) {
      world.createBody({
        type: engine.bodyTypes.FIXED_OBJECT,
        shape: engine.shapes.BOX,
        x: 0,
        y: 3,
        z: 0,
        width: 8,
        height: 8,
        depth: 8,
        [axis]: axis === "y" ? 6.95 : -sign * 2.95,
        [axis === "x" ? "width" : axis === "y" ? "height" : "depth"]: 0.3,
        restitution: 0.5,
      });
    }
    yaw = 0.68;
    pitch = 0.46;
    setGravity(index !== 0);
    if (index === 0) {
      const colors = [
        1, 2, 0, 2, 0, 1, 0, 1, 2, 2, 1, 2, 1, 0, 0, 1, 2, 0, 0, 2, 1, 2, 1, 2,
        1, 0, 2,
      ];
      for (let y = -1; y <= 1; y++)
        for (let z = -1; z <= 1; z++)
          for (let x = -1; x <= 1; x++) {
            const i = objects.length;
            const spread = [2, 6, 20, 24, 26].includes(i) ? 1.65 : 1.29;
            const body = add(
              x * spread,
              3.25 + y * spread,
              z * spread,
              colors[i],
            );
            if (spread > 1.5) {
              body.setOrientation(
                ...new T.Quaternion()
                  .setFromEuler(new T.Euler(0.19 * x, 0.22 * z, -0.2 * y))
                  .toArray(),
              );
              body.wy = 0.12 * x;
              body.wx = 0.073 * z;
            }
          }
    } else if (index === 1) {
      for (let y = 0; y < 6; y++)
        for (let x = -1; x <= 1; x++)
          for (let z = 0; z < 2; z++)
            add(
              x * 0.94,
              0.46 + y * 0.921,
              (z - 0.5) * 0.94,
              (x + y + z + 1) % 3,
              0.92,
            );
    } else {
      for (let y = 0; y < 5; y++)
        for (let x = -1; x <= 1; x++)
          for (let z = -1; z <= 1; z++)
            add(
              x * 1.08 + 0.17 * Math.sin(y + z),
              1.5 + y * 1.07 + 0.12 * x,
              z * 1.08 + 0.2 * Math.cos(x + y),
              objects.length % 4 === 3 ? 0 : objects.length % 3,
              0.91,
              true,
            );
    }
    setPause(matchMedia("(prefers-reduced-motion: reduce)").matches);
    dirty = true;
    $("#stats").textContent = objects.length + " bodies";
  }
  function draw() {
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    const height = Math.max(
        falling || chooser.selectedIndex ? 9.1 : 7.6,
        (8.6 * h) / w,
      ),
      width = (height * w) / h;
    Object.assign(camera, {
      left: -width / 2,
      right: width / 2,
      top: height / 2,
      bottom: -height / 2,
    });
    camera.updateProjectionMatrix();
    camera.position
      .set(
        Math.sin(yaw) * Math.cos(pitch),
        Math.sin(pitch),
        Math.cos(yaw) * Math.cos(pitch),
      )
      .multiplyScalar(20);
    camera.position.y += 3;
    camera.lookAt(0, 3, 0);
    for (const mesh of objects) {
      const b = mesh.userData.body;
      mesh.position.set(b.x, b.y, b.z);
      mesh.quaternion.set(b.qx, b.qy, b.qz, b.qw);
    }
    renderer.render(scene, camera);
    if (!canvas.classList.contains("ready")) canvas.classList.add("ready");
    dirty = false;
  }
  new ResizeObserver(() => {
    renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
    dirty = true;
  }).observe(canvas);
  new IntersectionObserver(
    ([entry]) => (visible = entry.isIntersecting),
  ).observe(canvas);
  reset();
  gravity.onclick = () => {
    setGravity(!falling);
    setPause(false);
  };
  pause.onclick = () => setPause(!paused);
  $("#reset").onclick = () => reset();
  chooser.onchange = () => reset();
  let origin;
  function enlarge(on) {
    lab.classList.toggle("big", on);
    for (const el of document.querySelectorAll(
      "header,.intro,main>section:not(.hero),footer",
    ))
      el.inert = on;
    label(expand, on ? "Close" : "Expand");
    expand.innerHTML = on
      ? '<svg><path d="m5 5 14 14M5 19 19 5"/></svg>'
      : '<svg><path d="M4 10V4h6m4 0h6v6m0 4v6h-6m-4 0H4v-6"/></svg>';
    if (on) expand.focus();
    else origin?.focus();
  }
  expand.onclick = () => {
    if (!lab.classList.contains("big")) origin = expand;
    enlarge(!lab.classList.contains("big"));
  };
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && lab.classList.contains("big")) enlarge(false);
  });
  document.querySelectorAll(".cards button").forEach(
    (btn, index) =>
      (btn.onclick = () => {
        origin = btn;
        reset(index);
        enlarge(true);
      }),
  );
  let drag;
  canvas.onpointerdown = (e) => {
    canvas.setPointerCapture(e.pointerId);
    drag = { x: e.clientX, y: e.clientY, yaw, pitch };
  };
  canvas.onpointermove = (e) => {
    if (!drag) return;
    yaw = drag.yaw - (e.clientX - drag.x) * 0.009;
    pitch = T.MathUtils.clamp(
      drag.pitch + (e.clientY - drag.y) * 0.009,
      0.05,
      1.45,
    );
    dirty = true;
  };
  canvas.onpointercancel = () => (drag = null);
  canvas.onpointerup = (e) => {
    if (!drag) return;
    const distance = Math.hypot(e.clientX - drag.x, e.clientY - drag.y);
    drag = null;
    if (distance > 5) return;
    push(e.clientX, e.clientY);
  };
  canvas.onkeydown = (e) => {
    const rect = canvas.getBoundingClientRect();
    switch (e.key) {
      case "ArrowLeft":
        yaw -= 0.12;
        break;
      case "ArrowRight":
        yaw += 0.12;
        break;
      case "ArrowUp":
        pitch = Math.min(1.45, pitch + 0.12);
        break;
      case "ArrowDown":
        pitch = Math.max(0.05, pitch - 0.12);
        break;
      case "Enter":
        push(rect.left + rect.width / 2, rect.top + rect.height / 2);
        break;
      default:
        return;
    }
    e.preventDefault();
    dirty = true;
  };
  function push(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const ray = new T.Raycaster();
    ray.setFromCamera(
      {
        x: (2 * (clientX - rect.left)) / rect.width - 1,
        y: 1 - (2 * (clientY - rect.top)) / rect.height,
      },
      camera,
    );
    const hit = ray.intersectObjects(objects)[0];
    if (hit) {
      const b = hit.object.userData.body;
      const v = ray.ray.direction.clone().multiplyScalar(5);
      b.vx += v.x;
      b.vy += v.y + 2;
      b.vz += v.z;
      setPause(false);
    }
  }
  let last = performance.now(),
    elapsed = 0;
  function frame(now) {
    if (visible && !paused) {
      elapsed += Math.min((now - last) / 1000, 0.1);
      while (elapsed >= 1 / 60) {
        world.step();
        elapsed -= 1 / 60;
        dirty = true;
      }
    }
    if (visible && dirty) draw();
    last = now;
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}
start().catch((error) => {
  console.error(error);
  $("#hint").textContent = "WebGL2 and WebAssembly SIMD required";
  status.textContent = "Preview";
  canvas.style.background = "center / contain no-repeat url(zero.webp)";
  $(".controls").style.display = "none";
  document
    .querySelectorAll(".cards button")
    .forEach((btn) => (btn.disabled = true));
});
