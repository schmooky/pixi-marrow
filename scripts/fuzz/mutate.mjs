/**
 * The mutations of the fuzz run. Each takes a file of a fixture and a seeded generator, and
 * returns a damaged copy. The same seed gives the same copy, so a failure can be run again.
 */

/** A generator of numbers from 0 to 1 that depends only on its seed. */
export function mulberry32(seed) {
    let state = seed >>> 0;

    return () => {
        state = (state + 0x6d2b79f5) >>> 0;
        let t = state;

        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);

        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/** The seed of one case: the seed of the run mixed with the number of the case. */
export function caseSeed(seed, index) {
    return (Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) + Math.imul(index + 1, 0xc2b2ae35)) >>> 0;
}

const int = (random, limit) => Math.floor(random() * limit);
const pick = (random, list) => list[int(random, list.length)];
/**
 * A place in a file of `length` bytes. One place in three is in the first 512 bytes: the header
 * and the setup data are short, and every reader passes them.
 */
const place = (random, length) => int(random, random() < 0.33 ? Math.min(length, 512) : length);

/** Bytes that end a list, start a long integer or change a sign. */
const BYTES = [0, 1, 2, 0x7f, 0x80, 0xfe, 0xff];
/** Windows of 4 bytes: the largest and smallest integers, and floats that are no number or have no end. */
const WINDOWS = [
    [0x7f, 0xff, 0xff, 0xff],
    [0x80, 0, 0, 0],
    [0xff, 0xff, 0xff, 0xff],
    [0x7f, 0xc0, 0, 0],
    [0x7f, 0x80, 0, 0],
    [0xff, 0x80, 0, 0],
    [0x7e, 0x96, 0x76, 0x99],
    [0, 0, 0, 0],
];
/** Integers of variable length: 2 to the power 31 minus 1, minus 1, 100 million and 40,000. */
const VARINTS = [
    [0xff, 0xff, 0xff, 0xff, 0x07],
    [0xff, 0xff, 0xff, 0xff, 0x0f],
    [0x80, 0xc2, 0xd7, 0x2f],
    [0xc0, 0xb8, 0x02],
];

/** A copy of `bytes` with `remove` bytes at `at` replaced by `insert`. */
function splice(bytes, at, remove, insert) {
    const rest = bytes.subarray(Math.min(bytes.length, at + remove));
    const out = new Uint8Array(at + insert.length + rest.length);

    out.set(bytes.subarray(0, at));
    out.set(insert, at);
    out.set(rest, at + insert.length);

    return out;
}

const BINARY_MUTATIONS = [
    // flips one bit
    (bytes, random) => {
        bytes[place(random, bytes.length)] ^= 1 << int(random, 8);

        return bytes;
    },
    // sets one byte
    (bytes, random) => {
        bytes[place(random, bytes.length)] = random() < 0.5 ? pick(random, BYTES) : int(random, 256);

        return bytes;
    },
    // writes a window of 4 bytes
    (bytes, random) => {
        if (bytes.length >= 4) bytes.set(pick(random, WINDOWS), place(random, bytes.length - 3));

        return bytes;
    },
    // puts a long integer in the place of one byte
    (bytes, random) => splice(bytes, place(random, bytes.length), 1, pick(random, VARINTS)),
    // cuts the file short
    (bytes, random) => bytes.slice(0, place(random, bytes.length)),
    // removes a run of bytes
    (bytes, random) => splice(bytes, place(random, bytes.length), 1 + int(random, 16), []),
    // repeats a run of bytes
    (bytes, random) => {
        const at = place(random, bytes.length);

        return splice(bytes, at, 0, bytes.slice(at, at + 1 + int(random, 64)));
    },
    // copies a run of bytes over another place
    (bytes, random) => {
        const from = place(random, bytes.length);

        bytes.copyWithin(place(random, bytes.length), from, from + 1 + int(random, 32));

        return bytes;
    },
];

/** Damages a binary skeleton in one to three places. */
export function mutateBinary(source, random) {
    let bytes = Uint8Array.from(source);

    for (let i = 1 + int(random, 3); i > 0 && bytes.length > 0; i--)
        bytes = pick(random, BINARY_MUTATIONS)(bytes, random);

    return bytes;
}

/** Stands for a number without an end. JSON text can hold it as 1e999, and a parser reads infinity. */
const INFINITE = '@fuzz-infinite@';
const NUMBERS = [0, -1, 1, 0.5, -0.5, 2, 255, 256, 32767, 32768, 40000, 65535, 65536, 1e9, 2 ** 31, 2 ** 32 + 3];
const LARGE = [1e15, -1e15, 1e300, -1e300, 1e-320, -1e-320, INFINITE, `-${INFINITE}`];
const STRINGS = ['', 'x', 'stepped', 'ffffffff', '#00000000', 'normal', '4.2.43', '4.3.01', '3.8.99', '__proto__'];

