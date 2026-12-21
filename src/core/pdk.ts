// Process data used for the pre-checks and for writing GDS/LEF.
// Sources: IHP-Open-PDK (sg13g2.map, sg13g2_tech.lef), open_pdks (gf180mcu magic
// tech files), SkyWater SKY130 design rules, Tiny Tapeout silicon-art guide.
// These numbers drive a pre-check only. Sign-off DRC still belongs to Magic/KLayout.

export interface LayerDef {
  /** Name shown in the UI. */
  name: string;
  /** Layer name used in LEF. */
  lef: string;
  gds: [layer: number, datatype: number];
  /** Minimum width in µm. */
  minWidth: number;
  /** Minimum spacing in µm. */
  minSpace: number;
  /** Spacing required next to wide metal, in µm. Used as the safe default. */
  wideSpace: number;
  /** Minimum enclosed area of a shape in µm². */
  minArea: number;
  /** Widest solid metal allowed without slots, in µm (undefined = no limit checked). */
  maxWidth?: number;
  /** Marker layer that keeps automatic dummy-metal fill off this layer. */
  noFill?: [layer: number, datatype: number];
  color: string;
  note?: string;
}

export interface TilePreset {
  label: string;
  width: number;
  height: number;
}

export interface Pdk {
  id: string;
  name: string;
  /** Manufacturing grid in µm. */
  grid: number;
  boundary: [layer: number, datatype: number];
  /** Single marker that blocks fill on every metal layer (used when layers have no marker of their own). */
  noFillAll?: [layer: number, datatype: number];
  /** Whether blocking fill is the sensible default for art on this process. */
  noFillDefault: boolean;
  layers: LayerDef[];
  defaultLayer: string;
  tiles: TilePreset[];
}

