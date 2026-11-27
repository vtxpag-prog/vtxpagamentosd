import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { atualizarConfiguracoesParceiro } from './adminService';
import { type AuditActor, registrarAuditLog } from './auditService';
import { ValidationError } from './clientesService';
import {
  emitirPushAlertaCriticoParceiroClient,
  type PushStatusFcm,
} from './fcmService';
import {
  DEFAULT_VORTEX_TAXAS,
  type ParceiroRecebedor,
  type Transacao,
} from './pagamentosService';

export type JanelaAlertaDias = 1 | 7 | 30 | 90 | 365;
export type CanalAlertaAdmin = 'email' | 'push' | 'ambos';
export type TipoGatilhoAlerta = 'saldo_critico' | 'volume_transacoes' | 'ambos';
export type SeveridadeAlerta = 'alerta' | 'critico';
export type StatusAlertaCritico = 'ativo' | 'tratado' | 'resolvido';
export type StatusEnvioEmail =
  | 'nao_aplicavel'
  | 'enviado'
  | 'registrado_sem_smtp'
  | 'erro';
export type StatusEnvioPush =
  | 'nao_aplicavel'
  | 'enviado_fcm'
  | 'fila_app'
  | 'sem_token'
  | 'erro';

export interface RegraAlertaParceiro {
  codigo_parceiro: string;
  razao_social: string;
  ativo: boolean;
  limite_saldo_critico: number;
  limite_volume_transacoes_critico: number;
  limite_qtd_transacoes_critico: number;
  janela_dias: JanelaAlertaDias;
  canais: CanalAlertaAdmin;
  emails_destino: string;
  criado_em: Date | null;
  atualizado_em: Date | null;
  personalizada?: boolean;
}

export interface AlertaCriticoParceiro {
  id: string;
  chave_deduplicacao: string;
  codigo_parceiro: string;
  razao_social: string;
  tipo_gatilho: TipoGatilhoAlerta;
  severidade: SeveridadeAlerta;
  valor_saldo_atual: number;
  limite_saldo_configurado: number;
  valor_volume_atual: number;
  limite_volume_configurado: number;
  qtd_transacoes_atual: number;
  limite_qtd_configurado: number;
  janela_dias: number;
  percentual_atingido: number;
  taxa_conversao_no_momento: number;
  taxa_conversao_ajustada: number;
  canal_notificacao: CanalAlertaAdmin;
  emails_destino: string;
  status_email: StatusEnvioEmail;
  status_push: StatusEnvioPush;
  status: StatusAlertaCritico;
  acao_preventiva: string;
  tratado_por: string;
  criado_em: Date | null;
  atualizado_em: Date | null;
}

export interface MetricasParceiroAlerta {
  codigo_parceiro: string;
  saldoAcumulado: number;
  volumeJanela: number;
  qtdJanela: number;
  pontosEmitidos: number;
}

export interface SalvarRegraAlertaInput {
  codigo_parceiro: string;
  razao_social: string;
  ativo: boolean;
  limite_saldo_critico: number;
  limite_volume_transacoes_critico: number;
  limite_qtd_transacoes_critico: number;
  janela_dias: JanelaAlertaDias;
  canais: CanalAlertaAdmin;
  emails_destino: string;
}

export const DEFAULT_LIMITES_ALERTA_PARCEIRO = {
  ativo: true,
  limite_saldo_critico: 5000,
  limite_volume_transacoes_critico: 10000,
  limite_qtd_transacoes_critico: 20,
  janela_dias: 30 as JanelaAlertaDias,
  canais: 'ambos' as CanalAlertaAdmin,
};

export const JANELA_ALERTA_OPTIONS: { value: JanelaAlertaDias; label: string }[] = [
  { value: 1, label: 'Últimas 24h' },
  { value: 7, label: 'Últimos 7 dias' },
  { value: 30, label: 'Últimos 30 dias' },
  { value: 90, label: 'Últimos 90 dias' },
  { value: 365, label: 'Últimos 12 meses' },
];

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const COOLDOWN_TRATADO_MS = 24 * 60 * 60 * 1000;

function parseDate(value: unknown): Date | null {
  if (value instanceof Timestamp) return value.toDate();
  return null;
}

function formatBRL(value: number): string {
  return value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

export function normalizeEmailsList(raw: string): string {
  const tokens = raw
    .split(/[;,]+/)
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);

  const unique: string[] = [];
  for (const email of tokens) {
    if (!EMAIL_REGEX.test(email)) {
      throw new ValidationError(`E-mail de destino inválido: "${email}".`);
    }
    if (!unique.includes(email)) {
      unique.push(email);
    }
  }
  return unique.slice(0, 5).join(', ').slice(0, 300);
}

