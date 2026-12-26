import {
  BoxParams,
  DieLineGeometry,
  DimensionAnnotation,
  GlueSide,
  GlueZone,
  PanelLabel,
  Point,
  Segment,
} from './types';

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function addPolylineSegments(
  segments: Segment[],
  pts: Point[],
  kind: 'cut' | 'crease'
) {
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    if (Math.hypot(b.x - a.x, b.y - a.y) > 0.01) {
      segments.push({
        x1: round2(a.x),
        y1: round2(a.y),
        x2: round2(b.x),
        y2: round2(b.y),
        kind,
      });
    }
  }
}

function seg(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  kind: 'cut' | 'crease'
): Segment {
  return {
    x1: round2(x1),
    y1: round2(y1),
    x2: round2(x2),
    y2: round2(y2),
    kind,
  };
}

/** Generate points along a quarter-circle arc */
function arcPoints(
  cx: number,
  cy: number,
  r: number,
  startAngle: number,
  endAngle: number,
  steps = 6
): Point[] {
  const pts: Point[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const a = startAngle + (endAngle - startAngle) * t;
    pts.push({
      x: round2(cx + r * Math.cos(a)),
      y: round2(cy + r * Math.sin(a)),
    });
  }
  return pts;
}

/** Shoelace polygon area in mm² */
export function computePolygonArea(poly: Point[]): number {
  if (poly.length < 3) return 0;
  let area = 0;
  for (let i = 0; i < poly.length; i++) {
    const j = (i + 1) % poly.length;
    area += poly[i].x * poly[j].y - poly[j].x * poly[i].y;
  }
  return Math.abs(area) / 2;
}

/** Sanitize box params within practical packaging manufacturing bounds */
export function sanitizeBoxParams(raw: BoxParams): BoxParams {
  const length = Math.max(20, Math.min(400, Number.isFinite(raw.length) ? raw.length : 65));
  const width = Math.max(15, Math.min(350, Number.isFinite(raw.width) ? raw.width : 42));
  const height = Math.max(25, Math.min(500, Number.isFinite(raw.height) ? raw.height : 115));
  const glueFlap = Math.max(8, Math.min(35, Number.isFinite(raw.glueFlap) ? raw.glueFlap : 14));
  const tuckFlap = Math.max(10, Math.min(35, Number.isFinite(raw.tuckFlap) ? raw.tuckFlap : 16));
  const thickness = Math.max(0.2, Math.min(1.5, Number.isFinite(raw.thickness) ? raw.thickness : 0.4));
  return {
    boxType: raw.boxType,
    length,
    width,
    height,
    glueFlap,
    tuckFlap,
    thickness,
  };
}

/**
 * Generates exact ECMA-standard CAD die-line geometry (cut lines, crease lines,
 * glue zones, dimensions, and true outer contour polygon) for:
 *  - pharma-rte: Pharmaceutical Reverse Tuck End (دو درب دارویی)
 *  - snap-lock: 1-2-3 Snap-Lock Bottom (ته قفلی)
 *  - auto-lock: Crash-Lock / Auto-Lock Bottom (لاک باتم)
 */
