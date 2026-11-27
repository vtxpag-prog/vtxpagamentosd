import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  Activity,
  AlertOctagon,
  AlertTriangle,
  Bug,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Download,
  Pause,
  Play,
  RefreshCw,
  Search,
  Terminal,
  Wrench,
} from 'lucide-react';
import { exportarErrosApiCsv } from '../services/adminService';
import type { Transacao } from '../services/pagamentosService';

export type ApiErroProvedor = 'cielo' | 'pix';
export type ApiErroOrigem = 'backend_api' | 'webhook' | 'frontend_client';
export type ApiErroSeveridade = 'critico' | 'alto' | 'medio';
export type ApiErroStatusResolucao = 'aberto' | 'investigando' | 'resolvido';

export interface ErroApiItem {
  id: string;
  provedor: ApiErroProvedor;
  origem: ApiErroOrigem;
  operacao: string;
  metodo_http: string;
  endpoint: string;
  http_status: number;
  codigo_erro: string;
  mensagem: string;
  severidade: ApiErroSeveridade;
  transacao_id: string;
  txid: string;
  duracao_ms: number;
  request_resumo: string;
  response_resumo: string;
  stack_resumo: string;
  status_resolucao: ApiErroStatusResolucao;
  resolucao_nota: string;
  resolvido_por: string;
  criado_em: string | null;
  atualizado_em: string | null;
}

interface ApiErrosResumo {
  total: number;
  abertos: number;
  investigando: number;
  resolvidos: number;
  criticosAbertos: number;
  cielo: number;
  pix: number;
  ultimoErroEm: string | null;
}

interface AdminApiErrorsMonitorProps {
  adminApiToken: string | null;
  transacoes: Transacao[];
  onCountAbertosChange?: (qtdAbertos: number) => void;
}

type CenarioSimulacaoErro =
  | 'pix_oauth_401'
  | 'pix_psp_timeout_504'
  | 'cielo_gateway_422'
  | 'cielo_query_502';

function formatIsoPtBr(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('pt-BR');
}

function formatJsonPreview(raw: string): string {
  if (!raw) return '—';
  try {
    const parsed = JSON.parse(raw);
    return JSON.stringify(parsed, null, 2);
  } catch {
    return raw;
  }
}

function mesclarErrosApi(cabeca: ErroApiItem[], extras: ErroApiItem[]): ErroApiItem[] {
  const mapa = new Map<string, ErroApiItem>();
  for (const item of extras) mapa.set(item.id, item);
  for (const item of cabeca) mapa.set(item.id, item);
  return Array.from(mapa.values()).sort((a, b) => {
    const ta = a.criado_em ? new Date(a.criado_em).getTime() : 0;
    const tb = b.criado_em ? new Date(b.criado_em).getTime() : 0;
    return tb - ta;
  });
}

function calcularResumoLocal(lista: ErroApiItem[]): ApiErrosResumo {
  return {
    total: lista.length,
    abertos: lista.filter((e) => e.status_resolucao === 'aberto').length,
    investigando: lista.filter((e) => e.status_resolucao === 'investigando').length,
    resolvidos: lista.filter((e) => e.status_resolucao === 'resolvido').length,
    criticosAbertos: lista.filter(
      (e) => e.status_resolucao !== 'resolvido' && e.severidade === 'critico'
    ).length,
    cielo: lista.filter((e) => e.provedor === 'cielo').length,
    pix: lista.filter((e) => e.provedor === 'pix').length,
    ultimoErroEm: lista[0]?.criado_em ?? null,
  };
}

function labelOrigem(origem: ApiErroOrigem): string {
  if (origem === 'webhook') return 'Webhook';
  if (origem === 'frontend_client') return 'Cliente Web';
  return 'Backend API';
}

function labelSeveridade(sev: ApiErroSeveridade): {
  texto: string;
  classe: string;
} {
  if (sev === 'critico') {
    return {
      texto: 'Crítico',
      classe: 'bg-red-50 text-red-800 border-red-200',
    };
  }
  if (sev === 'alto') {
    return {
      texto: 'Alto',
      classe: 'bg-amber-50 text-amber-800 border-amber-200',
    };
  }
  return {
    texto: 'Médio',
    classe: 'bg-slate-100 text-slate-700 border-slate-200',
  };
}

