/*
 * Browser part of scripts/render/canvas-check.mjs: a game that draws the same rigs on the
 * Canvas renderer of Pixi and on WebGL.
 *
 * The page gets a few classes and nothing else: `Application`, `Container`, `Graphics`,
 * `RenderTexture` and `Sprite` of Pixi, and `MarrowSpine`. This file imports nothing, so the bundle of the page is the bundle of
 * a game, with its tree shaken, see scripts/render/game.js. The code of the canvas mode loads on
 * demand, and its pipe goes into the renderer when the renderer first draws a skeleton.
 *
 * Every case runs twice, each time on a page of its own: once with `preference: 'canvas'` and
 * once with `preference: 'webgl'`. Both runs step their rigs by the same fixed times. The check
 * compares the pictures of the same frames.
 *
 * The two pictures are never equal. WebGL draws triangles with a shader and samples the atlas
 * per pixel. The Canvas renderer has a 2D context: it draws an image per region and an image per
 * triangle of a mesh that bends, each under a clip path whose edge the browser smooths. So the
 * edges of a silhouette differ by a part of a pixel, and the inside differs by the rounding of
 * two samplers. scripts/render/canvas-check.mjs says how much is allowed.
 */

/** The width and the height of the canvas, in pixels. */
export const CANVAS_SIZE = 384;

/** The background of the canvas, opaque: the picture is what a player sees. */
const BACKGROUND = 0x406080;

/** The bytes of a pixel of the background, as a picture holds them. */
export const CANVAS_BACKGROUND = [0x40, 0x60, 0x80, 0xff];

/** The two renderers of a case. */
export const CANVAS_RENDERERS = ['canvas', 'webgl'];

const file = (path) => `/fixtures/canvas/${path}`;
const official = (version, rig, atlas) => ({
    skeleton: file(`${version}/${rig}.skel`),
    atlas: file(`${version}/${atlas}.atlas`),
});

/**
 * The cases. `files` are the skeleton and the atlas, `animation` plays in a loop from its start,
 * and `frames` are the steps of 1/30 second after which a picture is compared. `skin` is the
 * skin of a rig that shows nothing without one. `zoom` draws a rig that many times larger than
 * the canvas holds, so the canvas shows its middle: a rig that is much wider than high is
 * otherwise a few pixels high. `stage` names what else the case puts on the stage, see `STAGES`.
 *
 * `features` says what of the canvas mode the case is about. The check asks for what a run can
 * show of it: `clip` for an active clip, `tails` for containers that were placed between slots.
 */
