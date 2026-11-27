import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  where,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { gerarEmvBrCodeDinamico } from '../utils/pixEmv';
import { ValidationError } from './clientesService';
import { avaliarNotificacaoAltoValorTransacaoCriadaClient } from './fcmService';

export type FormaPagamento = 'pix' | 'debito' | 'credito';
export type FinalidadeTransacao = 'pagamento_produto' | 'compra_pontos';
export type StatusTransacao = 'pendente' | 'aprovada' | 'cancelada';

export interface PlanoPontos {
  id: string;
  quantidade_pontos: number;
  valor: number;
  bonus: number;
  ativo: boolean;
}

export interface ParceiroRecebedor {
  codigo_parceiro: string;
  razao_social: string;
  cnpj: string;
  contato: string;
  email: string;
  taxa_credito: number;
  taxa_debito: number;
  taxa_pix: number;
  ativo: boolean;
  data_cadastro: Date | null;
  logo_url: string;
  taxa_conversao_pontos: number;
  nome_programa_pontos: string;
}

export interface Transacao {
  id: string;
  codigo_usuario: string;
  codigo_parceiro: string;
  nome_parceiro: string;
  valor: number;
  taxa_aplicada: number;
  valor_final: number;
  forma_pagamento: FormaPagamento;
  parcelas: number;
  finalidade: FinalidadeTransacao;
  pontos_comprados: number;
  status: StatusTransacao;
  data: Date | null;
  comprovante_url: string;
  codigo_autorizacao: string;
}

export interface TaxaPersonalizadaParceiro {
  codigo_parceiro: string;
  razao_social: string;
  taxa_credito: number;
  taxa_debito: number;
  taxa_pix: number;
  taxa_conversao_pontos: number;
  nome_programa_pontos: string;
  usa_taxa_padrao: boolean;
  ativo: boolean;
  atualizado_por: string;
  criado_em: Date | null;
  atualizado_em: Date | null;
}

export const DEFAULT_VORTEX_TAXAS = {
  credito: 3.5,
  debito: 3.5,
  pix: 2.5,
} as const;

export const DEFAULT_TAXA_CONVERSAO_PONTOS = 1;

export function isUsaTaxaPadraoVortex(params: {
  taxa_credito: number;
  taxa_debito: number;
  taxa_pix: number;
  taxa_conversao_pontos?: number;
}): boolean {
  const conv = params.taxa_conversao_pontos ?? DEFAULT_TAXA_CONVERSAO_PONTOS;
  return (
    Math.abs(params.taxa_credito - DEFAULT_VORTEX_TAXAS.credito) < 0.001 &&
    Math.abs(params.taxa_debito - DEFAULT_VORTEX_TAXAS.debito) < 0.001 &&
    Math.abs(params.taxa_pix - DEFAULT_VORTEX_TAXAS.pix) < 0.001 &&
    Math.abs(conv - DEFAULT_TAXA_CONVERSAO_PONTOS) < 0.001
  );
}

export type OrigemTaxaVortex =
  | 'parceiro_indicador'
  | 'parceiro_recebedor'
  | 'padrao_vortex';

export interface ResumoFinanceiro {
  valorBruto: number;
  taxaPercentual: number;
  taxaValor: number;
  valorFinal: number;
  origemTaxa: OrigemTaxaVortex;
  codigoParceiroTaxa: string | null;
  nomeParceiroTaxa: string | null;
}

