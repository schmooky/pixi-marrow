#!/usr/bin/env node
/**
 * The part of the render check about the Canvas renderer of Pixi.
 *
 * pixi-marrow draws a skeleton on the Canvas renderer in a mode of its own, the canvas mode. It
 * has the 2D context of the browser and nothing else: an image per region, an image per triangle
 * of a mesh that bends, a clip path per clipping attachment. This check runs the cases of
 * scripts/render/canvas.js twice each, on pages of their own: once with `preference: 'canvas'`
 * and once with `preference: 'webgl'`. It compares the pictures of the same frames.
 *
 * The reference is pixi-marrow on WebGL, which scripts/check-render.mjs compares with the
 * official Pixi runtime. So this check says how far the canvas mode is from the WebGL picture.
 *
 * The two pictures are never equal, and the bounds below say how far apart they may be:
 *
 * - The edge of a silhouette. The 2D context smooths the edge of every image and clip path.
 *   WebGL without multisampling does not. A pixel on an edge therefore differs by up to the
 *   whole contrast between the rig and the background. Such pixels form a line one pixel wide.
 * - The inside. Both sample the atlas with a bilinear filter, but at other sample points and
 *   with other rounding: the 2D context maps an image with its own transform. The difference is
 *   a few levels of 255. Where a mesh bends, each triangle is 0.5 pixels larger than it is, so
 *   a seam between two triangles holds a blend of both.
 *
 * So a picture passes when few pixels are far off and the pictures are close on the whole:
 *
 * - `far` is the share of the pixels of the rig that differ by more than `FAR_LEVEL` of 255 in
 *   a channel. At most `TOLERANCE.far` of them may. An edge line is inside that, a slot that is
 *   missing, moved or in the wrong colour is not.
 * - `mean` is the mean difference of a channel between the two pictures after each was
 *   averaged over blocks of `BLOCK` by `BLOCK` pixels, over the blocks of the rig, in levels of
 *   255. At most `TOLERANCE.mean`. A rig that fills the canvas is drawn at a fraction of its
 *   size, and two samplers then pick other texels of a detailed page: single pixels differ by
 *   tens of levels with no error in them. The average over a block takes that noise out and
 *   keeps what is wrong over an area: a tint or an alpha that is off by a few percent.
 *
 * "The pixels of the rig" are the pixels that are not the background in one of the two pictures.
 *
 * The check proves that it can fail: it compares one case with a run whose rig stands 3 pixels
 * to the right, and that pair must be rejected.
 *
 * Usage: node scripts/render/canvas-check.mjs [--pixi=<version>] [--dist=<folder>]
 *        [--only=canvas/raptor] [--out=<folder>] [--keep] [--software]
 *
 * `--only` keeps the cases whose id holds the text: an id is `canvas/` and the id of the case.
 * Pictures of a failed case are written below `--out`, default `.shots/canvas`. `--keep` writes
 * the pictures of every case. `--software` turns the GPU of Chrome off, so the 2D context draws
 * in software, as on a machine without a GPU.
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { rolldown } from 'rolldown';
import { CANVAS_BACKGROUND, CANVAS_CASES, CANVAS_RENDERERS, CANVAS_SIZE } from './canvas.js';
import { onePixi, scratchProject, serve } from './serve.mjs';
import { builtPackage, inTime, launchChrome, parseArgs, pixiPackage } from './setup.mjs';

/** How long one run may take in one page, in milliseconds. */
const RUN_TIMEOUT = 60_000;

/** The least share of the canvas a rig must cover for its picture to count as one. */
const LEAST_COVER = 0.02;

/** A channel that differs by more than this, of 255, makes a pixel count as far off. */
const FAR_LEVEL = 48;

/**
 * How far the picture of the Canvas renderer may be from the picture of WebGL. `far` is a share
 * of the pixels of the rig, `mean` is in levels of 255. `proof` is the least `far` the shifted
 * run of the proof must reach: a check that passes it would pass anything.
 */
const CANVAS_TOLERANCE = { far: 0.02, mean: 2.5, proof: 0.08 };

/** The side of the blocks the mean difference is taken over, in pixels. It divides `CANVAS_SIZE`. */
const BLOCK = 4;

/**
 * Bundles scripts/render/canvas.js as a game is bundled: the entry imports its classes by name
 * and the tree is shaken, see scripts/render/game-bundle.mjs.
 *
 * @param options.pkg The folder of the built pixi-marrow, see `builtPackage` of scripts/render/setup.mjs.
 * @param options.pixi The folder of the pixi.js the bundle runs on, see `pixiPackage` there.
 * @returns `dir` is the folder that holds `entry.js` and its chunks. `remove` deletes the scratch project.
 */
