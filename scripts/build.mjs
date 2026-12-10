// Bundles the program into dist/: main process, preload, and the program's own pages.
import { build } from 'esbuild';
import { cp, mkdir, rm } from 'node:fs/promises';

await rm('dist', { recursive: true, force: true });
await mkdir('dist', { recursive: true });

const common = { bundle: true, sourcemap: true, target: 'es2022', logLevel: 'info' };

await build({ ...common, entryPoints: ['src/main/main.ts'], outfile: 'dist/main.js', platform: 'node', format: 'cjs', external: ['electron'] });
await build({ ...common, entryPoints: ['src/preload/preload.ts'], outfile: 'dist/preload.js', platform: 'node', format: 'cjs', external: ['electron'] });
await build({
  ...common,
  entryPoints: ['src/renderer/chrome.ts', 'src/renderer/dashboard.ts', 'src/renderer/mail.ts'],
  outdir: 'dist',
  platform: 'browser',
  format: 'iife',
});

for (const file of ['chrome.html', 'dashboard.html', 'mail.html', 'base.css', 'chrome.css', 'pages.css']) {
  await cp(`src/renderer/${file}`, `dist/${file}`);
}
// Shown in the Dock when the program is run with `npm start`; the installed app gets its icon from build/.
await cp('build/icon.png', 'dist/icon.png');
