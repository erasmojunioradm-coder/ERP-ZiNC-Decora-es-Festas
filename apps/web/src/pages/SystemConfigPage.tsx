import {
  formatBRL,
  formatCpfOrCnpj,
  formatDateTimeBR,
  isValidCpfOrCnpj,
  parseBRLToCents,
  splitInstallmentsCents,
  sumCents,
  SYSTEM_CONSTANTS,
  type HealthResponse,
} from '@zinc/shared';
import {Database, HardDrive, Laptop, RefreshCw, Server, ShieldCheck} from 'lucide-react';
import {useEffect, useMemo, useState} from 'react';
import {PageHeader, SectionCard, StatCard, StatusBadge} from '../components/ui/index.js';

export interface SystemStatusPayload {
  ok: boolean;
  appName: string;
  companyName: string;
  version: string;
  schemaVersion: string;
  hasCompany: boolean;
  dataDir: string;
  journalMode: string;
  port: number;
  platform: string;
  nodeVersion: string;
  timestamp: string;
}

export function SystemConfigPage({
  health,
  latencyMs,
  systemStatus,
  isFetching,
  onRefresh,
}: {
  health?: HealthResponse;
  latencyMs?: number;
  systemStatus?: SystemStatusPayload;
  isFetching: boolean;
  onRefresh: () => void;
}) {
  const [amountInput, setAmountInput] = useState('250,00');
  const [installmentCount, setInstallmentCount] = useState(3);
  const [docInput, setDocInput] = useState('11.222.333/0001-81');
  const [desktopMode, setDesktopMode] = useState<'server' | 'client' | null>(null);
  const [remoteAddress, setRemoteAddress] = useState('127.0.0.1:4320');
  const [connectionResult, setConnectionResult] = useState<{ok: boolean; message: string} | null>(
    null,
  );
  const [testingRemote, setTestingRemote] = useState(false);

  const isElectron = typeof window !== 'undefined' && Boolean(window.zincDesktop?.isElectron);

  useEffect(() => {
    if (window.zincDesktop?.isElectron) {
      window.zincDesktop
        .getConfig()
        .then((cfg) => {
          setDesktopMode(cfg.mode);
          if (cfg.serverAddress) setRemoteAddress(cfg.serverAddress);
        })
        .catch(() => undefined);
    }
  }, []);

  const rateioPreview = useMemo(() => {
    try {
      const totalCents = parseBRLToCents(amountInput);
      const safeCount = Math.max(1, Math.min(24, Math.floor(installmentCount || 1)));
      const parts = splitInstallmentsCents(totalCents, safeCount);
      return {valid: true as const, totalCents, parts, sum: sumCents(parts)};
    } catch {
      return {valid: false as const};
    }
  }, [amountInput, installmentCount]);

  const docCheck = useMemo(() => {
    const trimmed = docInput.trim();
    if (!trimmed) return {valid: false, formatted: ''};
    return {valid: isValidCpfOrCnpj(trimmed), formatted: formatCpfOrCnpj(trimmed)};
  }, [docInput]);

  const handleTestRemoteServer = async () => {
    setTestingRemote(true);
    setConnectionResult(null);
    try {
      if (window.zincDesktop?.isElectron) {
        const res = await window.zincDesktop.testClientConnection(remoteAddress);
        setConnectionResult({ok: res.ok, message: res.message});
      } else {
        const clean = remoteAddress.trim().replace(/^https?:\/\//, '').replace(/\/+$/, '');
        const resp = await fetch(`http://${clean}/health`, {cache: 'no-store'});
        if (!resp.ok) {
          setConnectionResult({
            ok: false,
            message: `Servidor em ${clean} respondeu com HTTP ${resp.status}.`,
          });
        } else {
          const data = (await resp.json()) as HealthResponse;
          setConnectionResult({
            ok: true,
            message: `Conectado a ${data.companyName} (v${data.version}, esquema ${data.schemaVersion}).`,
          });
        }
      }
    } catch (err) {
      setConnectionResult({
        ok: false,
        message:
          err instanceof Error
            ? `Não foi possível alcançar ${remoteAddress}: ${err.message}`
            : 'Falha ao testar conexão com o servidor.',
      });
    } finally {
      setTestingRemote(false);
    }
  };

  const serverOnline = Boolean(health?.ok && health?.dbStatus === 'ok');

  return (
    <div className="space-y-8">
      <PageHeader
        kicker="Administração · Etapa 1"
        title="Sistema, Rede e Diagnóstico"
        subtitle="Status ao vivo do servidor Fastify, pasta isolada do banco SQLite, modo Servidor/Cliente e testador do núcleo."
        actions={
          <button
            type="button"
            onClick={onRefresh}
            disabled={isFetching}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-violet-600 px-4 py-2 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-60 cursor-pointer"
          >
            <RefreshCw className={`h-4 w-4 ${isFetching ? 'animate-spin' : ''}`} />
            Verificar servidor
          </button>
        }
      />

      <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
        <StatCard
          label="Servidor Fastify"
          value={serverOnline ? `Porta ${health?.port ?? 4320}` : 'Offline'}
          hint={
            health?.timestamp
              ? `Atualizado em ${formatDateTimeBR(health.timestamp)}`
              : 'Sem resposta'
          }
          icon={Server}
          tone={serverOnline ? 'emerald' : 'rose'}
          footer={
            <StatusBadge
              label={serverOnline ? `Conectado (${latencyMs ?? 0} ms)` : 'Indisponível'}
              tone={serverOnline ? 'success' : 'danger'}
            />
          }
        />

        <StatCard
          label="Banco SQLite WAL"
          value={health?.schemaVersion ?? '0001_init'}
          hint={systemStatus?.dataDir ?? 'Pasta isolada de dados'}
          icon={Database}
          tone="violet"
          footer={
            <StatusBadge
              label={health?.dbStatus === 'ok' ? 'Modo WAL ativo' : 'Aguardando'}
              tone={health?.dbStatus === 'ok' ? 'info' : 'warning'}
            />
          }
        />

        <StatCard
          label="Aplicativo Desktop"
          value={SYSTEM_CONSTANTS.APP_ID}
          hint={`Versão ${health?.version ?? SYSTEM_CONSTANTS.APP_VERSION}`}
          icon={HardDrive}
          tone="rose"
        />
      </div>

      {/* Modo de execução e rede */}
      <SectionCard
        title="Modo de Execução (Servidor / Cliente)"
        description={
          isElectron
            ? `Este computador está operando como ${
                desktopMode === 'client' ? 'CLIENTE' : 'SERVIDOR'
              }.`
            : 'Você está no navegador. No aplicativo instalado (.exe ou .deb), você escolhe entre SERVIDOR e CLIENTE na primeira abertura.'
        }
        action={
          isElectron && (
            <button
              type="button"
              onClick={() => void window.zincDesktop?.resetMode()}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-semibold hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800 cursor-pointer"
            >
              <Laptop className="h-4 w-4" />
              Trocar modo
            </button>
          )
        }
      >
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
          <div className="space-y-3 rounded-xl border border-slate-200 p-4 dark:border-slate-800">
            <h3 className="text-sm font-semibold">Testar conexão com Servidor (IP:porta)</h3>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                type="text"
                value={remoteAddress}
                onChange={(e) => setRemoteAddress(e.target.value)}
                className="min-h-[42px] flex-1 rounded-xl border border-slate-300 bg-white px-3 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
              />
              <button
                type="button"
                onClick={handleTestRemoteServer}
                disabled={testingRemote}
                className="min-h-[42px] rounded-xl bg-violet-600 px-4 text-xs font-semibold text-white hover:bg-violet-700 cursor-pointer"
              >
                {testingRemote ? 'Testando...' : 'Testar'}
              </button>
            </div>
            {connectionResult && (
              <p
                className={`text-xs font-medium ${
                  connectionResult.ok
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-rose-700 dark:text-rose-400'
                }`}
              >
                {connectionResult.message}
              </p>
            )}
          </div>

          <div className="space-y-2 rounded-xl border border-slate-200 p-4 text-xs leading-relaxed text-slate-600 dark:border-slate-800 dark:text-slate-300">
            <p className="font-semibold text-slate-900 dark:text-white">Firewall da rede local</p>
            <p>• Windows (.exe): solicita consentimento para liberar a porta TCP 4320 na instalação.</p>
            <p>
              • Pop!_OS / Linux (.deb): use{' '}
              <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono dark:bg-slate-800">
                sudo ufw allow 4320/tcp
              </code>
            </p>
          </div>
        </div>
      </SectionCard>

      {/* Testador @zinc/shared */}
      <SectionCard
        title="Testador do Núcleo Financeiro e Documentos (@zinc/shared)"
        description="Conferência direta do cálculo exato em centavos e validação oficial de CPF e CNPJ."
        action={<ShieldCheck className="h-5 w-5 text-violet-600" />}
      >
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
          <div className="space-y-3 rounded-xl border border-slate-200 p-4 dark:border-slate-800">
            <h3 className="text-sm font-semibold">Rateio exato em centavos (BRL)</h3>
            <div className="grid grid-cols-2 gap-3">
              <input
                type="text"
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                aria-label="Valor em reais"
                className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
              />
              <input
                type="number"
                min={1}
                max={24}
                value={installmentCount}
                onChange={(e) => setInstallmentCount(Number(e.target.value))}
                aria-label="Número de parcelas"
                className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 font-mono text-sm tabular-nums dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
            {rateioPreview.valid ? (
              <div className="space-y-2 text-xs">
                <div className="flex flex-wrap gap-2 font-mono tabular-nums">
                  {rateioPreview.parts.map((cents, i) => (
                    <span
                      key={i}
                      className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 dark:border-slate-700 dark:bg-slate-800"
                    >
                      {i + 1}x: {formatBRL(cents)}
                    </span>
                  ))}
                </div>
                <p className="font-semibold text-emerald-700 dark:text-emerald-400">
                  Soma exata: {formatBRL(rateioPreview.sum)}
                </p>
              </div>
            ) : (
              <p className="text-xs text-rose-600">Digite um valor monetário válido.</p>
            )}
          </div>

          <div className="space-y-3 rounded-xl border border-slate-200 p-4 dark:border-slate-800">
            <h3 className="text-sm font-semibold">Validador CPF / CNPJ</h3>
            <input
              type="text"
              value={docInput}
              onChange={(e) => setDocInput(e.target.value)}
              aria-label="Documento CPF ou CNPJ"
              className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
            />
            <p className="text-xs">
              Status:{' '}
              <strong
                className={
                  docCheck.valid
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-rose-700 dark:text-rose-400'
                }
              >
                {docCheck.valid ? `Válido (${docCheck.formatted})` : 'Inválido ou incompleto'}
              </strong>
            </p>
          </div>
        </div>
      </SectionCard>
    </div>
  );
}
