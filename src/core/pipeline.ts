import {
  checkGrid, countCells, drcCleanup, imageToMask, largestSolidSquare, newMask, pixelate, pixelateLabels, quantize, trim,
  type GridRules, type Mask, type MaskMode, type Quantized, type RgbaImage, type Violations,
} from './engine';
import { buildLayout, type Layout } from './export';
import { getLayer, getPdk, noFillLayers, safePixel, snapDown, type LayerDef } from './pdk';

export interface Settings {
  pdk: string;
  /** Layer used in single-color mode. */
  layer: string;
  name: string;
  mode: MaskMode;
  threshold: number;
  /** Grid columns requested. */
  cols: number;
  /** Target art width in µm. */
  widthUm: number;
  cleanup: boolean;
  fillHolesCells: number;
  /** Draw fill-block markers so dummy metal is not placed over the art. */
  noFill: boolean;
  /** 1 = single layer from the mask mode; 2 to 4 = one metal layer per image color. */
  colors: number;
  /** Multicolor: layer name per palette entry (largest area first); '' skips that color. */
  assign: string[];
}

export interface Result {
  /** Union of all layers, used for size and density. */
  mask: Mask;
  layers: { layer: LayerDef; mask: Mask }[];
  /** Multicolor palette, largest area first (empty in single-color mode). */
  palette: [number, number, number][];
  layout: Layout;
  pixelUm: number;
  safePixelUm: number;
  /** Largest column count that keeps the pixel at or above the safe size for this width. */
  maxSafeCols: number;
  /** Columns actually used (may be lower than requested when cleanup limits them). */
  cols: number;
  limited: boolean;
  artWidthUm: number;
  artHeightUm: number;
  density: number;
  violations: Violations;
  warnings: string[];
}

let quantCache: { img: RgbaImage; threshold: number; colors: number; q: Quantized } | null = null;

function quantized(img: RgbaImage, threshold: number, colors: number): Quantized {
  if (quantCache && quantCache.img === img && quantCache.threshold === threshold && quantCache.colors === colors)
    return quantCache.q;
  const q = quantize(img, threshold, colors);
  quantCache = { img, threshold, colors, q };
  return q;
}

/** Default layer per color: start at `top` and walk down the stack. */
export function defaultAssign(pdkId: string, top: string, colors: number, skipFirst: boolean): string[] {
  const pdk = getPdk(pdkId);
  const from = pdk.layers.findIndex((l) => l.name === top);
  const stack = pdk.layers.slice(0, from + 1).reverse().map((l) => l.name);
  const out: string[] = [];
  let next = 0;
  for (let i = 0; i < colors; i++) {
    if (skipFirst && i === 0) { out.push(''); continue; }
    out.push(stack[Math.min(next++, stack.length - 1)]);
  }
  return out;
}

