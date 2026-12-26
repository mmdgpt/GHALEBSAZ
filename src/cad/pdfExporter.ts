import {
  ClusterPattern,
  DieLineGeometry,
  GlueSide,
  NestingResult,
  Placement,
  Point,
  RectMm,
  SheetMargins,
} from './types';
import { BOX_TYPE_META } from './standardSheets';
import { generateDieLine } from './dielineGenerator';
import { rotatePoint } from './nestingEngine';
import { buildCutSheetExportData } from './exporter';

const MM_TO_PT = 72 / 25.4;

function fmt(n: number): string {
  const rounded = Math.round(n * 100) / 100;
  return Object.is(rounded, -0) ? '0' : String(rounded);
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function hexToRgb01(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  return [r, g, b];
}

function escapePdfAscii(str: string): string {
  let out = '';
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    const ch = str[i];
    if (ch === '\\' || ch === '(' || ch === ')') {
      out += '\\' + ch;
    } else if (code >= 32 && code <= 126) {
      out += ch;
    } else if (ch === '×') {
      out += 'x';
    } else if (ch === '°') {
      out += ' deg';
    } else if (ch === '·' || ch === '—' || ch === '–') {
      out += '-';
    } else {
      out += ' ';
    }
  }
  return out.replace(/\s+/g, ' ').trim();
}

function hasRtlChars(str: string): boolean {
  return /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/.test(str);
}

/** Wraps LTR measurements (e.g. "228 mm", "70 × 100 cm") inside RTL Persian text so units never flip */
function ltr(text: string): string {
  return `\u2066${text}\u2069`;
}

/**
 * Standard PDF 1.4 PackBits RunLengthDecode encoder (ISO 32000-1 §7.4.5).
 * Compresses transparent text alpha masks by ~8-12x and solid color planes by ~80x.
 */
function encodeRunLength(data: Uint8Array): Uint8Array {
  const out: number[] = [];
  const len = data.length;
  let i = 0;

  while (i < len) {
    // Check for repeated run of >= 3 identical bytes
    let runLen = 1;
    while (i + runLen < len && runLen < 128 && data[i + runLen] === data[i]) {
      runLen++;
    }
    if (runLen >= 3) {
      out.push(257 - runLen);
      out.push(data[i]);
      i += runLen;
      continue;
    }

    // Collect literal sequence up to 128 bytes, stopping before a run of >= 3
    const litStart = i;
    let litLen = 0;
    while (i < len && litLen < 128) {
      if (
        i + 2 < len &&
        data[i] === data[i + 1] &&
        data[i] === data[i + 2]
      ) {
        break;
      }
      i++;
      litLen++;
    }
    if (litLen > 0) {
      out.push(litLen - 1);
      for (let k = 0; k < litLen; k++) {
        out.push(data[litStart + k]);
      }
    }
  }

  out.push(128); // EOD marker
  return new Uint8Array(out);
}

interface RasterLabelAsset {
  name: string;
  rgbObjId: number;
  maskObjId: number;
  pxW: number;
  pxH: number;
  colorHexClean: string;
  naturalWidthMm: number;
  naturalHeightMm: number;
  colorPlaneRle: Uint8Array;
  alphaRle: Uint8Array;
}

interface PdfLabelOptions {
  fontSizeMm: number;
  colorHex?: string;
  bold?: boolean;
  angleDeg?: number;
  bgHex?: string;
  bgPaddingMm?: number;
  align?: 'center' | 'right' | 'left';
}

/**
 * Pure TypeScript, zero-dependency 1:1 millimeter binary PDF 1.4 writer.
 * - Vector CAD paths (cut lines, dashed crease lines, glue zones, dimension lines & arrowheads)
 *   are emitted as native PDF vector operators in true millimeter coordinates (1 mm = 72/25.4 pt).
 * - In the browser, ALL text labels (Persian RTL panel names + LTR dimensions) are rendered via
 *   cached high-DPI offscreen <canvas> -> 1-bit Indexed Color XObject + 8-bit /SMask alpha channel
 *   with PDF /RunLengthDecode compression: zero external font dependencies, 100% offline, tiny size.
 * - In headless Node environments (unit tests without DOM), falls back cleanly to Helvetica ASCII.
 */
class PdfCanvas {
  readonly pageW: number;
  readonly pageH: number;
  private ops: string[] = [];
  private imageCache = new Map<string, RasterLabelAsset>();
  private images: RasterLabelAsset[] = [];
  private nextObjId = 6; // 1=Catalog, 2=Pages, 3=Page, 4=F1(Helvetica), 5=F2(Helvetica-Bold)

  constructor(pageWidthMm: number, pageHeightMm: number) {
    this.pageW = round1(pageWidthMm);
    this.pageH = round1(pageHeightMm);
  }

  private px(xMm: number): number {
    return xMm * MM_TO_PT;
  }

  private py(yMm: number): number {
    return (this.pageH - yMm) * MM_TO_PT;
  }

  setStroke(hex: string, lineWidthPt = 0.6, dashPt?: [number, number]) {
    const [r, g, b] = hexToRgb01(hex);
    this.ops.push(`${fmt(r)} ${fmt(g)} ${fmt(b)} RG`);
    this.ops.push(`${fmt(lineWidthPt)} w`);
    this.ops.push('1 J 1 j'); // round line cap & join
    if (dashPt) {
      this.ops.push(`[${fmt(dashPt[0])} ${fmt(dashPt[1])}] 0 d`);
    } else {
      this.ops.push('[] 0 d');
    }
  }

  setFill(hex: string) {
    const [r, g, b] = hexToRgb01(hex);
    this.ops.push(`${fmt(r)} ${fmt(g)} ${fmt(b)} rg`);
  }

  lineMm(x1: number, y1: number, x2: number, y2: number) {
    this.ops.push(
      `${fmt(this.px(x1))} ${fmt(this.py(y1))} m ${fmt(this.px(x2))} ${fmt(this.py(y2))} l S`
    );
  }

  linesBatchMm(
    segments: Array<{ x1: number; y1: number; x2: number; y2: number }>,
    strokeHex: string,
    lineWidthPt: number,
    dashPt?: [number, number]
  ) {
    if (segments.length === 0) return;
    this.ops.push('q');
    this.setStroke(strokeHex, lineWidthPt, dashPt);
    for (const s of segments) {
      this.ops.push(
        `${fmt(this.px(s.x1))} ${fmt(this.py(s.y1))} m ${fmt(this.px(s.x2))} ${fmt(this.py(s.y2))} l`
      );
    }
    this.ops.push('S');
    this.ops.push('Q');
  }

  rectMm(
    x: number,
    y: number,
    w: number,
    h: number,
    opts: {
      fillHex?: string;
      strokeHex?: string;
      lineWidthPt?: number;
      dashPt?: [number, number];
    }
  ) {
    if (w <= 0 || h <= 0) return;
    this.ops.push('q');
    if (opts.fillHex) this.setFill(opts.fillHex);
    if (opts.strokeHex) {
      this.setStroke(opts.strokeHex, opts.lineWidthPt ?? 0.6, opts.dashPt);
    }
    const rx = this.px(x);
    const ry = this.py(y + h);
    const rw = w * MM_TO_PT;
    const rh = h * MM_TO_PT;
    const op = opts.fillHex && opts.strokeHex ? 'B' : opts.fillHex ? 'f' : 'S';
    this.ops.push(`${fmt(rx)} ${fmt(ry)} ${fmt(rw)} ${fmt(rh)} re ${op}`);
    this.ops.push('Q');
  }

  polygonMm(
    pts: Point[],
    opts: {
      fillHex?: string;
      strokeHex?: string;
      lineWidthPt?: number;
      dashPt?: [number, number];
    }
  ) {
    if (pts.length < 3) return;
    this.ops.push('q');
    if (opts.fillHex) this.setFill(opts.fillHex);
    if (opts.strokeHex) {
      this.setStroke(opts.strokeHex, opts.lineWidthPt ?? 0.45, opts.dashPt);
    }
    this.ops.push(`${fmt(this.px(pts[0].x))} ${fmt(this.py(pts[0].y))} m`);
    for (let i = 1; i < pts.length; i++) {
      this.ops.push(`${fmt(this.px(pts[i].x))} ${fmt(this.py(pts[i].y))} l`);
    }
    this.ops.push('h');
    const op = opts.fillHex && opts.strokeHex ? 'B' : opts.fillHex ? 'f' : 'S';
    this.ops.push(op);
    this.ops.push('Q');
  }

