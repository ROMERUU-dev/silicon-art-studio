import type { Mask, Rect } from './engine';
import { toRects } from './engine';
import type { LayerDef, Pdk } from './pdk';

export interface LayerShapes {
  layer: LayerDef;
  /** Art rectangles as [x0, y0, x1, y1] in nm, y up. */
  rects: [number, number, number, number][];
  gridRects: Rect[];
}

/** Physical layout in integer nanometres, origin at the lower-left corner of the boundary. */
export interface Layout {
  name: string;
  pdk: Pdk;
  /** One entry per metal layer, lowest metal first. */
  shapes: LayerShapes[];
  /** Cell size in nm. */
  pixel: number;
  /** Margin between the boundary and the art, in nm. */
  margin: number;
  widthNm: number;
  heightNm: number;
  /** Fill-block marker layers drawn over the whole macro (empty = none). */
  noFill: [number, number][];
  cols: number;
  rows: number;
}

export function buildLayout(
  layers: { layer: LayerDef; mask: Mask }[],
  name: string,
  pdk: Pdk,
  pixelUm: number,
  marginUm: number,
  noFill: [number, number][] = [],
): Layout {
  const { w, h } = layers[0].mask;
  const pixel = Math.round(pixelUm * 1000);
  const gridNm = Math.round(pdk.grid * 1000);
  const margin = Math.ceil(Math.round(marginUm * 1000) / gridNm) * gridNm;
  const shapes = layers.map(({ layer, mask }): LayerShapes => {
    const gridRects = toRects(mask);
    return {
      layer,
      gridRects,
      rects: gridRects.map((r): [number, number, number, number] => [
        margin + r.x * pixel,
        margin + (h - r.y - r.h) * pixel,
        margin + (r.x + r.w) * pixel,
        margin + (h - r.y) * pixel,
      ]),
    };
  });
  return {
    name, pdk, pixel, margin, shapes, noFill,
    widthNm: w * pixel + 2 * margin,
    heightNm: h * pixel + 2 * margin,
    cols: w, rows: h,
  };
}

/** Total number of art rectangles across all layers. */
export function rectCount(layout: Layout): number {
  return layout.shapes.reduce((n, s) => n + s.rects.length, 0);
}

// ---------------------------------------------------------------- GDSII ----

/** GDSII 8-byte real: sign bit, excess-64 base-16 exponent, 56-bit mantissa. */
export function real8(value: number): Uint8Array {
  const out = new Uint8Array(8);
  if (value === 0) return out;
  const sign = value < 0 ? 0x80 : 0;
  let m = Math.abs(value);
  let e = 64;
  while (m >= 1) { m /= 16; e++; }
  while (m < 1 / 16) { m *= 16; e--; }
  out[0] = sign | e;
  for (let i = 1; i < 8; i++) {
    m *= 256;
    const b = Math.floor(m);
    out[i] = b;
    m -= b;
  }
  return out;
}

class GdsWriter {
  private chunks: Uint8Array[] = [];

  private record(type: number, dataType: number, payload: Uint8Array = new Uint8Array(0)) {
    const len = payload.length + 4;
    const rec = new Uint8Array(len);
    rec[0] = len >> 8;
    rec[1] = len & 0xff;
    rec[2] = type;
    rec[3] = dataType;
    rec.set(payload, 4);
    this.chunks.push(rec);
  }

  none(type: number) { this.record(type, 0); }

  int16(type: number, values: number[]) {
    const p = new Uint8Array(values.length * 2);
    const v = new DataView(p.buffer);
    values.forEach((x, i) => v.setInt16(i * 2, x, false));
    this.record(type, 2, p);
  }

  int32(type: number, values: number[]) {
    const p = new Uint8Array(values.length * 4);
    const v = new DataView(p.buffer);
    values.forEach((x, i) => v.setInt32(i * 4, x, false));
    this.record(type, 3, p);
  }

  real(type: number, values: number[]) {
    const p = new Uint8Array(values.length * 8);
    values.forEach((x, i) => p.set(real8(x), i * 8));
    this.record(type, 5, p);
  }

  ascii(type: number, text: string) {
    const even = text.length + (text.length % 2);
    const p = new Uint8Array(even);
    for (let i = 0; i < text.length; i++) p[i] = text.charCodeAt(i) & 0x7f;
    this.record(type, 6, p);
  }

  boundary(layer: number, datatype: number, x0: number, y0: number, x1: number, y1: number) {
    this.none(0x08);
    this.int16(0x0d, [layer]);
    this.int16(0x0e, [datatype]);
    this.int32(0x10, [x0, y0, x1, y0, x1, y1, x0, y1, x0, y0]);
    this.none(0x11);
  }

