import React from 'react';
import { DieLineGeometry, GlueSide, Placement } from '../cad/types';
import { generateDieLine } from '../cad/dielineGenerator';

export interface BlankPathSet {
  outlinePoints: string;
  cutPathD: string;
  creasePathD: string;
}

export type VariantPathMap = Record<string, BlankPathSet>;

interface PlacedBlankSVGProps {
  geom: DieLineGeometry;
  placement: Placement;
  outlinePoints: string;
  cutPathD: string;
  creasePathD: string;
  variantPaths?: VariantPathMap;
  colorByRotation: boolean;
  showNumbers: boolean;
  isHovered?: boolean;
  strokeScale?: number;
  onHover?: (placement: Placement | null) => void;
}

export function getPlacementTransform(
  geom: DieLineGeometry,
  p: Placement
): string {
  const flipY = Boolean(p.flipY);
  if (p.rotation === 0) {
    return flipY
      ? `translate(${p.x} ${p.y + geom.height}) scale(1 -1)`
      : `translate(${p.x} ${p.y})`;
  }
  if (p.rotation === 90) {
    return flipY
      ? `translate(${p.x} ${p.y}) rotate(90) scale(1 -1)`
      : `translate(${p.x + geom.height} ${p.y}) rotate(90)`;
  }
  if (p.rotation === 180) {
    return flipY
      ? `translate(${p.x + geom.width} ${p.y}) rotate(180) scale(1 -1)`
      : `translate(${p.x + geom.width} ${p.y + geom.height}) rotate(180)`;
  }
  return flipY
    ? `translate(${p.x + geom.height} ${p.y + geom.width}) rotate(270) scale(1 -1)`
    : `translate(${p.x} ${p.y + geom.width}) rotate(270)`;
}

export function buildPathsFromGeometry(geom: DieLineGeometry): BlankPathSet {
  const outlinePoints = geom.outline.map((pt) => `${pt.x},${pt.y}`).join(' ');
  const cutParts: string[] = [];
  const creaseParts: string[] = [];

  for (const s of geom.segments) {
    const cmd = `M${s.x1} ${s.y1}L${s.x2} ${s.y2}`;
    if (s.kind === 'cut') cutParts.push(cmd);
    else creaseParts.push(cmd);
  }

  return {
    outlinePoints,
    cutPathD: cutParts.join(' '),
    creasePathD: creaseParts.join(' '),
  };
}

export function buildVariantPathMap(geom: DieLineGeometry): VariantPathMap {
  const stdLeft =
    geom.glueSide === 'left' ? geom : generateDieLine(geom.params, 'back', 'left');
  const stdRight =
    geom.glueSide === 'right' ? geom : generateDieLine(geom.params, 'back', 'right');
  const frontLeft = generateDieLine(geom.params, 'front', 'left');
  const frontRight = generateDieLine(geom.params, 'front', 'right');
  return {
    'standard:left': buildPathsFromGeometry(stdLeft),
    'standard:right': buildPathsFromGeometry(stdRight),
    'front-tuck:left': buildPathsFromGeometry(frontLeft),
    'front-tuck:right': buildPathsFromGeometry(frontRight),
  };
}

export const PlacedBlankSVG: React.FC<PlacedBlankSVGProps> = ({
  geom,
  placement,
  outlinePoints,
  cutPathD,
  creasePathD,
  variantPaths,
  colorByRotation,
  showNumbers,
  isHovered = false,
  strokeScale = 1,
  onHover,
}) => {
  const transform = getPlacementTransform(geom, placement);
  const glueSide: GlueSide = placement.glueSide ?? 'left';
  const key = `${placement.variant ?? 'standard'}:${glueSide}`;
  const resolved = variantPaths?.[key];
  const activeOutline = resolved ? resolved.outlinePoints : outlinePoints;
  const activeCut = resolved ? resolved.cutPathD : cutPathD;
  const activeCrease = resolved ? resolved.creasePathD : creasePathD;

  let fill = '#FFFFFF';
  let fillOpacity = 0.92;

  if (colorByRotation) {
    if (placement.zone === 'filler') {
      fill = '#FEF3C7'; // Soft amber tint for 90°/270° residual filler pieces
      fillOpacity = 0.85;
    } else if (
      placement.flipY ||
      placement.rotation === 180 ||
      placement.rotation === 270
    ) {
      fill = '#D1FAE5'; // Soft emerald tint for interlocked / head-to-head pieces
      fillOpacity = 0.78;
    } else {
      fill = '#DBEAFE'; // Soft cobalt tint for 0°/90° primary pieces
      fillOpacity = 0.65;
    }
  }

  if (isHovered) {
    fill = '#BFDBFE';
    fillOpacity = 0.95;
  }

  const cx = placement.x + placement.w / 2;
  const cy = placement.y + placement.h / 2;
  const labelSize = Math.max(8, Math.min(18, Math.min(placement.w, placement.h) * 0.12));
  const orientationLabel = placement.flipY
    ? placement.rotation === 0
      ? 'معکوس'
      : `${placement.rotation}° معکوس`
    : `${placement.rotation}°`;

  return (
    <g
      onMouseEnter={onHover ? () => onHover(placement) : undefined}
      onMouseLeave={onHover ? () => onHover(null) : undefined}
      className={onHover ? 'cursor-pointer' : undefined}
    >
      <g transform={transform}>
        <polygon
          points={activeOutline}
          fill={fill}
          fillOpacity={fillOpacity}
        />
        <path
          d={activeCrease}
          fill="none"
          stroke="#059669"
          strokeWidth={1.1 * strokeScale}
          strokeDasharray={`${4 * strokeScale} ${2.5 * strokeScale}`}
          strokeLinecap="round"
        />
        <path
          d={activeCut}
          fill="none"
          stroke={isHovered ? '#1D4ED8' : '#DC2626'}
          strokeWidth={(isHovered ? 2.2 : 1.45) * strokeScale}
          strokeLinecap="round"
        />
      </g>

      {showNumbers && (
        <g className="pointer-events-none select-none">
          <text
            x={cx}
            y={cy - labelSize * 0.15}
            textAnchor="middle"
            dominantBaseline="central"
            fill="#0F172A"
            fontSize={labelSize}
            fontWeight="700"
            fontFamily="JetBrains Mono, monospace"
          >
            {placement.id}
          </text>
          <text
            x={cx}
            y={cy + labelSize * 0.95}
            textAnchor="middle"
            dominantBaseline="central"
            fill="#475569"
            fontSize={labelSize * (placement.flipY ? 0.64 : 0.72)}
            fontWeight="600"
            fontFamily={
              placement.flipY
                ? 'Vazirmatn, sans-serif'
                : 'JetBrains Mono, monospace'
            }
            direction={placement.flipY ? 'rtl' : 'ltr'}
          >
            {orientationLabel}
          </text>
        </g>
      )}
    </g>
  );
};