export const CANVAS_CASES = [
    {
        id: 'spineboy-run',
        title: 'regions and meshes: spineboy runs',
        files: official('4.2', 'spineboy-pro', 'spineboy'),
        animation: 'run',
        frames: [0, 7, 15],
        features: ['meshes'],
    },
    {
        id: 'spineboy-pma',
        title: 'an atlas with premultiplied alpha: spineboy runs',
        files: official('4.2', 'spineboy-pro', 'spineboy-pma'),
        animation: 'run',
        frames: [0, 7, 15],
        features: ['meshes', 'pma'],
    },
    {
        id: 'spineboy-portal',
        title: 'a clipping attachment and additive slots: spineboy comes out of its portal',
        files: official('4.2', 'spineboy-pro', 'spineboy'),
        animation: 'portal',
        frames: [30, 38, 46],
        features: ['clip', 'blend'],
    },
    {
        id: 'raptor-walk',
        title: 'weighted meshes that bend: the raptor walks',
        files: official('4.2', 'raptor-pro', 'raptor'),
        animation: 'walk',
        frames: [0, 9, 20],
        features: ['meshes'],
    },
    {
        id: 'celestial-swing',
        title: 'slots that multiply: celestial circus swings',
        files: official('4.2', 'celestial-circus-pro', 'celestial-circus'),
        animation: 'swing',
        frames: [0, 12, 30],
        features: ['meshes', 'blend'],
    },
    {
        id: 'owl-idle',
        title: 'meshes with a deform timeline: the owl idles',
        files: official('4.2', 'owl-pro', 'owl'),
        animation: 'idle',
        frames: [0, 10, 25],
        features: ['meshes'],
    },
    {
        id: 'dragon-fly',
        title: 'regions of five pages, some rotated in the atlas: the dragon flies',
        files: official('4.2', 'dragon-ess', 'dragon'),
        animation: 'flying',
        frames: [0, 6, 14],
        features: [],
    },
    {
        id: 'powerup-bounce',
        title: 'additive slots: the power-up bounces',
        files: official('4.2', 'powerup-pro', 'powerup'),
        animation: 'bounce',
        frames: [0, 8, 20],
        features: ['blend'],
    },
    {
        id: 'goblin-walk',
        title: 'a skin: the goblin walks',
        files: official('4.2', 'goblins-pro', 'goblins'),
        animation: 'walk',
        skin: 'goblin',
        frames: [0, 8, 16],
        features: ['meshes'],
    },
    {
        id: 'raptor-43',
        title: 'a skeleton of Spine 4.3: the raptor walks',
        files: official('4.3', 'raptor-pro', 'raptor'),
        animation: 'walk',
        frames: [0, 9, 20],
        features: ['meshes'],
    },
    {
        id: 'spineboy-41',
        title: 'a skeleton of Spine 4.1: spineboy runs',
        files: official('4.1', 'spineboy-pro', 'spineboy'),
        animation: 'run',
        frames: [0, 7, 15],
        features: ['meshes'],
    },
    {
        id: 'bzzz-wild',
        title: 'a symbol of a slot game, from an AVIF page: the wild wins',
        files: { skeleton: file('bzzz/animation_wild.skel'), atlas: file('bzzz/symbols.atlas') },
        animation: 'win',
        frames: [0, 10, 24],
        features: ['blend'],
    },
    {
        id: 'tint',
        title: 'a tint and an alpha of the skeleton and of two slots',
        files: official('4.2', 'spineboy-pro', 'spineboy'),
        animation: 'run',
        frames: [0, 7, 15],
        stage: 'tint',
        features: ['meshes', 'tint'],
    },
    {
        id: 'nested',
        title: 'a skeleton inside a container that is turned, mirrored, tinted and faded, between two shapes',
        files: official('4.2', 'spineboy-pro', 'spineboy'),
        animation: 'run',
        frames: [0, 7, 15],
        stage: 'nested',
        features: ['meshes', 'tint'],
    },
    {
        id: 'attach',
        title: 'a shape and a skeleton attached between the slots of a skeleton',
        files: official('4.2', 'spineboy-pro', 'spineboy'),
        animation: 'run',
        frames: [0, 7, 15],
        stage: 'attach',
        features: ['meshes', 'tails'],
    },
    {
        id: 'mask',
        title: 'a skeleton below a container that fades, behind a mask of a shape, as a symbol of a reel is',
        files: official('4.2', 'spineboy-pro', 'spineboy'),
        animation: 'run',
        frames: [0, 7, 15],
        stage: 'mask',
        features: ['meshes'],
    },
    {
        id: 'texture',
        title: 'a skeleton drawn into a render texture in every frame, and once with generateTexture',
        files: official('4.2', 'spineboy-pro', 'spineboy'),
        animation: 'run',
        frames: [0, 7, 15],
        stage: 'texture',
        features: ['meshes'],
    },
    {
        id: 'coin-dark',
        title: 'a dark color (tint black) and additive slots: the coin turns',
        files: official('4.2', 'coin-pro', 'coin'),
        animation: 'animation',
        frames: [0, 4, 8],
        features: ['blend', 'dark'],
    },
    {
        id: 'coin-pma',
        title: 'a dark color on an atlas with premultiplied alpha: the coin turns',
        files: official('4.2', 'coin-pro', 'coin-pma'),
        animation: 'animation',
        frames: [0, 4, 8],
        features: ['blend', 'dark', 'pma'],
    },
    {
        id: 'tank-drive',
        title: 'two hundred slots, a quarter of them with a dark color: the tank drives',
        files: official('4.2', 'tank-pro', 'tank'),
        animation: 'drive',
        frames: [0, 10, 24],
        zoom: 3,
        features: ['meshes', 'blend', 'dark'],
    },
];

/** The seconds of one step. */
const STEP = 1 / 30;

/** The share of the canvas a rig fills, by its longer side. */
const FILL = 0.8;

/** How long a run waits for a chunk, in milliseconds. */
const PATIENCE = 15_000;

/** Steps some rigs and renders after every step, as the ticker of a game does. */
function frames(app, spines, count) {
    for (let frame = 0; frame < count; frame++) {
        for (const spine of spines) spine.update(STEP);
        app.render();
    }
}

/** Renders frames that move nothing until something is true: a game goes on while a chunk loads. */
async function until(app, spines, done, what) {
    const started = performance.now();

    while (!done()) {
        if (performance.now() - started > PATIENCE) throw new Error(`timed out while waiting for ${what}`);
        for (const spine of spines) spine.update(0);
        app.render();
        await new Promise((next) => setTimeout(next, 4));
    }
}

