import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  collection,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  Timestamp,
  where,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  ArrowUpRight,
  BarChart3,
  Database,
  Layers,
  RefreshCw,
  TrendingUp,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../firebase';
import type {
  FinalidadeTransacao,
  FormaPagamento,
  ParceiroRecebedor,
  StatusTransacao,
  Transacao,
} from '../services/pagamentosService';
import { mapParceiro } from '../services/pagamentosService';
import {
  PERIODO_DASHBOARD_OPTIONS,
  type PeriodoDashboard,
} from './Dashboard';
import {
  agregarRecebimentosDiarios,
  type DiaRecebimentoItem,
  type EscopoStatusRecebimento,
} from '../utils/dailyPaymentsAnalytics';

export interface DashboardChartsProps {
  periodo?: PeriodoDashboard;
  onPeriodoChange?: (periodo: PeriodoDashboard) => void;
  onOpenTransacoes?: (forma: FormaPagamento | 'todas') => void;
  showPeriodoSelector?: boolean;
  showDailyTable?: boolean;
}

interface PixCobrancaResumo {
  txid: string;
  transacao_id: string;
  status_psp: string;
  valor_final: number;
}

const PERIODO_TITULO: Record<PeriodoDashboard, string> = {
  hoje: 'Hoje',
  '7d': 'Últimos 7 dias',
  '30d': 'Últimos 30 dias',
  '90d': 'Últimos 90 dias',
  tudo: 'Histórico Completo',
};