  /** Draws subtle diagonal vector hatching clipped strictly inside a rectangle (for gripper strips) */
  hatchedRectMm(
    x: number,
    y: number,
    w: number,
    h: number,
    fillHex: string,
    hatchHex: string,
    borderHex: string,
    stepMm = 5.5
  ) {
    if (w <= 0 || h <= 0) return;
    this.rectMm(x, y, w, h, { fillHex });
    this.ops.push('q');
    this.ops.push(
      `${fmt(this.px(x))} ${fmt(this.py(y + h))} ${fmt(w * MM_TO_PT)} ${fmt(h * MM_TO_PT)} re W n`
    );
    this.setStroke(hatchHex, 0.45);
    const span = w + h;
    for (let d = -h; d <= span; d += stepMm) {
      this.ops.push(
        `${fmt(this.px(x + d))} ${fmt(this.py(y))} m ${fmt(this.px(x + d - h))} ${fmt(this.py(y + h))} l`
      );
    }
    this.ops.push('S');
    this.ops.push('Q');
    this.rectMm(x, y, w, h, { strokeHex: borderHex, lineWidthPt: 0.7, dashPt: [4, 2.5] });
  }

  /** Native PDF vector Helvetica ASCII text (used in headless Node tests without DOM) */
  private drawAsciiTextMm(
    text: string,
    cxMm: number,
    cyMm: number,
    maxWidthMm: number,
    maxHeightMm: number,
    opts: PdfLabelOptions
  ) {
    const clean = escapePdfAscii(text);
    if (!clean) return;
    const approxCharW = 0.54;
    let fontSizeMm = Math.min(opts.fontSizeMm, maxHeightMm * 0.82);
    const estWidthMm = Math.max(1, clean.length * fontSizeMm * approxCharW);
    if (estWidthMm > maxWidthMm) {
      fontSizeMm = fontSizeMm * (maxWidthMm / estWidthMm);
    }
    fontSizeMm = Math.max(1.8, fontSizeMm);
    const fontPt = fontSizeMm * MM_TO_PT;
    const textWidthPt = clean.length * fontPt * approxCharW;
    const textHeightPt = fontPt;

    if (opts.bgHex) {
      const padMm = opts.bgPaddingMm ?? 1.2;
      const bwMm = textWidthPt / MM_TO_PT + padMm * 2;
      const bhMm = fontSizeMm * 1.25 + padMm;
      this.drawRotatedRectMm(cxMm, cyMm, bwMm, bhMm, opts.angleDeg ?? 0, opts.bgHex);
    }

    const fontKey = opts.bold ? '/F2' : '/F1';
    const [r, g, b] = hexToRgb01(opts.colorHex ?? '#0F172A');
    const cxPt = this.px(cxMm);
    const cyPt = this.py(cyMm);
    const angleRad = ((opts.angleDeg ?? 0) * Math.PI) / 180;
    const cos = Math.cos(angleRad);
    const sin = Math.sin(angleRad);

    let dxPt = -textWidthPt / 2;
    if (opts.align === 'left') dxPt = 0;
    else if (opts.align === 'right') dxPt = -textWidthPt;
    const dyPt = -textHeightPt * 0.34;

    this.ops.push('q');
    this.ops.push(`1 0 0 1 ${fmt(cxPt)} ${fmt(cyPt)} cm`);
    if (Math.abs(angleRad) > 1e-4) {
      this.ops.push(`${fmt(cos)} ${fmt(sin)} ${fmt(-sin)} ${fmt(cos)} 0 0 cm`);
    }
    this.ops.push(`${fmt(r)} ${fmt(g)} ${fmt(b)} rg`);
    this.ops.push(`BT ${fontKey} ${fmt(fontPt)} Tf ${fmt(dxPt)} ${fmt(dyPt)} Td (${clean}) Tj ET`);
    this.ops.push('Q');
  }

  private drawRotatedRectMm(
    cxMm: number,
    cyMm: number,
    wMm: number,
    hMm: number,
    angleDeg: number,
    fillHex: string
  ) {
    const cxPt = this.px(cxMm);
    const cyPt = this.py(cyMm);
    const wPt = wMm * MM_TO_PT;
    const hPt = hMm * MM_TO_PT;
    const angleRad = (angleDeg * Math.PI) / 180;
    const cos = Math.cos(angleRad);
    const sin = Math.sin(angleRad);
    const [r, g, b] = hexToRgb01(fillHex);

    this.ops.push('q');
    this.ops.push(`1 0 0 1 ${fmt(cxPt)} ${fmt(cyPt)} cm`);
    if (Math.abs(angleRad) > 1e-4) {
      this.ops.push(`${fmt(cos)} ${fmt(sin)} ${fmt(-sin)} ${fmt(cos)} 0 0 cm`);
    }
    this.ops.push(`${fmt(r)} ${fmt(g)} ${fmt(b)} rg`);
    this.ops.push(`${fmt(-wPt / 2)} ${fmt(-hPt / 2)} ${fmt(wPt)} ${fmt(hPt)} re f`);
    this.ops.push('Q');
  }

  /**
   * Renders text (Persian RTL or LTR numbers) on an offscreen high-DPI <canvas> and caches it
   * as a 1-bit Indexed Color Image XObject + 8-bit /SMask alpha channel compressed with /RunLengthDecode.
   * Zero system-font dependencies, crisp anti-aliasing, transparent background, ~10x smaller PDF size.
   */
  private getOrCreateCanvasLabelAsset(
    text: string,
    fontSizeMm: number,
    colorHex: string,
    bold: boolean
  ): RasterLabelAsset | null {
    if (typeof document === 'undefined') return null;

    const bucketMm = Math.max(3, Math.round(fontSizeMm * 2) / 2);
    const colorHexClean = colorHex.replace('#', '').toUpperCase().padEnd(6, '0').slice(0, 6);
    const key = `${text}|${bucketMm}|${colorHexClean}|${bold ? 'b' : 'n'}`;
    const existing = this.imageCache.get(key);
    if (existing) return existing;

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    const rtl = hasRtlChars(text);
    const pxPerMm = bucketMm >= 7 ? 4.5 : 5.5;
    const fontPx = Math.max(18, Math.min(64, Math.round(bucketMm * pxPerMm)));
    const fontFamily = rtl
      ? 'Vazirmatn, Tahoma, "Segoe UI", Arial, sans-serif'
      : '"JetBrains Mono", Vazirmatn, "Segoe UI", Arial, sans-serif';
    const fontSpec = `${bold ? '700' : '600'} ${fontPx}px ${fontFamily}`;

    ctx.font = fontSpec;
    ctx.direction = rtl ? 'rtl' : 'ltr';
    const measured = ctx.measureText(text);
    const padPx = Math.ceil(fontPx * 0.22);
    const rawW = Math.ceil(measured.width) + padPx * 2;
    const rawH = Math.ceil(fontPx * 1.44) + Math.ceil(padPx * 0.5);

    const maxPxW = 860;
    const scale = rawW > maxPxW ? maxPxW / rawW : 1;
    const pxW = Math.max(4, Math.ceil(rawW * scale));
    const pxH = Math.max(4, Math.ceil(rawH * scale));

    canvas.width = pxW;
    canvas.height = pxH;

    const drawCtx = canvas.getContext('2d');
    if (!drawCtx) return null;
    drawCtx.clearRect(0, 0, pxW, pxH);
    drawCtx.save();
    if (scale !== 1) drawCtx.scale(scale, scale);
    drawCtx.font = fontSpec;
    drawCtx.direction = rtl ? 'rtl' : 'ltr';
    drawCtx.textAlign = 'center';
    drawCtx.textBaseline = 'middle';
    drawCtx.fillStyle = `#${colorHexClean}`;
    drawCtx.fillText(text, rawW / 2, rawH / 2 + fontPx * 0.04);
    drawCtx.restore();

    const imgData = drawCtx.getImageData(0, 0, pxW, pxH).data;
    const pixelCount = pxW * pxH;
    const alphaBytes = new Uint8Array(pixelCount);
    for (let i = 0; i < pixelCount; i++) {
      alphaBytes[i] = imgData[i * 4 + 3];
    }

    // 1-bit Indexed color plane (all 0s -> palette index 0 = foreground colorHexClean)
    const rowBytes = Math.ceil(pxW / 8);
    const colorPlaneRaw = new Uint8Array(rowBytes * pxH); // zero-filled
    const colorPlaneRle = encodeRunLength(colorPlaneRaw);
    const alphaRle = encodeRunLength(alphaBytes);

    const maskObjId = this.nextObjId++;
    const rgbObjId = this.nextObjId++;
    const name = `Im${this.images.length + 1}`;
    const naturalWidthMm = (rawW / fontPx) * bucketMm;
    const naturalHeightMm = (rawH / fontPx) * bucketMm;

    const asset: RasterLabelAsset = {
      name,
      rgbObjId,
      maskObjId,
      pxW,
      pxH,
      colorHexClean,
      naturalWidthMm,
      naturalHeightMm,
      colorPlaneRle,
      alphaRle,
    };

    this.imageCache.set(key, asset);
    this.images.push(asset);
    return asset;
  }

