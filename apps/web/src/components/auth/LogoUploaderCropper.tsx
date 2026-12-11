import {Crop, Trash2, Upload} from 'lucide-react';
import {useEffect, useRef, useState} from 'react';

export function LogoUploaderCropper({
  value,
  onChange,
  label = 'Logotipo da ZiNC Decorações & Festas',
  aspect = 'wide',
}: {
  value?: string | null;
  onChange: (dataUrl: string | null) => void;
  label?: string;
  aspect?: 'wide' | 'square';
}) {
  const [sourceImg, setSourceImg] = useState<HTMLImageElement | null>(null);
  const [zoom, setZoom] = useState(1);
  const [offsetX, setOffsetX] = useState(0);
  const [offsetY, setOffsetY] = useState(0);
  const [cropError, setCropError] = useState<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const outWidth = aspect === 'wide' ? 360 : 220;
  const outHeight = aspect === 'wide' ? 160 : 220;

  useEffect(() => {
    if (!sourceImg || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, outWidth, outHeight);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, outWidth, outHeight);

    const baseScale = Math.max(outWidth / sourceImg.width, outHeight / sourceImg.height);
    const drawScale = baseScale * zoom;
    const drawW = sourceImg.width * drawScale;
    const drawH = sourceImg.height * drawScale;

    const maxPanX = Math.max(0, (drawW - outWidth) / 2);
    const maxPanY = Math.max(0, (drawH - outHeight) / 2);

    const x = (outWidth - drawW) / 2 + (offsetX / 100) * maxPanX;
    const y = (outHeight - drawH) / 2 + (offsetY / 100) * maxPanY;

    ctx.drawImage(sourceImg, x, y, drawW, drawH);
  }, [sourceImg, zoom, offsetX, offsetY, outWidth, outHeight]);

  const handleFileSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    setCropError(null);
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setCropError('Selecione uma imagem PNG, JPG ou WebP.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        setSourceImg(img);
        setZoom(1);
        setOffsetX(0);
        setOffsetY(0);
      };
      img.onerror = () => setCropError('Não foi possível ler a imagem selecionada.');
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  };

  const applyCrop = () => {
    if (!canvasRef.current) return;
    const dataUrl = canvasRef.current.toDataURL('image/png');
    onChange(dataUrl);
    setSourceImg(null);
  };

  return (
    <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/60">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">{label}</p>
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={handleFileSelected}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
          >
            <Upload className="h-3.5 w-3.5 text-violet-600" />
            Escolher imagem
          </button>
          {value && (
            <button
              type="button"
              onClick={() => {
                setSourceImg(null);
                onChange(null);
              }}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-rose-200 bg-white px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50 dark:border-rose-900 dark:bg-slate-900 dark:text-rose-300 cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Remover
            </button>
          )}
        </div>
      </div>

      {cropError && <p className="text-xs text-rose-600">{cropError}</p>}

      {sourceImg ? (
        <div className="space-y-3 rounded-xl border border-violet-200 bg-white p-3 dark:border-violet-900 dark:bg-slate-900">
          <p className="text-xs font-medium text-violet-700 dark:text-violet-300">
            Ajuste o recorte e clique em Aplicar recorte:
          </p>
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
            <canvas
              ref={canvasRef}
              width={outWidth}
              height={outHeight}
              className="max-w-full rounded-xl border border-slate-200 bg-white shadow-xs dark:border-slate-700"
            />
            <div className="flex-1 space-y-2.5 text-xs">
              <label className="block space-y-1">
                <span className="font-medium text-slate-600 dark:text-slate-300">
                  Zoom ({zoom.toFixed(1)}x)
                </span>
                <input
                  type="range"
                  min={1}
                  max={2.5}
                  step={0.1}
                  value={zoom}
                  onChange={(e) => setZoom(Number(e.target.value))}
                  className="w-full accent-violet-600"
                />
              </label>
              <label className="block space-y-1">
                <span className="font-medium text-slate-600 dark:text-slate-300">
                  Posição horizontal
                </span>
                <input
                  type="range"
                  min={-100}
                  max={100}
                  value={offsetX}
                  onChange={(e) => setOffsetX(Number(e.target.value))}
                  className="w-full accent-violet-600"
                />
              </label>
              <label className="block space-y-1">
                <span className="font-medium text-slate-600 dark:text-slate-300">
                  Posição vertical
                </span>
                <input
                  type="range"
                  min={-100}
                  max={100}
                  value={offsetY}
                  onChange={(e) => setOffsetY(Number(e.target.value))}
                  className="w-full accent-violet-600"
                />
              </label>
              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={applyCrop}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-violet-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-violet-700 cursor-pointer"
                >
                  <Crop className="h-3.5 w-3.5" />
                  Aplicar recorte
                </button>
                <button
                  type="button"
                  onClick={() => setSourceImg(null)}
                  className="min-h-[38px] rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 cursor-pointer"
                >
                  Cancelar
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : value ? (
        <div className="flex items-center gap-4">
          <img
            src={value}
            alt="Prévia do logotipo"
            className={`rounded-xl border border-slate-200 bg-white object-contain p-1.5 dark:border-slate-700 ${
              aspect === 'wide' ? 'h-20 w-44' : 'h-20 w-20 rounded-full object-cover'
            }`}
          />
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Prévia pronta para exibição em recibos, orçamentos e contratos da loja.
          </p>
        </div>
      ) : (
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Nenhuma imagem selecionada. Você pode enviar e recortar uma foto do seu computador mesmo
          offline.
        </p>
      )}
    </div>
  );
}
