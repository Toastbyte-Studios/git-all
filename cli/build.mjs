// Bundles the command into one file with no dependencies, and copies the
// license next to it. `npm publish` and `npm pack` run this first.
import { chmodSync, copyFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const here = (path) => fileURLToPath(new URL(path, import.meta.url));

/** @param {string} outfile */
export async function build(outfile) {
  await esbuild.build({
    entryPoints: [here('src/index.ts')],
    outfile,
    bundle: true,
    platform: 'node',
    target: 'node20',
    format: 'esm',
    banner: { js: '#!/usr/bin/env node' },
    logLevel: 'warning',
  });
  chmodSync(outfile, 0o755);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await build(here('dist/index.js'));
  copyFileSync(here('../LICENSE'), here('LICENSE'));
}
