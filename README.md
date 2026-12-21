# Silicon Art Studio

Turn any image into chip art, in your browser. Drop a PNG, pick a process and a metal layer, and download a GDS and a LEF that already respect the layer's width and spacing rules.

**[Open the app](https://romeruu-dev.github.io/silicon-art-studio/)** · [Try it with the sample image](https://romeruu-dev.github.io/silicon-art-studio/?sample&colors=3)

![Silicon Art Studio showing a three-color chip glyph split across met2, met3 and met4](docs/screenshot.png)

Nothing is uploaded. The image is processed locally and the files are generated on your machine.

## What it does

- **Three open PDKs:** SkyWater SKY130, IHP SG13G2 and GlobalFoundries GF180MCU, with the correct GDS layer/datatype for each metal.
- **Multicolor:** split an image into up to four colors and send each one to its own metal layer, or skip a color such as the background.
- **Legal by construction:** the pixel size never goes below what the chosen layer needs, so every one-pixel feature and one-pixel gap meets minimum width and spacing.
- **Cleanup that converges:** corner-only contacts are merged, islands below the minimum area are removed, and small holes can be filled.
- **Ready for place and route:** the GDS carries a prBoundary rectangle and the LEF declares a block macro of the same size with the art layer obstructed.
- **Stays visible:** optional fill-block markers keep automatic dummy-metal fill off the art layer and the metals above it.
- **Tiny Tapeout presets:** fit the art to a 1x1 or 2x2 tile and copy starter snippets for `config.json` and `project.v`.
- **Pre-checks while you edit:** pixel size, macro size, metal density, maximum solid width and remaining grid violations.

## How it works

1. The image becomes a mask from its transparency, its dark pixels or its light pixels. In multicolor mode it is reduced to a small palette with median cut instead.
2. The mask is resampled onto a grid; a cell is metal when at least half of it is covered.
3. Cleanup fixes what a pixel grid can get wrong: diagonal contacts and undersized islands.
4. Cells are merged into rectangles and written on the manufacturing grid (5 nm).

## Layers and rules

| PDK | Art layers | prBoundary | Fill block |
|---|---|---|---|
| SKY130 | met1 to met5 (68 to 72 / 20) | 235/4 | 62/24, 105/52, 107/24, 112/4, 117/4 |
| IHP SG13G2 | Metal1 to Metal5, TopMetal1 (126/0), TopMetal2 (134/0) | 189/4 | layer/23 |
| GF180MCU | Metal1 to Metal5 (34, 36, 42, 46, 81 / 0) | 0/0 | 152/5 |

Rule values come from the IHP Open PDK (`sg13g2.map`, `sg13g2_tech.lef`), the open_pdks Magic tech files for SKY130 and GF180MCU, and the SkyWater design rules. See [`src/core/pdk.ts`](src/core/pdk.ts).

## Limits

- The checks run on the pixel grid. They are a pre-check, not sign-off: run DRC in Magic or KLayout before you submit.
- Density rules depend on the shuttle and the surrounding design, so the app reports density and leaves the verdict to the sign-off flow.
- In multicolor mode the pixel size follows the strictest layer in use, so mixing a thick top metal with thin lower metals costs resolution.
- The Tiny Tapeout snippets are a starting point; compare them with the [silicon art guide](https://tinytapeout.com/guides/creating-silicon-art/).

## Development

```bash
npm install
npm run dev      # local server
npm test         # unit tests for the geometry and the GDS/LEF writers
npm run build    # static site in dist/
```

The core in `src/core` has no browser dependencies, so it can be reused from Node.

## Background

This is the browser version of [PNG-2-Layout](https://github.com/ROMERUU-dev/PNG-2-Layout), a desktop tool written in Python.

## License

MIT
