import { stripTypeScriptTypes } from 'node:module';
import { describe, expect, it } from 'vitest';
import { type CliHost, runCli } from '../../src/optimize/cli';
import { listFixtures, readFixture } from '../parity/fixtures';

/** A host that serves one fixture under any path and records what the tool prints and writes. */
function fakeHost(id: string): CliHost & { out: string[]; errors: string[]; files: Map<string, string> } {
    const fixture = listFixtures().find((candidate) => candidate.id === id);

    if (!fixture) throw new Error(`no fixture ${id}`);
    const out: string[] = [];
    const errors: string[] = [];
    const files = new Map<string, string>();

    return {
        out,
        errors,
        files,
        read: () => readFixture(fixture).skeleton,
        write: (path, text) => files.set(path, text),
        print: (line) => out.push(line),
        printError: (line) => errors.push(line),
    };
}

describe('runCli', () => {
    it('prints a description of a skeleton as JSON', async () => {
        const host = fakeHost('4.2/spineboy-pro.skel');

        expect(await runCli(['info', 'spineboy-pro.skel'], host)).toBe(0);
        const info = JSON.parse(host.out.join('\n'));

        expect(info.version).toBe('4.2');
        expect(info.counts.bones).toBe(67);
        expect(info.animations.map((animation: { name: string }) => animation.name)).toContain('run');
    });

    it('prints generated names, with a type name taken from the file name', async () => {
        const host = fakeHost('4.3/spineboy-pro.json');

        expect(await runCli(['typegen', 'art/spineboy-pro.json'], host)).toBe(0);
        expect(host.out.join('\n')).toContain('export type SpineboyProNames = {');
        expect(host.out.join('\n')).toContain('"run"');
    });

    it('writes generated names to a file with the given type name', async () => {
        const host = fakeHost('4.1/spineboy-pro.skel');

        expect(await runCli(['typegen', 'hero.skel', '--name', 'Hero', '--out', 'hero.names.ts'], host)).toBe(0);
        expect(host.out).toEqual([]);
        expect(host.files.get('hero.names.ts')).toContain('export type Hero = {');
    });

    it('prints the usage to standard error and returns 2 without a command or without its file', async () => {
        for (const args of [[], ['info'], ['bake', 'hero.skel'], ['typegen'], ['']]) {
            const host = fakeHost('4.2/spineboy-pro.skel');

            expect(await runCli(args, host)).toBe(2);
            expect(host.errors.join('\n')).toContain('usage:');
            expect(host.out).toEqual([]);
        }
    });

    it('prints the usage to standard output and returns 0 for --help, -h and help', async () => {
        for (const args of [['--help'], ['-h'], ['help'], ['typegen', 'hero.skel', '--help'], ['info', '-h']]) {
            const host = fakeHost('4.2/spineboy-pro.skel');

            expect(await runCli(args, host), args.join(' ')).toBe(0);
            expect(host.out.join('\n')).toContain('usage:');
            expect(host.out.join('\n')).toContain('pixi-marrow --version');
            expect(host.errors).toEqual([]);
            expect(host.files.size).toBe(0);
        }
    });

    it('prints the version that its host states for --version and -v', async () => {
        for (const args of [['--version'], ['-v']]) {
            const host = { ...fakeHost('4.2/spineboy-pro.skel'), version: '1.2.3' };

            expect(await runCli(args, host)).toBe(0);
            expect(host.out).toEqual(['1.2.3']);
            expect(host.errors).toEqual([]);
        }
        const bare = fakeHost('4.2/spineboy-pro.skel');

        expect(await runCli(['--version'], bare)).toBe(1);
        expect(bare.errors).toHaveLength(1);
        expect(bare.errors[0]).toContain('states no version');
    });

    it('refuses a flag that the command does not have, with one line and 2', async () => {
        const wrong: [string[], string][] = [
            [['info', 'hero.skel', '--bogus'], 'pixi-marrow info: unknown flag "--bogus".'],
            [['typegen', 'hero.skel', '--output', 'x.ts'], 'pixi-marrow typegen: unknown flag "--output".'],
            [['typegen', 'hero.skel', '--out=x.ts'], 'unknown flag "--out=x.ts"'],
            [['typegen', 'hero.skel', '--pages', 'raw'], 'unknown flag "--pages"'],
            [['info', 'hero.skel', '--json'], 'unknown flag "--json"'],
            [['rules', '-j'], 'pixi-marrow rules: unknown flag "-j".'],
            [['info', 'hero.skel', '--a\nb'], 'unknown flag "--a\\nb"'],
        ];

        for (const [args, message] of wrong) {
            const host = fakeHost('4.2/spineboy-pro.skel');

            expect(await runCli(args, host), args.join(' ')).toBe(2);
            expect(host.errors).toHaveLength(1);
            expect(host.errors[0]).toContain(message);
            expect(host.errors[0]).toContain('Run pixi-marrow --help for the usage.');
            expect(host.errors[0]).not.toContain('\n');
            expect(host.out).toEqual([]);
            expect(host.files.size).toBe(0);
        }
    });

    it('refuses a flag without its value, and writes no file with the name of the next flag', async () => {
        const wrong: [string[], string][] = [
            [['typegen', 'hero.skel', '--out'], '--out needs a value'],
            [['typegen', '--out'], '--out needs a value'],
            [['typegen', 'hero.skel', '--out', '--name', 'Foo'], '--out needs a value'],
            [['typegen', 'hero.skel', '--name', '--out', 'x.ts'], '--name needs a value'],
            [['typegen', 'hero.skel', '--out', ''], '--out needs a value'],
            [['typegen', 'hero.skel', '--out', 'a.ts', '--out', 'b.ts'], '--out is given twice'],
            [['typegen', 'hero.skel', 'out.ts'], 'unexpected argument "out.ts"'],
            [['rules', 'all'], 'unexpected argument "all"'],
        ];

        for (const [args, message] of wrong) {
            const host = fakeHost('4.2/spineboy-pro.skel');

            expect(await runCli(args, host), args.join(' ')).toBe(2);
            expect(host.errors).toHaveLength(1);
            expect(host.errors[0]).toContain(`pixi-marrow ${args[0]}: ${message}.`);
            expect(host.out).toEqual([]);
            expect(host.files.size).toBe(0);
        }
    });

    it('takes the flags before the file too', async () => {
        const host = fakeHost('4.1/spineboy-pro.skel');

        expect(await runCli(['typegen', '--name', 'Hero', '--out', 'hero.names.ts', 'hero.skel'], host)).toBe(0);
        expect(host.files.get('hero.names.ts')).toContain('export type Hero = {');
    });

    it('writes a file that only declares a type for a skeleton whose editor version ends a comment', async () => {
        const host = fakeHost('4.2/spineboy-pro.skel');

        host.read = () =>
            JSON.stringify({
                skeleton: { spine: '4.2.22 */ globalThis.PWNED = 1; /*' },
                bones: [{ name: 'root' }, { name: '"; globalThis.PWNED = 1; "', parent: 'root' }],
            });
        expect(await runCli(['typegen', 'coin.json', '--out', 'coin.names.ts'], host)).toBe(0);
        const lines = (host.files.get('coin.names.ts') ?? '').split('\n');

        expect(lines[2]).toBe('/** Every name in the skeleton (Spine 4.2.22 *\\/ globalThis.PWNED = 1; /*). */');
        expect(lines[6]).toBe('    bones: "root" | "\\"; globalThis.PWNED = 1; \\"";');
        new Function(stripTypeScriptTypes(lines.join('\n')))();
        expect('PWNED' in globalThis).toBe(false);
    });

    it('prints the error and returns 1 for a file that is not a skeleton', async () => {
        const host = fakeHost('4.2/spineboy-pro.skel');

        host.read = () => '{"not":"a skeleton"}';
        expect(await runCli(['info', 'broken.json'], host)).toBe(1);
        expect(host.errors.join('\n')).toContain('[pixi-marrow:invalid-data]');
    });

    it('lets errors that are not about the skeleton through', async () => {
        const host = fakeHost('4.2/spineboy-pro.skel');

        host.read = () => {
            throw new Error('disk on fire');
        };
        await expect(runCli(['info', 'hero.skel'], host)).rejects.toThrow('disk on fire');
    });
});
