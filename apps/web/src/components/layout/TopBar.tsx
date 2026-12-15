import {
  Bell,
  Contrast,
  HelpCircle,
  KeyRound,
  LogOut,
  Menu,
  Moon,
  Search,
  Sparkles,
  Sun,
  User,
  UserCog,
} from 'lucide-react';
import {useState} from 'react';
import {useNavigate} from 'react-router-dom';
import {SYSTEM_CONSTANTS} from '@zinc/shared';
import {useAuth} from '../../context/AuthContext.js';
import {useTheme} from '../../context/ThemeContext.js';
import {PinSwitchModal} from '../auth/PinSwitchModal.js';

export function TopBar({
  onOpenMobileMenu,
  onOpenSearch,
  serverOnline,
}: {
  onOpenMobileMenu: () => void;
  onOpenSearch: () => void;
  serverOnline: boolean;
}) {
  const [notifOpen, setNotifOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [pinModalOpen, setPinModalOpen] = useState(false);
  const navigate = useNavigate();
  const {
    theme,
    toggleTheme,
    fontScale,
    increaseFont,
    decreaseFont,
    highContrast,
    toggleHighContrast,
    reducedMotion,
    toggleReducedMotion,
  } = useTheme();
  const {user, hasPermission, logout} = useAuth();

  const firstName = user?.name?.split(' ')[0] ?? 'Conta';

  return (
    <header className="relative z-30 shrink-0 border-b border-slate-200 bg-white/95 backdrop-blur dark:border-slate-800 dark:bg-slate-950/95">
      <div className="flex items-center justify-between gap-4 px-4 py-2.5 sm:px-5">
        {/* Esquerda: botão mobile + marca */}
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onOpenMobileMenu}
            aria-label="Abrir menu lateral"
            className="flex lg:hidden h-10 w-10 items-center justify-center rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
          >
            <Menu className="h-5 w-5" />
          </button>

          <button
            type="button"
            onClick={() => navigate('/')}
            className="flex items-center gap-2.5 text-left whitespace-nowrap shrink-0 cursor-pointer"
          >
            <div
              className="flex h-9 w-9 items-center justify-center rounded-xl text-sm font-bold text-white shadow-xs lg:hidden"
              style={{background: 'linear-gradient(135deg, #7C3AED 0%, #EC4899 100%)'}}
              aria-hidden="true"
            >
              Z
            </div>
            <span className="text-base font-bold tracking-tight text-slate-900 dark:text-white">
              {SYSTEM_CONSTANTS.COMPANY_DISPLAY_NAME}
            </span>
          </button>
        </div>

        {/* Centro: Busca Global Ctrl+K */}
        <button
          type="button"
          onClick={onOpenSearch}
          className="flex min-h-[42px] flex-1 max-w-md items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-sm text-slate-500 transition-colors hover:border-violet-400 hover:bg-white dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400 dark:hover:border-violet-600 cursor-pointer"
        >
          <span className="flex items-center gap-2.5 truncate">
            <Search className="h-4 w-4 shrink-0 text-slate-400" />
            <span className="truncate">Buscar funções, clientes, peças...</span>
          </span>
          <kbd className="hidden sm:inline-block rounded-md border border-slate-300 bg-white px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
            Ctrl+K
          </kbd>
        </button>

        {/* Direita: Notificações, Ajuda (?) e Menu do usuário */}
        <div className="relative flex items-center gap-2 shrink-0">
          {/* Notificações */}
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setNotifOpen((p) => !p);
                setUserMenuOpen(false);
              }}
              aria-label="Notificações"
              className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
            >
              <Bell className="h-4 w-4" />
            </button>

            {notifOpen && (
              <div className="absolute right-0 top-12 z-40 w-80 rounded-2xl border border-slate-200 bg-white p-4 shadow-xl dark:border-slate-800 dark:bg-slate-900">
                <div className="flex items-center justify-between border-b border-slate-100 pb-2.5 dark:border-slate-800">
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">
                    Notificações da Loja
                  </p>
                  <button
                    type="button"
                    onClick={() => setNotifOpen(false)}
                    className="text-xs font-medium text-violet-600 hover:underline dark:text-violet-400 cursor-pointer"
                  >
                    Fechar
                  </button>
                </div>
                <div className="mt-3 space-y-2.5 text-xs">
                  <div className="rounded-xl border border-slate-100 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950">
                    <p className="font-semibold text-slate-800 dark:text-slate-100">
                      {serverOnline ? 'Servidor Fastify conectado' : 'Servidor indisponível'}
                    </p>
                    <p className="mt-0.5 text-slate-500 dark:text-slate-400">
                      {serverOnline
                        ? 'Banco SQLite em modo WAL ativo com auditoria e perfis de acesso.'
                        : 'Verifique a conexão na tela Sistema, Rede e Diagnóstico.'}
                    </p>
                  </div>
                  <p className="text-slate-500 dark:text-slate-400">
                    Alertas de devoluções e estoque aparecerão aqui conforme os cadastros forem
                    ativados.
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* Ajuda (?) */}
          <button
            type="button"
            onClick={() => navigate('/ajuda/onde-fica')}
            aria-label="Onde fica cada função?"
            title="Onde fica cada função?"
            className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
          >
            <HelpCircle className="h-4 w-4" />
          </button>

          {/* Menu do usuário e acessibilidade */}
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setUserMenuOpen((p) => !p);
                setNotifOpen(false);
              }}
              aria-label="Menu do usuário e aparência"
              className="inline-flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
            >
              {user?.avatarDataUrl ? (
                <img
                  src={user.avatarDataUrl}
                  alt={user.name}
                  className="h-6 w-6 rounded-full object-cover"
                />
              ) : (
                <User className="h-4 w-4 text-violet-600 dark:text-violet-400" />
              )}
              <span className="hidden sm:inline">{firstName}</span>
            </button>

            {userMenuOpen && (
              <div className="absolute right-0 top-12 z-40 w-80 space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-xl dark:border-slate-800 dark:bg-slate-900">
                <div className="border-b border-slate-100 pb-3 dark:border-slate-800">
                  <p className="truncate text-sm font-bold text-slate-900 dark:text-white">
                    {user?.name}
                  </p>
                  <p className="truncate text-xs font-semibold text-violet-700 dark:text-violet-300">
                    {user?.roleName} {user?.isOwner ? '· Conta Dono' : ''}
                  </p>
                  <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                    {user?.email}
                  </p>

                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setUserMenuOpen(false);
                        navigate('/perfil');
                      }}
                      className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      <UserCog className="h-3.5 w-3.5 text-violet-600" />
                      Meu Perfil
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setUserMenuOpen(false);
                        setPinModalOpen(true);
                      }}
                      className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-xl border border-violet-200 bg-violet-50 px-2.5 py-1.5 text-xs font-semibold text-violet-700 hover:bg-violet-100 dark:border-violet-800 dark:bg-violet-950/60 dark:text-violet-300 cursor-pointer"
                    >
                      <KeyRound className="h-3.5 w-3.5" />
                      PIN PDV
                    </button>
                  </div>
                </div>

                {/* Aparência e Acessibilidade */}
                <div className="space-y-2.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-slate-700 dark:text-slate-200">Tema</span>
                    <button
                      type="button"
                      onClick={toggleTheme}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      {theme === 'dark' ? (
                        <>
                          <Sun className="h-3.5 w-3.5" /> Claro
                        </>
                      ) : (
                        <>
                          <Moon className="h-3.5 w-3.5" /> Escuro
                        </>
                      )}
                    </button>
                  </div>

                  <div className="flex items-center justify-between">
                    <span className="font-medium text-slate-700 dark:text-slate-200">
                      Tamanho da letra
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={decreaseFont}
                        aria-label="Diminuir tamanho da letra"
                        className="rounded-lg border border-slate-200 px-2.5 py-1 font-mono font-bold hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        A−
                      </button>
                      <span className="px-1.5 font-mono text-[11px] text-slate-500">
                        {fontScale.toUpperCase()}
                      </span>
                      <button
                        type="button"
                        onClick={increaseFont}
                        aria-label="Aumentar tamanho da letra"
                        className="rounded-lg border border-slate-200 px-2.5 py-1 font-mono font-bold hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        A+
                      </button>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={toggleHighContrast}
                    className="flex w-full items-center justify-between rounded-xl border border-slate-200 px-3 py-2 font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <span className="flex items-center gap-2">
                      <Contrast className="h-3.5 w-3.5" />
                      Alto contraste
                    </span>
                    <span className="font-semibold text-violet-600 dark:text-violet-400">
                      {highContrast ? 'Ativo' : 'Desligado'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={toggleReducedMotion}
                    className="flex w-full items-center justify-between rounded-xl border border-slate-200 px-3 py-2 font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <span className="flex items-center gap-2">
                      <Sparkles className="h-3.5 w-3.5" />
                      Reduzir movimento
                    </span>
                    <span className="font-semibold text-violet-600 dark:text-violet-400">
                      {reducedMotion ? 'Ativo' : 'Desligado'}
                    </span>
                  </button>
                </div>

                <div className="flex flex-col gap-1.5 border-t border-slate-100 pt-3 text-xs dark:border-slate-800">
                  {hasPermission('admin:settings') && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          navigate('/design-system');
                          setUserMenuOpen(false);
                        }}
                        className="rounded-xl px-3 py-2 text-left font-semibold text-violet-700 hover:bg-violet-50 dark:text-violet-300 dark:hover:bg-violet-950/50 cursor-pointer"
                      >
                        Design System ZiNC
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          navigate('/configuracoes/sistema');
                          setUserMenuOpen(false);
                        }}
                        className="rounded-xl px-3 py-2 text-left font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        Sistema, Rede e Modo Desktop
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setUserMenuOpen(false);
                      void logout();
                    }}
                    className="inline-flex items-center gap-2 rounded-xl px-3 py-2 text-left font-semibold text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/40 cursor-pointer"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    Sair do sistema
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      <PinSwitchModal open={pinModalOpen} onClose={() => setPinModalOpen(false)} />
    </header>
  );
}
