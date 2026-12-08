#!/usr/bin/env node
/**
 * Measures how many instances of a rig pixi-marrow draws at 60 frames per second on the Canvas
 * renderer of Pixi, and how many on WebGL, in headless Chrome on this machine.
 *
 * usage: pnpm bench:canvas [--rigs=spineboy,raptor] [--renderers=canvas,webgl] [--tint=none|fixed|fade]
 *                          [--software] [--dist=<folder>] [--pixi=<version>]
 *
 * Each rig runs on each renderer in a page of its own, see scripts/bench/canvas.js for what a
 * run does and for what counts as 60 frames per second. The instances fill a canvas of 1280 by
 * 720 pixels on a grid, so more instances are smaller ones.
 *
 *   instances    the most instances that held 60 frames per second
 *   triangles    the triangles of one frame of those instances
 *   images       on the Canvas renderer, the `drawImage` calls of one frame: one per region and per
 *                mesh that does not bend, one per triangle of a mesh that bends. On WebGL, the
 *                draw calls of one frame
 *   update ms    the JavaScript time of `spine.update(1 / 60)` for all instances
 *   render ms    the JavaScript time of `renderer.render(stage)`. The 2D context and the GPU work
 *                on after it returns, which the time between two frames shows and this does not
 *
 * --rigs keeps the rigs whose id holds one of the texts. --tint=fixed gives every instance one
 * tint, and --tint=fade a tint that changes in every frame: the Canvas renderer then makes a
 * tinted copy of every region in every frame. --software turns the GPU of Chrome off, so the 2D
 * context draws in software and WebGL runs on SwiftShader, as on a machine without a GPU.
 *
 * The numbers are of this one machine and of headless Chrome, whose frames come 1/60 second
 * apart. They say nothing about a phone.
 */
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { rolldown } from 'rolldown';
import { onePixi, scratchProject, serve } from '../render/serve.mjs';
import { builtPackage, inTime, launchChrome, parseArgs, pixiPackage } from '../render/setup.mjs';
import { describeMachine } from './machine.mjs';

/** How long one run may take in one page, in milliseconds. */
const RUN_TIMEOUT = 300_000;

const official = (rig, atlas) => ({
    skeleton: `/fixtures/bench/4.2/${rig}.skel`,
    atlas: `/fixtures/bench/4.2/${atlas}.atlas`,
});

/** The rigs of the bench: `files`, the animation that loops, and what the rig is made of. */
const RIGS = [
    { id: 'coin-pro', files: official('coin-pro', 'coin'), animation: 'animation', made: '5 regions' },
    { id: 'dragon-ess', files: official('dragon-ess', 'dragon'), animation: 'flying', made: '31 regions' },
    {
        id: 'goblins-pro',
        files: official('goblins-pro', 'goblins'),
        animation: 'walk',
        skin: 'goblin',
        made: 'small meshes',
    },
    { id: 'owl-pro', files: official('owl-pro', 'owl'), animation: 'idle', made: 'meshes with deforms' },
    { id: 'spineboy-pro', files: official('spineboy-pro', 'spineboy'), animation: 'run', made: 'regions and meshes' },
    {
        id: 'celestial-circus-pro',
        files: official('celestial-circus-pro', 'celestial-circus'),
        animation: 'swing',
        made: 'large meshes',
    },
    { id: 'raptor-pro', files: official('raptor-pro', 'raptor'), animation: 'walk', made: 'large weighted meshes' },
];

/** Bundles scripts/bench/canvas.js as a game is bundled, see `bundleCanvas` of scripts/render/canvas-check.mjs. */
async function bundleBench(root, { pkg, pixi }) {
    const work = scratchProject(root, 'canvas-bench', pkg);
    const entry = join(work, 'entry.js');
    const page = JSON.stringify(join(root, 'scripts/bench/canvas.js').replaceAll('\\', '/'));

    writeFileSync(
        entry,
        [
            "import { Application, VERSION } from 'pixi.js';",
            "import { MarrowSpine } from 'pixi-marrow';",
            `import { startCanvasBench } from ${page};`,
            '',
            'startCanvasBench({ Application, MarrowSpine, pixi: VERSION });',
            '',
        ].join('\n'),
    );
    const bundle = await rolldown({
        input: entry,
        platform: 'browser',
        plugins: [onePixi(pixi)],
        treeshake: true,
        logLevel: 'warn',
    });

    await bundle.write({ dir: join(work, 'dist'), format: 'esm', entryFileNames: 'entry.js' });
    await bundle.close();

    return { dir: join(work, 'dist'), remove: () => rmSync(work, { recursive: true, force: true }) };
}