/** The mode a rig must draw in on a renderer: the canvas mode on the Canvas renderer. */
const drawsAsAsked = (app, spine) => (spine.stats.renderMode === 'canvas') === (app.renderer.name === 'canvas');

/**
 * Puts a rig on the stage so that its setup pose fills the canvas. The bounds come from the
 * pose, which no renderer has a part in, so both runs place the rig at the same pixels.
 *
 * @param zoom How many times larger than that the rig is drawn, around its middle.
 */
function fit(parent, spine, zoom = 1) {
    spine.update(0);
    const bounds = spine.getLocalBounds();
    const scale = (zoom * FILL * CANVAS_SIZE) / Math.max(bounds.width, bounds.height, 1);

    spine.scale.set(scale);
    spine.position.set(
        CANVAS_SIZE / 2 - (bounds.x + bounds.width / 2) * scale,
        CANVAS_SIZE / 2 - (bounds.y + bounds.height / 2) * scale,
    );
    parent.addChild(spine);

    return { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height };
}

/**
 * What a case puts on the stage besides its rig. Each gets the kit and the rig, which is on
 * the stage and plays. It returns more rigs to step, and `placed`, which says whether its
 * containers are where they belong.
 */
const STAGES = {
    tint(_kit, hero) {
        hero.tint = 0x80c0ff;
        hero.alpha = 0.8;
        hero.slot('head').tint = 0xff6040;
        hero.slot('torso').alpha = 0.5;

        return {};
    },
    nested({ Container, Graphics, app }, hero) {
        const group = new Container();
        const behind = new Graphics().rect(40, 60, 200, 120).fill({ color: 0xffcc00, alpha: 0.9 });
        const before = new Graphics().circle(250, 280, 70).fill({ color: 0x20c060, alpha: 0.6 });

        // the turn, the mirror, the tint and the alpha all come from above the skeleton
        group.pivot.set(CANVAS_SIZE / 2, CANVAS_SIZE / 2);
        group.position.set(CANVAS_SIZE / 2, CANVAS_SIZE / 2);
        group.rotation = 0.35;
        group.scale.set(-0.9, 0.9);
        group.tint = 0xffd0a0;
        group.alpha = 0.85;
        app.stage.addChild(behind, group, before);
        group.addChild(hero);

        return {};
    },
    mask({ Container, Graphics, app }, hero) {
        const reel = new Container();
        const window = new Graphics().roundRect(120, 70, 170, 170, 30).fill(0xffffff);

        // the mask of a reel is a shape: a stencil on WebGL, a clip path on the Canvas renderer
        reel.alpha = 0.7;
        reel.mask = window;
        app.stage.addChild(reel);
        reel.addChild(window, hero);

        return {};
    },
    texture({ Container, Sprite, RenderTexture, app }, hero) {
        const holder = new Container();
        const target = RenderTexture.create({ width: CANVAS_SIZE, height: CANVAS_SIZE });
        const moving = new Sprite(target);
        const still = new Sprite();
        const render = app.render.bind(app);
        let taken = false;

        // the skeleton is on no stage: the renderer draws it into the texture, and a sprite shows that
        holder.addChild(hero);
        moving.alpha = 0.9;
        still.scale.set(0.35);
        still.position.set(8, 8);
        app.stage.addChild(moving, still);
        app.render = () => {
            app.renderer.render({ container: holder, target, clear: true });
            // one picture of the skeleton as it stands, once it draws in the mode of the renderer
            if (!taken && drawsAsAsked(app, hero)) {
                taken = true;
                still.texture = app.renderer.generateTexture({ target: holder, resolution: 1 });
            }
            render();
        };

        return { placed: () => taken };
    },
    async attach({ MarrowSpine, Graphics }, hero) {
        const coin = await MarrowSpine.load({
            skeleton: file('4.2/powerup-pro.skel'),
            atlas: file('4.2/powerup.atlas'),
            autoUpdate: false,
        });
        const badge = new Graphics().rect(-40, -90, 150, 70).fill({ color: 0xffcc00, alpha: 0.85 });

        coin.play('bounce', { loop: true });
        coin.scale.set(0.4);
        hero.attach('torso', coin);
        hero.attach('head', badge);

        return {
            spines: [coin],
            placed: () => coin.parent !== null && coin.visible && badge.parent !== null && badge.visible,
        };
    },
};