export function sanitizePartnerLogoUrl(raw?: string): string {
  const value = (raw ?? '').trim();
  if (!value) return '';
  if (value.length > 45000) {
    throw new ValidationError(
      'A imagem/URL do logo excede o tamanho máximo permitido (45 KB). Utilize uma imagem compactada ou link HTTPS.'
    );
  }
  if (/^https:\/\/[^\s<>"']+$/i.test(value)) {
    return value;
  }
  if (/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(value)) {
    return value;
  }
  throw new ValidationError(
    'Informe uma URL HTTPS válida ou envie uma imagem PNG, JPG ou WebP para o logo do parceiro.'
  );
}

export interface DadosCartaoInput {
  numero: string;
  validade: string;
  cvv: string;
  nomeTitular: string;
  parcelas: number;
}

const DEFAULT_PLANOS_PONTOS: PlanoPontos[] = [
  { id: 'plano-100', quantidade_pontos: 100, valor: 10.0, bonus: 0, ativo: true },
  { id: 'plano-500', quantidade_pontos: 500, valor: 45.0, bonus: 50, ativo: true },
  { id: 'plano-1000', quantidade_pontos: 1000, valor: 80.0, bonus: 150, ativo: true },
];

const DEFAULT_PARCEIROS = [
  {
    razao_social: 'Café & Empório Savassi Ltda',
    cnpj: '19.482.310/0001-18',
    contato: '(31) 3224-1900',
    email: 'financeiro@cafesavassi.com.br',
    taxa_credito: DEFAULT_VORTEX_TAXAS.credito,
    taxa_debito: DEFAULT_VORTEX_TAXAS.debito,
    taxa_pix: DEFAULT_VORTEX_TAXAS.pix,
    logo_url: '',
    taxa_conversao_pontos: DEFAULT_TAXA_CONVERSAO_PONTOS,
    nome_programa_pontos: '',
  },
  {
    razao_social: 'Vórtex Consultoria Ltda',
    cnpj: '53.834.080/0001-47',
    contato: '(31) 4003-8290',
    email: 'vtxpag@gmail.com',
    taxa_credito: DEFAULT_VORTEX_TAXAS.credito,
    taxa_debito: DEFAULT_VORTEX_TAXAS.debito,
    taxa_pix: DEFAULT_VORTEX_TAXAS.pix,
    logo_url: '',
    taxa_conversao_pontos: DEFAULT_TAXA_CONVERSAO_PONTOS,
    nome_programa_pontos: '',
  },
];

function parseDate(value: unknown): Date | null {
  if (value instanceof Timestamp) return value.toDate();
  return null;
}

export function mapParceiro(data: Record<string, unknown>): ParceiroRecebedor {
  const taxaConvRaw = Number(data.taxa_conversao_pontos ?? DEFAULT_TAXA_CONVERSAO_PONTOS);
  const taxaConversaoPontos =
    Number.isFinite(taxaConvRaw) && taxaConvRaw >= 0.1
      ? Number(taxaConvRaw.toFixed(2))
      : DEFAULT_TAXA_CONVERSAO_PONTOS;

  let logoSafe = '';
  const logoRaw = String(data.logo_url ?? '').trim();
  if (
    logoRaw &&
    logoRaw.length <= 45000 &&
    (/^https:\/\/[^\s<>"']+$/i.test(logoRaw) ||
      /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(logoRaw))
  ) {
    logoSafe = logoRaw;
  }

  return {
    codigo_parceiro: String(data.codigo_parceiro ?? ''),
    razao_social: String(data.razao_social ?? ''),
    cnpj: String(data.cnpj ?? ''),
    contato: String(data.contato ?? ''),
    email: String(data.email ?? ''),
    taxa_credito: Number(data.taxa_credito ?? DEFAULT_VORTEX_TAXAS.credito),
    taxa_debito: Number(data.taxa_debito ?? DEFAULT_VORTEX_TAXAS.debito),
    taxa_pix: Number(data.taxa_pix ?? DEFAULT_VORTEX_TAXAS.pix),
    ativo: Boolean(data.ativo),
    data_cadastro: parseDate(data.data_cadastro),
    logo_url: logoSafe,
    taxa_conversao_pontos: taxaConversaoPontos,
    nome_programa_pontos: String(data.nome_programa_pontos ?? ''),
  };
}

function mapTransacao(data: Record<string, unknown>): Transacao {
  return {
    id: String(data.id ?? ''),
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
    data: parseDate(data.data),
    comprovante_url: String(data.comprovante_url ?? ''),
    codigo_autorizacao: String(data.codigo_autorizacao ?? ''),
  };
}

export async function ensureDefaultPlanosPontos(): Promise<PlanoPontos[]> {
  const path = 'planos_pontos';
  let snap;
  try {
    snap = await getDocs(
      query(collection(db, path), where('ativo', 'in', [true, false]))
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }

  if (snap.empty) {
    try {
      for (const plano of DEFAULT_PLANOS_PONTOS) {
        await setDoc(doc(db, path, plano.id), plano);
      }
      return DEFAULT_PLANOS_PONTOS;
    } catch {
      return DEFAULT_PLANOS_PONTOS;
    }
  }

  const planos: PlanoPontos[] = snap.docs
    .map((d) => {
      const data = d.data();
      return {
        id: String(data.id ?? d.id),
        quantidade_pontos: Number(data.quantidade_pontos ?? 0),
        valor: Number(data.valor ?? 0),
        bonus: Number(data.bonus ?? 0),
        ativo: Boolean(data.ativo),
      };
    })
    .filter((p) => p.ativo)
    .sort((a, b) => a.quantidade_pontos - b.quantidade_pontos);

  return planos;
}

export async function ensureInitialParceiros(): Promise<ParceiroRecebedor[]> {
  const path = 'parceiros_recebedores';
  let snap;
  try {
    snap = await getDocs(
      query(collection(db, path), where('ativo', 'in', [true, false]))
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }

  if (snap.empty) {
    const counterRef = doc(db, 'contadores', 'parceiros_recebedores');
    try {
      for (const item of DEFAULT_PARCEIROS) {
        await runTransaction(db, async (tx) => {
          const counterSnap = await tx.get(counterRef);
          const current = counterSnap.exists()
            ? Number(counterSnap.data().ultimo_numero ?? 0)
            : 0;
          const next = current + 1;
          const codigo = `PARC-${String(next).padStart(4, '0')}`;

          tx.set(counterRef, {
            ultimo_numero: next,
            atualizado_em: serverTimestamp(),
          });

          tx.set(doc(db, path, codigo), {
            codigo_parceiro: codigo,
            razao_social: item.razao_social,
            cnpj: item.cnpj,
            contato: item.contato,
            email: item.email,
            taxa_credito: item.taxa_credito,
            taxa_debito: item.taxa_debito,
            taxa_pix: item.taxa_pix,
            logo_url: item.logo_url,
            taxa_conversao_pontos: item.taxa_conversao_pontos,
            nome_programa_pontos: item.nome_programa_pontos,
            ativo: true,
            data_cadastro: serverTimestamp(),
          });

          tx.set(doc(db, 'taxas_personalizadas', codigo), {
            codigo_parceiro: codigo,
            razao_social: item.razao_social.slice(0, 120),
            taxa_credito: item.taxa_credito,
            taxa_debito: item.taxa_debito,
            taxa_pix: item.taxa_pix,
            taxa_conversao_pontos: item.taxa_conversao_pontos,
            nome_programa_pontos: item.nome_programa_pontos.slice(0, 80),
            usa_taxa_padrao: isUsaTaxaPadraoVortex(item),
            ativo: true,
            atualizado_por: 'sistema',
            criado_em: serverTimestamp(),
            atualizado_em: serverTimestamp(),
          });
        });
      }
      const seededSnap = await getDocs(
        query(collection(db, path), where('ativo', 'in', [true, false]))
      );
      return seededSnap.docs
        .map((d) => mapParceiro(d.data()))
        .filter((p) => p.ativo);
    } catch {
      return [];
    }
  }

  return snap.docs
    .map((d) => mapParceiro(d.data()))
    .filter((p) => p.ativo)
    .sort((a, b) => a.codigo_parceiro.localeCompare(b.codigo_parceiro));
}

export function normalizeParceiroCode(raw: string): string {
  const cleaned = raw.toUpperCase().replace(/[^A-Z0-9-]/g, '');
  if (/^\d{1,4}$/.test(cleaned)) {
    return `PARC-${cleaned.padStart(4, '0')}`;
  }
  if (/^PARC\d{4}$/.test(cleaned)) {
    return `PARC-${cleaned.slice(4)}`;
  }
  return cleaned;
}

export async function buscarParceiroPorCodigo(
  codigoRaw: string
): Promise<ParceiroRecebedor> {
  const codigo = normalizeParceiroCode(codigoRaw.trim());
  if (!/^PARC-[0-9]{4}$/.test(codigo)) {
    throw new ValidationError(
      'Informe o código da empresa parceira no formato PARC-0001 (ou digite os 4 dígitos).'
    );
  }

  const path = `parceiros_recebedores/${codigo}`;
  let snap;
  try {
    snap = await getDoc(doc(db, 'parceiros_recebedores', codigo));
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }

  if (!snap.exists()) {
    throw new ValidationError(`Parceiro ${codigo} não encontrado no cadastro.`);
  }

  const parceiro = mapParceiro(snap.data());
  if (!parceiro.ativo) {
    throw new ValidationError(
      `A empresa parceira ${parceiro.razao_social} (${codigo}) está inativa no momento.`
    );
  }
  return parceiro;
}

export function obterTaxaVortexParaForma(
  formaPagamento: FormaPagamento,
  parceiro: ParceiroRecebedor | null
): number {
  if (parceiro) {
    if (formaPagamento === 'pix' && Number.isFinite(parceiro.taxa_pix)) {
      return parceiro.taxa_pix;
    }
    if (formaPagamento === 'debito' && Number.isFinite(parceiro.taxa_debito)) {
      return parceiro.taxa_debito;
    }
    if (formaPagamento === 'credito' && Number.isFinite(parceiro.taxa_credito)) {
      return parceiro.taxa_credito;
    }
  }
  return DEFAULT_VORTEX_TAXAS[formaPagamento];
}

export function calcularResumoFinanceiro(
  valorBruto: number,
  formaPagamento: FormaPagamento,
  parceiroRecebedor: ParceiroRecebedor | null,
  parceiroIndicador: ParceiroRecebedor | null = null
): ResumoFinanceiro {
  const valor = Math.max(0, Number(valorBruto.toFixed(2)));
  const parceiroTaxa = parceiroIndicador ?? parceiroRecebedor;
  const origemTaxa: OrigemTaxaVortex = parceiroIndicador
    ? 'parceiro_indicador'
    : parceiroRecebedor
      ? 'parceiro_recebedor'
      : 'padrao_vortex';

  const taxaPercentual = obterTaxaVortexParaForma(formaPagamento, parceiroTaxa);
  const taxaValor = Number(((valor * taxaPercentual) / 100).toFixed(2));
  const valorFinal = Number((valor + taxaValor).toFixed(2));

  return {
    valorBruto: valor,
    taxaPercentual,
    taxaValor,
    valorFinal,
    origemTaxa,
    codigoParceiroTaxa: parceiroTaxa?.codigo_parceiro ?? null,
    nomeParceiroTaxa: parceiroTaxa?.razao_social ?? null,
  };
}

export function calcularPontosOperacao(params: {
  valorBruto: number;
  finalidade: FinalidadeTransacao;
  pontosBasePacote?: number;
  parceiroConversao: ParceiroRecebedor | null;
}): {
  pontosTotais: number;
  taxaConversao: number;
  usaConversaoPersonalizada: boolean;
} {
  const rawTaxa =
    params.parceiroConversao?.taxa_conversao_pontos ?? DEFAULT_TAXA_CONVERSAO_PONTOS;
  const taxaConversao =
    Number.isFinite(rawTaxa) && rawTaxa >= 0.1
      ? Number(rawTaxa.toFixed(2))
      : DEFAULT_TAXA_CONVERSAO_PONTOS;
  const usaConversaoPersonalizada =
    Boolean(params.parceiroConversao) &&
    taxaConversao !== DEFAULT_TAXA_CONVERSAO_PONTOS;

  if (params.finalidade === 'compra_pontos') {
    const base = Math.max(0, Math.round(params.pontosBasePacote ?? 0));
    const pontosTotais = Math.max(0, Math.round(base * taxaConversao));
    return {
      pontosTotais,
      taxaConversao,
      usaConversaoPersonalizada,
    };
  }

  const valor = Math.max(0, params.valorBruto);
  const pontosTotais = Math.max(0, Math.round(valor * taxaConversao));
  return {
    pontosTotais,
    taxaConversao,
    usaConversaoPersonalizada,
  };
}

function isValidLuhn(digits: string): boolean {
  let sum = 0;
  let shouldDouble = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let digit = Number(digits[i]);
    if (!Number.isFinite(digit)) return false;
    if (shouldDouble) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    shouldDouble = !shouldDouble;
  }
  return sum % 10 === 0;
}

export function validarDadosCartao(
  dados: DadosCartaoInput,
  forma: 'debito' | 'credito'
): void {
  const digits = dados.numero.replace(/\D/g, '');
  if (digits.length < 13 || digits.length > 19) {
    throw new ValidationError('Número do cartão inválido (informe entre 13 e 19 dígitos).');
  }
  if (!isValidLuhn(digits)) {
    throw new ValidationError('Número do cartão inválido (dígito verificador incorreto).');
  }
  const expMatch = dados.validade.trim().match(/^(0[1-9]|1[0-2])\/(\d{2})$/);
  if (!expMatch) {
    throw new ValidationError('Informe a validade no formato MM/AA (ex.: 08/29).');
  }
  const expMonth = Number(expMatch[1]);
  const expYear = 2000 + Number(expMatch[2]);
  const now = new Date();
  const curYear = now.getFullYear();
  const curMonth = now.getMonth() + 1;
  if (expYear < curYear || (expYear === curYear && expMonth < curMonth)) {
    throw new ValidationError('Cartão vencido. Verifique o mês e ano de validade.');
  }
  const cvvDigits = dados.cvv.replace(/\D/g, '');
  if (cvvDigits.length < 3 || cvvDigits.length > 4) {
    throw new ValidationError('CVV inválido (informe 3 ou 4 dígitos).');
  }
  if (dados.nomeTitular.trim().length < 3) {
    throw new ValidationError('Informe o nome impresso no cartão.');
  }
  if (forma === 'credito' && (dados.parcelas < 1 || dados.parcelas > 12)) {
    throw new ValidationError('Escolha o parcelamento entre 1x e 12x.');
  }
}

export interface PixCobrancaDinamica {
  txid: string;
  transacaoId: string;
  codigoUsuario: string;
  valorFinal: number;
  chavePix: string;
  brcode: string;
  qrCodeDataUrl: string;
  pspLocation: string;
  provedor: 'psp_externo' | 'vortex_psp_integrado';
  statusPsp: 'ATIVA' | 'CONCLUIDA' | 'REMOVIDA_PELO_USUARIO_RECEBEDOR' | 'EXPIRADA';
  e2eId: string;
  expiracaoSegundos: number;
  expiraEm: string;
}

export interface PixStatusPspResponse {
  ok: boolean;
  txid: string;
  transacaoId: string;
  statusPsp: PixCobrancaDinamica['statusPsp'];
  transacaoStatus: StatusTransacao;
  e2eId: string;
  expiraEm: string;
}

export function gerarPayloadPixCopiaECola(
  transacaoId: string,
  valorFinal: number,
  nomeRecebedor: string
): string {
  return gerarEmvBrCodeDinamico({
    txid: transacaoId,
    valorFinal,
    nomeRecebedor,
    cidadeRecebedor: 'BELO HORIZONTE',
    chavePix: '53834080000147',
  });
}

function reportarErroApiCliente(params: {
  provedor: 'cielo' | 'pix';
  operacao: string;
  metodoHttp: 'GET' | 'POST' | 'PUT';
  endpoint: string;
  httpStatus: number;
  codigoErro: string;
  mensagem: string;
  transacaoId?: string;
  txid?: string;
  duracaoMs: number;
  responsePayload?: unknown;
}): void {
  if (typeof fetch === 'undefined') return;
  void fetch('/api/erros-api/report-client', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    keepalive: true,
    body: JSON.stringify(params),
  }).catch(() => undefined);
}

export async function gerarCobrancaPixDinamica(params: {
  transacaoId: string;
  codigoUsuario: string;
  expiracaoSegundos?: number;
}): Promise<PixCobrancaDinamica> {
  const startedAt = Date.now();
  const endpoint = '/api/pix/cobrancas';
  let resp: Response;
  try {
    resp = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        transacaoId: params.transacaoId,
        codigoUsuario: params.codigoUsuario,
        expiracaoSegundos: params.expiracaoSegundos ?? 900,
      }),
    });
  } catch (networkErr) {
    reportarErroApiCliente({
      provedor: 'pix',
      operacao: 'client_gerar_cobranca_pix',
      metodoHttp: 'POST',
      endpoint,
      httpStatus: 0,
      codigoErro: 'NETWORK_FETCH_FAILED',
      mensagem:
        networkErr instanceof Error
          ? networkErr.message
          : 'Falha de rede ao chamar /api/pix/cobrancas.',
      transacaoId: params.transacaoId,
      duracaoMs: Date.now() - startedAt,
    });
    throw new ValidationError(
      'Falha de comunicação de rede ao gerar QR Code dinâmico Pix.'
    );
  }

  let payload: {
    ok?: boolean;
    error?: string;
    cobranca?: PixCobrancaDinamica;
  } = {};
  try {
    payload = (await resp.json()) as typeof payload;
  } catch {
    reportarErroApiCliente({
      provedor: 'pix',
      operacao: 'client_gerar_cobranca_pix',
      metodoHttp: 'POST',
      endpoint,
      httpStatus: resp.status,
      codigoErro: 'INVALID_JSON_RESPONSE',
      mensagem: `Resposta não-JSON (${resp.status}) ao gerar cobrança Pix.`,
      transacaoId: params.transacaoId,
      duracaoMs: Date.now() - startedAt,
    });
    throw new ValidationError('Resposta inválida do servidor PSP Pix.');
  }

  if (!resp.ok || !payload.ok || !payload.cobranca) {
    if (resp.status >= 502) {
      reportarErroApiCliente({
        provedor: 'pix',
        operacao: 'client_gerar_cobranca_pix',
        metodoHttp: 'POST',
        endpoint,
        httpStatus: resp.status,
        codigoErro: `HTTP_${resp.status}_GATEWAY`,
        mensagem: payload.error ?? 'Erro de gateway ao gerar cobrança Pix.',
        transacaoId: params.transacaoId,
        duracaoMs: Date.now() - startedAt,
        responsePayload: payload,
      });
    }
    throw new ValidationError(
      payload.error ?? 'Não foi possível gerar o QR Code dinâmico no PSP Pix.'
    );
  }

  return payload.cobranca;
}