function formatBRL(value: number): string {
  return value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function formatBRLCompact(value: number): string {
  if (value >= 1_000_000) return `R$ ${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `R$ ${(value / 1_000).toFixed(1)}k`;
  return `R$ ${value.toFixed(0)}`;
}

function parseTimestamp(value: unknown): Date | null {
  if (value instanceof Timestamp) return value.toDate();
  return null;
}

function mapTransacaoSnapshot(d: QueryDocumentSnapshot): Transacao {
  const data = d.data();
  return {
    id: String(data.id ?? d.id),
    codigo_usuario: String(data.codigo_usuario ?? ''),
    codigo_parceiro: String(data.codigo_parceiro ?? ''),
    nome_parceiro: String(data.nome_parceiro ?? ''),
    valor: Number(data.valor ?? 0),
    taxa_aplicada: Number(data.taxa_aplicada ?? 0),
    valor_final: Number(data.valor_final ?? 0),
    forma_pagamento: (data.forma_pagamento as FormaPagamento) ?? 'pix',
    parcelas: Number(data.parcelas ?? 1),
    finalidade: (data.finalidade as FinalidadeTransacao) ?? 'pagamento_produto',
    pontos_comprados: Number(data.pontos_comprados ?? 0),
    status: (data.status as StatusTransacao) ?? 'pendente',
    data: parseTimestamp(data.data),
    comprovante_url: String(data.comprovante_url ?? ''),
    codigo_autorizacao: String(data.codigo_autorizacao ?? ''),
  };
}

function getWindowStartTimestamp(periodo: PeriodoDashboard): Timestamp {
  if (periodo === 'tudo') {
    return Timestamp.fromMillis(0);
  }
  const inicio = new Date();
  inicio.setHours(0, 0, 0, 0);
  if (periodo === '7d') {
    inicio.setDate(inicio.getDate() - 6);
  } else if (periodo === '30d') {
    inicio.setDate(inicio.getDate() - 29);
  } else if (periodo === '90d') {
    inicio.setDate(inicio.getDate() - 89);
  }
  return Timestamp.fromDate(inicio);
}

function logAndExtractFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string
): string {
  try {
    handleFirestoreError(error, operationType, path);
  } catch {
    // O erro estruturado já foi registrado via console.error em handleFirestoreError
  }
  return error instanceof Error
    ? error.message
    : `Erro ao consultar a coleção ${path} no Firestore.`;
}

export function DashboardCharts({
  periodo,
  onPeriodoChange,
  onOpenTransacoes,
  showPeriodoSelector = true,
  showDailyTable = false,
}: DashboardChartsProps) {
  const [periodoLocal, setPeriodoLocal] = useState<PeriodoDashboard>('30d');
  const [parceiroSelecionado, setParceiroSelecionado] = useState<string>('todos');
  const [escopoStatus, setEscopoStatus] =
    useState<EscopoStatusRecebimento>('aprovadas');
  const [agrupamento, setAgrupamento] = useState<'consolidado' | 'detalhado'>(
    'consolidado'
  );
  const [metrica, setMetrica] = useState<'valor' | 'quantidade'>('valor');
  const [tipoGrafico, setTipoGrafico] = useState<
    'barras' | 'empilhado' | 'area'
  >('barras');

  // Estados alimentados diretamente pelas coleções do Firestore
  const [transacoesFirestore, setTransacoesFirestore] = useState<Transacao[]>([]);
  const [parceirosFirestore, setParceirosFirestore] = useState<ParceiroRecebedor[]>([]);
  const [pixCobrancas, setPixCobrancas] = useState<PixCobrancaResumo[]>([]);
  const [carregandoTrx, setCarregandoTrx] = useState<boolean>(true);
  const [sincronizandoManual, setSincronizandoManual] = useState<boolean>(false);
  const [erroFirestore, setErroFirestore] = useState<string | null>(null);
  const [ultimaSincronizacao, setUltimaSincronizacao] = useState<Date | null>(null);

  const periodoAtivo = periodo ?? periodoLocal;
  const selecionarPeriodo = (next: PeriodoDashboard) => {
    if (onPeriodoChange) {
      onPeriodoChange(next);
    } else {
      setPeriodoLocal(next);
    }
  };

  // Assinatura em tempo real das coleções Firestore (transacoes, parceiros_recebedores, pix_cobrancas)
  useEffect(() => {
    setCarregandoTrx(true);
    setErroFirestore(null);

    const inicioJanelaTs = getWindowStartTimestamp(periodoAtivo);
    const transacoesQuery = query(
      collection(db, 'transacoes'),
      where('data', '>=', inicioJanelaTs),
      orderBy('data', 'desc'),
      limit(1000)
    );

    const unsubTransacoes = onSnapshot(
      transacoesQuery,
      (snap) => {
        setTransacoesFirestore(snap.docs.map(mapTransacaoSnapshot));
        setCarregandoTrx(false);
        setUltimaSincronizacao(new Date());
      },
      (error) => {
        const msg = logAndExtractFirestoreError(
          error,
          OperationType.LIST,
          'transacoes'
        );
        setErroFirestore(msg);
        setCarregandoTrx(false);
      }
    );

    const parceirosQuery = query(
      collection(db, 'parceiros_recebedores'),
      where('ativo', 'in', [true, false]),
      limit(200)
    );

    const unsubParceiros = onSnapshot(
      parceirosQuery,
      (snap) => {
        const lista = snap.docs
          .map((d) => mapParceiro({ ...d.data(), codigo_parceiro: d.id }))
          .sort((a, b) => a.codigo_parceiro.localeCompare(b.codigo_parceiro));
        setParceirosFirestore(lista);
      },
      (error) => {
        logAndExtractFirestoreError(
          error,
          OperationType.LIST,
          'parceiros_recebedores'
        );
      }
    );

    const pixQuery = query(
      collection(db, 'pix_cobrancas'),
      where('transacao_id', '>=', 'TRX-'),
      orderBy('transacao_id', 'desc'),
      limit(300)
    );

    const unsubPix = onSnapshot(
      pixQuery,
      (snap) => {
        setPixCobrancas(
          snap.docs.map((d) => {
            const raw = d.data();
            return {
              txid: String(raw.txid ?? d.id),
              transacao_id: String(raw.transacao_id ?? ''),
              status_psp: String(raw.status_psp ?? 'ATIVA'),
              valor_final: Number(raw.valor_final ?? 0),
            };
          })
        );
      },
      (error) => {
        logAndExtractFirestoreError(error, OperationType.LIST, 'pix_cobrancas');
      }
    );

    return () => {
      unsubTransacoes();
      unsubParceiros();
      unsubPix();
    };
  }, [periodoAtivo]);

  const handleSincronizarFirestore = useCallback(async () => {
    setSincronizandoManual(true);
    setErroFirestore(null);
    const inicioJanelaTs = getWindowStartTimestamp(periodoAtivo);

    try {
      const [trxSnap, parcSnap, pixSnap] = await Promise.all([
        getDocs(
          query(
            collection(db, 'transacoes'),
            where('data', '>=', inicioJanelaTs),
            orderBy('data', 'desc'),
            limit(1000)
          )
        ),
        getDocs(
          query(
            collection(db, 'parceiros_recebedores'),
            where('ativo', 'in', [true, false]),
            limit(200)
          )
        ),
        getDocs(
          query(
            collection(db, 'pix_cobrancas'),
            where('transacao_id', '>=', 'TRX-'),
            orderBy('transacao_id', 'desc'),
            limit(300)
          )
        ),
      ]);

      setTransacoesFirestore(trxSnap.docs.map(mapTransacaoSnapshot));
      setParceirosFirestore(
        parcSnap.docs
          .map((d) => mapParceiro({ ...d.data(), codigo_parceiro: d.id }))
          .sort((a, b) => a.codigo_parceiro.localeCompare(b.codigo_parceiro))
      );
      setPixCobrancas(
        pixSnap.docs.map((d) => {
          const raw = d.data();
          return {
            txid: String(raw.txid ?? d.id),
            transacao_id: String(raw.transacao_id ?? ''),
            status_psp: String(raw.status_psp ?? 'ATIVA'),
            valor_final: Number(raw.valor_final ?? 0),
          };
        })
      );
      setUltimaSincronizacao(new Date());
    } catch (error) {
      const msg = logAndExtractFirestoreError(
        error,
        OperationType.LIST,
        'transacoes'
      );
      setErroFirestore(msg);
    } finally {
      setSincronizandoManual(false);
    }
  }, [periodoAtivo]);

  const transacoesFiltradasPorParceiro = useMemo(() => {
    if (parceiroSelecionado === 'todos') {
      return transacoesFirestore;
    }
    return transacoesFirestore.filter(
      (t) => t.codigo_parceiro === parceiroSelecionado
    );
  }, [transacoesFirestore, parceiroSelecionado]);

  const { serieDiaria, resumo } = useMemo(
    () =>
      agregarRecebimentosDiarios(
        transacoesFiltradasPorParceiro,
        periodoAtivo,
        escopoStatus
      ),
    [transacoesFiltradasPorParceiro, periodoAtivo, escopoStatus]
  );

  const resumoPixPsp = useMemo(() => {
    let ativas = 0;
    let concluidas = 0;
    for (const cob of pixCobrancas) {
      if (cob.status_psp === 'ATIVA') ativas += 1;
      else if (cob.status_psp === 'CONCLUIDA') concluidas += 1;
    }
    return { total: pixCobrancas.length, ativas, concluidas };
  }, [pixCobrancas]);

  const diasComMovimento = useMemo(
    () =>
      serieDiaria
        .filter((d) => d.totalQtd > 0)
        .slice()
        .reverse(),
    [serieDiaria]
  );

  const semDadosNoPeriodo = resumo.totalQtd === 0;
  const chartStacked = tipoGrafico === 'empilhado';

  const renderTooltip = ({
    active,
    payload,
  }: {
    active?: boolean;
    payload?: ReadonlyArray<{ payload?: DiaRecebimentoItem }>;
  }) => {
    if (!active || !payload || payload.length === 0) return null;
    const item = payload[0]?.payload;
    if (!item) return null;

    return (
      <div className="bg-slate-900 border border-slate-800 rounded-lg p-3 text-xs text-slate-100 shadow-lg space-y-2 min-w-[260px]">
        <div className="flex items-center justify-between gap-3">
          <p className="font-semibold text-white">{item.dataCompleta}</p>
          <span className="font-mono text-[11px] text-slate-400 tabular-nums">
            {item.totalQtd} trx
          </span>
        </div>
        <div className="border-t border-slate-800 pt-1.5 space-y-1 font-mono tabular-nums">
          <div className="flex items-center justify-between gap-4">
            <span className="text-emerald-300">Pix:</span>
            <span>
              {formatBRL(item.pixValor)} ({item.pixQtd})
            </span>
          </div>
          {agrupamento === 'consolidado' ? (
            <>
              <div className="flex items-center justify-between gap-4">
                <span className="text-blue-300">Cartões (Créd. + Déb.):</span>
                <span>
                  {formatBRL(item.cartoesValor)} ({item.cartoesQtd})
                </span>
              </div>
              <div className="flex items-center justify-between gap-4 text-[11px] text-slate-400 pl-2">
                <span>Crédito / Débito:</span>
                <span>
                  {formatBRLCompact(item.creditoValor)} /{' '}
                  {formatBRLCompact(item.debitoValor)}
                </span>
              </div>
            </>
          ) : (
            <>
              <div className="flex items-center justify-between gap-4">
                <span className="text-blue-300">Cartão Crédito:</span>
                <span>
                  {formatBRL(item.creditoValor)} ({item.creditoQtd})
                </span>
              </div>
              <div className="flex items-center justify-between gap-4">
                <span className="text-sky-300">Cartão Débito:</span>
                <span>
                  {formatBRL(item.debitoValor)} ({item.debitoQtd})
                </span>
              </div>
            </>
          )}
          <div className="flex items-center justify-between gap-4 pt-1 border-t border-slate-800 text-white font-semibold">
            <span>Total do dia:</span>
            <span>{formatBRL(item.totalValor)}</span>
          </div>
          <div className="flex items-center justify-between gap-4 text-[11px] text-slate-400">
            <span>Taxas / Líquido:</span>
            <span>
              -{formatBRL(item.taxasValor)} · {formatBRL(item.liquidoValor)}
            </span>
          </div>
        </div>
      </div>
    );
  };

  return (
    <section
      aria-label="Volume diário de pagamentos Pix vs Cartões via Firestore"
      className="bg-white border border-slate-200 rounded-xl overflow-hidden"
    >
      {/* Cabeçalho e Filtros Firestore */}
      <div className="px-5 py-4 sm:px-6 border-b border-slate-100 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700">
                <Database className="w-3.5 h-3.5 text-blue-700" aria-hidden="true" />
                <span>Firestore Tempo Real</span>
              </span>
              <span aria-hidden="true">·</span>
              <span>{PERIODO_TITULO[periodoAtivo]}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                {transacoesFiltradasPorParceiro.length} registro(s) ·{' '}
                {resumo.diasComMovimento}/{resumo.diasNaJanela} dia(s) ativos
              </span>
              {ultimaSincronizacao && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums text-slate-400">
                    Sync{' '}
                    {ultimaSincronizacao.toLocaleTimeString('pt-BR', {
                      hour: '2-digit',
                      minute: '2-digit',
                      second: '2-digit',
                    })}
                  </span>
                </>
              )}
            </div>
            <h2 className="font-display text-base sm:text-lg font-bold text-slate-900 text-balance">
              Volume Diário de Pagamentos: Pix vs. Cartões
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {showPeriodoSelector && (
              <div
                role="group"
                aria-label="Período da consulta Firestore"
                className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg"
              >
                {PERIODO_DASHBOARD_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => selecionarPeriodo(opt.id)}
                    className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      periodoAtivo === opt.id
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}

            <button
              type="button"
              onClick={() => void handleSincronizarFirestore()}
              disabled={sincronizandoManual}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${
                  sincronizandoManual || carregandoTrx ? 'animate-spin' : ''
                }`}
                aria-hidden="true"
              />
              <span>
                {sincronizandoManual ? 'Sincronizando...' : 'Sincronizar Firestore'}
              </span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {/* Filtro por Parceiro (Firestore parceiros_recebedores) */}
            <label className="inline-flex items-center gap-1.5 text-xs text-slate-600">
              <span className="font-semibold">Parceiro:</span>
              <select
                aria-label="Filtrar volume diário por parceiro"
                value={parceiroSelecionado}
                onChange={(e) => setParceiroSelecionado(e.target.value)}
                className="px-2.5 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
              >
                <option value="todos">Todos os parceiros</option>
                <option value="VTXMAIS">VTXMais (Pontos)</option>
                {parceirosFirestore.map((p) => (
                  <option key={p.codigo_parceiro} value={p.codigo_parceiro}>
                    {p.codigo_parceiro} · {p.razao_social}
                  </option>
                ))}
              </select>
            </label>

            {/* Escopo Status */}
            <div
              role="group"
              aria-label="Filtrar status das transações"
              className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg"
            >
              <button
                type="button"
                onClick={() => setEscopoStatus('aprovadas')}
                className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  escopoStatus === 'aprovadas'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Aprovadas
              </button>
              <button
                type="button"
                onClick={() => setEscopoStatus('processadas')}
                className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  escopoStatus === 'processadas'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Aprov. + Pendentes
              </button>
            </div>

            {/* Agrupamento */}
            <div
              role="group"
              aria-label="Agrupamento Pix e Cartões"
              className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg"
            >
              <button
                type="button"
                onClick={() => setAgrupamento('consolidado')}
                className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  agrupamento === 'consolidado'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Pix vs Cartões
              </button>
              <button
                type="button"
                onClick={() => setAgrupamento('detalhado')}
                className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  agrupamento === 'detalhado'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Pix · Crédito · Débito
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Métrica */}
            <div
              role="group"
              aria-label="Selecionar métrica do gráfico"
              className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg"
            >
              <button
                type="button"
                onClick={() => setMetrica('valor')}
                className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  metrica === 'valor'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Volume (R$)
              </button>
              <button
                type="button"
                onClick={() => setMetrica('quantidade')}
                className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  metrica === 'quantidade'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Quantidade
              </button>
            </div>

            {/* Tipo de Gráfico */}
            <div
              role="group"
              aria-label="Selecionar tipo de gráfico Recharts"
              className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg"
            >
              <button
                type="button"
                onClick={() => setTipoGrafico('barras')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  tipoGrafico === 'barras'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <BarChart3 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Barras</span>
              </button>
              <button
                type="button"
                onClick={() => setTipoGrafico('empilhado')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  tipoGrafico === 'empilhado'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Layers className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Empilhado</span>
              </button>
              <button
                type="button"
                onClick={() => setTipoGrafico('area')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  tipoGrafico === 'area'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <TrendingUp className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Tendência</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {erroFirestore && (
        <div
          role="alert"
          className="px-5 py-3 bg-red-50 border-b border-red-200 flex flex-wrap items-center justify-between gap-3 text-xs text-red-900"
        >
          <span className="inline-flex items-center gap-2 font-medium">
            <AlertTriangle className="w-4 h-4 text-red-700 shrink-0" aria-hidden="true" />
            <span>Não foi possível ler dados do Firestore: {erroFirestore}</span>
          </span>
          <button
            type="button"
            onClick={() => void handleSincronizarFirestore()}
            className="px-3 py-1 font-semibold text-red-900 bg-white border border-red-300 rounded-md hover:bg-red-100 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Tentar novamente
          </button>
        </div>
      )}

      {/* Faixa de Resumo Financeiro */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-100 border-b border-slate-100 bg-slate-50/50">
        <div className="px-5 py-4 space-y-1">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-xs font-semibold text-slate-600">
              <span
                className="w-2.5 h-2.5 rounded-sm bg-emerald-600 shrink-0"
                aria-hidden="true"
              />
              <span>Pix</span>
            </span>
            {onOpenTransacoes && (
              <button
                type="button"
                onClick={() => onOpenTransacoes('pix')}
                className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-emerald-700 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>Ver Pix</span>
                <ArrowUpRight className="w-3 h-3" aria-hidden="true" />
              </button>
            )}
          </div>
          <p className="font-display text-xl font-bold text-slate-900 tabular-nums">
            {formatBRL(resumo.pixValorTotal)}
          </p>
          <p className="font-mono text-[11px] text-slate-500 tabular-nums truncate">
            {resumo.pixQtdTotal} trx · {resumo.pixSharePct}% · Cob. PSP:{' '}
            {resumoPixPsp.concluidas}/{resumoPixPsp.total}
          </p>
        </div>

        <div className="px-5 py-4 space-y-1">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-xs font-semibold text-slate-600">
              <span
                className="w-2.5 h-2.5 rounded-sm bg-blue-700 shrink-0"
                aria-hidden="true"
              />
              <span>Cartões (Créd. + Déb.)</span>
            </span>
            {onOpenTransacoes && (
              <div className="inline-flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => onOpenTransacoes('credito')}
                  className="text-[11px] font-semibold text-blue-700 hover:underline whitespace-nowrap cursor-pointer"
                >
                  Crédito
                </button>
                <span className="text-slate-300 text-[11px]" aria-hidden="true">
                  /
                </span>
                <button
                  type="button"
                  onClick={() => onOpenTransacoes('debito')}
                  className="text-[11px] font-semibold text-sky-700 hover:underline whitespace-nowrap cursor-pointer"
                >
                  Débito
                </button>
              </div>
            )}
          </div>
          <p className="font-display text-xl font-bold text-slate-900 tabular-nums">
            {formatBRL(resumo.cartoesValorTotal)}
          </p>
          <p className="font-mono text-[11px] text-slate-500 tabular-nums truncate">
            Créd. {formatBRLCompact(resumo.creditoValorTotal)} (
            {resumo.creditoQtdTotal}) · Déb.{' '}
            {formatBRLCompact(resumo.debitoValorTotal)} ({resumo.debitoQtdTotal}
            ) · {resumo.cartoesSharePct}%
          </p>
        </div>

        <div className="px-5 py-4 space-y-1">
          <p className="text-xs font-semibold text-slate-600">
            Total Recebido &amp; Líquido
          </p>
          <p className="font-display text-xl font-bold text-slate-900 tabular-nums">
            {formatBRL(resumo.totalValor)}
          </p>
          <p className="font-mono text-[11px] text-slate-500 tabular-nums truncate">
            Líq. {formatBRL(resumo.liquidoTotal)} · Média/dia{' '}
            {formatBRLCompact(resumo.mediaDiariaValor)} · Taxas{' '}
            {formatBRLCompact(resumo.taxasTotal)}
          </p>
        </div>

        <div className="px-5 py-4 space-y-1">
          <p className="text-xs font-semibold text-slate-600">
            Dia de Maior Recebimento
          </p>
          <p className="font-display text-xl font-bold text-slate-900 tabular-nums">
            {resumo.diaPico ? formatBRL(resumo.diaPico.totalValor) : '—'}
          </p>
          <p className="font-mono text-[11px] text-slate-500 tabular-nums truncate">
            {resumo.diaPico
              ? `${resumo.diaPico.dataCompleta} · Pix ${formatBRLCompact(
                  resumo.diaPico.pixValor
                )} / Cartões ${formatBRLCompact(resumo.diaPico.cartoesValor)}`
              : 'Sem movimento no período'}
          </p>
        </div>
      </div>

      {/* Barra Proporcional Pix vs Crédito vs Débito */}
      {resumo.totalValor > 0 && (
        <div className="px-5 py-3 sm:px-6 border-b border-slate-100 space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-600 tabular-nums">
            <span className="font-sans font-semibold text-slate-700">
              Participação por meio de pagamento
            </span>
            <span>
              Pix {resumo.pixSharePct}% · Crédito {resumo.creditoSharePct}% ·
              Débito {resumo.debitoSharePct}%
            </span>
          </div>
          <div
            className="w-full h-2 bg-slate-100 rounded-full overflow-hidden flex"
            role="img"
            aria-label={`Distribuição: Pix ${resumo.pixSharePct}%, Crédito ${resumo.creditoSharePct}%, Débito ${resumo.debitoSharePct}%`}
          >
            {resumo.pixSharePct > 0 && (
              <div
                className="h-full bg-emerald-600"
                style={{ width: `${resumo.pixSharePct}%` }}
              />
            )}
            {resumo.creditoSharePct > 0 && (
              <div
                className="h-full bg-blue-700"
                style={{ width: `${resumo.creditoSharePct}%` }}
              />
            )}
            {resumo.debitoSharePct > 0 && (
              <div
                className="h-full bg-sky-600"
                style={{ width: `${resumo.debitoSharePct}%` }}
              />
            )}
          </div>
        </div>
      )}

      {/* Gráfico Recharts */}
      <div className="p-5 sm:p-6">
        {carregandoTrx && transacoesFirestore.length === 0 ? (
          <div className="space-y-3 py-4" aria-busy="true">
            <div className="h-6 w-56 bg-slate-100 rounded animate-pulse" />
            <div className="h-[320px] w-full bg-slate-100 rounded-lg animate-pulse" />
          </div>
        ) : semDadosNoPeriodo ? (
          <div className="py-12 text-center space-y-3">
            <p className="text-sm font-semibold text-slate-800">
              Nenhuma transação Pix ou cartão encontrada no Firestore para{' '}
              {PERIODO_TITULO[periodoAtivo].toLowerCase()}.
            </p>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Assim que pagamentos via Pix, cartão de crédito ou débito forem
              gravados na coleção <span className="font-mono">transacoes</span>, o
              gráfico será atualizado em tempo real.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2">
              {periodoAtivo !== 'tudo' && (
                <button
                  type="button"
                  onClick={() => selecionarPeriodo('tudo')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Consultar histórico completo
                </button>
              )}
              {parceiroSelecionado !== 'todos' && (
                <button
                  type="button"
                  onClick={() => setParceiroSelecionado('todos')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Limpar filtro de parceiro
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="w-full h-[330px]">
            <ResponsiveContainer width="100%" height="100%">
              {tipoGrafico === 'barras' || tipoGrafico === 'empilhado' ? (
                <BarChart
                  data={serieDiaria}
                  margin={{ top: 10, right: 12, left: 0, bottom: 0 }}
                  barGap={chartStacked ? 0 : 3}
                >
                  <CartesianGrid
                    strokeDasharray="3 3"
                    stroke="#E2E8F0"
                    vertical={false}
                  />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 11, fill: '#64748B' }}
                    tickLine={false}
                    axisLine={{ stroke: '#E2E8F0' }}
                    minTickGap={18}
                  />
                  <YAxis
                    tick={{ fontSize: 11, fill: '#64748B' }}
                    tickLine={false}
                    axisLine={false}
                    width={66}
                    allowDecimals={metrica === 'valor'}
                    tickFormatter={(val: number) =>
                      metrica === 'valor' ? formatBRLCompact(val) : String(val)
                    }
                  />
                  <Tooltip content={renderTooltip} />
                  <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }} />
                  <Bar
                    dataKey={metrica === 'valor' ? 'pixValor' : 'pixQtd'}
                    name={metrica === 'valor' ? 'Pix (R$)' : 'Pix (qtd)'}
                    stackId={chartStacked ? 'recebimentos' : undefined}
                    fill="#059669"
                    radius={chartStacked ? [0, 0, 0, 0] : [4, 4, 0, 0]}
                    maxBarSize={24}
                  />
                  {agrupamento === 'consolidado' ? (
                    <Bar
                      dataKey={
                        metrica === 'valor' ? 'cartoesValor' : 'cartoesQtd'
                      }
                      name={
                        metrica === 'valor'
                          ? 'Cartões Créd.+Déb. (R$)'
                          : 'Cartões Créd.+Déb. (qtd)'
                      }
                      stackId={chartStacked ? 'recebimentos' : undefined}
                      fill="#1D4ED8"
                      radius={[4, 4, 0, 0]}
                      maxBarSize={24}
                    />
                  ) : (
                    <>
                      <Bar
                        dataKey={
                          metrica === 'valor' ? 'creditoValor' : 'creditoQtd'
                        }
                        name={
                          metrica === 'valor'
                            ? 'Cartão Crédito (R$)'
                            : 'Cartão Crédito (qtd)'
                        }
                        stackId={chartStacked ? 'recebimentos' : undefined}
                        fill="#1D4ED8"
                        radius={chartStacked ? [0, 0, 0, 0] : [4, 4, 0, 0]}
                        maxBarSize={20}
                      />
                      <Bar
                        dataKey={
                          metrica === 'valor' ? 'debitoValor' : 'debitoQtd'
                        }
                        name={
                          metrica === 'valor'
                            ? 'Cartão Débito (R$)'
                            : 'Cartão Débito (qtd)'
                        }
                        stackId={chartStacked ? 'recebimentos' : undefined}
                        fill="#0284C7"
                        radius={[4, 4, 0, 0]}
                        maxBarSize={20}
                      />
                    </>
                  )}
                </BarChart>
              ) : (
                <AreaChart
                  data={serieDiaria}
                  margin={{ top: 10, right: 12, left: 0, bottom: 0 }}
                >
                  <defs>
                    <linearGradient id="vortexChartsPix" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#059669" stopOpacity={0.28} />
                      <stop offset="95%" stopColor="#059669" stopOpacity={0.02} />
                    </linearGradient>
                    <linearGradient
                      id="vortexChartsCredito"
                      x1="0"
                      y1="0"
                      x2="0"
                      y2="1"
                    >
                      <stop offset="5%" stopColor="#1D4ED8" stopOpacity={0.28} />
                      <stop offset="95%" stopColor="#1D4ED8" stopOpacity={0.02} />
                    </linearGradient>
                    <linearGradient
                      id="vortexChartsDebito"
                      x1="0"
                      y1="0"
                      x2="0"
                      y2="1"
                    >
                      <stop offset="5%" stopColor="#0284C7" stopOpacity={0.24} />
                      <stop offset="95%" stopColor="#0284C7" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid
                    strokeDasharray="3 3"
                    stroke="#E2E8F0"
                    vertical={false}
                  />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 11, fill: '#64748B' }}
                    tickLine={false}
                    axisLine={{ stroke: '#E2E8F0' }}
                    minTickGap={18}
                  />
                  <YAxis
                    tick={{ fontSize: 11, fill: '#64748B' }}
                    tickLine={false}
                    axisLine={false}
                    width={66}
                    allowDecimals={metrica === 'valor'}
                    tickFormatter={(val: number) =>
                      metrica === 'valor' ? formatBRLCompact(val) : String(val)
                    }
                  />
                  <Tooltip content={renderTooltip} />
                  <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }} />
                  <Area
                    type="monotone"
                    dataKey={metrica === 'valor' ? 'pixValor' : 'pixQtd'}
                    name={metrica === 'valor' ? 'Pix (R$)' : 'Pix (qtd)'}
                    stroke="#059669"
                    strokeWidth={2}
                    fillOpacity={1}
                    fill="url(#vortexChartsPix)"
                  />
                  {agrupamento === 'consolidado' ? (
                    <Area
                      type="monotone"
                      dataKey={
                        metrica === 'valor' ? 'cartoesValor' : 'cartoesQtd'
                      }
                      name={
                        metrica === 'valor'
                          ? 'Cartões Créd.+Déb. (R$)'
                          : 'Cartões Créd.+Déb. (qtd)'
                      }
                      stroke="#1D4ED8"
                      strokeWidth={2}
                      fillOpacity={1}
                      fill="url(#vortexChartsCredito)"
                    />
                  ) : (
                    <>
                      <Area
                        type="monotone"
                        dataKey={
                          metrica === 'valor' ? 'creditoValor' : 'creditoQtd'
                        }
                        name={
                          metrica === 'valor'
                            ? 'Cartão Crédito (R$)'
                            : 'Cartão Crédito (qtd)'
                        }
                        stroke="#1D4ED8"
                        strokeWidth={2}
                        fillOpacity={1}
                        fill="url(#vortexChartsCredito)"
                      />
                      <Area
                        type="monotone"
                        dataKey={
                          metrica === 'valor' ? 'debitoValor' : 'debitoQtd'
                        }
                        name={
                          metrica === 'valor'
                            ? 'Cartão Débito (R$)'
                            : 'Cartão Débito (qtd)'
                        }
                        stroke="#0284C7"
                        strokeWidth={2}
                        fillOpacity={1}
                        fill="url(#vortexChartsDebito)"
                      />
                    </>
                  )}
                </AreaChart>
              )}
            </ResponsiveContainer>
          </div>
        )}
      </div>

      {/* Detalhamento Diário (exibido quando showDailyTable=true) */}
      {showDailyTable && diasComMovimento.length > 0 && (
        <div className="border-t border-slate-200">
          <div className="px-5 py-3 sm:px-6 bg-slate-50/70 border-b border-slate-100 flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold text-slate-700">
              Detalhamento diário ({diasComMovimento.length} dia(s) com movimento)
            </h3>
            <span className="font-mono text-[11px] text-slate-500 tabular-nums">
              Média por dia ativo: {formatBRL(resumo.mediaDiasComMovimento)}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs sm:text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="py-2.5 px-4">Data</th>
                  <th className="py-2.5 px-4 text-right">Pix</th>
                  <th className="py-2.5 px-4 text-right">Crédito</th>
                  <th className="py-2.5 px-4 text-right">Débito</th>
                  <th className="py-2.5 px-4 text-right">Total Cartões</th>
                  <th className="py-2.5 px-4 text-right">Taxas</th>
                  <th className="py-2.5 px-4 text-right">Total Recebido</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {diasComMovimento.slice(0, 31).map((dia) => (
                  <tr key={dia.isoKey} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-4 font-medium text-slate-900 whitespace-nowrap">
                      {dia.dataCompleta}{' '}
                      <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                        ({dia.totalQtd})
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-emerald-700 whitespace-nowrap">
                      {formatBRL(dia.pixValor)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-blue-700 whitespace-nowrap">
                      {formatBRL(dia.creditoValor)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-sky-700 whitespace-nowrap">
                      {formatBRL(dia.debitoValor)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                      {formatBRL(dia.cartoesValor)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-500 whitespace-nowrap">
                      -{formatBRL(dia.taxasValor)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono font-bold tabular-nums text-slate-900 whitespace-nowrap">
                      {formatBRL(dia.totalValor)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
