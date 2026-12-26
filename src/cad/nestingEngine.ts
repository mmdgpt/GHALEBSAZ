import {
  BlankVariant,
  ClusterPattern,
  ClusterSize,
  CutSheetPlacement,
  DieLineGeometry,
  GlueSide,
  GroupImpositionMode,
  NestingResult,
  NestingStrategy,
  Placement,
  Point,
  RotationDeg,
  SheetComparisonRow,
  SheetMargins,
  StandardSheet,
} from './types';
import { generateDieLine } from './dielineGenerator';

const PROFILE_STEP = 2; // 2mm bin resolution for fast conservative polygon collision

export interface RotatedProfile {
  rotation: RotationDeg;
  flipY: boolean;
  variant: BlankVariant;
  glueSide: GlueSide;
  width: number;
  height: number;
  poly: Point[];
  /** Minimum Y at X bin i (or +Infinity if empty) */
  topY: Float64Array;
  /** Maximum Y at X bin i (or -Infinity if empty) */
  botY: Float64Array;
  /** Minimum X at Y bin j (or +Infinity if empty) */
  leftX: Float64Array;
  /** Maximum X at Y bin j (or -Infinity if empty) */
  rightX: Float64Array;
  xBins: number;
  yBins: number;
  /** Memoized dilated max arrays keyed by rBins */
  dilBotCache: Map<number, Float64Array>;
  dilRightCache: Map<number, Float64Array>;
}

export function rotatePoint(
  p: Point,
  w0: number,
  h0: number,
  rot: RotationDeg,
  flipY = false
): Point {
  const px = p.x;
  const py = flipY ? h0 - p.y : p.y;
  if (rot === 0) return { x: px, y: py };
  if (rot === 90) return { x: h0 - py, y: px };
  if (rot === 180) return { x: w0 - px, y: h0 - py };
  return { x: py, y: w0 - px };
}

/**
 * Resolves which local glueSide ('left' | 'right') places a blank's glue flap
 * strictly on the requested outer world edge after rotation (and optional flipY).
 */
export function resolveGlueSideForWorldEdge(
  rotation: RotationDeg,
  worldEdge: 'left' | 'right' | 'top' | 'bottom'
): GlueSide {
  if (rotation === 0) return worldEdge === 'right' ? 'right' : 'left';
  if (rotation === 180) return worldEdge === 'right' ? 'left' : 'right';
  if (rotation === 90) return worldEdge === 'bottom' ? 'right' : 'left';
  return worldEdge === 'bottom' ? 'left' : 'right';
}

export function buildRotatedProfile(
  geom: DieLineGeometry,
  rotation: RotationDeg,
  flipY = false,
  variant: BlankVariant = 'standard',
  glueSide: GlueSide = geom.glueSide ?? 'left'
): RotatedProfile {
  const width = rotation === 0 || rotation === 180 ? geom.width : geom.height;
  const height = rotation === 0 || rotation === 180 ? geom.height : geom.width;
  const poly = geom.outline.map((p) =>
    rotatePoint(p, geom.width, geom.height, rotation, flipY)
  );

  const xBins = Math.ceil(width / PROFILE_STEP) + 1;
  const yBins = Math.ceil(height / PROFILE_STEP) + 1;

  const topY = new Float64Array(xBins).fill(Infinity);
  const botY = new Float64Array(xBins).fill(-Infinity);
  const leftX = new Float64Array(yBins).fill(Infinity);
  const rightX = new Float64Array(yBins).fill(-Infinity);

  const recordSample = (x: number, y: number) => {
    const ix = Math.max(0, Math.min(xBins - 1, Math.floor(x / PROFILE_STEP)));
    const iy = Math.max(0, Math.min(yBins - 1, Math.floor(y / PROFILE_STEP)));
    if (y < topY[ix]) topY[ix] = y;
    if (y > botY[ix]) botY[ix] = y;
    if (x < leftX[iy]) leftX[iy] = x;
    if (x > rightX[iy]) rightX[iy] = x;
  };

  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const dist = Math.hypot(b.x - a.x, b.y - a.y);
    const steps = Math.max(1, Math.ceil(dist / 0.5));
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      recordSample(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t);
    }
  }

  return {
    rotation,
    flipY,
    variant,
    glueSide,
    width,
    height,
    poly,
    topY,
    botY,
    leftX,
    rightX,
    xBins,
    yBins,
    dilBotCache: new Map(),
    dilRightCache: new Map(),
  };
}

/**
 * Dilates a 1D max profile horizontally by `rBins` so that clearances apply
 * conservatively in BOTH X and Y directions (preventing corner grazing).
 */
function dilateMax(arr: Float64Array, rBins: number): Float64Array {
  const out = new Float64Array(arr.length).fill(-Infinity);
  for (let i = 0; i < arr.length; i++) {
    let m = -Infinity;
    const lo = Math.max(0, i - rBins);
    const hi = Math.min(arr.length - 1, i + rBins);
    for (let k = lo; k <= hi; k++) {
      if (arr[k] > m) m = arr[k];
    }
    out[i] = m;
  }
  return out;
}

function getDilatedBot(prof: RotatedProfile, rBins: number): Float64Array {
  let cached = prof.dilBotCache.get(rBins);
  if (!cached) {
    cached = dilateMax(prof.botY, rBins);
    prof.dilBotCache.set(rBins, cached);
  }
  return cached;
}

function getDilatedRight(prof: RotatedProfile, rBins: number): Float64Array {
  let cached = prof.dilRightCache.get(rBins);
  if (!cached) {
    cached = dilateMax(prof.rightX, rBins);
    prof.dilRightCache.set(rBins, cached);
  }
  return cached;
}

/**
 * Exact minimum vertical offset `dy = yB - yA` so that Blank B (shifted by `dx = xB - xA`)
 * sits strictly below Blank A with at least `gap` mm clearance in X & Y.
 */
export function computeMinVerticalPitch(
  profA: RotatedProfile,
  profB: RotatedProfile,
  dx: number,
  gap: number,
  lateralDilateMm: number = gap
): number {
  const rBins =
    lateralDilateMm <= 0 ? 0 : Math.ceil((lateralDilateMm + PROFILE_STEP) / PROFILE_STEP);
  const dilBotA = rBins === 0 ? profA.botY : getDilatedBot(profA, rBins);
  const shiftBins = Math.round(dx / PROFILE_STEP);

  let requiredDy = -Infinity;
  for (let iB = 0; iB < profB.xBins; iB++) {
    const topB = profB.topY[iB];
    if (!Number.isFinite(topB)) continue;
    const iA = iB + shiftBins;
    if (iA < 0 || iA >= profA.xBins) continue;
    const botA = dilBotA[iA];
    if (!Number.isFinite(botA)) continue;
    const needed = botA - topB + gap;
    if (needed > requiredDy) requiredDy = needed;
  }

  if (!Number.isFinite(requiredDy)) {
    return 0;
  }
  return Math.ceil(Math.max(0, requiredDy) * 10) / 10;
}

/**
 * Exact minimum horizontal offset `dx = xB - xA` so that Blank B (shifted by `dy = yB - yA`)
 * sits strictly to the right of Blank A with at least `gap` mm clearance in X & Y.
 */
export function computeMinHorizontalPitch(
  profA: RotatedProfile,
  profB: RotatedProfile,
  dy: number,
  gap: number,
  lateralDilateMm: number = gap
): number {
  const rBins =
    lateralDilateMm <= 0 ? 0 : Math.ceil((lateralDilateMm + PROFILE_STEP) / PROFILE_STEP);
  const dilRightA = rBins === 0 ? profA.rightX : getDilatedRight(profA, rBins);
  const shiftBins = Math.round(dy / PROFILE_STEP);

  let requiredDx = -Infinity;
  for (let jB = 0; jB < profB.yBins; jB++) {
    const leftB = profB.leftX[jB];
    if (!Number.isFinite(leftB)) continue;
    const jA = jB + shiftBins;
    if (jA < 0 || jA >= profA.yBins) continue;
    const rightA = dilRightA[jA];
    if (!Number.isFinite(rightA)) continue;
    const needed = rightA - leftB + gap;
    if (needed > requiredDx) requiredDx = needed;
  }

  if (!Number.isFinite(requiredDx)) {
    return 0;
  }
  return Math.ceil(Math.max(0, requiredDx) * 10) / 10;
}

interface CandidateLayout {
  placements: Placement[];
  strategyUsed: NestingStrategy;
  strategyLabel: string;
  strategyDetail: string;
  hasInterlocking: boolean;
  hasMixedRotation: boolean;
  usedW: number;
  usedH: number;
}

function measureBounds(placements: Placement[]): {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  usedW: number;
  usedH: number;
} {
  if (placements.length === 0) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0, usedW: 0, usedH: 0 };
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of placements) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x + p.w > maxX) maxX = p.x + p.w;
    if (p.y + p.h > maxY) maxY = p.y + p.h;
  }
  return {
    minX,
    minY,
    maxX,
    maxY,
    usedW: Math.round((maxX - minX) * 10) / 10,
    usedH: Math.round((maxY - minY) * 10) / 10,
  };
}

/** Simple rectangular grid in a given box region */
function packGridRegion(
  prof: RotatedProfile,
  regionX: number,
  regionY: number,
  regionW: number,
  regionH: number,
  gap: number,
  zone: 'primary' | 'filler',
  startId = 1,
  smartOutwardGlue = true,
  forcedWorldEdge?: 'left' | 'right' | 'top' | 'bottom'
): Placement[] {
  const pitchX = prof.width + gap;
  const pitchY = prof.height + gap;
  const cols = Math.floor((regionW + gap + 0.01) / pitchX);
  const rows = Math.floor((regionH + gap + 0.01) / pitchY);
  if (cols <= 0 || rows <= 0) return [];

  const list: Placement[] = [];
  let id = startId;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      let glueSide: GlueSide = prof.glueSide;
      if (smartOutwardGlue) {
        if (prof.rotation === 0 || prof.rotation === 180) {
          if (forcedWorldEdge === 'left' || forcedWorldEdge === 'right') {
            glueSide = resolveGlueSideForWorldEdge(prof.rotation, forcedWorldEdge);
          } else if (cols >= 2) {
            glueSide = resolveGlueSideForWorldEdge(
              prof.rotation,
              c >= Math.ceil(cols / 2) ? 'right' : 'left'
            );
          } else {
            glueSide = resolveGlueSideForWorldEdge(prof.rotation, 'left');
          }
        } else {
          if (forcedWorldEdge === 'top' || forcedWorldEdge === 'bottom') {
            glueSide = resolveGlueSideForWorldEdge(prof.rotation, forcedWorldEdge);
          } else if (rows >= 2) {
            glueSide = resolveGlueSideForWorldEdge(
              prof.rotation,
              r >= Math.ceil(rows / 2) ? 'bottom' : 'top'
            );
          } else {
            glueSide = resolveGlueSideForWorldEdge(prof.rotation, 'top');
          }
        }
      }
      list.push({
        id: id++,
        x: Math.round((regionX + c * pitchX) * 10) / 10,
        y: Math.round((regionY + r * pitchY) * 10) / 10,
        rotation: prof.rotation,
        glueSide,
        w: prof.width,
        h: prof.height,
        zone,
      });
    }
  }
  return list;
}

