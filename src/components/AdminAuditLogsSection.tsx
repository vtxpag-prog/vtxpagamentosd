import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  Download,
  FilterX,
  History,
  RefreshCw,
  Search,
  ShieldAlert,
} from 'lucide-react';
import {
  buscarTodosErrosApiParaExportacao,
  exportarAuditoriaFinanceiraCsv,
} from '../services/adminService';
import {
  exportarAuditLogsCsv,
  type AuditCategoria,
  type AuditLogEntry,
} from '../services/auditService';
import type { Transacao } from '../services/pagamentosService';
import { formatFirestoreDate } from '../utils/formatters';

interface AdminAuditLogsSectionProps {
  logs: AuditLogEntry[];
  transacoes?: Transacao[];
  adminApiToken?: string | null;
  onRefresh: () => Promise<void>;
}

const CATEGORIA_LABEL: Record<AuditCategoria, string> = {
  parceiros: 'Parceiros',
  transacoes: 'Transações',
  pacotes: 'Pacotes VTXMais',
  configuracoes: 'Configurações',
  gestores: 'Gestores',
  crm: 'CRM & Kanban',
  autenticacao: 'Autenticação',
};

const PERFIL_LABEL: Record<AuditLogEntry['ator_perfil'], string> = {
  master: 'Master Admin',
  gestor: 'Gestor',
  sistema: 'Sistema',
};

const ACAO_LABEL: Record<string, string> = {
  parceiro_criado: 'Parceiro cadastrado',
  parceiro_editado: 'Parceiro editado',
  parceiro_config_atualizada: 'Configuração personalizada do parceiro atualizada',
  parceiro_status_alterado: 'Status de parceiro alterado',
  parceiros_taxas_lote: 'Taxas de parceiros alteradas em lote',
  parceiros_status_lote: 'Status de parceiros alterado em lote',
  parceiros_notificacao_grupo: 'Comunicado enviado a grupo de parceiros',
  cliente_parceiro_indicador_atualizado: 'Parceiro indicador do cliente atualizado',
  transacao_status_atualizado: 'Status de transação alterado',
  transacoes_csv_exportadas: 'Histórico de transações exportado (CSV)',
  erros_api_csv_exportados: 'Logs de erros de API exportados (CSV)',
  auditoria_financeira_csv_exportada: 'Pacote de auditoria financeira exportado (CSV)',
  WEBHOOK_TRANSACAO_ATUALIZADA: 'Webhook atualizou transação',
  ERRO_API_STATUS_ATUALIZADO: 'Status de erro de API atualizado',
  plano_pontos_salvo: 'Pacote VTXMais salvo',
  plano_pontos_status_alterado: 'Status de pacote VTXMais alterado',
  config_empresa_atualizada: 'Configurações da empresa alteradas',
  admin_senha_alterada: 'Senha Master Admin alterada',
  config_push_admin_atualizada: 'Regras de alertas push FCM atualizadas',
  gestor_criado: 'Gestor criado',
  gestor_diretrizes_atualizadas: 'Diretrizes de gestor alteradas',
  gestor_status_alterado: 'Status de gestor alterado',
  gestor_primeiro_login: '1º acesso de gestor concluído',
  gestor_primeiro_login_concluido: '1º acesso de gestor concluído',
  painel_login: 'Login no painel administrativo',
  login_sucesso: 'Login realizado',
  login_falha: 'Tentativa de login inválida',
  crm_empresa_criada: 'Empresa CRM cadastrada',
  crm_empresa_editada: 'Empresa CRM editada',
  crm_lead_criado: 'Lead CRM criado',
  crm_lead_editado: 'Lead CRM editado',
  crm_lead_etapa_movida: 'Etapa Kanban alterada',
  crm_lead_etapa_alterada: 'Etapa Kanban alterada',
  regra_alerta_parceiro_salva: 'Regra de alerta crítico de parceiro salva',
  alerta_critico_parceiro_gerado: 'Alerta crítico de parceiro gerado',
  alerta_critico_teste_disparado: 'Teste de alerta crítico disparado',
  ajuste_preventivo_taxa_parceiro: 'Ajuste preventivo de taxa do parceiro',
  alerta_critico_resolvido: 'Alerta crítico de parceiro resolvido',
};