export function generateDieLine(
  rawParams: BoxParams,
  tuckPanel: 'back' | 'front' = 'back',
  glueSide: GlueSide = 'left'
): DieLineGeometry {
  const params = sanitizeBoxParams(rawParams);
  const { boxType, length: L, width: W, height: H, glueFlap: G, tuckFlap: T } = params;

  // Horizontal panel coordinates:
  //  - glueSide='left':  [G][P1(L)][P2(W)][P3(L)][P4(W)]
  //  - glueSide='right': [P1(L)][P2(W)][P3(L)][P4(W)][G]
  const bodyOffset = glueSide === 'left' ? G : 0;
  const x0 = 0;
  const x1 = bodyOffset;
  const x2 = bodyOffset + L;
  const x3 = bodyOffset + L + W;
  const x4 = bodyOffset + 2 * L + W;
  const x5 = bodyOffset + 2 * L + 2 * W;
  const totalWidth = G + 2 * L + 2 * W;

  // Top & bottom reaches
  const topReach = W + T;
  // Cap dust flap height so opposing dust flaps clear cleanly in head-to-head flush nesting
  const dustH = round2(
    boxType === 'auto-lock'
      ? Math.max(10, Math.min(W * 0.68, L * 0.46, topReach * 0.49))
      : Math.max(10, Math.min(W * 0.56, L * 0.46, (topReach - 6) * 0.46))
  );
  const glueChamfer = round2(
    boxType === 'auto-lock'
      ? Math.min(G * 0.72, H * 0.12, 12)
      : Math.min(G * 0.45, H * 0.12, 8)
  );
  const tuckRadius = round2(Math.min(T * 0.72, L * 0.22, 14));
  const tuckInset = round2(Math.min(1.5, L * 0.03));
  const dustShoulder = round2(Math.min(W * 0.12, 5));
  const dustSlope = round2(Math.min(W * 0.22, 15));
  const slitDepth = round2(Math.min(L * 0.09, 5));

  let bottomReach: number;
  if (boxType === 'pharma-rte') {
    bottomReach = W + T;
  } else if (boxType === 'snap-lock') {
    bottomReach = round2(W * 0.72);
  } else {
    // ECMA A60.20 auto-lock: matches 30.6 mm crash-lock reach at W=40 (0.5*W + 10.6, capped at 0.77*W)
    bottomReach = round2(Math.min(W * 0.77, W * 0.5 + 10.6));
  }

  const bodyTop = topReach;
  const bodyBottom = topReach + H;
  const totalHeight = round2(topReach + H + bottomReach);

  const segments: Segment[] = [];
  const glueZones: GlueZone[] = [];
  const outline: Point[] = [];

  const pushTopTuckOnRange = (xa: number, xb: number) => {
    outline.push({ x: xa, y: round2(bodyTop - W) });
    outline.push({ x: round2(xa + tuckInset), y: round2(bodyTop - W) });
    outline.push({
      x: round2(xa + tuckInset),
      y: round2(bodyTop - W - T + tuckRadius),
    });
    outline.push(
      ...arcPoints(
        xa + tuckInset + tuckRadius,
        bodyTop - W - T + tuckRadius,
        tuckRadius,
        Math.PI,
        1.5 * Math.PI,
        5
      )
    );
    outline.push(
      ...arcPoints(
        xb - tuckInset - tuckRadius,
        bodyTop - W - T + tuckRadius,
        tuckRadius,
        1.5 * Math.PI,
        2 * Math.PI,
        5
      )
    );
    outline.push({ x: round2(xb - tuckInset), y: round2(bodyTop - W) });
    outline.push({ x: xb, y: round2(bodyTop - W) });
    outline.push({ x: xb, y: bodyTop });
  };

  const pushTopEmptyOnRange = (xa: number, xb: number) => {
    const notchR = round2(Math.min(L * 0.1, 6));
    const mid = (xa + xb) / 2;
    if (L >= 36 && boxType === 'pharma-rte') {
      outline.push({ x: round2(mid - notchR), y: bodyTop });
      const notchArc = arcPoints(mid, bodyTop, notchR * 0.75, Math.PI, 0, 6);
      for (const p of notchArc) {
        outline.push({ x: p.x, y: round2(bodyTop + (bodyTop - p.y) * 0.65) });
      }
      outline.push({ x: round2(mid + notchR), y: bodyTop });
    }
    outline.push({ x: xb, y: bodyTop });
  };

  // =========================================================
  // 1. OUTER CONTOUR POLYGON (Clockwise from top-left of glue flap)
  // =========================================================

  // --- Left edge / Left glue flap bevel ---
  if (glueSide === 'left') {
    outline.push({ x: x0, y: bodyTop + glueChamfer });
    outline.push({ x: x1, y: bodyTop });
  } else {
    outline.push({ x: x1, y: bodyTop });
  }

  // --- Panel 1 (Front) Top Edge ---
  if (tuckPanel === 'front') {
    pushTopTuckOnRange(x1, x2);
  } else {
    pushTopEmptyOnRange(x1, x2);
  }

  const pushSymmetricalDustFlap = (xa: number, xb: number) => {
    const shInset = round2(Math.min(W * 0.04, 1.5));
    const shY = round2(Math.min(dustH * 0.2, T * 0.4, 4.5));
    const taperX = round2(Math.min(W * 0.22, (xb - xa) * 0.26));
    outline.push({ x: round2(xa + shInset), y: round2(bodyTop - shY) });
    outline.push({ x: round2(xa + taperX), y: round2(bodyTop - dustH) });
    outline.push({ x: round2(xb - taperX), y: round2(bodyTop - dustH) });
    outline.push({ x: round2(xb - shInset), y: round2(bodyTop - shY) });
    outline.push({ x: xb, y: bodyTop });
  };

  // --- Panel 2 (Side 1) Top Dust Flap ---
  if (boxType === 'auto-lock') {
    pushSymmetricalDustFlap(x2, x3);
  } else if (tuckPanel === 'front') {
    // Tuck is on Panel 1 (left); Panel 3 (right) is open for mating blank's tuck
    outline.push({ x: round2(x2 + 1.5), y: round2(bodyTop - dustH * 0.28) });
    outline.push({ x: round2(x2 + dustShoulder), y: round2(bodyTop - dustH) });
    outline.push({ x: round2(x3 - dustSlope), y: round2(bodyTop - dustH) });
    outline.push({ x: round2(x3 - 2), y: round2(bodyTop - Math.min(4, dustH * 0.2)) });
    outline.push({ x: x3, y: bodyTop });
  } else {
    // Panel 1 (left) is open for mating blank's tuck; tuck is on Panel 3 (right)
    outline.push({ x: round2(x2 + 2), y: round2(bodyTop - Math.min(4, dustH * 0.2)) });
    outline.push({ x: round2(x2 + dustSlope), y: round2(bodyTop - dustH) });
    outline.push({ x: round2(x3 - dustShoulder), y: round2(bodyTop - dustH) });
    outline.push({ x: round2(x3 - 1.5), y: round2(bodyTop - dustH * 0.28) });
    outline.push({ x: x3, y: bodyTop });
  }

  // --- Panel 3 (Back) Top Edge ---
  if (tuckPanel === 'back') {
    pushTopTuckOnRange(x3, x4);
  } else {
    pushTopEmptyOnRange(x3, x4);
  }

  // --- Panel 4 (Side 2) Top Dust Flap ---
  if (boxType === 'auto-lock') {
    pushSymmetricalDustFlap(x4, x5);
  } else if (tuckPanel === 'front') {
    // Panel 3 (left) is open for mating blank's tuck; right edge wraps to Panel 1 tuck
    outline.push({ x: round2(x4 + 2), y: round2(bodyTop - Math.min(4, dustH * 0.2)) });
    outline.push({ x: round2(x4 + dustSlope), y: round2(bodyTop - dustH) });
    outline.push({ x: round2(x5 - dustShoulder), y: round2(bodyTop - dustH) });
    outline.push({ x: round2(x5 - 1.5), y: round2(bodyTop - dustH * 0.28) });
    outline.push({ x: x5, y: bodyTop });
  } else {
    // Panel 3 (left) has tuck; right edge wraps to empty Panel 1
    outline.push({ x: round2(x4 + 1.5), y: round2(bodyTop - dustH * 0.28) });
    outline.push({ x: round2(x4 + dustShoulder), y: round2(bodyTop - dustH) });
    outline.push({ x: round2(x5 - dustSlope), y: round2(bodyTop - dustH) });
    outline.push({ x: round2(x5 - 2), y: round2(bodyTop - Math.min(4, dustH * 0.2)) });
    outline.push({ x: x5, y: bodyTop });
  }

  // --- Right Outer Vertical Edge (Side 2 or Right Glue Flap) ---
  if (glueSide === 'right') {
    outline.push({ x: totalWidth, y: round2(bodyTop + glueChamfer) });
    outline.push({ x: totalWidth, y: round2(bodyBottom - glueChamfer) });
    outline.push({ x: x5, y: bodyBottom });
  } else {
    outline.push({ x: x5, y: bodyBottom });
  }

  // =========================================================
  // 2. BOTTOM FLAPS BY BOX TYPE (Going Right-to-Left along bottom)
  // =========================================================
  if (boxType === 'pharma-rte') {
    const notchR = round2(Math.min(L * 0.1, 6));
    // Panel 4 (Side 2) Bottom Dust Flap
    outline.push({ x: round2(x5 - 1), y: round2(bodyBottom + dustH * 0.75) });
    outline.push({ x: round2(x5 - dustSlope), y: round2(bodyBottom + dustH) });
    outline.push({ x: round2(x4 + dustShoulder + 1), y: round2(bodyBottom + dustH) });
    outline.push({ x: round2(x4 + 1.5), y: round2(bodyBottom + dustH * 0.35) });
    outline.push({ x: x4, y: bodyBottom });

    // Panel 3 (Back) Bottom Edge: Straight cut with subtle thumb notch (Reverse Tuck!)
    const backMid = (x3 + x4) / 2;
    if (L >= 36) {
      outline.push({ x: round2(backMid + notchR), y: bodyBottom });
      const notchArcB = arcPoints(backMid, bodyBottom, notchR * 0.75, 0, Math.PI, 6);
      for (const p of notchArcB) {
        outline.push({ x: p.x, y: round2(bodyBottom - (p.y - bodyBottom) * 0.65) });
      }
      outline.push({ x: round2(backMid - notchR), y: bodyBottom });
    }
    outline.push({ x: x3, y: bodyBottom });

    // Panel 2 (Side 1) Bottom Dust Flap (clearance faces Panel 1 bottom tuck)
    outline.push({ x: round2(x3 - 1), y: round2(bodyBottom + dustH * 0.75) });
    outline.push({ x: round2(x3 - dustSlope), y: round2(bodyBottom + dustH) });
    outline.push({ x: round2(x2 + dustShoulder + 1), y: round2(bodyBottom + dustH) });
    outline.push({ x: round2(x2 + 1.5), y: round2(bodyBottom + dustH * 0.35) });
    outline.push({ x: x2, y: bodyBottom });

    // Panel 1 (Front) Bottom Tuck Flap (Cover + Rounded Tuck Tongue)
    outline.push({ x: x2, y: round2(bodyBottom + W) });
    outline.push({ x: round2(x2 - tuckInset), y: round2(bodyBottom + W) });
    outline.push({ x: round2(x2 - tuckInset), y: round2(bodyBottom + W + T - tuckRadius) });
    outline.push(
      ...arcPoints(
        x2 - tuckInset - tuckRadius,
        bodyBottom + W + T - tuckRadius,
        tuckRadius,
        0,
        0.5 * Math.PI,
        5
      )
    );
    outline.push(
      ...arcPoints(
        x1 + tuckInset + tuckRadius,
        bodyBottom + W + T - tuckRadius,
        tuckRadius,
        0.5 * Math.PI,
        Math.PI,
        5
      )
    );
    outline.push({ x: round2(x1 + tuckInset), y: round2(bodyBottom + W) });
    outline.push({ x: x1, y: round2(bodyBottom + W) });
    outline.push({ x: x1, y: bodyBottom });
  } else if (boxType === 'snap-lock') {
    // ECMA A21.20 — Industrial 1-2-3 Snap-Lock Bottom (ته قفلی استاندارد)
    const hSide = round2(W * 0.56);
    const hFemale = round2(W * 0.68);
    const hMale = bottomReach; // 0.72 * W

    // Panel 4 (Side 2) Hook Lock Wing B (Right-to-Left): vertical outer edge, flat bottom, crisp hook notch sloping back to x4
    outline.push({ x: x5, y: round2(bodyBottom + hSide) });
    outline.push({ x: round2(x4 + W * 0.44), y: round2(bodyBottom + hSide) });
    outline.push({ x: round2(x4 + W * 0.52), y: round2(bodyBottom + hSide * 0.62) });
    outline.push({ x: x4, y: bodyBottom });

    // Panel 3 (Back) Female Rectangular U-Slot Flap (Right-to-Left)
    const slotW = round2(L * 0.42);
    const slotDepth = round2(Math.min(W * 0.26, hFemale * 0.36));
    const backCenter = (x3 + x4) / 2;
    outline.push({ x: x4, y: round2(bodyBottom + hFemale) });
    outline.push({ x: round2(backCenter + slotW / 2), y: round2(bodyBottom + hFemale) });
    outline.push({ x: round2(backCenter + slotW / 2), y: round2(bodyBottom + hFemale - slotDepth) });
    outline.push({ x: round2(backCenter - slotW / 2), y: round2(bodyBottom + hFemale - slotDepth) });
    outline.push({ x: round2(backCenter - slotW / 2), y: round2(bodyBottom + hFemale) });
    outline.push({ x: x3, y: round2(bodyBottom + hFemale) });
    outline.push({ x: x3, y: bodyBottom });

    // Panel 2 (Side 1) Hook Lock Wing A (Right-to-Left): mirror of Wing B
    outline.push({ x: round2(x2 + W * 0.52), y: round2(bodyBottom + hSide * 0.62) });
    outline.push({ x: round2(x2 + W * 0.44), y: round2(bodyBottom + hSide) });
    outline.push({ x: x2, y: round2(bodyBottom + hSide) });
    outline.push({ x: x2, y: bodyBottom });

    // Panel 1 (Front) Male Tapered Locking Tab with Straight Rectangular Tongue (Right-to-Left)
    const tongueW = round2(L * 0.4);
    const frontCenter = (x1 + x2) / 2;
    const taperY = round2(bodyBottom + W * 0.52);
    outline.push({ x: round2(frontCenter + tongueW / 2), y: taperY });
    outline.push({ x: round2(frontCenter + tongueW / 2), y: round2(bodyBottom + hMale) });
    outline.push({ x: round2(frontCenter - tongueW / 2), y: round2(bodyBottom + hMale) });
    outline.push({ x: round2(frontCenter - tongueW / 2), y: taperY });
    outline.push({ x: x1, y: bodyBottom });
  } else {
    // ECMA A60.20 — Industrial Auto-Lock / Crash-Lock Bottom (لاک باتم استاندارد با پله قفل‌شونده و تای ۴۵ درجه)
    const hBase = bottomReach;
    const stepDepth = round2(Math.min(hBase * 0.36, W * 0.275, 16));
    const hRecess = round2(hBase - stepDepth);
    const hSide = round2(Math.min(W * 0.62, hBase * 0.85));
    const sideTipHalf = round2(Math.max(1.5, W * 0.08));

    const notchInset = round2(Math.min(W * 0.04, L * 0.03, 1.5));
    const notchVDepth = round2(Math.min(hRecess * 0.28, L * 0.05, 5.5));
    const earTipW = round2(Math.min(W * 0.16, L * 0.1, 8));
    const earRampX = round2(Math.min(stepDepth * 0.9, L * 0.12));
    const earTotalX = round2(notchInset + earTipW + earRampX);
    const bevelX = round2(Math.min(hBase * 0.48, L * 0.22));

    const pushAutoLockSideFlap = (xa: number, xb: number) => {
      const mid = (xa + xb) / 2;
      outline.push({ x: round2(mid + sideTipHalf), y: round2(bodyBottom + hSide) });
      outline.push({ x: round2(mid - sideTipHalf), y: round2(bodyBottom + hSide) });
      outline.push({ x: xa, y: bodyBottom });
    };

    const pushAutoLockMajorFlap = (xa: number, xb: number, glueLabel: string) => {
      const xBevel = round2(xa + bevelX);
      const xEarStart = round2(xb - earTotalX);
      const rawPlateauEnd = xa + L * 0.45;
      const xPlateauEnd = round2(
        Math.max(xBevel + L * 0.12, Math.min(rawPlateauEnd, xEarStart - L * 0.12))
      );
      const stepRampX = round2(Math.min(stepDepth * 0.72, (xEarStart - xPlateauEnd) * 0.45));
      const xStepEnd = round2(xPlateauEnd + stepRampX);
      const xVApex = round2(xb - notchInset - notchVDepth * 0.75);
      const yVApex = round2(bodyBottom + notchVDepth);
      const yShoulder = round2(bodyBottom + Math.min(hRecess * 0.46, notchVDepth * 1.45));
      const xEarRight = round2(xb - notchInset);
      const xEarTipLeft = round2(xEarRight - earTipW);

      // Right-to-left contour from (xb, bodyBottom) to (xa, bodyBottom)
      outline.push({ x: xVApex, y: yVApex });
      outline.push({ x: xEarRight, y: yShoulder });
      outline.push({ x: xEarRight, y: round2(bodyBottom + hBase) });
      outline.push({ x: xEarTipLeft, y: round2(bodyBottom + hBase) });
      outline.push({ x: xEarStart, y: round2(bodyBottom + hRecess) });
      outline.push({ x: xStepEnd, y: round2(bodyBottom + hRecess) });
      outline.push({ x: xPlateauEnd, y: round2(bodyBottom + hBase) });
      outline.push({ x: xBevel, y: round2(bodyBottom + hBase) });
      outline.push({ x: xa, y: bodyBottom });

      // Signature 45-degree diagonal crash-lock fold crease on the locking glue ear
      segments.push(seg(xVApex, yVApex, xEarStart, bodyBottom + hRecess, 'crease'));

      // Pre-glued triangular crash-lock zone strictly inside the locking ear
      glueZones.push({
        label: glueLabel,
        points: [
          { x: round2(xVApex + 0.6), y: round2(yVApex + 1.8) },
          { x: round2(xEarRight - 1), y: round2(yShoulder + 1.2) },
          { x: round2(xEarRight - 1), y: round2(bodyBottom + hBase - 1.2) },
          { x: round2(xEarTipLeft + 0.6), y: round2(bodyBottom + hBase - 1.2) },
          { x: round2(xEarStart + 1.2), y: round2(bodyBottom + hRecess - 0.6) },
        ],
      });
    };

    // Panel 4 (Side 2) Truncated 45° Triangular Flap
    pushAutoLockSideFlap(x4, x5);
    // Panel 3 (Back) Secondary Stepped Crash-Lock Flap
    pushAutoLockMajorFlap(x3, x4, 'چسب لاک باتم ۲');
    // Panel 2 (Side 1) Truncated 45° Triangular Flap
    pushAutoLockSideFlap(x2, x3);
    // Panel 1 (Front) Primary Stepped Crash-Lock Flap
    pushAutoLockMajorFlap(x1, x2, 'چسب لاک باتم ۱');
  }

  // --- Close Glue Flap Bottom Bevel & Left Edge ---
  if (glueSide === 'left') {
    outline.push({ x: x0, y: round2(bodyBottom - glueChamfer) });
  }

  // Add all outer contour cut segments (closed loop)
  addPolylineSegments(segments, [...outline, outline[0]], 'cut');

  // =========================================================
  // 3. INTERNAL CREASE / FOLD LINES & FRICTION LOCK SLITS
  // =========================================================

  // Vertical body panel creases
  if (glueSide === 'left') {
    segments.push(seg(x1, bodyTop, x1, bodyBottom, 'crease'));
  }
  segments.push(seg(x2, bodyTop, x2, bodyBottom, 'crease'));
  segments.push(seg(x3, bodyTop, x3, bodyBottom, 'crease'));
  segments.push(seg(x4, bodyTop, x4, bodyBottom, 'crease'));
  if (glueSide === 'right') {
    segments.push(seg(x5, bodyTop, x5, bodyBottom, 'crease'));
  }

  // Top horizontal creases (Side 1 dust, Tuck panel, Side 2 dust)
  segments.push(seg(x2, bodyTop, x3, bodyTop, 'crease'));
  segments.push(seg(x4, bodyTop, x5, bodyTop, 'crease'));
  if (tuckPanel === 'front') {
    segments.push(seg(x1, bodyTop, x2, bodyTop, 'crease'));
    segments.push(
      seg(x1 + tuckInset + slitDepth, bodyTop - W, x2 - tuckInset - slitDepth, bodyTop - W, 'crease')
    );
    segments.push(seg(x1 + tuckInset, bodyTop - W, x1 + tuckInset + slitDepth, bodyTop - W, 'cut'));
    segments.push(seg(x2 - tuckInset - slitDepth, bodyTop - W, x2 - tuckInset, bodyTop - W, 'cut'));
  } else {
    segments.push(seg(x3, bodyTop, x4, bodyTop, 'crease'));
    segments.push(
      seg(x3 + tuckInset + slitDepth, bodyTop - W, x4 - tuckInset - slitDepth, bodyTop - W, 'crease')
    );
    segments.push(seg(x3 + tuckInset, bodyTop - W, x3 + tuckInset + slitDepth, bodyTop - W, 'cut'));
    segments.push(seg(x4 - tuckInset - slitDepth, bodyTop - W, x4 - tuckInset, bodyTop - W, 'cut'));
  }

  // Bottom horizontal creases
  if (boxType === 'pharma-rte') {
    // Front tuck, Side 1 dust, Side 2 dust (Back is cut edge)
    segments.push(seg(x1, bodyBottom, x2, bodyBottom, 'crease'));
    segments.push(seg(x2, bodyBottom, x3, bodyBottom, 'crease'));
    segments.push(seg(x4, bodyBottom, x5, bodyBottom, 'crease'));

    // Bottom tuck tongue fold crease + friction lock slits
    segments.push(
      seg(
        x1 + tuckInset + slitDepth,
        bodyBottom + W,
        x2 - tuckInset - slitDepth,
        bodyBottom + W,
        'crease'
      )
    );
    segments.push(
      seg(x1 + tuckInset, bodyBottom + W, x1 + tuckInset + slitDepth, bodyBottom + W, 'cut')
    );
    segments.push(
      seg(x2 - tuckInset - slitDepth, bodyBottom + W, x2 - tuckInset, bodyBottom + W, 'cut')
    );
  } else {
    // Both snap-lock and auto-lock have bottom flaps on all 4 body panels
    segments.push(seg(x1, bodyBottom, x2, bodyBottom, 'crease'));
    segments.push(seg(x2, bodyBottom, x3, bodyBottom, 'crease'));
    segments.push(seg(x3, bodyBottom, x4, bodyBottom, 'crease'));
    segments.push(seg(x4, bodyBottom, x5, bodyBottom, 'crease'));
  }

  // Side glue flap zone
  glueZones.unshift({
    label: 'لب چسب',
    points:
      glueSide === 'left'
        ? [
            { x: round2(x0 + 1), y: round2(bodyTop + glueChamfer + 1) },
            { x: round2(x1 - 1), y: round2(bodyTop + 2) },
            { x: round2(x1 - 1), y: round2(bodyBottom - 2) },
            { x: round2(x0 + 1), y: round2(bodyBottom - glueChamfer - 1) },
          ]
        : [
            { x: round2(x5 + 1), y: round2(bodyTop + 2) },
            { x: round2(totalWidth - 1), y: round2(bodyTop + glueChamfer + 1) },
            { x: round2(totalWidth - 1), y: round2(bodyBottom - glueChamfer - 1) },
            { x: round2(x5 + 1), y: round2(bodyBottom - 2) },
          ],
  });

  // =========================================================
  // 4. ENGINEERING DIMENSIONS & PANEL LABELS
  // =========================================================
  const dimensions: DimensionAnnotation[] = [
    {
      x1: x0,
      y1: totalHeight,
      x2: totalWidth,
      y2: totalHeight,
      offset: 22,
      label: `عرض کل گسترده: ${round2(totalWidth)} mm`,
      orientation: 'horizontal',
    },
    {
      x1: totalWidth,
      y1: 0,
      x2: totalWidth,
      y2: totalHeight,
      offset: 22,
      label: `ارتفاع کل: ${round2(totalHeight)} mm`,
      orientation: 'vertical',
    },
    {
      x1: x1,
      y1: 0,
      x2: x2,
      y2: 0,
      offset: -14,
      label: `L = ${L}`,
      orientation: 'horizontal',
    },
    {
      x1: x2,
      y1: 0,
      x2: x3,
      y2: 0,
      offset: -14,
      label: `W = ${W}`,
      orientation: 'horizontal',
    },
    {
      x1: x0,
      y1: bodyTop,
      x2: x0,
      y2: bodyBottom,
      offset: -18,
      label: `H = ${H}`,
      orientation: 'vertical',
    },
  ];

  const panelLabels: PanelLabel[] = [
    {
      x: (x1 + x2) / 2,
      y: (bodyTop + bodyBottom) / 2,
      title: 'رو (Front)',
      sizeText: `${L} × ${H}`,
    },
    {
      x: (x2 + x3) / 2,
      y: (bodyTop + bodyBottom) / 2,
      title: 'بغل ۱',
      sizeText: `${W} × ${H}`,
    },
    {
      x: (x3 + x4) / 2,
      y: (bodyTop + bodyBottom) / 2,
      title: 'پشت (Back)',
      sizeText: `${L} × ${H}`,
    },
    {
      x: (x4 + x5) / 2,
      y: (bodyTop + bodyBottom) / 2,
      title: 'بغل ۲',
      sizeText: `${W} × ${H}`,
    },
  ];

  // Calculate rule lengths & exact blank area
  let cutLengthMm = 0;
  let creaseLengthMm = 0;
  for (const s of segments) {
    const len = Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
    if (s.kind === 'cut') cutLengthMm += len;
    else creaseLengthMm += len;
  }

  const blankAreaMm2 = round2(computePolygonArea(outline));
  const boundingAreaMm2 = round2(totalWidth * totalHeight);

  return {
    params,
    glueSide,
    width: round2(totalWidth),
    height: round2(totalHeight),
    bodyTop: round2(bodyTop),
    bodyBottom: round2(bodyBottom),
    outline,
    segments,
    glueZones,
    dimensions,
    panelLabels,
    blankAreaMm2,
    boundingAreaMm2,
    cutLengthMm: round2(cutLengthMm),
    creaseLengthMm: round2(creaseLengthMm),
  };
}
