import {encodeCode128Pattern, generateQrMatrix} from '@zinc/shared';
import {useMemo} from 'react';

export function Code128BarcodeSvg({
  value,
  height = 42,
  showText = true,
}: {
  value: string;
  height?: number;
  showText?: boolean;
}) {
  const encoded = useMemo(() => encodeCode128Pattern(value), [value]);

  const barRects = useMemo(() => {
    const rects: Array<{x: number; w: number}> = [];
    let start = -1;
    for (let i = 0; i <= encoded.bars.length; i++) {
      const bit = i < encoded.bars.length ? encoded.bars[i] : 0;
      if (bit === 1 && start === -1) {
        start = i;
      } else if (bit === 0 && start !== -1) {
        rects.push({x: start, w: i - start});
        start = -1;
      }
    }
    return rects;
  }, [encoded]);

  return (
    <div className="inline-flex flex-col items-center rounded-xl border border-slate-200 bg-white px-3 py-2 text-slate-900">
      <svg
        viewBox={`0 0 ${encoded.totalModules} ${height}`}
        className="h-10 w-full max-w-[200px]"
        shapeRendering="crispEdges"
        role="img"
        aria-label={`Código de barras ${encoded.text}`}
      >
        <rect x={0} y={0} width={encoded.totalModules} height={height} fill="#FFFFFF" />
        {barRects.map((r, idx) => (
          <rect key={idx} x={r.x} y={0} width={r.w} height={height} fill="#0F172A" />
        ))}
      </svg>
      {showText && (
        <span className="mt-1 font-mono text-[11px] font-semibold tracking-wider text-slate-700">
          {encoded.text}
        </span>
      )}
    </div>
  );
}

export function QrCodeSvg({value, size = 84}: {value: string; size?: number}) {
  const qr = useMemo(() => generateQrMatrix(value), [value]);

  return (
    <div className="inline-flex flex-col items-center rounded-xl border border-slate-200 bg-white p-2">
      <svg
        width={size}
        height={size}
        viewBox={`-2 -2 ${qr.size + 4} ${qr.size + 4}`}
        shapeRendering="crispEdges"
        role="img"
        aria-label={`QR Code ${value}`}
      >
        <rect x={-2} y={-2} width={qr.size + 4} height={qr.size + 4} fill="#FFFFFF" />
        {qr.modules.map((row, rIdx) =>
          row.map((bit, cIdx) =>
            bit === 1 ? (
              <rect key={`${rIdx}-${cIdx}`} x={cIdx} y={rIdx} width={1} height={1} fill="#0F172A" />
            ) : null,
          ),
        )}
      </svg>
    </div>
  );
}