  /**
   * Draws a label (Persian RTL or LTR numbers/dims) centered at (cxMm, cyMm),
   * automatically scaling down if needed so it NEVER overflows (maxWidthMm × maxHeightMm).
   */
  drawLabelMm(
    textFa: string,
    fallbackAscii: string,
    cxMm: number,
    cyMm: number,
    maxWidthMm: number,
    maxHeightMm: number,
    opts: PdfLabelOptions
  ) {
    if (maxWidthMm <= 1 || maxHeightMm <= 1) return;

    const colorHex = opts.colorHex ?? '#0F172A';
    const bold = opts.bold ?? true;
    const asset = this.getOrCreateCanvasLabelAsset(textFa, opts.fontSizeMm, colorHex, bold);
    if (!asset) {
      // Headless Node fallback (unit tests)
      this.drawAsciiTextMm(fallbackAscii, cxMm, cyMm, maxWidthMm, maxHeightMm, opts);
      return;
    }

    const bucketMm = Math.max(3, Math.round(opts.fontSizeMm * 2) / 2);
    const ratio = opts.fontSizeMm / bucketMm;
    let drawW = asset.naturalWidthMm * ratio;
    let drawH = asset.naturalHeightMm * ratio;

    const clampScale = Math.min(1, maxWidthMm / drawW, maxHeightMm / drawH);
    drawW *= clampScale;
    drawH *= clampScale;

    let anchorX = cxMm;
    if (opts.align === 'right') {
      anchorX = cxMm - drawW / 2;
    } else if (opts.align === 'left') {
      anchorX = cxMm + drawW / 2;
    }

    const angleDeg = opts.angleDeg ?? 0;
    if (opts.bgHex) {
      const padMm = opts.bgPaddingMm ?? 1.2;
      this.drawRotatedRectMm(anchorX, cyMm, drawW + padMm * 2, drawH + padMm * 0.7, angleDeg, opts.bgHex);
    }

    const cxPt = this.px(anchorX);
    const cyPt = this.py(cyMm);
    const wPt = drawW * MM_TO_PT;
    const hPt = drawH * MM_TO_PT;
    const angleRad = (angleDeg * Math.PI) / 180;
    const cos = Math.cos(angleRad);
    const sin = Math.sin(angleRad);

    this.ops.push('q');
    this.ops.push(`1 0 0 1 ${fmt(cxPt)} ${fmt(cyPt)} cm`);
    if (Math.abs(angleRad) > 1e-4) {
      this.ops.push(`${fmt(cos)} ${fmt(sin)} ${fmt(-sin)} ${fmt(cos)} 0 0 cm`);
    }
    this.ops.push(`${fmt(wPt)} 0 0 ${fmt(hPt)} ${fmt(-wPt / 2)} ${fmt(-hPt / 2)} cm`);
    this.ops.push(`/${asset.name} Do`);
    this.ops.push('Q');
  }

  /** Draws an industrial CAD dimension line with extension ticks, filled vector arrowheads, and halo label */
  drawDimensionMm(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    offsetMm: number,
    orientation: 'horizontal' | 'vertical',
    labelFa: string,
    fallbackAscii: string,
    options?: {
      colorHex?: string;
      fontSizeMm?: number;
      bold?: boolean;
    }
  ) {
    const colorHex = options?.colorHex ?? '#1E3A8A';
    const fontSizeMm = options?.fontSizeMm ?? 4.2;
    const bold = options?.bold ?? true;
    const sign = offsetMm >= 0 ? 1 : -1;
    const gapMm = 1.6;
    const overshootMm = 2.6;

    const spanMm =
      orientation === 'horizontal' ? Math.abs(x2 - x1) : Math.abs(y2 - y1);
    if (spanMm < 1) return;

    const arrowLen = Math.min(3.2, spanMm * 0.24);
    const arrowHalfW = arrowLen * 0.34;

    if (orientation === 'horizontal') {
      const lx1 = Math.min(x1, x2);
      const lx2 = Math.max(x1, x2);
      const dimY = y1 + offsetMm;
      const extStartY = y1 + sign * gapMm;
      const extEndY = dimY + sign * overshootMm;

      this.ops.push('q');
      this.setStroke(colorHex, 0.38);
      this.lineMm(lx1, extStartY, lx1, extEndY);
      this.lineMm(lx2, extStartY, lx2, extEndY);
      this.setStroke(colorHex, 0.55);
      this.lineMm(lx1, dimY, lx2, dimY);
      this.ops.push('Q');

      this.polygonMm(
        [
          { x: lx1, y: dimY },
          { x: lx1 + arrowLen, y: dimY - arrowHalfW },
          { x: lx1 + arrowLen, y: dimY + arrowHalfW },
        ],
        { fillHex: colorHex }
      );
      this.polygonMm(
        [
          { x: lx2, y: dimY },
          { x: lx2 - arrowLen, y: dimY - arrowHalfW },
          { x: lx2 - arrowLen, y: dimY + arrowHalfW },
        ],
        { fillHex: colorHex }
      );

      const midX = (lx1 + lx2) / 2;
      const labelY = spanMm < 24 ? dimY + sign * (fontSizeMm * 1.1) : dimY;
      this.drawLabelMm(
        labelFa,
        fallbackAscii,
        midX,
        labelY,
        Math.max(spanMm - 6, 18),
        fontSizeMm * 1.9,
        {
          fontSizeMm,
          colorHex,
          bold,
          bgHex: '#FFFFFF',
          bgPaddingMm: 1.2,
        }
      );
    } else {
      const ly1 = Math.min(y1, y2);
      const ly2 = Math.max(y1, y2);
      const dimX = x1 + offsetMm;
      const extStartX = x1 + sign * gapMm;
      const extEndX = dimX + sign * overshootMm;

      this.ops.push('q');
      this.setStroke(colorHex, 0.38);
      this.lineMm(extStartX, ly1, extEndX, ly1);
      this.lineMm(extStartX, ly2, extEndX, ly2);
      this.setStroke(colorHex, 0.55);
      this.lineMm(dimX, ly1, dimX, ly2);
      this.ops.push('Q');

      this.polygonMm(
        [
          { x: dimX, y: ly1 },
          { x: dimX - arrowHalfW, y: ly1 + arrowLen },
          { x: dimX + arrowHalfW, y: ly1 + arrowLen },
        ],
        { fillHex: colorHex }
      );
      this.polygonMm(
        [
          { x: dimX, y: ly2 },
          { x: dimX - arrowHalfW, y: ly2 - arrowLen },
          { x: dimX + arrowHalfW, y: ly2 - arrowLen },
        ],
        { fillHex: colorHex }
      );

      const midY = (ly1 + ly2) / 2;
      this.drawLabelMm(
        labelFa,
        fallbackAscii,
        dimX,
        midY,
        Math.max(spanMm - 6, 22),
        fontSizeMm * 1.9,
        {
          fontSizeMm,
          colorHex,
          bold,
          angleDeg: 90,
          bgHex: '#FFFFFF',
          bgPaddingMm: 1.2,
        }
      );
    }
  }

