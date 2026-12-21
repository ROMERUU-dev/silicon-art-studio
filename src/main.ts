import './style.css';
import { hasTransparency, type MaskMode, type RgbaImage } from './core/engine';
import { configSnippet, rectCount, sanitizeName, verilogSnippet, writeGds, writeLef, writeSvg } from './core/export';
import { getLayer, getPdk, PDKS } from './core/pdk';
import { defaultAssign, run, type Result, type Settings } from './core/pipeline';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const el = {
  drop: $('drop'), file: $<HTMLInputElement>('file'), sample: $<HTMLButtonElement>('sample'),
  pdk: $<HTMLSelectElement>('pdk'), layer: $<HTMLSelectElement>('layer'), rules: $('rules'),
  colors: $<HTMLSelectElement>('colors'), assign: $('assign'), layerLabel: $('layerLabel'), modeLabel: $('modeLabel'),
  mode: $<HTMLSelectElement>('mode'), threshold: $<HTMLInputElement>('threshold'), thresholdOut: $('thresholdOut'),
  cols: $<HTMLInputElement>('cols'), colsOut: $('colsOut'), width: $<HTMLInputElement>('width'),
  tile: $<HTMLSelectElement>('tile'), safeCols: $<HTMLButtonElement>('safeCols'),
  cleanup: $<HTMLInputElement>('cleanup'), noFill: $<HTMLInputElement>('noFill'), holes: $<HTMLInputElement>('holes'), name: $<HTMLInputElement>('name'),
  view: $<HTMLCanvasElement>('view'), empty: $('empty'), stats: $('stats'), warnings: $('warnings'),
  dlGds: $<HTMLButtonElement>('dlGds'), dlLef: $<HTMLButtonElement>('dlLef'), dlSvg: $<HTMLButtonElement>('dlSvg'),
  cfg: $('cfg'), vlog: $('vlog'),
};

let image: RgbaImage | null = null;
let result: Result | null = null;
/** Multicolor: layer per palette entry; null means 'use the defaults for the current image and PDK'. */
let assign: string[] | null = null;
let opaque = false;

// ------------------------------------------------------------ controls ----

function fillPdks() {
  el.pdk.innerHTML = PDKS.map((p) => `<option value="${p.id}">${p.name}</option>`).join('');
  fillLayers();
}

function fillLayers() {
  const pdk = getPdk(el.pdk.value);
  el.layer.innerHTML = pdk.layers.map((l) => `<option value="${l.name}">${l.name}</option>`).join('');
  el.layer.value = pdk.defaultLayer;
  el.tile.innerHTML = '<option value="">Custom width</option>' +
    pdk.tiles.map((t, i) => `<option value="${i}">${t.label}</option>`).join('');
  el.tile.disabled = pdk.tiles.length === 0;
  el.noFill.checked = pdk.noFillDefault;
}

function settings(): Settings {
  return {
    pdk: el.pdk.value,
    layer: el.layer.value,
    name: sanitizeName(el.name.value),
    mode: el.mode.value as MaskMode,
    threshold: Number(el.threshold.value),
    cols: Number(el.cols.value),
    widthUm: Math.max(1, Number(el.width.value) || 1),
    cleanup: el.cleanup.checked,
    fillHolesCells: Math.max(0, Number(el.holes.value) || 0),
    noFill: el.noFill.checked,
    colors: Number(el.colors.value),
    assign: assign ?? defaultAssign(el.pdk.value, el.layer.value, Number(el.colors.value), opaque),
  };
}

/** Largest art width that fits the selected tile, keeping the current aspect ratio. */
function applyTile() {
  if (el.tile.value === '' || !result) return;
  const pdk = getPdk(el.pdk.value);
  const tile = pdk.tiles[Number(el.tile.value)];
  const margin = 2 * result.layout.margin / 1000;
  const aspect = result.mask.w / result.mask.h;
  const width = Math.min(tile.width - margin, (tile.height - margin) * aspect);
  el.width.value = String(Math.max(1, Math.floor(width)));
}

// -------------------------------------------------------------- render ----

