import type { Transacao } from '../services/pagamentosService';
import type { PeriodoDashboard } from '../components/Dashboard';

export type EscopoStatusRecebimento = 'aprovadas' | 'processadas';

export interface DiaRecebimentoItem {
  isoKey: string;
  label: string;
  dataCompleta: string;
  pixValor: number;
  creditoValor: number;
  debitoValor: number;
  cartoesValor: number;
  pixQtd: number;
  creditoQtd: number;
  debitoQtd: number;
  cartoesQtd: number;
  pixTicketMedio: number;
  creditoTicketMedio: number;
  debitoTicketMedio: number;
  cartoesTicketMedio: number;
  totalValor: number;
  totalQtd: number;
  taxasValor: number;
  liquidoValor: number;
}

export interface ResumoRecebimentosDiarios {
  pixValorTotal: number;
  creditoValorTotal: number;
  debitoValorTotal: number;
  cartoesValorTotal: number;
  pixQtdTotal: number;
  creditoQtdTotal: number;
  debitoQtdTotal: number;
  cartoesQtdTotal: number;
  totalValor: number;
  totalQtd: number;
  taxasTotal: number;
  liquidoTotal: number;
  pixSharePct: number;
  cartoesSharePct: number;
  creditoSharePct: number;
  debitoSharePct: number;
  pixTicketMedio: number;
  cartoesTicketMedio: number;
  creditoTicketMedio: number;
  debitoTicketMedio: number;
  mediaDiariaValor: number;
  mediaDiasComMovimento: number;
  diasComMovimento: number;
  diasNaJanela: number;
  diaPico: DiaRecebimentoItem | null;
}

export interface ResultadoRecebimentosDiarios {
  serieDiaria: DiaRecebimentoItem[];
  resumo: ResumoRecebimentosDiarios;
}

function roundCurrency(value: number): number {
  return Number(value.toFixed(2));
}

