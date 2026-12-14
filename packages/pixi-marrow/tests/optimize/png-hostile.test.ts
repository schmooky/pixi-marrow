import { constants, deflateRawSync, deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { MarrowError } from '../../src/base/errors';
import { decodePng } from '../../src/optimize/png';
import { seeded } from '../geometry/outline-checks';
import { CHANNELS, chunk, encodePng, header, type PngSpec, SIGNATURE } from './png-encoder';

/*
 * PNG files that ask for memory without end, found in an audit, and a fuzz with a fixed seed.
 * A file of 1 MB once unpacked to 1 GB before its size was checked, and a file of 389 KB that
 * states 20000 by 20000 pixels decoded to 1.6 GB. The decoder now takes the memory that the
 * size in the header needs, and the size has a limit.
 *
 * This file has a process of its own, so the most memory the process ever held tells what a
 * decode took.
 */

const MB = 1024 * 1024;

const join = (...parts: Uint8Array[]): Uint8Array => {
    const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));

    parts.reduce((at, part) => {
        out.set(part, at);

        return at + part.length;
    }, 0);

    return out;
};

/** Deflate blocks that unpack to `count` zeros and do not end their stream. A megabyte packs to a kilobyte. */
const zeroBlocks = (count: number): Uint8Array =>
    deflateRawSync(new Uint8Array(count), { finishFlush: constants.Z_SYNC_FLUSH, level: 9 });

/**
 * A zlib stream that unpacks to `count` zeros, built without the zeros: the blocks of one
 * megabyte again and again, then the rest, the last block and the checksum.
 */
function packedZeros(count: number): Uint8Array {
    const unit = zeroBlocks(MB);
    const rest = zeroBlocks(count % MB);
    const whole = Math.floor(count / MB);
    const out = new Uint8Array(2 + whole * unit.length + rest.length + 2 + 4);
    let at = 2;

    out.set([0x78, 0xda]);
    for (let i = 0; i < whole; i++, at += unit.length) out.set(unit, at);
    out.set(rest, at);
    // an empty last block, then Adler-32 of zeros: 1 in the low half, the count modulo 65521 in the high half
    out.set([0x03, 0x00], at + rest.length);
    new DataView(out.buffer).setUint32(at + rest.length + 2, (((count % 65521) << 16) | 1) >>> 0);

    return out;
}

/** A PNG file of this size and color type whose pixel data is `packed`. */
const png = (width: number, height: number, colorType: number, packed: Uint8Array): Uint8Array =>
    join(
        Uint8Array.from(SIGNATURE),
        header({ width, height, colorType, samples: new Uint8Array(0), filters: [0] }),
        chunk('IDAT', packed),
        chunk('IEND', []),
    );

/** The megabytes the most memory of the process grew by while `run` ran, and what it threw. */
async function grownBy(run: () => Promise<unknown>): Promise<{ grew: number; error: unknown }> {
    const before = process.resourceUsage().maxRSS;
    const error = await run().then(
        () => undefined,
        (thrown: unknown) => thrown,
    );

    return { grew: (process.resourceUsage().maxRSS - before) / 1024, error };
}

describe('decodePng and files that ask for memory', () => {
    it('stops unpacking at the bytes its size needs: 1 MB of file that packs 1 GB', async () => {
        const bomb = png(4, 4, 6, packedZeros(1024 * MB));

        expect(bomb.length).toBeLessThan(1.2 * MB);
        const { grew, error } = await grownBy(() => decodePng(bomb, 'bomb.png'));

        expect(error).toBeInstanceOf(MarrowError);
        expect((error as MarrowError).message).toContain(
            'The image "bomb.png" is not a valid PNG file: it holds more than the 68 bytes of pixel data that its size needs.',
        );
        expect(grew).toBeLessThan(200);
    });

    it('refuses a size above the limit before it unpacks: 389 KB that state 20000 by 20000 pixels', async () => {
        const large = png(20000, 20000, 0, packedZeros(20001 * 20000));

        expect(large.length).toBeLessThan(0.5 * MB);
        const { grew, error } = await grownBy(() => decodePng(large, 'large.png'));

        expect(error).toBeInstanceOf(MarrowError);
        expect((error as MarrowError).code).toBe('invalid-data');
        expect((error as MarrowError).message).toContain(
            'The image "large.png" has 20000x20000 pixels, and the PNG decoder reads 67108864 pixels at most.',
        );
        expect((error as MarrowError).fix).toContain('maxPixels');
        expect(grew).toBeLessThan(200);
    });

    it('refuses a size whose pixel count is past every limit', async () => {
        const data = deflateSync(new Uint8Array(8));

        for (const [width, height] of [
            [0xffffffff, 0xffffffff],
            [0xffffffff, 1],
            [8193, 8192],
        ] as const) {
            await expect(decodePng(png(width, height, 6, data))).rejects.toThrow(/pixels at most/);
        }
    });

    it('reads an image of some megabytes whose data comes in many parts', async () => {
        const image = await decodePng(png(2048, 2048, 0, packedZeros(2049 * 2048)));

        expect(image.data).toHaveLength(2048 * 2048 * 4);
        expect(image.data.subarray(0, 8)).toEqual(Uint8Array.of(0, 0, 0, 255, 0, 0, 0, 255));
        expect(image.data.at(-1)).toBe(255);
    });

    it('takes the most pixels as its third argument', async () => {
        const spec: PngSpec = { width: 7, height: 6, colorType: 6, samples: new Uint8Array(7 * 6 * 4), filters: [0] };
        const bytes = encodePng(spec);

        expect((await decodePng(bytes, 'small.png', 42)).data).toHaveLength(7 * 6 * 4);
        for (const most of [41, 0, -1, Number.NaN]) {
            await expect(decodePng(bytes, 'small.png', most)).rejects.toThrow(MarrowError);
        }
    });

    it('says how many bytes are there when the data ends early', async () => {
        const short = png(4, 4, 6, deflateSync(new Uint8Array(67)));

        await expect(decodePng(short)).rejects.toThrow(/it holds 67 bytes of pixel data and needs 68/);
        await expect(decodePng(png(4, 4, 6, deflateSync(new Uint8Array(69))))).rejects.toThrow(
            /it holds more than the 68 bytes/,
        );
    });
});

