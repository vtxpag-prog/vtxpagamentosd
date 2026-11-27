import { useEffect, useState, type FormEvent } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Edit3,
  KeyRound,
  RefreshCw,
  Shield,
  ShieldCheck,
  UserPlus,
  X,
} from 'lucide-react';
import {
  atualizarDiretrizesGestor,
  criarGestorSistema,
  DIRETRIZES_DISPONIVEIS,
  gerarCredenciaisAleatoriasGestor,
  type DiretrizPermissao,
  type GestorSistema,
} from '../services/gestoresService';
import {
  ALL_ADMIN_DIRETRIZES,
  BOOTSTRAP_ADMIN_EMAIL,
  listarContasGoogleAdmins,
  salvarContaGoogleAdmin,
  type AdminGoogleRole,
  type AdminGoogleRoleType,
} from '../services/firebaseAuthService';
import { ValidationError } from '../services/clientesService';
import { formatFirestoreDate } from '../utils/formatters';
import { validarForcaSenha } from '../utils/passwordStrength';
import { PasswordInput } from './PasswordInput';
import { PasswordStrengthIndicator } from './PasswordStrengthIndicator';

interface AdminGestoresSectionProps {
  gestores: GestorSistema[];
  isFirebaseMaster?: boolean;
  onRefresh: () => Promise<void>;
}

