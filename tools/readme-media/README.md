# readme-media

Records the clips in the root README. Each clip is a live preview of the docs site (`apps/site/src/previews/<name>.ts`). The tool mounts it with the runtime that the docs pages use, so a clip shows what the docs run.

The capture script serves this folder with Vite and opens each scene in headless Chrome at twice the frame size. It records the canvas with `canvas.captureStream()` and `MediaRecorder`, and encodes with ffmpeg. `Math.random` has a seed, so a new run records the same scene. The controls of a preview stay in the page out of the picture. A scene can press them before or during the recording (`before`, `actions`), and play pointer input.

## Requirements

- Google Chrome (or set `CHROME_PATH`)
- `ffmpeg` on `PATH`
- A build of the library: `pnpm build`
- The rigs in the public folder of the site: `pnpm --filter @pixi-marrow/site rigs`

## Usage

```bash
pnpm --filter @pixi-marrow/readme-media capture                # every scene in scenes.mjs
pnpm --filter @pixi-marrow/readme-media capture hero debug     # some scenes
pnpm --filter @pixi-marrow/readme-media capture --still        # one PNG per scene, and the controls of each
pnpm --filter @pixi-marrow/readme-media capture --no-gif       # MP4 only
pnpm --filter @pixi-marrow/readme-media capture --encode-only  # GIFs again from out/*.mp4
pnpm --filter @pixi-marrow/readme-media dev                    # open http://localhost:5173/?scene=hero
```

Output:

- `out/<name>.mp4`: twice the frame size at 60 fps, for release posts. The repo does not hold it.
- `.github/media/<name>.gif`: the copy for the README, 560 px wide at 20 fps by default. `GIF_WIDTH` and `GIF_FPS` change that, and `gif` in a scene changes it for one clip. Keep each one small: every new recording adds to the size of the repository.