export function montarRegraEfetivaParceiro(
  parceiro: ParceiroRecebedor,
  regrasMap: Map<string, RegraAlertaParceiro>,
  emailPadraoAdmin: string
): RegraAlertaParceiro {
  const salva = regrasMap.get(parceiro.codigo_parceiro);
  if (salva) {
    return {
      ...salva,
      razao_social: parceiro.razao_social,
      personalizada: true,
    };
  }

  return {
    codigo_parceiro: parceiro.codigo_parceiro,
    razao_social: parceiro.razao_social,
    ativo: DEFAULT_LIMITES_ALERTA_PARCEIRO.ativo,
    limite_saldo_critico: DEFAULT_LIMITES_ALERTA_PARCEIRO.limite_saldo_critico,
    limite_volume_transacoes_critico:
      DEFAULT_LIMITES_ALERTA_PARCEIRO.limite_volume_transacoes_critico,
    limite_qtd_transacoes_critico:
      DEFAULT_LIMITES_ALERTA_PARCEIRO.limite_qtd_transacoes_critico,
    janela_dias: DEFAULT_LIMITES_ALERTA_PARCEIRO.janela_dias,
    canais: DEFAULT_LIMITES_ALERTA_PARCEIRO.canais,
    emails_destino: emailPadraoAdmin,
    criado_em: null,
    atualizado_em: null,
    personalizada: false,
  };
}

export function calcularMetricasParceiro(
  codigoParceiro: string,
  transacoes: Transacao[],
  janelaDias: number,
  referenciaMs = Date.now()
): MetricasParceiroAlerta {
  const inicioJanelaMs = referenciaMs - janelaDias * 86400000;
  let saldoAcumulado = 0;
  let volumeJanela = 0;
  let qtdJanela = 0;
  let pontosEmitidos = 0;

  for (const t of transacoes) {
    if (t.codigo_parceiro !== codigoParceiro || t.status !== 'aprovada') continue;
    saldoAcumulado += t.valor;
    pontosEmitidos += t.pontos_comprados;
    const dtMs = t.data ? t.data.getTime() : 0;
    if (dtMs >= inicioJanelaMs) {
      volumeJanela += t.valor_final;
      qtdJanela += 1;
    }
  }

  return {
    codigo_parceiro: codigoParceiro,
    saldoAcumulado: Number(saldoAcumulado.toFixed(2)),
    volumeJanela: Number(volumeJanela.toFixed(2)),
    qtdJanela,
    pontosEmitidos,
  };
}

export function avaliarGatilhoCritico(
  metricas: MetricasParceiroAlerta,
  regra: Pick<
    RegraAlertaParceiro,
    | 'ativo'
    | 'limite_saldo_critico'
    | 'limite_volume_transacoes_critico'
    | 'limite_qtd_transacoes_critico'
  >
): {
  atingido: boolean;
  tipoGatilho: TipoGatilhoAlerta;
  severidade: SeveridadeAlerta;
  percentualAtingido: number;
} {
  const pctSaldo =
    regra.limite_saldo_critico > 0
      ? (metricas.saldoAcumulado / regra.limite_saldo_critico) * 100
      : 0;
  const pctVolume =
    regra.limite_volume_transacoes_critico > 0
      ? (metricas.volumeJanela / regra.limite_volume_transacoes_critico) * 100
      : 0;
  const pctQtd =
    regra.limite_qtd_transacoes_critico > 0
      ? (metricas.qtdJanela / regra.limite_qtd_transacoes_critico) * 100
      : 0;

  const percentualAtingido = Number(Math.max(pctSaldo, pctVolume, pctQtd).toFixed(1));

  if (!regra.ativo) {
    return {
      atingido: false,
      tipoGatilho: 'saldo_critico',
      severidade: 'alerta',
      percentualAtingido,
    };
  }

  const excedeuSaldo =
    regra.limite_saldo_critico > 0 &&
    metricas.saldoAcumulado >= regra.limite_saldo_critico;
  const excedeuVolume =
    (regra.limite_volume_transacoes_critico > 0 &&
      metricas.volumeJanela >= regra.limite_volume_transacoes_critico) ||
    (regra.limite_qtd_transacoes_critico > 0 &&
      metricas.qtdJanela >= regra.limite_qtd_transacoes_critico);

  if (!excedeuSaldo && !excedeuVolume) {
    return {
      atingido: false,
      tipoGatilho: 'saldo_critico',
      severidade: 'alerta',
      percentualAtingido,
    };
  }

  const tipoGatilho: TipoGatilhoAlerta =
    excedeuSaldo && excedeuVolume
      ? 'ambos'
      : excedeuSaldo
        ? 'saldo_critico'
        : 'volume_transacoes';

  return {
    atingido: true,
    tipoGatilho,
    severidade: percentualAtingido >= 120 ? 'critico' : 'alerta',
    percentualAtingido,
  };
}