/**
 * Generates candidate horizontal shifts for 0°/180° row interlocking,
 * including exact geometric feature alignments (G - W, W - G, ±L, 0).
 */
function buildHorizontalShiftCandidates(geom: DieLineGeometry): number[] {
  const { length: L, width: W, glueFlap: G } = geom.params;
  const set = new Set<number>([
    0,
    Math.round(G - W),
    Math.round(W - G),
    Math.round(L),
    Math.round(-L),
    Math.round(L + W),
    Math.round(-(L + W)),
    Math.round(G),
    Math.round(-G),
  ]);
  const limit = Math.round(geom.width * 0.55);
  const step = Math.max(4, Math.round(geom.width / 26));
  for (let dx = -limit; dx <= limit; dx += step) {
    set.add(dx);
  }
  return Array.from(set).sort((a, b) => Math.abs(a) - Math.abs(b));
}

interface InterlockProfileSet {
  prof0L: RotatedProfile;
  prof180L: RotatedProfile;
  prof0R: RotatedProfile;
  prof180R: RotatedProfile;
  prof90L: RotatedProfile;
  prof270L: RotatedProfile;
  prof90R: RotatedProfile;
  prof270R: RotatedProfile;
}

/**
 * Packs a region with alternating 0° and 180° horizontal rows, optimizing
 * the horizontal phase shift `dx` for maximum count and minimum height.
 * When `smartOutwardGlue` is enabled, left columns align glue flaps to WORLD LEFT
 * and right columns align glue flaps to WORLD RIGHT (zero glue flaps in the middle!).
 */
function packInterlockedHorizontal(
  geom: DieLineGeometry,
  profiles: InterlockProfileSet,
  regionX: number,
  regionY: number,
  regionW: number,
  regionH: number,
  gap: number,
  zone: 'primary' | 'filler',
  maxRowsLimit?: number,
  smartOutwardGlue = true,
  forcedWorldEdge?: 'left' | 'right'
): { placements: Placement[]; dxUsed: number; dyPair: number; isInterlocked: boolean } {
  const pitchX = profiles.prof0L.width + gap;
  const candidates = buildHorizontalShiftCandidates(geom);

  // Pair definitions:
  //  - Left-outward (both 0° and 180° put glue flap on WORLD LEFT): (prof0L, prof180R)
  //  - Right-outward (both 0° and 180° put glue flap on WORLD RIGHT): (prof0R, prof180L)
  //  - Classic (no transfer): (prof0L, prof180L)
  const left0 = smartOutwardGlue ? profiles.prof0L : profiles.prof0L;
  const left180 = smartOutwardGlue ? profiles.prof180R : profiles.prof180L;
  const right0 = smartOutwardGlue ? profiles.prof0R : profiles.prof0L;
  const right180 = smartOutwardGlue ? profiles.prof180L : profiles.prof180L;

  const selfPitch0 = Math.max(
    computeMinVerticalPitch(left0, left0, 0, gap),
    computeMinVerticalPitch(right0, right0, 0, gap)
  );
  const selfPitch180 = Math.max(
    computeMinVerticalPitch(left180, left180, 0, gap),
    computeMinVerticalPitch(right180, right180, 0, gap)
  );

  let bestPlacements: Placement[] = [];
  let bestDx = 0;
  let bestDyPair = profiles.prof0L.height + gap;
  let bestArea = Infinity;

  for (const startFlip of [false, true]) {
    const pFirstL = startFlip ? left180 : left0;
    const pSecondL = startFlip ? left0 : left180;
    const pFirstR = startFlip ? right180 : right0;
    const pSecondR = startFlip ? right0 : right180;

    for (const dx of candidates) {
      // Compute row X-origins first so we know whether there are 1 or >=2 columns
      const shiftRight = dx < 0 ? -dx : 0;
      const row0Start = regionX + shiftRight;
      const row1Start = regionX + shiftRight + dx;

      const getRowXs = (anchor: number, w: number): number[] => {
        const xs: number[] = [];
        let start = anchor;
        while (start - pitchX >= regionX - 0.01) {
          start -= pitchX;
        }
        for (let x = start; x + w <= regionX + regionW + 0.01; x += pitchX) {
          if (x >= regionX - 0.01) {
            xs.push(Math.round(x * 10) / 10);
          }
        }
        return xs;
      };

      const row0Xs = getRowXs(row0Start, pFirstL.width);
      const row1Xs = getRowXs(row1Start, pSecondL.width);
      if (row0Xs.length === 0) continue;

      const hasSeam =
        smartOutwardGlue &&
        !forcedWorldEdge &&
        (row0Xs.length >= 2 || row1Xs.length >= 2);
      const useRightOnly = smartOutwardGlue && forcedWorldEdge === 'right';

      const a0 = useRightOnly ? pFirstR : pFirstL;
      const b0 = useRightOnly ? pSecondR : pSecondL;

      let dy01 = Math.max(
        computeMinVerticalPitch(a0, b0, dx, gap),
        computeMinVerticalPitch(a0, b0, dx - pitchX, gap),
        computeMinVerticalPitch(a0, b0, dx + pitchX, gap)
      );
      let dy12 = Math.max(
        computeMinVerticalPitch(b0, a0, -dx, gap),
        computeMinVerticalPitch(b0, a0, -dx - pitchX, gap),
        computeMinVerticalPitch(b0, a0, -dx + pitchX, gap)
      );

      if (hasSeam) {
        // Also guard the center seam between left-outward and right-outward column groups
        dy01 = Math.max(
          dy01,
          computeMinVerticalPitch(pFirstR, pSecondR, dx, gap),
          computeMinVerticalPitch(pFirstL, pSecondR, dx + pitchX, gap),
          computeMinVerticalPitch(pFirstR, pSecondL, dx - pitchX, gap)
        );
        dy12 = Math.max(
          dy12,
          computeMinVerticalPitch(pSecondR, pFirstR, -dx, gap),
          computeMinVerticalPitch(pSecondL, pFirstR, -dx + pitchX, gap),
          computeMinVerticalPitch(pSecondR, pFirstL, -dx - pitchX, gap)
        );
      }

      const minTwoRow = Math.max(selfPitch0, selfPitch180);
      if (dy01 + dy12 < minTwoRow) {
        dy12 = Math.round((minTwoRow - dy01) * 10) / 10;
      }

      const placements: Placement[] = [];
      let y = regionY;
      let rowIdx = 0;
      let id = 1;

      while (true) {
        if (maxRowsLimit !== undefined && rowIdx >= maxRowsLimit) break;
        const isEven = rowIdx % 2 === 0;
        const profL = isEven ? pFirstL : pSecondL;
        const profR = isEven ? pFirstR : pSecondR;
        const xs = isEven ? row0Xs : row1Xs;

        if (y + profL.height > regionY + regionH + 0.01) break;
        if (xs.length === 0) break;

        for (let colIdx = 0; colIdx < xs.length; colIdx++) {
          const x = xs[colIdx];
          const isRightCol =
            useRightOnly || (hasSeam && colIdx >= Math.ceil(xs.length / 2));
          const prof = isRightCol ? profR : profL;
          placements.push({
            id: id++,
            x,
            y: Math.round(y * 10) / 10,
            rotation: prof.rotation,
            glueSide: prof.glueSide,
            w: prof.width,
            h: prof.height,
            zone,
          });
        }

        y += isEven ? dy01 : dy12;
        rowIdx++;
      }

      if (placements.length === 0) continue;
      const bounds = measureBounds(placements);
      const area = bounds.usedW * bounds.usedH;

      const betterCount = placements.length > bestPlacements.length;
      const sameCountTighter =
        placements.length === bestPlacements.length &&
        (area < bestArea - 1 ||
          (Math.abs(area - bestArea) <= 1 && Math.abs(dx) < Math.abs(bestDx)));

      if (betterCount || sameCountTighter) {
        bestPlacements = placements;
        bestDx = dx;
        bestDyPair = dy01;
        bestArea = area;
      }
    }
  }

  const hasBothRotations =
    bestPlacements.some((p) => p.rotation === 0) &&
    bestPlacements.some((p) => p.rotation === 180);

  return {
    placements: bestPlacements,
    dxUsed: bestDx,
    dyPair: bestDyPair,
    isInterlocked: hasBothRotations && bestDyPair < profiles.prof0L.height + gap - 1,
  };
}

/**
 * Packs a region with alternating 90° and 270° vertical columns, optimizing
 * the vertical phase shift `dy` for maximum count and minimum width.
 * When `smartOutwardGlue` is enabled, top rows align glue flaps to WORLD TOP
 * and bottom rows align glue flaps to WORLD BOTTOM (zero glue flaps in the middle!).
 */
