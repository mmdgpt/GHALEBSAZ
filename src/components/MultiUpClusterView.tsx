import React, { useMemo, useState } from 'react';
import {
  ClusterPattern,
  ClusterSize,
  DieLineGeometry,
  SheetMargins,
} from '../cad/types';
import {
  PlacedBlankSVG,
  buildPathsFromGeometry,
  buildVariantPathMap,
} from './PlacedBlankSVG';
import { ArrowRight, Download } from 'lucide-react';

interface MultiUpClusterViewProps {
  geom: DieLineGeometry;
  clusters: ClusterPattern[];
  margins: SheetMargins;
  selectedSize: ClusterSize;
  onSelectSize: (size: ClusterSize) => void;
  onApplyToParentSheet: (size: ClusterSize) => void;
  onExportCutSheetPDF: (cluster: ClusterPattern) => void;
  onExportCutSheetSVG: (cluster: ClusterPattern) => void;
  parentSheetSummary?: {
    sheetLabel: string;
    cutSheetCount: number;
    totalBoxes: number;
  };
}

export const MultiUpClusterView: React.FC<MultiUpClusterViewProps> = ({
  geom,
  clusters,
  margins,
  selectedSize,
  onSelectSize,
  onApplyToParentSheet,
  onExportCutSheetPDF,
  onExportCutSheetSVG,
  parentSheetSummary,
}) => {
  const [compareSideBySide, setCompareSideBySide] = useState(true);

  const active =
    clusters.find((c) => c.size === selectedSize) ?? clusters[0];

  const { outlinePoints, cutPathD, creasePathD } = useMemo(
    () => buildPathsFromGeometry(geom),
    [geom]
  );

  const variantPaths = useMemo(() => buildVariantPathMap(geom), [geom]);

  if (!active) return null;

  const isHeadToHead = active.placements.some((p) => p.flipY);
  const side = Math.max(0, margins.sideMarginMm);
  const grip = Math.max(0, margins.gripperMm);
  const gripOnLength = margins.gripperEdge === 'length';
  const gripEdgeLabel = gripOnLength ? 'روی طول' : 'روی عرض';

  const cutSheetW = Math.round((active.widthMm + side + (gripOnLength ? grip : side)) * 10) / 10;
  const cutSheetH = Math.round((active.heightMm + side + (gripOnLength ? side : grip)) * 10) / 10;
  const naiveCutW = Math.round((active.naiveWidthMm + side + (gripOnLength ? grip : side)) * 10) / 10;
  const naiveCutH = Math.round((active.naiveHeightMm + side + (gripOnLength ? side : grip)) * 10) / 10;
  const printX = gripOnLength ? grip : side;
  const printY = side;

  const pad = 34;
  // Shared scale so side-by-side comparison shows TRUE physical height reduction visually!
  const sharedVbW = Math.max(cutSheetW, naiveCutW) + pad * 2;
  const sharedVbH = Math.max(cutSheetH, naiveCutH) + pad * 2;

  return (
    <div className="flex flex-col h-full">
      {/* Header & Cluster Size Selector */}
      <div className="bg-white border-b border-slate-200 px-4 lg:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-base font-bold text-slate-900">
            شیت بعد از برش و قالب‌های چندتایی قفل‌شونده
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {active.subtitle}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {/* 2-Up / 3-Up / 4-Up / 6-Up Segmented Selector */}
          <div
            className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg"
            role="tablist"
            aria-label="تعداد جعبه در شیت بعد از برش"
          >
            {clusters.map((c) => {
              const isSelected = c.size === active.size;
              return (
                <button
                  key={c.size}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => onSelectSize(c.size)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    isSelected
                      ? 'bg-white text-blue-700 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {c.size === 2
                    ? 'دوتایی (2-Up)'
                    : c.size === 3
                    ? 'سه‌تایی (3-Up)'
                    : c.size === 4
                    ? 'چهارتایی (4-Up)'
                    : 'شش‌تایی (6-Up)'}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => setCompareSideBySide((v) => !v)}
            aria-pressed={compareSideBySide}
            className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {compareSideBySide ? 'نمایش بزرگ شیت برش' : 'مقایسه قبل و بعد چرخش'}
          </button>

          <button
            type="button"
            data-testid="apply-cluster-to-sheet"
            onClick={() => onApplyToParentSheet(active.size)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span>اعمال این گروه در شیت اصلی</span>
            <ArrowRight className="w-3.5 h-3.5 rotate-180" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Savings & Cut Press-Sheet Quantitative Strip */}
      <div className="bg-slate-50 border-b border-slate-200 px-4 lg:px-6 py-3">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 lg:gap-0 lg:divide-x lg:divide-x-reverse lg:divide-slate-200">
          <div className="lg:pl-5">
            <div className="text-xs text-slate-500">ابعاد شیت بعد از برش (با حاشیه و لب‌گیر)</div>
            <div className="mt-1 flex items-baseline gap-2">
              <span
                data-testid="cut-sheet-dims"
                className="text-lg font-bold font-mono tabular-nums text-blue-700 whitespace-nowrap"
                dir="ltr"
              >
                {cutSheetW} × {cutSheetH} mm
              </span>
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
              حاشیه {side}mm · لب‌گیر {grip}mm ({gripEdgeLabel})
            </div>
          </div>

          <div className="lg:px-5">
            <div className="text-xs text-slate-500">خروجی این گروه روی شیت اصلی</div>
            <div className="mt-1 flex items-baseline gap-2">
              {parentSheetSummary && parentSheetSummary.cutSheetCount > 0 ? (
                <>
                  <span
                    data-testid="cluster-parent-yield"
                    className="text-xl font-bold font-mono tabular-nums text-slate-900"
                  >
                    {parentSheetSummary.totalBoxes}
                  </span>
                  <span className="text-xs text-slate-600">
                    جعبه ({parentSheetSummary.cutSheetCount} شیت × {active.size} تایی)
                  </span>
                </>
              ) : (
                <span className="text-xs font-semibold text-amber-700">
                  در شیت فعلی ({parentSheetSummary?.sheetLabel ?? ''}) جا نمی‌شود
                </span>
              )}
            </div>
          </div>

          <div className="lg:px-5">
            <div className="text-xs text-slate-500">صرفه‌جویی مساحت قالب</div>
            <div className="mt-1 flex items-baseline gap-2">
              <span
                data-testid="cluster-area-saved"
                className="text-xl font-bold font-mono tabular-nums text-emerald-700"
                dir="ltr"
              >
                {active.areaSavedPct}%
              </span>
              <span className="text-xs text-slate-600">
                (<span data-testid="cluster-height-saved" className="font-mono" dir="ltr">{active.heightSavedMm} mm</span> کمتر)
              </span>
            </div>
          </div>

          <div className="lg:pr-5">
            <div className="text-xs text-slate-500">ابعاد خالص بلوک قالب (بدون حاشیه)</div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="font-mono text-base font-bold tabular-nums text-slate-900 whitespace-nowrap" dir="ltr">
                {active.widthMm} × {active.heightMm} mm
              </span>
              <span className="text-xs text-slate-500 font-mono tabular-nums" dir="ltr">
                ({active.packingDensityPct}%)
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Visual Blueprint Comparison Area */}
      <div className="flex-1 cad-grid-bg overflow-auto p-4 lg:p-6">
        <div
          className={`max-w-6xl mx-auto grid gap-6 items-stretch ${
            compareSideBySide ? 'grid-cols-1 xl:grid-cols-2' : 'grid-cols-1 max-w-3xl'
          }`}
        >
          {/* Optimized Cut Press Sheet */}
          <div className="bg-white border border-slate-200 rounded-xl flex flex-col overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  {isHeadToHead ? active.title : `${active.title} — با چرخش ۱۸۰ درجه`}
                </h2>
                <p className="text-xs text-emerald-700 mt-0.5">
                  شیت بعد از برش همراه با حاشیه {side}mm و لب‌گیر {grip}mm ({gripEdgeLabel}) مجزا برای این گروه
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span className="font-mono text-xs font-semibold tabular-nums text-blue-700 whitespace-nowrap" dir="ltr">
                  {cutSheetW} × {cutSheetH} mm
                </span>
                <div className="flex items-center border border-slate-200 rounded-md overflow-hidden bg-slate-50">
                  <button
                    type="button"
                    data-testid="cutsheet-export-pdf"
                    onClick={() => onExportCutSheetPDF(active)}
                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-50 transition-colors whitespace-nowrap cursor-pointer"
                    title="دانلود فایل PDF شیت بعد از برش با اندازه‌گذاری و نام وجه‌ها"
                  >
                    <Download className="w-3 h-3" aria-hidden="true" />
                    <span className="font-mono">PDF</span>
                  </button>
                  <button
                    type="button"
                    data-testid="cutsheet-export-svg"
                    onClick={() => onExportCutSheetSVG(active)}
                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-50 border-r border-slate-200 transition-colors whitespace-nowrap cursor-pointer"
                    title="دانلود فایل برداری شیت بعد از برش (SVG)"
                  >
                    <Download className="w-3 h-3" aria-hidden="true" />
                    <span className="font-mono">SVG</span>
                  </button>
                </div>
              </div>
            </div>

            <div className="flex-1 p-4 flex items-center justify-center min-h-[360px]">
              <svg
                data-testid="cluster-optimized-svg"
                viewBox={`${-pad} ${-pad} ${sharedVbW} ${sharedVbH}`}
                className="w-full max-h-[520px] h-auto block"
                role="img"
                aria-label={`${active.title} — شیت بعد از برش ${cutSheetW} در ${cutSheetH} میلی‌متر`}
              >
                <defs>
                  <pattern
                    id="cluster-gripper-hatch"
                    width="10"
                    height="10"
                    patternTransform="rotate(45 0 0)"
                    patternUnits="userSpaceOnUse"
                  >
                    <line
                      x1="0"
                      y1="0"
                      x2="0"
                      y2="10"
                      stroke="#D97706"
                      strokeWidth="2"
                      strokeOpacity="0.38"
                    />
                  </pattern>
                </defs>

                {/* Reclaimed vertical space indicator (comparing against naive cut sheet height) */}
                {active.heightSavedMm > 2 && (
                  <g>
                    <rect
                      x={0}
                      y={cutSheetH}
                      width={cutSheetW}
                      height={naiveCutH - cutSheetH}
                      fill="#10B981"
                      fillOpacity="0.10"
                      stroke="#059669"
                      strokeWidth="0.9"
                      strokeDasharray="4 3"
                    />
                    <text
                      x={cutSheetW / 2}
                      y={cutSheetH + (naiveCutH - cutSheetH) / 2}
                      textAnchor="middle"
                      dominantBaseline="central"
                      fill="#047857"
                      fontSize="12"
                      fontWeight="700"
                      fontFamily="Vazirmatn, sans-serif"
                    >
                      صرفه‌جویی ارتفاع ({active.heightSavedMm} mm)
                    </text>
                  </g>
                )}

                {/* Cut Press Sheet Outer Guillotine Boundary */}
                <rect
                  x={0}
                  y={0}
                  width={cutSheetW}
                  height={cutSheetH}
                  fill="#FFFFFF"
                  stroke="#1D4ED8"
                  strokeWidth="1.8"
                />

                {/* Dedicated Gripper Band on Chosen Lead Edge (Width/Bottom or Length/Left) */}
                {grip > 0 && (
                  <g data-testid="cluster-gripper-band">
                    {gripOnLength ? (
                      <>
                        <rect
                          x={0}
                          y={0}
                          width={grip}
                          height={cutSheetH}
                          fill="url(#cluster-gripper-hatch)"
                        />
                        <line
                          x1={grip}
                          y1={0}
                          x2={grip}
                          y2={cutSheetH}
                          stroke="#D97706"
                          strokeWidth="1.1"
                          strokeDasharray="5 3"
                        />
                      </>
                    ) : (
                      <>
                        <rect
                          x={0}
                          y={cutSheetH - grip}
                          width={cutSheetW}
                          height={grip}
                          fill="url(#cluster-gripper-hatch)"
                        />
                        <line
                          x1={0}
                          y1={cutSheetH - grip}
                          x2={cutSheetW}
                          y2={cutSheetH - grip}
                          stroke="#D97706"
                          strokeWidth="1.1"
                          strokeDasharray="5 3"
                        />
                      </>
                    )}
                  </g>
                )}

                {/* Inner Printable / Die-Block Boundary */}
                <rect
                  x={printX}
                  y={printY}
                  width={active.widthMm}
                  height={active.heightMm}
                  fill="none"
                  stroke="#94A3B8"
                  strokeWidth="0.9"
                  strokeDasharray="4 3"
                />

                {/* Die-Lines Placed Inside Printable Margin */}
                <g transform={`translate(${printX}, ${printY})`}>
                  {active.placements.map((p) => (
                    <PlacedBlankSVG
                      key={p.id}
                      geom={geom}
                      placement={p}
                      outlinePoints={outlinePoints}
                      cutPathD={cutPathD}
                      creasePathD={creasePathD}
                      variantPaths={variantPaths}
                      colorByRotation={true}
                      showNumbers={true}
                      strokeScale={0.95}
                    />
                  ))}
                </g>

                {/* Cut Press Sheet Millimeter Callouts */}
                <g
                  fill="#1E3A8A"
                  fontFamily="JetBrains Mono, monospace"
                  fontSize="12"
                  fontWeight="600"
                  className="select-none"
                >
                  <text x={cutSheetW / 2} y={-10} textAnchor="middle" direction="ltr">
                    {cutSheetW} mm
                  </text>
                  <text
                    x={-12}
                    y={cutSheetH / 2}
                    textAnchor="middle"
                    transform={`rotate(-90 -12 ${cutSheetH / 2})`}
                    direction="ltr"
                  >
                    {cutSheetH} mm
                  </text>
                </g>
              </svg>
            </div>
          </div>

          {/* Naive Non-Rotated Baseline (for Side-by-Side Proof) */}
          {compareSideBySide && (
            <div className="bg-white border border-slate-200 rounded-xl flex flex-col overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-slate-700">
                    شیت برش سنتی بدون چرخش (همه ۰ درجه)
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    فضای خالی کنار زبانه‌ها هدر می‌رود و ابعاد شیت بعد از برش افزایش می‌یابد
                  </p>
                </div>
                <span className="font-mono text-xs font-semibold tabular-nums text-slate-500 whitespace-nowrap" dir="ltr">
                  {naiveCutW} × {naiveCutH} mm
                </span>
              </div>

              <div className="flex-1 p-4 flex items-center justify-center min-h-[360px]">
                <svg
                  data-testid="cluster-naive-svg"
                  viewBox={`${-pad} ${-pad} ${sharedVbW} ${sharedVbH}`}
                  className="w-full max-h-[520px] h-auto block"
                  role="img"
                  aria-label="چیدمان سنتی بدون چرخش برای مقایسه"
                >
                  <rect
                    x={0}
                    y={0}
                    width={naiveCutW}
                    height={naiveCutH}
                    fill="#FEF2F2"
                    fillOpacity="0.35"
                    stroke="#94A3B8"
                    strokeWidth="1.4"
                  />
                  {grip > 0 && (
                    gripOnLength ? (
                      <rect
                        x={0}
                        y={0}
                        width={grip}
                        height={naiveCutH}
                        fill="#FEF3C7"
                        fillOpacity="0.45"
                      />
                    ) : (
                      <rect
                        x={0}
                        y={naiveCutH - grip}
                        width={naiveCutW}
                        height={grip}
                        fill="#FEF3C7"
                        fillOpacity="0.45"
                      />
                    )
                  )}
                  <rect
                    x={printX}
                    y={printY}
                    width={active.naiveWidthMm}
                    height={active.naiveHeightMm}
                    fill="none"
                    stroke="#94A3B8"
                    strokeWidth="0.85"
                    strokeDasharray="4 3"
                  />

                  <g transform={`translate(${printX}, ${printY})`}>
                    {active.naivePlacements.map((p) => (
                      <PlacedBlankSVG
                        key={p.id}
                        geom={geom}
                        placement={p}
                        outlinePoints={outlinePoints}
                        cutPathD={cutPathD}
                        creasePathD={creasePathD}
                        colorByRotation={false}
                        showNumbers={true}
                        strokeScale={0.95}
                      />
                    ))}
                  </g>
                </svg>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