  bytes(): Uint8Array {
    const total = this.chunks.reduce((n, c) => n + c.length, 0);
    const out = new Uint8Array(total);
    let o = 0;
    for (const c of this.chunks) { out.set(c, o); o += c.length; }
    return out;
  }
}

/** Write a single-cell GDSII file: art rectangles plus a place-and-route boundary. Database unit = 1 nm. */
export function writeGds(layout: Layout, date = new Date()): Uint8Array {
  const g = new GdsWriter();
  const stamp = [date.getFullYear(), date.getMonth() + 1, date.getDate(), date.getHours(), date.getMinutes(), date.getSeconds()];
  g.int16(0x00, [600]);
  g.int16(0x01, [...stamp, ...stamp]);
  g.ascii(0x02, 'SILICON_ART');
  g.real(0x03, [1e-3, 1e-9]);
  g.int16(0x05, [...stamp, ...stamp]);
  g.ascii(0x06, layout.name);
  const [bl, bd] = layout.pdk.boundary;
  g.boundary(bl, bd, 0, 0, layout.widthNm, layout.heightNm);
  for (const [nl, nd] of layout.noFill) g.boundary(nl, nd, 0, 0, layout.widthNm, layout.heightNm);
  for (const { layer, rects } of layout.shapes) {
    const [l, d] = layer.gds;
    for (const [x0, y0, x1, y1] of rects) g.boundary(l, d, x0, y0, x1, y1);
  }
  g.none(0x07);
  g.none(0x04);
  return g.bytes();
}

// ------------------------------------------------------------------ LEF ----

const um = (nm: number) => (nm / 1000).toFixed(3);

/** LEF abstract: a block macro whose art layers are fully obstructed so the router stays off it. */
export function writeLef(layout: Layout): string {
  const w = um(layout.widthNm), h = um(layout.heightNm);
  return [
    'VERSION 5.7 ;',
    'BUSBITCHARS "[]" ;',
    'DIVIDERCHAR "/" ;',
    '',
    `MACRO ${layout.name}`,
    '  CLASS BLOCK ;',
    `  FOREIGN ${layout.name} 0 0 ;`,
    '  ORIGIN 0 0 ;',
    `  SIZE ${w} BY ${h} ;`,
    '  SYMMETRY X Y ;',
    '  OBS',
    ...layout.shapes.flatMap((s) => [`    LAYER ${s.layer.lef} ;`, `      RECT 0.000 0.000 ${w} ${h} ;`]),
    '  END',
    `END ${layout.name}`,
    '',
    'END LIBRARY',
    '',
  ].join('\n');
}

// ------------------------------------------------------------------ SVG ----

export function writeSvg(layout: Layout): string {
  const W = layout.widthNm / 1000, H = layout.heightNm / 1000;
  const groups = layout.shapes
    .map((s) => `<g fill="${s.layer.color}" fill-opacity="0.9">` +
      s.rects.map(([x0, y0, x1, y1]) => `<rect x="${um(x0)}" y="${um(layout.heightNm - y1)}" width="${um(x1 - x0)}" height="${um(y1 - y0)}"/>`).join('') +
      '</g>')
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">` +
    `<rect width="${W}" height="${H}" fill="#0b0f14"/>${groups}</svg>\n`;
}

// ------------------------------------------------------------- snippets ----

/** Starting point for a Tiny Tapeout project; merge into the existing config.json. */
export function configSnippet(layout: Layout, x: number, y: number): string {
  const inst = `${layout.name}_inst`;
  return JSON.stringify(
    {
      MACROS: {
        [layout.name]: {
          instances: { [inst]: { location: [x, y], orientation: 'N' } },
          gds: [`dir::../macros/${layout.name}.gds`],
          lef: [`dir::../macros/${layout.name}.lef`],
        },
      },
      IGNORE_DISCONNECTED_MODULES: [layout.name, inst],
      ERROR_ON_DISCONNECTED_PINS: false,
    },
    null,
    2,
  );
}

export function verilogSnippet(layout: Layout): string {
  return [
    '// Place before your tt_um_* module',
    '(* blackbox *) (* keep *)',
    `module ${layout.name} ();`,
    'endmodule',
    '',
    '// Place inside your tt_um_* module',
    '(* keep *)',
    `${layout.name} ${layout.name}_inst ();`,
    '',
  ].join('\n');
}

/** Valid GDS/LEF/Verilog identifier derived from free text. */
export function sanitizeName(text: string): string {
  let s = text.trim().replace(/[^A-Za-z0-9_]/g, '_').replace(/_+/g, '_').replace(/^_+|_+$/g, '');
  if (!s) s = 'silicon_art';
  if (/^[0-9]/.test(s)) s = `art_${s}`;
  return s.slice(0, 32);
}
