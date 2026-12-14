import { MarrowError } from '../../base/errors';
import type { AttachmentData } from '../../model/attachments';
import type { SkeletonModel } from '../../model/model';
import { refuse } from './limits';

/**
 * Checks a slot index for a write from outside the engine. Throws a {@link MarrowError} for one
 * that is not a slot of the model.
 *
 * @example
 * checkSlot(model, slot);
 */
export function checkSlot(model: SkeletonModel, slot: number): void {
    const { count } = model.slots;

    if (!Number.isInteger(slot) || slot < 0 || slot >= count) {
        throw refuse(slot, `a slot index below ${count}`);
    }
}

/**
 * Checks that a slot has a dark color, as the official `slot.darkColor` is null without one.
 * Throws a {@link MarrowError} for a slot that has none.
 *
 * @example
 * checkDark(model, slot);
 */
export function checkDark(model: SkeletonModel, slot: number): void {
    if (model.slots.hasDark[slot] !== 1) {
        throw new MarrowError('invalid-option', `The slot "${model.slots.names[slot]}" has no dark color.`, {
            fix: 'Give the slot a dark color (tint black) in the Spine editor, or leave its dark color alone.',
        });
    }
}

/**
 * Checks what a slot is to show. Throws a {@link MarrowError} unless it is an attachment or null.
 *
 * @example
 * checkAttachment(attachment);
 */
export function checkAttachment(attachment: AttachmentData | null): void {
    if (attachment !== null && typeof attachment?.type !== 'string') {
        throw refuse(attachment, 'an attachment of the model or null');
    }
}

/** A part of a color for a write: clamped to 0 and 1, as the official `Color.set` does. */
function part(value: number): number {
    if (!Number.isFinite(value)) throw refuse(value, 'a color value from 0 to 1');

    return value < 0 ? 0 : value > 1 ? 1 : value;
}

/**
 * Writes a color into a color array of a pose, clamped as the official `Color.set` does. A dark
 * color has no alpha: leave `a` out. Nothing is written when one part is not a number.
 *
 * @returns False when the array held that color already: nothing to stamp then.
 *
 * @example
 * if (writeColor(state.colors, slot * 4, 1, 0.5, 0.5, 1)) stampSlot(state, slot);
 */
export function writeColor(target: Float64Array, at: number, r: number, g: number, b: number, a?: number): boolean {
    const red = part(r);
    const green = part(g);
    const blue = part(b);
    const alpha = a === undefined ? 0 : part(a);
    const same =
        target[at] === red &&
        target[at + 1] === green &&
        target[at + 2] === blue &&
        (a === undefined || target[at + 3] === alpha);

    if (same) return false;
    target[at] = red;
    target[at + 1] = green;
    target[at + 2] = blue;
    if (a !== undefined) target[at + 3] = alpha;

    return true;
}
