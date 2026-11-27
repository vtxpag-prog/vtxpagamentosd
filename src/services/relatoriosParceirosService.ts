import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { ParceiroRecebedor, Transacao } from './pagamentosService';
import { formatFirestoreDate } from '../utils/formatters';

export interface ResumoParceiroRelatorio {
  codigoParceiro: string;
  nomeParceiro: string;
  cnpj: string;
  ativo: boolean;
  taxaCredito: number;
  taxaDebito: number;
  taxaPix: number;
  taxaConversaoPontos: number;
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

export interface ExportarRelatorioParceirosParams {
  transacoes: Transacao[];
  parceiros: ParceiroRecebedor[];
  tituloPeriodo: string;
  codigoPeriodo: string;
  codigoParceiroFiltro?: string;
}

function formatBRL(value: number): string {
  return value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function formatDecimalBR(value: number): string {
  return value.toFixed(2).replace('.', ',');
}

export function sanitizeCsvCell(raw: string): string {
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function prepararDadosRelatorioParceiros(
  params: ExportarRelatorioParceirosParams
): {
  resumoPorParceiro: ResumoParceiroRelatorio[];
  transacoesDetalhadas: Transacao[];
  parceiroFiltroLabel: string;
  totaisGerais: {
    volumeAprovado: number;
    volumePendente: number;
    volumeTotalProcessado: number;
    qtdTransacoes: number;
    qtdAprovadas: number;
    pontosGerados: number;
  };
} {
  const filtro = params.codigoParceiroFiltro?.trim();
  const aplicarFiltroParceiro = Boolean(filtro && filtro !== 'todos');

  const parceirosMap = new Map<string, ParceiroRecebedor>();
  for (const p of params.parceiros) {
    parceirosMap.set(p.codigo_parceiro, p);
  }

  const transacoesFiltradas = params.transacoes
    .filter((t) =>
      aplicarFiltroParceiro ? t.codigo_parceiro === filtro : true
    )
    .sort((a, b) => {
      const cmpParc = a.codigo_parceiro.localeCompare(b.codigo_parceiro);
      if (cmpParc !== 0) return cmpParc;
      return (b.data?.getTime() ?? 0) - (a.data?.getTime() ?? 0);
    });

  const accMap = new Map<string, ResumoParceiroRelatorio>();

  const parceirosBase = aplicarFiltroParceiro
    ? params.parceiros.filter((p) => p.codigo_parceiro === filtro)
    : params.parceiros;

  for (const p of parceirosBase) {
    accMap.set(p.codigo_parceiro, {
      codigoParceiro: p.codigo_parceiro,
      nomeParceiro: p.razao_social,
      cnpj: p.cnpj,
      ativo: p.ativo,
      taxaCredito: p.taxa_credito,
      taxaDebito: p.taxa_debito,
      taxaPix: p.taxa_pix,
      taxaConversaoPontos: p.taxa_conversao_pontos,
      volumeAprovado: 0,
      volumePendente: 0,
      volumeCancelado: 0,
      volumeTotalProcessado: 0,
      qtdAprovadas: 0,
      qtdPendentes: 0,
      qtdCanceladas: 0,
      qtdTotal: 0,
      ticketMedio: 0,
      taxaAprovacao: 0,
      participacaoPct: 0,
      pontosGerados: 0,
    });
  }

  for (const t of transacoesFiltradas) {
    const code = t.codigo_parceiro || 'SEM-PARCEIRO';
    const parceiro = parceirosMap.get(code);
    let item = accMap.get(code);
    if (!item) {
      item = {
        codigoParceiro: code,
        nomeParceiro: parceiro?.razao_social || t.nome_parceiro || code,
        cnpj: parceiro?.cnpj || '—',
        ativo: parceiro?.ativo ?? true,
        taxaCredito: parceiro?.taxa_credito ?? 3.5,
        taxaDebito: parceiro?.taxa_debito ?? 3.5,
        taxaPix: parceiro?.taxa_pix ?? 2.5,
        taxaConversaoPontos: parceiro?.taxa_conversao_pontos ?? 1,
        volumeAprovado: 0,
        volumePendente: 0,
        volumeCancelado: 0,
        volumeTotalProcessado: 0,
        qtdAprovadas: 0,
        qtdPendentes: 0,
        qtdCanceladas: 0,
        qtdTotal: 0,
        ticketMedio: 0,
        taxaAprovacao: 0,
        participacaoPct: 0,
        pontosGerados: 0,
      };
      accMap.set(code, item);
    }

    if (t.status === 'aprovada') {
      item.volumeAprovado += t.valor_final;
      item.qtdAprovadas += 1;
      item.pontosGerados += t.pontos_comprados;
    } else if (t.status === 'pendente') {
      item.volumePendente += t.valor_final;
      item.qtdPendentes += 1;
    } else {
      item.volumeCancelado += t.valor_final;
      item.qtdCanceladas += 1;
    }
  }

  const listaBruta = Array.from(accMap.values()).map((item) => {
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
      volumeAprovado,
      volumePendente,
      volumeCancelado,
      volumeTotalProcessado,
      qtdTotal,
      ticketMedio,
      taxaAprovacao,
    };
  });

  const somaTotalProcessado = listaBruta.reduce(
    (acc, r) => acc + r.volumeTotalProcessado,
    0
  );

  const resumoPorParceiro = listaBruta
    .map((r) => ({
      ...r,
      participacaoPct:
        somaTotalProcessado > 0
          ? Number(((r.volumeTotalProcessado / somaTotalProcessado) * 100).toFixed(1))
          : 0,
    }))
    .sort((a, b) => {
      if (b.volumeTotalProcessado !== a.volumeTotalProcessado) {
        return b.volumeTotalProcessado - a.volumeTotalProcessado;
      }
      return a.codigoParceiro.localeCompare(b.codigoParceiro);
    });

  const totaisGerais = {
    volumeAprovado: Number(
      resumoPorParceiro.reduce((acc, r) => acc + r.volumeAprovado, 0).toFixed(2)
    ),
    volumePendente: Number(
      resumoPorParceiro.reduce((acc, r) => acc + r.volumePendente, 0).toFixed(2)
    ),
    volumeTotalProcessado: Number(somaTotalProcessado.toFixed(2)),
    qtdTransacoes: transacoesFiltradas.length,
    qtdAprovadas: resumoPorParceiro.reduce((acc, r) => acc + r.qtdAprovadas, 0),
    pontosGerados: resumoPorParceiro.reduce((acc, r) => acc + r.pontosGerados, 0),
  };

  const parceiroSelecionado = aplicarFiltroParceiro
    ? parceirosMap.get(filtro!)
    : undefined;
  const parceiroFiltroLabel = aplicarFiltroParceiro
    ? `${filtro} · ${parceiroSelecionado?.razao_social ?? 'Parceiro'}`
    : 'Todos os parceiros';

  return {
    resumoPorParceiro,
    transacoesDetalhadas: transacoesFiltradas,
    parceiroFiltroLabel,
    totaisGerais,
  };
}

export function buildNomeArquivoRelatorio(
  extensao: 'csv' | 'pdf',
  codigoPeriodo: string,
  codigoParceiroFiltro?: string
): string {
  const dataIso = new Date().toISOString().slice(0, 10);
  const sufixoParceiro =
    codigoParceiroFiltro && codigoParceiroFiltro !== 'todos'
      ? `-${codigoParceiroFiltro.toLowerCase()}`
      : '-todos-parceiros';
  return `vortex-relatorio-parceiros${sufixoParceiro}-${codigoPeriodo}-${dataIso}.${extensao}`;
}

export function gerarConteudoCsvDetalhadoPorParceiro(
  params: ExportarRelatorioParceirosParams
): {
  csvContent: string;
  nomeArquivo: string;
  totalTransacoes: number;
  totalParceiros: number;
} {
  const {
    resumoPorParceiro,
    transacoesDetalhadas,
    parceiroFiltroLabel,
    totaisGerais,
  } = prepararDadosRelatorioParceiros(params);

  const lines: string[][] = [
    ['Vortex Pagamentos & VTXMais - Relatorio Detalhado por Parceiro'],
    ['Periodo', params.tituloPeriodo, 'Filtro Parceiro', parceiroFiltroLabel],
    [
      'Gerado em',
      new Date().toLocaleString('pt-BR'),
      'Total Processado (R$)',
      formatDecimalBR(totaisGerais.volumeTotalProcessado),
    ],
    [],
    ['RESUMO CONSOLIDADO POR PARCEIRO'],
    [
      'Codigo Parceiro',
      'Razao Social',
      'CNPJ',
      'Status Parceiro',
      'Taxas Vortex (Cred/Deb/Pix %)',
      'Conversao (pts/R$)',
      'Qtd Aprovadas',
      'Qtd Pendentes',
      'Qtd Canceladas',
      'Qtd Total',
      'Taxa Aprovacao (%)',
      'Volume Aprovado (R$)',
      'Volume Pendente (R$)',
      'Total Processado (R$)',
      'Ticket Medio (R$)',
      'Participacao (%)',
      'Pontos VTXMais Gerados',
    ],
  ];

  for (const r of resumoPorParceiro) {
    lines.push([
      r.codigoParceiro,
      r.nomeParceiro,
      r.cnpj,
      r.ativo ? 'Ativo' : 'Inativo',
      `${formatDecimalBR(r.taxaCredito)} / ${formatDecimalBR(r.taxaDebito)} / ${formatDecimalBR(r.taxaPix)}`,
      formatDecimalBR(r.taxaConversaoPontos),
      String(r.qtdAprovadas),
      String(r.qtdPendentes),
      String(r.qtdCanceladas),
      String(r.qtdTotal),
      formatDecimalBR(r.taxaAprovacao),
      formatDecimalBR(r.volumeAprovado),
      formatDecimalBR(r.volumePendente),
      formatDecimalBR(r.volumeTotalProcessado),
      formatDecimalBR(r.ticketMedio),
      formatDecimalBR(r.participacaoPct),
      String(r.pontosGerados),
    ]);
  }

  lines.push([]);
  lines.push(['DETALHAMENTO DE TRANSACOES POR PARCEIRO']);
  lines.push([
    'Codigo Parceiro',
    'Parceiro',
    'ID Transacao',
    'Data/Hora',
    'Cliente VTX',
    'Finalidade',
    'Pontos VTXMais',
    'Forma de Pagamento',
    'Parcelas',
    'Valor Bruto (R$)',
    'Taxa Aplicada (R$)',
    'Valor Final (R$)',
    'Status',
    'Autorizacao Cielo/Pix',
  ]);

  if (transacoesDetalhadas.length === 0) {
    lines.push(['Nenhuma transacao registrada para o filtro e periodo selecionados.']);
  } else {
    for (const t of transacoesDetalhadas) {
      lines.push([
        t.codigo_parceiro,
        t.nome_parceiro,
        t.id,
        formatFirestoreDate(t.data),
        t.codigo_usuario,
        t.finalidade === 'compra_pontos' ? 'Compra de Pontos' : 'Produto/Servico',
        String(t.pontos_comprados),
        t.forma_pagamento.toUpperCase(),
        String(t.parcelas),
        formatDecimalBR(t.valor),
        formatDecimalBR(t.taxa_aplicada),
        formatDecimalBR(t.valor_final),
        t.status.toUpperCase(),
        t.codigo_autorizacao || '-',
      ]);
    }
  }

  const csvContent =
    '\uFEFF' + lines.map((row) => row.map(sanitizeCsvCell).join(';')).join('\n');

  return {
    csvContent,
    nomeArquivo: buildNomeArquivoRelatorio(
      'csv',
      params.codigoPeriodo,
      params.codigoParceiroFiltro
    ),
    totalTransacoes: transacoesDetalhadas.length,
    totalParceiros: resumoPorParceiro.length,
  };
}

export function exportarRelatorioParceirosCsv(
  params: ExportarRelatorioParceirosParams
): { nomeArquivo: string; totalTransacoes: number; totalParceiros: number } {
  const { csvContent, nomeArquivo, totalTransacoes, totalParceiros } =
    gerarConteudoCsvDetalhadoPorParceiro(params);

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', nomeArquivo);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);

  return { nomeArquivo, totalTransacoes, totalParceiros };
}

export function gerarDocumentoPdfRelatorioParceiros(
  params: ExportarRelatorioParceirosParams
): {
  doc: jsPDF;
  nomeArquivo: string;
  totalTransacoes: number;
  totalParceiros: number;
} {
  const {
    resumoPorParceiro,
    transacoesDetalhadas,
    parceiroFiltroLabel,
    totaisGerais,
  } = prepararDadosRelatorioParceiros(params);

  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const geradoEm = new Date().toLocaleString('pt-BR');

  // Cabeçalho executivo
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, pageWidth, 26, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text('VORTEX PAGAMENTOS & VTXMAIS', 14, 11);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(148, 163, 184);
  doc.text(
    'Relatorio Detalhado de Transacoes e Desempenho por Parceiro',
    14,
    18
  );

  doc.setTextColor(226, 232, 240);
  doc.setFontSize(8.5);
  doc.text(`Periodo: ${params.tituloPeriodo}`, pageWidth - 14, 10, {
    align: 'right',
  });
  doc.text(`Escopo: ${parceiroFiltroLabel}`, pageWidth - 14, 15.5, {
    align: 'right',
  });
  doc.text(`Gerado em: ${geradoEm}`, pageWidth - 14, 21, {
    align: 'right',
  });

  // Faixa de KPIs resumidos
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(14, 31, pageWidth - 28, 16, 2, 2, 'FD');

  const kpis = [
    { label: 'Total Processado', value: formatBRL(totaisGerais.volumeTotalProcessado) },
    { label: 'Volume Aprovado', value: formatBRL(totaisGerais.volumeAprovado) },
    { label: 'Volume Pendente', value: formatBRL(totaisGerais.volumePendente) },
    {
      label: 'Transacoes (Aprov./Total)',
      value: `${totaisGerais.qtdAprovadas}/${totaisGerais.qtdTransacoes}`,
    },
    { label: 'Parceiros no Relatorio', value: String(resumoPorParceiro.length) },
  ];

  const colWidth = (pageWidth - 28) / kpis.length;
  kpis.forEach((kpi, idx) => {
    const x = 18 + idx * colWidth;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(kpi.label, x, 37);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(15, 23, 42);
    doc.text(kpi.value, x, 43);
  });

  // Seção 1: Resumo consolidado por parceiro
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text('1. Resumo Consolidado por Parceiro', 14, 55);

  autoTable(doc, {
    startY: 58,
    margin: { left: 14, right: 14 },
    head: [
      [
        'Codigo',
        'Parceiro',
        'Status',
        'Trx (Aprov/Tot)',
        'Aprovado',
        'Pendente',
        'Total Processado',
        'Ticket Medio',
        'Share',
        'Pts VTXMais',
      ],
    ],
    body: resumoPorParceiro.map((r) => [
      r.codigoParceiro,
      r.nomeParceiro,
      r.ativo ? 'Ativo' : 'Inativo',
      `${r.qtdAprovadas}/${r.qtdTotal} (${r.taxaAprovacao}%)`,
      formatBRL(r.volumeAprovado),
      formatBRL(r.volumePendente),
      formatBRL(r.volumeTotalProcessado),
      formatBRL(r.ticketMedio),
      `${r.participacaoPct}%`,
      r.pontosGerados.toLocaleString('pt-BR'),
    ]),
    styles: {
      fontSize: 8,
      cellPadding: 2.2,
      textColor: [30, 41, 59],
    },
    headStyles: {
      fillColor: [29, 78, 216],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    columnStyles: {
      3: { halign: 'right' },
      4: { halign: 'right' },
      5: { halign: 'right' },
      6: { halign: 'right', fontStyle: 'bold' },
      7: { halign: 'right' },
      8: { halign: 'right' },
      9: { halign: 'right' },
    },
  });

  const afterResumoY =
    ((doc as jsPDF & { lastAutoTable?: { finalY?: number } }).lastAutoTable
      ?.finalY ?? 95) + 8;

  // Seção 2: Detalhamento de transações por parceiro
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text('2. Extrato Detalhado de Transacoes por Parceiro', 14, afterResumoY);

  autoTable(doc, {
    startY: afterResumoY + 3,
    margin: { left: 14, right: 14 },
    head: [
      [
        'Parceiro',
        'ID',
        'Data/Hora',
        'Cliente VTX',
        'Forma',
        'Finalidade',
        'Bruto',
        'Taxa',
        'Valor Final',
        'Status',
        'Autorizacao',
      ],
    ],
    body:
      transacoesDetalhadas.length === 0
        ? [
            [
              {
                content:
                  'Nenhuma transacao registrada para o parceiro e periodo selecionados.',
                colSpan: 11,
                styles: { halign: 'center', textColor: [100, 116, 139] },
              },
            ],
          ]
        : transacoesDetalhadas.map((t) => [
            `${t.codigo_parceiro} · ${t.nome_parceiro}`,
            t.id,
            formatFirestoreDate(t.data),
            t.codigo_usuario,
            `${t.forma_pagamento.toUpperCase()} (${t.parcelas}x)`,
            t.finalidade === 'compra_pontos'
              ? `Pontos (${t.pontos_comprados})`
              : 'Produto/Servico',
            formatBRL(t.valor),
            formatBRL(t.taxa_aplicada),
            formatBRL(t.valor_final),
            t.status.toUpperCase(),
            t.codigo_autorizacao || '-',
          ]),
    styles: {
      fontSize: 7.5,
      cellPadding: 2,
      textColor: [30, 41, 59],
    },
    headStyles: {
      fillColor: [15, 23, 42],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    columnStyles: {
      6: { halign: 'right' },
      7: { halign: 'right' },
      8: { halign: 'right', fontStyle: 'bold' },
    },
  });

  const totalPages = doc.getNumberOfPages();
  const pageHeight = doc.internal.pageSize.getHeight();
  for (let i = 1; i <= totalPages; i += 1) {
    doc.setPage(i);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `Vortex Pagamentos & VTXMais · Documento gerado em ${geradoEm}`,
      14,
      pageHeight - 7
    );
    doc.text(`Pagina ${i} de ${totalPages}`, pageWidth - 14, pageHeight - 7, {
      align: 'right',
    });
  }

  return {
    doc,
    nomeArquivo: buildNomeArquivoRelatorio(
      'pdf',
      params.codigoPeriodo,
      params.codigoParceiroFiltro
    ),
    totalTransacoes: transacoesDetalhadas.length,
    totalParceiros: resumoPorParceiro.length,
  };
}

export function exportarRelatorioParceirosPdf(
  params: ExportarRelatorioParceirosParams
): { nomeArquivo: string; totalTransacoes: number; totalParceiros: number } {
  const { doc, nomeArquivo, totalTransacoes, totalParceiros } =
    gerarDocumentoPdfRelatorioParceiros(params);
  doc.save(nomeArquivo);
  return { nomeArquivo, totalTransacoes, totalParceiros };
}
