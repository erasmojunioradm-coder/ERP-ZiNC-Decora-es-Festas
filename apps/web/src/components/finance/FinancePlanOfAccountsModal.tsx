import {FINANCE_CATEGORY_TYPE_LABELS, type FinanceCategoryType} from '@zinc/shared';
import {FolderTree, Plus, X} from 'lucide-react';
import {useState, type FormEvent} from 'react';
import {apiFetch, ApiClientError} from '../../lib/api.js';
import {FormField, useToast} from '../ui/index.js';
import type {FinanceCategoryItem, FinanceCostCenterItem} from './finance-types.js';

export function FinancePlanOfAccountsModal({
  open,
  costCenters,
  categories,
  canEdit,
  onClose,
  onUpdated,
}: {
  open: boolean;
  costCenters: FinanceCostCenterItem[];
  categories: FinanceCategoryItem[];
  canEdit: boolean;
  onClose: () => void;
  onUpdated: () => void;
}) {
  const {showToast} = useToast();
  const [tab, setTab] = useState<'categories' | 'cost-centers'>('categories');

  const [catCode, setCatCode] = useState('');
  const [catName, setCatName] = useState('');
  const [catType, setCatType] = useState<FinanceCategoryType>('EXPENSE');
  const [ccName, setCcName] = useState('');
  const [ccDescription, setCcDescription] = useState('');
  const [saving, setSaving] = useState(false);

  if (!open) return null;

  const handleCreateCategory = async (e: FormEvent) => {
    e.preventDefault();
    if (!catCode.trim() || !catName.trim()) {
      showToast({title: 'Informe código e nome da categoria', tone: 'warning'});
      return;
    }
    setSaving(true);
    try {
      await apiFetch('/api/v1/finance/categories', {
        method: 'POST',
        body: {code: catCode.trim(), name: catName.trim(), type: catType},
      });
      setCatCode('');
      setCatName('');
      showToast({title: 'Categoria adicionada ao plano de contas', tone: 'success'});
      onUpdated();
    } catch (err) {
      showToast({
        title: 'Erro ao criar categoria',
        description: err instanceof ApiClientError ? err.message : 'Verifique os dados.',
        tone: 'error',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleCreateCostCenter = async (e: FormEvent) => {
    e.preventDefault();
    if (!ccName.trim()) {
      showToast({title: 'Informe o nome do centro de custo', tone: 'warning'});
      return;
    }
    setSaving(true);
    try {
      await apiFetch('/api/v1/finance/cost-centers', {
        method: 'POST',
        body: {name: ccName.trim(), description: ccDescription.trim() || null},
      });
      setCcName('');
      setCcDescription('');
      showToast({title: 'Centro de custo criado', tone: 'success'});
      onUpdated();
    } catch (err) {
      showToast({
        title: 'Erro ao criar centro de custo',
        description: err instanceof ApiClientError ? err.message : 'Verifique os dados.',
        tone: 'error',
      });
    } finally {
      setSaving(false);
    }
  };

  const toggleCategoryActive = async (item: FinanceCategoryItem) => {
    try {
      await apiFetch(`/api/v1/finance/categories/${item.id}`, {
        method: 'PATCH',
        body: {active: !item.active},
      });
      onUpdated();
    } catch (err) {
      showToast({
        title: 'Erro ao alterar situação',
        description: err instanceof ApiClientError ? err.message : 'Erro desconhecido.',
        tone: 'error',
      });
    }
  };

  const toggleCostCenterActive = async (item: FinanceCostCenterItem) => {
    try {
      await apiFetch(`/api/v1/finance/cost-centers/${item.id}`, {
        method: 'PATCH',
        body: {active: !item.active},
      });
      onUpdated();
    } catch (err) {
      showToast({
        title: 'Erro ao alterar situação',
        description: err instanceof ApiClientError ? err.message : 'Erro desconhecido.',
        tone: 'error',
      });
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Plano de Contas e Centros de Custo"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
    >
      <div className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <FolderTree className="h-5 w-5 text-violet-600 dark:text-violet-400" />
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Plano de Contas e Centros de Custo
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Classificação simples de receitas, despesas e áreas da loja
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="border-b border-slate-200 px-6 py-3 dark:border-slate-800">
          <div className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-1 dark:border-slate-800 dark:bg-slate-950">
            <button
              type="button"
              onClick={() => setTab('categories')}
              className={`min-h-[36px] rounded-lg px-3.5 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                tab === 'categories'
                  ? 'bg-white text-violet-700 shadow-2xs dark:bg-slate-900 dark:text-violet-300'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
              }`}
            >
              Plano de Contas ({categories.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('cost-centers')}
              className={`min-h-[36px] rounded-lg px-3.5 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                tab === 'cost-centers'
                  ? 'bg-white text-violet-700 shadow-2xs dark:bg-slate-900 dark:text-violet-300'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
              }`}
            >
              Centros de Custo ({costCenters.length})
            </button>
          </div>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-6">
          {tab === 'categories' ? (
            <>
              {canEdit && (
                <form
                  onSubmit={(e) => void handleCreateCategory(e)}
                  className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4 sm:grid-cols-[120px_1fr_180px_auto] dark:border-slate-800 dark:bg-slate-950/60"
                >
                  <FormField label="Código" required>
                    <input
                      type="text"
                      value={catCode}
                      onChange={(e) => setCatCode(e.target.value)}
                      placeholder="Ex.: 2.10"
                      className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-xs text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                  </FormField>
                  <FormField label="Nome da categoria" required>
                    <input
                      type="text"
                      value={catName}
                      onChange={(e) => setCatName(e.target.value)}
                      placeholder="Ex.: Marketing e Anúncios"
                      className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                  </FormField>
                  <FormField label="Natureza" required>
                    <select
                      value={catType}
                      onChange={(e) => setCatType(e.target.value as FinanceCategoryType)}
                      className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-2.5 text-xs text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    >
                      <option value="REVENUE">{FINANCE_CATEGORY_TYPE_LABELS.REVENUE}</option>
                      <option value="EXPENSE">{FINANCE_CATEGORY_TYPE_LABELS.EXPENSE}</option>
                    </select>
                  </FormField>
                  <div className="flex items-end">
                    <button
                      type="submit"
                      disabled={saving}
                      className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl bg-violet-600 px-4 text-xs font-semibold text-white hover:bg-violet-700 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Adicionar
                    </button>
                  </div>
                </form>
              )}

              <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                {categories.map((cat) => (
                  <div
                    key={cat.id}
                    className="flex items-center justify-between gap-4 px-4 py-3 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-bold text-slate-700 dark:text-slate-200">
                          {cat.code}
                        </span>
                        <span className="font-semibold text-slate-900 dark:text-white">
                          {cat.name}
                        </span>
                        <span
                          className={`font-medium ${
                            cat.type === 'REVENUE'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-rose-700 dark:text-rose-400'
                          }`}
                        >
                          · {cat.type === 'REVENUE' ? 'Receita' : 'Despesa'}
                        </span>
                      </div>
                      {cat.description && (
                        <p className="mt-0.5 text-slate-500 dark:text-slate-400">{cat.description}</p>
                      )}
                    </div>
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => void toggleCategoryActive(cat)}
                        className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        {cat.active ? 'Ativa' : 'Inativa'}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </>
          ) : (
            <>
              {canEdit && (
                <form
                  onSubmit={(e) => void handleCreateCostCenter(e)}
                  className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4 sm:grid-cols-[1fr_1fr_auto] dark:border-slate-800 dark:bg-slate-950/60"
                >
                  <FormField label="Nome do centro de custo" required>
                    <input
                      type="text"
                      value={ccName}
                      onChange={(e) => setCcName(e.target.value)}
                      placeholder="Ex.: Oficina de Balões"
                      className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                  </FormField>
                  <FormField label="Descrição rápida">
                    <input
                      type="text"
                      value={ccDescription}
                      onChange={(e) => setCcDescription(e.target.value)}
                      placeholder="Uso interno"
                      className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                  </FormField>
                  <div className="flex items-end">
                    <button
                      type="submit"
                      disabled={saving}
                      className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl bg-violet-600 px-4 text-xs font-semibold text-white hover:bg-violet-700 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Adicionar
                    </button>
                  </div>
                </form>
              )}

              <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                {costCenters.map((cc) => (
                  <div
                    key={cc.id}
                    className="flex items-center justify-between gap-4 px-4 py-3 text-xs"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-slate-900 dark:text-white">{cc.name}</span>
                        <span className="font-mono text-slate-400 dark:text-slate-500">
                          · {cc.code}
                        </span>
                      </div>
                      {cc.description && (
                        <p className="mt-0.5 text-slate-500 dark:text-slate-400">{cc.description}</p>
                      )}
                    </div>
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => void toggleCostCenterActive(cc)}
                        className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        {cc.active ? 'Ativo' : 'Inativo'}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
