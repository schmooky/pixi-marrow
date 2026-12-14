import { Matrix, Point, type PointData } from 'pixi.js';
import type { PoseEngine } from '../pose/engine';
import { LOCAL_STRIDE, nextVersion, type PoseState, WORLD_STRIDE } from '../pose/state';
import type { MarrowNames } from './options';
import { finite } from './values';

const DEGREES = 180 / Math.PI;

/**
 * One bone of a display object: its pose next to its parent bone, to read and to write. It also
 * says where the bone is in the display object at the current time of the tracks.
 * `MarrowSpine.bone` hands it out, one object per bone.
 *
 * The local pose is the one the Spine editor shows, in Spine units, with the rotation in
 * degrees. A write takes effect with the next update. It stays until an animation that keys the
 * bone writes it again, which an animation that plays does in every update. That is what the
 * official runtime does with a write between two updates.
 *
 * The world values are for placing Pixi objects: they are in the space of the display object,
 * where y points down. They are those of the last update.
 *
 * @example
 * const head = hero.bone('head');
 * head.rotation += 15;
 * hero.update(0);
 * label.position.set(head.worldX, head.worldY);
 */
export class Bone<N extends MarrowNames = MarrowNames> {
    readonly name: N['bones'];
    readonly #engine: PoseEngine;
    readonly #state: PoseState;
    /** Where the local pose and the world transform of the bone start in the arrays of the pose. */
    readonly #local: number;
    readonly #world: number;
    readonly #index: number;

    /**
     * @internal
     * @param index The index of the bone in the skeleton.
     */
    constructor(engine: PoseEngine, index: number, name: N['bones']) {
        this.#engine = engine;
        this.#state = engine.state;
        this.#index = index;
        this.name = name;
        this.#local = index * LOCAL_STRIDE;
        this.#world = index * WORLD_STRIDE;
    }

    /** The position next to the parent bone. */
    get x(): number {
        return this.#read(0);
    }

    set x(value: number) {
        this.#write(0, 'x', value);
    }

    get y(): number {
        return this.#read(1);
    }

    set y(value: number) {
        this.#write(1, 'y', value);
    }

    /** The rotation next to the parent bone, in degrees, counter-clockwise as in the Spine editor. */
    get rotation(): number {
        return this.#read(2);
    }

    set rotation(value: number) {
        this.#write(2, 'rotation', value);
    }

    get scaleX(): number {
        return this.#read(3);
    }

    set scaleX(value: number) {
        this.#write(3, 'scaleX', value);
    }

    get scaleY(): number {
        return this.#read(4);
    }

    set scaleY(value: number) {
        this.#write(4, 'scaleY', value);
    }

    /** Where the bone is in the display object at the current time of the tracks. */
    get worldX(): number {
        return +(this.#pose().world[this.#world + 4] as number);
    }

    get worldY(): number {
        return +(this.#pose().world[this.#world + 5] as number);
    }

    /** The direction of the x axis of the bone in the display object, in degrees, clockwise on the screen as a Pixi `angle`. */
    get worldRotation(): number {
        const { world } = this.#pose();

        return Math.atan2(+(world[this.#world + 2] as number), +(world[this.#world] as number)) * DEGREES;
    }

    /** False while no active skin lists the bone: it is not posed then, and its world values are old. */
    get active(): boolean {
        return this.#pose().active[this.#index] === 1;
    }

    /**
     * The world transform as a Pixi matrix: it takes a point next to the bone, in Spine's
     * coordinates, to the space of the display object.
     *
     * @param out The matrix to write. A new one when left out.
     */
    worldMatrix(out: Matrix = new Matrix()): Matrix {
        const { world } = this.#pose();
        const at = this.#world;

        return out.set(
            +(world[at] as number),
            +(world[at + 2] as number),
            +(world[at + 1] as number),
            +(world[at + 3] as number),
            +(world[at + 4] as number),
            +(world[at + 5] as number),
        );
    }

    /**
     * Takes a point next to the bone, in Spine's coordinates for that bone, to the space of the
     * display object: the official `Bone.localToWorld`, with the pose of the last update. Pixi's
     * `toGlobal` of the display object takes the result on to the stage.
     *
     * @param out The point to write. A new one when left out.
     *
     * @example
     * const tip = hero.bone('sword').localToWorld({ x: 120, y: 0 });
     * spark.position.copyFrom(tip);
     */
    localToWorld(point: PointData, out: Point = new Point()): Point {
        const { world } = this.#pose();
        const at = this.#world;
        const { x, y } = point;

        return out.set(
            x * +(world[at] as number) + y * +(world[at + 1] as number) + +(world[at + 4] as number),
            x * +(world[at + 2] as number) + y * +(world[at + 3] as number) + +(world[at + 5] as number),
        );
    }

    /**
     * Takes a point in the space of the display object to the coordinates of the bone: the
     * official `Bone.worldToLocal` of the skeleton's Spine version, with the pose of the last
     * update. Pixi's `toLocal` of the display object brings a point from the stage first. A bone
     * scaled to 0 has no inverse, and the result is not finite then, as in the official runtime.
     *
     * @param out The point to write. A new one when left out.
     *
     * @example
     * const grip = hero.bone('hand').worldToLocal(hero.toLocal(event.global));
     */
    worldToLocal(point: PointData, out: Point = new Point()): Point {
        const { world } = this.#pose();
        const at = this.#world;
        const a = +(world[at] as number);
        const b = +(world[at + 1] as number);
        const c = +(world[at + 2] as number);
        const d = +(world[at + 3] as number);
        const det = a * d - b * c;
        const x = point.x - +(world[at + 4] as number);
        const y = point.y - +(world[at + 5] as number);

        // the two official formulas differ in their last bits: 4.3 divides once, 4.1 and 4.2 multiply by the inverse
        if (this.#state.model.version === '4.3') return out.set((x * d - y * b) / det, (y * a - x * c) / det);
        const inverse = 1 / det;

        return out.set(x * d * inverse - y * b * inverse, y * a * inverse - x * c * inverse);
    }

    /**
     * The pose state, after the engine caught up with its tracks. A skeleton that nothing draws
     * plays without a pose: its arrays hold the pose of the last update that posed.
     */
    #pose(): PoseState {
        this.#engine.catchUp();

        return this.#state;
    }

    #read(field: number): number {
        return +(this.#pose().local[this.#local + field] as number);
    }

    /** Writes one number of the local pose and marks the pose, so that the engine poses the skeleton with it. */
    #write(field: number, name: string, value: number): void {
        const state = this.#pose();

        // the text that names the bone is built for the error only: a write in every frame allocates nothing
        if (!Number.isFinite(value)) finite(`bone("${this.name}").${name}`, value);
        state.local[this.#local + field] = value;
        state.version = nextVersion(state.version);
    }
}
