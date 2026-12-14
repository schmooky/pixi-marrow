import type { AttachmentData } from '../model/attachments';
import type { SkeletonModel } from '../model/model';
import { onSkinFreed } from '../pose/shared/combine-skins';
import { createAttachmentLookup } from '../pose/shared/lookup';
import { checkFits } from './check';
import { type BakedClip, bakedBytes } from './clip';
import { bakeBlocker } from './eligible';

/**
 * The most bytes the clips hold that a game baked while it played, per model: 4 MB. That is 220
 * clips of the mean size of a set of slot symbols, 18 KB, and 29 clips of its largest rig.
 * `setBakeBudget` sets another limit.
 */
export const BAKE_BUDGET: number = 4 * 1024 * 1024;

/**
 * A clip counts as in use while an instance holds it for its next update, see {@link ClipHolder}.
 * After that it still counts while fewer updates than this used the clips of its model since it
 * played. At 60 updates a second that is 10 seconds for one instance, and 6 frames for 100.
 */
const RECENT = 600;

/**
 * What plays the clips of a model for one instance: its baked playback. The store asks it which
 * clip it holds when clips must go, so that a clip never goes while an instance plays it,
 * however seldom that instance updates.
 */
export interface ClipHolder {
    /** The clip that the next update of the instance plays if nothing changes, or null. */
    readonly held: PreparedClip | null;
}

/** A clip made ready for one skin of its model: its attachments found, and what playback checks. */
export interface PreparedClip {
    readonly clip: BakedClip;
    /** The bytes of the clip. */
    readonly bytes: number;
    /** True for a clip that a game handed over. The budget does not count it, and it never goes. */
    readonly given: boolean;
    /** The count of {@link ModelBakes.uses} when the clip was looked for or played last. */
    used: number;
    /** The duration, the rate and the last frame of the clip, kept here, where every prepared clip has one shape. */
    readonly duration: number;
    readonly fps: number;
    readonly last: number;
    /** The index of the skin it is ready for, as `PoseState.skin` holds it. */
    readonly skin: number;
    /** Per slot of `clip.attachmentSlots`, then per name of `clip.attachmentNames`: the attachment. */
    readonly attachments: readonly (AttachmentData | null)[];
    /**
     * The bones whose animated pose the clip takes to be the setup pose where it keys nothing:
     * the bones that move and the bones they hang on. Undefined for every bone, which is what a
     * skin with an IK, transform or path constraint needs.
     */
    readonly needs: Uint8Array | undefined;
}

/**
 * Bakes an animation of the model with these skins, by name, outside the frame. It calls `done`
 * once, with the clip or with the error that ended the bake. A baker of tests can call it at once.
 */
export type Baker = (animation: number, skins: readonly string[], done: (clip: BakedClip | Error) => void) => void;

/** One number for a skin index, which is -1 for no skin, and an animation. */
const keyOf = (skin: number, animation: number): number => (skin + 1) * 65536 + animation;

/** True when two lists of names are the same. */
const sameNames = (a: readonly string[], b: readonly string[]): boolean =>
    a.length === b.length && a.every((name, i) => name === b[i]);

/** The bones a clip needs at their setup pose with this skin, see {@link PreparedClip.needs}. */
function needsOf(model: SkeletonModel, clip: BakedClip, skin: number): Uint8Array | undefined {
    const skinData = createAttachmentLookup(model).skin(skin);
    const constrained = model.constraints.some(
        (constraint, i) => !constraint.skinRequired || (skinData?.constraints.includes(i) ?? false),
    );

    if (constrained) return undefined;
    const needs = new Uint8Array(model.bones.count);

    for (const bone of clip.bones) {
        for (let at = bone; at >= 0 && needs[at] === 0; at = +(model.bones.parents[at] as number)) needs[at] = 1;
    }

    return needs;
}

