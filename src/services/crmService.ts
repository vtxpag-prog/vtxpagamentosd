import {
  collection,
  doc,
  getDocs,
  query,
  runTransaction,
  serverTimestamp,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { type AuditActor, registrarAuditLog } from './auditService';
import { ValidationError } from './clientesService';
import type { ParceiroRecebedor } from './pagamentosService';
import { formatCpfCnpj, formatPhoneBR } from '../utils/formatters';

export type EtapaKanban =
  | 'novo_lead'
  | 'qualificacao'
  | 'proposta_enviada'
  | 'negociacao'
  | 'fechado_ganho'
  | 'perdido';

export interface KanbanColunaMeta {
  id: EtapaKanban;
  titulo: string;
  descricao: string;
  accentClass: string;
}

export const KANBAN_COLUNAS: KanbanColunaMeta[] = [
  {
    id: 'novo_lead',
    titulo: 'Novo Lead',
    descricao: 'Contatos recém-registrados',
    accentClass: 'border-t-slate-500',
  },
  {
    id: 'qualificacao',
    titulo: 'Qualificação',
    descricao: 'Levantamento de perfil e demanda',
    accentClass: 'border-t-blue-600',
  },
  {
    id: 'proposta_enviada',
    titulo: 'Proposta Enviada',
    descricao: 'Condições comerciais apresentadas',
    accentClass: 'border-t-indigo-600',
  },
  {
    id: 'negociacao',
    titulo: 'Em Negociação',
    descricao: 'Ajustes finais e alinhamento',
    accentClass: 'border-t-amber-600',
  },
  {
    id: 'fechado_ganho',
    titulo: 'Fechado / Ganho',
    descricao: 'Negócio convertido na Vórtex',
    accentClass: 'border-t-emerald-600',
  },
  {
    id: 'perdido',
    titulo: 'Perdido / Arquivado',
    descricao: 'Retomar em campanhas futuras',
    accentClass: 'border-t-rose-600',
  },
];

export interface CrmEmpresa {
  id: string;
  razao_social: string;
  cnpj: string;
  segmento: string;
  responsavel_comercial: string;
  telefone: string;
  email: string;
  cidade_uf: string;
  observacoes: string;
  ativo: boolean;
  criado_por: string;
  criado_em: Date | null;
}

export interface CrmEmpresaInput {
  razao_social: string;
  cnpj: string;
  segmento: string;
  responsavel_comercial: string;
  telefone: string;
  email: string;
  cidade_uf: string;
  observacoes: string;
}

export interface CrmLead {
  id: string;
  empresa_id: string;
  empresa_nome: string;
  nome_cliente: string;
  cpf_cnpj: string;
  email: string;
  telefone: string;
  origem: string;
  valor_estimado: number;
  etapa_kanban: EtapaKanban;
  responsavel: string;
  proximo_contato: string;
  notas: string;
  criado_em: Date | null;
  atualizado_em: Date | null;
}

export interface CrmLeadInput {
  empresa_id: string;
  empresa_nome: string;
  nome_cliente: string;
  cpf_cnpj: string;
  email: string;
  telefone: string;
  origem: string;
  valor_estimado: number;
  etapa_kanban: EtapaKanban;
  responsavel: string;
  proximo_contato: string;
  notas: string;
}

function parseDate(value: unknown): Date | null {
  if (value instanceof Timestamp) return value.toDate();
  return null;
}

function mapEmpresa(data: Record<string, unknown>, docId: string): CrmEmpresa {
  return {
    id: String(data.id ?? docId),
    razao_social: String(data.razao_social ?? ''),
    cnpj: String(data.cnpj ?? ''),
    segmento: String(data.segmento ?? ''),
    responsavel_comercial: String(data.responsavel_comercial ?? ''),
    telefone: String(data.telefone ?? ''),
    email: String(data.email ?? ''),
    cidade_uf: String(data.cidade_uf ?? ''),
    observacoes: String(data.observacoes ?? ''),
    ativo: Boolean(data.ativo),
    criado_por: String(data.criado_por ?? 'admin'),
    criado_em: parseDate(data.criado_em),
  };
}

function mapLead(data: Record<string, unknown>, docId: string): CrmLead {
  return {
    id: String(data.id ?? docId),
    empresa_id: String(data.empresa_id ?? ''),
    empresa_nome: String(data.empresa_nome ?? ''),
    nome_cliente: String(data.nome_cliente ?? ''),
    cpf_cnpj: String(data.cpf_cnpj ?? ''),
    email: String(data.email ?? ''),
    telefone: String(data.telefone ?? ''),
    origem: String(data.origem ?? ''),
    valor_estimado: Number(data.valor_estimado ?? 0),
    etapa_kanban: (data.etapa_kanban as EtapaKanban) ?? 'novo_lead',
    responsavel: String(data.responsavel ?? ''),
    proximo_contato: String(data.proximo_contato ?? ''),
    notas: String(data.notas ?? ''),
    criado_em: parseDate(data.criado_em),
    atualizado_em: parseDate(data.atualizado_em),
  };
}

export async function listarCrmEmpresas(): Promise<CrmEmpresa[]> {
  const path = 'crm_empresas';
  try {
    const snap = await getDocs(
      query(collection(db, path), where('ativo', 'in', [true, false]))
    );
    return snap.docs
      .map((d) => mapEmpresa(d.data(), d.id))
      .sort((a, b) => b.id.localeCompare(a.id));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function criarCrmEmpresa(
  input: CrmEmpresaInput,
  criadoPor: string,
  ator?: AuditActor
): Promise<CrmEmpresa> {
  const razaoSocial = input.razao_social.trim().slice(0, 120);
  if (razaoSocial.length < 2) {
    throw new ValidationError('Informe o nome ou Razão Social da empresa cliente.');
  }

  const cnpj = input.cnpj.trim() ? formatCpfCnpj(input.cnpj).slice(0, 18) : '';
  const segmento = input.segmento.trim().slice(0, 80);
  const responsavel = input.responsavel_comercial.trim().slice(0, 100);
  const telefone = input.telefone.trim()
    ? formatPhoneBR(input.telefone).slice(0, 20)
    : '';
  const email = input.email.trim().toLowerCase().slice(0, 120);
  const cidadeUf = input.cidade_uf.trim().slice(0, 80);
  const observacoes = input.observacoes.trim().slice(0, 1000);
  const autor = criadoPor.trim().slice(0, 60) || 'admin';

  const counterRef = doc(db, 'contadores', 'crm_empresas');
  let createdId = '';

  try {
    createdId = await runTransaction(db, async (tx) => {
      const counterSnap = await tx.get(counterRef);
      const current = counterSnap.exists()
        ? Number(counterSnap.data().ultimo_numero ?? 0)
        : 0;
      const next = current + 1;
      const empId = `EMP-${String(next).padStart(4, '0')}`;

      tx.set(counterRef, {
        ultimo_numero: next,
        atualizado_em: serverTimestamp(),
      });

      tx.set(doc(db, 'crm_empresas', empId), {
        id: empId,
        razao_social: razaoSocial,
        cnpj,
        segmento,
        responsavel_comercial: responsavel,
        telefone,
        email,
        cidade_uf: cidadeUf,
        observacoes,
        ativo: true,
        criado_por: autor,
        criado_em: serverTimestamp(),
      });

      return empId;
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'crm_empresas');
  }

  await registrarAuditLog({
    acao: 'crm_empresa_criada',
    categoria: 'crm',
    entidade: 'crm_empresas',
    entidade_id: createdId,
    descricao: `Empresa cliente ${createdId} (${razaoSocial}) cadastrada no CRM.`,
    detalhes: {
      razao_social: razaoSocial,
      cnpj,
      segmento,
    },
    ator,
  });

  return {
    id: createdId,
    razao_social: razaoSocial,
    cnpj,
    segmento,
    responsavel_comercial: responsavel,
    telefone,
    email,
    cidade_uf: cidadeUf,
    observacoes,
    ativo: true,
    criado_por: autor,
    criado_em: new Date(),
  };
}

export async function importarParceiroParaCrm(
  parceiro: ParceiroRecebedor,
  criadoPor: string
): Promise<CrmEmpresa> {
  return criarCrmEmpresa(
    {
      razao_social: parceiro.razao_social,
      cnpj: parceiro.cnpj,
      segmento: 'Parceiro Vortex Pagamentos',
      responsavel_comercial: parceiro.contato,
      telefone: parceiro.contato,
      email: parceiro.email,
      cidade_uf: '',
      observacoes: `Importado de parceiros_recebedores (${parceiro.codigo_parceiro}).`,
    },
    criadoPor
  );
}

export async function atualizarCrmEmpresa(
  empresaId: string,
  input: CrmEmpresaInput & { ativo: boolean },
  ator?: AuditActor
): Promise<void> {
  const razaoSocial = input.razao_social.trim().slice(0, 120);
  if (razaoSocial.length < 2) {
    throw new ValidationError('Informe o nome ou Razão Social da empresa cliente.');
  }

  const path = `crm_empresas/${empresaId}`;
  try {
    await updateDoc(doc(db, 'crm_empresas', empresaId), {
      razao_social: razaoSocial,
      cnpj: input.cnpj.trim() ? formatCpfCnpj(input.cnpj).slice(0, 18) : '',
      segmento: input.segmento.trim().slice(0, 80),
      responsavel_comercial: input.responsavel_comercial.trim().slice(0, 100),
      telefone: input.telefone.trim()
        ? formatPhoneBR(input.telefone).slice(0, 20)
        : '',
      email: input.email.trim().toLowerCase().slice(0, 120),
      cidade_uf: input.cidade_uf.trim().slice(0, 80),
      observacoes: input.observacoes.trim().slice(0, 1000),
      ativo: input.ativo,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  await registrarAuditLog({
    acao: 'crm_empresa_editada',
    categoria: 'crm',
    entidade: 'crm_empresas',
    entidade_id: empresaId,
    descricao: `Empresa cliente ${empresaId} (${razaoSocial}) atualizada no CRM.`,
    detalhes: {
      razao_social: razaoSocial,
      ativo: input.ativo,
      segmento: input.segmento.trim(),
    },
    ator,
  });
}

export async function listarCrmLeads(): Promise<CrmLead[]> {
  const path = 'crm_leads';
  try {
    const snap = await getDocs(
      query(
        collection(db, path),
        where('etapa_kanban', 'in', [
          'novo_lead',
          'qualificacao',
          'proposta_enviada',
          'negociacao',
          'fechado_ganho',
          'perdido',
        ])
      )
    );
    return snap.docs
      .map((d) => mapLead(d.data(), d.id))
      .sort(
        (a, b) =>
          (b.atualizado_em?.getTime() ?? 0) - (a.atualizado_em?.getTime() ?? 0)
      );
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function criarCrmLead(
  input: CrmLeadInput,
  ator?: AuditActor
): Promise<CrmLead> {
  const empresaId = input.empresa_id.trim();
  const empresaNome = input.empresa_nome.trim().slice(0, 120);
  const nomeCliente = input.nome_cliente.trim().slice(0, 120);

  if (!/^EMP-\d{4}$/.test(empresaId)) {
    throw new ValidationError(
      'Selecione uma empresa cliente válida para vincular este lead.'
    );
  }
  if (nomeCliente.length < 2) {
    throw new ValidationError('Informe o nome do cliente / lead.');
  }

  const cpfCnpj = input.cpf_cnpj.trim()
    ? formatCpfCnpj(input.cpf_cnpj).slice(0, 18)
    : '';
  const email = input.email.trim().toLowerCase().slice(0, 120);
  const telefone = input.telefone.trim()
    ? formatPhoneBR(input.telefone).slice(0, 20)
    : '';
  const origem = input.origem.trim().slice(0, 60) || 'Carteira';
  const valorEstimado = Number.isFinite(input.valor_estimado)
    ? Math.max(0, Number(input.valor_estimado.toFixed(2)))
    : 0;
  const responsavel = input.responsavel.trim().slice(0, 80);
  const proximoContato = input.proximo_contato.trim().slice(0, 20);
  const notas = input.notas.trim().slice(0, 1000);

  const counterRef = doc(db, 'contadores', 'crm_leads');
  let createdId = '';

  try {
    createdId = await runTransaction(db, async (tx) => {
      const counterSnap = await tx.get(counterRef);
      const current = counterSnap.exists()
        ? Number(counterSnap.data().ultimo_numero ?? 0)
        : 0;
      const next = current + 1;
      const leadId = `LEAD-${String(next).padStart(4, '0')}`;

      tx.set(counterRef, {
        ultimo_numero: next,
        atualizado_em: serverTimestamp(),
      });

      tx.set(doc(db, 'crm_leads', leadId), {
        id: leadId,
        empresa_id: empresaId,
        empresa_nome: empresaNome,
        nome_cliente: nomeCliente,
        cpf_cnpj: cpfCnpj,
        email,
        telefone,
        origem,
        valor_estimado: valorEstimado,
        etapa_kanban: input.etapa_kanban,
        responsavel,
        proximo_contato: proximoContato,
        notas,
        criado_em: serverTimestamp(),
        atualizado_em: serverTimestamp(),
      });

      return leadId;
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'crm_leads');
  }

  await registrarAuditLog({
    acao: 'crm_lead_criado',
    categoria: 'crm',
    entidade: 'crm_leads',
    entidade_id: createdId,
    descricao: `Lead ${createdId} (${nomeCliente}) criado na empresa ${empresaId} · etapa "${input.etapa_kanban}".`,
    detalhes: {
      empresa_id: empresaId,
      valor_estimado: valorEstimado,
      etapa_kanban: input.etapa_kanban,
    },
    ator,
  });

  return {
    id: createdId,
    empresa_id: empresaId,
    empresa_nome: empresaNome,
    nome_cliente: nomeCliente,
    cpf_cnpj: cpfCnpj,
    email,
    telefone,
    origem,
    valor_estimado: valorEstimado,
    etapa_kanban: input.etapa_kanban,
    responsavel,
    proximo_contato: proximoContato,
    notas,
    criado_em: new Date(),
    atualizado_em: new Date(),
  };
}

export async function atualizarCrmLead(
  leadId: string,
  input: CrmLeadInput,
  ator?: AuditActor
): Promise<void> {
  const nomeCliente = input.nome_cliente.trim().slice(0, 120);
  if (nomeCliente.length < 2) {
    throw new ValidationError('Informe o nome do cliente / lead.');
  }

  const valorEstimado = Number.isFinite(input.valor_estimado)
    ? Math.max(0, Number(input.valor_estimado.toFixed(2)))
    : 0;

  const path = `crm_leads/${leadId}`;
  try {
    await updateDoc(doc(db, 'crm_leads', leadId), {
      empresa_id: input.empresa_id.trim(),
      empresa_nome: input.empresa_nome.trim().slice(0, 120),
      nome_cliente: nomeCliente,
      cpf_cnpj: input.cpf_cnpj.trim()
        ? formatCpfCnpj(input.cpf_cnpj).slice(0, 18)
        : '',
      email: input.email.trim().toLowerCase().slice(0, 120),
      telefone: input.telefone.trim()
        ? formatPhoneBR(input.telefone).slice(0, 20)
        : '',
      origem: input.origem.trim().slice(0, 60) || 'Carteira',
      valor_estimado: valorEstimado,
      etapa_kanban: input.etapa_kanban,
      responsavel: input.responsavel.trim().slice(0, 80),
      proximo_contato: input.proximo_contato.trim().slice(0, 20),
      notas: input.notas.trim().slice(0, 1000),
      atualizado_em: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  await registrarAuditLog({
    acao: 'crm_lead_editado',
    categoria: 'crm',
    entidade: 'crm_leads',
    entidade_id: leadId,
    descricao: `Lead ${leadId} (${nomeCliente}) atualizado no CRM.`,
    detalhes: {
      empresa_id: input.empresa_id.trim(),
      valor_estimado: valorEstimado,
      etapa_kanban: input.etapa_kanban,
    },
    ator,
  });
}

export async function moverLeadKanban(
  leadId: string,
  novaEtapa: EtapaKanban,
  etapaAnterior?: EtapaKanban,
  ator?: AuditActor
): Promise<void> {
  const path = `crm_leads/${leadId}`;
  try {
    await updateDoc(doc(db, 'crm_leads', leadId), {
      etapa_kanban: novaEtapa,
      atualizado_em: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  await registrarAuditLog({
    acao: 'crm_lead_etapa_movida',
    categoria: 'crm',
    entidade: 'crm_leads',
    entidade_id: leadId,
    descricao: etapaAnterior
      ? `Lead ${leadId} movido no Kanban de "${etapaAnterior}" para "${novaEtapa}".`
      : `Lead ${leadId} movido no Kanban para "${novaEtapa}".`,
    detalhes: {
      etapa_anterior: etapaAnterior ?? null,
      etapa_nova: novaEtapa,
    },
    ator,
  });
}
