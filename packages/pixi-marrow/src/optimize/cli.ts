import { MarrowError } from '../base/errors';
import { importAtlas } from '../formats/atlas';
import { importSkeleton } from '../formats/import';
import { buildAtlasOutlines, type PagePixels, summarizeOutlines } from '../geometry/outlines';
import { describeSkeleton } from '../model/info';
import type { AtlasOutlines } from '../model/outlines';
import { parseArgs, USAGE } from './args';
import { decodePng } from './png';
import { generateNames, typeNameFor } from './typegen';

/** What the command line tool needs from its host. The `pixi-marrow` binary passes Node's file system. */
export interface CliHost {
    /** Reads a file. Text for `.json`, bytes for everything else. */
    read(path: string): string | Uint8Array;
    /** Writes a text file. */
    write(path: string, text: string): void;
    /** Prints a line to standard output. */
    print(line: string): void;
    /** Prints a line to standard error. */
    printError(line: string): void;
    /**
     * The version of the package the tool belongs to, which `--version` prints. The binary reads
     * it from the `package.json` of pixi-marrow.
     */
    version?: string;
}

/** The flags of a command line, by name. */
type Flags = ReadonlyMap<string, string>;

/**
 * The most pixels of a page image that the tool reads, whatever its atlas states: 16384 by
 * 16384, the largest texture of current GPUs. A page with fewer pixels in the atlas has that
 * number as its limit, so an image that is larger than its atlas says is refused before its
 * pixels are unpacked.
 */
const MOST_PAGE_PIXELS = 2 ** 28;

/** The path of a page image: its name in the atlas is relative to the folder of the atlas. */
function pagePath(atlasPath: string, pageName: string): string {
    return atlasPath.slice(0, Math.max(atlasPath.lastIndexOf('/'), atlasPath.lastIndexOf('\\')) + 1) + pageName;
}

/** Where the outlines of an atlas are written by default: `hero.atlas` gives `hero.outlines.json`. */
function outlinesPath(atlasPath: string): string {
    return `${atlasPath.replace(/\.atlas$/, '')}.outlines.json`;
}

/**
 * What the outlines file states of each page image, in page order: its size in pixels and a
 * hash of its alpha. With them a reader can tell that the art changed since. The outlines follow
 * from the alpha alone, so a page with other colors and the same alpha keeps its hash. The
 * file of a page keeps it too when the page ships in another format, such as WebP.
 */
interface PageStamp {
    width: number;
    height: number;
    /** {@link alphaHash} of the pixels. */
    alphaHash: string;
}

/**
 * A hash of the alpha of every pixel, in row order: FNV-1a of 32 bits, as 8 hex digits. It
 * tells a changed image from the one the outlines were made of. It is no proof against intent.
 */
function alphaHash(rgba: Uint8Array | Uint8ClampedArray): string {
    let hash = 0x811c9dc5;

    for (let i = 3; i < rgba.length; i += 4) hash = Math.imul(hash ^ +(rgba[i] as number), 0x01000193);

    return (hash >>> 0).toString(16).padStart(8, '0');
}

/** One region per line: small enough to ship, and a change shows as one line in a diff. */
function outlinesJson(outlines: AtlasOutlines, pages: readonly PageStamp[]): string {
    const { regions, ...head } = outlines;
    const lines = regions.map((region) => JSON.stringify(region));

    return `${JSON.stringify({ ...head, pages }).slice(0, -1)},"regions":[\n${lines.join(',\n')}\n]}\n`;
}

/** The name of a file without its folders and its extension: `art/hero@2x.webp` gives `hero@2x`. */
function baseName(path: string): string {
    const file = path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);
    const dot = file.lastIndexOf('.');

    return dot <= 0 ? file : file.slice(0, dot);
}

/** The names of the image formats that a page can be named as and that the tool does not read. */
const FORMATS: Readonly<Record<string, string>> = { webp: 'WebP', avif: 'AVIF' };

/** The image format that bytes hold when it is one the tool does not read, or undefined. */
function otherFormat(bytes: Uint8Array): string | undefined {
    const tag = (at: number): string => String.fromCharCode(...bytes.subarray(at, at + 4));

    if (tag(0) === 'RIFF' && tag(8) === 'WEBP') return 'WebP';
    if (tag(4) === 'ftyp') return tag(8).startsWith('avi') ? 'AVIF' : 'HEIF';
    if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'JPEG';

    return undefined;
}

