#!/usr/bin/env node
/**
 * Uses pixi-marrow as a game uses it: from the tarball, in a project of its own.
 *
 * The tests of the repo import the sources, and the size check imports `dist`. Neither sees what
 * npm installs. This check packs the package as a release does, installs the tarball into a new
 * project and holds it to what the docs promise:
 *
 * - `types`    A file that imports every entry point passes `tsc`, on the lowest TypeScript the
 *              package supports and on the newest one, with `skipLibCheck` on and off.
 * - `bundle`   esbuild bundles that file for a browser, without a warning.
 * - `node`     Node imports every entry point. The entry points that need a browser are named
 *              in BROWSER_ONLY: for them the check holds pixi-marrow to what pixi.js itself does.
 * - `cli`      The command line tool answers `--help`, `-h`, `--version` and `-v` with exit
 *              code 0, `info` reads a skeleton, and a flag it does not know gives exit code 2.
 *
 * Before the parts, it reads the installed files: `engines` of the manifest must hold the Node
 * that runs the check and name the same Node as `LOWEST_NODE` of the command line tool, the
 * LICENSE file must be there, and each entry file must start with the licence notice.
 *
 * The peers are installed at their floor: the lowest version the peer range of the manifest
 * allows. That is the version a game is most likely to break on.
 *
 * What fails because of pixi.js itself. With `skipLibCheck` off, `tsc` also checks the
 * declarations of pixi.js and of its dependencies. So a control file that imports pixi.js alone
 * is checked first. An error that the control has too is an error of pixi.js: it prints as a
 * note and fails nothing. An error in a file of pixi-marrow, or in the consumer file, fails.
 *
 * It uses npm and the built-in modules of Node only. With `--tarball` it needs no install of the
 * repo, so it runs on a Node version that the repo itself does not develop on.
 *
 * usage: node scripts/consumer-check.mjs [--tarball=<file>] [--pack=<folder>] [--part=types,bundle,node,cli]
 *                                        [--typescript=5.4,latest] [--keep]
 *
 * `--pack=<folder>` builds, writes the tarball into the folder and stops. `--tarball` takes such
 * a tarball and builds nothing. Without both, the check builds and packs first. `--part` keeps
 * the named parts. `--keep` leaves the project on the disk and prints its path.
 */
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

const root = fileURLToPath(new URL('..', import.meta.url));
const pkgDir = join(root, 'packages/pixi-marrow');
const windows = process.platform === 'win32';
/**
 * The lowest TypeScript the package supports, and the newest one. A value is a version or a
 * dist-tag. The lowest one is the fact `floor.typescript` that the docs repeat, so the docs name
 * the version that this check compiles with.
 */
const TYPESCRIPT = [JSON.parse(readFileSync(join(root, 'scripts/facts.json'), 'utf8')).floor.typescript, 'latest'];
const PARTS = ['types', 'bundle', 'node', 'cli'];
/** A committed skeleton, so the check needs no download of the official examples. */
const FIXTURE = 'fixtures/bzzz/animation_coin.skel';
/**
 * The entry points that import `pixi.js`. pixi.js reads browser globals, so plain Node may not
 * load it. For these, Node must do what it does for pixi.js alone, and no worse.
 */
const BROWSER_ONLY = ['pixi-marrow', 'pixi-marrow/debug', 'pixi-marrow/diagnose'];

const args = Object.fromEntries(
    process.argv.slice(2).map((arg) => {
        const [key, value = 'true'] = arg.replace(/^--/, '').split('=');

        return [key, value];
    }),
);
const parts = args.part ? args.part.split(',') : PARTS;
const compilers = (args.typescript ?? TYPESCRIPT.join(',')).split(',');
const failures = [];
const notes = [];

/**
 * Runs a command and returns its exit code and its output. On Windows, npm and the shim of a
 * command line tool are `.cmd` files, and Node starts such a file through a shell only. Node
 * itself starts without one, so its arguments need no quotes.
 */
