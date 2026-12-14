import { MarrowError } from '../base/errors';
import type { SkeletonModel } from '../model/model';
import { type BakedClip, frameCount, MAX_FRAMES } from './clip';
import { animationIndex, skinIndices } from './eligible';

/*
 * The checks of a clip that this run did not bake: one read from a file, or one that code made.
 * A file can come from a server. A clip that passes plays without a loop that only a number of
 * its head drives, and without a read outside its arrays.
 */

/**
 * How far the duration of a clip may be from the duration of its animation, in seconds. A JSON
 * export rounds a time to four digits and a binary export holds it at 32 bits, so the two
 * exports of one skeleton differ by up to half of this.
 */
const DURATION_SLACK = 1e-4;

/**
 * Why the head of a clip is not one that a bake wrote, or null when it is. The head is the rate,
 * the duration and the frame count. They must agree with each other and with the lengths of the
 * arrays that hold values per frame. No skeleton is needed, so `decodeBakedClips` asks this for
 * every clip of a file.
 *
 * @example
 * const flaw = headFlaw(clip);
 * if (flaw !== null) console.warn(`the clip ${flaw}`);
 */
export function headFlaw(clip: BakedClip): string | null {
    const { fps, duration, frames } = clip;

    if (!(Number.isFinite(fps) && fps > 0)) return `has the rate ${fps}`;
    if (!(Number.isFinite(duration) && duration >= 0)) return `lasts ${duration} seconds`;
    if (frames !== frameCount(duration, fps)) return 'has the wrong number of frames for its duration';
    if (frames > MAX_FRAMES) return `has ${frames} frames, and a clip holds ${MAX_FRAMES} at most`;
    const sizes: [ArrayLike<number>, number][] = [
        [clip.world, clip.bones.length * 6],
        [clip.colors, clip.colorSlots.length * 4],
        [clip.darkColors, clip.darkSlots.length * 3],
        [clip.attachments, clip.attachmentSlots.length],
        [clip.sequences, clip.sequenceSlots.length],
        [clip.deformStarts, clip.deformSlots.length],
        [clip.deformLengths, clip.deformSlots.length],
    ];

    if (sizes.some(([array, perFrame]) => array.length !== frames * perFrame)) return 'has arrays of the wrong length';
    if (clip.drawOrderFrames.length !== 0 && clip.drawOrderFrames.length !== frames) {
        return 'has a draw order per frame of the wrong length';
    }

    return null;
}

/**
 * Throws a `MarrowError` when a clip was not baked from this skeleton, or its arrays do not fit
 * its counts. A JSON export can lack the editor hash, so the duration of the animation is
 * compared too: a clip of an animation that was edited since lasts another time, most often.
 * The two may differ by {@link DURATION_SLACK}, so that a clip moves between the two exports.
 *
 * @example
 * checkFits(asset.model, clip); // throws for a clip of another skeleton
 */
export function checkFits(model: SkeletonModel, clip: BakedClip): void {
    const duration = model.animations[animationIndex(model, clip.animation)]?.duration ?? 0;

    skinIndices(model, clip.skins);
    const fail = (why: string): never => {
        throw new MarrowError('invalid-data', `The baked clip "${clip.animation}" ${why}.`, {
            fix: 'Bake the clips again from the skeleton file the asset loads.',
        });
    };

    if (clip.boneCount !== model.bones.count || clip.slotCount !== model.slots.count) {
        fail(
            `is of a skeleton with ${clip.boneCount} bones and ${clip.slotCount} slots, not ${model.bones.count} and ${model.slots.count}`,
        );
    }
    if (clip.hash !== null && model.hash !== null && clip.hash !== model.hash)
        fail('is of another export of the skeleton');
    const reason = headFlaw(clip);

    if (reason !== null) fail(reason);
    if (Math.abs(clip.duration - duration) > DURATION_SLACK) {
        fail(`lasts ${clip.duration} seconds, and the animation of the skeleton ${duration}`);
    }
    const misfits = misfit(clip);

    if (misfits !== null) fail(misfits);
}

/** True when every value is a whole number from `low` to below `high`. */
const within = (values: ArrayLike<number>, low: number, high: number): boolean =>
    Array.prototype.every.call(values, (value: number) => Number.isInteger(value) && value >= low && value < high);

/** True when every draw order of `slots` slot indices holds each slot once. The indices are in range. */
function eachSlotOnce(orders: Int16Array, slots: number): boolean {
    // a skeleton without slots has empty draw orders, and a step of 0 would never end
    if (slots === 0) return true;
    const seen = new Uint8Array(slots);

    for (let at = 0; at + slots <= orders.length; at += slots) {
        seen.fill(0);
        for (let i = at; i < at + slots; i++) {
            const slot = +(orders[i] as number);

            if (seen[slot] === 1) return false;
            seen[slot] = 1;
        }
    }

    return true;
}

/** Why the arrays of a clip do not fit together, or null when they do. */
function misfit(clip: BakedClip): string | null {
    const { boneCount, slotCount, deformStarts, deformLengths, deforms, drawOrders } = clip;
    const slotLists = [clip.colorSlots, clip.darkSlots, clip.attachmentSlots, clip.sequenceSlots, clip.deformSlots];

    if (clip.placement.length !== 4) return 'has no placement of 4 numbers';
    if (!within(clip.bones, 0, boneCount) || !slotLists.every((slots) => within(slots, 0, slotCount))) {
        return 'names a bone or a slot the skeleton lacks';
    }
    if (clip.colorMasks.length !== clip.colorSlots.length || clip.darkMasks.length !== clip.darkSlots.length) {
        return 'has masks of the wrong length';
    }
    if (!within(clip.attachments, 0, clip.attachmentNames.length)) return 'shows an attachment it does not name';
    if (!within(clip.sequences, -1, 2 ** 31 - 1)) return 'has a sequence index below -1';
    for (let i = 0; i < deformStarts.length; i++) {
        const start = +(deformStarts[i] as number);
        const length = +(deformLengths[i] as number);

        if (start < 0 || length < 0 || start + length > deforms.length) return 'has a deform past its numbers';
    }
    if (slotCount > 0 && drawOrders.length % slotCount !== 0) return 'has draw orders of the wrong length';
    if (!within(drawOrders, 0, slotCount)) return 'has a draw order with a slot the skeleton lacks';
    if (!eachSlotOnce(drawOrders, slotCount)) return 'has a draw order that does not hold each slot once';
    if (!within(clip.drawOrderFrames, 0, slotCount > 0 ? drawOrders.length / slotCount : 0)) {
        return 'shows a draw order it does not hold';
    }

    return null;
}
