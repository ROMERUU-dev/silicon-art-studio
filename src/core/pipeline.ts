import {
  checkGrid, countCells, drcCleanup, imageToMask, largestSolidSquare, pixelate, trim,
  type GridRules, type Mask, type MaskMode, type RgbaImage, type Violations,
} from './engine';
import { buildLayout, type Layout } from './export';
import { getLayer, getPdk, noFillLayers, safePixel, snapDown } from './pdk';

export interface Settings {
  pdk: string;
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
}

export interface Result {
  mask: Mask;
  layout: Layout;
  pixelUm: number;
  safePixelUm: number;
  /** Largest column count that keeps the pixel at or above the safe size for this width. */
  maxSafeCols: number;
  artWidthUm: number;
  artHeightUm: number;
  density: number;
  violations: Violations;
  warnings: string[];
  /** Columns actually used (may be lower than requested when cleanup limits them). */
  cols: number;
  limited: boolean;
  rules: GridRules;
}

export function run(img: RgbaImage, s: Settings): Result {
  const pdk = getPdk(s.pdk);
  const layer = getLayer(pdk, s.layer);
  const source = trim(imageToMask(img, s.mode, s.threshold));
  const safe = safePixel(layer);
  const maxSafeCols = Math.max(1, Math.floor(s.widthUm / safe + 1e-9));
  // With cleanup on, never go below the pixel size that keeps 1-cell features legal.
  const limited = s.cleanup && s.cols > maxSafeCols;
  const pixelated = pixelate(source, limited ? maxSafeCols : s.cols);
  const pixelUm = snapDown(s.widthUm / pixelated.w, pdk.grid);

  const cells = (rule: number) => Math.max(1, Math.ceil(rule / pixelUm - 1e-9));
  const rules: GridRules = {
    minWidthCells: cells(layer.minWidth),
    minSpaceCells: cells(layer.wideSpace),
    minIslandCells: layer.minArea > 0 ? Math.max(1, Math.ceil(layer.minArea / (pixelUm * pixelUm) - 1e-9)) : 1,
  };
  const mask = s.cleanup
    ? drcCleanup(pixelated, { minIslandCells: rules.minIslandCells, fillHolesCells: s.fillHolesCells })
    : pixelated;
  const violations = checkGrid(mask, rules);

  const margin = Math.max(layer.wideSpace, pixelUm);
  const layout = buildLayout(mask, s.name, pdk, layer, pixelUm, margin, s.noFill ? noFillLayers(pdk, layer) : []);

  const warnings: string[] = [];
  const metal = countCells(mask);
  if (metal === 0) warnings.push('No metal left. Lower the threshold, switch the mask mode, or use fewer columns.');
  if (limited)
    warnings.push(`Limited to ${pixelated.w} columns: at ${s.widthUm} µm wide, ${layer.name} needs pixels of at least ${safe.toFixed(2)} µm. Make the art wider for more detail.`);
  if (!s.cleanup && pixelUm + 1e-9 < safe)
    warnings.push(`Pixel is ${pixelUm.toFixed(3)} µm, below the ${safe.toFixed(2)} µm needed on ${layer.name}.`);
  const total = violations.diagonal + violations.narrow + violations.tightGap + violations.smallIsland;
  if (total > 0) warnings.push(`${total} grid violation(s) remain. Turn on DRC cleanup.`);
  if (layer.maxWidth !== undefined) {
    const solid = largestSolidSquare(mask) * pixelUm;
    if (solid > layer.maxWidth)
      warnings.push(`A solid area about ${solid.toFixed(1)} µm wide exceeds the ${layer.maxWidth} µm limit for metal without slots on ${layer.name}.`);
  }
  if (s.noFill)
    warnings.push('Fill-block markers cover the macro so dummy metal stays off the art. Large blocked areas lower metal density, so check the density rules of your shuttle.');
  if (layer.note) warnings.push(layer.note);

  return {
    mask, layout, pixelUm, safePixelUm: safe,
    maxSafeCols, cols: pixelated.w, limited, rules,
    artWidthUm: mask.w * pixelUm,
    artHeightUm: mask.h * pixelUm,
    density: metal / (mask.w * mask.h),
    violations, warnings,
  };
}
