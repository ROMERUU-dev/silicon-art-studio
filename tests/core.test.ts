import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  checkGrid, countCells, drcCleanup, fillHoles, imageToMask, largestSolidSquare, newMask, pixelate,
  removeIslands, toRects, trim, type Mask,
} from '../src/core/engine';
import { buildLayout, real8, sanitizeName, writeGds, writeLef, writeSvg } from '../src/core/export';
import { getLayer, getPdk, noFillLayers, PDKS, safePixel, snapDown } from '../src/core/pdk';
import { run } from '../src/core/pipeline';

function maskFrom(rows: string[]): Mask {
  const m = newMask(rows[0].length, rows.length);
  rows.forEach((row, y) => [...row].forEach((ch, x) => (m.data[y * m.w + x] = ch === '#' ? 1 : 0)));
  return m;
}

function show(m: Mask): string[] {
  const out: string[] = [];
  for (let y = 0; y < m.h; y++) out.push([...m.data.subarray(y * m.w, (y + 1) * m.w)].map((v) => (v ? '#' : '.')).join(''));
  return out;
}

/** Deterministic pseudo-random mask for property-style checks. */
function noise(w: number, h: number, seed: number, fill = 0.5): Mask {
  const m = newMask(w, h);
  let s = seed >>> 0;
  for (let i = 0; i < m.data.length; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    m.data[i] = s / 2 ** 32 < fill ? 1 : 0;
  }
  return m;
}

/** A simple test image: opaque black disc on a transparent background. */
function disc(size: number) {
  const data = new Uint8Array(size * size * 4);
  const c = (size - 1) / 2, r = size * 0.4;
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++)
      if ((x - c) ** 2 + (y - c) ** 2 <= r * r) data[(y * size + x) * 4 + 3] = 255;
  return { width: size, height: size, data };
}

describe('mask and pixelation', () => {
  it('builds masks from alpha and luminance', () => {
    const img = { width: 2, height: 1, data: new Uint8Array([0, 0, 0, 255, 255, 255, 255, 255]) };
    expect([...imageToMask(img, 'alpha', 128).data]).toEqual([1, 1]);
    expect([...imageToMask(img, 'dark', 128).data]).toEqual([1, 0]);
    expect([...imageToMask(img, 'light', 128).data]).toEqual([0, 1]);
  });

  it('trims to the metal bounding box', () => {
    expect(show(trim(maskFrom(['....', '.##.', '.#..', '....'])))).toEqual(['##', '#.']);
  });

  it('pixelates by coverage and keeps the aspect ratio', () => {
    const m = pixelate(maskFrom(['##..', '##..', '....', '....']), 2);
    expect(show(m)).toEqual(['#.', '..']);
    const wide = pixelate(newMask(200, 100), 50);
    expect([wide.w, wide.h]).toEqual([50, 25]);
  });
});

describe('cleanup', () => {
  it('merges corner-only contacts', () => {
    const out = drcCleanup(maskFrom(['#.', '.#']), { minIslandCells: 1, fillHolesCells: 0 });
    expect(show(out)).toEqual(['##', '##']);
  });

  it('removes small islands and fills small holes', () => {
    expect(show(removeIslands(maskFrom(['#..##', '...##']), 2))).toEqual(['...##', '...##']);
    expect(show(fillHoles(maskFrom(['###', '#.#', '###']), 1))).toEqual(['###', '###', '###']);
    expect(show(fillHoles(maskFrom(['###', '#..', '###']), 5))).toEqual(['###', '#..', '###']);
  });

  it('leaves no corner contacts or undersized islands on random input', () => {
    for (const a of [1, 4, 9])
      for (let seed = 1; seed <= 40; seed++) {
        const out = drcCleanup(noise(40, 30, seed * 7 + a, 0.2 + (seed % 5) * 0.1), { minIslandCells: a, fillHolesCells: 0 });
        const v = checkGrid(out, { minWidthCells: 1, minSpaceCells: 1, minIslandCells: a });
        expect(v, `a=${a} seed=${seed}`).toEqual({ diagonal: 0, narrow: 0, tightGap: 0, smallIsland: 0 });
      }
  });

  it('reports width and spacing violations when the pixel is below the rule', () => {
    const v = checkGrid(maskFrom(['#.#', '#.#', '#.#']), { minWidthCells: 2, minSpaceCells: 2, minIslandCells: 1 });
    expect(v.narrow).toBe(6);
    expect(v.tightGap).toBe(3);
  });

  it('does not touch a mask that is already clean', () => {
    const clean = maskFrom(['####....', '####....', '........', '....####', '....####']);
    expect(show(drcCleanup(clean, { minIslandCells: 4, fillHolesCells: 0 }))).toEqual(show(clean));
  });
});