export async function consultarStatusPixPsp(
  txid: string,
  codigoUsuario: string
): Promise<PixStatusPspResponse> {
  const startedAt = Date.now();
  const endpoint = `/api/pix/cobrancas/${encodeURIComponent(txid)}/status`;
  let resp: Response;
  try {
    resp = await fetch(
      `${endpoint}?codigoUsuario=${encodeURIComponent(codigoUsuario)}`
    );
  } catch (networkErr) {
    reportarErroApiCliente({
      provedor: 'pix',
      operacao: 'client_consultar_status_pix',
      metodoHttp: 'GET',
      endpoint,
      httpStatus: 0,
      codigoErro: 'NETWORK_FETCH_FAILED',
      mensagem:
        networkErr instanceof Error
          ? networkErr.message
          : 'Falha de rede ao consultar status Pix.',
      txid,
      duracaoMs: Date.now() - startedAt,
    });
    throw new ValidationError(
      'Falha de conexão ao consultar status da cobrança Pix no PSP.'
    );
  }

  let payload: Partial<PixStatusPspResponse> & { error?: string } = {};
  try {
    payload = (await resp.json()) as typeof payload;
  } catch {
    reportarErroApiCliente({
      provedor: 'pix',
      operacao: 'client_consultar_status_pix',
      metodoHttp: 'GET',
      endpoint,
      httpStatus: resp.status,
      codigoErro: 'INVALID_JSON_RESPONSE',
      mensagem: `Resposta não-JSON (${resp.status}) ao consultar status Pix.`,
      txid,
      duracaoMs: Date.now() - startedAt,
    });
    throw new ValidationError('Resposta inválida ao consultar status do Pix.');
  }

  if (!resp.ok || !payload.ok || !payload.statusPsp) {
    if (resp.status >= 502) {
      reportarErroApiCliente({
        provedor: 'pix',
        operacao: 'client_consultar_status_pix',
        metodoHttp: 'GET',
        endpoint,
        httpStatus: resp.status,
        codigoErro: `HTTP_${resp.status}_GATEWAY`,
        mensagem: payload.error ?? 'Erro de gateway ao consultar status Pix.',
        txid,
        duracaoMs: Date.now() - startedAt,
        responsePayload: payload,
      });
    }
    throw new ValidationError(
      payload.error ?? 'Falha ao consultar o status da cobrança Pix no PSP.'
    );
  }

  return payload as PixStatusPspResponse;
}