  /** Serializes the complete PDF 1.4 document with exact binary byte-offset xref table */
  build(titleAscii: string): Uint8Array {
    const encoder = new TextEncoder();
    const chunks: Uint8Array[] = [];
    let byteOffset = 0;

    const pushBytes = (bytes: Uint8Array) => {
      chunks.push(bytes);
      byteOffset += bytes.length;
    };

    const pushStr = (str: string) => {
      pushBytes(encoder.encode(str));
    };

    const contentObjId = this.nextObjId++;
    const infoObjId = this.nextObjId++;
    const totalObjects = infoObjId;

    // PDF 1.4 binary header
    pushBytes(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

    const offsets = new Array<number>(totalObjects + 1).fill(0);

    const writeAsciiObj = (id: number, body: string) => {
      offsets[id] = byteOffset;
      pushStr(`${id} 0 obj\n${body}\nendobj\n`);
    };

    const writeStreamObj = (id: number, dictEntries: string, streamData: Uint8Array) => {
      offsets[id] = byteOffset;
      pushStr(`${id} 0 obj\n<< ${dictEntries} /Length ${streamData.length} >>\nstream\n`);
      pushBytes(streamData);
      pushStr(`\nendstream\nendobj\n`);
    };

    // 1: Catalog
    writeAsciiObj(1, `<< /Type /Catalog /Pages 2 0 R >>`);

    // 2: Pages
    writeAsciiObj(2, `<< /Type /Pages /Kids [3 0 R] /Count 1 >>`);

    // 3: Page (exact 1:1 mm MediaBox)
    const xObjectEntries = this.images.map((img) => `/${img.name} ${img.rgbObjId} 0 R`).join(' ');
    const xObjDict = this.images.length > 0 ? `/XObject << ${xObjectEntries} >>` : '';
    const pageWpt = fmt(this.pageW * MM_TO_PT);
    const pageHpt = fmt(this.pageH * MM_TO_PT);
    writeAsciiObj(
      3,
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWpt} ${pageHpt}] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> ${xObjDict} >> /Contents ${contentObjId} 0 R >>`
    );

    // 4 & 5: Built-in Helvetica Type1 Fonts (used only in Node headless fallback)
    writeAsciiObj(4, `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>`);
    writeAsciiObj(5, `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>`);

    // Image XObjects (1-bit Indexed Color + 8-bit /SMask alpha, both /RunLengthDecode compressed)
    for (const img of this.images) {
      writeStreamObj(
        img.maskObjId,
        `/Type /XObject /Subtype /Image /Width ${img.pxW} /Height ${img.pxH} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /RunLengthDecode`,
        img.alphaRle
      );
      writeStreamObj(
        img.rgbObjId,
        `/Type /XObject /Subtype /Image /Width ${img.pxW} /Height ${img.pxH} /ColorSpace [/Indexed /DeviceRGB 0 <${img.colorHexClean}>] /BitsPerComponent 1 /Filter /RunLengthDecode /SMask ${img.maskObjId} 0 R`,
        img.colorPlaneRle
      );
    }

    // Content stream
    const contentBytes = encoder.encode(this.ops.join('\n'));
    writeStreamObj(contentObjId, '', contentBytes);

    // Info metadata dictionary
    const safeTitle = escapePdfAscii(titleAscii);
    writeAsciiObj(
      infoObjId,
      `<< /Title (${safeTitle}) /Creator (Ghalebsaz Smart Packaging CAD) /Producer (Ghalebsaz Vector PDF 1.4) >>`
    );

    // Cross-reference table
    const xrefOffset = byteOffset;
    let xref = `xref\n0 ${totalObjects + 1}\n0000000000 65535 f \n`;
    for (let id = 1; id <= totalObjects; id++) {
      xref += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`;
    }
    xref += `trailer\n<< /Size ${totalObjects + 1} /Root 1 0 R /Info ${infoObjId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
    pushStr(xref);

    const totalLen = chunks.reduce((sum, c) => sum + c.length, 0);
    const out = new Uint8Array(totalLen);
    let cursor = 0;
    for (const c of chunks) {
      out.set(c, cursor);
      cursor += c.length;
    }
    return out;
  }
}

// =============================================================================
// SHARED CAD GEOMETRY & PANEL LABEL HELPERS
// =============================================================================

function createVariantGeomResolver(baseGeom: DieLineGeometry) {
  const cache = new Map<string, DieLineGeometry>();
  cache.set(`standard:${baseGeom.glueSide ?? 'left'}`, baseGeom);
  return (p: Placement): DieLineGeometry => {
    const tuckPanel = p.variant === 'front-tuck' ? 'front' : 'back';
    const glueSide: GlueSide = p.glueSide ?? 'left';
    const key = `${p.variant ?? 'standard'}:${glueSide}`;
    let found = cache.get(key);
    if (!found) {
      found = generateDieLine(baseGeom.params, tuckPanel, glueSide);
      cache.set(key, found);
    }
    return found;
  };
}

interface PanelDescriptor {
  titleFa: string;
  titleShortFa: string;
  asciiName: string;
  sizeText: string;
  localCx: number;
  localCy: number;
  localW: number;
  localH: number;
  isGlue?: boolean;
}

function getBlankPanels(geom: DieLineGeometry): PanelDescriptor[] {
  const { length: L, width: W, height: H, glueFlap: G } = geom.params;
  const bodyOffset = geom.glueSide === 'left' ? G : 0;
  const x1 = bodyOffset;
  const x2 = bodyOffset + L;
  const x3 = bodyOffset + L + W;
  const x4 = bodyOffset + 2 * L + W;
  const x5 = bodyOffset + 2 * L + 2 * W;
  const midY = (geom.bodyTop + geom.bodyBottom) / 2;

  const panels: PanelDescriptor[] = [
    {
      titleFa: 'رو (Front)',
      titleShortFa: 'رو',
      asciiName: 'Front',
      sizeText: `${L} x ${H}`,
      localCx: (x1 + x2) / 2,
      localCy: midY,
      localW: L,
      localH: H,
    },
    {
      titleFa: 'بغل ۱',
      titleShortFa: 'بغل ۱',
      asciiName: 'Side 1',
      sizeText: `${W} x ${H}`,
      localCx: (x2 + x3) / 2,
      localCy: midY,
      localW: W,
      localH: H,
    },
    {
      titleFa: 'پشت (Back)',
      titleShortFa: 'پشت',
      asciiName: 'Back',
      sizeText: `${L} x ${H}`,
      localCx: (x3 + x4) / 2,
      localCy: midY,
      localW: L,
      localH: H,
    },
    {
      titleFa: 'بغل ۲',
      titleShortFa: 'بغل ۲',
      asciiName: 'Side 2',
      sizeText: `${W} x ${H}`,
      localCx: (x4 + x5) / 2,
      localCy: midY,
      localW: W,
      localH: H,
    },
    {
      titleFa: 'لب چسب',
      titleShortFa: 'لب چسب',
      asciiName: 'Glue Flap',
      sizeText: `${G} mm`,
      localCx: geom.glueSide === 'left' ? G / 2 : x5 + G / 2,
      localCy: midY,
      localW: G,
      localH: H,
      isGlue: true,
    },
  ];

  return panels;
}

function drawPlacedBlankGeometry(
  pdf: PdfCanvas,
  activeGeom: DieLineGeometry,
  placement: Placement,
  offsetX: number,
  offsetY: number,
  strokeScale = 1
) {
  const flipY = Boolean(placement.flipY);

  // 1. Subtle sky-blue glue zones
  for (const gz of activeGeom.glueZones) {
    const worldPts = gz.points.map((pt) => {
      const r = rotatePoint(pt, activeGeom.width, activeGeom.height, placement.rotation, flipY);
      return {
        x: offsetX + placement.x + r.x,
        y: offsetY + placement.y + r.y,
      };
    });
    pdf.polygonMm(worldPts, {
      fillHex: '#EFF6FF',
      strokeHex: '#60A5FA',
      lineWidthPt: 0.35 * strokeScale,
    });
  }

  // 2. Vector cut & crease segments
  const cutSegs: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
  const creaseSegs: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];

  for (const s of activeGeom.segments) {
    const a = rotatePoint(
      { x: s.x1, y: s.y1 },
      activeGeom.width,
      activeGeom.height,
      placement.rotation,
      flipY
    );
    const b = rotatePoint(
      { x: s.x2, y: s.y2 },
      activeGeom.width,
      activeGeom.height,
      placement.rotation,
      flipY
    );
    const item = {
      x1: offsetX + placement.x + a.x,
      y1: offsetY + placement.y + a.y,
      x2: offsetX + placement.x + b.x,
      y2: offsetY + placement.y + b.y,
    };
    if (s.kind === 'cut') cutSegs.push(item);
    else creaseSegs.push(item);
  }

  pdf.linesBatchMm(creaseSegs, '#059669', 0.55 * strokeScale, [4.2, 2.5]);
  pdf.linesBatchMm(cutSegs, '#DC2626', 0.78 * strokeScale);
}

function drawPlacedBlankLabels(
  pdf: PdfCanvas,
  activeGeom: DieLineGeometry,
  placement: Placement,
  offsetX: number,
  offsetY: number,
  mode: 'single' | 'cutsheet' | 'fullsheet'
) {
  const flipY = Boolean(placement.flipY);
  const isRotated90 = placement.rotation === 90 || placement.rotation === 270;
  const panels = getBlankPanels(activeGeom);

  for (const panel of panels) {
    const r = rotatePoint(
      { x: panel.localCx, y: panel.localCy },
      activeGeom.width,
      activeGeom.height,
      placement.rotation,
      flipY
    );
    const wx = offsetX + placement.x + r.x;
    const wy = offsetY + placement.y + r.y;

    const worldW = isRotated90 ? panel.localH : panel.localW;
    const worldH = isRotated90 ? panel.localW : panel.localH;

    // Choose upright (0°) or vertical-readable (90° CCW) orientation to maximize legibility inside panel
    const preferVertical = panel.isGlue
      ? worldH > worldW
      : worldH > worldW * 1.45 && worldW < 36;
    const angleDeg = preferVertical ? 90 : 0;
    const availW = (preferVertical ? worldH : worldW) * 0.84;
    const availH = (preferVertical ? worldW : worldH) * 0.78;

    if (panel.isGlue) {
      const fontMm = mode === 'single' ? 4.4 : mode === 'cutsheet' ? 3.8 : 3.2;
      pdf.drawLabelMm(
        'لب چسب',
        'Glue',
        wx,
        wy,
        availW,
        Math.min(availH, fontMm * 1.6),
        {
          fontSizeMm: fontMm,
          colorHex: '#1D4ED8',
          bold: true,
          angleDeg,
        }
      );
      continue;
    }

    const titleText = mode === 'single' ? panel.titleFa : panel.titleShortFa;
    const baseTitleFont =
      mode === 'single'
        ? Math.min(8.5, Math.max(4.5, Math.min(worldW, worldH) * 0.14))
        : mode === 'cutsheet'
        ? Math.min(7.2, Math.max(3.8, Math.min(worldW, worldH) * 0.14))
        : Math.min(6.4, Math.max(3.4, Math.min(worldW, worldH) * 0.14));

    const showSizeLine = mode !== 'fullsheet' || Math.min(worldW, worldH) >= 34;

    if (showSizeLine) {
      const subFont = Math.max(2.6, baseTitleFont * 0.68);
      const sepMm = baseTitleFont * 0.72;
      const dx = preferVertical ? -sepMm : 0;
      const dy = preferVertical ? 0 : -sepMm;

      pdf.drawLabelMm(
        titleText,
        panel.asciiName,
        wx + dx,
        wy + dy,
        availW,
        availH * 0.48,
        {
          fontSizeMm: baseTitleFont,
          colorHex: '#0F172A',
          bold: true,
          angleDeg,
        }
      );

      pdf.drawLabelMm(
        panel.sizeText,
        panel.sizeText,
        wx - dx,
        wy - dy,
        availW,
        availH * 0.36,
        {
          fontSizeMm: subFont,
          colorHex: '#475569',
          bold: false,
          angleDeg,
        }
      );
    } else {
      pdf.drawLabelMm(
        titleText,
        panel.asciiName,
        wx,
        wy,
        availW,
        availH * 0.75,
        {
          fontSizeMm: baseTitleFont,
          colorHex: '#0F172A',
          bold: true,
          angleDeg,
        }
      );
    }
  }

  // On multi-up sheets, place a crisp blank ID badge (#1, #2, ...) near the top of the Front panel
  if (mode !== 'single') {
    const front = panels[0];
    const badgeLocalY = activeGeom.bodyTop + Math.min(14, activeGeom.params.height * 0.16);
    const rp = rotatePoint(
      { x: front.localCx, y: badgeLocalY },
      activeGeom.width,
      activeGeom.height,
      placement.rotation,
      flipY
    );
    const rotTag = placement.flipY ? '180°' : `${placement.rotation}°`;
    const badgeText = `#${placement.id} (${rotTag})`;
    const badgeFont = mode === 'cutsheet' ? 3.8 : 3.2;
    pdf.drawLabelMm(
      badgeText,
      badgeText,
      offsetX + placement.x + rp.x,
      offsetY + placement.y + rp.y,
      Math.max(18, Math.min(front.localW, activeGeom.params.height) * 0.8),
      badgeFont * 1.6,
      {
        fontSizeMm: badgeFont,
        colorHex: '#1D4ED8',
        bold: true,
        bgHex: '#EFF6FF',
        bgPaddingMm: 1.0,
      }
    );
  }
}

