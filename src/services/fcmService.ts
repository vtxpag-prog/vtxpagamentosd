import {
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import { getMessaging, getToken, isSupported, onMessage } from 'firebase/messaging';
import { db, firebaseApp, handleFirestoreError, OperationType } from '../firebase';
import type { Transacao } from './pagamentosService';

export type PushAlvoTipo = 'cliente' | 'admin';
export type PushPerfil = 'cliente' | 'master' | 'gestor';
export type PushTipoEvento =
  | 'pontos_vtxmais'
  | 'pagamento_recebido'
  | 'alerta_critico_parceiro'
  | 'comunicado_parceiros'
  | 'transacao_alto_valor'
  | 'falha_critica_api';
export type PushCanal = 'fcm' | 'web_push_sw';
export type PushStatusFcm = 'enviado_fcm' | 'fila_app' | 'sem_token';
export type PushStatusPermissao = 'granted' | 'denied' | 'default' | 'unsupported';

export interface NotificacaoPush {
  id: string;
  alvo_tipo: PushAlvoTipo;
  codigo_usuario: string;
  tipo: PushTipoEvento;
  titulo: string;
  mensagem: string;
  transacao_id: string;
  valor_final: number;
  pontos_acumulados: number;
  lida: boolean;
  status_fcm: PushStatusFcm;
  criado_em: Date | null;
}

export interface FcmRegistroResult {
  ok: boolean;
  permissao: PushStatusPermissao;
  canal: PushCanal;
  token: string;
  mensagem: string;
}

export interface ConfigPushAdmin {
  id: 'padrao';
  ativo: boolean;
  alertar_alto_valor: boolean;
  limite_alto_valor_brl: number;
  incluir_pendentes_alto_valor: boolean;
  alertar_falhas_criticas: boolean;
  incluir_severidade_alta: boolean;
  atualizado_por: string;
  atualizado_em: Date | null;
}

export const DEFAULT_CONFIG_PUSH_ADMIN: ConfigPushAdmin = {
  id: 'padrao',
  ativo: true,
  alertar_alto_valor: true,
  limite_alto_valor_brl: 5000,
  incluir_pendentes_alto_valor: true,
  alertar_falhas_criticas: true,
  incluir_severidade_alta: false,
  atualizado_por: 'sistema',
  atualizado_em: null,
};

export interface AdminFcmDispositivo {
  id: string;
  codigo_usuario: string;
  perfil: string;
  canal: PushCanal | string;
  dispositivo: string;
  token_resumo: string;
  ativo: boolean;
  atualizado_em: string | null;
}

export interface AdminFcmResumo {
  fcmHttpV1Configured: boolean;
  vapidConfigured: boolean;
  config: Omit<ConfigPushAdmin, 'atualizado_em'>;
  dispositivos: AdminFcmDispositivo[];
  resumoNotificacoes: {
    totalAnalisadas: number;
    altoValor: number;
    falhasCriticas: number;
    enviadoFcm: number;
    filaApp: number;
  };
}

const DEVICE_STORAGE_KEY = 'vortex_fcm_device_id';
const ICON_PATH = '/assets/aistudio/Gemini_Generated_Image_qbjv2cqbjv2cqbjv_e5ebcb25.png';

function getOrCreateDeviceId(): string {
  if (typeof window === 'undefined') return 'srv00001';
  try {
    const existing = window.localStorage.getItem(DEVICE_STORAGE_KEY);
    if (existing && /^[a-zA-Z0-9]{6,16}$/.test(existing)) {
      return existing;
    }
    const generated =
      Math.random().toString(36).slice(2, 6) + Math.random().toString(36).slice(2, 6);
    const clean = generated.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8) || 'dev00001';
    window.localStorage.setItem(DEVICE_STORAGE_KEY, clean);
    return clean;
  } catch {
    return 'web00001';
  }
}

function buildTokenDocId(alvoTipo: PushAlvoTipo, codigoUsuario: string): string {
  const safeUser = codigoUsuario
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 32);
  const deviceId = getOrCreateDeviceId();
  return `FCM_${alvoTipo}_${safeUser}_${deviceId}`.slice(0, 64);
}