async function bundleCanvas(root, { pkg, pixi }) {
    const work = scratchProject(root, 'canvas', pkg);
    const entry = join(work, 'entry.js');
    const page = JSON.stringify(join(root, 'scripts/render/canvas.js').replaceAll('\\', '/'));

    writeFileSync(
        entry,
        [
            "import { Application, Container, Graphics, RenderTexture, Sprite, VERSION } from 'pixi.js';",
            "import { MarrowSpine } from 'pixi-marrow';",
            `import { startCanvas } from ${page};`,
            '',
            'startCanvas({ Application, Container, Graphics, RenderTexture, Sprite, MarrowSpine, pixi: VERSION });',
            '',
        ].join('\n'),
    );
    const bundle = await rolldown({
        input: entry,
        platform: 'browser',
        plugins: [onePixi(pixi)],
        // what a bundler does for a game by default. It is said here because the check depends on it
        treeshake: true,
        logLevel: 'warn',
    });

    await bundle.write({ dir: join(work, 'dist'), format: 'esm', entryFileNames: 'entry.js' });
    await bundle.close();

    return { dir: join(work, 'dist'), remove: () => rmSync(work, { recursive: true, force: true }) };
}

/**
 * Runs one case on one renderer in a page of its own. Returns what the page reported and the
 * errors it logged.
 *
 * @param shift The pixels the rig stands to the right of its place, for the proof.
 */
async function runPage(browser, origin, id, renderer, shift = 0) {
    const page = await browser.newPage();
    const errors = [];

    page.on('pageerror', (error) => errors.push(error.message));
    page.on('response', (response) => {
        if (response.status() >= 400) errors.push(`${response.status()} for ${response.url()}`);
    });
    page.on('console', (entry) => {
        const text = entry.text();

        if (/Failed to load resource/.test(text)) return;
        if (entry.type() === 'error' || /GL_INVALID|INVALID_|shader/i.test(text)) errors.push(text);
    });
    try {
        await page.goto(`${origin}/`);
        await page.waitForFunction(() => window.canvasCheck, null, { timeout: 30_000 });
        const report = await inTime(
            page.evaluate(([name, how, moved]) => window.canvasCheck.run(name, how, moved), [id, renderer, shift]),
            RUN_TIMEOUT,
        );

        return { report, errors };
    } catch (error) {
        return { report: { error: error.message.split('\n')[0], renderer: null, frames: [] }, errors };
    } finally {
        await page.close().catch(() => {});
    }
}

/**
 * Compares two pictures of the canvas. `covered` is the share of the canvas that is not the
 * background in one of them: the pixels of the rig. `far` is the share of those that differ by
 * more than `FAR_LEVEL` in a channel, and `largest` the largest difference of a byte. `mean` is
 * the mean difference of a channel between the block averages of the two pictures, over the
 * blocks that hold a pixel of the rig.
 */
function comparePictures(first, second) {
    const a = Buffer.from(first, 'base64');
    const b = Buffer.from(second, 'base64');
    const pixels = CANVAS_SIZE * CANVAS_SIZE;
    const side = CANVAS_SIZE / BLOCK;
    // per block: the sum of each channel of both pictures, and whether the rig is in it
    const sums = new Float64Array(side * side * 6);
    const held = new Uint8Array(side * side);
    let covered = 0;
    let far = 0;
    let largest = 0;

    if (a.length !== pixels * 4 || b.length !== pixels * 4) return { covered: 0, far: 1, mean: 255, largest: 255 };
    for (let at = 0; at < a.length; at += 4) {
        const pixel = at / 4;
        const block = Math.floor(pixel / CANVAS_SIZE / BLOCK) * side + Math.floor((pixel % CANVAS_SIZE) / BLOCK);
        let apart = 0;
        let drawn = false;

        // the canvas is opaque, so three channels hold the picture
        for (let channel = 0; channel < 3; channel++) {
            apart = Math.max(apart, Math.abs(a[at + channel] - b[at + channel]));
            drawn ||= a[at + channel] !== CANVAS_BACKGROUND[channel] || b[at + channel] !== CANVAS_BACKGROUND[channel];
            sums[block * 6 + channel] += a[at + channel];
            sums[block * 6 + 3 + channel] += b[at + channel];
        }
        if (!drawn) continue;
        held[block] = 1;
        covered++;
        if (apart > FAR_LEVEL) far++;
        largest = Math.max(largest, apart);
    }
    let blocks = 0;
    let sum = 0;

    for (let block = 0; block < held.length; block++) {
        if (held[block] === 0) continue;
        blocks++;
        for (let channel = 0; channel < 3; channel++) {
            sum += Math.abs(sums[block * 6 + channel] - sums[block * 6 + 3 + channel]) / (BLOCK * BLOCK) / 3;
        }
    }

    return { covered: covered / pixels, far: covered ? far / covered : 0, mean: blocks ? sum / blocks : 0, largest };
}

