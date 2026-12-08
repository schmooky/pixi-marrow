/*
 * Browser part of scripts/bench/canvas.mjs: how many instances of a rig a page draws at 60
 * frames per second, on the Canvas renderer of Pixi and on WebGL.
 *
 * The page gets two classes and nothing else, `Application` of Pixi and `MarrowSpine`, so its
 * bundle is the bundle of a game, see scripts/render/game.js. This file imports nothing.
 *
 * A run puts instances of one rig on a grid that fills the canvas. They loop one animation,
 * each from another time, so no two share a pose. A frame of the run is a frame of the browser:
 * `requestAnimationFrame` calls it, it updates every instance by 1/60 second and renders. A
 * count of instances holds 60 frames per second when the browser calls the frames 1/60 second
 * apart: the median time between two frames is at most `FRAME_LIMIT`, and at most one frame in
 * ten is later than `LATE_LIMIT`. The time between two frames holds what the JavaScript of a
 * frame cannot see: the work of the 2D context and of the GPU after the calls returned.
 *
 * The update and the render of a frame must also fit into `WORK_LIMIT`, 1/60 second. A page
 * whose work is a little longer than that drops one frame in ten or twenty, which the two limits
 * above let pass.
 *
 * The count doubles while it holds, then the run searches between the last count that held and
 * the first that did not.
 */

/** The width and the height of the canvas, in pixels. */
export const BENCH_SIZE = [1280, 720];

/** The longest median time between two frames that counts as 60 frames per second, in milliseconds. */
const FRAME_LIMIT = 17.5;

/** A frame later than this after the one before is late, in milliseconds. */
const LATE_LIMIT = 25;

/** The longest median time of the update and the render of one frame together, in milliseconds. */
const WORK_LIMIT = 1000 / 60;

/** The frames of one count that are drawn before the timed ones, and the timed ones. */
const WARM_FRAMES = 20;
const TIMED_FRAMES = 90;

/** The most instances a run tries. */
const MOST = 4096;

/** The share of a grid cell an instance fills, by its longer side. */
const FILL = 0.9;

/** How long a run waits for a chunk, in milliseconds. */
const PATIENCE = 15_000;

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

const median = (values) => {
    const sorted = [...values].sort((a, b) => a - b);

    return sorted[Math.floor(sorted.length / 2)] ?? 0;
};

/** Puts the first `count` instances on a grid over the canvas and hides the others. */
function place(instances, count, bounds) {
    const [width, height] = BENCH_SIZE;
    const columns = Math.max(1, Math.ceil(Math.sqrt((count * width) / height)));
    const rows = Math.ceil(count / columns);
    const cell = Math.min(width / columns, height / rows);
    const scale = (FILL * cell) / Math.max(bounds.width, bounds.height, 1);

    instances.forEach((spine, index) => {
        spine.visible = index < count;
        if (index >= count) return;
        spine.scale.set(scale);
        spine.position.set(
            ((index % columns) + 0.5) * cell - (bounds.x + bounds.width / 2) * scale,
            (Math.floor(index / columns) + 0.5) * cell - (bounds.y + bounds.height / 2) * scale,
        );
    });
}

/** The tints of a fade: a tint that changes in every frame makes a new copy of every region on the Canvas renderer. */
const fadeTint = (frame) => {
    const level = 128 + Math.round(127 * Math.sin(frame / 20));

    return (level << 16) | (level << 8) | 0xff;
};

/**
 * Draws `count` instances for the warm-up and the timed frames, and returns what the timed
 * frames took: `frame` is the median time between two frames, `late` the share of late frames,
 * `update` and `render` the medians of the JavaScript time of the two calls, all in milliseconds.
 */