/** The error for a page image in a format the tool does not read. It tells of `--pages`. */
function notPng(name: string, format: string, atlas: string): MarrowError {
    return new MarrowError(
        'invalid-data',
        `The page image "${name}" is ${format}, not PNG. pixi-marrow outlines reads PNG only.`,
        {
            fix: `Pass the folder with the PNG sources of the pages, at the size the atlas states: pixi-marrow outlines ${atlas} --pages <dir>. The tool reads "${name}" from <dir>/${baseName(name)}.png.`,
        },
    );
}

/**
 * The pixels of one page: from the PNG next to the atlas, or from the PNG of the same base name
 * in `--pages`. `most` is the most pixels the image may have, or undefined for the limit of the decoder.
 */
async function readPage(
    host: CliHost,
    atlasPath: string,
    name: string,
    pages: string | undefined,
    most: number | undefined,
): Promise<PagePixels> {
    const path =
        pages === undefined ? pagePath(atlasPath, name) : `${pages.replace(/[/\\]+$/, '')}/${baseName(name)}.png`;
    const extension = /\.(webp|avif|jpe?g)$/i.exec(name)?.[1];

    // a page that is named as another format is not read at all without --pages
    if (pages === undefined && extension !== undefined)
        throw notPng(name, FORMATS[extension.toLowerCase()] ?? 'JPEG', atlasPath);
    let bytes: string | Uint8Array;

    try {
        bytes = host.read(path);
    } catch (error) {
        if (pages === undefined) throw error;
        throw new MarrowError(
            'invalid-data',
            `The PNG source of the page "${name}" was not read from ${path}: ${error instanceof Error ? error.message : String(error)}`,
            { fix: `Put the PNG that the page "${name}" was made from into ${pages}, as ${baseName(name)}.png.` },
        );
    }
    if (typeof bytes === 'string') {
        throw new MarrowError('invalid-data', `The page image "${name}" was read as text.`, {
            fix: 'Name a PNG file as the page image in the atlas.',
        });
    }
    const format = otherFormat(bytes);

    if (format !== undefined) throw notPng(name, format, atlasPath);

    return decodePng(bytes, name, most);
}

/** The text of an atlas file. A file with a NUL byte is no text: a skeleton file in place of the atlas, most often. */
function atlasText(file: string, content: string | Uint8Array): string {
    const text = typeof content === 'string' ? content : new TextDecoder().decode(content);

    if (text.includes('\0')) {
        throw new MarrowError('invalid-data', `${file} is not an atlas file: it holds bytes that no text has.`, {
            fix: 'Pass the .atlas file that was exported with the skeleton.',
        });
    }

    return text;
}

async function runOutlines(flags: Flags, file: string, host: CliHost): Promise<number> {
    const atlas = importAtlas(atlasText(file, host.read(file)));
    const pages: PagePixels[] = [];
    const folder = flags.get('--pages');

    for (const page of atlas.pages) {
        const stated = page.width * page.height;

        // an atlas without a size for the page leaves the limit of the decoder
        const most = stated > 0 ? Math.min(stated, MOST_PAGE_PIXELS) : undefined;

        pages.push(await readPage(host, file, page.name, folder, most));
    }
    const outlines = buildAtlasOutlines(atlas, pages);
    const out = flags.get('--out') ?? outlinesPath(file);
    const stamps = pages.map(({ width, height, data }) => ({ width, height, alphaHash: alphaHash(data) }));

    host.write(out, outlinesJson(outlines, stamps));
    host.print(JSON.stringify({ file: out, ...summarizeOutlines(atlas, outlines) }, null, 2));

    return 0;
}

async function runSkeleton(command: 'info' | 'typegen', flags: Flags, file: string, host: CliHost): Promise<number> {
    const info = describeSkeleton(await importSkeleton(host.read(file)));

    if (command === 'info') {
        host.print(JSON.stringify(info, null, 2));

        return 0;
    }
    const source = generateNames(info, { typeName: flags.get('--name') ?? typeNameFor(file), source: file });
    const out = flags.get('--out');

    if (out === undefined) host.print(source);
    else host.write(out, source);

    return 0;
}

/** Prints the catalogue of the performance rules. Its code loads on demand, as for `diagnose`. */
async function runRules(flags: Flags, host: CliHost): Promise<number> {
    const { RULES } = await import('../diagnose/rules-data');

    if (flags.has('--json')) host.print(JSON.stringify(RULES, null, 2));
    else {
        for (const { id, severity, title, fix, docs } of RULES) {
            host.print(`${id}  ${severity.padEnd(4)}  ${title}\n    Fix: ${fix}\n    ${docs}`);
        }
    }

    return 0;
}

