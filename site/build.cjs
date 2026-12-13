const fs = require("node:fs");
const path = require("node:path");
const { buildSync } = require("esbuild");
const out = path.resolve(__dirname, "../dist/site");
process.chdir(__dirname);
fs.mkdirSync(out, { recursive: true });
function copy(from, to = path.basename(from)) {
  fs.copyFileSync(from, path.join(out, to));
}
for (const name of [
  "index.html",
  "style.css",
  "mark.svg",
  "zero.webp",
  "tower.webp",
  "drop.webp",
  "../dist/standalone/gearbox3d.js",
])
  copy(name);
for (const font of ["inter", "jetbrains-mono"]) {
  const base = "node_modules/@fontsource/" + font;
  copy(base + "/LICENSE", font + "-LICENSE.txt");
  for (const weight of font === "inter" ? [400, 600, 700, 800] : [500])
    copy(base + "/files/" + font + "-latin-" + weight + "-normal.woff2");
}
copy("node_modules/three/LICENSE", "three-LICENSE.txt");
buildSync({
  absWorkingDir: __dirname,
  entryPoints: ["main.js"],
  bundle: true,
  minify: true,
  outfile: out + "/main.js",
});