describe('rectangles', () => {
  it('cover the mask exactly, without overlaps', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const m = noise(37, 23, seed, 0.6);
      const paint = new Uint8Array(m.w * m.h);
      for (const r of toRects(m))
        for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) paint[y * m.w + x]++;
      expect([...paint]).toEqual([...m.data]);
    }
  });

  it('merges a solid block into one rectangle', () => {
    expect(toRects(maskFrom(['###', '###']))).toEqual([{ x: 0, y: 0, w: 3, h: 2 }]);
  });

  it('finds the largest solid square', () => {
    expect(largestSolidSquare(maskFrom(['####.', '####.', '####.', '.....']))).toBe(3);
  });
});

describe('pdk data', () => {
  it('has consistent layers and defaults', () => {
    for (const pdk of PDKS) {
      expect(pdk.layers.some((l) => l.name === pdk.defaultLayer)).toBe(true);
      for (const l of pdk.layers) {
        expect(l.minWidth).toBeGreaterThan(0);
        expect(l.wideSpace).toBeGreaterThanOrEqual(l.minSpace);
        expect(safePixel(l)).toBeGreaterThanOrEqual(l.minWidth);
      }
    }
  });

  it('picks fill-block markers for the art layer and the metals above it', () => {
    const sky = getPdk('sky130'), ihp = getPdk('sg13g2'), gf = getPdk('gf180mcu');
    expect(noFillLayers(sky, getLayer(sky, 'met4'))).toEqual([[112, 4], [117, 4]]);
    expect(noFillLayers(sky, getLayer(sky, 'met1')).length).toBe(5);
    expect(noFillLayers(ihp, getLayer(ihp, 'TopMetal1'))).toEqual([[126, 23], [134, 23]]);
    expect(noFillLayers(gf, getLayer(gf, 'Metal2'))).toEqual([[152, 5]]);
  });

  it('snaps down to the manufacturing grid', () => {
    expect(snapDown(0.3049, 0.005)).toBeCloseTo(0.3, 9);
    expect(snapDown(0.3, 0.005)).toBeCloseTo(0.3, 9);
    expect(snapDown(0.001, 0.005)).toBeCloseTo(0.005, 9);
  });
});

/** Minimal GDSII reader used to check the writer independently of its own helpers. */
function readGds(bytes: Uint8Array) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const shapes: { layer: number; datatype: number; xy: number[] }[] = [];
  let name = '', units: number[] = [], cur: { layer: number; datatype: number; xy: number[] } | null = null;
  const real = (o: number) => {
    const b0 = v.getUint8(o);
    let m = 0;
    for (let i = 7; i >= 1; i--) m = (m + v.getUint8(o + i)) / 256;
    return (b0 & 0x80 ? -1 : 1) * m * 16 ** ((b0 & 0x7f) - 64);
  };
  let o = 0, ended = false;
  while (o < bytes.length) {
    const len = v.getUint16(o), type = v.getUint8(o + 2);
    expect(len).toBeGreaterThanOrEqual(4);
    expect(len % 2).toBe(0);
    if (type === 0x03) units = [real(o + 4), real(o + 12)];
    if (type === 0x06) name = new TextDecoder().decode(bytes.subarray(o + 4, o + len)).replace(/\0+$/, '');
    if (type === 0x08) cur = { layer: -1, datatype: -1, xy: [] };
    if (type === 0x0d && cur) cur.layer = v.getInt16(o + 4);
    if (type === 0x0e && cur) cur.datatype = v.getInt16(o + 4);
    if (type === 0x10 && cur) for (let p = o + 4; p < o + len; p += 4) cur.xy.push(v.getInt32(p));
    if (type === 0x11 && cur) { shapes.push(cur); cur = null; }
    if (type === 0x04) ended = true;
    o += len;
  }
  expect(ended).toBe(true);
  return { name, units, shapes };
}