const ACOES_CRITICAS = new Set<string>([
  'parceiro_editado',
  'parceiro_config_atualizada',
  'parceiro_status_alterado',
  'parceiros_taxas_lote',
  'parceiros_status_lote',
  'transacao_status_atualizado',
  'WEBHOOK_TRANSACAO_ATUALIZADA',
  'plano_pontos_salvo',
  'plano_pontos_status_alterado',
  'config_empresa_atualizada',
  'admin_senha_alterada',
  'config_push_admin_atualizada',
  'gestor_criado',
  'gestor_diretrizes_atualizadas',
  'gestor_status_alterado',
  'gestor_primeiro_login',
  'alerta_critico_parceiro_gerado',
  'ajuste_preventivo_taxa_parceiro',
  'login_falha',
]);

function formatAcaoLabel(acao: string): string {
  if (ACAO_LABEL[acao]) return ACAO_LABEL[acao];
  return acao
    .split('_')
    .map((p) => (p ? p[0].toUpperCase() + p.slice(1) : p))
    .join(' ');
}

export function AdminAuditLogsSection({
  logs,
  transacoes = [],
  adminApiToken = null,
  onRefresh,
}: AdminAuditLogsSectionProps) {
  const [filtroCategoria, setFiltroCategoria] = useState<'todas' | AuditCategoria>(
    'todas'
  );
  const [filtroAcao, setFiltroAcao] = useState<string>('todas');
  const [dataInicio, setDataInicio] = useState<string>('');
  const [dataFim, setDataFim] = useState<string>('');
  const [somenteCriticas, setSomenteCriticas] = useState(false);
  const [busca, setBusca] = useState('');
  const [logExpandidoId, setLogExpandidoId] = useState<string | null>(null);
  const [atualizando, setAtualizando] = useState(false);
  const [exportandoFinanceiro, setExportandoFinanceiro] = useState(false);
  const [erroExportacao, setErroExportacao] = useState<string | null>(null);

  const tiposAcaoDisponiveis = useMemo(() => {
    const set = new Set<string>(Object.keys(ACAO_LABEL));
    for (const log of logs) {
      if (log.acao) set.add(log.acao);
    }
    return Array.from(set).sort((a, b) =>
      formatAcaoLabel(a).localeCompare(formatAcaoLabel(b), 'pt-BR')
    );
  }, [logs]);

  const logsFiltrados = useMemo(() => {
    const q = busca.trim().toLowerCase();
    const inicioDt = dataInicio ? new Date(`${dataInicio}T00:00:00`) : null;
    const fimDt = dataFim ? new Date(`${dataFim}T23:59:59.999`) : null;

    return logs.filter((item) => {
      if (filtroCategoria !== 'todas' && item.categoria !== filtroCategoria) {
        return false;
      }
      if (filtroAcao !== 'todas' && item.acao !== filtroAcao) {
        return false;
      }
      if (somenteCriticas && !ACOES_CRITICAS.has(item.acao)) {
        return false;
      }
      if (inicioDt) {
        if (!item.criado_em || item.criado_em < inicioDt) return false;
      }
      if (fimDt) {
        if (!item.criado_em || item.criado_em > fimDt) return false;
      }
      if (!q) return true;
      return (
        item.ator_usuario.toLowerCase().includes(q) ||
        item.acao.toLowerCase().includes(q) ||
        formatAcaoLabel(item.acao).toLowerCase().includes(q) ||
        item.entidade_id.toLowerCase().includes(q) ||
        item.descricao.toLowerCase().includes(q) ||
        item.detalhes.toLowerCase().includes(q)
      );
    });
  }, [logs, filtroCategoria, filtroAcao, somenteCriticas, dataInicio, dataFim, busca]);

  const resumo = useMemo(() => {
    const hoje = new Date();
    const logsHoje = logs.filter(
      (l) =>
        l.criado_em &&
        l.criado_em.getFullYear() === hoje.getFullYear() &&
        l.criado_em.getMonth() === hoje.getMonth() &&
        l.criado_em.getDate() === hoje.getDate()
    ).length;
    const criticas = logs.filter((l) => ACOES_CRITICAS.has(l.acao)).length;
    const atoresUnicos = new Set(logs.map((l) => l.ator_usuario)).size;
    return {
      total: logs.length,
      logsHoje,
      criticas,
      atoresUnicos,
    };
  }, [logs]);

  const temFiltroAtivo =
    filtroCategoria !== 'todas' ||
    filtroAcao !== 'todas' ||
    Boolean(dataInicio) ||
    Boolean(dataFim) ||
    somenteCriticas ||
    busca.trim().length > 0;

  const limparFiltros = () => {
    setFiltroCategoria('todas');
    setFiltroAcao('todas');
    setDataInicio('');
    setDataFim('');
    setSomenteCriticas(false);
    setBusca('');
  };

  const handleAtualizar = async () => {
    setAtualizando(true);
    try {
      await onRefresh();
    } finally {
      setAtualizando(false);
    }
  };

  const handleExportarAuditoriaFinanceira = async () => {
    setExportandoFinanceiro(true);
    setErroExportacao(null);
    try {
      const errosApi = adminApiToken
        ? await buscarTodosErrosApiParaExportacao(adminApiToken)
        : [];
      exportarAuditoriaFinanceiraCsv({
        transacoes,
        errosApi,
      });
    } catch (error) {
      setErroExportacao(
        error instanceof Error
          ? error.message
          : 'Não foi possível exportar o pacote de auditoria financeira.'
      );
    } finally {
      setExportandoFinanceiro(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900">
            Logs de Auditoria & Rastreabilidade
          </h1>
          <p className="text-sm text-slate-600">
            Histórico da coleção <span className="font-mono text-slate-800">audit_logs</span>{' '}
            com busca por data, tipo de ação, operador e alterações críticas.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleAtualizar()}
            disabled={atualizando}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs sm:text-sm font-semibold text-slate-800 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw
              className={`w-4 h-4 ${atualizando ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>{atualizando ? 'Atualizando...' : 'Atualizar logs'}</span>
          </button>

          <button
            type="button"
            onClick={() => exportarAuditLogsCsv(logsFiltrados)}
            disabled={logsFiltrados.length === 0}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-semibold text-slate-800 bg-white hover:bg-slate-100 border border-slate-200 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-4 h-4" aria-hidden="true" />
            <span>Exportar auditoria (CSV)</span>
          </button>

          <button
            type="button"
            onClick={() => void handleExportarAuditoriaFinanceira()}
            disabled={exportandoFinanceiro || (transacoes.length === 0 && !adminApiToken)}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-4 h-4" aria-hidden="true" />
            <span>
              {exportandoFinanceiro
                ? 'Exportando CSV...'
                : 'Transações & Erros API (CSV)'}
            </span>
          </button>
        </div>
      </div>

      {erroExportacao && (
        <div
          role="alert"
          className="p-3 text-xs font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg"
        >
          {erroExportacao}
        </div>
      )}

      {/* KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
          <p className="text-xs font-medium text-slate-500">Eventos Registrados</p>
          <p className="font-display text-2xl font-bold text-slate-900 tabular-nums">
            {resumo.total}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
          <p className="text-xs font-medium text-slate-500">Eventos Hoje</p>
          <p className="font-display text-2xl font-bold text-blue-700 tabular-nums">
            {resumo.logsHoje}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
          <p className="text-xs font-medium text-slate-500">Alterações Críticas</p>
          <p className="font-display text-2xl font-bold text-amber-700 tabular-nums">
            {resumo.criticas}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
          <p className="text-xs font-medium text-slate-500">Operadores Rastreados</p>
          <p className="font-display text-2xl font-bold text-slate-900 tabular-nums">
            {resumo.atoresUnicos}
          </p>
        </div>
      </div>

      {/* Filtros: Busca, Tipo de Ação, Categoria e Intervalo de Data */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <div className="md:col-span-5 relative">
            <Search
              className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2"
              aria-hidden="true"
            />
            <input
              type="text"
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              placeholder="Buscar por operador, código (PARC-, TRX-), ação ou descrição..."
              aria-label="Buscar nos logs de auditoria"
              className="w-full pl-9 pr-3.5 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
            />
          </div>

          <div className="md:col-span-4">
            <select
              value={filtroAcao}
              onChange={(e) => setFiltroAcao(e.target.value)}
              aria-label="Filtrar por tipo de ação"
              className="w-full px-3.5 py-2 text-sm border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
            >
              <option value="todas">Todos os tipos de ação</option>
              {tiposAcaoDisponiveis.map((acao) => (
                <option key={acao} value={acao}>
                  {formatAcaoLabel(acao)} ({acao})
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-3">
            <select
              value={filtroCategoria}
              onChange={(e) =>
                setFiltroCategoria(e.target.value as 'todas' | AuditCategoria)
              }
              aria-label="Filtrar por categoria"
              className="w-full px-3.5 py-2 text-sm border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
            >
              <option value="todas">Todas as categorias</option>
              {(Object.keys(CATEGORIA_LABEL) as AuditCategoria[]).map((cat) => (
                <option key={cat} value={cat}>
                  {CATEGORIA_LABEL[cat]}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end pt-1 border-t border-slate-100">
          <label className="sm:col-span-3 block space-y-1">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600">
              <Calendar className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
              <span>Data inicial</span>
            </span>
            <input
              type="date"
              value={dataInicio}
              onChange={(e) => setDataInicio(e.target.value)}
              aria-label="Data inicial"
              className="w-full px-3 py-1.5 text-sm font-mono tabular-nums border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
            />
          </label>

          <label className="sm:col-span-3 block space-y-1">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600">
              <Calendar className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
              <span>Data final</span>
            </span>
            <input
              type="date"
              value={dataFim}
              onChange={(e) => setDataFim(e.target.value)}
              aria-label="Data final"
              className="w-full px-3 py-1.5 text-sm font-mono tabular-nums border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
            />
          </label>

          <div className="sm:col-span-4 flex items-center">
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer select-none py-1.5">
              <input
                type="checkbox"
                checked={somenteCriticas}
                onChange={(e) => setSomenteCriticas(e.target.checked)}
                className="w-4 h-4 rounded border-slate-300 text-blue-700 focus:ring-blue-700 cursor-pointer"
              />
              <span>Somente alterações críticas</span>
            </label>
          </div>

          <div className="sm:col-span-2 flex items-center justify-end gap-2">
            {temFiltroAtivo ? (
              <button
                type="button"
                onClick={limparFiltros}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
              >
                <FilterX className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Limpar</span>
              </button>
            ) : (
              <span className="font-mono text-xs text-slate-500 tabular-nums">
                {logsFiltrados.length} registro(s)
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Tabela de Eventos */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
        <table className="w-full text-left border-collapse text-sm">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
              <th className="py-3 px-4">Data / Hora</th>
              <th className="py-3 px-4">Operador</th>
              <th className="py-3 px-4">Tipo de Ação</th>
              <th className="py-3 px-4">Alvo</th>
              <th className="py-3 px-4">Descrição & Rastreabilidade</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {logsFiltrados.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-10 text-center text-sm text-slate-500">
                  <div className="flex flex-col items-center gap-2">
                    <History className="w-5 h-5 text-slate-400" aria-hidden="true" />
                    <span>Nenhum registro de auditoria encontrado para este filtro.</span>
                  </div>
                </td>
              </tr>
            ) : (
              logsFiltrados.map((log) => {
                const aberto = logExpandidoId === log.id;
                const critica = ACOES_CRITICAS.has(log.acao);
                return (
                  <tr key={log.id} className="hover:bg-slate-50/70 align-top">
                    <td className="py-3 px-4 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                      <p>{formatFirestoreDate(log.criado_em)}</p>
                      <p className="text-[11px] text-slate-400">{log.id}</p>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <p className="font-mono text-xs font-semibold text-slate-900">
                        {log.ator_usuario}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {PERFIL_LABEL[log.ator_perfil]}
                      </p>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap space-y-1">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-semibold text-blue-700">
                          {formatAcaoLabel(log.acao)}
                        </span>
                        {critica && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 rounded-md">
                            <AlertTriangle className="w-2.5 h-2.5" aria-hidden="true" />
                            Crítica
                          </span>
                        )}
                      </div>
                      <p className="font-mono text-[11px] text-slate-500">
                        {CATEGORIA_LABEL[log.categoria]} · {log.acao}
                      </p>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <p className="font-mono text-xs font-semibold text-slate-900">
                        {log.entidade_id}
                      </p>
                      <p className="font-mono text-[11px] text-slate-500">
                        {log.entidade}
                      </p>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-700 max-w-md space-y-1.5">
                      <p className="font-medium text-slate-900">{log.descricao}</p>
                      {log.detalhes && (
                        <div>
                          <button
                            type="button"
                            onClick={() =>
                              setLogExpandidoId(aberto ? null : log.id)
                            }
                            className="text-[11px] font-semibold text-blue-700 hover:underline cursor-pointer"
                          >
                            {aberto ? 'Ocultar payload técnico' : 'Ver detalhes técnicos'}
                          </button>
                          {aberto && (
                            <pre className="mt-1.5 p-2.5 bg-slate-950 text-slate-100 rounded-lg text-[11px] font-mono overflow-x-auto whitespace-pre-wrap break-all">
                              {log.detalhes}
                            </pre>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <div className="bg-slate-100 border border-slate-200 rounded-xl p-4 flex items-start gap-3 text-xs text-slate-700">
        <ShieldAlert className="w-4 h-4 text-slate-600 shrink-0 mt-0.5" aria-hidden="true" />
        <p>
          Por integridade e rastreabilidade, os documentos da coleção{' '}
          <span className="font-mono font-semibold text-slate-900">audit_logs</span> são
          exclusivamente de inclusão (append-only): atualizações e exclusões via SDK são
          bloqueadas diretamente pelas regras de segurança do Firestore.
        </p>
      </div>
    </div>
  );
}