function labelStatusResolucao(status: ApiErroStatusResolucao): {
  texto: string;
  classe: string;
} {
  if (status === 'resolvido') {
    return {
      texto: 'Resolvido',
      classe: 'text-emerald-700',
    };
  }
  if (status === 'investigando') {
    return {
      texto: 'Investigando',
      classe: 'text-blue-700',
    };
  }
  return {
    texto: 'Aberto',
    classe: 'text-red-700',
  };
}

export function AdminApiErrorsMonitor({
  adminApiToken,
  transacoes,
  onCountAbertosChange,
}: AdminApiErrorsMonitorProps) {
  const [erros, setErros] = useState<ErroApiItem[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(false);
  const [carregandoMais, setCarregandoMais] = useState(false);
  const [erroCarga, setErroCarga] = useState<string | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(true);

  const [filtroProvedor, setFiltroProvedor] = useState<'todos' | ApiErroProvedor>('todos');
  const [filtroSeveridade, setFiltroSeveridade] = useState<'todas' | ApiErroSeveridade>('todas');
  const [filtroStatus, setFiltroStatus] = useState<'todos' | ApiErroStatusResolucao>('todos');
  const [busca, setBusca] = useState('');

  const [expandidoId, setExpandidoId] = useState<string | null>(null);
  const [copiadoId, setCopiadoId] = useState<string | null>(null);

  // Estado de triagem/resolução no inspetor expandido
  const [triagemStatus, setTriagemStatus] = useState<ApiErroStatusResolucao>('investigando');
  const [triagemNota, setTriagemNota] = useState('');
  const [salvandoTriagemId, setSalvandoTriagemId] = useState<string | null>(null);
  const [feedbackTriagem, setFeedbackTriagem] = useState<{
    tipo: 'ok' | 'erro';
    texto: string;
  } | null>(null);

  // Simulador diagnóstico controlado
  const [cenarioSim, setCenarioSim] = useState<CenarioSimulacaoErro>('pix_oauth_401');
  const [simTransacaoId, setSimTransacaoId] = useState('');
  const [simulando, setSimulando] = useState(false);
  const [feedbackSim, setFeedbackSim] = useState<{
    tipo: 'ok' | 'erro';
    texto: string;
  } | null>(null);

  const carregandoRef = useRef(false);

  const carregarErros = useCallback(
    async (silencioso = false) => {
      if (!adminApiToken) return;
      if (carregandoRef.current && silencioso) return;
      carregandoRef.current = true;
      if (!silencioso) setCarregando(true);
      setErroCarga(null);

      try {
        const resp = await fetch('/api/erros-api?limit=50', {
          headers: { Authorization: `Bearer ${adminApiToken}` },
        });
        const data = (await resp.json()) as {
          ok?: boolean;
          error?: string;
          erros?: ErroApiItem[];
          hasMore?: boolean;
          nextCursor?: string | null;
        };
        if (!resp.ok || !data.ok) {
          throw new Error(
            data.error ?? 'Falha ao consultar monitor de erros de API no servidor.'
          );
        }

        const cabeca = data.erros ?? [];
        setErros((prev) => mesclarErrosApi(cabeca, prev));
        if (!silencioso || erros.length === 0) {
          setHasMore(Boolean(data.hasMore));
          setNextCursor(data.nextCursor ?? null);
        }
      } catch (err) {
        setErroCarga(
          err instanceof Error
            ? err.message
            : 'Erro ao carregar logs de falhas de API (Cielo / Pix).'
        );
      } finally {
        carregandoRef.current = false;
        if (!silencioso) setCarregando(false);
      }
    },
    [adminApiToken, erros.length]
  );

  useEffect(() => {
    void carregarErros(false);
  }, [carregarErros]);

  useEffect(() => {
    if (!autoRefresh || !adminApiToken) return;
    const id = window.setInterval(() => {
      void carregarErros(true);
    }, 15000);
    return () => window.clearInterval(id);
  }, [autoRefresh, adminApiToken, carregarErros]);

  useEffect(() => {
    if (!simTransacaoId && transacoes.length > 0) {
      setSimTransacaoId(transacoes[0].id);
    }
  }, [transacoes, simTransacaoId]);

  const resumo = useMemo(() => calcularResumoLocal(erros), [erros]);

  useEffect(() => {
    onCountAbertosChange?.(resumo.abertos);
  }, [resumo.abertos, onCountAbertosChange]);

  const errosFiltrados = useMemo(() => {
    const q = busca.trim().toLowerCase();
    return erros.filter((e) => {
      if (filtroProvedor !== 'todos' && e.provedor !== filtroProvedor) return false;
      if (filtroSeveridade !== 'todas' && e.severidade !== filtroSeveridade) return false;
      if (filtroStatus !== 'todos' && e.status_resolucao !== filtroStatus) return false;
      if (q) {
        const hay = [
          e.id,
          e.endpoint,
          e.operacao,
          e.codigo_erro,
          e.mensagem,
          e.transacao_id,
          e.txid,
          String(e.http_status),
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [erros, filtroProvedor, filtroSeveridade, filtroStatus, busca]);

  const handleCarregarMais = async () => {
    if (!adminApiToken || !nextCursor || carregandoMais) return;
    setCarregandoMais(true);
    try {
      const resp = await fetch(
        `/api/erros-api?limit=50&cursor=${encodeURIComponent(nextCursor)}`,
        { headers: { Authorization: `Bearer ${adminApiToken}` } }
      );
      const data = (await resp.json()) as {
        ok?: boolean;
        erros?: ErroApiItem[];
        hasMore?: boolean;
        nextCursor?: string | null;
      };
      if (resp.ok && data.ok) {
        const novos = data.erros ?? [];
        setErros((prev) => mesclarErrosApi(prev, novos));
        setHasMore(Boolean(data.hasMore));
        setNextCursor(data.nextCursor ?? null);
      }
    } finally {
      setCarregandoMais(false);
    }
  };

  const handleToggleExpandir = (item: ErroApiItem) => {
    if (expandidoId === item.id) {
      setExpandidoId(null);
      setFeedbackTriagem(null);
      return;
    }
    setExpandidoId(item.id);
    setTriagemStatus(
      item.status_resolucao === 'aberto' ? 'investigando' : item.status_resolucao
    );
    setTriagemNota(item.resolucao_nota);
    setFeedbackTriagem(null);
  };

  const handleCopiarDiagnostico = async (item: ErroApiItem) => {
    const payload = JSON.stringify(item, null, 2);
    try {
      await navigator.clipboard.writeText(payload);
      setCopiadoId(item.id);
      window.setTimeout(() => setCopiadoId(null), 2000);
    } catch {
      // Silencioso caso clipboard não esteja disponível no iframe
    }
  };

  const handleSalvarTriagem = async (e: FormEvent, erroId: string) => {
    e.preventDefault();
    if (!adminApiToken) return;
    setSalvandoTriagemId(erroId);
    setFeedbackTriagem(null);

    try {
      const resp = await fetch(`/api/erros-api/${encodeURIComponent(erroId)}/status`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminApiToken}`,
        },
        body: JSON.stringify({
          statusResolucao: triagemStatus,
          resolucaoNota: triagemNota,
        }),
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        erro?: ErroApiItem;
        error?: string;
      };
      if (!resp.ok || !data.ok || !data.erro) {
        throw new Error(data.error ?? 'Falha ao salvar triagem do erro de API.');
      }

      setErros((prev) => prev.map((it) => (it.id === erroId ? data.erro! : it)));
      setFeedbackTriagem({
        tipo: 'ok',
        texto: `Diagnóstico atualizado para "${labelStatusResolucao(data.erro.status_resolucao).texto}".`,
      });
    } catch (err) {
      setFeedbackTriagem({
        tipo: 'erro',
        texto:
          err instanceof Error ? err.message : 'Erro ao atualizar triagem no Firestore.',
      });
    } finally {
      setSalvandoTriagemId(null);
    }
  };

  const handleSimularFalha = async (e: FormEvent) => {
    e.preventDefault();
    if (!adminApiToken) return;
    setSimulando(true);
    setFeedbackSim(null);

    try {
      const resp = await fetch('/api/erros-api/simular', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminApiToken}`,
        },
        body: JSON.stringify({
          cenario: cenarioSim,
          transacaoId: simTransacaoId.trim().toUpperCase(),
        }),
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        erroId?: string;
        error?: string;
      };
      if (!resp.ok || !data.ok) {
        throw new Error(data.error ?? 'Falha ao executar diagnóstico simulado.');
      }

      setFeedbackSim({
        tipo: 'ok',
        texto: `Falha diagnóstica capturada (${data.erroId}) e registrada no Firestore.`,
      });
      await carregarErros(false);
    } catch (err) {
      setFeedbackSim({
        tipo: 'erro',
        texto:
          err instanceof Error ? err.message : 'Erro ao simular falha diagnóstica.',
      });
    } finally {
      setSimulando(false);
    }
  };

  if (!adminApiToken) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-center space-y-2">
        <AlertTriangle className="w-6 h-6 text-amber-600 mx-auto" aria-hidden="true" />
        <p className="text-sm font-semibold text-slate-900">
          Sessão administrativa de API indisponível
        </p>
        <p className="text-xs text-slate-600">
          Faça login novamente no Painel Admin para acessar os logs detalhados de erros Cielo e Pix.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Cabeçalho */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs font-mono text-slate-500">
            <Bug className="w-4 h-4 text-red-700" aria-hidden="true" />
            <span>OBSERVABILIDADE CENTRALIZADA · CIELO & PSP PIX</span>
          </div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900">
            Monitor de Erros de API & Diagnóstico
          </h1>
          <p className="text-sm text-slate-600 max-w-2xl">
            Captura automática de falhas HTTP, OAuth2, timeouts, webhooks rejeitados e
            exceções de integração Cielo e Pix com payloads sanitizados para triagem rápida.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setAutoRefresh((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
              autoRefresh
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            {autoRefresh ? (
              <Pause className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <Play className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>{autoRefresh ? 'Auto-refresh 15s ativo' : 'Auto-refresh pausado'}</span>
          </button>

          <button
            type="button"
            disabled={carregando}
            onClick={() => void carregarErros(false)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg disabled:opacity-60 cursor-pointer"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${carregando ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>Atualizar</span>
          </button>

          <button
            type="button"
            disabled={errosFiltrados.length === 0}
            onClick={() => exportarErrosApiCsv(errosFiltrados)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Exportar Logs CSV ({errosFiltrados.length})</span>
          </button>
        </div>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
          <p className="text-xs font-medium text-slate-500">Falhas capturadas</p>
          <p className="font-display text-3xl font-bold text-slate-900 font-mono tabular-nums">
            {resumo.total}
          </p>
          <p className="text-xs text-slate-500 font-mono tabular-nums">
            Última: {formatIsoPtBr(resumo.ultimoErroEm)}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
          <p className="text-xs font-medium text-slate-500">Aguardando triagem</p>
          <p
            className={`font-display text-3xl font-bold font-mono tabular-nums ${
              resumo.abertos > 0 ? 'text-red-700' : 'text-emerald-700'
            }`}
          >
            {resumo.abertos}
          </p>
          <p className="text-xs text-slate-500 font-mono tabular-nums">
            {resumo.criticosAbertos} crítico(s) · {resumo.investigando} investigando
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
          <p className="text-xs font-medium text-slate-500">Falhas PSP Pix</p>
          <p className="font-display text-3xl font-bold text-slate-900 font-mono tabular-nums">
            {resumo.pix}
          </p>
          <p className="text-xs text-slate-500">OAuth2 · Cobranças · Webhooks Pix</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
          <p className="text-xs font-medium text-slate-500">Falhas API Cielo</p>
          <p className="font-display text-3xl font-bold text-slate-900 font-mono tabular-nums">
            {resumo.cielo}
          </p>
          <p className="text-xs text-slate-500">Gateway · Consulta Sales · Webhooks</p>
        </div>
      </div>

      {/* Simulador Diagnóstico Controlado */}
      <form
        onSubmit={handleSimularFalha}
        className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Terminal className="w-4 h-4 text-slate-700" aria-hidden="true" />
            <h2 className="font-display text-sm font-bold text-slate-900">
              Simulador Diagnóstico de Falhas (Cielo / Pix)
            </h2>
          </div>
          <span className="text-xs text-slate-500">
            Dispara uma falha controlada para validar captura, sanitização e triagem
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
          <label className="sm:col-span-6 block space-y-1">
            <span className="text-xs font-medium text-slate-600">Cenário de falha</span>
            <select
              value={cenarioSim}
              onChange={(e) => setCenarioSim(e.target.value as CenarioSimulacaoErro)}
              className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
            >
              <option value="pix_oauth_401">
                PSP Pix · Falha OAuth2 client_credentials (HTTP 401)
              </option>
              <option value="pix_psp_timeout_504">
                PSP Pix · Gateway Timeout ao criar cobrança (HTTP 504)
              </option>
              <option value="cielo_gateway_422">
                Cielo API · Rejeição de MerchantOrderId no Gateway (HTTP 422)
              </option>
              <option value="cielo_query_502">
                Cielo Webhook · Bad Gateway ao consultar /1/sales (HTTP 502)
              </option>
            </select>
          </label>

          <label className="sm:col-span-3 block space-y-1">
            <span className="text-xs font-medium text-slate-600">
              Transação (opcional)
            </span>
            <input
              type="text"
              value={simTransacaoId}
              onChange={(e) => setSimTransacaoId(e.target.value)}
              placeholder="TRX-000001"
              className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
            />
          </label>

          <div className="sm:col-span-3 flex items-end">
            <button
              type="submit"
              disabled={simulando}
              className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-lg cursor-pointer"
            >
              <Activity className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{simulando ? 'Registrando...' : 'Simular falha'}</span>
            </button>
          </div>
        </div>

        {feedbackSim && (
          <p
            role="status"
            className={`text-xs font-medium ${
              feedbackSim.tipo === 'ok' ? 'text-emerald-700' : 'text-red-700'
            }`}
          >
            {feedbackSim.texto}
          </p>
        )}
      </form>

      {/* Filtros */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {(
              [
                { id: 'todos', label: `Todos (${resumo.total})` },
                { id: 'aberto', label: `Abertos (${resumo.abertos})` },
                { id: 'investigando', label: `Investigando (${resumo.investigando})` },
                { id: 'resolvido', label: `Resolvidos (${resumo.resolvidos})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFiltroStatus(tab.id)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer transition-colors ${
                  filtroStatus === tab.id
                    ? 'bg-white text-slate-900 border border-slate-200'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2 flex-1 justify-end min-w-[260px]">
            <select
              aria-label="Filtrar por provedor"
              value={filtroProvedor}
              onChange={(e) =>
                setFiltroProvedor(e.target.value as 'todos' | ApiErroProvedor)
              }
              className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
            >
              <option value="todos">Provedor: Todos</option>
              <option value="cielo">Cielo</option>
              <option value="pix">PSP Pix</option>
            </select>

            <select
              aria-label="Filtrar por severidade"
              value={filtroSeveridade}
              onChange={(e) =>
                setFiltroSeveridade(e.target.value as 'todas' | ApiErroSeveridade)
              }
              className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
            >
              <option value="todas">Severidade: Todas</option>
              <option value="critico">Crítico</option>
              <option value="alto">Alto</option>
              <option value="medio">Médio</option>
            </select>

            <div className="relative flex-1 min-w-[200px] max-w-xs">
              <Search
                className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"
                aria-hidden="true"
              />
              <input
                type="text"
                value={busca}
                onChange={(e) => setBusca(e.target.value)}
                placeholder="Buscar endpoint, código, TRX, HTTP..."
                className="w-full pl-8 pr-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
              />
            </div>
          </div>
        </div>
      </div>

      {erroCarga && (
        <div
          role="alert"
          className="p-4 text-xs font-medium text-red-800 bg-red-50 border border-red-200 rounded-xl"
        >
          {erroCarga}
        </div>
      )}

      {/* Tabela de Logs */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs sm:text-sm">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
              <th className="py-3 px-4">Severidade / Status</th>
              <th className="py-3 px-4">Provedor / Origem</th>
              <th className="py-3 px-4">Endpoint & Mensagem</th>
              <th className="py-3 px-4">HTTP / Código</th>
              <th className="py-3 px-4">Ref. Transação</th>
              <th className="py-3 px-4">Latência / Data</th>
              <th className="py-3 px-4 text-right">Diagnóstico</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {carregando && erros.length === 0 ? (
              <tr>
                <td colSpan={7} className="py-10 text-center text-sm text-slate-500">
                  Carregando logs de erros de API do Firestore...
                </td>
              </tr>
            ) : errosFiltrados.length === 0 ? (
              <tr>
                <td colSpan={7} className="py-10 text-center space-y-1">
                  <CheckCircle2
                    className="w-6 h-6 text-emerald-600 mx-auto"
                    aria-hidden="true"
                  />
                  <p className="text-sm font-semibold text-slate-800">
                    Nenhuma falha de API encontrada para os filtros aplicados
                  </p>
                  <p className="text-xs text-slate-500">
                    Chamadas Cielo e PSP Pix com erro HTTP ou timeout aparecerão aqui automaticamente.
                  </p>
                </td>
              </tr>
            ) : (
              errosFiltrados.map((item) => {
                const sev = labelSeveridade(item.severidade);
                const st = labelStatusResolucao(item.status_resolucao);
                const aberto = expandidoId === item.id;

                return (
                  <tr
                    key={item.id}
                    className={`align-top ${aberto ? 'bg-slate-50/90' : 'hover:bg-slate-50/70'}`}
                  >
                    <td className="py-3 px-4 whitespace-nowrap space-y-1">
                      <span
                        className={`inline-block px-2 py-0.5 text-[11px] font-semibold border rounded-md ${sev.classe}`}
                      >
                        {sev.texto}
                      </span>
                      <p className={`text-xs font-semibold ${st.classe}`}>{st.texto}</p>
                    </td>

                    <td className="py-3 px-4 whitespace-nowrap">
                      <p className="font-mono text-xs font-bold text-slate-900">
                        {item.provedor === 'cielo' ? 'CIELO' : 'PSP PIX'}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {labelOrigem(item.origem)}
                      </p>
                    </td>

                    <td className="py-3 px-4 max-w-md">
                      <p className="font-mono text-xs font-semibold text-slate-900 break-all">
                        <span className="text-blue-700 mr-1.5">{item.metodo_http}</span>
                        {item.endpoint}
                      </p>
                      <p className="text-xs text-slate-700 mt-0.5 line-clamp-2">
                        {item.mensagem}
                      </p>
                    </td>

                    <td className="py-3 px-4 whitespace-nowrap font-mono">
                      <p className="text-xs font-bold text-red-700 tabular-nums">
                        {item.http_status === 0 ? 'REDE (0)' : `HTTP ${item.http_status}`}
                      </p>
                      <p className="text-[11px] text-slate-500">{item.codigo_erro}</p>
                    </td>

                    <td className="py-3 px-4 whitespace-nowrap font-mono text-xs">
                      <p className="text-slate-900 font-semibold">
                        {item.transacao_id || '—'}
                      </p>
                      {item.txid && (
                        <p className="text-[11px] text-slate-500 truncate max-w-[140px]">
                          {item.txid}
                        </p>
                      )}
                    </td>

                    <td className="py-3 px-4 whitespace-nowrap font-mono text-xs text-slate-600 tabular-nums">
                      <p className="inline-flex items-center gap-1 text-slate-800">
                        <Clock className="w-3 h-3 text-slate-400" aria-hidden="true" />
                        {item.duracao_ms} ms
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {formatIsoPtBr(item.criado_em)}
                      </p>
                    </td>

                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => handleToggleExpandir(item)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-md cursor-pointer"
                      >
                        <span>{aberto ? 'Ocultar' : 'Inspecionar'}</span>
                        {aberto ? (
                          <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Painel de Diagnóstico Detalhado do Item Selecionado */}
      {expandidoId && (() => {
        const item = erros.find((e) => e.id === expandidoId);
        if (!item) return null;
        return (
          <div className="bg-white border border-slate-300 rounded-xl p-5 sm:p-6 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-200">
              <div className="space-y-1">
                <div className="flex items-center gap-2 font-mono text-xs text-slate-500">
                  <AlertOctagon className="w-4 h-4 text-red-700" aria-hidden="true" />
                  <span>{item.id}</span>
                  <span>·</span>
                  <span>{item.operacao}</span>
                </div>
                <h2 className="font-display text-base sm:text-lg font-bold text-slate-900">
                  Diagnóstico Completo · {item.metodo_http} {item.endpoint}
                </h2>
                <p className="text-sm text-slate-700">{item.mensagem}</p>
              </div>

              <button
                type="button"
                onClick={() => void handleCopiarDiagnostico(item)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg cursor-pointer"
              >
                {copiadoId === item.id ? (
                  <Check className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />
                ) : (
                  <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                <span>
                  {copiadoId === item.id
                    ? 'Diagnóstico copiado'
                    : 'Copiar diagnóstico (JSON)'}
                </span>
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                <p className="text-slate-500">Provedor / Origem</p>
                <p className="font-mono font-semibold text-slate-900 mt-0.5">
                  {item.provedor.toUpperCase()} · {labelOrigem(item.origem)}
                </p>
              </div>
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                <p className="text-slate-500">Status HTTP / Código</p>
                <p className="font-mono font-semibold text-red-700 mt-0.5 tabular-nums">
                  {item.http_status} · {item.codigo_erro}
                </p>
              </div>
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                <p className="text-slate-500">Transação / TXID</p>
                <p className="font-mono font-semibold text-slate-900 mt-0.5 truncate">
                  {item.transacao_id || '—'} {item.txid ? `· ${item.txid}` : ''}
                </p>
              </div>
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                <p className="text-slate-500">Latência / Triagem</p>
                <p className="font-mono font-semibold text-slate-900 mt-0.5 tabular-nums">
                  {item.duracao_ms} ms · {item.resolvido_por || 'Pendente'}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <p className="text-xs font-semibold text-slate-700">
                  Payload de Requisição (sanitizado)
                </p>
                <pre className="bg-slate-950 text-slate-100 rounded-lg p-3.5 text-xs font-mono overflow-x-auto max-h-56 leading-relaxed">
                  {formatJsonPreview(item.request_resumo)}
                </pre>
              </div>

              <div className="space-y-1.5">
                <p className="text-xs font-semibold text-slate-700">
                  Resposta / Erro da API (sanitizado)
                </p>
                <pre className="bg-slate-950 text-slate-100 rounded-lg p-3.5 text-xs font-mono overflow-x-auto max-h-56 leading-relaxed">
                  {formatJsonPreview(item.response_resumo)}
                </pre>
              </div>
            </div>

            {item.stack_resumo && (
              <div className="space-y-1.5">
                <p className="text-xs font-semibold text-slate-700">
                  Stack Trace / Contexto Técnico
                </p>
                <pre className="bg-slate-900 text-amber-200 rounded-lg p-3.5 text-xs font-mono overflow-x-auto max-h-44 leading-relaxed">
                  {item.stack_resumo}
                </pre>
              </div>
            )}

            {/* Formulário de Triagem e Resolução */}
            <form
              onSubmit={(ev) => void handleSalvarTriagem(ev, item.id)}
              className="bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-3"
            >
              <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                <Wrench className="w-3.5 h-3.5 text-blue-700" aria-hidden="true" />
                <span>Triagem e Registro de Resolução</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                <label className="sm:col-span-3 block space-y-1">
                  <span className="text-xs font-medium text-slate-600">Status</span>
                  <select
                    value={triagemStatus}
                    onChange={(e) =>
                      setTriagemStatus(e.target.value as ApiErroStatusResolucao)
                    }
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                  >
                    <option value="aberto">Aberto</option>
                    <option value="investigando">Em investigação</option>
                    <option value="resolvido">Resolvido</option>
                  </select>
                </label>

                <label className="sm:col-span-7 block space-y-1">
                  <span className="text-xs font-medium text-slate-600">
                    Nota técnica / ação corretiva
                  </span>
                  <input
                    type="text"
                    maxLength={400}
                    value={triagemNota}
                    onChange={(e) => setTriagemNota(e.target.value)}
                    placeholder="Ex.: Credencial OAuth2 do PSP renovada e validada no servidor."
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                  />
                </label>

                <div className="sm:col-span-2 flex items-end">
                  <button
                    type="submit"
                    disabled={salvandoTriagemId === item.id}
                    className="w-full px-3 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg cursor-pointer"
                  >
                    {salvandoTriagemId === item.id ? 'Salvando...' : 'Salvar triagem'}
                  </button>
                </div>
              </div>

              {feedbackTriagem && (
                <p
                  role="status"
                  className={`text-xs font-medium ${
                    feedbackTriagem.tipo === 'ok' ? 'text-emerald-700' : 'text-red-700'
                  }`}
                >
                  {feedbackTriagem.texto}
                </p>
              )}
            </form>
          </div>
        );
      })()}

      {/* Paginação */}
      {hasMore && (
        <div className="flex justify-center">
          <button
            type="button"
            disabled={carregandoMais}
            onClick={() => void handleCarregarMais()}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg disabled:opacity-60 cursor-pointer"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${carregandoMais ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>
              {carregandoMais ? 'Carregando registros...' : 'Carregar mais do Firestore'}
            </span>
          </button>
        </div>
      )}
    </div>
  );
}