/** Bytes as base64, for the way out of the page. */
function base64(bytes) {
    let text = '';

    for (let at = 0; at < bytes.length; at += 0x8000) {
        text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
    }

    return btoa(text);
}

/**
 * Reads the canvas in the task that rendered it: the picture a player sees. `pixels` are the
 * RGBA bytes as base64, `png` is the same picture as a file.
 */
function picture(app, copy) {
    const context = copy.getContext('2d', { willReadFrequently: true });

    context.clearRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
    context.drawImage(app.canvas, 0, 0);

    return {
        pixels: base64(context.getImageData(0, 0, CANVAS_SIZE, CANVAS_SIZE).data),
        png: copy.toDataURL('image/png').split(',')[1],
    };
}

/**
 * Runs one case on one renderer and reports it. `frames` holds the pictures. `drew` is the mode
 * the rig drew in, `images` the draw calls of its last frame, `triangles` the triangles of that
 * frame, `clips` its active clips, and `warnings` what the page was warned of. `error` is what
 * the run threw, or null.
 *
 * @param shift Moves the rig by so many pixels to the right. The check proves with it that it sees a picture that is wrong.
 */
async function runCase(given, id, renderer, shift = 0) {
    const { Application, MarrowSpine, pixi } = given;
    const report = { id, asked: renderer, pixi, renderer: null, frames: [], warnings: [], error: null };
    const copy = document.createElement('canvas');
    const warn = console.warn;

    copy.width = CANVAS_SIZE;
    copy.height = CANVAS_SIZE;
    console.warn = (...parts) => {
        report.warnings.push(parts.join(' '));
        warn.apply(console, parts);
    };
    try {
        const plan = CANVAS_CASES.find((entry) => entry.id === id);

        if (!plan) throw new Error(`there is no case ${id}`);
        const app = new Application();

        await app.init({
            width: CANVAS_SIZE,
            height: CANVAS_SIZE,
            preference: renderer,
            background: BACKGROUND,
            antialias: false,
            resolution: 1,
            autoStart: false,
        });
        document.body.appendChild(app.canvas);
        report.renderer = app.renderer.name;
        const kit = { ...given, app };
        const hero = await MarrowSpine.load({ ...plan.files, autoUpdate: false });

        await hero.asset.optimized;
        if (plan.skin) hero.skin = plan.skin;
        hero.play(plan.animation, { loop: plan.animation !== 'portal' });
        report.bounds = fit(app.stage, hero, plan.zoom);
        hero.x += shift;
        const { spines = [], placed = null } = (await STAGES[plan.stage]?.(kit, hero)) ?? {};
        const all = [hero, ...spines];

        // the code of a mode, of a clip and of an attached container loads on demand
        await until(app, all, () => all.every((spine) => drawsAsAsked(app, spine)), 'the mode of the renderer');
        if (placed) await until(app, all, placed, 'the attached containers');
        if (plan.features.includes('clip')) {
            // the clip code loads when the animation first shows the clipping attachment
            frames(app, all, plan.frames[0]);
            await until(app, all, () => hero.stats.clips > 0, 'the code of the clip');
            hero.play(plan.animation, { loop: false });
            for (const spine of all) spine.update(0);
        }
        const last = Math.max(...plan.frames);

        for (let frame = 0; frame <= last; frame++) {
            // frame 0 is the pose as it stands, with what the stage set since the last update
            if (frame > 0) frames(app, all, 1);
            else {
                for (const spine of all) spine.update(0);
                app.render();
            }
            if (plan.frames.includes(frame)) report.frames.push({ frame, ...picture(app, copy) });
        }
        Object.assign(report, {
            drew: hero.stats.renderMode,
            images: hero.stats.drawCalls,
            triangles: hero.stats.indices / 3,
            clips: hero.stats.clips,
            placedContainers: placed ? placed() : null,
        });
    } catch (error) {
        report.error = String(error?.stack ?? error)
            .split('\n')
            .slice(0, 2)
            .join(' | ');
    } finally {
        console.warn = warn;
    }

    return report;
}

/**
 * The entry of the bundle calls this with the classes a game starts with. The check then asks
 * for a run with `window.canvasCheck.run(id, renderer, shift)`.
 *
 * @param kit `Application`, `Container`, `Graphics`, `RenderTexture` and `Sprite` of Pixi, `MarrowSpine`, and `pixi`, the version of Pixi.
 */
export function startCanvas(kit) {
    window.canvasCheck = { run: (id, renderer, shift) => runCase(kit, id, renderer, shift) };
}