function packInterlockedVertical(
  geom: DieLineGeometry,
  profiles: InterlockProfileSet,
  regionX: number,
  regionY: number,
  regionW: number,
  regionH: number,
  gap: number,
  zone: 'primary' | 'filler',
  maxColsLimit?: number,
  smartOutwardGlue = true,
  forcedWorldEdge?: 'top' | 'bottom'
): { placements: Placement[]; dyUsed: number; dxPair: number; isInterlocked: boolean } {
  const pitchY = profiles.prof90L.height + gap;
  const candidates = buildHorizontalShiftCandidates(geom);

  // Top-outward (both 90° and 270° put glue flap on WORLD TOP): (prof90L, prof270R)
  // Bottom-outward (both 90° and 270° put glue flap on WORLD BOTTOM): (prof90R, prof270L)
  const top90 = profiles.prof90L;
  const top270 = smartOutwardGlue ? profiles.prof270R : profiles.prof270L;
  const bot90 = smartOutwardGlue ? profiles.prof90R : profiles.prof90L;
  const bot270 = profiles.prof270L;

  const selfPitch90 = Math.max(
    computeMinHorizontalPitch(top90, top90, 0, gap),
    computeMinHorizontalPitch(bot90, bot90, 0, gap)
  );
  const selfPitch270 = Math.max(
    computeMinHorizontalPitch(top270, top270, 0, gap),
    computeMinHorizontalPitch(bot270, bot270, 0, gap)
  );

  let bestPlacements: Placement[] = [];
  let bestDy = 0;
  let bestDxPair = profiles.prof90L.width + gap;
  let bestArea = Infinity;

  for (const startFlip of [false, true]) {
    const pFirstT = startFlip ? top270 : top90;
    const pSecondT = startFlip ? top90 : top270;
    const pFirstB = startFlip ? bot270 : bot90;
    const pSecondB = startFlip ? bot90 : bot270;

    for (const dy of candidates) {
      const shiftDown = dy < 0 ? -dy : 0;
      const col0Start = regionY + shiftDown;
      const col1Start = regionY + shiftDown + dy;

      const getColYs = (anchor: number, h: number): number[] => {
        const ys: number[] = [];
        let start = anchor;
        while (start - pitchY >= regionY - 0.01) {
          start -= pitchY;
        }
        for (let y = start; y + h <= regionY + regionH + 0.01; y += pitchY) {
          if (y >= regionY - 0.01) {
            ys.push(Math.round(y * 10) / 10);
          }
        }
        return ys;
      };

      const col0Ys = getColYs(col0Start, pFirstT.height);
      const col1Ys = getColYs(col1Start, pSecondT.height);
      if (col0Ys.length === 0) continue;

      const hasSeam =
        smartOutwardGlue &&
        !forcedWorldEdge &&
        (col0Ys.length >= 2 || col1Ys.length >= 2);
      const useBottomOnly = smartOutwardGlue && forcedWorldEdge === 'bottom';

      const a0 = useBottomOnly ? pFirstB : pFirstT;
      const b0 = useBottomOnly ? pSecondB : pSecondT;

      let dx01 = Math.max(
        computeMinHorizontalPitch(a0, b0, dy, gap),
        computeMinHorizontalPitch(a0, b0, dy - pitchY, gap),
        computeMinHorizontalPitch(a0, b0, dy + pitchY, gap)
      );
      let dx12 = Math.max(
        computeMinHorizontalPitch(b0, a0, -dy, gap),
        computeMinHorizontalPitch(b0, a0, -dy - pitchY, gap),
        computeMinHorizontalPitch(b0, a0, -dy + pitchY, gap)
      );

      if (hasSeam) {
        dx01 = Math.max(
          dx01,
          computeMinHorizontalPitch(pFirstB, pSecondB, dy, gap),
          computeMinHorizontalPitch(pFirstT, pSecondB, dy + pitchY, gap),
          computeMinHorizontalPitch(pFirstB, pSecondT, dy - pitchY, gap)
        );
        dx12 = Math.max(
          dx12,
          computeMinHorizontalPitch(pSecondB, pFirstB, -dy, gap),
          computeMinHorizontalPitch(pSecondT, pFirstB, -dy + pitchY, gap),
          computeMinHorizontalPitch(pSecondB, pFirstT, -dy - pitchY, gap)
        );
      }

      const minTwoCol = Math.max(selfPitch90, selfPitch270);
      if (dx01 + dx12 < minTwoCol) {
        dx12 = Math.round((minTwoCol - dx01) * 10) / 10;
      }

      const placements: Placement[] = [];
      let x = regionX;
      let colIdx = 0;
      let id = 1;

      while (true) {
        if (maxColsLimit !== undefined && colIdx >= maxColsLimit) break;
        const isEven = colIdx % 2 === 0;
        const profT = isEven ? pFirstT : pSecondT;
        const profB = isEven ? pFirstB : pSecondB;
        const ys = isEven ? col0Ys : col1Ys;

        if (x + profT.width > regionX + regionW + 0.01) break;
        if (ys.length === 0) break;

        for (let rowIdx = 0; rowIdx < ys.length; rowIdx++) {
          const y = ys[rowIdx];
          const isBottomRow =
            useBottomOnly || (hasSeam && rowIdx >= Math.ceil(ys.length / 2));
          const prof = isBottomRow ? profB : profT;
          placements.push({
            id: id++,
            x: Math.round(x * 10) / 10,
            y,
            rotation: prof.rotation,
            glueSide: prof.glueSide,
            w: prof.width,
            h: prof.height,
            zone,
          });
        }

        x += isEven ? dx01 : dx12;
        colIdx++;
      }

      if (placements.length === 0) continue;
      const bounds = measureBounds(placements);
      const area = bounds.usedW * bounds.usedH;

      const betterCount = placements.length > bestPlacements.length;
      const sameCountTighter =
        placements.length === bestPlacements.length &&
        (area < bestArea - 1 ||
          (Math.abs(area - bestArea) <= 1 && Math.abs(dy) < Math.abs(bestDy)));

      if (betterCount || sameCountTighter) {
        bestPlacements = placements;
        bestDy = dy;
        bestDxPair = dx01;
        bestArea = area;
      }
    }
  }

  const hasBothRotations =
    bestPlacements.some((p) => p.rotation === 90) &&
    bestPlacements.some((p) => p.rotation === 270);

  return {
    placements: bestPlacements,
    dyUsed: bestDy,
    dxPair: bestDxPair,
    isInterlocked: hasBothRotations && bestDxPair < profiles.prof90L.width + gap - 1,
  };
}

/**
 * Head-to-Head Flush Horizontal Packing (چیدمان درب‌دردرب هم‌تراز):
 * Pairs Top inverted blank (back-tuck pointing DOWN) with Bottom upright blank
 * (front-tuck pointing UP) with ZERO horizontal shift (dx = 0), reclaiming the entire (W + T) tuck reach.
 * When `smartOutwardGlue` is enabled, left columns place glue flaps on OUTER LEFT and right columns
 * transfer glue flaps to OUTER RIGHT so no glue flap falls into the middle of the die!
 */
function packHeadToHeadFlushHorizontal(
  profTopDown: RotatedProfile,
  profBotUp: RotatedProfile,
  regionX: number,
  regionY: number,
  regionW: number,
  regionH: number,
  gap: number,
  zone: 'primary' | 'filler',
  maxRowsLimit?: number,
  smartOutwardGlue = true,
  forcedWorldEdge?: 'left' | 'right'
): { placements: Placement[]; dyPair: number; dyNext: number; isInterlocked: boolean } {
  const pitchX = profTopDown.width + gap;
  const cols = Math.floor((regionW + gap + 0.01) / pitchX);
  if (cols <= 0) {
    return {
      placements: [],
      dyPair: profTopDown.height + gap,
      dyNext: profTopDown.height + gap,
      isInterlocked: false,
    };
  }

  const dyPair = computeMinVerticalPitch(profTopDown, profBotUp, 0, gap, 0);
  let dyNext = computeMinVerticalPitch(profBotUp, profTopDown, 0, gap, 0);
  const selfPitch = Math.max(
    computeMinVerticalPitch(profTopDown, profTopDown, 0, gap, 0),
    computeMinVerticalPitch(profBotUp, profBotUp, 0, gap, 0)
  );
  if (dyPair + dyNext < selfPitch) {
    dyNext = Math.round((selfPitch - dyPair) * 10) / 10;
  }

  const placements: Placement[] = [];
  let y = regionY;
  let rowIdx = 0;
  let id = 1;

  while (true) {
    if (maxRowsLimit !== undefined && rowIdx >= maxRowsLimit) break;
    const isEven = rowIdx % 2 === 0;
    const prof = isEven ? profTopDown : profBotUp;
    if (y + prof.height > regionY + regionH + 0.01) break;

    for (let c = 0; c < cols; c++) {
      let glueSide: GlueSide = 'left';
      if (smartOutwardGlue) {
        if (forcedWorldEdge === 'right') {
          glueSide = 'right';
        } else if (forcedWorldEdge === 'left') {
          glueSide = 'left';
        } else if (cols >= 2 && c >= Math.ceil(cols / 2)) {
          glueSide = 'right';
        }
      }
      placements.push({
        id: id++,
        x: Math.round((regionX + c * pitchX) * 10) / 10,
        y: Math.round(y * 10) / 10,
        rotation: prof.rotation,
        flipY: prof.flipY,
        variant: prof.variant,
        glueSide,
        w: prof.width,
        h: prof.height,
        zone,
      });
    }

    y += isEven ? dyPair : dyNext;
    rowIdx++;
  }

  return {
    placements,
    dyPair,
    dyNext,
    isInterlocked: rowIdx >= 2 && dyPair < profTopDown.height + gap - 1,
  };
}

/**
 * Head-to-Head Flush Vertical Packing (90°-rotated columns, zero vertical shift dy = 0):
 * Top rows place glue flaps flush on OUTER TOP; bottom rows transfer glue flaps flush to OUTER BOTTOM!
 */
function packHeadToHeadFlushVertical(
  profLeftFacingRight: RotatedProfile,
  profRightFacingLeft: RotatedProfile,
  regionX: number,
  regionY: number,
  regionW: number,
  regionH: number,
  gap: number,
  zone: 'primary' | 'filler',
  maxColsLimit?: number,
  smartOutwardGlue = true,
  forcedWorldEdge?: 'top' | 'bottom'
): { placements: Placement[]; dxPair: number; dxNext: number; isInterlocked: boolean } {
  const pitchY = profLeftFacingRight.height + gap;
  const rows = Math.floor((regionH + gap + 0.01) / pitchY);
  if (rows <= 0) {
    return {
      placements: [],
      dxPair: profLeftFacingRight.width + gap,
      dxNext: profLeftFacingRight.width + gap,
      isInterlocked: false,
    };
  }

  const dxPair = computeMinHorizontalPitch(profLeftFacingRight, profRightFacingLeft, 0, gap, 0);
  let dxNext = computeMinHorizontalPitch(profRightFacingLeft, profLeftFacingRight, 0, gap, 0);
  const selfPitch = Math.max(
    computeMinHorizontalPitch(profLeftFacingRight, profLeftFacingRight, 0, gap, 0),
    computeMinHorizontalPitch(profRightFacingLeft, profRightFacingLeft, 0, gap, 0)
  );
  if (dxPair + dxNext < selfPitch) {
    dxNext = Math.round((selfPitch - dxPair) * 10) / 10;
  }

  const placements: Placement[] = [];
  let x = regionX;
  let colIdx = 0;
  let id = 1;

  while (true) {
    if (maxColsLimit !== undefined && colIdx >= maxColsLimit) break;
    const isEven = colIdx % 2 === 0;
    const prof = isEven ? profLeftFacingRight : profRightFacingLeft;
    if (x + prof.width > regionX + regionW + 0.01) break;

    for (let r = 0; r < rows; r++) {
      let glueSide: GlueSide = 'left';
      if (smartOutwardGlue) {
        if (forcedWorldEdge === 'bottom') {
          glueSide = 'right';
        } else if (forcedWorldEdge === 'top') {
          glueSide = 'left';
        } else if (rows >= 2 && r >= Math.ceil(rows / 2)) {
          glueSide = 'right';
        }
      }
      placements.push({
        id: id++,
        x: Math.round(x * 10) / 10,
        y: Math.round((regionY + r * pitchY) * 10) / 10,
        rotation: prof.rotation,
        flipY: prof.flipY,
        variant: prof.variant,
        glueSide,
        w: prof.width,
        h: prof.height,
        zone,
      });
    }

    x += isEven ? dxPair : dxNext;
    colIdx++;
  }

  return {
    placements,
    dxPair,
    dxNext,
    isInterlocked: colIdx >= 2 && dxPair < profLeftFacingRight.width + gap - 1,
  };
}

interface HeadToHeadBundle {
  supported: boolean;
  topDown0: RotatedProfile;
  botUp0: RotatedProfile;
  leftRight90: RotatedProfile;
  rightLeft90: RotatedProfile;
}

