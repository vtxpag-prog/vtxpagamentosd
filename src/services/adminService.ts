import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  startAfter,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type QueryConstraint,
  type QueryDocumentSnapshot,
  type Unsubscribe,
} from 'firebase/firestore';
import { signInWithCustomToken } from 'firebase/auth';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import { INSTITUTIONAL_INFO } from '../data/landingData';
import {
  type AuditActor,
  obterAtorAuditoriaAtual,
  registrarAuditLog,
} from './auditService';
import {
  type ClientePagador,
  ValidationError,
  vincularParceiroIndicadorCliente,
} from './clientesService';
import {
  emitirNotificacoesTransacaoAprovadaClient,
  emitirPushComunicadoParceirosClient,
  type PushStatusFcm,
} from './fcmService';
import {
  DEFAULT_TAXA_CONVERSAO_PONTOS,
  type FormaPagamento,
  isUsaTaxaPadraoVortex,
  mapParceiro,
  type ParceiroRecebedor,
  type PlanoPontos,
  sanitizePartnerLogoUrl,
  type StatusTransacao,
  type TaxaPersonalizadaParceiro,
  type Transacao,
} from './pagamentosService';
import { formatCpfCnpj, formatFirestoreDate, isValidCpfCnpjFormat } from '../utils/formatters';

export interface PaginatedFirestoreResult<T> {
  items: T[];
  nextCursor: QueryDocumentSnapshot | null;
  hasMore: boolean;
}

export interface ConfiguracaoSistema {
  admin_usuario: string;
  admin_senha: string;
  senha_padrao_ativa: boolean;
  nome_empresa: string;
  cnpj: string;
  email_contato: string;
  atualizado_em: Date | null;
}

export interface ParceiroInput {
  razao_social: string;
  cnpj: string;
  contato: string;
  email: string;
  taxa_credito: number;
  taxa_debito: number;
  taxa_pix: number;
  logo_url?: string;
  taxa_conversao_pontos?: number;
  nome_programa_pontos?: string;
}

export interface ParceiroConfiguracaoInput {
  logo_url: string;
  taxa_conversao_pontos: number;
  nome_programa_pontos: string;
  taxa_credito: number;
  taxa_debito: number;
  taxa_pix: number;
}

export async function sha256Hex(text: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const data = new TextEncoder().encode(text);
    const hashBuffer = await crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(hashBuffer))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Fallback determinístico simples apenas caso SubtleCrypto não esteja disponível
  let acc = 0;
  for (let i = 0; i < text.length; i += 1) {
    acc = (acc * 31 + text.charCodeAt(i)) >>> 0;
  }
  return `fallback-${acc.toString(16).padStart(16, '0')}`;
}

function parseDate(value: unknown): Date | null {
  if (value instanceof Timestamp) return value.toDate();
  return null;
}

export async function ensureConfiguracaoSistema(): Promise<ConfiguracaoSistema> {
  const path = 'configuracoes_sistema/geral';
  const docRef = doc(db, 'configuracoes_sistema', 'geral');

  let snap;
  try {
    snap = await getDoc(docRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }

  if (!snap.exists()) {
    const defaultHash = await sha256Hex('admin3256');
    const defaultConfig: ConfiguracaoSistema = {
      admin_usuario: 'admin',
      admin_senha: defaultHash,
      senha_padrao_ativa: true,
      nome_empresa: INSTITUTIONAL_INFO.razaoSocial,
      cnpj: INSTITUTIONAL_INFO.cnpj,
      email_contato: INSTITUTIONAL_INFO.email,
      atualizado_em: new Date(),
    };

    if (auth.currentUser) {
      try {
        await setDoc(docRef, {
          admin_usuario: defaultConfig.admin_usuario,
          admin_senha: defaultConfig.admin_senha,
          senha_padrao_ativa: defaultConfig.senha_padrao_ativa,
          nome_empresa: defaultConfig.nome_empresa,
          cnpj: defaultConfig.cnpj,
          email_contato: defaultConfig.email_contato,
          atualizado_em: serverTimestamp(),
        });
      } catch {
        // Sem sessão Master Firebase Auth válida, mantém configuração padrão em memória
      }
    }

    return defaultConfig;
  }

  const data = snap.data();
  let emailContato = String(data.email_contato ?? INSTITUTIONAL_INFO.email);
  if (
    emailContato === 'contato@vortexpagamentos.com.br' ||
    emailContato === 'recebimentos@vortexpagamentos.com.br'
  ) {
    emailContato = INSTITUTIONAL_INFO.email;
    if (auth.currentUser) {
      try {
        await updateDoc(docRef, {
          email_contato: emailContato,
          atualizado_em: serverTimestamp(),
        });
      } catch {
        // Caso não consiga atualizar no momento, mantém o e-mail centralizado em memória
      }
    }
  }

  return {
    admin_usuario: String(data.admin_usuario ?? 'admin'),
    admin_senha: String(data.admin_senha ?? ''),
    senha_padrao_ativa: Boolean(data.senha_padrao_ativa),
    nome_empresa: String(data.nome_empresa ?? INSTITUTIONAL_INFO.razaoSocial),
    cnpj: String(data.cnpj ?? INSTITUTIONAL_INFO.cnpj),
    email_contato: emailContato,
    atualizado_em: parseDate(data.atualizado_em),
  };
}

export interface ResultadoSessaoCustomToken {
  ok: boolean;
  token?: string;
  firebaseAuthAtivo: boolean;
  customTokenDisponivel: boolean;
  aviso?: string;
  error?: string;
}

/**
 * Solicita ao backend a validação da credencial local e o Custom Token do Firebase Auth.
 * Quando o servidor retorna firebaseCustomToken (via admin.auth().createCustomToken),
 * autentica a sessão no SDK cliente com signInWithCustomToken(auth, token) para liberar
 * o request.auth nas regras do Firestore.
 */
export async function autenticarSessaoLocalComFirebaseCustomToken(
  usuario: string,
  senha: string
): Promise<ResultadoSessaoCustomToken> {
  try {
    const resp = await fetch('/api/webhooks/admin-session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        usuario: usuario.trim(),
        senha: senha.trim(),
      }),
    });

    const data = (await resp.json()) as {
      ok?: boolean;
      token?: string;
      firebaseCustomToken?: string;
      customTokenDisponivel?: boolean;
      avisoCustomToken?: string;
      error?: string;
    };

    if (!resp.ok || !data?.ok || !data.token) {
      return {
        ok: false,
        firebaseAuthAtivo: false,
        customTokenDisponivel: false,
        error: data?.error ?? 'Não foi possível validar a sessão administrativa no backend.',
      };
    }

    let firebaseAuthAtivo = false;
    let aviso = data.avisoCustomToken;

    if (data.firebaseCustomToken) {
      try {
        const cred = await signInWithCustomToken(auth, data.firebaseCustomToken);
        await cred.user.getIdToken(true);
        firebaseAuthAtivo = true;
      } catch (err) {
        console.warn(
          '[Firebase Auth] Falha ao aplicar signInWithCustomToken no cliente:',
          err instanceof Error ? err.message : err
        );
        aviso =
          'Custom Token emitido pelo servidor, mas não foi possível autenticar no Firebase Auth cliente. Use login com Google Auth.';
      }
    }

    return {
      ok: true,
      token: data.token,
      firebaseAuthAtivo,
      customTokenDisponivel: Boolean(data.customTokenDisponivel),
      ...(aviso ? { aviso } : {}),
    };
  } catch {
    return {
      ok: false,
      firebaseAuthAtivo: false,
      customTokenDisponivel: false,
      error: 'Falha de conexão com o servidor ao emitir Custom Token Firebase Auth.',
    };
  }
}

export async function autenticarAdmin(
  usuario: string,
  senha: string
): Promise<{ ok: boolean; senhaPadraoAtiva: boolean }> {
  const config = await ensureConfiguracaoSistema();
  const senhaHash = await sha256Hex(senha);
  const ok =
    usuario.trim() === config.admin_usuario && senhaHash === config.admin_senha;
  return {
    ok,
    senhaPadraoAtiva: config.senha_padrao_ativa,
  };
}