function describeBrowserDevice(): string {
  if (typeof navigator === 'undefined') return 'Navegador Web';
  const ua = navigator.userAgent;
  let browser = 'Navegador';
  if (ua.includes('Edg/')) browser = 'Microsoft Edge';
  else if (ua.includes('Chrome/')) browser = 'Google Chrome';
  else if (ua.includes('Firefox/')) browser = 'Mozilla Firefox';
  else if (ua.includes('Safari/')) browser = 'Safari';

  const platform = navigator.platform ? ` (${navigator.platform})` : '';
  return `${browser}${platform}`.slice(0, 160);
}

function parseDate(value: unknown): Date | null {
  if (value instanceof Timestamp) return value.toDate();
  return null;
}

function mapNotificacao(data: Record<string, unknown>, idFallback: string): NotificacaoPush {
  return {
    id: String(data.id ?? idFallback),
    alvo_tipo: (data.alvo_tipo as PushAlvoTipo) ?? 'cliente',
    codigo_usuario: String(data.codigo_usuario ?? ''),
    tipo: (data.tipo as PushTipoEvento) ?? 'pagamento_recebido',
    titulo: String(data.titulo ?? ''),
    mensagem: String(data.mensagem ?? ''),
    transacao_id: String(data.transacao_id ?? ''),
    valor_final: Number(data.valor_final ?? 0),
    pontos_acumulados: Number(data.pontos_acumulados ?? 0),
    lida: Boolean(data.lida),
    status_fcm: (data.status_fcm as PushStatusFcm) ?? 'fila_app',
    criado_em: parseDate(data.criado_em),
  };
}

export function obterPermissaoNotificacoes(): PushStatusPermissao {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return Notification.permission as PushStatusPermissao;
}

export async function exibirNotificacaoNativa(
  titulo: string,
  mensagem: string,
  tag?: string
): Promise<void> {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration('/firebase-messaging-sw.js');
      if (reg) {
        await reg.showNotification(titulo, {
          body: mensagem,
          icon: ICON_PATH,
          badge: ICON_PATH,
          tag: tag ?? `vortex-${Date.now()}`,
        });
        return;
      }
    }
    new Notification(titulo, {
      body: mensagem,
      icon: ICON_PATH,
      tag: tag ?? `vortex-${Date.now()}`,
    });
  } catch {
    // Falha silenciosa em ambientes sem suporte a notificações do SO
  }
}

export async function verificarDispositivoFcmAtivo(params: {
  alvoTipo: PushAlvoTipo;
  codigoUsuario: string;
}): Promise<{ ativo: boolean; canal: PushCanal | null; tokenId: string }> {
  const tokenId = buildTokenDocId(params.alvoTipo, params.codigoUsuario);
  try {
    const snap = await getDoc(doc(db, 'fcm_tokens', tokenId));
    if (!snap.exists()) {
      return { ativo: false, canal: null, tokenId };
    }
    const data = snap.data();
    return {
      ativo: Boolean(data.ativo),
      canal: (data.canal as PushCanal) ?? 'web_push_sw',
      tokenId,
    };
  } catch {
    return { ativo: false, canal: null, tokenId };
  }
}