function buildHeadToHeadBundle(geom: DieLineGeometry): HeadToHeadBundle | null {
  if (geom.params.boxType !== 'snap-lock' && geom.params.boxType !== 'auto-lock') {
    return null;
  }
  const geomStdLeft =
    geom.glueSide === 'left' ? geom : generateDieLine(geom.params, 'back', 'left');
  const geomFrontLeft = generateDieLine(geom.params, 'front', 'left');
  return {
    supported: true,
    topDown0: buildRotatedProfile(geomStdLeft, 0, true, 'standard', 'left'),
    botUp0: buildRotatedProfile(geomFrontLeft, 0, false, 'front-tuck', 'left'),
    leftRight90: buildRotatedProfile(geomStdLeft, 90, false, 'standard', 'left'),
    rightLeft90: buildRotatedProfile(geomFrontLeft, 90, true, 'front-tuck', 'left'),
  };
}

function buildInterlockProfileSet(geom: DieLineGeometry): InterlockProfileSet {
  const geomLeft =
    geom.glueSide === 'left' ? geom : generateDieLine(geom.params, 'back', 'left');
  const geomRight =
    geom.glueSide === 'right' ? geom : generateDieLine(geom.params, 'back', 'right');
  return {
    prof0L: buildRotatedProfile(geomLeft, 0, false, 'standard', 'left'),
    prof180L: buildRotatedProfile(geomLeft, 180, false, 'standard', 'left'),
    prof0R: buildRotatedProfile(geomRight, 0, false, 'standard', 'right'),
    prof180R: buildRotatedProfile(geomRight, 180, false, 'standard', 'right'),
    prof90L: buildRotatedProfile(geomLeft, 90, false, 'standard', 'left'),
    prof270L: buildRotatedProfile(geomLeft, 270, false, 'standard', 'left'),
    prof90R: buildRotatedProfile(geomRight, 90, false, 'standard', 'right'),
    prof270R: buildRotatedProfile(geomRight, 270, false, 'standard', 'right'),
  };
}

/**
 * Fills leftover right & bottom empty margins around a primary layout
 * using perpendicular rotated/interlocked blanks (Hybrid Mixed Strategy).
 */
function buildHybridLayout(
  geom: DieLineGeometry,
  primary: Placement[],
  primaryIsHorizontal: boolean,
  profiles: InterlockProfileSet,
  h2h: HeadToHeadBundle | null,
  usableX: number,
  usableY: number,
  usableW: number,
  usableH: number,
  gap: number,
  smartOutwardGlue: boolean
): Placement[] {
  if (primary.length === 0) return [];
  const b = measureBounds(primary);
  const rightStart = b.maxX + gap;
  const rightW = usableX + usableW - rightStart;
  const bottomStart = b.maxY + gap;
  const bottomH = usableY + usableH - bottomStart;

  const packFiller = (
    rx: number,
    ry: number,
    rw: number,
    rh: number,
    stripSide: 'right' | 'bottom'
  ): Placement[] => {
    if (rw <= 1 || rh <= 1) return [];
    const options: Placement[][] = [];
    if (primaryIsHorizontal) {
      // Vertical 90°/270° fillers: on bottom strip force glue outward to BOTTOM; on right strip let top/bottom edges face outward
      const vertEdge = stripSide === 'bottom' ? 'bottom' : undefined;
      options.push(
        packInterlockedVertical(
          geom,
          profiles,
          rx,
          ry,
          rw,
          rh,
          gap,
          'filler',
          undefined,
          smartOutwardGlue,
          vertEdge
        ).placements,
        packGridRegion(
          profiles.prof90L,
          rx,
          ry,
          rw,
          rh,
          gap,
          'filler',
          1,
          smartOutwardGlue,
          vertEdge
        )
      );
      if (h2h) {
        options.push(
          packHeadToHeadFlushVertical(
            h2h.leftRight90,
            h2h.rightLeft90,
            rx,
            ry,
            rw,
            rh,
            gap,
            'filler',
            undefined,
            smartOutwardGlue,
            vertEdge
          ).placements
        );
      }
    } else {
      // Horizontal 0°/180° fillers: on right strip force glue outward to RIGHT; on bottom strip let left/right edges face outward
      const horizEdge = stripSide === 'right' ? 'right' : undefined;
      options.push(
        packInterlockedHorizontal(
          geom,
          profiles,
          rx,
          ry,
          rw,
          rh,
          gap,
          'filler',
          undefined,
          smartOutwardGlue,
          horizEdge
        ).placements,
        packGridRegion(
          profiles.prof0L,
          rx,
          ry,
          rw,
          rh,
          gap,
          'filler',
          1,
          smartOutwardGlue,
          horizEdge
        )
      );
      if (h2h) {
        options.push(
          packHeadToHeadFlushHorizontal(
            h2h.topDown0,
            h2h.botUp0,
            rx,
            ry,
            rw,
            rh,
            gap,
            'filler',
            undefined,
            smartOutwardGlue,
            horizEdge
          ).placements
        );
      }
    }
    let best = options[0] ?? [];
    for (const opt of options.slice(1)) {
      if (opt.length > best.length) best = opt;
    }
    return best;
  };

  // Split A: Full-height right strip + restricted bottom strip under primary
  const splitARight = packFiller(rightStart, usableY, rightW, usableH, 'right');
  const splitABottom = packFiller(usableX, bottomStart, b.maxX - usableX, bottomH, 'bottom');
  const fillersA = [...splitARight, ...splitABottom];

  // Split B: Full-width bottom strip + restricted right strip beside primary
  const splitBBottom = packFiller(usableX, bottomStart, usableW, bottomH, 'bottom');
  const splitBRight = packFiller(rightStart, usableY, rightW, b.maxY - usableY, 'right');
  const fillersB = [...splitBBottom, ...splitBRight];

  const chosenFillers = fillersA.length >= fillersB.length ? fillersA : fillersB;

  const combined = [...primary, ...chosenFillers].map((p, idx) => ({
    ...p,
    id: idx + 1,
  }));
  return combined;
}

/**
 * Center the nested layout nicely inside the printable sheet area
 * (keeping gripper margin fixed at bottom).
 */
function centerPlacementsInUsable(
  placements: Placement[],
  usableX: number,
  usableY: number,
  usableW: number,
  usableH: number
): Placement[] {
  if (placements.length === 0) return [];
  const b = measureBounds(placements);
  const shiftX = Math.round(((usableW - b.usedW) / 2 - (b.minX - usableX)) * 10) / 10;
  const shiftY = Math.round(((usableH - b.usedH) / 2 - (b.minY - usableY)) * 10) / 10;
  return placements.map((p) => ({
    ...p,
    x: Math.round((p.x + shiftX) * 10) / 10,
    y: Math.round((p.y + shiftY) * 10) / 10,
  }));
}

/**
 * Optimizes die-line sheet imposition on any standard paperboard sheet.
 */
