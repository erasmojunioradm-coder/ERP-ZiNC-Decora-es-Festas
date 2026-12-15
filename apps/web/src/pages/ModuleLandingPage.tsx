import {useNavigate} from 'react-router-dom';
import {getGroupById, type MenuEntry} from '../config/menu-registry.js';
import {EmptyState, PageHeader} from '../components/ui/index.js';

export function ModuleLandingPage({entry}: {entry: MenuEntry}) {
  const navigate = useNavigate();
  const group = getGroupById(entry.group);
  return (
    <div className="min-w-0 space-y-4">
      <PageHeader
        kicker={`${group.label} · Aba ${entry.tabLabel} · Previsto na ${entry.stageLabel}`}
        title={entry.label}
        subtitle={entry.description}
        actions={
          <button
            type="button"
            onClick={() => navigate('/ajuda/onde-fica')}
            className="min-h-[42px] rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
          >
            Onde fica cada função?
          </button>
        }
      />

      <EmptyState
        title={`Módulo "${entry.label}" estruturado na navegação`}
        description={`Esta tela já faz parte do menu oficial e da busca Ctrl+K da loja. Os cadastros e operações completos deste módulo serão implementados na ${entry.stageLabel}.`}
        actionLabel="Voltar para Hoje na Loja"
        onAction={() => navigate('/')}
      />
    </div>
  );
}
