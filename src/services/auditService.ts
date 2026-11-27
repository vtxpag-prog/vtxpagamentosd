import {
  collection,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  where,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { formatFirestoreDate } from '../utils/formatters';

export type AuditCategoria =
  | 'parceiros'
  | 'transacoes'
  | 'pacotes'
  | 'configuracoes'
  | 'gestores'
  | 'crm'
  | 'autenticacao';

export type AuditAtorPerfil = 'master' | 'gestor' | 'sistema';

export const AUDIT_CATEGORIAS: AuditCategoria[] = [
  'parceiros',
  'transacoes',
  'pacotes',
  'configuracoes',
  'gestores',
  'crm',
  'autenticacao',
];

export interface AuditActor {
  usuario: string;
  perfil: AuditAtorPerfil;
}

export interface AuditLogEntry {
  id: string;
  acao: string;
  categoria: AuditCategoria;
  entidade: string;
  entidade_id: string;
  ator_usuario: string;
  ator_perfil: AuditAtorPerfil;
  descricao: string;
  detalhes: string;
  criado_em: Date | null;
}

export interface RegistrarAuditLogInput {
  acao: string;
  categoria: AuditCategoria;
  entidade: string;
  entidade_id: string;
  descricao: string;
  detalhes?: Record<string, unknown> | string;
  ator?: AuditActor;
}

let atorSessaoAtual: AuditActor = {
  usuario: 'sistema',
  perfil: 'sistema',
};

export function definirAtorAuditoria(ator: AuditActor | null): void {
  if (!ator) {
    atorSessaoAtual = { usuario: 'sistema', perfil: 'sistema' };
    return;
  }
  const usuario = ator.usuario.trim().slice(0, 60) || 'sistema';
  atorSessaoAtual = {
    usuario,
    perfil: ator.perfil,
  };
}

export function obterAtorAuditoriaAtual(): AuditActor {
  return atorSessaoAtual;
}

function parseDate(value: unknown): Date | null {
  if (value instanceof Timestamp) return value.toDate();
  return null;
}

function serializeDetalhes(detalhes?: Record<string, unknown> | string): string {
  if (!detalhes) return '';
  if (typeof detalhes === 'string') return detalhes.trim().slice(0, 2000);
  try {
    return JSON.stringify(detalhes).slice(0, 2000);
  } catch {
    return '';
  }
}

function gerarAuditLogId(): string {
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `AUD-${Date.now()}-${rand}`;
}

export async function registrarAuditLog(
  input: RegistrarAuditLogInput
): Promise<AuditLogEntry> {
  const logId = gerarAuditLogId();
  const path = `audit_logs/${logId}`;
  const ator = input.ator ?? obterAtorAuditoriaAtual();

  const acao = input.acao.trim().slice(0, 60) || 'acao_administrativa';
  const entidade = input.entidade.trim().slice(0, 60) || 'sistema';
  const entidadeId = input.entidade_id.trim().slice(0, 80) || 'geral';
  const atorUsuario = ator.usuario.trim().slice(0, 60) || 'admin';
  const atorPerfil: AuditAtorPerfil = ator.perfil;
  const descricao = input.descricao.trim().slice(0, 500) || acao;
  const detalhes = serializeDetalhes(input.detalhes);

  try {
    await setDoc(doc(db, 'audit_logs', logId), {
      id: logId,
      acao,
      categoria: input.categoria,
      entidade,
      entidade_id: entidadeId,
      ator_usuario: atorUsuario,
      ator_perfil: atorPerfil,
      descricao,
      detalhes,
      criado_em: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }

  return {
    id: logId,
    acao,
    categoria: input.categoria,
    entidade,
    entidade_id: entidadeId,
    ator_usuario: atorUsuario,
    ator_perfil: atorPerfil,
    descricao,
    detalhes,
    criado_em: new Date(),
  };
}

export async function listarAuditLogs(limite = 200): Promise<AuditLogEntry[]> {
  const path = 'audit_logs';
  const safeLimit = Math.max(1, Math.min(500, Math.round(limite)));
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
      return {
        id: String(data.id ?? d.id),
        acao: String(data.acao ?? ''),
        categoria: (data.categoria as AuditCategoria) ?? 'autenticacao',
        entidade: String(data.entidade ?? ''),
        entidade_id: String(data.entidade_id ?? ''),
        ator_usuario: String(data.ator_usuario ?? ''),
        ator_perfil: (data.ator_perfil as AuditAtorPerfil) ?? 'sistema',
        descricao: String(data.descricao ?? ''),
        detalhes: String(data.detalhes ?? ''),
        criado_em: parseDate(data.criado_em),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export function exportarAuditLogsCsv(
  logs: AuditLogEntry[],
  nomeArquivo = 'auditoria-vortex-pagamentos.csv'
): void {
  const header = [
    'ID Log',
    'Data e Hora',
    'Categoria',
    'Acao',
    'Ator',
    'Perfil',
    'Entidade',
    'ID Entidade',
    'Descricao',
    'Detalhes',
  ];

  const rows = logs.map((l) => [
    l.id,
    formatFirestoreDate(l.criado_em),
    l.categoria,
    l.acao,
    l.ator_usuario,
    l.ator_perfil,
    l.entidade,
    l.entidade_id,
    l.descricao,
    l.detalhes,
  ]);

  const escapeCsv = (cell: string) => {
    const raw = String(cell ?? '');
    const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
    return `"${safe.replace(/"/g, '""')}"`;
  };
  const csvContent =
    '\uFEFF' +
    [header, ...rows].map((row) => row.map(escapeCsv).join(';')).join('\n');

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