export async function listarParceirosPaginado(params?: {
  pageSize?: number;
  cursor?: QueryDocumentSnapshot | null;
}): Promise<PaginatedFirestoreResult<ParceiroRecebedor>> {
  const path = 'parceiros_recebedores';
  const pageSize = Math.max(1, Math.min(200, Math.round(params?.pageSize ?? 50)));
  const constraints: QueryConstraint[] = [
    where('codigo_parceiro', '>=', 'PARC-'),
    orderBy('codigo_parceiro', 'asc'),
  ];
  if (params?.cursor) {
    constraints.push(startAfter(params.cursor));
  }
  constraints.push(limit(pageSize + 1));

  try {
    const snap = await getDocs(query(collection(db, path), ...constraints));
    const hasMore = snap.docs.length > pageSize;
    const docsPage = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
    const items = docsPage.map((d) =>
      mapParceiro({ ...d.data(), codigo_parceiro: d.data().codigo_parceiro ?? d.id })
    );
    return {
      items,
      nextCursor: docsPage.length > 0 ? docsPage[docsPage.length - 1] : null,
      hasMore,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function listarTodosParceiros(limiteMax = 300): Promise<ParceiroRecebedor[]> {
  const path = 'parceiros_recebedores';
  const safeLimit = Math.max(1, Math.min(500, Math.round(limiteMax)));
  try {
    const snap = await getDocs(
      query(
        collection(db, path),
        where('codigo_parceiro', '>=', 'PARC-'),
        orderBy('codigo_parceiro', 'asc'),
        limit(safeLimit)
      )
    );
    return snap.docs.map((d) =>
      mapParceiro({ ...d.data(), codigo_parceiro: d.data().codigo_parceiro ?? d.id })
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export function subscribeParceirosTempoReal(
  onData: (parceiros: ParceiroRecebedor[]) => void,
  onError?: (error: unknown) => void,
  limite = 250
): Unsubscribe {
  const path = 'parceiros_recebedores';
  const safeLimit = Math.max(1, Math.min(500, Math.round(limite)));
  const q = query(
    collection(db, path),
    where('codigo_parceiro', '>=', 'PARC-'),
    orderBy('codigo_parceiro', 'asc'),
    limit(safeLimit)
  );

  return onSnapshot(
    q,
    (snap) => {
      const lista = snap.docs.map((d) =>
        mapParceiro({ ...d.data(), codigo_parceiro: d.data().codigo_parceiro ?? d.id })
      );
      onData(lista);
    },
    (error) => {
      if (onError) {
        onError(error);
      } else {
        handleFirestoreError(error, OperationType.LIST, path);
      }
    }
  );
}

function mapTaxaPersonalizadaDoc(
  d: QueryDocumentSnapshot
): TaxaPersonalizadaParceiro {
  const data = d.data();
  return {
    codigo_parceiro: String(data.codigo_parceiro ?? d.id),
    razao_social: String(data.razao_social ?? ''),
    taxa_credito: Number(data.taxa_credito ?? 3.5),
    taxa_debito: Number(data.taxa_debito ?? 3.5),
    taxa_pix: Number(data.taxa_pix ?? 2.5),
    taxa_conversao_pontos: Number(data.taxa_conversao_pontos ?? 1),
    nome_programa_pontos: String(data.nome_programa_pontos ?? ''),
    usa_taxa_padrao: Boolean(data.usa_taxa_padrao),
    ativo: Boolean(data.ativo),
    atualizado_por: String(data.atualizado_por ?? 'sistema'),
    criado_em: parseDate(data.criado_em),
    atualizado_em: parseDate(data.atualizado_em),
  };
}

export async function listarTaxasPersonalizadasPaginado(params?: {
  pageSize?: number;
  cursor?: QueryDocumentSnapshot | null;
}): Promise<PaginatedFirestoreResult<TaxaPersonalizadaParceiro>> {
  const path = 'taxas_personalizadas';
  const pageSize = Math.max(1, Math.min(200, Math.round(params?.pageSize ?? 50)));
  const constraints: QueryConstraint[] = [
    where('codigo_parceiro', '>=', 'PARC-'),
    orderBy('codigo_parceiro', 'asc'),
  ];
  if (params?.cursor) {
    constraints.push(startAfter(params.cursor));
  }
  constraints.push(limit(pageSize + 1));

  try {
    const snap = await getDocs(query(collection(db, path), ...constraints));
    const hasMore = snap.docs.length > pageSize;
    const docsPage = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
    return {
      items: docsPage.map(mapTaxaPersonalizadaDoc),
      nextCursor: docsPage.length > 0 ? docsPage[docsPage.length - 1] : null,
      hasMore,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

async function sincronizarTaxaPersonalizadaParceiro(params: {
  codigo_parceiro: string;
  razao_social: string;
  taxa_credito: number;
  taxa_debito: number;
  taxa_pix: number;
  taxa_conversao_pontos: number;
  nome_programa_pontos: string;
  ativo: boolean;
  ator?: AuditActor;
}): Promise<void> {
  const path = `taxas_personalizadas/${params.codigo_parceiro}`;
  const ref = doc(db, 'taxas_personalizadas', params.codigo_parceiro);
  const ator = params.ator ?? obterAtorAuditoriaAtual();
  const atualizadoPor = (ator.usuario || 'sistema').trim().slice(0, 60) || 'sistema';
  const usaTaxaPadrao = isUsaTaxaPadraoVortex({
    taxa_credito: params.taxa_credito,
    taxa_debito: params.taxa_debito,
    taxa_pix: params.taxa_pix,
    taxa_conversao_pontos: params.taxa_conversao_pontos,
  });

  try {
    const existingSnap = await getDoc(ref);
    if (existingSnap.exists()) {
      await updateDoc(ref, {
        razao_social: params.razao_social.slice(0, 120),
        taxa_credito: Number(params.taxa_credito.toFixed(2)),
        taxa_debito: Number(params.taxa_debito.toFixed(2)),
        taxa_pix: Number(params.taxa_pix.toFixed(2)),
        taxa_conversao_pontos: Number(params.taxa_conversao_pontos.toFixed(2)),
        nome_programa_pontos: params.nome_programa_pontos.slice(0, 80),
        usa_taxa_padrao: usaTaxaPadrao,
        ativo: params.ativo,
        atualizado_por: atualizadoPor,
        atualizado_em: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        codigo_parceiro: params.codigo_parceiro,
        razao_social: params.razao_social.slice(0, 120),
        taxa_credito: Number(params.taxa_credito.toFixed(2)),
        taxa_debito: Number(params.taxa_debito.toFixed(2)),
        taxa_pix: Number(params.taxa_pix.toFixed(2)),
        taxa_conversao_pontos: Number(params.taxa_conversao_pontos.toFixed(2)),
        nome_programa_pontos: params.nome_programa_pontos.slice(0, 80),
        usa_taxa_padrao: usaTaxaPadrao,
        ativo: params.ativo,
        atualizado_por: atualizadoPor,
        criado_em: serverTimestamp(),
        atualizado_em: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function sincronizarTaxasPersonalizadasFaltantes(
  parceiros: ParceiroRecebedor[]
): Promise<number> {
  if (parceiros.length === 0) return 0;
  let sincronizados = 0;
  try {
    const existentesSnap = await getDocs(
      query(
        collection(db, 'taxas_personalizadas'),
        where('codigo_parceiro', '>=', 'PARC-'),
        limit(500)
      )
    );
    const existentesIds = new Set(existentesSnap.docs.map((d) => d.id));
    for (const p of parceiros) {
      if (existentesIds.has(p.codigo_parceiro)) continue;
      await sincronizarTaxaPersonalizadaParceiro({
        codigo_parceiro: p.codigo_parceiro,
        razao_social: p.razao_social,
        taxa_credito: p.taxa_credito,
        taxa_debito: p.taxa_debito,
        taxa_pix: p.taxa_pix,
        taxa_conversao_pontos: p.taxa_conversao_pontos,
        nome_programa_pontos: p.nome_programa_pontos,
        ativo: p.ativo,
      });
      sincronizados += 1;
    }
    return sincronizados;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'taxas_personalizadas');
  }
}

function validarParceiroInput(input: ParceiroInput) {
  const razaoSocial = input.razao_social.trim().slice(0, 120);
  const cnpj = formatCpfCnpj(input.cnpj);
  const contato = input.contato.trim().slice(0, 80);
  const email = input.email.trim().toLowerCase().slice(0, 120);
  const logoUrl = sanitizePartnerLogoUrl(input.logo_url);
  const nomePrograma = (input.nome_programa_pontos ?? '').trim().slice(0, 80);
  const taxaConversaoRaw =
    input.taxa_conversao_pontos ?? DEFAULT_TAXA_CONVERSAO_PONTOS;

  if (razaoSocial.length < 3) {
    throw new ValidationError('Informe a Razão Social (mínimo de 3 caracteres).');
  }
  if (!isValidCpfCnpjFormat(cnpj) || cnpj.replace(/\D/g, '').length !== 14) {
    throw new ValidationError('Informe um CNPJ válido com 14 dígitos.');
  }
  if (contato.length < 3) {
    throw new ValidationError('Informe o nome ou telefone de contato.');
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new ValidationError('Informe um e-mail válido.');
  }
  for (const [nomeTaxa, valorTaxa] of [
    ['Crédito', input.taxa_credito],
    ['Débito', input.taxa_debito],
    ['Pix', input.taxa_pix],
  ] as const) {
    if (!Number.isFinite(valorTaxa) || valorTaxa < 0 || valorTaxa > 30) {
      throw new ValidationError(`A taxa de ${nomeTaxa} deve estar entre 0% e 30%.`);
    }
  }
  if (
    !Number.isFinite(taxaConversaoRaw) ||
    taxaConversaoRaw < 0.1 ||
    taxaConversaoRaw > 1000
  ) {
    throw new ValidationError(
      'A taxa de conversão de pontos deve estar entre 0,1 e 1.000 pontos por R$ 1,00.'
    );
  }

  return {
    razao_social: razaoSocial,
    cnpj,
    contato,
    email,
    taxa_credito: Number(input.taxa_credito.toFixed(2)),
    taxa_debito: Number(input.taxa_debito.toFixed(2)),
    taxa_pix: Number(input.taxa_pix.toFixed(2)),
    logo_url: logoUrl,
    taxa_conversao_pontos: Number(taxaConversaoRaw.toFixed(2)),
    nome_programa_pontos: nomePrograma,
  };
}

export async function criarParceiro(
  input: ParceiroInput,
  ator?: AuditActor
): Promise<ParceiroRecebedor> {
  const valid = validarParceiroInput(input);
  const counterRef = doc(db, 'contadores', 'parceiros_recebedores');
  const atorEfetivo = ator ?? obterAtorAuditoriaAtual();
  const atualizadoPor = (atorEfetivo.usuario || 'admin').trim().slice(0, 60) || 'admin';
  let codigo = '';

  try {
    codigo = await runTransaction(db, async (tx) => {
      const counterSnap = await tx.get(counterRef);
      const current = counterSnap.exists()
        ? Number(counterSnap.data().ultimo_numero ?? 0)
        : 0;
      const next = current + 1;
      const code = `PARC-${String(next).padStart(4, '0')}`;

      tx.set(counterRef, {
        ultimo_numero: next,
        atualizado_em: serverTimestamp(),
      });

      tx.set(doc(db, 'parceiros_recebedores', code), {
        codigo_parceiro: code,
        ...valid,
        ativo: true,
        data_cadastro: serverTimestamp(),
      });

      tx.set(doc(db, 'taxas_personalizadas', code), {
        codigo_parceiro: code,
        razao_social: valid.razao_social,
        taxa_credito: valid.taxa_credito,
        taxa_debito: valid.taxa_debito,
        taxa_pix: valid.taxa_pix,
        taxa_conversao_pontos: valid.taxa_conversao_pontos,
        nome_programa_pontos: valid.nome_programa_pontos,
        usa_taxa_padrao: isUsaTaxaPadraoVortex(valid),
        ativo: true,
        atualizado_por: atualizadoPor,
        criado_em: serverTimestamp(),
        atualizado_em: serverTimestamp(),
      });

      return code;
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'parceiros_recebedores');
  }

  await registrarAuditLog({
    acao: 'parceiro_criado',
    categoria: 'parceiros',
    entidade: 'parceiros_recebedores',
    entidade_id: codigo,
    descricao: `Parceiro ${codigo} (${valid.razao_social}) cadastrado.`,
    detalhes: {
      ...valid,
      logo_url: valid.logo_url ? '[logo configurado]' : '',
    },
    ator,
  });

  return {
    codigo_parceiro: codigo,
    ...valid,
    ativo: true,
    data_cadastro: new Date(),
  };
}

export async function atualizarParceiro(
  codigoParceiro: string,
  input: ParceiroInput & { ativo: boolean },
  ator?: AuditActor
): Promise<void> {
  const valid = validarParceiroInput(input);
  const path = `parceiros_recebedores/${codigoParceiro}`;
  try {
    await updateDoc(doc(db, 'parceiros_recebedores', codigoParceiro), {
      ...valid,
      ativo: input.ativo,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  await sincronizarTaxaPersonalizadaParceiro({
    codigo_parceiro: codigoParceiro,
    razao_social: valid.razao_social,
    taxa_credito: valid.taxa_credito,
    taxa_debito: valid.taxa_debito,
    taxa_pix: valid.taxa_pix,
    taxa_conversao_pontos: valid.taxa_conversao_pontos,
    nome_programa_pontos: valid.nome_programa_pontos,
    ativo: input.ativo,
    ator,
  });

  await registrarAuditLog({
    acao: 'parceiro_editado',
    categoria: 'parceiros',
    entidade: 'parceiros_recebedores',
    entidade_id: codigoParceiro,
    descricao: `Dados e taxas do parceiro ${codigoParceiro} (${valid.razao_social}) atualizados.`,
    detalhes: {
      ...valid,
      logo_url: valid.logo_url ? '[logo configurado]' : '',
      ativo: input.ativo,
    },
    ator,
  });
}

export async function atualizarConfiguracoesParceiro(
  codigoParceiro: string,
  config: ParceiroConfiguracaoInput,
  ator?: AuditActor
): Promise<ParceiroRecebedor> {
  const logoUrl = sanitizePartnerLogoUrl(config.logo_url);
  const nomePrograma = config.nome_programa_pontos.trim().slice(0, 80);
  const taxaConversao = config.taxa_conversao_pontos;

  for (const [nomeTaxa, valorTaxa] of [
    ['Crédito', config.taxa_credito],
    ['Débito', config.taxa_debito],
    ['Pix', config.taxa_pix],
  ] as const) {
    if (!Number.isFinite(valorTaxa) || valorTaxa < 0 || valorTaxa > 30) {
      throw new ValidationError(`A taxa Vortex de ${nomeTaxa} deve estar entre 0% e 30%.`);
    }
  }
  if (
    !Number.isFinite(taxaConversao) ||
    taxaConversao < 0.1 ||
    taxaConversao > 1000
  ) {
    throw new ValidationError(
      'A taxa de conversão de pontos deve estar entre 0,1 e 1.000 pontos por R$ 1,00.'
    );
  }

  const payload = {
    logo_url: logoUrl,
    nome_programa_pontos: nomePrograma,
    taxa_conversao_pontos: Number(taxaConversao.toFixed(2)),
    taxa_credito: Number(config.taxa_credito.toFixed(2)),
    taxa_debito: Number(config.taxa_debito.toFixed(2)),
    taxa_pix: Number(config.taxa_pix.toFixed(2)),
  };

  const path = `parceiros_recebedores/${codigoParceiro}`;
  const docRef = doc(db, 'parceiros_recebedores', codigoParceiro);
  try {
    await updateDoc(docRef, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  let snap;
  try {
    snap = await getDoc(docRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
  if (!snap.exists()) {
    throw new ValidationError(`Parceiro ${codigoParceiro} não encontrado.`);
  }
  const parceiroAtualizado = mapParceiro({ ...snap.data(), codigo_parceiro: snap.id });

  await sincronizarTaxaPersonalizadaParceiro({
    codigo_parceiro: codigoParceiro,
    razao_social: parceiroAtualizado.razao_social,
    taxa_credito: payload.taxa_credito,
    taxa_debito: payload.taxa_debito,
    taxa_pix: payload.taxa_pix,
    taxa_conversao_pontos: payload.taxa_conversao_pontos,
    nome_programa_pontos: payload.nome_programa_pontos,
    ativo: parceiroAtualizado.ativo,
    ator,
  });

  await registrarAuditLog({
    acao: 'parceiro_config_atualizada',
    categoria: 'parceiros',
    entidade: 'parceiros_recebedores',
    entidade_id: codigoParceiro,
    descricao: `Configurações do programa de pontos e taxas Vortex atualizadas para ${codigoParceiro}.`,
    detalhes: {
      taxa_credito: payload.taxa_credito,
      taxa_debito: payload.taxa_debito,
      taxa_pix: payload.taxa_pix,
      taxa_conversao_pontos: payload.taxa_conversao_pontos,
      nome_programa_pontos: payload.nome_programa_pontos,
      logo_configurado: Boolean(payload.logo_url),
    },
    ator,
  });

  return parceiroAtualizado;
}

export async function atualizarParceiroIndicadorDoCliente(
  codigoUsuario: string,
  codigoParceiroRaw: string,
  ator?: AuditActor
): Promise<ClientePagador> {
  const atualizado = await vincularParceiroIndicadorCliente(
    codigoUsuario,
    codigoParceiroRaw
  );

  await registrarAuditLog({
    acao: 'cliente_parceiro_indicador_atualizado',
    categoria: 'parceiros',
    entidade: 'clientes_pagadores',
    entidade_id: atualizado.codigo_usuario,
    descricao: atualizado.codigo_parceiro_indicador
      ? `Cliente ${atualizado.codigo_usuario} vinculado ao parceiro indicador ${atualizado.codigo_parceiro_indicador}.`
      : `Vínculo de parceiro indicador removido do cliente ${atualizado.codigo_usuario}.`,
    detalhes: {
      codigo_usuario: atualizado.codigo_usuario,
      codigo_parceiro_indicador: atualizado.codigo_parceiro_indicador,
    },
    ator,
  });

  return atualizado;
}

export async function alternarStatusParceiro(
  parceiro: ParceiroRecebedor,
  ator?: AuditActor
): Promise<void> {
  const path = `parceiros_recebedores/${parceiro.codigo_parceiro}`;
  const novoStatus = !parceiro.ativo;
  try {
    await updateDoc(doc(db, 'parceiros_recebedores', parceiro.codigo_parceiro), {
      ativo: novoStatus,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  await sincronizarTaxaPersonalizadaParceiro({
    codigo_parceiro: parceiro.codigo_parceiro,
    razao_social: parceiro.razao_social,
    taxa_credito: parceiro.taxa_credito,
    taxa_debito: parceiro.taxa_debito,
    taxa_pix: parceiro.taxa_pix,
    taxa_conversao_pontos: parceiro.taxa_conversao_pontos,
    nome_programa_pontos: parceiro.nome_programa_pontos,
    ativo: novoStatus,
    ator,
  });

  await registrarAuditLog({
    acao: 'parceiro_status_alterado',
    categoria: 'parceiros',
    entidade: 'parceiros_recebedores',
    entidade_id: parceiro.codigo_parceiro,
    descricao: `Parceiro ${parceiro.codigo_parceiro} (${parceiro.razao_social}) ${
      novoStatus ? 'reativado' : 'inativado'
    }.`,
    detalhes: {
      ativo_anterior: parceiro.ativo,
      ativo_novo: novoStatus,
    },
    ator,
  });
}

export interface AtualizarTaxasLoteInput {
  codigosParceiros: string[];
  atualizarConversaoPontos: boolean;
  taxa_conversao_pontos?: number;
  atualizarTaxasVortex: boolean;
  taxa_credito?: number;
  taxa_debito?: number;
  taxa_pix?: number;
  ator?: AuditActor;
}

export interface OperacaoLoteResultado {
  atualizados: number;
  codigos: string[];
}

export type CanalComunicadoParceiros = 'email' | 'push' | 'ambos';
export type StatusEmailComunicado =
  | 'nao_aplicavel'
  | 'enviado'
  | 'registrado_sem_smtp'
  | 'erro';

export interface ComunicadoGrupoParceiros {
  id: string;
  titulo: string;
  mensagem: string;
  canal: CanalComunicadoParceiros;
  codigos_parceiros: string[];
  qtd_parceiros: number;
  destinatarios_resumo: string;
  status_email: StatusEmailComunicado;
  status_push: PushStatusFcm | 'nao_aplicavel' | 'erro';
  enviado_por: string;
  criado_em: Date | null;
}

export interface EnviarComunicadoGrupoInput {
  parceiros: ParceiroRecebedor[];
  titulo: string;
  mensagem: string;
  canal: CanalComunicadoParceiros;
  adminApiToken?: string | null;
  ator?: AuditActor;
}

export interface EnviarComunicadoGrupoResultado {
  comunicado: ComunicadoGrupoParceiros;
  feedbackEmail: string;
  enviadosSmtpCount: number;
}

export async function atualizarTaxasParceirosEmLote(
  input: AtualizarTaxasLoteInput
): Promise<OperacaoLoteResultado> {
  const codigosUnicos = Array.from(
    new Set(
      input.codigosParceiros
        .map((c) => c.trim().toUpperCase())
        .filter((c) => /^PARC-\d{4}$/.test(c))
    )
  );

  if (codigosUnicos.length === 0) {
    throw new ValidationError('Selecione ao menos um parceiro válido.');
  }

  if (!input.atualizarConversaoPontos && !input.atualizarTaxasVortex) {
    throw new ValidationError(
      'Marque ao menos um bloco de taxa para atualizar em lote (conversão de pontos ou taxas Vortex).'
    );
  }

  let taxaConversaoLimpa: number | undefined;
  if (input.atualizarConversaoPontos) {
    const val = Number(input.taxa_conversao_pontos);
    if (!Number.isFinite(val) || val < 0.1 || val > 1000) {
      throw new ValidationError(
        'A taxa de conversão de pontos deve estar entre 0,1 e 1.000 pontos por R$ 1,00.'
      );
    }
    taxaConversaoLimpa = Number(val.toFixed(2));
  }

  let taxaCredLimpa: number | undefined;
  let taxaDebLimpa: number | undefined;
  let taxaPixLimpa: number | undefined;
  if (input.atualizarTaxasVortex) {
    taxaCredLimpa = Number(input.taxa_credito);
    taxaDebLimpa = Number(input.taxa_debito);
    taxaPixLimpa = Number(input.taxa_pix);
    for (const [nome, valor] of [
      ['Crédito', taxaCredLimpa],
      ['Débito', taxaDebLimpa],
      ['Pix', taxaPixLimpa],
    ] as const) {
      if (!Number.isFinite(valor) || valor < 0 || valor > 30) {
        throw new ValidationError(`A taxa Vortex de ${nome} deve estar entre 0% e 30%.`);
      }
    }
    taxaCredLimpa = Number(taxaCredLimpa.toFixed(2));
    taxaDebLimpa = Number(taxaDebLimpa.toFixed(2));
    taxaPixLimpa = Number(taxaPixLimpa.toFixed(2));
  }

  const ator = input.ator ?? obterAtorAuditoriaAtual();
  const atualizadoPor = (ator.usuario || 'admin').trim().slice(0, 60) || 'admin';
  const atualizadosCodigos: string[] = [];

  // Firestore writeBatch comporta até 500 operações (2 docs/parceiro => chunks de 200)
  for (let i = 0; i < codigosUnicos.length; i += 200) {
    const chunkCodes = codigosUnicos.slice(i, i + 200);
    const batch = writeBatch(db);
    let opsNaBatch = 0;

    for (let j = 0; j < chunkCodes.length; j += 25) {
      const subChunk = chunkCodes.slice(j, j + 25);
      const reads = await Promise.all(
        subChunk.map(async (codigo) => {
          try {
            const [parcSnap, taxaSnap] = await Promise.all([
              getDoc(doc(db, 'parceiros_recebedores', codigo)),
              getDoc(doc(db, 'taxas_personalizadas', codigo)),
            ]);
            return { codigo, parcSnap, taxaSnap };
          } catch (error) {
            handleFirestoreError(error, OperationType.GET, `parceiros_recebedores/${codigo}`);
          }
        })
      );

      for (const { codigo, parcSnap, taxaSnap } of reads) {
        if (!parcSnap.exists()) continue;
        const atual = mapParceiro({ ...parcSnap.data(), codigo_parceiro: parcSnap.id });

        const finalCred =
          input.atualizarTaxasVortex && taxaCredLimpa !== undefined
            ? taxaCredLimpa
            : atual.taxa_credito;
        const finalDeb =
          input.atualizarTaxasVortex && taxaDebLimpa !== undefined
            ? taxaDebLimpa
            : atual.taxa_debito;
        const finalPix =
          input.atualizarTaxasVortex && taxaPixLimpa !== undefined
            ? taxaPixLimpa
            : atual.taxa_pix;
        const finalConv =
          input.atualizarConversaoPontos && taxaConversaoLimpa !== undefined
            ? taxaConversaoLimpa
            : atual.taxa_conversao_pontos;

        const parceiroPatch: Record<string, number> = {};
        if (input.atualizarConversaoPontos && taxaConversaoLimpa !== undefined) {
          parceiroPatch.taxa_conversao_pontos = taxaConversaoLimpa;
        }
        if (input.atualizarTaxasVortex) {
          parceiroPatch.taxa_credito = finalCred;
          parceiroPatch.taxa_debito = finalDeb;
          parceiroPatch.taxa_pix = finalPix;
        }

        batch.update(doc(db, 'parceiros_recebedores', codigo), parceiroPatch);

        const taxaRef = doc(db, 'taxas_personalizadas', codigo);
        const usaPadrao = isUsaTaxaPadraoVortex({
          taxa_credito: finalCred,
          taxa_debito: finalDeb,
          taxa_pix: finalPix,
          taxa_conversao_pontos: finalConv,
        });

        if (taxaSnap.exists()) {
          batch.update(taxaRef, {
            razao_social: atual.razao_social.slice(0, 120),
            taxa_credito: finalCred,
            taxa_debito: finalDeb,
            taxa_pix: finalPix,
            taxa_conversao_pontos: finalConv,
            nome_programa_pontos: atual.nome_programa_pontos.slice(0, 80),
            usa_taxa_padrao: usaPadrao,
            ativo: atual.ativo,
            atualizado_por: atualizadoPor,
            atualizado_em: serverTimestamp(),
          });
        } else {
          batch.set(taxaRef, {
            codigo_parceiro: codigo,
            razao_social: atual.razao_social.slice(0, 120),
            taxa_credito: finalCred,
            taxa_debito: finalDeb,
            taxa_pix: finalPix,
            taxa_conversao_pontos: finalConv,
            nome_programa_pontos: atual.nome_programa_pontos.slice(0, 80),
            usa_taxa_padrao: usaPadrao,
            ativo: atual.ativo,
            atualizado_por: atualizadoPor,
            criado_em: serverTimestamp(),
            atualizado_em: serverTimestamp(),
          });
        }

        atualizadosCodigos.push(codigo);
        opsNaBatch += 2;
      }
    }

    if (opsNaBatch > 0) {
      try {
        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, 'parceiros_recebedores');
      }
    }
  }

  if (atualizadosCodigos.length === 0) {
    throw new ValidationError('Nenhum dos parceiros selecionados foi encontrado no Firestore.');
  }

  await registrarAuditLog({
    acao: 'parceiros_taxas_lote',
    categoria: 'parceiros',
    entidade: 'parceiros_recebedores',
    entidade_id:
      atualizadosCodigos.length === 1
        ? atualizadosCodigos[0]
        : `LOTE-${atualizadosCodigos.length}`,
    descricao: `Taxas atualizadas em lote para ${atualizadosCodigos.length} parceiro(s).`,
    detalhes: {
      total_atualizados: atualizadosCodigos.length,
      codigos_amostra: atualizadosCodigos.slice(0, 30),
      taxa_conversao_pontos:
        input.atualizarConversaoPontos && taxaConversaoLimpa !== undefined
          ? taxaConversaoLimpa
          : 'mantida',
      taxas_vortex: input.atualizarTaxasVortex
        ? {
            credito: taxaCredLimpa,
            debito: taxaDebLimpa,
            pix: taxaPixLimpa,
          }
        : 'mantidas',
    },
    ator,
  });

  return {
    atualizados: atualizadosCodigos.length,
    codigos: atualizadosCodigos,
  };
}

export async function alternarStatusParceirosEmLote(params: {
  parceiros: ParceiroRecebedor[];
  ativo: boolean;
  ator?: AuditActor;
}): Promise<OperacaoLoteResultado> {
  const mapaUnicos = new Map<string, ParceiroRecebedor>();
  for (const p of params.parceiros) {
    if (/^PARC-\d{4}$/.test(p.codigo_parceiro)) {
      mapaUnicos.set(p.codigo_parceiro, p);
    }
  }

  const elegiveis = Array.from(mapaUnicos.values()).filter(
    (p) => p.ativo !== params.ativo
  );
  if (elegiveis.length === 0) {
    return { atualizados: 0, codigos: [] };
  }

  const ator = params.ator ?? obterAtorAuditoriaAtual();
  const atualizadoPor = (ator.usuario || 'admin').trim().slice(0, 60) || 'admin';
  const atualizadosCodigos: string[] = [];

  for (let i = 0; i < elegiveis.length; i += 200) {
    const chunk = elegiveis.slice(i, i + 200);
    const batch = writeBatch(db);

    for (let j = 0; j < chunk.length; j += 25) {
      const subChunk = chunk.slice(j, j + 25);
      const taxaSnaps = await Promise.all(
        subChunk.map(async (p) => {
          try {
            const taxaSnap = await getDoc(doc(db, 'taxas_personalizadas', p.codigo_parceiro));
            return { parceiro: p, taxaSnap };
          } catch (error) {
            handleFirestoreError(
              error,
              OperationType.GET,
              `taxas_personalizadas/${p.codigo_parceiro}`
            );
          }
        })
      );

      for (const { parceiro: p, taxaSnap } of taxaSnaps) {
        batch.update(doc(db, 'parceiros_recebedores', p.codigo_parceiro), {
          ativo: params.ativo,
        });

        const taxaRef = doc(db, 'taxas_personalizadas', p.codigo_parceiro);
        const usaPadrao = isUsaTaxaPadraoVortex(p);

        if (taxaSnap.exists()) {
          batch.update(taxaRef, {
            razao_social: p.razao_social.slice(0, 120),
            taxa_credito: Number(p.taxa_credito.toFixed(2)),
            taxa_debito: Number(p.taxa_debito.toFixed(2)),
            taxa_pix: Number(p.taxa_pix.toFixed(2)),
            taxa_conversao_pontos: Number(p.taxa_conversao_pontos.toFixed(2)),
            nome_programa_pontos: p.nome_programa_pontos.slice(0, 80),
            usa_taxa_padrao: usaPadrao,
            ativo: params.ativo,
            atualizado_por: atualizadoPor,
            atualizado_em: serverTimestamp(),
          });
        } else {
          batch.set(taxaRef, {
            codigo_parceiro: p.codigo_parceiro,
            razao_social: p.razao_social.slice(0, 120),
            taxa_credito: Number(p.taxa_credito.toFixed(2)),
            taxa_debito: Number(p.taxa_debito.toFixed(2)),
            taxa_pix: Number(p.taxa_pix.toFixed(2)),
            taxa_conversao_pontos: Number(p.taxa_conversao_pontos.toFixed(2)),
            nome_programa_pontos: p.nome_programa_pontos.slice(0, 80),
            usa_taxa_padrao: usaPadrao,
            ativo: params.ativo,
            atualizado_por: atualizadoPor,
            criado_em: serverTimestamp(),
            atualizado_em: serverTimestamp(),
          });
        }

        atualizadosCodigos.push(p.codigo_parceiro);
      }
    }

    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'parceiros_recebedores');
    }
  }

  await registrarAuditLog({
    acao: 'parceiros_status_lote',
    categoria: 'parceiros',
    entidade: 'parceiros_recebedores',
    entidade_id:
      atualizadosCodigos.length === 1
        ? atualizadosCodigos[0]
        : `LOTE-${atualizadosCodigos.length}`,
    descricao: `${atualizadosCodigos.length} parceiro(s) ${
      params.ativo ? 'reativado(s)' : 'inativado(s)'
    } em lote.`,
    detalhes: {
      ativo_novo: params.ativo,
      total_atualizados: atualizadosCodigos.length,
      codigos_amostra: atualizadosCodigos.slice(0, 30),
    },
    ator,
  });

  return {
    atualizados: atualizadosCodigos.length,
    codigos: atualizadosCodigos,
  };
}

export async function listarComunicadosParceiros(
  limite = 20
): Promise<ComunicadoGrupoParceiros[]> {
  const path = 'comunicados_parceiros';
  const safeLimit = Math.max(1, Math.min(100, Math.round(limite)));
  try {
    const snap = await getDocs(
      query(
        collection(db, path),
        where('criado_em', '>=', Timestamp.fromMillis(0)),
        orderBy('criado_em', 'desc'),
        limit(safeLimit)
      )
    );
    return snap.docs.map((d) => {
      const data = d.data();
      const codigos = Array.isArray(data.codigos_parceiros)
        ? data.codigos_parceiros.map((c) => String(c))
        : [];
      return {
        id: String(data.id ?? d.id),
        titulo: String(data.titulo ?? ''),
        mensagem: String(data.mensagem ?? ''),
        canal: (data.canal as CanalComunicadoParceiros) ?? 'ambos',
        codigos_parceiros: codigos,
        qtd_parceiros: Number(data.qtd_parceiros ?? codigos.length),
        destinatarios_resumo: String(data.destinatarios_resumo ?? ''),
        status_email: (data.status_email as StatusEmailComunicado) ?? 'nao_aplicavel',
        status_push: (data.status_push as ComunicadoGrupoParceiros['status_push']) ?? 'nao_aplicavel',
        enviado_por: String(data.enviado_por ?? 'admin'),
        criado_em: parseDate(data.criado_em),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function enviarNotificacaoGrupoParceiros(
  input: EnviarComunicadoGrupoInput
): Promise<EnviarComunicadoGrupoResultado> {
  const codigos = Array.from(
    new Set(
      input.parceiros
        .map((p) => p.codigo_parceiro.trim().toUpperCase())
        .filter((c) => /^PARC-\d{4}$/.test(c))
    )
  ).slice(0, 200);

  if (codigos.length === 0) {
    throw new ValidationError('Selecione ao menos 1 parceiro (máx. 200 por envio).');
  }

  const titulo = input.titulo.trim().slice(0, 120);
  const mensagem = input.mensagem.trim().slice(0, 1000);
  if (titulo.length < 3) {
    throw new ValidationError('Informe um título ou assunto com ao menos 3 caracteres.');
  }
  if (mensagem.length < 5) {
    throw new ValidationError('Informe a mensagem do comunicado com ao menos 5 caracteres.');
  }

  const ator = input.ator ?? obterAtorAuditoriaAtual();
  const enviadoPor = (ator.usuario || 'admin').trim().slice(0, 60) || 'admin';
  const emailsSelecionados = Array.from(
    new Set(
      input.parceiros
        .map((p) => p.email.trim().toLowerCase())
        .filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e))
    )
  );
  let destinatariosResumo = emailsSelecionados.join(', ').slice(0, 600);

  let statusEmail: StatusEmailComunicado = 'nao_aplicavel';
  let feedbackEmail = '';
  let enviadosSmtpCount = 0;

  if (input.canal === 'email' || input.canal === 'ambos') {
    if (!input.adminApiToken) {
      throw new ValidationError(
        'Sessão administrativa para disparo de e-mail ainda não está ativa. Recarregue o login administrativo se o problema persistir.'
      );
    }

    try {
      const resp = await fetch('/api/alerts/notify-partners-group', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${input.adminApiToken}`,
        },
        body: JSON.stringify({
          codigosParceiros: codigos,
          titulo,
          mensagem,
          canal: input.canal,
          enviadoPor,
        }),
      });
      const json = (await resp.json()) as {
        ok?: boolean;
        statusEmail?: StatusEmailComunicado;
        destinatariosResumo?: string;
        enviadosCount?: number;
        message?: string;
        error?: string;
      };
      if (!resp.ok || !json.ok) {
        throw new ValidationError(
          json.error || 'Falha ao acionar o serviço de envio de e-mail em grupo.'
        );
      }
      statusEmail = json.statusEmail ?? 'registrado_sem_smtp';
      if (json.destinatariosResumo) {
        destinatariosResumo = json.destinatariosResumo.slice(0, 600);
      }
      enviadosSmtpCount = Number(json.enviadosCount ?? 0);
      feedbackEmail = json.message ?? '';
    } catch (error) {
      if (error instanceof ValidationError) throw error;
      statusEmail = 'erro';
      feedbackEmail = 'Não foi possível contactar o servidor de envio de e-mail.';
    }
  }

  let statusPush: ComunicadoGrupoParceiros['status_push'] = 'nao_aplicavel';
  if (input.canal === 'push' || input.canal === 'ambos') {
    try {
      const resumoParceiros =
        codigos.length <= 4 ? codigos.join(', ') : `${codigos.slice(0, 3).join(', ')} +${codigos.length - 3}`;
      statusPush = await emitirPushComunicadoParceirosClient({
        titulo: `${titulo} (${codigos.length} parceiro(s))`.slice(0, 120),
        mensagem: `[${resumoParceiros}] ${mensagem}`.slice(0, 400),
        qtdParceiros: codigos.length,
        adminApiToken: input.adminApiToken,
      });
    } catch {
      statusPush = 'erro';
    }
  }

  const comunicadoId = `COM-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;
  const path = `comunicados_parceiros/${comunicadoId}`;
  try {
    await setDoc(doc(db, 'comunicados_parceiros', comunicadoId), {
      id: comunicadoId,
      titulo,
      mensagem,
      canal: input.canal,
      codigos_parceiros: codigos,
      qtd_parceiros: codigos.length,
      destinatarios_resumo: destinatariosResumo,
      status_email: statusEmail,
      status_push: statusPush,
      enviado_por: enviadoPor,
      criado_em: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }

  await registrarAuditLog({
    acao: 'parceiros_notificacao_grupo',
    categoria: 'parceiros',
    entidade: 'comunicados_parceiros',
    entidade_id: comunicadoId,
    descricao: `Comunicado "${titulo}" enviado para ${codigos.length} parceiro(s) via ${input.canal}.`,
    detalhes: {
      canal: input.canal,
      qtd_parceiros: codigos.length,
      codigos_amostra: codigos.slice(0, 30),
      status_email: statusEmail,
      status_push: statusPush,
    },
    ator,
  });

  return {
    comunicado: {
      id: comunicadoId,
      titulo,
      mensagem,
      canal: input.canal,
      codigos_parceiros: codigos,
      qtd_parceiros: codigos.length,
      destinatarios_resumo: destinatariosResumo,
      status_email: statusEmail,
      status_push: statusPush,
      enviado_por: enviadoPor,
      criado_em: new Date(),
    },
    feedbackEmail,
    enviadosSmtpCount,
  };
}

function mapClienteDoc(d: QueryDocumentSnapshot): ClientePagador {
  const data = d.data();
  return {
    codigo_usuario: String(data.codigo_usuario ?? d.id),
    nome: String(data.nome ?? ''),
    cpf_cnpj: String(data.cpf_cnpj ?? ''),
    email: String(data.email ?? ''),
    telefone: String(data.telefone ?? ''),
    codigo_parceiro_indicador: String(data.codigo_parceiro_indicador ?? ''),
    data_cadastro: parseDate(data.data_cadastro),
    ultimo_acesso: parseDate(data.ultimo_acesso),
  };
}

export async function listarClientesPaginado(params?: {
  pageSize?: number;
  cursor?: QueryDocumentSnapshot | null;
}): Promise<PaginatedFirestoreResult<ClientePagador>> {
  const path = 'clientes_pagadores';
  const pageSize = Math.max(1, Math.min(200, Math.round(params?.pageSize ?? 100)));
  const constraints: QueryConstraint[] = [
    where('codigo_usuario', '>=', 'VTX-'),
    orderBy('codigo_usuario', 'desc'),
  ];
  if (params?.cursor) {
    constraints.push(startAfter(params.cursor));
  }
  constraints.push(limit(pageSize + 1));

  try {
    const snap = await getDocs(query(collection(db, path), ...constraints));
    const hasMore = snap.docs.length > pageSize;
    const docsPage = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
    return {
      items: docsPage.map(mapClienteDoc),
      nextCursor: docsPage.length > 0 ? docsPage[docsPage.length - 1] : null,
      hasMore,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function listarTodosClientes(limiteMax = 500): Promise<ClientePagador[]> {
  const path = 'clientes_pagadores';
  const safeLimit = Math.max(1, Math.min(1000, Math.round(limiteMax)));
  try {
    const snap = await getDocs(
      query(
        collection(db, path),
        where('codigo_usuario', '>=', 'VTX-'),
        orderBy('codigo_usuario', 'desc'),
        limit(safeLimit)
      )
    );
    return snap.docs.map(mapClienteDoc);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

function mapTransacaoDoc(d: QueryDocumentSnapshot): Transacao {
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
    finalidade: (data.finalidade as Transacao['finalidade']) ?? 'pagamento_produto',
    pontos_comprados: Number(data.pontos_comprados ?? 0),
    status: (data.status as StatusTransacao) ?? 'pendente',
    data: parseDate(data.data),
    comprovante_url: String(data.comprovante_url ?? ''),
    codigo_autorizacao: String(data.codigo_autorizacao ?? ''),
  };
}

export async function listarTransacoesPaginado(params?: {
  pageSize?: number;
  cursor?: QueryDocumentSnapshot | null;
}): Promise<PaginatedFirestoreResult<Transacao>> {
  const path = 'transacoes';
  const pageSize = Math.max(1, Math.min(300, Math.round(params?.pageSize ?? 150)));
  const constraints: QueryConstraint[] = [
    where('data', '>=', Timestamp.fromMillis(0)),
    orderBy('data', 'desc'),
  ];
  if (params?.cursor) {
    constraints.push(startAfter(params.cursor));
  }
  constraints.push(limit(pageSize + 1));

  try {
    const snap = await getDocs(query(collection(db, path), ...constraints));
    const hasMore = snap.docs.length > pageSize;
    const docsPage = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
    return {
      items: docsPage.map(mapTransacaoDoc),
      nextCursor: docsPage.length > 0 ? docsPage[docsPage.length - 1] : null,
      hasMore,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function listarTodasTransacoes(limiteMax = 500): Promise<Transacao[]> {
  const path = 'transacoes';
  const safeLimit = Math.max(1, Math.min(1000, Math.round(limiteMax)));
  try {
    const snap = await getDocs(
      query(
        collection(db, path),
        where('data', '>=', Timestamp.fromMillis(0)),
        orderBy('data', 'desc'),
        limit(safeLimit)
      )
    );
    return snap.docs.map(mapTransacaoDoc);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export function subscribeTransacoesTempoReal(
  onData: (transacoes: Transacao[]) => void,
  onError?: (error: unknown) => void,
  limite = 250
): Unsubscribe {
  const path = 'transacoes';
  const safeLimit = Math.max(1, Math.min(500, Math.round(limite)));
  const q = query(
    collection(db, path),
    where('data', '>=', Timestamp.fromMillis(0)),
    orderBy('data', 'desc'),
    limit(safeLimit)
  );

  return onSnapshot(
    q,
    (snap) => {
      onData(snap.docs.map(mapTransacaoDoc));
    },
    (error) => {
      if (onError) {
        onError(error);
      } else {
        handleFirestoreError(error, OperationType.LIST, path);
      }
    }
  );
}

export async function atualizarStatusTransacao(
  transacaoId: string,
  status: StatusTransacao,
  codigoAutorizacao: string,
  statusAnterior?: StatusTransacao,
  ator?: AuditActor,
  adminApiToken?: string | null
): Promise<void> {
  const path = `transacoes/${transacaoId}`;
  const authLimpo = codigoAutorizacao.trim().slice(0, 80);
  try {
    await updateDoc(doc(db, 'transacoes', transacaoId), {
      status,
      codigo_autorizacao: authLimpo,
      comprovante_url: status === 'aprovada' ? `#comprovante/${transacaoId}` : '',
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  await registrarAuditLog({
    acao: 'transacao_status_atualizado',
    categoria: 'transacoes',
    entidade: 'transacoes',
    entidade_id: transacaoId,
    descricao: statusAnterior
      ? `Status da transação ${transacaoId} alterado de "${statusAnterior}" para "${status}".`
      : `Status da transação ${transacaoId} atualizado para "${status}".`,
    detalhes: {
      status_anterior: statusAnterior ?? null,
      status_novo: status,
      codigo_autorizacao: authLimpo,
    },
    ator,
  });

  if (status === 'aprovada' && statusAnterior !== 'aprovada') {
    try {
      const trxSnap = await getDoc(doc(db, 'transacoes', transacaoId));
      if (trxSnap.exists()) {
        const data = trxSnap.data();
        await emitirNotificacoesTransacaoAprovadaClient(
          {
            id: String(data.id ?? transacaoId),
            codigo_usuario: String(data.codigo_usuario ?? ''),
            nome_parceiro: String(data.nome_parceiro ?? ''),
            valor_final: Number(data.valor_final ?? 0),
            forma_pagamento: (data.forma_pagamento as FormaPagamento) ?? 'pix',
            finalidade:
              (data.finalidade as Transacao['finalidade']) ?? 'pagamento_produto',
            pontos_comprados: Number(data.pontos_comprados ?? 0),
          },
          adminApiToken
        );
        const codParc = String(data.codigo_parceiro ?? '');
        if (typeof fetch !== 'undefined' && /^PARC-\d{4}$/.test(codParc)) {
          void fetch('/api/alerts/evaluate-partner', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ codigoParceiro: codParc }),
          }).catch(() => undefined);
        }
      }
    } catch {
      // Falha silenciosa para não interromper atualização administrativa
    }
  }
}

export interface ErroApiExportItem {
  id: string;
  provedor: 'cielo' | 'pix';
  origem: 'backend_api' | 'webhook' | 'frontend_client';
  operacao: string;
  metodo_http: string;
  endpoint: string;
  http_status: number;
  codigo_erro: string;
  mensagem: string;
  severidade: 'critico' | 'alto' | 'medio';
  transacao_id: string;
  txid: string;
  duracao_ms: number;
  request_resumo: string;
  response_resumo: string;
  stack_resumo: string;
  status_resolucao: 'aberto' | 'investigando' | 'resolvido';
  resolucao_nota: string;
  resolvido_por: string;
  criado_em: string | null;
  atualizado_em: string | null;
}

function escapeCsvCellSafe(cell: string): string {
  const raw = String(cell ?? '');
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

function baixarArquivoCsv(csvContent: string, nomeArquivo: string): void {
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = nomeArquivo;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function formatIsoCsvBr(iso: string | null): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleString('pt-BR');
}

function buildTransacoesCsvRows(transacoes: Transacao[]): {
  header: string[];
  rows: string[][];
} {
  const header = [
    'Codigo Transacao',
    'Data',
    'Cliente VTX',
    'Codigo Parceiro',
    'Parceiro',
    'Finalidade',
    'Pontos Comprados',
    'Forma Pagamento',
    'Parcelas',
    'Valor Bruto',
    'Taxa',
    'Valor Final',
    'Status',
    'Autorizacao Cielo/Pix',
  ];

  const rows = transacoes.map((t) => [
    t.id,
    formatFirestoreDate(t.data),
    t.codigo_usuario,
    t.codigo_parceiro,
    t.nome_parceiro,
    t.finalidade === 'compra_pontos' ? 'Compra de Pontos' : 'Produto/Servico',
    String(t.pontos_comprados),
    t.forma_pagamento.toUpperCase(),
    String(t.parcelas),
    t.valor.toFixed(2).replace('.', ','),
    t.taxa_aplicada.toFixed(2).replace('.', ','),
    t.valor_final.toFixed(2).replace('.', ','),
    t.status.toUpperCase(),
    t.codigo_autorizacao,
  ]);

  return { header, rows };
}

function buildErrosApiCsvRows(erros: ErroApiExportItem[]): {
  header: string[];
  rows: string[][];
} {
  const header = [
    'ID Erro',
    'Data/Hora Criacao',
    'Provedor',
    'Origem',
    'Operacao',
    'Metodo HTTP',
    'Endpoint',
    'Status HTTP',
    'Codigo Erro',
    'Severidade',
    'Transacao ID',
    'TXID',
    'Latencia (ms)',
    'Mensagem',
    'Status Resolucao',
    'Nota Resolucao',
    'Resolvido Por',
    'Atualizado Em',
    'Request Resumo',
    'Response Resumo',
  ];

  const rows = erros.map((e) => [
    e.id,
    formatIsoCsvBr(e.criado_em),
    e.provedor.toUpperCase(),
    e.origem,
    e.operacao,
    e.metodo_http,
    e.endpoint,
    String(e.http_status),
    e.codigo_erro,
    e.severidade.toUpperCase(),
    e.transacao_id || '-',
    e.txid || '-',
    String(e.duracao_ms),
    e.mensagem,
    e.status_resolucao.toUpperCase(),
    e.resolucao_nota || '-',
    e.resolvido_por || '-',
    formatIsoCsvBr(e.atualizado_em),
    e.request_resumo || '-',
    e.response_resumo || '-',
  ]);

  return { header, rows };
}

export function exportarTransacoesCsv(
  transacoes: Transacao[],
  nomeArquivo = `historico-transacoes-vortex-${new Date().toISOString().slice(0, 10)}.csv`
): void {
  const { header, rows } = buildTransacoesCsvRows(transacoes);
  const csvContent =
    '\uFEFF' +
    [header, ...rows].map((row) => row.map(escapeCsvCellSafe).join(';')).join('\n');

  baixarArquivoCsv(csvContent, nomeArquivo);

  void registrarAuditLog({
    acao: 'transacoes_csv_exportadas',
    categoria: 'transacoes',
    entidade: 'transacoes',
    entidade_id: 'EXPORT_CSV',
    descricao: `Histórico de transações exportado em CSV (${transacoes.length} registro(s)).`,
    detalhes: { nomeArquivo, quantidade: transacoes.length },
  });
}

export function exportarErrosApiCsv(
  erros: ErroApiExportItem[],
  nomeArquivo = `logs-erros-api-vortex-${new Date().toISOString().slice(0, 10)}.csv`
): void {
  const { header, rows } = buildErrosApiCsvRows(erros);
  const csvContent =
    '\uFEFF' +
    [header, ...rows].map((row) => row.map(escapeCsvCellSafe).join(';')).join('\n');

  baixarArquivoCsv(csvContent, nomeArquivo);

  void registrarAuditLog({
    acao: 'erros_api_csv_exportados',
    categoria: 'transacoes',
    entidade: 'erros_api',
    entidade_id: 'EXPORT_CSV',
    descricao: `Logs de erros de API (Cielo/Pix) exportados em CSV (${erros.length} registro(s)).`,
    detalhes: { nomeArquivo, quantidade: erros.length },
  });
}

export function exportarAuditoriaFinanceiraCsv(params: {
  transacoes: Transacao[];
  errosApi: ErroApiExportItem[];
  nomeArquivo?: string;
}): void {
  const hojeIso = new Date().toISOString().slice(0, 10);
  const nomeArquivo =
    params.nomeArquivo ?? `auditoria-financeira-vortex-${hojeIso}.csv`;

  const aprovadas = params.transacoes.filter((t) => t.status === 'aprovada');
  const pendentes = params.transacoes.filter((t) => t.status === 'pendente');
  const canceladas = params.transacoes.filter((t) => t.status === 'cancelada');
  const volumeAprovado = aprovadas.reduce((acc, t) => acc + t.valor_final, 0);
  const volumeTaxas = aprovadas.reduce((acc, t) => acc + t.taxa_aplicada, 0);
  const errosAbertos = params.errosApi.filter(
    (e) => e.status_resolucao !== 'resolvido'
  ).length;

  const { header: trxHeader, rows: trxRows } = buildTransacoesCsvRows(
    params.transacoes
  );
  const { header: errHeader, rows: errRows } = buildErrosApiCsvRows(
    params.errosApi
  );

  const lines: string[][] = [
    ['VORTEX PAGAMENTOS & VTXMAIS - RELATORIO UNIFICADO DE AUDITORIA FINANCEIRA'],
    ['Gerado em', new Date().toLocaleString('pt-BR')],
    [],
    ['SECAO 1 - RESUMO EXECUTIVO'],
    ['Metrica', 'Valor'],
    ['Total de Transacoes Exportadas', String(params.transacoes.length)],
    ['Transacoes Aprovadas', String(aprovadas.length)],
    ['Transacoes Pendentes', String(pendentes.length)],
    ['Transacoes Canceladas', String(canceladas.length)],
    ['Volume Financeiro Aprovado (R$)', volumeAprovado.toFixed(2).replace('.', ',')],
    ['Total de Taxas Aplicadas (R$)', volumeTaxas.toFixed(2).replace('.', ',')],
    ['Total de Logs de Erros API', String(params.errosApi.length)],
    ['Erros API em Aberto / Investigando', String(errosAbertos)],
    [],
    ['SECAO 2 - HISTORICO DE TRANSACOES'],
    trxHeader,
    ...trxRows,
    [],
    ['SECAO 3 - LOGS DETALHADOS DE ERROS DE API (CIELO / PIX)'],
    errHeader,
    ...(errRows.length > 0
      ? errRows
      : [['Nenhum erro de API registrado para o escopo selecionado.']]),
  ];

  const csvContent =
    '\uFEFF' + lines.map((row) => row.map(escapeCsvCellSafe).join(';')).join('\n');

  baixarArquivoCsv(csvContent, nomeArquivo);

  void registrarAuditLog({
    acao: 'auditoria_financeira_csv_exportada',
    categoria: 'transacoes',
    entidade: 'auditoria_financeira',
    entidade_id: 'EXPORT_CSV',
    descricao: `Pacote unificado de auditoria financeira exportado (${params.transacoes.length} transações e ${params.errosApi.length} logs de erro).`,
    detalhes: {
      nomeArquivo,
      qtdTransacoes: params.transacoes.length,
      qtdErrosApi: params.errosApi.length,
    },
  });
}

export async function buscarTodosErrosApiParaExportacao(
  adminApiToken: string
): Promise<ErroApiExportItem[]> {
  const acumulado = new Map<string, ErroApiExportItem>();
  let cursor: string | null = null;

  for (let pagina = 0; pagina < 5; pagina += 1) {
    const qs = cursor
      ? `limit=200&cursor=${encodeURIComponent(cursor)}`
      : 'limit=200';
    const resp = await fetch(`/api/erros-api?${qs}`, {
      headers: { Authorization: `Bearer ${adminApiToken}` },
    });
    const data = (await resp.json()) as {
      ok?: boolean;
      error?: string;
      erros?: ErroApiExportItem[];
      hasMore?: boolean;
      nextCursor?: string | null;
    };
    if (!resp.ok || !data.ok) {
      throw new Error(
        data.error ?? 'Não foi possível carregar logs de erros de API para exportação.'
      );
    }
    for (const item of data.erros ?? []) {
      acumulado.set(item.id, item);
    }
    if (!data.hasMore || !data.nextCursor) break;
    cursor = data.nextCursor;
  }

  return Array.from(acumulado.values()).sort((a, b) => {
    const ta = a.criado_em ? new Date(a.criado_em).getTime() : 0;
    const tb = b.criado_em ? new Date(b.criado_em).getTime() : 0;
    return tb - ta;
  });
}

export async function atualizarDadosEmpresaConfig(
  input: {
    nome_empresa: string;
    cnpj: string;
    email_contato: string;
  },
  ator?: AuditActor
): Promise<ConfiguracaoSistema> {
  const nome = input.nome_empresa.trim().slice(0, 120);
  const cnpj = formatCpfCnpj(input.cnpj);
  const email = input.email_contato.trim().toLowerCase().slice(0, 120);

  if (nome.length < 2) {
    throw new ValidationError('Informe o nome da empresa (mínimo 2 caracteres).');
  }
  if (!isValidCpfCnpjFormat(cnpj) || cnpj.replace(/\D/g, '').length !== 14) {
    throw new ValidationError('Informe um CNPJ válido com 14 dígitos.');
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new ValidationError('Informe um e-mail de contato válido.');
  }

  const path = 'configuracoes_sistema/geral';
  const docRef = doc(db, 'configuracoes_sistema', 'geral');
  try {
    await updateDoc(docRef, {
      nome_empresa: nome,
      cnpj,
      email_contato: email,
      atualizado_em: serverTimestamp(),
    });
    await registrarAuditLog({
      acao: 'config_empresa_atualizada',
      categoria: 'configuracoes',
      entidade: 'configuracoes_sistema',
      entidade_id: 'geral',
      descricao: `Dados institucionais atualizados (${nome} · ${cnpj}).`,
      detalhes: {
        nome_empresa: nome,
        cnpj,
        email_contato: email,
      },
      ator,
    });
    return await ensureConfiguracaoSistema();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function alterarSenhaAdmin(
  senhaAtual: string,
  novaSenha: string,
  ator?: AuditActor
): Promise<ConfiguracaoSistema> {
  const config = await ensureConfiguracaoSistema();
  const atualHash = await sha256Hex(senhaAtual);
  if (atualHash !== config.admin_senha) {
    throw new ValidationError('A senha atual informada não confere.');
  }
  if (novaSenha.trim().length < 6) {
    throw new ValidationError('A nova senha deve ter no mínimo 6 caracteres.');
  }

  const novaHash = await sha256Hex(novaSenha);
  const path = 'configuracoes_sistema/geral';
  try {
    await updateDoc(doc(db, 'configuracoes_sistema', 'geral'), {
      admin_senha: novaHash,
      senha_padrao_ativa: false,
      atualizado_em: serverTimestamp(),
    });
    await registrarAuditLog({
      acao: 'admin_senha_alterada',
      categoria: 'configuracoes',
      entidade: 'configuracoes_sistema',
      entidade_id: 'geral',
      descricao: `Senha do usuário Master Admin (${config.admin_usuario}) alterada.`,
      detalhes: {
        senha_padrao_desativada: true,
      },
      ator,
    });
    return await ensureConfiguracaoSistema();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function listarTodosPlanosPontos(): Promise<PlanoPontos[]> {
  const path = 'planos_pontos';
  try {
    const snap = await getDocs(
      query(collection(db, path), where('ativo', 'in', [true, false]))
    );
    return snap.docs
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
      .sort((a, b) => a.quantidade_pontos - b.quantidade_pontos);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function salvarPlanoPontos(
  input: {
    id?: string;
    quantidade_pontos: number;
    valor: number;
    bonus: number;
    ativo: boolean;
  },
  ator?: AuditActor
): Promise<void> {
  const qtd = Math.round(input.quantidade_pontos);
  const valor = Number(input.valor.toFixed(2));
  const bonus = Math.round(input.bonus);

  if (!Number.isFinite(qtd) || qtd < 1) {
    throw new ValidationError('Informe uma quantidade de pontos maior que zero.');
  }
  if (!Number.isFinite(valor) || valor <= 0) {
    throw new ValidationError('Informe um valor em reais maior que zero.');
  }
  if (!Number.isFinite(bonus) || bonus < 0) {
    throw new ValidationError('O bônus não pode ser negativo.');
  }

  const edicao = Boolean(input.id && input.id.trim());
  const planoId =
    input.id && input.id.trim()
      ? input.id.trim()
      : `plano-${qtd}-${Date.now().toString().slice(-4)}`;

  if (!/^[a-zA-Z0-9_-]{2,64}$/.test(planoId)) {
    throw new ValidationError('Identificador de pacote inválido.');
  }

  const path = `planos_pontos/${planoId}`;
  try {
    await setDoc(doc(db, 'planos_pontos', planoId), {
      id: planoId,
      quantidade_pontos: qtd,
      valor,
      bonus,
      ativo: input.ativo,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }

  await registrarAuditLog({
    acao: 'plano_pontos_salvo',
    categoria: 'pacotes',
    entidade: 'planos_pontos',
    entidade_id: planoId,
    descricao: `Pacote VTXMais ${planoId} (${qtd} pts + ${bonus} bônus por R$ ${valor.toFixed(2)}) ${
      edicao ? 'editado' : 'criado'
    }.`,
    detalhes: {
      modo: edicao ? 'edicao' : 'criacao',
      quantidade_pontos: qtd,
      valor,
      bonus,
      ativo: input.ativo,
    },
    ator,
  });
}

export async function alternarStatusPlanoPontos(
  plano: PlanoPontos,
  ator?: AuditActor
): Promise<void> {
  const path = `planos_pontos/${plano.id}`;
  const novoStatus = !plano.ativo;
  try {
    await updateDoc(doc(db, 'planos_pontos', plano.id), {
      ativo: novoStatus,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  await registrarAuditLog({
    acao: 'plano_pontos_status_alterado',
    categoria: 'pacotes',
    entidade: 'planos_pontos',
    entidade_id: plano.id,
    descricao: `Pacote VTXMais ${plano.id} ${novoStatus ? 'ativado' : 'desativado'}.`,
    detalhes: {
      ativo_anterior: plano.ativo,
      ativo_novo: novoStatus,
    },
    ator,
  });
}

