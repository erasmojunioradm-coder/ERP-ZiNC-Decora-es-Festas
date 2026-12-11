import {useQuery, useQueryClient} from '@tanstack/react-query';
import {
  ATTACHMENT_CATEGORY_LABELS,
  formatDateTimeBR,
  type AttachmentCategory,
} from '@zinc/shared';
import {Download, Eye, FileText, Image as ImageIcon, Paperclip, Trash2, Upload, X} from 'lucide-react';
import {useEffect, useState, type ChangeEvent} from 'react';
import {useToast} from '../ui/index.js';
import {apiFetch, ApiClientError, fetchAuthenticatedBlob} from '../../lib/api.js';

export interface AttachmentItem {
  id: string;
  entityType: string;
  entityId: string;
  category: AttachmentCategory;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  thumbnailDataUrl: string | null;
  notes: string | null;
  uploadedByName: string | null;
  createdAt: string;
  contentUrl: string;
}

const MAX_PDF_BYTES = 5 * 1024 * 1024;

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

async function compressImageForUpload(
  file: File,
): Promise<{dataBase64: string; mimeType: string; thumbnailDataUrl: string}> {
  const originalDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Não foi possível ler a imagem selecionada.'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Arquivo de imagem inválido ou corrompido.'));
    image.src = originalDataUrl;
  });

  // Redimensionar para no máximo 1600px preservando legibilidade com tamanho compacto
  const maxSide = 1600;
  const scale = Math.min(1, maxSide / Math.max(img.width || 1, img.height || 1));
  const width = Math.max(1, Math.round(img.width * scale));
  const height = Math.max(1, Math.round(img.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Navegador sem suporte a compressão de imagem.');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);

  const outputMime = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
  let compressedDataUrl = canvas.toDataURL(outputMime, 0.84);
  if (compressedDataUrl.length > 3_600_000) {
    compressedDataUrl = canvas.toDataURL('image/jpeg', 0.72);
  }

  // Miniatura leve (180px) para listagem instantânea
  const thumbScale = Math.min(1, 180 / Math.max(img.width || 1, img.height || 1));
  const thumbCanvas = document.createElement('canvas');
  thumbCanvas.width = Math.max(1, Math.round(img.width * thumbScale));
  thumbCanvas.height = Math.max(1, Math.round(img.height * thumbScale));
  const thumbCtx = thumbCanvas.getContext('2d');
  if (thumbCtx) {
    thumbCtx.fillStyle = '#ffffff';
    thumbCtx.fillRect(0, 0, thumbCanvas.width, thumbCanvas.height);
    thumbCtx.drawImage(img, 0, 0, thumbCanvas.width, thumbCanvas.height);
  }
  const thumbnailDataUrl = thumbCanvas.toDataURL('image/jpeg', 0.75);

  return {
    dataBase64: compressedDataUrl,
    mimeType: compressedDataUrl.startsWith('data:image/png') ? 'image/png' : 'image/jpeg',
    thumbnailDataUrl,
  };
}

export function AttachmentsPanel({
  entityType,
  entityId,
  canEdit = true,
  defaultCategory = 'DOCUMENT',
  title = 'Anexos e Comprovantes',
}: {
  entityType: string;
  entityId: string;
  canEdit?: boolean;
  defaultCategory?: AttachmentCategory;
  title?: string;
}) {
  const {showToast} = useToast();
  const queryClient = useQueryClient();

  const [category, setCategory] = useState<AttachmentCategory>(defaultCategory);
  const [notes, setNotes] = useState('');
  const [uploading, setUploading] = useState(false);
  const [previewItem, setPreviewItem] = useState<AttachmentItem | null>(null);
  const [previewBlobUrl, setPreviewBlobUrl] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  const attachmentsQuery = useQuery({
    queryKey: ['attachments', entityType, entityId],
    enabled: Boolean(entityId),
    queryFn: () =>
      apiFetch<{attachments: AttachmentItem[]}>(
        `/api/v1/attachments?entityType=${encodeURIComponent(entityType)}&entityId=${encodeURIComponent(entityId)}`,
      ),
  });

  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | null = null;

    if (!previewItem) {
      setPreviewBlobUrl(null);
      return;
    }

    setPreviewLoading(true);
    void fetchAuthenticatedBlob(previewItem.contentUrl)
      .then((blob) => {
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setPreviewBlobUrl(objectUrl);
      })
      .catch((err) => {
        if (!cancelled) {
          showToast({
            title: 'Não foi possível abrir o anexo',
            description: err instanceof Error ? err.message : 'Erro desconhecido.',
            tone: 'error',
          });
        }
      })
      .finally(() => {
        if (!cancelled) setPreviewLoading(false);
      });

    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [previewItem, showToast]);

  const handleFileSelected = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    const isImage = file.type.startsWith('image/');

    if (!isPdf && !isImage) {
      showToast({
        title: 'Formato não aceito',
        description: 'Envie imagens (JPG, PNG, WebP) ou documentos em PDF.',
        tone: 'error',
      });
      return;
    }

    setUploading(true);
    try {
      let payload: {
        mimeType: string;
        dataBase64: string;
        thumbnailDataUrl: string | null;
      };

      if (isPdf) {
        if (file.size > MAX_PDF_BYTES) {
          throw new Error('O PDF selecionado ultrapassa o limite de 5 MB.');
        }
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(new Error('Falha ao ler o arquivo PDF.'));
          reader.readAsDataURL(file);
        });
        payload = {
          mimeType: 'application/pdf',
          dataBase64: dataUrl,
          thumbnailDataUrl: null,
        };
      } else {
        const compressed = await compressImageForUpload(file);
        payload = {
          mimeType: compressed.mimeType,
          dataBase64: compressed.dataBase64,
          thumbnailDataUrl: compressed.thumbnailDataUrl,
        };
      }

      await apiFetch('/api/v1/attachments', {
        method: 'POST',
        body: {
          entityType,
          entityId,
          category,
          fileName: file.name,
          mimeType: payload.mimeType,
          dataBase64: payload.dataBase64,
          thumbnailDataUrl: payload.thumbnailDataUrl,
          notes: notes.trim() || null,
        },
      });

      setNotes('');
      await queryClient.invalidateQueries({queryKey: ['attachments', entityType, entityId]});
      showToast({
        title: 'Anexo salvo com sucesso',
        description: file.name,
        tone: 'success',
      });
    } catch (err) {
      showToast({
        title: 'Falha ao enviar anexo',
        description:
          err instanceof ApiClientError || err instanceof Error
            ? err.message
            : 'Erro ao enviar arquivo.',
        tone: 'error',
      });
    } finally {
      setUploading(false);
    }
  };

  const handleDownload = async (item: AttachmentItem) => {
    try {
      const blob = await fetchAuthenticatedBlob(item.contentUrl);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = item.fileName;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
    } catch (err) {
      showToast({
        title: 'Erro ao baixar anexo',
        description: err instanceof Error ? err.message : 'Falha desconhecida.',
        tone: 'error',
      });
    }
  };

  const handleDelete = async (item: AttachmentItem) => {
    try {
      await apiFetch(`/api/v1/attachments/${item.id}`, {method: 'DELETE'});
      await queryClient.invalidateQueries({queryKey: ['attachments', entityType, entityId]});
      if (previewItem?.id === item.id) setPreviewItem(null);
      showToast({
        title: 'Anexo excluído',
        description: item.fileName,
        tone: 'success',
      });
    } catch (err) {
      showToast({
        title: 'Não foi possível excluir',
        description: err instanceof ApiClientError ? err.message : 'Erro desconhecido.',
        tone: 'error',
      });
    }
  };

  const items = attachmentsQuery.data?.attachments ?? [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Paperclip className="h-4 w-4 text-violet-600" />
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">{title}</h3>
          <span className="rounded-lg bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
            {items.length}
          </span>
        </div>
        <span className="text-xs text-slate-500 dark:text-slate-400">
          Fotos (comprimidas automaticamente) ou PDF até 5 MB
        </span>
      </div>

      {canEdit && (
        <div className="grid grid-cols-1 gap-3 rounded-2xl border border-dashed border-violet-300 bg-violet-50/40 p-4 md:grid-cols-[1fr_1fr_auto] dark:border-violet-800 dark:bg-violet-950/20">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Tipo do anexo
            </label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as AttachmentCategory)}
              className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 text-xs font-medium text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            >
              {(Object.keys(ATTACHMENT_CATEGORY_LABELS) as AttachmentCategory[]).map((cat) => (
                <option key={cat} value={cat}>
                  {ATTACHMENT_CATEGORY_LABELS[cat]}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Descrição rápida (opcional)
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Ex.: Frente do RG, Comprovante Pix..."
              className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            />
          </div>

          <div className="flex items-end">
            <label
              className={`inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-bold text-white transition-colors ${
                uploading
                  ? 'cursor-not-allowed bg-violet-400'
                  : 'cursor-pointer bg-violet-600 hover:bg-violet-700'
              }`}
            >
              <Upload className="h-4 w-4" />
              <span>{uploading ? 'Enviando...' : 'Anexar foto ou PDF'}</span>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp,application/pdf"
                disabled={uploading}
                onChange={(e) => void handleFileSelected(e)}
                className="hidden"
              />
            </label>
          </div>
        </div>
      )}

      {attachmentsQuery.isLoading ? (
        <p className="text-xs text-slate-500">Carregando anexos...</p>
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 text-center text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-400">
          Nenhum anexo vinculado a este cadastro ainda.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((item) => (
            <div
              key={item.id}
              className="flex flex-col justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-3 shadow-2xs dark:border-slate-800 dark:bg-slate-900"
            >
              <div className="flex items-start gap-3">
                {item.thumbnailDataUrl ? (
                  <img
                    src={item.thumbnailDataUrl}
                    alt={item.fileName}
                    className="h-14 w-14 shrink-0 rounded-xl border border-slate-200 object-cover dark:border-slate-700"
                  />
                ) : (
                  <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-rose-50 text-rose-600 dark:bg-rose-950/40 dark:text-rose-400">
                    {item.mimeType === 'application/pdf' ? (
                      <FileText className="h-6 w-6" />
                    ) : (
                      <ImageIcon className="h-6 w-6" />
                    )}
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-bold text-slate-900 dark:text-white">
                    {item.fileName}
                  </p>
                  <p className="text-[11px] font-medium text-violet-600 dark:text-violet-400">
                    {ATTACHMENT_CATEGORY_LABELS[item.category] ?? item.category}
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                    {formatBytes(item.sizeBytes)} · {formatDateTimeBR(item.createdAt)}
                  </p>
                  {item.notes && (
                    <p className="mt-1 truncate text-[11px] text-slate-600 dark:text-slate-300">
                      {item.notes}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex items-center justify-end gap-1.5 border-t border-slate-100 pt-2 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setPreviewItem(item)}
                  className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <Eye className="h-3.5 w-3.5" />
                  Visualizar
                </button>
                <button
                  type="button"
                  onClick={() => void handleDownload(item)}
                  className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" />
                  Baixar
                </button>
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => void handleDelete(item)}
                    className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-rose-200 px-2.5 text-xs font-semibold text-rose-700 hover:bg-rose-50 dark:border-rose-900 dark:text-rose-300 dark:hover:bg-rose-950/40 cursor-pointer"
                    aria-label={`Excluir ${item.fileName}`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Modal de visualização */}
      {previewItem && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4"
        >
          <div className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
              <div className="min-w-0">
                <p className="truncate text-sm font-bold text-slate-900 dark:text-white">
                  {previewItem.fileName}
                </p>
                <p className="text-xs text-slate-500">
                  {ATTACHMENT_CATEGORY_LABELS[previewItem.category] ?? previewItem.category} ·{' '}
                  {formatBytes(previewItem.sizeBytes)}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleDownload(previewItem)}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" />
                  Baixar
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewItem(null)}
                  className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 cursor-pointer"
                  aria-label="Fechar visualização"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-auto bg-slate-100 p-4 dark:bg-slate-950">
              {previewLoading || !previewBlobUrl ? (
                <div className="flex h-64 items-center justify-center text-sm text-slate-500">
                  Carregando visualização segura...
                </div>
              ) : previewItem.mimeType === 'application/pdf' ? (
                <iframe
                  title={previewItem.fileName}
                  src={previewBlobUrl}
                  className="h-[68vh] w-full rounded-xl border border-slate-200 bg-white dark:border-slate-800"
                />
              ) : (
                <div className="flex justify-center">
                  <img
                    src={previewBlobUrl}
                    alt={previewItem.fileName}
                    className="max-h-[68vh] rounded-xl object-contain shadow-sm"
                  />
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
