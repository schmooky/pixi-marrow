/**
 * The clips in the root README. `preview` is a module of apps/site/src/previews, as `PREVIEWS` of
 * its runtime lists it. `capture --still` prints the controls of each scene.
 *
 * @typedef {{ at: number, press: string }} Press
 *   Presses the control named `press` under the canvas `at` ms after the recording starts: a
 *   choice, a chip or a switch, by its text.
 * @typedef {{ at: number, type: 'move' | 'down' | 'up' | 'click', x: number, y: number, steps?: number }} Pointer
 *   A pointer action `at` ms after the recording starts. `x`, `y` are fractions of the frame.
 * @typedef {{
 *   name: string,
 *   preview: string,
 *   frame: [number, number],
 *   duration: number,
 *   before?: string[],
 *   settle?: number,
 *   actions?: (Press | Pointer)[],
 *   clip?: { width?: number, fps?: number, quality?: number },
 * }} Scene
 *   `frame` is the CSS size of the page, in the shape of the preview. It records at twice that.
 *   `before` names controls to press before the recording, and `settle` is how many ms to wait
 *   after them. `clip` overrides the width (default the frame width), frame rate (30) and WebP
 *   quality (90, of 100) of the README clip, for a clip that changes many pixels.
 */

/** @type {Scene[]} */
export const SCENES = [
    // pixi-reels spins the reels of Bzzz, pixi-marrow draws every symbol
    {
        name: 'hero',
        preview: 'reels',
        frame: [760, 480],
        duration: 7000,
        settle: 600,
        clip: { fps: 24 },
    },
    {
        name: 'play',
        preview: 'play',
        frame: [640, 400],
        duration: 7000,
        actions: [
            { at: 600, press: 'win' },
            { at: 3800, press: 'landing' },
            { at: 5400, press: 'idle' },
        ],
    },
    {
        name: 'anatomy',
        preview: 'anatomy',
        frame: [760, 440],
        duration: 7000,
        before: ['attachments'],
        actions: [{ at: 3500, press: 'bones' }],
    },
    {
        name: 'vertices',
        preview: 'vertices',
        frame: [880, 460],
        duration: 6000,
        actions: [{ at: 3000, press: 'wing' }],
    },
    { name: 'timeline', preview: 'timeline', frame: [880, 520], duration: 6000 },
    {
        name: 'debug',
        preview: 'debug',
        frame: [760, 440],
        duration: 7000,
        before: ['meshTriangles'],
        actions: [
            { at: 300, press: 'win' },
            { at: 3600, press: 'overdraw' },
        ],
    },
    {
        name: 'placeholders',
        preview: 'placeholders',
        frame: [760, 440],
        duration: 6000,
        actions: [{ at: 300, press: 'win' }],
    },
    { name: 'rest', preview: 'fast', frame: [760, 470], duration: 6000, before: ['few play'], settle: 1500 },
    { name: 'pose', preview: 'pose', frame: [760, 440], duration: 6000 },
];
