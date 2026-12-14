import { MarrowError } from '../../src/base/errors';
import { importSkeleton, type SkeletonModel } from '../../src/core';

/*
 * Small skeleton files for the tests of what a reader must refuse: a writer of binary values, the
 * parts every binary file starts with, and a JSON file with one bone and one slot.
 */

export type Version = '4.1' | '4.2' | '4.3';
export const VERSIONS: readonly Version[] = ['4.1', '4.2', '4.3'];
const EDITOR: Record<Version, string> = { '4.1': '4.1.24', '4.2': '4.2.43', '4.3': '4.3.75-beta' };

/** Writes the primitive values of a binary skeleton. */
export class Bytes {
    private readonly out: number[] = [];

    u8(...values: number[]): this {
        for (const value of values) this.out.push(value & 0xff);

        return this;
    }

    /** Variable-length integers, written unsigned. A negative number takes 5 bytes. */
    int(...values: number[]): this {
        for (const signed of values) {
            let value = signed >>> 0;

            while (value > 0x7f) {
                this.out.push((value & 0x7f) | 0x80);
                value >>>= 7;
            }
            this.out.push(value);
        }

        return this;
    }

    i32(...values: number[]): this {
        for (const value of values) this.u8(value >>> 24, value >>> 16, value >>> 8, value);

        return this;
    }

    i16(...values: number[]): this {
        for (const value of values) this.u8(value >>> 8, value);

        return this;
    }

    f(...values: number[]): this {
        const view = new DataView(new ArrayBuffer(4));

        for (const value of values) {
            view.setFloat32(0, value);
            this.u8(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3));
        }

        return this;
    }

    str(text: string): this {
        this.int(text.length + 1);
        for (let i = 0; i < text.length; i++) this.out.push(text.charCodeAt(i));

        return this;
    }

    zeros(count: number): this {
        for (let i = 0; i < count; i++) this.out.push(0);

        return this;
    }

    bytes(): Uint8Array {
        return Uint8Array.from(this.out);
    }
}

/** A binary file up to its bones: the header without editor data, then the string table. */
export function head(version: Version, strings: readonly string[] = []): Bytes {
    const w = new Bytes().i32(0x11223344, 0x55667788).str(EDITOR[version]).f(0, 0, 10, 10);

    if (version !== '4.1') w.f(100);
    w.u8(0).int(strings.length);
    for (const text of strings) w.str(text);

    return w;
}

/** One root bone, in the layout of the version. */
export function rootBone(w: Bytes, version: Version): Bytes {
    w.int(1).str('root');

    // 4.3 stores the length after the inherit mode
    return version === '4.3' ? w.f(0, 0, 0, 1, 1, 0, 0).u8(0).f(0).u8(0) : w.f(0, 0, 0, 1, 1, 0, 0, 0).u8(0, 0);
}

/**
 * A binary file up to its skins: the root bone, one slot named `s` and no constraints.
 * 4.1 has three lists of constraints, 4.2 has four and 4.3 has one.
 */
export function upToSkins(version: Version, strings: readonly string[] = []): Bytes {
    const w = rootBone(head(version, strings), version).int(1).str('s').int(0).i32(-1, -1).int(0, 0);

    return w.zeros(version === '4.1' ? 3 : version === '4.2' ? 4 : 1);
}

/**
 * A binary file up to the slot timelines of its one animation `a`. It has no skins and no events.
 * The number in front of the timelines is their count, which no reader uses.
 */
export function upToTimelines(version: Version, strings: readonly string[] = []): Bytes {
    return upToSkins(version, strings).zeros(3).int(1).str('a').int(1);
}

/** The sections of an animation that come before its attachment timelines: 4.1 has 5, 4.2 has 6 and 4.3 has 7. */
export const sectionsBeforeAttachments = (version: Version): number =>
    version === '4.1' ? 5 : version === '4.2' ? 6 : 7;

/** A JSON object of a test file. */
export type Json = Record<string, unknown>;

/** A JSON skeleton with the bone `root` and the slot `s`, plus what a test adds. */
export function json(version: Version, extra: Json = {}): Json {
    return {
        skeleton: { spine: EDITOR[version] },
        bones: [{ name: 'root' }],
        slots: [{ name: 's', bone: 'root' }],
        ...extra,
    };
}

/** A JSON skeleton whose default skin holds `attachments` in the slot `s`. */
export function jsonWithSkin(version: Version, attachments: Json, extra: Json = {}): Json {
    return json(version, { skins: [{ name: 'default', attachments: { s: attachments } }], ...extra });
}

/** The error an import ends with. Fails the test when the import works or throws another kind of error. */
export async function failure(source: string | Uint8Array | object): Promise<MarrowError> {
    const error = await importSkeleton(source).then(
        () => undefined,
        (reason: unknown) => reason,
    );

    if (!(error instanceof MarrowError)) throw new Error(`expected a MarrowError, got ${String(error)}`);

    return error;
}

/** The bytes of every buffer a model holds, each counted once. */
export function modelBytes(model: SkeletonModel): number {
    const seen = new Set<unknown>();
    const buffers = new Set<ArrayBufferLike>();
    const stack: unknown[] = [model];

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