async function measure(app, instances, count, bounds, tint) {
    const shown = instances.slice(0, count);
    const between = [];
    const updates = [];
    const renders = [];
    let last = 0;

    place(instances, count, bounds);
    for (let frame = 0; frame < WARM_FRAMES + TIMED_FRAMES; frame++) {
        const now = await nextFrame();
        const started = performance.now();

        if (tint === 'fade') for (const spine of shown) spine.tint = fadeTint(frame);
        for (const spine of shown) spine.update(1 / 60);
        const updated = performance.now();

        app.render();
        if (frame >= WARM_FRAMES) {
            between.push(now - last);
            updates.push(updated - started);
            renders.push(performance.now() - updated);
        }
        last = now;
    }
    const first = shown[0];

    return {
        count,
        frame: median(between),
        late: between.filter((time) => time > LATE_LIMIT).length / between.length,
        update: median(updates),
        render: median(renders),
        // every instance draws the same slots: the numbers of one, times the count
        triangles: first ? (first.stats.indices / 3) * count : 0,
        drawCalls: first ? first.stats.drawCalls * (first.stats.renderMode === 'canvas' ? count : 1) : 0,
        mode: first?.stats.renderMode ?? null,
    };
}

const holds = (result) =>
    result.frame <= FRAME_LIMIT && result.late <= 0.1 && result.update + result.render <= WORK_LIMIT;

/**
 * Runs one rig on one renderer and reports it. `best` is the measurement of the largest count
 * that held 60 frames per second, or null when one instance did not. `first` is the measurement
 * of one instance. `capped` says that the run stopped at the most instances it tries.
 *
 * @param plan `files` with the skeleton and the atlas, `animation`, and `skin` for a rig that shows nothing without one.
 * @param options.tint `none`, `fixed` for one tint on every instance, or `fade` for a tint that changes in every frame.
 */
async function runRig({ Application, MarrowSpine, pixi }, plan, renderer, options = {}) {
    const report = { rig: plan.id, asked: renderer, pixi, renderer: null, best: null, first: null, error: null };

    try {
        const [width, height] = BENCH_SIZE;
        const app = new Application();
        const tint = options.tint ?? 'none';

        await app.init({
            width,
            height,
            preference: renderer,
            background: 0x406080,
            antialias: false,
            resolution: 1,
            autoStart: false,
        });
        document.body.appendChild(app.canvas);
        report.renderer = app.renderer.name;
        const hero = await MarrowSpine.load({ ...plan.files, autoUpdate: false });
        const instances = [];
        const grow = (count) => {
            while (instances.length < count) {
                const spine = instances.length === 0 ? hero : new MarrowSpine(hero.asset, { autoUpdate: false });

                if (plan.skin) spine.skin = plan.skin;
                spine.play(plan.animation, { loop: true });
                // another time for each, so that no two instances share a pose
                spine.update(instances.length * 0.071);
                if (tint === 'fixed') spine.tint = 0x80c0ff;
                app.stage.addChild(spine);
                instances.push(spine);
            }
        };

        await hero.asset.optimized;
        grow(1);
        hero.update(0);
        const bounds = hero.getLocalBounds();
        const box = { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height };
        const started = performance.now();

        // the code of a mode loads on demand: a game goes on while it does
        while ((hero.stats.renderMode === 'canvas') !== (app.renderer.name === 'canvas')) {
            if (performance.now() - started > PATIENCE) throw new Error('timed out while waiting for the canvas mode');
            hero.update(0);
            app.render();
            await new Promise((next) => setTimeout(next, 4));
        }
        const run = (count) => {
            grow(count);

            return measure(app, instances, count, box, tint);
        };

        report.first = await run(1);
        if (!holds(report.first)) return report;
        let low = report.first;
        let high = null;

        while (high === null && low.count < MOST) {
            const next = await run(Math.min(low.count * 2, MOST));

            if (holds(next)) low = next;
            else high = next;
        }
        // between the two, to within a twentieth of the count
        while (high !== null && high.count - low.count > Math.max(1, low.count / 20)) {
            const next = await run(Math.round((low.count + high.count) / 2));

            if (holds(next)) low = next;
            else high = next;
        }
        report.best = low;
        report.capped = high === null;
    } catch (error) {
        report.error = String(error?.stack ?? error)
            .split('\n')
            .slice(0, 2)
            .join(' | ');
    }

    return report;
}

/**
 * The entry of the bundle calls this with the classes a game starts with. The bench then asks
 * for a run with `window.canvasBench.run(plan, renderer, options)`.
 *
 * @param kit `Application` of Pixi, `MarrowSpine`, and `pixi`, the version of Pixi.
 */
export function startCanvasBench(kit) {
    window.canvasBench = { run: (plan, renderer, options) => runRig(kit, plan, renderer, options) };
}
