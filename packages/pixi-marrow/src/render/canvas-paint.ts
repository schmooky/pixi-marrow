import { type Bounds, type Renderer, ViewContainer } from 'pixi.js';
import { i32 } from '../geometry/read';
import type { PoseState } from '../pose/state';
import type { CanvasCode, CanvasPaintOptions } from './canvas-code';
import { CANVAS_PIPE, linkCanvasPipe } from './canvas-pipe';
import type { TintedCopy } from './canvas-tint';
import { isCanvas } from './context-watch';
import { type PosePass, poseEntries } from './pose-pass';
import { type Template, templateBytes } from './template';
import type { VisibleList } from './visible';

/*
 * The canvas mode: how a view draws on the Canvas renderer of Pixi. That renderer has a 2D
 * context and no shader, no vertex buffer and no pipe for meshes. So the view keeps its vertex
 * ranges on the CPU, as in the other modes, and a pipe of its own draws them with `drawImage`
 * when Pixi runs the instructions, see `canvas-pipe.ts` and `canvas-draw.ts`.
 *
 * Nothing is uploaded and nothing is batched. The pose core, the list of visible slots and the
 * vertex ranges are the ones of the other modes.
 */

/**
 * What a body does when Pixi is about to draw it. On the Canvas renderer the pipe of the canvas
 * mode goes into the renderer. Another renderer has no such pipe: the view is told, and it
 * changes to a mode of the GPU before Pixi collects it.
 */
function link(this: CanvasBody | CanvasTail, renderer: Renderer): void {
    const { paint } = this;

    if (renderer === paint.linked) return;
    paint.linked = renderer;
    if (isCanvas(renderer)) linkCanvasPipe(renderer);
    else paint.options.gate.useCanvas(false);
}

/** The numbers {@link CanvasPaint.copyKeys} holds per entry. */
export const COPY_KEYS = 4;

/**
 * The display object of a skeleton in the canvas mode. Pixi hands it to the pipe of the canvas
 * mode, which draws the visible slots of its {@link paint} up to the first attached container.
 *
 * @example
 * const paint = new CanvasPaint({ container, gate, pages, model, seen, stats, measure });
 * console.log(paint.body.renderPipeId); // 'marrow-canvas'
 */
export class CanvasBody extends ViewContainer {
    override readonly renderPipeId: string = CANVAS_PIPE;
    /** Pixi reads it of every view. Nothing of the body is in a batch. */
    batched = false;
    readonly paint: CanvasPaint;
    /** The runs before the first attached container belong to the body. */
    readonly index = -1;

    constructor(paint: CanvasPaint) {
        super({ label: 'marrow-canvas' });
        this.paint = paint;
        this.onRender = link;
    }

    /** The bounds of the visible slots, in the space of the skeleton. */
    override get bounds(): Bounds {
        return this.paint.measure();
    }

    /** The bounds come from the view, so there is nothing to compute here. */
    protected override updateBounds(): void {}

    /** Tells Pixi that the vertices moved: it keeps the bounds of a view until then. */
    moved(): void {
        this.onViewUpdate();
    }
}

/**
 * What Pixi collects behind a container that is attached between two slots, in the canvas mode:
 * it draws the slots from that container up to the next one. See `attach-work.ts`.
 *
 * @example
 * const tail = paint.tail(0);
 * parent.addChildAt(tail, parent.getChildIndex(attached) + 1);
 */
export class CanvasTail extends ViewContainer {
    override readonly renderPipeId: string = CANVAS_PIPE;
    batched = false;
    readonly paint: CanvasPaint;
    /** Which attached container the tail follows, in draw order. */
    readonly index: number;

    constructor(paint: CanvasPaint, index: number) {
        super({ label: 'marrow-canvas-tail' });
        this.paint = paint;
        this.index = index;
    }

    /** The bounds of the skeleton: the slots of a tail can be anywhere in them. */
    override get bounds(): Bounds {
        return this.paint.measure();
    }