function mapRegra(data: Record<string, unknown>, docId: string): RegraAlertaParceiro {
  const janelaRaw = Number(data.janela_dias ?? 30);
  const janela_dias: JanelaAlertaDias = [1, 7, 30, 90, 365].includes(janelaRaw)
    ? (janelaRaw as JanelaAlertaDias)
    : 30;

  return {
    codigo_parceiro: String(data.codigo_parceiro ?? docId),
    razao_social: String(data.razao_social ?? ''),
    ativo: Boolean(data.ativo),
    limite_saldo_critico: Number(data.limite_saldo_critico ?? 0),
    limite_volume_transacoes_critico: Number(
      data.limite_volume_transacoes_critico ?? 0
    ),
    limite_qtd_transacoes_critico: Number(data.limite_qtd_transacoes_critico ?? 0),
    janela_dias,
    canais: (data.canais as CanalAlertaAdmin) ?? 'ambos',
    emails_destino: String(data.emails_destino ?? ''),
    criado_em: parseDate(data.criado_em),
    atualizado_em: parseDate(data.atualizado_em),
    personalizada: true,
  };
}

function mapAlerta(data: Record<string, unknown>, docId: string): AlertaCriticoParceiro {
  return {
    id: String(data.id ?? docId),
    chave_deduplicacao: String(data.chave_deduplicacao ?? ''),
    codigo_parceiro: String(data.codigo_parceiro ?? ''),
    razao_social: String(data.razao_social ?? ''),
    tipo_gatilho: (data.tipo_gatilho as TipoGatilhoAlerta) ?? 'saldo_critico',
    severidade: (data.severidade as SeveridadeAlerta) ?? 'alerta',
    valor_saldo_atual: Number(data.valor_saldo_atual ?? 0),
    limite_saldo_configurado: Number(data.limite_saldo_configurado ?? 0),
    valor_volume_atual: Number(data.valor_volume_atual ?? 0),
    limite_volume_configurado: Number(data.limite_volume_configurado ?? 0),
    qtd_transacoes_atual: Number(data.qtd_transacoes_atual ?? 0),
    limite_qtd_configurado: Number(data.limite_qtd_configurado ?? 0),
    janela_dias: Number(data.janela_dias ?? 30),
    percentual_atingido: Number(data.percentual_atingido ?? 0),
    taxa_conversao_no_momento: Number(data.taxa_conversao_no_momento ?? 1),
    taxa_conversao_ajustada: Number(data.taxa_conversao_ajustada ?? 0),
    canal_notificacao: (data.canal_notificacao as CanalAlertaAdmin) ?? 'ambos',
    emails_destino: String(data.emails_destino ?? ''),
    status_email: (data.status_email as StatusEnvioEmail) ?? 'nao_aplicavel',
    status_push: (data.status_push as StatusEnvioPush) ?? 'nao_aplicavel',
    status: (data.status as StatusAlertaCritico) ?? 'ativo',
    acao_preventiva: String(data.acao_preventiva ?? ''),
    tratado_por: String(data.tratado_por ?? ''),
    criado_em: parseDate(data.criado_em),
    atualizado_em: parseDate(data.atualizado_em),
  };
}

