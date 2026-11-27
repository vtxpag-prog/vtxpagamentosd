import {
  collection,
  doc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  where,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { ValidationError } from './clientesService';

export const EMAIL_ATENDIMENTO_VORTEX = 'vtxpag@gmail.com';

export type ContatoEmailStatus = 'enviado' | 'registrado_sem_smtp' | 'erro';

export interface MensagemContato {
  id: string;
  nome: string;
  email: string;
  telefone: string;
  mensagem: string;
  destinatario: string;
  data_envio: Date | null;
  email_status?: ContatoEmailStatus;
  email_mensagem?: string;
}

export interface EnviarMensagemInput {
  nome: string;
  email: string;
  telefone: string;
  mensagem: string;
}

export async function enviarMensagemContato(
  input: EnviarMensagemInput
): Promise<MensagemContato> {
  const nome = input.nome.trim().slice(0, 120);
  const email = input.email.trim().toLowerCase().slice(0, 120);
  const telefone = input.telefone.trim().slice(0, 20);
  const mensagem = input.mensagem.trim().slice(0, 2000);

  if (nome.length < 2) {
    throw new ValidationError('Informe seu nome completo.');
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new ValidationError('Informe um endereço de e-mail válido.');
  }
  if (telefone.replace(/\D/g, '').length < 10) {
    throw new ValidationError('Informe um telefone ou WhatsApp com DDD válido.');
  }
  if (mensagem.length < 3) {
    throw new ValidationError('Escreva sua mensagem antes de enviar.');
  }

  const id = `MSG-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`;
  const path = `mensagens_contato/${id}`;

  try {
    await setDoc(doc(db, 'mensagens_contato', id), {
      id,
      nome,
      email,
      telefone,
      mensagem,
      destinatario: EMAIL_ATENDIMENTO_VORTEX,
      data_envio: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }

  let emailStatus: ContatoEmailStatus = 'registrado_sem_smtp';
  let emailMensagem =
    'Mensagem registrada no painel de atendimento da Vortex Pagamentos.';

  if (typeof fetch !== 'undefined') {
    try {
      const resp = await fetch('/api/emails/contato', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mensagemId: id }),
      });
      const payload = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        statusEmail?: ContatoEmailStatus;
        message?: string;
        error?: string;
      };
      if (resp.ok && payload.ok) {
        emailStatus = payload.statusEmail ?? 'enviado';
        emailMensagem = payload.message ?? emailMensagem;
      } else {
        emailStatus = 'erro';
        emailMensagem =
          payload.error ??
          'Sua mensagem foi registrada no banco, mas houve falha ao encaminhar por SMTP.';
      }
    } catch {
      emailStatus = 'erro';
      emailMensagem =
        'Sua mensagem foi registrada no banco, mas não foi possível contactar o servidor SMTP.';
    }
  }

  return {
    id,
    nome,
    email,
    telefone,
    mensagem,
    destinatario: EMAIL_ATENDIMENTO_VORTEX,
    data_envio: new Date(),
    email_status: emailStatus,
    email_mensagem: emailMensagem,
  };
}

export async function listarMensagensContato(): Promise<MensagemContato[]> {
  const path = 'mensagens_contato';
  try {
    const snap = await getDocs(
      query(
        collection(db, path),
        where('destinatario', '==', EMAIL_ATENDIMENTO_VORTEX)
      )
    );
    return snap.docs
      .map((d) => {
        const data = d.data();
        return {
          id: String(data.id ?? d.id),
          nome: String(data.nome ?? ''),
          email: String(data.email ?? ''),
          telefone: String(data.telefone ?? ''),
          mensagem: String(data.mensagem ?? ''),
          destinatario: String(data.destinatario ?? EMAIL_ATENDIMENTO_VORTEX),
          data_envio:
            data.data_envio instanceof Timestamp ? data.data_envio.toDate() : null,
        };
      })
      .sort((a, b) => (b.data_envio?.getTime() ?? 0) - (a.data_envio?.getTime() ?? 0));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}
