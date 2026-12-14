/**
 * Facts that more than one file repeats: the one source for what the docs state about the code.
 *
 * - STATUS and ENTRY_POINTS are sentences, written here once. STATUS takes the version from the
 *   manifest of the package, so a release moves it.
 * - PROMISE holds what the docs say about the stability of the API, before 1.0 and from 1.0 on.
 *   The version of the manifest picks the sentence. So the release of 1.0.0 needs no hand edit.
 * - `collectFacts()` gives the numbers and the versions. Each is read from the source, from a
 *   manifest or measured from the build. So a number in the docs cannot differ from the code.
 * - STATED holds the floors that no file of the code states yet. They are typed here once, and
 *   no other file repeats them by hand.
 *
 * scripts/gen-facts.mjs writes them into README.md, AGENTS.md and the guides for coding agents at
 * marker comments and into scripts/facts.json, and fails the build when a copy is stale. A page
 * of the site imports scripts/facts.json.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { measureSizes, ON_DEMAND } from './size-check.mjs';
import { ON_DEMAND_LIMITS, ROOT_IMPORT_ENTRY, ROOT_IMPORT_LIMIT } from './size-limit.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const pkgDir = join(root, 'packages/pixi-marrow');
/** The manifest of the package. Its `version` is the one source of every version in the docs. */
const manifest = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'));

/**
 * The major and the minor number of a version: `0.4` for `0.4.0`. A version with a pre-release
 * part stays whole, as `1.0.0-rc.0`: its short form would name a version that is not out yet.
 */
function shortVersion(version) {
    const match = /^(\d+)\.(\d+)\.\d+(-[0-9A-Za-z.-]+)?$/.exec(version ?? '');

    if (!match) throw new Error(`facts: the version "${version}" of the package is not major.minor.patch`);

    return match[3] === undefined ? `${match[1]}.${match[2]}` : version;
}

/**
 * Where the package stands: `before-1.0` for a version 0.x and for a prerelease of 1.0.0, such
 * as `1.0.0-rc.0`, and `stable` from 1.0.0 on.
 */
function stageOf(version) {
    const [major, minor, patch] = version.split('-')[0].split('.').map(Number);
    const candidate = major === 1 && minor === 0 && patch === 0 && version.includes('-');

    return major === 0 || candidate ? 'before-1.0' : 'stable';
}

/** What the docs say about the stability of the API, for each stage. One sentence each. */
const PROMISE = {
    'before-1.0': 'Before 1.0, a minor version can change an API.',
    stable: 'An API changes or goes away only in a major version.',
};

/**
 * Floors that no file of the code states. Each is a promise of the docs, typed here once.
 *
 * - `typescript`: the oldest TypeScript that compiles the declarations of the package.
 *   `pnpm check:consumer` compiles a consumer with it. The list `TYPESCRIPT` of
 *   scripts/consumer-check.mjs must name the same version.
 * - `node`: the oldest Node for the command line tool and the entry points that run in Node. It
 *   holds only while the manifest of the package has no `engines.node`. When the manifest has
 *   one, the manifest wins.
 */
const STATED = { typescript: '5.4', node: '>=24' };

export const STATUS = `Version ${shortVersion(manifest.version)}, published as \`pixi-marrow\`. ${PROMISE[stageOf(manifest.version)]} Skeletons of Spine 4.1, 4.2 and 4.3 load, play and draw in PixiJS v8 with every constraint solved: IK, transform, path, physics and sliders. The poses equal the official cores to the bit, and the picture matches the official Pixi runtime. Small skeletons share draw calls, and a skeleton at rest costs close to nothing.`;

