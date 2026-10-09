import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { defineConfig, type Plugin } from 'vitest/config';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

/** Writes dist/sw.js with a precache list of every built file and a content hash as version. */
function serviceWorker(): Plugin {
  let outDir = 'dist';
  return {
    name: 'rii-service-worker',
    apply: 'build',
    configResolved(cfg) {
      outDir = cfg.build.outDir;
    },
    closeBundle() {
      const files = walk(outDir)
        .map((f) => relative(outDir, f).split(sep).join('/'))
        .filter((f) => f !== 'sw.js' && !f.endsWith('.map') && f !== 'tesseract/manifest.json')
        // store screenshots are only fetched by the browser's install dialog
        .filter((f) => !f.startsWith('screenshots/'))
        .sort();
      const tpl = readFileSync(new URL('./src/sw/sw-template.js', import.meta.url), 'utf8');
      const hash = createHash('sha256').update(tpl);
      for (const f of files) hash.update(f).update(readFileSync(join(outDir, f)));
      const version = hash.digest('hex').slice(0, 12);
      const precache = ['./', ...files.map((f) => `./${f}`)];
      writeFileSync(join(outDir, 'sw.js'), tpl.replace('__VERSION__', version).replace('__PRECACHE__', JSON.stringify(precache, null, 1)));
      const bytes = files.reduce((s, f) => s + statSync(join(outDir, f)).size, 0);
      console.log(`sw.js: version ${version}, ${precache.length} precached URLs, ${(bytes / 1e6).toFixed(1)} MB`);
    },
  };
}

export default defineConfig({
  // Relative by default, so dist/ works at any path (localhost, a sub-path). The Pages workflow sets
  // VITE_BASE=/receipt-inflation-index/ for absolute asset URLs under the project sub-path.
  base: process.env.VITE_BASE || './',
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  plugins: [serviceWorker()],
  server: { port: 5185, strictPort: true },
  preview: { port: 5185, strictPort: true },
  build: { target: 'es2022', sourcemap: false, chunkSizeWarningLimit: 1200 },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
});
