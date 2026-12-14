import { type Bounds, type Renderer, ViewContainer } from 'pixi.js';
import { BatchElement, type BatchElementOptions, PIPE_ID } from './batch-element';
import { GROUP_PAGES } from './batch-layout';
import { linkRenderer } from './batch-pipe';
import { isCanvas } from './context-watch';
import type { DrawGate } from './gate';
import type { ViewStats } from './stats';
import { type Template, templateBytes } from './template';

/** What a {@link BatchBody} is created with: what its element needs, and its bounds. */
export interface BatchBodyOptions extends Omit<BatchElementOptions, 'place'> {
    /** The bounds of what is visible. Pixi asks for them when it culls or measures. */
    readonly measure: () => Bounds;
}

/** Puts the pipe of the batched mode into the renderer that is about to draw a body. */
function link(this: BatchBody, renderer: Renderer): void {
    if (renderer === this.linked) return;
    this.linked = renderer;
    const flat = isCanvas(renderer);

    // the Canvas renderer has no batch for a skeleton: the view leaves the batch before Pixi collects it
    this.gate.useCanvas(flat);
    if (flat) return;
    linkRenderer(renderer);
    // a GPU that cannot sample the pages of one run in a batch: the view goes back to meshes before Pixi collects it
    if (renderer.limits.maxBatchableTextures < Math.min(this.element.pages.length, GROUP_PAGES)) {
        this.gate.refuseBatch();
    }
}

/**
 * The display object of a skeleton in the batched mode. It draws nothing itself: Pixi hands it to
 * the pipe of the batched mode, which puts its {@link element} into the batch of the render group.
 *
 * Before every render Pixi tells the body which renderer is about to draw. The body makes sure
 * that this renderer has the pipe, through `onRender`. It tells the view when that renderer is
 * the Canvas renderer, which draws a skeleton in a mode of its own.
 *
 * @example
 * const body = new BatchBody({ gate: view, pages, texture, seen, cover, model, stats, template, layout, measure });
 * container.addChild(body);
 * body.touch();
 */
export class BatchBody extends ViewContainer {
    override readonly renderPipeId: string = PIPE_ID;
    /** Pixi reads it of every view. The body always draws in a batch. */
    batched = true;
    /** The skeleton as the batcher sees it. */
    readonly element: BatchElement;
    /** The view of the skeleton, which is asked before every draw. */
    readonly gate: DrawGate;
    /** The renderer that drew the body last, which has the pipe. */
    linked: Renderer | null = null;
    private readonly measure: () => Bounds;

    constructor(options: BatchBodyOptions) {
        super({ label: 'marrow-batch' });
        this.gate = options.gate;
        this.measure = options.measure;
        this.element = new BatchElement({ ...options, place: this });
        this.onRender = link;
    }

    /** The bounds of the visible slots, in the space of the skeleton. */
    override get bounds(): Bounds {
        return this.measure();
    }

    /** Tells Pixi that the skeleton changed, so that it asks the pipe to write the batch. */
    touch(): void {
        this.onViewUpdate();
    }

    /**
     * Plans the runs for a new list of visible entries, shows or hides the body and counts what
     * it draws.
     *
     * @param shows Whether the skeleton draws. It has a visible entry then, and it does not wait for the code of another mode.
     *
     * @param empty Whether the list of visible entries is empty.
     * @param indices The indices of the visible entries.
     */
    reindex(template: Template, shows: boolean, empty: boolean, indices: number, stats: ViewStats): void {
        const { element } = this;
        const runs = element.plan();

        // A skeleton that shows nothing joins no batch. One that is in a batch stays there with
        // triangles without area: to leave would make Pixi build the instructions again
        this.visible = shows || (empty && this.visible && element.placed);
        // and it has no box then: Pixi must not add one without a point to the bounds of a parent
        this.measurable = !empty;
        stats.drawCalls = shows ? runs : 0;
        stats.maskDraws = 0;
        stats.indices = indices;
        stats.bufferBytes = templateBytes(template) + element.bytes;
    }

    /** The bounds come from the view, so there is nothing to compute here. */
    protected override updateBounds(): void {}
}