/** One row per subpath export of packages/pixi-marrow/package.json. */
export const ENTRY_POINTS = [
    {
        specifier: 'pixi-marrow',
        holds: '`MarrowSpine`, the display object, with `MarrowAsset`, `Track` and `MarrowError`. Needs `pixi.js`.',
    },
    {
        specifier: 'pixi-marrow/core',
        holds: '`importSkeleton`, `importAtlas`, `createPoseEngine`, the geometry functions, `describeSkeleton` and the model types. No Pixi. Runs in Node.',
    },
    {
        specifier: 'pixi-marrow/optimize',
        holds: '`generateNames`, `buildAtlasOutlines`, `decodePng` and the `pixi-marrow` command line tool (`info`, `typegen`, `outlines`, `rules`, `diagnose`). Runs in Node.',
    },
    {
        specifier: 'pixi-marrow/debug',
        holds: '`MarrowDebug`: overlays of bones, attachment shapes, bounding boxes, clipping, paths, points, events and overdraw over a `MarrowSpine`. Draws with the optional peer `pixi-silk`.',
    },
    {
        specifier: 'pixi-marrow/bake',
        holds: '`bakeAnimation` and `bakeAnimations`: animations sampled at a fixed rate, at build time in Node or in a game. `encodeBakedClips`, `decodeBakedClips` and `addBakedClips` hand the clips to an asset. No Pixi.',
    },
    {
        specifier: 'pixi-marrow/diagnose',
        holds: '`diagnose`, `watch`, `inspect`, `serializeTree`, `diagnoseTree` and `installDevtools`. They read every skeleton of a Pixi scene tree as plain data. They name each cause of cost with a rule id and a docs address. For coding agents and PixiJS DevTools.',
    },
    {
        specifier: 'pixi-marrow/perf-rules.json',
        holds: 'The catalogue of the performance rules as JSON: id, pattern, cost, fix and docs address of each.',
    },
    {
        specifier: 'pixi-marrow/perf',
        holds: '`createProbe`: times the pose, geometry and event work of every update of one `MarrowSpine` and counts what the renderer did. For benchmarks and profiling.',
    },
];

/** The text of a source file of the library. */
const source = (file) => readFileSync(join(pkgDir, 'src', file), 'utf8');

/** The number that `const NAME = <number>;` assigns in a source file. Throws when it is not there. */
function constant(file, name) {
    const match = new RegExp(`^(?:export )?const ${name} = ([0-9][0-9_.]*);`, 'm').exec(source(file));

    if (!match) {
        throw new Error(
            `facts: src/${file} has no "const ${name} = <number>;". Point scripts/facts.mjs at its new place`,
        );
    }

    return Number(match[1].replaceAll('_', ''));
}

/** The one number that every match of `pattern` captures in a source file. Throws for none or for two. */
function literal(file, pattern, what) {
    const found = new Set([...source(file).matchAll(pattern)].map((match) => Number(match[1])));

    if (found.size !== 1) {
        throw new Error(
            `facts: src/${file} states ${what} ${found.size} ways. Point scripts/facts.mjs at its new place`,
        );
    }

    return [...found][0];
}

/** `PERF_PRESETS` of src/api/presets.ts: per preset, each setting and its value. */
function presets() {
    const text = source('api/presets.ts');
    const start = text.indexOf('export const PERF_PRESETS');
    const body = text.slice(start, text.indexOf('\n});', start));
    const found = {};

    for (const [, name, settings] of body.matchAll(/^ {4}(\w+): Object\.freeze\(\{([^}]*)\}\),$/gm)) {
        found[name] = Object.fromEntries(
            [...settings.matchAll(/^\s*(\w+): (?:'([^']*)'|([0-9.]+)),$/gm)].map(([, key, text, number]) => [
                key,
                text ?? Number(number),
            ]),
        );
    }
    const names = Object.keys(found);
    const keys = names.map((name) => Object.keys(found[name]).join());

    if (start === -1 || names.length === 0 || keys.some((list) => list === '' || list !== keys[0])) {
        throw new Error('facts: cannot read PERF_PRESETS of src/api/presets.ts. Teach scripts/facts.mjs its new shape');
    }

    return found;
}

