import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  formatCpfCnpj,
  formatPhoneBR,
  isValidCpfCnpjFormat,
  isValidVtxCode,
  normalizeVtxCodeInput,
  onlyDigits,
} from '../utils/formatters';

export interface ClientePagador {
  codigo_usuario: string;
  nome: string;
  cpf_cnpj: string;
  email: string;
  telefone: string;
  codigo_parceiro_indicador: string;
  data_cadastro: Date | null;
  ultimo_acesso: Date | null;
}

export interface CadastroClienteInput {
  nome: string;
  cpf_cnpj: string;
  email: string;
  telefone: string;
  codigo_parceiro_indicador?: string;
}

export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

function parseTimestamp(value: unknown): Date | null {
  if (value instanceof Timestamp) {
    return value.toDate();
  }
  return null;
}

function normalizeParceiroIndicador(raw?: string): string {
  const cleaned = (raw ?? '').trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
  if (!cleaned) return '';
  if (/^\d{1,4}$/.test(cleaned)) {
    return `PARC-${cleaned.padStart(4, '0')}`;
  }
  if (/^PARC\d{4}$/.test(cleaned)) {
    return `PARC-${cleaned.slice(4)}`;
  }
  return cleaned;
}

function mapClienteDoc(data: Record<string, unknown>): ClientePagador {
  return {
    codigo_usuario: String(data.codigo_usuario ?? ''),
    nome: String(data.nome ?? ''),
    cpf_cnpj: String(data.cpf_cnpj ?? ''),
    email: String(data.email ?? ''),
    telefone: String(data.telefone ?? ''),
    codigo_parceiro_indicador: String(data.codigo_parceiro_indicador ?? ''),
    data_cadastro: parseTimestamp(data.data_cadastro),
    ultimo_acesso: parseTimestamp(data.ultimo_acesso),
  };
}