export function optimizeSheetNesting(
  geom: DieLineGeometry,
  sheet: StandardSheet,
  margins: SheetMargins,
  requestedStrategy: NestingStrategy = 'auto'
): NestingResult {
  const sheetWidthMm = sheet.widthCm * 10;
  const sheetHeightMm = sheet.heightCm * 10;
  const gap = Math.max(0, margins.knifeGapMm);
  const smartGlue = margins.smartOutwardGlueFlap !== false;
  const gripOnLength = margins.gripperEdge === 'length';

  const usableX = gripOnLength ? margins.gripperMm : margins.sideMarginMm;
  const usableY = margins.sideMarginMm;
  const usableW = Math.max(
    0,
    sheetWidthMm - margins.sideMarginMm - (gripOnLength ? margins.gripperMm : margins.sideMarginMm)
  );
  const usableH = Math.max(
    0,
    sheetHeightMm - margins.sideMarginMm - (gripOnLength ? margins.sideMarginMm : margins.gripperMm)
  );

  const profiles = buildInterlockProfileSet(geom);
  const h2h = buildHeadToHeadBundle(geom);

  // Baseline: naive 0° upright matrix (for transparent before/after savings calculation)
  const grid0 = packGridRegion(
    profiles.prof0L,
    usableX,
    usableY,
    usableW,
    usableH,
    gap,
    'primary',
    1,
    smartGlue
  );
  const grid90 = packGridRegion(
    profiles.prof90L,
    usableX,
    usableY,
    usableW,
    usableH,
    gap,
    'primary',
    1,
    smartGlue
  );
  const baselineCount = grid0.length;

  const sheetAreaMm2 = sheetWidthMm * sheetHeightMm;
  const baselineUtil =
    sheetAreaMm2 > 0 ? Math.min(100, (baselineCount * geom.blankAreaMm2 * 100) / sheetAreaMm2) : 0;
  const baselineWastePct = Math.round((100 - baselineUtil) * 10) / 10;

  // Candidate 1: Standard Grid (best of 0° or 90°)
  const bestGrid = grid90.length > grid0.length ? grid90 : grid0;
  const gridBounds = measureBounds(bestGrid);
  const candGrid: CandidateLayout = {
    placements: bestGrid,
    strategyUsed: 'grid-standard',
    strategyLabel: 'ماتریسی استاندارد (بدون درهم‌تنیدگی)',
    strategyDetail:
      grid90.length > grid0.length
        ? 'چیدمان هم‌جهت عمودی (۹۰ درجه)'
        : 'چیدمان هم‌جهت افقی (۰ درجه)',
    hasInterlocking: false,
    hasMixedRotation: false,
    usedW: gridBounds.usedW,
    usedH: gridBounds.usedH,
  };

  // Candidate 2: Interlocking Pool (180° rotation H/V + Head-to-Head Flush H/V for Snap-Lock & Auto-Lock)
  const interH = packInterlockedHorizontal(
    geom,
    profiles,
    usableX,
    usableY,
    usableW,
    usableH,
    gap,
    'primary',
    undefined,
    smartGlue
  );
  const interV = packInterlockedVertical(
    geom,
    profiles,
    usableX,
    usableY,
    usableW,
    usableH,
    gap,
    'primary',
    undefined,
    smartGlue
  );

  const glueNote = smartGlue ? ' · لب‌چسب‌ها به سمت بیرون قالب' : '';

  const interlockPool: CandidateLayout[] = [
    {
      placements: interH.placements,
      strategyUsed: 'interlock-180',
      strategyLabel: 'درهم‌تنیده با چرخش ۱۸۰ درجه',
      strategyDetail: `ردیف‌های قفل‌شونده ۰° و ۱۸۰° برای پرکردن فضای خالی درب‌ها${glueNote}`,
      hasInterlocking: interH.isInterlocked,
      hasMixedRotation: false,
      ...(() => {
        const b = measureBounds(interH.placements);
        return { usedW: b.usedW, usedH: b.usedH };
      })(),
    },
    {
      placements: interV.placements,
      strategyUsed: 'interlock-180',
      strategyLabel: 'درهم‌تنیده با چرخش ۱۸۰ درجه',
      strategyDetail: `ستون‌های قفل‌شونده ۹۰° و ۲۷۰° برای پرکردن فضای خالی درب‌ها${glueNote}`,
      hasInterlocking: interV.isInterlocked,
      hasMixedRotation: false,
      ...(() => {
        const b = measureBounds(interV.placements);
        return { usedW: b.usedW, usedH: b.usedH };
      })(),
    },
  ];

  let h2hH: ReturnType<typeof packHeadToHeadFlushHorizontal> | null = null;
  let h2hV: ReturnType<typeof packHeadToHeadFlushVertical> | null = null;

  if (h2h) {
    h2hH = packHeadToHeadFlushHorizontal(
      h2h.topDown0,
      h2h.botUp0,
      usableX,
      usableY,
      usableW,
      usableH,
      gap,
      'primary',
      undefined,
      smartGlue
    );
    h2hV = packHeadToHeadFlushVertical(
      h2h.leftRight90,
      h2h.rightLeft90,
      usableX,
      usableY,
      usableW,
      usableH,
      gap,
      'primary',
      undefined,
      smartGlue
    );

    const bH = measureBounds(h2hH.placements);
    const bV = measureBounds(h2hV.placements);

    interlockPool.push(
      {
        placements: h2hH.placements,
        strategyUsed: 'interlock-180',
        strategyLabel: 'درب‌دردرب هم‌تراز (بدون پله عرضی)',
        strategyDetail: `جفت‌سازی درب‌دردرب هم‌تراز (هم‌پوشانی کامل زبانه درب)${glueNote}`,
        hasInterlocking: h2hH.isInterlocked,
        hasMixedRotation: false,
        usedW: bH.usedW,
        usedH: bH.usedH,
      },
      {
        placements: h2hV.placements,
        strategyUsed: 'interlock-180',
        strategyLabel: 'درب‌دردرب هم‌تراز (عمودی ۹۰°)',
        strategyDetail: `ستون‌های درب‌دردرب هم‌تراز ۹۰°${glueNote}`,
        hasInterlocking: h2hV.isInterlocked,
        hasMixedRotation: false,
        usedW: bV.usedW,
        usedH: bV.usedH,
      }
    );
  }

  let candInterlock = interlockPool[0];
  for (const c of interlockPool.slice(1)) {
    const cArea = c.usedW * c.usedH;
    const bestArea = candInterlock.usedW * candInterlock.usedH;
    if (
      c.placements.length > candInterlock.placements.length ||
      (c.placements.length === candInterlock.placements.length && cArea < bestArea - 1)
    ) {
      candInterlock = c;
    }
  }

  // Candidate 3: Hybrid Mixed (Primary Interlocked or Head-to-Head + 90° Residual Void Filling)
  const hybridCandidates: { placements: Placement[]; label: string; detail: string; hasInter: boolean }[] = [];

  if (margins.allowMixedRotation || requestedStrategy === 'hybrid-mixed') {
    const pushHybrid = (
      primary: Placement[],
      isHorizontal: boolean,
      label: string,
      detail: string,
      hasInter: boolean
    ) => {
      if (primary.length === 0) return;
      const mixed = buildHybridLayout(
        geom,
        primary,
        isHorizontal,
        profiles,
        h2h,
        usableX,
        usableY,
        usableW,
        usableH,
        gap,
        smartGlue
      );
      hybridCandidates.push({ placements: mixed, label, detail, hasInter });
    };

    pushHybrid(
      interH.placements,
      true,
      'ترکیبی هوشمند (۱۸۰° + مکمل ۹۰°)',
      `ردیف‌های درهم‌تنیده ۰°/۱۸۰° + پرکردن فضای خالی با چرخش ۹۰°${glueNote}`,
      interH.isInterlocked
    );
    pushHybrid(
      interV.placements,
      false,
      'ترکیبی هوشمند (۱۸۰° + مکمل ۹۰°)',
      `ستون‌های درهم‌تنیده ۹۰°/۲۷۰° + پرکردن فضای خالی با چرخش ۰°${glueNote}`,
      interV.isInterlocked
    );

    if (h2h && h2hH && h2hV) {
      pushHybrid(
        h2hH.placements,
        true,
        'درب‌دردرب هم‌تراز + مکمل ۹۰°',
        `جفت‌های درب‌دردرب هم‌تراز + پرکردن فضای خالی حاشیه با چرخش ۹۰°${glueNote}`,
        h2hH.isInterlocked
      );
      pushHybrid(
        h2hV.placements,
        false,
        'درب‌دردرب هم‌تراز + مکمل ۰°',
        `ستون‌های درب‌دردرب هم‌تراز ۹۰° + پرکردن فضای خالی با چرخش ۰°${glueNote}`,
        h2hV.isInterlocked
      );

      // Try sacrificing 1 row/col of head-to-head if it unlocks a larger perpendicular strip
      const h2hRowCount = new Set(h2hH.placements.map((p) => p.y)).size;
      if (h2hRowCount >= 2) {
        const trimmed = packHeadToHeadFlushHorizontal(
          h2h.topDown0,
          h2h.botUp0,
          usableX,
          usableY,
          usableW,
          usableH,
          gap,
          'primary',
          h2hRowCount - 1,
          smartGlue
        );
        pushHybrid(
          trimmed.placements,
          true,
          'درب‌دردرب هم‌تراز + مکمل ۹۰°',
          `جفت‌های درب‌دردرب هم‌تراز + ردیف مکمل ۹۰° در فضای خالی${glueNote}`,
          trimmed.isInterlocked
        );
      }
      const h2hColCount = new Set(h2hV.placements.map((p) => p.x)).size;
      if (h2hColCount >= 2) {
        const trimmed = packHeadToHeadFlushVertical(
          h2h.leftRight90,
          h2h.rightLeft90,
          usableX,
          usableY,
          usableW,
          usableH,
          gap,
          'primary',
          h2hColCount - 1,
          smartGlue
        );
        pushHybrid(
          trimmed.placements,
          false,
          'درب‌دردرب هم‌تراز + مکمل ۰°',
          `ستون‌های درب‌دردرب هم‌تراز ۹۰° + ستون مکمل ۰° در فضای خالی${glueNote}`,
          trimmed.isInterlocked
        );
      }
    }

    // Also try sacrificing 1 row/col of 180° primary
    const uniqueRowYs = new Set(interH.placements.map((p) => p.y));
    if (uniqueRowYs.size >= 2) {
      const trimmedH = packInterlockedHorizontal(
        geom,
        profiles,
        usableX,
        usableY,
        usableW,
        usableH,
        gap,
        'primary',
        uniqueRowYs.size - 1,
        smartGlue
      );
      pushHybrid(
        trimmedH.placements,
        true,
        'ترکیبی هوشمند (۱۸۰° + مکمل ۹۰°)',
        `چیدمان ترکیبی هوشمند (ردیف ۰°/۱۸۰° + ردیف مکمل ۹۰° در حاشیه)${glueNote}`,
        trimmedH.isInterlocked
      );
    }

    const uniqueColXs = new Set(interV.placements.map((p) => p.x));
    if (uniqueColXs.size >= 2) {
      const trimmedV = packInterlockedVertical(
        geom,
        profiles,
        usableX,
        usableY,
        usableW,
        usableH,
        gap,
        'primary',
        uniqueColXs.size - 1,
        smartGlue
      );
      pushHybrid(
        trimmedV.placements,
        false,
        'ترکیبی هوشمند (۱۸۰° + مکمل ۹۰°)',
        `چیدمان ترکیبی هوشمند (ستون ۹۰°/۲۷۰° + ستون مکمل ۰° در حاشیه)${glueNote}`,
        trimmedV.isInterlocked
      );
    }
  }

  let bestHybrid = hybridCandidates[0] ?? {
    placements: candInterlock.placements,
    label: candInterlock.strategyLabel,
    detail: candInterlock.strategyDetail,
    hasInter: candInterlock.hasInterlocking,
  };
  for (const hc of hybridCandidates) {
    if (hc.placements.length > bestHybrid.placements.length) {
      bestHybrid = hc;
    } else if (hc.placements.length === bestHybrid.placements.length) {
      const b1 = measureBounds(hc.placements);
      const b2 = measureBounds(bestHybrid.placements);
      if (b1.usedW * b1.usedH < b2.usedW * b2.usedH) {
        bestHybrid = hc;
      }
    }
  }

  const hybridBounds = measureBounds(bestHybrid.placements);
  const hasFiller = bestHybrid.placements.some((p) => p.zone === 'filler');
  const candHybrid: CandidateLayout = {
    placements: bestHybrid.placements,
    strategyUsed: 'hybrid-mixed',
    strategyLabel: hasFiller ? bestHybrid.label : candInterlock.strategyLabel,
    strategyDetail: bestHybrid.detail,
    hasInterlocking: bestHybrid.hasInter,
    hasMixedRotation: hasFiller,
    usedW: hybridBounds.usedW,
    usedH: hybridBounds.usedH,
  };

  // Pick final candidate according to requestedStrategy
  let chosen: CandidateLayout;
  if (requestedStrategy === 'grid-standard') {
    chosen = candGrid;
  } else if (requestedStrategy === 'interlock-180') {
    chosen = candInterlock.placements.length >= candGrid.placements.length ? candInterlock : candGrid;
  } else if (requestedStrategy === 'hybrid-mixed') {
    chosen = candHybrid;
  } else {
    // 'auto': pick highest count; on tie prefer pure interlock/head-to-head over mixed, and tightest footprint
    const pool = margins.allowMixedRotation
      ? [candInterlock, candHybrid, candGrid]
      : [candInterlock, candGrid];
    chosen = pool[0];
    for (const c of pool.slice(1)) {
      if (c.placements.length > chosen.placements.length) {
        chosen = c;
      } else if (c.placements.length === chosen.placements.length) {
        if (!c.hasMixedRotation && chosen.hasMixedRotation) {
          chosen = c;
        } else if (
          c.hasMixedRotation === chosen.hasMixedRotation &&
          c.usedW * c.usedH < chosen.usedW * chosen.usedH - 1
        ) {
          chosen = c;
        }
      }
    }
  }

  const centered = centerPlacementsInUsable(
    chosen.placements,
    usableX,
    usableY,
    usableW,
    usableH
  );
  const finalBounds = measureBounds(centered);
  const count = centered.length;
  const utilizationPct =
    sheetAreaMm2 > 0
      ? Math.round(Math.min(100, (count * geom.blankAreaMm2 * 100) / sheetAreaMm2) * 10) / 10
      : 0;
  const wastePct = Math.round((100 - utilizationPct) * 10) / 10;

  return {
    sheet,
    sheetWidthMm,
    sheetHeightMm,
    margins,
    strategyUsed: chosen.strategyUsed,
    strategyLabel: chosen.strategyLabel,
    strategyDetail: chosen.strategyDetail,
    placements: centered,
    count,
    baselineCount,
    extraUnitsGained: count - baselineCount,
    utilizationPct,
    wastePct,
    baselineWastePct,
    wasteSavedPct: Math.round((baselineWastePct - wastePct) * 10) / 10,
    usedBoundsWidthMm: finalBounds.usedW,
    usedBoundsHeightMm: finalBounds.usedH,
    hasInterlocking: chosen.hasInterlocking,
    hasMixedRotation: chosen.hasMixedRotation,
  };
}