function drawLegendBar(
  pdf: PdfCanvas,
  x: number,
  y: number,
  width: number,
  items: Array<{ colorHex: string; dashed?: boolean; fillHex?: string; labelFa: string; ascii: string }>
) {
  const step = width / items.length;
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const cx = x + width - (i + 0.5) * step; // RTL visual ordering from right to left
    const swatchX = cx + 12;
    if (it.fillHex) {
      pdf.rectMm(swatchX, y - 2, 8, 4, {
        fillHex: it.fillHex,
        strokeHex: it.colorHex,
        lineWidthPt: 0.5,
      });
    } else {
      pdf.linesBatchMm(
        [{ x1: swatchX, y1: y, x2: swatchX + 9, y2: y }],
        it.colorHex,
        1.1,
        it.dashed ? [3.5, 2] : undefined
      );
    }
    pdf.drawLabelMm(
      it.labelFa,
      it.ascii,
      swatchX - 2,
      y,
      step - 16,
      5.5,
      {
        fontSizeMm: 3.6,
        colorHex: '#334155',
        bold: false,
        align: 'right',
      }
    );
  }
}

// =============================================================================
// 1. SINGLE BOX DIE-LINE PDF (1:1 mm + ALL DIMENSIONS + ALL PANEL NAMES)
// =============================================================================