/** What is wrong with a node of a tree dump, with its place, or undefined. `at` is its place, such as `root/children/2`. */
function nodeFlaw(node: unknown, at: string): string | undefined {
    if (typeof node !== 'object' || node === null || Array.isArray(node)) return `${at} is no display object`;
    const { children, marrow } = node as { children?: unknown; marrow?: unknown };

    if (!Array.isArray(children)) return `${at} has no list of children`;
    if (marrow !== undefined && (typeof marrow !== 'object' || marrow === null)) return `${at}/marrow is no skeleton`;
    for (let i = 0; i < children.length; i++) {
        const flaw = nodeFlaw(children[i], `${at}/children/${i}`);

        if (flaw !== undefined) return flaw;
    }

    return undefined;
}

/** Runs the static rules on a tree dump that a game wrote, and prints the hits. */
async function runDiagnose(flags: Flags, file: string, host: CliHost): Promise<number> {
    const bytes = host.read(file);
    const text = typeof bytes === 'string' ? bytes : new TextDecoder().decode(bytes);
    const fix = 'Write the file in the running game: JSON.stringify(__PIXI_MARROW__.tree()).';
    const refuse = (why: string): MarrowError => new MarrowError('invalid-data', `${file} ${why}.`, { fix });
    let dump: unknown;

    try {
        dump = JSON.parse(text);
    } catch {
        throw refuse('is not JSON');
    }
    const { diagnoseTree, isTreeDump } = await import('../diagnose/static');

    if (!isTreeDump(dump)) throw refuse('is no tree dump of pixi-marrow');
    const flaw = nodeFlaw(dump.root, 'root');

    if (flaw !== undefined) throw refuse(`is no tree dump of pixi-marrow: ${flaw}`);
    const { formatHit } = await import('../diagnose/hits');
    let result: ReturnType<typeof diagnoseTree>;

    try {
        result = diagnoseTree(dump);
    } catch (error) {
        // a file that someone changed by hand can lack any field that the rules read
        throw refuse(
            `is no tree dump of pixi-marrow: a skeleton or a display object in it lacks a field (${error instanceof Error ? error.message : String(error)})`,
        );
    }

    if (flags.has('--json')) host.print(JSON.stringify(result, null, 2));
    else {
        host.print(`${result.skeletons} skeletons, ${result.scene.drawn} drawn, ${result.hits.length} causes of cost`);
        for (const hit of result.hits) host.print(formatHit(hit));
    }

    return 0;
}

async function run(args: readonly string[], host: CliHost): Promise<number> {
    const request = parseArgs(args);

    if (request.kind === 'run') {
        const { command, file, flags } = request;

        if (command === 'rules') return runRules(flags, host);
        if (command === 'diagnose') return runDiagnose(flags, file, host);
        if (command === 'outlines') return runOutlines(flags, file, host);

        return runSkeleton(command, flags, file, host);
    }
    if (request.kind === 'mistake' || request.kind === 'usage') {
        host.printError(request.kind === 'mistake' ? request.line : USAGE);

        return 2;
    }
    if (request.kind === 'version' && host.version === undefined) {
        throw new MarrowError('invalid-option', 'The host of the command line tool states no version.', {
            fix: 'Give the host its version, as bin/pixi-marrow.mjs does from the package.json of pixi-marrow.',
        });
    }
    host.print(request.kind === 'version' ? (host.version ?? '') : USAGE);

    return 0;
}

/**
 * Runs the `pixi-marrow` command line tool. Returns the exit code: 0 on success, 1 when a
 * skeleton, an atlas, a page image or a tree dump cannot be read, 2 when the arguments are wrong.
 * `diagnose` returns 0 also when it finds causes of cost.
 *
 * `--help` and `--version` print to standard output and return 0. A flag that the command does
 * not have, a flag without its value and an argument too many print one line to standard error
 * and return 2. No command, or a command without its file, prints the usage there and returns 2.
 * An error of the host, such as a file that is missing, is thrown on to the caller.
 *
 * @example
 * const code = await runCli(['typegen', 'hero.skel', '--out', 'hero.names.ts'], host);
 * await runCli(['outlines', 'art/hero.atlas'], host); // writes art/hero.outlines.json
 * await runCli(['outlines', 'dist/hero.webp.atlas', '--pages', 'raw'], host); // reads raw/hero.png
 * await runCli(['diagnose', 'tree.json'], host); // prints one line per cause of cost
 */
export async function runCli(args: readonly string[], host: CliHost): Promise<number> {
    try {
        return await run(args, host);
    } catch (error) {
        if (!(error instanceof MarrowError)) throw error;
        host.printError(error.message);

        return 1;
    }
}
