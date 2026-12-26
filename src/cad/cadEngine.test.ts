import test from 'node:test';
import assert from 'node:assert/strict';
import { STANDARD_SHEETS, BOX_TYPE_META } from './standardSheets';
import { generateDieLine, computePolygonArea } from './dielineGenerator';
import {
  optimizeSheetNesting,
  optimizeGroupedSheetNesting,
  generateClusterPatterns,
  compareAllStandardSheets,
  compareAllStandardSheetsGrouped,
  rotatePoint,
} from './nestingEngine';
import {
  buildCutSheetExportData,
  generateSingleDieLineSVG,
  generateSheetLayoutSVG,
  generateCutSheetSVG,
  generateCutSheetDXF,
  generateDXF,
} from './exporter';
import {
  generateCutSheetPDF,
  generateSheetLayoutPDF,
  generateSingleDieLinePDF,
} from './pdfExporter';
import {
  injectInitialStateIntoOfflineHtml,
  OfflineCadState,
  serializeStateForScript,
} from './offlineHtml';
import { BoxParams, GroupImpositionMode, Point, Placement, SheetMargins } from './types';

function pointInPolygon(pt: Point, poly: Point[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const intersect =
      yi > pt.y !== yj > pt.y &&
      pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function getWorldPoly(
  outlines: Record<string, Point[]>,
  w0: number,
  h0: number,
  p: Placement
): Point[] {
  const key = `${p.variant ?? 'standard'}:${p.glueSide ?? 'left'}`;
  const outline = outlines[key] ?? outlines['standard:left'];
  return outline.map((pt) => {
    const r = rotatePoint(pt, w0, h0, p.rotation, Boolean(p.flipY));
    return { x: p.x + r.x, y: p.y + r.y };
  });
}

function assertZeroPolygonOverlaps(
  geom: ReturnType<typeof generateDieLine>,
  placements: Placement[]
) {
  const outlines: Record<string, Point[]> = {
    'standard:left': generateDieLine(geom.params, 'back', 'left').outline,
    'standard:right': generateDieLine(geom.params, 'back', 'right').outline,
    'front-tuck:left': generateDieLine(geom.params, 'front', 'left').outline,
    'front-tuck:right': generateDieLine(geom.params, 'front', 'right').outline,
  };
  const worldPolys = placements.map((p) =>
    getWorldPoly(outlines, geom.width, geom.height, p)
  );

  for (let i = 0; i < placements.length; i++) {
    const a = placements[i];
    const polyA = worldPolys[i];
    for (let j = i + 1; j < placements.length; j++) {
      const b = placements[j];
      // Quick AABB check
      if (a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y) {
        continue;
      }
      const polyB = worldPolys[j];
      // Sample interior points of polyA (shrunk slightly toward centroid to ignore touching boundary)
      const cxA = polyA.reduce((s, p) => s + p.x, 0) / polyA.length;
      const cyA = polyA.reduce((s, p) => s + p.y, 0) / polyA.length;
      for (const pt of polyA) {
        const shrunk = {
          x: pt.x + (cxA - pt.x) * 0.02,
          y: pt.y + (cyA - pt.y) * 0.02,
        };
        assert.equal(
          pointInPolygon(shrunk, polyB),
          false,
          `Placement #${a.id} overlaps placement #${b.id} at (${shrunk.x.toFixed(1)}, ${shrunk.y.toFixed(1)})`
        );
      }
    }
  }
}

const DEFAULT_MARGINS: SheetMargins = {
  gripperMm: 14,
  sideMarginMm: 10,
  knifeGapMm: 4,
  allowMixedRotation: true,
  smartOutwardGlueFlap: true,
};

test('standard sheet catalog matches all 23 sizes from reference chart', () => {
  const duplex = STANDARD_SHEETS.filter((s) => s.category === 'duplex');
  const indo = STANDARD_SHEETS.filter((s) => s.category === 'indoboard');

  assert.equal(duplex.length, 16);
  assert.equal(indo.length, 7);
  assert.equal(STANDARD_SHEETS.length, 23);

  const duplexPairs = duplex.map((s) => `${s.widthCm}x${s.heightCm}`);
  for (const expected of [
    '60x90', '60x100', '65x100', '70x80', '70x90', '70x100', '70x120', '80x100', '80x120',
    '90x60', '90x70', '90x100', '100x70', '110x80', '120x70', '120x80',
  ]) {
    assert.ok(duplexPairs.includes(expected), `Missing duplex size ${expected}`);
  }

  const indoPairs = indo.map((s) => `${s.widthCm}x${s.heightCm}`);
  for (const expected of ['60x90', '60x100', '70x100', '70x80', '70x90', '80x100', '80x110']) {
    assert.ok(indoPairs.includes(expected), `Missing indoboard size ${expected}`);
  }
});

test('all 3 box types produce valid ECMA die-line geometry and realistic areas', () => {
  const types: BoxParams['boxType'][] = ['pharma-rte', 'snap-lock', 'auto-lock'];

  for (const boxType of types) {
    const def = BOX_TYPE_META[boxType].defaultParams;
    const geom = generateDieLine({ boxType, ...def });

    assert.ok(geom.outline.length >= 20, `${boxType} should have detailed contour`);
    assert.equal(geom.width, def.glueFlap + 2 * def.length + 2 * def.width);
    assert.ok(geom.cutLengthMm > 200);
    assert.ok(geom.creaseLengthMm > 150);
    assert.ok(geom.blankAreaMm2 > 0 && geom.blankAreaMm2 < geom.boundingAreaMm2);

    // Check area calculation consistency
    const recomputed = computePolygonArea(geom.outline);
    assert.ok(Math.abs(recomputed - geom.blankAreaMm2) < 0.1);

    if (boxType === 'auto-lock') {
      // Auto-lock must include side glue flap + 2 triangular bottom crash-lock glue zones
      assert.equal(geom.glueZones.length, 3);
    } else {
      assert.equal(geom.glueZones.length, 1);
    }
  }
});

test('180-degree interlocking clusters save substantial height and have zero overlaps', () => {
  const geom = generateDieLine({
    boxType: 'pharma-rte',
    length: 65,
    width: 42,
    height: 115,
    glueFlap: 14,
    tuckFlap: 16,
    thickness: 0.4,
  });

  const clusters = generateClusterPatterns(geom, 4);
  assert.equal(clusters.length, 4);

  const twoUp = clusters[0];
  assert.equal(twoUp.size, 2);
  assert.ok(twoUp.interlockDepthMm > 15, `Expected >15mm interlock depth, got ${twoUp.interlockDepthMm}`);
  assert.ok(twoUp.heightSavedMm > 15, `Expected >15mm height saved, got ${twoUp.heightSavedMm}`);
  assert.ok(twoUp.areaSavedPct > 5, `Expected >5% area saved, got ${twoUp.areaSavedPct}%`);
  assert.ok(twoUp.packingDensityPct > twoUp.naiveDensityPct);

  for (const cluster of clusters) {
    assert.equal(cluster.placements.length, cluster.size);
    assertZeroPolygonOverlaps(geom, cluster.placements);
  }
});

test('head-to-head flush nesting on exact 78x78x150 snap-lock matches industrial blueprint with zero overlaps', () => {
  const geom = generateDieLine({
    boxType: 'snap-lock',
    length: 78,
    width: 78,
    height: 150,
    glueFlap: 20,
    tuckFlap: 20,
    thickness: 0.45,
  });

  // Exact unfolded blank width = G + 2L + 2W = 20 + 156 + 156 = 332 mm
  assert.equal(geom.width, 332);

  const clusters = generateClusterPatterns(geom, 4);
  assert.equal(clusters.length, 4);

  const twoUp = clusters[0];
  assert.equal(twoUp.size, 2);
  // Head-to-head flush must have ZERO horizontal staircase shift!
  assert.equal(twoUp.widthMm, 332, `Expected flush 332mm width with dx=0, got ${twoUp.widthMm}`);
  assert.ok(twoUp.placements.some((p) => p.flipY), 'Expected head-to-head flipY placement');
  assert.ok(
    twoUp.placements.some((p) => p.variant === 'front-tuck'),
    'Expected mating front-tuck blank variant'
  );
  assert.ok(twoUp.heightSavedMm >= 80, `Expected >=80mm height saved on 2-Up, got ${twoUp.heightSavedMm}`);
  assert.ok(twoUp.areaSavedPct >= 14, `Expected >=14% area saved on 2-Up, got ${twoUp.areaSavedPct}%`);

  for (const cluster of clusters) {
    assert.equal(cluster.placements.length, cluster.size);
    assertZeroPolygonOverlaps(geom, cluster.placements);
  }

  // On 70x90 duplex sheet, head-to-head flush fits 6-up (beating naive 4-up by +2 boxes!)
  const sheet70x90 = STANDARD_SHEETS.find((s) => s.id === 'duplex-70x90')!;
  const nesting70x90 = optimizeSheetNesting(geom, sheet70x90, DEFAULT_MARGINS, 'auto');
  assert.ok(nesting70x90.count >= 6, `Expected >=6-up on 70x90 with head-to-head flush, got ${nesting70x90.count}`);
  assert.ok(
    nesting70x90.count > nesting70x90.baselineCount,
    `Expected head-to-head (${nesting70x90.count}) to beat baseline (${nesting70x90.baselineCount}) on 70x90`
  );
  assertZeroPolygonOverlaps(geom, nesting70x90.placements);

  // On 70x100 duplex sheet, head-to-head flush shrinks die height by ~95mm vs naive grid
  const sheet70x100 = STANDARD_SHEETS.find((s) => s.id === 'duplex-70x100')!;
  const nesting = optimizeSheetNesting(geom, sheet70x100, DEFAULT_MARGINS, 'auto');
  const naive = optimizeSheetNesting(geom, sheet70x100, DEFAULT_MARGINS, 'grid-standard');
  assert.ok(nesting.count >= 6);
  assert.ok(
    nesting.usedBoundsWidthMm * nesting.usedBoundsHeightMm <
      naive.usedBoundsWidthMm * naive.usedBoundsHeightMm,
    'Expected head-to-head footprint to be strictly tighter than naive grid on 70x100'
  );
  assertZeroPolygonOverlaps(geom, nesting.placements);

  // Verify DXF and SVG exports handle flipY + front-tuck + outward right glue cleanly
  const svg = generateSheetLayoutSVG(geom, nesting70x90);
  assert.ok(svg.includes('id="CUT"') && svg.includes('id="CREASE"'));
  const dxf = generateDXF(geom, nesting70x90.placements, {
    widthMm: nesting70x90.sheetWidthMm,
    heightMm: nesting70x90.sheetHeightMm,
  });
  assert.ok(dxf.includes('ENTITIES') && dxf.endsWith('EOF'));
});

test('smart outward glue-flap transfer places all outer-edge glue flaps outward with zero center-seam glue flaps', () => {
  const snapGeom = generateDieLine({
    boxType: 'snap-lock',
    length: 78,
    width: 78,
    height: 150,
    glueFlap: 20,
    tuckFlap: 20,
    thickness: 0.45,
  });

  // Right-side glue variant must have identical width and exact same blank area
  const snapRight = generateDieLine(snapGeom.params, 'back', 'right');
  assert.equal(snapRight.width, snapGeom.width);
  assert.ok(Math.abs(snapRight.blankAreaMm2 - snapGeom.blankAreaMm2) < 0.2);
  assert.ok(snapRight.glueZones[0].points.every((pt) => pt.x > snapGeom.width - 25));

  // On 70x100 sheet (2 columns x 3 rows = 6-up): left column glue='left', right column glue='right'
  const sheet70x100 = STANDARD_SHEETS.find((s) => s.id === 'duplex-70x100')!;
  const nesting = optimizeSheetNesting(snapGeom, sheet70x100, DEFAULT_MARGINS, 'auto');
  assert.equal(nesting.count, 6);
  const xs = Array.from(new Set(nesting.placements.map((p) => p.x))).sort((a, b) => a - b);
  assert.equal(xs.length, 2, 'Expected 2 columns on 70x100');
  for (const p of nesting.placements) {
    if (p.x === xs[0]) {
      assert.equal(p.glueSide, 'left', `Left column #${p.id} must have glue on outer LEFT`);
    } else {
      assert.equal(p.glueSide, 'right', `Right column #${p.id} must have glue on outer RIGHT`);
    }
  }
  assertZeroPolygonOverlaps(snapGeom, nesting.placements);

  // 4-Up & 6-Up clusters must also push glue flaps outward on both columns
  const clusters = generateClusterPatterns(snapGeom, 4, true);
  const fourUp = clusters.find((c) => c.size === 4)!;
  const clusterXs = Array.from(new Set(fourUp.placements.map((p) => p.x))).sort((a, b) => a - b);
  assert.equal(clusterXs.length, 2);
  for (const p of fourUp.placements) {
    assert.equal(p.glueSide, p.x === clusterXs[0] ? 'left' : 'right');
  }
  assertZeroPolygonOverlaps(snapGeom, fourUp.placements);

  // Pharma RTE vertical 90°/270° layout must push top rows outward TOP and bottom rows outward BOTTOM
  const pharmaGeom = generateDieLine({
    boxType: 'pharma-rte',
    length: 65,
    width: 42,
    height: 115,
    glueFlap: 14,
    tuckFlap: 16,
    thickness: 0.4,
  });
  const pharmaNest = optimizeSheetNesting(pharmaGeom, sheet70x100, DEFAULT_MARGINS, 'auto');
  assert.ok(pharmaNest.count >= 12);
  assertZeroPolygonOverlaps(pharmaGeom, pharmaNest.placements);
  // Check that every rotated piece in the top-most row has world glue on TOP and bottom-most row has world glue on BOTTOM
  const topY = Math.min(...pharmaNest.placements.map((p) => p.y));
  const botY = Math.max(...pharmaNest.placements.map((p) => p.y));
  for (const p of pharmaNest.placements) {
    if (p.rotation === 90 || p.rotation === 270) {
      if (Math.abs(p.y - topY) < 1) {
        assert.equal(
          p.glueSide,
          p.rotation === 90 ? 'left' : 'right',
          `Top row #${p.id} (rot ${p.rotation}°) must have glue on WORLD TOP`
        );
      } else if (Math.abs(p.y - botY) < 1) {
        assert.equal(
          p.glueSide,
          p.rotation === 90 ? 'right' : 'left',
          `Bottom row #${p.id} (rot ${p.rotation}°) must have glue on WORLD BOTTOM`
        );
      }
    }
  }
});

test('sheet nesting respects margins, has zero overlaps, and beats or equals naive grid', () => {
  const sheet70x100 = STANDARD_SHEETS.find((s) => s.id === 'duplex-70x100')!;
  const boxTypes: BoxParams['boxType'][] = ['pharma-rte', 'snap-lock', 'auto-lock'];

  for (const boxType of boxTypes) {
    const def = BOX_TYPE_META[boxType].defaultParams;
    const geom = generateDieLine({ boxType, ...def });

    for (const strategy of ['auto', 'interlock-180', 'hybrid-mixed', 'grid-standard'] as const) {
      const res = optimizeSheetNesting(geom, sheet70x100, DEFAULT_MARGINS, strategy);
      assert.ok(res.count > 0, `Expected boxes to fit on 70x100 for ${boxType} (${strategy})`);
      assert.ok(res.utilizationPct > 0 && res.utilizationPct <= 100);
      assert.ok(Math.abs(res.utilizationPct + res.wastePct - 100) < 0.2);

      // Strict bounds check inside printable area
      for (const p of res.placements) {
        assert.ok(p.x >= DEFAULT_MARGINS.sideMarginMm - 0.15, `Left margin violated: ${p.x}`);
        assert.ok(p.y >= DEFAULT_MARGINS.sideMarginMm - 0.15, `Top margin violated: ${p.y}`);
        assert.ok(
          p.x + p.w <= res.sheetWidthMm - DEFAULT_MARGINS.sideMarginMm + 0.15,
          `Right margin violated: ${p.x + p.w} > ${res.sheetWidthMm - DEFAULT_MARGINS.sideMarginMm}`
        );
        assert.ok(
          p.y + p.h <= res.sheetHeightMm - DEFAULT_MARGINS.gripperMm + 0.15,
          `Gripper margin violated: ${p.y + p.h} > ${res.sheetHeightMm - DEFAULT_MARGINS.gripperMm}`
        );
      }

      // Strict non-overlap check
      assertZeroPolygonOverlaps(geom, res.placements);
    }

    const autoRes = optimizeSheetNesting(geom, sheet70x100, DEFAULT_MARGINS, 'auto');
    assert.ok(
      autoRes.count >= autoRes.baselineCount,
      `Auto strategy (${autoRes.count}) must be >= baseline (${autoRes.baselineCount})`
    );
  }
});

test('all 23 standard sheets rank cleanly by lowest paper waste', () => {
  const geom = generateDieLine({
    boxType: 'pharma-rte',
    length: 65,
    width: 42,
    height: 115,
    glueFlap: 14,
    tuckFlap: 16,
    thickness: 0.4,
  });

  const rows = compareAllStandardSheets(geom, STANDARD_SHEETS, DEFAULT_MARGINS, 'auto');
  assert.equal(rows.length, 23);
  assert.equal(rows[0].isRecommended, true);

  for (let i = 1; i < rows.length; i++) {
    if (rows[i - 1].result.count > 0 && rows[i].result.count > 0) {
      assert.ok(rows[i - 1].result.wastePct <= rows[i].result.wastePct + 0.05);
    }
  }
});

test('SVG and AutoCAD DXF exporters produce valid CAD files', () => {
  const geom = generateDieLine({
    boxType: 'auto-lock',
    length: 80,
    width: 60,
    height: 125,
    glueFlap: 16,
    tuckFlap: 18,
    thickness: 0.5,
  });
  const sheet = STANDARD_SHEETS.find((s) => s.id === 'indo-70x100')!;
  const nesting = optimizeSheetNesting(geom, sheet, DEFAULT_MARGINS, 'auto');

  const singleSvg = generateSingleDieLineSVG(geom);
  assert.ok(singleSvg.includes('<svg') && singleSvg.includes('id="CUT"') && singleSvg.includes('id="CREASE"'));

  const sheetSvg = generateSheetLayoutSVG(geom, nesting);
  assert.ok(sheetSvg.includes('id="SHEET_BOUNDS"') && sheetSvg.includes('id="CUT"'));

  const dxf = generateDXF(geom, nesting.placements, {
    widthMm: nesting.sheetWidthMm,
    heightMm: nesting.sheetHeightMm,
  });
  assert.ok(dxf.includes('SECTION') && dxf.includes('ENTITIES') && dxf.includes('CUT') && dxf.includes('CREASE') && dxf.endsWith('EOF'));
});

test('grouped cut-sheet imposition enforces separate margins & gripper per group with zero overlaps across all box types', () => {
  const sheet70x100 = STANDARD_SHEETS.find((s) => s.id === 'duplex-70x100')!;
  const sheet80x120 = STANDARD_SHEETS.find((s) => s.id === 'duplex-80x120')!;
  const boxTypes: BoxParams['boxType'][] = ['pharma-rte', 'snap-lock', 'auto-lock'];
  const modes: GroupImpositionMode[] = ['auto', 2, 3, 4, 6];

  for (const boxType of boxTypes) {
    const def = BOX_TYPE_META[boxType].defaultParams;
    const geom = generateDieLine({ boxType, ...def });

    for (const sheet of [sheet70x100, sheet80x120]) {
      for (const mode of modes) {
        const res = optimizeGroupedSheetNesting(geom, sheet, DEFAULT_MARGINS, mode);
        assert.ok(Array.isArray(res.cutSheets), 'cutSheets must be defined');

        if (mode === 'auto') {
          assert.ok(res.count > 0, `Expected >0 boxes in auto grouped mode for ${boxType} on ${sheet.label}`);
        }

        const cutSheets = res.cutSheets!;
        assert.equal(res.cutSheetCount, cutSheets.length);

        // 1. Every cut press sheet must lie strictly inside parent sheet bounds and not overlap any other cut sheet
        for (let i = 0; i < cutSheets.length; i++) {
          const cs = cutSheets[i];
          assert.ok(cs.x >= -0.15 && cs.y >= -0.15, `Cut sheet #${cs.id} out of top-left bounds`);
          assert.ok(
            cs.x + cs.w <= res.sheetWidthMm + 0.15,
            `Cut sheet #${cs.id} exceeds parent sheet width: ${cs.x + cs.w} > ${res.sheetWidthMm}`
          );
          assert.ok(
            cs.y + cs.h <= res.sheetHeightMm + 0.15,
            `Cut sheet #${cs.id} exceeds parent sheet height: ${cs.y + cs.h} > ${res.sheetHeightMm}`
          );

          // Verify gripper & printable margins match exact sideMarginMm & gripperMm for both 0° and 90°
          if (cs.rotation === 0) {
            assert.ok(Math.abs(cs.gripperRect.h - DEFAULT_MARGINS.gripperMm) < 0.15);
            assert.ok(Math.abs(cs.printableRect.x - (cs.x + DEFAULT_MARGINS.sideMarginMm)) < 0.15);
            assert.ok(Math.abs(cs.printableRect.y - (cs.y + DEFAULT_MARGINS.sideMarginMm)) < 0.15);
            assert.ok(
              Math.abs(
                cs.printableRect.y + cs.printableRect.h - (cs.y + cs.h - DEFAULT_MARGINS.gripperMm)
              ) < 0.15
            );
          } else {
            assert.ok(Math.abs(cs.gripperRect.w - DEFAULT_MARGINS.gripperMm) < 0.15);
            assert.ok(Math.abs(cs.printableRect.x - (cs.x + DEFAULT_MARGINS.gripperMm)) < 0.15);
            assert.ok(Math.abs(cs.printableRect.y - (cs.y + DEFAULT_MARGINS.sideMarginMm)) < 0.15);
            assert.ok(
              Math.abs(
                cs.printableRect.x + cs.printableRect.w - (cs.x + cs.w - DEFAULT_MARGINS.sideMarginMm)
              ) < 0.15
            );
          }

          for (let j = i + 1; j < cutSheets.length; j++) {
            const other = cutSheets[j];
            const overlaps =
              cs.x + cs.w > other.x + 0.15 &&
              other.x + other.w > cs.x + 0.15 &&
              cs.y + cs.h > other.y + 0.15 &&
              other.y + other.h > cs.y + 0.15;
            assert.equal(overlaps, false, `Cut sheet #${cs.id} overlaps #${other.id}`);
          }
        }

        // 2. Every placed blank must lie strictly inside its OWN group's printableRect (proving separate margins & gripper!)
        const csMap = new Map(cutSheets.map((cs) => [cs.id, cs]));
        for (const p of res.placements) {
          assert.ok(p.groupId !== undefined, `Blank #${p.id} missing groupId`);
          const owner = csMap.get(p.groupId!);
          assert.ok(owner, `Blank #${p.id} references missing cut sheet #${p.groupId}`);
          const pr = owner!.printableRect;
          assert.ok(p.x >= pr.x - 0.15, `Blank #${p.id} violates group left printable margin`);
          assert.ok(p.y >= pr.y - 0.15, `Blank #${p.id} violates group top printable margin`);
          assert.ok(
            p.x + p.w <= pr.x + pr.w + 0.15,
            `Blank #${p.id} violates group right printable margin`
          );
          assert.ok(
            p.y + p.h <= pr.y + pr.h + 0.15,
            `Blank #${p.id} violates group bottom printable margin`
          );
        }

        // 3. Zero polygon overlaps across ALL blanks on the parent sheet (including 90°-rotated flipY groups!)
        assertZeroPolygonOverlaps(geom, res.placements);
      }
    }
  }

  // Verify 78x78x150 snap-lock 2-Up on 70x100 packs 3 cut press sheets (2×0° + 1×90° = 6 boxes)
  const snap78 = generateDieLine({
    boxType: 'snap-lock',
    length: 78,
    width: 78,
    height: 150,
    glueFlap: 15,
    tuckFlap: 18,
    thickness: 0.45,
  });
  const snap2Up = optimizeGroupedSheetNesting(snap78, sheet70x100, DEFAULT_MARGINS, 2);
  assert.equal(snap2Up.cutSheetCount, 3, 'Expected 3 cut press sheets of 2-Up on 70x100');
  assert.equal(snap2Up.count, 6, 'Expected 6 total boxes from 3×2-Up on 70x100');
  assert.equal(snap2Up.hasMixedRotation, true, 'Expected mixed 0° + 90° cut sheets on 70x100');
  assertZeroPolygonOverlaps(snap78, snap2Up.placements);

  // Verify grouped comparison ranks all 23 standard sheets cleanly
  const groupedRows = compareAllStandardSheetsGrouped(snap78, STANDARD_SHEETS, DEFAULT_MARGINS, 'auto');
  assert.equal(groupedRows.length, 23);
  assert.equal(groupedRows[0].isRecommended, true);

  // Verify SVG & DXF include GUILLOTINE cut lines
  const svg = generateSheetLayoutSVG(snap78, snap2Up);
  assert.ok(svg.includes('id="GUILLOTINE_CUTS"'), 'SVG must include GUILLOTINE_CUTS layer');
  const dxf = generateDXF(
    snap78,
    snap2Up.placements,
    { widthMm: snap2Up.sheetWidthMm, heightMm: snap2Up.sheetHeightMm },
    snap2Up.cutSheets
  );
  assert.ok(dxf.includes('\nGUILLOTINE\n'), 'DXF must include GUILLOTINE layer');
});

test('gripperEdge supports both width (horizontal) and length (vertical) edges across 0° and 90° cut press sheets', () => {
  const sheet70x100 = STANDARD_SHEETS.find((s) => s.id === 'duplex-70x100')!;
  const snapGeom = generateDieLine({
    boxType: 'snap-lock',
    length: 65,
    width: 42,
    height: 115,
    glueFlap: 15,
    tuckFlap: 18,
    thickness: 0.45,
  });

  const widthMargins: SheetMargins = {
    ...DEFAULT_MARGINS,
    gripperMm: 18,
    sideMarginMm: 10,
    gripperEdge: 'width',
  };
  const lengthMargins: SheetMargins = {
    ...DEFAULT_MARGINS,
    gripperMm: 18,
    sideMarginMm: 10,
    gripperEdge: 'length',
  };

  const resWidth = optimizeGroupedSheetNesting(snapGeom, sheet70x100, widthMargins, 2);
  const resLength = optimizeGroupedSheetNesting(snapGeom, sheet70x100, lengthMargins, 2);

  // Moving gripper from width (bottom) to length (left) increases cutSheetWidth by (grip - side) and decreases cutSheetHeight by (grip - side)
  assert.ok(Math.abs((resLength.cutSheetWidthMm! - resWidth.cutSheetWidthMm!) - 8) < 0.15);
  assert.ok(Math.abs((resWidth.cutSheetHeightMm! - resLength.cutSheetHeightMm!) - 8) < 0.15);

  for (const res of [resWidth, resLength]) {
    assert.ok(res.count > 0);
    const isLength = res.margins.gripperEdge === 'length';
    const csMap = new Map(res.cutSheets!.map((cs) => [cs.id, cs]));

    for (const cs of res.cutSheets!) {
      if (cs.rotation === 0) {
        assert.equal(cs.gripperSide, isLength ? 'left' : 'bottom');
        if (isLength) {
          assert.ok(Math.abs(cs.gripperRect.w - 18) < 0.15);
          assert.ok(Math.abs(cs.printableRect.x - (cs.x + 18)) < 0.15);
          assert.ok(Math.abs(cs.printableRect.y - (cs.y + 10)) < 0.15);
        } else {
          assert.ok(Math.abs(cs.gripperRect.h - 18) < 0.15);
          assert.ok(Math.abs(cs.printableRect.x - (cs.x + 10)) < 0.15);
          assert.ok(Math.abs(cs.printableRect.y - (cs.y + 10)) < 0.15);
        }
      } else {
        assert.equal(cs.gripperSide, isLength ? 'top' : 'left');
        if (isLength) {
          assert.ok(Math.abs(cs.gripperRect.h - 18) < 0.15);
          assert.ok(Math.abs(cs.printableRect.x - (cs.x + 10)) < 0.15);
          assert.ok(Math.abs(cs.printableRect.y - (cs.y + 18)) < 0.15);
        } else {
          assert.ok(Math.abs(cs.gripperRect.w - 18) < 0.15);
          assert.ok(Math.abs(cs.printableRect.x - (cs.x + 18)) < 0.15);
          assert.ok(Math.abs(cs.printableRect.y - (cs.y + 10)) < 0.15);
        }
      }
    }

    for (const p of res.placements) {
      const pr = csMap.get(p.groupId!)!.printableRect;
      assert.ok(p.x >= pr.x - 0.15 && p.y >= pr.y - 0.15);
      assert.ok(p.x + p.w <= pr.x + pr.w + 0.15 && p.y + p.h <= pr.y + pr.h + 0.15);
    }

    assertZeroPolygonOverlaps(snapGeom, res.placements);
  }
});

test('cut press-sheet DXF and SVG exporters emit 1:1 mm bounds, gripper layer, and shifted blanks', () => {
  const snapGeom = generateDieLine({
    boxType: 'snap-lock',
    length: 78,
    width: 78,
    height: 150,
    glueFlap: 15,
    tuckFlap: 18,
    thickness: 0.45,
  });
  const clusters = generateClusterPatterns(snapGeom, 4, true);
  const twoUp = clusters.find((c) => c.size === 2)!;

  for (const edge of ['width', 'length'] as const) {
    const m: SheetMargins = {
      ...DEFAULT_MARGINS,
      gripperMm: 14,
      sideMarginMm: 10,
      gripperEdge: edge,
    };
    const payload = buildCutSheetExportData(twoUp, m);
    assert.equal(payload.placements.length, 2);

    // Every blank in the exported cut sheet must stay strictly inside printableRect
    for (const p of payload.placements) {
      assert.ok(p.x >= payload.printableRect.x - 0.15);
      assert.ok(p.y >= payload.printableRect.y - 0.15);
      assert.ok(p.x + p.w <= payload.printableRect.x + payload.printableRect.w + 0.15);
      assert.ok(p.y + p.h <= payload.printableRect.y + payload.printableRect.h + 0.15);
    }

    const svg = generateCutSheetSVG(snapGeom, twoUp, m);
    assert.ok(svg.includes(`width="${payload.cutWidthMm}mm"`));
    assert.ok(svg.includes(`height="${payload.cutHeightMm}mm"`));
    assert.ok(svg.includes('id="CUT_SHEET_BOUNDS"'));
    assert.ok(svg.includes('id="CUT"') && svg.includes('id="CREASE"'));

    const dxf = generateCutSheetDXF(snapGeom, twoUp, m);
    assert.ok(dxf.includes('\nSHEET\n'));
    assert.ok(dxf.includes('\nGRIPPER\n'));
    assert.ok(dxf.includes('\nCUT\n') && dxf.includes('\nCREASE\n'));
    assert.ok(dxf.endsWith('EOF'));
  }
});

test('auto-lock 150x40x190 ECMA A60.20 matches reference 2-Up blueprint (395x496.2mm at gap=0) with zero overlaps', () => {
  const autoGeom = generateDieLine({
    boxType: 'auto-lock',
    length: 150,
    width: 40,
    height: 190,
    glueFlap: 15,
    tuckFlap: 15,
    thickness: 0.45,
  });

  // Nominal width = 15 + 2*150 + 2*40 = 395mm; crash-lock bottom reach = 30.6mm
  assert.equal(autoGeom.width, 395);
  assert.ok(Math.abs((autoGeom.height - autoGeom.bodyBottom) - 30.6) < 0.05);
  assert.equal(autoGeom.glueZones.length, 3);

  // Right-side glue variant must keep identical width & area
  const autoRight = generateDieLine(autoGeom.params, 'back', 'right');
  assert.equal(autoRight.width, 395);
  assert.ok(Math.abs(autoRight.blankAreaMm2 - autoGeom.blankAreaMm2) < 0.2);

  // At gap=0 (shared knife like reference CAD), 2-Up head-to-head flush must hit exact 395 x 496.2 mm
  const clusters0 = generateClusterPatterns(autoGeom, 0, true);
  const twoUp0 = clusters0[0];
  assert.equal(twoUp0.size, 2);
  assert.equal(twoUp0.widthMm, 395);
  assert.ok(
    Math.abs(twoUp0.heightMm - 496.2) < 0.15,
    `Expected exact 496.2mm 2-Up height at gap=0, got ${twoUp0.heightMm}`
  );
  assert.equal(twoUp0.interlockDepthMm, 55, 'Expected full W+T=55mm tuck interlock');
  assert.ok(twoUp0.placements.some((p) => p.flipY));
  assert.ok(twoUp0.placements.some((p) => p.variant === 'front-tuck'));
  for (const c of clusters0) {
    assertZeroPolygonOverlaps(autoGeom, c.placements);
  }

  // At standard 4mm knife gap, verify all multi-up clusters + smart outward glue flaps + parent sheet imposition
  const clusters4 = generateClusterPatterns(autoGeom, 4, true);
  assert.equal(clusters4[0].interlockDepthMm, 55);
  const fourUp = clusters4.find((c) => c.size === 4)!;
  const colXs = Array.from(new Set(fourUp.placements.map((p) => p.x))).sort((a, b) => a - b);
  assert.equal(colXs.length, 2);
  for (const p of fourUp.placements) {
    assert.equal(p.glueSide, p.x === colXs[0] ? 'left' : 'right');
  }
  for (const c of clusters4) {
    assertZeroPolygonOverlaps(autoGeom, c.placements);
  }

  const sheet80x120 = STANDARD_SHEETS.find((s) => s.id === 'duplex-80x120')!;
  const grouped = optimizeGroupedSheetNesting(autoGeom, sheet80x120, DEFAULT_MARGINS, 2);
  assert.ok(grouped.count >= 4, `Expected >=4 auto-lock boxes on 80x120, got ${grouped.count}`);
  assertZeroPolygonOverlaps(autoGeom, grouped.placements);
});

test('offline HTML state serializer escapes script boundaries and injects active design cleanly', () => {
  const sampleState: OfflineCadState = {
    activeTab: 'cluster',
    params: {
      boxType: 'auto-lock',
      length: 150,
      width: 40,
      height: 190,
      glueFlap: 15,
      tuckFlap: 15,
      thickness: 0.45,
    },
    selectedSheetId: 'duplex-80x120',
    margins: {
      ...DEFAULT_MARGINS,
      gripperEdge: 'length',
    },
    groupMode: 2,
    selectedClusterSize: 2,
  };

  const serialized = serializeStateForScript(sampleState);
  assert.equal(serialized.includes('<'), false);
  assert.equal(serialized.includes('>'), false);

  const template =
    '<!doctype html><html><body><div id="root"></div><script id="offline-initial-state">window.__INITIAL_CAD_STATE__ = null;</script><script id="offline-app-bundle">/*app*/</script></body></html>';
  const injected = injectInitialStateIntoOfflineHtml(template, sampleState);
  assert.ok(injected.includes('"boxType":"auto-lock"'));
  assert.ok(injected.includes('"selectedSheetId":"duplex-80x120"'));
  assert.ok(injected.includes('"gripperEdge":"length"'));
  assert.ok(injected.includes('id="offline-app-bundle"'));
});

function assertValidPdfBytes(bytes: Uint8Array, label: string): string {
  assert.ok(bytes instanceof Uint8Array && bytes.length > 500, `${label}: PDF too small`);
  const text = new TextDecoder('latin1').decode(bytes);
  assert.ok(text.startsWith('%PDF-1.4\n'), `${label}: missing %PDF-1.4 header`);
  assert.ok(text.includes('/MediaBox [0 0 '), `${label}: missing MediaBox`);
  assert.ok(text.includes('xref\n'), `${label}: missing xref table`);
  assert.ok(text.trimEnd().endsWith('%%EOF'), `${label}: missing %%EOF trailer`);

  // Verify every object byte offset in xref points to the exact "<id> 0 obj" header!
  const xrefIdx = text.lastIndexOf('xref\n');
  const trailerIdx = text.indexOf('trailer\n', xrefIdx);
  const xrefLines = text.slice(xrefIdx, trailerIdx).trim().split('\n');
  for (let i = 3; i < xrefLines.length; i++) {
    const objId = i - 2;
    const offset = parseInt(xrefLines[i].slice(0, 10), 10);
    const slice = text.slice(offset, offset + 20);
    assert.ok(
      slice.startsWith(`${objId} 0 obj`),
      `${label}: xref offset ${offset} for obj ${objId} pointed to "${slice}"`
    );
  }
  return text;
}

test('PDF exporters generate valid 1:1 mm vector PDFs with panel names and dimensions for single box, cut sheet, and full sheet', () => {
  const sheet70x100 = STANDARD_SHEETS.find((s) => s.id === 'duplex-70x100')!;
  const boxTypes: BoxParams['boxType'][] = ['pharma-rte', 'snap-lock', 'auto-lock'];

  for (const boxType of boxTypes) {
    const def = BOX_TYPE_META[boxType].defaultParams;
    const geom = generateDieLine({ boxType, ...def });

    // 1. Single Box PDF
    const singlePdfBytes = generateSingleDieLinePDF(geom);
    const singlePdf = assertValidPdfBytes(singlePdfBytes, `single-${boxType}`);
    assert.ok(singlePdf.includes('Front'), `${boxType} single PDF missing Front panel name`);
    assert.ok(singlePdf.includes('Side 1'), `${boxType} single PDF missing Side 1 panel name`);
    assert.ok(singlePdf.includes('Back'), `${boxType} single PDF missing Back panel name`);
    assert.ok(singlePdf.includes('Side 2'), `${boxType} single PDF missing Side 2 panel name`);
    assert.ok(singlePdf.includes('Glue'), `${boxType} single PDF missing Glue flap label`);
    assert.ok(singlePdf.includes(`L = ${def.length}`), `${boxType} single PDF missing L dimension`);
    assert.ok(singlePdf.includes(`W = ${def.width}`), `${boxType} single PDF missing W dimension`);
    assert.ok(singlePdf.includes(`H = ${def.height}`), `${boxType} single PDF missing H dimension`);
    assert.ok(singlePdf.includes(`Total Width: ${geom.width}`), `${boxType} single PDF missing Total Width`);
    assert.ok(singlePdf.includes(`Total Height: ${geom.height}`), `${boxType} single PDF missing Total Height`);
    // Cut red & Crease green vector strokes
    assert.ok(singlePdf.includes('0.86 0.15 0.15 RG'), `${boxType} single PDF missing cut vector stroke`);
    assert.ok(singlePdf.includes('0.02 0.59 0.41 RG'), `${boxType} single PDF missing crease vector stroke`);

    // 2. Cut Press Sheet PDF (both width & length gripper)
    const clusters = generateClusterPatterns(geom, DEFAULT_MARGINS.knifeGapMm, true);
    const twoUp = clusters[0];
    for (const edge of ['width', 'length'] as const) {
      const m: SheetMargins = { ...DEFAULT_MARGINS, gripperEdge: edge };
      const cutPdfBytes = generateCutSheetPDF(geom, twoUp, m);
      const cutPdf = assertValidPdfBytes(cutPdfBytes, `cutsheet-${boxType}-${edge}`);
      assert.ok(cutPdf.includes('Cut Sheet Width:'), `cutsheet PDF missing Cut Sheet Width dimension`);
      assert.ok(cutPdf.includes('Cut Sheet Height:'), `cutsheet PDF missing Cut Sheet Height dimension`);
      assert.ok(cutPdf.includes('Die Block Width:'), `cutsheet PDF missing Die Block Width dimension`);
      assert.ok(cutPdf.includes('Gripper'), `cutsheet PDF missing Gripper label`);
      assert.ok(cutPdf.includes('Front') && cutPdf.includes('Back') && cutPdf.includes('Side 1'));
      assert.ok(cutPdf.includes('#1') && cutPdf.includes('#2'));
    }

    // 3. Full Parent Sheet PDF
    const nesting = optimizeGroupedSheetNesting(geom, sheet70x100, DEFAULT_MARGINS, 'auto', clusters);
    const sheetPdfBytes = generateSheetLayoutPDF(geom, nesting);
    const sheetPdf = assertValidPdfBytes(sheetPdfBytes, `fullsheet-${boxType}`);
    assert.ok(sheetPdf.includes(`Sheet Width: ${nesting.sheetWidthMm}`), `fullsheet PDF missing Sheet Width`);
    assert.ok(sheetPdf.includes(`Sheet Height: ${nesting.sheetHeightMm}`), `fullsheet PDF missing Sheet Height`);
    assert.ok(sheetPdf.includes('Guillotine Width:'), `fullsheet PDF missing Guillotine Width`);
    assert.ok(sheetPdf.includes('G1 \\('), `fullsheet PDF missing G1 cut-sheet badge`);
    assert.ok(sheetPdf.includes('Front') && sheetPdf.includes('Side 1') && sheetPdf.includes('Back'));
  }
});