export function generateSingleDieLinePDF(geom: DieLineGeometry): Uint8Array {
  const { length: L, width: W, height: H, glueFlap: G, tuckFlap: T, boxType } = geom.params;
  const meta = BOX_TYPE_META[boxType];
  const topReach = round1(geom.bodyTop);
  const bottomReach = round1(geom.height - geom.bodyBottom);

  const marginLeft = 40;
  const marginRight = 38;
  const marginTop = 48;
  const marginBottom = 42;

  const pageW = Math.max(210, geom.width + marginLeft + marginRight);
  const pageH = Math.max(180, geom.height + marginTop + marginBottom);

  const pdf = new PdfCanvas(pageW, pageH);

  // Clean white sheet backdrop + subtle engineering frame
  pdf.rectMm(0, 0, pageW, pageH, { fillHex: '#FFFFFF' });
  pdf.rectMm(6, 6, pageW - 12, pageH - 12, { strokeHex: '#CBD5E1', lineWidthPt: 0.6 });

  // Engineering Title Strip (Top)
  pdf.rectMm(6, 6, pageW - 12, 18, { fillHex: '#F8FAFC', strokeHex: '#CBD5E1', lineWidthPt: 0.6 });
  const titleFa = `نقشه قالب تکی — ${meta.title} · ${ltr(meta.standardCode)}`;
  const titleAscii = `Single Box Die-Line - ${meta.standardCode}`;
  pdf.drawLabelMm(titleFa, titleAscii, pageW - 12, 12.5, pageW * 0.62, 7.5, {
    fontSizeMm: 5.2,
    colorHex: '#0F172A',
    bold: true,
    align: 'right',
  });
  const specsAscii = `L=${L} x W=${W} x H=${H} mm  |  G=${G}  T=${T}  |  Scale 1:1 mm`;
  pdf.drawLabelMm(specsAscii, specsAscii, 12, 12.5, pageW * 0.44, 6, {
    fontSizeMm: 3.8,
    colorHex: '#1E3A8A',
    bold: true,
    align: 'left',
  });
  const ruleStatsFa = `ابعاد گسترده: ${ltr(`${geom.width} × ${geom.height} mm`)}  |  طول تیغ برش: ${ltr(`${Math.round(geom.cutLengthMm)} mm`)}  |  طول خط تا: ${ltr(`${Math.round(geom.creaseLengthMm)} mm`)}`;
  const ruleStatsAscii = `Blank: ${geom.width}x${geom.height} mm | Cut: ${Math.round(geom.cutLengthMm)} mm | Crease: ${Math.round(geom.creaseLengthMm)} mm`;
  pdf.drawLabelMm(ruleStatsFa, ruleStatsAscii, pageW / 2, 20.5, pageW - 28, 5, {
    fontSizeMm: 3.5,
    colorHex: '#475569',
    bold: false,
  });

  // Center blank horizontally within printable margins
  const ox = round1(marginLeft + (pageW - marginLeft - marginRight - geom.width) / 2);
  const oy = marginTop;

  const singlePlacement: Placement = {
    id: 1,
    x: 0,
    y: 0,
    rotation: 0,
    w: geom.width,
    h: geom.height,
    zone: 'primary',
    glueSide: geom.glueSide,
  };

  // Draw 1:1 mm CAD vector die-line + panel labels
  drawPlacedBlankGeometry(pdf, geom, singlePlacement, ox, oy, 1);
  drawPlacedBlankLabels(pdf, geom, singlePlacement, ox, oy, 'single');

  // Extra flap face labels (Top Tuck & Bottom Closure)
  const bodyOffset = geom.glueSide === 'left' ? G : 0;
  const x1 = ox + bodyOffset;
  const x2 = x1 + L;
  const x3 = x2 + W;
  const x4 = x3 + L;
  const x5 = x4 + W;

  // Top tuck lid label (on panel 3 = Back for standard blank)
  pdf.drawLabelMm(
    'درب بالا',
    'Top Lid',
    (x3 + x4) / 2,
    oy + geom.bodyTop - W / 2,
    L * 0.8,
    Math.max(8, W * 0.5),
    { fontSizeMm: Math.min(4.8, W * 0.16), colorHex: '#475569', bold: true }
  );
  pdf.drawLabelMm(
    'زبانه',
    'Tuck',
    (x3 + x4) / 2,
    oy + geom.bodyTop - W - T / 2,
    L * 0.7,
    Math.max(6, T * 0.65),
    { fontSizeMm: Math.min(3.6, T * 0.25), colorHex: '#64748B', bold: false }
  );

  // Bottom flap label by box type
  if (boxType === 'pharma-rte') {
    pdf.drawLabelMm(
      'درب پایین',
      'Bottom Lid',
      (x1 + x2) / 2,
      oy + geom.bodyBottom + W / 2,
      L * 0.8,
      Math.max(8, W * 0.5),
      { fontSizeMm: Math.min(4.8, W * 0.16), colorHex: '#475569', bold: true }
    );
  } else if (boxType === 'snap-lock') {
    pdf.drawLabelMm(
      'کف قفلی (نری)',
      'Snap Male',
      (x1 + x2) / 2,
      oy + geom.bodyBottom + bottomReach * 0.42,
      L * 0.78,
      Math.max(7, bottomReach * 0.45),
      { fontSizeMm: Math.min(4.0, bottomReach * 0.14), colorHex: '#475569', bold: true }
    );
    pdf.drawLabelMm(
      'کف قفلی (مادگی)',
      'Snap Female',
      (x3 + x4) / 2,
      oy + geom.bodyBottom + bottomReach * 0.38,
      L * 0.78,
      Math.max(7, bottomReach * 0.45),
      { fontSizeMm: Math.min(4.0, bottomReach * 0.14), colorHex: '#475569', bold: true }
    );
  } else {
    pdf.drawLabelMm(
      'کف لاک باتم',
      'Auto-Lock',
      (x1 + x2) / 2,
      oy + geom.bodyBottom + bottomReach * 0.45,
      L * 0.72,
      Math.max(7, bottomReach * 0.48),
      { fontSizeMm: Math.min(4.0, bottomReach * 0.16), colorHex: '#475569', bold: true }
    );
    pdf.drawLabelMm(
      'کف لاک باتم',
      'Auto-Lock',
      (x3 + x4) / 2,
      oy + geom.bodyBottom + bottomReach * 0.45,
      L * 0.72,
      Math.max(7, bottomReach * 0.48),
      { fontSizeMm: Math.min(4.0, bottomReach * 0.16), colorHex: '#475569', bold: true }
    );
  }

  // =========================================================
  // ENGINEERING DIMENSION LINES (Top panel chain, Left vertical chain, Bottom total W, Right total H)
  // =========================================================

  // Top chain: G, L, W, L, W
  const topDimOffset = -12;
  if (geom.glueSide === 'left') {
    pdf.drawDimensionMm(ox, oy, x1, oy, topDimOffset, 'horizontal', `${G}`, `${G}`, {
      colorHex: '#1D4ED8',
      fontSizeMm: 3.4,
    });
  } else {
    pdf.drawDimensionMm(x5, oy, ox + geom.width, oy, topDimOffset, 'horizontal', `${G}`, `${G}`, {
      colorHex: '#1D4ED8',
      fontSizeMm: 3.4,
    });
  }
  pdf.drawDimensionMm(x1, oy, x2, oy, topDimOffset, 'horizontal', `L = ${L}`, `L = ${L}`, {
    colorHex: '#334155',
    fontSizeMm: 3.8,
  });
  pdf.drawDimensionMm(x2, oy, x3, oy, topDimOffset, 'horizontal', `W = ${W}`, `W = ${W}`, {
    colorHex: '#334155',
    fontSizeMm: 3.8,
  });
  pdf.drawDimensionMm(x3, oy, x4, oy, topDimOffset, 'horizontal', `L = ${L}`, `L = ${L}`, {
    colorHex: '#334155',
    fontSizeMm: 3.8,
  });
  pdf.drawDimensionMm(x4, oy, x5, oy, topDimOffset, 'horizontal', `W = ${W}`, `W = ${W}`, {
    colorHex: '#334155',
    fontSizeMm: 3.8,
  });

  // Left vertical chain: topReach, H, bottomReach
  const leftDimOffset = -15;
  pdf.drawDimensionMm(
    ox,
    oy,
    ox,
    oy + geom.bodyTop,
    leftDimOffset,
    'vertical',
    `${topReach} mm`,
    `${topReach} mm`,
    { colorHex: '#475569', fontSizeMm: 3.6 }
  );
  pdf.drawDimensionMm(
    ox,
    oy + geom.bodyTop,
    ox,
    oy + geom.bodyBottom,
    leftDimOffset,
    'vertical',
    `H = ${H} mm`,
    `H = ${H} mm`,
    { colorHex: '#0F172A', fontSizeMm: 4.1 }
  );
  pdf.drawDimensionMm(
    ox,
    oy + geom.bodyBottom,
    ox,
    oy + geom.height,
    leftDimOffset,
    'vertical',
    `${bottomReach} mm`,
    `${bottomReach} mm`,
    { colorHex: '#475569', fontSizeMm: 3.6 }
  );

  // Bottom total unfolded width
  pdf.drawDimensionMm(
    ox,
    oy + geom.height,
    ox + geom.width,
    oy + geom.height,
    14,
    'horizontal',
    `عرض کل گسترده: ${ltr(`${geom.width} mm`)}`,
    `Total Width: ${geom.width} mm`,
    { colorHex: '#1E3A8A', fontSizeMm: 4.4 }
  );

  // Right total blank height
  pdf.drawDimensionMm(
    ox + geom.width,
    oy,
    ox + geom.width,
    oy + geom.height,
    15,
    'vertical',
    `ارتفاع کل: ${ltr(`${geom.height} mm`)}`,
    `Total Height: ${geom.height} mm`,
    { colorHex: '#1E3A8A', fontSizeMm: 4.4 }
  );

  // Bottom Legend Bar
  const legendY = pageH - 13;
  pdf.rectMm(6, pageH - 20, pageW - 12, 14, { fillHex: '#F8FAFC', strokeHex: '#CBD5E1', lineWidthPt: 0.6 });
  drawLegendBar(pdf, 12, legendY, pageW - 24, [
    { colorHex: '#DC2626', labelFa: 'خط برش (Cut)', ascii: 'Cut Line' },
    { colorHex: '#059669', dashed: true, labelFa: 'خط تا (Crease)', ascii: 'Crease Line' },
    { colorHex: '#60A5FA', fillHex: '#EFF6FF', labelFa: 'ناحیه چسب (Glue)', ascii: 'Glue Zone' },
    { colorHex: '#1E3A8A', labelFa: 'اندازه‌گذاری (mm)', ascii: 'Dimensions (mm)' },
  ]);

  return pdf.build(`Single Die-Line ${boxType} ${L}x${W}x${H}mm`);
}

// =============================================================================
// 2. CUT PRESS SHEET PDF («شیت بعد از برش» — 1:1 mm + DIMENSIONS + PANEL NAMES)
// =============================================================================