/** The frames of a case with how far the two pictures are apart. */
function measureFrames(plan, canvas, webgl) {
    return plan.frames.map((frame) => {
        const a = canvas.report.frames.find((entry) => entry.frame === frame);
        const b = webgl.report.frames.find((entry) => entry.frame === frame);

        return a && b ? { frame, ...comparePictures(a.pixels, b.pixels) } : { frame, missing: true };
    });
}

/** What is wrong with one run on its own, as a list of sentences. */
function judgeRun(plan, name, side, renderer) {
    const { report } = side;
    const reasons = [];

    for (const error of side.errors) reasons.push(`${name} logged: ${error}`);
    if (report.error) return [...reasons, `${name} failed: ${report.error}`];
    if (report.renderer !== renderer) reasons.push(`${name} got the renderer ${report.renderer}`);
    if ((report.drew === 'canvas') !== (renderer === 'canvas')) {
        reasons.push(`${name} drew the rig in the ${report.drew} mode`);
    }
    if (plan.features.includes('clip') && !(report.clips > 0)) reasons.push(`${name} had no active clip`);
    if (plan.features.includes('tails') && report.placedContainers !== true) {
        reasons.push(`${name} did not place the containers`);
    }
    if (renderer === 'canvas' && !(report.images > 0)) reasons.push(`${name} drew no image`);
    for (const text of report.warnings) reasons.push(`${name} warned: ${text}`);

    return reasons;
}

/** Why a case fails, as a list of sentences. An empty list is a pass. */
function judgeCase(plan, canvas, webgl) {
    const reasons = [
        ...judgeRun(plan, 'the run on the Canvas renderer', canvas, 'canvas'),
        ...judgeRun(plan, 'the run on WebGL', webgl, 'webgl'),
    ];

    if (canvas.report.error || webgl.report.error) return reasons;
    for (const entry of measureFrames(plan, canvas, webgl)) {
        if (entry.missing) reasons.push(`frame ${entry.frame} has no picture`);
        else if (entry.covered < LEAST_COVER) {
            reasons.push(
                `frame ${entry.frame}: the picture is empty, ${(entry.covered * 100).toFixed(1)} percent of it is not the background`,
            );
        } else if (entry.far > CANVAS_TOLERANCE.far || entry.mean > CANVAS_TOLERANCE.mean) {
            reasons.push(
                `frame ${entry.frame}: ${(entry.far * 100).toFixed(2)} percent of the pixels of the rig are more than ` +
                    `${FAR_LEVEL} of 255 from WebGL (allowed ${CANVAS_TOLERANCE.far * 100}), and the mean difference is ` +
                    `${entry.mean.toFixed(2)} levels (allowed ${CANVAS_TOLERANCE.mean})`,
            );
        }
    }

    return reasons;
}

/** Writes the pictures of one frame of both runs and returns where, or null when there is none. */
function keepPictures(root, dir, id, frame, canvas, webgl) {
    const written = [];

    for (const [name, side] of [
        ['canvas', canvas],
        ['webgl', webgl],
    ]) {
        const png = side.report.frames.find((entry) => entry.frame === frame)?.png;

        if (!png) continue;
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, `${id}__frame${frame}__${name}.png`), Buffer.from(png, 'base64'));
        written.push(name);
    }

    return written.length ? `${relative(root, join(dir, id))}__frame${frame}__{${written.join(',')}}.png` : null;
}

/** The worst frame of a case as a short text: how far it is from WebGL. */
function worst(measured) {
    const found = measured.filter((entry) => !entry.missing);

    if (found.length === 0) return 'no picture';
    const far = Math.max(...found.map((entry) => entry.far));
    const mean = Math.max(...found.map((entry) => entry.mean));

    return `far ${(far * 100).toFixed(2)} percent, mean ${mean.toFixed(2)} levels`;
}

/**
 * Runs the check and returns the number of failures.
 *
 * @param options.pkg The folder of the built pixi-marrow, see `builtPackage` of scripts/render/setup.mjs.
 * @param options.pixi The pixi.js of the pages, as `pixiPackage` returns it.
 * @param options.outDir Where the pictures of a failed case go.
 * @param options.only The text of `--only`, or null. With a text that no case id holds, nothing runs and nothing fails.
 * @param options.keep True to write the pictures of the cases that pass too.
 * @param options.software True to run Chrome without its GPU.
 * @example
 * failed += await checkCanvas({ root, pkg, pixi, outDir: join(outDir, 'canvas') });
 */
