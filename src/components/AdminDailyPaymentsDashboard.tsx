import { useMemo, useState } from 'react';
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
import { ArrowUpRight, BarChart3, TrendingUp } from 'lucide-react';
import type { FormaPagamento, Transacao } from '../services/pagamentosService';
import type { PeriodoDashboard } from './Dashboard';

export interface AdminDailyPaymentsDashboardProps {
  transacoes: Transacao[];
  periodo?: PeriodoDashboard;
  onPeriodoChange?: (periodo: PeriodoDashboard) => void;
  carregando?: boolean;
  onOpenTransacoes?: (forma: FormaPagamento) => void;
}

interface DiaPixCreditoItem {
  isoKey: string;
  label: string;
  dataCompleta: string;
  pixValor: number;
  creditoValor: number;
  pixQtd: number;
  creditoQtd: number;
  pixTicketMedio: number;
  creditoTicketMedio: number;
  totalValor: number;
  totalQtd: number;
  taxasValor: number;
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

function toDayKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function AdminDailyPaymentsDashboard({
  transacoes,
  periodo,
  onPeriodoChange,
  carregando = false,
  onOpenTransacoes,
}: AdminDailyPaymentsDashboardProps) {
  const [periodoLocal, setPeriodoLocal] = useState<PeriodoDashboard>('30d');
  const [metrica, setMetrica] = useState<'valor' | 'quantidade'>('valor');
  const [tipoGrafico, setTipoGrafico] = useState<'barras' | 'area'>('barras');
  const [escopoStatus, setEscopoStatus] = useState<'aprovadas' | 'processadas'>(
    'aprovadas'
  );

  const periodoAtivo = periodo ?? periodoLocal;
  const selecionarPeriodo = (next: PeriodoDashboard) => {
    if (onPeriodoChange) {
      onPeriodoChange(next);
    } else {
      setPeriodoLocal(next);
    }
  };

  const { serieDiaria, resumo } = useMemo(() => {
    const hoje = new Date();
    hoje.setHours(0, 0, 0, 0);

    const relevantes = transacoes.filter((t) => {
      if (t.forma_pagamento !== 'pix' && t.forma_pagamento !== 'credito') {
        return false;
      }
      if (escopoStatus === 'aprovadas') {
        return t.status === 'aprovada';
      }
      return t.status === 'aprovada' || t.status === 'pendente';
    });

    let inicioJanela = new Date(hoje);
    let totalDias = 30;

    if (periodoAtivo === 'hoje') {
      totalDias = 1;
    } else if (periodoAtivo === '7d') {
      totalDias = 7;
      inicioJanela.setDate(hoje.getDate() - 6);
    } else if (periodoAtivo === '30d') {
      totalDias = 30;
      inicioJanela.setDate(hoje.getDate() - 29);
    } else if (periodoAtivo === '90d') {
      totalDias = 90;
      inicioJanela.setDate(hoje.getDate() - 89);
    } else {
      inicioJanela.setDate(hoje.getDate() - 29);
      let minTime = inicioJanela.getTime();
      for (const t of relevantes) {
        if (t.data && t.data.getTime() < minTime) {
          minTime = t.data.getTime();
        }
      }
      inicioJanela = new Date(minTime);
      inicioJanela.setHours(0, 0, 0, 0);
      const diffDias =
        Math.round((hoje.getTime() - inicioJanela.getTime()) / 86400000) + 1;
      totalDias = Math.max(1, Math.min(365, diffDias));
      if (diffDias > 365) {
        inicioJanela = new Date(hoje);
        inicioJanela.setDate(hoje.getDate() - 364);
      }
    }

    const dias: DiaPixCreditoItem[] = [];
    const indexByKey = new Map<string, number>();

    for (let i = 0; i < totalDias; i += 1) {
      const dt = new Date(inicioJanela);
      dt.setDate(inicioJanela.getDate() + i);
      const isoKey = toDayKey(dt);
      const label = `${String(dt.getDate()).padStart(2, '0')}/${String(
        dt.getMonth() + 1
      ).padStart(2, '0')}`;
      const dataCompleta = dt.toLocaleDateString('pt-BR', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      });

      indexByKey.set(isoKey, i);
      dias.push({
        isoKey,
        label,
        dataCompleta,
        pixValor: 0,
        creditoValor: 0,
        pixQtd: 0,
        creditoQtd: 0,
        pixTicketMedio: 0,
        creditoTicketMedio: 0,
        totalValor: 0,
        totalQtd: 0,
        taxasValor: 0,
      });
    }

    let pixValorTotal = 0;
    let creditoValorTotal = 0;
    let pixQtdTotal = 0;
    let creditoQtdTotal = 0;
    let taxasTotal = 0;

    for (const t of relevantes) {
      if (!t.data) continue;
      const idx = indexByKey.get(toDayKey(t.data));
      if (idx === undefined) continue;

      const dia = dias[idx];
      if (t.forma_pagamento === 'pix') {
        dia.pixValor = Number((dia.pixValor + t.valor_final).toFixed(2));
        dia.pixQtd += 1;
        pixValorTotal += t.valor_final;
        pixQtdTotal += 1;
      } else {
        dia.creditoValor = Number((dia.creditoValor + t.valor_final).toFixed(2));
        dia.creditoQtd += 1;
        creditoValorTotal += t.valor_final;
        creditoQtdTotal += 1;
      }

      dia.totalValor = Number((dia.pixValor + dia.creditoValor).toFixed(2));
      dia.totalQtd = dia.pixQtd + dia.creditoQtd;
      dia.taxasValor = Number((dia.taxasValor + t.taxa_aplicada).toFixed(2));
      taxasTotal += t.taxa_aplicada;
    }

    let diaPico: DiaPixCreditoItem | null = null;
    for (const dia of dias) {
      dia.pixTicketMedio =
        dia.pixQtd > 0 ? Number((dia.pixValor / dia.pixQtd).toFixed(2)) : 0;
      dia.creditoTicketMedio =
        dia.creditoQtd > 0
          ? Number((dia.creditoValor / dia.creditoQtd).toFixed(2))
          : 0;
      if (
        dia.totalValor > 0 &&
        (!diaPico || dia.totalValor > diaPico.totalValor)
      ) {
        diaPico = dia;
      }
    }

    const totalValor = Number((pixValorTotal + creditoValorTotal).toFixed(2));
    const totalQtd = pixQtdTotal + creditoQtdTotal;

    const pixSharePct =
      totalValor > 0 ? Number(((pixValorTotal / totalValor) * 100).toFixed(1)) : 0;
    const creditoSharePct =
      totalValor > 0
        ? Number(((creditoValorTotal / totalValor) * 100).toFixed(1))
        : 0;

    const pixTicketMedio =
      pixQtdTotal > 0 ? Number((pixValorTotal / pixQtdTotal).toFixed(2)) : 0;
    const creditoTicketMedio =
      creditoQtdTotal > 0
        ? Number((creditoValorTotal / creditoQtdTotal).toFixed(2))
        : 0;
    const mediaDiariaValor =
      dias.length > 0 ? Number((totalValor / dias.length).toFixed(2)) : 0;

    return {
      serieDiaria: dias,
      resumo: {
        pixValorTotal: Number(pixValorTotal.toFixed(2)),
        creditoValorTotal: Number(creditoValorTotal.toFixed(2)),
        pixQtdTotal,
        creditoQtdTotal,
        totalValor,
        totalQtd,
        taxasTotal: Number(taxasTotal.toFixed(2)),
        pixSharePct,
        creditoSharePct,
        pixTicketMedio,
        creditoTicketMedio,
        mediaDiariaValor,
        diaPico,
        diasNaJanela: dias.length,
      },
    };
  }, [transacoes, periodoAtivo, escopoStatus]);

