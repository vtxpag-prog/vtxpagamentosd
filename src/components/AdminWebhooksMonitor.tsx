import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  Activity,
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  ShieldCheck,
  Webhook,
  XCircle,
} from 'lucide-react';
import type { Transacao } from '../services/pagamentosService';

interface WebhookHealthResponse {
  ok: boolean;
  webhookTokenConfigured: boolean;
  hmacSignatureConfigured: boolean;
  cieloCredentialsConfigured: boolean;
  pixCredentialsConfigured: boolean;
  endpoints: string[];
}

export interface WebhookEventoItem {
  id: string;
  provedor: 'cielo' | 'pix';
  canal_rota: string;
  transacao_id: string;
  referencia_externa: string;
  status_anterior: string;
  status_novo: string;
  codigo_autorizacao: string;
  situacao: 'processado' | 'idempotente' | 'erro';
  http_status: number;
  mensagem_erro: string;
  payload_resumo: string;
  tentativas: number;
  recebido_em: string | null;
  atualizado_em: string | null;
}

interface WebhookResumo {
  total: number;
  processados: number;
  idempotentes: number;
  sucessos: number;
  erros: number;
  taxaSucesso: number;
  cielo: number;
  cieloSucesso: number;
  cieloErros: number;
  pix: number;
  pixSucesso: number;
  pixErros: number;
  ultimaNotificacaoEm: string | null;
}

interface AdminWebhooksMonitorProps {
  adminApiToken: string | null;
  transacoes: Transacao[];
  onAtualizouTransacao?: () => Promise<void> | void;
  embedded?: boolean;
}

type FiltroResultado = 'todos' | 'sucesso' | 'falha' | 'idempotente';
type ModoSimulacao = 'aprovada' | 'cancelada' | 'falha_nao_encontrada' | 'falha_payload';

function formatIsoPtBr(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('pt-BR');
}

function formatJsonPreview(raw: string): string {
  if (!raw) return '{}';
  try {
    const parsed = JSON.parse(raw);
    return JSON.stringify(parsed, null, 2);
  } catch {
    return raw;
  }
}

function calcularResumoEventos(lista: WebhookEventoItem[]): WebhookResumo {
  const processados = lista.filter((e) => e.situacao === 'processado').length;
  const idempotentes = lista.filter((e) => e.situacao === 'idempotente').length;
  const erros = lista.filter((e) => e.situacao === 'erro').length;
  const total = lista.length;
  const sucessos = processados + idempotentes;
  const taxaSucesso = total > 0 ? Number(((sucessos / total) * 100).toFixed(1)) : 100;
  const listaCielo = lista.filter((e) => e.provedor === 'cielo');
  const listaPix = lista.filter((e) => e.provedor === 'pix');

  return {
    total,
    processados,
    idempotentes,
    sucessos,
    erros,
    taxaSucesso,
    cielo: listaCielo.length,
    cieloSucesso: listaCielo.filter((e) => e.situacao !== 'erro').length,
    cieloErros: listaCielo.filter((e) => e.situacao === 'erro').length,
    pix: listaPix.length,
    pixSucesso: listaPix.filter((e) => e.situacao !== 'erro').length,
    pixErros: listaPix.filter((e) => e.situacao === 'erro').length,
    ultimaNotificacaoEm: lista[0]?.recebido_em ?? null,
  };
}

function mesclarEventosWebhook(
  cabeca: WebhookEventoItem[],
  existentes: WebhookEventoItem[]
): WebhookEventoItem[] {
  const mapa = new Map<string, WebhookEventoItem>();
  for (const item of existentes) {
    mapa.set(item.id, item);
  }
  for (const item of cabeca) {
    mapa.set(item.id, item);
  }
  return Array.from(mapa.values()).sort((a, b) => {
    const ta = a.recebido_em ? new Date(a.recebido_em).getTime() : 0;
    const tb = b.recebido_em ? new Date(b.recebido_em).getTime() : 0;
    return tb - ta;
  });
}

