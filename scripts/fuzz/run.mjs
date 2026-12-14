#!/usr/bin/env node
/**
 * Fuzzes the file readers of pixi-marrow. It damages the fixture files with a seeded generator:
 * JSON and binary skeletons of Spine 4.1, 4.2 and 4.3, and atlas text. Each damaged file runs in
 * a child process against the built `pixi-marrow/core`: the import, `describeSkeleton`, and some
 * updates of a pose engine with physics. The parent holds a time limit and a memory limit.
 *
 * A file must end in one of two ways: it works, or it throws a `MarrowError`. The run fails on:
 *
 * - a hang: no answer within the time limit
 * - a raw error: any error that is not a `MarrowError`
 * - memory: a model, an engine or buffers that hold more than the memory limit, or a child that dies
 *
 * A failure writes the damaged file and a note to `.shots/fuzz/`, with the command that runs the
 * file again. The exit code is 1 when a file failed, and 2 when the run could not start.
 *
 *   --seconds=N    how long to run. Default 60
 *   --seed=N       the seed of the generator. Default: from the clock. The run prints it
 *   --workers=N    child processes. Default: the processors of the machine minus 1, 4 at most
 *   --timeout=N    the time limit of one file in milliseconds. Default 10000
 *   --memory=N     the memory limit of one file in megabytes. Default 256
 *   --replay=FILE  run one file again, for example a file from `.shots/fuzz/`
 *
 * Build first: pnpm build. The fixtures come from: pnpm fixtures.
 *
 * usage: node scripts/fuzz/run.mjs [--seconds=N] [--seed=N]
 */
import { fork } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { caseSeed, mulberry32, mutateAtlas, mutateBinary, mutateJson } from './mutate.mjs';
import { loadCore, serve } from './worker.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const self = fileURLToPath(import.meta.url);
const shots = join(root, '.shots/fuzz');
const KINDS = { '.json': 'json', '.skel': 'binary', '.atlas': 'atlas' };
/** How many failures a run writes before it stops. One defect fails many files. */
const MAX_FAILURES = 10;

function option(name, fallback) {
    const flag = process.argv.find((arg) => arg.startsWith(`--${name}=`));

    return flag === undefined ? fallback : flag.slice(name.length + 3);
}

function numberOption(name, fallback) {
    const value = Number(option(name, fallback));

    if (!Number.isFinite(value) || value <= 0) throw new Error(`--${name} must be a number above 0`);

    return value;
}

/** Every skeleton and atlas under a folder, at any depth. */
function filesUnder(folder) {
    if (!existsSync(folder)) return [];

    return readdirSync(folder, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile() && extname(entry.name) in KINDS)
        .map((entry) => join(entry.parentPath, entry.name))
        .sort();
}

/** The fixture files: the official examples, the rigs of the repo and the rigs of the user. */
function readCorpus() {
    const paths = ['fixtures/.cache', 'fixtures/bzzz', 'fixtures/local'].flatMap((folder) =>
        filesUnder(join(root, folder)),
    );

    return paths.map((path) => {
        const kind = KINDS[extname(path)];

        return {
            name: relative(root, path),
            kind,
            data: kind === 'binary' ? new Uint8Array(readFileSync(path)) : readFileSync(path, 'utf8'),
        };
    });
}

/** How often a case damages a file of each kind. The atlas reader is small, so it gets fewer cases. */
const SHARES = [
    ['binary', 0.45],
    ['json', 0.85],
    ['atlas', 1],
];

/**
 * The file of one case. The first cases are the fixtures as they are, which must all work.
 * Each case after them damages one fixture, and depends only on the seed and its number.
 */
function makeCase(corpus, seed, index) {
    const file = corpus[index];

    if (file !== undefined) return { ...file, index, damaged: false };
    const random = mulberry32(caseSeed(seed, index));
    const roll = random();
    const kind = SHARES.find(([, limit]) => roll < limit)[0];
    const sources = corpus.filter((entry) => entry.kind === kind);
    // a corpus without files of the kind damages a file of any kind
    const pool = sources.length > 0 ? sources : corpus;
    const source = pool[Math.floor(random() * pool.length)];
    const mutate = { json: mutateJson, binary: mutateBinary, atlas: mutateAtlas }[source.kind];

    return { name: source.name, kind: source.kind, data: mutate(source.data, random), index, damaged: true };
}

