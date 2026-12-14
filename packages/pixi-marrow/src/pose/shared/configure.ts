import { MarrowError } from '../../base/errors';
import { closestName } from '../../base/names';
import type { TrackField, TrackFields } from '../engine';
import { refuse } from './limits';

/*
 * The rules of `PoseEngine.configure` that both engines share. Every field is checked before
 * the first one is written, so a call that throws changes nothing. The errors have the same codes
 * in every Spine version.
 */

/** What a field takes: a number, true or false, or one of a list of words. */
export type FieldKind = 'number' | 'boolean' | readonly string[];

/** The fields of the track entry of one Spine version. */
export interface FieldRules {
    /** The Spine version, for the messages. */
    readonly version: string;
    /** The fields the version has, with what each takes. */
    readonly kinds: ReadonlyMap<string, FieldKind>;
    /** For a field that only other versions have: what to do in this version. */
    readonly instead: Readonly<Record<string, string>>;
}

/** A field of `TrackFields` with its value, checked. */
export type CheckedField = readonly [name: string, value: number | boolean | string];

/** Every field of every version. The type makes the list complete. */
const EVERY: Readonly<Record<TrackField, true>> = {
    loop: true,
    delay: true,
    trackTime: true,
    trackEnd: true,
    timeScale: true,
    alpha: true,
    mixTime: true,
    mixDuration: true,
    reverse: true,
    shortestRotation: true,
    eventThreshold: true,
    animationStart: true,
    animationEnd: true,
    animationLast: true,
    holdPrevious: true,
    mixBlend: true,
    attachmentThreshold: true,
    drawOrderThreshold: true,
    mixAttachmentThreshold: true,
    alphaAttachmentThreshold: true,
    mixDrawOrderThreshold: true,
    additive: true,
    keepHold: true,
};

/** True when the value is what the field takes. */
function fits(kind: FieldKind, value: unknown): boolean {
    if (kind === 'number') return Number.isFinite(value);
    if (kind === 'boolean') return typeof value === kind;

    return typeof value === 'string' && kind.includes(value);
}

/** What a field takes, in words. */
function described(kind: FieldKind): string {
    if (kind === 'number') return 'a finite number';
    if (kind === 'boolean') return 'true or false';

    return `one of ${kind.join(', ')}`;
}

/** The error for a field name that the version does not have. */
function noField(name: string, rules: FieldRules): MarrowError {
    const validNames = [...rules.kinds.keys()];

    if (Object.hasOwn(EVERY, name)) {
        return new MarrowError('unsupported-feature', `A Spine ${rules.version} track entry has no field "${name}".`, {
            fix: rules.instead[name] ?? `Set one of the fields of that version: ${validNames.join(', ')}.`,
            validNames,
        });
    }
    const closest = closestName(name, validNames);

    return new MarrowError('unknown-name', `A track entry has no field "${name}". The closest name is "${closest}".`, {
        fix: `Set one of the fields of the official TrackEntry: ${validNames.join(', ')}.`,
        validNames,
        ...(closest === undefined ? {} : { closest }),
    });
}

/** A track entry as a player links it: to the entry it mixes from and to the one queued behind it. */
interface Linked<T> {
    mixingFrom: T | null;
    next: T | null;
}

/**
 * Returns `entry` as an entry of the tracks: one that plays, one that mixes out below it or one
 * that is queued behind it. Throws a `MarrowError` for anything else: an entry of another engine,
 * an entry that was disposed, or no entry at all.
 *
 * A 4.3 player gives a disposed entry out again, as the official pool does. From then on the old
 * handle is the new entry, and passes.
 *
 * @example
 * configureEntry(liveEntry(player.tracks, entry), fields);
 */
export function liveEntry<T extends Linked<T>>(tracks: readonly (T | null)[], entry: unknown): T {
    for (const current of tracks) {
        for (let each = current; each !== null; each = each.mixingFrom) if (each === entry) return each;
        for (let each = current?.next ?? null; each !== null; each = each.next) if (each === entry) return each;
    }
    throw refuse('The track entry', 'an entry that plays or waits in this engine');
}

/**
 * Checks the fields of a `configure` call against the fields of one Spine version, all of them
 * before the caller writes the first. Returns the fields to write, in the order they were given.
 *
 * - A field that only another Spine version has throws `unsupported-feature`.
 * - A name that no version has throws `unknown-name`.
 * - A value of the wrong type, and a number that is not finite, throws `invalid-option`.
 * - A field whose value is `undefined` is left out: it stays as it is.
 *
 * @example
 * for (const [name, value] of checkFields(fields, RULES)) write(entry, name, value);
 */
export function checkFields(fields: TrackFields, rules: FieldRules): CheckedField[] {
    const checked: CheckedField[] = [];

    if (fields === null || typeof fields !== 'object') throw refuse(fields, 'an object of track entry fields');
    for (const [name, value] of Object.entries(fields)) {
        const kind = rules.kinds.get(name);

        if (kind === undefined) throw noField(name, rules);
        if (value === undefined) continue;
        if (!fits(kind, value)) {
            throw new MarrowError(
                'invalid-option',
                `The track entry field "${name}" takes ${described(kind)}, not ${JSON.stringify(value)}.`,
                { fix: `Pass ${described(kind)}.` },
            );
        }
        checked.push([name, value]);
    }

    return checked;
}
