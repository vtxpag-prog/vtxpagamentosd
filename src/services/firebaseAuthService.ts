import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type Unsubscribe,
  type User,
} from 'firebase/auth';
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
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import type { DiretrizPermissao } from './gestoresService';

export const BOOTSTRAP_ADMIN_EMAIL = 'vtxtechnologia@gmail.com';

export const ALL_ADMIN_DIRETRIZES: DiretrizPermissao[] = [
  'crm_kanban',
  'parceiros',
  'clientes',
  'transacoes',
  'relatorios',
  'mensagens',
  'pacotes',
];

export type AdminGoogleRoleType = 'master' | 'gestor';

export interface AdminGoogleRole {
  uid: string;
  email: string;
  nome: string;
  role: AdminGoogleRoleType;
  diretrizes_permissoes: DiretrizPermissao[];
  ativo: boolean;
  criado_por_uid: string;
  criado_em: Date | null;
  atualizado_em: Date | null;
  authMetodo?: 'google' | 'custom_token';
}

export type FirebaseAdminLoginResult =
  | {
      ok: true;
      user: User;
      adminRole: AdminGoogleRole;
      idToken: string;
    }
  | {
      ok: false;
      motivo: string;
    };

function mapAdminDoc(data: Record<string, unknown>, docId: string): AdminGoogleRole {
  const perms = Array.isArray(data.diretrizes_permissoes)
    ? (data.diretrizes_permissoes.filter((p) => typeof p === 'string') as DiretrizPermissao[])
    : [];
  return {
    uid: String(data.uid ?? docId),
    email: String(data.email ?? ''),
    nome: String(data.nome ?? ''),
    role: data.role === 'master' ? 'master' : 'gestor',
    diretrizes_permissoes: perms.length > 0 ? perms : ['crm_kanban'],
    ativo: Boolean(data.ativo),
    criado_por_uid: String(data.criado_por_uid ?? docId),
    criado_em: data.criado_em instanceof Timestamp ? data.criado_em.toDate() : null,
    atualizado_em: data.atualizado_em instanceof Timestamp ? data.atualizado_em.toDate() : null,
    authMetodo: 'google',
  };
}

export async function resolverPapelAdminFirebase(
  user: User
): Promise<AdminGoogleRole | null> {
  // Verifica primeiro se é uma sessão de homologação via Custom Token emitido pelo backend
  try {
    const tokenResult = await user.getIdTokenResult();
    const claims = tokenResult.claims ?? {};
    if (claims.vortex_custom_auth === true) {
      const roleClaim: AdminGoogleRoleType =
        claims.vortex_role === 'master' ? 'master' : 'gestor';
      const usuarioClaim = String(claims.vortex_usuario ?? user.uid).trim();
      const rawPerms = Array.isArray(claims.vortex_permissoes)
        ? (claims.vortex_permissoes.filter((p): p is DiretrizPermissao =>
            typeof p === 'string' &&
            ALL_ADMIN_DIRETRIZES.includes(p as DiretrizPermissao)
          ))
        : [];
      const permissoes =
        roleClaim === 'master'
          ? ALL_ADMIN_DIRETRIZES
          : rawPerms.length > 0
            ? rawPerms
            : (['crm_kanban'] as DiretrizPermissao[]);

      return {
        uid: user.uid,
        email: usuarioClaim,
        nome:
          roleClaim === 'master'
            ? 'Master Admin (Custom Token)'
            : `Gestor ${usuarioClaim} (Custom Token)`,
        role: roleClaim,
        diretrizes_permissoes: permissoes,
        ativo: true,
        criado_por_uid: user.uid,
        criado_em: new Date(),
        atualizado_em: new Date(),
        authMetodo: 'custom_token',
      };
    }
  } catch {
    // Segue para validação padrão Google Firebase Auth
  }

  const email = (user.email ?? '').trim().toLowerCase();
  if (!user.emailVerified || !email) {
    return null;
  }

  const isBootstrapMaster = email === BOOTSTRAP_ADMIN_EMAIL;
  const adminRef = doc(db, 'admins', user.uid);

  let snap;
  try {
    snap = await getDoc(adminRef);
  } catch (error) {
    if (isBootstrapMaster) {
      return {
        uid: user.uid,
        email,
        nome: (user.displayName ?? 'Master Admin').slice(0, 120),
        role: 'master',
        diretrizes_permissoes: ALL_ADMIN_DIRETRIZES,
        ativo: true,
        criado_por_uid: user.uid,
        criado_em: new Date(),
        atualizado_em: new Date(),
        authMetodo: 'google',
      };
    }
    handleFirestoreError(error, OperationType.GET, `admins/${user.uid}`);
  }

  if (snap.exists()) {
    const mapped = mapAdminDoc(snap.data(), snap.id);
    if (!mapped.ativo) {
      return null;
    }
    return mapped;
  }

  if (isBootstrapMaster) {
    const nome = (user.displayName ?? 'Master Admin').trim().slice(0, 120) || 'Master Admin';
    try {
      await setDoc(adminRef, {
        uid: user.uid,
        email,
        nome,
        role: 'master',
        diretrizes_permissoes: ALL_ADMIN_DIRETRIZES,
        ativo: true,
        criado_por_uid: user.uid,
        criado_em: serverTimestamp(),
        atualizado_em: serverTimestamp(),
      });
    } catch {
      // Mesmo se falhar criação inicial, o bootstrap email é master válido nas regras
    }
    return {
      uid: user.uid,
      email,
      nome,
      role: 'master',
      diretrizes_permissoes: ALL_ADMIN_DIRETRIZES,
      ativo: true,
      criado_por_uid: user.uid,
      criado_em: new Date(),
      atualizado_em: new Date(),
      authMetodo: 'google',
    };
  }

  return null;
}