/** Finds the attachments of a clip in a skin. Returns undefined when a name that a frame shows finds none. */
function attachmentsOf(model: SkeletonModel, clip: BakedClip, skin: number): (AttachmentData | null)[] | undefined {
    const lookup = createAttachmentLookup(model);
    const { attachmentSlots, attachmentNames, attachments } = clip;
    const found: (AttachmentData | null)[] = [];

    for (const slot of attachmentSlots) {
        // a name of another slot finds nothing here, and no frame of this slot shows it
        for (const name of attachmentNames) found.push((name === null ? null : lookup.find(skin, slot, name)) ?? null);
    }
    // per frame, then per slot. The walk is as long as the array, whatever frame count the clip states
    for (let i = 0; i < attachments.length; i++) {
        const name = +(attachments[i] as number);

        if (attachmentNames[name] == null) continue;
        if (found[(i % attachmentSlots.length) * attachmentNames.length + name] === null) return undefined;
    }

    return found;
}

/**
 * The baked clips of one model: those a game handed over, and those baked while it plays. They
 * are shared by every instance of the model, per skin and animation.
 */
export class ModelBakes {
    readonly model: SkeletonModel;
    /** The clips a game handed over with `addBakedClips`. */
    private readonly given: BakedClip[] = [];
    /** Per skin index, per animation: the prepared clip, null when it cannot play baked, undefined before the first look. */
    private readonly bySkin = new Map<number, (PreparedClip | null | undefined)[]>();
    /** Per skin index, per animation: why it cannot play baked, when it cannot. */
    private readonly reasons = new Map<number, string[]>();
    /** Per skin index, per animation: the bake that runs, as a token that its answer must match. */
    private readonly running = new Map<number, Map<number, object>>();
    /**
     * The clips that did not fit the budget, by {@link keyOf}: their bytes, and the count of
     * {@link uses} when the room for them was looked at last.
     */
    private readonly full = new Map<number, { bytes: number; at: number }>();
    /** How many updates looked for a clip of the model or played one. The order of use of the clips. */
    private uses = 0;
    /** The playbacks of the instances of the model. Weak, so that an instance that is gone holds nothing. */
    private readonly holders = new Set<WeakRef<ClipHolder>>();
    /** The count of {@link holders} at which the ones that are gone are looked for next. */
    private sweepAt = 16;
    /** The most bytes of the clips that were baked while the game played. */
    private limit = BAKE_BUDGET;
    /** How many clips the budget let go of so far. */
    evicted = 0;

    constructor(model: SkeletonModel) {
        this.model = model;
        // the index of a freed combined skin goes to the next one, which has clips of its own
        onSkinFreed(createAttachmentLookup(model), (index) => {
            this.bySkin.delete(index);
            this.reasons.delete(index);
            this.running.delete(index);
            this.full.clear();
        });
    }

    /**
     * The most bytes the clips hold that were baked while the game played. A lower budget lets
     * go of clips at once: the one that played longest ago first, and none that is in use.
     */
    get budget(): number {
        return this.limit;
    }

    set budget(bytes: number) {
        this.limit = bytes;
        this.full.clear();
        this.makeRoom(0);
    }

    /** True while a bake of an animation of the model runs outside the frame. */
    get baking(): boolean {
        return this.running.size > 0;
    }

    /** The bytes of every clip held, prepared or handed over. Each clip counts once. */
    get bytes(): number {
        const clips = new Set<BakedClip>(this.given);

        for (const row of this.bySkin.values()) for (const prepared of row) if (prepared) clips.add(prepared.clip);

        return [...clips].reduce((sum, clip) => sum + bakedBytes(clip), 0);
    }

    /** Why an animation of a skin does not play baked, or undefined when it does or was not looked at. */
    reason(skin: number, animation: number): string | undefined {
        if (this.running.get(skin)?.has(animation) === true) return 'its clip is being baked in idle time';
        if (this.full.has(keyOf(skin, animation))) return 'its clip does not fit the byte budget of the baked clips';

        return this.reasons.get(skin)?.[animation];
    }

