import React, { useMemo, useState } from 'react';
import {
  DieLineGeometry,
  GroupImpositionMode,
  NestingResult,
  Placement,
} from '../cad/types';
import {
  PlacedBlankSVG,
  buildPathsFromGeometry,
  buildVariantPathMap,
} from './PlacedBlankSVG';
import { ZoomIn, ZoomOut, Maximize2 } from 'lucide-react';

interface SheetImpositionViewProps {
  geom: DieLineGeometry;
  nesting: NestingResult;
  groupMode: GroupImpositionMode;
  onGroupModeChange: (mode: GroupImpositionMode) => void;
  onOpenCutSheetTab: () => void;
}

const GROUP_MODES: { id: GroupImpositionMode; label: string }[] = [
  { id: 'auto', label: 'بهترین گروه (خودکار)' },
  { id: 2, label: 'دوتایی (2-Up)' },
  { id: 3, label: 'سه‌تایی (3-Up)' },
  { id: 4, label: 'چهارتایی (4-Up)' },
  { id: 6, label: 'شش‌تایی (6-Up)' },
];

export const SheetImpositionView: React.FC<SheetImpositionViewProps> = ({
  geom,
  nesting,
  groupMode,
  onGroupModeChange,
  onOpenCutSheetTab,
}) => {
  const [zoom, setZoom] = useState(1);
  const [colorByRotation, setColorByRotation] = useState(true);
  const [showNumbers, setShowNumbers] = useState(true);
  const [hovered, setHovered] = useState<Placement | null>(null);

  const { outlinePoints, cutPathD, creasePathD } = useMemo(
    () => buildPathsFromGeometry(geom),
    [geom]
  );

  const variantPaths = useMemo(() => buildVariantPathMap(geom), [geom]);

  const sw = nesting.sheetWidthMm;
  const sh = nesting.sheetHeightMm;
  const pad = 42;
  const strokeScale = Math.max(0.85, Math.min(1.6, Math.max(sw, sh) / 900));

  const wasteStatusColor =
    nesting.wastePct <= 26
      ? 'text-emerald-700'
      : nesting.wastePct <= 38
      ? 'text-amber-700'
      : 'text-red-700';

  const wasteStatusLabel =
    nesting.wastePct <= 26
      ? 'بسیار اقتصادی'
      : nesting.wastePct <= 38
      ? 'قابل قبول'
      : 'پرتی بالا — سایز دیگر را بررسی کنید';

  const sheetFill =
    nesting.sheet.category === 'duplex' ? '#F1F5F9' : '#F8FAFC';

  const hasCutSheets = Boolean(nesting.cutSheets && nesting.cutSheets.length > 0);

  return (
    <div className="flex flex-col h-full">
      {/* Top KPI Strip (Single flat hairline-divided strip, tabular figures, zero pills) */}
      <div className="bg-white border-b border-slate-200 px-4 lg:px-6 py-3">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 lg:gap-0 lg:divide-x lg:divide-x-reverse lg:divide-slate-200">
          {/* KPI 1: Count per parent sheet + Cut-Sheet Group Breakdown */}
          <div className="lg:pl-5">
            <div className="text-xs text-slate-500">تعداد کل در شیت اصلی</div>
            <div className="mt-1 flex items-baseline gap-2 flex-wrap">
              <span
                data-testid="sheet-unit-count"
                className="text-2xl font-bold font-mono tabular-nums text-slate-900"
              >
                {nesting.count}
              </span>
              <span className="text-xs text-slate-600">جعبه</span>
              {hasCutSheets && nesting.groupSizeUsed && (
                <span
                  data-testid="sheet-group-breakdown"
                  className="text-xs font-semibold text-blue-700 whitespace-nowrap"
                >
                  ({nesting.cutSheetCount} شیت × {nesting.groupSizeUsed} تایی)
                </span>
              )}
            </div>
          </div>

          {/* KPI 2: Paper Waste % */}
          <div className="lg:px-5">
            <div className="text-xs text-slate-500">میزان پرتی کاغذ</div>
            <div className="mt-1 flex items-baseline gap-2 flex-wrap">
              <span
                data-testid="sheet-waste-pct"
                className={`text-2xl font-bold font-mono tabular-nums ${wasteStatusColor}`}
                dir="ltr"
              >
                {nesting.wastePct}%
              </span>
              <span className={`text-xs font-medium ${wasteStatusColor}`}>
                {wasteStatusLabel}
              </span>
            </div>
          </div>

          {/* KPI 3: Useful Board Utilization */}
          <div className="lg:px-5">
            <div className="text-xs text-slate-500">بازده مفید مقوا</div>
            <div className="mt-1 flex items-baseline gap-2 flex-wrap">
              <span
                className="text-2xl font-bold font-mono tabular-nums text-blue-700"
                dir="ltr"
              >
                {nesting.utilizationPct}%
              </span>
              {nesting.extraUnitsGained > 0 ? (
                <span className="text-xs text-emerald-700 font-semibold tabular-nums">
                  +{nesting.extraUnitsGained} عدد سود چرخش
                </span>
              ) : nesting.wasteSavedPct > 0 ? (
                <span className="text-xs text-emerald-700 font-medium tabular-nums">
                  {nesting.wasteSavedPct}% کاهش پرتی
                </span>
              ) : null}
            </div>
          </div>

          {/* KPI 4: Single Cut Press-Sheet Dimensions */}
          <div className="lg:pr-5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-slate-500">ابعاد هر شیت بعد از برش</span>
              <button
                type="button"
                onClick={onOpenCutSheetTab}
                className="text-xs font-semibold text-blue-700 hover:text-blue-800 whitespace-nowrap shrink-0 cursor-pointer"
              >
                جزئیات برش
              </button>
            </div>
            <div className="mt-1">
              <span
                data-testid="parent-cut-sheet-dims"
                className="text-lg font-bold font-mono tabular-nums text-slate-900 whitespace-nowrap inline-block"
                dir="ltr"
              >
                {nesting.cutSheetWidthMm ?? nesting.usedBoundsWidthMm} ×{' '}
                {nesting.cutSheetHeightMm ?? nesting.usedBoundsHeightMm} mm
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Workspace Controls Bar */}
      <div className="bg-slate-50/90 border-b border-slate-200 px-4 lg:px-6 py-2.5 flex flex-wrap items-center justify-between gap-3">
        {/* Cut-Sheet Group Mode Segmented Switch */}
        <div
          className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg overflow-x-auto"
          role="tablist"
          aria-label="انتخاب گروه شیت بعد از برش روی شیت اصلی"
        >
          {GROUP_MODES.map((m) => {
            const active = groupMode === m.id;
            return (
              <button
                key={String(m.id)}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onGroupModeChange(m.id)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {m.label}
              </button>
            );
          })}
        </div>

        {/* Display Options & Zoom */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
            <button
              type="button"
              onClick={() => setColorByRotation((v) => !v)}
              aria-pressed={colorByRotation}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                colorByRotation
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              تفکیک رنگ چرخش
            </button>
            <button
              type="button"
              onClick={() => setShowNumbers((v) => !v)}
              aria-pressed={showNumbers}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                showNumbers
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              شماره و زاویه
            </button>
          </div>

          <div className="flex items-center border border-slate-200 rounded-lg bg-white overflow-hidden">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(2.2, Math.round((z + 0.2) * 10) / 10))}
              aria-label="بزرگ‌نمایی شیت"
              className="p-1.5 text-slate-600 hover:bg-slate-50 hover:text-slate-900 cursor-pointer"
            >
              <ZoomIn className="w-4 h-4" aria-hidden="true" />
            </button>
            <span className="px-2 text-xs font-mono tabular-nums text-slate-700 border-x border-slate-200">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.6, Math.round((z - 0.2) * 10) / 10))}
              aria-label="کوچک‌نمایی شیت"
              className="p-1.5 text-slate-600 hover:bg-slate-50 hover:text-slate-900 cursor-pointer"
            >
              <ZoomOut className="w-4 h-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => setZoom(1)}
              aria-label="نمای کل شیت"
              className="p-1.5 text-slate-600 hover:bg-slate-50 hover:text-slate-900 border-r border-slate-200 cursor-pointer"
            >
              <Maximize2 className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>

      {/* Main Parent Sheet Blueprint Viewport */}
      <div className="flex-1 cad-grid-bg overflow-auto p-3 lg:p-5 min-h-[380px] flex">
        {nesting.count === 0 ? (
          <div className="m-auto max-w-md text-center bg-white border border-slate-200 rounded-xl p-6">
            <h3 className="text-base font-bold text-slate-900">
              گروه انتخابی در این سایز شیت اصلی جا نمی‌شود
            </h3>
            <p className="text-xs text-slate-600 mt-2 leading-relaxed">
              ابعاد شیت بعد از برش این گروه (
              <span dir="ltr" className="font-mono font-semibold">
                {nesting.cutSheetWidthMm ?? geom.width} × {nesting.cutSheetHeightMm ?? geom.height} mm
              </span>
              ) با حاشیه و لب‌گیر مجزا از ابعاد شیت اصلی{' '}
              <span dir="ltr" className="font-mono">{nesting.sheet.label} cm</span> بزرگ‌تر است. از منوی کناری سایز مقوای بزرگ‌تری انتخاب کنید.
            </p>
            {groupMode !== 'auto' && (
              <div className="mt-4 flex items-center justify-center">
                <button
                  type="button"
                  onClick={() => onGroupModeChange('auto')}
                  className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer"
                >
                  انتخاب خودکار بهترین گروه
                </button>
              </div>
            )}
          </div>
        ) : (
          <div
            className="m-auto flex items-center justify-center"
            style={
              zoom === 1
                ? { width: '100%', height: '100%' }
                : {
                    width: `${Math.round(Math.max(580, sw * 0.72) * zoom)}px`,
                    height: `${Math.round(Math.max(580, sh * 0.72) * zoom)}px`,
                  }
            }
          >
            <svg
              data-testid="sheet-layout-svg"
              viewBox={`${-pad} ${-pad} ${sw + pad * 2} ${sh + pad * 2}`}
              preserveAspectRatio="xMidYMid meet"
              className="max-w-full max-h-full w-full h-full block"
              role="img"
              aria-label={`چیدمان ${nesting.count} عدد جعبه در قالب ${nesting.cutSheetCount ?? 1} شیت بعد از برش روی شیت اصلی ${nesting.sheet.categoryLabel} ${nesting.sheet.label} سانتی‌متر`}
            >
              <defs>
                <pattern
                  id="gripper-hatch"
                  width="12"
                  height="12"
                  patternTransform="rotate(45 0 0)"
                  patternUnits="userSpaceOnUse"
                >
                  <line
                    x1="0"
                    y1="0"
                    x2="0"
                    y2="12"
                    stroke="#D97706"
                    strokeWidth="2.4"
                    strokeOpacity="0.36"
                  />
                </pattern>
              </defs>

              {/* Parent Paperboard Sheet Outer Shadow & Body */}
              <rect
                x={4}
                y={6}
                width={sw}
                height={sh}
                fill="#0F172A"
                fillOpacity="0.06"
              />
              <rect
                x={0}
                y={0}
                width={sw}
                height={sh}
                fill={sheetFill}
                stroke="#1E293B"
                strokeWidth={2 * strokeScale}
              />

              {/* Per-Group Cut Press Sheets (each with its own guillotine cut, trim margins, and gripper) */}
              {hasCutSheets ? (
                <g data-testid="cut-sheets-layer">
                  {nesting.cutSheets!.map((cs) => {
                    const gRect = cs.gripperRect;
                    const pRect = cs.printableRect;
                    return (
                      <g key={cs.id} data-testid={`cut-sheet-group-${cs.id}`}>
                        {/* Clean white cut press sheet surface */}
                        <rect
                          x={cs.x}
                          y={cs.y}
                          width={cs.w}
                          height={cs.h}
                          fill="#FFFFFF"
                        />

                        {/* Per-group dedicated printing gripper band */}
                        {gRect.w > 0 && gRect.h > 0 && (
                          <g>
                            <rect
                              x={gRect.x}
                              y={gRect.y}
                              width={gRect.w}
                              height={gRect.h}
                              fill="url(#gripper-hatch)"
                            />
                            {cs.gripperSide === 'bottom' && (
                              <line
                                x1={gRect.x}
                                y1={gRect.y}
                                x2={gRect.x + gRect.w}
                                y2={gRect.y}
                                stroke="#D97706"
                                strokeWidth={1.1 * strokeScale}
                                strokeDasharray="5 3"
                              />
                            )}
                            {cs.gripperSide === 'top' && (
                              <line
                                x1={gRect.x}
                                y1={gRect.y + gRect.h}
                                x2={gRect.x + gRect.w}
                                y2={gRect.y + gRect.h}
                                stroke="#D97706"
                                strokeWidth={1.1 * strokeScale}
                                strokeDasharray="5 3"
                              />
                            )}
                            {cs.gripperSide === 'left' && (
                              <line
                                x1={gRect.x + gRect.w}
                                y1={gRect.y}
                                x2={gRect.x + gRect.w}
                                y2={gRect.y + gRect.h}
                                stroke="#D97706"
                                strokeWidth={1.1 * strokeScale}
                                strokeDasharray="5 3"
                              />
                            )}
                            {cs.gripperSide === 'right' && (
                              <line
                                x1={gRect.x}
                                y1={gRect.y}
                                x2={gRect.x}
                                y2={gRect.y + gRect.h}
                                stroke="#D97706"
                                strokeWidth={1.1 * strokeScale}
                                strokeDasharray="5 3"
                              />
                            )}
                          </g>
                        )}

                        {/* Per-group inner printable margin rectangle (sideMarginMm inset) */}
                        <rect
                          x={pRect.x}
                          y={pRect.y}
                          width={pRect.w}
                          height={pRect.h}
                          fill="none"
                          stroke="#94A3B8"
                          strokeWidth={0.9 * strokeScale}
                          strokeDasharray="5 3"
                        />
                      </g>
                    );
                  })}
                </g>
              ) : (
                <>
                  {nesting.margins.gripperMm > 0 && (
                    <g>
                      <rect
                        x={0}
                        y={sh - nesting.margins.gripperMm}
                        width={sw}
                        height={nesting.margins.gripperMm}
                        fill="url(#gripper-hatch)"
                      />
                      <line
                        x1={0}
                        y1={sh - nesting.margins.gripperMm}
                        x2={sw}
                        y2={sh - nesting.margins.gripperMm}
                        stroke="#D97706"
                        strokeWidth={1.2 * strokeScale}
                        strokeDasharray="6 4"
                      />
                    </g>
                  )}
                  <rect
                    x={nesting.margins.sideMarginMm}
                    y={nesting.margins.sideMarginMm}
                    width={Math.max(0, sw - nesting.margins.sideMarginMm * 2)}
                    height={Math.max(
                      0,
                      sh - nesting.margins.sideMarginMm - nesting.margins.gripperMm
                    )}
                    fill="none"
                    stroke="#94A3B8"
                    strokeWidth={1 * strokeScale}
                    strokeDasharray="6 4"
                  />
                </>
              )}

              {/* All Nested Die-Lines inside their respective Cut Press Sheets */}
              {nesting.placements.map((p) => (
                <PlacedBlankSVG
                  key={p.id}
                  geom={geom}
                  placement={p}
                  outlinePoints={outlinePoints}
                  cutPathD={cutPathD}
                  creasePathD={creasePathD}
                  variantPaths={variantPaths}
                  colorByRotation={colorByRotation}
                  showNumbers={showNumbers}
                  isHovered={hovered?.id === p.id}
                  strokeScale={strokeScale}
                  onHover={setHovered}
                />
              ))}

              {/* Crisp Guillotine Cut Outlines & Group Identifiers drawn on top */}
              {hasCutSheets && (
                <g className="pointer-events-none select-none">
                  {nesting.cutSheets!.map((cs) => {
                    const topInset = Math.max(6.5, nesting.margins.sideMarginMm * 0.78);
                    const tagX = cs.x + cs.w - 5 * strokeScale;
                    const tagY = cs.y + Math.min(topInset, 9.5 * strokeScale);
                    return (
                      <g key={`border-${cs.id}`}>
                        <rect
                          x={cs.x}
                          y={cs.y}
                          width={cs.w}
                          height={cs.h}
                          fill="none"
                          stroke="#1D4ED8"
                          strokeWidth={1.8 * strokeScale}
                        />
                        <text
                          x={tagX}
                          y={tagY}
                          textAnchor="end"
                          fill="#1D4ED8"
                          stroke="#FFFFFF"
                          strokeWidth={2.4 * strokeScale}
                          paintOrder="stroke"
                          fontFamily="JetBrains Mono, monospace"
                          fontSize={8.5 * strokeScale}
                          fontWeight="700"
                          direction="ltr"
                        >
                          G{cs.id} ({cs.groupSize}-Up{cs.rotation === 90 ? ' · 90°' : ''})
                        </text>
                      </g>
                    );
                  })}
                </g>
              )}

              {/* Parent Sheet Outer Millimeter Callouts */}
              <g
                fill="#334155"
                fontFamily="JetBrains Mono, monospace"
                fontSize={16 * strokeScale}
                fontWeight="600"
                className="select-none"
              >
                <text
                  x={sw / 2}
                  y={-14 * strokeScale}
                  textAnchor="middle"
                  direction="ltr"
                >
                  {nesting.sheet.widthCm} cm ({sw} mm)
                </text>
                <text
                  x={-16 * strokeScale}
                  y={sh / 2}
                  textAnchor="middle"
                  transform={`rotate(-90 ${-16 * strokeScale} ${sh / 2})`}
                  direction="ltr"
                >
                  {nesting.sheet.heightCm} cm ({sh} mm)
                </text>
                {hasCutSheets && (
                  <text
                    x={sw / 2}
                    y={sh + 22 * strokeScale}
                    textAnchor="middle"
                    fill="#1D4ED8"
                    fontFamily="Vazirmatn, sans-serif"
                    fontSize={12.5 * strokeScale}
                  >
                    {nesting.cutSheetCount} شیت بعد از برش ({nesting.cutSheetWidthMm}×{nesting.cutSheetHeightMm} mm) — حاشیه {nesting.margins.sideMarginMm}mm و لب‌گیر {nesting.margins.gripperMm}mm ({nesting.margins.gripperEdge === 'length' ? 'روی طول' : 'روی عرض'})
                  </text>
                )}
              </g>
            </svg>
          </div>
        )}
      </div>

      {/* Bottom Legend & Active Placement Details */}
      <div className="bg-white border-t border-slate-200 px-4 lg:px-6 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
        <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1">
          <span className="font-semibold text-slate-800">{nesting.strategyLabel}</span>
          <span aria-hidden="true" className="text-slate-300">|</span>
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <span className="w-3 h-3 bg-white border-2 border-blue-700 inline-block" aria-hidden="true" />
            <span>برش گیوتین هر گروه</span>
          </span>
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <span className="w-3 h-3 bg-amber-100 border border-amber-500 inline-block" aria-hidden="true" />
            <span>
              لب‌گیر مجزا ({nesting.margins.gripperMm} mm · {nesting.margins.gripperEdge === 'length' ? 'روی طول' : 'روی عرض'})
            </span>
          </span>
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <span className="w-3 h-3 bg-emerald-100 border border-emerald-500 inline-block" aria-hidden="true" />
            <span>قفل‌شونده (درب‌دردرب / ۱۸۰°)</span>
          </span>
        </div>

        <div className="font-mono tabular-nums text-slate-500 whitespace-nowrap" dir="ltr">
          {hovered ? (
            <span className="text-blue-700 font-semibold">
              {hovered.groupId ? `G${hovered.groupId} · ` : ''}#{hovered.id} · X:{hovered.x}mm · Y:{hovered.y}mm · Rot:{hovered.rotation}°{hovered.flipY ? ' (H2H)' : ''} · Glue:{hovered.glueSide === 'right' ? 'R' : 'L'}
            </span>
          ) : (
            <span>
              {nesting.sheet.label} cm · Margin:{nesting.margins.sideMarginMm}mm · Grip:{nesting.margins.gripperMm}mm
            </span>
          )}
        </div>
      </div>
    </div>
  );
};
