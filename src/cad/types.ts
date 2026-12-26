export type BoxType = 'pharma-rte' | 'snap-lock' | 'auto-lock';

export type SheetCategory = 'duplex' | 'indoboard';

export type RotationDeg = 0 | 90 | 180 | 270;

export type NestingStrategy =
  | 'auto'
  | 'interlock-180'
  | 'hybrid-mixed'
  | 'grid-standard';

export type ClusterSize = 2 | 3 | 4 | 6;

export type GroupImpositionMode = 'auto' | ClusterSize;

export type GlueSide = 'left' | 'right';

export type GripperEdge = 'width' | 'length';

export interface RectMm {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface CutSheetPlacement {
  id: number;
  groupSize: ClusterSize | 1;
  rotation: 0 | 90;
  x: number;
  y: number;
  w: number;
  h: number;
  gripperSide: 'bottom' | 'left' | 'top' | 'right';
  gripperRect: RectMm;
  printableRect: RectMm;
  zone: 'primary' | 'filler';
}

export interface BoxParams {
  boxType: BoxType;
  /** Length (front/back panel width) in mm */
  length: number;
  /** Width (side panel depth) in mm */
  width: number;
  /** Height (box body height) in mm */
  height: number;
  /** Glue flap width in mm */
  glueFlap: number;
  /** Tuck tongue height in mm */
  tuckFlap: number;
  /** Paperboard thickness in mm (for technical specs & folding allowance) */
  thickness: number;
}

export interface StandardSheet {
  id: string;
  category: SheetCategory;
  categoryLabel: string;
  /** First dimension listed in the standard chart (cm) */
  widthCm: number;
  /** Second dimension listed in the standard chart (cm) - typically grain direction */
  heightCm: number;
  /** Display label matching the standard chart (e.g. "70 × 100") */
  label: string;
  /** Grain orientation note */
  grainNote: string;
}

export interface SheetMargins {
  /** Printing gripper margin on lead edge in mm */
  gripperMm: number;
  /** Which edge of the cut press sheet carries the printing gripper ('width' = horizontal edge, 'length' = vertical edge) */
  gripperEdge?: GripperEdge;
  /** Trim margins on the three non-gripper sides in mm */
  sideMarginMm: number;
  /** Minimum blade clearance between adjacent die-lines in mm */
  knifeGapMm: number;
  /** Allow 90° mixed orientation in residual sheet strips */
  allowMixedRotation: boolean;
  /** Automatically transfer glue flaps to the outer edges of the die so they never fall in the middle */
  smartOutwardGlueFlap: boolean;
}

export interface Point {
  x: number;
  y: number;
}

export interface Segment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  kind: 'cut' | 'crease';
}

export interface GlueZone {
  points: Point[];
  label: string;
}

export interface DimensionAnnotation {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  offset: number;
  label: string;
  orientation: 'horizontal' | 'vertical';
}

export interface PanelLabel {
  x: number;
  y: number;
  title: string;
  sizeText: string;
}

export interface DieLineGeometry {
  params: BoxParams;
  /** Which side of the flat blank carries the side glue flap */
  glueSide: GlueSide;
  /** Bounding width in mm */
  width: number;
  /** Bounding height in mm */
  height: number;
  /** Y coordinate of main body top crease */
  bodyTop: number;
  /** Y coordinate of main body bottom crease */
  bodyBottom: number;
  /** Exact closed outer boundary polygon in mm (for true area & interlocking collision) */
  outline: Point[];
  /** All CAD cut and crease line segments */
  segments: Segment[];
  /** Glue zones (side glue flap + crash-lock triangles) */
  glueZones: GlueZone[];
  /** Engineering dimension callouts */
  dimensions: DimensionAnnotation[];
  /** Panel identifiers */
  panelLabels: PanelLabel[];
  /** Exact area of the die-cut blank polygon in mm² */
  blankAreaMm2: number;
  /** Bounding box area (width * height) in mm² */
  boundingAreaMm2: number;
  /** Total cutting rule length in mm */
  cutLengthMm: number;
  /** Total creasing rule length in mm */
  creaseLengthMm: number;
}

