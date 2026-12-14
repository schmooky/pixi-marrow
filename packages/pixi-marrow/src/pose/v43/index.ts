import type { AttachmentData } from '../../model/attachments';
import type { SkeletonModel } from '../../model/model';
import type { PhysicsMode, PoseEngine, PoseEvent, PoseSource, SlotPose, TrackEntry, TrackFields } from '../engine';
import { changeSkin, combineSkins } from '../shared/combine-skins';
import { liveEntry } from '../shared/configure';
import { checkTrack, finite, longestUpdate, refuse } from '../shared/limits';
import { checkAttachment, checkDark, checkSlot } from '../shared/slot-writes';
import { nextVersion, type PoseState } from '../state';
import { advanceTracks, holdsSetup, poseEntry, soloEntry } from './advance';
import { applyTracks } from './apply';
import { updateCache } from './cache';
import {
    addAnimation,
    addEmptyAnimation,
    clearTrack,
    clearTracks,
    mixKey,
    setAnimation,
    setEmptyAnimation,
} from './commands';
import { configureEntry } from './configure';
import { SHARED, TIME } from './curves';
import type { Entry } from './entry';
import { physicsRotate, physicsTranslate } from './physics-input';
import { createPlayer, type Player43 } from './player';
import { createPose, poseBytes } from './pose';
import { distrust, solvePose } from './rest';
import { clipOf, prepareRig } from './rig';
import {
    setSkin,
    setupPoseBones,
    setupPoseSlots,
    switchDeforms,
    writeSlotAttachment,
    writeSlotColor,
    writeSlotDark,
} from './skeleton';
import { PHYSICS_POSE } from './solver-types';
import type { Clip43, Pose43 } from './types';
import { updateTracks } from './update';

/** What `takeEvents` returns when nothing happened. Frozen, because every engine returns this one list. */
const NO_EVENTS: PoseEvent[] = [];

Object.freeze(NO_EVENTS);

/** The official `Physics` values, by number. */
const PHYSICS_MODES: readonly PhysicsMode[] = ['none', 'reset', 'update', 'pose'];

/** The pose engine for Spine 4.3: the official `AnimationState` and `Skeleton` of one instance. */
class Engine43 implements PoseEngine {
    readonly state: PoseState;
    source: PoseSource | null = null;
    /**
     * The entry whose animation {@link advance} left the pose behind, or null. Its times do not
     * move before the catch-up: every call that changes them catches up first.
     */
    private behind: Entry | null = null;
    /** The animated pose: what the player and the setup pose calls write. */
    private readonly pose: Pose43;
    private readonly player: Player43;
    /** The most seconds an update takes: its physics run every step of them. */
    private readonly longest: number;

    constructor(model: SkeletonModel) {
        this.longest = longestUpdate(model);
        this.pose = createPose(prepareRig(model));
        this.state = this.pose.state;
        this.player = createPlayer(this.pose);
        // what a new official Skeleton holds: the setup pose, found through the default skin
        setupPoseBones(this.pose);
        setupPoseSlots(this.pose);
        updateCache(this.pose);
        this.pose.solve.seen = this.state.version;
    }

    /**
     * Starts a call that can change the pose: a change gets the version after the current one.
     * A version this engine did not leave means that other code wrote the pose state. Then
     * nothing is known about it, and the next update applies and computes everything.
     */
    private open(): void {
        const { solve } = this.pose;

        if (this.state.version !== solve.seen) {
            distrust(this.pose);
            this.player.stirred = true;
        }
        solve.pending = nextVersion(this.state.version);
    }

    /** Ends a call that can change the pose. */
    private close(): void {
        this.pose.solve.seen = this.state.version;
    }

    /** Ends a command that changed the animated pose or an entry: the next update applies the timelines again. */
    private changed(): void {
        this.close();
        this.player.stirred = true;
    }

    get bytes(): number {
        return poseBytes(this.pose) + this.player.attachmentStates.byteLength;
    }

    get physics(): PhysicsMode {
        return PHYSICS_MODES[this.pose.solve.physicsMode] ?? 'update';
    }

    set physics(mode: PhysicsMode) {
        const number = PHYSICS_MODES.indexOf(mode);

        if (number < 0) throw refuse(mode, `one of ${PHYSICS_MODES}`);
        if (number !== this.pose.solve.physicsMode) this.pose.solve.dirty = true;
        this.pose.solve.physicsMode = number;
    }

    get deform(): boolean {
        return !this.pose.solve.deformOff;
    }

