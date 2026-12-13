const esbuild = require('esbuild');
const fs = require('fs');
const path = require('path');
const { generatePatch } = require('./patcher/generate-patch.js');

async function build() {
    console.log('Building Gearbox3D standalone CDN bundle...');

    const wasmMTPath = path.resolve(__dirname, '../dist/wasm/gearbox3d-module-mt.wasm');
    const wasmSTPath = path.resolve(__dirname, '../dist/wasm/gearbox3d-module-st.wasm');
    const entryPath = path.resolve(__dirname, '../typescript/src/cdn.ts');
    const outputPath = path.resolve(__dirname, '../dist/standalone/gearbox3d.js');

    const outputDir = path.dirname(outputPath);
    if (!fs.existsSync(outputDir)) {
        fs.mkdirSync(outputDir, { recursive: true });
    }

    if (!fs.existsSync(wasmMTPath) || !fs.existsSync(wasmSTPath)) {
        console.error(`Error: WASM files not found at ${wasmMTPath} or ${wasmSTPath}`);
        console.error('Please run "npm run build:cpp" first.');
        process.exit(1);
    }

    const mtData = fs.readFileSync(wasmMTPath);
    const stData = fs.readFileSync(wasmSTPath);

    console.log('Generating ST->MT WASM patch...');
    const patchData = generatePatch(stData, mtData);

    const wasmMTPatchBase64 = patchData.toString('base64');
    const wasmSTBase64 = stData.toString('base64');

    try {
        await esbuild.build({
            entryPoints: [entryPath],
            bundle: true,
            outfile: outputPath,
            format: 'iife',
            globalName: 'gearbox3dStandalone',
            minify: true,
            sourcemap: true,
            platform: 'browser',
            external: ['module'],
            define: {
                '__WASM_MT_PATCH_BASE64__': JSON.stringify(wasmMTPatchBase64),
                '__WASM_ST_BASE64__': JSON.stringify(wasmSTBase64),
                // Emscripten resolves a URL even when the WASM bytes are embedded.
                'import.meta.url': 'globalThis.location.href'
            },
            loader: {
                '.ts': 'ts'
            }
        });

        const stats = fs.statSync(outputPath);
        const fileSizeInKB = (stats.size / 1024).toFixed(2);
        console.log(`Successfully built: ${outputPath}`);
        console.log(`Bundle size: ${fileSizeInKB} KB`);
    } catch (err) {
        console.error('Build failed:', err);
        process.exit(1);
    }
}

build();
