import { type Container, type DestroyOptions, Matrix } from 'pixi.js';
import { MarrowError } from '../base/errors';
import type { SkeletonModel } from '../model/model';
import { isNewer, type PoseState, WORLD_STRIDE } from '../pose/state';
import { attachCode, loadAttachCode } from '../render/attach-code';
import type { Link, ViewInserts } from '../render/attach-work';
import type { SkeletonView } from '../render/skeleton-view';
import type { AttachOptions } from './options';

/*
 * The containers of the user that a display object moves: the ones that follow a bone, and the
 * ones that are attached to a slot. Both get the transform of a bone, in the space of the
 * display object. An attached one is also drawn at the place of its slot in the draw order,
 * which the code of `attach-work.ts` does: that code loads with the first `attach`.
 *
 * Work follows change: a container is moved when the stamp of its bone is newer than the pose
 * that was looked at last, and a display object whose pose rests moves nothing.
 */

/** The transform a container gets: all containers are written one after the other. */
const transform = new Matrix();

/** Every container that a display object holds, so that a second one refuses it. */
const HELD = new WeakSet<Container>();

/**
 * The followed and the attached containers of one display object.
 *
 * @example
 * const links = new Links(model, view);
 * links.follow(model.bones.names.indexOf('hand'), sword);
 * links.move(engine.state);
 */
export class Links {
    /** Every container, in the order it was added. */
    readonly items: Link[] = [];
    readonly #model: SkeletonModel;
    readonly #view: SkeletonView;
    /** What draws attached containers between the slots, once its code is loaded and one is attached. */
    #inserts: ViewInserts | undefined;
    /** True while attached containers wait for that code. */
    #waits = false;
    /** The version of the pose the containers were moved for, and whether one was added since. */
    #seen = 0;
    #fresh = false;
    /** The pose of the last move, or undefined before the first one and after {@link clear}. */
    #state: PoseState | undefined;
    readonly #onGone = (container: Container): void => this.#drop(container, false);

    /** @param view The view of the display object. Its container is a child of that object. */
    constructor(model: SkeletonModel, view: SkeletonView) {
        this.#model = model;
        this.#view = view;
        // a container that the game takes out of the view, or gives another parent, is let go of
        view.container.on('childRemoved', (child: Container) => this.#drop(child, !child.destroyed));
    }

    /** Makes a container follow a bone from the next update on. */
    follow(bone: number, container: Container): void {
        this.#check(container);
        this.#add({ container, bone, slot: -1, followAttachment: false, followColor: false, fresh: true });
    }

    /**
     * Attaches a container to a slot: it follows the bone of the slot, and it is drawn at the
     * place of the slot once the code for attached containers is loaded. It is hidden until then.
     */
    attach(slot: number, container: Container, options: AttachOptions = {}): void {
        const model = this.#model;
        const taken = this.items.some((item) => item.slot === slot);

        this.#check(container);
        if (taken) {
            throw new MarrowError(
                'invalid-option',
                `A container is attached to the slot "${model.slots.names[slot]}" already.`,
                {
                    fix: 'Detach that container first, or put both into one container: a slot holds one.',
                },
            );
        }
        this.#add({
            container,
            bone: +(model.slots.bones[slot] as number),
            slot,
            followAttachment: options.followAttachment === true,
            followColor: options.followColor === true,
            fresh: true,
        });
        container.visible = false;
        this.#waits = true;
        // a skeleton at rest gets no update that shows the container once the code is there
        if (attachCode() === undefined) void loadAttachCode().then(() => this.#state && this.move(this.#state));
        this.#settle();
    }

    /**
     * Lets go of a container. An attached one leaves the display list and is visible again.
     *
     * @param attached Which kind of container to let go of: an attached one, or one that follows a bone.
     */
    release(container: Container, attached: boolean): void {
        const item = this.items.find((held) => held.container === container);

        if (item !== undefined && item.slot >= 0 === attached) this.#drop(container, true);
    }

