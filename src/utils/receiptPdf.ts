import { INSTITUTIONAL_INFO } from '../data/landingData';
import type { ClientePagador } from '../services/clientesService';
import type { Transacao } from '../services/pagamentosService';
import { formatFirestoreDate } from './formatters';

function sanitizePdfText(text: string): string {
  // Remove acentos para compatibilidade WinAnsi em fonte Type1 Helvetica padrão do PDF
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[()\\]/g, (m) => `\\${m}`);
}

function formatBRLPlain(value: number): string {
  return value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

export function downloadReceiptPdf(transacao: Transacao, cliente: ClientePagador): void {
  const formaLabel =
    transacao.forma_pagamento === 'pix'
      ? 'Pix'
      : transacao.forma_pagamento === 'debito'
        ? 'Cartao de Debito'
        : `Cartao de Credito (${transacao.parcelas}x)`;

  const finalidadeLabel =
    transacao.finalidade === 'compra_pontos'
      ? `Compra de Pontos VTXMais (${transacao.pontos_comprados} pts)`
      : 'Pagamento de Produto / Servico';

  const lines = [
    'VORTEX PAGAMENTOS & VTXMAIS - COMPROVANTE DE TRANSACAO',
    `${INSTITUTIONAL_INFO.razaoSocial} | CNPJ ${INSTITUTIONAL_INFO.cnpj}`,
    `${INSTITUTIONAL_INFO.enderecoLinha1} - ${INSTITUTIONAL_INFO.enderecoLinha2}`,
    `${INSTITUTIONAL_INFO.enderecoLinha3}`,
    '--------------------------------------------------------------------',
    `Transacao: ${transacao.id}`,
    `Status: ${transacao.status.toUpperCase()}`,
    `Data/Hora: ${formatFirestoreDate(transacao.data)}`,
    `Autorizacao: ${transacao.codigo_autorizacao || 'Confirmada'}`,
    '--------------------------------------------------------------------',
    `Cliente: ${cliente.nome}`,
    `Codigo VTX: ${cliente.codigo_usuario}`,
    `CPF/CNPJ: ${cliente.cpf_cnpj}`,
    '--------------------------------------------------------------------',
    `Finalidade: ${finalidadeLabel}`,
    `Recebedor: ${transacao.nome_parceiro} (${transacao.codigo_parceiro})`,
    `Forma de Pagamento: ${formaLabel}`,
    `Valor Bruto: ${formatBRLPlain(transacao.valor)}`,
    `Taxa Aplicada: ${formatBRLPlain(transacao.taxa_aplicada)}`,
    `Valor Final Pago: ${formatBRLPlain(transacao.valor_final)}`,
    '--------------------------------------------------------------------',
    'Documento gerado digitalmente no Portal Vortex Pagamentos & VTXMais.',
  ];

  const streamOps = [
    'BT',
    '/F1 11 Tf',
    '50 770 Td',
    '18 TL',
    ...lines.map((line, idx) =>
      idx === 0
        ? `(${sanitizePdfText(line)}) Tj`
        : `T* (${sanitizePdfText(line)}) Tj`
    ),
    'ET',
  ].join('\n');

  const objects: string[] = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
    `4 0 obj\n<< /Length ${streamOps.length} >>\nstream\n${streamOps}\nendstream\nendobj\n`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
  ];

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(pdf.length);
    pdf += obj;
  }
  const xrefStart = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF`;

  const blob = new Blob([pdf], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `comprovante-${transacao.id}.pdf`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