/**
 * Generates dedicated Multi-Up Interlocking Cluster Patterns (2-up, 3-up, 4-up, 6-up).
 * Automatically compares Head-to-Head Flush Interlocking (درب‌دردرب هم‌تراز) vs 180° rotation
 * and selects the mathematically tighter zero-overlap die pattern.
 */
export function generateClusterPatterns(
  geom: DieLineGeometry,
  knifeGapMm: number,
  smartOutwardGlueFlap = true
): ClusterPattern[] {
  const gap = Math.max(0, knifeGapMm);
  const profiles = buildInterlockProfileSet(geom);
  const prof0 = profiles.prof0L;
  const prof180ForLeft = smartOutwardGlueFlap ? profiles.prof180R : profiles.prof180L;
  const h2h = buildHeadToHeadBundle(geom);
  const candidates = buildHorizontalShiftCandidates(geom);
  const selfPitch0 = computeMinVerticalPitch(prof0, prof0, 0, gap);
  const pitchX = prof0.width + gap;

  // Evaluate 180° rotation interlocking pair (with outward-aligned glue flaps when enabled)
  let bestDx = 0;
  let bestDy01 = prof0.height + gap;
  let bestDy12 = prof0.height + gap;
  let bestRotPairArea = Infinity;

  for (const dx of candidates) {
    const dy01 = Math.max(
      computeMinVerticalPitch(prof0, prof180ForLeft, dx, gap),
      smartOutwardGlueFlap
        ? computeMinVerticalPitch(profiles.prof0L, profiles.prof180L, dx + pitchX, gap)
        : 0,
      smartOutwardGlueFlap
        ? computeMinVerticalPitch(profiles.prof0R, profiles.prof180R, dx - pitchX, gap)
        : 0
    );
    let dy12 = Math.max(
      computeMinVerticalPitch(prof180ForLeft, prof0, -dx, gap),
      smartOutwardGlueFlap
        ? computeMinVerticalPitch(profiles.prof180R, profiles.prof0R, -dx + pitchX, gap)
        : 0,
      smartOutwardGlueFlap
        ? computeMinVerticalPitch(profiles.prof180L, profiles.prof0L, -dx - pitchX, gap)
        : 0
    );
    if (dy01 + dy12 < selfPitch0) {
      dy12 = Math.round((selfPitch0 - dy01) * 10) / 10;
    }
    const pairW = prof0.width + Math.abs(dx);
    const pairH = dy01 + prof180ForLeft.height;
    const area = pairW * pairH;

    if (
      area < bestRotPairArea - 1 ||
      (Math.abs(area - bestRotPairArea) <= 1 && Math.abs(dx) < Math.abs(bestDx))
    ) {
      bestRotPairArea = area;
      bestDx = dx;
      bestDy01 = dy01;
      bestDy12 = dy12;
    }
  }

  // Evaluate Head-to-Head Flush pair (for Snap-Lock & Auto-Lock)
  let useHeadToHead = false;
  let h2hDyPair = prof0.height + gap;
  let h2hDyNext = prof0.height + gap;

  if (h2h) {
    h2hDyPair = computeMinVerticalPitch(h2h.topDown0, h2h.botUp0, 0, gap, 0);
    h2hDyNext = computeMinVerticalPitch(h2h.botUp0, h2h.topDown0, 0, gap, 0);
    const h2hSelf = Math.max(
      computeMinVerticalPitch(h2h.topDown0, h2h.topDown0, 0, gap, 0),
      computeMinVerticalPitch(h2h.botUp0, h2h.botUp0, 0, gap, 0)
    );
    if (h2hDyPair + h2hDyNext < h2hSelf) {
      h2hDyNext = Math.round((h2hSelf - h2hDyPair) * 10) / 10;
    }
    const h2hArea = prof0.width * (h2hDyPair + prof0.height);
    if (h2hArea <= bestRotPairArea) {
      useHeadToHead = true;
    }
  }

  const activeDyPair = useHeadToHead ? h2hDyPair : bestDy01;
  const activeDyNext = useHeadToHead ? h2hDyNext : bestDy12;
  const activeDx = useHeadToHead ? 0 : bestDx;

  const interlockDepthMm = Math.max(
    0,
    Math.round((prof0.height + gap - activeDyPair) * 10) / 10
  );

  const buildCluster = (
    size: ClusterSize,
    cols: number,
    rows: number,
    title: string,
    subtitle: string
  ): ClusterPattern => {
    const shiftRight = activeDx < 0 ? -activeDx : 0;

    // Interlocked placements
    const placements: Placement[] = [];
    let y = 0;
    let id = 1;
    for (let r = 0; r < rows; r++) {
      const isOdd = r % 2 === 1;
      const startX = isOdd ? shiftRight + activeDx : shiftRight;
      for (let c = 0; c < cols; c++) {
        const isRightOuterCol = smartOutwardGlueFlap && cols >= 2 && c >= Math.ceil(cols / 2);
        if (useHeadToHead) {
          placements.push({
            id: id++,
            x: Math.round((startX + c * pitchX) * 10) / 10,
            y: Math.round(y * 10) / 10,
            rotation: 0,
            flipY: !isOdd,
            variant: isOdd ? 'front-tuck' : 'standard',
            glueSide: isRightOuterCol ? 'right' : 'left',
            w: prof0.width,
            h: prof0.height,
            zone: 'primary',
          });
        } else {
          const rot: RotationDeg = isOdd ? 180 : 0;
          const glueSide: GlueSide = smartOutwardGlueFlap
            ? resolveGlueSideForWorldEdge(rot, isRightOuterCol ? 'right' : 'left')
            : 'left';
          placements.push({
            id: id++,
            x: Math.round((startX + c * pitchX) * 10) / 10,
            y: Math.round(y * 10) / 10,
            rotation: rot,
            glueSide,
            w: prof0.width,
            h: prof0.height,
            zone: 'primary',
          });
        }
      }
      y += isOdd ? activeDyNext : activeDyPair;
    }

    const optBounds = measureBounds(placements);
    const normPlacements = placements.map((p) => ({
      ...p,
      x: Math.round((p.x - optBounds.minX) * 10) / 10,
      y: Math.round((p.y - optBounds.minY) * 10) / 10,
    }));

    // Naive non-rotated placements (same cols × rows)
    const naivePlacements: Placement[] = [];
    let nid = 1;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        naivePlacements.push({
          id: nid++,
          x: Math.round(c * pitchX * 10) / 10,
          y: Math.round(r * (prof0.height + gap) * 10) / 10,
          rotation: 0,
          w: prof0.width,
          h: prof0.height,
          zone: 'primary',
        });
      }
    }
    const naiveBounds = measureBounds(naivePlacements);

    const boundingAreaMm2 = Math.round(optBounds.usedW * optBounds.usedH);
    const naiveBoundingAreaMm2 = Math.round(naiveBounds.usedW * naiveBounds.usedH);
    const areaSavedPct =
      naiveBoundingAreaMm2 > 0
        ? Math.round(((naiveBoundingAreaMm2 - boundingAreaMm2) / naiveBoundingAreaMm2) * 1000) / 10
        : 0;
    const heightSavedMm = Math.round((naiveBounds.usedH - optBounds.usedH) * 10) / 10;

    const totalBlankArea = size * geom.blankAreaMm2;
    const packingDensityPct =
      boundingAreaMm2 > 0
        ? Math.round(Math.min(100, (totalBlankArea / boundingAreaMm2) * 100) * 10) / 10
        : 0;
    const naiveDensityPct =
      naiveBoundingAreaMm2 > 0
        ? Math.round(Math.min(100, (totalBlankArea / naiveBoundingAreaMm2) * 100) * 10) / 10
        : 0;

    return {
      size,
      title,
      subtitle,
      placements: normPlacements,
      widthMm: optBounds.usedW,
      heightMm: optBounds.usedH,
      boundingAreaMm2,
      naivePlacements,
      naiveWidthMm: naiveBounds.usedW,
      naiveHeightMm: naiveBounds.usedH,
      naiveBoundingAreaMm2,
      areaSavedPct: Math.max(0, areaSavedPct),
      heightSavedMm: Math.max(0, heightSavedMm),
      interlockDepthMm,
      packingDensityPct,
      naiveDensityPct,
    };
  };

  if (useHeadToHead) {
    return [
      buildCluster(
        2,
        1,
        2,
        'قالب دوتایی درب‌دردرب هم‌تراز (2-Up)',
        'چیدمان درب‌دردرب هم‌تراز (لب‌چسب روی یک خط، بدون پله عرضی) — هم‌پوشانی کامل زبانه درب در فضای خالی روبه‌رو'
      ),
      buildCluster(
        3,
        1,
        3,
        'قالب سه‌تایی درب‌دردرب (3-Up)',
        'یک جفت کامل درب‌دردرب هم‌تراز + ردیف سوم هم‌عرض با حداقل ارتفاع قالب'
      ),
      buildCluster(
        4,
        2,
        2,
        'قالب چهارتایی درب‌دردرب (4-Up)',
        'بلوک ۲×۲ هم‌تراز با دو جفت درب‌دردرب — ایده‌آل برای شیت‌های ۷۰×۱۰۰ و ۸۰×۱۲۰'
      ),
      buildCluster(
        6,
        2,
        3,
        'قالب شش‌تایی صنعتی (6-Up)',
        'بلوک ۲×۳ هم‌تراز با قفل‌شدن درب‌ها بدون افزایش عرض قالب'
      ),
    ];
  }

  return [
    buildCluster(
      2,
      1,
      2,
      'قالب دوتایی قفل‌شونده (2-Up)',
      'چرخش ۱۸۰ درجه جعبه دوم برای هم‌پوشانی کامل زبانه درب در فضای خالی روبرو'
    ),
    buildCluster(
      3,
      1,
      3,
      'قالب سه‌تایی متناوب (3-Up)',
      'چیدمان سه‌ردیفه ۰° / ۱۸۰° / ۰° برای بهینه‌سازی فضای خالی دو طرفه'
    ),
    buildCluster(
      4,
      2,
      2,
      'قالب چهارتایی فشرده (4-Up)',
      'بلوک ۲×۲ با ردیف معکوس ۱۸۰° مناسب شیت‌های متوسط و قالب‌های دو ردیفه'
    ),
    buildCluster(
      6,
      2,
      3,
      'قالب شش‌تایی صنعتی (6-Up)',
      'بلوک ۲×۳ با درهم‌تنیدگی متناوب برای تیراژ بالا و حداقل پرتی کاغذ'
    ),
  ];
}

/**
 * Evaluates and ranks ALL standard paperboard sheets (23 sizes) by minimum paper waste.
 */