/** The start of a range such as `^8.23.0` or `>=22.12`. */
function floorOf(range, what) {
    const version = /^(?:\^|>=)?\s*(\d+(?:\.\d+){1,2})$/.exec(range ?? '')?.[1];

    if (!version) throw new Error(`facts: the range "${range}" of ${what} does not start at one version`);

    return version;
}

/** The start of a Node range without the zeros at its end: `24` for `>=24.0`, `22.12` for `>=22.12`. */
function nodeFloor(range, what) {
    const version = /^(?:\^|>=)?\s*(\d+(?:\.\d+){0,2})$/.exec(range ?? '')?.[1];

    if (!version) throw new Error(`facts: the range "${range}" of ${what} does not start at one version`);

    return version.replace(/(?:\.0)+$/, '');
}

/** Each reader of skeleton files with the pose engine that it needs, by their names under `size`. */
const FIRST_SKELETON = [
    ['readers.json42', 'engines.legacy'],
    ['readers.binary42', 'engines.legacy'],
    ['readers.json43', 'engines.v43'],
    ['readers.binary43', 'engines.v43'],
];

/** The ids of the performance rules in the catalogue, in its order: `MARROW001` first. */
function ruleIds() {
    const ids = [...source('diagnose/rules-data.ts').matchAll(/^\s+id: '(MARROW\d{3})',$/gm)].map((match) => match[1]);

    if (ids.length === 0 || ids.join() !== [...ids].sort().join()) {
        throw new Error('facts: cannot read the rule ids of src/diagnose/rules-data.ts in their order');
    }

    return ids;
}

/** Bytes as kilobytes with two digits that count: 32963 is 32, 7491 is 7.3. The docs say "about". */
const kilobytes = (bytes) => Number((bytes / 1024).toPrecision(2));

/** Sets `value` in `target` at a path with dots, and makes the objects on the way. */
function setAt(target, path, value) {
    const keys = path.split('.');
    const last = keys.pop();
    let at = target;

    for (const key of keys) {
        at[key] ??= {};
        at = at[key];
    }
    at[last] = value;
}

/** The version of an official package that the checks compare with: the pin of its alias in the package. */
function officialVersion(alias) {
    const pin = manifest.devDependencies?.[alias] ?? '';
    const version = pin.slice(pin.lastIndexOf('@') + 1);

    if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`facts: "${alias}" is not pinned to one version: "${pin}"`);

    return version;
}

/**
 * Every number the docs state, by a name with dots. Sizes are kilobytes, gzipped, with two digits
 * that count. It bundles the built package, so run `pnpm build` first.
 *
 */