    /** Takes clips a game baked before. A clip of the same animation and skins as one held replaces it. */
    add(clips: readonly BakedClip[]): void {
        for (const clip of clips) {
            checkFits(this.model, clip);
            const same = this.given.findIndex(
                (held) => held.animation === clip.animation && sameNames(held.skins, clip.skins),
            );

            if (same >= 0) this.given.splice(same, 1);
            this.given.push(clip);
        }
        // the next look finds the clips that were handed over, and a bake that runs is of no use
        this.bySkin.clear();
        this.reasons.clear();
        this.running.clear();
        this.full.clear();
    }

    /** Notes that an update played a clip, for the order in which the budget lets clips go. */
    touch(prepared: PreparedClip): void {
        prepared.used = ++this.uses;
    }

    /**
     * Notes the playback of an instance. A clip that it holds never goes for the budget. The
     * store does not keep the playback alive, and forgets it once it was collected.
     */
    hold(holder: ClipHolder): void {
        if (this.holders.size >= this.sweepAt) {
            this.inHand();
            this.sweepAt = this.holders.size * 2 + 16;
        }
        this.holders.add(new WeakRef(holder));
    }

    /** The clips that the playbacks hold now. Forgets the playbacks that were collected. */
    private inHand(): Set<PreparedClip> {
        const held = new Set<PreparedClip>();

        for (const ref of this.holders) {
            const clip = ref.deref()?.held;

            if (clip === undefined) this.holders.delete(ref);
            else if (clip !== null) held.add(clip);
        }

        return held;
    }

    /**
     * The clip of an animation for a skin, ready to play, or null. A clip that was handed over
     * comes first. Without one `bake` bakes it outside the frame, and the answer is null until
     * the clip is there. Without `bake` there is none. The answer is kept, except a null for
     * want of a baker: another instance may bake it.
     */
    find(skin: number, animation: number, bake: Baker | null): PreparedClip | null {
        const known = this.rowOf(skin)[animation];

        this.uses++;
        if (known !== undefined) {
            if (known !== null) known.used = this.uses;

            return known;
        }
        if (this.running.get(skin)?.has(animation) === true || this.waits(skin, animation)) return null;
        const prepared = this.prepare(skin, animation, bake);

        if (prepared !== undefined) this.rowOf(skin)[animation] = prepared;

        // a bake that ended at once has answered
        return this.rowOf(skin)[animation] ?? null;
    }

    private rowOf(skin: number): (PreparedClip | null | undefined)[] {
        let row = this.bySkin.get(skin);

        if (row === undefined) {
            row = [];
            this.bySkin.set(skin, row);
        }

        return row;
    }

    /** Notes why an animation of a skin does not play baked, and returns the null of that answer. */
    private cannot(skin: number, animation: number, reason: string): null {
        const reasons = this.reasons.get(skin) ?? [];

        reasons[animation] = reason;
        this.reasons.set(skin, reasons);

        return null;
    }

    private prepare(skin: number, animation: number, bake: Baker | null): PreparedClip | null | undefined {
        const { model } = this;
        const lookup = createAttachmentLookup(model);
        const name = model.animations[animation]?.name ?? '';
        const skins = lookup.parts(skin).map((index) => model.skins[index]?.name ?? '');
        const blocked = bakeBlocker(model, lookup.skin(skin));

        if (blocked !== null) return this.cannot(skin, animation, blocked);
        const clip = this.given.find((held) => held.animation === name && sameNames(held.skins, skins));

        if (clip !== undefined) return this.ready(clip, skin, animation);
        if (bake !== null) this.bakeLater(skin, animation, skins, bake);

        return undefined;
    }

    /**
     * Starts the bake of an animation for a skin. Its answer is kept when it comes, unless the
     * skin was freed meanwhile or a game handed clips over: then the next look starts again.
     */
    private bakeLater(skin: number, animation: number, skins: readonly string[], bake: Baker): void {
        const token = {};
        let bakes = this.running.get(skin);

        if (bakes === undefined) {
            bakes = new Map();
            this.running.set(skin, bakes);
        }
        bakes.set(animation, token);
        bake(animation, skins, (clip) => {
            const now = this.running.get(skin);

            if (now?.get(animation) !== token) return;
            now.delete(animation);
            if (now.size === 0) this.running.delete(skin);
            this.rowOf(skin)[animation] =
                clip instanceof Error ? this.cannot(skin, animation, clip.message) : this.keep(clip, skin, animation);
        });
    }

