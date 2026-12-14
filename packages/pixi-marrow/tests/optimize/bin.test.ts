import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/*
 * The binary itself, run as a process: what it prints and how it ends. The commands are
 * cli.test.ts. The binary loads the built package, so the cases that need it run only after
 * `pnpm build`.
 */

const BIN = fileURLToPath(new URL('../../bin/pixi-marrow.mjs', import.meta.url));
const PACKAGE = fileURLToPath(new URL('../../package.json', import.meta.url));
const BUILT = existsSync(fileURLToPath(new URL('../../dist/optimize.js', import.meta.url)));

/** Runs the binary with this Node. `before` are arguments of Node itself. */
function run(args: readonly string[], before: readonly string[] = []) {
    const { status, stdout, stderr } = spawnSync(process.execPath, [...before, BIN, ...args], { encoding: 'utf8' });

    return { status, stdout, lines: stderr.split('\n').filter((line) => line !== '') };
}

describe('the pixi-marrow binary', () => {
    it('ends with one line on a Node below 20, before it loads the package', () => {
        // a module that runs first and states the version of an old Node
        const old = `data:text/javascript,Object.defineProperty(process.versions,'node',{value:'18.20.8'})`;
        const { status, stdout, lines } = run(['info', 'hero.skel'], ['--import', old]);

        expect(lines).toEqual(['pixi-marrow: this tool needs Node 20 or newer, and this is Node 18.20.8.']);
        expect(stdout).toBe('');
        expect(status).toBe(1);
    });

    it('keeps to the syntax of old versions of Node, so that they reach the check', () => {
        const source = readFileSync(BIN, 'utf8');

        // top-level await, optional chaining and nullish assignment stop a parser of before Node 14 and 15
        expect(source).not.toMatch(/^await |[^.]\?\.[A-Za-z_([]|\?\?=/m);
        expect(source.indexOf('process.versions.node')).toBeLessThan(source.indexOf("import('../dist/optimize.js')"));
    });

    describe.skipIf(!BUILT)('after a build', () => {
        it('prints the version of its package.json for --version and -v', () => {
            const { version } = JSON.parse(readFileSync(PACKAGE, 'utf8'));

            for (const flag of ['--version', '-v']) {
                expect(run([flag])).toEqual({ status: 0, stdout: `${version}\n`, lines: [] });
            }
        });

        it('prints the usage to standard output for --help, and to standard error without a command', () => {
            const help = run(['--help']);
            const bare = run([]);

            expect(help.status).toBe(0);
            expect(help.stdout).toMatch(/^usage:\n {2}pixi-marrow info <skeleton>\n/);
            expect(help.lines).toEqual([]);
            expect(bare.status).toBe(2);
            expect(bare.stdout).toBe('');
            expect(bare.lines[0]).toBe('usage:');
        });

        it('ends with one line and no stack trace for an error of any kind', () => {
            const cases: [string[], number, RegExp][] = [
                [
                    ['info', 'no-such-file.skel'],
                    1,
                    /^pixi-marrow: ENOENT: no such file or directory, open 'no-such-file\.skel'$/,
                ],
                [['info', PACKAGE], 1, /^\[pixi-marrow:[a-z-]+\] /],
                [['outlines', BIN, '--pages'], 2, /^pixi-marrow outlines: --pages needs a value\. /],
                [['typegen', PACKAGE, '--bogus'], 2, /^pixi-marrow typegen: unknown flag "--bogus"\. /],
            ];

            for (const [args, code, line] of cases) {
                const { status, stdout, lines } = run(args);

                expect(lines, args.join(' ')).toHaveLength(1);
                expect(lines[0]).toMatch(line);
                expect(stdout).toBe('');
                expect(status).toBe(code);
            }
        });
    });
});