function run(command, argv, options = {}) {
    const shell = windows && command !== process.execPath;
    const quote = (text) => (shell && /\s/.test(text) ? `"${text}"` : text);
    const result = spawnSync(quote(command), argv.map(quote), { encoding: 'utf8', shell, ...options });

    if (result.error) throw new Error(`${command} did not start: ${result.error.message}`);

    return { code: result.status ?? 1, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
}

/** Runs a command that must pass, and returns its standard output. */
function must(command, argv, options) {
    const result = run(command, argv, options);

    if (result.code !== 0) {
        throw new Error(`${command} ${argv.join(' ')} gave exit code ${result.code}\n${result.stdout}${result.stderr}`);
    }

    return result.stdout;
}

/** Records the outcome of one case and prints its line. */
function report(ok, title, detail = '') {
    console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${title}${detail ? `: ${detail}` : ''}`);
    if (!ok) failures.push(title);
}

/**
 * Builds and packs the package as `npm publish` does: `prepublishOnly` builds, `prepack` stages
 * README and LICENSE, and `postpack` removes them again.
 *
 * @param folder Where the tarball goes.
 * @returns The path of the tarball.
 */
function pack(folder) {
    mkdirSync(folder, { recursive: true });
    must('npm', ['run', 'prepublishOnly', '--silent'], { cwd: pkgDir });
    const [packed] = JSON.parse(must('npm', ['pack', '--json', '--pack-destination', folder], { cwd: pkgDir }));

    return join(folder, packed.filename);
}

/** The lowest version a caret, tilde or `>=` range allows: `^8.23.0` gives `8.23.0`. */
function floor(range) {
    const version = /\d+\.\d+\.\d+[\w.-]*/.exec(range)?.[0];

    if (!version) throw new Error(`the peer range ${range} names no version`);

    return version;
}

/**
 * The `package.json` inside a tarball. A tar file is a row of blocks of 512 bytes: a header with
 * the name and the size of a file, then the bytes of the file. Read here, because the `tar` of
 * Windows runners takes a path with a drive letter for a host name.
 */
function manifestOf(tarball) {
    const bytes = gunzipSync(readFileSync(tarball));

    for (let at = 0; at + 512 <= bytes.length; ) {
        const name = bytes.toString('utf8', at, at + 100).replace(/\0.*$/s, '');
        const size = Number.parseInt(bytes.toString('ascii', at + 124, at + 136), 8) || 0;

        if (name === 'package/package.json') return JSON.parse(bytes.toString('utf8', at + 512, at + 512 + size));
        at += 512 + Math.ceil(size / 512) * 512;
    }
    throw new Error(`${tarball} holds no package/package.json`);
}

/** A consumer file: every entry point, with a call or a type of each, as the docs show them. */
const CONSUMER = `import { Application, Container } from 'pixi.js';
import { MarrowError, MarrowSpine, type MarrowSpineOptions } from 'pixi-marrow';
import { type BakedClip, bakeAnimation } from 'pixi-marrow/bake';
import { createPoseEngine, describeSkeleton, importAtlas, importSkeleton, type SkeletonModel } from 'pixi-marrow/core';
import { MarrowDebug } from 'pixi-marrow/debug';
import { type Diagnosis, diagnose } from 'pixi-marrow/diagnose';
import { generateNames, runCli } from 'pixi-marrow/optimize';
import { createProbe, type PerfProbe } from 'pixi-marrow/perf';

export async function game(bytes: Uint8Array, atlasText: string): Promise<Container> {
    const app = new Application();

    await app.init({ width: 320, height: 240 });
    const hero = await MarrowSpine.load({ skeleton: 'hero.skel', atlas: 'hero.atlas' });
    const options: MarrowSpineOptions | undefined = undefined;

    app.stage.addChild(hero);
    hero.position.set(160, 120);
    hero.play('idle', { loop: true });

    const model: SkeletonModel = await importSkeleton(bytes);
    const engine = await createPoseEngine(model);
    const clip: BakedClip = await bakeAnimation(model, 0);
    const names: string = generateNames(describeSkeleton(model), { typeName: 'Hero' });
    const debug = new MarrowDebug(hero);
    const probe: PerfProbe = createProbe(hero);
    const found: Diagnosis = diagnose(app.stage);

    void [options, engine, clip, names, debug, probe, found, importAtlas(atlasText), runCli, MarrowError];

    return app.stage;
}
`;
/** The control: pixi.js alone. What `tsc` reports here is an error of pixi.js or of its dependencies. */
const CONTROL = `import { Application } from 'pixi.js';

export const app: Application = new Application();
`;

/** A `tsconfig.json` of a game that bundles: strict, with the types of a browser. */
function tsconfig(file, skipLibCheck) {
    return JSON.stringify({
        compilerOptions: {
            target: 'es2022',
            module: 'esnext',
            moduleResolution: 'bundler',
            lib: ['es2022', 'dom', 'dom.iterable'],
            strict: true,
            noEmit: true,
            skipLibCheck,
        },
        files: [file],
    });
}

/** The error lines of a `tsc` run: `path(line,col): error TS1234: text`. */
function errorsOf(output) {
    return output.split('\n').filter((line) => /error TS\d+/.test(line));
}

/**
 * Type-checks the consumer file on one compiler.
 *
 * @param project The folder of the consumer project.
 * @param alias The folder name of the compiler in `node_modules`.
 */
function checkTypes(project, alias) {
    const tsc = join(project, 'node_modules', alias, 'bin/tsc');
    const version = JSON.parse(readFileSync(join(project, 'node_modules', alias, 'package.json'), 'utf8')).version;
    const compile = (file, skipLibCheck) => {
        const config = `tsconfig.${file}.json`;

        writeFileSync(join(project, config), tsconfig(file, skipLibCheck));

        return errorsOf(run(process.execPath, [tsc, '-p', config], { cwd: project }).stdout);
    };

    for (const skipLibCheck of [true, false]) {
        const title = `types, TypeScript ${version}, skipLibCheck ${skipLibCheck}`;
        const control = new Set(compile('control.ts', skipLibCheck));
        const errors = compile('consumer.ts', skipLibCheck);
        // an error the control has too is one of pixi.js or of its dependencies
        const foreign = errors.filter((line) => control.has(line));
        const ours = errors.filter((line) => !control.has(line));

        if (foreign.length > 0) {
            notes.push(
                `TypeScript ${version}, skipLibCheck ${skipLibCheck}: ${foreign.length} errors come from pixi.js ` +
                    `itself or its dependencies. A project that imports pixi.js alone has them too.\n    ` +
                    foreign.slice(0, 5).join('\n    '),
            );
        }
        report(
            ours.length === 0,
            title,
            ours.length === 0 ? `0 errors, ${foreign.length} of pixi.js itself` : `\n    ${ours.join('\n    ')}`,
        );
    }
}

/**
 * Bundles the consumer file for a browser, through the interface of esbuild for Node: its command
 * is a native binary on some systems and a script on others. Prints the warnings as JSON.
 */
const BUNDLE = `import { build } from 'esbuild';

const result = await build({
    entryPoints: ['consumer.ts'],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    outfile: 'out/game.js',
    logLevel: 'silent',
});

console.log(JSON.stringify(result.warnings.map((warning) => warning.text)));
`;
/** Imports the module that the first argument names. */
const IMPORT = `await import(process.argv[2]);
`;
/** Finds the JSON file that the first argument names through the resolver of Node, and parses it. */
const READ_JSON = `import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

JSON.parse(readFileSync(createRequire(import.meta.url).resolve(process.argv[2]), 'utf8'));
`;

/** Bundles the consumer file for a browser with esbuild. A warning fails, as an error does. */
function checkBundle(project) {
    const result = run(process.execPath, ['bundle.mjs'], { cwd: project });
    const warnings = result.code === 0 ? JSON.parse(result.stdout) : [];
    const size = result.code === 0 ? readFileSync(join(project, 'out/game.js')).length : 0;
    const ok = result.code === 0 && warnings.length === 0 && size > 0;

    report(
        ok,
        'bundle, esbuild for a browser',
        ok ? `${(size / 1024).toFixed(0)} kB` : [...warnings, lastLine(result.stderr)].join('\n    '),
    );
}

/** Reads what npm installed: the Node range of the manifest, the licence file and the licence notices. */
function checkFiles(project, manifest) {
    const installed = join(project, 'node_modules', manifest.name);
    const range = manifest.engines?.node ?? '';
    const lowest = /^>=(\d+)$/.exec(range);
    const major = Number(process.versions.node.split('.')[0]);
    const notice = `/*! ${manifest.name} ${manifest.version} |`;
    const entries = Object.values(manifest.exports)
        .flatMap((target) => (typeof target === 'string' ? [target] : [target.default, target.types]))
        .filter((file) => /\.(js|d\.ts)$/.test(file));
    const bare = entries.filter((file) => !readFileSync(join(installed, file), 'utf8').startsWith(notice));
    // the command line tool refuses an older Node itself, with a number of its own
    const tool = Object.values(manifest.bin ?? {})[0];
    const guard = tool ? /\bLOWEST_NODE\s*=\s*(\d+)/.exec(readFileSync(join(installed, tool), 'utf8')) : null;

    report(
        lowest !== null && major >= Number(lowest[1]),
        'files, engines of the manifest',
        lowest === null
            ? `"${range}", wanted the form >=24`
            : `"${range}", and this check runs on Node ${process.versions.node}`,
    );
    report(
        guard !== null && lowest !== null && guard[1] === lowest[1],
        'files, the lowest Node of the command line tool',
        guard === null ? `${tool} names no LOWEST_NODE` : `LOWEST_NODE is ${guard[1]}, and engines says "${range}"`,
    );
    report(existsSync(join(installed, 'LICENSE')), 'files, LICENSE');
    report(
        bare.length === 0,
        'files, licence notice of the entry files',
        bare.length === 0 ? `${entries.length} files start with it` : `without it: ${bare.join(', ')}`,
    );
}

/** Imports every entry point of the manifest in plain Node, each in a process of its own. */
function checkNode(project, manifest) {
    const load = (specifier) => run(process.execPath, ['import.mjs', specifier], { cwd: project });
    // what Node does with pixi.js alone: an entry point that needs pixi.js can do no better
    const pixi = load('pixi.js');
    const entries = Object.keys(manifest.exports).map((key) => posix.join(manifest.name, key));

    if (pixi.code !== 0) notes.push(`Node ${process.version} does not import pixi.js itself: ${lastLine(pixi.stderr)}`);
    for (const specifier of entries) {
        if (specifier.endsWith('.json')) {
            // without an import attribute, as a tool that reads the catalogue in Node does
            const read = run(process.execPath, ['read-json.mjs', specifier], { cwd: project });

            report(
                read.code === 0,
                `node, ${specifier}`,
                read.code === 0 ? 'resolves and parses' : lastLine(read.stderr),
            );
            continue;
        }
        const result = load(specifier);

        if (result.code === 0) report(true, `node, import ${specifier}`);
        else if (BROWSER_ONLY.includes(specifier) && pixi.code !== 0)
            report(true, `node, import ${specifier}`, 'fails as pixi.js itself fails, see the notes');
        else report(false, `node, import ${specifier}`, lastLine(result.stderr));
    }
}

/** The last line of an error output that says something. */
function lastLine(text) {
    return (
        text
            .split('\n')
            .filter((line) => /\S/.test(line) && !/^\s+at |^Node\.js v/.test(line))
            .pop() ?? ''
    ).trim();
}

/** Runs the command line tool through the shim that npm made for it. */
function checkCli(project, manifest) {
    const bin = join(project, 'node_modules/.bin', windows ? 'pixi-marrow.cmd' : 'pixi-marrow');
    const cli = (...argv) => run(bin, argv, { cwd: project });

    copyFileSync(join(root, FIXTURE), join(project, 'rig.skel'));
    const info = cli('info', 'rig.skel');
    const missing = cli('info', 'no-such-file.skel');
    const unknown = cli('--no-such-flag');

    for (const flag of ['--help', '-h']) {
        const help = cli(flag);

        report(
            help.code === 0 && /pixi-marrow/.test(help.stdout) && /\binfo\b/.test(help.stdout),
            `cli, ${flag}`,
            help.code === 0 ? 'exit code 0, the usage is on stdout' : `exit code ${help.code}, wanted 0`,
        );
    }
    for (const flag of ['--version', '-v']) {
        const version = cli(flag);

        report(
            version.code === 0 && version.stdout.includes(manifest.version),
            `cli, ${flag}`,
            version.code === 0 ? version.stdout.trim() : `exit code ${version.code}, wanted 0 and ${manifest.version}`,
        );
    }
    report(
        info.code === 0 && /bones/i.test(info.stdout),
        'cli, info on a skeleton',
        info.code === 0 ? `${info.stdout.split('\n').filter(Boolean).length} lines` : lastLine(info.stderr),
    );
    report(
        missing.code !== 0 && !/\n\s+at /.test(missing.stderr),
        'cli, info on a missing file',
        `exit code ${missing.code}, ${/\n\s+at /.test(missing.stderr) ? 'with a stack' : 'one line'}`,
    );
    report(
        unknown.code === 2 && !/\n\s+at /.test(unknown.stderr),
        'cli, a flag it does not know',
        `exit code ${unknown.code}, wanted 2${/\n\s+at /.test(unknown.stderr) ? ', with a stack' : ''}`,
    );
}

/** Makes the consumer project and installs the tarball, the peers at their floor and the tools. */
function install(tarball, manifest) {
    const project = mkdtempSync(join(tmpdir(), 'pixi-marrow-consumer-'));
    const peers = Object.entries(manifest.peerDependencies ?? {}).map(([name, range]) => `${name}@${floor(range)}`);
    const tools = [
        ...(parts.includes('types') ? compilers.map((it) => `typescript-${it}@npm:typescript@${it}`) : []),
        ...(parts.includes('bundle') ? ['esbuild'] : []),
    ];

    writeFileSync(join(project, 'package.json'), JSON.stringify({ name: 'consumer', private: true, type: 'module' }));
    writeFileSync(join(project, 'consumer.ts'), CONSUMER);
    writeFileSync(join(project, 'control.ts'), CONTROL);
    writeFileSync(join(project, 'bundle.mjs'), BUNDLE);
    writeFileSync(join(project, 'import.mjs'), IMPORT);
    writeFileSync(join(project, 'read-json.mjs'), READ_JSON);
    console.log(`consumer-check: installs ${[manifest.name, ...peers, ...tools].join(', ')}`);
    must('npm', ['install', '--no-audit', '--no-fund', '--save-exact', resolve(tarball), ...peers, ...tools], {
        cwd: project,
    });

    return project;
}

function main() {
    const unknown = parts.filter((part) => !PARTS.includes(part));

    if (unknown.length > 0) throw new Error(`--part=${unknown.join(',')} is not one of ${PARTS.join(', ')}`);
    if (args.pack) {
        console.log(`consumer-check: packed ${pack(resolve(args.pack))}`);

        return 0;
    }
    const scratch = args.tarball ? null : mkdtempSync(join(tmpdir(), 'pixi-marrow-pack-'));
    const tarball = args.tarball ? resolve(args.tarball) : pack(scratch);
    const manifest = manifestOf(tarball);
    const project = install(tarball, manifest);

    try {
        console.log(
            `consumer-check: ${manifest.name} ${manifest.version} on Node ${process.version}, ${process.platform}`,
        );
        checkFiles(project, manifest);
        if (parts.includes('types')) for (const it of compilers) checkTypes(project, `typescript-${it}`);
        if (parts.includes('bundle')) checkBundle(project);
        if (parts.includes('node')) checkNode(project, manifest);
        if (parts.includes('cli')) checkCli(project, manifest);
    } finally {
        if (args.keep === 'true') console.log(`consumer-check: the project stays in ${project}`);
        else rmSync(project, { recursive: true, force: true });
        if (scratch) rmSync(scratch, { recursive: true, force: true });
    }
    for (const note of notes) console.log(`consumer-check: note: ${note}`);
    if (failures.length > 0) console.log(`consumer-check: ${failures.length} failures`);
    else console.log('consumer-check: ok');

    return failures.length > 0 ? 1 : 0;
}

try {
    process.exitCode = main();
} catch (error) {
    console.error(`consumer-check: ${error.message}`);
    process.exitCode = 1;
}