function draw() {
  const canvas = el.view;
  const dpr = window.devicePixelRatio || 1;
  const cw = canvas.clientWidth, ch = canvas.clientHeight;
  if (canvas.width !== Math.round(cw * dpr) || canvas.height !== Math.round(ch * dpr)) {
    canvas.width = Math.round(cw * dpr);
    canvas.height = Math.round(ch * dpr);
  }
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cw, ch);
  if (!result) return;

  const L = result.layout;
  const pad = 24;
  const scale = Math.min((cw - 2 * pad) / L.widthNm, (ch - 2 * pad) / L.heightNm);
  const ox = (cw - L.widthNm * scale) / 2;
  const oy = (ch - L.heightNm * scale) / 2;
  const X = (nm: number) => ox + nm * scale;
  const Y = (nm: number) => oy + (L.heightNm - nm) * scale;

  ctx.fillStyle = '#0d131b';
  ctx.fillRect(X(0), Y(L.heightNm), L.widthNm * scale, L.heightNm * scale);

  // Snap edges to device pixels so neighbouring rectangles meet without seams.
  const snap = (v: number) => Math.round(v * dpr) / dpr;
  for (const shape of L.shapes) {
    ctx.fillStyle = shape.layer.color;
    for (const [x0, y0, x1, y1] of shape.rects) {
      const ax = snap(X(x0)), ay = snap(Y(y1));
      ctx.fillRect(ax, ay, snap(X(x1)) - ax, snap(Y(y0)) - ay);
    }
  }

  const cell = L.pixel * scale;
  if (cell >= 7) {
    ctx.strokeStyle = 'rgba(8, 11, 16, 0.55)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let c = 0; c <= L.cols; c++) {
      const x = Math.round(X(L.margin + c * L.pixel)) + 0.5;
      ctx.moveTo(x, Y(L.heightNm - L.margin));
      ctx.lineTo(x, Y(L.margin));
    }
    for (let r = 0; r <= L.rows; r++) {
      const y = Math.round(Y(L.margin + r * L.pixel)) + 0.5;
      ctx.moveTo(X(L.margin), y);
      ctx.lineTo(X(L.widthNm - L.margin), y);
    }
    ctx.stroke();
  }

  ctx.setLineDash([5, 4]);
  ctx.strokeStyle = '#8b9bb0';
  ctx.strokeRect(X(0) + 0.5, Y(L.heightNm) + 0.5, L.widthNm * scale - 1, L.heightNm * scale - 1);
  ctx.setLineDash([]);
}

/** One row per image color: swatch plus the metal layer it goes to. */
function renderAssign(r: Result) {
  const multi = r.palette.length > 0;
  el.assign.hidden = !multi;
  if (!multi) return;
  const pdk = getPdk(el.pdk.value);
  const current = settings().assign;
  el.assign.innerHTML = r.palette
    .map((c, i) => {
      const options = ['<option value="">Skip</option>']
        .concat(pdk.layers.map((l) => `<option value="${l.name}"${current[i] === l.name ? ' selected' : ''}>${l.name}</option>`))
        .join('');
      return `<label class="swatch"><span style="background: rgb(${c[0]}, ${c[1]}, ${c[2]})"></span>` +
        `<select data-color="${i}" aria-label="Layer for color ${i + 1}">${options}</select></label>`;
    })
    .join('');
}

function stat(label: string, value: string) {
  return `<div><dt>${label}</dt><dd>${value}</dd></div>`;
}

function update() {
  el.thresholdOut.textContent = el.threshold.value;
  const pdk = getPdk(el.pdk.value);
  const layer = getLayer(pdk, el.layer.value);
  const multi = Number(el.colors.value) > 1;
  el.layerLabel.textContent = multi ? 'Top metal layer' : 'Metal layer';
  el.modeLabel.hidden = multi;
  el.rules.textContent =
    `GDS ${layer.gds[0]}/${layer.gds[1]} · min width ${layer.minWidth} µm · spacing ${layer.minSpace} µm (${layer.wideSpace} µm next to wide metal)`;

  if (!image) {
    result = null;
    el.colsOut.textContent = el.cols.value;
  } else {
    result = run(image, settings());
    el.colsOut.textContent = `${result.mask.w} x ${result.mask.h}`;
  }

  const ready = !!result && rectCount(result.layout) > 0;
  el.empty.hidden = !!result;
  el.dlGds.disabled = el.dlLef.disabled = el.dlSvg.disabled = !ready;

  if (!result) {
    el.stats.innerHTML = '';
    el.warnings.innerHTML = '';
    el.safeCols.hidden = true;
    el.assign.hidden = true;
    el.cfg.textContent = el.vlog.textContent = '';
    draw();
    return;
  }

  const r = result;
  const L = r.layout;
  el.stats.innerHTML =
    stat('Pixel', `${r.pixelUm.toFixed(3)} µm`) +
    stat('Macro size', `${(L.widthNm / 1000).toFixed(2)} x ${(L.heightNm / 1000).toFixed(2)} µm`) +
    stat('Rectangles', String(rectCount(L))) +
    stat('Metal density', `${(r.density * 100).toFixed(1)} %`) +
    stat('Safe pixel', `${r.safePixelUm.toFixed(2)} µm`) +
    stat('Fill block', L.noFill.length ? L.noFill.map(([a, b]) => `${a}/${b}`).join(' ') : 'off');

  el.warnings.innerHTML = r.warnings.map((w) => `<li>${w}</li>`).join('');

  const below = !el.cleanup.checked && r.pixelUm + 1e-9 < r.safePixelUm && r.maxSafeCols >= Number(el.cols.min);
  el.safeCols.hidden = !below;
  if (below) el.safeCols.textContent = `Use ${r.maxSafeCols} columns to keep every pixel legal at this width`;

  renderAssign(r);
  el.cfg.textContent = configSnippet(L, 10, 10);
  el.vlog.textContent = verilogSnippet(L);
  draw();
}

let pending = 0;
function schedule() {
  cancelAnimationFrame(pending);
  pending = requestAnimationFrame(update);
}

// ---------------------------------------------------------------- input ----

