function sanitizeEmvAscii(value: string, maxLen: number): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9 .\-/]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase()
    .slice(0, maxLen);
}

export function formatEmvTlv(id: string, value: string): string {
  const len = String(value.length).padStart(2, '0');
  return `${id}${len}${value}`;
}

/**
 * Calcula CRC-16/CCITT-FALSE (polinômio 0x1021, valor inicial 0xFFFF)
 * exigido pelo padrão EMVCo / Manual BR Code do Banco Central do Brasil.
 */
export function crc16Ccitt(payloadWithoutCrc: string): string {
  let crc = 0xffff;
  for (let i = 0; i < payloadWithoutCrc.length; i += 1) {
    crc ^= payloadWithoutCrc.charCodeAt(i) << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

export interface GerarEmvBrCodeParams {
  txid: string;
  valorFinal: number;
  nomeRecebedor: string;
  cidadeRecebedor?: string;
  pspLocation?: string;
  chavePix?: string;
}

/**
 * Gera string EMV Pix Copia e Cola (BR Code) com Point of Initiation "12" (QR Dinâmico)
 * e CRC16-CCITT válido.
 */
export function gerarEmvBrCodeDinamico(params: GerarEmvBrCodeParams): string {
  const txidClean = params.txid.replace(/[^a-zA-Z0-9]/g, '').slice(0, 35) || 'VTXPIX000001';
  const nomeRecebedor = sanitizeEmvAscii(params.nomeRecebedor || 'VORTEX PAGAMENTOS', 25) || 'VORTEX PAGAMENTOS';
  const cidadeRecebedor = sanitizeEmvAscii(params.cidadeRecebedor || 'BELO HORIZONTE', 15) || 'BELO HORIZONTE';
  const valorStr = Math.max(0.01, params.valorFinal).toFixed(2);

  const gui = formatEmvTlv('00', 'br.gov.bcb.pix');
  const locationClean = (params.pspLocation ?? '')
    .replace(/^https?:\/\//i, '')
    .trim()
    .slice(0, 77);
  const chaveClean = (params.chavePix ?? '').trim().slice(0, 77);

  // Padrão Bacen para QR Dinâmico (010212): subtag 25 (URL Location do PSP)
  const maiContent = locationClean
    ? `${gui}${formatEmvTlv('25', locationClean)}`
    : `${gui}${formatEmvTlv('01', chaveClean || '53834080000147')}`;

  const additionalData = formatEmvTlv('05', txidClean);

  const semCrc =
    formatEmvTlv('00', '01') +
    formatEmvTlv('01', '12') +
    formatEmvTlv('26', maiContent) +
    formatEmvTlv('52', '0000') +
    formatEmvTlv('53', '986') +
    formatEmvTlv('54', valorStr) +
    formatEmvTlv('58', 'BR') +
    formatEmvTlv('59', nomeRecebedor) +
    formatEmvTlv('60', cidadeRecebedor) +
    formatEmvTlv('62', additionalData) +
    '6304';

  const crc = crc16Ccitt(semCrc);
  return `${semCrc}${crc}`;
}