/** Every child of the run, so that a run that cannot go on leaves none behind. */
const children = new Set();

/** Ends the run with the exit code 2: it could not start or could not go on. */
function giveUp(message) {
    console.error(`fuzz: ${message}`);
    for (const child of children) child.stop();
    process.exit(2);
}

/** One child process, and the case it runs. */
class Child {
    constructor(memory, onResult) {
        this.memory = memory;
        this.onResult = onResult;
        children.add(this);
        this.start();
    }

    start() {
        this.busy = null;
        this.ready = false;
        // the heap limit ends a child that builds objects without an end
        const execArgv = [`--max-old-space-size=${this.memory * 2}`];

        this.process = fork(self, ['--worker'], { serialization: 'advanced', execArgv });
        this.process.on('message', (message) => {
            if (!message.ready)
                return this.finish({ outcome: message.outcome, detail: message.detail, bytes: message.bytes });
            this.ready = true;
            this.send();
        });
        this.process.on('exit', (code, signal) => {
            const detail = `the child ended with code ${code} and signal ${signal}`;

            // a child that cannot start would start again without an end
            if (!this.ready) giveUp(`a child process did not start: ${detail}`);
            else if (this.busy === null) this.start();
            else this.finish({ outcome: 'crash', detail, bytes: 0 });
        });
    }

    /** Sends the case to the child once the child has loaded the library. The clock starts then. */
    send() {
        if (!this.ready || this.busy === null || this.busy.started !== 0) return;
        const { testCase, timeout } = this.busy;

        this.busy.started = performance.now();
        this.timer = setTimeout(() => {
            this.finish({ outcome: 'hang', detail: `no answer within ${timeout} ms`, bytes: 0 });
        }, timeout);
        this.process.send({ id: testCase.index, kind: testCase.kind, data: testCase.data });
    }

    run(testCase, timeout) {
        this.busy = { testCase, timeout, started: 0 };
        this.send();
    }

    finish(result) {
        if (this.busy === null) return;
        const { testCase, started } = this.busy;

        clearTimeout(this.timer);
        // a child that hangs or died cannot run the next case
        if (result.outcome === 'hang' || result.outcome === 'crash') {
            this.stop();
            this.start();
        }
        this.busy = null;
        this.onResult(this, testCase, { ...result, ms: performance.now() - started });
    }

    stop() {
        clearTimeout(this.timer);
        this.process.removeAllListeners();
        this.process.kill('SIGKILL');
    }
}

/** Writes a failing file and a note next to it. Returns the path of the file. */
function writeFailure(seed, testCase, result) {
    const extension = { json: 'json', binary: 'skel', atlas: 'atlas' }[testCase.kind];
    const path = join(shots, `seed-${seed}-case-${testCase.index}.${extension}`);
    const note = [
        `outcome: ${result.outcome}`,
        `seed: ${seed}`,
        `case: ${testCase.index}`,
        `fixture: ${testCase.name}${testCase.damaged ? ', damaged' : ', as it is'}`,
        `time: ${result.ms.toFixed(0)} ms`,
        `memory: ${(result.bytes / 1048576).toFixed(1)} MB`,
        `again: node scripts/fuzz/run.mjs --replay=${relative(root, path)}`,
        '',
        result.detail,
        '',
    ];

    mkdirSync(shots, { recursive: true });
    writeFileSync(path, testCase.data);
    writeFileSync(`${path}.txt`, note.join('\n'));

    return path;
}