async function loadBlob(blob: Blob, name?: string) {
  const bitmap = await createImageBitmap(blob);
  const limit = 1600;
  const k = Math.min(1, limit / Math.max(bitmap.width, bitmap.height));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(bitmap.width * k));
  c.height = Math.max(1, Math.round(bitmap.height * k));
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bitmap, 0, 0, c.width, c.height);
  const data = ctx.getImageData(0, 0, c.width, c.height);
  image = { width: c.width, height: c.height, data: data.data };
  opaque = !hasTransparency(image);
  el.mode.value = opaque ? 'dark' : 'alpha';
  assign = null;
  if (name) el.name.value = sanitizeName(name.replace(/\.[^.]+$/, ''));
  el.tile.value = '';
  schedule();
}

/** Built-in sample: a three-color chip glyph drawn on a transparent canvas. */
function sampleBlob(): Promise<Blob> {
  const c = document.createElement('canvas');
  c.width = c.height = 480;
  const g = c.getContext('2d')!;
  const pin = (x: number, y: number, w: number, h: number) => g.fillRect(x, y, w, h);
  g.fillStyle = '#7a8799';
  for (let i = 0; i < 5; i++) {
    const p = 120 + i * 60 - 15;
    pin(p, 30, 30, 60); pin(p, 390, 30, 60); pin(30, p, 60, 30); pin(390, p, 60, 30);
  }
  g.fillStyle = '#1f6feb';
  g.fillRect(90, 90, 300, 300);
  g.clearRect(125, 125, 230, 230);
  g.fillStyle = '#f2b84b';
  g.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const r = i % 2 ? 42 : 100;
    g.lineTo(240 + r * Math.cos(a), 240 + r * Math.sin(a));
  }
  g.closePath();
  g.fill();
  return new Promise((resolve) => c.toBlob((b) => resolve(b!), 'image/png'));
}

function download(name: string, data: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// --------------------------------------------------------------- wiring ----

fillPdks();

el.pdk.addEventListener('change', () => { fillLayers(); assign = null; schedule(); });
el.colors.addEventListener('change', () => { assign = null; schedule(); });
el.layer.addEventListener('change', () => { assign = null; });
el.assign.addEventListener('change', (e) => {
  const sel = e.target as HTMLSelectElement;
  if (sel.dataset.color === undefined) return;
  assign = settings().assign.slice();
  assign[Number(sel.dataset.color)] = sel.value;
  schedule();
});
el.tile.addEventListener('change', () => { applyTile(); schedule(); });
el.width.addEventListener('input', () => { el.tile.value = ''; schedule(); });
for (const c of [el.layer, el.mode, el.threshold, el.cols, el.cleanup, el.noFill, el.holes, el.name])
  c.addEventListener('input', schedule);
el.name.addEventListener('change', () => { el.name.value = sanitizeName(el.name.value); });
el.safeCols.addEventListener('click', () => {
  if (result) { el.cols.value = String(Math.min(Number(el.cols.max), result.maxSafeCols)); schedule(); }
});

el.drop.addEventListener('click', () => el.file.click());
el.drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); el.file.click(); } });
el.file.addEventListener('change', () => { const f = el.file.files?.[0]; if (f) void loadBlob(f, f.name); el.file.value = ''; });
el.drop.addEventListener('dragover', (e) => { e.preventDefault(); el.drop.classList.add('over'); });
el.drop.addEventListener('dragleave', () => el.drop.classList.remove('over'));
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
  e.preventDefault();
  el.drop.classList.remove('over');
  const f = e.dataTransfer?.files?.[0];
  if (f && f.type.startsWith('image/')) void loadBlob(f, f.name);
});
window.addEventListener('paste', (e) => {
  const item = [...(e.clipboardData?.items ?? [])].find((i) => i.type.startsWith('image/'));
  const f = item?.getAsFile();
  if (f) void loadBlob(f, 'pasted_art');
});
el.sample.addEventListener('click', async () => loadBlob(await sampleBlob(), 'sample_chip'));

el.dlGds.addEventListener('click', () => result && download(`${result.layout.name}.gds`, writeGds(result.layout).slice().buffer as ArrayBuffer, 'application/octet-stream'));
el.dlLef.addEventListener('click', () => result && download(`${result.layout.name}.lef`, writeLef(result.layout), 'text/plain'));
el.dlSvg.addEventListener('click', () => result && download(`${result.layout.name}.svg`, writeSvg(result.layout), 'image/svg+xml'));

for (const b of document.querySelectorAll<HTMLButtonElement>('.copy'))
  b.addEventListener('click', async () => {
    await navigator.clipboard.writeText($(b.dataset.target!).textContent ?? '');
    const old = b.textContent;
    b.textContent = 'Copied';
    setTimeout(() => (b.textContent = old), 1200);
  });

new ResizeObserver(draw).observe(el.view);
update();

// ?sample opens the page with the built-in sample loaded; add &colors=3 to start in multicolor mode.
const params = new URLSearchParams(location.search);
if (['2', '3', '4'].includes(params.get('colors') ?? '')) el.colors.value = params.get('colors')!;
if (params.has('sample')) void sampleBlob().then((b) => loadBlob(b, 'sample_chip'));
