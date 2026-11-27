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
import {
  autenticarAdmin,
  autenticarSessaoLocalComFirebaseCustomToken,
  sha256Hex,
} from './adminService';
import {
  type AuditActor,
  definirAtorAuditoria,
  registrarAuditLog,
} from './auditService';
import { ValidationError } from './clientesService';
import {
  formatCpfCnpj,
  formatPhoneBR,
  isValidCpfCnpjFormat,
  onlyDigits,
} from '../utils/formatters';
import { validarForcaSenha } from '../utils/passwordStrength';

export type DiretrizPermissao =
  | 'crm_kanban'
  | 'parceiros'
  | 'clientes'
  | 'transacoes'
  | 'relatorios'
  | 'mensagens'
  | 'pacotes';

export interface DiretrizMeta {
  id: DiretrizPermissao;
  titulo: string;
  descricao: string;
}

export const DIRETRIZES_DISPONIVEIS: DiretrizMeta[] = [
  {
    id: 'crm_kanban',
    titulo: 'CRM Interno & Kanban Comercial',
    descricao: 'Cadastro de empresas clientes, leads e movimentação de negociações no Kanban.',
  },
  {
    id: 'parceiros',
    titulo: 'A · Parceiros Recebedores',
    descricao: 'Visualizar, cadastrar e editar empresas parceiras e suas taxas.',
  },
  {
    id: 'clientes',
    titulo: 'B · Clientes Pagadores (VTX)',
    descricao: 'Consultar clientes cadastrados, códigos VTX e histórico de compras.',
  },
  {
    id: 'transacoes',
    titulo: 'C · Transações Financeiras',
    descricao: 'Acompanhar pagamentos Pix/cartão e confirmar cobranças pendentes.',
  },
  {
    id: 'relatorios',
    titulo: 'D · Relatórios & Exportação CSV',
    descricao: 'Consultar indicadores financeiros e exportar relatórios.',
  },
  {
    id: 'mensagens',
    titulo: 'Atendimento & Parcerias',
    descricao: 'Visualizar mensagens recebidas do formulário de contato do site.',
  },
  {
    id: 'pacotes',
    titulo: 'Pacotes VTXMais',
    descricao: 'Gerenciar pacotes de pontos e bônus disponíveis no portal.',
  },
];

export interface GestorSistema {
  usuario: string;
  nome_exibicao: string;
  primeiro_login_pendente: boolean;
  ativo: boolean;
  diretrizes_permissoes: DiretrizPermissao[];
  diretrizes_texto: string;
  cpf: string;
  email: string;
  telefone: string;
  criado_por: string;
  criado_em: Date | null;
  ultimo_acesso: Date | null;
}

export interface CriarGestorInput {
  usuario: string;
  nome_exibicao: string;
  senha_padrao: string;
  diretrizes_permissoes: DiretrizPermissao[];
  diretrizes_texto: string;
}

export interface ConcluirPrimeiroLoginInput {
  usuario: string;
  cpf: string;
  email: string;
  telefone: string;
  senhaAtual: string;
  novaSenha: string;
}

export type ResultadoAutenticacaoPainel =
  | {
      ok: true;
      tipo: 'master';
      senhaPadraoAtiva: boolean;
      backendToken?: string;
      firebaseAuthAtivo?: boolean;
      avisoFirebaseAuth?: string;
    }
  | {
      ok: true;
      tipo: 'gestor';
      gestor: GestorSistema;
      backendToken?: string;
      firebaseAuthAtivo?: boolean;
      avisoFirebaseAuth?: string;
    }
  | {
      ok: false;
      motivo?: string;
    };

function parseDate(value: unknown): Date | null {
  if (value instanceof Timestamp) return value.toDate();
  return null;
}

function mapGestor(data: Record<string, unknown>, docId: string): GestorSistema {
  const permissoes = Array.isArray(data.diretrizes_permissoes)
    ? (data.diretrizes_permissoes.filter((p) => typeof p === 'string') as DiretrizPermissao[])
    : [];

  return {
    usuario: String(data.usuario ?? docId),
    nome_exibicao: String(data.nome_exibicao ?? docId),
    primeiro_login_pendente: Boolean(data.primeiro_login_pendente),
    ativo: Boolean(data.ativo),
    diretrizes_permissoes: permissoes,
    diretrizes_texto: String(data.diretrizes_texto ?? ''),
    cpf: String(data.cpf ?? ''),
    email: String(data.email ?? ''),
    telefone: String(data.telefone ?? ''),
    criado_por: String(data.criado_por ?? 'admin'),
    criado_em: parseDate(data.criado_em),
    ultimo_acesso: parseDate(data.ultimo_acesso),
  };
}

