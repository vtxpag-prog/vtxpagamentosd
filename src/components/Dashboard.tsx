import { useMemo, useState, type ReactNode } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ArrowUpRight,
  Building2,
  CheckCircle2,
  Coins,
  CreditCard,
  Download,
  FileText,
  RefreshCw,
  Search,
  TrendingUp,
} from 'lucide-react';
import {
  exportarRelatorioParceirosCsv,
  exportarRelatorioParceirosPdf,
} from '../services/relatoriosParceirosService';
import type {
  ParceiroRecebedor,
  PlanoPontos,
  Transacao,
} from '../services/pagamentosService';
import type { CrmLead } from '../services/crmService';
import { PartnerLogoBadge } from './PartnerLogoBadge';

export type PeriodoDashboard = 'hoje' | '7d' | '30d' | '90d' | 'tudo';

export const PERIODO_DASHBOARD_OPTIONS: {
  id: PeriodoDashboard;
  label: string;
  tituloJanela: string;
  curto: string;
}[] = [
  { id: 'hoje', label: 'Hoje', tituloJanela: 'Hoje', curto: 'hoje' },
  { id: '7d', label: '7 dias', tituloJanela: 'Últimos 7 dias', curto: '7d' },
  { id: '30d', label: '30 dias', tituloJanela: 'Últimos 30 dias', curto: '30d' },
  { id: '90d', label: '90 dias', tituloJanela: 'Últimos 90 dias', curto: '90d' },
  { id: 'tudo', label: 'Todo período', tituloJanela: 'Histórico Completo', curto: 'tudo' },
];

export function filtrarTransacoesPorPeriodoDashboard(
  transacoes: Transacao[],
  periodo: PeriodoDashboard
): Transacao[] {
  if (periodo === 'tudo') return transacoes;

  const hoje = new Date();
  hoje.setHours(0, 0, 0, 0);

  const diasOffset =
    periodo === 'hoje' ? 0 : periodo === '7d' ? 6 : periodo === '30d' ? 29 : 89;
  const inicioJanela = new Date(hoje);
  inicioJanela.setDate(hoje.getDate() - diasOffset);

  const fimHoje = new Date(hoje);
  fimHoje.setHours(23, 59, 59, 999);

  return transacoes.filter((t) => {
    if (!t.data) return false;
    return t.data >= inicioJanela && t.data <= fimHoje;
  });
}

export interface PartnerPerformanceRow {
  codigoParceiro: string;
  nomeParceiro: string;
  nomeCurto: string;
  logoUrl: string;
  ativo: boolean;
  volumeAprovado: number;
  volumePendente: number;
  volumeCancelado: number;
  volumeTotalProcessado: number;
  qtdAprovadas: number;
  qtdPendentes: number;
  qtdCanceladas: number;
  qtdTotal: number;
  ticketMedio: number;
  taxaAprovacao: number;
  participacaoPct: number;
  pontosGerados: number;
}

const PARTNER_PIE_COLORS = [
  '#1D4ED8',
  '#0F172A',
  '#16A34A',
  '#D97706',
  '#0284C7',
  '#64748B',
];

