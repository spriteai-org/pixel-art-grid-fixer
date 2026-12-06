# Pixel Art Grid Fixer (`pixel-art-grid-fixer`)

A lightweight, MIT-licensed CLI utility that cleans up AI-generated or upscaled pixel art locally in one command: it **strips baked-in fake PNG gray/white checkerboard backgrounds**, **auto-detects the underlying art pixel grid period and offset**, **snaps blurry anti-aliased "mixels" down to a crisp 1× integer pixel grid**, and optionally **quantizes colors to a compact retro palette**.

Built and maintained by **[SpriteAI.io](https://spriteai.io/pixel-editor)** (independent from `sprite-ai.art` and `spriteai.art`).

---

## Why This Tool Exists

General-purpose AI image generators and screenshot exports routinely break pixel art in three predictable ways:

| Broken Artifact | What Goes Wrong in Game Engines | How `pixel-art-grid-fixer` Fixes It |
| --- | --- | --- |
| **Fake PNG checkerboard** | Gray/white squares baked into RGB pixels instead of real alpha transparency | Border-seeded flood fill detects alternating neutral checkerboard tiles and converts background to true `alpha = 0` without eating interior grays |
| **Mixels & non-uniform pixel sizes** | Upscaled 1024×1024 PNGs contain soft blurred edges and uneven 7 px / 9 px "pixels" | Edge-period autocorrelation detects the true grid stride (`scale`, `offsetX`, `offsetY`) and downsamples each cell by robust majority/median sampling to true 1× pixels |
| **Palette bloat & compression halos** | Thousands of near-duplicate anti-aliased fringe colors ruin palette swaps and `.aseprite` editing | Optional palette quantization (`--colors N`) merges fringe colors cleanly and snaps semi-transparent edge noise |

---

## Quick Start

Requires **Node.js 20+** (zero native C++ build dependencies).

```bash
# Clone and install
git clone https://github.com/spriteai-org/pixel-art-grid-fixer.git
cd pixel-art-grid-fixer

# Run automated tests
npm test

# Clean fake checkerboard + auto-detect grid + snap to crisp 1x pixel art
node bin/pixel-art-grid-fixer.mjs input.png -o output-clean.png --remove-checkerboard --auto-grid

# Fix grid + lock to a 16-color palette and output at 4x crisp integer scale
node bin/pixel-art-grid-fixer.mjs input.png -o output-16c.png --remove-checkerboard --auto-grid --colors 16 --upscale 4
```

---

## CLI Options

| Flag | Default | Description |
| --- | --- | --- |
| `-o, --output <path>` | `<input>.fixed.png` | Output PNG file path |
| `--remove-checkerboard` | `false` | Detect and remove border-connected fake gray/white PNG checkerboard backgrounds |
| `--auto-grid` | `true` | Automatically estimate pixel block size (`scale`) and sub-pixel grid offset (`offsetX`, `offsetY`) |
| `--scale <N>` | *(auto)* | Override detected pixel block size with an explicit integer (e.g., `8` for 8× upscaled sprites) |
| `--colors <N>` | *(off)* | Quantize opaque pixels to at most `N` representative colors (e.g., `16`, `32`) |
| `--alpha-threshold <0-255>` | `128` | Snap semi-transparent anti-aliased fringes to clean binary alpha (`0` or `255`) |
| `--upscale <N>` | `1` | Nearest-neighbor integer re-upscale after snapping to 1× (useful for previews) |

---

## How Grid Detection & Checkerboard Removal Work

1. **Border-seeded checkerboard removal:** Samples neutral gray/white alternating blocks along the outer image boundary, estimates the checkerboard cell size, and runs a connected flood fill strictly from the borders so gray armor, stone, or highlights inside the sprite stay untouched.
2. **Grid stride & phase estimation:** Computes horizontal and vertical color-transition gradients across opaque regions and scores candidate integer periods (`2..32 px`) plus phase offsets (`0..scale-1`) to locate the true underlying pixel lattice even on cropped images.
3. **Robust cell sampling:** Within each detected grid cell, ignores edge-bleed pixels near the cell boundary and picks the dominant interior color (with binary alpha snapping), eliminating blurry anti-aliased halos.
4. **Optional palette quantization:** Groups remaining RGB colors via median-cut / k-means clustering into an exact `N`-color palette suitable for Aseprite, Godot 4, Unity, and RPG Maker.

---

## Prefer Editing or Generating True Pixel Art in the Browser?

- **Edit & touch up `.aseprite` / PNG sprites free in Chrome or Chromebook (zero install, zero login):** [spriteai.io/pixel-editor](https://spriteai.io/pixel-editor)
- **Generate true grid-snapped pixel art (16–128 px grid, limited palette, zero anti-aliasing blur) from scratch:** [spriteai.io/sprite-sheet-generator](https://spriteai.io/sprite-sheet-generator)
- **Inspect frame alignment & baseline drift locally:** [SpriteAI.io Chrome Sprite Sheet Inspector](https://github.com/spriteai-org/sprite-sheet-inspector)

---

## FAQ

**Why does AI-generated pixel art often have a fake checkerboard background?**  
Many general image models learn transparency from web thumbnails that display gray-and-white checkerboards, so they paint literal gray/white squares into an opaque PNG instead of outputting an alpha channel.

**Will `--remove-checkerboard` erase gray pixels inside my character?**  
No. Removal is flood-filled only from outer border regions matching the alternating checkerboard pattern, leaving enclosed interior grays intact.

**How do I avoid mixels when creating new 2D game sprites from scratch?**  
Work directly on a locked integer pixel grid (16–128 px) with a restricted palette rather than downscaling high-resolution illustrations afterward. You can edit pixel art free in the browser at [spriteai.io/pixel-editor](https://spriteai.io/pixel-editor) or generate grid-locked sheets at [spriteai.io/sprite-sheet-generator](https://spriteai.io/sprite-sheet-generator).

---

## License

Released under the [MIT License](LICENSE).
