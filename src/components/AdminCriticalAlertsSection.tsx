import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  BellRing,
  CheckCircle2,
  Mail,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  SlidersHorizontal,
  TrendingUp,
} from 'lucide-react';
import {
  aplicarAjustePreventivoTaxaParceiro,
  avaliarAlertasCriticosParceiros,
  calcularMetricasParceiro,
  dispararAlertaTesteParceiro,
  JANELA_ALERTA_OPTIONS,
  montarRegraEfetivaParceiro,
  reenviarNotificacoesAlertaCritico,
  resolverAlertaCritico,
  salvarRegraAlertaParceiro,
  type AlertaCriticoParceiro,
  type CanalAlertaAdmin,
  type JanelaAlertaDias,
  type RegraAlertaParceiro,
  type TipoGatilhoAlerta,
} from '../services/alertasAdminService';
import { ValidationError } from '../services/clientesService';
import type { ParceiroRecebedor, Transacao } from '../services/pagamentosService';
import { formatFirestoreDate } from '../utils/formatters';
import { PartnerLogoBadge } from './PartnerLogoBadge';

interface AdminCriticalAlertsSectionProps {
  parceiros: ParceiroRecebedor[];
  transacoes: Transacao[];
  regras: RegraAlertaParceiro[];
  alertas: AlertaCriticoParceiro[];
  emailPadraoAdmin: string;
  usuarioSessao: string;
  adminApiToken?: string | null;
  onRefresh: () => Promise<void>;
}