export function AdminGestoresSection({
  gestores,
  isFirebaseMaster = false,
  onRefresh,
}: AdminGestoresSectionProps) {
  const [formAberto, setFormAberto] = useState(false);
  const [nomeExibicao, setNomeExibicao] = useState('');
  const [usuario, setUsuario] = useState('');
  const [senhaPadrao, setSenhaPadrao] = useState('');
  const [diretrizesSelecionadas, setDiretrizesSelecionadas] = useState<
    DiretrizPermissao[]
  >(['crm_kanban']);
  const [diretrizesTexto, setDiretrizesTexto] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  // Credenciais recém-geradas para entrega ao gestor
  const [credenciaisCriadas, setCredenciaisCriadas] = useState<{
    usuario: string;
    senha: string;
    nome: string;
  } | null>(null);
  const [copiado, setCopiado] = useState(false);

  // Edição de diretrizes de gestor existente
  const [editandoGestor, setEditandoGestor] = useState<GestorSistema | null>(null);
  const [editDiretrizes, setEditDiretrizes] = useState<DiretrizPermissao[]>([]);
  const [editTexto, setEditTexto] = useState('');
  const [editAtivo, setEditAtivo] = useState(true);
  const [editErro, setEditErro] = useState<string | null>(null);

  // Gestão de Contas Google RBAC (/admins/{uid})
  const [googleAdmins, setGoogleAdmins] = useState<AdminGoogleRole[]>([]);
  const [rbacFormAberto, setRbacFormAberto] = useState(false);
  const [rbacUid, setRbacUid] = useState('');
  const [rbacEmail, setRbacEmail] = useState('');
  const [rbacNome, setRbacNome] = useState('');
  const [rbacRole, setRbacRole] = useState<AdminGoogleRoleType>('gestor');
  const [rbacPerms, setRbacPerms] = useState<DiretrizPermissao[]>(['crm_kanban']);
  const [rbacAtivo, setRbacAtivo] = useState(true);
  const [rbacSalvando, setRbacSalvando] = useState(false);
  const [rbacErro, setRbacErro] = useState<string | null>(null);

  const carregarGoogleAdmins = async () => {
    if (!isFirebaseMaster) return;
    try {
      const lista = await listarContasGoogleAdmins();
      setGoogleAdmins(lista);
    } catch {
      setGoogleAdmins([]);
    }
  };

  useEffect(() => {
    void carregarGoogleAdmins();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isFirebaseMaster]);

  const handleSalvarGoogleAdmin = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setRbacErro(null);
    setRbacSalvando(true);
    try {
      await salvarContaGoogleAdmin({
        uid: rbacUid,
        email: rbacEmail,
        nome: rbacNome,
        role: rbacRole,
        diretrizes_permissoes: rbacRole === 'master' ? ALL_ADMIN_DIRETRIZES : rbacPerms,
        ativo: rbacAtivo,
      });
      setRbacFormAberto(false);
      setRbacUid('');
      setRbacEmail('');
      setRbacNome('');
      await carregarGoogleAdmins();
    } catch (error) {
      setRbacErro(
        error instanceof Error
          ? error.message
          : 'Não foi possível salvar a conta Google RBAC.'
      );
    } finally {
      setRbacSalvando(false);
    }
  };

  const handleGerarAleatorio = (nomeBase = nomeExibicao) => {
    const { usuario: u, senha: s } = gerarCredenciaisAleatoriasGestor(nomeBase);
    setUsuario(u);
    setSenhaPadrao(s);
  };

  const abrirComandoGeracao = () => {
    setErro(null);
    setCredenciaisCriadas(null);
    setNomeExibicao('');
    const { usuario: u, senha: s } = gerarCredenciaisAleatoriasGestor();
    setUsuario(u);
    setSenhaPadrao(s);
    setDiretrizesSelecionadas(['crm_kanban']);
    setDiretrizesTexto(
      'Focar no cadastro das empresas clientes, acompanhamento dos leads no Kanban e atualização das negociações futuras.'
    );
    setFormAberto(true);
  };

  const togglePermissao = (
    lista: DiretrizPermissao[],
    setLista: (next: DiretrizPermissao[]) => void,
    item: DiretrizPermissao
  ) => {
    if (lista.includes(item)) {
      setLista(lista.filter((i) => i !== item));
    } else {
      setLista([...lista, item]);
    }
  };

  const handleCriarGestor = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setErro(null);

    const forcaSenha = validarForcaSenha(senhaPadrao);
    if (!forcaSenha.valida) {
      setErro(
        forcaSenha.mensagemErro ??
          'A senha padrão inicial deve conter no mínimo 8 caracteres, números e símbolos.'
      );
      return;
    }

    setSalvando(true);
    try {
      const criado = await criarGestorSistema({
        usuario,
        nome_exibicao: nomeExibicao,
        senha_padrao: senhaPadrao,
        diretrizes_permissoes: diretrizesSelecionadas,
        diretrizes_texto: diretrizesTexto,
      });
      setCredenciaisCriadas({
        usuario: criado.usuario,
        senha: senhaPadrao,
        nome: criado.nome_exibicao,
      });
      setFormAberto(false);
      await onRefresh();
    } catch (error) {
      if (error instanceof ValidationError) {
        setErro(error.message);
      } else {
        setErro('Não foi possível criar o usuário gerencial no Firestore.');
      }
    } finally {
      setSalvando(false);
    }
  };

  const handleCopiarCredenciais = async () => {
    if (!credenciaisCriadas) return;
    const texto = `Acesso Gestor Vortex Pagamentos\nGestor: ${credenciaisCriadas.nome}\nUsuário: ${credenciaisCriadas.usuario}\nSenha padrão inicial: ${credenciaisCriadas.senha}\n(No primeiro login será obrigatório informar CPF, e-mail, WhatsApp e criar uma nova senha.)`;
    try {
      await navigator.clipboard.writeText(texto);
      setCopiado(true);
      setTimeout(() => setCopiado(false), 2500);
    } catch {
      setCopiado(false);
    }
  };

  const abrirEdicaoDiretrizes = (g: GestorSistema) => {
    setEditandoGestor(g);
    setEditDiretrizes([...g.diretrizes_permissoes]);
    setEditTexto(g.diretrizes_texto);
    setEditAtivo(g.ativo);
    setEditErro(null);
  };

  const handleSalvarEdicao = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!editandoGestor) return;
    setEditErro(null);
    setSalvando(true);
    try {
      await atualizarDiretrizesGestor(editandoGestor.usuario, {
        diretrizes_permissoes: editDiretrizes,
        diretrizes_texto: editTexto,
        ativo: editAtivo,
      });
      setEditandoGestor(null);
      await onRefresh();
    } catch (error) {
      if (error instanceof ValidationError) {
        setEditErro(error.message);
      } else {
        setEditErro('Não foi possível atualizar as diretrizes do gestor.');
      }
    } finally {
      setSalvando(false);
    }
  };

  const getLabelPermissao = (id: DiretrizPermissao): string =>
    DIRETRIZES_DISPONIVEIS.find((d) => d.id === id)?.titulo ?? id;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900">
            Comando de Gestores & Diretrizes
          </h1>
          <p className="text-sm text-slate-600">
            Gere usuários e senhas iniciais para gestores do site com acesso restrito às
            diretrizes definidas por você. No 1º login, CPF, e-mail, WhatsApp e troca da
            senha padrão são obrigatórios.
          </p>
        </div>

        <button
          type="button"
          onClick={abrirComandoGeracao}
          className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <UserPlus className="w-4 h-4" aria-hidden="true" />
          <span>Gerar usuário e senha de gestor</span>
        </button>
      </div>

      {/* Cartão com Credenciais Recém-Geradas */}
      {credenciaisCriadas && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-emerald-800">
              <CheckCircle2 className="w-5 h-5 shrink-0" aria-hidden="true" />
              <h2 className="font-display text-base font-bold text-slate-900">
                Usuário gerencial criado: {credenciaisCriadas.nome}
              </h2>
            </div>

            <button
              type="button"
              onClick={() => void handleCopiarCredenciais()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer"
            >
              {copiado ? (
                <>
                  <Check className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Credenciais copiadas</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Copiar usuário e senha</span>
                </>
              )}
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
            <div className="bg-white border border-emerald-200 rounded-lg px-4 py-2.5">
              <p className="text-xs text-slate-500">Usuário gerado</p>
              <p className="font-mono font-bold text-slate-900">
                {credenciaisCriadas.usuario}
              </p>
            </div>
            <div className="bg-white border border-emerald-200 rounded-lg px-4 py-2.5">
              <p className="text-xs text-slate-500">Senha padrão inicial</p>
              <p className="font-mono font-bold text-slate-900">
                {credenciaisCriadas.senha}
              </p>
            </div>
          </div>

          <p className="text-xs text-emerald-900">
            No primeiro acesso deste usuário, o sistema exigirá preenchimento completo de{' '}
            <span className="font-semibold">CPF, e-mail, telefone/WhatsApp</span> e a{' '}
            <span className="font-semibold">substituição obrigatória da senha padrão</span>.
          </p>
        </div>
      )}

      {/* Formulário Gerador de Usuário e Senha */}
      {formAberto && (
        <form
          onSubmit={handleCriarGestor}
          className="bg-white border border-slate-200 rounded-xl p-6 space-y-5"
        >
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <div className="flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-blue-700" aria-hidden="true" />
              <h2 className="font-display text-base font-bold text-slate-900">
                Gerar Novo Usuário Gerencial
              </h2>
            </div>
            <button
              type="button"
              onClick={() => setFormAberto(false)}
              className="p-1.5 text-slate-500 hover:text-slate-900 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {erro && (
            <div className="p-3 text-xs sm:text-sm font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg">
              {erro}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <label className="block space-y-1">
              <span className="text-xs font-semibold text-slate-700">
                Nome / Identificação do Gestor *
              </span>
              <input
                type="text"
                required
                value={nomeExibicao}
                onChange={(e) => setNomeExibicao(e.target.value)}
                placeholder="Ex.: Mariana Silva (Comercial)"
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-semibold text-slate-700">
                Usuário de acesso *
              </span>
              <input
                type="text"
                required
                value={usuario}
                onChange={(e) => setUsuario(e.target.value.toLowerCase())}
                placeholder="gestor.vtx.0001"
                className="w-full px-3.5 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-semibold text-slate-700">
                Senha padrão inicial *
              </span>
              <div className="flex gap-2">
                <div className="flex-1 min-w-0">
                  <PasswordInput
                    defaultVisible
                    required
                    minLength={8}
                    value={senhaPadrao}
                    onChange={(e) => setSenhaPadrao(e.target.value)}
                    placeholder="Mín. 8 chars, nº e símbolo"
                    className="w-full px-3.5 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => handleGerarAleatorio()}
                  title="Gerar usuário e senha aleatórios"
                  className="inline-flex items-center gap-1 px-3 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-lg shrink-0 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Gerar</span>
                </button>
              </div>
            </label>
          </div>

          <PasswordStrengthIndicator
            senha={senhaPadrao}
            labelPrefix="Força da senha padrão inicial"
          />

          <div className="space-y-2.5">
            <p className="text-xs font-semibold text-slate-700">
              Diretrizes de Acesso Liberadas (o gestor verá apenas os módulos abaixo) *
            </p>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {DIRETRIZES_DISPONIVEIS.map((dir) => {
                const checked = diretrizesSelecionadas.includes(dir.id);
                return (
                  <label
                    key={dir.id}
                    className={`flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-colors ${
                      checked
                        ? 'bg-blue-50/70 border-blue-300'
                        : 'bg-slate-50 border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        togglePermissao(
                          diretrizesSelecionadas,
                          setDiretrizesSelecionadas,
                          dir.id
                        )
                      }
                      className="mt-0.5 w-4 h-4 accent-blue-700"
                    />
                    <div className="space-y-0.5">
                      <p className="text-xs font-bold text-slate-900">{dir.titulo}</p>
                      <p className="text-[11px] text-slate-600 leading-snug">
                        {dir.descricao}
                      </p>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>

          <label className="block space-y-1">
            <span className="text-xs font-semibold text-slate-700">
              Diretrizes e instruções do Master Admin para este gestor
            </span>
            <textarea
              rows={2}
              value={diretrizesTexto}
              onChange={(e) => setDiretrizesTexto(e.target.value)}
              placeholder="Descreva metas, limites operacionais e orientações que ficarão visíveis para este gestor..."
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700 resize-none"
            />
          </label>

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setFormAberto(false)}
              className="px-4 py-2 text-xs font-semibold text-slate-700 border border-slate-300 rounded-lg cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={salvando}
              className="px-5 py-2 text-xs sm:text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer"
            >
              {salvando ? 'Gerando acesso...' : 'Confirmar e gerar gestor'}
            </button>
          </div>
        </form>
      )}

      {/* Lista de Gestores Cadastrados */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
        <table className="w-full text-left border-collapse text-sm">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
              <th className="py-3 px-4">Gestor / Usuário</th>
              <th className="py-3 px-4">Cadastro (1º Login)</th>
              <th className="py-3 px-4">Diretrizes Liberadas</th>
              <th className="py-3 px-4">Status</th>
              <th className="py-3 px-4 text-right">Ações</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {gestores.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-10 text-center text-sm text-slate-500">
                  Nenhum usuário gerencial criado ainda. Clique em &ldquo;Gerar usuário e
                  senha de gestor&rdquo; para criar o primeiro acesso.
                </td>
              </tr>
            ) : (
              gestores.map((g) => (
                <tr key={g.usuario} className="hover:bg-slate-50/70 align-top">
                  <td className="py-3.5 px-4">
                    <p className="font-semibold text-slate-900">{g.nome_exibicao}</p>
                    <p className="font-mono text-xs text-blue-700">{g.usuario}</p>
                    {g.criado_em && (
                      <p className="text-[11px] text-slate-400 tabular-nums mt-0.5">
                        Criado: {formatFirestoreDate(g.criado_em)}
                      </p>
                    )}
                  </td>
                  <td className="py-3.5 px-4 text-xs">
                    {g.primeiro_login_pendente ? (
                      <span className="font-semibold text-amber-700">
                        Aguardando 1º login (CPF, e-mail, WhatsApp e troca de senha)
                      </span>
                    ) : (
                      <div className="space-y-0.5 text-slate-700">
                        <p className="font-mono tabular-nums">CPF: {g.cpf}</p>
                        <p>{g.email}</p>
                        <p className="tabular-nums">{g.telefone}</p>
                      </div>
                    )}
                  </td>
                  <td className="py-3.5 px-4 text-xs space-y-1 max-w-xs">
                    <ul className="space-y-0.5 text-slate-800 font-medium">
                      {g.diretrizes_permissoes.map((p) => (
                        <li key={p} className="flex items-center gap-1.5">
                          <Shield className="w-3 h-3 text-blue-700 shrink-0" />
                          <span>{getLabelPermissao(p)}</span>
                        </li>
                      ))}
                    </ul>
                    {g.diretrizes_texto && (
                      <p className="text-[11px] text-slate-500 line-clamp-2 pt-1">
                        &ldquo;{g.diretrizes_texto}&rdquo;
                      </p>
                    )}
                  </td>
                  <td className="py-3.5 px-4 text-xs font-semibold">
                    <span className={g.ativo ? 'text-emerald-700' : 'text-slate-500'}>
                      {g.ativo ? 'Ativo' : 'Desativado'}
                    </span>
                  </td>
                  <td className="py-3.5 px-4 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => abrirEdicaoDiretrizes(g)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 border border-slate-200 rounded-md cursor-pointer"
                    >
                      <Edit3 className="w-3 h-3" aria-hidden="true" />
                      <span>Editar diretrizes</span>
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Modal Editar Diretrizes */}
      {editandoGestor && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
          onClick={() => setEditandoGestor(null)}
        >
          <form
            onSubmit={handleSalvarEdicao}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl bg-white border border-slate-200 rounded-xl p-6 space-y-4 max-h-[88vh] overflow-y-auto"
          >
            <div className="flex items-start justify-between gap-4 pb-3 border-b border-slate-200">
              <div>
                <p className="font-mono text-xs text-blue-700">
                  {editandoGestor.usuario}
                </p>
                <h2 className="font-display text-lg font-bold text-slate-900">
                  Editar Diretrizes — {editandoGestor.nome_exibicao}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setEditandoGestor(null)}
                className="p-1.5 text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {editErro && (
              <div className="p-3 text-xs font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg">
                {editErro}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {DIRETRIZES_DISPONIVEIS.map((dir) => {
                const checked = editDiretrizes.includes(dir.id);
                return (
                  <label
                    key={dir.id}
                    className={`flex items-start gap-2.5 p-3 rounded-lg border cursor-pointer ${
                      checked
                        ? 'bg-blue-50/70 border-blue-300'
                        : 'bg-slate-50 border-slate-200'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        togglePermissao(editDiretrizes, setEditDiretrizes, dir.id)
                      }
                      className="mt-0.5 w-4 h-4 accent-blue-700"
                    />
                    <div>
                      <p className="text-xs font-bold text-slate-900">{dir.titulo}</p>
                      <p className="text-[11px] text-slate-600">{dir.descricao}</p>
                    </div>
                  </label>
                );
              })}
            </div>

            <label className="block space-y-1">
              <span className="text-xs font-semibold text-slate-700">
                Diretrizes / Orientações do Master Admin
              </span>
              <textarea
                rows={2}
                value={editTexto}
                onChange={(e) => setEditTexto(e.target.value)}
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg resize-none"
              />
            </label>

            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={editAtivo}
                onChange={(e) => setEditAtivo(e.target.checked)}
                className="w-4 h-4 accent-blue-700"
              />
              <span className="text-sm font-medium text-slate-700">
                Acesso ativo ao painel
              </span>
            </label>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditandoGestor(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 border border-slate-300 rounded-lg cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={salvando}
                className="px-5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer"
              >
                {salvando ? 'Salvando...' : 'Salvar diretrizes'}
              </button>
            </div>
          </form>
        </div>
      )}
      {/* Gestão RBAC Google Firebase Auth (/admins/{uid}) */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <h2 className="font-display text-base font-bold text-slate-900 flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-blue-700" aria-hidden="true" />
              <span>Contas Google Autorizadas (Firebase Auth RBAC)</span>
            </h2>
            <p className="text-xs text-slate-600">
              Apenas contas listadas em <span className="font-mono">/admins/&#123;uid&#125;</span>{' '}
              (ou o Master bootstrap <span className="font-mono">{BOOTSTRAP_ADMIN_EMAIL}</span>)
              podem ler e gravar coleções administrativas restritas no Firestore.
            </p>
          </div>
          {isFirebaseMaster && (
            <button
              type="button"
              onClick={() => {
                setRbacErro(null);
                setRbacUid('');
                setRbacEmail('');
                setRbacNome('');
                setRbacRole('gestor');
                setRbacPerms(['crm_kanban']);
                setRbacAtivo(true);
                setRbacFormAberto((prev) => !prev);
              }}
              className="px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer"
            >
              {rbacFormAberto ? 'Fechar formulário RBAC' : 'Autorizar conta Google (UID)'}
            </button>
          )}
        </div>

        {!isFirebaseMaster ? (
          <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3.5 py-2.5">
            Autentique com sua conta Google Master no topo do painel para listar e gerenciar
            permissões RBAC de outros operadores Google.
          </p>
        ) : (
          <>
            {rbacFormAberto && (
              <form
                onSubmit={handleSalvarGoogleAdmin}
                className="bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-3"
              >
                {rbacErro && (
                  <div className="p-2.5 text-xs font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg">
                    {rbacErro}
                  </div>
                )}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <label className="block space-y-1">
                    <span className="text-xs font-semibold text-slate-700">UID Firebase *</span>
                    <input
                      type="text"
                      required
                      value={rbacUid}
                      onChange={(e) => setRbacUid(e.target.value)}
                      placeholder="UID da conta Google"
                      className="w-full px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-lg bg-white"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-xs font-semibold text-slate-700">E-mail Google *</span>
                    <input
                      type="email"
                      required
                      value={rbacEmail}
                      onChange={(e) => setRbacEmail(e.target.value)}
                      placeholder="operador@empresa.com"
                      className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-xs font-semibold text-slate-700">Nome *</span>
                    <input
                      type="text"
                      required
                      value={rbacNome}
                      onChange={(e) => setRbacNome(e.target.value)}
                      placeholder="Nome do operador"
                      className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-xs font-semibold text-slate-700">Papel RBAC</span>
                    <select
                      value={rbacRole}
                      onChange={(e) => setRbacRole(e.target.value as AdminGoogleRoleType)}
                      className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="gestor">Gestor (por diretrizes)</option>
                      <option value="master">Master Admin (total)</option>
                    </select>
                  </label>
                </div>

                {rbacRole === 'gestor' && (
                  <div className="flex flex-wrap gap-2">
                    {DIRETRIZES_DISPONIVEIS.map((dir) => {
                      const active = rbacPerms.includes(dir.id);
                      return (
                        <label
                          key={dir.id}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs rounded-md border cursor-pointer ${
                            active
                              ? 'bg-blue-50 border-blue-300 text-blue-900 font-semibold'
                              : 'bg-white border-slate-200 text-slate-700'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={active}
                            onChange={() => togglePermissao(rbacPerms, setRbacPerms, dir.id)}
                            className="accent-blue-700"
                          />
                          <span>{dir.id}</span>
                        </label>
                      );
                    })}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={rbacAtivo}
                      onChange={(e) => setRbacAtivo(e.target.checked)}
                      className="accent-blue-700"
                    />
                    <span>Conta RBAC ativa</span>
                  </label>
                  <button
                    type="submit"
                    disabled={rbacSalvando}
                    className="px-4 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer"
                  >
                    {rbacSalvando ? 'Salvando...' : 'Salvar conta RBAC'}
                  </button>
                </div>
              </form>
            )}

            <div className="overflow-x-auto border border-slate-100 rounded-lg">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <th className="py-2.5 px-3">E-mail / UID</th>
                    <th className="py-2.5 px-3">Papel</th>
                    <th className="py-2.5 px-3">Diretrizes</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3 text-right">Ação</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {googleAdmins.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-5 text-center text-slate-500">
                        Nenhuma conta registrada em /admins ainda.
                      </td>
                    </tr>
                  ) : (
                    googleAdmins.map((adm) => (
                      <tr key={adm.uid} className="hover:bg-slate-50">
                        <td className="py-2.5 px-3">
                          <p className="font-semibold text-slate-900">{adm.nome}</p>
                          <p className="text-slate-600">{adm.email}</p>
                          <p className="font-mono text-[10px] text-slate-400">{adm.uid}</p>
                        </td>
                        <td className="py-2.5 px-3 font-semibold uppercase text-blue-800">
                          {adm.role}
                        </td>
                        <td className="py-2.5 px-3 text-slate-700">
                          {adm.diretrizes_permissoes.join(', ')}
                        </td>
                        <td className="py-2.5 px-3 font-semibold">
                          <span className={adm.ativo ? 'text-emerald-700' : 'text-slate-500'}>
                            {adm.ativo ? 'Ativo' : 'Inativo'}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          <button
                            type="button"
                            onClick={() => {
                              setRbacUid(adm.uid);
                              setRbacEmail(adm.email);
                              setRbacNome(adm.nome);
                              setRbacRole(adm.role);
                              setRbacPerms(adm.diretrizes_permissoes);
                              setRbacAtivo(adm.ativo);
                              setRbacErro(null);
                              setRbacFormAberto(true);
                            }}
                            className="px-2.5 py-1 border border-slate-200 rounded text-slate-700 hover:bg-slate-100 cursor-pointer"
                          >
                            Editar
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