export function generateCutSheetPDF(
  geom: DieLineGeometry,
  cluster: ClusterPattern,
  margins: SheetMargins
): Uint8Array {
  const data = buildCutSheetExportData(cluster, margins);
  const { cutWidthMm: cw, cutHeightMm: ch, gripperRect: gRect, printableRect: pRect, placements } = data;
  const gripOnLength = margins.gripperEdge === 'length';
  const meta = BOX_TYPE_META[geom.params.boxType];

  const marginLeft = 36;
  const marginRight = 36;
  const marginTop = 48;
  const marginBottom = 40;

  const pageW = Math.max(240, cw + marginLeft + marginRight);
  const pageH = Math.max(220, ch + marginTop + marginBottom);

  const pdf = new PdfCanvas(pageW, pageH);
  pdf.rectMm(0, 0, pageW, pageH, { fillHex: '#FFFFFF' });
  pdf.rectMm(6, 6, pageW - 12, pageH - 12, { strokeHex: '#CBD5E1', lineWidthPt: 0.6 });

  // Title Header
  pdf.rectMm(6, 6, pageW - 12, 18, { fillHex: '#F8FAFC', strokeHex: '#CBD5E1', lineWidthPt: 0.6 });
  const titleFa = `نقشه شیت بعد از برش (${ltr(`${cluster.size}-Up`)}) — ${meta.title}`;
  const titleAscii = `Cut Press Sheet (${cluster.size}-Up) - ${meta.standardCode}`;
  pdf.drawLabelMm(titleFa, titleAscii, pageW - 12, 12.5, pageW * 0.6, 7.5, {
    fontSizeMm: 5.2,
    colorHex: '#0F172A',
    bold: true,
    align: 'right',
  });
  const dimSummaryAscii = `Cut Sheet: ${cw} x ${ch} mm  |  Box: ${geom.params.length}x${geom.params.width}x${geom.params.height} mm  |  1:1`;
  pdf.drawLabelMm(dimSummaryAscii, dimSummaryAscii, 12, 12.5, pageW * 0.45, 6, {
    fontSizeMm: 3.8,
    colorHex: '#1D4ED8',
    bold: true,
    align: 'left',
  });
  const subFa = `ابعاد بلوک قالب: ${ltr(`${cluster.widthMm} × ${cluster.heightMm} mm`)}  |  حاشیه: ${ltr(`${margins.sideMarginMm} mm`)}  |  لب‌گیر (${gripOnLength ? 'روی طول' : 'روی عرض'}): ${ltr(`${margins.gripperMm} mm`)}`;
  const subAscii = `Die Block: ${cluster.widthMm}x${cluster.heightMm} mm | Margin: ${margins.sideMarginMm} mm | Gripper (${gripOnLength ? 'Length' : 'Width'}): ${margins.gripperMm} mm`;
  pdf.drawLabelMm(subFa, subAscii, pageW / 2, 20.5, pageW - 28, 5, {
    fontSizeMm: 3.5,
    colorHex: '#475569',
    bold: false,
  });

  const ox = round1(marginLeft + (pageW - marginLeft - marginRight - cw) / 2);
  const oy = marginTop;

  // 1. Cut Press Sheet Outer Guillotine Boundary
  pdf.rectMm(ox, oy, cw, ch, {
    fillHex: '#FFFFFF',
    strokeHex: '#1D4ED8',
    lineWidthPt: 1.2,
  });

  // 2. Printing Gripper Band + label
  if (gRect.w > 0 && gRect.h > 0) {
    pdf.hatchedRectMm(
      ox + gRect.x,
      oy + gRect.y,
      gRect.w,
      gRect.h,
      '#FEF3C7',
      '#F59E0B',
      '#D97706',
      6
    );
    const gripLabelFa = `لب‌گیر (${ltr(`${margins.gripperMm} mm`)})`;
    const gripLabelAscii = `Gripper (${margins.gripperMm} mm)`;
    pdf.drawLabelMm(
      gripLabelFa,
      gripLabelAscii,
      ox + gRect.x + gRect.w / 2,
      oy + gRect.y + gRect.h / 2,
      gripOnLength ? gRect.h * 0.7 : gRect.w * 0.7,
      Math.max(5, Math.min(gRect.w, gRect.h) * 0.78),
      {
        fontSizeMm: Math.min(4.4, Math.max(3.2, Math.min(gRect.w, gRect.h) * 0.4)),
        colorHex: '#92400E',
        bold: true,
        angleDeg: gripOnLength ? 90 : 0,
        bgHex: '#FEF3C7',
        bgPaddingMm: 1.0,
      }
    );
  }

  // 3. Printable Die-Block Dashed Frame
  pdf.rectMm(ox + pRect.x, oy + pRect.y, pRect.w, pRect.h, {
    strokeHex: '#94A3B8',
    lineWidthPt: 0.65,
    dashPt: [4, 3],
  });

  // 4. All Placed Blanks (Vector Cut/Crease + Panel Names + IDs)
  const resolveGeom = createVariantGeomResolver(geom);
  for (const p of placements) {
    const activeGeom = resolveGeom(p);
    drawPlacedBlankGeometry(pdf, activeGeom, p, ox, oy, 1);
    drawPlacedBlankLabels(pdf, activeGeom, p, ox, oy, 'cutsheet');
  }

  // 5. Engineering Dimension Lines
  // Top: Total Cut Sheet Width
  pdf.drawDimensionMm(
    ox,
    oy,
    ox + cw,
    oy,
    -13,
    'horizontal',
    `عرض شیت بعد از برش: ${ltr(`${cw} mm`)}`,
    `Cut Sheet Width: ${cw} mm`,
    { colorHex: '#1D4ED8', fontSizeMm: 4.5 }
  );

  // Left: Total Cut Sheet Height
  pdf.drawDimensionMm(
    ox,
    oy,
    ox,
    oy + ch,
    -15,
    'vertical',
    `ارتفاع شیت بعد از برش: ${ltr(`${ch} mm`)}`,
    `Cut Sheet Height: ${ch} mm`,
    { colorHex: '#1D4ED8', fontSizeMm: 4.5 }
  );

  // Bottom: Net Die Block Width
  pdf.drawDimensionMm(
    ox + pRect.x,
    oy + ch,
    ox + pRect.x + pRect.w,
    oy + ch,
    12,
    'horizontal',
    `عرض بلوک قالب: ${ltr(`${cluster.widthMm} mm`)}`,
    `Die Block Width: ${cluster.widthMm} mm`,
    { colorHex: '#334155', fontSizeMm: 4.0 }
  );

  // Right: Net Die Block Height
  pdf.drawDimensionMm(
    ox + cw,
    oy + pRect.y,
    ox + cw,
    oy + pRect.y + pRect.h,
    14,
    'vertical',
    `ارتفاع بلوک قالب: ${ltr(`${cluster.heightMm} mm`)}`,
    `Die Block Height: ${cluster.heightMm} mm`,
    { colorHex: '#334155', fontSizeMm: 4.0 }
  );

  // Legend Bar
  const legendY = pageH - 13;
  pdf.rectMm(6, pageH - 20, pageW - 12, 14, { fillHex: '#F8FAFC', strokeHex: '#CBD5E1', lineWidthPt: 0.6 });
  drawLegendBar(pdf, 12, legendY, pageW - 24, [
    { colorHex: '#DC2626', labelFa: 'خط برش (Cut)', ascii: 'Cut' },
    { colorHex: '#059669', dashed: true, labelFa: 'خط تا (Crease)', ascii: 'Crease' },
    { colorHex: '#1D4ED8', labelFa: 'خط برش گیوتین', ascii: 'Guillotine' },
    { colorHex: '#D97706', fillHex: '#FEF3C7', labelFa: 'ناحیه لب‌گیر', ascii: 'Gripper' },
  ]);

  return pdf.build(`Cut Press Sheet ${cluster.size}-Up ${cw}x${ch}mm`);
}

// =============================================================================
// 3. FULL PARENT SHEET IMPOSITION PDF («چیدمان در شیت» — 1:1 mm + DIMENSIONS + PANEL NAMES)
// =============================================================================