export function compareAllStandardSheets(
  geom: DieLineGeometry,
  sheets: StandardSheet[],
  margins: SheetMargins,
  strategy: NestingStrategy = 'auto'
): SheetComparisonRow[] {
  const results = sheets.map((sheet) => ({
    sheet,
    result: optimizeSheetNesting(geom, sheet, margins, strategy),
  }));

  // Sort by lowest waste % (highest utilization), tie-break by highest unit count
  results.sort((a, b) => {
    if (a.result.count === 0 && b.result.count > 0) return 1;
    if (b.result.count === 0 && a.result.count > 0) return -1;
    if (Math.abs(a.result.wastePct - b.result.wastePct) > 0.05) {
      return a.result.wastePct - b.result.wastePct;
    }
    return b.result.count - a.result.count;
  });

  const bestWaste = results[0]?.result.count > 0 ? results[0].result.wastePct : Infinity;

  return results.map((item, idx) => ({
    sheet: item.sheet,
    result: item.result,
    isRecommended:
      item.result.count > 0 && (idx === 0 || item.result.wastePct <= bestWaste + 0.5),
  }));
}

interface CutSheetTile {
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: 0 | 90;
  zone: 'primary' | 'filler';
}

interface CutSheetPackResult {
  cutSheets: CutSheetPlacement[];
  placements: Placement[];
  cutSheetWidthMm: number;
  cutSheetHeightMm: number;
  hasMixedRotation: boolean;
  usedW: number;
  usedH: number;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function getGroupLabelFa(size: ClusterSize | 1): string {
  if (size === 2) return 'دوتایی (2-Up)';
  if (size === 3) return 'سه‌تایی (3-Up)';
  if (size === 4) return 'چهارتایی (4-Up)';
  if (size === 6) return 'شش‌تایی (6-Up)';
  return 'تکی (1-Up)';
}

/**
 * Computes the optimal guillotine-cut tiling of a Cut Press Sheet («شیت بعد از برش»)
 * onto a parent paperboard sheet (`sheetWidthMm × sheetHeightMm`).
 * Each placed cut press sheet includes its OWN side trim margins (`sideMarginMm` on left/right/top)
 * and its OWN printing gripper band (`gripperMm` on the lead edge).
 */
export function packCutSheetsOnParentSheet(
  cluster: {
    size: ClusterSize | 1;
    widthMm: number;
    heightMm: number;
    placements: Placement[];
  },
  sheetWidthMm: number,
  sheetHeightMm: number,
  margins: SheetMargins
): CutSheetPackResult {
  const side = Math.max(0, margins.sideMarginMm);
  const grip = Math.max(0, margins.gripperMm);
  const gripOnLength = margins.gripperEdge === 'length';

  // When gripper is on 'width' (horizontal bottom edge): W = clusterW + 2*side, H = clusterH + side + grip
  // When gripper is on 'length' (vertical left edge):   W = clusterW + side + grip, H = clusterH + 2*side
  const cutW0 = round1(cluster.widthMm + side + (gripOnLength ? grip : side));
  const cutH0 = round1(cluster.heightMm + side + (gripOnLength ? side : grip));
  const localPrintX = gripOnLength ? grip : side;
  const localPrintY = side;

  const eps = 0.05;
  const candidates: CutSheetTile[][] = [];

  const pushGrid = (
    rx: number,
    ry: number,
    rw: number,
    rh: number,
    tw: number,
    th: number,
    rot: 0 | 90,
    zone: 'primary' | 'filler',
    out: CutSheetTile[]
  ) => {
    if (tw <= 0 || th <= 0 || rw < tw - eps || rh < th - eps) return;
    const cols = Math.floor((rw + eps) / tw);
    const rows = Math.floor((rh + eps) / th);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        out.push({
          x: round1(rx + c * tw),
          y: round1(ry + r * th),
          w: tw,
          h: th,
          rotation: rot,
          zone,
        });
      }
    }
  };

  // 1. Pure 0° guillotine grid
  const pure0: CutSheetTile[] = [];
  pushGrid(0, 0, sheetWidthMm, sheetHeightMm, cutW0, cutH0, 0, 'primary', pure0);
  if (pure0.length > 0) candidates.push(pure0);

  // 2. Pure 90° guillotine grid (rotated cut sheet: width = cutH0, height = cutW0)
  const pure90: CutSheetTile[] = [];
  pushGrid(0, 0, sheetWidthMm, sheetHeightMm, cutH0, cutW0, 90, 'primary', pure90);
  if (pure90.length > 0) candidates.push(pure90);

  // 3. Mixed 0° + 90° guillotine splits (horizontal & vertical straight cuts)
  if (margins.allowMixedRotation) {
    const maxRows0 = Math.floor((sheetHeightMm + eps) / cutH0);
    for (let r0 = 1; r0 <= maxRows0; r0++) {
      const tiles: CutSheetTile[] = [];
      const topH = r0 * cutH0;
      pushGrid(0, 0, sheetWidthMm, topH, cutW0, cutH0, 0, 'primary', tiles);
      pushGrid(0, topH, sheetWidthMm, sheetHeightMm - topH, cutH0, cutW0, 90, 'filler', tiles);
      if (tiles.length > 0) candidates.push(tiles);
    }

    const maxRows90 = Math.floor((sheetHeightMm + eps) / cutW0);
    for (let r90 = 1; r90 <= maxRows90; r90++) {
      const tiles: CutSheetTile[] = [];
      const topH = r90 * cutW0;
      pushGrid(0, 0, sheetWidthMm, topH, cutH0, cutW0, 90, 'primary', tiles);
      pushGrid(0, topH, sheetWidthMm, sheetHeightMm - topH, cutW0, cutH0, 0, 'filler', tiles);
      if (tiles.length > 0) candidates.push(tiles);
    }

    const maxCols0 = Math.floor((sheetWidthMm + eps) / cutW0);
    for (let c0 = 1; c0 <= maxCols0; c0++) {
      const tiles: CutSheetTile[] = [];
      const leftW = c0 * cutW0;
      pushGrid(0, 0, leftW, sheetHeightMm, cutW0, cutH0, 0, 'primary', tiles);
      pushGrid(leftW, 0, sheetWidthMm - leftW, sheetHeightMm, cutH0, cutW0, 90, 'filler', tiles);
      if (tiles.length > 0) candidates.push(tiles);
    }

    const maxCols90 = Math.floor((sheetWidthMm + eps) / cutH0);
    for (let c90 = 1; c90 <= maxCols90; c90++) {
      const tiles: CutSheetTile[] = [];
      const leftW = c90 * cutH0;
      pushGrid(0, 0, leftW, sheetHeightMm, cutH0, cutW0, 90, 'primary', tiles);
      pushGrid(leftW, 0, sheetWidthMm - leftW, sheetHeightMm, cutW0, cutH0, 0, 'filler', tiles);
      if (tiles.length > 0) candidates.push(tiles);
    }
  }

  if (candidates.length === 0) {
    return {
      cutSheets: [],
      placements: [],
      cutSheetWidthMm: cutW0,
      cutSheetHeightMm: cutH0,
      hasMixedRotation: false,
      usedW: 0,
      usedH: 0,
    };
  }

  const scoreCandidate = (tiles: CutSheetTile[]) => {
    let maxX = 0;
    let maxY = 0;
    let has0 = false;
    let has90 = false;
    for (const t of tiles) {
      if (t.x + t.w > maxX) maxX = t.x + t.w;
      if (t.y + t.h > maxY) maxY = t.y + t.h;
      if (t.rotation === 0) has0 = true;
      else has90 = true;
    }
    return {
      count: tiles.length,
      mixed: has0 && has90,
      has0Only: has0 && !has90,
      maxX,
      maxY,
      area: maxX * maxY,
    };
  };

  let bestTiles = candidates[0];
  let bestScore = scoreCandidate(bestTiles);

  for (const cand of candidates.slice(1)) {
    const s = scoreCandidate(cand);
    const better =
      s.count > bestScore.count ||
      (s.count === bestScore.count &&
        ((!s.mixed && bestScore.mixed) ||
          (s.mixed === bestScore.mixed &&
            (s.area < bestScore.area - 1 ||
              (Math.abs(s.area - bestScore.area) <= 1 && s.has0Only && !bestScore.has0Only)))));
    if (better) {
      bestTiles = cand;
      bestScore = s;
    }
  }

  // Center the guillotine-cut block neatly on the parent sheet (clamped strictly inside [0, sheet])
  const offsetX = Math.max(0, round1((sheetWidthMm - bestScore.maxX) / 2));
  const offsetY = Math.max(0, round1((sheetHeightMm - bestScore.maxY) / 2));

  const cutSheets: CutSheetPlacement[] = [];
  const placements: Placement[] = [];
  let blankId = 1;

  bestTiles.forEach((tile, idx) => {
    const groupId = idx + 1;
    const gx = round1(tile.x + offsetX);
    const gy = round1(tile.y + offsetY);

    if (tile.rotation === 0) {
      cutSheets.push({
        id: groupId,
        groupSize: cluster.size,
        rotation: 0,
        x: gx,
        y: gy,
        w: cutW0,
        h: cutH0,
        gripperSide: gripOnLength ? 'left' : 'bottom',
        gripperRect: gripOnLength
          ? {
              x: gx,
              y: gy,
              w: grip,
              h: cutH0,
            }
          : {
              x: gx,
              y: round1(gy + cutH0 - grip),
              w: cutW0,
              h: grip,
            },
        printableRect: {
          x: round1(gx + localPrintX),
          y: round1(gy + localPrintY),
          w: cluster.widthMm,
          h: cluster.heightMm,
        },
        zone: tile.zone,
      });

      for (const bp of cluster.placements) {
        placements.push({
          ...bp,
          id: blankId++,
          groupId,
          x: round1(gx + localPrintX + bp.x),
          y: round1(gy + localPrintY + bp.y),
          zone: tile.zone,
        });
      }
    } else {
      // 90° CW rigid rotation of the entire cut press sheet: (lx, ly) -> (cutH0 - ly, lx)
      // - If local gripper was on bottom (width): rotates to LEFT edge
      // - If local gripper was on left (length):  rotates to TOP edge
      cutSheets.push({
        id: groupId,
        groupSize: cluster.size,
        rotation: 90,
        x: gx,
        y: gy,
        w: cutH0,
        h: cutW0,
        gripperSide: gripOnLength ? 'top' : 'left',
        gripperRect: gripOnLength
          ? {
              x: gx,
              y: gy,
              w: cutH0,
              h: grip,
            }
          : {
              x: gx,
              y: gy,
              w: grip,
              h: cutW0,
            },
        printableRect: {
          x: round1(gx + cutH0 - (localPrintY + cluster.heightMm)),
          y: round1(gy + localPrintX),
          w: cluster.heightMm,
          h: cluster.widthMm,
        },
        zone: tile.zone,
      });

      for (const bp of cluster.placements) {
        const nextRot = (((bp.rotation + 90) % 360) as RotationDeg);
        placements.push({
          ...bp,
          id: blankId++,
          groupId,
          x: round1(gx + cutH0 - (localPrintY + bp.y + bp.h)),
          y: round1(gy + localPrintX + bp.x),
          w: bp.h,
          h: bp.w,
          rotation: nextRot,
          zone: tile.zone,
        });
      }
    }
  });

  return {
    cutSheets,
    placements,
    cutSheetWidthMm: cutW0,
    cutSheetHeightMm: cutH0,
    hasMixedRotation: bestScore.mixed,
    usedW: round1(bestScore.maxX),
    usedH: round1(bestScore.maxY),
  };
}