export async function confirmarPagamentoPixNoApp(
  txid: string,
  transacaoId: string,
  codigoUsuario: string
): Promise<{
  pendenteNoPsp?: boolean;
  mensagem?: string;
  transacao?: Transacao;
}> {
  const startedAt = Date.now();
  const endpoint = `/api/pix/cobrancas/${encodeURIComponent(txid)}/confirmar`;
  let resp: Response;
  try {
    resp = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ codigoUsuario }),
    });
  } catch (networkErr) {
    reportarErroApiCliente({
      provedor: 'pix',
      operacao: 'client_confirmar_pagamento_pix',
      metodoHttp: 'POST',
      endpoint,
      httpStatus: 0,
      codigoErro: 'NETWORK_FETCH_FAILED',
      mensagem:
        networkErr instanceof Error
          ? networkErr.message
          : 'Falha de rede ao confirmar pagamento Pix.',
      transacaoId,
      txid,
      duracaoMs: Date.now() - startedAt,
    });
    throw new ValidationError(
      'Falha de conexão ao confirmar pagamento Pix junto ao PSP.'
    );
  }

  let payload: {
    ok?: boolean;
    pendenteNoPsp?: boolean;
    error?: string;
    e2eId?: string;
  } = {};
  try {
    payload = (await resp.json()) as typeof payload;
  } catch {
    reportarErroApiCliente({
      provedor: 'pix',
      operacao: 'client_confirmar_pagamento_pix',
      metodoHttp: 'POST',
      endpoint,
      httpStatus: resp.status,
      codigoErro: 'INVALID_JSON_RESPONSE',
      mensagem: `Resposta não-JSON (${resp.status}) ao confirmar pagamento Pix.`,
      transacaoId,
      txid,
      duracaoMs: Date.now() - startedAt,
    });
    throw new ValidationError('Resposta inválida do PSP ao confirmar pagamento Pix.');
  }

  if (resp.status === 202 && payload.pendenteNoPsp) {
    return {
      pendenteNoPsp: true,
      mensagem:
        payload.error ??
        'Aguardando liquidação automática pelo banco pagador junto ao PSP.',
    };
  }

  if (!resp.ok || !payload.ok) {
    if (resp.status >= 502) {
      reportarErroApiCliente({
        provedor: 'pix',
        operacao: 'client_confirmar_pagamento_pix',
        metodoHttp: 'POST',
        endpoint,
        httpStatus: resp.status,
        codigoErro: `HTTP_${resp.status}_GATEWAY`,
        mensagem: payload.error ?? 'Erro de gateway ao confirmar pagamento Pix.',
        transacaoId,
        txid,
        duracaoMs: Date.now() - startedAt,
        responsePayload: payload,
      });
    }
    throw new ValidationError(
      payload.error ?? 'Não foi possível confirmar o pagamento Pix no PSP.'
    );
  }

  const snap = await getDoc(doc(db, 'transacoes', transacaoId));
  if (!snap.exists()) {
    throw new ValidationError(`Transação ${transacaoId} não encontrada após liquidação.`);
  }

  return {
    transacao: mapTransacao(snap.data()),
  };
}

