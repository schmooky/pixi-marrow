/*
 * The arguments of the `pixi-marrow` command line tool. A build script runs the tool, so a
 * mistake in the arguments must stop the build: a flag the command does not have, a flag
 * without its value and an argument too many are each refused with one line. Nothing is ignored.
 */

/** The text that `--help` prints, and that a command line without a command or without its file gets. */
export const USAGE: string = [
    'usage:',
    '  pixi-marrow info <skeleton>',
    '      Print the names, counts and features of a skeleton as JSON.',
    '  pixi-marrow typegen <skeleton> [--out <file>] [--name <TypeName>]',
    '      Write a TypeScript type that lists every name of a skeleton.',
    '  pixi-marrow outlines <atlas> [--out <file>] [--pages <dir>]',
    '      Write the tight outlines and opaque rectangles of an atlas as JSON, and print what they save.',
    '      Without --out the file lands next to the atlas, as <name>.outlines.json.',
    '      The tool reads PNG only. For an atlas with WebP or AVIF pages, --pages names the folder',
    '      with the PNG sources of the pages: hero.webp is read from <dir>/hero.png.',
    '  pixi-marrow rules [--json]',
    '      Print the performance rules: the id, the level, the cause, the fix and the docs address of each.',
    '  pixi-marrow diagnose <tree.json> [--json]',
    '      Print the causes of cost in a scene tree, each with its rule id, the path of the skeleton and the fix.',
    '      <tree.json> holds what serializeTree of pixi-marrow/diagnose wrote in the running game:',
    '      JSON.stringify(__PIXI_MARROW__.tree()). The tool runs the rules that one look at a tree finds.',
    '  pixi-marrow --help',
    '      Print this text. -h does the same.',
    '  pixi-marrow --version',
    '      Print the version of pixi-marrow. -v does the same.',
    '',
    '<skeleton> is a .json or .skel file exported from Spine 4.1, 4.2 or 4.3.',
    '<atlas> is a .atlas file. Its page images are PNG files in the same folder, or in --pages <dir>.',
    'The exit code is 0 for success, 1 for a file that cannot be read and 2 for wrong arguments.',
].join('\n');

/** A command of the tool. */
type Command = 'info' | 'typegen' | 'outlines' | 'rules' | 'diagnose';

/** Per command: whether it takes a file, and its flags. True for a flag that takes a value. */
const COMMANDS: ReadonlyMap<string, { file: boolean; flags: ReadonlyMap<string, boolean> }> = new Map([
    ['info', { file: true, flags: new Map() }],
    [
        'typegen',
        {
            file: true,
            flags: new Map([
                ['--out', true],
                ['--name', true],
            ]),
        },
    ],
    [
        'outlines',
        {
            file: true,
            flags: new Map([
                ['--out', true],
                ['--pages', true],
            ]),
        },
    ],
    ['rules', { file: false, flags: new Map([['--json', false]]) }],
    ['diagnose', { file: true, flags: new Map([['--json', false]]) }],
]);

/**
 * What a command line asks for.
 *
 * - `run`: a command with its file and its flags. The file is empty for a command without one.
 *   A flag that takes no value has the value `on`.
 * - `help` and `version`: print the usage or the version, with exit code 0.
 * - `usage`: no command, a command the tool does not have, or no file. The usage, with exit code 2.
 * - `mistake`: a wrong flag or argument. One line, with exit code 2.
 */
export type Request =
    | { kind: 'run'; command: Command; file: string; flags: ReadonlyMap<string, string> }
    | { kind: 'help' | 'version' | 'usage' }
    | { kind: 'mistake'; line: string };

const isCommand = (name: string): name is Command => COMMANDS.has(name);

/** The text of a mistake: one line, whatever the argument holds. */
const mistake = (command: string, what: string): Request => ({
    kind: 'mistake',
    line: `pixi-marrow ${command}: ${what}. Run pixi-marrow --help for the usage.`,
});

/**
 * Sorts the arguments after the command into flags and files. `known` are the flags of the
 * command. Returns the text of the first mistake in place of them.
 */
function sortArgs(
    rest: readonly string[],
    known: ReadonlyMap<string, boolean>,
): { flags: Map<string, string>; files: string[] } | string {
    const flags = new Map<string, string>();
    const files: string[] = [];

    for (let i = 0; i < rest.length; i++) {
        const token = rest[i] ?? '';
        const takesValue = known.get(token);

        if (takesValue === undefined) {
            if (token.startsWith('-')) return `unknown flag ${JSON.stringify(token)}`;
            files.push(token);
            continue;
        }
        if (flags.has(token)) return `${token} is given twice`;
        const value = takesValue ? rest[++i] : 'on';

        // the next flag is no value: `--out --name Foo` would write a file with the name --name
        if (value === undefined || value === '' || value.startsWith('--')) return `${token} needs a value`;
        flags.set(token, value);
    }

    return { flags, files };
}

/**
 * Reads the arguments of the tool, without the path of Node and of the script.
 *
 * @example
 * const request = parseArgs(['typegen', 'hero.skel', '--out', 'hero.names.ts']);
 * if (request.kind === 'run') console.log(request.command, request.file, request.flags.get('--out'));
 */
export function parseArgs(args: readonly string[]): Request {
    const [name = '', ...rest] = args;
    const command = COMMANDS.get(name);

    if (name === 'help' || args.includes('--help') || args.includes('-h')) return { kind: 'help' };
    if (args.includes('--version') || args.includes('-v')) return { kind: 'version' };
    if (command === undefined || !isCommand(name)) return { kind: 'usage' };
    const sorted = sortArgs(rest, command.flags);

    if (typeof sorted === 'string') return mistake(name, sorted);
    const { flags, files } = sorted;
    const extra = files[command.file ? 1 : 0];

    if (extra !== undefined) return mistake(name, `unexpected argument ${JSON.stringify(extra)}`);
    if (command.file && files.length === 0) return { kind: 'usage' };

    return { kind: 'run', command: name, file: files[0] ?? '', flags };
}