async function validarParceiroIndicadorAtivo(codigoIndicador: string): Promise<void> {
  if (!codigoIndicador) return;
  if (!/^PARC-[0-9]{4}$/.test(codigoIndicador)) {
    throw new ValidationError(
      'O código do parceiro indicador deve estar no formato PARC-0001 (ou digite os 4 dígitos).'
    );
  }
  const path = `parceiros_recebedores/${codigoIndicador}`;
  let snap;
  try {
    snap = await getDoc(doc(db, 'parceiros_recebedores', codigoIndicador));
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
  if (!snap.exists()) {
    throw new ValidationError(
      `Código de parceiro indicador ${codigoIndicador} não encontrado.`
    );
  }
  const dados = snap.data();
  if (!dados.ativo) {
    throw new ValidationError(
      `O parceiro indicador ${codigoIndicador} está inativo no momento.`
    );
  }
}

export async function cadastrarClientePagador(
  input: CadastroClienteInput
): Promise<ClientePagador> {
  const nome = input.nome.trim().slice(0, 120);
  const cpfCnpjFormatted = formatCpfCnpj(input.cpf_cnpj);
  const email = input.email.trim().toLowerCase().slice(0, 120);
  const telefoneFormatted = formatPhoneBR(input.telefone);
  const codigoIndicador = normalizeParceiroIndicador(input.codigo_parceiro_indicador);

  if (nome.length < 3) {
    throw new ValidationError('Informe seu nome completo (mínimo de 3 caracteres).');
  }
  if (!isValidCpfCnpjFormat(cpfCnpjFormatted)) {
    throw new ValidationError('Informe um CPF (11 dígitos) ou CNPJ (14 dígitos) válido.');
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new ValidationError('Informe um endereço de e-mail válido.');
  }
  if (onlyDigits(telefoneFormatted).length < 10) {
    throw new ValidationError('Informe um telefone ou WhatsApp válido com DDD.');
  }

  await validarParceiroIndicadorAtivo(codigoIndicador);

  // Verifica se CPF/CNPJ já possui cadastro existente
  const clientesRef = collection(db, 'clientes_pagadores');
  try {
    const existingQuery = query(
      clientesRef,
      where('cpf_cnpj', '==', cpfCnpjFormatted),
      limit(1)
    );
    const existingSnap = await getDocs(existingQuery);
    if (!existingSnap.empty) {
      const existingData = existingSnap.docs[0].data();
      throw new ValidationError(
        `Este CPF/CNPJ já está cadastrado com o código ${existingData.codigo_usuario}. Utilize a opção "Já tenho meu código VTX".`
      );
    }
  } catch (error) {
    if (error instanceof ValidationError) throw error;
    handleFirestoreError(error, OperationType.LIST, 'clientes_pagadores');
  }

  const counterRef = doc(db, 'contadores', 'clientes_pagadores');
  let generatedCode = '';

  try {
    generatedCode = await runTransaction(db, async (transaction) => {
      const counterSnap = await transaction.get(counterRef);
      const currentNumber = counterSnap.exists()
        ? Number(counterSnap.data().ultimo_numero ?? 0)
        : 0;
      const nextNumber = currentNumber + 1;
      const codigo = `VTX-${String(nextNumber).padStart(6, '0')}`;
      const clienteRef = doc(db, 'clientes_pagadores', codigo);

      transaction.set(counterRef, {
        ultimo_numero: nextNumber,
        atualizado_em: serverTimestamp(),
      });

      transaction.set(clienteRef, {
        codigo_usuario: codigo,
        nome,
        cpf_cnpj: cpfCnpjFormatted,
        email,
        telefone: telefoneFormatted,
        codigo_parceiro_indicador: codigoIndicador,
        data_cadastro: serverTimestamp(),
        ultimo_acesso: serverTimestamp(),
      });

      return codigo;
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'clientes_pagadores');
  }

  // Busca documento salvo para retornar timestamps reais do servidor
  const createdPath = `clientes_pagadores/${generatedCode}`;
  try {
    const createdSnap = await getDoc(doc(db, 'clientes_pagadores', generatedCode));
    if (createdSnap.exists()) {
      return mapClienteDoc(createdSnap.data());
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, createdPath);
  }

  return {
    codigo_usuario: generatedCode,
    nome,
    cpf_cnpj: cpfCnpjFormatted,
    email,
    telefone: telefoneFormatted,
    codigo_parceiro_indicador: codigoIndicador,
    data_cadastro: new Date(),
    ultimo_acesso: new Date(),
  };
}

export async function vincularParceiroIndicadorCliente(
  codigoUsuarioRaw: string,
  codigoParceiroRaw: string
): Promise<ClientePagador> {
  const codigoUsuario = normalizeVtxCodeInput(codigoUsuarioRaw.trim());
  if (!isValidVtxCode(codigoUsuario)) {
    throw new ValidationError('Código VTX inválido.');
  }

  const codigoIndicador = normalizeParceiroIndicador(codigoParceiroRaw);
  await validarParceiroIndicadorAtivo(codigoIndicador);

  const path = `clientes_pagadores/${codigoUsuario}`;
  const docRef = doc(db, 'clientes_pagadores', codigoUsuario);
  try {
    await updateDoc(docRef, {
      codigo_parceiro_indicador: codigoIndicador,
    });
    const refreshed = await getDoc(docRef);
    if (!refreshed.exists()) {
      throw new ValidationError(`Cliente ${codigoUsuario} não encontrado.`);
    }
    return mapClienteDoc(refreshed.data());
  } catch (error) {
    if (error instanceof ValidationError) throw error;
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function acessarPorCodigoVtx(codigoRaw: string): Promise<ClientePagador> {
  const codigo = normalizeVtxCodeInput(codigoRaw.trim());

  if (!isValidVtxCode(codigo)) {
    throw new ValidationError(
      'Informe um código VTX válido no formato VTX-000001 (ou digite os 6 dígitos).'
    );
  }

  const path = `clientes_pagadores/${codigo}`;
  const docRef = doc(db, 'clientes_pagadores', codigo);

  let snap;
  try {
    snap = await getDoc(docRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }

  if (!snap.exists()) {
    throw new ValidationError(
      `Código ${codigo} não encontrado. Confira os dígitos ou realize seu primeiro cadastro.`
    );
  }

  try {
    await updateDoc(docRef, {
      ultimo_acesso: serverTimestamp(),
    });
    const refreshed = await getDoc(docRef);
    return mapClienteDoc((refreshed.exists() ? refreshed.data() : snap.data()) ?? {});
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}
