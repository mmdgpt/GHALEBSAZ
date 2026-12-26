import {
  ClusterPattern,
  CutSheetPlacement,
  DieLineGeometry,
  GlueSide,
  NestingResult,
  Placement,
  Point,
  RectMm,
  SheetMargins,
} from './types';
import { rotatePoint } from './nestingEngine';
import { generateDieLine } from './dielineGenerator';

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

function transformSegment(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  geom: DieLineGeometry,
  p: Placement
): { x1: number; y1: number; x2: number; y2: number } {
  const flipY = Boolean(p.flipY);
  const a: Point = rotatePoint({ x: x1, y: y1 }, geom.width, geom.height, p.rotation, flipY);
  const b: Point = rotatePoint({ x: x2, y: y2 }, geom.width, geom.height, p.rotation, flipY);
  return {
    x1: Math.round((p.x + a.x) * 100) / 100,
    y1: Math.round((p.y + a.y) * 100) / 100,
    x2: Math.round((p.x + b.x) * 100) / 100,
    y2: Math.round((p.y + b.y) * 100) / 100,
  };
}

/**
 * Generates a 1:1 millimeter-scale vector SVG for a single box die-line.
 * Cut lines = crimson (#DC2626), Crease lines = emerald dashed (#059669).
 */
export function generateSingleDieLineSVG(geom: DieLineGeometry): string {
  const pad = 12;
  const vbW = Math.round((geom.width + pad * 2) * 100) / 100;
  const vbH = Math.round((geom.height + pad * 2) * 100) / 100;

  const cutLines = geom.segments
    .filter((s) => s.kind === 'cut')
    .map(
      (s) =>
        `    <line x1="${s.x1}" y1="${s.y1}" x2="${s.x2}" y2="${s.y2}" />`
    )
    .join('\n');

  const creaseLines = geom.segments
    .filter((s) => s.kind === 'crease')
    .map(
      (s) =>
        `    <line x1="${s.x1}" y1="${s.y1}" x2="${s.x2}" y2="${s.y2}" />`
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${vbW}mm" height="${vbH}mm" viewBox="${-pad} ${-pad} ${vbW} ${vbH}">
  <title>Die-Line ${geom.params.boxType} ${geom.params.length}x${geom.params.width}x${geom.params.height}mm</title>
  <g id="CUT" stroke="#DC2626" stroke-width="0.4" fill="none" stroke-linecap="round">
${cutLines}
  </g>
  <g id="CREASE" stroke="#059669" stroke-width="0.35" stroke-dasharray="2.5 1.5" fill="none" stroke-linecap="round">
${creaseLines}
  </g>
</svg>`;
}

/**
 * Generates a 1:1 millimeter-scale vector SVG for the complete nested paperboard sheet.
 * Includes GUILLOTINE_CUTS layer when imposed via per-group cut press sheets.
 */
export function generateSheetLayoutSVG(
  geom: DieLineGeometry,
  nesting: NestingResult
): string {
  const w = nesting.sheetWidthMm;
  const h = nesting.sheetHeightMm;

  const cutLines: string[] = [];
  const creaseLines: string[] = [];
  const resolveGeom = createVariantGeomResolver(geom);

  for (const p of nesting.placements) {
    const activeGeom = resolveGeom(p);
    for (const s of activeGeom.segments) {
      const t = transformSegment(s.x1, s.y1, s.x2, s.y2, activeGeom, p);
      const line = `    <line x1="${t.x1}" y1="${t.y1}" x2="${t.x2}" y2="${t.y2}" />`;
      if (s.kind === 'cut') cutLines.push(line);
      else creaseLines.push(line);
    }
  }

  const hasCutSheets = Boolean(nesting.cutSheets && nesting.cutSheets.length > 0);
  const guillotineLayer = hasCutSheets
    ? `  <g id="GUILLOTINE_CUTS">
${nesting.cutSheets!
  .map((cs) => {
    const gRect = cs.gripperRect;
    const pRect = cs.printableRect;
    return [
      `    <rect x="${cs.x}" y="${cs.y}" width="${cs.w}" height="${cs.h}" fill="none" stroke="#1D4ED8" stroke-width="0.7" />`,
      gRect.w > 0 && gRect.h > 0
        ? `    <rect x="${gRect.x}" y="${gRect.y}" width="${gRect.w}" height="${gRect.h}" fill="#FEF3C7" fill-opacity="0.45" stroke="#D97706" stroke-width="0.35" stroke-dasharray="3 2" />`
        : '',
      `    <rect x="${pRect.x}" y="${pRect.y}" width="${pRect.w}" height="${pRect.h}" fill="none" stroke="#94A3B8" stroke-width="0.35" stroke-dasharray="4 3" />`,
    ]
      .filter(Boolean)
      .join('\n');
  })
  .join('\n')}
  </g>\n`
    : '';

  const gripOnLength = nesting.margins.gripperEdge === 'length';
  const fallbackPrintX = gripOnLength ? nesting.margins.gripperMm : nesting.margins.sideMarginMm;
  const fallbackPrintY = nesting.margins.sideMarginMm;
  const fallbackPrintW = w - nesting.margins.sideMarginMm - (gripOnLength ? nesting.margins.gripperMm : nesting.margins.sideMarginMm);
  const fallbackPrintH = h - nesting.margins.sideMarginMm - (gripOnLength ? nesting.margins.sideMarginMm : nesting.margins.gripperMm);
  const fallbackPrintable = !hasCutSheets
    ? `\n    <rect x="${fallbackPrintX}" y="${fallbackPrintY}" width="${fallbackPrintW}" height="${fallbackPrintH}" fill="none" stroke="#94A3B8" stroke-width="0.4" stroke-dasharray="4 3" />`
    : '';

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${w}mm" height="${h}mm" viewBox="0 0 ${w} ${h}">
  <title>Sheet Imposition ${nesting.sheet.label}cm - ${nesting.count} Up</title>
  <g id="SHEET_BOUNDS">
    <rect x="0" y="0" width="${w}" height="${h}" fill="#FFFFFF" stroke="#0F172A" stroke-width="0.6" />${fallbackPrintable}
  </g>
${guillotineLayer}  <g id="CUT" stroke="#DC2626" stroke-width="0.45" fill="none" stroke-linecap="round">
${cutLines.join('\n')}
  </g>
  <g id="CREASE" stroke="#059669" stroke-width="0.35" stroke-dasharray="3 2" fill="none" stroke-linecap="round">
${creaseLines.join('\n')}
  </g>
</svg>`;
}

/**
 * Generates an AutoCAD-compatible ASCII DXF (R12) file in real millimeters.
 * Layers:
 *  - CUT (ACI color 1 = Red, continuous)
 *  - CREASE (ACI color 3 = Green, dashed)
 *  - GUILLOTINE (ACI color 5 = Blue, cut press-sheet boundaries)
 *  - SHEET (ACI color 7 = White/Black, parent sheet boundary)
 */
export function generateDXF(
  geom: DieLineGeometry,
  placements?: Placement[],
  sheetDims?: { widthMm: number; heightMm: number },
  cutSheets?: CutSheetPlacement[]
): string {
  const lines: string[] = [];

  const pushLine = (
    layer: string,
    color: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    totalH: number
  ) => {
    // Flip Y for CAD Cartesian convention (Y-up)
    const cy1 = Math.round((totalH - y1) * 100) / 100;
    const cy2 = Math.round((totalH - y2) * 100) / 100;
    lines.push(
      '0',
      'LINE',
      '8',
      layer,
      '62',
      String(color),
      '10',
      String(x1),
      '20',
      String(cy1),
      '30',
      '0',
      '11',
      String(x2),
      '21',
      String(cy2),
      '31',
      '0'
    );
  };

  lines.push(
    '0',
    'SECTION',
    '2',
    'HEADER',
    '9',
    '$INSUNITS',
    '70',
    '4', // 4 = Millimeters
    '0',
    'ENDSEC',
    '0',
    'SECTION',
    '2',
    'ENTITIES'
  );

  const totalH = sheetDims ? sheetDims.heightMm : geom.height;

  if (sheetDims) {
    const { widthMm: sw, heightMm: sh } = sheetDims;
    pushLine('SHEET', 7, 0, 0, sw, 0, totalH);
    pushLine('SHEET', 7, sw, 0, sw, sh, totalH);
    pushLine('SHEET', 7, sw, sh, 0, sh, totalH);
    pushLine('SHEET', 7, 0, sh, 0, 0, totalH);
  }

  if (cutSheets && cutSheets.length > 0) {
    for (const cs of cutSheets) {
      const x1 = cs.x;
      const y1 = cs.y;
      const x2 = Math.round((cs.x + cs.w) * 100) / 100;
      const y2 = Math.round((cs.y + cs.h) * 100) / 100;
      pushLine('GUILLOTINE', 5, x1, y1, x2, y1, totalH);
      pushLine('GUILLOTINE', 5, x2, y1, x2, y2, totalH);
      pushLine('GUILLOTINE', 5, x2, y2, x1, y2, totalH);
      pushLine('GUILLOTINE', 5, x1, y2, x1, y1, totalH);
    }
  }

  const list: Placement[] =
    placements && placements.length > 0
      ? placements
      : [{ id: 1, x: 0, y: 0, rotation: 0, w: geom.width, h: geom.height, zone: 'primary' }];

  const resolveGeom = createVariantGeomResolver(geom);

  for (const p of list) {
    const activeGeom = resolveGeom(p);
    for (const s of activeGeom.segments) {
      const t = transformSegment(s.x1, s.y1, s.x2, s.y2, activeGeom, p);
      if (s.kind === 'cut') {
        pushLine('CUT', 1, t.x1, t.y1, t.x2, t.y2, totalH);
      } else {
        pushLine('CREASE', 3, t.x1, t.y1, t.x2, t.y2, totalH);
      }
    }
  }

  lines.push('0', 'ENDSEC', '0', 'EOF');
  return lines.join('\n');
}

export interface CutSheetExportData {
  cutWidthMm: number;
  cutHeightMm: number;
  gripperRect: RectMm;
  printableRect: RectMm;
  placements: Placement[];
}

export function buildCutSheetExportData(
  cluster: ClusterPattern,
  margins: SheetMargins
): CutSheetExportData {
  const side = Math.max(0, margins.sideMarginMm);
  const grip = Math.max(0, margins.gripperMm);
  const gripOnLength = margins.gripperEdge === 'length';
  const round1 = (n: number) => Math.round(n * 10) / 10;

  const cutWidthMm = round1(cluster.widthMm + side + (gripOnLength ? grip : side));
  const cutHeightMm = round1(cluster.heightMm + side + (gripOnLength ? side : grip));
  const printX = gripOnLength ? grip : side;
  const printY = side;

  const gripperRect: RectMm = gripOnLength
    ? { x: 0, y: 0, w: grip, h: cutHeightMm }
    : { x: 0, y: round1(cutHeightMm - grip), w: cutWidthMm, h: grip };

  const printableRect: RectMm = {
    x: printX,
    y: printY,
    w: cluster.widthMm,
    h: cluster.heightMm,
  };

  const placements: Placement[] = cluster.placements.map((bp) => ({
    ...bp,
    x: round1(printX + bp.x),
    y: round1(printY + bp.y),
  }));

  return {
    cutWidthMm,
    cutHeightMm,
    gripperRect,
    printableRect,
    placements,
  };
}

/**
 * Generates a 1:1 millimeter-scale vector SVG for a single Cut Press Sheet («شیت بعد از برش»)
 * including its outer guillotine boundary, printing gripper band, printable margin, and all group die-lines.
 */
export function generateCutSheetSVG(
  geom: DieLineGeometry,
  cluster: ClusterPattern,
  margins: SheetMargins
): string {
  const data = buildCutSheetExportData(cluster, margins);
  const { cutWidthMm: w, cutHeightMm: h, gripperRect: gRect, printableRect: pRect, placements } = data;

  const cutLines: string[] = [];
  const creaseLines: string[] = [];
  const resolveGeom = createVariantGeomResolver(geom);

  for (const p of placements) {
    const activeGeom = resolveGeom(p);
    for (const s of activeGeom.segments) {
      const t = transformSegment(s.x1, s.y1, s.x2, s.y2, activeGeom, p);
      const line = `    <line x1="${t.x1}" y1="${t.y1}" x2="${t.x2}" y2="${t.y2}" />`;
      if (s.kind === 'cut') cutLines.push(line);
      else creaseLines.push(line);
    }
  }

  const gripperSvg =
    gRect.w > 0 && gRect.h > 0
      ? `\n    <rect x="${gRect.x}" y="${gRect.y}" width="${gRect.w}" height="${gRect.h}" fill="#FEF3C7" fill-opacity="0.45" stroke="#D97706" stroke-width="0.4" stroke-dasharray="3 2" />`
      : '';

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${w}mm" height="${h}mm" viewBox="0 0 ${w} ${h}">
  <title>Cut Press Sheet ${cluster.size}-Up (${w}x${h}mm)</title>
  <g id="CUT_SHEET_BOUNDS">
    <rect x="0" y="0" width="${w}" height="${h}" fill="#FFFFFF" stroke="#1D4ED8" stroke-width="0.7" />${gripperSvg}
    <rect x="${pRect.x}" y="${pRect.y}" width="${pRect.w}" height="${pRect.h}" fill="none" stroke="#94A3B8" stroke-width="0.4" stroke-dasharray="4 3" />
  </g>
  <g id="CUT" stroke="#DC2626" stroke-width="0.45" fill="none" stroke-linecap="round">
${cutLines.join('\n')}
  </g>
  <g id="CREASE" stroke="#059669" stroke-width="0.35" stroke-dasharray="3 2" fill="none" stroke-linecap="round">
${creaseLines.join('\n')}
  </g>
</svg>`;
}

/**
 * Generates an AutoCAD-compatible ASCII DXF (R12) file in real millimeters for a single Cut Press Sheet («شیت بعد از برش»).
 * Layers:
 *  - CUT (ACI color 1 = Red, continuous)
 *  - CREASE (ACI color 3 = Green, dashed)
 *  - GRIPPER (ACI color 2 = Yellow/Amber, press gripper lead line)
 *  - SHEET (ACI color 7 = White/Black, cut press-sheet outer boundary)
 */
export function generateCutSheetDXF(
  geom: DieLineGeometry,
  cluster: ClusterPattern,
  margins: SheetMargins
): string {
  const data = buildCutSheetExportData(cluster, margins);
  const { cutWidthMm: sw, cutHeightMm: sh, gripperRect: gRect, placements } = data;
  const lines: string[] = [];

  const pushLine = (
    layer: string,
    color: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number
  ) => {
    const cy1 = Math.round((sh - y1) * 100) / 100;
    const cy2 = Math.round((sh - y2) * 100) / 100;
    lines.push(
      '0',
      'LINE',
      '8',
      layer,
      '62',
      String(color),
      '10',
      String(x1),
      '20',
      String(cy1),
      '30',
      '0',
      '11',
      String(x2),
      '21',
      String(cy2),
      '31',
      '0'
    );
  };

  lines.push(
    '0',
    'SECTION',
    '2',
    'HEADER',
    '9',
    '$INSUNITS',
    '70',
    '4',
    '0',
    'ENDSEC',
    '0',
    'SECTION',
    '2',
    'ENTITIES'
  );

  // Outer cut press-sheet boundary
  pushLine('SHEET', 7, 0, 0, sw, 0);
  pushLine('SHEET', 7, sw, 0, sw, sh);
  pushLine('SHEET', 7, sw, sh, 0, sh);
  pushLine('SHEET', 7, 0, sh, 0, 0);

  // Dedicated printing gripper separator line
  if (gRect.w > 0 && gRect.h > 0) {
    if (margins.gripperEdge === 'length') {
      pushLine('GRIPPER', 2, gRect.w, 0, gRect.w, sh);
    } else {
      pushLine('GRIPPER', 2, 0, gRect.y, sw, gRect.y);
    }
  }

  const resolveGeom = createVariantGeomResolver(geom);
  for (const p of placements) {
    const activeGeom = resolveGeom(p);
    for (const s of activeGeom.segments) {
      const t = transformSegment(s.x1, s.y1, s.x2, s.y2, activeGeom, p);
      if (s.kind === 'cut') {
        pushLine('CUT', 1, t.x1, t.y1, t.x2, t.y2);
      } else {
        pushLine('CREASE', 3, t.x1, t.y1, t.x2, t.y2);
      }
    }
  }

  lines.push('0', 'ENDSEC', '0', 'EOF');
  return lines.join('\n');
}

export function triggerFileDownload(
  content: string | Uint8Array,
  filename: string,
  mimeType: string
): void {
  let part: BlobPart;
  if (content instanceof Uint8Array) {
    const copy = new Uint8Array(content.byteLength);
    copy.set(content);
    part = copy;
  } else {
    part = content;
  }
  const blob = new Blob([part], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