export async function registrarDispositivoFcm(params: {
  alvoTipo: PushAlvoTipo;
  codigoUsuario: string;
  perfil: PushPerfil;
}): Promise<FcmRegistroResult> {
  let permissao = obterPermissaoNotificacoes();

  if (permissao === 'default' && typeof window !== 'undefined' && 'Notification' in window) {
    try {
      permissao = (await Notification.requestPermission()) as PushStatusPermissao;
    } catch {
      permissao = 'unsupported';
    }
  }

  if (permissao === 'denied') {
    return {
      ok: false,
      permissao,
      canal: 'web_push_sw',
      token: '',
      mensagem:
        'As notificações foram bloqueadas no navegador. Libere as permissões do site para receber alertas push.',
    };
  }

  const deviceId = getOrCreateDeviceId();
  let canal: PushCanal = 'web_push_sw';
  let token = `local-sw:${params.alvoTipo}:${params.codigoUsuario}:${deviceId}`;

  if (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    permissao === 'granted'
  ) {
    try {
      const swReg = await navigator.serviceWorker.register('/firebase-messaging-sw.js', {
        scope: '/',
      });
      const vapidKey = (import.meta.env.VITE_FIREBASE_VAPID_KEY as string | undefined)?.trim();
      const messagingSupported = await isSupported().catch(() => false);

      if (messagingSupported && vapidKey) {
        const messaging = getMessaging(firebaseApp);
        const fcmToken = await getToken(messaging, {
          vapidKey,
          serviceWorkerRegistration: swReg,
        });
        if (fcmToken && fcmToken.length >= 10) {
          token = fcmToken.slice(0, 512);
          canal = 'fcm';
        }
      }
    } catch {
      // Fallback seguro para canal Web Push Service Worker + Firestore em tempo real
      canal = 'web_push_sw';
    }
  }

  const tokenDocId = buildTokenDocId(params.alvoTipo, params.codigoUsuario);
  const tokenRef = doc(db, 'fcm_tokens', tokenDocId);
  const dispositivo = describeBrowserDevice();

  try {
    const existingSnap = await getDoc(tokenRef);
    if (!existingSnap.exists()) {
      await setDoc(tokenRef, {
        id: tokenDocId,
        token,
        alvo_tipo: params.alvoTipo,
        codigo_usuario: params.codigoUsuario.slice(0, 60),
        perfil: params.perfil,
        canal,
        dispositivo,
        ativo: true,
        criado_em: serverTimestamp(),
        atualizado_em: serverTimestamp(),
      });
    } else {
      await updateDoc(tokenRef, {
        token,
        alvo_tipo: params.alvoTipo,
        codigo_usuario: params.codigoUsuario.slice(0, 60),
        perfil: params.perfil,
        canal,
        dispositivo,
        ativo: true,
        atualizado_em: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `fcm_tokens/${tokenDocId}`);
  }

  return {
    ok: true,
    permissao,
    canal,
    token,
    mensagem:
      canal === 'fcm'
        ? 'Notificações push via Firebase Cloud Messaging ativadas neste dispositivo.'
        : 'Alertas push e Service Worker ativados em tempo real para este dispositivo.',
  };
}

export async function desativarDispositivoFcm(params: {
  alvoTipo: PushAlvoTipo;
  codigoUsuario: string;
}): Promise<void> {
  const tokenDocId = buildTokenDocId(params.alvoTipo, params.codigoUsuario);
  const tokenRef = doc(db, 'fcm_tokens', tokenDocId);
  try {
    const snap = await getDoc(tokenRef);
    if (snap.exists()) {
      await updateDoc(tokenRef, {
        ativo: false,
        atualizado_em: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `fcm_tokens/${tokenDocId}`);
  }
}

export function assinarMensagensForegroundFcm(
  onPayload: (payload: {
    titulo: string;
    mensagem: string;
    notificacaoId?: string;
    tipo?: PushTipoEvento;
  }) => void
): () => void {
  let active = true;
  let unsubscribeFcm: Unsubscribe | null = null;

  void isSupported()
    .then((supported) => {
      if (!supported || !active) return;
      const messaging = getMessaging(firebaseApp);
      unsubscribeFcm = onMessage(messaging, (payload) => {
        const titulo =
          payload.notification?.title ??
          payload.data?.titulo ??
          'Vortex Pagamentos & VTXMais';
        const mensagem =
          payload.notification?.body ??
          payload.data?.mensagem ??
          'Você recebeu uma nova atualização.';
        const rawTipo = payload.data?.tipo as PushTipoEvento | undefined;
        onPayload({
          titulo,
          mensagem,
          notificacaoId: payload.data?.notificacao_id,
          tipo: rawTipo,
        });
      });
    })
    .catch(() => {
      // SDK Messaging indisponível no navegador atual
    });

  return () => {
    active = false;
    if (unsubscribeFcm) unsubscribeFcm();
  };
}

export function observarNotificacoesPush(params: {
  alvoTipo: PushAlvoTipo;
  codigoUsuario?: string;
  onLista: (notificacoes: NotificacaoPush[]) => void;
  onNovaNotificacao?: (notificacao: NotificacaoPush) => void;
}): () => void {
  const path = 'notificacoes_push';
  const constraints = [where('alvo_tipo', '==', params.alvoTipo)];
  if (params.alvoTipo === 'cliente' && params.codigoUsuario) {
    constraints.push(where('codigo_usuario', '==', params.codigoUsuario));
  }

  const seenIds = new Set<string>();
  let initialized = false;

  const q = query(collection(db, path), ...constraints);
  const unsubscribe = onSnapshot(
    q,
    (snap) => {
      const lista = snap.docs
        .map((d) => mapNotificacao(d.data(), d.id))
        .sort((a, b) => (b.criado_em?.getTime() ?? 0) - (a.criado_em?.getTime() ?? 0));

      if (!initialized) {
        for (const item of lista) seenIds.add(item.id);
        initialized = true;
      } else {
        for (const item of lista) {
          if (!seenIds.has(item.id)) {
            seenIds.add(item.id);
            if (!item.lida) {
              params.onNovaNotificacao?.(item);
              void exibirNotificacaoNativa(item.titulo, item.mensagem, item.id);
            }
          }
        }
      }

      params.onLista(lista);
    },
    (error) => {
      console.error('Erro ao observar notificações push:', error);
    }
  );

  return unsubscribe;
}

export async function marcarNotificacaoComoLida(notificacaoId: string): Promise<void> {
  const path = `notificacoes_push/${notificacaoId}`;
  try {
    await updateDoc(doc(db, 'notificacoes_push', notificacaoId), {
      lida: true,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function marcarTodasNotificacoesComoLidas(
  notificacaoIds: string[]
): Promise<void> {
  await Promise.all(
    notificacaoIds.map((id) =>
      updateDoc(doc(db, 'notificacoes_push', id), { lida: true }).catch(() => undefined)
    )
  );
}

async function criarEDespacharNotificacao(params: {
  alvoTipo: PushAlvoTipo;
  codigoUsuario: string;
  tipo: PushTipoEvento;
  titulo: string;
  mensagem: string;
  transacaoId: string;
  valorFinal: number;
  pontosAcumulados: number;
  adminApiToken?: string | null;
}): Promise<void> {
  const notifId = `NTF_${Date.now()}_${Math.floor(1000 + Math.random() * 9000)}`;

  let statusInicial: PushStatusFcm = 'sem_token';
  try {
    const tokenConstraints = [
      where('alvo_tipo', '==', params.alvoTipo),
      where('ativo', '==', true),
    ];
    if (params.alvoTipo === 'cliente') {
      tokenConstraints.push(where('codigo_usuario', '==', params.codigoUsuario));
    }
    const tokensSnap = await getDocs(
      query(collection(db, 'fcm_tokens'), ...tokenConstraints)
    );
    if (!tokensSnap.empty) {
      statusInicial = 'fila_app';
    }
  } catch {
    statusInicial = 'fila_app';
  }

  await setDoc(doc(db, 'notificacoes_push', notifId), {
    id: notifId,
    alvo_tipo: params.alvoTipo,
    codigo_usuario: params.codigoUsuario.slice(0, 60),
    tipo: params.tipo,
    titulo: params.titulo.slice(0, 120),
    mensagem: params.mensagem.slice(0, 400),
    transacao_id: params.transacaoId,
    valor_final: Number(params.valorFinal.toFixed(2)),
    pontos_acumulados: Math.max(0, Math.round(params.pontosAcumulados)),
    lida: false,
    status_fcm: statusInicial,
    criado_em: serverTimestamp(),
  });

  if (typeof fetch !== 'undefined') {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (params.adminApiToken) {
      headers.Authorization = `Bearer ${params.adminApiToken}`;
    }
    void fetch('/api/notifications/dispatch', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        notificacaoId: notifId,
        alvoTipo: params.alvoTipo,
        codigoUsuario: params.codigoUsuario,
        tipo: params.tipo,
        titulo: params.titulo,
        mensagem: params.mensagem,
        transacaoId: params.transacaoId,
        valorFinal: params.valorFinal,
        pontosAcumulados: params.pontosAcumulados,
      }),
    }).catch(() => undefined);
  }
}

export async function obterConfigPushAdmin(): Promise<ConfigPushAdmin> {
  const path = 'config_push_admin/padrao';
  try {
    const snap = await getDoc(doc(db, 'config_push_admin', 'padrao'));
    if (!snap.exists()) {
      return DEFAULT_CONFIG_PUSH_ADMIN;
    }
    const d = snap.data();
    const limite = Number(d.limite_alto_valor_brl ?? 5000);
    return {
      id: 'padrao',
      ativo: d.ativo !== false,
      alertar_alto_valor: d.alertar_alto_valor !== false,
      limite_alto_valor_brl:
        Number.isFinite(limite) && limite >= 1 && limite <= 10_000_000
          ? Number(limite.toFixed(2))
          : 5000,
      incluir_pendentes_alto_valor: d.incluir_pendentes_alto_valor !== false,
      alertar_falhas_criticas: d.alertar_falhas_criticas !== false,
      incluir_severidade_alta: Boolean(d.incluir_severidade_alta),
      atualizado_por: String(d.atualizado_por ?? 'admin'),
      atualizado_em: parseDate(d.atualizado_em),
    };
  } catch (error) {
    console.warn(`Aviso ao ler ${path}:`, error);
    return DEFAULT_CONFIG_PUSH_ADMIN;
  }
}

export async function salvarConfigPushAdmin(input: {
  ativo: boolean;
  alertar_alto_valor: boolean;
  limite_alto_valor_brl: number;
  incluir_pendentes_alto_valor: boolean;
  alertar_falhas_criticas: boolean;
  incluir_severidade_alta: boolean;
  atualizado_por: string;
}): Promise<ConfigPushAdmin> {
  const limite = Number(input.limite_alto_valor_brl);
  if (!Number.isFinite(limite) || limite < 1 || limite > 10_000_000) {
    throw new Error(
      'O limiar de transação de alto valor deve estar entre R$ 1,00 e R$ 10.000.000,00.'
    );
  }
  const limiteLimpo = Number(limite.toFixed(2));
  const atualizadoPor = input.atualizado_por.trim().slice(0, 60) || 'admin';
  const path = 'config_push_admin/padrao';
  const ref = doc(db, 'config_push_admin', 'padrao');

  try {
    const existing = await getDoc(ref);
    const payload = {
      id: 'padrao',
      ativo: Boolean(input.ativo),
      alertar_alto_valor: Boolean(input.alertar_alto_valor),
      limite_alto_valor_brl: limiteLimpo,
      incluir_pendentes_alto_valor: Boolean(input.incluir_pendentes_alto_valor),
      alertar_falhas_criticas: Boolean(input.alertar_falhas_criticas),
      incluir_severidade_alta: Boolean(input.incluir_severidade_alta),
      atualizado_por: atualizadoPor.length >= 2 ? atualizadoPor : 'admin',
      atualizado_em: serverTimestamp(),
    };
    if (existing.exists()) {
      await updateDoc(ref, {
        ativo: payload.ativo,
        alertar_alto_valor: payload.alertar_alto_valor,
        limite_alto_valor_brl: payload.limite_alto_valor_brl,
        incluir_pendentes_alto_valor: payload.incluir_pendentes_alto_valor,
        alertar_falhas_criticas: payload.alertar_falhas_criticas,
        incluir_severidade_alta: payload.incluir_severidade_alta,
        atualizado_por: payload.atualizado_por,
        atualizado_em: payload.atualizado_em,
      });
    } else {
      await setDoc(ref, payload);
    }
    return await obterConfigPushAdmin();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function buscarResumoAdminFcm(
  adminToken: string
): Promise<AdminFcmResumo> {
  const resp = await fetch('/api/notifications/admin-summary', {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  const data = (await resp.json()) as AdminFcmResumo & {
    ok?: boolean;
    error?: string;
  };
  if (!resp.ok || !data.ok) {
    throw new Error(
      data.error ?? 'Não foi possível carregar o status do serviço FCM.'
    );
  }
  return data;
}

export async function dispararTestePushAdminFcm(params: {
  adminToken: string;
  tipo: 'transacao_alto_valor' | 'falha_critica_api';
  valorSimulado?: number;
}): Promise<{
  notificacaoId: string;
  statusFcm: PushStatusFcm;
  tokensEncontrados: number;
  tokensEnviados: number;
}> {
  const resp = await fetch('/api/notifications/admin-test', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${params.adminToken}`,
    },
    body: JSON.stringify({
      tipo: params.tipo,
      valorSimulado: params.valorSimulado,
    }),
  });
  const data = (await resp.json()) as {
    ok?: boolean;
    error?: string;
    notificacaoId?: string;
    statusFcm?: PushStatusFcm;
    tokensEncontrados?: number;
    tokensEnviados?: number;
  };
  if (!resp.ok || !data.ok) {
    throw new Error(data.error ?? 'Falha ao enviar alerta push de teste.');
  }
  return {
    notificacaoId: data.notificacaoId ?? '',
    statusFcm: data.statusFcm ?? 'fila_app',
    tokensEncontrados: Number(data.tokensEncontrados ?? 0),
    tokensEnviados: Number(data.tokensEnviados ?? 0),
  };
}

export async function avaliarNotificacaoAltoValorTransacaoCriadaClient(
  transacaoId: string
): Promise<void> {
  if (typeof fetch === 'undefined' || !/^TRX-\d{6}$/.test(transacaoId)) return;
  try {
    await fetch('/api/notifications/high-value-evaluate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ transacaoId }),
    });
  } catch {
    // Alerta em segundo plano não bloqueia criação da transação
  }
}

export async function emitirNotificacoesTransacaoAprovadaClient(
  transacao: Pick<
    Transacao,
    | 'id'
    | 'codigo_usuario'
    | 'nome_parceiro'
    | 'valor_final'
    | 'forma_pagamento'
    | 'finalidade'
    | 'pontos_comprados'
  >,
  adminApiToken?: string | null
): Promise<void> {
  try {
    const valorFormatado = transacao.valor_final.toLocaleString('pt-BR', {
      style: 'currency',
      currency: 'BRL',
    });

    await criarEDespacharNotificacao({
      alvoTipo: 'admin',
      codigoUsuario: 'admin',
      tipo: 'pagamento_recebido',
      titulo: `Pagamento recebido · ${valorFormatado}`,
      mensagem: `${transacao.codigo_usuario} pagou ${valorFormatado} para ${transacao.nome_parceiro} via ${transacao.forma_pagamento.toUpperCase()} (${transacao.id}).`,
      transacaoId: transacao.id,
      valorFinal: transacao.valor_final,
      pontosAcumulados: transacao.pontos_comprados,
      adminApiToken,
    });

    const configAdmin = await obterConfigPushAdmin();
    if (
      configAdmin.ativo &&
      configAdmin.alertar_alto_valor &&
      transacao.valor_final >= configAdmin.limite_alto_valor_brl
    ) {
      const limiteFmt = configAdmin.limite_alto_valor_brl.toLocaleString('pt-BR', {
        style: 'currency',
        currency: 'BRL',
      });
      await criarEDespacharNotificacao({
        alvoTipo: 'admin',
        codigoUsuario: 'admin',
        tipo: 'transacao_alto_valor',
        titulo: `Transação de alto valor (Aprovada) · ${valorFormatado}`,
        mensagem: `${transacao.codigo_usuario} concluiu ${valorFormatado} via ${transacao.forma_pagamento.toUpperCase()} para ${transacao.nome_parceiro} (${transacao.id}). Acima do limiar de ${limiteFmt}.`,
        transacaoId: transacao.id,
        valorFinal: transacao.valor_final,
        pontosAcumulados: 0,
        adminApiToken,
      });
    }

    if (transacao.finalidade === 'compra_pontos' && transacao.pontos_comprados > 0) {
      await criarEDespacharNotificacao({
        alvoTipo: 'cliente',
        codigoUsuario: transacao.codigo_usuario,
        tipo: 'pontos_vtxmais',
        titulo: `+${transacao.pontos_comprados.toLocaleString('pt-BR')} pontos VTXMais acumulados`,
        mensagem: `Pagamento ${transacao.id} aprovado! Seus ${transacao.pontos_comprados.toLocaleString(
          'pt-BR'
        )} pontos VTXMais já foram creditados na sua conta.`,
        transacaoId: transacao.id,
        valorFinal: transacao.valor_final,
        pontosAcumulados: transacao.pontos_comprados,
        adminApiToken,
      });
    }
  } catch (error) {
    console.warn('Aviso ao emitir notificações push da transação:', error);
  }
}

export async function emitirPushAlertaCriticoParceiroClient(params: {
  titulo: string;
  mensagem: string;
  valorReferencia: number;
  qtdTransacoes: number;
  adminApiToken?: string | null;
}): Promise<PushStatusFcm> {
  const notifId = `NTF_ALR_${Date.now()}_${Math.floor(1000 + Math.random() * 9000)}`;

  let statusInicial: PushStatusFcm = 'sem_token';
  try {
    const tokensSnap = await getDocs(
      query(
        collection(db, 'fcm_tokens'),
        where('alvo_tipo', '==', 'admin'),
        where('ativo', '==', true)
      )
    );
    if (!tokensSnap.empty) {
      statusInicial = 'fila_app';
    }
  } catch {
    statusInicial = 'fila_app';
  }

  await setDoc(doc(db, 'notificacoes_push', notifId), {
    id: notifId,
    alvo_tipo: 'admin',
    codigo_usuario: 'admin',
    tipo: 'alerta_critico_parceiro',
    titulo: params.titulo.slice(0, 120),
    mensagem: params.mensagem.slice(0, 400),
    transacao_id: '',
    valor_final: Number(Math.max(0, params.valorReferencia).toFixed(2)),
    pontos_acumulados: Math.max(0, Math.round(params.qtdTransacoes)),
    lida: false,
    status_fcm: statusInicial,
    criado_em: serverTimestamp(),
  });

  if (typeof fetch !== 'undefined') {
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (params.adminApiToken) {
        headers.Authorization = `Bearer ${params.adminApiToken}`;
      }
      const resp = await fetch('/api/notifications/dispatch', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          notificacaoId: notifId,
          alvoTipo: 'admin',
          codigoUsuario: 'admin',
          tipo: 'alerta_critico_parceiro',
          titulo: params.titulo,
          mensagem: params.mensagem,
          transacaoId: '',
          valorFinal: params.valorReferencia,
          pontosAcumulados: params.qtdTransacoes,
        }),
      });
      if (resp.ok) {
        const data = (await resp.json()) as { statusFcm?: PushStatusFcm };
        if (data.statusFcm) return data.statusFcm;
      }
    } catch {
      // Segue com status inicial
    }
  }

  return statusInicial;
}

export async function emitirPushComunicadoParceirosClient(params: {
  titulo: string;
  mensagem: string;
  qtdParceiros: number;
  adminApiToken?: string | null;
}): Promise<PushStatusFcm> {
  const notifId = `NTF_GRP_${Date.now()}_${Math.floor(1000 + Math.random() * 9000)}`;

  let statusInicial: PushStatusFcm = 'sem_token';
  try {
    const tokensSnap = await getDocs(
      query(
        collection(db, 'fcm_tokens'),
        where('alvo_tipo', '==', 'admin'),
        where('ativo', '==', true)
      )
    );
    if (!tokensSnap.empty) {
      statusInicial = 'fila_app';
    }
  } catch {
    statusInicial = 'fila_app';
  }

  const path = `notificacoes_push/${notifId}`;
  try {
    await setDoc(doc(db, 'notificacoes_push', notifId), {
      id: notifId,
      alvo_tipo: 'admin',
      codigo_usuario: 'admin',
      tipo: 'comunicado_parceiros',
      titulo: params.titulo.slice(0, 120),
      mensagem: params.mensagem.slice(0, 400),
      transacao_id: '',
      valor_final: 0,
      pontos_acumulados: Math.max(0, Math.round(params.qtdParceiros)),
      lida: false,
      status_fcm: statusInicial,
      criado_em: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }

  if (typeof fetch !== 'undefined') {
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (params.adminApiToken) {
        headers.Authorization = `Bearer ${params.adminApiToken}`;
      }
      const resp = await fetch('/api/notifications/dispatch', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          notificacaoId: notifId,
          alvoTipo: 'admin',
          codigoUsuario: 'admin',
          tipo: 'comunicado_parceiros',
          titulo: params.titulo,
          mensagem: params.mensagem,
          transacaoId: '',
          valorFinal: 0,
          pontosAcumulados: params.qtdParceiros,
        }),
      });
      if (resp.ok) {
        const data = (await resp.json()) as { statusFcm?: PushStatusFcm };
        if (data.statusFcm) return data.statusFcm;
      }
    } catch {
      // Mantém statusInicial gravado no Firestore
    }
  }

  return statusInicial;
}

