import type { Bounds, Container, Texture, TextureSource } from 'pixi.js';
import type { SkeletonModel } from '../model/model';
import { BatchBody } from './batch-body';
import type { BatchElement } from './batch-element';
import type { SlotLayout } from './batch-layout';
import { canvasCode, loadCanvasCode } from './canvas-code';
import type { CanvasPaint } from './canvas-paint';
import type { CoverTest } from './cover';
import type { DrawGate } from './gate';
import { loadMeshCode, meshCode, meshCodeState } from './mesh-code';
import type { MeshPaint } from './mesh-paint';
import { type ModeReason, modeFor, modeReason, type RenderMode } from './mode';
import type { DrawMode, ViewStats } from './stats';
import type { Template } from './template';
import type { VisibleList } from './visible';

/** What the paints of a view are created with. */
export interface ViewPaintsOptions {
    /** Where the meshes and the body go. It must hold nothing else. */
    readonly container: Container;
    /** The view, which is asked before every draw. */
    readonly gate: DrawGate;
    /** The texture source of every atlas page, in page order. */
    readonly pages: readonly TextureSource[];
    /** A texture of the skeleton, which Pixi asks every batch element for. */
    readonly texture: Texture;
    /** Whether a slot of the skeleton has a dark color. */
    readonly dark: boolean;
    /** The skeleton: its version, the blend modes and the bones of its slots. */
    readonly model: SkeletonModel;
    readonly seen: VisibleList;
    readonly cover: CoverTest;
    /** The counters of the view. */
    readonly stats: ViewStats;
    /** The bounds of what is visible. Pixi asks for them when it culls or measures. */
    readonly measure: () => Bounds;
    /** Whether the vertex shader of the mesh mode places the vertices from the bones where it can. */
    readonly gpu: boolean;
    /** Whether a view of the mesh mode with `gpu` draws instanced where it pays, where it can, or never. */
    readonly instancing: 'auto' | 'on' | 'off';
}

/**
 * What a view draws with in each of its modes: the buffers and meshes of the mesh mode, the
 * display object of the batched mode, and the one of the canvas mode. Each is created when the
 * view first draws in its mode, and is hidden and kept while the view draws in another one. A
 * view that only ever draws in one mode holds nothing of the others. The code of the mesh mode
 * and of the canvas mode loads on demand, see `mesh-code.ts` and `canvas-code.ts`.
 *
 * @example
 * const paints = new ViewPaints({ container, gate: view, pages, texture, dark, model, seen, cover, stats, measure, gpu });
 * const mode = paints.pick('auto', slots.plain, false);
 * if (mode !== undefined) paints.enter(mode, template, slots);
 * paints.body?.touch();
 */
export class ViewPaints {
    /** The buffers and meshes of the mesh mode. They exist once the view drew in it. */
    mesh: MeshPaint | undefined;
    /** The display object of the batched mode. It exists once the view drew in it. */
    body: BatchBody | undefined;
    /** The display object of the canvas mode. It exists once the view drew in it. */
    canvas: CanvasPaint | undefined;
    /** True while the Canvas renderer of Pixi is the one that drew the view last. */
    flat = false;
    /** The mode that draws at the moment. Before the view has drawn it is the batched mode. */
    mode: DrawMode;
    /** False until the view has drawn: nothing exists yet. */
    ready = false;
    /** Why the view should draw in the mode it should, which is not always {@link mode}. */
    reason: ModeReason = 'option';
    /**
     * True while the view should draw in a mode whose code is not loaded: the mesh mode or the
     * canvas mode. It draws in a batch until then, and nothing where a renderer cannot batch it.
     */
    waits = false;
    private readonly options: ViewPaintsOptions;

    /** Nothing is created yet: the first update of the view picks a mode and enters it. */
    constructor(options: ViewPaintsOptions) {
        this.options = options;
        this.mode = 'batched';
    }