  const semDadosNoPeriodo = resumo.totalQtd === 0;

  return (
    <section
      aria-label="Volume diário de transações via Pix e cartão de crédito"
      className="bg-white border border-slate-200 rounded-xl overflow-hidden"
    >
      {/* Cabeçalho e Controles */}
      <div className="px-5 py-4 sm:px-6 border-b border-slate-100 flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <span className="font-semibold text-slate-700">
              Performance Financeira Diária
            </span>
            <span aria-hidden="true">·</span>
            <span>{PERIODO_TITULO[periodoAtivo]}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              {resumo.diasNaJanela} dia(s) analisado(s)
            </span>
          </div>
          <h2 className="font-display text-base sm:text-lg font-bold text-slate-900 text-balance">
            Volume Diário de Transações: Pix vs Cartão de Crédito
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Status Scope */}
          <div
            role="group"
            aria-label="Filtrar status das transações diárias"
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

          {/* Métrica */}
          <div
            role="group"
            aria-label="Selecionar métrica do gráfico diário"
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
            aria-label="Selecionar visualização do gráfico"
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

      {/* Faixa de Resumo Financeiro (Sem cards aninhados) */}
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
          <p className="font-mono text-[11px] text-slate-500 tabular-nums">
            {resumo.pixQtdTotal} trx · {resumo.pixSharePct}% · Ticket{' '}
            {formatBRL(resumo.pixTicketMedio)}
          </p>
        </div>

