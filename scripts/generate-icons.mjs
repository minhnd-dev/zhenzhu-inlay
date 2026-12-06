// @ts-check
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

/**
 * Deterministic CRC32 lookup table for PNG chunks.
 */
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

/**
 * @param {Uint8Array} buf
 * @returns {number}
 */
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    const byte = buf[i] ?? 0;
    c = (CRC_TABLE[(c ^ byte) & 0xff] ?? 0) ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * @param {string} type
 * @param {Uint8Array} data
 * @returns {Buffer}
 */
function pngChunk(type, data) {
  const typeBytes = Buffer.from(type, 'ascii');
  const lenBytes = Buffer.alloc(4);
  lenBytes.writeUInt32BE(data.length, 0);

  const crcInput = Buffer.concat([typeBytes, Buffer.from(data)]);
  const crcBytes = Buffer.alloc(4);
  crcBytes.writeUInt32BE(crc32(crcInput), 0);

  return Buffer.concat([lenBytes, typeBytes, Buffer.from(data), crcBytes]);
}

/**
 * Encode an RGBA buffer (4 bytes per pixel) into a valid PNG binary.
 * @param {number} width
 * @param {number} height
 * @param {Uint8Array} rgba
 * @returns {Buffer}
 */
function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter type 0
    const srcStart = y * stride;
    raw.set(rgba.subarray(srcStart, srcStart + stride), rowStart + 1);
  }

  const compressed = zlib.deflateSync(raw, { level: 9 });
  const idat = pngChunk('IDAT', compressed);
  const iend = pngChunk('IEND', Buffer.alloc(0));

  return Buffer.concat([signature, pngChunk('IHDR', ihdr), idat, iend]);
}

/** @typedef {readonly [number, number, number]} Rgb */

// Zhenzhu for Mac's icon palette: cobalt tile, navy outline and pearls, light-blue liquid.
const ZHENZHU_BLUE = /** @type {Rgb} */ ([0x23, 0x62, 0xd1]);
const PAGE_WHITE = /** @type {Rgb} */ ([0xff, 0xff, 0xff]);
const PEARL_NAVY = /** @type {Rgb} */ ([0x12, 0x20, 0x3f]);
const TEXT_BLUE = /** @type {Rgb} */ ([0xa8, 0xbf, 0xec]);

/** Side of the square tile every drawing is laid out on, and its corner radius. */
const TILE_UNITS = 96;
const TILE_CORNER_UNITS = 22;

/**
 * A shape on the 96-unit tile, painted in order. A line is a horizontal stroke with round caps; a
 * rect is filled, with rounded corners. An outlined rect is a navy rect under a smaller white one.
 * @typedef {{ kind: 'line', x1: number, x2: number, y: number, width: number, color: Rgb, alpha: number }
 *   | { kind: 'circle', cx: number, cy: number, r: number, color: Rgb, alpha: number }
 *   | { kind: 'rect', x1: number, y1: number, x2: number, y2: number, radius: number, color: Rgb, alpha: number }} Shape
 */

/**
 * A page of text in Zhenzhu's outlined style, with one word set in as a pearl: the word Inlay puts
 * into the page. `apps/site/public/icon.svg` draws the same geometry; change both together.
 * @type {readonly Shape[]}
 */
const DETAILED_DRAWING = [
  // The page: a 5-unit navy outline around white, centred on x 21..75, y 14..82.
  { kind: 'rect', x1: 18.5, y1: 11.5, x2: 77.5, y2: 84.5, radius: 9.5, color: PEARL_NAVY, alpha: 1 },
  { kind: 'rect', x1: 23.5, y1: 16.5, x2: 72.5, y2: 79.5, radius: 4.5, color: PAGE_WHITE, alpha: 1 },
  { kind: 'line', x1: 33, x2: 63, y: 32, width: 6, color: TEXT_BLUE, alpha: 1 },
  { kind: 'line', x1: 33, x2: 38, y: 48, width: 6, color: TEXT_BLUE, alpha: 1 },
  { kind: 'line', x1: 33, x2: 55, y: 64, width: 6, color: TEXT_BLUE, alpha: 1 },
  { kind: 'circle', cx: 53, cy: 48, r: 8.5, color: PEARL_NAVY, alpha: 1 },
];

/**
 * The page and the pearl with heavier strokes for 16 px, where a 5-unit outline is under a pixel
 * and the text lines blur into the page.
 * @type {readonly Shape[]}
 */
const COMPACT_DRAWING = [
  { kind: 'rect', x1: 17, y1: 9, x2: 79, y2: 87, radius: 12, color: PEARL_NAVY, alpha: 1 },
  { kind: 'rect', x1: 25, y1: 17, x2: 71, y2: 79, radius: 5, color: PAGE_WHITE, alpha: 1 },
  { kind: 'line', x1: 35, x2: 61, y: 32, width: 8, color: TEXT_BLUE, alpha: 1 },
  { kind: 'circle', cx: 50, cy: 56, r: 12, color: PEARL_NAVY, alpha: 1 },
];

