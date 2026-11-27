import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  BadgeDollarSign,
  BellOff,
  BellRing,
  Check,
  CheckCheck,
  Laptop,
  Megaphone,
  ReceiptText,
  RefreshCw,
  Save,
  Send,
  ShieldAlert,
} from 'lucide-react';
import { registrarAuditLog } from '../services/auditService';
import {
  buscarResumoAdminFcm,
  DEFAULT_CONFIG_PUSH_ADMIN,
  desativarDispositivoFcm,
  dispararTestePushAdminFcm,
  marcarNotificacaoComoLida,
  marcarTodasNotificacoesComoLidas,
  observarNotificacoesPush,
  obterConfigPushAdmin,
  obterPermissaoNotificacoes,
  registrarDispositivoFcm,
  salvarConfigPushAdmin,
  verificarDispositivoFcmAtivo,
  type AdminFcmResumo,
  type NotificacaoPush,
  type PushCanal,
  type PushPerfil,
  type PushTipoEvento,
} from '../services/fcmService';
import { formatFirestoreDate } from '../utils/formatters';

interface AdminPushNotificationsSectionProps {
  codigoUsuario: string;
  perfil: Extract<PushPerfil, 'master' | 'gestor'>;
  adminApiToken: string | null;
  onNavigate?: (secao: 'transacoes' | 'erros_api') => void;
}

type FiltroTipoNotificacao =
  | 'todos'
  | 'transacao_alto_valor'
  | 'falha_critica_api'
  | 'pagamento_recebido'
  | 'alerta_critico_parceiro';

