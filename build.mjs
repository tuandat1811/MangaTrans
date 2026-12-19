// Build script: bundles the extension into ./dist (load that folder as an unpacked extension).
import * as esbuild from 'esbuild';
import { cp, mkdir, rm } from 'node:fs/promises';

const watch = process.argv.includes('--watch');
const outdir = 'dist';

await rm(outdir, { recursive: true, force: true });
await mkdir(outdir, { recursive: true });
await cp('static', outdir, { recursive: true });

// Tesseract.js runtime for the free OCR engine (MV3 forbids loading code from a CDN).
await mkdir(`${outdir}/tesseract`, { recursive: true });
await cp('node_modules/tesseract.js/dist/worker.min.js', `${outdir}/tesseract/worker.min.js`);
for (const f of ['tesseract-core-lstm.wasm.js', 'tesseract-core-simd-lstm.wasm.js', 'tesseract-core-relaxedsimd-lstm.wasm.js']) {
  await cp(`node_modules/tesseract.js-core/${f}`, `${outdir}/tesseract/${f}`);
}

const common = {
  bundle: true,
  platform: 'browser',
  target: 'chrome116',
  logLevel: 'info',
  sourcemap: watch ? 'inline' : false,
  minify: !watch,
  legalComments: 'none',
};

const configs = [
  // Service worker is an ES module (manifest: "type": "module").
  { ...common, entryPoints: { background: 'src/background/index.js' }, format: 'esm', outdir },
  // Content script and extension pages are classic scripts.
  {
    ...common,
    entryPoints: {
      content: 'src/content/index.js',
      popup: 'src/popup/popup.js',
      options: 'src/options/options.js',
      offscreen: 'src/offscreen/offscreen.js',
    },
    format: 'iife',
    outdir,
  },
];

if (watch) {
  for (const cfg of configs) {
    const ctx = await esbuild.context(cfg);
    await ctx.watch();
  }
  console.log('Watching for changes… (static/ is copied once; restart after editing it)');
} else {
  await Promise.all(configs.map((cfg) => esbuild.build(cfg)));
}