/**
 * Transparent margin around the tile per output size. The Chrome Web Store asks for 96 px of art
 * with 16 px of padding in the 128 px icon; the toolbar and extensions page sizes use the full square.
 * @type {Readonly<Record<number, number>>}
 */
const TILE_INSET_PX = { 16: 0, 48: 2, 128: 16 };

/**
 * @param {number} u
 * @param {number} v
 * @returns {boolean}
 */
function insideTile(u, v) {
  const half = TILE_UNITS / 2;
  const qx = Math.max(Math.abs(u - half) - (half - TILE_CORNER_UNITS), 0);
  const qy = Math.max(Math.abs(v - half) - (half - TILE_CORNER_UNITS), 0);
  return Math.hypot(qx, qy) <= TILE_CORNER_UNITS;
}

/**
 * @param {Shape} shape
 * @param {number} u
 * @param {number} v
 * @returns {boolean}
 */
function insideShape(shape, u, v) {
  if (shape.kind === 'circle') {
    return Math.hypot(u - shape.cx, v - shape.cy) <= shape.r;
  }
  if (shape.kind === 'rect') {
    const cx = (shape.x1 + shape.x2) / 2;
    const cy = (shape.y1 + shape.y2) / 2;
    const qx = Math.max(Math.abs(u - cx) - ((shape.x2 - shape.x1) / 2 - shape.radius), 0);
    const qy = Math.max(Math.abs(v - cy) - ((shape.y2 - shape.y1) / 2 - shape.radius), 0);
    return Math.hypot(qx, qy) <= shape.radius;
  }
  const nearestX = Math.min(Math.max(u, shape.x1), shape.x2);
  return Math.hypot(u - nearestX, v - shape.y) <= shape.width / 2;
}

/**
 * Colour of one sample point in tile units, or null outside the tile.
 * @param {readonly Shape[]} drawing
 * @param {number} u
 * @param {number} v
 * @returns {Rgb | null}
 */
function sampleTile(drawing, u, v) {
  if (!insideTile(u, v)) {
    return null;
  }
  /** @type {[number, number, number]} */
  const rgb = [...ZHENZHU_BLUE];
  for (const shape of drawing) {
    if (insideShape(shape, u, v)) {
      for (let c = 0; c < 3; c += 1) {
        rgb[c] = (rgb[c] ?? 0) * (1 - shape.alpha) + (shape.color[c] ?? 0) * shape.alpha;
      }
    }
  }
  return rgb;
}

/**
 * Render an anti-aliased square PNG icon (8x8 supersampling per pixel).
 * @param {number} size one of the sizes in TILE_INSET_PX
 * @returns {Buffer}
 */
export function renderIconPng(size) {
  const insetPx = TILE_INSET_PX[size];
  if (insetPx === undefined) {
    throw new Error(`No icon layout for ${size} px`);
  }
  const drawing = size <= 16 ? COMPACT_DRAWING : DETAILED_DRAWING;
  const unitsPerPx = TILE_UNITS / (size - 2 * insetPx);
  const samples = 8;
  const rgba = new Uint8Array(size * size * 4);

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      let covered = 0;
      for (let sy = 0; sy < samples; sy += 1) {
        for (let sx = 0; sx < samples; sx += 1) {
          const u = (x + (sx + 0.5) / samples - insetPx) * unitsPerPx;
          const v = (y + (sy + 0.5) / samples - insetPx) * unitsPerPx;
          const rgb = sampleTile(drawing, u, v);
          if (rgb !== null) {
            r += rgb[0];
            g += rgb[1];
            b += rgb[2];
            covered += 1;
          }
        }
      }
      if (covered > 0) {
        const idx = (y * size + x) * 4;
        rgba[idx] = Math.round(r / covered);
        rgba[idx + 1] = Math.round(g / covered);
        rgba[idx + 2] = Math.round(b / covered);
        rgba[idx + 3] = Math.round((covered / (samples * samples)) * 255);
      }
    }
  }

  return encodePng(size, size, rgba);
}

/**
 * Generate icon-{16,48,128}.png into targetDir.
 * @param {string} targetDir
 */
export function generateIcons(targetDir) {
  fs.mkdirSync(targetDir, { recursive: true });
  for (const size of [16, 48, 128]) {
    const png = renderIconPng(size);
    fs.writeFileSync(path.join(targetDir, `icon-${size}.png`), png);
  }
}

const isMain =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const outDir = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../dist/icons',
  );
  generateIcons(outDir);
  console.log(`Generated extension icons in ${outDir}`);
}