export async function listarRegrasAlertasParceiros(): Promise<RegraAlertaParceiro[]> {
  const path = 'regras_alertas_parceiros';
  try {
    const snap = await getDocs(
      query(collection(db, path), where('ativo', 'in', [true, false]))
    );
    return snap.docs
      .map((d) => mapRegra(d.data(), d.id))
      .sort((a, b) => a.codigo_parceiro.localeCompare(b.codigo_parceiro));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function listarAlertasCriticosParceiros(): Promise<
  AlertaCriticoParceiro[]
> {
  const path = 'alertas_criticos_parceiros';
  try {
    const snap = await getDocs(
      query(collection(db, path), where('status', 'in', ['ativo', 'tratado', 'resolvido']))
    );
    return snap.docs
      .map((d) => mapAlerta(d.data(), d.id))
      .sort((a, b) => (b.criado_em?.getTime() ?? 0) - (a.criado_em?.getTime() ?? 0));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function salvarRegraAlertaParceiro(
  input: SalvarRegraAlertaInput,
  ator?: AuditActor
): Promise<RegraAlertaParceiro> {
  const codigoParceiro = input.codigo_parceiro.trim().toUpperCase();
  if (!/^PARC-\d{4}$/.test(codigoParceiro)) {
    throw new ValidationError('Código do parceiro inválido para regra de alerta.');
  }

  const razaoSocial = input.razao_social.trim().slice(0, 120) || codigoParceiro;
  const limiteSaldo = Number(input.limite_saldo_critico);
  const limiteVolume = Number(input.limite_volume_transacoes_critico);
  const limiteQtd = Math.round(Number(input.limite_qtd_transacoes_critico));

  if (!Number.isFinite(limiteSaldo) || limiteSaldo < 0 || limiteSaldo > 100000000) {
    throw new ValidationError('O limite crítico de saldo deve estar entre R$ 0 e R$ 100.000.000.');
  }
  if (!Number.isFinite(limiteVolume) || limiteVolume < 0 || limiteVolume > 100000000) {
    throw new ValidationError('O limite crítico de volume deve estar entre R$ 0 e R$ 100.000.000.');
  }
  if (!Number.isFinite(limiteQtd) || limiteQtd < 0 || limiteQtd > 1000000) {
    throw new ValidationError('A quantidade crítica de transações deve estar entre 0 e 1.000.000.');
  }
  if (input.ativo && limiteSaldo === 0 && limiteVolume === 0 && limiteQtd === 0) {
    throw new ValidationError(
      'Defina ao menos um limite positivo (saldo, volume ou quantidade) para ativar o monitoramento.'
    );
  }
  if (![1, 7, 30, 90, 365].includes(input.janela_dias)) {
    throw new ValidationError('Janela de monitoramento inválida.');
  }

  const emailsLimpos = input.emails_destino.trim()
    ? normalizeEmailsList(input.emails_destino)
    : '';
  if ((input.canais === 'email' || input.canais === 'ambos') && !emailsLimpos) {
    throw new ValidationError(
      'Informe ao menos um e-mail de destino válido quando o canal incluir E-mail.'
    );
  }

  const path = `regras_alertas_parceiros/${codigoParceiro}`;
  const docRef = doc(db, 'regras_alertas_parceiros', codigoParceiro);

  try {
    const existing = await getDoc(docRef);
    const payload = {
      codigo_parceiro: codigoParceiro,
      razao_social: razaoSocial,
      ativo: input.ativo,
      limite_saldo_critico: Number(limiteSaldo.toFixed(2)),
      limite_volume_transacoes_critico: Number(limiteVolume.toFixed(2)),
      limite_qtd_transacoes_critico: limiteQtd,
      janela_dias: input.janela_dias,
      canais: input.canais,
      emails_destino: emailsLimpos,
      atualizado_em: serverTimestamp(),
    };

    if (existing.exists()) {
      await updateDoc(docRef, payload);
    } else {
      await setDoc(docRef, {
        ...payload,
        criado_em: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }

  await registrarAuditLog({
    acao: 'regra_alerta_parceiro_salva',
    categoria: 'parceiros',
    entidade: 'regras_alertas_parceiros',
    entidade_id: codigoParceiro,
    descricao: `Limites críticos do parceiro ${codigoParceiro} atualizados (Saldo ${formatBRL(
      limiteSaldo
    )} · Volume ${formatBRL(limiteVolume)} · ${limiteQtd} trx em ${input.janela_dias}d).`,
    detalhes: {
      ativo: input.ativo,
      limite_saldo_critico: Number(limiteSaldo.toFixed(2)),
      limite_volume_transacoes_critico: Number(limiteVolume.toFixed(2)),
      limite_qtd_transacoes_critico: limiteQtd,
      janela_dias: input.janela_dias,
      canais: input.canais,
      emails_destino: emailsLimpos,
    },
    ator,
  });

  return {
    codigo_parceiro: codigoParceiro,
    razao_social: razaoSocial,
    ativo: input.ativo,
    limite_saldo_critico: Number(limiteSaldo.toFixed(2)),
    limite_volume_transacoes_critico: Number(limiteVolume.toFixed(2)),
    limite_qtd_transacoes_critico: limiteQtd,
    janela_dias: input.janela_dias,
    canais: input.canais,
    emails_destino: emailsLimpos,
    criado_em: new Date(),
    atualizado_em: new Date(),
    personalizada: true,
  };
}

async function dispararNotificacoesAlerta(params: {
  alerta: AlertaCriticoParceiro;
  adminApiToken?: string | null;
}): Promise<{
  statusEmail: StatusEnvioEmail;
  statusPush: StatusEnvioPush;
  emailMensagem?: string;
}> {
  const { alerta } = params;
  const incluirEmail =
    alerta.canal_notificacao === 'email' || alerta.canal_notificacao === 'ambos';
  const incluirPush =
    alerta.canal_notificacao === 'push' || alerta.canal_notificacao === 'ambos';

  let statusPush: StatusEnvioPush = incluirPush ? 'fila_app' : 'nao_aplicavel';
  let statusEmail: StatusEnvioEmail = incluirEmail
    ? 'registrado_sem_smtp'
    : 'nao_aplicavel';
  let emailMensagem: string | undefined;

  const motivoTexto =
    alerta.tipo_gatilho === 'ambos'
      ? 'saldo e volume críticos'
      : alerta.tipo_gatilho === 'saldo_critico'
        ? 'saldo crítico'
        : 'volume crítico de transações';

  if (incluirPush) {
    try {
      const pushStatus = await emitirPushAlertaCriticoParceiroClient({
        titulo: `Alerta crítico · ${alerta.razao_social}`.slice(0, 120),
        mensagem: `${alerta.codigo_parceiro} atingiu ${alerta.percentual_atingido.toFixed(
          0
        )}% do limite (${motivoTexto}). Saldo: ${formatBRL(
          alerta.valor_saldo_atual
        )} · Conversão: ${alerta.taxa_conversao_no_momento} pts/R$.`,
        valorReferencia: Math.max(alerta.valor_saldo_atual, alerta.valor_volume_atual),
        qtdTransacoes: alerta.qtd_transacoes_atual,
        adminApiToken: params.adminApiToken,
      });
      statusPush = pushStatus;
    } catch {
      statusPush = 'erro';
    }
  }

  if (incluirEmail && typeof fetch !== 'undefined' && params.adminApiToken) {
    try {
      const resp = await fetch('/api/alerts/notify-email', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${params.adminApiToken}`,
        },
        body: JSON.stringify({
          alertaId: alerta.id,
          codigoParceiro: alerta.codigo_parceiro,
          razaoSocial: alerta.razao_social,
          emailsDestino: alerta.emails_destino,
        }),
      });
      const json = (await resp.json()) as {
        ok?: boolean;
        statusEmail?: StatusEnvioEmail;
        message?: string;
      };
      if (resp.ok && json.ok && json.statusEmail) {
        statusEmail = json.statusEmail;
        emailMensagem = json.message;
      } else {
        statusEmail = 'erro';
      }
    } catch {
      statusEmail = 'erro';
    }
  }

  try {
    await updateDoc(doc(db, 'alertas_criticos_parceiros', alerta.id), {
      status_email: statusEmail,
      status_push: statusPush,
      atualizado_em: serverTimestamp(),
    });
  } catch {
    // Atualização não bloqueante
  }

  return { statusEmail, statusPush, emailMensagem };
}

export async function avaliarAlertasCriticosParceiros(params: {
  parceiros: ParceiroRecebedor[];
  transacoes: Transacao[];
  regras: RegraAlertaParceiro[];
  alertasExistentes: AlertaCriticoParceiro[];
  emailPadraoAdmin: string;
  ator?: AuditActor;
  adminApiToken?: string | null;
}): Promise<{
  novosAlertas: AlertaCriticoParceiro[];
  atualizados: number;
}> {
  const regrasMap = new Map(params.regras.map((r) => [r.codigo_parceiro, r]));
  const novosAlertas: AlertaCriticoParceiro[] = [];
  let atualizados = 0;
  const agoraMs = Date.now();

  for (const parceiro of params.parceiros) {
    if (!parceiro.ativo) continue;

    const regra = montarRegraEfetivaParceiro(
      parceiro,
      regrasMap,
      params.emailPadraoAdmin
    );
    if (!regra.ativo) continue;

    const metricas = calcularMetricasParceiro(
      parceiro.codigo_parceiro,
      params.transacoes,
      regra.janela_dias,
      agoraMs
    );
    const avaliacao = avaliarGatilhoCritico(metricas, regra);
    if (!avaliacao.atingido) continue;

    const chaveDeduplicacao = `${parceiro.codigo_parceiro}:${avaliacao.tipoGatilho}:${regra.janela_dias}d`;

    const alertaAtivoMesmaChave = params.alertasExistentes.find(
      (a) =>
        a.codigo_parceiro === parceiro.codigo_parceiro &&
        a.chave_deduplicacao === chaveDeduplicacao &&
        a.status === 'ativo'
    );

    if (alertaAtivoMesmaChave) {
      // Atualiza apenas os números correntes se houver mudança relevante
      if (
        Math.abs(alertaAtivoMesmaChave.valor_saldo_atual - metricas.saldoAcumulado) >= 1 ||
        Math.abs(alertaAtivoMesmaChave.valor_volume_atual - metricas.volumeJanela) >= 1 ||
        alertaAtivoMesmaChave.qtd_transacoes_atual !== metricas.qtdJanela
      ) {
        try {
          await updateDoc(
            doc(db, 'alertas_criticos_parceiros', alertaAtivoMesmaChave.id),
            {
              severidade: avaliacao.severidade,
              valor_saldo_atual: metricas.saldoAcumulado,
              valor_volume_atual: metricas.volumeJanela,
              qtd_transacoes_atual: metricas.qtdJanela,
              percentual_atingido: avaliacao.percentualAtingido,
              atualizado_em: serverTimestamp(),
            }
          );
          atualizados += 1;
        } catch {
          // Ignora falha pontual de atualização de métrica
        }
      }
      continue;
    }

    // Evita reabrir alerta logo após tratamento preventivo, a menos que o crescimento passe +25%
    const recenteTratado = params.alertasExistentes.find(
      (a) =>
        a.codigo_parceiro === parceiro.codigo_parceiro &&
        a.chave_deduplicacao === chaveDeduplicacao &&
        a.status !== 'ativo' &&
        a.atualizado_em &&
        agoraMs - a.atualizado_em.getTime() < COOLDOWN_TRATADO_MS &&
        avaliacao.percentualAtingido < a.percentual_atingido + 25
    );
    if (recenteTratado) continue;

    const alertaId = `ALR_${parceiro.codigo_parceiro.replace('-', '')}_${Date.now()}_${Math.floor(
      100 + Math.random() * 900
    )}`;

    const novoAlerta: AlertaCriticoParceiro = {
      id: alertaId,
      chave_deduplicacao: chaveDeduplicacao,
      codigo_parceiro: parceiro.codigo_parceiro,
      razao_social: parceiro.razao_social.slice(0, 120),
      tipo_gatilho: avaliacao.tipoGatilho,
      severidade: avaliacao.severidade,
      valor_saldo_atual: metricas.saldoAcumulado,
      limite_saldo_configurado: regra.limite_saldo_critico,
      valor_volume_atual: metricas.volumeJanela,
      limite_volume_configurado: regra.limite_volume_transacoes_critico,
      qtd_transacoes_atual: metricas.qtdJanela,
      limite_qtd_configurado: regra.limite_qtd_transacoes_critico,
      janela_dias: regra.janela_dias,
      percentual_atingido: avaliacao.percentualAtingido,
      taxa_conversao_no_momento: parceiro.taxa_conversao_pontos,
      taxa_conversao_ajustada: 0,
      canal_notificacao: regra.canais,
      emails_destino: regra.emails_destino || params.emailPadraoAdmin,
      status_email:
        regra.canais === 'push' ? 'nao_aplicavel' : 'registrado_sem_smtp',
      status_push: regra.canais === 'email' ? 'nao_aplicavel' : 'fila_app',
      status: 'ativo',
      acao_preventiva: '',
      tratado_por: '',
      criado_em: new Date(),
      atualizado_em: new Date(),
    };

    try {
      await setDoc(doc(db, 'alertas_criticos_parceiros', alertaId), {
        id: novoAlerta.id,
        chave_deduplicacao: novoAlerta.chave_deduplicacao,
        codigo_parceiro: novoAlerta.codigo_parceiro,
        razao_social: novoAlerta.razao_social,
        tipo_gatilho: novoAlerta.tipo_gatilho,
        severidade: novoAlerta.severidade,
        valor_saldo_atual: novoAlerta.valor_saldo_atual,
        limite_saldo_configurado: novoAlerta.limite_saldo_configurado,
        valor_volume_atual: novoAlerta.valor_volume_atual,
        limite_volume_configurado: novoAlerta.limite_volume_configurado,
        qtd_transacoes_atual: novoAlerta.qtd_transacoes_atual,
        limite_qtd_configurado: novoAlerta.limite_qtd_configurado,
        janela_dias: novoAlerta.janela_dias,
        percentual_atingido: novoAlerta.percentual_atingido,
        taxa_conversao_no_momento: novoAlerta.taxa_conversao_no_momento,
        taxa_conversao_ajustada: 0,
        canal_notificacao: novoAlerta.canal_notificacao,
        emails_destino: novoAlerta.emails_destino,
        status_email: novoAlerta.status_email,
        status_push: novoAlerta.status_push,
        status: 'ativo',
        acao_preventiva: '',
        tratado_por: '',
        criado_em: serverTimestamp(),
        atualizado_em: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(
        error,
        OperationType.CREATE,
        `alertas_criticos_parceiros/${alertaId}`
      );
    }

    const entrega = await dispararNotificacoesAlerta({
      alerta: novoAlerta,
      adminApiToken: params.adminApiToken,
    });
    novoAlerta.status_email = entrega.statusEmail;
    novoAlerta.status_push = entrega.statusPush;

    await registrarAuditLog({
      acao: 'alerta_critico_parceiro_gerado',
      categoria: 'parceiros',
      entidade: 'alertas_criticos_parceiros',
      entidade_id: alertaId,
      descricao: `Alerta crítico automático (${novoAlerta.tipo_gatilho}) emitido para ${parceiro.codigo_parceiro} (${parceiro.razao_social}) em ${novoAlerta.percentual_atingido.toFixed(
        1
      )}% do limite.`,
      detalhes: {
        saldo_atual: novoAlerta.valor_saldo_atual,
        volume_atual: novoAlerta.valor_volume_atual,
        qtd_transacoes: novoAlerta.qtd_transacoes_atual,
        canais: novoAlerta.canal_notificacao,
        status_email: novoAlerta.status_email,
        status_push: novoAlerta.status_push,
      },
      ator: params.ator,
    });

    novosAlertas.push(novoAlerta);
  }

  return { novosAlertas, atualizados };
}

export async function dispararAlertaTesteParceiro(params: {
  parceiro: ParceiroRecebedor;
  regra: RegraAlertaParceiro;
  metricas: MetricasParceiroAlerta;
  ator?: AuditActor;
  adminApiToken?: string | null;
}): Promise<{
  alerta: AlertaCriticoParceiro;
  emailMensagem?: string;
}> {
  const { parceiro, regra, metricas } = params;
  const avaliacao = avaliarGatilhoCritico(metricas, { ...regra, ativo: true });
  const alertaId = `ALR_TESTE_${parceiro.codigo_parceiro.replace(
    '-',
    ''
  )}_${Date.now()}`;

  const percentual = Math.max(100, avaliacao.percentualAtingido || 100);
  const alerta: AlertaCriticoParceiro = {
    id: alertaId,
    chave_deduplicacao: `teste:${parceiro.codigo_parceiro}:${Date.now()}`,
    codigo_parceiro: parceiro.codigo_parceiro,
    razao_social: parceiro.razao_social.slice(0, 120),
    tipo_gatilho: avaliacao.atingido ? avaliacao.tipoGatilho : 'saldo_critico',
    severidade: 'alerta',
    valor_saldo_atual: metricas.saldoAcumulado,
    limite_saldo_configurado: regra.limite_saldo_critico,
    valor_volume_atual: metricas.volumeJanela,
    limite_volume_configurado: regra.limite_volume_transacoes_critico,
    qtd_transacoes_atual: metricas.qtdJanela,
    limite_qtd_configurado: regra.limite_qtd_transacoes_critico,
    janela_dias: regra.janela_dias,
    percentual_atingido: Number(percentual.toFixed(1)),
    taxa_conversao_no_momento: parceiro.taxa_conversao_pontos,
    taxa_conversao_ajustada: 0,
    canal_notificacao: regra.canais,
    emails_destino: regra.emails_destino,
    status_email:
      regra.canais === 'push' ? 'nao_aplicavel' : 'registrado_sem_smtp',
    status_push: regra.canais === 'email' ? 'nao_aplicavel' : 'fila_app',
    status: 'ativo',
    acao_preventiva: '',
    tratado_por: '',
    criado_em: new Date(),
    atualizado_em: new Date(),
  };

  try {
    await setDoc(doc(db, 'alertas_criticos_parceiros', alertaId), {
      id: alerta.id,
      chave_deduplicacao: alerta.chave_deduplicacao,
      codigo_parceiro: alerta.codigo_parceiro,
      razao_social: alerta.razao_social,
      tipo_gatilho: alerta.tipo_gatilho,
      severidade: alerta.severidade,
      valor_saldo_atual: alerta.valor_saldo_atual,
      limite_saldo_configurado: alerta.limite_saldo_configurado,
      valor_volume_atual: alerta.valor_volume_atual,
      limite_volume_configurado: alerta.limite_volume_configurado,
      qtd_transacoes_atual: alerta.qtd_transacoes_atual,
      limite_qtd_configurado: alerta.limite_qtd_configurado,
      janela_dias: alerta.janela_dias,
      percentual_atingido: alerta.percentual_atingido,
      taxa_conversao_no_momento: alerta.taxa_conversao_no_momento,
      taxa_conversao_ajustada: 0,
      canal_notificacao: alerta.canal_notificacao,
      emails_destino: alerta.emails_destino,
      status_email: alerta.status_email,
      status_push: alerta.status_push,
      status: 'ativo',
      acao_preventiva: '',
      tratado_por: '',
      criado_em: serverTimestamp(),
      atualizado_em: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.CREATE,
      `alertas_criticos_parceiros/${alertaId}`
    );
  }

  const entrega = await dispararNotificacoesAlerta({
    alerta,
    adminApiToken: params.adminApiToken,
  });
  alerta.status_email = entrega.statusEmail;
  alerta.status_push = entrega.statusPush;

  await registrarAuditLog({
    acao: 'alerta_critico_teste_disparado',
    categoria: 'parceiros',
    entidade: 'alertas_criticos_parceiros',
    entidade_id: alertaId,
    descricao: `Disparo de teste de alerta crítico executado para ${parceiro.codigo_parceiro} (${parceiro.razao_social}).`,
    detalhes: {
      canais: alerta.canal_notificacao,
      status_email: alerta.status_email,
      status_push: alerta.status_push,
    },
    ator: params.ator,
  });

  return { alerta, emailMensagem: entrega.emailMensagem };
}

export async function reenviarNotificacoesAlertaCritico(
  alerta: AlertaCriticoParceiro,
  adminApiToken?: string | null
): Promise<{
  statusEmail: StatusEnvioEmail;
  statusPush: StatusEnvioPush;
  emailMensagem?: string;
}> {
  return dispararNotificacoesAlerta({ alerta, adminApiToken });
}

export async function aplicarAjustePreventivoTaxaParceiro(params: {
  alerta: AlertaCriticoParceiro;
  parceiro: ParceiroRecebedor;
  novaTaxaConversao: number;
  novaTaxaCredito?: number;
  novaTaxaDebito?: number;
  novaTaxaPix?: number;
  observacao?: string;
  tratadoPor: string;
  ator?: AuditActor;
}): Promise<ParceiroRecebedor> {
  const { alerta, parceiro } = params;
  const novaTaxa = Number(params.novaTaxaConversao);
  if (!Number.isFinite(novaTaxa) || novaTaxa < 0.1 || novaTaxa > 1000) {
    throw new ValidationError(
      'A nova taxa de conversão de pontos deve estar entre 0,1 e 1.000 pts/R$ 1,00.'
    );
  }

  const parceiroAtualizado = await atualizarConfiguracoesParceiro(
    parceiro.codigo_parceiro,
    {
      logo_url: parceiro.logo_url ?? '',
      nome_programa_pontos: parceiro.nome_programa_pontos ?? '',
      taxa_conversao_pontos: Number(novaTaxa.toFixed(2)),
      taxa_credito: Number(
        (params.novaTaxaCredito ?? parceiro.taxa_credito ?? DEFAULT_VORTEX_TAXAS.credito).toFixed(
          2
        )
      ),
      taxa_debito: Number(
        (params.novaTaxaDebito ?? parceiro.taxa_debito ?? DEFAULT_VORTEX_TAXAS.debito).toFixed(2)
      ),
      taxa_pix: Number(
        (params.novaTaxaPix ?? parceiro.taxa_pix ?? DEFAULT_VORTEX_TAXAS.pix).toFixed(2)
      ),
    },
    params.ator
  );

  const resumoAcao =
    params.observacao?.trim().slice(0, 260) ||
    `Ajuste preventivo de conversão: ${alerta.taxa_conversao_no_momento} -> ${Number(
      novaTaxa.toFixed(2)
    )} pts/R$ 1.`;

  const path = `alertas_criticos_parceiros/${alerta.id}`;
  try {
    await updateDoc(doc(db, 'alertas_criticos_parceiros', alerta.id), {
      taxa_conversao_ajustada: Number(novaTaxa.toFixed(2)),
      status: 'tratado',
      acao_preventiva: resumoAcao.slice(0, 400),
      tratado_por: params.tratadoPor.trim().slice(0, 60) || 'admin',
      atualizado_em: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  await registrarAuditLog({
    acao: 'ajuste_preventivo_taxa_parceiro',
    categoria: 'parceiros',
    entidade: 'alertas_criticos_parceiros',
    entidade_id: alerta.id,
    descricao: `Ajuste preventivo aplicado em ${parceiro.codigo_parceiro}: taxa de conversão alterada de ${alerta.taxa_conversao_no_momento} para ${Number(
      novaTaxa.toFixed(2)
    )} pts/R$.`,
    detalhes: {
      codigo_parceiro: parceiro.codigo_parceiro,
      taxa_conversao_anterior: alerta.taxa_conversao_no_momento,
      taxa_conversao_nova: Number(novaTaxa.toFixed(2)),
      acao_preventiva: resumoAcao,
    },
    ator: params.ator,
  });

  return parceiroAtualizado;
}

export async function resolverAlertaCritico(
  alerta: AlertaCriticoParceiro,
  tratadoPor: string,
  observacao?: string,
  ator?: AuditActor
): Promise<void> {
  const path = `alertas_criticos_parceiros/${alerta.id}`;
  const acao =
    observacao?.trim().slice(0, 400) ||
    'Alerta verificado e encerrado administrativamente sem alteração de taxa.';

  try {
    await updateDoc(doc(db, 'alertas_criticos_parceiros', alerta.id), {
      status: 'resolvido',
      acao_preventiva: acao,
      tratado_por: tratadoPor.trim().slice(0, 60) || 'admin',
      atualizado_em: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  await registrarAuditLog({
    acao: 'alerta_critico_resolvido',
    categoria: 'parceiros',
    entidade: 'alertas_criticos_parceiros',
    entidade_id: alerta.id,
    descricao: `Alerta crítico ${alerta.id} (${alerta.codigo_parceiro}) marcado como resolvido.`,
    detalhes: { acao_preventiva: acao },
    ator,
  });
}
