// Image -> Manhattan pixel mask -> DRC-oriented cleanup -> merged rectangles.
// Ported and extended from PNG-2-Layout (png2vlsi) by the same author.

export interface Mask {
  w: number;
  h: number;
  /** Row-major, 1 = metal. */
  data: Uint8Array;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type MaskMode = 'alpha' | 'dark' | 'light';

export interface RgbaImage {
  width: number;
  height: number;
  data: Uint8ClampedArray | Uint8Array;
}

export function newMask(w: number, h: number): Mask {
  return { w, h, data: new Uint8Array(w * h) };
}

export function cloneMask(m: Mask): Mask {
  return { w: m.w, h: m.h, data: m.data.slice() };
}

const at = (m: Mask, x: number, y: number): number =>
  x >= 0 && y >= 0 && x < m.w && y < m.h ? m.data[y * m.w + x] : 0;

/** True when the image has any pixel that is not fully opaque. */
export function hasTransparency(img: RgbaImage): boolean {
  const d = img.data;
  for (let i = 3; i < d.length; i += 4) if (d[i] < 250) return true;
  return false;
}

/**
 * Source-resolution mask.
 * alpha: metal where alpha >= threshold.
 * dark:  metal where the pixel is visible and its luminance <= threshold.
 * light: metal where the pixel is visible and its luminance >= threshold.
 */
export function imageToMask(img: RgbaImage, mode: MaskMode, threshold: number): Mask {
  const m = newMask(img.width, img.height);
  const d = img.data;
  const t = Math.max(0, Math.min(255, threshold));
  for (let i = 0, p = 0; p < m.data.length; i += 4, p++) {
    const a = d[i + 3];
    if (mode === 'alpha') {
      m.data[p] = a >= Math.max(1, t) ? 1 : 0;
      continue;
    }
    if (a < 128) continue;
    const lum = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
    m.data[p] = (mode === 'dark' ? lum <= t : lum >= t) ? 1 : 0;
  }
  return m;
}

/** Crop to the bounding box of the metal. Returns an empty 1x1 mask if nothing is set. */
export function trim(m: Mask): Mask {
  let x0 = m.w, y0 = m.h, x1 = -1, y1 = -1;
  for (let y = 0; y < m.h; y++)
    for (let x = 0; x < m.w; x++)
      if (m.data[y * m.w + x]) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  if (x1 < 0) return newMask(1, 1);
  const out = newMask(x1 - x0 + 1, y1 - y0 + 1);
  for (let y = 0; y < out.h; y++)
    out.data.set(m.data.subarray((y + y0) * m.w + x0, (y + y0) * m.w + x0 + out.w), y * out.w);
  return out;
}

/** Downsample to a cols x rows grid; a cell is metal when its coverage >= activation. */
export function pixelate(m: Mask, cols: number, activation = 0.5): Mask {
  cols = Math.max(1, Math.min(cols, m.w));
  const rows = Math.max(1, Math.min(m.h, Math.round((cols * m.h) / m.w)));
  // Summed-area table keeps this O(w*h) regardless of grid size.
  const W = m.w + 1;
  const sat = new Uint32Array(W * (m.h + 1));
  for (let y = 0; y < m.h; y++) {
    let run = 0;
    for (let x = 0; x < m.w; x++) {
      run += m.data[y * m.w + x];
      sat[(y + 1) * W + x + 1] = sat[y * W + x + 1] + run;
    }
  }
  const out = newMask(cols, rows);
  for (let r = 0; r < rows; r++) {
    const y0 = Math.floor((r * m.h) / rows);
    const y1 = Math.max(y0 + 1, Math.floor(((r + 1) * m.h) / rows));
    for (let c = 0; c < cols; c++) {
      const x0 = Math.floor((c * m.w) / cols);
      const x1 = Math.max(x0 + 1, Math.floor(((c + 1) * m.w) / cols));
      const sum = sat[y1 * W + x1] - sat[y0 * W + x1] - sat[y1 * W + x0] + sat[y0 * W + x0];
      out.data[r * cols + c] = sum / ((x1 - x0) * (y1 - y0)) >= activation ? 1 : 0;
    }
  }
  return out;
}

/** 4-connected components; returns label per cell (0 = empty) and the size of each label. */
export function components(m: Mask): { labels: Int32Array; sizes: number[] } {
  const labels = new Int32Array(m.w * m.h);
  const sizes: number[] = [0];
  const stack: number[] = [];
  for (let start = 0; start < m.data.length; start++) {
    if (!m.data[start] || labels[start]) continue;
    const id = sizes.length;
    let size = 0;
    labels[start] = id;
    stack.push(start);
    while (stack.length) {
      const p = stack.pop()!;
      size++;
      const x = p % m.w;
      const y = (p - x) / m.w;
      if (x > 0 && m.data[p - 1] && !labels[p - 1]) { labels[p - 1] = id; stack.push(p - 1); }
      if (x + 1 < m.w && m.data[p + 1] && !labels[p + 1]) { labels[p + 1] = id; stack.push(p + 1); }
      if (y > 0 && m.data[p - m.w] && !labels[p - m.w]) { labels[p - m.w] = id; stack.push(p - m.w); }
      if (y + 1 < m.h && m.data[p + m.w] && !labels[p + m.w]) { labels[p + m.w] = id; stack.push(p + m.w); }
    }
    sizes.push(size);
  }
  return { labels, sizes };
}

/** Remove islands smaller than minCells. */
export function removeIslands(m: Mask, minCells: number): Mask {
  if (minCells <= 1) return m;
  const { labels, sizes } = components(m);
  const out = cloneMask(m);
  for (let p = 0; p < out.data.length; p++) if (labels[p] && sizes[labels[p]] < minCells) out.data[p] = 0;
  return out;
}

/** Fill enclosed holes of up to maxCells cells (holes are 4-connected empty regions not touching the border). */
export function fillHoles(m: Mask, maxCells: number): Mask {
  if (maxCells <= 0) return m;
  const inv = newMask(m.w, m.h);
  for (let p = 0; p < m.data.length; p++) inv.data[p] = m.data[p] ? 0 : 1;
  const { labels, sizes } = components(inv);
  const border = new Set<number>();
  for (let x = 0; x < m.w; x++) { border.add(labels[x]); border.add(labels[(m.h - 1) * m.w + x]); }
  for (let y = 0; y < m.h; y++) { border.add(labels[y * m.w]); border.add(labels[y * m.w + m.w - 1]); }
  const out = cloneMask(m);
  for (let p = 0; p < out.data.length; p++) {
    const id = labels[p];
    if (id && !border.has(id) && sizes[id] <= maxCells) out.data[p] = 1;
  }
  return out;
}

/** Two cells touching only at a corner violate spacing; fill the 2x2 block to merge them. */
function closeDiagonals(m: Mask): boolean {
  let changed = false;
  const d = m.data;
  for (let y = 0; y + 1 < m.h; y++)
    for (let x = 0; x + 1 < m.w; x++) {
      const a = d[y * m.w + x], b = d[y * m.w + x + 1];
      const c = d[(y + 1) * m.w + x], e = d[(y + 1) * m.w + x + 1];
      if ((a && e && !b && !c) || (b && c && !a && !e)) {
        d[y * m.w + x] = d[y * m.w + x + 1] = d[(y + 1) * m.w + x] = d[(y + 1) * m.w + x + 1] = 1;
        changed = true;
      }
    }
  return changed;
}

function runLength(m: Mask, x: number, y: number, dx: number, dy: number): number {
  let n = 1;
  for (let cx = x - dx, cy = y - dy; at(m, cx, cy); cx -= dx, cy -= dy) n++;
  for (let cx = x + dx, cy = y + dy; at(m, cx, cy); cx += dx, cy += dy) n++;
  return n;
}

export interface CleanupOptions {
  /** Minimum island size in cells (from the min-area rule). */
  minIslandCells: number;
  /** Fill enclosed holes up to this many cells (0 = keep holes). */
  fillHolesCells: number;
}

/** Rules expressed in cells, for checking a grid whose pixel may be smaller than the rule. */
export interface GridRules {
  minWidthCells: number;
  minSpaceCells: number;
  minIslandCells: number;
}

/**
 * Cleanup for a grid whose pixel is already >= the width and spacing rules:
 * the only possible violations are corner-only contacts and undersized islands.
 * Closing corners only adds metal and removing a whole island cannot create a new
 * corner contact, so this always converges.
 */
export function drcCleanup(input: Mask, o: CleanupOptions): Mask {
  const m = fillHoles(cloneMask(input), o.fillHolesCells);
  while (closeDiagonals(m)) { /* repeat until stable */ }
  return removeIslands(m, o.minIslandCells);
}

export interface Violations {
  diagonal: number;
  narrow: number;
  tightGap: number;
  smallIsland: number;
}

/** Count grid-level violations against rules given in cells. */
export function checkGrid(m: Mask, o: GridRules): Violations {
  const v: Violations = { diagonal: 0, narrow: 0, tightGap: 0, smallIsland: 0 };
  const d = m.data;
  for (let y = 0; y + 1 < m.h; y++)
    for (let x = 0; x + 1 < m.w; x++) {
      const a = d[y * m.w + x], b = d[y * m.w + x + 1];
      const c = d[(y + 1) * m.w + x], e = d[(y + 1) * m.w + x + 1];
      if ((a && e && !b && !c) || (b && c && !a && !e)) v.diagonal++;
    }
  if (o.minWidthCells > 1)
    for (let y = 0; y < m.h; y++)
      for (let x = 0; x < m.w; x++)
        if (d[y * m.w + x] && (runLength(m, x, y, 1, 0) < o.minWidthCells || runLength(m, x, y, 0, 1) < o.minWidthCells))
          v.narrow++;
  if (o.minSpaceCells > 1) {
    const scan = (horizontal: boolean) => {
      const outer = horizontal ? m.h : m.w, inner = horizontal ? m.w : m.h;
      const idx = (oo: number, i: number) => (horizontal ? oo * m.w + i : i * m.w + oo);
      for (let oo = 0; oo < outer; oo++) {
        let i = 0;
        while (i < inner) {
          if (d[idx(oo, i)]) { i++; continue; }
          const s = i;
          while (i < inner && !d[idx(oo, i)]) i++;
          if (s > 0 && i < inner && i - s < o.minSpaceCells) v.tightGap++;
        }
      }
    };
    scan(true);
    scan(false);
  }
  if (o.minIslandCells > 1) {
    const { sizes } = components(m);
    for (let i = 1; i < sizes.length; i++) if (sizes[i] < o.minIslandCells) v.smallIsland++;
  }
  return v;
}

/** Greedy merge of cells into maximal rectangles (row run, then grow downwards). */
export function toRects(m: Mask): Rect[] {
  const used = new Uint8Array(m.w * m.h);
  const rects: Rect[] = [];
  for (let y = 0; y < m.h; y++)
    for (let x = 0; x < m.w; x++) {
      if (!m.data[y * m.w + x] || used[y * m.w + x]) continue;
      let w = 1;
      while (x + w < m.w && m.data[y * m.w + x + w] && !used[y * m.w + x + w]) w++;
      let h = 1;
      grow: while (y + h < m.h) {
        for (let tx = x; tx < x + w; tx++)
          if (!m.data[(y + h) * m.w + tx] || used[(y + h) * m.w + tx]) break grow;
        h++;
      }
      for (let yy = y; yy < y + h; yy++) used.fill(1, yy * m.w + x, yy * m.w + x + w);
      rects.push({ x, y, w, h });
    }
  return rects;
}

export function countCells(m: Mask): number {
  let n = 0;
  for (let p = 0; p < m.data.length; p++) n += m.data[p];
  return n;
}

/** Side of the largest solid square of metal, in cells (used for the max-width / slotting warning). */
export function largestSolidSquare(m: Mask): number {
  const prev = new Uint16Array(m.w + 1);
  const cur = new Uint16Array(m.w + 1);
  let best = 0;
  for (let y = 0; y < m.h; y++) {
    cur[0] = 0;
    for (let x = 0; x < m.w; x++) {
      const v = m.data[y * m.w + x] ? 1 + Math.min(prev[x], prev[x + 1], cur[x]) : 0;
      cur[x + 1] = v;
      if (v > best) best = v;
    }
    prev.set(cur);
  }
  return best;
}

// ------------------------------------------------------------ multicolor ----

export interface Quantized {
  width: number;
  height: number;
  /** Palette index per pixel, -1 where the pixel is transparent. Palette is sorted by area, largest first. */
  labels: Int8Array;
  palette: [number, number, number][];
}

/**
 * Reduce the visible pixels to at most `count` colors with median cut.
 * Deterministic: the same image always gives the same palette.
 */
export function quantize(img: RgbaImage, alphaThreshold: number, count: number): Quantized {
  const n = img.width * img.height;
  const d = img.data;
  const t = Math.max(1, Math.min(255, alphaThreshold));
  const visible: number[] = [];
  for (let p = 0; p < n; p++) if (d[p * 4 + 3] >= t) visible.push(p);

  // Median cut on a subsample keeps this fast on large images.
  const step = Math.max(1, Math.floor(visible.length / 60000));
  let boxes: number[][] = [[]];
  for (let i = 0; i < visible.length; i += step) boxes[0].push(visible[i]);
  const range = (box: number[], ch: number) => {
    let lo = 255, hi = 0;
    for (const p of box) { const v = d[p * 4 + ch]; if (v < lo) lo = v; if (v > hi) hi = v; }
    return hi - lo;
  };
  while (boxes.length < count) {
    let best = -1, bestCh = 0, bestScore = 0;
    boxes.forEach((box, i) => {
      for (let ch = 0; ch < 3; ch++) {
        const score = range(box, ch) * Math.sqrt(box.length);
        if (score > bestScore) { bestScore = score; best = i; bestCh = ch; }
      }
    });
    if (best < 0) break; // every box is a single color
    const box = boxes[best].slice().sort((a, b) => d[a * 4 + bestCh] - d[b * 4 + bestCh]);
    const lo = d[box[0] * 4 + bestCh], hi = d[box[box.length - 1] * 4 + bestCh];
    const mid = (lo + hi) / 2;
    let cut = box.findIndex((p) => d[p * 4 + bestCh] > mid);
    if (cut <= 0) cut = box.length >> 1;
    boxes.splice(best, 1, box.slice(0, cut), box.slice(cut));
  }
  boxes = boxes.filter((b) => b.length > 0);
  const centers = boxes.map((box) => {
    let r = 0, g = 0, b = 0;
    for (const p of box) { r += d[p * 4]; g += d[p * 4 + 1]; b += d[p * 4 + 2]; }
    return [r / box.length, g / box.length, b / box.length];
  });

  const raw = new Int8Array(n).fill(-1);
  const counts = new Array(centers.length).fill(0);
  for (const p of visible) {
    let best = 0, bestDist = Infinity;
    for (let c = 0; c < centers.length; c++) {
      const dr = d[p * 4] - centers[c][0], dg = d[p * 4 + 1] - centers[c][1], db = d[p * 4 + 2] - centers[c][2];
      const dist = dr * dr + dg * dg + db * db;
      if (dist < bestDist) { bestDist = dist; best = c; }
    }
    raw[p] = best;
    counts[best]++;
  }

  const order = centers.map((_, i) => i).filter((i) => counts[i] > 0).sort((a, b) => counts[b] - counts[a]);
  const remap = new Int8Array(centers.length).fill(-1);
  order.forEach((old, i) => (remap[old] = i));
  const labels = new Int8Array(n).fill(-1);
  for (const p of visible) labels[p] = remap[raw[p]];
  return {
    width: img.width, height: img.height, labels,
    palette: order.map((i) => [Math.round(centers[i][0]), Math.round(centers[i][1]), Math.round(centers[i][2])]),
  };
}

/**
 * Resample a label image onto a cols-wide grid over the bounding box of the selected labels.
 * A cell is used when selected labels cover at least `activation` of it; it then takes the
 * selected label with the largest share, so no cell ever belongs to two colors.
 */
export function pixelateLabels(q: Quantized, selected: boolean[], cols: number, activation = 0.5): { w: number; h: number; data: Int8Array } {
  let x0 = q.width, y0 = q.height, x1 = -1, y1 = -1;
  for (let y = 0; y < q.height; y++)
    for (let x = 0; x < q.width; x++) {
      const l = q.labels[y * q.width + x];
      if (l >= 0 && selected[l]) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  if (x1 < 0) return { w: 1, h: 1, data: new Int8Array([-1]) };
  const sw = x1 - x0 + 1, sh = y1 - y0 + 1;
  const w = Math.max(1, Math.min(cols, sw));
  const h = Math.max(1, Math.min(sh, Math.round((w * sh) / sw)));
  const out = new Int8Array(w * h).fill(-1);
  const tally = new Uint32Array(q.palette.length);
  for (let r = 0; r < h; r++) {
    const ya = y0 + Math.floor((r * sh) / h), yb = y0 + Math.max(Math.floor((r * sh) / h) + 1, Math.floor(((r + 1) * sh) / h));
    for (let c = 0; c < w; c++) {
      const xa = x0 + Math.floor((c * sw) / w), xb = x0 + Math.max(Math.floor((c * sw) / w) + 1, Math.floor(((c + 1) * sw) / w));
      tally.fill(0);
      let used = 0;
      for (let y = ya; y < yb; y++)
        for (let x = xa; x < xb; x++) {
          const l = q.labels[y * q.width + x];
          if (l >= 0 && selected[l]) { tally[l]++; used++; }
        }
      if (used / ((xb - xa) * (yb - ya)) < activation) continue;
      let best = 0;
      for (let l = 1; l < tally.length; l++) if (tally[l] > tally[best]) best = l;
      out[r * w + c] = best;
    }
  }
  return { w, h, data: out };
}
