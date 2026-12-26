import React, { useState } from 'react';
import { DieLineGeometry } from '../cad/types';
import { BOX_TYPE_META } from '../cad/standardSheets';
import { ZoomIn, ZoomOut, Maximize2 } from 'lucide-react';

interface DieLineCanvasProps {
  geom: DieLineGeometry;
}

export const DieLineCanvas: React.FC<DieLineCanvasProps> = ({ geom }) => {
  const [zoom, setZoom] = useState(1);
  const [showDimensions, setShowDimensions] = useState(true);
  const [showGlueZones, setShowGlueZones] = useState(true);
  const [showLabels, setShowLabels] = useState(true);

  const meta = BOX_TYPE_META[geom.params.boxType];
  const pad = 42;
  const vbW = geom.width + pad * 2;
  const vbH = geom.height + pad * 2;

  const outlinePoints = geom.outline.map((p) => `${p.x},${p.y}`).join(' ');
  const blankAreaCm2 = (geom.blankAreaMm2 / 100).toFixed(1);
  const cutMeters = (geom.cutLengthMm / 1000).toFixed(2);
  const creaseMeters = (geom.creaseLengthMm / 1000).toFixed(2);

  return (
    <div className="flex flex-col h-full">
      {/* Contextual Toolbar */}
      <div className="px-4 lg:px-6 py-3 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-base font-bold text-slate-900">
            نقشه مهندسی قالب {meta.title}
          </h1>
          <div className="text-xs text-slate-500 flex flex-wrap items-center gap-2 mt-0.5">
            <span className="font-mono">{meta.standardCode}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums" dir="ltr">
              {geom.params.length} × {geom.params.width} × {geom.params.height} mm
            </span>
            <span aria-hidden="true">·</span>
            <span>گسترده: <strong className="font-mono tabular-nums text-slate-700" dir="ltr">{geom.width} × {geom.height} mm</strong></span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {/* Layer toggles */}
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setShowDimensions((v) => !v)}
              aria-pressed={showDimensions}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                showDimensions
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              اندازه‌گذاری
            </button>
            <button
              type="button"
              onClick={() => setShowGlueZones((v) => !v)}
              aria-pressed={showGlueZones}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                showGlueZones
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              ناحیه چسب
            </button>
            <button
              type="button"
              onClick={() => setShowLabels((v) => !v)}
              aria-pressed={showLabels}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                showLabels
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              نام وجه‌ها
            </button>
          </div>

          {/* Zoom Controls */}
          <div className="flex items-center border border-slate-200 rounded-lg bg-white overflow-hidden">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(2.2, Math.round((z + 0.2) * 10) / 10))}
              aria-label="بزرگ‌نمایی نقشه"
              className="p-2 text-slate-600 hover:bg-slate-50 hover:text-slate-900 cursor-pointer"
            >
              <ZoomIn className="w-4 h-4" aria-hidden="true" />
            </button>
            <span className="px-2 text-xs font-mono tabular-nums text-slate-700 border-x border-slate-200">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.6, Math.round((z - 0.2) * 10) / 10))}
              aria-label="کوچک‌نمایی نقشه"
              className="p-2 text-slate-600 hover:bg-slate-50 hover:text-slate-900 cursor-pointer"
            >
              <ZoomOut className="w-4 h-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => setZoom(1)}
              aria-label="نمای کامل قالب"
              className="p-2 text-slate-600 hover:bg-slate-50 hover:text-slate-900 border-r border-slate-200 cursor-pointer"
            >
              <Maximize2 className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>

      {/* Main Drafting Viewport */}
      <div className="flex-1 cad-grid-bg overflow-auto p-3 lg:p-6 min-h-[380px] flex">
        <div
          className="m-auto flex items-center justify-center"
          style={
            zoom === 1
              ? { width: '100%', height: '100%' }
              : {
                  width: `${Math.round(760 * zoom)}px`,
                  height: `${Math.round(560 * zoom)}px`,
                }
          }
        >
          <svg
            data-testid="dieline-svg"
            viewBox={`${-pad} ${-pad} ${vbW} ${vbH}`}
            preserveAspectRatio="xMidYMid meet"
            className="max-w-full max-h-full w-full h-full block drop-shadow-xs"
            role="img"
            aria-label={`نقشه قالب ${meta.title} به ابعاد ${geom.params.length} در ${geom.params.width} در ${geom.params.height} میلی‌متر`}
          >
            <defs>
              <pattern
                id="glue-hatch"
                width="4"
                height="4"
                patternTransform="rotate(45 0 0)"
                patternUnits="userSpaceOnUse"
              >
                <line
                  x1="0"
                  y1="0"
                  x2="0"
                  y2="4"
                  stroke="#3B82F6"
                  strokeWidth="0.9"
                  strokeOpacity="0.45"
                />
              </pattern>
            </defs>

            {/* Blank paperboard silhouette fill */}
            <polygon
              points={outlinePoints}
              fill="#FFFFFF"
              fillOpacity="0.95"
            />

            {/* Glue zones (side glue flap + crash-lock triangles) */}
            {showGlueZones &&
              geom.glueZones.map((gz, i) => (
                <polygon
                  key={i}
                  points={gz.points.map((p) => `${p.x},${p.y}`).join(' ')}
                  fill="url(#glue-hatch)"
                  stroke="#2563EB"
                  strokeWidth="0.3"
                  strokeOpacity="0.45"
                />
              ))}

            {/* Crease / Fold lines (Green dashed) */}
            <g
              stroke="#059669"
              strokeWidth="0.9"
              strokeDasharray="3.5 2.2"
              strokeLinecap="round"
            >
              {geom.segments
                .filter((s) => s.kind === 'crease')
                .map((s, idx) => (
                  <line
                    key={`cr-${idx}`}
                    x1={s.x1}
                    y1={s.y1}
                    x2={s.x2}
                    y2={s.y2}
                  />
                ))}
            </g>

            {/* Cut lines (Crimson solid) */}
            <g stroke="#DC2626" strokeWidth="1.2" strokeLinecap="round">
              {geom.segments
                .filter((s) => s.kind === 'cut')
                .map((s, idx) => (
                  <line
                    key={`ct-${idx}`}
                    x1={s.x1}
                    y1={s.y1}
                    x2={s.x2}
                    y2={s.y2}
                  />
                ))}
            </g>

            {/* Panel labels */}
            {showLabels &&
              geom.panelLabels.map((lbl, idx) => (
                <g key={`lbl-${idx}`} className="select-none">
                  <text
                    x={lbl.x}
                    y={lbl.y - 3}
                    textAnchor="middle"
                    fill="#334155"
                    fontSize={Math.max(4.5, Math.min(7.5, geom.params.width * 0.16))}
                    fontWeight="600"
                    fontFamily="Vazirmatn, sans-serif"
                  >
                    {lbl.title}
                  </text>
                  <text
                    x={lbl.x}
                    y={lbl.y + 5.5}
                    textAnchor="middle"
                    fill="#64748B"
                    fontSize={Math.max(4, Math.min(6.2, geom.params.width * 0.13))}
                    fontFamily="JetBrains Mono, monospace"
                    direction="ltr"
                  >
                    {lbl.sizeText}
                  </text>
                </g>
              ))}

            {/* Dimension Callouts */}
            {showDimensions && (
              <g
                stroke="#475569"
                strokeWidth="0.55"
                fill="#334155"
                fontFamily="JetBrains Mono, monospace"
                fontSize="6.5"
                className="select-none"
              >
                {/* Total Width bottom dimension */}
                <line x1={0} y1={geom.height + 16} x2={geom.width} y2={geom.height + 16} />
                <line x1={0} y1={geom.height + 3} x2={0} y2={geom.height + 20} strokeDasharray="1.5 1.5" />
                <line x1={geom.width} y1={geom.height + 3} x2={geom.width} y2={geom.height + 20} strokeDasharray="1.5 1.5" />
                <text
                  x={geom.width / 2}
                  y={geom.height + 26}
                  textAnchor="middle"
                  stroke="none"
                  fontWeight="600"
                  direction="ltr"
                >
                  {geom.width} mm
                </text>

                {/* Total Height right dimension */}
                <line x1={geom.width + 16} y1={0} x2={geom.width + 16} y2={geom.height} />
                <line x1={geom.width + 3} y1={0} x2={geom.width + 20} y2={0} strokeDasharray="1.5 1.5" />
                <line x1={geom.width + 3} y1={geom.height} x2={geom.width + 20} y2={geom.height} strokeDasharray="1.5 1.5" />
                <text
                  x={geom.width + 25}
                  y={geom.height / 2}
                  textAnchor="middle"
                  stroke="none"
                  fontWeight="600"
                  transform={`rotate(-90 ${geom.width + 25} ${geom.height / 2})`}
                  direction="ltr"
                >
                  {geom.height} mm
                </text>

                {/* Body height H left dimension */}
                <line x1={-14} y1={geom.bodyTop} x2={-14} y2={geom.bodyBottom} />
                <line x1={-18} y1={geom.bodyTop} x2={-2} y2={geom.bodyTop} strokeDasharray="1.5 1.5" />
                <line x1={-18} y1={geom.bodyBottom} x2={-2} y2={geom.bodyBottom} strokeDasharray="1.5 1.5" />
                <text
                  x={-22}
                  y={(geom.bodyTop + geom.bodyBottom) / 2}
                  textAnchor="middle"
                  stroke="none"
                  fontWeight="600"
                  transform={`rotate(-90 -22 ${(geom.bodyTop + geom.bodyBottom) / 2})`}
                  direction="ltr"
                >
                  H={geom.params.height}
                </text>
              </g>
            )}
          </svg>
        </div>
      </div>

      {/* Bottom Engineering Spec Strip & CAD Line Legend */}
      <div className="bg-white border-t border-slate-200 px-4 lg:px-6 py-3">
        <div className="flex flex-wrap items-center justify-between gap-4">
          {/* CAD Legend */}
          <div className="flex flex-wrap items-center gap-5 text-xs text-slate-600">
            <span className="inline-flex items-center gap-2">
              <span className="w-5 h-0.5 bg-red-600 inline-block" aria-hidden="true" />
              <span>خط برش (Cut)</span>
            </span>
            <span className="inline-flex items-center gap-2">
              <span
                className="w-5 h-0.5 border-t-2 border-dashed border-emerald-600 inline-block"
                aria-hidden="true"
              />
              <span>خط تا (Crease)</span>
            </span>
            <span className="inline-flex items-center gap-2">
              <span className="w-4 h-3 bg-blue-100 border border-blue-400 inline-block" aria-hidden="true" />
              <span>ناحیه چسب</span>
            </span>
          </div>

          {/* Numeric Specs (Tabular Figures, Unboxed) */}
          <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-xs text-slate-600 tabular-nums">
            <span>
              مساحت خالص: <strong className="font-mono text-slate-900" dir="ltr">{blankAreaCm2} cm²</strong>
            </span>
            <span>
              تیغ برش: <strong className="font-mono text-slate-900" dir="ltr">{cutMeters} m</strong>
            </span>
            <span>
              خط تا: <strong className="font-mono text-slate-900" dir="ltr">{creaseMeters} m</strong>
            </span>
            <span>
              ضخامت: <strong className="font-mono text-slate-900" dir="ltr">{geom.params.thickness} mm</strong>
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