        <div className="px-5 py-4 space-y-1">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-xs font-semibold text-slate-600">
              <span
                className="w-2.5 h-2.5 rounded-sm bg-blue-700 shrink-0"
                aria-hidden="true"
              />
              <span>Cartão de Crédito</span>
            </span>
            {onOpenTransacoes && (
              <button
                type="button"
                onClick={() => onOpenTransacoes('credito')}
                className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-blue-700 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>Ver Crédito</span>
                <ArrowUpRight className="w-3 h-3" aria-hidden="true" />
              </button>
            )}
          </div>
          <p className="font-display text-xl font-bold text-slate-900 tabular-nums">
            {formatBRL(resumo.creditoValorTotal)}
          </p>
          <p className="font-mono text-[11px] text-slate-500 tabular-nums">
            {resumo.creditoQtdTotal} trx · {resumo.creditoSharePct}% · Ticket{' '}
            {formatBRL(resumo.creditoTicketMedio)}
          </p>
        </div>

        <div className="px-5 py-4 space-y-1">
          <p className="text-xs font-semibold text-slate-600">
            Total Combinado (Pix + Crédito)
          </p>
          <p className="font-display text-xl font-bold text-slate-900 tabular-nums">
            {formatBRL(resumo.totalValor)}
          </p>
          <p className="font-mono text-[11px] text-slate-500 tabular-nums">
            {resumo.totalQtd} trx · Média/dia {formatBRL(resumo.mediaDiariaValor)} ·
            Taxas {formatBRL(resumo.taxasTotal)}
          </p>
        </div>

        <div className="px-5 py-4 space-y-1">
          <p className="text-xs font-semibold text-slate-600">
            Dia de Maior Volume
          </p>
          <p className="font-display text-xl font-bold text-slate-900 tabular-nums">
            {resumo.diaPico ? formatBRL(resumo.diaPico.totalValor) : '—'}
          </p>
          <p className="font-mono text-[11px] text-slate-500 tabular-nums truncate">
            {resumo.diaPico
              ? `${resumo.diaPico.dataCompleta} · Pix ${formatBRLCompact(
                  resumo.diaPico.pixValor
                )} / Créd. ${formatBRLCompact(resumo.diaPico.creditoValor)}`
              : 'Sem movimento no período'}
          </p>
        </div>
      </div>