function shortenPartnerName(name: string, max = 20): string {
  const clean = name.trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max - 1)}…`;
}

export function buildPartnerPerformanceData(
  transacoes: Transacao[],
  parceiros: ParceiroRecebedor[],
  periodo: PeriodoDashboard,
  incluirSemMovimento = true
): PartnerPerformanceRow[] {
  const filtradas = filtrarTransacoesPorPeriodoDashboard(transacoes, periodo);
  const parceirosMap = new Map<string, ParceiroRecebedor>();
  for (const p of parceiros) {
    parceirosMap.set(p.codigo_parceiro, p);
  }

  const accMap = new Map<
    string,
    {
      codigoParceiro: string;
      nomeParceiro: string;
      logoUrl: string;
      ativo: boolean;
      volumeAprovado: number;
      volumePendente: number;
      volumeCancelado: number;
      qtdAprovadas: number;
      qtdPendentes: number;
      qtdCanceladas: number;
      pontosGerados: number;
    }
  >();

  if (incluirSemMovimento) {
    for (const p of parceiros) {
      accMap.set(p.codigo_parceiro, {
        codigoParceiro: p.codigo_parceiro,
        nomeParceiro: p.razao_social,
        logoUrl: p.logo_url ?? '',
        ativo: p.ativo,
        volumeAprovado: 0,
        volumePendente: 0,
        volumeCancelado: 0,
        qtdAprovadas: 0,
        qtdPendentes: 0,
        qtdCanceladas: 0,
        pontosGerados: 0,
      });
    }
  }

  for (const t of filtradas) {
    const code = t.codigo_parceiro || 'SEM-PARCEIRO';
    const parceiro = parceirosMap.get(code);
    let entry = accMap.get(code);
    if (!entry) {
      entry = {
        codigoParceiro: code,
        nomeParceiro: parceiro?.razao_social || t.nome_parceiro || code,
        logoUrl: parceiro?.logo_url ?? '',
        ativo: parceiro?.ativo ?? true,
        volumeAprovado: 0,
        volumePendente: 0,
        volumeCancelado: 0,
        qtdAprovadas: 0,
        qtdPendentes: 0,
        qtdCanceladas: 0,
        pontosGerados: 0,
      };
      accMap.set(code, entry);
    }

    if (t.status === 'aprovada') {
      entry.volumeAprovado += t.valor_final;
      entry.qtdAprovadas += 1;
      entry.pontosGerados += t.pontos_comprados;
    } else if (t.status === 'pendente') {
      entry.volumePendente += t.valor_final;
      entry.qtdPendentes += 1;
    } else {
      entry.volumeCancelado += t.valor_final;
      entry.qtdCanceladas += 1;
    }
  }

  const rowsRaw = Array.from(accMap.values()).map((item) => {
    const volumeAprovado = Number(item.volumeAprovado.toFixed(2));
    const volumePendente = Number(item.volumePendente.toFixed(2));
    const volumeCancelado = Number(item.volumeCancelado.toFixed(2));
    const volumeTotalProcessado = Number((volumeAprovado + volumePendente).toFixed(2));
    const qtdTotal = item.qtdAprovadas + item.qtdPendentes + item.qtdCanceladas;
    const ticketMedio =
      item.qtdAprovadas > 0
        ? Number((volumeAprovado / item.qtdAprovadas).toFixed(2))
        : 0;
    const taxaAprovacao =
      qtdTotal > 0 ? Number(((item.qtdAprovadas / qtdTotal) * 100).toFixed(1)) : 0;

    return {
      ...item,
      nomeCurto: shortenPartnerName(item.nomeParceiro),
      volumeAprovado,
      volumePendente,
      volumeCancelado,
      volumeTotalProcessado,
      qtdTotal,
      ticketMedio,
      taxaAprovacao,
      participacaoPct: 0,
    };
  });

  const somaProcessada = rowsRaw.reduce(
    (acc, row) => acc + row.volumeTotalProcessado,
    0
  );

  return rowsRaw
    .map((row) => ({
      ...row,
      participacaoPct:
        somaProcessada > 0
          ? Number(((row.volumeTotalProcessado / somaProcessada) * 100).toFixed(1))
          : 0,
    }))
    .sort((a, b) => {
      if (b.volumeTotalProcessado !== a.volumeTotalProcessado) {
        return b.volumeTotalProcessado - a.volumeTotalProcessado;
      }
      if (b.qtdTotal !== a.qtdTotal) return b.qtdTotal - a.qtdTotal;
      return a.codigoParceiro.localeCompare(b.codigoParceiro);
    });
}

export interface DashboardProps {
  transacoes: Transacao[];
  parceiros: ParceiroRecebedor[];
  planosPontos: PlanoPontos[];
  crmLeads: CrmLead[];
  carregando: boolean;
  onRefresh: () => Promise<void>;
  onNavigate?: (secao: 'parceiros' | 'transacoes' | 'pacotes' | 'relatorios') => void;
  onSelectParceiroTransacoes?: (codigoParceiro: string) => void;
  periodo?: PeriodoDashboard;
  onPeriodoChange?: (periodo: PeriodoDashboard) => void;
  tempoRealConectado?: boolean;
  ultimaAtualizacaoRealtime?: Date | null;
  dailyPaymentsSection?: ReactNode;
}

interface DiaSerie30d {
  isoKey: string;
  label: string;
  dataCompleta: string;
  volumeAprovado: number;
  volumePendente: number;
  volumeTotal: number;
  qtdTransacoes: number;
  qtdAprovadas: number;
  novosParceiros: number;
  baseAcumuladaParceiros: number;
  pontosResgatados: number;
  pontosPendentes: number;
  taxaResgatePontos: number;
}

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

export function Dashboard({
  transacoes,
  parceiros,
  planosPontos,
  crmLeads,
  carregando,
  onRefresh,
  onNavigate,
  onSelectParceiroTransacoes,
  periodo,
  onPeriodoChange,
  tempoRealConectado = false,
  ultimaAtualizacaoRealtime = null,
  dailyPaymentsSection,
}: DashboardProps) {
  const [modoVolume, setModoVolume] = useState<'valor' | 'quantidade'>('valor');
  const [modoParceiro, setModoParceiro] = useState<'volume' | 'quantidade' | 'ticket'>(
    'volume'
  );
  const [buscaParceiroChart, setBuscaParceiroChart] = useState('');
  const [mostrarSemMovimento, setMostrarSemMovimento] = useState(true);
  const [parceiroExportFiltro, setParceiroExportFiltro] = useState<string>('todos');
  const [exportandoFormato, setExportandoFormato] = useState<'csv' | 'pdf' | null>(null);
  const [feedbackExportacao, setFeedbackExportacao] = useState<string | null>(null);
  const [periodoInterno, setPeriodoInterno] = useState<PeriodoDashboard>('30d');

  const periodoAtivo = periodo ?? periodoInterno;
  const setPeriodoAtivo = (next: PeriodoDashboard) => {
    if (onPeriodoChange) {
      onPeriodoChange(next);
    } else {
      setPeriodoInterno(next);
    }
  };

  const metaPeriodo =
    PERIODO_DASHBOARD_OPTIONS.find((opt) => opt.id === periodoAtivo) ??
    PERIODO_DASHBOARD_OPTIONS[2];

  const {
    serie30d,
    resumo30d,
    distribuicaoPagamento,
  } = useMemo(() => {
    const hoje = new Date();
    hoje.setHours(0, 0, 0, 0);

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
      for (const t of transacoes) {
        if (t.data && t.data.getTime() < minTime) minTime = t.data.getTime();
      }
      for (const p of parceiros) {
        if (p.data_cadastro && p.data_cadastro.getTime() < minTime) {
          minTime = p.data_cadastro.getTime();
        }
      }
      inicioJanela = new Date(minTime);
      inicioJanela.setHours(0, 0, 0, 0);
      const diffDias = Math.round((hoje.getTime() - inicioJanela.getTime()) / 86400000) + 1;
      totalDias = Math.max(1, Math.min(365, diffDias));
      if (diffDias > 365) {
        inicioJanela = new Date(hoje);
        inicioJanela.setDate(hoje.getDate() - 364);
      }
    }

    const dias: DiaSerie30d[] = [];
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
        volumeAprovado: 0,
        volumePendente: 0,
        volumeTotal: 0,
        qtdTransacoes: 0,
        qtdAprovadas: 0,
        novosParceiros: 0,
        baseAcumuladaParceiros: 0,
        pontosResgatados: 0,
        pontosPendentes: 0,
        taxaResgatePontos: 0,
      });
    }

    let parceirosAnteriores = 0;
    let novosParceiros30d = 0;
    for (const p of parceiros) {
      if (!p.data_cadastro) {
        parceirosAnteriores += 1;
        continue;
      }
      const key = toDayKey(p.data_cadastro);
      const idx = indexByKey.get(key);
      if (idx !== undefined) {
        dias[idx].novosParceiros += 1;
        novosParceiros30d += 1;
      } else if (p.data_cadastro < inicioJanela) {
        parceirosAnteriores += 1;
      }
    }

    let acumuladoParceiros = parceirosAnteriores;
    for (const dia of dias) {
      acumuladoParceiros += dia.novosParceiros;
      dia.baseAcumuladaParceiros = acumuladoParceiros;
    }

    let volumeAprovado30d = 0;
    let volumeTotal30d = 0;
    let totalTrx30d = 0;
    let totalAprovadas30d = 0;

    let pontosResgatados30d = 0;
    let pontosSolicitados30d = 0;
    let pedidosPontosAprovados30d = 0;
    let pedidosPontosTotais30d = 0;

    const porForma = {
      pix: { label: 'Pix', valor: 0, quantidade: 0 },
      credito: { label: 'Crédito', valor: 0, quantidade: 0 },
      debito: { label: 'Débito', valor: 0, quantidade: 0 },
    };

    for (const t of transacoes) {
      if (!t.data) continue;
      const key = toDayKey(t.data);
      const idx = indexByKey.get(key);
      if (idx === undefined) continue;

      const dia = dias[idx];
      totalTrx30d += 1;
      dia.qtdTransacoes += 1;
      dia.volumeTotal = Number((dia.volumeTotal + t.valor_final).toFixed(2));
      volumeTotal30d += t.valor_final;

      if (t.status === 'aprovada') {
        totalAprovadas30d += 1;
        dia.qtdAprovadas += 1;
        dia.volumeAprovado = Number((dia.volumeAprovado + t.valor_final).toFixed(2));
        volumeAprovado30d += t.valor_final;

        porForma[t.forma_pagamento].valor = Number(
          (porForma[t.forma_pagamento].valor + t.valor_final).toFixed(2)
        );
        porForma[t.forma_pagamento].quantidade += 1;
      } else if (t.status === 'pendente') {
        dia.volumePendente = Number((dia.volumePendente + t.valor_final).toFixed(2));
      }

      if (t.finalidade === 'compra_pontos' || t.pontos_comprados > 0) {
        pedidosPontosTotais30d += 1;
        pontosSolicitados30d += t.pontos_comprados;
        if (t.status === 'aprovada') {
          pedidosPontosAprovados30d += 1;
          pontosResgatados30d += t.pontos_comprados;
          dia.pontosResgatados += t.pontos_comprados;
        } else if (t.status === 'pendente') {
          dia.pontosPendentes += t.pontos_comprados;
        }
      }
    }

    for (const dia of dias) {
      const totalPontosDia = dia.pontosResgatados + dia.pontosPendentes;
      dia.taxaResgatePontos =
        totalPontosDia > 0
          ? Number(((dia.pontosResgatados / totalPontosDia) * 100).toFixed(1))
          : 0;
    }

    const taxaResgateGeral =
      pontosSolicitados30d > 0
        ? Number(((pontosResgatados30d / pontosSolicitados30d) * 100).toFixed(1))
        : 0;

    const taxaAprovacaoGeral =
      totalTrx30d > 0
        ? Number(((totalAprovadas30d / totalTrx30d) * 100).toFixed(1))
        : 0;

    const ticketMedio =
      totalAprovadas30d > 0 ? volumeAprovado30d / totalAprovadas30d : 0;

    const parceirosAtivos = parceiros.filter((p) => p.ativo).length;
    const pacotesAtivos = planosPontos.filter((p) => p.ativo).length;
    const leadsPontosGanhos = crmLeads.filter(
      (l) =>
        l.etapa_kanban === 'fechado_ganho' &&
        l.origem.toLowerCase().includes('ponto')
    ).length;

    return {
      serie30d: dias,
      resumo30d: {
        volumeAprovado30d,
        volumeTotal30d,
        totalTrx30d,
        totalAprovadas30d,
        taxaAprovacaoGeral,
        ticketMedio,
        novosParceiros30d,
        parceirosAtivos,
        totalParceiros: parceiros.length,
        pontosResgatados30d,
        pontosSolicitados30d,
        pedidosPontosAprovados30d,
        pedidosPontosTotais30d,
        taxaResgateGeral,
        pacotesAtivos,
        leadsPontosGanhos,
      },
      distribuicaoPagamento: [porForma.pix, porForma.credito, porForma.debito],
    };
  }, [transacoes, parceiros, planosPontos, crmLeads, periodoAtivo]);

  const desempenhoParceiros = useMemo(
    () =>
      buildPartnerPerformanceData(
        transacoes,
        parceiros,
        periodoAtivo,
        mostrarSemMovimento
      ),
    [transacoes, parceiros, periodoAtivo, mostrarSemMovimento]
  );

  const desempenhoParceirosFiltrado = useMemo(() => {
    const q = buscaParceiroChart.trim().toLowerCase();
    const base = !q
      ? desempenhoParceiros
      : desempenhoParceiros.filter(
          (p) =>
            p.nomeParceiro.toLowerCase().includes(q) ||
            p.codigoParceiro.toLowerCase().includes(q)
        );
    if (modoParceiro === 'quantidade') {
      return [...base].sort((a, b) => b.qtdTotal - a.qtdTotal);
    }
    if (modoParceiro === 'ticket') {
      return [...base].sort((a, b) => b.ticketMedio - a.ticketMedio);
    }
    return base;
  }, [desempenhoParceiros, buscaParceiroChart, modoParceiro]);

  const dadosGraficoParceiros = useMemo(
    () => desempenhoParceirosFiltrado.slice(0, 10),
    [desempenhoParceirosFiltrado]
  );

  const dadosDonutParceiros = useMemo(() => {
    const comVolume = desempenhoParceiros.filter((p) => p.volumeTotalProcessado > 0);
    if (comVolume.length === 0) return [];
    const top = comVolume.slice(0, 5).map((p, idx) => ({
      name: p.nomeCurto,
      fullName: p.nomeParceiro,
      codigo: p.codigoParceiro,
      value: p.volumeTotalProcessado,
      pct: p.participacaoPct,
      color: PARTNER_PIE_COLORS[idx % PARTNER_PIE_COLORS.length],
    }));
    if (comVolume.length > 5) {
      const outrosValor = comVolume
        .slice(5)
        .reduce((acc, p) => acc + p.volumeTotalProcessado, 0);
      const outrosPct = comVolume
        .slice(5)
        .reduce((acc, p) => acc + p.participacaoPct, 0);
      top.push({
        name: 'Outros parceiros',
        fullName: `${comVolume.length - 5} outro(s) parceiro(s)`,
        codigo: 'OUTROS',
        value: Number(outrosValor.toFixed(2)),
        pct: Number(outrosPct.toFixed(1)),
        color: PARTNER_PIE_COLORS[5],
      });
    }
    return top;
  }, [desempenhoParceiros]);

  const parceiroLider = useMemo(
    () => desempenhoParceiros.find((p) => p.volumeTotalProcessado > 0) ?? null,
    [desempenhoParceiros]
  );

  const horaRealtimeFormatada = useMemo(() => {
    if (!ultimaAtualizacaoRealtime) return '';
    return ultimaAtualizacaoRealtime.toLocaleTimeString('pt-BR', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  }, [ultimaAtualizacaoRealtime]);

  const transacoesPeriodoAtivo = useMemo(
    () => filtrarTransacoesPorPeriodoDashboard(transacoes, periodoAtivo),
    [transacoes, periodoAtivo]
  );

  const handleExportarRelatorioParceiros = (
    formato: 'csv' | 'pdf',
    codigoParceiroOverride?: string
  ) => {
    const filtro = codigoParceiroOverride ?? parceiroExportFiltro;
    setExportandoFormato(formato);
    setFeedbackExportacao(null);
    try {
      const params = {
        transacoes: transacoesPeriodoAtivo,
        parceiros,
        tituloPeriodo: metaPeriodo.tituloJanela,
        codigoPeriodo: periodoAtivo,
        codigoParceiroFiltro: filtro,
      };
      const res =
        formato === 'csv'
          ? exportarRelatorioParceirosCsv(params)
          : exportarRelatorioParceirosPdf(params);
      setFeedbackExportacao(
        `Relatório ${formato.toUpperCase()} gerado (${res.nomeArquivo}) · ${res.totalTransacoes} transação(ões) de ${res.totalParceiros} parceiro(s).`
      );
    } finally {
      setExportandoFormato(null);
    }
  };

  const semTransacoes30d = resumo30d.totalTrx30d === 0;

  return (
    <div className="space-y-6">
      {/* Cabeçalho */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900">
              Dashboard Executivo — {metaPeriodo.tituloJanela}
            </h1>
            {tempoRealConectado && (
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-800 tabular-nums">
                <span
                  className="w-2 h-2 rounded-full bg-emerald-600 animate-pulse"
                  aria-hidden="true"
                />
                <span>
                  Tempo real ativo
                  {horaRealtimeFormatada ? ` · ${horaRealtimeFormatada}` : ''}
                </span>
              </span>
            )}
          </div>
          <p className="text-sm text-slate-600">
            Visão em tempo real do volume processado por parceiro, evolução diária, adesão
            de empresas e taxa de resgate VTXMais ({metaPeriodo.tituloJanela.toLowerCase()}).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Período dos gráficos do dashboard"
            className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg"
          >
            {PERIODO_DASHBOARD_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setPeriodoAtivo(opt.id)}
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

          <button
            type="button"
            onClick={() => void onRefresh()}
            disabled={carregando}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-semibold text-slate-800 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw
              className={`w-4 h-4 ${carregando ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>{carregando ? 'Atualizando...' : 'Atualizar indicadores'}</span>
          </button>
        </div>
      </div>

      {/* KPIs Principais */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1.5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Volume Aprovado ({metaPeriodo.curto})</span>
            <TrendingUp className="w-4 h-4 text-blue-700" aria-hidden="true" />
          </div>
          <p className="font-display text-2xl font-bold text-slate-900 tabular-nums">
            {formatBRL(resumo30d.volumeAprovado30d)}
          </p>
          <p className="font-mono text-xs text-slate-500 tabular-nums">
            {resumo30d.totalAprovadas30d}/{resumo30d.totalTrx30d} transações ·{' '}
            {resumo30d.taxaAprovacaoGeral}% aprovação
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1.5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Ticket Médio ({metaPeriodo.curto})</span>
            <CreditCard className="w-4 h-4 text-slate-600" aria-hidden="true" />
          </div>
          <p className="font-display text-2xl font-bold text-slate-900 tabular-nums">
            {formatBRL(resumo30d.ticketMedio)}
          </p>
          <p className="font-mono text-xs text-slate-500 tabular-nums">
            Total bruto: {formatBRL(resumo30d.volumeTotal30d)}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1.5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Novos Parceiros ({metaPeriodo.curto})</span>
            <Building2 className="w-4 h-4 text-emerald-700" aria-hidden="true" />
          </div>
          <p className="font-display text-2xl font-bold text-emerald-700 tabular-nums">
            +{resumo30d.novosParceiros30d}
          </p>
          <p className="font-mono text-xs text-slate-500 tabular-nums">
            {resumo30d.parceirosAtivos} ativos de {resumo30d.totalParceiros} parceiros
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1.5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Taxa de Resgate ({metaPeriodo.curto})</span>
            <Coins className="w-4 h-4 text-amber-600" aria-hidden="true" />
          </div>
          <p className="font-display text-2xl font-bold text-blue-700 tabular-nums">
            {resumo30d.taxaResgateGeral}%
          </p>
          <p className="font-mono text-xs text-slate-500 tabular-nums">
            {resumo30d.pontosResgatados30d.toLocaleString('pt-BR')} pts confirmados ·{' '}
            {resumo30d.pacotesAtivos} pacotes ativos
          </p>
        </div>
      </div>

      {semTransacoes30d && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs sm:text-sm text-slate-700">
          <p>
            Ainda não há transações financeiras registradas para o período selecionado (
            {metaPeriodo.tituloJanela.toLowerCase()}) — os gráficos abaixo atualizam
            automaticamente em tempo real assim que novos pagamentos Pix ou cartão forem
            processados.
          </p>
          {onNavigate && (
            <button
              type="button"
              onClick={() => onNavigate('transacoes')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>Abrir Transações</span>
              <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      )}

      {dailyPaymentsSection}

      {/* Desempenho em Tempo Real por Parceiro (Recharts) */}
      <section
        aria-label="Volume total de transações processadas por parceiro"
        className="space-y-6"
      >
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Gráfico Principal Recharts: Volume Processado por Parceiro */}
          <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-0.5">
                <h2 className="font-display text-base font-bold text-slate-900">
                  Volume Total de Transações Processadas por Parceiro ({metaPeriodo.tituloJanela})
                </h2>
                <p className="text-xs text-slate-500">
                  Comparativo em tempo real do volume aprovado, pendente, quantidade e ticket médio por empresa
                </p>
              </div>

              <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                {(
                  [
                    { id: 'volume', label: 'Volume (R$)' },
                    { id: 'quantidade', label: 'Quantidade' },
                    { id: 'ticket', label: 'Ticket Médio' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setModoParceiro(tab.id)}
                    className={`px-3 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      modoParceiro === tab.id
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="relative flex-1 min-w-[200px] max-w-xs">
                <Search
                  className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  value={buscaParceiroChart}
                  onChange={(e) => setBuscaParceiroChart(e.target.value)}
                  placeholder="Filtrar parceiro ou código..."
                  className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                />
              </div>

              <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
                <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={mostrarSemMovimento}
                    onChange={(e) => setMostrarSemMovimento(e.target.checked)}
                    className="rounded border-slate-300 text-blue-700 focus:ring-blue-700"
                  />
                  <span>Mostrar sem movimento</span>
                </label>
                {parceiroLider && (
                  <span className="font-mono text-slate-500 tabular-nums">
                    Líder: <strong className="text-slate-900">{parceiroLider.nomeCurto}</strong> (
                    {formatBRL(parceiroLider.volumeTotalProcessado)})
                  </span>
                )}
              </div>
            </div>

            {carregando && transacoes.length === 0 ? (
              <div className="space-y-3 py-6" aria-busy="true">
                {[1, 2, 3, 4].map((idx) => (
                  <div
                    key={idx}
                    className="h-9 bg-slate-100 rounded-md animate-pulse"
                  />
                ))}
              </div>
            ) : dadosGraficoParceiros.length === 0 ? (
              <div className="py-12 text-center space-y-2 border-t border-slate-100">
                <p className="text-sm font-semibold text-slate-800">
                  Nenhum parceiro encontrado para o filtro aplicado
                </p>
                <p className="text-xs text-slate-500">
                  Ajuste o termo de busca ou habilite a visualização de parceiros sem movimento no período.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setBuscaParceiroChart('');
                    setMostrarSemMovimento(true);
                  }}
                  className="mt-1 px-3 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg cursor-pointer"
                >
                  Limpar filtros
                </button>
              </div>
            ) : (
              <div
                className="w-full"
                style={{ height: `${Math.max(270, dadosGraficoParceiros.length * 42)}px` }}
              >
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={dadosGraficoParceiros}
                    layout="vertical"
                    margin={{ top: 6, right: 20, left: 8, bottom: 4 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" horizontal={false} />
                    <XAxis
                      type="number"
                      tick={{ fontSize: 11, fill: '#64748B' }}
                      tickLine={false}
                      axisLine={{ stroke: '#E2E8F0' }}
                      tickFormatter={(val: number) =>
                        modoParceiro === 'quantidade'
                          ? String(val)
                          : formatBRLCompact(val)
                      }
                    />
                    <YAxis
                      type="category"
                      dataKey="nomeCurto"
                      width={144}
                      tick={{ fontSize: 11, fill: '#0F172A' }}
                      tickLine={false}
                      axisLine={{ stroke: '#E2E8F0' }}
                    />
                    <Tooltip
                      content={({ active, payload }) => {
                        if (!active || !payload || payload.length === 0) return null;
                        const row = payload[0]?.payload as PartnerPerformanceRow | undefined;
                        if (!row) return null;
                        return (
                          <div className="bg-slate-900 border border-slate-800 rounded-lg p-3 text-xs text-slate-100 shadow-lg space-y-1.5 min-w-[220px]">
                            <div>
                              <p className="font-mono text-[11px] text-blue-300">
                                {row.codigoParceiro}
                              </p>
                              <p className="font-semibold text-white">{row.nomeParceiro}</p>
                            </div>
                            <div className="border-t border-slate-800 pt-1.5 space-y-1 font-mono tabular-nums">
                              <div className="flex justify-between gap-4">
                                <span className="text-slate-400">Volume aprovado:</span>
                                <span className="text-blue-300 font-semibold">
                                  {formatBRL(row.volumeAprovado)}
                                </span>
                              </div>
                              <div className="flex justify-between gap-4">
                                <span className="text-slate-400">Volume pendente:</span>
                                <span className="text-amber-300 font-semibold">
                                  {formatBRL(row.volumePendente)}
                                </span>
                              </div>
                              <div className="flex justify-between gap-4">
                                <span className="text-slate-400">Total processado:</span>
                                <span className="text-white font-bold">
                                  {formatBRL(row.volumeTotalProcessado)}
                                </span>
                              </div>
                              <div className="flex justify-between gap-4">
                                <span className="text-slate-400">Transações:</span>
                                <span>
                                  {row.qtdAprovadas}/{row.qtdTotal} ({row.taxaAprovacao}%)
                                </span>
                              </div>
                              <div className="flex justify-between gap-4">
                                <span className="text-slate-400">Ticket médio:</span>
                                <span>{formatBRL(row.ticketMedio)}</span>
                              </div>
                              <div className="flex justify-between gap-4">
                                <span className="text-slate-400">Participação:</span>
                                <span>{row.participacaoPct}%</span>
                              </div>
                            </div>
                          </div>
                        );
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }} />
                    {modoParceiro === 'volume' && (
                      <>
                        <Bar
                          dataKey="volumeAprovado"
                          name="Aprovado (R$)"
                          stackId="parceiroVol"
                          fill="#1D4ED8"
                          radius={[0, 0, 0, 0]}
                          maxBarSize={24}
                        />
                        <Bar
                          dataKey="volumePendente"
                          name="Pendente (R$)"
                          stackId="parceiroVol"
                          fill="#D97706"
                          radius={[0, 4, 4, 0]}
                          maxBarSize={24}
                        />
                      </>
                    )}
                    {modoParceiro === 'quantidade' && (
                      <>
                        <Bar
                          dataKey="qtdAprovadas"
                          name="Transações aprovadas"
                          stackId="parceiroQtd"
                          fill="#1D4ED8"
                          maxBarSize={24}
                        />
                        <Bar
                          dataKey="qtdPendentes"
                          name="Pendentes"
                          stackId="parceiroQtd"
                          fill="#D97706"
                          radius={[0, 4, 4, 0]}
                          maxBarSize={24}
                        />
                      </>
                    )}
                    {modoParceiro === 'ticket' && (
                      <Bar
                        dataKey="ticketMedio"
                        name="Ticket médio aprovado (R$)"
                        fill="#0F172A"
                        radius={[0, 4, 4, 0]}
                        maxBarSize={24}
                      />
                    )}
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          {/* Gráfico Donut Recharts: Participação por Parceiro */}
          <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-5 sm:p-6 flex flex-col justify-between space-y-4">
            <div className="space-y-0.5">
              <h2 className="font-display text-base font-bold text-slate-900">
                Participação no Volume (%)
              </h2>
              <p className="text-xs text-slate-500">
                Distribuição do volume processado entre parceiros ({metaPeriodo.tituloJanela.toLowerCase()})
              </p>
            </div>

            {dadosDonutParceiros.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500">
                Sem volume processado no período selecionado para exibir a participação relativa.
              </div>
            ) : (
              <>
                <div className="w-full h-[215px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={dadosDonutParceiros}
                        dataKey="value"
                        nameKey="name"
                        cx="50%"
                        cy="50%"
                        innerRadius={52}
                        outerRadius={82}
                        paddingAngle={2}
                      >
                        {dadosDonutParceiros.map((entry) => (
                          <Cell key={entry.codigo} fill={entry.color} />
                        ))}
                      </Pie>
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#0F172A',
                          borderColor: '#1E293B',
                          borderRadius: '0.5rem',
                          fontSize: '12px',
                          color: '#F8FAFC',
                        }}
                        formatter={(value: unknown, _name: unknown, item: { payload?: { fullName?: string; pct?: number } }) => [
                          `${formatBRL(Number(value ?? 0))} (${item?.payload?.pct ?? 0}%)`,
                          item?.payload?.fullName ?? 'Parceiro',
                        ]}
                      />
                    </PieChart>
                  </ResponsiveContainer>
                </div>

                <div className="border-t border-slate-100 pt-3 space-y-2 text-xs">
                  {dadosDonutParceiros.map((item) => (
                    <div
                      key={item.codigo}
                      className="flex items-center justify-between gap-2 text-slate-700"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="w-2.5 h-2.5 rounded-sm shrink-0"
                          style={{ backgroundColor: item.color }}
                          aria-hidden="true"
                        />
                        <span className="truncate font-medium text-slate-800">
                          {item.name}
                        </span>
                      </div>
                      <span className="font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                        {item.pct}% · {formatBRLCompact(item.value)}
                      </span>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>

        {/* Tabela Analítica de Desempenho por Parceiro + Exportação CSV/PDF */}
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h3 className="font-display text-sm sm:text-base font-bold text-slate-900">
                Ranking de Processamento & Exportação por Parceiro
              </h3>
              <p className="text-xs text-slate-500">
                Detalhamento em tempo real por empresa credenciada ({desempenhoParceirosFiltrado.length}{' '}
                exibido(s)) · Baixe relatórios completos em CSV ou PDF
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Selecionar parceiro para exportação do relatório"
                value={parceiroExportFiltro}
                onChange={(e) => setParceiroExportFiltro(e.target.value)}
                className="px-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-800 max-w-[220px]"
              >
                <option value="todos">Todos os parceiros ({parceiros.length})</option>
                {parceiros.map((p) => (
                  <option key={p.codigo_parceiro} value={p.codigo_parceiro}>
                    {p.codigo_parceiro} · {p.razao_social}
                  </option>
                ))}
              </select>

              <button
                type="button"
                disabled={exportandoFormato !== null}
                onClick={() => handleExportarRelatorioParceiros('csv')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-800 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />
                <span>
                  {exportandoFormato === 'csv' ? 'Gerando CSV...' : 'Exportar CSV'}
                </span>
              </button>

              <button
                type="button"
                disabled={exportandoFormato !== null}
                onClick={() => handleExportarRelatorioParceiros('pdf')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5" aria-hidden="true" />
                <span>
                  {exportandoFormato === 'pdf' ? 'Gerando PDF...' : 'Exportar PDF'}
                </span>
              </button>

              {onNavigate && (
                <button
                  type="button"
                  onClick={() => onNavigate('parceiros')}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:underline whitespace-nowrap shrink-0 ml-1 cursor-pointer"
                >
                  <span>Gerenciar</span>
                  <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
          </div>

          {feedbackExportacao && (
            <div
              role="status"
              className="px-5 py-2.5 bg-emerald-50 border-b border-emerald-200 text-xs font-medium text-emerald-900 flex items-center justify-between gap-2"
            >
              <span className="inline-flex items-center gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" aria-hidden="true" />
                <span>{feedbackExportacao}</span>
              </span>
              <button
                type="button"
                onClick={() => setFeedbackExportacao(null)}
                className="text-emerald-800 hover:underline font-semibold cursor-pointer"
              >
                Fechar
              </button>
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs sm:text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="py-2.5 px-4">Parceiro</th>
                  <th className="py-2.5 px-4">Transações</th>
                  <th className="py-2.5 px-4 text-right">Aprovado</th>
                  <th className="py-2.5 px-4 text-right">Pendente</th>
                  <th className="py-2.5 px-4 text-right">Total Processado</th>
                  <th className="py-2.5 px-4 text-right">Ticket Médio</th>
                  <th className="py-2.5 px-4 text-right">Share</th>
                  <th className="py-2.5 px-4 text-right">Relatório / Ação</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {desempenhoParceirosFiltrado.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-slate-500">
                      Nenhum parceiro encontrado para exibir neste período.
                    </td>
                  </tr>
                ) : (
                  desempenhoParceirosFiltrado.map((row) => (
                    <tr key={row.codigoParceiro} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-4">
                        <div className="flex items-center gap-2.5">
                          <PartnerLogoBadge
                            logoUrl={row.logoUrl}
                            razaoSocial={row.nomeParceiro}
                            codigoParceiro={row.codigoParceiro}
                            sizeClass="w-8 h-8"
                          />
                          <div className="min-w-0">
                            <p className="font-semibold text-slate-900 truncate max-w-[200px]">
                              {row.nomeParceiro}
                            </p>
                            <p className="font-mono text-[11px] text-slate-500">
                              {row.codigoParceiro} · {row.ativo ? 'Ativo' : 'Inativo'}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="py-2.5 px-4 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {row.qtdAprovadas}/{row.qtdTotal}{' '}
                        <span className="text-slate-400">({row.taxaAprovacao}%)</span>
                      </td>
                      <td className="py-2.5 px-4 font-mono tabular-nums text-right text-blue-700 font-semibold whitespace-nowrap">
                        {formatBRL(row.volumeAprovado)}
                      </td>
                      <td className="py-2.5 px-4 font-mono tabular-nums text-right text-amber-700 whitespace-nowrap">
                        {formatBRL(row.volumePendente)}
                      </td>
                      <td className="py-2.5 px-4 font-mono tabular-nums text-right font-bold text-slate-900 whitespace-nowrap">
                        {formatBRL(row.volumeTotalProcessado)}
                      </td>
                      <td className="py-2.5 px-4 font-mono tabular-nums text-right text-slate-700 whitespace-nowrap">
                        {formatBRL(row.ticketMedio)}
                      </td>
                      <td className="py-2.5 px-4 font-mono tabular-nums text-right text-slate-700 whitespace-nowrap">
                        {row.participacaoPct}%
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            title={`Baixar relatório CSV de ${row.nomeParceiro}`}
                            onClick={() =>
                              handleExportarRelatorioParceiros('csv', row.codigoParceiro)
                            }
                            className="px-2 py-1 text-[11px] font-mono font-semibold text-slate-700 hover:bg-slate-100 border border-slate-200 rounded-md cursor-pointer"
                          >
                            CSV
                          </button>
                          <button
                            type="button"
                            title={`Baixar relatório PDF de ${row.nomeParceiro}`}
                            onClick={() =>
                              handleExportarRelatorioParceiros('pdf', row.codigoParceiro)
                            }
                            className="px-2 py-1 text-[11px] font-mono font-semibold text-slate-800 hover:bg-slate-100 border border-slate-300 rounded-md cursor-pointer"
                          >
                            PDF
                          </button>
                          {onSelectParceiroTransacoes && (
                            <button
                              type="button"
                              onClick={() => onSelectParceiroTransacoes(row.codigoParceiro)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-blue-700 hover:bg-blue-50 border border-blue-200 rounded-md cursor-pointer"
                            >
                              <span>Ver extrato</span>
                              <ArrowUpRight className="w-3 h-3" aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* Gráfico 1: Volume de Transações + Distribuição por Forma */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <h2 className="font-display text-base font-bold text-slate-900">
                Volume de Transações ({metaPeriodo.tituloJanela})
              </h2>
              <p className="text-xs text-slate-500">
                Evolução diária de transações aprovadas e pendentes na plataforma
              </p>
            </div>

            <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => setModoVolume('valor')}
                className={`px-3 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  modoVolume === 'valor'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Valor (R$)
              </button>
              <button
                type="button"
                onClick={() => setModoVolume('quantidade')}
                className={`px-3 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  modoVolume === 'quantidade'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Quantidade
              </button>
            </div>
          </div>

          <div className="w-full h-[290px]">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart
                data={serie30d}
                margin={{ top: 10, right: 12, left: 0, bottom: 0 }}
              >
                <defs>
                  <linearGradient id="vortexVolumeAprovado" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#1D4ED8" stopOpacity={0.28} />
                    <stop offset="95%" stopColor="#1D4ED8" stopOpacity={0.02} />
                  </linearGradient>
                  <linearGradient id="vortexVolumePendente" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#D97706" stopOpacity={0.24} />
                    <stop offset="95%" stopColor="#D97706" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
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
                  tickFormatter={(val: number) =>
                    modoVolume === 'valor' ? formatBRLCompact(val) : String(val)
                  }
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0F172A',
                    borderColor: '#1E293B',
                    borderRadius: '0.5rem',
                    fontSize: '12px',
                    color: '#F8FAFC',
                  }}
                  labelStyle={{ color: '#94A3B8', marginBottom: '4px' }}
                  formatter={(value: unknown, name: unknown) => {
                    const num = Number(value ?? 0);
                    const label = String(name ?? '');
                    return [
                      modoVolume === 'valor'
                        ? formatBRL(num)
                        : `${num} transação(ões)`,
                      label,
                    ];
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }} />
                {modoVolume === 'valor' ? (
                  <>
                    <Area
                      type="monotone"
                      dataKey="volumeAprovado"
                      name="Aprovado (R$)"
                      stroke="#1D4ED8"
                      strokeWidth={2}
                      fillOpacity={1}
                      fill="url(#vortexVolumeAprovado)"
                    />
                    <Area
                      type="monotone"
                      dataKey="volumePendente"
                      name="Pendente (R$)"
                      stroke="#D97706"
                      strokeWidth={2}
                      fillOpacity={1}
                      fill="url(#vortexVolumePendente)"
                    />
                  </>
                ) : (
                  <>
                    <Area
                      type="monotone"
                      dataKey="qtdAprovadas"
                      name="Aprovadas"
                      stroke="#1D4ED8"
                      strokeWidth={2}
                      fillOpacity={1}
                      fill="url(#vortexVolumeAprovado)"
                    />
                    <Area
                      type="monotone"
                      dataKey="qtdTransacoes"
                      name="Total registradas"
                      stroke="#475569"
                      strokeWidth={2}
                      fillOpacity={0.12}
                      fill="#94A3B8"
                    />
                  </>
                )}
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Quebra por Meio de Pagamento */}
        <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-5 sm:p-6 flex flex-col justify-between space-y-4">
          <div className="space-y-0.5">
            <h2 className="font-display text-base font-bold text-slate-900">
              Volume por Meio de Pagamento
            </h2>
            <p className="text-xs text-slate-500">
              Transações aprovadas ({metaPeriodo.tituloJanela.toLowerCase()})
            </p>
          </div>

          <div className="w-full h-[210px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={distribuicaoPagamento}
                margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 11, fill: '#475569' }}
                  tickLine={false}
                  axisLine={{ stroke: '#E2E8F0' }}
                />
                <YAxis
                  tick={{ fontSize: 11, fill: '#64748B' }}
                  tickLine={false}
                  axisLine={false}
                  width={56}
                  tickFormatter={(val: number) => formatBRLCompact(val)}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0F172A',
                    borderColor: '#1E293B',
                    borderRadius: '0.5rem',
                    fontSize: '12px',
                    color: '#F8FAFC',
                  }}
                  formatter={(value: unknown) => [
                    formatBRL(Number(value ?? 0)),
                    'Aprovado',
                  ]}
                />
                <Bar
                  dataKey="valor"
                  name="Volume (R$)"
                  fill="#0F172A"
                  radius={[6, 6, 0, 0]}
                  maxBarSize={44}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div className="border-t border-slate-100 pt-3 space-y-1.5 text-xs">
            {distribuicaoPagamento.map((item) => (
              <div
                key={item.label}
                className="flex items-center justify-between text-slate-700"
              >
                <span>
                  {item.label} · {item.quantidade} pedido(s)
                </span>
                <span className="font-mono font-semibold text-slate-900 tabular-nums">
                  {formatBRL(item.valor)}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Gráficos 2 e 3: Cadastros de Parceiros e Taxa de Resgate de Pontos (30 dias) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Gráfico 2: Cadastros de Parceiros */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-0.5">
              <h2 className="font-display text-base font-bold text-slate-900">
                Cadastros de Parceiros ({metaPeriodo.tituloJanela})
              </h2>
              <p className="text-xs text-slate-500">
                Novos credenciamentos diários e evolução da base total cadastrada
              </p>
            </div>
            <div className="text-right font-mono text-xs tabular-nums">
              <p className="font-bold text-emerald-700">
                +{resumo30d.novosParceiros30d} novos no período
              </p>
              <p className="text-slate-500">
                {resumo30d.totalParceiros} parceiros no total
              </p>
            </div>
          </div>

          <div className="w-full h-[270px]">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart
                data={serie30d}
                margin={{ top: 10, right: 12, left: -12, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 11, fill: '#64748B' }}
                  tickLine={false}
                  axisLine={{ stroke: '#E2E8F0' }}
                  minTickGap={18}
                />
                <YAxis
                  yAxisId="left"
                  allowDecimals={false}
                  tick={{ fontSize: 11, fill: '#64748B' }}
                  tickLine={false}
                  axisLine={false}
                />
                <YAxis
                  yAxisId="right"
                  orientation="right"
                  allowDecimals={false}
                  tick={{ fontSize: 11, fill: '#0F172A' }}
                  tickLine={false}
                  axisLine={false}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0F172A',
                    borderColor: '#1E293B',
                    borderRadius: '0.5rem',
                    fontSize: '12px',
                    color: '#F8FAFC',
                  }}
                  labelStyle={{ color: '#94A3B8', marginBottom: '4px' }}
                />
                <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }} />
                <Bar
                  yAxisId="left"
                  dataKey="novosParceiros"
                  name="Novos cadastros/dia"
                  fill="#16A34A"
                  radius={[4, 4, 0, 0]}
                  maxBarSize={18}
                />
                <Line
                  yAxisId="right"
                  type="monotone"
                  dataKey="baseAcumuladaParceiros"
                  name="Base acumulada"
                  stroke="#0F172A"
                  strokeWidth={2}
                  dot={false}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Gráfico 3: Taxa de Resgate / Conversão de Pontos VTXMais */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-0.5">
              <h2 className="font-display text-base font-bold text-slate-900">
                Taxa de Resgate de Pontos VTXMais ({metaPeriodo.tituloJanela})
              </h2>
              <p className="text-xs text-slate-500">
                Pontos efetivados vs pendentes e percentual diário de conversão (%)
              </p>
            </div>
            <div className="text-right font-mono text-xs tabular-nums">
              <p className="font-bold text-blue-700">
                {resumo30d.taxaResgateGeral}% de resgate
              </p>
              <p className="text-slate-500">
                {resumo30d.pedidosPontosAprovados30d}/{resumo30d.pedidosPontosTotais30d}{' '}
                pedidos · {resumo30d.leadsPontosGanhos} ganhos CRM
              </p>
            </div>
          </div>

          <div className="w-full h-[270px]">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart
                data={serie30d}
                margin={{ top: 10, right: 12, left: -4, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 11, fill: '#64748B' }}
                  tickLine={false}
                  axisLine={{ stroke: '#E2E8F0' }}
                  minTickGap={18}
                />
                <YAxis
                  yAxisId="pontos"
                  allowDecimals={false}
                  tick={{ fontSize: 11, fill: '#64748B' }}
                  tickLine={false}
                  axisLine={false}
                />
                <YAxis
                  yAxisId="taxa"
                  orientation="right"
                  domain={[0, 100]}
                  tickFormatter={(v: number) => `${v}%`}
                  tick={{ fontSize: 11, fill: '#1D4ED8' }}
                  tickLine={false}
                  axisLine={false}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0F172A',
                    borderColor: '#1E293B',
                    borderRadius: '0.5rem',
                    fontSize: '12px',
                    color: '#F8FAFC',
                  }}
                  labelStyle={{ color: '#94A3B8', marginBottom: '4px' }}
                  formatter={(value: unknown, name: unknown) => {
                    const num = Number(value ?? 0);
                    const label = String(name ?? '');
                    if (label.includes('%') || label.includes('Taxa')) {
                      return [`${num}%`, label];
                    }
                    return [`${num.toLocaleString('pt-BR')} pts`, label];
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }} />
                <Bar
                  yAxisId="pontos"
                  dataKey="pontosResgatados"
                  name="Pontos confirmados"
                  stackId="pts"
                  fill="#1D4ED8"
                  radius={[4, 4, 0, 0]}
                  maxBarSize={18}
                />
                <Bar
                  yAxisId="pontos"
                  dataKey="pontosPendentes"
                  name="Pontos pendentes"
                  stackId="pts"
                  fill="#F59E0B"
                  radius={[4, 4, 0, 0]}
                  maxBarSize={18}
                />
                <Line
                  yAxisId="taxa"
                  type="monotone"
                  dataKey="taxaResgatePontos"
                  name="Taxa de resgate (%)"
                  stroke="#0F172A"
                  strokeWidth={2}
                  dot={{ r: 2 }}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
    </div>
  );
}
