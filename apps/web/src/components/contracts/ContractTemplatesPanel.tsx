import {useMutation, useQuery, useQueryClient} from '@tanstack/react-query';
import {
  CONTRACT_CLAUSE_CATEGORY_LABELS,
  CONTRACT_LEGAL_REVIEW_NOTICE,
  CONTRACT_TYPE_LABELS,
  CONTRACT_VARIABLE_CATALOG,
  type ContractClauseCategory,
  type ContractType,
} from '@zinc/shared';
import {AlertTriangle, BookOpen, Check, Edit3, Plus, Sparkles} from 'lucide-react';
import {useRef, useState} from 'react';
import {apiFetch} from '../../lib/api.js';
import {useToast} from '../ui/index.js';
import type {ContractClauseRecord, ContractTemplateRecord} from './contract-types.js';

export function ContractTemplatesPanel({canEdit}: {canEdit: boolean}) {
  const {showToast} = useToast();
  const queryClient = useQueryClient();
  const tplTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  const [selectedTplId, setSelectedTplId] = useState<string | null>(null);
  const [tplName, setTplName] = useState('');
  const [tplType, setTplType] = useState<ContractType>('RENTAL');
  const [tplDesc, setTplDesc] = useState('');
  const [tplBody, setTplBody] = useState('');
  const [tplDefault, setTplDefault] = useState(false);

  const [selectedClauseId, setSelectedClauseId] = useState<string | null>(null);
  const [clTitle, setClTitle] = useState('');
  const [clCategory, setClCategory] = useState<ContractClauseCategory>('GENERAL');
  const [clBody, setClBody] = useState('');

  const templatesQuery = useQuery({
    queryKey: ['contract-templates-list'],
    queryFn: () => apiFetch<{templates: ContractTemplateRecord[]}>('/api/v1/contracts/templates'),
  });

  const clausesQuery = useQuery({
    queryKey: ['contract-clauses-list'],
    queryFn: () => apiFetch<{clauses: ContractClauseRecord[]}>('/api/v1/contracts/clauses'),
  });

  const saveTplMutation = useMutation({
    mutationFn: async () => {
      if (selectedTplId) {
        return apiFetch(`/api/v1/contracts/templates/${selectedTplId}`, {
          method: 'PATCH',
          body: {
            name: tplName,
            contractType: tplType,
            description: tplDesc || null,
            body: tplBody,
            isDefault: tplDefault,
          },
        });
      }
      return apiFetch('/api/v1/contracts/templates', {
        method: 'POST',
        body: {
          name: tplName,
          contractType: tplType,
          description: tplDesc || null,
          body: tplBody,
          isDefault: tplDefault,
        },
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({queryKey: ['contract-templates-list']});
      showToast({title: 'Modelo de contrato salvo', tone: 'success'});
    },
    onError: (err: Error) => {
      showToast({title: 'Erro ao salvar modelo', description: err.message, tone: 'error'});
    },
  });

  const saveClauseMutation = useMutation({
    mutationFn: async () => {
      if (selectedClauseId) {
        return apiFetch(`/api/v1/contracts/clauses/${selectedClauseId}`, {
          method: 'PATCH',
          body: {title: clTitle, category: clCategory, body: clBody},
        });
      }
      return apiFetch('/api/v1/contracts/clauses', {
        method: 'POST',
        body: {title: clTitle, category: clCategory, body: clBody},
      });
    },
    onSuccess: () => {
      setSelectedClauseId(null);
      setClTitle('');
      setClBody('');
      void queryClient.invalidateQueries({queryKey: ['contract-clauses-list']});
      showToast({title: 'Cláusula salva na biblioteca', tone: 'success'});
    },
    onError: (err: Error) => {
      showToast({title: 'Erro ao salvar cláusula', description: err.message, tone: 'error'});
    },
  });

  const loadTemplate = (t: ContractTemplateRecord) => {
    setSelectedTplId(t.id);
    setTplName(t.name);
    setTplType(t.contractType);
    setTplDesc(t.description ?? '');
    setTplBody(t.body);
    setTplDefault(t.isDefault);
  };

  const newTemplate = () => {
    setSelectedTplId(null);
    setTplName('Novo Modelo ZiNC');
    setTplType('RENTAL');
    setTplDesc('');
    setTplBody(
      'CONTRATO - {{contrato.codigo}}\nCONTRATANTE: {{cliente.nome}} ({{cliente.cpf_cnpj}})\nITENS:\n{{itens}}\nPERIODO: {{periodo}}\nTOTAL: {{valor_total}}',
    );
    setTplDefault(false);
  };

  const insertVariable = (placeholder: string) => {
    const el = tplTextareaRef.current;
    if (!el) {
      setTplBody((prev) => `${prev} ${placeholder}`);
      return;
    }
    const start = el.selectionStart ?? tplBody.length;
    const end = el.selectionEnd ?? tplBody.length;
    const next = tplBody.slice(0, start) + placeholder + tplBody.slice(end);
    setTplBody(next);
  };

  const templates = templatesQuery.data?.templates ?? [];
  const clauses = clausesQuery.data?.clauses ?? [];

  return (
    <div className="space-y-6">
      <div className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/30 dark:text-amber-200">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
        <div>
          <p className="font-bold">Revisão jurídica recomendada</p>
          <p>{CONTRACT_LEGAL_REVIEW_NOTICE}</p>
        </div>
      </div>

      {/* Editor de Modelos */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Modelos da Loja ({templates.length})
            </h3>
            {canEdit && (
              <button
                type="button"
                onClick={newTemplate}
                className="inline-flex items-center gap-1 rounded-lg bg-violet-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-violet-700 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                Novo
              </button>
            )}
          </div>
          <div className="space-y-2">
            {templates.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => loadTemplate(t)}
                className={`w-full rounded-xl border p-3 text-left transition-colors cursor-pointer ${
                  selectedTplId === t.id
                    ? 'border-violet-500 bg-violet-50/70 dark:bg-violet-950/40'
                    : 'border-slate-200 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/50'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="truncate text-xs font-bold text-slate-900 dark:text-white">
                    {t.name}
                  </p>
                  {t.isDefault && (
                    <span className="shrink-0 font-mono text-[10px] font-bold text-emerald-700 dark:text-emerald-400">
                      PADRÃO
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  {CONTRACT_TYPE_LABELS[t.contractType]}
                </p>
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 lg:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              {selectedTplId ? 'Editar Modelo Selecionado' : 'Criar / Editar Modelo de Contrato'}
            </h3>
            {canEdit && tplBody.length >= 20 && (
              <button
                type="button"
                disabled={saveTplMutation.isPending}
                onClick={() => saveTplMutation.mutate()}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-violet-600 px-4 py-2 text-xs font-semibold text-white hover:bg-violet-700 cursor-pointer"
              >
                <Check className="h-3.5 w-3.5" />
                {saveTplMutation.isPending ? 'Salvando...' : 'Salvar Modelo'}
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <input
              type="text"
              placeholder="Nome do modelo"
              value={tplName}
              onChange={(e) => setTplName(e.target.value)}
              disabled={!canEdit}
              className="rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            />
            <select
              value={tplType}
              onChange={(e) => setTplType(e.target.value as ContractType)}
              disabled={!canEdit}
              className="rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            >
              {Object.entries(CONTRACT_TYPE_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </div>

          {/* Variáveis clicáveis */}
          <div>
            <p className="mb-1.5 flex items-center gap-1 text-[11px] font-semibold text-slate-500">
              <Sparkles className="h-3.5 w-3.5 text-violet-500" />
              Clique para inserir variáveis dinâmicas no texto:
            </p>
            <div className="flex flex-wrap gap-1.5">
              {CONTRACT_VARIABLE_CATALOG.map((v) => (
                <button
                  key={v.key}
                  type="button"
                  disabled={!canEdit}
                  onClick={() => insertVariable(v.placeholder)}
                  title={`${v.label} (ex.: ${v.example})`}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 font-mono text-[11px] text-violet-700 hover:bg-violet-50 dark:border-slate-700 dark:bg-slate-950 dark:text-violet-300 cursor-pointer"
                >
                  {v.placeholder}
                </button>
              ))}
            </div>
          </div>

          <textarea
            ref={tplTextareaRef}
            rows={12}
            value={tplBody}
            onChange={(e) => setTplBody(e.target.value)}
            disabled={!canEdit}
            placeholder="Selecione um modelo ao lado ou clique em Novo para editar..."
            className="w-full rounded-xl border border-slate-200 bg-white p-3 font-mono text-xs leading-relaxed text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
          />

          <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={tplDefault}
              onChange={(e) => setTplDefault(e.target.checked)}
              disabled={!canEdit}
            />
            Definir como modelo padrão desta modalidade
          </label>
        </div>
      </div>

      {/* Biblioteca de Cláusulas */}
      <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-2">
          <BookOpen className="h-4 w-4 text-violet-600" />
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            Biblioteca de Cláusulas Reutilizáveis ({clauses.length})
          </h3>
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
            {clauses.map((cl) => (
              <div
                key={cl.id}
                className="rounded-xl border border-slate-200 p-3 text-xs dark:border-slate-800"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-bold text-slate-900 dark:text-white">{cl.title}</p>
                    <p className="text-[11px] font-semibold text-violet-600 dark:text-violet-400">
                      {CONTRACT_CLAUSE_CATEGORY_LABELS[cl.category] ?? cl.category}
                    </p>
                  </div>
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedClauseId(cl.id);
                        setClTitle(cl.title);
                        setClCategory(cl.category);
                        setClBody(cl.body);
                      }}
                      className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-violet-600 cursor-pointer"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
                <p className="mt-1.5 text-slate-600 dark:text-slate-300">{cl.body}</p>
              </div>
            ))}
          </div>

          {canEdit && (
            <div className="space-y-3 rounded-xl border border-slate-200 p-4 dark:border-slate-800">
              <p className="text-xs font-bold text-slate-800 dark:text-white">
                {selectedClauseId ? 'Editar Cláusula' : 'Adicionar Nova Cláusula à Biblioteca'}
              </p>
              <input
                type="text"
                placeholder="Título da cláusula"
                value={clTitle}
                onChange={(e) => setClTitle(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
              <select
                value={clCategory}
                onChange={(e) => setClCategory(e.target.value as ContractClauseCategory)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              >
                {Object.entries(CONTRACT_CLAUSE_CATEGORY_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
              <textarea
                rows={5}
                placeholder="Redação completa da cláusula..."
                value={clBody}
                onChange={(e) => setClBody(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
              <div className="flex justify-end gap-2">
                {selectedClauseId && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedClauseId(null);
                      setClTitle('');
                      setClBody('');
                    }}
                    className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-600 cursor-pointer"
                  >
                    Cancelar edição
                  </button>
                )}
                <button
                  type="button"
                  disabled={clTitle.trim().length < 3 || clBody.trim().length < 10 || saveClauseMutation.isPending}
                  onClick={() => saveClauseMutation.mutate()}
                  className="rounded-xl bg-violet-600 px-4 py-2 text-xs font-semibold text-white hover:bg-violet-700 disabled:opacity-50 cursor-pointer"
                >
                  {saveClauseMutation.isPending ? 'Salvando...' : 'Salvar Cláusula'}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