function mutateNumber(value, random) {
    const roll = random();

    if (roll < 0.4) return pick(random, NUMBERS);
    if (roll < 0.6) return pick(random, LARGE);
    if (roll < 0.7) return -value;
    if (roll < 0.8) return value + (random() < 0.5 ? 1 : -1);
    if (roll < 0.9) return String(value);

    return pick(random, [null, true, [], {}]);
}

function mutateList(list, random) {
    const roll = random();

    if (roll < 0.15) return [];
    if (roll < 0.3) return list.slice(0, int(random, list.length + 1));
    if (roll < 0.45) return [...list, ...new Array(1 + int(random, 200)).fill(pick(random, list))];
    // an object with a length, which code that only reads `length` takes for a list
    if (roll < 0.6) return { length: pick(random, [1, 2, 1000, 3_000_000, 1e9, 1e15]) };
    if (roll < 0.7) return { 0: list[0], length: pick(random, [2, 1000, 3_000_000, 1e15]) };
    if (roll < 0.8) return [...list].reverse();
    if (roll < 0.9) return list.filter(() => random() < 0.5);

    return pick(random, [null, 0, 7, 'list', {}, [list]]);
}

function mutateMap(map, random) {
    const keys = Object.keys(map);
    const key = pick(random, keys);
    const roll = random();
    const copy = { ...map };

    if (roll < 0.3 && key !== undefined) delete copy[key];
    else if (roll < 0.45) copy.length = pick(random, [0, 2, 1e9]);
    else if (roll < 0.6 && key !== undefined) copy[pick(random, STRINGS)] = map[key];
    else if (roll < 0.75 && key !== undefined) copy[key] = map[pick(random, keys)];
    else return pick(random, [null, [], [map], 3, 'map']);

    return copy;
}

function mutateValue(value, random) {
    if (typeof value === 'number') return mutateNumber(value, random);
    if (typeof value === 'string')
        return random() < 0.7 ? pick(random, STRINGS) : pick(random, [0, null, [], value + value]);
    if (typeof value === 'boolean') return pick(random, [!value, null, 0, 'true']);
    if (Array.isArray(value)) return mutateList(value, random);
    if (value !== null && typeof value === 'object') return mutateMap(value, random);

    return pick(random, [0, '', [], {}]);
}

/** Walks down from the root by random steps and changes the value where the walk ends. */
function mutateTree(root, random) {
    let holder = { root };
    let key = 'root';

    for (let depth = 0; depth < 12; depth++) {
        const value = holder[key];

        if (value === null || typeof value !== 'object') break;
        const keys = Object.keys(value);

        // stops at a list or a map now and then, to change it as a whole
        if (keys.length === 0 || random() < 0.12) break;
        holder = value;
        key = pick(random, keys);
    }
    holder[key] = mutateValue(holder[key], random);
}

/** Damages text byte by byte: the damage of a broken download, which a parser refuses in most cases. */
function mutateText(text, random) {
    const at = int(random, text.length);
    const roll = random();

    if (roll < 0.3) return text.slice(0, at);
    if (roll < 0.6)
        return (
            text.slice(0, at) + pick(random, ['"', '{', '[', ']', '}', ',', ':', '-', '1e999', '\\']) + text.slice(at)
        );

    return text.slice(0, at) + text.slice(at + 1 + int(random, 8));
}

/**
 * Damages a JSON skeleton. Most cases change values of the parsed file, so the text stays JSON and
 * the damage reaches the reader. The other cases damage the text.
 */
export function mutateJson(text, random) {
    if (random() < 0.08) return mutateText(text, random);
    const root = JSON.parse(text);

    for (let i = 1 + int(random, 3); i > 0; i--) mutateTree(root, random);

    return JSON.stringify(root).replaceAll(`"${INFINITE}"`, '1e999').replaceAll(`"-${INFINITE}"`, '-1e999');
}

/** Damages one line of an atlas: a number, a key, or the line as a whole. */
function mutateLine(line, random) {
    const roll = random();

    if (roll < 0.4)
        return line.replace(/-?\d+/, () => String(pick(random, [-1, 0, 2 ** 31, 2 ** 32 + 1, 1e300, 'x', ''])));
    if (roll < 0.6) return line.replace(':', pick(random, ['', '::', ' ', ',']));
    if (roll < 0.8) return line.slice(0, int(random, line.length + 1));

    return `${line}${pick(random, [',1', ',', ':', ' 1e999', '\t'])}`;
}

/** Damages atlas text: lines that change, go away, come twice or change places. */
export function mutateAtlas(text, random) {
    const lines = text.split('\n');

    for (let i = 1 + int(random, 4); i > 0 && lines.length > 0; i--) {
        const at = int(random, lines.length);
        const roll = random();

        if (roll < 0.5) lines[at] = mutateLine(lines[at], random);
        else if (roll < 0.65) lines.splice(at, 1 + int(random, 4));
        else if (roll < 0.8) lines.splice(at, 0, lines[int(random, lines.length)]);
        else if (roll < 0.9) lines.splice(at, 0, '');
        else lines.length = at;
    }

    return lines.join('\n');
}