    /**
     * Moves the containers whose bones moved since the call before, and brings the alpha of the
     * attached ones in line with their slots. A display object calls it after every pose.
     */
    move(state: PoseState): void {
        const { items } = this;
        const seen = this.#seen;

        this.#state = state;
        if (this.#waits) this.#settle();
        if (state.version === seen && !this.#fresh) return;
        for (let i = 0; i < items.length; i++) {
            const item = items[i];

            if (item === undefined) continue;
            const moved = item.fresh || isNewer(+(state.boneStamps[item.bone] as number), seen);

            // an attached container shows once the code that draws it between the slots has it
            if (item.slot >= 0 && (moved || isNewer(+(state.slotStamps[item.slot] as number), seen))) {
                this.#inserts?.show(item, state);
            }
            if (moved) place(item.container, state.world, item.bone * WORLD_STRIDE);
            item.fresh = false;
        }
        this.#seen = state.version;
        this.#fresh = false;
    }

    /**
     * Lets go of every container, before the display object is destroyed.
     *
     * @param options The options of that `destroy`. With `children` the attached containers are
     * destroyed too, as the children of the display object are.
     */
    clear(options?: DestroyOptions): void {
        const items = this.items.splice(0);

        this.#inserts?.clear();
        this.#waits = false;
        this.#state = undefined;
        for (const { container, slot } of items) {
            container.off('destroyed', this.#onGone);
            HELD.delete(container);
            if (slot < 0) continue;
            if (options === true || (options !== false && options?.children)) container.destroy(options);
            else container.visible = true;
        }
    }

    /** Hands the attached containers to the code that draws them between the slots, once that code is there. */
    #settle(): void {
        const code = attachCode();

        if (code === undefined) return;
        this.#waits = false;
        this.#inserts ??= code.createInserts(this.#view);
        for (const item of this.items) {
            if (item.slot < 0 || this.#inserts.containers.includes(item.container)) continue;
            this.#inserts.add(item.slot, item.container);
            item.fresh = true;
            this.#fresh = true;
        }
    }

    #add(item: Link): void {
        this.items.push(item);
        HELD.add(item.container);
        item.container.on('destroyed', this.#onGone);
        this.#fresh = true;
    }

    /** Forgets a container. One that was destroyed has left the display list on its own. */
    #drop(container: Container, alive: boolean): void {
        const index = this.items.findIndex((item) => item.container === container);
        const item = this.items[index];

        if (item === undefined) return;
        this.items.splice(index, 1);
        HELD.delete(container);
        container.off('destroyed', this.#onGone);
        if (item.slot < 0) return;
        this.#inserts?.remove(container);
        if (alive) container.visible = true;
    }

    /**
     * Throws a `MarrowError` for a container that a display object holds already: this one or
     * another one. Throws for a container that the display object is inside of, too.
     */
    #check(container: Container): void {
        const { slots, bones } = this.#model;
        const held = this.items.find((item) => item.container === container);

        // as a child of its own child, Pixi would walk the two in a circle until the stack is full
        for (let node: Container | null = this.#view.container; node !== null; node = node.parent) {
            if (node !== container) continue;
            throw new MarrowError('invalid-option', 'The container is the display object or holds it.', {
                fix: 'Pass a container that the display object is not inside of.',
            });
        }
        if (held === undefined) {
            if (!HELD.has(container)) return;
            throw new MarrowError('invalid-option', 'Another display object holds the container already.', {
                fix: 'Call detach or unfollow of that object with the container first.',
            });
        }
        const attached = held.slot >= 0;
        const where = attached
            ? `attached to the slot "${slots.names[held.slot]}"`
            : `following the bone "${bones.names[held.bone]}"`;

        throw new MarrowError('invalid-option', `The container is ${where} already.`, {
            fix: attached ? 'Call detach with the container first.' : 'Call unfollow with the container first.',
        });
    }
}

/**
 * Gives a container the transform of a bone, in the space of the display object. The y axis of
 * the bone is turned around, as in the official runtime: a container on a bone that is not
 * rotated stands upright.
 */
function place(container: Container, world: Float64Array, at: number): void {
    transform.set(
        +(world[at] as number),
        +(world[at + 2] as number),
        -+(world[at + 1] as number),
        -+(world[at + 3] as number),
        +(world[at + 4] as number),
        +(world[at + 5] as number),
    );
    container.setFromMatrix(transform);
}