export interface CriarTransacaoParams {
  codigoUsuario: string;
  codigoParceiro: string;
  nomeParceiro: string;
  resumo: ResumoFinanceiro;
  formaPagamento: FormaPagamento;
  parcelas: number;
  finalidade: FinalidadeTransacao;
  pontosComprados: number;
  dadosCartao?: DadosCartaoInput;
}

async function processarPagamentoCartaoCielo(params: {
  transacaoId: string;
  codigoUsuario: string;
  dadosCartao: DadosCartaoInput;
}): Promise<{
  status: StatusTransacao;
  codigoAutorizacao: string;
  authenticationUrl?: string;
}> {
  const startedAt = Date.now();
  const endpoint = '/api/cielo/payments';
  let resp: Response;
  try {
    resp = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        transacaoId: params.transacaoId,
        codigoUsuario: params.codigoUsuario,
        cartao: params.dadosCartao,
      }),
    });
  } catch (networkErr) {
    reportarErroApiCliente({
      provedor: 'cielo',
      operacao: 'client_processar_cartao_cielo',
      metodoHttp: 'POST',
      endpoint,
      httpStatus: 0,
      codigoErro: 'NETWORK_FETCH_FAILED',
      mensagem:
        networkErr instanceof Error
          ? networkErr.message
          : 'Falha de rede ao chamar /api/cielo/payments.',
      transacaoId: params.transacaoId,
      duracaoMs: Date.now() - startedAt,
    });
    throw new ValidationError(
      'Falha de comunicação de rede ao processar cartão na adquirente Cielo.'
    );
  }

  let payload: {
    ok?: boolean;
    pending?: boolean;
    status?: StatusTransacao;
    codigoAutorizacao?: string;
    authenticationUrl?: string;
    error?: string;
  } = {};
  try {
    payload = (await resp.json()) as typeof payload;
  } catch {
    reportarErroApiCliente({
      provedor: 'cielo',
      operacao: 'client_processar_cartao_cielo',
      metodoHttp: 'POST',
      endpoint,
      httpStatus: resp.status,
      codigoErro: 'INVALID_JSON_RESPONSE',
      mensagem: `Resposta não-JSON (${resp.status}) ao processar cartão na Cielo.`,
      transacaoId: params.transacaoId,
      duracaoMs: Date.now() - startedAt,
    });
    throw new ValidationError('Resposta inválida do servidor de pagamentos Cielo.');
  }

  if (!resp.ok || !payload.ok) {
    if (resp.status >= 502) {
      reportarErroApiCliente({
        provedor: 'cielo',
        operacao: 'client_processar_cartao_cielo',
        metodoHttp: 'POST',
        endpoint,
        httpStatus: resp.status,
        codigoErro: `HTTP_${resp.status}_CIELO`,
        mensagem: payload.error ?? 'Erro de gateway ao processar cartão na Cielo.',
        transacaoId: params.transacaoId,
        duracaoMs: Date.now() - startedAt,
        responsePayload: { error: payload.error, status: payload.status },
      });
    }
    throw new ValidationError(
      payload.error ?? 'Não foi possível aprovar o pagamento com este cartão.'
    );
  }

  return {
    status: payload.status ?? 'pendente',
    codigoAutorizacao: payload.codigoAutorizacao ?? '',
    authenticationUrl: payload.authenticationUrl,
  };
}