export async function collectFacts() {
    const workspace = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    const { results, onDemand } = await measureSizes();
    const throttleSeconds = constant('api/pacing.ts', 'THROTTLE');
    const rules = ruleIds();
    const pixi = floorOf(manifest.peerDependencies?.['pixi.js'], 'pixi.js');
    const rootBytes = results[ROOT_IMPORT_ENTRY].gzip;
    const size = { root: kilobytes(rootBytes) };
    /** The gzipped bytes of each chunk that loads on demand, by its name under `size`. */
    const chunkBytes = {};

    for (const [name, { fact }] of Object.entries(ON_DEMAND)) {
        if (!onDemand[name]) throw new Error(`facts: "${name}" was not measured. See pnpm size:check`);
        chunkBytes[fact] = onDemand[name].gzip;
        setAt(size, fact, kilobytes(onDemand[name].gzip));
    }
    // what a game loads before its first skeleton shows: the root, the reader of the file and its pose engine
    const first = FIRST_SKELETON.map(([reader, engine]) => {
        if (chunkBytes[reader] === undefined || chunkBytes[engine] === undefined) {
            throw new Error(`facts: "${reader}" or "${engine}" is no chunk of ON_DEMAND in scripts/size-check.mjs`);
        }

        return rootBytes + chunkBytes[reader] + chunkBytes[engine];
    });

    size.first = { least: kilobytes(Math.min(...first)), most: kilobytes(Math.max(...first)) };
    setAt(size, 'limit.root', ROOT_IMPORT_LIMIT / 1024);
    for (const [name, bytes] of Object.entries(ON_DEMAND_LIMITS)) {
        if (ON_DEMAND[name]) setAt(size, `limit.${ON_DEMAND[name].fact}`, bytes / 1024);
    }

    return {
        // the version of the package in this checkout, and its major and minor number
        version: {
            full: manifest.version,
            short: shortVersion(manifest.version),
            // `before-1.0` or `stable`: the docs pick their words by it
            stage: stageOf(manifest.version),
            // what the docs say about the stability of the API at this stage
            promise: PROMISE[stageOf(manifest.version)],
        },
        // the performance rules of the catalogue: how many, and the first and the last id
        rules: { count: rules.length, first: rules[0], last: rules.at(-1) },
        batch: {
            // the most vertices of a skeleton that `auto` draws in the batched mode
            autoVertices: constant('render/mode.ts', 'AUTO_BATCH_VERTICES'),
            // the atlas pages one batch samples
            pages: constant('render/batch-layout.ts', 'GROUP_PAGES'),
        },
        // the atlas pages one draw of the mesh mode samples
        mesh: { pages: constant('render/template.ts', 'MAX_PAGES') },
        lod: {
            // `lod: 'auto'` leaves physics and deform out below this size in pixels, and brings them back above the other
            below: constant('api/pacing.ts', 'LOD_SIZE'),
            back: constant('api/pacing.ts', 'LOD_BACK'),
        },
        offscreen: {
            // `offscreen: 'throttle'`: seconds between two updates, and updates a second
            throttleSeconds,
            throttleRate: 1 / throttleSeconds,
        },
        idleCache: {
            // updates at rest before `idleCache: 'auto'` takes the image, and its largest side in pixels
            waitUpdates: constant('api/idle-image.ts', 'IDLE_WAIT'),
            maxSide: constant('api/idle-image.ts', 'IDLE_MAX_SIDE'),
        },
        // combined skins that no skeleton shows and the runtime still keeps
        skins: { kept: constant('pose/shared/combine-skins.ts', 'KEPT_SKINS') },
        // frames a second of a baked clip, when the caller names none
        bake: { fps: literal('bake/record.ts', /options\.fps \?\? (\d+)/g, 'the default fps') },
        floor: {
            pixi,
            pixiShort: pixi.split('.').slice(0, 2).join('.'),
            pixiSilk: floorOf(manifest.peerDependencies?.['pixi-silk'], 'pixi-silk'),
            // Node for a user of the package: the command line tool and the entry points that run in Node
            node: nodeFloor(manifest.engines?.node ?? STATED.node, 'engines.node of the package'),
            // Node for work on this repository
            nodeRepo: nodeFloor(workspace.engines?.node, 'engines.node of the root package.json'),
            // the oldest TypeScript that compiles the declarations
            typescript: STATED.typescript,
        },
        // the official packages that the parity suite and the pixel check compare with
        official: {
            core41: officialVersion('spine-core-4.1'),
            core42: officialVersion('spine-core-4.2'),
            core43: officialVersion('spine-core-4.3'),
            pixi42: officialVersion('spine-pixi-4.2'),
            pixi43: officialVersion('spine-pixi-4.3'),
        },
        // what a game that imports `MarrowSpine` loads up front, then what loads on demand, then the limits
        size,
        presets: presets(),
    };
}

/** The presets as a Markdown table: a row per setting, a column per preset. */
export function presetTable(table) {
    const names = Object.keys(table);
    const cell = (value) => (typeof value === 'string' ? `\`${value}\`` : String(value));

    return [
        `| Setting | ${names.map((name) => `\`${name}\``).join(' | ')} |`,
        `|---|${names.map(() => '---').join('|')}|`,
        ...Object.keys(table[names[0]]).map(
            (setting) => `| \`${setting}\` | ${names.map((name) => cell(table[name][setting])).join(' | ')} |`,
        ),
    ].join('\n');
}