export async function loginAdminComGoogle(): Promise<FirebaseAdminLoginResult> {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });

  let user: User;
  try {
    const cred = await signInWithPopup(auth, provider);
    user = cred.user;
  } catch (err) {
    const code =
      err && typeof err === 'object' && 'code' in err
        ? String((err as { code?: unknown }).code ?? '')
        : '';
    if (code === 'auth/popup-closed-by-user') {
      return { ok: false, motivo: 'Login com Google cancelado pelo usuário.' };
    }
    if (code === 'auth/popup-blocked') {
      return {
        ok: false,
        motivo: 'O navegador bloqueou a janela do Google. Permita pop-ups e tente novamente.',
      };
    }
    return {
      ok: false,
      motivo: 'Não foi possível concluir a autenticação com o Google Firebase Auth.',
    };
  }

  if (!user.emailVerified || !user.email) {
    await signOut(auth).catch(() => undefined);
    return {
      ok: false,
      motivo: 'Sua conta Google não possui e-mail verificado.',
    };
  }

  const adminRole = await resolverPapelAdminFirebase(user);
  if (!adminRole) {
    await signOut(auth).catch(() => undefined);
    return {
      ok: false,
      motivo: `A conta ${user.email} não possui autorização RBAC ativa neste painel. Solicite liberação ao Master Admin.`,
    };
  }

  const idToken = await user.getIdToken();
  return {
    ok: true,
    user,
    adminRole,
    idToken,
  };
}

export async function logoutFirebaseAuth(): Promise<void> {
  await signOut(auth).catch(() => undefined);
}

export function subscribeFirebaseAuthState(
  callback: (user: User | null) => void
): Unsubscribe {
  return onAuthStateChanged(auth, callback);
}

export async function listarContasGoogleAdmins(): Promise<AdminGoogleRole[]> {
  const path = 'admins';
  try {
    const snap = await getDocs(
      query(collection(db, path), where('ativo', 'in', [true, false]))
    );
    return snap.docs
      .map((d) => mapAdminDoc(d.data(), d.id))
      .sort((a, b) => a.email.localeCompare(b.email));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function salvarContaGoogleAdmin(input: {
  uid: string;
  email: string;
  nome: string;
  role: AdminGoogleRoleType;
  diretrizes_permissoes: DiretrizPermissao[];
  ativo: boolean;
}): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('Autentique-se com Google Master Admin para gerenciar contas RBAC.');
  }

  const uid = input.uid.trim();
  const email = input.email.trim().toLowerCase().slice(0, 120);
  const nome = input.nome.trim().slice(0, 120);
  const perms =
    input.role === 'master'
      ? ALL_ADMIN_DIRETRIZES
      : Array.from(new Set(input.diretrizes_permissoes)).slice(0, 10);

  if (!/^[a-zA-Z0-9_-]{6,128}$/.test(uid)) {
    throw new Error('UID Firebase inválido.');
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('E-mail Google inválido.');
  }
  if (nome.length < 2) {
    throw new Error('Nome inválido.');
  }
  if (perms.length === 0) {
    throw new Error('Selecione ao menos uma permissão.');
  }

  const docRef = doc(db, 'admins', uid);
  const path = `admins/${uid}`;
  try {
    const snap = await getDoc(docRef);
    if (snap.exists()) {
      await updateDoc(docRef, {
        nome,
        role: input.role,
        diretrizes_permissoes: perms,
        ativo: input.ativo,
        atualizado_em: serverTimestamp(),
      });
    } else {
      await setDoc(docRef, {
        uid,
        email,
        nome,
        role: input.role,
        diretrizes_permissoes: perms,
        ativo: input.ativo,
        criado_por_uid: currentUser.uid,
        criado_em: serverTimestamp(),
        atualizado_em: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}
