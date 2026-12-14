import { readFileSync } from 'node:fs';
import { defineConfig } from 'tsdown';

/*
 * Plain JavaScript, and `build` passes `--config-loader native`: Node imports this file as it
 * is, with no loader for TypeScript.
 */

/** @type {{ version: string, exports: Record<string, string | { default: string }> }} */
const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));

// one build entry per subpath export: ./dist/core.js is built from src/core.ts
const entry = Object.values(pkg.exports).flatMap((target) =>
    typeof target === 'string' ? [] : [target.default.replace(/^\.\/dist\//, 'src/').replace(/\.js$/, '.ts')],
);

// The output file of each entry, without its extension: `index`, `core` and so on.
const entryFiles = new Set(entry.map((file) => file.replace(/^src\//, '').replace(/\.ts$/, '')));
/**
 * The licence notice at the head of each entry file, so a person who opens a file of `dist`
 * finds the licence without the LICENSE file of the tarball. The entry files alone carry it:
 * each import of the package goes through one of them.
 *
 * A comment that starts with `/*!` is a legal comment to a bundler. esbuild keeps this one in
 * the bundle of a game, one time, which costs about 0.1 kB. Rolldown drops it: an entry file holds
 * exports only, and the comment goes with the module. `pnpm size:check` bundles with Rolldown, so
 * it measures the same bytes with the notice and without it.
 */
const notice = `/*! pixi-marrow ${pkg.version} | Spine Runtimes License Agreement | https://esotericsoftware.com/spine-runtimes-license */`;

export default defineConfig({
    entry,
    banner: ({ fileName }) =>
        entryFiles.has(fileName.replace(/\.(js|d\.ts)$/, '')) ? { js: notice, dts: notice } : undefined,
    // ESM only, one output file per source module: with `sideEffects: false` an app's bundler
    // drops every module it does not use
    format: 'esm',
    unbundle: true,
    platform: 'neutral',
    target: 'es2022',
    tsconfig: 'tsconfig.build.json',
    // declarations come from oxc (tsconfig `isolatedDeclarations`): no type checker in the build
    dts: true,
    sourcemap: false,
    // package checks on every build: exports, files and types must resolve for ESM consumers
    publint: true,
    attw: { profile: 'esm-only', level: 'error' },
});