    set deform(value: boolean) {
        const { solve } = this.pose;

        if (value !== solve.deformOff) return;
        this.catchUp();
        solve.deformOff = !value;
        this.open();
        // the deform timelines apply in the next update, whatever the pose did before
        switchDeforms(this.pose, value);
        this.changed();
    }

    get timeScale(): number {
        return this.player.timeScale;
    }

    set timeScale(value: number) {
        this.player.timeScale = finite(value);
    }

    get defaultMix(): number {
        return this.player.defaultMix;
    }

    set defaultMix(value: number) {
        this.player.defaultMix = finite(value);
    }

    private clip(animation: number): Clip43 {
        const clip = Number.isInteger(animation) ? clipOf(this.pose.rig, animation) : undefined;

        if (clip === undefined) throw refuse(animation, `an animation index below ${this.pose.rig.clips.length}`);

        return clip;
    }

    setMix(from: number, to: number, duration: number): void {
        this.player.mixes.set(mixKey(this.clip(from), this.clip(to)), finite(duration));
    }

    setAnimation(track: number, animation: number, loop: boolean): TrackEntry {
        return setAnimation(this.player, checkTrack(track), this.clip(animation), loop);
    }

    addAnimation(track: number, animation: number, loop: boolean, delay: number): TrackEntry {
        return addAnimation(this.player, checkTrack(track), this.clip(animation), loop, finite(delay));
    }

    setEmptyAnimation(track: number, mixDuration: number): TrackEntry {
        return setEmptyAnimation(this.player, checkTrack(track), finite(mixDuration));
    }

    addEmptyAnimation(track: number, mixDuration: number, delay: number): TrackEntry {
        return addEmptyAnimation(this.player, checkTrack(track), finite(mixDuration), finite(delay));
    }

    configure(entry: TrackEntry, fields: TrackFields): void {
        const own = liveEntry(this.player.tracks, entry);

        this.catchUp();
        configureEntry(own, fields);
        this.player.stirred = true;
    }

    clearTrack(track: number): void {
        const index = checkTrack(track);

        this.catchUp();
        this.settle(index);
        clearTrack(this.player, index);
    }

    clearTracks(): void {
        this.catchUp();
        for (let track = 0; track < this.player.tracks.length; track++) this.settle(track);
        clearTracks(this.player);
    }

    /** Before a track is cleared while the deforms are off: its entry leaves the deform it would show. */
    private settle(track: number): void {
        const current = this.player.tracks[track] ?? null;

        if (!this.pose.solve.deformOff || current === null || current.delay > 0) return;
        this.open();
        poseEntry(this.pose, current, true);
        this.close();
    }

    setSkin(skin: number): void {
        const { lookup } = this.pose.rig;
        const count = lookup.skinCount;

        if (!Number.isInteger(skin) || skin < -1 || skin >= count || (skin >= 0 && lookup.skin(skin) === undefined)) {
            throw refuse(skin, `a skin index below ${count}, or -1 for no skin`);
        }
        const before = this.state.skin;

        // a bone that the new skin does not list keeps the pose and the world transform it has now
        if (skin !== before) this.catchUp();
        this.open();
        try {
            setSkin(this.pose, skin);
        } catch (error) {
            // the update cache refused the skin: the engine shows the one it had
            setSkin(this.pose, before);
            throw error;
        } finally {
            this.changed();
        }
        changeSkin(this.pose.rig.lookup, this.state.model, before, this.state.skin);
    }

    setSkins(skins: readonly number[]): void {
        this.setSkin(combineSkins(this.pose.rig.lookup, this.state.model, skins));
    }

    get skins(): readonly number[] {
        return this.pose.rig.lookup.parts(this.state.skin);
    }

    get slotPose(): SlotPose {
        this.catchUp();

        return this.pose;
    }

    setAttachment(slot: number, attachment: AttachmentData | null): void {
        checkSlot(this.state.model, slot);
        checkAttachment(attachment);
        this.catchUp();
        this.open();
        // a write that changes the slot makes the pose dirty, which stops a repeat: see repeat.ts
        writeSlotAttachment(this.pose, slot, attachment);
        this.close();
    }

    setColor(slot: number, r: number, g: number, b: number, a: number): void {
        checkSlot(this.state.model, slot);
        this.catchUp();
        this.open();
        // a write that changes the slot makes the pose dirty, which stops a repeat: see repeat.ts
        writeSlotColor(this.pose, slot, r, g, b, a);
        this.close();
    }