export function generateSheetLayoutPDF(
  geom: DieLineGeometry,
  nesting: NestingResult
): Uint8Array {
  const sw = nesting.sheetWidthMm;
  const sh = nesting.sheetHeightMm;
  const meta = BOX_TYPE_META[geom.params.boxType];

  const marginLeft = 42;
  const marginRight = 40;
  const marginTop = 58;
  const marginBottom = 42;

  const pageW = sw + marginLeft + marginRight;
  const pageH = sh + marginTop + marginBottom;

  const pdf = new PdfCanvas(pageW, pageH);
  pdf.rectMm(0, 0, pageW, pageH, { fillHex: '#FFFFFF' });
  pdf.rectMm(8, 8, pageW - 16, pageH - 16, { strokeHex: '#CBD5E1', lineWidthPt: 0.8 });

  // Engineering Title Strip (Top)
  pdf.rectMm(8, 8, pageW - 16, 26, { fillHex: '#F8FAFC', strokeHex: '#CBD5E1', lineWidthPt: 0.8 });
  const titleFa = `نقشه چیدمان کامل شیت مقوا ${nesting.sheet.categoryLabel} (${ltr(`${nesting.sheet.label} cm`)}) — ${nesting.count} عدد ${meta.title}`;
  const titleAscii = `Full Sheet Imposition ${nesting.sheet.label}cm - ${nesting.count} Up (${meta.standardCode})`;
  pdf.drawLabelMm(titleFa, titleAscii, pageW - 16, 17, pageW * 0.65, 11, {
    fontSizeMm: 7.2,
    colorHex: '#0F172A',
    bold: true,
    align: 'right',
  });

  const groupNote =
    nesting.cutSheetCount && nesting.groupSizeUsed
      ? `${nesting.cutSheetCount} Cut Sheets x ${nesting.groupSizeUsed}-Up (${nesting.cutSheetWidthMm}x${nesting.cutSheetHeightMm} mm)`
      : `${nesting.count}-Up`;
  const rightMetaAscii = `Box: ${geom.params.length}x${geom.params.width}x${geom.params.height} mm | ${groupNote} | Scale 1:1 mm`;
  pdf.drawLabelMm(rightMetaAscii, rightMetaAscii, 16, 17, pageW * 0.42, 8.5, {
    fontSizeMm: 5.0,
    colorHex: '#1D4ED8',
    bold: true,
    align: 'left',
  });

  const gripEdgeFa = nesting.margins.gripperEdge === 'length' ? 'روی طول' : 'روی عرض';
  const subFa = `بهره‌وری: ${ltr(`${nesting.utilizationPct}%`)}  |  پرت مقوا: ${ltr(`${nesting.wastePct}%`)}  |  حاشیه هر شیت برش: ${ltr(`${nesting.margins.sideMarginMm} mm`)}  |  لب‌گیر (${gripEdgeFa}): ${ltr(`${nesting.margins.gripperMm} mm`)}`;
  const subAscii = `Utilization: ${nesting.utilizationPct}% | Waste: ${nesting.wastePct}% | Margin: ${nesting.margins.sideMarginMm} mm | Gripper: ${nesting.margins.gripperMm} mm`;
  pdf.drawLabelMm(subFa, subAscii, pageW / 2, 28, pageW - 36, 7.5, {
    fontSizeMm: 5.0,
    colorHex: '#475569',
    bold: false,
  });

  const ox = marginLeft;
  const oy = marginTop;

  // 1. Parent Paperboard Sheet Outer Boundary
  pdf.rectMm(ox, oy, sw, sh, {
    fillHex: '#FFFFFF',
    strokeHex: '#0F172A',
    lineWidthPt: 1.4,
  });

  // 2. Per-Group Cut Press Sheets (Guillotine frames + Grippers + Printable Rects)
  const hasCutSheets = Boolean(nesting.cutSheets && nesting.cutSheets.length > 0);
  if (hasCutSheets) {
    for (const cs of nesting.cutSheets!) {
      const gRect: RectMm = cs.gripperRect;
      const pRect: RectMm = cs.printableRect;

      // Guillotine blue boundary
      pdf.rectMm(ox + cs.x, oy + cs.y, cs.w, cs.h, {
        strokeHex: '#1D4ED8',
        lineWidthPt: 1.1,
      });

      // Dedicated per-group gripper band
      if (gRect.w > 0 && gRect.h > 0) {
        pdf.hatchedRectMm(
          ox + gRect.x,
          oy + gRect.y,
          gRect.w,
          gRect.h,
          '#FEF3C7',
          '#F59E0B',
          '#D97706',
          7
        );
        const verticalGrip = gRect.h > gRect.w * 2;
        pdf.drawLabelMm(
          `لب‌گیر ${ltr(`${nesting.margins.gripperMm} mm`)}`,
          `Gripper ${nesting.margins.gripperMm}mm`,
          ox + gRect.x + gRect.w / 2,
          oy + gRect.y + gRect.h / 2,
          verticalGrip ? gRect.h * 0.6 : gRect.w * 0.6,
          Math.max(4.5, Math.min(gRect.w, gRect.h) * 0.75),
          {
            fontSizeMm: Math.min(4.2, Math.max(3.0, Math.min(gRect.w, gRect.h) * 0.36)),
            colorHex: '#92400E',
            bold: true,
            angleDeg: verticalGrip ? 90 : 0,
            bgHex: '#FEF3C7',
            bgPaddingMm: 0.8,
          }
        );
      }

      // Printable margin dashed frame
      pdf.rectMm(ox + pRect.x, oy + pRect.y, pRect.w, pRect.h, {
        strokeHex: '#94A3B8',
        lineWidthPt: 0.55,
        dashPt: [4, 3],
      });

      // Group badge in top-right corner of cut press sheet
      const groupBadge = `G${cs.id} (${cs.groupSize}-Up · ${cs.w}x${cs.h}mm)`;
      pdf.drawLabelMm(
        groupBadge,
        groupBadge,
        ox + cs.x + cs.w - 4,
        oy + cs.y + 4.8,
        Math.min(cs.w - 10, 72),
        5.5,
        {
          fontSizeMm: 3.6,
          colorHex: '#1D4ED8',
          bold: true,
          align: 'right',
          bgHex: '#EFF6FF',
          bgPaddingMm: 0.9,
        }
      );
    }
  }

  // 3. All Placed Blanks (Vector Cut/Crease + Glue + Panel Names + IDs)
  const resolveGeom = createVariantGeomResolver(geom);
  for (const p of nesting.placements) {
    const activeGeom = resolveGeom(p);
    drawPlacedBlankGeometry(pdf, activeGeom, p, ox, oy, 1.05);
    drawPlacedBlankLabels(pdf, activeGeom, p, ox, oy, 'fullsheet');
  }

  // 4. Parent Sheet Outer Engineering Dimension Lines
  pdf.drawDimensionMm(
    ox,
    oy,
    ox + sw,
    oy,
    -13,
    'horizontal',
    `عرض شیت اصلی: ${ltr(`${sw} mm (${nesting.sheet.widthCm} cm)`)}`,
    `Sheet Width: ${sw} mm (${nesting.sheet.widthCm} cm)`,
    { colorHex: '#0F172A', fontSizeMm: 6.2 }
  );

  pdf.drawDimensionMm(
    ox,
    oy,
    ox,
    oy + sh,
    -17,
    'vertical',
    `طول شیت اصلی: ${ltr(`${sh} mm (${nesting.sheet.heightCm} cm)`)}`,
    `Sheet Height: ${sh} mm (${nesting.sheet.heightCm} cm)`,
    { colorHex: '#0F172A', fontSizeMm: 6.2 }
  );

  // If grouped cut sheets exist, also dimension the first cut sheet on bottom/right for guillotine operator clarity
  if (hasCutSheets && nesting.cutSheets!.length > 0) {
    const first = nesting.cutSheets![0];
    pdf.drawDimensionMm(
      ox + first.x,
      oy + sh,
      ox + first.x + first.w,
      oy + sh,
      12,
      'horizontal',
      `برش گیوتین (عرض): ${ltr(`${first.w} mm`)}`,
      `Guillotine Width: ${first.w} mm`,
      { colorHex: '#1D4ED8', fontSizeMm: 5.0 }
    );
    pdf.drawDimensionMm(
      ox + sw,
      oy + first.y,
      ox + sw,
      oy + first.y + first.h,
      15,
      'vertical',
      `برش گیوتین (طول): ${ltr(`${first.h} mm`)}`,
      `Guillotine Height: ${first.h} mm`,
      { colorHex: '#1D4ED8', fontSizeMm: 5.0 }
    );
  }

  // Bottom Legend Bar
  const legendY = pageH - 15;
  pdf.rectMm(8, pageH - 23, pageW - 16, 15, { fillHex: '#F8FAFC', strokeHex: '#CBD5E1', lineWidthPt: 0.8 });
  drawLegendBar(pdf, 16, legendY, pageW - 32, [
    { colorHex: '#DC2626', labelFa: 'خط برش (Cut)', ascii: 'Cut' },
    { colorHex: '#059669', dashed: true, labelFa: 'خط تا (Crease)', ascii: 'Crease' },
    { colorHex: '#1D4ED8', labelFa: 'خط گیوتین شیت برش', ascii: 'Guillotine' },
    { colorHex: '#D97706', fillHex: '#FEF3C7', labelFa: 'لب‌گیر چاپ', ascii: 'Gripper' },
    { colorHex: '#60A5FA', fillHex: '#EFF6FF', labelFa: 'ناحیه چسب', ascii: 'Glue Zone' },
  ]);

  return pdf.build(`Sheet Layout ${nesting.sheet.label}cm ${nesting.count}-Up`);
}