/*
 * Random files with a fixed seed: sizes that lie, cut and doubled data, odd chunks, odd depths.
 * Each one decodes to as many bytes as its size states, or is refused with a MarrowError.
 */
describe('damaged PNG files, by a fixed seed', () => {
    const random = seeded(20261214);
    const chance = (share: number): boolean => random() < share;
    const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)] as T;
    const some = (most: number): number[] => Array.from({ length: most }, () => Math.floor(random() * 256));

    /** The packed rows of an image. Now and then a filter that PNG lacks, or more or fewer rows than the size states. */
    function packedRows(width: number, height: number, colorType: number): Uint8Array {
        const stride = width * (CHANNELS[colorType] ?? 1) + 1;
        const rows = Uint8Array.from(some(stride * height));

        for (let y = 0; y < height; y++) rows[y * stride] = chance(0.05) ? pick([5, 255]) : pick([0, 1, 2, 3, 4]);

        return deflateSync(chance(0.2) ? Uint8Array.from(some(Math.floor(random() * 3 * rows.length))) : rows);
    }

    /** The header of an image. Now and then another size, depth or interlace method. */
    const specOf = (width: number, height: number, colorType: number): PngSpec => ({
        width: chance(0.1) ? pick([0, 0xffffffff, 65535, width + 1, 0x7fffffff]) : width,
        height: chance(0.1) ? pick([0, 0xffffffff, 65535, height + 1]) : height,
        colorType,
        samples: new Uint8Array(0),
        filters: [0],
        depth: chance(0.05) ? pick([1, 2, 4, 16, 0, 9]) : 8,
        interlace: chance(0.05) ? pick([1, 2]) : 0,
    });

    /** The chunks around the pixel data. Now and then one too many, one too few, or the data in two parts. */
    function chunksOf(spec: PngSpec, packed: Uint8Array): Uint8Array[] {
        const parts = [Uint8Array.from(SIGNATURE), header(spec)];
        const cut = chance(0.2) ? Math.floor(random() * packed.length) : packed.length;

        if (spec.colorType === 3 || chance(0.1)) parts.push(chunk('PLTE', some(pick([0, 1, 3, 6, 7, 30, 768, 771]))));
        if (chance(0.3)) parts.push(chunk('tRNS', some(pick([0, 1, 2, 3, 6, 7, 256, 300]))));
        if (chance(0.1)) parts.push(chunk(pick(['gAMA', 'tEXt', 'ABCD', 'abCd', 'IHDR', 'IDAT']), [1, 2, 3]));
        parts.push(chunk('IDAT', packed.subarray(0, cut)));
        if (cut < packed.length || chance(0.05)) parts.push(chunk('IDAT', packed.subarray(chance(0.9) ? cut : 0)));
        if (!chance(0.03)) parts.push(chunk('IEND', []));
        if (chance(0.05)) parts.push(Uint8Array.of(1, 2, 3));

        return parts;
    }

    /** One file, and the header it was made with. Now and then cut short, or with one byte changed. */
    function fileOf(): { spec: PngSpec; bytes: Uint8Array } {
        const colorType = pick([0, 2, 3, 4, 6, 6, 6, 1, 5, 7]);
        const [width, height] = [pick([1, 2, 3, 7, 16]), pick([1, 2, 5])];
        const spec = specOf(width, height, colorType);
        let bytes = join(...chunksOf(spec, packedRows(width, height, colorType)));

        if (chance(0.05)) bytes = bytes.subarray(0, Math.floor(random() * bytes.length));
        if (chance(0.05)) bytes[Math.floor(random() * bytes.length)] = Math.floor(random() * 256);

        return { spec, bytes };
    }

    it('gives the pixels of the size in the header, or a MarrowError', async () => {
        const tally = { read: 0, refused: 0 };

        for (let round = 0; round < 600; round++) {
            const { spec, bytes } = fileOf();

            try {
                const image = await decodePng(bytes, 'fuzz.png');

                expect(image.data, `round ${round}`).toHaveLength(image.width * image.height * 4);
                expect([image.width, image.height], `round ${round}`).toEqual([spec.width, spec.height]);
                tally.read++;
            } catch (error) {
                expect(error, `round ${round}: ${String(error)}`).toBeInstanceOf(MarrowError);
                tally.refused++;
            }
        }
        // the seed gives both ends
        expect(tally.read).toBeGreaterThan(100);
        expect(tally.refused).toBeGreaterThan(100);
    });
});