    protected override updateBounds(): void {}
}

/**
 * What a view draws with in the canvas mode: its display object, and what the pipe reads when it
 * draws. A view creates it when the Canvas renderer first draws it.
 *
 * @example
 * const paint = new CanvasPaint({ container, gate, pages, model, seen, stats, measure });
 * paint.pose(pass, template, state, seen);
 * paint.reindex(template, seen, indices);
 */
export class CanvasPaint {
    readonly body: CanvasBody;
    /** The vertex ranges and the pose of the last update. The pipe draws them. */
    template: Template | undefined;
    state: PoseState | undefined;
    /** Per entry, the tinted copy it drew last. */
    copies: (TintedCopy | undefined)[] = [];
    /** Per entry, what its copy was made for: the light color, the dark color, the sequence frame and the page image. */
    copyKeys: Int32Array = new Int32Array(0);
    readonly options: CanvasPaintOptions;
    /** The renderer that drew the view last. */
    linked: Renderer | undefined;
    private readonly tails: CanvasTail[] = [];

    constructor(options: CanvasPaintOptions) {
        this.options = options;
        this.body = new CanvasBody(this);
        this.body.visible = false;
        options.container.addChild(this.body);
    }

    /** The bounds of what is visible, from the view. */
    measure(): Bounds {
        return this.options.measure();
    }

    /**
     * Brings the vertex data of the visible entries in line with a pose, on the CPU. It keeps
     * the pose for the draw, because the polygon of a clip is placed when Pixi draws.
     */
    pose(pass: PosePass, template: Template, state: PoseState, seen: VisibleList): void {
        const { bones, hasDark } = this.options.model.slots;

        if (template !== this.template) {
            // the entries of another layout are other attachments
            this.copies = [];
            this.copyKeys = new Int32Array(template.attachments.length * COPY_KEYS).fill(-1);
        }
        this.template = template;
        this.state = state;
        poseEntries(pass, template, state, bones, hasDark, seen, undefined);
        if (pass.placed > 0) this.body.moved();
    }

    /**
     * Counts what the view draws for a new list of visible entries, and shows or hides the body.
     * The draw calls are the images of a frame in which every mesh bends: one per region and one
     * per triangle. The pipe writes the count of the frame it drew.
     *
     * @param indices The indices of the visible entries.
     */
    reindex(template: Template, seen: VisibleList, indices: number): void {
        const { stats } = this.options;
        const { list, count } = seen;
        let images = 0;

        for (let i = 0; i < count; i++) {
            const entry = i32(list, i);
            const triangles = (template.triangles[entry]?.length ?? 0) / 3;

            images += template.sources[entry] == null && triangles === 2 ? 1 : triangles;
        }
        this.body.visible = count > 0;
        stats.drawCalls = images;
        stats.maskDraws = 0;
        stats.indices = indices;
        stats.bufferBytes = templateBytes(template);
    }

    /** The tail behind an attached container, created on first use. */
    tail(index: number): CanvasTail {
        for (let k = this.tails.length; k <= index; k++) {
            const tail = new CanvasTail(this, k);

            tail.onRender = link;
            this.tails.push(tail);
        }
        const tail = this.tails[index];

        if (tail === undefined) throw new RangeError('no tail');

        return tail;
    }

    /** Shows the tails that draw: as many as attached containers, while the body draws. */
    showTails(count: number): void {
        this.tails.forEach((tail, k) => {
            tail.visible = this.body.visible && k < count;
        });
    }
}

/**
 * The code of the canvas mode. `canvas-code.ts` hands it out once this module is loaded.
 *
 * @example
 * const { canvasMode } = await import('./canvas-paint');
 * const paint = canvasMode.createPaint({ container, gate, pages, model, seen, stats, measure });
 */
export const canvasMode: CanvasCode = {
    createPaint: (options: CanvasPaintOptions): CanvasPaint => new CanvasPaint(options),
};