    /**
     * Picks the mode for the option of the view, the vertices its skeleton has in a batch and
     * whether a renderer refused to batch it. Returns the mode to enter, or undefined when the
     * view draws in it already.
     *
     * A view that should draw with meshes before their code is loaded gets the batched mode, and
     * the code is asked for when nobody did so before. After a load that failed, a command asks
     * again and an update does not. The code of the canvas mode is asked for once: a load that
     * failed is tried again after a pause, see `canvas-code.ts`.
     */
    pick(choice: RenderMode, vertices: number, refused: boolean): DrawMode | undefined {
        const reason = modeReason(choice, vertices, refused, this.flat);
        const wanted = modeFor(choice, reason);

        this.reason = reason;
        this.waits = !this.arrived(wanted);
        if (this.waits && wanted === 'canvas') void loadCanvasCode();
        else if (this.waits && meshCodeState() === 'idle') void loadMeshCode();
        const mode = this.waits ? 'batched' : wanted;

        return mode !== this.mode || !this.ready ? mode : undefined;
    }

    /** Whether the code of a mode is loaded. The batched mode is in the root import. */
    private arrived(mode: DrawMode): boolean {
        return mode === 'batched' || (mode === 'mesh' ? meshCode() : canvasCode()) !== undefined;
    }

    /** True when the code the view waits for has arrived: its next update changes over. */
    get due(): boolean {
        return this.waits && this.arrived(this.flat ? 'canvas' : 'mesh');
    }

    /** The buffers and meshes of the mesh mode while the view draws in it. */
    get meshes(): MeshPaint | undefined {
        return this.mode === 'mesh' ? this.mesh : undefined;
    }

    /** The display object of the canvas mode while the view draws in it. */
    get flatPaint(): CanvasPaint | undefined {
        return this.mode === 'canvas' ? this.canvas : undefined;
    }

    /** Whether a layout needs a color per vertex: the mesh mode without a palette, which `gpu` has. */
    get vertexColors(): boolean {
        return this.mode === 'mesh' && !this.options.gpu;
    }

    /** The batch element of the view while it draws in the batched mode. */
    get element(): BatchElement | undefined {
        return this.mode === 'batched' ? this.body?.element : undefined;
    }

    /**
     * Starts to draw in a mode. What draws in the other modes is hidden. Pixi builds the
     * instructions of the render group again for it.
     *
     * @param slots Where the slots of the template keep their vertices in a batch.
     */
    enter(mode: DrawMode, template: Template, slots: SlotLayout): void {
        const { options } = this;
        const { container, seen, cover, pages, dark, model, measure, gpu, instancing, gate } = options;

        this.mode = mode;
        this.ready = true;
        if (this.canvas !== undefined) this.canvas.body.visible = false;
        if (mode !== 'mesh') this.mesh?.rest(template, seen, cover.skipped);
        if (mode === 'canvas') {
            if (this.body !== undefined) this.body.visible = false;
            // the view enters the canvas mode only once its code is loaded
            this.canvas ??= canvasCode()?.createPaint({
                container,
                gate,
                pages,
                model,
                seen,
                stats: options.stats,
                measure,
            });

            return;
        }
        if (mode === 'batched') {
            if (this.body === undefined) {
                this.body = new BatchBody({
                    gate: options.gate,
                    pages,
                    texture: options.texture,
                    seen,
                    cover,
                    model,
                    stats: options.stats,
                    template,
                    layout: slots,
                    measure,
                });
                container.addChild(this.body);
            }

            // the view shows the body with the next list of visible slots, unless that list is empty
            return;
        }
        if (this.body !== undefined) this.body.visible = false;
        if (this.mesh !== undefined) this.mesh.wake(template);
        // the view enters the mesh mode only once its code is loaded
        else {
            const paint = {
                container,
                template,
                pages,
                dark,
                model,
                measure,
                gpu,
                instancing,
                gate,
                stats: options.stats,
            };

            this.mesh = meshCode()?.createPaint(paint);
        }
    }

    /** Takes the vertex ranges of a new layout: the buffers of the mesh mode and the element of the batched mode. The canvas mode holds none. */
    relayout(template: Template, slots: SlotLayout): void {
        if (this.mode === 'mesh') this.mesh?.resize(template);
        this.body?.element.relayout(template, slots);
    }

    /** Frees the buffers, the meshes and the shaders of the mesh mode. The container frees the body. */
    destroy(): void {
        this.mesh?.destroy();
    }
}
