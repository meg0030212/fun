import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

/** pdf.js loads these on demand (CJK character maps, standard fonts, image decoders);
 *  serve them in dev and copy them into the build under pdfjs/ */
function pdfjsAssets(): Plugin {
  const root = path.dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));
  const dirs = ['cmaps', 'standard_fonts', 'wasm', 'iccs'].filter((d) => fs.existsSync(path.join(root, d)));
  return {
    name: 'lumen-pdfjs-assets',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const m = /\/pdfjs\/([a-z_]+)\/([^/?#]+)/.exec(req.url || '');
        const file = m && dirs.includes(m[1]) ? path.join(root, m[1], path.basename(decodeURIComponent(m[2]))) : '';
        if (!file || !fs.existsSync(file)) return next();
        res.setHeader('Content-Type', file.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream');
        fs.createReadStream(file).pipe(res);
      });
    },
    generateBundle() {
      for (const d of dirs) {
        for (const f of fs.readdirSync(path.join(root, d))) {
          if (f.startsWith('LICENSE')) continue;
          this.emitFile({ type: 'asset', fileName: `pdfjs/${d}/${f}`, source: fs.readFileSync(path.join(root, d, f)) });
        }
      }
    },
  };
}

export default defineConfig(({ mode }) => ({
  plugins: mode === 'single' ? [react(), viteSingleFile(), pdfjsAssets()] : [react(), pdfjsAssets()],
  base: './',
  build: mode === 'single' ? { outDir: 'dist-single' } : {},
}));