export type BlankVariant = 'standard' | 'front-tuck';

export interface Placement {
  id: number;
  /** Top-left X of the transformed blank's local bounding box on the sheet (mm) */
  x: number;
  /** Top-left Y of the transformed blank's local bounding box on the sheet (mm) */
  y: number;
  rotation: RotationDeg;
  /** Width of the blank after rotation (mm) */
  w: number;
  /** Height of the blank after rotation (mm) */
  h: number;
  /** Whether placed in primary interlocked region or secondary void-fill region */
  zone: 'primary' | 'filler';
  /** Blank tuck hinge panel variant ('standard' = back panel 3, 'front-tuck' = front panel 1) */
  variant?: BlankVariant;
  /** Which side of the flat blank carries the side glue flap ('left' or 'right') */
  glueSide?: GlueSide;
  /** Vertical head-to-head mirror flip (keeps glue flap flush on same edge with zero horizontal shift) */
  flipY?: boolean;
  /** 1-based Cut Press Sheet group index on parent sheet (when imposed via cut-sheet groups) */
  groupId?: number;
}

export interface NestingResult {
  sheet: StandardSheet;
  sheetWidthMm: number;
  sheetHeightMm: number;
  margins: SheetMargins;
  strategyUsed: NestingStrategy;
  strategyLabel: string;
  strategyDetail: string;
  placements: Placement[];
  count: number;
  /** Count achieved by naive 0° upright grid (baseline) */
  baselineCount: number;
  /** Extra boxes gained via rotation/interlocking over naive baseline */
  extraUnitsGained: number;
  /** True material utilization % = (count * blankArea) / sheetArea * 100 */
  utilizationPct: number;
  /** Paper waste % = 100 - utilizationPct */
  wastePct: number;
  /** Baseline waste % for comparison */
  baselineWastePct: number;
  /** Waste reduction percentage points */
  wasteSavedPct: number;
  /** Bounding area of all placed blanks combined (useful for die board sizing) */
  usedBoundsWidthMm: number;
  usedBoundsHeightMm: number;
  /** Whether 180° interlocking was actively used */
  hasInterlocking: boolean;
  /** Whether 90°/270° filler pieces were used */
  hasMixedRotation: boolean;
  /** Cut press-sheet group placements tiled on the parent sheet (each with its own margins & gripper) */
  cutSheets?: CutSheetPlacement[];
  /** Group size (2, 3, 4, 6 or 1 fallback) used for parent-sheet imposition */
  groupSizeUsed?: ClusterSize | 1;
  /** Number of cut press sheets cut from the parent sheet */
  cutSheetCount?: number;
  /** Unrotated width of one cut press sheet (including left + right trim margins) in mm */
  cutSheetWidthMm?: number;
  /** Unrotated height of one cut press sheet (including top trim margin + bottom gripper) in mm */
  cutSheetHeightMm?: number;
}

export interface ClusterPattern {
  size: ClusterSize;
  title: string;
  subtitle: string;
  placements: Placement[];
  widthMm: number;
  heightMm: number;
  boundingAreaMm2: number;
  /** Naive non-rotated stacking of the same count */
  naivePlacements: Placement[];
  naiveWidthMm: number;
  naiveHeightMm: number;
  naiveBoundingAreaMm2: number;
  /** Percentage of die bounding area reclaimed by rotation & interlocking */
  areaSavedPct: number;
  /** Linear mm saved on height or width */
  heightSavedMm: number;
  /** Highlighted overlap band (vertical interlocking depth in mm) */
  interlockDepthMm: number;
  /** True polygon fill ratio inside cluster bounding rectangle */
  packingDensityPct: number;
  /** Naive polygon fill ratio inside naive bounding rectangle */
  naiveDensityPct: number;
}

export interface SheetComparisonRow {
  sheet: StandardSheet;
  result: NestingResult;
  /** Best rank by lowest waste % (and highest count on tie) */
  isRecommended: boolean;
}