export function toDayKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function agregarRecebimentosDiarios(
  transacoes: Transacao[],
  periodoAtivo: PeriodoDashboard,
  escopoStatus: EscopoStatusRecebimento,
  referenceDate: Date = new Date()
): ResultadoRecebimentosDiarios {
  const hoje = new Date(referenceDate);
  hoje.setHours(0, 0, 0, 0);

  const relevantes = transacoes.filter((t) => {
    if (
      t.forma_pagamento !== 'pix' &&
      t.forma_pagamento !== 'credito' &&
      t.forma_pagamento !== 'debito'
    ) {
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

  const dias: DiaRecebimentoItem[] = [];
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
      debitoValor: 0,
      cartoesValor: 0,
      pixQtd: 0,
      creditoQtd: 0,
      debitoQtd: 0,
      cartoesQtd: 0,
      pixTicketMedio: 0,
      creditoTicketMedio: 0,
      debitoTicketMedio: 0,
      cartoesTicketMedio: 0,
      totalValor: 0,
      totalQtd: 0,
      taxasValor: 0,
      liquidoValor: 0,
    });
  }

  let pixValorTotal = 0;
  let creditoValorTotal = 0;
  let debitoValorTotal = 0;
  let pixQtdTotal = 0;
  let creditoQtdTotal = 0;
  let debitoQtdTotal = 0;
  let taxasTotal = 0;

  for (const t of relevantes) {
    if (!t.data) continue;
    const idx = indexByKey.get(toDayKey(t.data));
    if (idx === undefined) continue;

    const dia = dias[idx];
    if (t.forma_pagamento === 'pix') {
      dia.pixValor = roundCurrency(dia.pixValor + t.valor_final);
      dia.pixQtd += 1;
      pixValorTotal += t.valor_final;
      pixQtdTotal += 1;
    } else if (t.forma_pagamento === 'credito') {
      dia.creditoValor = roundCurrency(dia.creditoValor + t.valor_final);
      dia.creditoQtd += 1;
      creditoValorTotal += t.valor_final;
      creditoQtdTotal += 1;
    } else if (t.forma_pagamento === 'debito') {
      dia.debitoValor = roundCurrency(dia.debitoValor + t.valor_final);
      dia.debitoQtd += 1;
      debitoValorTotal += t.valor_final;
      debitoQtdTotal += 1;
    }

    dia.cartoesValor = roundCurrency(dia.creditoValor + dia.debitoValor);
    dia.cartoesQtd = dia.creditoQtd + dia.debitoQtd;
    dia.totalValor = roundCurrency(dia.pixValor + dia.cartoesValor);
    dia.totalQtd = dia.pixQtd + dia.cartoesQtd;
    dia.taxasValor = roundCurrency(dia.taxasValor + t.taxa_aplicada);
    dia.liquidoValor = roundCurrency(dia.totalValor - dia.taxasValor);
    taxasTotal += t.taxa_aplicada;
  }

  let diaPico: DiaRecebimentoItem | null = null;
  let diasComMovimento = 0;

  for (const dia of dias) {
    dia.pixTicketMedio =
      dia.pixQtd > 0 ? roundCurrency(dia.pixValor / dia.pixQtd) : 0;
    dia.creditoTicketMedio =
      dia.creditoQtd > 0 ? roundCurrency(dia.creditoValor / dia.creditoQtd) : 0;
    dia.debitoTicketMedio =
      dia.debitoQtd > 0 ? roundCurrency(dia.debitoValor / dia.debitoQtd) : 0;
    dia.cartoesTicketMedio =
      dia.cartoesQtd > 0 ? roundCurrency(dia.cartoesValor / dia.cartoesQtd) : 0;

    if (dia.totalQtd > 0) {
      diasComMovimento += 1;
    }
    if (
      dia.totalValor > 0 &&
      (!diaPico || dia.totalValor > diaPico.totalValor)
    ) {
      diaPico = dia;
    }
  }

  const cartoesValorTotal = roundCurrency(creditoValorTotal + debitoValorTotal);
  const cartoesQtdTotal = creditoQtdTotal + debitoQtdTotal;
  const totalValor = roundCurrency(pixValorTotal + cartoesValorTotal);
  const totalQtd = pixQtdTotal + cartoesQtdTotal;
  const taxasTotalRounded = roundCurrency(taxasTotal);
  const liquidoTotal = roundCurrency(totalValor - taxasTotalRounded);

  const pixSharePct =
    totalValor > 0 ? Number(((pixValorTotal / totalValor) * 100).toFixed(1)) : 0;
  const cartoesSharePct =
    totalValor > 0
      ? Number(((cartoesValorTotal / totalValor) * 100).toFixed(1))
      : 0;
  const creditoSharePct =
    totalValor > 0
      ? Number(((creditoValorTotal / totalValor) * 100).toFixed(1))
      : 0;
  const debitoSharePct =
    totalValor > 0
      ? Number(((debitoValorTotal / totalValor) * 100).toFixed(1))
      : 0;

  return {
    serieDiaria: dias,
    resumo: {
      pixValorTotal: roundCurrency(pixValorTotal),
      creditoValorTotal: roundCurrency(creditoValorTotal),
      debitoValorTotal: roundCurrency(debitoValorTotal),
      cartoesValorTotal,
      pixQtdTotal,
      creditoQtdTotal,
      debitoQtdTotal,
      cartoesQtdTotal,
      totalValor,
      totalQtd,
      taxasTotal: taxasTotalRounded,
      liquidoTotal,
      pixSharePct,
      cartoesSharePct,
      creditoSharePct,
      debitoSharePct,
      pixTicketMedio:
        pixQtdTotal > 0 ? roundCurrency(pixValorTotal / pixQtdTotal) : 0,
      cartoesTicketMedio:
        cartoesQtdTotal > 0
          ? roundCurrency(cartoesValorTotal / cartoesQtdTotal)
          : 0,
      creditoTicketMedio:
        creditoQtdTotal > 0
          ? roundCurrency(creditoValorTotal / creditoQtdTotal)
          : 0,
      debitoTicketMedio:
        debitoQtdTotal > 0
          ? roundCurrency(debitoValorTotal / debitoQtdTotal)
          : 0,
      mediaDiariaValor:
        dias.length > 0 ? roundCurrency(totalValor / dias.length) : 0,
      mediaDiasComMovimento:
        diasComMovimento > 0
          ? roundCurrency(totalValor / diasComMovimento)
          : 0,
      diasComMovimento,
      diasNaJanela: dias.length,
      diaPico,
    },
  };
}