describe('export', () => {
  it('encodes GDSII reals', () => {
    expect([...real8(1)]).toEqual([0x41, 0x10, 0, 0, 0, 0, 0, 0]);
    expect([...real8(0)]).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
    expect([...real8(1e-3)].slice(0, 4)).toEqual([0x3e, 0x41, 0x89, 0x37]);
    expect([...real8(1e-9)].slice(0, 4)).toEqual([0x39, 0x44, 0xb8, 0x2f]);
  });

  it('writes a readable GDS with the boundary and art on the right layers', () => {
    const pdk = getPdk('sky130'), layer = getLayer(pdk, 'met4');
    const mask = maskFrom(['##.', '##.', '..#']);
    const L = buildLayout(mask, 'demo', pdk, layer, 0.4, 0.4);
    const gds = readGds(writeGds(L, new Date(2026, 0, 1)));
    expect(gds.name).toBe('demo');
    expect(gds.units[0]).toBeCloseTo(1e-3, 12);
    expect(gds.units[1]).toBeCloseTo(1e-9, 18);
    expect(gds.shapes[0]).toEqual({ layer: 235, datatype: 4, xy: [0, 0, 2000, 0, 2000, 2000, 0, 2000, 0, 0] });
    const art = gds.shapes.slice(1);
    expect(art.every((s) => s.layer === 71 && s.datatype === 20)).toBe(true);
    // 2x2 block at the top-left, single cell at the bottom-right (y is flipped to point up).
    expect(art.map((s) => s.xy.slice(0, 2).concat(s.xy.slice(4, 6)))).toEqual([[400, 800, 1200, 1600], [1200, 400, 1600, 800]]);
  });

  it('writes LEF and SVG that match the layout size', () => {
    const pdk = getPdk('sg13g2'), layer = getLayer(pdk, 'TopMetal1');
    const L = buildLayout(maskFrom(['#']), 'art', pdk, layer, 2, 2);
    const lef = writeLef(L);
    expect(lef).toContain('MACRO art');
    expect(lef).toContain('SIZE 6.000 BY 6.000 ;');
    expect(lef).toContain('LAYER TopMetal1 ;');
    expect(writeSvg(L)).toContain('viewBox="0 0 6 6"');
  });

  it('sanitizes cell names', () => {
    expect(sanitizeName('my logo (v2).png')).toBe('my_logo_v2_png');
    expect(sanitizeName('9lives')).toBe('art_9lives');
    expect(sanitizeName('  ')).toBe('silicon_art');
  });
});

describe('pipeline', () => {
  const settings = { pdk: 'sky130', layer: 'met4', name: 'disc', mode: 'alpha' as const, threshold: 128, cols: 64, widthUm: 60, cleanup: true, fillHolesCells: 0, noFill: true };

  it('produces a legal, on-grid layout for a simple image', () => {
    const r = run(disc(256), settings);
    expect(r.pixelUm).toBeGreaterThanOrEqual(r.safePixelUm);
    expect(Math.round(r.pixelUm * 1000) % 5).toBe(0);
    expect(r.violations).toEqual({ diagonal: 0, narrow: 0, tightGap: 0, smallIsland: 0 });
    expect(r.layout.rects.length).toBeGreaterThan(0);
    expect(r.layout.noFill).toEqual([[112, 4], [117, 4]]);
    expect(r.density).toBeGreaterThan(0.6);
    expect(r.density).toBeLessThan(0.9);
    for (const [x0, y0, x1, y1] of r.layout.rects) {
      expect(x0 % 5 + y0 % 5 + x1 % 5 + y1 % 5).toBe(0);
      expect(x1 - x0).toBeGreaterThanOrEqual(300);
      expect(y1 - y0).toBeGreaterThanOrEqual(300);
      expect(x0).toBeGreaterThanOrEqual(r.layout.margin);
      expect(x1).toBeLessThanOrEqual(r.layout.widthNm - r.layout.margin);
    }
    if (process.env.GDS_OUT) writeFileSync(process.env.GDS_OUT, writeGds(r.layout));
  });

  it('limits the columns instead of going below the legal pixel size', () => {
    const r = run(disc(256), { ...settings, layer: 'met5', cols: 120, widthUm: 60 });
    expect(r.limited).toBe(true);
    expect(r.cols).toBe(37);
    expect(r.pixelUm).toBeGreaterThanOrEqual(1.6);
    expect(r.violations).toEqual({ diagonal: 0, narrow: 0, tightGap: 0, smallIsland: 0 });
    expect(r.warnings.some((w) => w.includes('Limited to 37 columns'))).toBe(true);
    expect(countCells(r.mask)).toBeGreaterThan(0);
  });

  it('reports violations when cleanup is off and the pixel is too small', () => {
    const r = run(disc(256), { ...settings, layer: 'met5', cols: 120, widthUm: 60, cleanup: false });
    expect(r.limited).toBe(false);
    expect(r.pixelUm).toBeLessThan(r.safePixelUm);
    expect(r.warnings.some((w) => w.includes('below'))).toBe(true);
  });

  it('warns when nothing is left', () => {
    const empty = { width: 4, height: 4, data: new Uint8Array(64) };
    expect(run(empty, settings).warnings[0]).toContain('No metal');
  });
});
