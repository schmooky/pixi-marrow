/**
 * The child process of the fuzz run. It takes one file at a time from its parent, imports it with
 * the built `pixi-marrow/core`, describes the skeleton and poses some updates with physics.
 * It answers with what happened. The parent holds the clock: a child that does not answer in
 * time hangs, and the parent kills it.
 */
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const CORE = fileURLToPath(new URL('../../packages/pixi-marrow/dist/core.js', import.meta.url));
/** The time steps of the updates: a frame, no time, a long frame, and a tab that was in the background. */
const STEPS = [1 / 60, 0, 1 / 30, 0.25, 2];

/** Loads the built core, or ends with the command that builds it. */
export async function loadCore() {
    if (!existsSync(CORE)) throw new Error('packages/pixi-marrow/dist is missing. Run: pnpm build');

    return import(CORE);
}

/** The bytes of every buffer a model holds, each counted once. */
function modelBytes(model) {
    const seen = new Set();
    const buffers = new Set();
    const stack = [model];

    while (stack.length > 0) {
        const value = stack.pop();

        if (value === null || typeof value !== 'object' || seen.has(value)) continue;
        seen.add(value);
        if (ArrayBuffer.isView(value)) buffers.add(value.buffer);
        else stack.push(...Object.values(value));
    }
    let total = 0;

    for (const buffer of buffers) total += buffer.byteLength;

    return total;
}

/**
 * Plays the first, the middle and the last animation for some updates, with physics on. The last
 * animation plays with the last skin, which turns on the bones, constraints and attachments that
 * only a skin has.
 */
async function pose(core, model) {
    const engine = await core.createPoseEngine(model);
    const count = model.animations.length;

    engine.physics = 'update';
    for (const step of STEPS) engine.update(step);
    for (const animation of new Set([0, count >> 1, count - 1])) {
        if (animation < 0 || animation >= count) continue;
        if (animation === count - 1) engine.setSkin(model.skins.length - 1);
        engine.setAnimation(0, animation, true);
        for (const step of STEPS) engine.update(step);
        engine.takeEvents();
    }

    return engine.bytes;
}

/**
 * Runs one file. The outcome is `ok` for a file that works, `refused` for a `MarrowError`, and
 * `raw-error` for any other error. `bytes` is what the model and the engine keep, or the growth
 * of all buffers when that is more.
 */
async function runCase(core, kind, data) {
    const before = process.memoryUsage().arrayBuffers;
    let bytes = 0;

    try {
        if (kind === 'atlas') {
            core.importAtlas(data);
        } else {
            const model = await core.importSkeleton(data);

            core.describeSkeleton(model);
            bytes = modelBytes(model) + (await pose(core, model));
        }
    } catch (error) {
        const grown = process.memoryUsage().arrayBuffers - before;

        if (error instanceof core.MarrowError) return { outcome: 'refused', detail: error.message, bytes: grown };

        return {
            outcome: 'raw-error',
            detail: error instanceof Error ? (error.stack ?? String(error)) : String(error),
            bytes: grown,
        };
    }

    return { outcome: 'ok', detail: '', bytes: Math.max(bytes, process.memoryUsage().arrayBuffers - before) };
}

/** Serves the parent: one answer for each file it sends. */
export async function serve() {
    const core = await loadCore();

    process.on('message', (message) => {
        runCase(core, message.kind, message.data).then((result) => process.send({ id: message.id, ...result }));
    });
    process.send({ ready: true });
}