    setDarkColor(slot: number, r: number, g: number, b: number): void {
        checkSlot(this.state.model, slot);
        checkDark(this.state.model, slot);
        this.catchUp();
        this.open();
        // a write that changes the slot makes the pose dirty, which stops a repeat: see repeat.ts
        writeSlotDark(this.pose, slot, r, g, b);
        this.close();
    }

    setupPose(): void {
        this.catchUp();
        this.open();
        setupPoseBones(this.pose);
        setupPoseSlots(this.pose);
        this.changed();
    }

    setupPoseBones(): void {
        this.catchUp();
        this.player.stirred = true;
        setupPoseBones(this.pose);
    }

    setupPoseSlots(): void {
        this.catchUp();
        this.open();
        setupPoseSlots(this.pose);
        this.changed();
    }

    physicsTranslate(x: number, y: number): void {
        finite(x + y);
        physicsTranslate(this.pose, x, y);
        this.pose.solve.dirty = true;
    }

    physicsRotate(x: number, y: number, degrees: number): void {
        finite(x + y + degrees);
        physicsRotate(this.pose, x, y, degrees);
        this.pose.solve.dirty = true;
    }

    update(dt: number): void {
        finite(dt, this.longest);
        if (this.source?.update(dt) === true) return;
        this.updateNow(dt);
        this.source?.posed();
    }

    solo(): TrackEntry | null {
        return soloEntry(this.player);
    }

    advance(dt: number, time?: Float64Array): void {
        finite(dt, this.longest);
        this.open();
        this.behind = advanceTracks(this.player, dt);
        if (time !== undefined) time[0] = +(SHARED[TIME] as number);
        // the official Skeleton.update
        this.state.time += dt;
        this.close();
    }

    holdsSetup(animation: number, bones?: Uint8Array): boolean {
        return holdsSetup(this.pose, this.clip(animation), bones);
    }

    /**
     * Poses the skeleton at the time {@link advance} left the pose behind, as the update that was
     * left out does. It applies every timeline of the animation but the event timelines, solves
     * the constraints and computes the world transforms. The physics constraints take no step,
     * as in the mode `pose`: the next update runs the time that passed.
     *
     * It does nothing when the pose is not behind. A command that reads or writes the pose calls
     * it first, and so does a caller that reads or writes the arrays of `state`. One that clears a track keeps the
     * pose, and a change of alpha mixes from it. A write must come after the timelines. A bone
     * that a new skin does not list keeps its world transform. A track change that mixes does
     * not need it: the entry it mixes from writes its values from the setup pose.
     */
    catchUp(): void {
        const entry = this.behind;

        if (entry === null) return;
        const { solve } = this.pose;
        const mode = solve.physicsMode;

        this.behind = null;
        this.open();
        poseEntry(this.pose, entry, false);
        if (mode !== 0) solve.physicsMode = PHYSICS_POSE;
        solvePose(this.pose);
        solve.physicsMode = mode;
        // the next update runs the physics in their own mode
        solve.dirty = true;
        this.changed();
    }

    /** The update without a source: the official `AnimationState.update` and `apply`, then `Skeleton.update` and the world transforms. */
    private updateNow(dt: number): void {
        // a constraint can read a bone that is posed after it: the world transforms of the update before
        this.catchUp();
        this.open();
        updateTracks(this.player, dt);
        // the official Skeleton.update
        this.state.time += dt;
        applyTracks(this.player);
        solvePose(this.pose);
        this.close();
    }

    takeEvents(): PoseEvent[] {
        const events = this.player.listened;

        // nothing happened in most updates: no new list for those
        if (events.length === 0) return NO_EVENTS;
        this.player.listened = [];

        return events;
    }
}

/**
 * Creates the pose engine for Spine 4.3 skeletons: a port of the official 4.3 `AnimationState`
 * and `Skeleton`. It starts in the setup pose. Every constraint is solved: IK, transform, path
 * and physics constraints and sliders.
 *
 * What a slider animates has an applied pose of its own, as in the official runtime. For slots
 * and the draw order that is the pose in `PoseState`. It follows the animated pose in an update,
 * not in a setup pose call, and before the first update it is that of a new official skeleton.
 *
 * @example
 * const engine = createEngine43(await importSkeleton(bytes));
 * engine.setAnimation(0, 0, true);
 * engine.update(1 / 60);
 */
export function createEngine43(model: SkeletonModel): PoseEngine {
    return new Engine43(model);
}