export function AdminWebhooksMonitor({
  adminApiToken,
  transacoes,
  onAtualizouTransacao,
  embedded = false,
}: AdminWebhooksMonitorProps) {
  const [health, setHealth] = useState<WebhookHealthResponse | null>(null);
  const [eventos, setEventos] = useState<WebhookEventoItem[]>([]);
  const resumo = useMemo(() => calcularResumoEventos(eventos), [eventos]);
  const [carregando, setCarregando] = useState(false);
  const [carregandoMais, setCarregandoMais] = useState(false);
  const [hasMoreEventos, setHasMoreEventos] = useState(false);
  const [nextCursorEventos, setNextCursorEventos] = useState<string | null>(null);
  const paginacaoExpandidaRef = useRef(false);
  const [ultimaConsultaEm, setUltimaConsultaEm] = useState<string | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Filtros e inspeção
  const [filtroProvedor, setFiltroProvedor] = useState<'todos' | 'cielo' | 'pix'>('todos');
  const [filtroResultado, setFiltroResultado] = useState<FiltroResultado>('todos');
  const [buscaTexto, setBuscaTexto] = useState('');
  const [eventoExpandidoId, setEventoExpandidoId] = useState<string | null>(null);
  const [endpointCopiado, setEndpointCopiado] = useState<string | null>(null);
  const [mostrarConfigEndpoints, setMostrarConfigEndpoints] = useState(!embedded);

  // Simulador / Disparo controlado de webhook
  const pendentes = useMemo(
    () => transacoes.filter((t) => t.status === 'pendente'),
    [transacoes]
  );
  const [simProvedor, setSimProvedor] = useState<'cielo' | 'pix'>('pix');
  const [simTransacaoId, setSimTransacaoId] = useState<string>(
    pendentes[0]?.id ?? transacoes[0]?.id ?? ''
  );
  const [simModo, setSimModo] = useState<ModoSimulacao>('aprovada');
  const [disparando, setDisparando] = useState(false);
  const [reprocessandoId, setReprocessandoId] = useState<string | null>(null);

  useEffect(() => {
    if (!simTransacaoId && (pendentes[0]?.id || transacoes[0]?.id)) {
      setSimTransacaoId(pendentes[0]?.id ?? transacoes[0]?.id ?? '');
    }
  }, [pendentes, transacoes, simTransacaoId]);

  const carregarDadosWebhooks = useCallback(async () => {
    setCarregando(true);
    setErro(null);
    try {
      const healthResp = await fetch('/api/webhooks/health');
      if (healthResp.ok) {
        const hData = (await healthResp.json()) as WebhookHealthResponse;
        setHealth(hData);
      }

      if (!adminApiToken) {
        setUltimaConsultaEm(new Date().toISOString());
        return;
      }

      const evResp = await fetch('/api/webhooks/eventos?limit=50', {
        headers: {
          Authorization: `Bearer ${adminApiToken}`,
        },
      });
      const evData = (await evResp.json()) as {
        ok?: boolean;
        eventos?: WebhookEventoItem[];
        hasMore?: boolean;
        nextCursor?: string | null;
        error?: string;
      };

      if (!evResp.ok || !evData.ok) {
        setErro(evData.error ?? 'Não foi possível carregar os eventos de webhook.');
        return;
      }

      const cabeca = evData.eventos ?? [];
      setEventos((prev) =>
        paginacaoExpandidaRef.current ? mesclarEventosWebhook(cabeca, prev) : cabeca
      );
      if (!paginacaoExpandidaRef.current) {
        setHasMoreEventos(Boolean(evData.hasMore));
        setNextCursorEventos(evData.nextCursor ?? null);
      }
      setUltimaConsultaEm(new Date().toISOString());
    } catch {
      setErro('Erro de comunicação com o gerenciador de webhooks do servidor.');
    } finally {
      setCarregando(false);
    }
  }, [adminApiToken]);

  const carregarMaisEventos = useCallback(async () => {
    if (!adminApiToken || !nextCursorEventos || carregandoMais) return;
    setCarregandoMais(true);
    setErro(null);
    try {
      const evResp = await fetch(
        `/api/webhooks/eventos?limit=50&cursor=${encodeURIComponent(nextCursorEventos)}`,
        {
          headers: {
            Authorization: `Bearer ${adminApiToken}`,
          },
        }
      );
      const evData = (await evResp.json()) as {
        ok?: boolean;
        eventos?: WebhookEventoItem[];
        hasMore?: boolean;
        nextCursor?: string | null;
        error?: string;
      };

      if (!evResp.ok || !evData.ok) {
        setErro(evData.error ?? 'Não foi possível carregar notificações anteriores.');
        return;
      }

      const paginaAnterior = evData.eventos ?? [];
      paginacaoExpandidaRef.current = true;
      setEventos((prev) => mesclarEventosWebhook(prev, paginaAnterior));
      setHasMoreEventos(Boolean(evData.hasMore));
      setNextCursorEventos(evData.nextCursor ?? null);
    } catch {
      setErro('Erro ao carregar página anterior de webhooks.');
    } finally {
      setCarregandoMais(false);
    }
  }, [adminApiToken, nextCursorEventos, carregandoMais]);

  useEffect(() => {
    void carregarDadosWebhooks();
  }, [carregarDadosWebhooks]);

  useEffect(() => {
    if (!autoRefresh || !adminApiToken) return;
    const timer = window.setInterval(() => {
      void carregarDadosWebhooks();
    }, 15000);
    return () => window.clearInterval(timer);
  }, [autoRefresh, adminApiToken, carregarDadosWebhooks]);

  const eventosFiltrados = useMemo(() => {
    const termo = buscaTexto.trim().toLowerCase();
    return eventos.filter((ev) => {
      if (filtroProvedor !== 'todos' && ev.provedor !== filtroProvedor) return false;
      if (filtroResultado === 'sucesso' && ev.situacao === 'erro') return false;
      if (filtroResultado === 'falha' && ev.situacao !== 'erro') return false;
      if (filtroResultado === 'idempotente' && ev.situacao !== 'idempotente') return false;

      if (termo) {
        const alvo = [
          ev.id,
          ev.transacao_id,
          ev.referencia_externa,
          ev.codigo_autorizacao,
          ev.canal_rota,
          ev.mensagem_erro,
          String(ev.http_status),
        ]
          .join(' ')
          .toLowerCase();
        if (!alvo.includes(termo)) return false;
      }

      return true;
    });
  }, [eventos, filtroProvedor, filtroResultado, buscaTexto]);

  const originBase = typeof window !== 'undefined' ? window.location.origin : '';
  const endpointsConfig = useMemo(
    () => [
      {
        id: 'cielo',
        provedor: 'Cielo E-Commerce',
        metodo: 'POST',
        caminho: '/api/webhooks/cielo',
        urlCompleta: `${originBase}/api/webhooks/cielo`,
        descricao: 'Recebe notificações de Status / Change Notification (PaymentId e MerchantOrderId).',
      },
      {
        id: 'pix',
        provedor: 'PSP Pix (Bacen SPI)',
        metodo: 'POST',
        caminho: '/api/webhooks/pix',
        urlCompleta: `${originBase}/api/webhooks/pix`,
        descricao: 'Recebe liquidações Pix (txid, endToEndId e devoluções) com baixa instantânea.',
      },
      {
        id: 'pagamentos',
        provedor: 'Rota Unificada',
        metodo: 'POST',
        caminho: '/api/webhooks/pagamentos',
        urlCompleta: `${originBase}/api/webhooks/pagamentos`,
        descricao: 'Detecta automaticamente o provedor pelo corpo JSON e concilia no Firestore.',
      },
    ],
    [originBase]
  );

  const handleCopiarEndpoint = async (id: string, valor: string) => {
    try {
      await navigator.clipboard.writeText(valor);
      setEndpointCopiado(id);
      window.setTimeout(() => {
        setEndpointCopiado((prev) => (prev === id ? null : prev));
      }, 2200);
    } catch {
      setErro('Não foi possível copiar a URL para a área de transferência.');
    }
  };

  const handleDispararTeste = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!adminApiToken) {
      setErro('Sessão administrativa indisponível. Faça login novamente para testar.');
      return;
    }
    setErro(null);
    setFeedback(null);
    setDisparando(true);

    const isFalhaSimulada =
      simModo === 'falha_nao_encontrada' || simModo === 'falha_payload';

    try {
      const resp = await fetch('/api/webhooks/simular', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminApiToken}`,
        },
        body: JSON.stringify({
          provedor: simProvedor,
          transacaoId: simTransacaoId.trim().toUpperCase(),
          status: simModo === 'cancelada' ? 'cancelada' : 'aprovada',
          modo: isFalhaSimulada ? simModo : 'normal',
        }),
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        eventoId?: string;
        transacaoId?: string;
        status?: string;
        idempotent?: boolean;
        error?: string;
      };

      if (!resp.ok || !data.ok) {
        setErro(
          `Falha registrada no monitor (${data.eventoId ?? 'HTTP ' + resp.status}): ${
            data.error ?? 'Webhook rejeitado ao processar notificação.'
          }`
        );
      } else {
        setFeedback(
          data.idempotent
            ? `Sucesso (idempotente) · ${data.eventoId}: ${data.transacaoId} já estava ${data.status}.`
            : `Sucesso · Webhook ${simProvedor.toUpperCase()} (${data.eventoId}) atualizou ${data.transacaoId} para ${data.status} no Firestore.`
        );
        if (onAtualizouTransacao) {
          await onAtualizouTransacao();
        }
      }
      await carregarDadosWebhooks();
    } catch {
      setErro('Falha ao enviar evento de teste ao gerenciador de webhooks.');
    } finally {
      setDisparando(false);
    }
  };

  const handleReprocessar = async (eventoId: string) => {
    if (!adminApiToken) return;
    setErro(null);
    setFeedback(null);
    setReprocessandoId(eventoId);

    try {
      const resp = await fetch(
        `/api/webhooks/eventos/${encodeURIComponent(eventoId)}/reprocessar`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${adminApiToken}`,
          },
        }
      );
      const data = (await resp.json()) as {
        ok?: boolean;
        transacaoId?: string;
        status?: string;
        idempotent?: boolean;
        error?: string;
      };

      if (!resp.ok || !data.ok) {
        setErro(data.error ?? `Reprocessamento de ${eventoId} retornou falha.`);
      } else {
        setFeedback(
          `Evento ${eventoId} reprocessado com sucesso (${data.transacaoId} → ${data.status}).`
        );
        if (onAtualizouTransacao) {
          await onAtualizouTransacao();
        }
      }
      await carregarDadosWebhooks();
    } catch {
      setErro(`Erro ao reprocessar evento ${eventoId}.`);
    } finally {
      setReprocessandoId(null);
    }
  };

  const precisaIdTransacao = simModo === 'aprovada' || simModo === 'cancelada';

  return (
    <div className="space-y-6">
      {/* Cabeçalho dedicado */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700">
            <Webhook className="w-4 h-4" aria-hidden="true" />
            <span>Monitoramento & Gerenciamento · Cielo & PSP Pix</span>
          </div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900">
            Webhooks da Cielo e do PSP Pix
          </h1>
          <p className="text-sm text-slate-600">
            Acompanhe em tempo real o status de sucesso ou falha das notificações recebidas,
            inspecione payloads e reprocesse eventos com atualização automática no Firestore.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setAutoRefresh((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border rounded-lg transition-colors cursor-pointer ${
              autoRefresh
                ? 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            {autoRefresh ? (
              <Pause className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <Play className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>{autoRefresh ? 'Ao vivo (15s)' : 'Retomar ao vivo'}</span>
          </button>

          <button
            type="button"
            onClick={() => void carregarDadosWebhooks()}
            disabled={carregando}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${carregando ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>Atualizar agora</span>
          </button>
        </div>
      </div>

      {/* KPIs principais de Sucesso vs. Falha e Provedores */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
          <p className="text-xs font-medium text-slate-500">Notificações recebidas</p>
          <p className="font-mono text-2xl font-bold text-slate-900 tabular-nums">
            {resumo.total}
          </p>
          <p className="text-xs text-slate-600 tabular-nums">
            Cielo: <span className="font-semibold text-slate-800">{resumo.cielo}</span> · PSP
            Pix: <span className="font-semibold text-slate-800">{resumo.pix}</span>
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-slate-500">Status: Sucesso</p>
            <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md tabular-nums">
              <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
              <span>{resumo.taxaSucesso.toLocaleString('pt-BR')}%</span>
            </span>
          </div>
          <p className="font-mono text-2xl font-bold text-emerald-700 tabular-nums">
            {resumo.sucessos}
          </p>
          <p className="text-xs text-slate-600 tabular-nums">
            {resumo.processados} aplicada(s) · {resumo.idempotentes} idempotente(s)
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-slate-500">Status: Falha</p>
            {resumo.erros > 0 ? (
              <button
                type="button"
                onClick={() => setFiltroResultado('falha')}
                className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold text-red-800 bg-red-50 hover:bg-red-100 border border-red-200 rounded-md cursor-pointer"
              >
                <AlertTriangle className="w-3 h-3" aria-hidden="true" />
                <span>Ver falhas</span>
              </button>
            ) : (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md">
                Sem falhas
              </span>
            )}
          </div>
          <p
            className={`font-mono text-2xl font-bold tabular-nums ${
              resumo.erros > 0 ? 'text-red-700' : 'text-slate-900'
            }`}
          >
            {resumo.erros}
          </p>
          <p className="text-xs text-slate-600">
            {resumo.erros > 0
              ? 'Notificações com erro HTTP 4xx/5xx aguardando análise ou reenvio.'
              : 'Nenhuma notificação rejeitada até o momento.'}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-slate-500">Saúde por provedor</p>
            <Activity className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
          </div>
          <div className="space-y-1.5 text-xs tabular-nums">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-800">Cielo E-Commerce</span>
              <span>
                <span className="font-semibold text-emerald-700">{resumo.cieloSucesso} ok</span>
                {' · '}
                <span
                  className={`font-semibold ${
                    resumo.cieloErros > 0 ? 'text-red-700' : 'text-slate-500'
                  }`}
                >
                  {resumo.cieloErros} falha
                </span>
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-800">PSP Pix (Bacen)</span>
              <span>
                <span className="font-semibold text-emerald-700">{resumo.pixSucesso} ok</span>
                {' · '}
                <span
                  className={`font-semibold ${
                    resumo.pixErros > 0 ? 'text-red-700' : 'text-slate-500'
                  }`}
                >
                  {resumo.pixErros} falha
                </span>
              </span>
            </div>
            <p className="text-[11px] text-slate-500 pt-1 border-t border-slate-100">
              Última consulta: {formatIsoPtBr(ultimaConsultaEm)}
            </p>
          </div>
        </div>
      </div>

      {/* Feedback / Erros globais */}
      {erro && (
        <div
          role="alert"
          className="p-3.5 text-xs sm:text-sm font-medium text-red-900 bg-red-50 border border-red-200 rounded-xl flex items-start gap-2"
        >
          <XCircle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{erro}</span>
        </div>
      )}

      {feedback && (
        <div className="p-3.5 text-xs sm:text-sm font-medium text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-xl flex items-start gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{feedback}</span>
        </div>
      )}

      {/* Endpoints configurados e prontidão de segurança */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <button
          type="button"
          onClick={() => setMostrarConfigEndpoints((v) => !v)}
          className="w-full px-5 py-4 flex items-center justify-between gap-3 text-left hover:bg-slate-50 transition-colors cursor-pointer"
        >
          <div className="space-y-0.5">
            <h2 className="font-display text-sm font-bold text-slate-900">
              Endpoints de Recebimento & Verificação de Segurança
            </h2>
            <p className="text-xs text-slate-600">
              URLs oficiais para cadastro no painel da Cielo e do PSP Pix + status das chaves no
              servidor.
            </p>
          </div>
          <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600">
            <span>{mostrarConfigEndpoints ? 'Recolher' : 'Expandir'}</span>
            {mostrarConfigEndpoints ? (
              <ChevronUp className="w-4 h-4" aria-hidden="true" />
            ) : (
              <ChevronDown className="w-4 h-4" aria-hidden="true" />
            )}
          </span>
        </button>

        {mostrarConfigEndpoints && (
          <div className="px-5 pb-5 pt-2 border-t border-slate-200 space-y-4">
            {health && (
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-0.5">
                  <p className="text-slate-500">Token de Webhook</p>
                  <p
                    className={`font-semibold ${
                      health.webhookTokenConfigured ? 'text-emerald-700' : 'text-amber-700'
                    }`}
                  >
                    {health.webhookTokenConfigured
                      ? 'Configurado (WEBHOOK_SECRET_TOKEN)'
                      : 'Pendente no .env do servidor'}
                  </p>
                </div>
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-0.5">
                  <p className="text-slate-500">Assinatura HMAC-SHA256</p>
                  <p
                    className={`font-semibold ${
                      health.hmacSignatureConfigured ? 'text-emerald-700' : 'text-slate-700'
                    }`}
                  >
                    {health.hmacSignatureConfigured
                      ? 'Ativa (x-webhook-signature)'
                      : 'Opcional (token Bearer ativo)'}
                  </p>
                </div>
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-0.5">
                  <p className="text-slate-500">API Cielo E-Commerce</p>
                  <p
                    className={`font-semibold ${
                      health.cieloCredentialsConfigured ? 'text-emerald-700' : 'text-slate-700'
                    }`}
                  >
                    {health.cieloCredentialsConfigured
                      ? 'Consulta ativa de PaymentId'
                      : 'Recepção por payload direto'}
                  </p>
                </div>
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-0.5">
                  <p className="text-slate-500">Integração PSP Pix</p>
                  <p
                    className={`font-semibold ${
                      health.pixCredentialsConfigured ? 'text-emerald-700' : 'text-blue-700'
                    }`}
                  >
                    {health.pixCredentialsConfigured
                      ? 'PSP externo conectado'
                      : 'Vortex PSP Pix integrado'}
                  </p>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
              {endpointsConfig.map((ep) => (
                <div
                  key={ep.id}
                  className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900">{ep.provedor}</span>
                    <span className="px-1.5 py-0.5 font-mono text-[10px] font-semibold bg-slate-200 text-slate-800 rounded">
                      {ep.metodo}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-600 leading-relaxed">{ep.descricao}</p>
                  <div className="flex items-center justify-between gap-2 bg-white border border-slate-200 rounded-md px-2.5 py-1.5">
                    <code className="font-mono text-[11px] text-slate-800 truncate">
                      {ep.caminho}
                    </code>
                    <button
                      type="button"
                      onClick={() => void handleCopiarEndpoint(ep.id, ep.urlCompleta)}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 hover:text-blue-900 shrink-0 cursor-pointer"
                    >
                      {endpointCopiado === ep.id ? (
                        <>
                          <Check className="w-3 h-3 text-emerald-700" aria-hidden="true" />
                          <span className="text-emerald-700">Copiado</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" aria-hidden="true" />
                          <span>Copiar URL</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Tabela Principal: Monitor de Notificações Recebidas */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-bold text-slate-900">
              Notificações Recebidas & Conciliação ({eventosFiltrados.length})
            </h2>
            <p className="text-xs text-slate-600">
              Cada entrada exibe o resultado de processamento (Sucesso ou Falha), código HTTP,
              transação impactada e payload resumido.
            </p>
          </div>
          {resumo.ultimaNotificacaoEm && (
            <p className="text-xs text-slate-500 font-mono tabular-nums">
              Último evento: {formatIsoPtBr(resumo.ultimaNotificacaoEm)}
            </p>
          )}
        </div>

        {/* Barra de Filtros */}
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filtrar por status">
            {(
              [
                { id: 'todos', label: `Todas (${resumo.total})` },
                { id: 'sucesso', label: `Sucesso (${resumo.sucessos})` },
                { id: 'falha', label: `Falha (${resumo.erros})` },
                { id: 'idempotente', label: `Idempotentes (${resumo.idempotentes})` },
              ] as const
            ).map((tab) => {
              const ativo = filtroResultado === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFiltroResultado(tab.id)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer tabular-nums ${
                    ativo
                      ? tab.id === 'falha'
                        ? 'bg-red-700 text-white border-red-700'
                        : tab.id === 'sucesso'
                          ? 'bg-emerald-700 text-white border-emerald-700'
                          : 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filtrar por provedor"
              value={filtroProvedor}
              onChange={(e) =>
                setFiltroProvedor(e.target.value as 'todos' | 'cielo' | 'pix')
              }
              className="px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-lg"
            >
              <option value="todos">Todos os provedores ({resumo.total})</option>
              <option value="cielo">Cielo ({resumo.cielo})</option>
              <option value="pix">PSP Pix ({resumo.pix})</option>
            </select>

            <div className="relative">
              <Search
                className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                value={buscaTexto}
                onChange={(e) => setBuscaTexto(e.target.value)}
                placeholder="Buscar TRX, evento, erro..."
                className="pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg w-52 focus:outline-none focus:ring-2 focus:ring-blue-700"
              />
            </div>
          </div>
        </div>

        {/* Tabela */}
        <div className="overflow-x-auto border border-slate-200 rounded-lg">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
              <tr>
                <th className="py-2.5 px-3 font-semibold">Status (Sucesso / Falha)</th>
                <th className="py-2.5 px-3 font-semibold">Provedor & Canal</th>
                <th className="py-2.5 px-3 font-semibold">Evento / Referência</th>
                <th className="py-2.5 px-3 font-semibold">Transação & Transição</th>
                <th className="py-2.5 px-3 font-semibold">Tentativas & Recebido em</th>
                <th className="py-2.5 px-3 font-semibold text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {!adminApiToken ? (
                <tr>
                  <td colSpan={6} className="py-8 px-4 text-center text-slate-500">
                    Autentique-se novamente no painel para habilitar a consulta protegida das
                    notificações de webhook.
                  </td>
                </tr>
              ) : eventosFiltrados.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 px-4 text-center text-slate-500">
                    Nenhuma notificação encontrada para os filtros selecionados.
                  </td>
                </tr>
              ) : (
                eventosFiltrados.map((ev) => {
                  const isFalha = ev.situacao === 'erro';
                  const isIdempotente = ev.situacao === 'idempotente';
                  const expandido = eventoExpandidoId === ev.id;

                  return (
                    <FragmentRow
                      key={ev.id}
                      ev={ev}
                      isFalha={isFalha}
                      isIdempotente={isIdempotente}
                      expandido={expandido}
                      reprocessando={reprocessandoId === ev.id}
                      onToggleExpand={() =>
                        setEventoExpandidoId((prev) => (prev === ev.id ? null : ev.id))
                      }
                      onReprocessar={() => void handleReprocessar(ev.id)}
                    />
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <p className="text-[11px] text-slate-500 tabular-nums">
            Exibindo {eventosFiltrados.length} notificação(ões) carregada(s) do Firestore (
            {eventos.length} no total carregado).
          </p>
          {hasMoreEventos && nextCursorEventos && (
            <button
              type="button"
              onClick={() => void carregarMaisEventos()}
              disabled={carregandoMais}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 disabled:opacity-60 border border-slate-200 rounded-lg cursor-pointer"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${carregandoMais ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>
                {carregandoMais ? 'Carregando anteriores...' : 'Carregar notificações anteriores'}
              </span>
            </button>
          )}
        </div>
      </section>

      {/* Simulador e Diagnóstico Controlado */}
      <form
        onSubmit={handleDispararTeste}
        className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
      >
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs font-semibold text-blue-700">
            <ShieldCheck className="w-4 h-4" aria-hidden="true" />
            <span>Simulador Controlado de Notificações</span>
          </div>
          <h2 className="font-display text-sm font-bold text-slate-900">
            Testar Sucesso ou Falha no Processamento Backend
          </h2>
          <p className="text-xs text-slate-600">
            Dispare uma notificação autenticada da Cielo ou do PSP Pix para validar conciliação
            automática no Firestore ou registrar cenários de falha (HTTP 400 / 404).
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
          <label className="block space-y-1">
            <span className="text-xs font-medium text-slate-600">Provedor</span>
            <select
              value={simProvedor}
              onChange={(e) => setSimProvedor(e.target.value as 'cielo' | 'pix')}
              className="w-full px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-lg"
            >
              <option value="pix">PSP Pix (Bacen SPI)</option>
              <option value="cielo">Cielo E-Commerce</option>
            </select>
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-medium text-slate-600">Cenário da notificação</span>
            <select
              value={simModo}
              onChange={(e) => setSimModo(e.target.value as ModoSimulacao)}
              className="w-full px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-lg"
            >
              <option value="aprovada">Sucesso · Pagamento aprovado/liquidado</option>
              <option value="cancelada">Sucesso · Cancelamento/devolução</option>
              <option value="falha_nao_encontrada">
                Falha · Transação inexistente (HTTP 404)
              </option>
              <option value="falha_payload">
                Falha · Payload sem identificador (HTTP 400)
              </option>
            </select>
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-medium text-slate-600">
              Transação (TRX) {precisaIdTransacao ? '*' : '(automático)'}
            </span>
            <input
              type="text"
              list="trx-webhook-options"
              value={
                simModo === 'falha_nao_encontrada'
                  ? 'TRX-999999'
                  : simModo === 'falha_payload'
                    ? 'SEM_ID'
                    : simTransacaoId
              }
              disabled={!precisaIdTransacao}
              onChange={(e) => setSimTransacaoId(e.target.value.toUpperCase())}
              placeholder="TRX-000001"
              className="w-full px-3 py-2 text-xs font-mono bg-white disabled:bg-slate-100 disabled:text-slate-500 border border-slate-300 rounded-lg"
            />
            <datalist id="trx-webhook-options">
              {transacoes.slice(0, 20).map((t) => (
                <option key={t.id} value={t.id}>
                  {t.id} · {t.forma_pagamento.toUpperCase()} · {t.status}
                </option>
              ))}
            </datalist>
          </label>

          <button
            type="submit"
            disabled={
              disparando ||
              !adminApiToken ||
              (precisaIdTransacao && !simTransacaoId.trim())
            }
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{disparando ? 'Disparando...' : 'Disparar teste'}</span>
          </button>
        </div>
      </form>
    </div>
  );
}

interface FragmentRowProps {
  ev: WebhookEventoItem;
  isFalha: boolean;
  isIdempotente: boolean;
  expandido: boolean;
  reprocessando: boolean;
  onToggleExpand: () => void;
  onReprocessar: () => void;
}

function FragmentRow({
  ev,
  isFalha,
  isIdempotente,
  expandido,
  reprocessando,
  onToggleExpand,
  onReprocessar,
}: FragmentRowProps) {
  return (
    <>
      <tr className={isFalha ? 'bg-red-50/35 hover:bg-red-50/60' : 'hover:bg-slate-50/80'}>
        <td className="py-3 px-3 align-top">
          <div className="space-y-1">
            <span
              className={`inline-flex items-center gap-1.5 px-2 py-0.5 text-[11px] font-semibold rounded-md border tabular-nums ${
                isFalha
                  ? 'bg-red-50 text-red-800 border-red-200'
                  : isIdempotente
                    ? 'bg-blue-50 text-blue-800 border-blue-200'
                    : 'bg-emerald-50 text-emerald-800 border-emerald-200'
              }`}
            >
              {isFalha ? (
                <XCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              ) : isIdempotente ? (
                <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              )}
              <span>
                {isFalha
                  ? `Falha · HTTP ${ev.http_status}`
                  : isIdempotente
                    ? `Sucesso (Idempotente) · HTTP ${ev.http_status}`
                    : `Sucesso · HTTP ${ev.http_status}`}
              </span>
            </span>
            {ev.mensagem_erro && (
              <p className="text-[11px] text-red-800 max-w-xs line-clamp-2">
                {ev.mensagem_erro}
              </p>
            )}
          </div>
        </td>

        <td className="py-3 px-3 align-top">
          <p className="font-semibold text-slate-900">
            {ev.provedor === 'cielo' ? 'Cielo E-Commerce' : 'PSP Pix'}
          </p>
          <p className="font-mono text-[11px] text-slate-500">{ev.canal_rota}</p>
        </td>

        <td className="py-3 px-3 align-top">
          <p className="font-mono font-semibold text-slate-800">{ev.id}</p>
          {ev.referencia_externa && (
            <p className="font-mono text-[11px] text-slate-500 truncate max-w-[180px]">
              Ref: {ev.referencia_externa}
            </p>
          )}
        </td>

        <td className="py-3 px-3 align-top">
          <p className="font-mono font-semibold text-blue-700">{ev.transacao_id || 'N/A'}</p>
          <p className="font-mono text-[11px] text-slate-600">
            {ev.status_anterior} → {ev.status_novo}
          </p>
          {ev.codigo_autorizacao && (
            <p className="font-mono text-[11px] text-slate-500 truncate max-w-[180px]">
              Auth: {ev.codigo_autorizacao}
            </p>
          )}
        </td>

        <td className="py-3 px-3 align-top font-mono text-slate-600 tabular-nums whitespace-nowrap">
          <p>{formatIsoPtBr(ev.recebido_em)}</p>
          <p className="text-[11px] text-slate-500">
            {ev.tentativas} tentativa{ev.tentativas === 1 ? '' : 's'}
          </p>
        </td>

        <td className="py-3 px-3 align-top text-right whitespace-nowrap">
          <div className="inline-flex items-center gap-1.5">
            <button
              type="button"
              onClick={onToggleExpand}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-md cursor-pointer"
            >
              <span>{expandido ? 'Ocultar' : 'Payload'}</span>
              {expandido ? (
                <ChevronUp className="w-3 h-3" aria-hidden="true" />
              ) : (
                <ChevronDown className="w-3 h-3" aria-hidden="true" />
              )}
            </button>

            <button
              type="button"
              disabled={reprocessando}
              onClick={onReprocessar}
              className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md border cursor-pointer disabled:opacity-50 ${
                isFalha
                  ? 'text-white bg-red-700 hover:bg-red-800 border-red-700'
                  : 'text-slate-700 bg-white hover:bg-slate-100 border-slate-200'
              }`}
            >
              <RotateCcw className="w-3 h-3" aria-hidden="true" />
              <span>{reprocessando ? 'Reenviando...' : 'Reprocessar'}</span>
            </button>
          </div>
        </td>
      </tr>

      {expandido && (
        <tr className="bg-slate-50">
          <td colSpan={6} className="px-4 py-3 border-t border-slate-200">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <div className="lg:col-span-5 space-y-2 text-xs">
                <p className="font-semibold text-slate-900">Detalhes da Notificação</p>
                <div className="bg-white border border-slate-200 rounded-lg p-3 space-y-1.5">
                  <p>
                    <span className="text-slate-500">Evento:</span>{' '}
                    <span className="font-mono text-slate-800">{ev.id}</span>
                  </p>
                  <p>
                    <span className="text-slate-500">Última atualização:</span>{' '}
                    <span className="font-mono text-slate-800 tabular-nums">
                      {formatIsoPtBr(ev.atualizado_em)}
                    </span>
                  </p>
                  <p>
                    <span className="text-slate-500">Situação interna:</span>{' '}
                    <span className="font-mono text-slate-800">{ev.situacao}</span>
                  </p>
                  {ev.mensagem_erro ? (
                    <div className="pt-1.5 border-t border-slate-100">
                      <p className="font-semibold text-red-800">Diagnóstico do erro:</p>
                      <p className="text-red-700 break-words">{ev.mensagem_erro}</p>
                    </div>
                  ) : (
                    <div className="pt-1.5 border-t border-slate-100">
                      <p className="font-semibold text-emerald-800">
                        Notificação conciliada sem erros.
                      </p>
                    </div>
                  )}
                </div>
              </div>

              <div className="lg:col-span-7 space-y-2 text-xs">
                <p className="font-semibold text-slate-900">
                  Payload Recebido (sanitizado)
                </p>
                <pre className="bg-slate-950 text-slate-100 p-3 rounded-lg text-[11px] font-mono overflow-x-auto max-h-56">
                  {formatJsonPreview(ev.payload_resumo)}
                </pre>
              </div>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}
