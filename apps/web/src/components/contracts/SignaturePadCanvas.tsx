import {Eraser} from 'lucide-react';
import {useEffect, useRef, useState, type PointerEvent} from 'react';

interface SignaturePadCanvasProps {
  onChange: (dataUrl: string | null) => void;
  disabled?: boolean;
  height?: number;
}

export function SignaturePadCanvas({
  onChange,
  disabled = false,
  height = 170,
}: SignaturePadCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [drawing, setDrawing] = useState(false);
  const [hasStroke, setHasStroke] = useState(false);

  const resetCanvas = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    setHasStroke(false);
    onChange(null);
  };

  useEffect(() => {
    resetCanvas();
  }, []);

  const getCoords = (e: PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / Math.max(1, rect.width);
    const scaleY = canvas.height / Math.max(1, rect.height);
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    };
  };

  const handlePointerDown = (e: PointerEvent<HTMLCanvasElement>) => {
    if (disabled) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    canvas.setPointerCapture(e.pointerId);
    const pt = getCoords(e);
    ctx.strokeStyle = '#0F172A';
    ctx.lineWidth = 2.6;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(pt.x, pt.y);
    setDrawing(true);
  };

  const handlePointerMove = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!drawing || disabled) return;
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    const pt = getCoords(e);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
    setHasStroke(true);
  };

  const handlePointerUp = () => {
    if (!drawing) return;
    setDrawing(false);
    const canvas = canvasRef.current;
    if (canvas && hasStroke) {
      onChange(canvas.toDataURL('image/png'));
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
          Assinatura do cliente (use mouse, caneta ou dedo na tela)
        </span>
        <button
          type="button"
          onClick={resetCanvas}
          disabled={disabled}
          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 cursor-pointer"
        >
          <Eraser className="h-3.5 w-3.5" />
          Limpar quadro
        </button>
      </div>
      <div className="overflow-hidden rounded-xl border-2 border-dashed border-slate-300 bg-white dark:border-slate-700">
        <canvas
          ref={canvasRef}
          width={640}
          height={height}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          className="block w-full touch-none select-none cursor-crosshair bg-white"
          style={{height: `${height}px`}}
        />
      </div>
      <p className="text-[11px] text-slate-500 dark:text-slate-400">
        {hasStroke
          ? 'Assinatura capturada e pronta para carimbo no PDF.'
          : 'Desenhe sua rubrica ou assinatura completa acima.'}
      </p>
    </div>
  );
}