export async function checkCanvas({ root, pkg, pixi, outDir, only = null, keep = false, software = false }) {
    const jobs = CANVAS_CASES.map((plan) => ({ plan, id: `canvas/${plan.id}` })).filter(
        (job) => !only || job.id.includes(only),
    );

    // the text of --only names rigs or scenes of the render check, and none of these cases
    if (jobs.length === 0) return 0;
    const bundle = await bundleCanvas(root, { pkg, pixi: pixi.dir });
    let server;
    let browser;
    let failed = 0;

    try {
        // the rigs of fixtures/bzzz are not in the cache of the official examples
        server = await serve(root, bundle.dir, { made: join(root, 'fixtures') });
        // without a GPU the 2D context draws in software, and WebGL runs on SwiftShader
        browser = await launchChrome(software ? ['--disable-gpu', '--disable-accelerated-2d-canvas'] : []);
        const run = (job, renderer, shift) => runPage(browser, server.origin, job.plan.id, renderer, shift);
        // the tooling proof: a rig that stands three pixels off is another picture
        const first = { plan: CANVAS_CASES[0], id: `canvas/${CANVAS_CASES[0].id}` };
        const proof = { moved: await run(first, 'canvas', 3), webgl: await run(first, 'webgl', 0) };
        const given = CANVAS_RENDERERS.find(
            (name) => proof[name === 'canvas' ? 'moved' : 'webgl'].report.renderer !== name,
        );

        if (given !== undefined && !proof.moved.report.error && !proof.webgl.report.error) {
            console.log(`canvas-check: the browser gave no ${given} renderer, so nothing was checked`);

            return 1;
        }
        console.log(
            `canvas-check: pixi.js ${proof.webgl.report.pixi}${software ? ', Chrome without its GPU' : ''}. Each case draws on the Canvas renderer and on WebGL. ` +
                `Allowed: ${CANVAS_TOLERANCE.far * 100} percent of the pixels of a rig more than ${FAR_LEVEL} of 255 apart, ` +
                `and a mean difference of ${CANVAS_TOLERANCE.mean} levels`,
        );
        if (proof.webgl.report.pixi !== pixi.version) {
            console.log(`  FAIL the page runs on pixi.js ${proof.webgl.report.pixi}, not on ${pixi.version}`);
            failed++;
        }
        const broken = proof.moved.report.error ?? proof.webgl.report.error;
        const moved = broken ? [] : measureFrames(first.plan, proof.moved, proof.webgl);

        if (moved.length > 0 && moved.every((entry) => !entry.missing && entry.far > CANVAS_TOLERANCE.proof)) {
            console.log(`  ok   proof, a rig that stands 3 pixels off is rejected in every frame (${worst(moved)})`);
        } else {
            console.log('  FAIL proof, a rig that stands 3 pixels off must be rejected in every frame');
            console.log(`       ${broken ?? worst(moved)}`);
            failed++;
        }
        for (const job of jobs) {
            const canvas = await run(job, 'canvas', 0);
            const webgl = await run(job, 'webgl', 0);
            const reasons = judgeCase(job.plan, canvas, webgl);
            const measured = measureFrames(job.plan, canvas, webgl);
            const cost = canvas.report.error
                ? ''
                : ` [${worst(measured)}; ${canvas.report.images} images for ${canvas.report.triangles} triangles]`;

            console.log(`  ${reasons.length ? 'FAIL' : 'ok  '} ${job.plan.title}${cost}`);
            for (const reason of reasons) console.log(`       ${reason}`);
            if (reasons.length) failed++;
            else if (!keep) continue;
            const frame =
                measured.filter((entry) => !entry.missing).sort((x, y) => y.far - x.far)[0]?.frame ??
                job.plan.frames[0];
            const written = keepPictures(root, outDir, job.plan.id, frame, canvas, webgl);

            if (written) console.log(`       pictures: ${written}`);
        }
    } finally {
        await browser?.close();
        server?.close();
        bundle.remove();
    }

    return failed;
}

/** The check as a command of its own. Returns the exit code. */
async function main() {
    const root = fileURLToPath(new URL('../..', import.meta.url));
    const args = parseArgs();
    const failed = await checkCanvas({
        root,
        pkg: builtPackage(root, args.dist, 'canvas-check'),
        pixi: pixiPackage(root, args.pixi, 'canvas-check'),
        outDir: resolve(root, args.out ?? '.shots/canvas'),
        only: args.only ?? null,
        keep: args.keep === 'true',
        software: args.software === 'true',
    });

    console.log(failed ? `canvas-check: ${failed} failures` : 'canvas-check: ok');

    return failed ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    try {
        process.exitCode = await main();
    } catch (error) {
        console.error(`canvas-check: ${error.message}`);
        process.exitCode = 1;
    }
}
