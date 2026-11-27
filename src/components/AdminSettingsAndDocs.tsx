import { useState, type FormEvent } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Database,
  Edit3,
  Eye,
  EyeOff,
  FileCode2,
  Gift,
  KeyRound,
  Lock,
  Plus,
  Webhook,
  X,
} from 'lucide-react';
import {
  alterarSenhaAdmin,
  alternarStatusPlanoPontos,
  atualizarDadosEmpresaConfig,
  type ConfiguracaoSistema,
  salvarPlanoPontos,
} from '../services/adminService';
import { ValidationError } from '../services/clientesService';
import type { PlanoPontos } from '../services/pagamentosService';
import { formatCpfCnpj } from '../utils/formatters';

interface AdminSettingsSectionProps {
  config: ConfiguracaoSistema;
  onConfigUpdated: (next: ConfiguracaoSistema) => void;
}

export function AdminSystemSettingsSection({
  config,
  onConfigUpdated,
}: AdminSettingsSectionProps) {
  const [nomeEmpresa, setNomeEmpresa] = useState(config.nome_empresa);
  const [cnpj, setCnpj] = useState(config.cnpj);
  const [emailContato, setEmailContato] = useState(config.email_contato);
  const [dadosErro, setDadosErro] = useState<string | null>(null);
  const [dadosOk, setDadosOk] = useState(false);
  const [salvandoDados, setSalvandoDados] = useState(false);

  const [senhaAtual, setSenhaAtual] = useState('');
  const [novaSenha, setNovaSenha] = useState('');
  const [confirmaSenha, setConfirmaSenha] = useState('');
  const [senhaErro, setSenhaErro] = useState<string | null>(null);
  const [senhaOk, setSenhaOk] = useState(false);
  const [salvandoSenha, setSalvandoSenha] = useState(false);

  const [mostrarMascaraDetalhada, setMostrarMascaraDetalhada] = useState(false);

  const handleSaveEmpresa = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setDadosErro(null);
    setDadosOk(false);
    setSalvandoDados(true);
    try {
      const next = await atualizarDadosEmpresaConfig({
        nome_empresa: nomeEmpresa,
        cnpj,
        email_contato: emailContato,
      });
      onConfigUpdated(next);
      setDadosOk(true);
    } catch (error) {
      if (error instanceof ValidationError) {
        setDadosErro(error.message);
      } else {
        setDadosErro('Não foi possível salvar os dados da empresa.');
      }
    } finally {
      setSalvandoDados(false);
    }
  };

  const handleSaveSenha = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setSenhaErro(null);
    setSenhaOk(false);
    if (novaSenha !== confirmaSenha) {
      setSenhaErro('A nova senha e a confirmação não coincidem.');
      return;
    }
    setSalvandoSenha(true);
    try {
      const next = await alterarSenhaAdmin(senhaAtual, novaSenha);
      onConfigUpdated(next);
      setSenhaAtual('');
      setNovaSenha('');
      setConfirmaSenha('');
      setSenhaOk(true);
    } catch (error) {
      if (error instanceof ValidationError) {
        setSenhaErro(error.message);
      } else {
        setSenhaErro('Não foi possível alterar a senha administrativa.');
      }
    } finally {
      setSalvandoSenha(false);
    }
  };

  const maskedCredentials = [
    {
      label: 'Cielo Merchant ID',
      envKey: 'CIELO_MERCHANT_ID',
      masked: mostrarMascaraDetalhada
        ? 'cielo-mrch-••••-••••-••••-0001-prod'
        : '••••••••-••••-••••-••••-••••••••••••',
    },
    {
      label: 'Cielo Merchant Key',
      envKey: 'CIELO_MERCHANT_KEY',
      masked: mostrarMascaraDetalhada
        ? 'KEY_CIELO_••••••••••••••••••••••••78A9'
        : '••••••••••••••••••••••••••••••••••••',
    },
    {
      label: 'Pix PSP Client ID',
      envKey: 'PIX_PSP_CLIENT_ID',
      masked: mostrarMascaraDetalhada
        ? 'pix_psp_••••••••••••••••••••_vtx'
        : '••••••••••••••••••••••••••••••••',
    },
    {
      label: 'Chave Pix Recebedora',
      envKey: 'PIX_CHAVE_CNPJ',
      masked: config.cnpj,
    },
    {
      label: 'Segredo Webhook',
      envKey: 'WEBHOOK_SECRET_TOKEN',
      masked: mostrarMascaraDetalhada
        ? 'whsec_vortex_••••••••••••••••••92F1'
        : '••••••••••••••••••••••••••••••',
    },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900">
          Configurações do Sistema
        </h1>
        <p className="text-sm text-slate-600">
          Dados cadastrais da empresa, segurança de acesso administrativo e visualização
          mascarada das integrações.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Dados da Empresa */}
        <form
          onSubmit={handleSaveEmpresa}
          className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
        >
          <div className="pb-3 border-b border-slate-100">
            <h2 className="font-display text-base font-bold text-slate-900">
              Dados Institucionais
            </h2>
            <p className="text-xs text-slate-500">
              Persistidos em configuracoes_sistema/geral no Firestore.
            </p>
          </div>

          {dadosErro && (
            <div className="p-3 text-xs font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg">
              {dadosErro}
            </div>
          )}
          {dadosOk && (
            <div className="p-3 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Dados institucionais atualizados com sucesso.</span>
            </div>
          )}

          <label className="block space-y-1">
            <span className="text-xs font-semibold text-slate-700">
              Nome da empresa *
            </span>
            <input
              type="text"
              required
              value={nomeEmpresa}
              onChange={(e) => setNomeEmpresa(e.target.value)}
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-semibold text-slate-700">CNPJ *</span>
            <input
              type="text"
              required
              value={cnpj}
              onChange={(e) => setCnpj(formatCpfCnpj(e.target.value))}
              className="w-full px-3.5 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-semibold text-slate-700">
              E-mail de contato *
            </span>
            <input
              type="email"
              required
              value={emailContato}
              onChange={(e) => setEmailContato(e.target.value)}
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
            />
          </label>

          <button
            type="submit"
            disabled={salvandoDados}
            className="px-5 py-2 text-xs sm:text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer"
          >
            {salvandoDados ? 'Salvando...' : 'Salvar dados da empresa'}
          </button>
        </form>

        {/* Alterar Senha de Administrador */}
        <form
          onSubmit={handleSaveSenha}
          className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
        >
          <div className="pb-3 border-b border-slate-100 flex items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-base font-bold text-slate-900">
                Alterar senha de administrador
              </h2>
              <p className="text-xs text-slate-500">
                Usuário fixo: <span className="font-mono font-semibold">{config.admin_usuario}</span>
              </p>
            </div>
            <Lock className="w-4 h-4 text-slate-400" aria-hidden="true" />
          </div>

          {senhaErro && (
            <div className="p-3 text-xs font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg">
              {senhaErro}
            </div>
          )}
          {senhaOk && (
            <div className="p-3 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Senha administrativa alterada com sucesso.</span>
            </div>
          )}

          <label className="block space-y-1">
            <span className="text-xs font-semibold text-slate-700">Senha atual *</span>
            <input
              type="password"
              required
              value={senhaAtual}
              onChange={(e) => setSenhaAtual(e.target.value)}
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-semibold text-slate-700">
              Nova senha (mín. 6 caracteres) *
            </span>
            <input
              type="password"
              required
              value={novaSenha}
              onChange={(e) => setNovaSenha(e.target.value)}
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-semibold text-slate-700">
              Confirmar nova senha *
            </span>
            <input
              type="password"
              required
              value={confirmaSenha}
              onChange={(e) => setConfirmaSenha(e.target.value)}
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
            />
          </label>

          <button
            type="submit"
            disabled={salvandoSenha}
            className="px-5 py-2 text-xs sm:text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer"
          >
            {salvandoSenha ? 'Atualizando...' : 'Atualizar senha'}
          </button>
        </form>
      </div>

      {/* Credenciais Mascaradas Cielo e Pix */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-blue-700" aria-hidden="true" />
            <div>
              <h2 className="font-display text-base font-bold text-slate-900">
                Credenciais Mascaradas — Cielo & Pix
              </h2>
              <p className="text-xs text-slate-500">
                As chaves reais devem ser configuradas exclusivamente nas variáveis de
                ambiente do servidor (.env / Secrets).
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setMostrarMascaraDetalhada((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
          >
            {mostrarMascaraDetalhada ? (
              <>
                <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Ocultar prefixos</span>
              </>
            ) : (
              <>
                <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Visualizar formato</span>
              </>
            )}
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {maskedCredentials.map((cred) => (
            <div
              key={cred.envKey}
              className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-1"
            >
              <p className="text-xs font-semibold text-slate-700">{cred.label}</p>
              <p className="font-mono text-xs text-slate-900 truncate">{cred.masked}</p>
              <p className="font-mono text-[11px] text-slate-500">
                Variável: {cred.envKey}
              </p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

interface AdminPackagesSectionProps {
  planos: PlanoPontos[];
  onRefresh: () => Promise<void>;
}

export function AdminPackagesSection({
  planos,
  onRefresh,
}: AdminPackagesSectionProps) {
  const [formOpen, setFormOpen] = useState(false);
  const [editId, setEditId] = useState<string | undefined>(undefined);
  const [quantidade, setQuantidade] = useState('100');
  const [valor, setValor] = useState('10.00');
  const [bonus, setBonus] = useState('0');
  const [ativo, setAtivo] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  const openNew = () => {
    setEditId(undefined);
    setQuantidade('250');
    setValor('22.50');
    setBonus('20');
    setAtivo(true);
    setErro(null);
    setFormOpen(true);
  };

  const openEdit = (p: PlanoPontos) => {
    setEditId(p.id);
    setQuantidade(String(p.quantidade_pontos));
    setValor(p.valor.toFixed(2));
    setBonus(String(p.bonus));
    setAtivo(p.ativo);
    setErro(null);
    setFormOpen(true);
  };

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setErro(null);
    setSalvando(true);
    try {
      await salvarPlanoPontos({
        id: editId,
        quantidade_pontos: Number(quantidade),
        valor: Number(valor.replace(',', '.')),
        bonus: Number(bonus),
        ativo,
      });
      setFormOpen(false);
      await onRefresh();
    } catch (error) {
      if (error instanceof ValidationError) {
        setErro(error.message);
      } else {
        setErro('Erro ao salvar pacote de pontos no Firestore.');
      }
    } finally {
      setSalvando(false);
    }
  };

  const handleToggle = async (p: PlanoPontos) => {
    await alternarStatusPlanoPontos(p);
    await onRefresh();
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900">
            Pacotes de Pontos VTXMais
          </h1>
          <p className="text-sm text-slate-600">
            Adicione, edite ou desative pacotes exibidos na área de compra de pontos do
            cliente.
          </p>
        </div>

        <button
          type="button"
          onClick={openNew}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer"
        >
          <Plus className="w-4 h-4" aria-hidden="true" />
          <span>Novo pacote VTXMais</span>
        </button>
      </div>

      {formOpen && (
        <form
          onSubmit={handleSubmit}
          className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
        >
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <h2 className="font-display text-base font-bold text-slate-900">
              {editId ? `Editar pacote (${editId})` : 'Novo pacote VTXMais'}
            </h2>
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="p-1.5 text-slate-500 hover:text-slate-900 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {erro && (
            <div className="p-3 text-xs font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg">
              {erro}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
            <label className="block space-y-1">
              <span className="text-xs font-semibold text-slate-700">
                Quantidade de pontos *
              </span>
              <input
                type="number"
                min={1}
                required
                value={quantidade}
                onChange={(e) => setQuantidade(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-semibold text-slate-700">Valor (R$) *</span>
              <input
                type="number"
                step="0.01"
                min="0.50"
                required
                value={valor}
                onChange={(e) => setValor(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-semibold text-slate-700">
                Pontos bônus *
              </span>
              <input
                type="number"
                min={0}
                required
                value={bonus}
                onChange={(e) => setBonus(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
              />
            </label>

            <label className="flex items-center gap-2 pt-6 cursor-pointer">
              <input
                type="checkbox"
                checked={ativo}
                onChange={(e) => setAtivo(e.target.checked)}
                className="w-4 h-4 accent-blue-700"
              />
              <span className="text-sm font-medium text-slate-700">Pacote ativo</span>
            </label>
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="px-4 py-2 text-xs font-semibold text-slate-700 border border-slate-300 rounded-lg cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={salvando}
              className="px-5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer"
            >
              {salvando ? 'Salvando...' : 'Salvar pacote'}
            </button>
          </div>
        </form>
      )}

      <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
        <table className="w-full text-left border-collapse text-sm">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
              <th className="py-3 px-4">ID</th>
              <th className="py-3 px-4">Pontos Base</th>
              <th className="py-3 px-4">Bônus</th>
              <th className="py-3 px-4">Total Creditado</th>
              <th className="py-3 px-4 text-right">Valor</th>
              <th className="py-3 px-4">Status</th>
              <th className="py-3 px-4 text-right">Ações</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {planos.map((p) => (
              <tr key={p.id} className="hover:bg-slate-50/70">
                <td className="py-3 px-4 font-mono text-xs text-slate-600">{p.id}</td>
                <td className="py-3 px-4 font-mono font-semibold text-slate-900 tabular-nums">
                  {p.quantidade_pontos.toLocaleString('pt-BR')} pts
                </td>
                <td className="py-3 px-4 font-mono text-xs text-blue-700 tabular-nums">
                  +{p.bonus.toLocaleString('pt-BR')} pts
                </td>
                <td className="py-3 px-4 font-mono text-xs font-semibold text-slate-900 tabular-nums">
                  {(p.quantidade_pontos + p.bonus).toLocaleString('pt-BR')} pts
                </td>
                <td className="py-3 px-4 text-right font-mono font-semibold text-slate-900 tabular-nums">
                  {p.valor.toLocaleString('pt-BR', {
                    style: 'currency',
                    currency: 'BRL',
                  })}
                </td>
                <td className="py-3 px-4 text-xs font-semibold">
                  <span className={p.ativo ? 'text-emerald-700' : 'text-slate-500'}>
                    {p.ativo ? 'Ativo' : 'Desativado'}
                  </span>
                </td>
                <td className="py-3 px-4 text-right whitespace-nowrap space-x-2">
                  <button
                    type="button"
                    onClick={() => openEdit(p)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100 border border-slate-200 rounded-md cursor-pointer"
                  >
                    <Edit3 className="w-3 h-3" aria-hidden="true" />
                    <span>Editar</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleToggle(p)}
                    className="px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100 border border-slate-200 rounded-md cursor-pointer"
                  >
                    {p.ativo ? 'Desativar' : 'Ativar'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

interface AdminIntegrationsProps {
  onAbrirWebhooks?: () => void;
}

export function AdminIntegrationsAndHelpSection({
  onAbrirWebhooks,
}: AdminIntegrationsProps) {
  const onboardingSteps = [
    '1. Altere a senha inicial padrão (admin3256) na aba Configurações.',
    '2. Confira os dados da Vórtex Consultoria Ltda (CNPJ 53.834.080/0001-47).',
    '3. Cadastre suas empresas parceiras em A · Parceiros com taxas de Crédito, Débito e Pix.',
    '4. Ajuste ou crie pacotes de pontos VTXMais na aba Pacotes VTXMais.',
    '5. Configure suas chaves de produção Cielo e Pix no arquivo .env / Secrets do servidor.',
    '6. Teste o cadastro de cliente na Landing Page para gerar o código VTX-000001 e realizar um pagamento.',
  ];

  const tablesSummary = [
    {
      tabela: 'clientes_pagadores',
      campos: 'codigo_usuario (VTX-000001), nome, cpf_cnpj, email, telefone, data_cadastro, ultimo_acesso',
    },
    {
      tabela: 'parceiros_recebedores',
      campos: 'codigo_parceiro (PARC-0001), razao_social, cnpj, contato, email, taxa_credito, taxa_debito, taxa_pix, ativo, data_cadastro',
    },
    {
      tabela: 'planos_pontos',
      campos: 'id, quantidade_pontos, valor, bonus, ativo',
    },
    {
      tabela: 'transacoes',
      campos: 'id (TRX-000001), codigo_usuario, codigo_parceiro, nome_parceiro, valor, taxa_aplicada, valor_final, forma_pagamento, parcelas, finalidade, pontos_comprados, status, data, comprovante_url, codigo_autorizacao',
    },
    {
      tabela: 'pix_cobrancas',
      campos: 'txid, transacao_id, codigo_usuario, valor_final, chave_pix, brcode, psp_location, provedor, status_psp, e2e_id, expira_em',
    },
    {
      tabela: 'webhook_eventos',
      campos: 'id, provedor (cielo|pix), canal_rota, transacao_id, status_anterior, status_novo, codigo_autorizacao, situacao, tentativas, recebido_em',
    },
    {
      tabela: 'contadores',
      campos: 'ultimo_numero, atualizado_em (clientes_pagadores, parceiros_recebedores, transacoes)',
    },
    {
      tabela: 'configuracoes_sistema',
      campos: 'admin_usuario, admin_senha (SHA-256), senha_padrao_ativa, nome_empresa, cnpj, email_contato, atualizado_em',
    },
    {
      tabela: 'audit_logs',
      campos: 'id, acao, categoria, entidade, entidade_id, ator_usuario, ator_perfil, descricao, detalhes, criado_em (append-only)',
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900">
            Integrações Externas, Chaves & Arquitetura
          </h1>
          <p className="text-sm text-slate-600">
            Guia técnico de chaves Cielo e PSP Pix, atalho para o monitor de webhooks e
            documentação do banco Firestore.
          </p>
        </div>

        {onAbrirWebhooks && (
          <button
            type="button"
            onClick={onAbrirWebhooks}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors cursor-pointer"
          >
            <Webhook className="w-4 h-4" aria-hidden="true" />
            <span>Abrir Monitor de Webhooks Cielo & Pix</span>
          </button>
        )}
      </div>

      {/* Guia de Inserção de Chaves Cielo, Pix e Webhook */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <div className="flex items-center gap-2 text-blue-700">
            <FileCode2 className="w-4 h-4 shrink-0" aria-hidden="true" />
            <h2 className="font-display text-sm font-bold text-slate-900">
              API Cielo (Merchant ID & Key)
            </h2>
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            Insira <span className="font-mono text-slate-900">CIELO_MERCHANT_ID</span> e{' '}
            <span className="font-mono text-slate-900">CIELO_MERCHANT_KEY</span> em{' '}
            <span className="font-mono">.env</span> (ou painel de Secrets) e conecte a rota
            server-side no ponto marcado em{' '}
            <span className="font-mono">src/services/pagamentosService.ts</span>:
          </p>
          <pre className="bg-slate-950 text-slate-100 p-3 rounded-lg text-[11px] font-mono overflow-x-auto">
{`// INSERIR INTEGRAÇÃO API CIELO — Merchant ID / Merchant Key aqui
// POST https://api.cieloecommerce.cielo.com.br/1/sales/
// Headers: MerchantId, MerchantKey`}
          </pre>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <div className="flex items-center gap-2 text-blue-700">
            <Gift className="w-4 h-4 shrink-0" aria-hidden="true" />
            <h2 className="font-display text-sm font-bold text-slate-900">
              Chaves da API Pix (PSP)
            </h2>
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            Configure <span className="font-mono text-slate-900">PIX_PSP_CLIENT_ID</span>,{' '}
            <span className="font-mono text-slate-900">PIX_PSP_CLIENT_SECRET</span> e{' '}
            <span className="font-mono text-slate-900">PIX_CHAVE_CNPJ</span> no servidor e
            substitua o gerador EMV em <span className="font-mono">gerarPayloadPixCopiaECola</span>:
          </p>
          <pre className="bg-slate-950 text-slate-100 p-3 rounded-lg text-[11px] font-mono overflow-x-auto">
{`// INSERIR INTEGRAÇÃO API PIX (PSP / Banco Central) aqui
// Retornar payload BRCode dinâmico (cob) + txid oficial`}
          </pre>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <div className="flex items-center gap-2 text-blue-700">
            <Webhook className="w-4 h-4 shrink-0" aria-hidden="true" />
            <h2 className="font-display text-sm font-bold text-slate-900">
              Webhooks Cielo & Pix (Ativos)
            </h2>
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            Configure no painel da Cielo e do PSP Pix os endpoints protegidos por{' '}
            <span className="font-mono text-slate-900">WEBHOOK_SECRET_TOKEN</span> via
            cabeçalho <span className="font-mono">Authorization: Bearer</span> ou{' '}
            <span className="font-mono">x-webhook-token</span>:
          </p>
          <pre className="bg-slate-950 text-slate-100 p-3 rounded-lg text-[11px] font-mono overflow-x-auto">
{`POST /api/webhooks/pagamentos (unificado)
POST /api/webhooks/cielo      (Cielo E-Commerce)
POST /api/webhooks/pix        (Pix PSP / Bacen)
// Atualiza transacoes/{TRX-XXXXXX} no Firestore`}
          </pre>
        </div>
      </div>

      {/* Primeiros Passos + Estrutura Firestore */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-blue-700" aria-hidden="true" />
            <h2 className="font-display text-base font-bold text-slate-900">
              Ajuda — Primeiros Passos
            </h2>
          </div>
          <ol className="space-y-2.5 text-sm text-slate-700">
            {onboardingSteps.map((step) => (
              <li key={step} className="leading-relaxed">
                {step}
              </li>
            ))}
          </ol>
        </div>

        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-center gap-2">
            <Database className="w-4 h-4 text-blue-700" aria-hidden="true" />
            <h2 className="font-display text-base font-bold text-slate-900">
              Estrutura do Banco Firestore & Fluxo de Dados
            </h2>
          </div>
          <div className="divide-y divide-slate-100 text-xs">
            {tablesSummary.map((tbl) => (
              <div key={tbl.tabela} className="py-2.5 space-y-0.5">
                <p className="font-mono font-bold text-blue-700">{tbl.tabela}</p>
                <p className="text-slate-600 font-mono">{tbl.campos}</p>
              </div>
            ))}
          </div>
          <p className="text-xs text-slate-500 pt-2 border-t border-slate-100">
            Fluxo: Landing Page → Cadastro Único (VTX-000001) → Portal de Pagamento /
            Compra de Pontos → Registro em transacoes (TRX-000001) → Conciliação e
            Relatórios no Painel Administrativo.
          </p>
        </div>
      </div>
    </div>
  );
}
