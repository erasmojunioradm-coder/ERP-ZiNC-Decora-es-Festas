import {useQuery, useQueryClient} from '@tanstack/react-query';
import {normalizeCategoryPrefix, type CatalogCategoryKind} from '@zinc/shared';
import {Edit3, FolderTree, Plus, Trash2, X} from 'lucide-react';
import {useState, type FormEvent} from 'react';
import {ConfirmDialog, FormField, useToast} from '../ui/index.js';
import {apiFetch, ApiClientError} from '../../lib/api.js';
import type {CatalogCategoryItem} from './catalog-types.js';

interface CatalogCategoriesModalProps {
  open: boolean;
  kind: CatalogCategoryKind;
  onClose: () => void;
}

const COLOR_SWATCHES = ['#7C3AED', '#EC4899', '#2563EB', '#0D9488', '#D97706', '#475569'];

const inputCls =
  'min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white';

export function CatalogCategoriesModal({open, kind, onClose}: CatalogCategoriesModalProps) {
  const {showToast} = useToast();
  const queryClient = useQueryClient();

  const [editingId, setEditingId] = useState<string>('');
  const [parentId, setParentId] = useState<string>('');
  const [name, setName] = useState<string>('');
  const [codePrefix, setCodePrefix] = useState<string>('');
  const [colorHex, setColorHex] = useState<string>('#7C3AED');
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<CatalogCategoryItem | null>(null);

  const categoriesQuery = useQuery({
    queryKey: ['catalog-categories', kind],
    queryFn: () => apiFetch<{items: CatalogCategoryItem[]}>(`/api/v1/catalog/categories?kind=${kind}`),
    enabled: open,
  });

  if (!open) return null;

  const categories = categoriesQuery.data?.items ?? [];
  const rootCategories = categories.filter((c) => !c.parentId);

  const resetForm = () => {
    setEditingId('');
    setParentId('');
    setName('');
    setCodePrefix('');
    setColorHex('#7C3AED');
  };

  const handleEdit = (cat: CatalogCategoryItem) => {
    setEditingId(cat.id);
    setParentId(cat.parentId ?? '');
    setName(cat.name);
    setCodePrefix(cat.codePrefix);
    setColorHex(cat.colorHex || '#7C3AED');
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    try {
      const payload = {
        kind,
        parentId: parentId || null,
        name: name.trim(),
        codePrefix: codePrefix.trim() || normalizeCategoryPrefix(name, 'ACE'),
        iconName: kind === 'RENTAL' ? 'Sparkles' : kind === 'SERVICE' ? 'Wrench' : 'Package',
        colorHex,
      };
      if (editingId) {
        await apiFetch(`/api/v1/catalog/categories/${editingId}`, {
          method: 'PUT',
          body: payload,
        });
        showToast({title: 'Categoria atualizada', tone: 'success'});
      } else {
        await apiFetch('/api/v1/catalog/categories', {
          method: 'POST',
          body: payload,
        });
        showToast({title: 'Categoria cadastrada', tone: 'success'});
      }
      resetForm();
      await queryClient.invalidateQueries({queryKey: ['catalog-categories']});
    } catch (err) {
      showToast({
        title: 'Erro ao salvar categoria',
        description: err instanceof ApiClientError ? err.message : 'Verifique os dados.',
        tone: 'error',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      await apiFetch(`/api/v1/catalog/categories/${deleteTarget.id}`, {method: 'DELETE'});
      showToast({title: 'Categoria inativada', tone: 'info'});
      setDeleteTarget(null);
      await queryClient.invalidateQueries({queryKey: ['catalog-categories']});
    } catch (err) {
      showToast({
        title: 'Erro ao inativar categoria',
        description: err instanceof ApiClientError ? err.message : 'Tente novamente.',
        tone: 'error',
      });
    }
  };

  const kindLabel =
    kind === 'PRODUCT' ? 'Produtos de Venda' : kind === 'RENTAL' ? 'Acervo de Locação' : 'Serviços';

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
    >
      <div className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300">
              <FolderTree className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                Categorias e Subcategorias — {kindLabel}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Defina o prefixo patrimonial (ex.: ARC para Arcos, CIL para Cilindros) e a cor visual.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-12">
          <FormField label="Nome da categoria" required className="sm:col-span-5">
            <input
              type="text"
              required
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (!editingId && !codePrefix) {
                  // Apenas prévia visual automática no placeholder
                }
              }}
              placeholder={kind === 'RENTAL' ? 'Ex.: Arcos e Painéis' : 'Ex.: Balões e Látex'}
              className={inputCls}
            />
          </FormField>

          <FormField label="Categoria pai (se subcategoria)" className="sm:col-span-4">
            <select
              value={parentId}
              onChange={(e) => setParentId(e.target.value)}
              className={inputCls}
            >
              <option value="">Categoria principal</option>
              {rootCategories
                .filter((c) => c.id !== editingId)
                .map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.name}
                  </option>
                ))}
            </select>
          </FormField>

          <FormField label="Prefixo" hint="Até 4 letras" className="sm:col-span-3">
            <input
              type="text"
              maxLength={4}
              value={codePrefix}
              onChange={(e) => setCodePrefix(e.target.value.toUpperCase())}
              placeholder={normalizeCategoryPrefix(name || 'ACE', 'ACE')}
              className={`${inputCls} font-mono uppercase`}
            />
          </FormField>

          <div className="flex flex-wrap items-center justify-between gap-3 sm:col-span-12">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">Cor:</span>
              {COLOR_SWATCHES.map((swatch) => (
                <button
                  key={swatch}
                  type="button"
                  onClick={() => setColorHex(swatch)}
                  aria-label={`Selecionar cor ${swatch}`}
                  className={`h-7 w-7 rounded-full border-2 cursor-pointer ${
                    colorHex === swatch ? 'border-slate-900 scale-110 dark:border-white' : 'border-transparent'
                  }`}
                  style={{backgroundColor: swatch}}
                />
              ))}
            </div>

            <div className="flex items-center gap-2">
              {editingId && (
                <button
                  type="button"
                  onClick={resetForm}
                  className="min-h-[40px] rounded-xl border border-slate-200 px-3.5 text-xs font-semibold text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 cursor-pointer"
                >
                  Cancelar edição
                </button>
              )}
              <button
                type="submit"
                disabled={saving}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-violet-600 px-4 text-xs font-semibold text-white hover:bg-violet-700 disabled:opacity-60 cursor-pointer"
              >
                <Plus className="h-4 w-4" />
                <span>{editingId ? 'Atualizar categoria' : 'Adicionar categoria'}</span>
              </button>
            </div>
          </div>
        </form>

        <div className="mt-6 space-y-2 border-t border-slate-200 pt-4 dark:border-slate-800">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Categorias cadastradas ({categories.length})
          </h3>
          {categories.length === 0 ? (
            <p className="rounded-xl border border-dashed border-slate-200 p-4 text-center text-xs text-slate-500 dark:border-slate-800">
              Nenhuma categoria cadastrada ainda para {kindLabel}.
            </p>
          ) : (
            <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
              {categories.map((cat) => (
                <div key={cat.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                  <div className="flex min-w-0 items-center gap-3">
                    <span
                      className="h-3.5 w-3.5 shrink-0 rounded-full"
                      style={{backgroundColor: cat.colorHex || '#7C3AED'}}
                    />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                        {cat.parent ? `${cat.parent.name} → ` : ''}
                        {cat.name}
                      </p>
                      <p className="font-mono text-[11px] text-slate-500">
                        Prefixo: {cat.codePrefix}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => handleEdit(cat)}
                      className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-violet-700 dark:hover:bg-slate-800 cursor-pointer"
                      aria-label={`Editar ${cat.name}`}
                    >
                      <Edit3 className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(cat)}
                      className="rounded-lg p-1.5 text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/60 cursor-pointer"
                      aria-label={`Inativar ${cat.name}`}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Inativar categoria"
        description={`Deseja inativar a categoria "${deleteTarget?.name ?? ''}"? Os itens vinculados permanecerão salvos no sistema.`}
        confirmLabel="Inativar"
        danger
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