export interface EnviarComprovanteEmailResult {
  statusEmail: 'enviado' | 'registrado_sem_smtp';
  emailDestino: string;
  message: string;
}

export async function enviarComprovantePorEmail(params: {
  transacaoId: string;
  codigoUsuario: string;
  emailDestino: string;
}): Promise<EnviarComprovanteEmailResult> {
  const email = params.emailDestino.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new ValidationError('Informe um e-mail válido para envio do comprovante.');
  }

  let resp: Response;
  try {
    resp = await fetch('/api/emails/comprovante', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        transacaoId: params.transacaoId,
        codigoUsuario: params.codigoUsuario,
        emailDestino: email,
      }),
    });
  } catch {
    throw new ValidationError(
      'Falha de conexão com o servidor ao solicitar envio do comprovante.'
    );
  }

  const payload = (await resp.json().catch(() => ({}))) as {
    ok?: boolean;
    statusEmail?: 'enviado' | 'registrado_sem_smtp' | 'erro';
    emailDestino?: string;
    message?: string;
    error?: string;
  };

  if (!resp.ok || !payload.ok) {
    throw new ValidationError(
      payload.error ?? 'Não foi possível enviar o comprovante por e-mail.'
    );
  }

  return {
    statusEmail:
      payload.statusEmail === 'registrado_sem_smtp'
        ? 'registrado_sem_smtp'
        : 'enviado',
    emailDestino: payload.emailDestino ?? email,
    message:
      payload.message ??
      `Comprovante encaminhado para ${payload.emailDestino ?? email}.`,
  };
}

