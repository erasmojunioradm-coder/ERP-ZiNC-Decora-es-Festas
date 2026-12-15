import {generateQrMatrix} from '@zinc/shared';
import {useMemo} from 'react';

export function PixQrSvg({
  payload,
  size = 180,
  className = '',
}: {
  payload: string;
  size?: number;
  className?: string;
}) {
  const matrix = useMemo(() => generateQrMatrix(payload || 'ZINC'), [payload]);
  const quiet = 2;
  const total = matrix.size + quiet * 2;

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${total} ${total}`}
      shapeRendering="crispEdges"
      role="img"
      aria-label="QR Code Pix"
      className={`rounded-xl border border-slate-200 bg-white p-2 dark:border-slate-700 ${className}`}
    >
      <rect width={total} height={total} fill="#FFFFFF" />
      {matrix.modules.map((row, r) =>
        row.map((val, c) =>
          val === 1 ? (
            <rect
              key={`${r}-${c}`}
              x={c + quiet}
              y={r + quiet}
              width={1}
              height={1}
              fill="#0F172A"
            />
          ) : null,
        ),
      )}
    </svg>
  );
}