/**
 * Imposes cut press-sheet groups (`2-Up`, `3-Up`, `4-Up`, `6-Up` from «شیت بعد از برش»)
 * onto a parent paperboard sheet, calculating separate trim margins and printing gripper
 * for EVERY cut press sheet group.
 */
export function optimizeGroupedSheetNesting(
  geom: DieLineGeometry,
  sheet: StandardSheet,
  margins: SheetMargins,
  groupMode: GroupImpositionMode = 'auto',
  precomputedClusters?: ClusterPattern[]
): NestingResult {
  const sheetWidthMm = sheet.widthCm * 10;
  const sheetHeightMm = sheet.heightCm * 10;
  const smartGlue = margins.smartOutwardGlueFlap !== false;
  const side = Math.max(0, margins.sideMarginMm);
  const grip = Math.max(0, margins.gripperMm);

  const clusters =
    precomputedClusters ??
    generateClusterPatterns(geom, margins.knifeGapMm, smartGlue);

  const sheetAreaMm2 = sheetWidthMm * sheetHeightMm;

  const evaluateCluster = (cluster: ClusterPattern) => {
    const packed = packCutSheetsOnParentSheet(
      cluster,
      sheetWidthMm,
      sheetHeightMm,
      margins
    );
    const totalBoxes = packed.placements.length;
    const util =
      sheetAreaMm2 > 0
        ? round1(Math.min(100, (totalBoxes * geom.blankAreaMm2 * 100) / sheetAreaMm2))
        : 0;
    const waste = round1(100 - util);

    // Fair baseline: same group size using non-rotated naive stacking with identical per-group margins (0° grid only)
    const gripOnLength = margins.gripperEdge === 'length';
    const naiveCutW = round1(cluster.naiveWidthMm + side + (gripOnLength ? grip : side));
    const naiveCutH = round1(cluster.naiveHeightMm + side + (gripOnLength ? side : grip));
    const naiveCols = naiveCutW > 0 ? Math.floor((sheetWidthMm + 0.05) / naiveCutW) : 0;
    const naiveRows = naiveCutH > 0 ? Math.floor((sheetHeightMm + 0.05) / naiveCutH) : 0;
    const baselineCount = naiveCols * naiveRows * cluster.size;
    const baselineUtil =
      sheetAreaMm2 > 0
        ? Math.min(100, (baselineCount * geom.blankAreaMm2 * 100) / sheetAreaMm2)
        : 0;
    const baselineWastePct = round1(100 - baselineUtil);

    return {
      cluster,
      packed,
      totalBoxes,
      utilizationPct: util,
      wastePct: waste,
      baselineCount,
      baselineWastePct,
    };
  };

  let chosenEval: ReturnType<typeof evaluateCluster> | null = null;

  if (groupMode === 'auto') {
    const allEvals = clusters.map(evaluateCluster);
    chosenEval = allEvals[0] ?? null;
    for (const ev of allEvals.slice(1)) {
      if (!chosenEval) {
        chosenEval = ev;
        continue;
      }
      const betterCount = ev.totalBoxes > chosenEval.totalBoxes;
      const sameCountBetter =
        ev.totalBoxes === chosenEval.totalBoxes &&
        ev.totalBoxes > 0 &&
        ((!ev.packed.hasMixedRotation && chosenEval.packed.hasMixedRotation) ||
          (ev.packed.hasMixedRotation === chosenEval.packed.hasMixedRotation &&
            (ev.packed.cutSheets.length < chosenEval.packed.cutSheets.length ||
              (ev.packed.cutSheets.length === chosenEval.packed.cutSheets.length &&
                ev.packed.usedW * ev.packed.usedH <
                  chosenEval.packed.usedW * chosenEval.packed.usedH - 1))));
      if (betterCount || sameCountBetter) {
        chosenEval = ev;
      }
    }
  } else {
    const targetCluster =
      clusters.find((c) => c.size === groupMode) ?? clusters[0];
    if (targetCluster) {
      chosenEval = evaluateCluster(targetCluster);
    }
  }

  // Fallback for huge boxes in 'auto' mode: if even 2-Up doesn't fit, try 1-Up cut press sheet
  if (groupMode === 'auto' && (!chosenEval || chosenEval.totalBoxes === 0)) {
    const singleCluster = {
      size: 1 as const,
      widthMm: geom.width,
      heightMm: geom.height,
      placements: [
        {
          id: 1,
          x: 0,
          y: 0,
          rotation: 0 as RotationDeg,
          glueSide: 'left' as GlueSide,
          w: geom.width,
          h: geom.height,
          zone: 'primary' as const,
        },
      ],
    };
    const packed1 = packCutSheetsOnParentSheet(
      singleCluster,
      sheetWidthMm,
      sheetHeightMm,
      margins
    );
    if (packed1.placements.length > 0) {
      const count = packed1.placements.length;
      const util =
        sheetAreaMm2 > 0
          ? round1(Math.min(100, (count * geom.blankAreaMm2 * 100) / sheetAreaMm2))
          : 0;
      const waste = round1(100 - util);
      const gripOnLength = margins.gripperEdge === 'length';
      const naiveCutW = round1(geom.width + side + (gripOnLength ? grip : side));
      const naiveCutH = round1(geom.height + side + (gripOnLength ? side : grip));
      const baselineCount =
        Math.floor((sheetWidthMm + 0.05) / naiveCutW) *
        Math.floor((sheetHeightMm + 0.05) / naiveCutH);
      const baselineWastePct = round1(
        100 -
          (sheetAreaMm2 > 0
            ? Math.min(100, (baselineCount * geom.blankAreaMm2 * 100) / sheetAreaMm2)
            : 0)
      );

      return {
        sheet,
        sheetWidthMm,
        sheetHeightMm,
        margins,
        strategyUsed: 'grid-standard',
        strategyLabel: `${packed1.cutSheets.length} شیت برش × تکی (1-Up)`,
        strategyDetail: `${packed1.cutSheets.length} شیت برش ${packed1.cutSheetWidthMm}×${packed1.cutSheetHeightMm}mm با لب‌گیر و حاشیه مجزا روی شیت اصلی`,
        placements: packed1.placements,
        count,
        baselineCount,
        extraUnitsGained: count - baselineCount,
        utilizationPct: util,
        wastePct: waste,
        baselineWastePct,
        wasteSavedPct: round1(baselineWastePct - waste),
        usedBoundsWidthMm: packed1.usedW,
        usedBoundsHeightMm: packed1.usedH,
        hasInterlocking: false,
        hasMixedRotation: packed1.hasMixedRotation,
        cutSheets: packed1.cutSheets,
        groupSizeUsed: 1,
        cutSheetCount: packed1.cutSheets.length,
        cutSheetWidthMm: packed1.cutSheetWidthMm,
        cutSheetHeightMm: packed1.cutSheetHeightMm,
      };
    }
  }

  const active = chosenEval!;
  const groupLabel = getGroupLabelFa(active.cluster.size);
  const cutCount = active.packed.cutSheets.length;
  const rot0Count = active.packed.cutSheets.filter((cs) => cs.rotation === 0).length;
  const rot90Count = active.packed.cutSheets.filter((cs) => cs.rotation === 90).length;
  const rotSummary =
    rot0Count > 0 && rot90Count > 0
      ? ` (${rot0Count} افقی + ${rot90Count} چرخش ۹۰°)`
      : rot90Count > 0
      ? ' (چرخش ۹۰°)'
      : '';
  const glueNote = smartGlue ? ' · لب‌چسب بیرون قالب' : '';

  const strategyLabel =
    cutCount > 0
      ? `${cutCount} شیت × ${groupLabel}`
      : `گروه ${groupLabel} (ناسازگار با این سایز)`;

  const strategyDetail =
    cutCount > 0
      ? `${cutCount} شیت برش ${groupLabel}${rotSummary} — ابعاد هر شیت بعد از برش ${active.packed.cutSheetWidthMm}×${active.packed.cutSheetHeightMm}mm با حاشیه و لب‌گیر مجزا${glueNote}`
      : `ابعاد شیت بعد از برش گروه ${groupLabel} (${active.packed.cutSheetWidthMm}×${active.packed.cutSheetHeightMm}mm) بزرگ‌تر از شیت اصلی است`;

  return {
    sheet,
    sheetWidthMm,
    sheetHeightMm,
    margins,
    strategyUsed: active.packed.hasMixedRotation ? 'hybrid-mixed' : 'interlock-180',
    strategyLabel,
    strategyDetail,
    placements: active.packed.placements,
    count: active.totalBoxes,
    baselineCount: active.baselineCount,
    extraUnitsGained: active.totalBoxes - active.baselineCount,
    utilizationPct: active.utilizationPct,
    wastePct: active.wastePct,
    baselineWastePct: active.baselineWastePct,
    wasteSavedPct: round1(active.baselineWastePct - active.wastePct),
    usedBoundsWidthMm: active.packed.usedW,
    usedBoundsHeightMm: active.packed.usedH,
    hasInterlocking: active.cluster.interlockDepthMm > 0,
    hasMixedRotation: active.packed.hasMixedRotation,
    cutSheets: active.packed.cutSheets,
    groupSizeUsed: active.cluster.size,
    cutSheetCount: cutCount,
    cutSheetWidthMm: active.packed.cutSheetWidthMm,
    cutSheetHeightMm: active.packed.cutSheetHeightMm,
  };
}

/**
 * Evaluates and ranks ALL standard paperboard sheets (23 sizes) using per-group
 * cut press-sheet imposition (each group carrying its own margins & gripper).
 */
export function compareAllStandardSheetsGrouped(
  geom: DieLineGeometry,
  sheets: StandardSheet[],
  margins: SheetMargins,
  groupMode: GroupImpositionMode = 'auto',
  precomputedClusters?: ClusterPattern[]
): SheetComparisonRow[] {
  const clusters =
    precomputedClusters ??
    generateClusterPatterns(
      geom,
      margins.knifeGapMm,
      margins.smartOutwardGlueFlap !== false
    );

  const results = sheets.map((sheet) => ({
    sheet,
    result: optimizeGroupedSheetNesting(geom, sheet, margins, groupMode, clusters),
  }));

  results.sort((a, b) => {
    if (a.result.count === 0 && b.result.count > 0) return 1;
    if (b.result.count === 0 && a.result.count > 0) return -1;
    if (Math.abs(a.result.wastePct - b.result.wastePct) > 0.05) {
      return a.result.wastePct - b.result.wastePct;
    }
    return b.result.count - a.result.count;
  });

  const bestWaste = results[0]?.result.count > 0 ? results[0].result.wastePct : Infinity;

  return results.map((item, idx) => ({
    sheet: item.sheet,
    result: item.result,
    isRecommended:
      item.result.count > 0 && (idx === 0 || item.result.wastePct <= bestWaste + 0.5),
  }));
}