export async function criarTransacaoPagamento(
  params: CriarTransacaoParams
): Promise<Transacao> {
  if (params.resumo.valorBruto <= 0) {
    throw new ValidationError('O valor do pagamento deve ser maior que zero.');
  }

  const isCardPayment =
    params.formaPagamento === 'debito' || params.formaPagamento === 'credito';

  if (params.formaPagamento === 'debito' || params.formaPagamento === 'credito') {
    if (!params.dadosCartao) {
      throw new ValidationError('Preencha os dados do cartão para continuar.');
    }
    validarDadosCartao(params.dadosCartao, params.formaPagamento);
  }

  const counterRef = doc(db, 'contadores', 'transacoes');
  let createdId = '';

  try {
    createdId = await runTransaction(db, async (tx) => {
      const counterSnap = await tx.get(counterRef);
      const current = counterSnap.exists()
        ? Number(counterSnap.data().ultimo_numero ?? 0)
        : 0;
      const next = current + 1;
      const trxId = `TRX-${String(next).padStart(6, '0')}`;

      tx.set(counterRef, {
        ultimo_numero: next,
        atualizado_em: serverTimestamp(),
      });

      tx.set(doc(db, 'transacoes', trxId), {
        id: trxId,
        codigo_usuario: params.codigoUsuario,
        codigo_parceiro: params.codigoParceiro,
        nome_parceiro: params.nomeParceiro.slice(0, 120),
        valor: params.resumo.valorBruto,
        taxa_aplicada: params.resumo.taxaValor,
        valor_final: params.resumo.valorFinal,
        forma_pagamento: params.formaPagamento,
        parcelas: params.formaPagamento === 'credito' ? params.parcelas : 1,
        finalidade: params.finalidade,
        pontos_comprados: params.pontosComprados,
        status: 'pendente',
        data: serverTimestamp(),
        comprovante_url: '',
        codigo_autorizacao: '',
      });

      return trxId;
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'transacoes');
  }

  if (isCardPayment && params.dadosCartao) {
    await processarPagamentoCartaoCielo({
      transacaoId: createdId,
      codigoUsuario: params.codigoUsuario,
      dadosCartao: params.dadosCartao,
    });
  }

  let createdTrx: Transacao | null = null;
  try {
    const snap = await getDoc(doc(db, 'transacoes', createdId));
    if (snap.exists()) {
      createdTrx = mapTransacao(snap.data());
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `transacoes/${createdId}`);
  }

  if (!createdTrx) {
    createdTrx = {
      id: createdId,
      codigo_usuario: params.codigoUsuario,
      codigo_parceiro: params.codigoParceiro,
      nome_parceiro: params.nomeParceiro,
      valor: params.resumo.valorBruto,
      taxa_aplicada: params.resumo.taxaValor,
      valor_final: params.resumo.valorFinal,
      forma_pagamento: params.formaPagamento,
      parcelas: params.formaPagamento === 'credito' ? params.parcelas : 1,
      finalidade: params.finalidade,
      pontos_comprados: params.pontosComprados,
      status: 'pendente',
      data: new Date(),
      comprovante_url: '',
      codigo_autorizacao: '',
    };
  }

  if (createdTrx.status === 'pendente') {
    void avaliarNotificacaoAltoValorTransacaoCriadaClient(createdTrx.id);
  }

  return createdTrx;
}

export async function confirmarPagamentoPix(transacaoId: string): Promise<Transacao> {
  const path = `transacoes/${transacaoId}`;
  const docRef = doc(db, 'transacoes', transacaoId);
  try {
    const trxSnap = await getDoc(docRef);
    if (!trxSnap.exists()) {
      throw new ValidationError(`Transação ${transacaoId} não encontrada.`);
    }
    const trxData = mapTransacao(trxSnap.data());
    const cobranca = await gerarCobrancaPixDinamica({
      transacaoId: trxData.id,
      codigoUsuario: trxData.codigo_usuario,
    });
    const res = await confirmarPagamentoPixNoApp(
      cobranca.txid,
      trxData.id,
      trxData.codigo_usuario
    );
    if (res.transacao) {
      return res.transacao;
    }
    throw new ValidationError(
      res.mensagem ?? 'Pagamento Pix ainda aguardando confirmação do PSP.'
    );
  } catch (error) {
    if (error instanceof ValidationError) throw error;
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function listarTransacoesDoCliente(
  codigoUsuario: string
): Promise<Transacao[]> {
  const path = 'transacoes';
  try {
    const q = query(
      collection(db, path),
      where('codigo_usuario', '==', codigoUsuario)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => mapTransacao(d.data()))
      .sort((a, b) => (b.data?.getTime() ?? 0) - (a.data?.getTime() ?? 0));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}