export const PDKS: Pdk[] = [
  {
    id: 'sky130',
    name: 'SkyWater SKY130',
    grid: 0.005,
    boundary: [235, 4],
    noFillDefault: true,
    defaultLayer: 'met4',
    tiles: [
      { label: 'Tiny Tapeout 1x1 (161 x 112 µm)', width: 161, height: 112 },
      { label: 'Tiny Tapeout 2x2 (335 x 226 µm)', width: 335, height: 226 },
    ],
    layers: [
      { name: 'met1', lef: 'met1', gds: [68, 20], minWidth: 0.14, minSpace: 0.14, wideSpace: 0.28, minArea: 0.083, noFill: [62, 24], color: '#5b8def' },
      { name: 'met2', lef: 'met2', gds: [69, 20], minWidth: 0.14, minSpace: 0.14, wideSpace: 0.28, minArea: 0.0676, noFill: [105, 52], color: '#e05cc0' },
      { name: 'met3', lef: 'met3', gds: [70, 20], minWidth: 0.3, minSpace: 0.3, wideSpace: 0.4, minArea: 0.24, noFill: [107, 24], color: '#3ecf8e' },
      { name: 'met4', lef: 'met4', gds: [71, 20], minWidth: 0.3, minSpace: 0.3, wideSpace: 0.4, minArea: 0.24, noFill: [112, 4], color: '#f2b84b', note: 'Layer used for art on Tiny Tapeout SKY shuttles.' },
      { name: 'met5', lef: 'met5', gds: [72, 20], minWidth: 1.6, minSpace: 1.6, wideSpace: 1.6, minArea: 4.0, noFill: [117, 4], color: '#ef6b5b', note: 'Not allowed in Tiny Tapeout projects.' },
    ],
  },
  {
    id: 'sg13g2',
    name: 'IHP SG13G2',
    grid: 0.005,
    boundary: [189, 4],
    noFillDefault: false,
    defaultLayer: 'TopMetal1',
    tiles: [
      { label: 'Tiny Tapeout 1x1 (202 x 155 µm)', width: 202, height: 155 },
      { label: 'Tiny Tapeout 2x2 (420 x 314 µm)', width: 420, height: 314 },
    ],
    layers: [
      { name: 'Metal1', lef: 'Metal1', gds: [8, 0], minWidth: 0.16, minSpace: 0.18, wideSpace: 0.22, minArea: 0.09, noFill: [8, 23], maxWidth: 30, color: '#5b8def' },
      { name: 'Metal2', lef: 'Metal2', gds: [10, 0], minWidth: 0.2, minSpace: 0.21, wideSpace: 0.24, minArea: 0.144, noFill: [10, 23], maxWidth: 30, color: '#e05cc0' },
      { name: 'Metal3', lef: 'Metal3', gds: [30, 0], minWidth: 0.2, minSpace: 0.21, wideSpace: 0.24, minArea: 0.144, noFill: [30, 23], maxWidth: 30, color: '#3ecf8e' },
      { name: 'Metal4', lef: 'Metal4', gds: [50, 0], minWidth: 0.2, minSpace: 0.21, wideSpace: 0.24, minArea: 0.144, noFill: [50, 23], maxWidth: 30, color: '#f2b84b' },
      { name: 'Metal5', lef: 'Metal5', gds: [67, 0], minWidth: 0.2, minSpace: 0.21, wideSpace: 0.24, minArea: 0.144, noFill: [67, 23], maxWidth: 30, color: '#a78bfa' },
      { name: 'TopMetal1', lef: 'TopMetal1', gds: [126, 0], minWidth: 1.64, minSpace: 1.64, wideSpace: 1.64, minArea: 0, noFill: [126, 23], color: '#ef6b5b', note: 'Layer used for art on Tiny Tapeout IHP shuttles. Large macros may need filler shapes underneath to pass density checks.' },
      { name: 'TopMetal2', lef: 'TopMetal2', gds: [134, 0], minWidth: 2.0, minSpace: 2.0, wideSpace: 2.0, minArea: 0, noFill: [134, 23], color: '#f59e0b' },
    ],
  },
  {
    id: 'gf180mcu',
    name: 'GlobalFoundries GF180MCU',
    grid: 0.005,
    boundary: [0, 0],
    noFillAll: [152, 5],
    noFillDefault: false,
    defaultLayer: 'Metal4',
    tiles: [],
    layers: [
      { name: 'Metal1', lef: 'Metal1', gds: [34, 0], minWidth: 0.23, minSpace: 0.23, wideSpace: 0.3, minArea: 0.1444, maxWidth: 30, color: '#5b8def' },
      { name: 'Metal2', lef: 'Metal2', gds: [36, 0], minWidth: 0.28, minSpace: 0.28, wideSpace: 0.3, minArea: 0.1444, maxWidth: 30, color: '#e05cc0' },
      { name: 'Metal3', lef: 'Metal3', gds: [42, 0], minWidth: 0.28, minSpace: 0.28, wideSpace: 0.3, minArea: 0.1444, maxWidth: 30, color: '#3ecf8e' },
      { name: 'Metal4', lef: 'Metal4', gds: [46, 0], minWidth: 0.28, minSpace: 0.28, wideSpace: 0.3, minArea: 0.1444, maxWidth: 30, color: '#f2b84b' },
      { name: 'Metal5 (top, 9K)', lef: 'Metal5', gds: [81, 0], minWidth: 0.44, minSpace: 0.46, wideSpace: 0.6, minArea: 0.5625, maxWidth: 30, color: '#ef6b5b', note: 'Rules for Metal5 as the 9 kÅ top metal of the 5-metal stack.' },
    ],
  },
];

export function getPdk(id: string): Pdk {
  const pdk = PDKS.find((p) => p.id === id);
  if (!pdk) throw new Error(`Unknown PDK: ${id}`);
  return pdk;
}

export function getLayer(pdk: Pdk, name: string): LayerDef {
  const layer = pdk.layers.find((l) => l.name === name);
  if (!layer) throw new Error(`Unknown layer ${name} for ${pdk.id}`);
  return layer;
}

/** Smallest pixel size that keeps every 1-cell feature and 1-cell gap legal. */
export function safePixel(layer: LayerDef): number {
  return Math.max(layer.minWidth, layer.wideSpace);
}

/** Round a length down to the manufacturing grid (never below one grid step). */
export function snapDown(value: number, grid: number): number {
  const steps = Math.floor(value / grid + 1e-9);
  return Math.max(1, steps) * grid;
}

/**
 * Marker layers that keep dummy-metal fill away from the art: the art layer itself
 * and every metal above it (fill above the art would hide it under a microscope).
 */
export function noFillLayers(pdk: Pdk, layer: LayerDef): [number, number][] {
  if (pdk.noFillAll) return [pdk.noFillAll];
  const from = pdk.layers.indexOf(layer);
  return pdk.layers.slice(from).flatMap((l) => (l.noFill ? [l.noFill] : []));
}
