import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const here = fileURLToPath(new URL('.', import.meta.url));
const site = resolve(here, '../../apps/site');

// The previews load the rigs from /rigs, which the site serves from its public folder.
export default defineConfig({
    root: here,
    publicDir: resolve(site, 'public'),
    resolve: { dedupe: ['pixi.js', 'pixi-marrow', 'pixi-silk'] },
    build: { target: 'es2022' },
    server: { fs: { allow: [resolve(here, '../..')] } },
});
