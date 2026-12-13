# Gearbox3D project site

From the repository root with Node 22, Emscripten and the Highway submodule available, run

```sh
npm ci
npm ci --prefix site
npm run build:cpp
npm run build:standalone
npm run preview:site
```

Open http://127.0.0.1:8872/. After editing just the site, run `npm run build:site` in a second terminal and refresh. The static output uses relative paths and bundles fonts, Three.js and the single-threaded simulation with no CDN dependencies. The standalone download also embeds the multithreaded WASM patch. The playground uses single-thread mode so it can run without cross-origin isolation.

In repository Settings → Pages, choose **GitHub Actions** as the source. The Project website workflow tests the site at `/Gearbox3D/` in Chromium and saves desktop and mobile screenshots. Pull requests only build and test. Pushes to master and manual runs on master deploy `dist/site`.