export function gerarCredenciaisAleatoriasGestor(nomeBase = ''): {
  usuario: string;
  senha: string;
} {
  const slug = nomeBase
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '.')
    .replace(/^\.+|\.+$/g, '')
    .slice(0, 18);

  const sufixo = Math.floor(1000 + Math.random() * 9000);
  const usuario = slug ? `${slug}.${sufixo}` : `gestor.vtx.${sufixo}`;

  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz';
  const digits = '23456789';
  const chars = `${letters}${digits}`;
  const specials = '@#$!%&';
  let senha = 'Vtx';
  for (let i = 0; i < 4; i += 1) {
    senha += chars[Math.floor(Math.random() * chars.length)];
  }
  senha += digits[Math.floor(Math.random() * digits.length)];
  senha += digits[Math.floor(Math.random() * digits.length)];
  senha += specials[Math.floor(Math.random() * specials.length)];

  return { usuario, senha };
}

export async function listarGestoresSistema(): Promise<GestorSistema[]> {
  const path = 'gestores_sistema';
  try {
    const snap = await getDocs(
      query(collection(db, path), where('ativo', 'in', [true, false]))
    );
    return snap.docs
      .map((d) => mapGestor(d.data(), d.id))
      .sort((a, b) => (b.criado_em?.getTime() ?? 0) - (a.criado_em?.getTime() ?? 0));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function criarGestorSistema(
  input: CriarGestorInput,
  ator?: AuditActor
): Promise<GestorSistema> {
  const usuario = input.usuario.trim().toLowerCase().slice(0, 60);
  const nomeExibicao = input.nome_exibicao.trim().slice(0, 120);
  const senhaPadrao = input.senha_padrao.trim();
  const diretrizesTexto = input.diretrizes_texto.trim().slice(0, 1000);
  const permissoesUnicas = Array.from(new Set(input.diretrizes_permissoes)).slice(0, 10);

  if (!/^[a-z0-9._-]{3,60}$/.test(usuario)) {
    throw new ValidationError(
      'O usuário deve ter entre 3 e 60 caracteres (letras minúsculas, números, ponto, hífen ou underline).'
    );
  }
  if (usuario === 'admin') {
    throw new ValidationError('O nome de usuário "admin" é reservado ao Master Admin.');
  }
  if (nomeExibicao.length < 2) {
    throw new ValidationError('Informe o nome ou cargo do gestor.');
  }
  const forcaSenha = validarForcaSenha(senhaPadrao);
  if (!forcaSenha.valida) {
    throw new ValidationError(
      forcaSenha.mensagemErro ??
        'A senha padrão inicial deve ter no mínimo 8 caracteres, números e símbolos.'
    );
  }
  if (permissoesUnicas.length === 0) {
    throw new ValidationError(
      'Selecione ao menos uma diretriz de permissão para o gestor.'
    );
  }

  const docRef = doc(db, 'gestores_sistema', usuario);
  const path = `gestores_sistema/${usuario}`;

  let existing;
  try {
    existing = await getDoc(docRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }

  if (existing.exists()) {
    throw new ValidationError(
      `Já existe um gestor cadastrado com o usuário "${usuario}". Escolha outro identificador.`
    );
  }

  const senhaHash = await sha256Hex(senhaPadrao);

  try {
    await setDoc(docRef, {
      usuario,
      nome_exibicao: nomeExibicao,
      senha_hash: senhaHash,
      primeiro_login_pendente: true,
      ativo: true,
      diretrizes_permissoes: permissoesUnicas,
      diretrizes_texto: diretrizesTexto,
      cpf: '',
      email: '',
      telefone: '',
      criado_por: 'admin',
      criado_em: serverTimestamp(),
      ultimo_acesso: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }

  await registrarAuditLog({
    acao: 'gestor_criado',
    categoria: 'gestores',
    entidade: 'gestores_sistema',
    entidade_id: usuario,
    descricao: `Usuário gerencial ${usuario} (${nomeExibicao}) criado pelo Master Admin.`,
    detalhes: {
      diretrizes_permissoes: permissoesUnicas,
      diretrizes_texto: diretrizesTexto,
      primeiro_login_pendente: true,
    },
    ator,
  });

  return {
    usuario,
    nome_exibicao: nomeExibicao,
    primeiro_login_pendente: true,
    ativo: true,
    diretrizes_permissoes: permissoesUnicas,
    diretrizes_texto: diretrizesTexto,
    cpf: '',
    email: '',
    telefone: '',
    criado_por: 'admin',
    criado_em: new Date(),
    ultimo_acesso: new Date(),
  };
}

export async function atualizarDiretrizesGestor(
  usuario: string,
  input: {
    diretrizes_permissoes: DiretrizPermissao[];
    diretrizes_texto: string;
    ativo: boolean;
  },
  ator?: AuditActor
): Promise<void> {
  const permissoesUnicas = Array.from(new Set(input.diretrizes_permissoes)).slice(0, 10);
  if (permissoesUnicas.length === 0) {
    throw new ValidationError('Mantenha ao menos uma diretriz de acesso ativa.');
  }
  const path = `gestores_sistema/${usuario}`;
  const diretrizesTexto = input.diretrizes_texto.trim().slice(0, 1000);
  try {
    await updateDoc(doc(db, 'gestores_sistema', usuario), {
      diretrizes_permissoes: permissoesUnicas,
      diretrizes_texto: diretrizesTexto,
      ativo: input.ativo,
      ultimo_acesso: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  await registrarAuditLog({
    acao: 'gestor_diretrizes_atualizadas',
    categoria: 'gestores',
    entidade: 'gestores_sistema',
    entidade_id: usuario,
    descricao: `Diretrizes do gestor ${usuario} atualizadas (${
      input.ativo ? 'ativo' : 'desativado'
    }).`,
    detalhes: {
      diretrizes_permissoes: permissoesUnicas,
      diretrizes_texto: diretrizesTexto,
      ativo: input.ativo,
    },
    ator,
  });
}

export async function autenticarUsuarioPainel(
  usuarioInput: string,
  senhaInput: string
): Promise<ResultadoAutenticacaoPainel> {
  const usuarioLimpo = usuarioInput.trim().toLowerCase();

  // Primeiro verifica se é o Master Admin (Firestore ou ADMIN_MASTER_PASSWORD no servidor)
  const masterResult = await autenticarAdmin(usuarioInput, senhaInput);
  if (masterResult.ok || usuarioLimpo === 'admin') {
    const sessaoCustom = await autenticarSessaoLocalComFirebaseCustomToken(
      usuarioLimpo === 'admin' ? 'admin' : usuarioInput,
      senhaInput
    );

    if (masterResult.ok || sessaoCustom.ok) {
      const atorMaster: AuditActor = { usuario: 'admin', perfil: 'master' };
      definirAtorAuditoria(atorMaster);
      await registrarAuditLog({
        acao: 'painel_login',
        categoria: 'autenticacao',
        entidade: 'configuracoes_sistema',
        entidade_id: 'geral',
        descricao: sessaoCustom.firebaseAuthAtivo
          ? 'Login local Master Admin realizado com Firebase Custom Token (homologação).'
          : 'Login realizado com perfil Master Admin no painel.',
        detalhes: {
          perfil: 'master',
          senha_padrao_ativa: masterResult.senhaPadraoAtiva,
          firebase_custom_token: sessaoCustom.firebaseAuthAtivo,
        },
        ator: atorMaster,
      });
      return {
        ok: true,
        tipo: 'master',
        senhaPadraoAtiva: masterResult.ok ? masterResult.senhaPadraoAtiva : false,
        backendToken: sessaoCustom.token,
        firebaseAuthAtivo: sessaoCustom.firebaseAuthAtivo,
        avisoFirebaseAuth: sessaoCustom.aviso,
      };
    }
  }

  // Em seguida verifica usuários gerenciais em gestores_sistema
  if (!/^[a-z0-9._-]{3,60}$/.test(usuarioLimpo) || usuarioLimpo === 'admin') {
    return { ok: false, motivo: 'Usuário ou senha inválidos.' };
  }

  const path = `gestores_sistema/${usuarioLimpo}`;
  const docRef = doc(db, 'gestores_sistema', usuarioLimpo);

  let snap;
  try {
    snap = await getDoc(docRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }

  if (!snap.exists()) {
    return { ok: false, motivo: 'Usuário ou senha inválidos.' };
  }

  const data = snap.data();
  const senhaHash = await sha256Hex(senhaInput);
  if (senhaHash !== String(data.senha_hash ?? '')) {
    return { ok: false, motivo: 'Usuário ou senha inválidos.' };
  }

  if (!Boolean(data.ativo)) {
    return {
      ok: false,
      motivo: 'Este usuário gerencial está desativado pelo Master Admin.',
    };
  }

  const gestor = mapGestor(data, snap.id);

  if (!gestor.primeiro_login_pendente) {
    try {
      await updateDoc(docRef, {
        ultimo_acesso: serverTimestamp(),
      });
      gestor.ultimo_acesso = new Date();
    } catch {
      // Falha silenciosa apenas ao registrar timestamp de acesso
    }
  }

  const sessaoCustomGestor = !gestor.primeiro_login_pendente
    ? await autenticarSessaoLocalComFirebaseCustomToken(gestor.usuario, senhaInput)
    : null;

  const atorGestor: AuditActor = { usuario: gestor.usuario, perfil: 'gestor' };
  definirAtorAuditoria(atorGestor);
  await registrarAuditLog({
    acao: 'painel_login',
    categoria: 'autenticacao',
    entidade: 'gestores_sistema',
    entidade_id: gestor.usuario,
    descricao: gestor.primeiro_login_pendente
      ? `Gestor ${gestor.usuario} iniciou autenticação de 1º acesso.`
      : sessaoCustomGestor?.firebaseAuthAtivo
        ? `Gestor ${gestor.usuario} (${gestor.nome_exibicao}) autenticou com Firebase Custom Token.`
        : `Gestor ${gestor.usuario} (${gestor.nome_exibicao}) autenticou no painel.`,
    detalhes: {
      perfil: 'gestor',
      primeiro_login_pendente: gestor.primeiro_login_pendente,
      diretrizes_permissoes: gestor.diretrizes_permissoes,
      firebase_custom_token: Boolean(sessaoCustomGestor?.firebaseAuthAtivo),
    },
    ator: atorGestor,
  });

  return {
    ok: true,
    tipo: 'gestor',
    gestor,
    backendToken: sessaoCustomGestor?.token,
    firebaseAuthAtivo: sessaoCustomGestor?.firebaseAuthAtivo,
    avisoFirebaseAuth: sessaoCustomGestor?.aviso,
  };
}

export async function concluirPrimeiroLoginGestor(
  input: ConcluirPrimeiroLoginInput
): Promise<GestorSistema> {
  const usuario = input.usuario.trim().toLowerCase();
  const cpf = formatCpfCnpj(input.cpf);
  const email = input.email.trim().toLowerCase().slice(0, 120);
  const telefone = formatPhoneBR(input.telefone);
  const novaSenha = input.novaSenha.trim();

  if (onlyDigits(cpf).length !== 11 || !isValidCpfCnpjFormat(cpf)) {
    throw new ValidationError('Informe um CPF válido com 11 dígitos.');
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new ValidationError('Informe um endereço de e-mail válido.');
  }
  if (onlyDigits(telefone).length < 10) {
    throw new ValidationError('Informe um telefone ou WhatsApp válido com DDD.');
  }
  const forcaNovaSenha = validarForcaSenha(novaSenha);
  if (!forcaNovaSenha.valida) {
    throw new ValidationError(
      forcaNovaSenha.mensagemErro ??
        'A nova senha deve ter no mínimo 8 caracteres, números e símbolos.'
    );
  }
  if (novaSenha === input.senhaAtual.trim()) {
    throw new ValidationError(
      'Por segurança, a nova senha deve ser diferente da senha padrão temporária.'
    );
  }

  const novaHash = await sha256Hex(novaSenha);
  const path = `gestores_sistema/${usuario}`;
  const docRef = doc(db, 'gestores_sistema', usuario);

  try {
    await updateDoc(docRef, {
      cpf,
      email,
      telefone,
      senha_hash: novaHash,
      primeiro_login_pendente: false,
      ultimo_acesso: serverTimestamp(),
    });
    await registrarAuditLog({
      acao: 'gestor_primeiro_login',
      categoria: 'autenticacao',
      entidade: 'gestores_sistema',
      entidade_id: usuario,
      descricao: `Gestor ${usuario} concluiu o 1º login (CPF, e-mail, WhatsApp e troca da senha padrão).`,
      detalhes: {
        email,
        telefone,
        troca_senha_concluida: true,
      },
      ator: { usuario, perfil: 'gestor' },
    });
    const refreshed = await getDoc(docRef);
    return mapGestor((refreshed.data() ?? {}) as Record<string, unknown>, usuario);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}
