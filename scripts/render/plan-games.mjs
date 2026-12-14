/**
 * The rigs of games for the render check: where they are, which files belong to each, and the
 * frame of a skeleton whose file states no bounds.
 *
 * `fixtures/bzzz` holds the symbol rigs of a slot game and is in the repo. `fixtures/local` is
 * the folder for rigs of your own and is not in git. The parity suite reads the same two folders,
 * see packages/pixi-marrow/tests/parity/fixtures.ts.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, extname, join, sep } from 'node:path';

/** The folders with rigs of games, by the label that the ids of their rigs start with. */
const GAME_FOLDERS = { bzzz: 'fixtures/bzzz', local: 'fixtures/local' };
/** The steps of an animation that the frame of a skeleton is measured over: a loop and a bit. */
const MEASURE_STEPS = 27;

/** A binary skeleton as bytes, a JSON skeleton as text. Null for JSON that is no skeleton. */
function readSkeleton(path) {
    if (extname(path) === '.skel') return new Uint8Array(readFileSync(path));
    const text = readFileSync(path, 'utf8');

    try {
        // the tools write other JSON next to a rig, for example the outlines of its atlas
        return typeof JSON.parse(text)?.skeleton?.spine === 'string' ? text : null;
    } catch {
        return null;
    }
}

/** The atlas next to a skeleton: same name, same name without `-pro` or `-ess`, or the only atlas there. */
function atlasNextTo(folder, stem) {
    const named = [stem, stem.replace(/-(pro|ess)$/, '')].map((name) => join(folder, `${name}.atlas`));
    const all = readdirSync(folder).filter((name) => name.endsWith('.atlas'));

    return named.find((path) => existsSync(path)) ?? (all.length === 1 ? join(folder, all[0]) : null);
}

/**
 * The rigs of the game folders. A `.skel` or a `.json` skeleton is a rig, and the two with one
 * name are one rig with a JSON twin. A rig needs the atlas next to it and every page image of
 * that atlas.
 *
 * @param core The built `pixi-marrow/core`.
 * @returns One entry for each rig, in the order of the folders and of the names. An entry that
 * cannot be drawn has `id` and `why`. Every other entry has the paths of its files, `folder` as
 * the path of its folder under the labels with `/`, and `skeleton` as the bytes or the text.
 */
export function listGameRigs(root, core) {
    const list = [];

    for (const [label, path] of Object.entries(GAME_FOLDERS)) {
        const base = join(root, path);

        if (!existsSync(base)) continue;
        const files = readdirSync(base, { recursive: true, encoding: 'utf8' })
            .filter((file) => file.endsWith('.skel') || file.endsWith('.json'))
            .sort();

        for (const file of files) {
            const stem = file.slice(0, -extname(file).length);
            const twin = `${stem}.skel`;

            // a JSON file with the name of a binary skeleton is the twin of that rig
            if (file.endsWith('.json') && files.includes(twin)) continue;
            const skeleton = readSkeleton(join(base, file));

            if (skeleton === null) continue;
            const folder = dirname(join(base, file));
            const id = `${label}/${stem.split(sep).join('/')}`;
            const atlas = atlasNextTo(folder, basename(stem));
            const json = join(base, `${stem}.json`);
            const pages = atlas === null ? [] : core.importAtlas(readFileSync(atlas, 'utf8')).pages;
            const lost = pages.find((page) => !existsSync(join(folder, page.name)));

            if (atlas === null || lost) {
                list.push({
                    id,
                    why: atlas === null ? 'no atlas is next to it' : `the page image ${lost.name} is missing`,
                });
                continue;
            }
            list.push({
                id,
                rig: basename(stem),
                folder: dirname(id),
                skel: join(base, file),
                json: file.endsWith('.skel') && existsSync(json) && readSkeleton(json) !== null ? json : null,
                atlas,
                pages: pages.map((page) => join(folder, page.name)),
                skeleton,
            });
        }
    }

    return list;
}

/**
 * How far a vertex of an attachment can be from the origin of a bone that moves it, in the units
 * of the skeleton and without the scale of the bone.
 */
function reach(model) {
    let far = 0;

    for (const skin of model.skins) {
        for (const { attachment } of skin.attachments) {
            if (attachment.type === 'region') {
                const { x, y, width, height, scaleX, scaleY } = attachment;

                far = Math.max(far, Math.hypot(x, y) + Math.hypot(width * scaleX, height * scaleY) / 2);
            } else if (attachment.type === 'mesh') {
                // a weighted vertex has an x, a y and a weight for each of its bones
                const step = attachment.bones === null ? 2 : 3;
                const { vertices } = attachment;

                for (let i = 0; i + 1 < vertices.length; i += step) {
                    far = Math.max(far, Math.hypot(vertices[i], vertices[i + 1]));
                }
            }
        }
    }

    return far;
}

/**
 * The frame of a skeleton whose file states no bounds: x, y, width and height in its own units.
 * A skeleton whose attachments are all in named skins has a setup pose that draws nothing, and
 * Spine then writes bounds of 0.
 *
 * The frame is the box of the bone origins over the sequences the check plays, grown on every
 * side by the reach of the largest attachment. It is larger than what is drawn, never smaller in
 * a way that matters: the placement leaves room around a frame too.
 *
 * @param sequences The sequences of the plan: the skin and the animation by name, and the step.
 */
export async function measureFrame(core, model, sequences) {
    const engine = await core.createPoseEngine(model);
    const skins = model.skins.map((skin) => skin.name);
    const names = model.animations.map((animation) => animation.name);
    const box = [
        Number.POSITIVE_INFINITY,
        Number.POSITIVE_INFINITY,
        Number.NEGATIVE_INFINITY,
        Number.NEGATIVE_INFINITY,
    ];

    for (const sequence of sequences) {
        const worn = [sequence.skin].flat().filter((name) => name !== null);

        engine.setSkins(worn.map((name) => skins.indexOf(name)));
        engine.setAnimation(0, names.indexOf(sequence.animation), true);
        for (let step = 0; step < MEASURE_STEPS; step++) {
            engine.update(step === 0 ? 0 : sequence.dt);
            const { world, active } = engine.state;

            for (let bone = 0; bone < active.length; bone++) {
                if (active[bone] === 0) continue;
                const x = world[bone * core.WORLD_STRIDE + 4];
                const y = world[bone * core.WORLD_STRIDE + 5];

                box[0] = Math.min(box[0], x);
                box[1] = Math.min(box[1], y);
                box[2] = Math.max(box[2], x);
                box[3] = Math.max(box[3], y);
            }
        }
    }
    const pad = reach(model);

    // a skeleton without a bone that is posed: a frame around its origin
    if (box[0] > box[2]) return [-pad, -pad, 2 * pad, 2 * pad];

    return [box[0] - pad, box[1] - pad, box[2] - box[0] + 2 * pad, box[3] - box[1] + 2 * pad];
}