function formatBRL(value: number): string {
  return value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function formatTriggerLabel(tipo: TipoGatilhoAlerta): string {
  if (tipo === 'ambos') return 'Saldo + Volume de Transações';
  if (tipo === 'saldo_critico') return 'Saldo Crítico';
  return 'Volume de Transações';
}

function formatStatusEmail(status: AlertaCriticoParceiro['status_email']): string {
  switch (status) {
    case 'enviado':
      return 'E-mail enviado via SMTP';
    case 'registrado_sem_smtp':
      return 'E-mail enfileirado (SMTP opcional não configurado)';
    case 'erro':
      return 'Falha no envio SMTP';
    default:
      return 'E-mail desativado';
  }
}

function formatStatusPush(status: AlertaCriticoParceiro['status_push']): string {
  switch (status) {
    case 'enviado_fcm':
      return 'Push FCM enviado';
    case 'fila_app':
      return 'Push ativo na central / SW';
    case 'sem_token':
      return 'Sem navegador inscrito no push';
    case 'erro':
      return 'Falha no envio Push';
    default:
      return 'Push desativado';
  }
}

export function AdminCriticalAlertsSection({
  parceiros,
  transacoes,
  regras,
  alertas,
  emailPadraoAdmin,
  usuarioSessao,
  adminApiToken,
  onRefresh,
}: AdminCriticalAlertsSectionProps) {
  const [abaAtiva, setAbaAtiva] = useState<'alertas' | 'regras'>('alertas');
  const [filtroStatus, setFiltroStatus] = useState<'ativos' | 'historico' | 'todos'>('ativos');
  const [filtroGatilho, setFiltroGatilho] = useState<'todos' | TipoGatilhoAlerta>('todos');
  const [busca, setBusca] = useState('');

  // Saúde dos canais de disparo
  const [smtpConfigured, setSmtpConfigured] = useState<boolean | null>(null);

  // Estado de verificação e feedbacks globais
  const [verificandoAgora, setVerificandoAgora] = useState(false);
  const [feedbackGlobal, setFeedbackGlobal] = useState<{
    tipo: 'ok' | 'erro';
    texto: string;
  } | null>(null);

  // Ajuste preventivo inline por alerta
  const [alertaAjustandoId, setAlertaAjustandoId] = useState<string | null>(null);
  const [novaTaxaConv, setNovaTaxaConv] = useState('');
  const [novaTaxaCred, setNovaTaxaCred] = useState('');
  const [novaTaxaDeb, setNovaTaxaDeb] = useState('');
  const [novaTaxaPix, setNovaTaxaPix] = useState('');
  const [mostrarTaxasVortex, setMostrarTaxasVortex] = useState(false);
  const [observacaoAjuste, setObservacaoAjuste] = useState('');
  const [processandoAlertaId, setProcessandoAlertaId] = useState<string | null>(null);

  // Editor de regras por parceiro
  const [parceiroRegraCodigo, setParceiroRegraCodigo] = useState<string>('');
  const [regraAtiva, setRegraAtiva] = useState(true);
  const [limiteSaldoInput, setLimiteSaldoInput] = useState('5000');
  const [limiteVolumeInput, setLimiteVolumeInput] = useState('10000');
  const [limiteQtdInput, setLimiteQtdInput] = useState('20');
  const [janelaDiasInput, setJanelaDiasInput] = useState<JanelaAlertaDias>(30);
  const [canaisInput, setCanaisInput] = useState<CanalAlertaAdmin>('ambos');
  const [emailsInput, setEmailsInput] = useState(emailPadraoAdmin);
  const [salvandoRegra, setSalvandoRegra] = useState(false);
  const [disparandoTeste, setDisparandoTeste] = useState(false);

  useEffect(() => {
    let active = true;
    void fetch('/api/alerts/health')
      .then((r) => r.json())
      .then((data: { ok?: boolean; smtpConfigured?: boolean }) => {
        if (active && typeof data.smtpConfigured === 'boolean') {
          setSmtpConfigured(data.smtpConfigured);
        }
      })
      .catch(() => {
        if (active) setSmtpConfigured(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const parceirosMap = useMemo(
    () => new Map(parceiros.map((p) => [p.codigo_parceiro, p])),
    [parceiros]
  );

  const regrasMap = useMemo(
    () => new Map(regras.map((r) => [r.codigo_parceiro, r])),
    [regras]
  );

  const parceirosAtivos = useMemo(
    () => parceiros.filter((p) => p.ativo),
    [parceiros]
  );

  useEffect(() => {
    if (!parceiroRegraCodigo && parceirosAtivos.length > 0) {
      setParceiroRegraCodigo(parceirosAtivos[0].codigo_parceiro);
    } else if (
      parceiroRegraCodigo &&
      !parceiros.some((p) => p.codigo_parceiro === parceiroRegraCodigo)
    ) {
      setParceiroRegraCodigo(parceirosAtivos[0]?.codigo_parceiro ?? '');
    }
  }, [parceiros, parceirosAtivos, parceiroRegraCodigo]);

  const parceiroRegraSelecionado = useMemo(
    () => parceirosMap.get(parceiroRegraCodigo) ?? null,
    [parceirosMap, parceiroRegraCodigo]
  );

  useEffect(() => {
    if (!parceiroRegraSelecionado) return;
    const efetiva = montarRegraEfetivaParceiro(
      parceiroRegraSelecionado,
      regrasMap,
      emailPadraoAdmin
    );
    setRegraAtiva(efetiva.ativo);
    setLimiteSaldoInput(String(efetiva.limite_saldo_critico));
    setLimiteVolumeInput(String(efetiva.limite_volume_transacoes_critico));
    setLimiteQtdInput(String(efetiva.limite_qtd_transacoes_critico));
    setJanelaDiasInput(efetiva.janela_dias);
    setCanaisInput(efetiva.canais);
    setEmailsInput(efetiva.emails_destino || emailPadraoAdmin);
  }, [parceiroRegraSelecionado, regrasMap, emailPadraoAdmin]);

  const metricasPorParceiro = useMemo(() => {
    const map = new Map<
      string,
      {
        regra: RegraAlertaParceiro;
        saldo: number;
        volume: number;
        qtd: number;
        percentualMax: number;
      }
    >();

    for (const p of parceirosAtivos) {
      const regra = montarRegraEfetivaParceiro(p, regrasMap, emailPadraoAdmin);
      const met = calcularMetricasParceiro(
        p.codigo_parceiro,
        transacoes,
        regra.janela_dias
      );
      const pctSaldo =
        regra.limite_saldo_critico > 0
          ? (met.saldoAcumulado / regra.limite_saldo_critico) * 100
          : 0;
      const pctVol =
        regra.limite_volume_transacoes_critico > 0
          ? (met.volumeJanela / regra.limite_volume_transacoes_critico) * 100
          : 0;
      const pctQtd =
        regra.limite_qtd_transacoes_critico > 0
          ? (met.qtdJanela / regra.limite_qtd_transacoes_critico) * 100
          : 0;

      map.set(p.codigo_parceiro, {
        regra,
        saldo: met.saldoAcumulado,
        volume: met.volumeJanela,
        qtd: met.qtdJanela,
        percentualMax: Number(Math.max(pctSaldo, pctVol, pctQtd).toFixed(1)),
      });
    }
    return map;
  }, [parceirosAtivos, regrasMap, transacoes, emailPadraoAdmin]);

  const resumoKpis = useMemo(() => {
    const ativos = alertas.filter((a) => a.status === 'ativo').length;
    const tratados = alertas.filter((a) => a.status === 'tratado').length;
    const emAtencao = Array.from(metricasPorParceiro.values()).filter(
      (m) => m.regra.ativo && m.percentualMax >= 80
    ).length;
    const disparos = alertas.filter(
      (a) =>
        a.status_email === 'enviado' ||
        a.status_email === 'registrado_sem_smtp' ||
        a.status_push === 'enviado_fcm' ||
        a.status_push === 'fila_app'
    ).length;
    return { ativos, tratados, emAtencao, disparos };
  }, [alertas, metricasPorParceiro]);

  const alertasFiltrados = useMemo(() => {
    const q = busca.trim().toLowerCase();
    return alertas.filter((a) => {
      if (filtroStatus === 'ativos' && a.status !== 'ativo') return false;
      if (filtroStatus === 'historico' && a.status === 'ativo') return false;
      if (filtroGatilho !== 'todos' && a.tipo_gatilho !== filtroGatilho) return false;
      if (q) {
        const match =
          a.codigo_parceiro.toLowerCase().includes(q) ||
          a.razao_social.toLowerCase().includes(q) ||
          a.id.toLowerCase().includes(q);
        if (!match) return false;
      }
      return true;
    });
  }, [alertas, filtroStatus, filtroGatilho, busca]);

  const handleVerificarLimitesAgora = async () => {
    setVerificandoAgora(true);
    setFeedbackGlobal(null);
    try {
      const res = await avaliarAlertasCriticosParceiros({
        parceiros,
        transacoes,
        regras,
        alertasExistentes: alertas,
        emailPadraoAdmin,
        adminApiToken,
      });
      await onRefresh();
      if (res.novosAlertas.length > 0) {
        setFeedbackGlobal({
          tipo: 'ok',
          texto: `${res.novosAlertas.length} novo(s) alerta(s) crítico(s) detectado(s) e notificados por E-mail/Push.`,
        });
      } else {
        setFeedbackGlobal({
          tipo: 'ok',
          texto:
            res.atualizados > 0
              ? `Limites verificados: ${res.atualizados} alerta(s) ativo(s) atualizado(s) com os valores mais recentes.`
              : 'Limites verificados: nenhuma nova violação crítica pendente no momento.',
        });
      }
    } catch {
      setFeedbackGlobal({
        tipo: 'erro',
        texto: 'Não foi possível concluir a verificação automática dos limites agora.',
      });
    } finally {
      setVerificandoAgora(false);
    }
  };

  const abrirAjustePreventivo = (alerta: AlertaCriticoParceiro) => {
    const parceiro = parceirosMap.get(alerta.codigo_parceiro);
    const taxaAtual =
      parceiro?.taxa_conversao_pontos ?? alerta.taxa_conversao_no_momento;
    const sugestao = Math.max(0.1, Number((taxaAtual * 0.75).toFixed(2)));

    setAlertaAjustandoId(alerta.id);
    setNovaTaxaConv(String(sugestao === taxaAtual ? 0.5 : sugestao));
    setNovaTaxaCred(String(parceiro?.taxa_credito ?? 3.5));
    setNovaTaxaDeb(String(parceiro?.taxa_debito ?? 3.5));
    setNovaTaxaPix(String(parceiro?.taxa_pix ?? 2.5));
    setMostrarTaxasVortex(false);
    setObservacaoAjuste('');
    setFeedbackGlobal(null);
  };

  const handleAplicarAjustePreventivo = async (
    e: FormEvent<HTMLFormElement>,
    alerta: AlertaCriticoParceiro
  ) => {
    e.preventDefault();
    const parceiro = parceirosMap.get(alerta.codigo_parceiro);
    if (!parceiro) {
      setFeedbackGlobal({
        tipo: 'erro',
        texto: `Parceiro ${alerta.codigo_parceiro} não encontrado para ajuste.`,
      });
      return;
    }

    setProcessandoAlertaId(alerta.id);
    setFeedbackGlobal(null);
    try {
      const convNum = Number(novaTaxaConv.replace(',', '.'));
      const credNum = Number(novaTaxaCred.replace(',', '.'));
      const debNum = Number(novaTaxaDeb.replace(',', '.'));
      const pixNum = Number(novaTaxaPix.replace(',', '.'));

      await aplicarAjustePreventivoTaxaParceiro({
        alerta,
        parceiro,
        novaTaxaConversao: convNum,
        novaTaxaCredito: mostrarTaxasVortex ? credNum : undefined,
        novaTaxaDebito: mostrarTaxasVortex ? debNum : undefined,
        novaTaxaPix: mostrarTaxasVortex ? pixNum : undefined,
        observacao: observacaoAjuste,
        tratadoPor: usuarioSessao,
      });

      setAlertaAjustandoId(null);
      await onRefresh();
      setFeedbackGlobal({
        tipo: 'ok',
        texto: `Ajuste preventivo aplicado para ${parceiro.razao_social} (${parceiro.codigo_parceiro}): conversão atualizada para ${convNum
          .toFixed(2)
          .replace('.', ',')} pts/R$.`,
      });
    } catch (err) {
      setFeedbackGlobal({
        tipo: 'erro',
        texto:
          err instanceof ValidationError
            ? err.message
            : 'Erro ao aplicar o ajuste preventivo de taxa.',
      });
    } finally {
      setProcessandoAlertaId(null);
    }
  };

  const handleReenviarNotificacoes = async (alerta: AlertaCriticoParceiro) => {
    setProcessandoAlertaId(alerta.id);
    setFeedbackGlobal(null);
    try {
      const res = await reenviarNotificacoesAlertaCritico(alerta, adminApiToken);
      await onRefresh();
      setFeedbackGlobal({
        tipo: 'ok',
        texto:
          res.emailMensagem ??
          `Reenvio executado para ${alerta.codigo_parceiro} (Push: ${formatStatusPush(
            res.statusPush
          )}).`,
      });
    } catch {
      setFeedbackGlobal({
        tipo: 'erro',
        texto: 'Não foi possível reenviar as notificações deste alerta.',
      });
    } finally {
      setProcessandoAlertaId(null);
    }
  };

  const handleResolverSemAjuste = async (alerta: AlertaCriticoParceiro) => {
    setProcessandoAlertaId(alerta.id);
    setFeedbackGlobal(null);
    try {
      await resolverAlertaCritico(alerta, usuarioSessao);
      await onRefresh();
      setFeedbackGlobal({
        tipo: 'ok',
        texto: `Alerta ${alerta.id} marcado como resolvido.`,
      });
    } catch {
      setFeedbackGlobal({
        tipo: 'erro',
        texto: 'Não foi possível marcar o alerta como resolvido.',
      });
    } finally {
      setProcessandoAlertaId(null);
    }
  };

  const handleSalvarRegra = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!parceiroRegraSelecionado) return;
    setSalvandoRegra(true);
    setFeedbackGlobal(null);
    try {
      await salvarRegraAlertaParceiro({
        codigo_parceiro: parceiroRegraSelecionado.codigo_parceiro,
        razao_social: parceiroRegraSelecionado.razao_social,
        ativo: regraAtiva,
        limite_saldo_critico: Number(limiteSaldoInput.replace(',', '.')),
        limite_volume_transacoes_critico: Number(limiteVolumeInput.replace(',', '.')),
        limite_qtd_transacoes_critico: Number(limiteQtdInput),
        janela_dias: janelaDiasInput,
        canais: canaisInput,
        emails_destino: emailsInput,
      });
      await onRefresh();
      setFeedbackGlobal({
        tipo: 'ok',
        texto: `Regra de alertas críticos salva para ${parceiroRegraSelecionado.razao_social} (${parceiroRegraSelecionado.codigo_parceiro}).`,
      });
    } catch (err) {
      setFeedbackGlobal({
        tipo: 'erro',
        texto:
          err instanceof ValidationError
            ? err.message
            : 'Erro ao salvar a configuração de alertas do parceiro.',
      });
    } finally {
      setSalvandoRegra(false);
    }
  };

  const handleDispararTeste = async () => {
    if (!parceiroRegraSelecionado) return;
    setDisparandoTeste(true);
    setFeedbackGlobal(null);
    try {
      const regraAtual = await salvarRegraAlertaParceiro({
        codigo_parceiro: parceiroRegraSelecionado.codigo_parceiro,
        razao_social: parceiroRegraSelecionado.razao_social,
        ativo: regraAtiva,
        limite_saldo_critico: Number(limiteSaldoInput.replace(',', '.')),
        limite_volume_transacoes_critico: Number(limiteVolumeInput.replace(',', '.')),
        limite_qtd_transacoes_critico: Number(limiteQtdInput),
        janela_dias: janelaDiasInput,
        canais: canaisInput,
        emails_destino: emailsInput,
      });

      const metricas = calcularMetricasParceiro(
        parceiroRegraSelecionado.codigo_parceiro,
        transacoes,
        regraAtual.janela_dias
      );
      const res = await dispararAlertaTesteParceiro({
        parceiro: parceiroRegraSelecionado,
        regra: regraAtual,
        metricas,
        adminApiToken,
      });

      await onRefresh();
      setAbaAtiva('alertas');
      setFiltroStatus('ativos');
      setFeedbackGlobal({
        tipo: 'ok',
        texto:
          res.emailMensagem ??
          `Alerta de teste emitido para ${parceiroRegraSelecionado.codigo_parceiro}. Você já pode simular o ajuste preventivo abaixo.`,
      });
    } catch (err) {
      setFeedbackGlobal({
        tipo: 'erro',
        texto:
          err instanceof ValidationError
            ? err.message
            : 'Não foi possível disparar o alerta de teste.',
      });
    } finally {
      setDisparandoTeste(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Cabeçalho */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900">
            Alertas Críticos Automáticos & Ajuste Preventivo de Taxas
          </h1>
          <p className="text-sm text-slate-600 max-w-3xl">
            Monitora automaticamente o saldo acumulado e o volume de transações de cada empresa
            parceira, notificando administradores por e-mail ou push para recalibragem preventiva
            das taxas de conversão.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleVerificarLimitesAgora()}
            disabled={verificandoAgora}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${verificandoAgora ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>{verificandoAgora ? 'Verificando...' : 'Verificar limites agora'}</span>
          </button>
        </div>
      </div>

      {/* Status operacional dos canais E-mail & Push */}
      <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
        <div className="flex flex-wrap items-center gap-4">
          <span className="inline-flex items-center gap-1.5 font-medium text-slate-800">
            <Mail className="w-3.5 h-3.5 text-blue-700" aria-hidden="true" />
            <span>
              E-mail:{' '}
              {smtpConfigured === null
                ? 'Verificando...'
                : smtpConfigured
                  ? 'SMTP externo ativo'
                  : 'Registro interno ativo (defina SMTP_HOST/USER/PASS no .env para envio externo)'}
            </span>
          </span>
          <span className="inline-flex items-center gap-1.5 font-medium text-slate-800">
            <BellRing className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />
            <span>Push Admin: FCM & Central em tempo real ativos</span>
          </span>
        </div>
        <span className="font-mono text-slate-500">
          Destinatário padrão: {emailPadraoAdmin}
        </span>
      </div>

      {feedbackGlobal && (
        <div
          role={feedbackGlobal.tipo === 'erro' ? 'alert' : 'status'}
          className={`p-3.5 rounded-xl border text-xs sm:text-sm font-medium flex items-center gap-2 ${
            feedbackGlobal.tipo === 'erro'
              ? 'bg-red-50 border-red-200 text-red-800'
              : 'bg-emerald-50 border-emerald-200 text-emerald-900'
          }`}
        >
          {feedbackGlobal.tipo === 'erro' ? (
            <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
          ) : (
            <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
          )}
          <span>{feedbackGlobal.texto}</span>
        </div>
      )}

      {/* KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
          <p className="text-xs font-medium text-slate-500">Alertas críticos ativos</p>
          <p className="font-display text-2xl font-bold text-slate-900 tabular-nums">
            {resumoKpis.ativos}
          </p>
          <p className="text-[11px] text-slate-500">Aguardando ajuste ou resolução</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
          <p className="text-xs font-medium text-slate-500">Parceiros acima de 80%</p>
          <p className="font-display text-2xl font-bold text-amber-700 tabular-nums">
            {resumoKpis.emAtencao}
          </p>
          <p className="text-[11px] text-slate-500">
            De {parceirosAtivos.length} parceiro(s) monitorado(s)
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
          <p className="text-xs font-medium text-slate-500">Notificações emitidas</p>
          <p className="font-display text-2xl font-bold text-blue-700 tabular-nums">
            {resumoKpis.disparos}
          </p>
          <p className="text-[11px] text-slate-500">Alertas com envio E-mail/Push</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
          <p className="text-xs font-medium text-slate-500">Ajustes preventivos</p>
          <p className="font-display text-2xl font-bold text-emerald-700 tabular-nums">
            {resumoKpis.tratados}
          </p>
          <p className="text-[11px] text-slate-500">Taxas recalibradas via alerta</p>
        </div>
      </div>

      {/* Alternância de Sub-visões */}
      <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
        <button
          type="button"
          onClick={() => setAbaAtiva('alertas')}
          className={`px-4 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
            abaAtiva === 'alertas'
              ? 'bg-white text-slate-900 shadow-sm'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Alertas & Ajuste Preventivo ({resumoKpis.ativos} ativo(s))
        </button>
        <button
          type="button"
          onClick={() => setAbaAtiva('regras')}
          className={`px-4 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
            abaAtiva === 'regras'
              ? 'bg-white text-slate-900 shadow-sm'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Configurar Limites & Canais por Parceiro ({parceirosAtivos.length})
        </button>
      </div>

      {abaAtiva === 'alertas' && (
        <div className="space-y-4">
          {/* Barra de filtros */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="relative flex-1 min-w-[220px] max-w-md">
              <Search
                className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"
                aria-hidden="true"
              />
              <input
                type="text"
                value={busca}
                onChange={(e) => setBusca(e.target.value)}
                placeholder="Buscar parceiro ou ID do alerta..."
                className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={filtroGatilho}
                onChange={(e) =>
                  setFiltroGatilho(e.target.value as 'todos' | TipoGatilhoAlerta)
                }
                className="px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
              >
                <option value="todos">Todos os gatilhos</option>
                <option value="saldo_critico">Saldo crítico</option>
                <option value="volume_transacoes">Volume de transações</option>
                <option value="ambos">Saldo + Volume</option>
              </select>

              <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                {(
                  [
                    { id: 'ativos', label: 'Ativos' },
                    { id: 'historico', label: 'Tratados / Resolvidos' },
                    { id: 'todos', label: 'Todos' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setFiltroStatus(opt.id)}
                    className={`px-3 py-1 text-xs font-semibold rounded-md cursor-pointer ${
                      filtroStatus === opt.id
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Lista de Alertas */}
          {alertasFiltrados.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-3">
              <ShieldAlert className="w-8 h-8 text-slate-400 mx-auto" aria-hidden="true" />
              <div className="space-y-1">
                <p className="font-display text-sm font-bold text-slate-900">
                  Nenhum alerta encontrado para o filtro selecionado
                </p>
                <p className="text-xs text-slate-500 max-w-md mx-auto">
                  Sempre que um parceiro atingir o saldo ou volume crítico configurado, um alerta
                  será gerado automaticamente aqui e enviado aos administradores.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAbaAtiva('regras')}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg cursor-pointer"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Configurar limites ou testar disparo</span>
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              {alertasFiltrados.map((alerta) => {
                const parceiro = parceirosMap.get(alerta.codigo_parceiro);
                const estaAjustando = alertaAjustandoId === alerta.id;
                const processando = processandoAlertaId === alerta.id;
                const pctSaldo =
                  alerta.limite_saldo_configurado > 0
                    ? Math.min(
                        100,
                        Math.round(
                          (alerta.valor_saldo_atual / alerta.limite_saldo_configurado) * 100
                        )
                      )
                    : 0;
                const pctVolume =
                  alerta.limite_volume_configurado > 0
                    ? Math.min(
                        100,
                        Math.round(
                          (alerta.valor_volume_atual / alerta.limite_volume_configurado) *
                            100
                        )
                      )
                    : 0;

                const taxaConvPreview = Number(novaTaxaConv.replace(',', '.'));
                const taxaBase =
                  parceiro?.taxa_conversao_pontos ?? alerta.taxa_conversao_no_momento;
                const ptsAntes100 = Math.round(100 * taxaBase);
                const ptsDepois100 =
                  Number.isFinite(taxaConvPreview) && taxaConvPreview >= 0.1
                    ? Math.round(100 * taxaConvPreview)
                    : ptsAntes100;

                return (
                  <article
                    key={alerta.id}
                    className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
                  >
                    {/* Topo do alerta */}
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div className="flex items-start gap-3 min-w-0">
                        <PartnerLogoBadge
                          logoUrl={parceiro?.logo_url}
                          razaoSocial={alerta.razao_social}
                          codigoParceiro={alerta.codigo_parceiro}
                          sizeClass="w-11 h-11"
                        />
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className="font-mono font-bold text-blue-700">
                              {alerta.codigo_parceiro}
                            </span>
                            <span className="text-slate-300">·</span>
                            <span
                              className={`font-semibold ${
                                alerta.severidade === 'critico'
                                  ? 'text-red-700'
                                  : 'text-amber-700'
                              }`}
                            >
                              {alerta.severidade === 'critico'
                                ? 'Nível Crítico'
                                : 'Limite Atingido'}{' '}
                              ({alerta.percentual_atingido.toFixed(1)}%)
                            </span>
                            <span className="text-slate-300">·</span>
                            <span className="font-medium text-slate-700">
                              {formatTriggerLabel(alerta.tipo_gatilho)}
                            </span>
                          </div>

                          <h2 className="font-display text-base font-bold text-slate-900 truncate">
                            {alerta.razao_social}
                          </h2>

                          <p className="font-mono text-[11px] text-slate-500 tabular-nums">
                            {alerta.id} · Emitido em {formatFirestoreDate(alerta.criado_em)}
                          </p>
                        </div>
                      </div>

                      <div className="text-right space-y-1">
                        <span
                          className={`text-xs font-bold ${
                            alerta.status === 'ativo'
                              ? 'text-red-700'
                              : alerta.status === 'tratado'
                                ? 'text-emerald-700'
                                : 'text-slate-600'
                          }`}
                        >
                          {alerta.status === 'ativo'
                            ? 'Ação pendente'
                            : alerta.status === 'tratado'
                              ? 'Ajuste preventivo aplicado'
                              : 'Resolvido'}
                        </span>
                        <p className="text-[11px] text-slate-500">
                          Canais:{' '}
                          {alerta.canal_notificacao === 'ambos'
                            ? 'E-mail + Push'
                            : alerta.canal_notificacao === 'email'
                              ? 'E-mail'
                              : 'Push'}
                        </p>
                      </div>
                    </div>

                    {/* Métricas do gatilho */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-3 border-t border-slate-100">
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-slate-500">Saldo acumulado aprovado</span>
                          <span className="font-mono font-bold text-slate-900 tabular-nums">
                            {formatBRL(alerta.valor_saldo_atual)}
                          </span>
                        </div>
                        <div className="w-full h-1.5 bg-slate-100 rounded-sm overflow-hidden">
                          <div
                            className={`h-full ${
                              pctSaldo >= 100 ? 'bg-red-600' : 'bg-blue-700'
                            }`}
                            style={{ width: `${pctSaldo}%` }}
                          />
                        </div>
                        <p className="font-mono text-[11px] text-slate-500 tabular-nums">
                          Limite configurado: {formatBRL(alerta.limite_saldo_configurado)}
                        </p>
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-slate-500">
                            Volume ({alerta.janela_dias}d · {alerta.qtd_transacoes_atual}/
                            {alerta.limite_qtd_configurado} trx)
                          </span>
                          <span className="font-mono font-bold text-slate-900 tabular-nums">
                            {formatBRL(alerta.valor_volume_atual)}
                          </span>
                        </div>
                        <div className="w-full h-1.5 bg-slate-100 rounded-sm overflow-hidden">
                          <div
                            className={`h-full ${
                              pctVolume >= 100 ? 'bg-red-600' : 'bg-blue-700'
                            }`}
                            style={{ width: `${pctVolume}%` }}
                          />
                        </div>
                        <p className="font-mono text-[11px] text-slate-500 tabular-nums">
                          Limite volume: {formatBRL(alerta.limite_volume_configurado)}
                        </p>
                      </div>

                      <div className="space-y-1">
                        <p className="text-xs text-slate-500">Taxa de conversão de pontos</p>
                        <p className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                          {taxaBase} pts / R$ 1,00
                          {alerta.taxa_conversao_ajustada > 0 && (
                            <span className="ml-2 text-emerald-700">
                              (era {alerta.taxa_conversao_no_momento})
                            </span>
                          )}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {formatStatusEmail(alerta.status_email)} ·{' '}
                          {formatStatusPush(alerta.status_push)}
                        </p>
                      </div>
                    </div>

                    {/* Resumo de ação tomada (quando já tratado/resolvido) */}
                    {alerta.status !== 'ativo' && alerta.acao_preventiva && (
                      <div className="bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2.5 text-xs text-slate-700 flex flex-wrap items-center justify-between gap-2">
                        <span>
                          <strong className="text-slate-900">Ação registrada:</strong>{' '}
                          {alerta.acao_preventiva}
                        </span>
                        <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                          Por {alerta.tratado_por || 'admin'} ·{' '}
                          {formatFirestoreDate(alerta.atualizado_em)}
                        </span>
                      </div>
                    )}

                    {/* Ações de resposta do administrador */}
                    {alerta.status === 'ativo' && (
                      <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              estaAjustando
                                ? setAlertaAjustandoId(null)
                                : abrirAjustePreventivo(alerta)
                            }
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors cursor-pointer"
                          >
                            <TrendingUp className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>
                              {estaAjustando
                                ? 'Fechar painel de ajuste'
                                : 'Ajuste preventivo na taxa de conversão'}
                            </span>
                          </button>

                          <button
                            type="button"
                            disabled={processando}
                            onClick={() => void handleReenviarNotificacoes(alerta)}
                            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-lg transition-colors cursor-pointer"
                          >
                            <Send className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Reenviar E-mail/Push</span>
                          </button>
                        </div>

                        <button
                          type="button"
                          disabled={processando}
                          onClick={() => void handleResolverSemAjuste(alerta)}
                          className="px-3 py-2 text-xs font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg cursor-pointer"
                        >
                          Marcar como resolvido
                        </button>
                      </div>
                    )}

                    {/* Painel inline de Ajuste Preventivo */}
                    {estaAjustando && alerta.status === 'ativo' && (
                      <form
                        onSubmit={(e) => void handleAplicarAjustePreventivo(e, alerta)}
                        className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-4"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <h3 className="font-display text-sm font-bold text-slate-900">
                              Recalibrar taxa de conversão preventivamente ·{' '}
                              {alerta.codigo_parceiro}
                            </h3>
                            <p className="text-xs text-slate-600">
                              Reduza ou ajuste a emissão de pontos VTXMais para conter o passivo
                              deste parceiro sem interromper as vendas.
                            </p>
                          </div>
                          <span className="font-mono text-xs font-semibold text-blue-700 tabular-nums">
                            R$ 100,00: {ptsAntes100} pts → {ptsDepois100} pts
                          </span>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                          <label className="sm:col-span-4 block space-y-1">
                            <span className="text-xs font-semibold text-slate-700">
                              Nova taxa de conversão (pts / R$ 1) *
                            </span>
                            <input
                              type="number"
                              step="0.05"
                              min="0.1"
                              max="1000"
                              required
                              value={novaTaxaConv}
                              onChange={(e) => setNovaTaxaConv(e.target.value)}
                              className="w-full px-3 py-2 text-sm font-mono font-bold tabular-nums bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                            />
                          </label>

                          <div className="sm:col-span-8 flex flex-wrap gap-1.5">
                            {[
                              {
                                label: '-25%',
                                val: Math.max(0.1, Number((taxaBase * 0.75).toFixed(2))),
                              },
                              {
                                label: '-50%',
                                val: Math.max(0.1, Number((taxaBase * 0.5).toFixed(2))),
                              },
                              { label: '1,0 pt/R$', val: 1 },
                              { label: '0,5 pt/R$', val: 0.5 },
                            ].map((preset) => (
                              <button
                                key={preset.label}
                                type="button"
                                onClick={() => setNovaTaxaConv(String(preset.val))}
                                className="px-2.5 py-2 text-xs font-mono font-semibold bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 rounded-lg cursor-pointer tabular-nums"
                              >
                                {preset.label} ({preset.val})
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="space-y-2">
                          <button
                            type="button"
                            onClick={() => setMostrarTaxasVortex((v) => !v)}
                            className="text-xs font-semibold text-blue-700 hover:underline cursor-pointer"
                          >
                            {mostrarTaxasVortex
                              ? 'Ocultar ajuste conjunto das taxas Vortex (%)'
                              : '+ Ajustar também as taxas Vortex (% Crédito / Débito / Pix) deste parceiro'}
                          </button>

                          {mostrarTaxasVortex && (
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                              <label className="block space-y-1">
                                <span className="text-xs font-semibold text-slate-700">
                                  Taxa Crédito (%)
                                </span>
                                <input
                                  type="number"
                                  step="0.01"
                                  min="0"
                                  max="30"
                                  value={novaTaxaCred}
                                  onChange={(e) => setNovaTaxaCred(e.target.value)}
                                  className="w-full px-3 py-1.5 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-lg"
                                />
                              </label>
                              <label className="block space-y-1">
                                <span className="text-xs font-semibold text-slate-700">
                                  Taxa Débito (%)
                                </span>
                                <input
                                  type="number"
                                  step="0.01"
                                  min="0"
                                  max="30"
                                  value={novaTaxaDeb}
                                  onChange={(e) => setNovaTaxaDeb(e.target.value)}
                                  className="w-full px-3 py-1.5 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-lg"
                                />
                              </label>
                              <label className="block space-y-1">
                                <span className="text-xs font-semibold text-slate-700">
                                  Taxa Pix (%)
                                </span>
                                <input
                                  type="number"
                                  step="0.01"
                                  min="0"
                                  max="30"
                                  value={novaTaxaPix}
                                  onChange={(e) => setNovaTaxaPix(e.target.value)}
                                  className="w-full px-3 py-1.5 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-lg"
                                />
                              </label>
                            </div>
                          )}
                        </div>

                        <label className="block space-y-1">
                          <span className="text-xs font-semibold text-slate-700">
                            Justificativa / registro preventivo (opcional)
                          </span>
                          <input
                            type="text"
                            maxLength={260}
                            value={observacaoAjuste}
                            onChange={(e) => setObservacaoAjuste(e.target.value)}
                            placeholder="Ex.: Redução preventiva após pico de volume acima do limite mensal."
                            className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                          />
                        </label>

                        <div className="flex flex-wrap justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setAlertaAjustandoId(null)}
                            className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg cursor-pointer"
                          >
                            Cancelar
                          </button>
                          <button
                            type="submit"
                            disabled={processando}
                            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 rounded-lg cursor-pointer"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>
                              {processando
                                ? 'Aplicando ajuste...'
                                : 'Aplicar nova taxa e marcar alerta como tratado'}
                            </span>
                          </button>
                        </div>
                      </form>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {abaAtiva === 'regras' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Lista de parceiros e uso atual vs limite */}
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="pb-2 border-b border-slate-100">
              <h2 className="font-display text-sm font-bold text-slate-900">
                Parceiros monitorados
              </h2>
              <p className="text-xs text-slate-500">
                Selecione uma empresa para ajustar limites críticos de saldo, volume e canais.
              </p>
            </div>

            <div className="divide-y divide-slate-100 max-h-[540px] overflow-y-auto">
              {parceirosAtivos.length === 0 ? (
                <p className="py-8 text-center text-xs text-slate-500">
                  Nenhum parceiro ativo cadastrado.
                </p>
              ) : (
                parceirosAtivos.map((p) => {
                  const info = metricasPorParceiro.get(p.codigo_parceiro);
                  const selecionado = p.codigo_parceiro === parceiroRegraCodigo;
                  const pct = info?.percentualMax ?? 0;
                  return (
                    <button
                      key={p.codigo_parceiro}
                      type="button"
                      onClick={() => setParceiroRegraCodigo(p.codigo_parceiro)}
                      className={`w-full text-left py-3 px-3 flex items-start gap-3 transition-colors cursor-pointer ${
                        selecionado ? 'bg-blue-50/80' : 'hover:bg-slate-50'
                      }`}
                    >
                      <PartnerLogoBadge
                        logoUrl={p.logo_url}
                        razaoSocial={p.razao_social}
                        codigoParceiro={p.codigo_parceiro}
                        sizeClass="w-9 h-9"
                      />
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-xs font-bold text-blue-700">
                            {p.codigo_parceiro}
                          </span>
                          <span
                            className={`font-mono text-[11px] font-bold tabular-nums ${
                              !info?.regra.ativo
                                ? 'text-slate-400'
                                : pct >= 100
                                  ? 'text-red-700'
                                  : pct >= 80
                                    ? 'text-amber-700'
                                    : 'text-emerald-700'
                            }`}
                          >
                            {info?.regra.ativo ? `${pct.toFixed(0)}% do limite` : 'Pausado'}
                          </span>
                        </div>
                        <p className="text-sm font-semibold text-slate-900 truncate">
                          {p.razao_social}
                        </p>
                        <p className="font-mono text-[11px] text-slate-600 tabular-nums">
                          Saldo: {formatBRL(info?.saldo ?? 0)} · Vol ({info?.regra.janela_dias}
                          d): {formatBRL(info?.volume ?? 0)}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {info?.regra.personalizada ? 'Regra personalizada' : 'Regra padrão'} ·{' '}
                          {info?.regra.canais === 'ambos'
                            ? 'E-mail + Push'
                            : info?.regra.canais === 'email'
                              ? 'E-mail'
                              : 'Push'}
                        </p>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Formulário da regra do parceiro */}
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6">
            {!parceiroRegraSelecionado ? (
              <p className="py-10 text-center text-sm text-slate-500">
                Selecione um parceiro ativo para configurar os limites críticos.
              </p>
            ) : (
              <form onSubmit={handleSalvarRegra} className="space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200">
                  <div>
                    <p className="font-mono text-xs font-bold text-blue-700">
                      {parceiroRegraSelecionado.codigo_parceiro} · Conversão atual:{' '}
                      {parceiroRegraSelecionado.taxa_conversao_pontos} pts/R$
                    </p>
                    <h3 className="font-display text-lg font-bold text-slate-900">
                      {parceiroRegraSelecionado.razao_social}
                    </h3>
                  </div>

                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={regraAtiva}
                      onChange={(e) => setRegraAtiva(e.target.checked)}
                      className="w-4 h-4 rounded border-slate-300 text-blue-700"
                    />
                    <span>Monitoramento ativo</span>
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <label className="block space-y-1">
                    <span className="text-xs font-semibold text-slate-700">
                      Limite crítico de saldo acumulado (R$)
                    </span>
                    <input
                      type="number"
                      step="50"
                      min="0"
                      max="100000000"
                      value={limiteSaldoInput}
                      onChange={(e) => setLimiteSaldoInput(e.target.value)}
                      className="w-full px-3.5 py-2 text-sm font-mono font-bold tabular-nums bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                    />
                    <span className="text-[11px] text-slate-500">
                      0 desativa o gatilho por saldo.
                    </span>
                  </label>

                  <label className="block space-y-1">
                    <span className="text-xs font-semibold text-slate-700">
                      Limite crítico de volume no período (R$)
                    </span>
                    <input
                      type="number"
                      step="100"
                      min="0"
                      max="100000000"
                      value={limiteVolumeInput}
                      onChange={(e) => setLimiteVolumeInput(e.target.value)}
                      className="w-full px-3.5 py-2 text-sm font-mono font-bold tabular-nums bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                    />
                    <span className="text-[11px] text-slate-500">
                      0 desativa o gatilho por volume financeiro.
                    </span>
                  </label>

                  <label className="block space-y-1">
                    <span className="text-xs font-semibold text-slate-700">
                      Limite crítico de transações (qtd.)
                    </span>
                    <input
                      type="number"
                      step="1"
                      min="0"
                      max="1000000"
                      value={limiteQtdInput}
                      onChange={(e) => setLimiteQtdInput(e.target.value)}
                      className="w-full px-3.5 py-2 text-sm font-mono font-bold tabular-nums bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                    />
                  </label>

                  <label className="block space-y-1">
                    <span className="text-xs font-semibold text-slate-700">
                      Janela de apuração de volume
                    </span>
                    <select
                      value={janelaDiasInput}
                      onChange={(e) =>
                        setJanelaDiasInput(Number(e.target.value) as JanelaAlertaDias)
                      }
                      className="w-full px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                    >
                      {JANELA_ALERTA_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <div className="space-y-3 pt-2 border-t border-slate-100">
                  <span className="block text-xs font-semibold text-slate-700">
                    Canais de notificação aos administradores
                  </span>
                  <div className="grid grid-cols-3 gap-2">
                    {(
                      [
                        { id: 'ambos', label: 'E-mail + Push' },
                        { id: 'email', label: 'Somente E-mail' },
                        { id: 'push', label: 'Somente Push' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setCanaisInput(opt.id)}
                        className={`py-2 px-3 text-xs font-semibold rounded-lg border cursor-pointer transition-colors ${
                          canaisInput === opt.id
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {(canaisInput === 'email' || canaisInput === 'ambos') && (
                  <label className="block space-y-1">
                    <span className="text-xs font-semibold text-slate-700">
                      E-mail(s) dos administradores destinatários (separados por vírgula)
                    </span>
                    <input
                      type="text"
                      maxLength={300}
                      value={emailsInput}
                      onChange={(e) => setEmailsInput(e.target.value)}
                      placeholder={emailPadraoAdmin}
                      className="w-full px-3.5 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                    />
                  </label>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                  <button
                    type="button"
                    disabled={disparandoTeste || salvandoRegra}
                    onClick={() => void handleDispararTeste()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-lg transition-colors cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>
                      {disparandoTeste
                        ? 'Disparando teste...'
                        : 'Salvar e testar disparo agora'}
                    </span>
                  </button>

                  <button
                    type="submit"
                    disabled={salvandoRegra || disparandoTeste}
                    className="inline-flex items-center gap-1.5 px-5 py-2.5 text-xs sm:text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
                  >
                    <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                    <span>{salvandoRegra ? 'Salvando regra...' : 'Salvar regra de alerta'}</span>
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