/** Runs one rig on one renderer in a page of its own and returns the report of the page. */
async function runPage(browser, origin, plan, renderer, options) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });

    try {
        await page.goto(`${origin}/`);
        await page.waitForFunction(() => window.canvasBench, null, { timeout: 30_000 });

        return await inTime(
            page.evaluate(([rig, how, given]) => window.canvasBench.run(rig, how, given), [plan, renderer, options]),
            RUN_TIMEOUT,
        );
    } catch (error) {
        return { error: error.message.split('\n')[0], renderer: null, best: null, first: null };
    } finally {
        await page.close().catch(() => {});
    }
}

/** One line of the table for a run. */
function line(plan, renderer, report) {
    const name = `${plan.id.padEnd(22)}${renderer.padEnd(9)}`;

    if (report.error) return `${name}failed: ${report.error}`;
    if (report.renderer !== renderer) return `${name}the browser gave the renderer ${report.renderer}`;
    const { best, first } = report;

    if (best === null) {
        return `${name}one instance does not hold 60 frames per second: ${first.frame.toFixed(1)} ms between two frames`;
    }
    const cell = (value, width) => String(value).padStart(width);

    return (
        `${name}${cell(report.capped ? `${best.count}+` : best.count, 9)}${cell(Math.round(best.triangles), 11)}` +
        `${cell(Math.round(best.drawCalls), 9)}${cell(best.update.toFixed(2), 11)}${cell(best.render.toFixed(2), 11)}` +
        `${cell(best.frame.toFixed(1), 10)}  ${plan.made}`
    );
}

async function main() {
    const root = fileURLToPath(new URL('../..', import.meta.url));
    const args = parseArgs();
    const wanted = args.rigs ? args.rigs.split(',') : null;
    const rigs = RIGS.filter((rig) => wanted === null || wanted.some((text) => rig.id.includes(text)));
    const renderers = (args.renderers ?? 'canvas,webgl').split(',');
    const tint = args.tint ?? 'none';
    const software = args.software === 'true';
    const pkg = builtPackage(root, args.dist, 'bench-canvas');
    const pixi = pixiPackage(root, args.pixi, 'bench-canvas');
    const bundle = await bundleBench(root, { pkg, pixi: pixi.dir });
    let server;
    let browser;
    let failed = 0;

    try {
        server = await serve(root, bundle.dir);
        browser = await launchChrome(software ? ['--disable-gpu', '--disable-accelerated-2d-canvas'] : []);
        const machine = describeMachine(browser.version());

        console.log(
            `bench-canvas: pixi.js ${pixi.version}, Chrome ${machine.chrome}${software ? ' without its GPU' : ''}, ` +
                `${machine.cpu} with ${machine.cores} cores${machine.power ? `, ${machine.power}` : ''}. ` +
                `Canvas of 1280 by 720, tint ${tint}. The most instances at 60 frames per second:`,
        );
        console.log(
            `${'rig'.padEnd(22)}${'renderer'.padEnd(9)}${'instances'.padStart(9)}${'triangles'.padStart(11)}` +
                `${'images'.padStart(9)}${'update ms'.padStart(11)}${'render ms'.padStart(11)}${'frame ms'.padStart(10)}`,
        );
        for (const plan of rigs) {
            for (const renderer of renderers) {
                const report = await runPage(browser, server.origin, plan, renderer, { tint });

                if (report.error || report.renderer !== renderer) failed++;
                console.log(line(plan, renderer, report));
            }
        }
    } finally {
        await browser?.close();
        server?.close();
        bundle.remove();
    }

    return failed ? 1 : 0;
}

try {
    process.exitCode = await main();
} catch (error) {
    console.error(`bench-canvas: ${error.message}`);
    process.exitCode = 1;
}