export function run(img: RgbaImage, s: Settings): Result {
  const pdk = getPdk(s.pdk);
  const multi = s.colors > 1;
  let palette: [number, number, number][] = [];

  // Which metal layers are in play decides the legal pixel size.
  let used: LayerDef[];
  let q: Quantized | null = null;
  let assign: string[] = [];
  if (multi) {
    q = quantized(img, s.threshold, s.colors);
    palette = q.palette;
    assign = palette.map((_, i) => s.assign[i] ?? '');
    used = [...new Set(assign.filter(Boolean))].map((n) => getLayer(pdk, n));
  } else {
    used = [getLayer(pdk, s.layer)];
  }
  used.sort((a, b) => pdk.layers.indexOf(a) - pdk.layers.indexOf(b));
  const ruleLayers = used.length ? used : [getLayer(pdk, s.layer)];

  const safe = Math.max(...ruleLayers.map(safePixel));
  const maxSafeCols = Math.max(1, Math.floor(s.widthUm / safe + 1e-9));
  // With cleanup on, never go below the pixel size that keeps 1-cell features legal.
  const limited = s.cleanup && s.cols > maxSafeCols;
  const cols = limited ? maxSafeCols : s.cols;

  let raw: { layer: LayerDef; mask: Mask }[];
  if (multi && q) {
    const grid = pixelateLabels(q, assign.map(Boolean), cols);
    raw = used.map((layer) => {
      const mask = newMask(grid.w, grid.h);
      for (let p = 0; p < grid.data.length; p++) {
        const l = grid.data[p];
        if (l >= 0 && assign[l] === layer.name) mask.data[p] = 1;
      }
      return { layer, mask };
    });
    if (!raw.length) raw = [{ layer: ruleLayers[0], mask: newMask(grid.w, grid.h) }];
  } else {
    raw = [{ layer: ruleLayers[0], mask: pixelate(trim(imageToMask(img, s.mode, s.threshold)), cols) }];
  }

  const gridW = raw[0].mask.w, gridH = raw[0].mask.h;
  const pixelUm = snapDown(s.widthUm / gridW, pdk.grid);
  const cells = (rule: number) => Math.max(1, Math.ceil(rule / pixelUm - 1e-9));

  const violations: Violations = { diagonal: 0, narrow: 0, tightGap: 0, smallIsland: 0 };
  const warnings: string[] = [];
  const layers = raw.map(({ layer, mask }) => {
    const rules: GridRules = {
      minWidthCells: cells(layer.minWidth),
      minSpaceCells: cells(layer.wideSpace),
      minIslandCells: layer.minArea > 0 ? Math.max(1, Math.ceil(layer.minArea / (pixelUm * pixelUm) - 1e-9)) : 1,
    };
    const clean = s.cleanup
      ? drcCleanup(mask, { minIslandCells: rules.minIslandCells, fillHolesCells: s.fillHolesCells })
      : mask;
    const v = checkGrid(clean, rules);
    violations.diagonal += v.diagonal;
    violations.narrow += v.narrow;
    violations.tightGap += v.tightGap;
    violations.smallIsland += v.smallIsland;
    if (layer.maxWidth !== undefined) {
      const solid = largestSolidSquare(clean) * pixelUm;
      if (solid > layer.maxWidth)
        warnings.push(`A solid area about ${solid.toFixed(1)} µm wide exceeds the ${layer.maxWidth} µm limit for metal without slots on ${layer.name}.`);
    }
    return { layer, mask: clean };
  });

  const union = newMask(gridW, gridH);
  for (const { mask } of layers) for (let p = 0; p < union.data.length; p++) if (mask.data[p]) union.data[p] = 1;
  const metal = countCells(union);

  const margin = Math.max(...ruleLayers.map((l) => l.wideSpace), pixelUm);
  const noFill = s.noFill ? noFillLayers(pdk, ruleLayers[0]) : [];
  const layout = buildLayout(layers, s.name, pdk, pixelUm, margin, noFill);

  const head: string[] = [];
  if (multi && !used.length) head.push('Every color is set to Skip. Assign at least one color to a metal layer.');
  else if (metal === 0) head.push('No metal left. Lower the threshold, switch the mask mode, or use fewer columns.');
  const names = ruleLayers.map((l) => l.name).join(', ');
  if (limited)
    head.push(`Limited to ${gridW} columns: at ${s.widthUm} µm wide, ${names} needs pixels of at least ${safe.toFixed(2)} µm. Make the art wider for more detail.`);
  if (!s.cleanup && pixelUm + 1e-9 < safe)
    head.push(`Pixel is ${pixelUm.toFixed(3)} µm, below the ${safe.toFixed(2)} µm needed on ${names}.`);
  const total = violations.diagonal + violations.narrow + violations.tightGap + violations.smallIsland;
  if (total > 0) head.push(`${total} grid violation(s) remain. Turn on DRC cleanup.`);
  warnings.unshift(...head);
  if (multi && used.length > 1)
    warnings.push('Each color is drawn on its own metal layer. How the layers look under a microscope depends on the process, so compare with photos of finished chips before relying on the contrast.');
  if (s.noFill)
    warnings.push('Fill-block markers cover the macro so dummy metal stays off the art. Large blocked areas lower metal density, so check the density rules of your shuttle.');
  for (const l of ruleLayers) if (l.note) warnings.push(`${l.name}: ${l.note}`);

  return {
    mask: union, layers, palette, layout, pixelUm, safePixelUm: safe,
    maxSafeCols, cols: gridW, limited,
    artWidthUm: gridW * pixelUm,
    artHeightUm: gridH * pixelUm,
    density: metal / (gridW * gridH),
    violations, warnings,
  };
}