function formatBRL(value: number): string {
  return value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function tipoEventoLabel(tipo: PushTipoEvento): string {
  switch (tipo) {
    case 'transacao_alto_valor':
      return 'Alto Valor';
    case 'falha_critica_api':
      return 'Falha Crítica API';
    case 'pagamento_recebido':
      return 'Pagamento';
    case 'alerta_critico_parceiro':
      return 'Alerta Parceiro';
    case 'comunicado_parceiros':
      return 'Comunicado';
    default:
      return 'VTXMais';
  }
}

export function AdminPushNotificationsSection({
  codigoUsuario,
  perfil,
  adminApiToken,
  onNavigate,
}: AdminPushNotificationsSectionProps) {
  const [pushAtivo, setPushAtivo] = useState(false);
  const [canalAtivo, setCanalAtivo] = useState<PushCanal | null>(null);
  const [salvandoDispositivo, setSalvandoDispositivo] = useState(false);

  const [resumoFcm, setResumoFcm] = useState<AdminFcmResumo | null>(null);
  const [carregandoResumo, setCarregandoResumo] = useState(false);
  const [erroResumo, setErroResumo] = useState<string | null>(null);

  const [notificacoes, setNotificacoes] = useState<NotificacaoPush[]>([]);
  const [filtroTipo, setFiltroTipo] = useState<FiltroTipoNotificacao>('todos');

  // Formulário de regras FCM
  const [ativoGeral, setAtivoGeral] = useState(DEFAULT_CONFIG_PUSH_ADMIN.ativo);
  const [alertarAltoValor, setAlertarAltoValor] = useState(
    DEFAULT_CONFIG_PUSH_ADMIN.alertar_alto_valor
  );
  const [limiteAltoValor, setLimiteAltoValor] = useState(
    String(DEFAULT_CONFIG_PUSH_ADMIN.limite_alto_valor_brl)
  );
  const [incluirPendentesAltoValor, setIncluirPendentesAltoValor] = useState(
    DEFAULT_CONFIG_PUSH_ADMIN.incluir_pendentes_alto_valor
  );
  const [alertarFalhasCriticas, setAlertarFalhasCriticas] = useState(
    DEFAULT_CONFIG_PUSH_ADMIN.alertar_falhas_criticas
  );
  const [incluirSeveridadeAlta, setIncluirSeveridadeAlta] = useState(
    DEFAULT_CONFIG_PUSH_ADMIN.incluir_severidade_alta
  );
  const [salvandoConfig, setSalvandoConfig] = useState(false);
  const [testandoTipo, setTestandoTipo] = useState<
    'transacao_alto_valor' | 'falha_critica_api' | null
  >(null);
  const [feedback, setFeedback] = useState<{
    tipo: 'ok' | 'erro';
    texto: string;
  } | null>(null);

  const carregarEstadoDispositivo = useCallback(async () => {
    const res = await verificarDispositivoFcmAtivo({
      alvoTipo: 'admin',
      codigoUsuario,
    });
    const perm = obterPermissaoNotificacoes();
    setPushAtivo(res.ativo && perm !== 'denied');
    setCanalAtivo(res.canal);
  }, [codigoUsuario]);

  const carregarConfigESummary = useCallback(async () => {
    setCarregandoResumo(true);
    setErroResumo(null);
    try {
      const configLocal = await obterConfigPushAdmin();
      setAtivoGeral(configLocal.ativo);
      setAlertarAltoValor(configLocal.alertar_alto_valor);
      setLimiteAltoValor(String(configLocal.limite_alto_valor_brl));
      setIncluirPendentesAltoValor(configLocal.incluir_pendentes_alto_valor);
      setAlertarFalhasCriticas(configLocal.alertar_falhas_criticas);
      setIncluirSeveridadeAlta(configLocal.incluir_severidade_alta);

      if (adminApiToken) {
        const summary = await buscarResumoAdminFcm(adminApiToken);
        setResumoFcm(summary);
      }
    } catch (error) {
      setErroResumo(
        error instanceof Error
          ? error.message
          : 'Não foi possível carregar o status dos dispositivos FCM.'
      );
    } finally {
      setCarregandoResumo(false);
    }
  }, [adminApiToken]);

  useEffect(() => {
    void carregarEstadoDispositivo();
    void carregarConfigESummary();
  }, [carregarEstadoDispositivo, carregarConfigESummary]);

  useEffect(() => {
    const unsub = observarNotificacoesPush({
      alvoTipo: 'admin',
      codigoUsuario,
      onLista: (lista) => {
        setNotificacoes(lista);
      },
    });
    return () => unsub();
  }, [codigoUsuario]);

  const handleToggleDispositivo = async () => {
    setFeedback(null);
    setSalvandoDispositivo(true);
    try {
      if (pushAtivo) {
        await desativarDispositivoFcm({ alvoTipo: 'admin', codigoUsuario });
        setPushAtivo(false);
        setFeedback({
          tipo: 'ok',
          texto: 'Notificações push pausadas neste navegador.',
        });
      } else {
        const res = await registrarDispositivoFcm({
          alvoTipo: 'admin',
          codigoUsuario,
          perfil,
        });
        setPushAtivo(res.ok);
        setCanalAtivo(res.canal);
        setFeedback({
          tipo: res.ok ? 'ok' : 'erro',
          texto: res.mensagem,
        });
      }
      await carregarConfigESummary();
    } catch {
      setFeedback({
        tipo: 'erro',
        texto: 'Falha ao atualizar o registro FCM deste dispositivo.',
      });
    } finally {
      setSalvandoDispositivo(false);
    }
  };

  const handleSalvarRegras = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setFeedback(null);
    setSalvandoConfig(true);
    try {
      const limiteNum = Number(limiteAltoValor.replace(',', '.'));
      const saved = await salvarConfigPushAdmin({
        ativo: ativoGeral,
        alertar_alto_valor: alertarAltoValor,
        limite_alto_valor_brl: limiteNum,
        incluir_pendentes_alto_valor: incluirPendentesAltoValor,
        alertar_falhas_criticas: alertarFalhasCriticas,
        incluir_severidade_alta: incluirSeveridadeAlta,
        atualizado_por: codigoUsuario,
      });

      await registrarAuditLog({
        acao: 'config_push_admin_atualizada',
        categoria: 'configuracoes',
        entidade: 'config_push_admin',
        entidade_id: 'padrao',
        descricao: `Regras FCM admin atualizadas (Alto Valor >= ${formatBRL(
          saved.limite_alto_valor_brl
        )}, Falhas Críticas: ${saved.alertar_falhas_criticas ? 'ativo' : 'inativo'}).`,
        detalhes: {
          ativo: saved.ativo,
          alertar_alto_valor: saved.alertar_alto_valor,
          limite_alto_valor_brl: saved.limite_alto_valor_brl,
          incluir_pendentes_alto_valor: saved.incluir_pendentes_alto_valor,
          alertar_falhas_criticas: saved.alertar_falhas_criticas,
          incluir_severidade_alta: saved.incluir_severidade_alta,
        },
      });

      setFeedback({
        tipo: 'ok',
        texto: `Regras de alertas push FCM salvas com sucesso (limiar de alto valor em ${formatBRL(
          saved.limite_alto_valor_brl
        )}).`,
      });
      await carregarConfigESummary();
    } catch (error) {
      setFeedback({
        tipo: 'erro',
        texto:
          error instanceof Error
            ? error.message
            : 'Não foi possível salvar as regras de alertas push FCM.',
      });
    } finally {
      setSalvandoConfig(false);
    }
  };

  const handleEnviarTeste = async (
    tipo: 'transacao_alto_valor' | 'falha_critica_api'
  ) => {
    if (!adminApiToken) {
      setFeedback({
        tipo: 'erro',
        texto:
          'Sessão de API administrativa indisponível. Atualize seu login para disparar testes FCM.',
      });
      return;
    }

    setFeedback(null);
    setTestandoTipo(tipo);
    try {
      const limiteNum = Number(limiteAltoValor.replace(',', '.'));
      const res = await dispararTestePushAdminFcm({
        adminToken: adminApiToken,
        tipo,
        valorSimulado:
          Number.isFinite(limiteNum) && limiteNum >= 1 ? limiteNum + 1500 : 6500,
      });

      setFeedback({
        tipo: 'ok',
        texto: `Teste ${
          tipo === 'falha_critica_api' ? 'de Falha Crítica' : 'de Alto Valor'
        } despachado (${res.notificacaoId}) · Status: ${res.statusFcm} · ${
          res.tokensEncontrados
        } dispositivo(s) admin ativo(s).`,
      });
      await carregarConfigESummary();
    } catch (error) {
      setFeedback({
        tipo: 'erro',
        texto:
          error instanceof Error
            ? error.message
            : 'Erro ao disparar notificação de teste FCM.',
      });
    } finally {
      setTestandoTipo(null);
    }
  };

  const notificacoesFiltradas = useMemo(() => {
    if (filtroTipo === 'todos') return notificacoes;
    return notificacoes.filter((n) => n.tipo === filtroTipo);
  }, [notificacoes, filtroTipo]);

  const metricas = useMemo(() => {
    const naoLidas = notificacoes.filter((n) => !n.lida).length;
    const altoValor = notificacoes.filter(
      (n) => n.tipo === 'transacao_alto_valor'
    ).length;
    const falhasCriticas = notificacoes.filter(
      (n) => n.tipo === 'falha_critica_api'
    ).length;
    const dispositivosAtivos =
      resumoFcm?.dispositivos.filter((d) => d.ativo).length ?? (pushAtivo ? 1 : 0);

    return {
      total: notificacoes.length,
      naoLidas,
      altoValor,
      falhasCriticas,
      dispositivosAtivos,
    };
  }, [notificacoes, resumoFcm, pushAtivo]);

  const permissaoNavegador = obterPermissaoNotificacoes();

  return (
    <div className="space-y-6">
      {/* Cabeçalho */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 text-balance">
            Notificações Push FCM · Tempo Real
          </h1>
          <p className="text-sm text-slate-600">
            Configure alertas push via Firebase Cloud Messaging para transações de alto
            valor e falhas críticas de integração (Cielo e Pix).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleToggleDispositivo()}
            disabled={salvandoDispositivo}
            className={`inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              pushAtivo
                ? 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                : 'bg-slate-900 text-white border-slate-900 hover:bg-slate-800'
            }`}
          >
            {pushAtivo ? (
              <BellRing className="w-4 h-4 text-emerald-700" aria-hidden="true" />
            ) : (
              <BellOff className="w-4 h-4" aria-hidden="true" />
            )}
            <span>
              {salvandoDispositivo
                ? 'Configurando...'
                : pushAtivo
                  ? 'Push ativo neste navegador'
                  : 'Ativar push neste navegador'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              void carregarEstadoDispositivo();
              void carregarConfigESummary();
            }}
            disabled={carregandoResumo}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs sm:text-sm font-semibold text-slate-800 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw
              className={`w-4 h-4 ${carregandoResumo ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>Atualizar status</span>
          </button>
        </div>
      </div>

      {feedback && (
        <div
          role={feedback.tipo === 'erro' ? 'alert' : 'status'}
          className={`p-3.5 text-xs sm:text-sm font-medium border rounded-xl ${
            feedback.tipo === 'erro'
              ? 'text-red-900 bg-red-50 border-red-200'
              : 'text-emerald-950 bg-emerald-50 border-emerald-200'
          }`}
        >
          {feedback.texto}
        </div>
      )}

      {erroResumo && (
        <div
          role="alert"
          className="p-3.5 text-xs font-medium text-amber-900 bg-amber-50 border border-amber-200 rounded-xl"
        >
          {erroResumo}
        </div>
      )}

      {/* KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
          <p className="text-xs font-medium text-slate-500">
            Dispositivos Admin Ativos
          </p>
          <p className="font-display text-2xl font-bold text-slate-900 tabular-nums">
            {metricas.dispositivosAtivos}
          </p>
          <p className="font-mono text-[11px] text-slate-500">
            Canal atual: {canalAtivo === 'fcm' ? 'FCM Token' : 'Service Worker'} ·{' '}
            Permissão: {permissaoNavegador}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
          <p className="text-xs font-medium text-slate-500">
            Alertas de Alto Valor
          </p>
          <p className="font-display text-2xl font-bold text-amber-700 tabular-nums">
            {metricas.altoValor}
          </p>
          <p className="font-mono text-[11px] text-slate-500 tabular-nums">
            Limiar: {formatBRL(Number(limiteAltoValor.replace(',', '.')) || 5000)}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
          <p className="text-xs font-medium text-slate-500">
            Falhas Críticas Alertadas
          </p>
          <p className="font-display text-2xl font-bold text-red-700 tabular-nums">
            {metricas.falhasCriticas}
          </p>
          <p className="font-mono text-[11px] text-slate-500 tabular-nums">
            {metricas.naoLidas} alerta(s) não lido(s)
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
          <p className="text-xs font-medium text-slate-500">
            Gateway Firebase FCM
          </p>
          <p className="font-display text-lg font-bold text-slate-900">
            {resumoFcm?.fcmHttpV1Configured
              ? 'HTTP v1 + Tempo Real'
              : 'Tempo Real + SW'}
          </p>
          <p className="font-mono text-[11px] text-slate-500">
            VAPID: {resumoFcm?.vapidConfigured ? 'Configurada' : 'Fallback SW'} ·
            HTTP v1: {resumoFcm?.fcmHttpV1Configured ? 'Ativo' : 'Opcional'}
          </p>
        </div>
      </div>

      {/* Configuração das Regras + Testes Controlados */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <form
          onSubmit={handleSalvarRegras}
          className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
            <div>
              <h2 className="font-display text-base font-bold text-slate-900">
                Gatilhos em Tempo Real para Administradores
              </h2>
              <p className="text-xs text-slate-500">
                Persistido em <span className="font-mono">config_push_admin/padrao</span>{' '}
                e aplicado automaticamente no cliente e no servidor.
              </p>
            </div>

            <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={ativoGeral}
                onChange={(e) => setAtivoGeral(e.target.checked)}
                className="rounded border-slate-300 text-blue-700 focus:ring-blue-700"
              />
              <span>Serviço ativo</span>
            </label>
          </div>

          {/* Bloco 1: Transações de Alto Valor */}
          <div className="space-y-3 pb-4 border-b border-slate-100">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <BadgeDollarSign
                  className="w-4 h-4 text-amber-700 shrink-0"
                  aria-hidden="true"
                />
                <span className="text-sm font-bold text-slate-900">
                  Transações de Alto Valor
                </span>
              </div>
              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={alertarAltoValor}
                  onChange={(e) => setAlertarAltoValor(e.target.checked)}
                  className="rounded border-slate-300 text-blue-700 focus:ring-blue-700"
                />
                <span>Alertar alto valor</span>
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
              <label className="block space-y-1">
                <span className="text-xs font-semibold text-slate-700">
                  Valor mínimo para alerta (R$)
                </span>
                <input
                  type="number"
                  min={1}
                  max={10000000}
                  step="0.01"
                  required
                  value={limiteAltoValor}
                  onChange={(e) => setLimiteAltoValor(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                />
              </label>

              <label className="inline-flex items-center gap-2 text-xs text-slate-700 pb-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={incluirPendentesAltoValor}
                  onChange={(e) =>
                    setIncluirPendentesAltoValor(e.target.checked)
                  }
                  className="rounded border-slate-300 text-blue-700 focus:ring-blue-700"
                />
                <span>Alertar também quando iniciar pendente (Pix/Cartão)</span>
              </label>
            </div>
          </div>

          {/* Bloco 2: Falhas Críticas */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <ShieldAlert
                  className="w-4 h-4 text-red-700 shrink-0"
                  aria-hidden="true"
                />
                <span className="text-sm font-bold text-slate-900">
                  Falhas Críticas de API & Webhooks (Cielo / Pix)
                </span>
              </div>
              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={alertarFalhasCriticas}
                  onChange={(e) => setAlertarFalhasCriticas(e.target.checked)}
                  className="rounded border-slate-300 text-blue-700 focus:ring-blue-700"
                />
                <span>Alertar falhas críticas</span>
              </label>
            </div>

            <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={incluirSeveridadeAlta}
                onChange={(e) => setIncluirSeveridadeAlta(e.target.checked)}
                className="rounded border-slate-300 text-blue-700 focus:ring-blue-700"
              />
              <span>
                Incluir também erros de severidade alta (HTTP 401, 403, 404, 429)
              </span>
            </label>
          </div>

          <div className="pt-2 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={testandoTipo !== null}
                onClick={() => void handleEnviarTeste('transacao_alto_valor')}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-amber-900 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" aria-hidden="true" />
                <span>
                  {testandoTipo === 'transacao_alto_valor'
                    ? 'Enviando...'
                    : 'Testar Alto Valor'}
                </span>
              </button>

              <button
                type="button"
                disabled={testandoTipo !== null}
                onClick={() => void handleEnviarTeste('falha_critica_api')}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-red-900 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" aria-hidden="true" />
                <span>
                  {testandoTipo === 'falha_critica_api'
                    ? 'Enviando...'
                    : 'Testar Falha Crítica'}
                </span>
              </button>
            </div>

            <button
              type="submit"
              disabled={salvandoConfig}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Save className="w-4 h-4" aria-hidden="true" />
              <span>{salvandoConfig ? 'Salvando...' : 'Salvar regras FCM'}</span>
            </button>
          </div>
        </form>

        {/* Dispositivos Conectados */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col">
          <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-base font-bold text-slate-900">
                Dispositivos Admin Registrados
              </h2>
              <p className="text-xs text-slate-500">
                Tokens FCM e Service Workers inscritos em tempo real
              </p>
            </div>
            <Laptop className="w-4 h-4 text-slate-500 shrink-0" aria-hidden="true" />
          </div>

          <div className="flex-1 divide-y divide-slate-100 max-h-[340px] overflow-y-auto">
            {!resumoFcm || resumoFcm.dispositivos.length === 0 ? (
              <div className="p-6 text-center space-y-2 text-xs text-slate-500">
                <p className="font-semibold text-slate-700">
                  Nenhum dispositivo administrativo inscrito ainda.
                </p>
                <p>
                  Clique em &ldquo;Ativar push neste navegador&rdquo; acima para
                  registrar este dispositivo no Firebase Cloud Messaging.
                </p>
              </div>
            ) : (
              resumoFcm.dispositivos.map((disp) => (
                <div key={disp.id} className="px-5 py-3.5 space-y-1 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900 truncate">
                      {disp.dispositivo}
                    </span>
                    <span
                      className={`font-mono font-semibold ${
                        disp.ativo ? 'text-emerald-700' : 'text-slate-400'
                      }`}
                    >
                      {disp.ativo ? 'Ativo' : 'Pausado'}
                    </span>
                  </div>
                  <p className="font-mono text-[11px] text-slate-500">
                    {disp.codigo_usuario} · {disp.perfil} ·{' '}
                    {disp.canal === 'fcm' ? 'FCM' : 'Web Push SW'}
                  </p>
                  <p className="font-mono text-[11px] text-slate-400 truncate">
                    Token: {disp.token_resumo}
                  </p>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Feed em Tempo Real de Notificações */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-bold text-slate-900">
              Feed de Alertas Push Administrativos ({notificacoesFiltradas.length})
            </h2>
            <p className="text-xs text-slate-500">
              Atualização instantânea via Firestore + Firebase Cloud Messaging
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(
                [
                  { id: 'todos', label: 'Todos' },
                  { id: 'transacao_alto_valor', label: 'Alto Valor' },
                  { id: 'falha_critica_api', label: 'Falhas Críticas' },
                  { id: 'pagamento_recebido', label: 'Pagamentos' },
                  { id: 'alerta_critico_parceiro', label: 'Parceiros' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFiltroTipo(tab.id)}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    filtroTipo === tab.id
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {metricas.naoLidas > 0 && (
              <button
                type="button"
                onClick={() =>
                  void marcarTodasNotificacoesComoLidas(
                    notificacoes.filter((n) => !n.lida).map((n) => n.id)
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
              >
                <CheckCheck className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Marcar todas lidas ({metricas.naoLidas})</span>
              </button>
            )}
          </div>
        </div>

        <div className="divide-y divide-slate-100 max-h-[460px] overflow-y-auto">
          {notificacoesFiltradas.length === 0 ? (
            <div className="py-10 px-6 text-center space-y-1 text-xs text-slate-500">
              <p className="font-semibold text-slate-700">
                Nenhuma notificação encontrada para este filtro.
              </p>
              <p>
                Novas transações de alto valor e falhas críticas de API aparecerão
                aqui em tempo real.
              </p>
            </div>
          ) : (
            notificacoesFiltradas.slice(0, 50).map((n) => (
              <div
                key={n.id}
                className={`px-5 py-4 flex flex-wrap items-start justify-between gap-4 ${
                  n.lida
                    ? 'bg-white'
                    : n.tipo === 'falha_critica_api'
                      ? 'bg-red-50/40'
                      : n.tipo === 'transacao_alto_valor'
                        ? 'bg-amber-50/40'
                        : 'bg-blue-50/30'
                }`}
              >
                <div className="space-y-1 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    {n.tipo === 'falha_critica_api' ? (
                      <ShieldAlert
                        className="w-4 h-4 text-red-700 shrink-0"
                        aria-hidden="true"
                      />
                    ) : n.tipo === 'transacao_alto_valor' ? (
                      <BadgeDollarSign
                        className="w-4 h-4 text-amber-700 shrink-0"
                        aria-hidden="true"
                      />
                    ) : n.tipo === 'alerta_critico_parceiro' ? (
                      <AlertTriangle
                        className="w-4 h-4 text-amber-600 shrink-0"
                        aria-hidden="true"
                      />
                    ) : n.tipo === 'comunicado_parceiros' ? (
                      <Megaphone
                        className="w-4 h-4 text-indigo-700 shrink-0"
                        aria-hidden="true"
                      />
                    ) : (
                      <ReceiptText
                        className="w-4 h-4 text-emerald-700 shrink-0"
                        aria-hidden="true"
                      />
                    )}
                    <span className="text-sm font-bold text-slate-900">
                      {n.titulo}
                    </span>
                    <span className="text-xs text-slate-500">
                      · {tipoEventoLabel(n.tipo)} · {n.status_fcm}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    {n.mensagem}
                  </p>
                  <p className="font-mono text-[11px] text-slate-500 tabular-nums">
                    {n.id}
                    {n.transacao_id ? ` · ${n.transacao_id}` : ''}
                    {n.valor_final > 0 ? ` · ${formatBRL(n.valor_final)}` : ''} ·{' '}
                    {formatFirestoreDate(n.criado_em)}
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {onNavigate &&
                    (n.tipo === 'falha_critica_api' ? (
                      <button
                        type="button"
                        onClick={() => onNavigate('erros_api')}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-red-800 bg-red-50 hover:bg-red-100 border border-red-200 rounded-md cursor-pointer"
                      >
                        <span>Ver Erros API</span>
                        <ArrowUpRight className="w-3 h-3" aria-hidden="true" />
                      </button>
                    ) : n.transacao_id ? (
                      <button
                        type="button"
                        onClick={() => onNavigate('transacoes')}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md cursor-pointer"
                      >
                        <span>Ver Transações</span>
                        <ArrowUpRight className="w-3 h-3" aria-hidden="true" />
                      </button>
                    ) : null)}

                  {!n.lida && (
                    <button
                      type="button"
                      onClick={() => void marcarNotificacaoComoLida(n.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-md cursor-pointer"
                    >
                      <Check className="w-3 h-3" aria-hidden="true" />
                      <span>Marcar lida</span>
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