      {/* Área do Gráfico Recharts */}
      <div className="p-5 sm:p-6">
        {carregando && transacoes.length === 0 ? (
          <div className="space-y-3 py-4" aria-busy="true">
            <div className="h-6 w-48 bg-slate-100 rounded animate-pulse" />
            <div className="h-[280px] w-full bg-slate-100 rounded-lg animate-pulse" />
          </div>
        ) : semDadosNoPeriodo ? (
          <div className="py-12 text-center space-y-3">
            <p className="text-sm font-semibold text-slate-800">
              Nenhuma transação via Pix ou cartão de crédito encontrada para{' '}
              {PERIODO_TITULO[periodoAtivo].toLowerCase()}.
            </p>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Assim que pagamentos Pix ou no cartão de crédito forem registrados, o
              comparativo diário será atualizado automaticamente.
            </p>
            {periodoAtivo !== 'tudo' && (
              <button
                type="button"
                onClick={() => selecionarPeriodo('tudo')}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Exibir histórico completo
              </button>
            )}
          </div>
        ) : (
          <div className="w-full h-[310px]">
            <ResponsiveContainer width="100%" height="100%">
              {tipoGrafico === 'barras' ? (
                <BarChart
                  data={serieDiaria}
                  margin={{ top: 10, right: 12, left: 0, bottom: 0 }}
                  barGap={3}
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
                    width={64}
                    allowDecimals={metrica === 'valor'}
                    tickFormatter={(val: number) =>
                      metrica === 'valor' ? formatBRLCompact(val) : String(val)
                    }
                  />
                  <Tooltip
                    content={({ active, payload }) => {
                      if (!active || !payload || payload.length === 0) return null;
                      const item = payload[0]?.payload as
                        | DiaPixCreditoItem
                        | undefined;
                      if (!item) return null;
                      return (
                        <div className="bg-slate-900 border border-slate-800 rounded-lg p-3 text-xs text-slate-100 shadow-lg space-y-2 min-w-[235px]">
                          <p className="font-semibold text-white">
                            {item.dataCompleta}
                          </p>
                          <div className="border-t border-slate-800 pt-1.5 space-y-1 font-mono tabular-nums">
                            <div className="flex items-center justify-between gap-4">
                              <span className="text-emerald-300">Pix:</span>
                              <span>
                                {formatBRL(item.pixValor)} ({item.pixQtd} trx)
                              </span>
                            </div>
                            <div className="flex items-center justify-between gap-4">
                              <span className="text-blue-300">
                                Cartão de Crédito:
                              </span>
                              <span>
                                {formatBRL(item.creditoValor)} ({item.creditoQtd}{' '}
                                trx)
                              </span>
                            </div>
                            <div className="flex items-center justify-between gap-4 pt-1 border-t border-slate-800 text-white font-semibold">
                              <span>Total do dia:</span>
                              <span>
                                {formatBRL(item.totalValor)} ({item.totalQtd} trx)
                              </span>
                            </div>
                            <div className="flex items-center justify-between gap-4 text-slate-400 text-[11px]">
                              <span>Taxas aplicadas:</span>
                              <span>{formatBRL(item.taxasValor)}</span>
                            </div>
                          </div>
                        </div>
                      );
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }} />
                  <Bar
                    dataKey={metrica === 'valor' ? 'pixValor' : 'pixQtd'}
                    name={metrica === 'valor' ? 'Pix (R$)' : 'Pix (qtd)'}
                    fill="#059669"
                    radius={[4, 4, 0, 0]}
                    maxBarSize={22}
                  />
                  <Bar
                    dataKey={metrica === 'valor' ? 'creditoValor' : 'creditoQtd'}
                    name={
                      metrica === 'valor'
                        ? 'Cartão de Crédito (R$)'
                        : 'Cartão de Crédito (qtd)'
                    }
                    fill="#1D4ED8"
                    radius={[4, 4, 0, 0]}
                    maxBarSize={22}
                  />
                </BarChart>
              ) : (
                <AreaChart
                  data={serieDiaria}
                  margin={{ top: 10, right: 12, left: 0, bottom: 0 }}
                >
                  <defs>
                    <linearGradient id="vortexDailyPix" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#059669" stopOpacity={0.28} />
                      <stop offset="95%" stopColor="#059669" stopOpacity={0.02} />
                    </linearGradient>
                    <linearGradient
                      id="vortexDailyCredito"
                      x1="0"
                      y1="0"
                      x2="0"
                      y2="1"
                    >
                      <stop offset="5%" stopColor="#1D4ED8" stopOpacity={0.28} />
                      <stop offset="95%" stopColor="#1D4ED8" stopOpacity={0.02} />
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
                    width={64}
                    allowDecimals={metrica === 'valor'}
                    tickFormatter={(val: number) =>
                      metrica === 'valor' ? formatBRLCompact(val) : String(val)
                    }
                  />
                  <Tooltip
                    content={({ active, payload }) => {
                      if (!active || !payload || payload.length === 0) return null;
                      const item = payload[0]?.payload as
                        | DiaPixCreditoItem
                        | undefined;
                      if (!item) return null;
                      return (
                        <div className="bg-slate-900 border border-slate-800 rounded-lg p-3 text-xs text-slate-100 shadow-lg space-y-2 min-w-[235px]">
                          <p className="font-semibold text-white">
                            {item.dataCompleta}
                          </p>
                          <div className="border-t border-slate-800 pt-1.5 space-y-1 font-mono tabular-nums">
                            <div className="flex items-center justify-between gap-4">
                              <span className="text-emerald-300">Pix:</span>
                              <span>
                                {formatBRL(item.pixValor)} ({item.pixQtd} trx)
                              </span>
                            </div>
                            <div className="flex items-center justify-between gap-4">
                              <span className="text-blue-300">
                                Cartão de Crédito:
                              </span>
                              <span>
                                {formatBRL(item.creditoValor)} ({item.creditoQtd}{' '}
                                trx)
                              </span>
                            </div>
                            <div className="flex items-center justify-between gap-4 pt-1 border-t border-slate-800 text-white font-semibold">
                              <span>Total do dia:</span>
                              <span>
                                {formatBRL(item.totalValor)} ({item.totalQtd} trx)
                              </span>
                            </div>
                          </div>
                        </div>
                      );
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }} />
                  <Area
                    type="monotone"
                    dataKey={metrica === 'valor' ? 'pixValor' : 'pixQtd'}
                    name={metrica === 'valor' ? 'Pix (R$)' : 'Pix (qtd)'}
                    stroke="#059669"
                    strokeWidth={2}
                    fillOpacity={1}
                    fill="url(#vortexDailyPix)"
                  />
                  <Area
                    type="monotone"
                    dataKey={metrica === 'valor' ? 'creditoValor' : 'creditoQtd'}
                    name={
                      metrica === 'valor'
                        ? 'Cartão de Crédito (R$)'
                        : 'Cartão de Crédito (qtd)'
                    }
                    stroke="#1D4ED8"
                    strokeWidth={2}
                    fillOpacity={1}
                    fill="url(#vortexDailyCredito)"
                  />
                </AreaChart>
              )}
            </ResponsiveContainer>
          </div>
        )}
      </div>
    </section>
  );
}
