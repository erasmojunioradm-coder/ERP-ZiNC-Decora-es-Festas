import {ArrowLeft, ArrowRight, ImagePlus, Trash2} from 'lucide-react';
import {useId, useState, type ChangeEvent} from 'react';
import {useToast} from '../ui/index.js';
import type {CatalogPhotoItem} from './catalog-types.js';

interface CatalogPhotoManagerProps {
  photos: CatalogPhotoItem[];
  onChange: (next: CatalogPhotoItem[]) => void;
  maxPhotos?: number;
  disabled?: boolean;
}

const ALLOWED_MIME = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp']);

async function compressRasterImage(file: File): Promise<string> {
  if (!ALLOWED_MIME.has(file.type.toLowerCase())) {
    throw new Error('Envie apenas fotos PNG, JPEG ou WebP.');
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Não foi possível ler a imagem selecionada.'));
      el.src = objectUrl;
    });

    const maxSide = 1200;
    const scale = Math.min(1, maxSide / Math.max(img.width || 1, img.height || 1));
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Falha ao processar a imagem no navegador.');
    }
    ctx.drawImage(img, 0, 0, width, height);

    const outMime = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
    let dataUrl = canvas.toDataURL(outMime, 0.82);
    if (dataUrl.length > 2_400_000) {
      dataUrl = canvas.toDataURL('image/jpeg', 0.68);
    }
    if (dataUrl.length > 2_700_000) {
      throw new Error('A foto comprimida ainda excedeu o limite. Tente uma imagem menor.');
    }
    return dataUrl;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function CatalogPhotoManager({
  photos,
  onChange,
  maxPhotos = 8,
  disabled = false,
}: CatalogPhotoManagerProps) {
  const inputId = useId();
  const {showToast} = useToast();
  const [processing, setProcessing] = useState(false);

  const handleSelectFiles = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0) return;

    const remaining = maxPhotos - photos.length;
    if (remaining <= 0) {
      showToast({
        title: `Limite de ${maxPhotos} fotos atingido`,
        tone: 'warning',
      });
      return;
    }

    setProcessing(true);
    try {
      const nextPhotos = [...photos];
      for (const file of files.slice(0, remaining)) {
        const dataUrl = await compressRasterImage(file);
        nextPhotos.push({
          caption: '',
          dataUrl,
          sortOrder: nextPhotos.length,
        });
      }
      onChange(nextPhotos);
    } catch (err) {
      showToast({
        title: 'Não foi possível adicionar a foto',
        description: err instanceof Error ? err.message : 'Formato inválido.',
        tone: 'error',
      });
    } finally {
      setProcessing(false);
    }
  };

  const movePhoto = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= photos.length) return;
    const copy = [...photos];
    const [removed] = copy.splice(index, 1);
    if (!removed) return;
    copy.splice(target, 0, removed);
    onChange(copy.map((item, idx) => ({...item, sortOrder: idx})));
  };

  const removePhoto = (index: number) => {
    onChange(photos.filter((_, idx) => idx !== index).map((item, idx) => ({...item, sortOrder: idx})));
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
            Fotos ({photos.length}/{maxPhotos})
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            A primeira foto aparece como capa no Catálogo Visual. Formatos: JPG, PNG ou WebP.
          </p>
        </div>
        {!disabled && photos.length < maxPhotos && (
          <label
            htmlFor={inputId}
            className={`inline-flex min-h-[38px] cursor-pointer items-center gap-2 rounded-xl border border-violet-300 bg-violet-50 px-3.5 py-2 text-xs font-semibold text-violet-700 hover:bg-violet-100 dark:border-violet-800 dark:bg-violet-950/60 dark:text-violet-300 ${
              processing ? 'opacity-60 pointer-events-none' : ''
            }`}
          >
            <ImagePlus className="h-4 w-4" />
            <span>{processing ? 'Comprimindo...' : 'Adicionar fotos'}</span>
            <input
              id={inputId}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              multiple
              disabled={disabled || processing}
              onChange={(e) => void handleSelectFiles(e)}
              className="sr-only"
            />
          </label>
        )}
      </div>

      {photos.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/70 px-4 py-6 text-center text-xs text-slate-500 dark:border-slate-700 dark:bg-slate-950/40 dark:text-slate-400">
          Nenhuma foto adicionada ainda.
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {photos.map((photo, idx) => (
            <div
              key={`${photo.id ?? 'new'}-${idx}`}
              className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-950"
            >
              <div className="relative aspect-square bg-slate-100 dark:bg-slate-900">
                <img
                  src={photo.dataUrl}
                  alt={photo.caption || `Foto ${idx + 1}`}
                  className="h-full w-full object-cover"
                />
                {idx === 0 && (
                  <span className="absolute left-1.5 top-1.5 rounded-md bg-slate-900/80 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                    Capa
                  </span>
                )}
              </div>
              {!disabled && (
                <div className="flex items-center justify-between gap-1 border-t border-slate-200 px-2 py-1.5 dark:border-slate-800">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => movePhoto(idx, -1)}
                      aria-label="Mover foto para esquerda"
                      className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 disabled:opacity-30 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      <ArrowLeft className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === photos.length - 1}
                      onClick={() => movePhoto(idx, 1)}
                      aria-label="Mover foto para direita"
                      className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 disabled:opacity-30 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => removePhoto(idx)}
                    aria-label="Remover foto"
                    className="rounded-lg p-1 text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/60 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