    /**
     * Takes in a clip that was baked for a skin, within the budget. Clips that are not in use go
     * to make room, the one that played longest ago first. A clip that still does not fit is
     * dropped, and its animation plays live until there is room: the answer is undefined.
     */
    private keep(clip: BakedClip, skin: number, animation: number): PreparedClip | null | undefined {
        const prepared = this.ready(clip, skin, animation, false);

        if (prepared === null || this.makeRoom(prepared.bytes)) return prepared;
        this.full.set(keyOf(skin, animation), { bytes: prepared.bytes, at: this.uses });

        return undefined;
    }

    /**
     * True while the clip of an animation is known not to fit the budget. The room is looked at
     * again once the clips were used often enough for another one to be out of use.
     */
    private waits(skin: number, animation: number): boolean {
        const key = keyOf(skin, animation);
        const mark = this.full.get(key);

        if (mark === undefined) return false;
        if (this.uses - mark.at < RECENT) return true;
        mark.at = this.uses;
        const inHand = this.inHand();
        let held = 0;

        this.each((prepared) => {
            if (inHand.has(prepared) || this.uses - prepared.used < RECENT) held += prepared.bytes;
        });
        if (this.limit - held < mark.bytes) return true;
        this.full.delete(key);

        return false;
    }

    /** Calls `visit` for every clip that was baked while the game played, with its place. */
    private each(visit: (prepared: PreparedClip, row: (PreparedClip | null | undefined)[], at: number) => void): void {
        for (const row of this.bySkin.values()) {
            row.forEach((prepared, at) => {
                if (prepared && !prepared.given) visit(prepared, row, at);
            });
        }
    }

    /**
     * Lets clips go until `bytes` more fit the budget: the one that played longest ago first,
     * and none that is in use. Returns false when the bytes still do not fit.
     */
    private makeRoom(bytes: number): boolean {
        const idle: { prepared: PreparedClip; row: (PreparedClip | null | undefined)[]; at: number }[] = [];
        const inHand = this.inHand();
        let total = bytes;

        this.each((prepared, row, at) => {
            total += prepared.bytes;
            if (!inHand.has(prepared) && this.uses - prepared.used >= RECENT) idle.push({ prepared, row, at });
        });
        idle.sort((a, b) => b.prepared.used - a.prepared.used);
        while (total > this.limit) {
            const oldest = idle.pop();

            if (oldest === undefined) return false;
            // the next look bakes the animation again
            oldest.row[oldest.at] = undefined;
            total -= oldest.prepared.bytes;
            this.evicted++;
        }

        return true;
    }

    /** A clip made ready for a skin, or null when a name that a frame shows finds no attachment. */
    private ready(clip: BakedClip, skin: number, animation: number, given = true): PreparedClip | null {
        const attachments = attachmentsOf(this.model, clip, skin);

        if (attachments === undefined)
            return this.cannot(skin, animation, 'an attachment of the clip is not in the skins');

        return {
            clip,
            bytes: bakedBytes(clip),
            given,
            used: this.uses,
            duration: clip.duration,
            fps: clip.fps,
            last: clip.frames - 1,
            skin,
            attachments,
            needs: needsOf(this.model, clip, skin),
        };
    }
}

/** The baked clips of each model that has some. */
const STORES = new WeakMap<SkeletonModel, ModelBakes>();

/**
 * The baked clips of a model, shared by every instance of it.
 *
 * @example
 * const clip = bakesOf(model).find(-1, 0, null);
 */
export function bakesOf(model: SkeletonModel): ModelBakes {
    let store = STORES.get(model);

    if (store === undefined) {
        store = new ModelBakes(model);
        STORES.set(model, store);
    }

    return store;
}