/** Runs cases on the children until the time is over or too many files failed. */
function fuzz({ corpus, seed, seconds, workers, timeout, memory }) {
    const tally = { cases: 0, ok: 0, refused: 0, json: 0, binary: 0, atlas: 0, largest: 0, slowest: 0 };
    const failures = [];
    const deadline = performance.now() + seconds * 1000;
    let next = 0;

    return new Promise((resolve) => {
        const feed = (child) => {
            const more = failures.length < MAX_FAILURES && (next < corpus.length || performance.now() < deadline);

            if (more) return child.run(makeCase(corpus, seed, next++), timeout);
            if ([...children].some((other) => other.busy !== null)) return;
            for (const other of children) other.stop();
            resolve({ tally, failures });
        };
        const onResult = (child, testCase, result) => {
            const failed = result.outcome !== 'ok' && result.outcome !== 'refused';
            // a fixture that is not damaged must work, and a model must stay under the memory limit
            const outcome = failed
                ? result.outcome
                : result.bytes > memory * 1048576
                  ? 'memory'
                  : !testCase.damaged && result.outcome === 'refused'
                    ? 'fixture-refused'
                    : null;

            tally.cases++;
            tally[testCase.kind]++;
            if (result.outcome === 'ok') tally.ok++;
            if (result.outcome === 'refused') tally.refused++;
            tally.largest = Math.max(tally.largest, result.bytes);
            tally.slowest = Math.max(tally.slowest, result.ms);
            if (outcome !== null) {
                const path = writeFailure(seed, testCase, { ...result, outcome });

                failures.push({ outcome, path, detail: result.detail.split('\n')[0] });
                console.error(`FAIL ${outcome}: ${relative(root, path)}\n     ${failures.at(-1).detail}`);
            }
            feed(child);
        };

        for (let i = 0; i < workers; i++) feed(new Child(memory, onResult));
    });
}

/** Runs one file again in a child, with the limits of a run. */
async function replay(path, options) {
    const kind = KINDS[extname(path)];

    if (kind === undefined) throw new Error(`${path} is no .json, .skel or .atlas file`);
    const data = kind === 'binary' ? new Uint8Array(readFileSync(path)) : readFileSync(path, 'utf8');
    const testCase = { name: path, kind, data, index: 0, damaged: true };
    const result = await new Promise((resolve) => {
        const child = new Child(options.memory, (_child, _case, answer) => {
            child.stop();
            resolve(answer);
        });

        child.run(testCase, options.timeout);
    });
    const over = result.bytes > options.memory * 1048576;

    console.log(
        `${over ? 'memory' : result.outcome}: ${result.ms.toFixed(0)} ms, ${(result.bytes / 1048576).toFixed(1)} MB`,
    );
    if (result.detail) console.log(result.detail);

    return !over && (result.outcome === 'ok' || result.outcome === 'refused');
}

async function main() {
    const options = {
        seconds: numberOption('seconds', 60),
        seed: Math.floor(numberOption('seed', (Date.now() % 4294967295) + 1)),
        workers: Math.floor(numberOption('workers', Math.max(1, Math.min(4, availableParallelism() - 1)))),
        timeout: numberOption('timeout', 10_000),
        memory: numberOption('memory', 256),
    };
    const file = option('replay', null);

    await loadCore();
    if (file !== null) return (await replay(file, options)) ? 0 : 1;
    const corpus = readCorpus();

    if (corpus.length === 0) throw new Error('no fixture files in fixtures/. Run: pnpm fixtures');
    console.log(
        `fuzz: seed ${options.seed}, ${options.seconds} s, ${options.workers} workers, ${corpus.length} fixture files`,
    );
    const { tally, failures } = await fuzz({ corpus, ...options });
    const { cases, ok, refused, json, binary, atlas, largest, slowest } = tally;

    console.log(
        `fuzz: ${cases} files (${json} JSON, ${binary} binary, ${atlas} atlas): ${ok} work, ${refused} refused`,
    );
    console.log(`fuzz: the largest took ${(largest / 1048576).toFixed(1)} MB, the slowest ${slowest.toFixed(0)} ms`);
    if (failures.length === 0) {
        console.log(`fuzz: no file failed. seed ${options.seed}`);

        return 0;
    }
    console.error(`fuzz: ${failures.length} files failed. seed ${options.seed}. The files are in .shots/fuzz/`);

    return 1;
}

if (process.argv.includes('--worker')) {
    await serve();
} else {
    try {
        process.exitCode = await main();
    } catch (error) {
        giveUp(error instanceof Error ? error.message : String(error));
    }
}
