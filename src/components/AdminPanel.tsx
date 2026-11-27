import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import type { QueryDocumentSnapshot } from 'firebase/firestore';
import { auth } from '../firebase';
import {
  AlertTriangle,
  ArrowLeft,
  BarChart3,
  BellRing,
  BookOpen,
  Bug,
  Building2,
  CheckCircle2,
  Download,
  Edit3,
  Gift,
  History,
  Kanban,
  LayoutDashboard,
  LogOut,
  Mail,
  Menu,
  MessageCircle,
  Plus,
  ReceiptText,
  RefreshCw,
  ScrollText,
  Search,
  Settings,
  Shield,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  TrendingUp,
  UserCog,
  Users,
  Webhook,
  X,
} from 'lucide-react';
import {
  alternarStatusParceiro,
  alternarStatusParceirosEmLote,
  atualizarParceiro,
  atualizarParceiroIndicadorDoCliente,
  atualizarStatusTransacao,
  autenticarSessaoLocalComFirebaseCustomToken,
  buscarTodosErrosApiParaExportacao,
  type ComunicadoGrupoParceiros,
  type ConfiguracaoSistema,
  criarParceiro,
  ensureConfiguracaoSistema,
  exportarAuditoriaFinanceiraCsv,
  exportarTransacoesCsv,
  listarClientesPaginado,
  listarComunicadosParceiros,
  listarParceirosPaginado,
  listarTaxasPersonalizadasPaginado,
  listarTodosPlanosPontos,
  listarTransacoesPaginado,
  sincronizarTaxasPersonalizadasFaltantes,
  subscribeParceirosTempoReal,
  subscribeTransacoesTempoReal,
} from '../services/adminService';
import {
  autenticarUsuarioPainel,
  concluirPrimeiroLoginGestor,
  DIRETRIZES_DISPONIVEIS,
  listarGestoresSistema,
  type DiretrizPermissao,
  type GestorSistema,
} from '../services/gestoresService';
import {
  listarCrmEmpresas,
  listarCrmLeads,
  type CrmEmpresa,
  type CrmLead,
} from '../services/crmService';
import {
  definirAtorAuditoria,
  listarAuditLogs,
  type AuditLogEntry,
} from '../services/auditService';
import { type ClientePagador, ValidationError } from '../services/clientesService';
import {
  DEFAULT_TAXA_CONVERSAO_PONTOS,
  DEFAULT_VORTEX_TAXAS,
  ensureDefaultPlanosPontos,
  ensureInitialParceiros,
  type FormaPagamento,
  isUsaTaxaPadraoVortex,
  type ParceiroRecebedor,
  type PlanoPontos,
  type StatusTransacao,
  type TaxaPersonalizadaParceiro,
  type Transacao,
} from '../services/pagamentosService';
import {
  EMAIL_ATENDIMENTO_VORTEX,
  listarMensagensContato,
  type MensagemContato,
} from '../services/contatoService';
import {
  formatCpfCnpj,
  formatFirestoreDate,
  formatPhoneBR,
  onlyDigits,
} from '../utils/formatters';
import { validarForcaSenha } from '../utils/passwordStrength';
import {
  loginAdminComGoogle,
  logoutFirebaseAuth,
  resolverPapelAdminFirebase,
  subscribeFirebaseAuthState,
  type AdminGoogleRole,
} from '../services/firebaseAuthService';
import {
  avaliarAlertasCriticosParceiros,
  listarAlertasCriticosParceiros,
  listarRegrasAlertasParceiros,
  type AlertaCriticoParceiro,
  type RegraAlertaParceiro,
} from '../services/alertasAdminService';
import {
  AdminIntegrationsAndHelpSection,
  AdminPackagesSection,
  AdminSystemSettingsSection,
} from './AdminSettingsAndDocs';
import { AdminAuditLogsSection } from './AdminAuditLogsSection';
import { AdminCriticalAlertsSection } from './AdminCriticalAlertsSection';
import { AdminCrmKanbanSection } from './AdminCrmKanbanSection';
import { AdminGestoresSection } from './AdminGestoresSection';
import {
  BulkNotificacaoGrupoModal,
  BulkTaxasModal,
} from './AdminPartnerBulkModals';
import { AdminPartnerSettingsSection } from './AdminPartnerSettingsSection';
import { AdminApiErrorsMonitor } from './AdminApiErrorsMonitor';
import { AdminPushNotificationsSection } from './AdminPushNotificationsSection';
import { AdminWebhooksMonitor } from './AdminWebhooksMonitor';
import { BrandLogo } from './BrandLogo';
import {
  Dashboard,
  filtrarTransacoesPorPeriodoDashboard,
  PERIODO_DASHBOARD_OPTIONS,
  type PeriodoDashboard,
} from './Dashboard';
import { DashboardCharts } from './DashboardCharts';
import { PartnerLogoBadge } from './PartnerLogoBadge';
import { PasswordInput } from './PasswordInput';
import { PasswordStrengthIndicator } from './PasswordStrengthIndicator';
import { PushNotificationsWidget } from './PushNotificationsWidget';

interface AdminPanelProps {
  onBackToHome: () => void;
}

type AdminSection =
  | 'dashboard'
  | 'recebimentos_diarios'
  | 'crm_kanban'
  | 'parceiros'
  | 'parceiros_config'
  | 'alertas_criticos'
  | 'clientes'
  | 'transacoes'
  | 'webhooks'
  | 'erros_api'
  | 'push_fcm'
  | 'relatorios'
  | 'mensagens'
  | 'pacotes'
  | 'gestores'
  | 'auditoria'
  | 'configuracoes'
  | 'integracoes';

const ITENS_POR_PAGINA = 25;

function formatBRL(value: number): string {
  return value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function isSameDay(a: Date | null, b: Date): boolean {
  if (!a) return false;
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

function mesclarParceirosLista(
  cabeca: ParceiroRecebedor[],
  extras: ParceiroRecebedor[]
): ParceiroRecebedor[] {
  const mapa = new Map<string, ParceiroRecebedor>();
  for (const item of extras) {
    mapa.set(item.codigo_parceiro, item);
  }
  for (const item of cabeca) {
    mapa.set(item.codigo_parceiro, item);
  }
  return Array.from(mapa.values()).sort((a, b) =>
    a.codigo_parceiro.localeCompare(b.codigo_parceiro)
  );
}

function mesclarClientesLista(
  cabeca: ClientePagador[],
  extras: ClientePagador[]
): ClientePagador[] {
  const mapa = new Map<string, ClientePagador>();
  for (const item of extras) {
    mapa.set(item.codigo_usuario, item);
  }
  for (const item of cabeca) {
    mapa.set(item.codigo_usuario, item);
  }
  return Array.from(mapa.values()).sort((a, b) =>
    b.codigo_usuario.localeCompare(a.codigo_usuario)
  );
}

function mesclarTransacoesLista(
  cabeca: Transacao[],
  extras: Transacao[]
): Transacao[] {
  const mapa = new Map<string, Transacao>();
  for (const item of extras) {
    mapa.set(item.id, item);
  }
  for (const item of cabeca) {
    mapa.set(item.id, item);
  }
  return Array.from(mapa.values()).sort(
    (a, b) => (b.data?.getTime() ?? 0) - (a.data?.getTime() ?? 0)
  );
}

export function AdminPanel({ onBackToHome }: AdminPanelProps) {
  // Autenticação Master Admin e Gestores
  const [autenticado, setAutenticado] = useState(false);
  const [perfilAcesso, setPerfilAcesso] = useState<'master' | 'gestor'>('master');
  const [gestorAtivo, setGestorAtivo] = useState<GestorSistema | null>(null);
  const [onboardingPendente, setOnboardingPendente] = useState(false);
  const [senhaTemporariaLogin, setSenhaTemporariaLogin] = useState('');
  const [senhaPadraoAtiva, setSenhaPadraoAtiva] = useState(true);
  const [loginUsuario, setLoginUsuario] = useState('');
  const [loginSenha, setLoginSenha] = useState('');
  const [loginErro, setLoginErro] = useState<string | null>(null);
  const [autenticando, setAutenticando] = useState(false);
  const [autenticandoGoogle, setAutenticandoGoogle] = useState(false);
  const [firebaseAdminRole, setFirebaseAdminRole] = useState<AdminGoogleRole | null>(null);
  const [webhookAdminToken, setWebhookAdminToken] = useState<string | null>(null);
  const [avisoSessaoLocal, setAvisoSessaoLocal] = useState<string | null>(null);

  // Formulário obrigatório de 1º login do Gestor
  const [onbCpf, setOnbCpf] = useState('');
  const [onbEmail, setOnbEmail] = useState('');
  const [onbTelefone, setOnbTelefone] = useState('');
  const [onbNovaSenha, setOnbNovaSenha] = useState('');
  const [onbConfirmarSenha, setOnbConfirmarSenha] = useState('');
  const [onbErro, setOnbErro] = useState<string | null>(null);
  const [onbSalvando, setOnbSalvando] = useState(false);

  // Navegação e Dados
  const [secaoAtiva, setSecaoAtiva] = useState<AdminSection>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [carregando, setCarregando] = useState(false);
  const [erroPainel, setErroPainel] = useState<string | null>(null);
  const [parceirosBase, setParceirosBase] = useState<ParceiroRecebedor[]>([]);
  const [parceirosExtras, setParceirosExtras] = useState<ParceiroRecebedor[]>([]);
  const [parceirosCursor, setParceirosCursor] = useState<QueryDocumentSnapshot | null>(null);
  const [parceirosHasMore, setParceirosHasMore] = useState(false);
  const [carregandoMaisParceiros, setCarregandoMaisParceiros] = useState(false);

  const [taxasPersonalizadas, setTaxasPersonalizadas] = useState<
    TaxaPersonalizadaParceiro[]
  >([]);

  const [clientes, setClientes] = useState<ClientePagador[]>([]);
  const [clientesCursor, setClientesCursor] = useState<QueryDocumentSnapshot | null>(null);
  const [clientesHasMore, setClientesHasMore] = useState(false);
  const [carregandoMaisClientes, setCarregandoMaisClientes] = useState(false);

  const [transacoesBase, setTransacoesBase] = useState<Transacao[]>([]);
  const [transacoesExtras, setTransacoesExtras] = useState<Transacao[]>([]);
  const [trxCursor, setTrxCursor] = useState<QueryDocumentSnapshot | null>(null);
  const [trxHasMore, setTrxHasMore] = useState(false);
  const [carregandoMaisTrx, setCarregandoMaisTrx] = useState(false);

  const parceiros = useMemo(
    () => mesclarParceirosLista(parceirosBase, parceirosExtras),
    [parceirosBase, parceirosExtras]
  );
  const transacoes = useMemo(
    () => mesclarTransacoesLista(transacoesBase, transacoesExtras),
    [transacoesBase, transacoesExtras]
  );

  const [paginaParceiros, setPaginaParceiros] = useState(1);
  const [paginaClientes, setPaginaClientes] = useState(1);
  const [paginaTransacoes, setPaginaTransacoes] = useState(1);

  const paginacaoParceirosExpandidaRef = useRef(false);
  const paginacaoClientesExpandidaRef = useRef(false);
  const paginacaoTrxExpandidaRef = useRef(false);

  const [planosPontos, setPlanosPontos] = useState<PlanoPontos[]>([]);
  const [configSistema, setConfigSistema] = useState<ConfiguracaoSistema | null>(null);
  const [mensagensContato, setMensagensContato] = useState<MensagemContato[]>([]);
  const [crmEmpresas, setCrmEmpresas] = useState<CrmEmpresa[]>([]);
  const [crmLeads, setCrmLeads] = useState<CrmLead[]>([]);
  const [gestores, setGestores] = useState<GestorSistema[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [regrasAlertas, setRegrasAlertas] = useState<RegraAlertaParceiro[]>([]);
  const [alertasCriticos, setAlertasCriticos] = useState<AlertaCriticoParceiro[]>([]);
  const [qtdErrosApiAbertos, setQtdErrosApiAbertos] = useState(0);
  const [tempoRealConectado, setTempoRealConectado] = useState(false);
  const [ultimaAtualizacaoRealtime, setUltimaAtualizacaoRealtime] = useState<Date | null>(
    null
  );

  // Seção A — Parceiros
  const [buscaParceiro, setBuscaParceiro] = useState('');
  const [parceiroFormAberto, setParceiroFormAberto] = useState(false);
  const [parceiroEditando, setParceiroEditando] = useState<ParceiroRecebedor | null>(
    null
  );
  const [parceiroConfigSelecionado, setParceiroConfigSelecionado] = useState<string | null>(
    null
  );
  const [pRazao, setPRazao] = useState('');
  const [pCnpj, setPCnpj] = useState('');
  const [pContato, setPContato] = useState('');
  const [pEmail, setPEmail] = useState('');
  const [pTaxaCred, setPTaxaCred] = useState(String(DEFAULT_VORTEX_TAXAS.credito));
  const [pTaxaDeb, setPTaxaDeb] = useState(String(DEFAULT_VORTEX_TAXAS.debito));
  const [pTaxaPix, setPTaxaPix] = useState(String(DEFAULT_VORTEX_TAXAS.pix));
  const [pTaxaConversao, setPTaxaConversao] = useState(
    String(DEFAULT_TAXA_CONVERSAO_PONTOS)
  );
  const [pErro, setPErro] = useState<string | null>(null);
  const [pSalvando, setPSalvando] = useState(false);

  // Ações em lote — Parceiros
  const [selectedParceiroCodes, setSelectedParceiroCodes] = useState<string[]>([]);
  const [bulkModal, setBulkModal] = useState<'taxas' | 'notificacao' | null>(null);
  const [bulkProcessandoStatus, setBulkProcessandoStatus] = useState(false);
  const [bulkFeedback, setBulkFeedback] = useState<{
    tipo: 'ok' | 'erro';
    texto: string;
  } | null>(null);
  const [comunicadosParceiros, setComunicadosParceiros] = useState<
    ComunicadoGrupoParceiros[]
  >([]);
  const [mostrarHistoricoComunicados, setMostrarHistoricoComunicados] = useState(false);
  const headerCheckboxRef = useRef<HTMLInputElement | null>(null);

  // Seção B — Clientes CRM
  const [buscaCliente, setBuscaCliente] = useState('');
  const [clienteHistorico, setClienteHistorico] = useState<ClientePagador | null>(null);
  const [clienteIndicadorEdit, setClienteIndicadorEdit] = useState('');
  const [clienteIndicadorSalvando, setClienteIndicadorSalvando] = useState(false);
  const [clienteIndicadorFeedback, setClienteIndicadorFeedback] = useState<string | null>(
    null
  );

  // Seção C — Transações & Filtros
  const [filtroPeriodoInicio, setFiltroPeriodoInicio] = useState('');
  const [filtroPeriodoFim, setFiltroPeriodoFim] = useState('');
  const [filtroParceiro, setFiltroParceiro] = useState('todos');
  const [filtroCliente, setFiltroCliente] = useState('');
  const [filtroForma, setFiltroForma] = useState<'todas' | FormaPagamento>('todas');
  const [filtroStatus, setFiltroStatus] = useState<'todos' | StatusTransacao>('todos');
  const [trxEditando, setTrxEditando] = useState<Transacao | null>(null);
  const [trxNovoStatus, setTrxNovoStatus] = useState<StatusTransacao>('aprovada');
  const [trxAuthCode, setTrxAuthCode] = useState('');
  const [trxSalvando, setTrxSalvando] = useState(false);
  const [exportandoAuditoriaTrx, setExportandoAuditoriaTrx] = useState(false);
  const [erroExportacaoTrx, setErroExportacaoTrx] = useState<string | null>(null);

  // Seção D — Relatórios & Período do Dashboard
  const [periodoDashboard, setPeriodoDashboard] = useState<PeriodoDashboard>('30d');
  const [periodoRelatorio, setPeriodoRelatorio] = useState<'hoje' | '7d' | '30d' | 'tudo'>(
    'tudo'
  );

  const carregarDadosPainel = useCallback(async () => {
    setCarregando(true);
    setErroPainel(null);
    const safeFetch = async <T,>(fn: () => Promise<T>, fallback: T): Promise<T> => {
      try {
        return await fn();
      } catch {
        return fallback;
      }
    };
    const fallbackConfig: ConfiguracaoSistema = {
      admin_usuario: 'admin',
      admin_senha: '',
      senha_padrao_ativa: false,
      nome_empresa: 'Vortex Pagamentos',
      cnpj: '53.834.080/0001-47',
      email_contato: EMAIL_ATENDIMENTO_VORTEX,
      atualizado_em: null,
    };

    try {
      let roleAtiva = firebaseAdminRole;
      if (!roleAtiva && auth.currentUser) {
        roleAtiva = await resolverPapelAdminFirebase(auth.currentUser).catch(() => null);
      }

      const hasFirebaseAdmin = Boolean(auth.currentUser && roleAtiva && roleAtiva.ativo);
      const isFirebaseMaster = Boolean(hasFirebaseAdmin && roleAtiva?.role === 'master');
      const canFirebasePerm = (perm: DiretrizPermissao): boolean =>
        Boolean(
          hasFirebaseAdmin &&
            (isFirebaseMaster || roleAtiva?.diretrizes_permissoes.includes(perm))
        );

      await Promise.all([
        safeFetch(() => ensureInitialParceiros(), []),
        safeFetch(() => ensureDefaultPlanosPontos(), []),
      ]);
      const [
        parceirosPage,
        taxasPage,
        clientesPage,
        transacoesPage,
        listaPlanos,
        config,
        listaMensagens,
        listaEmpresasCrm,
        listaLeadsCrm,
        listaGestores,
        listaAuditLogs,
        listaRegrasAlertas,
        listaAlertasCriticos,
        listaComunicados,
      ] = await Promise.all([
        listarParceirosPaginado({ pageSize: 200 }),
        listarTaxasPersonalizadasPaginado({ pageSize: 200 }),
        canFirebasePerm('clientes')
          ? safeFetch(() => listarClientesPaginado({ pageSize: 200 }), {
              items: [],
              nextCursor: null,
              hasMore: false,
            })
          : Promise.resolve({
              items: [] as ClientePagador[],
              nextCursor: null,
              hasMore: false,
            }),
        listarTransacoesPaginado({ pageSize: 250 }),
        listarTodosPlanosPontos(),
        safeFetch(() => ensureConfiguracaoSistema(), fallbackConfig),
        canFirebasePerm('mensagens')
          ? safeFetch(() => listarMensagensContato(), [])
          : Promise.resolve([] as MensagemContato[]),
        canFirebasePerm('crm_kanban')
          ? safeFetch(() => listarCrmEmpresas(), [])
          : Promise.resolve([] as CrmEmpresa[]),
        canFirebasePerm('crm_kanban')
          ? safeFetch(() => listarCrmLeads(), [])
          : Promise.resolve([] as CrmLead[]),
        isFirebaseMaster
          ? safeFetch(() => listarGestoresSistema(), [])
          : Promise.resolve([] as GestorSistema[]),
        hasFirebaseAdmin
          ? safeFetch(() => listarAuditLogs(200), [])
          : Promise.resolve([] as AuditLogEntry[]),
        hasFirebaseAdmin
          ? safeFetch(() => listarRegrasAlertasParceiros(), [])
          : Promise.resolve([] as RegraAlertaParceiro[]),
        listarAlertasCriticosParceiros(),
        canFirebasePerm('parceiros')
          ? safeFetch(() => listarComunicadosParceiros(20), [])
          : Promise.resolve([] as ComunicadoGrupoParceiros[]),
      ]);

      setParceirosBase(parceirosPage.items);
      if (!paginacaoParceirosExpandidaRef.current) {
        setParceirosCursor(parceirosPage.nextCursor);
        setParceirosHasMore(parceirosPage.hasMore);
      }

      setTaxasPersonalizadas(taxasPage.items);

      setClientes((prev) =>
        paginacaoClientesExpandidaRef.current
          ? mesclarClientesLista(clientesPage.items, prev)
          : clientesPage.items
      );
      if (!paginacaoClientesExpandidaRef.current) {
        setClientesCursor(clientesPage.nextCursor);
        setClientesHasMore(clientesPage.hasMore);
      }

      setTransacoesBase(transacoesPage.items);
      if (!paginacaoTrxExpandidaRef.current) {
        setTrxCursor(transacoesPage.nextCursor);
        setTrxHasMore(transacoesPage.hasMore);
      }

      setPlanosPontos(listaPlanos);
      setConfigSistema(config);
      setMensagensContato(listaMensagens);
      setCrmEmpresas(listaEmpresasCrm);
      setCrmLeads(listaLeadsCrm);
      setGestores(listaGestores);
      setAuditLogs(listaAuditLogs);
      setRegrasAlertas(listaRegrasAlertas);
      setAlertasCriticos(listaAlertasCriticos);
      setComunicadosParceiros(listaComunicados);
      if (perfilAcesso === 'master') {
        setSenhaPadraoAtiva(config.senha_padrao_ativa);
      }

      if (canFirebasePerm('parceiros')) {
        sincronizarTaxasPersonalizadasFaltantes(parceirosPage.items)
          .then(async (qtdSync) => {
            if (qtdSync > 0) {
              const taxasAtualizadas = await listarTaxasPersonalizadasPaginado({
                pageSize: 200,
              });
              setTaxasPersonalizadas(taxasAtualizadas.items);
            }
          })
          .catch(() => undefined);
      }

      if (hasFirebaseAdmin) {
        try {
          const avaliacao = await avaliarAlertasCriticosParceiros({
            parceiros: parceirosPage.items,
            transacoes: transacoesPage.items,
            regras: listaRegrasAlertas,
            alertasExistentes: listaAlertasCriticos,
            emailPadraoAdmin: config.email_contato || EMAIL_ATENDIMENTO_VORTEX,
            adminApiToken: webhookAdminToken,
          });
          if (avaliacao.novosAlertas.length > 0 || avaliacao.atualizados > 0) {
            const alertasAtualizados = await listarAlertasCriticosParceiros();
            setAlertasCriticos(alertasAtualizados);
          }
        } catch {
          // Falha silenciosa na avaliação em segundo plano para não bloquear o carregamento principal
        }
      }
    } catch {
      setErroPainel(
        'Não foi possível carregar todos os dados do Firestore. Clique em Atualizar para tentar novamente.'
      );
    } finally {
      setCarregando(false);
    }
  }, [perfilAcesso, webhookAdminToken, firebaseAdminRole]);

  const handleCarregarMaisParceiros = async () => {
    if (!parceirosCursor || carregandoMaisParceiros) return;
    setCarregandoMaisParceiros(true);
    try {
      const page = await listarParceirosPaginado({
        pageSize: 100,
        cursor: parceirosCursor,
      });
      paginacaoParceirosExpandidaRef.current = true;
      setParceirosExtras((prev) => mesclarParceirosLista(prev, page.items));
      setParceirosCursor(page.nextCursor);
      setParceirosHasMore(page.hasMore);
    } finally {
      setCarregandoMaisParceiros(false);
    }
  };

  const handleCarregarMaisClientes = async () => {
    if (!clientesCursor || carregandoMaisClientes || !auth.currentUser) return;
    setCarregandoMaisClientes(true);
    try {
      const page = await listarClientesPaginado({
        pageSize: 150,
        cursor: clientesCursor,
      });
      paginacaoClientesExpandidaRef.current = true;
      setClientes((prev) => mesclarClientesLista(prev, page.items));
      setClientesCursor(page.nextCursor);
      setClientesHasMore(page.hasMore);
    } finally {
      setCarregandoMaisClientes(false);
    }
  };

  const handleCarregarMaisTransacoes = async () => {
    if (!trxCursor || carregandoMaisTrx) return;
    setCarregandoMaisTrx(true);
    try {
      const page = await listarTransacoesPaginado({
        pageSize: 200,
        cursor: trxCursor,
      });
      paginacaoTrxExpandidaRef.current = true;
      setTransacoesExtras((prev) => mesclarTransacoesLista(prev, page.items));
      setTrxCursor(page.nextCursor);
      setTrxHasMore(page.hasMore);
    } finally {
      setCarregandoMaisTrx(false);
    }
  };

  useEffect(() => {
    if (!autenticado || onboardingPendente) {
      setTempoRealConectado(false);
      return;
    }

    void carregarDadosPainel();

    const unsubTransacoes = subscribeTransacoesTempoReal(
      (lista) => {
        setTransacoesBase(lista);
        setTempoRealConectado(true);
        setUltimaAtualizacaoRealtime(new Date());
      },
      () => {
        setTempoRealConectado(false);
      },
      250
    );

    const unsubParceiros = subscribeParceirosTempoReal(
      (lista) => {
        setParceirosBase(lista);
        setUltimaAtualizacaoRealtime(new Date());
      },
      () => {
        setTempoRealConectado(false);
      },
      250
    );

    return () => {
      unsubTransacoes();
      unsubParceiros();
    };
  }, [autenticado, onboardingPendente, carregarDadosPainel]);

  useEffect(() => {
    if (!webhookAdminToken || !autenticado || onboardingPendente) {
      setQtdErrosApiAbertos(0);
      return;
    }
    let cancelado = false;
    void fetch('/api/erros-api?limit=50', {
      headers: { Authorization: `Bearer ${webhookAdminToken}` },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { ok?: boolean; resumo?: { abertos?: number } } | null) => {
        if (!cancelado && data?.ok && typeof data.resumo?.abertos === 'number') {
          setQtdErrosApiAbertos(data.resumo.abertos);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelado = true;
    };
  }, [webhookAdminToken, autenticado, onboardingPendente]);

  const solicitarSessaoWebhookFirebase = useCallback(
    async (idToken: string): Promise<void> => {
      try {
        const r = await fetch('/api/webhooks/admin-firebase-session', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ idToken }),
        });
        const sess = (await r.json()) as { ok?: boolean; token?: string };
        if (sess?.ok && sess.token) {
          setWebhookAdminToken(sess.token);
        }
      } catch {
        // Sessão de backend pode ser renovada no próximo login
      }
    },
    []
  );

  const aplicarPapelFirebaseAdmin = useCallback(
    async (roleDoc: AdminGoogleRole, idToken?: string, onlyUpgradeLink = false) => {
      setFirebaseAdminRole(roleDoc);
      if (roleDoc.authMetodo !== 'custom_token') {
        setAvisoSessaoLocal(null);
        if (idToken) {
          await solicitarSessaoWebhookFirebase(idToken);
        }
      }
      if (onlyUpgradeLink) return;

      if (roleDoc.role === 'master') {
        setPerfilAcesso('master');
        setGestorAtivo(null);
        setSecaoAtiva('dashboard');
        definirAtorAuditoria({ usuario: roleDoc.email, perfil: 'master' });
      } else {
        setPerfilAcesso('gestor');
        setGestorAtivo({
          usuario: roleDoc.email,
          nome_exibicao: roleDoc.nome,
          primeiro_login_pendente: false,
          ativo: roleDoc.ativo,
          diretrizes_permissoes: roleDoc.diretrizes_permissoes,
          diretrizes_texto:
            roleDoc.authMetodo === 'custom_token'
              ? 'Sessão RBAC autenticada via Custom Token (Homologação).'
              : 'Sessão RBAC autenticada com Google Firebase Auth.',
          cpf: '',
          email: roleDoc.email,
          telefone: '',
          criado_por: 'master',
          criado_em: roleDoc.criado_em,
          ultimo_acesso: new Date(),
        });
        setSecaoAtiva(roleDoc.diretrizes_permissoes[0] ?? 'crm_kanban');
        definirAtorAuditoria({ usuario: roleDoc.email, perfil: 'gestor' });
      }
      setOnboardingPendente(false);
      setSenhaPadraoAtiva(false);
      setAutenticado(true);
    },
    [solicitarSessaoWebhookFirebase]
  );

  useEffect(() => {
    const unsub = subscribeFirebaseAuthState((user) => {
      if (!user) {
        setFirebaseAdminRole(null);
        return;
      }
      void (async () => {
        try {
          const roleDoc = await resolverPapelAdminFirebase(user);
          if (!roleDoc) return;
          if (roleDoc.authMetodo === 'custom_token') {
            setFirebaseAdminRole(roleDoc);
            return;
          }
          const idToken = await user.getIdToken();
          await aplicarPapelFirebaseAdmin(roleDoc, idToken, autenticado);
        } catch {
          // Mantém estado atual caso usuário Google não esteja autorizado
        }
      })();
    });
    return () => unsub();
  }, [aplicarPapelFirebaseAdmin, autenticado]);

  const handleLoginGoogle = async (onlyUpgradeLink = false) => {
    setLoginErro(null);
    setAutenticandoGoogle(true);
    try {
      const res = await loginAdminComGoogle();
      if (!res.ok) {
        setLoginErro(res.motivo);
        return;
      }
      await aplicarPapelFirebaseAdmin(res.adminRole, res.idToken, onlyUpgradeLink);
      if (onlyUpgradeLink) {
        await carregarDadosPainel();
      }
    } catch {
      setLoginErro('Não foi possível autenticar com o Google Firebase Auth.');
    } finally {
      setAutenticandoGoogle(false);
    }
  };

  const handleLoginSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setLoginErro(null);
    setAvisoSessaoLocal(null);
    if (!loginUsuario.trim() || !loginSenha.trim()) {
      setLoginErro('Informe o usuário e a senha de acesso.');
      return;
    }

    setAutenticando(true);
    try {
      const res = await autenticarUsuarioPainel(loginUsuario, loginSenha);
      if (!res.ok) {
        setLoginErro(res.motivo ?? 'Usuário ou senha inválidos.');
        return;
      }

      if (res.tipo === 'master') {
        setPerfilAcesso('master');
        setGestorAtivo(null);
        setOnboardingPendente(false);
        setSenhaTemporariaLogin('');
        setSenhaPadraoAtiva(res.senhaPadraoAtiva);
        setWebhookAdminToken(res.backendToken ?? null);
        setAvisoSessaoLocal(res.avisoFirebaseAuth ?? null);
        setSecaoAtiva('dashboard');
        setAutenticado(true);
      } else {
        setPerfilAcesso('gestor');
        setGestorAtivo(res.gestor);
        setSenhaPadraoAtiva(false);

        if (res.gestor.primeiro_login_pendente) {
          setSenhaTemporariaLogin(loginSenha);
          setOnbCpf('');
          setOnbEmail('');
          setOnbTelefone('');
          setOnbNovaSenha('');
          setOnbConfirmarSenha('');
          setOnbErro(null);
          setOnboardingPendente(true);
          setAutenticado(false);
        } else {
          setOnboardingPendente(false);
          setSenhaTemporariaLogin('');
          const primeiraDiretriz = res.gestor.diretrizes_permissoes[0] ?? 'crm_kanban';
          setSecaoAtiva(primeiraDiretriz);
          setWebhookAdminToken(res.backendToken ?? null);
          setAvisoSessaoLocal(res.avisoFirebaseAuth ?? null);
          setAutenticado(true);
        }
      }
    } catch {
      setLoginErro('Erro ao validar credenciais no Firestore.');
    } finally {
      setAutenticando(false);
    }
  };

  const handleConcluirPrimeiroLogin = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!gestorAtivo) return;
    setOnbErro(null);

    const forcaSenha = validarForcaSenha(onbNovaSenha);
    if (!forcaSenha.valida) {
      setOnbErro(
        forcaSenha.mensagemErro ??
          'A nova senha deve conter no mínimo 8 caracteres, números e símbolos.'
      );
      return;
    }

    if (onbNovaSenha.trim() !== onbConfirmarSenha.trim()) {
      setOnbErro('A confirmação da nova senha não confere.');
      return;
    }

    setOnbSalvando(true);
    try {
      const atualizado = await concluirPrimeiroLoginGestor({
        usuario: gestorAtivo.usuario,
        cpf: onbCpf,
        email: onbEmail,
        telefone: onbTelefone,
        senhaAtual: senhaTemporariaLogin,
        novaSenha: onbNovaSenha,
      });
      setGestorAtivo(atualizado);
      setOnboardingPendente(false);
      setSenhaTemporariaLogin('');
      setLoginSenha('');
      const primeiraDiretriz = atualizado.diretrizes_permissoes[0] ?? 'crm_kanban';
      setSecaoAtiva(primeiraDiretriz);
      const sessaoCustom = await autenticarSessaoLocalComFirebaseCustomToken(
        atualizado.usuario,
        onbNovaSenha
      );
      setWebhookAdminToken(sessaoCustom.token ?? null);
      setAvisoSessaoLocal(sessaoCustom.aviso ?? null);
      setAutenticado(true);
    } catch (error) {
      if (error instanceof ValidationError) {
        setOnbErro(error.message);
      } else {
        setOnbErro('Não foi possível concluir o cadastro de primeiro acesso.');
      }
    } finally {
      setOnbSalvando(false);
    }
  };

  const handleLogout = () => {
    void logoutFirebaseAuth();
    definirAtorAuditoria(null);
    setFirebaseAdminRole(null);
    setAutenticado(false);
    setOnboardingPendente(false);
    setGestorAtivo(null);
    setWebhookAdminToken(null);
    setAvisoSessaoLocal(null);
    setPerfilAcesso('master');
    setLoginSenha('');
    setSenhaTemporariaLogin('');
  };

  // Handlers Parceiros
  const abrirNovoParceiro = () => {
    setParceiroEditando(null);
    setPRazao('');
    setPCnpj('');
    setPContato('');
    setPEmail('');
    setPTaxaCred(String(DEFAULT_VORTEX_TAXAS.credito));
    setPTaxaDeb(String(DEFAULT_VORTEX_TAXAS.debito));
    setPTaxaPix(String(DEFAULT_VORTEX_TAXAS.pix));
    setPTaxaConversao(String(DEFAULT_TAXA_CONVERSAO_PONTOS));
    setPErro(null);
    setParceiroFormAberto(true);
  };

  const abrirEditarParceiro = (p: ParceiroRecebedor) => {
    setParceiroEditando(p);
    setPRazao(p.razao_social);
    setPCnpj(p.cnpj);
    setPContato(p.contato);
    setPEmail(p.email);
    setPTaxaCred(String(p.taxa_credito));
    setPTaxaDeb(String(p.taxa_debito));
    setPTaxaPix(String(p.taxa_pix));
    setPTaxaConversao(String(p.taxa_conversao_pontos ?? DEFAULT_TAXA_CONVERSAO_PONTOS));
    setPErro(null);
    setParceiroFormAberto(true);
  };

  const handleSalvarParceiro = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setPErro(null);
    setPSalvando(true);

    const payload = {
      razao_social: pRazao,
      cnpj: pCnpj,
      contato: pContato,
      email: pEmail,
      taxa_credito: Number(pTaxaCred.replace(',', '.')),
      taxa_debito: Number(pTaxaDeb.replace(',', '.')),
      taxa_pix: Number(pTaxaPix.replace(',', '.')),
      taxa_conversao_pontos: Number(pTaxaConversao.replace(',', '.')),
      logo_url: parceiroEditando?.logo_url ?? '',
      nome_programa_pontos: parceiroEditando?.nome_programa_pontos ?? '',
    };

    try {
      if (parceiroEditando) {
        await atualizarParceiro(parceiroEditando.codigo_parceiro, {
          ...payload,
          ativo: parceiroEditando.ativo,
        });
      } else {
        await criarParceiro(payload);
      }
      setParceiroFormAberto(false);
      await carregarDadosPainel();
    } catch (error) {
      if (error instanceof ValidationError) {
        setPErro(error.message);
      } else {
        setPErro('Erro ao salvar parceiro no Firestore.');
      }
    } finally {
      setPSalvando(false);
    }
  };

  const handleSalvarIndicadorCliente = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!clienteHistorico) return;
    setClienteIndicadorSalvando(true);
    setClienteIndicadorFeedback(null);
    try {
      const atualizado = await atualizarParceiroIndicadorDoCliente(
        clienteHistorico.codigo_usuario,
        clienteIndicadorEdit
      );
      setClienteHistorico(atualizado);
      setClienteIndicadorEdit(atualizado.codigo_parceiro_indicador);
      setClienteIndicadorFeedback(
        atualizado.codigo_parceiro_indicador
          ? `Vinculado ao parceiro ${atualizado.codigo_parceiro_indicador}.`
          : 'Vínculo de parceiro indicador removido.'
      );
      await carregarDadosPainel();
    } catch (error) {
      setClienteIndicadorFeedback(
        error instanceof ValidationError
          ? error.message
          : 'Não foi possível atualizar o parceiro indicador deste cliente.'
      );
    } finally {
      setClienteIndicadorSalvando(false);
    }
  };

  const handleToggleParceiro = async (p: ParceiroRecebedor) => {
    await alternarStatusParceiro(p);
    await carregarDadosPainel();
  };

  const handleSalvarStatusTrx = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!trxEditando) return;
    setTrxSalvando(true);
    try {
      await atualizarStatusTransacao(
        trxEditando.id,
        trxNovoStatus,
        trxAuthCode,
        trxEditando.status,
        undefined,
        webhookAdminToken
      );
      setTrxEditando(null);
      await carregarDadosPainel();
    } finally {
      setTrxSalvando(false);
    }
  };

  const taxasPersonalizadasMap = useMemo(() => {
    const map = new Map<string, TaxaPersonalizadaParceiro>();
    for (const t of taxasPersonalizadas) {
      map.set(t.codigo_parceiro, t);
    }
    return map;
  }, [taxasPersonalizadas]);

  // Listas filtradas
  const parceirosFiltrados = useMemo(() => {
    const q = buscaParceiro.trim().toLowerCase();
    if (!q) return parceiros;
    return parceiros.filter(
      (p) =>
        p.razao_social.toLowerCase().includes(q) ||
        p.codigo_parceiro.toLowerCase().includes(q) ||
        p.cnpj.toLowerCase().includes(q)
    );
  }, [parceiros, buscaParceiro]);

  const totalPaginasParceiros = Math.max(
    1,
    Math.ceil(parceirosFiltrados.length / ITENS_POR_PAGINA)
  );
  const paginaParceirosSegura = Math.min(paginaParceiros, totalPaginasParceiros);
  const parceirosPaginados = useMemo(() => {
    const inicio = (paginaParceirosSegura - 1) * ITENS_POR_PAGINA;
    return parceirosFiltrados.slice(inicio, inicio + ITENS_POR_PAGINA);
  }, [parceirosFiltrados, paginaParceirosSegura]);

  const selectedParceiroSet = useMemo(
    () => new Set(selectedParceiroCodes),
    [selectedParceiroCodes]
  );

  const parceirosSelecionados = useMemo(
    () => parceiros.filter((p) => selectedParceiroSet.has(p.codigo_parceiro)),
    [parceiros, selectedParceiroSet]
  );

  const todosPaginaSelecionados =
    parceirosPaginados.length > 0 &&
    parceirosPaginados.every((p) => selectedParceiroSet.has(p.codigo_parceiro));

  const algumPaginaSelecionado = parceirosPaginados.some((p) =>
    selectedParceiroSet.has(p.codigo_parceiro)
  );

  useEffect(() => {
    if (headerCheckboxRef.current) {
      headerCheckboxRef.current.indeterminate =
        algumPaginaSelecionado && !todosPaginaSelecionados;
    }
  }, [algumPaginaSelecionado, todosPaginaSelecionados]);

  const toggleParceiroSelecionado = (codigoParceiro: string) => {
    setSelectedParceiroCodes((prev) =>
      prev.includes(codigoParceiro)
        ? prev.filter((c) => c !== codigoParceiro)
        : [...prev, codigoParceiro]
    );
  };

  const toggleSelecionarPaginaParceiros = () => {
    const codigosPagina = parceirosPaginados.map((p) => p.codigo_parceiro);
    if (todosPaginaSelecionados) {
      const paginaSet = new Set(codigosPagina);
      setSelectedParceiroCodes((prev) => prev.filter((c) => !paginaSet.has(c)));
    } else {
      setSelectedParceiroCodes((prev) =>
        Array.from(new Set([...prev, ...codigosPagina]))
      );
    }
  };

  const selecionarTodosParceirosFiltrados = () => {
    setSelectedParceiroCodes(parceirosFiltrados.map((p) => p.codigo_parceiro));
  };

  const limparSelecaoParceiros = () => {
    setSelectedParceiroCodes([]);
  };

  const handleBatchStatusParceiros = async (ativo: boolean) => {
    if (parceirosSelecionados.length === 0 || bulkProcessandoStatus) return;
    setBulkProcessandoStatus(true);
    setBulkFeedback(null);
    try {
      const res = await alternarStatusParceirosEmLote({
        parceiros: parceirosSelecionados,
        ativo,
      });
      if (res.atualizados === 0) {
        setBulkFeedback({
          tipo: 'ok',
          texto: `Todos os parceiros selecionados já estão ${
            ativo ? 'ativos' : 'inativos'
          }.`,
        });
      } else {
        setBulkFeedback({
          tipo: 'ok',
          texto: `${res.atualizados} parceiro(s) ${
            ativo ? 'reativado(s)' : 'inativado(s)'
          } em lote.`,
        });
      }
      setSelectedParceiroCodes([]);
      await carregarDadosPainel();
    } catch (error) {
      setBulkFeedback({
        tipo: 'erro',
        texto:
          error instanceof ValidationError
            ? error.message
            : 'Não foi possível atualizar o status em lote no Firestore.',
      });
    } finally {
      setBulkProcessandoStatus(false);
    }
  };

  const clientesFiltrados = useMemo(() => {
    const q = buscaCliente.trim().toLowerCase();
    if (!q) return clientes;
    return clientes.filter(
      (c) =>
        c.nome.toLowerCase().includes(q) ||
        c.codigo_usuario.toLowerCase().includes(q) ||
        c.cpf_cnpj.toLowerCase().includes(q)
    );
  }, [clientes, buscaCliente]);

  const totalPaginasClientes = Math.max(
    1,
    Math.ceil(clientesFiltrados.length / ITENS_POR_PAGINA)
  );
  const paginaClientesSegura = Math.min(paginaClientes, totalPaginasClientes);
  const clientesPaginados = useMemo(() => {
    const inicio = (paginaClientesSegura - 1) * ITENS_POR_PAGINA;
    return clientesFiltrados.slice(inicio, inicio + ITENS_POR_PAGINA);
  }, [clientesFiltrados, paginaClientesSegura]);

  const clientesMap = useMemo(() => {
    const map = new Map<string, ClientePagador>();
    for (const c of clientes) map.set(c.codigo_usuario, c);
    return map;
  }, [clientes]);

  const transacoesFiltradas = useMemo(() => {
    return transacoes.filter((t) => {
      if (filtroParceiro !== 'todos' && t.codigo_parceiro !== filtroParceiro) {
        return false;
      }
      if (filtroForma !== 'todas' && t.forma_pagamento !== filtroForma) {
        return false;
      }
      if (filtroStatus !== 'todos' && t.status !== filtroStatus) {
        return false;
      }
      if (filtroCliente.trim()) {
        const q = filtroCliente.trim().toLowerCase();
        const nomeCliente = (clientesMap.get(t.codigo_usuario)?.nome ?? '').toLowerCase();
        if (
          !t.codigo_usuario.toLowerCase().includes(q) &&
          !nomeCliente.includes(q)
        ) {
          return false;
        }
      }
      if (filtroPeriodoInicio && t.data) {
        const start = new Date(`${filtroPeriodoInicio}T00:00:00`);
        if (t.data < start) return false;
      }
      if (filtroPeriodoFim && t.data) {
        const end = new Date(`${filtroPeriodoFim}T23:59:59`);
        if (t.data > end) return false;
      }
      return true;
    });
  }, [
    transacoes,
    filtroParceiro,
    filtroForma,
    filtroStatus,
    filtroCliente,
    filtroPeriodoInicio,
    filtroPeriodoFim,
    clientesMap,
  ]);

  const totalPaginasTransacoes = Math.max(
    1,
    Math.ceil(transacoesFiltradas.length / ITENS_POR_PAGINA)
  );
  const paginaTransacoesSegura = Math.min(paginaTransacoes, totalPaginasTransacoes);
  const transacoesPaginadas = useMemo(() => {
    const inicio = (paginaTransacoesSegura - 1) * ITENS_POR_PAGINA;
    return transacoesFiltradas.slice(inicio, inicio + ITENS_POR_PAGINA);
  }, [transacoesFiltradas, paginaTransacoesSegura]);

  useEffect(() => {
    setPaginaParceiros(1);
  }, [buscaParceiro]);

  useEffect(() => {
    setPaginaClientes(1);
  }, [buscaCliente]);

  useEffect(() => {
    setPaginaTransacoes(1);
  }, [
    filtroPeriodoInicio,
    filtroPeriodoFim,
    filtroParceiro,
    filtroCliente,
    filtroForma,
    filtroStatus,
  ]);

  // Métricas de Relatórios (Seção D)
  const hoje = useMemo(() => new Date(), []);
  const resumoHoje = useMemo(() => {
    const trxHoje = transacoes.filter((t) => isSameDay(t.data, hoje));
    const valorHoje = trxHoje
      .filter((t) => t.status === 'aprovada')
      .reduce((acc, t) => acc + t.valor_final, 0);
    const clientesHoje = clientes.filter((c) => isSameDay(c.data_cadastro, hoje)).length;
    return {
      totalTrx: trxHoje.length,
      valorTotal: valorHoje,
      clientesNovos: clientesHoje,
    };
  }, [transacoes, clientes, hoje]);

  const transacoesPeriodoRelatorio = useMemo(() => {
    const now = Date.now();
    return transacoes.filter((t) => {
      if (periodoRelatorio === 'tudo') return true;
      if (!t.data) return false;
      if (periodoRelatorio === 'hoje') return isSameDay(t.data, hoje);
      const days = periodoRelatorio === '7d' ? 7 : 30;
      return now - t.data.getTime() <= days * 86400000;
    });
  }, [transacoes, periodoRelatorio, hoje]);

  const vendasPorForma = useMemo(() => {
    const aprovadas = transacoesPeriodoRelatorio.filter((t) => t.status === 'aprovada');
    const totalGeral = aprovadas.reduce((acc, t) => acc + t.valor_final, 0);

    const calc = (forma: FormaPagamento, label: string) => {
      const subset = aprovadas.filter((t) => t.forma_pagamento === forma);
      const soma = subset.reduce((acc, t) => acc + t.valor_final, 0);
      const pct = totalGeral > 0 ? Math.round((soma / totalGeral) * 100) : 0;
      return { forma, label, quantidade: subset.length, valor: soma, pct };
    };

    return [
      calc('pix', 'Pix Instantâneo'),
      calc('debito', 'Cartão de Débito'),
      calc('credito', 'Cartão de Crédito'),
    ];
  }, [transacoesPeriodoRelatorio]);

  const pontosNoPeriodo = useMemo(() => {
    const compras = transacoesPeriodoRelatorio.filter(
      (t) => t.finalidade === 'compra_pontos' && t.status === 'aprovada'
    );
    return {
      totalPontos: compras.reduce((acc, t) => acc + t.pontos_comprados, 0),
      receitaPontos: compras.reduce((acc, t) => acc + t.valor_final, 0),
      pedidos: compras.length,
    };
  }, [transacoesPeriodoRelatorio]);

  const transacoesFiltradasDashboard = useMemo(
    () => filtrarTransacoesPorPeriodoDashboard(transacoes, periodoDashboard),
    [transacoes, periodoDashboard]
  );

  const metaPeriodoDashboard =
    PERIODO_DASHBOARD_OPTIONS.find((opt) => opt.id === periodoDashboard) ??
    PERIODO_DASHBOARD_OPTIONS[2];

  const handleExportarRelatorios = () => {
    const hojeIso = new Date().toISOString().slice(0, 10);
    exportarTransacoesCsv(
      transacoesFiltradasDashboard,
      `relatorio-vortex-${periodoDashboard}-${hojeIso}.csv`
    );
  };

  const handleExportarAuditoriaTransacoesEErros = async (listaTransacoes: Transacao[]) => {
    setExportandoAuditoriaTrx(true);
    setErroExportacaoTrx(null);
    try {
      const errosApi = webhookAdminToken
        ? await buscarTodosErrosApiParaExportacao(webhookAdminToken)
        : [];
      exportarAuditoriaFinanceiraCsv({
        transacoes: listaTransacoes,
        errosApi,
      });
    } catch (err) {
      setErroExportacaoTrx(
        err instanceof Error
          ? err.message
          : 'Não foi possível exportar transações e logs de erro em CSV.'
      );
    } finally {
      setExportandoAuditoriaTrx(false);
    }
  };

  const transacoesClienteModal = useMemo(() => {
    if (!clienteHistorico) return [];
    return transacoes.filter(
      (t) => t.codigo_usuario === clienteHistorico.codigo_usuario
    );
  }, [clienteHistorico, transacoes]);

  // TELA DE PRIMEIRO LOGIN OBRIGATÓRIO DO GESTOR
  if (!autenticado && onboardingPendente && gestorAtivo) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col">
        <header className="bg-white border-b border-slate-200">
          <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-2 text-sm font-medium text-slate-700 hover:text-slate-900 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" aria-hidden="true" />
              <span>Voltar ao login</span>
            </button>
            <div className="inline-flex items-center gap-2.5">
              <BrandLogo sizeClass="w-8 h-8" />
              <span className="font-display text-sm sm:text-base font-bold text-slate-900">
                Vortex Pagamentos · Primeiro Acesso do Gestor
              </span>
            </div>
          </div>
        </header>

        <main className="flex-1 flex items-center justify-center p-4 py-10">
          <div className="w-full max-w-lg bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-6">
            <div className="space-y-2">
              <div className="w-10 h-10 rounded-lg bg-blue-700 text-white flex items-center justify-center">
                <Shield className="w-5 h-5" aria-hidden="true" />
              </div>
              <p className="font-mono text-xs font-semibold text-blue-700">
                Gestor: {gestorAtivo.usuario} · {gestorAtivo.nome_exibicao}
              </p>
              <h1 className="font-display text-2xl font-bold text-slate-900">
                Complete seu cadastro e troque sua senha padrão
              </h1>
              <p className="text-sm text-slate-600">
                Por segurança, no primeiro login é obrigatório informar CPF, e-mail,
                telefone/WhatsApp e definir uma nova senha pessoal.
              </p>
            </div>

            {gestorAtivo.diretrizes_texto && (
              <div className="bg-blue-50 border border-blue-200 rounded-lg p-3.5 text-xs text-slate-800 space-y-1">
                <p className="font-bold text-blue-900">
                  Diretrizes definidas pelo Master Admin:
                </p>
                <p>{gestorAtivo.diretrizes_texto}</p>
              </div>
            )}

            <form
              onSubmit={handleConcluirPrimeiroLogin}
              noValidate
              className="space-y-4"
            >
              {onbErro && (
                <div
                  role="alert"
                  className="p-3 text-sm font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg"
                >
                  {onbErro}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-slate-700">CPF *</span>
                  <input
                    type="text"
                    required
                    value={onbCpf}
                    onChange={(e) => setOnbCpf(formatCpfCnpj(e.target.value))}
                    placeholder="000.000.000-00"
                    className="w-full px-3.5 py-2.5 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-slate-700">
                    Telefone / WhatsApp *
                  </span>
                  <input
                    type="tel"
                    required
                    value={onbTelefone}
                    onChange={(e) => setOnbTelefone(formatPhoneBR(e.target.value))}
                    placeholder="(31) 99999-9999"
                    className="w-full px-3.5 py-2.5 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                  />
                </label>
              </div>

              <label className="block space-y-1.5">
                <span className="text-xs font-semibold text-slate-700">E-mail *</span>
                <input
                  type="email"
                  required
                  value={onbEmail}
                  onChange={(e) => setOnbEmail(e.target.value)}
                  placeholder="gestor@empresa.com.br"
                  className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                />
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-slate-700">
                    Nova senha pessoal *
                  </span>
                  <PasswordInput
                    required
                    minLength={8}
                    value={onbNovaSenha}
                    onChange={(e) => setOnbNovaSenha(e.target.value)}
                    placeholder="Mín. 8 chars, nº e símbolo"
                    className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-slate-700">
                    Confirmar nova senha *
                  </span>
                  <PasswordInput
                    required
                    minLength={8}
                    value={onbConfirmarSenha}
                    onChange={(e) => setOnbConfirmarSenha(e.target.value)}
                    placeholder="Repita a nova senha"
                    className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                  />
                </label>
              </div>

              <PasswordStrengthIndicator
                senha={onbNovaSenha}
                labelPrefix="Requisitos da nova senha pessoal"
              />

              <button
                type="submit"
                disabled={onbSalvando}
                className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
              >
                {onbSalvando
                  ? 'Salvando cadastro e liberando acesso...'
                  : 'Concluir 1º acesso e entrar no painel'}
              </button>
            </form>
          </div>
        </main>
      </div>
    );
  }

  // TELA DE LOGIN
  if (!autenticado) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col">
        <header className="bg-white border-b border-slate-200">
          <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
            <button
              type="button"
              onClick={onBackToHome}
              className="inline-flex items-center gap-2 text-sm font-medium text-slate-700 hover:text-slate-900 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" aria-hidden="true" />
              <span>Voltar ao site</span>
            </button>
            <div className="inline-flex items-center gap-2.5">
              <BrandLogo sizeClass="w-8 h-8" />
              <span className="font-display text-sm sm:text-base font-bold text-slate-900">
                Vortex Pagamentos · Painel Administrativo
              </span>
            </div>
          </div>
        </header>

        <main className="flex-1 flex items-center justify-center p-4 py-8">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-6">
            <div className="space-y-2">
              <div className="w-10 h-10 rounded-lg bg-slate-900 text-white flex items-center justify-center">
                <ShieldCheck className="w-5 h-5" aria-hidden="true" />
              </div>
              <h1 className="font-display text-2xl font-bold text-slate-900">
                Acesso Administrativo, Gestores & CRM
              </h1>
              <p className="text-sm text-slate-600">
                Entre com sua conta Google autorizada para acesso completo e seguro a todos os módulos.
              </p>
            </div>

            {loginErro && (
              <div
                role="alert"
                className="p-3 text-sm font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg"
              >
                {loginErro}
              </div>
            )}

            {/* DESTAQUE PRINCIPAL — GOOGLE FIREBASE AUTH */}
            <div className="bg-blue-50 border border-blue-200 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-blue-800">
                  <CheckCircle2 className="w-4 h-4 text-blue-700" aria-hidden="true" />
                  Método Recomendado · Produção
                </span>
                <span className="text-[11px] font-semibold text-blue-700">
                  100% Funcional
                </span>
              </div>
              <button
                type="button"
                onClick={() => void handleLoginGoogle(false)}
                disabled={autenticandoGoogle || autenticando}
                className="w-full py-3 px-4 text-sm font-bold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg transition-colors flex items-center justify-center gap-2 cursor-pointer"
              >
                <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                <span>
                  {autenticandoGoogle
                    ? 'Validando conta Google...'
                    : 'Entrar com Google (Firebase Auth)'}
                </span>
              </button>
              <p className="text-xs text-blue-950/80 leading-relaxed">
                Autentica sua sessão diretamente no Firebase Auth com validação RBAC nativa no Firestore, liberando leitura e gravação em todas as coleções protegidas sem configuração extra.
              </p>
            </div>

            <div className="relative flex items-center py-1">
              <div className="flex-grow border-t border-slate-200" />
              <span className="shrink mx-3 text-xs font-medium text-slate-500">
                ou acesso local (apenas homologação)
              </span>
              <div className="flex-grow border-t border-slate-200" />
            </div>

            {/* AVISO DE SEGURANÇA — PRODUÇÃO VS. HOMOLOGAÇÃO */}
            <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 flex items-start gap-2.5 text-xs text-amber-950">
              <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-0.5">
                <p className="font-bold">Aviso de Segurança:</p>
                <p className="text-amber-900 leading-relaxed">
                  Em <strong>produção</strong>, utilize exclusivamente o login com{' '}
                  <strong>Google Firebase Auth</strong>. Mantenha o login local por usuário e senha apenas em ambiente de <strong>homologação</strong> (gera Custom Token Firebase Auth via <code className="font-mono">FIREBASE_ADMIN_SERVICE_ACCOUNT</code>).
                </p>
              </div>
            </div>

            <form onSubmit={handleLoginSubmit} noValidate className="space-y-4">
              <label className="block space-y-1.5">
                <span className="text-xs font-semibold text-slate-700">Usuário *</span>
                <input
                  type="text"
                  required
                  value={loginUsuario}
                  onChange={(e) => setLoginUsuario(e.target.value)}
                  placeholder="admin ou usuário do gestor"
                  className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-semibold text-slate-700">Senha *</span>
                <PasswordInput
                  required
                  value={loginSenha}
                  onChange={(e) => setLoginSenha(e.target.value)}
                  placeholder="••••••••"
                  className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                />
              </label>

              <button
                type="submit"
                disabled={autenticando || autenticandoGoogle}
                className="w-full py-2.5 px-4 text-sm font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-300 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
              >
                {autenticando
                  ? 'Validando e emitindo Custom Token...'
                  : 'Entrar com usuário e senha (Homologação)'}
              </button>
            </form>
          </div>
        </main>
      </div>
    );
  }

  const podeAcessar = (secao: AdminSection): boolean => {
    if (perfilAcesso === 'master') return true;
    if (
      secao === 'gestores' ||
      secao === 'auditoria' ||
      secao === 'configuracoes' ||
      secao === 'integracoes'
    ) {
      return false;
    }
    if (secao === 'dashboard') {
      return Boolean(gestorAtivo?.diretrizes_permissoes.includes('relatorios'));
    }
    if (secao === 'recebimentos_diarios') {
      return Boolean(
        gestorAtivo?.diretrizes_permissoes.includes('relatorios') ||
          gestorAtivo?.diretrizes_permissoes.includes('transacoes')
      );
    }
    if (secao === 'parceiros_config' || secao === 'alertas_criticos') {
      return Boolean(gestorAtivo?.diretrizes_permissoes.includes('parceiros'));
    }
    if (secao === 'webhooks' || secao === 'erros_api' || secao === 'push_fcm') {
      return Boolean(gestorAtivo?.diretrizes_permissoes.includes('transacoes'));
    }
    return Boolean(
      gestorAtivo?.diretrizes_permissoes.includes(secao as DiretrizPermissao)
    );
  };

  const qtdAlertasCriticosAtivos = alertasCriticos.filter(
    (a) => a.status === 'ativo'
  ).length;

  const allNavItems: { id: AdminSection; label: string; icon: typeof Building2 }[] = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { id: 'recebimentos_diarios', label: 'Recebimentos Diários', icon: TrendingUp },
    { id: 'crm_kanban', label: 'CRM & Kanban', icon: Kanban },
    { id: 'parceiros', label: 'A · Parceiros', icon: Building2 },
    { id: 'parceiros_config', label: 'Config. Parceiros', icon: SlidersHorizontal },
    {
      id: 'alertas_criticos',
      label:
        qtdAlertasCriticosAtivos > 0
          ? `Alertas Críticos (${qtdAlertasCriticosAtivos})`
          : 'Alertas Críticos',
      icon: ShieldAlert,
    },
    { id: 'clientes', label: 'B · Clientes Pagadores', icon: Users },
    { id: 'transacoes', label: 'C · Transações', icon: ReceiptText },
    { id: 'webhooks', label: 'Webhooks Cielo & Pix', icon: Webhook },
    {
      id: 'erros_api',
      label:
        qtdErrosApiAbertos > 0
          ? `Erros API (${qtdErrosApiAbertos})`
          : 'Erros API (Cielo/Pix)',
      icon: Bug,
    },
    { id: 'push_fcm', label: 'Alertas Push (FCM)', icon: BellRing },
    { id: 'relatorios', label: 'D · Relatórios', icon: BarChart3 },
    { id: 'mensagens', label: 'Atendimento & Parcerias', icon: Mail },
    { id: 'pacotes', label: 'Pacotes VTXMais', icon: Gift },
    { id: 'gestores', label: 'Gestores & Diretrizes', icon: UserCog },
    { id: 'auditoria', label: 'Logs de Auditoria', icon: ScrollText },
    { id: 'configuracoes', label: 'Configurações', icon: Settings },
    { id: 'integracoes', label: 'Integrações & Ajuda', icon: BookOpen },
  ];

  const navItems = allNavItems.filter((item) => podeAcessar(item.id));
  const secaoAtualValida: AdminSection = podeAcessar(secaoAtiva)
    ? secaoAtiva
    : navItems[0]?.id ?? 'crm_kanban';

  const activeLabel = navItems.find((i) => i.id === secaoAtualValida)?.label ?? '';

  const usuarioSessao =
    perfilAcesso === 'master' ? 'admin' : gestorAtivo?.usuario ?? 'gestor';

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {/* Sidebar Desktop */}
      <aside className="hidden lg:flex w-64 shrink-0 bg-slate-950 text-slate-200 flex-col justify-between border-r border-slate-800">
        <div className="p-5 space-y-6">
          <div className="flex items-center gap-3 pb-4 border-b border-slate-800">
            <BrandLogo sizeClass="w-9 h-9" />
            <div className="space-y-0.5 min-w-0">
              <p className="font-display text-base font-bold text-white tracking-tight truncate">
                Vortex · Admin & CRM
              </p>
              <p className="text-xs text-slate-400 truncate">
                {perfilAcesso === 'master'
                  ? 'Master Admin · Vórtex'
                  : `Gestor: ${gestorAtivo?.nome_exibicao ?? ''}`}
              </p>
            </div>
          </div>

          <nav aria-label="Seções administrativas" className="space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = secaoAtualValida === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSecaoAtiva(item.id)}
                  className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors cursor-pointer text-left ${
                    active
                      ? 'bg-blue-700 text-white'
                      : 'text-slate-300 hover:bg-slate-900 hover:text-white'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="p-5 border-t border-slate-800 space-y-2">
          <button
            type="button"
            onClick={onBackToHome}
            className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-300 hover:text-white hover:bg-slate-900 rounded-lg transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Ir para o site</span>
          </button>
          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-300 hover:text-white hover:bg-slate-900 rounded-lg transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Encerrar sessão</span>
          </button>
        </div>
      </aside>

      {/* Conteúdo Principal */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar Contrato */}
        <header className="bg-white border-b border-slate-200 px-4 sm:px-6 h-16 flex items-center justify-between gap-4 sticky top-0 z-20">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              aria-label="Abrir menu administrativo"
              onClick={() => setMobileMenuOpen((v) => !v)}
              className="lg:hidden p-2 rounded-lg border border-slate-200 text-slate-700 cursor-pointer"
            >
              <Menu className="w-4 h-4" />
            </button>
            <p className="text-xs sm:text-sm font-medium text-slate-500 truncate">
              {perfilAcesso === 'master' ? 'Master Admin' : 'Painel do Gestor'}{' '}
              <span className="mx-1">/</span>{' '}
              <span className="font-semibold text-slate-900">{activeLabel}</span>
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {(podeAcessar('dashboard') || podeAcessar('relatorios')) && (
              <button
                type="button"
                onClick={handleExportarRelatorios}
                title={`Exportar CSV (${metaPeriodoDashboard.tituloJanela} · ${transacoesFiltradasDashboard.length} transação(ões))`}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Exportar Relatórios</span>
              </button>
            )}
            <PushNotificationsWidget
              alvoTipo="admin"
              codigoUsuario={usuarioSessao}
              perfil={perfilAcesso}
              variant="admin"
              onOpenPushCenter={
                podeAcessar('push_fcm') ? () => setSecaoAtiva('push_fcm') : undefined
              }
            />
            <button
              type="button"
              onClick={() => void carregarDadosPainel()}
              disabled={carregando}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${carregando ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>Atualizar</span>
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="lg:hidden px-3 py-1.5 text-xs font-semibold text-slate-700 border border-slate-200 rounded-lg cursor-pointer"
            >
              Sair
            </button>
          </div>
        </header>

        {mobileMenuOpen && (
          <div className="lg:hidden bg-slate-950 text-white px-4 py-3 space-y-1 border-b border-slate-800">
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setSecaoAtiva(item.id);
                  setMobileMenuOpen(false);
                }}
                className={`w-full text-left px-3 py-2 text-sm rounded-lg ${
                  secaoAtualValida === item.id ? 'bg-blue-700 text-white' : 'text-slate-300'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        )}

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto space-y-6">
          {!firebaseAdminRole && (
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs sm:text-sm text-amber-950">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <p className="font-semibold">
                    Sessão local sem vínculo Firebase Auth (RBAC)
                  </p>
                  <p className="text-xs text-amber-900">
                    {avisoSessaoLocal ??
                      'Para consultar e editar coleções restritas no Firestore sem PERMISSION_DENIED, autentique com sua conta Google autorizada ou configure FIREBASE_ADMIN_SERVICE_ACCOUNT no servidor.'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void handleLoginGoogle(true)}
                disabled={autenticandoGoogle}
                className="px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
              >
                {autenticandoGoogle ? 'Autenticando...' : 'Entrar com Google Auth'}
              </button>
            </div>
          )}

          {firebaseAdminRole?.authMetodo === 'custom_token' && (
            <div className="bg-blue-50 border border-blue-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs sm:text-sm text-blue-950">
              <div className="flex items-start gap-2.5">
                <ShieldAlert className="w-4 h-4 text-blue-700 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <p className="font-semibold">
                    Sessão Firebase Auth ativa via Custom Token (Homologação)
                  </p>
                  <p className="text-xs text-blue-900">
                    Permissões RBAC ativas no Firestore para <span className="font-mono">{firebaseAdminRole.email}</span>. Em produção, recomendamos utilizar exclusivamente o login com Google Firebase Auth.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void handleLoginGoogle(true)}
                disabled={autenticandoGoogle}
                className="px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
              >
                {autenticandoGoogle ? 'Autenticando...' : 'Migrar para Google Auth'}
              </button>
            </div>
          )}

          {erroPainel && (
            <div
              role="alert"
              className="bg-red-50 border border-red-200 rounded-xl p-4 text-xs sm:text-sm font-medium text-red-800"
            >
              {erroPainel}
            </div>
          )}

          {perfilAcesso === 'gestor' && gestorAtivo && (
            <div className="bg-blue-50 border border-blue-200 rounded-xl p-4 space-y-1.5 text-xs sm:text-sm text-slate-800">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-bold text-blue-950 flex items-center gap-2">
                  <Shield className="w-4 h-4 text-blue-700 shrink-0" aria-hidden="true" />
                  <span>
                    Diretrizes do Master Admin para {gestorAtivo.nome_exibicao} (
                    {gestorAtivo.usuario})
                  </span>
                </p>
                <span className="font-mono text-xs text-blue-800">
                  Módulos liberados:{' '}
                  {gestorAtivo.diretrizes_permissoes
                    .map(
                      (p) =>
                        DIRETRIZES_DISPONIVEIS.find((d) => d.id === p)?.titulo ?? p
                    )
                    .join(' · ')}
                </span>
              </div>
              {gestorAtivo.diretrizes_texto && (
                <p className="text-slate-700">{gestorAtivo.diretrizes_texto}</p>
              )}
            </div>
          )}

          {perfilAcesso === 'master' && senhaPadraoAtiva && (
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs sm:text-sm text-amber-950">
              <div className="flex items-center gap-2.5">
                <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" aria-hidden="true" />
                <span>
                  <span className="font-bold">Aviso de segurança:</span> você está
                  utilizando a senha inicial padrão (<span className="font-mono">admin3256</span>).
                </span>
              </div>
              <button
                type="button"
                onClick={() => setSecaoAtiva('configuracoes')}
                className="px-3 py-1.5 text-xs font-semibold text-amber-950 bg-amber-100 hover:bg-amber-200 border border-amber-300 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Alterar senha agora
              </button>
            </div>
          )}

          {podeAcessar('alertas_criticos') &&
            qtdAlertasCriticosAtivos > 0 &&
            secaoAtualValida !== 'alertas_criticos' && (
              <div
                role="status"
                className="bg-red-50 border border-red-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs sm:text-sm text-red-950"
              >
                <div className="flex items-center gap-2.5">
                  <ShieldAlert className="w-4 h-4 text-red-700 shrink-0" aria-hidden="true" />
                  <span>
                    <span className="font-bold tabular-nums">
                      {qtdAlertasCriticosAtivos} alerta(s) crítico(s) de parceiro(s):
                    </span>{' '}
                    limite de saldo ou volume atingido. Recomenda-se ajuste preventivo na taxa
                    de conversão.
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setSecaoAtiva('alertas_criticos')}
                  className="px-3 py-1.5 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Ver alertas e ajustar taxas
                </button>
              </div>
            )}

          {/* DASHBOARD EXECUTIVO */}
          {secaoAtualValida === 'dashboard' && podeAcessar('dashboard') && (
            <Dashboard
              transacoes={transacoes}
              parceiros={parceiros}
              planosPontos={planosPontos}
              crmLeads={crmLeads}
              carregando={carregando}
              onRefresh={carregarDadosPainel}
              onNavigate={(sec) => setSecaoAtiva(sec)}
              onSelectParceiroTransacoes={(codigoParceiro) => {
                setFiltroParceiro(codigoParceiro);
                setSecaoAtiva('transacoes');
              }}
              periodo={periodoDashboard}
              onPeriodoChange={setPeriodoDashboard}
              tempoRealConectado={tempoRealConectado}
              ultimaAtualizacaoRealtime={ultimaAtualizacaoRealtime}
              dailyPaymentsSection={
                <DashboardCharts
                  periodo={periodoDashboard}
                  onPeriodoChange={setPeriodoDashboard}
                  showPeriodoSelector={false}
                  onOpenTransacoes={(forma) => {
                    setFiltroForma(forma);
                    setSecaoAtiva('transacoes');
                  }}
                />
              }
            />
          )}

          {/* RECEBIMENTOS DIÁRIOS · PIX & CARTÕES (RECHARTS) */}
          {secaoAtualValida === 'recebimentos_diarios' &&
            podeAcessar('recebimentos_diarios') && (
              <div className="space-y-6">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900">
                      Recebimentos Diários — Pix &amp; Cartões
                    </h1>
                    <p className="text-sm text-slate-600">
                      Acompanhe o volume diário de recebimentos via Pix, cartão de
                      crédito e débito para análise rápida do desempenho financeiro.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setFiltroForma('todas');
                        setSecaoAtiva('transacoes');
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <ReceiptText className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Ver extrato completo</span>
                    </button>
                    <button
                      type="button"
                      disabled={transacoes.length === 0}
                      onClick={() =>
                        exportarTransacoesCsv(
                          transacoes,
                          `recebimentos-diarios-vortex-${new Date()
                            .toISOString()
                            .slice(0, 10)}.csv`
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Exportar CSV</span>
                    </button>
                  </div>
                </div>

                <DashboardCharts
                  periodo={periodoDashboard}
                  onPeriodoChange={setPeriodoDashboard}
                  showPeriodoSelector
                  showDailyTable
                  onOpenTransacoes={(forma) => {
                    setFiltroForma(forma);
                    setSecaoAtiva('transacoes');
                  }}
                />
              </div>
            )}

          {/* CRM INTERNO & KANBAN COMERCIAL */}
          {secaoAtualValida === 'crm_kanban' && podeAcessar('crm_kanban') && (
            <AdminCrmKanbanSection
              empresas={crmEmpresas}
              leads={crmLeads}
              parceiros={parceiros}
              usuarioAtual={usuarioSessao}
              onRefresh={carregarDadosPainel}
            />
          )}

          {/* SEÇÃO A — GESTÃO DE PARCEIROS */}
          {secaoAtualValida === 'parceiros' && podeAcessar('parceiros') && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900">
                    Parceiros & Empresas Recebedoras
                  </h1>
                  <p className="text-sm text-slate-600">
                    Cadastre parceiros com código automático e defina taxas individuais.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  {comunicadosParceiros.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setMostrarHistoricoComunicados((v) => !v)}
                      className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums"
                    >
                      <History className="w-3.5 h-3.5 text-slate-600" aria-hidden="true" />
                      <span>
                        Comunicados ({comunicadosParceiros.length})
                      </span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={abrirNovoParceiro}
                    className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Plus className="w-4 h-4" aria-hidden="true" />
                    <span>Novo parceiro</span>
                  </button>
                </div>
              </div>

              {/* Formulário Novo / Editar Parceiro */}
              {parceiroFormAberto && (
                <form
                  onSubmit={handleSalvarParceiro}
                  className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
                >
                  <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                    <h2 className="font-display text-base font-bold text-slate-900">
                      {parceiroEditando
                        ? `Editar parceiro ${parceiroEditando.codigo_parceiro}`
                        : 'Cadastrar novo parceiro (código automático)'}
                    </h2>
                    <button
                      type="button"
                      onClick={() => setParceiroFormAberto(false)}
                      className="p-1.5 text-slate-500 hover:text-slate-900 cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  {pErro && (
                    <div
                      role="alert"
                      className="p-3 text-sm font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg"
                    >
                      {pErro}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                    <label className="sm:col-span-2 block space-y-1">
                      <span className="text-xs font-semibold text-slate-700">
                        Razão Social *
                      </span>
                      <input
                        type="text"
                        required
                        value={pRazao}
                        onChange={(e) => setPRazao(e.target.value)}
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                      />
                    </label>

                    <label className="block space-y-1">
                      <span className="text-xs font-semibold text-slate-700">CNPJ *</span>
                      <input
                        type="text"
                        required
                        value={pCnpj}
                        onChange={(e) => setPCnpj(formatCpfCnpj(e.target.value))}
                        placeholder="00.000.000/0001-00"
                        className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                      />
                    </label>

                    <label className="block space-y-1">
                      <span className="text-xs font-semibold text-slate-700">
                        Contato *
                      </span>
                      <input
                        type="text"
                        required
                        value={pContato}
                        onChange={(e) => setPContato(e.target.value)}
                        placeholder="(31) 99999-9999"
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                      />
                    </label>

                    <label className="sm:col-span-2 block space-y-1">
                      <span className="text-xs font-semibold text-slate-700">
                        E-mail *
                      </span>
                      <input
                        type="email"
                        required
                        value={pEmail}
                        onChange={(e) => setPEmail(e.target.value)}
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                      />
                    </label>

                    <div className="sm:col-span-2 grid grid-cols-2 sm:grid-cols-4 gap-3">
                      <label className="block space-y-1">
                        <span className="text-xs font-semibold text-slate-700">
                          % Crédito
                        </span>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          max="30"
                          value={pTaxaCred}
                          onChange={(e) => setPTaxaCred(e.target.value)}
                          className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
                        />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-xs font-semibold text-slate-700">
                          % Débito
                        </span>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          max="30"
                          value={pTaxaDeb}
                          onChange={(e) => setPTaxaDeb(e.target.value)}
                          className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
                        />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-xs font-semibold text-slate-700">
                          % Pix
                        </span>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          max="30"
                          value={pTaxaPix}
                          onChange={(e) => setPTaxaPix(e.target.value)}
                          className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
                        />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-xs font-semibold text-slate-700">
                          Pts / R$ 1
                        </span>
                        <input
                          type="number"
                          step="0.1"
                          min="0.1"
                          max="1000"
                          value={pTaxaConversao}
                          onChange={(e) => setPTaxaConversao(e.target.value)}
                          className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
                        />
                      </label>
                    </div>
                  </div>
                  <p className="text-xs text-slate-500">
                    Taxa Vortex padrão para novos parceiros: 3,50% Crédito · 3,50% Débito ·
                    2,50% Pix. Altere acima caso este parceiro tenha negociação específica para
                    seus clientes indicados.
                  </p>

                  <div className="flex justify-end gap-3 pt-2">
                    <button
                      type="button"
                      onClick={() => setParceiroFormAberto(false)}
                      className="px-4 py-2 text-xs font-semibold text-slate-700 border border-slate-300 rounded-lg cursor-pointer"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      disabled={pSalvando}
                      className="px-5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer"
                    >
                      {pSalvando ? 'Salvando...' : 'Salvar parceiro'}
                    </button>
                  </div>
                </form>
              )}

              {/* Busca & Resumo de Taxas Persistidas */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="relative flex-1 min-w-[240px] max-w-md">
                  <Search
                    className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2"
                    aria-hidden="true"
                  />
                  <input
                    type="text"
                    value={buscaParceiro}
                    onChange={(e) => setBuscaParceiro(e.target.value)}
                    placeholder="Buscar por código, razão social ou CNPJ..."
                    className="w-full pl-10 pr-4 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                  />
                </div>
                <p className="font-mono text-xs text-slate-600 tabular-nums">
                  {parceiros.length} parceiro(s) ·{' '}
                  {
                    parceiros.filter((p) => {
                      const taxaDoc = taxasPersonalizadasMap.get(p.codigo_parceiro);
                      return taxaDoc ? !taxaDoc.usa_taxa_padrao : !isUsaTaxaPadraoVortex(p);
                    }).length
                  }{' '}
                  com taxa personalizada
                </p>
              </div>

              {bulkFeedback && (
                <div
                  role={bulkFeedback.tipo === 'erro' ? 'alert' : 'status'}
                  className={`rounded-xl border px-4 py-3 flex items-center justify-between gap-3 text-xs sm:text-sm ${
                    bulkFeedback.tipo === 'erro'
                      ? 'bg-red-50 border-red-200 text-red-900'
                      : 'bg-emerald-50 border-emerald-200 text-emerald-950'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>{bulkFeedback.texto}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setBulkFeedback(null)}
                    aria-label="Dispensar aviso"
                    className="p-1 opacity-70 hover:opacity-100 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {/* Barra Contextual de Ações em Lote */}
              {parceirosSelecionados.length > 0 && (
                <div
                  role="region"
                  aria-label="Ações em lote para parceiros selecionados"
                  className="bg-slate-900 text-white rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="flex flex-wrap items-center gap-3 text-xs">
                    <span className="font-semibold tabular-nums">
                      {parceirosSelecionados.length} parceiro(s) selecionado(s)
                    </span>
                    {parceirosSelecionados.length < parceirosFiltrados.length && (
                      <button
                        type="button"
                        onClick={selecionarTodosParceirosFiltrados}
                        className="font-semibold text-blue-300 hover:text-blue-200 underline cursor-pointer tabular-nums"
                      >
                        Selecionar todos os {parceirosFiltrados.length} filtrados
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={limparSelecaoParceiros}
                      className="text-slate-300 hover:text-white underline cursor-pointer"
                    >
                      Limpar seleção
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setBulkModal('taxas')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Atualizar taxas</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setBulkModal('notificacao')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-900 bg-white hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Mail className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Notificar grupo</span>
                    </button>
                    <button
                      type="button"
                      disabled={bulkProcessandoStatus}
                      onClick={() => void handleBatchStatusParceiros(true)}
                      className="px-3 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Ativar
                    </button>
                    <button
                      type="button"
                      disabled={bulkProcessandoStatus}
                      onClick={() => void handleBatchStatusParceiros(false)}
                      className="px-3 py-1.5 text-xs font-semibold text-white bg-slate-700 hover:bg-slate-600 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Inativar
                    </button>
                  </div>
                </div>
              )}

              {/* Tabela de Parceiros */}
              <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                      <th className="py-3 pl-4 pr-2 w-10">
                        <input
                          ref={headerCheckboxRef}
                          type="checkbox"
                          checked={todosPaginaSelecionados}
                          onChange={toggleSelecionarPaginaParceiros}
                          aria-label="Selecionar todos os parceiros desta página"
                          className="w-4 h-4 accent-blue-700 rounded cursor-pointer align-middle"
                        />
                      </th>
                      <th className="py-3 px-4">Código</th>
                      <th className="py-3 px-4">Razão Social / CNPJ</th>
                      <th className="py-3 px-4">Contato / E-mail</th>
                      <th className="py-3 px-4">Taxas (Créd · Déb · Pix)</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4 text-right">Ações</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {parceirosPaginados.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-8 text-center text-slate-500">
                          Nenhum parceiro encontrado.
                        </td>
                      </tr>
                    ) : (
                      parceirosPaginados.map((p) => {
                        const taxaDoc = taxasPersonalizadasMap.get(p.codigo_parceiro);
                        const usaPadrao = taxaDoc
                          ? taxaDoc.usa_taxa_padrao
                          : isUsaTaxaPadraoVortex(p);
                        const selecionado = selectedParceiroSet.has(p.codigo_parceiro);
                        return (
                          <tr
                            key={p.codigo_parceiro}
                            className={
                              selecionado
                                ? 'bg-blue-50/50 hover:bg-blue-50/80'
                                : 'hover:bg-slate-50/70'
                            }
                          >
                            <td className="py-3 pl-4 pr-2">
                              <input
                                type="checkbox"
                                checked={selecionado}
                                onChange={() =>
                                  toggleParceiroSelecionado(p.codigo_parceiro)
                                }
                                aria-label={`Selecionar parceiro ${p.razao_social}`}
                                className="w-4 h-4 accent-blue-700 rounded cursor-pointer align-middle"
                              />
                            </td>
                            <td className="py-3 px-4 font-mono font-semibold text-blue-700 whitespace-nowrap">
                              {p.codigo_parceiro}
                            </td>
                            <td className="py-3 px-4">
                              <div className="flex items-center gap-3">
                                <PartnerLogoBadge
                                  logoUrl={p.logo_url}
                                  razaoSocial={p.razao_social}
                                  codigoParceiro={p.codigo_parceiro}
                                  sizeClass="w-8 h-8"
                                />
                                <div>
                                  <p className="font-semibold text-slate-900">{p.razao_social}</p>
                                  <p className="font-mono text-xs text-slate-500 tabular-nums">
                                    {p.cnpj} · {p.taxa_conversao_pontos} pts/R$ 1
                                  </p>
                                </div>
                              </div>
                            </td>
                            <td className="py-3 px-4 text-xs text-slate-600">
                              <p>{p.contato}</p>
                              <p>{p.email}</p>
                            </td>
                            <td className="py-3 px-4 whitespace-nowrap">
                              <p className="font-mono text-xs text-slate-700 tabular-nums">
                                {p.taxa_credito.toFixed(2)}% · {p.taxa_debito.toFixed(2)}% ·{' '}
                                {p.taxa_pix.toFixed(2)}%
                              </p>
                              <p
                                className={`text-[11px] font-semibold ${
                                  usaPadrao ? 'text-slate-500' : 'text-blue-700'
                                }`}
                              >
                                {usaPadrao ? 'Padrão Vórtex' : 'Taxa Personalizada'}
                              </p>
                            </td>
                            <td className="py-3 px-4 whitespace-nowrap">
                              <span
                                className={`text-xs font-semibold ${
                                  p.ativo ? 'text-emerald-700' : 'text-slate-500'
                                }`}
                              >
                                {p.ativo ? 'Ativo' : 'Inativo'}
                              </span>
                            </td>
                            <td className="py-3 px-4 text-right whitespace-nowrap space-x-2">
                              <button
                                type="button"
                                onClick={() => {
                                  setParceiroConfigSelecionado(p.codigo_parceiro);
                                  setSecaoAtiva('parceiros_config');
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-blue-700 hover:bg-blue-50 border border-blue-200 rounded-md cursor-pointer"
                              >
                                <SlidersHorizontal className="w-3 h-3" aria-hidden="true" />
                                <span>Config.</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => abrirEditarParceiro(p)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100 border border-slate-200 rounded-md cursor-pointer"
                              >
                                <Edit3 className="w-3 h-3" aria-hidden="true" />
                                <span>Editar</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleToggleParceiro(p)}
                                className="px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100 border border-slate-200 rounded-md cursor-pointer"
                              >
                                {p.ativo ? 'Inativar' : 'Reativar'}
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {/* Paginação Parceiros */}
              <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600 tabular-nums">
                <p>
                  Exibindo {parceirosPaginados.length} de {parceirosFiltrados.length}{' '}
                  parceiro(s) filtrado(s) · Página {paginaParceirosSegura} de{' '}
                  {totalPaginasParceiros}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={paginaParceirosSegura <= 1}
                    onClick={() => setPaginaParceiros((p) => Math.max(1, p - 1))}
                    className="px-3 py-1.5 font-semibold bg-white border border-slate-200 rounded-lg hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                  >
                    Anterior
                  </button>
                  <button
                    type="button"
                    disabled={paginaParceirosSegura >= totalPaginasParceiros}
                    onClick={() =>
                      setPaginaParceiros((p) => Math.min(totalPaginasParceiros, p + 1))
                    }
                    className="px-3 py-1.5 font-semibold bg-white border border-slate-200 rounded-lg hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                  >
                    Próxima
                  </button>
                  {parceirosHasMore && (
                    <button
                      type="button"
                      disabled={carregandoMaisParceiros}
                      onClick={() => void handleCarregarMaisParceiros()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg disabled:opacity-60 cursor-pointer"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${carregandoMaisParceiros ? 'animate-spin' : ''}`}
                        aria-hidden="true"
                      />
                      <span>
                        {carregandoMaisParceiros
                          ? 'Carregando...'
                          : 'Carregar mais do Firestore'}
                      </span>
                    </button>
                  )}
                </div>
              </div>

              {/* Histórico de Comunicados em Grupo */}
              {mostrarHistoricoComunicados && comunicadosParceiros.length > 0 && (
                <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                  <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
                    <div>
                      <h2 className="font-display text-sm font-bold text-slate-900">
                        Histórico de comunicados em grupo
                      </h2>
                      <p className="text-xs text-slate-500">
                        Últimas notificações enviadas em lote aos parceiros.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setMostrarHistoricoComunicados(false)}
                      aria-label="Fechar histórico de comunicados"
                      className="p-1 text-slate-500 hover:text-slate-900 cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="divide-y divide-slate-100">
                    {comunicadosParceiros.slice(0, 10).map((com) => (
                      <div key={com.id} className="py-3 space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="text-xs font-bold text-slate-900">{com.titulo}</p>
                          <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                            {formatFirestoreDate(com.criado_em)} · {com.qtd_parceiros}{' '}
                            parceiro(s) · {com.canal.toUpperCase()}
                          </span>
                        </div>
                        <p className="text-xs text-slate-600 line-clamp-2">{com.mensagem}</p>
                        <p className="font-mono text-[11px] text-slate-500">
                          Por {com.enviado_por} · E-mail: {com.status_email} · Push:{' '}
                          {com.status_push}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {bulkModal === 'taxas' && parceirosSelecionados.length > 0 && (
                <BulkTaxasModal
                  parceirosSelecionados={parceirosSelecionados}
                  onClose={() => setBulkModal(null)}
                  onSuccess={(msg) => {
                    setBulkModal(null);
                    setSelectedParceiroCodes([]);
                    setBulkFeedback({ tipo: 'ok', texto: msg });
                    void carregarDadosPainel();
                  }}
                />
              )}

              {bulkModal === 'notificacao' && parceirosSelecionados.length > 0 && (
                <BulkNotificacaoGrupoModal
                  parceirosSelecionados={parceirosSelecionados}
                  adminApiToken={webhookAdminToken}
                  onClose={() => setBulkModal(null)}
                  onSuccess={(msg) => {
                    setBulkModal(null);
                    setSelectedParceiroCodes([]);
                    setBulkFeedback({ tipo: 'ok', texto: msg });
                    setMostrarHistoricoComunicados(true);
                    void carregarDadosPainel();
                  }}
                />
              )}
            </div>
          )}

          {/* CONFIGURAÇÕES ESPECÍFICAS POR PARCEIRO (LOGO, CONVERSÃO DE PONTOS & TAXA VORTEX) */}
          {secaoAtualValida === 'parceiros_config' && podeAcessar('parceiros_config') && (
            <AdminPartnerSettingsSection
              parceiros={parceiros}
              clientes={clientes}
              parceiroInicialCodigo={parceiroConfigSelecionado}
              onRefresh={carregarDadosPainel}
            />
          )}

          {/* ALERTAS CRÍTICOS AUTOMÁTICOS & AJUSTE PREVENTIVO DE TAXAS */}
          {secaoAtualValida === 'alertas_criticos' && podeAcessar('alertas_criticos') && (
            <AdminCriticalAlertsSection
              parceiros={parceiros}
              transacoes={transacoes}
              regras={regrasAlertas}
              alertas={alertasCriticos}
              emailPadraoAdmin={configSistema?.email_contato || EMAIL_ATENDIMENTO_VORTEX}
              usuarioSessao={usuarioSessao}
              adminApiToken={webhookAdminToken}
              onRefresh={carregarDadosPainel}
            />
          )}

          {/* SEÇÃO B — GESTÃO DE CLIENTES PAGADORES */}
          {secaoAtualValida === 'clientes' && podeAcessar('clientes') && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900">
                    Gestão de Clientes Pagadores (CRM)
                  </h1>
                  <p className="text-sm text-slate-600">
                    Lista completa de clientes cadastrados com código VTX e histórico.
                  </p>
                </div>
                <p className="font-mono text-xs text-slate-600 tabular-nums">
                  Total cadastrados: {clientes.length}
                </p>
              </div>

              <div className="relative max-w-md">
                <Search
                  className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  value={buscaCliente}
                  onChange={(e) => setBuscaCliente(e.target.value)}
                  placeholder="Buscar por nome, código VTX ou CPF/CNPJ..."
                  className="w-full pl-10 pr-4 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                />
              </div>

              <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                      <th className="py-3 px-4">Código VTX</th>
                      <th className="py-3 px-4">Nome</th>
                      <th className="py-3 px-4">CPF / CNPJ</th>
                      <th className="py-3 px-4">Parceiro Indicador</th>
                      <th className="py-3 px-4">Telefone</th>
                      <th className="py-3 px-4">Último acesso</th>
                      <th className="py-3 px-4 text-right">Ações</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {clientesPaginados.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-8 text-center text-slate-500">
                          Nenhum cliente pagador cadastrado para o filtro informado.
                        </td>
                      </tr>
                    ) : (
                      clientesPaginados.map((c) => {
                        const phoneDigits = onlyDigits(c.telefone);
                        const waNumber = phoneDigits.startsWith('55')
                          ? phoneDigits
                          : `55${phoneDigits}`;
                        const waLink = `https://wa.me/${waNumber}?text=${encodeURIComponent(
                          `Olá ${c.nome}, aqui é da equipe Vortex Pagamentos & VTXMais (Código ${c.codigo_usuario}).`
                        )}`;
                        const parceiroInd = parceiros.find(
                          (p) => p.codigo_parceiro === c.codigo_parceiro_indicador
                        );
                        return (
                          <tr key={c.codigo_usuario} className="hover:bg-slate-50/70">
                            <td className="py-3 px-4 font-mono font-semibold text-blue-700 whitespace-nowrap">
                              {c.codigo_usuario}
                            </td>
                            <td className="py-3 px-4">
                              <p className="font-semibold text-slate-900">{c.nome}</p>
                              <p className="text-xs text-slate-500">{c.email}</p>
                            </td>
                            <td className="py-3 px-4 font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                              {c.cpf_cnpj}
                            </td>
                            <td className="py-3 px-4 text-xs whitespace-nowrap">
                              {c.codigo_parceiro_indicador ? (
                                <span className="font-mono font-semibold text-slate-900">
                                  {c.codigo_parceiro_indicador}
                                  {parceiroInd ? ` · ${parceiroInd.razao_social}` : ''}
                                </span>
                              ) : (
                                <span className="text-slate-400">Padrão Vortex</span>
                              )}
                            </td>
                            <td className="py-3 px-4 font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                              {c.telefone}
                            </td>
                            <td className="py-3 px-4 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                              {formatFirestoreDate(c.ultimo_acesso)}
                            </td>
                            <td className="py-3 px-4 text-right whitespace-nowrap space-x-2">
                              <button
                                type="button"
                                onClick={() => {
                                  setClienteHistorico(c);
                                  setClienteIndicadorEdit(c.codigo_parceiro_indicador);
                                  setClienteIndicadorFeedback(null);
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100 border border-slate-200 rounded-md cursor-pointer"
                              >
                                <History className="w-3 h-3" aria-hidden="true" />
                                <span>Histórico</span>
                              </button>
                              <a
                                href={waLink}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-md"
                              >
                                <MessageCircle className="w-3 h-3" aria-hidden="true" />
                                <span>WhatsApp</span>
                              </a>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {/* Paginação Clientes */}
              <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600 tabular-nums">
                <p>
                  Exibindo {clientesPaginados.length} de {clientesFiltrados.length} cliente(s) ·
                  Página {paginaClientesSegura} de {totalPaginasClientes}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={paginaClientesSegura <= 1}
                    onClick={() => setPaginaClientes((p) => Math.max(1, p - 1))}
                    className="px-3 py-1.5 font-semibold bg-white border border-slate-200 rounded-lg hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                  >
                    Anterior
                  </button>
                  <button
                    type="button"
                    disabled={paginaClientesSegura >= totalPaginasClientes}
                    onClick={() =>
                      setPaginaClientes((p) => Math.min(totalPaginasClientes, p + 1))
                    }
                    className="px-3 py-1.5 font-semibold bg-white border border-slate-200 rounded-lg hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                  >
                    Próxima
                  </button>
                  {clientesHasMore && (
                    <button
                      type="button"
                      disabled={carregandoMaisClientes}
                      onClick={() => void handleCarregarMaisClientes()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg disabled:opacity-60 cursor-pointer"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${carregandoMaisClientes ? 'animate-spin' : ''}`}
                        aria-hidden="true"
                      />
                      <span>
                        {carregandoMaisClientes
                          ? 'Carregando...'
                          : 'Carregar mais do Firestore'}
                      </span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* SEÇÃO C — TRANSAÇÕES E ACOMPANHAMENTO */}
          {secaoAtualValida === 'transacoes' && podeAcessar('transacoes') && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900">
                    Transações e Acompanhamento
                  </h1>
                  <p className="text-sm text-slate-600">
                    Filtre por período, parceiro, cliente, forma de pagamento ou status e
                    atualize autorizações Cielo manualmente.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={transacoesFiltradas.length === 0}
                    onClick={() =>
                      exportarTransacoesCsv(
                        transacoesFiltradas,
                        `historico-transacoes-vortex-${new Date()
                          .toISOString()
                          .slice(0, 10)}.csv`
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-800 bg-white hover:bg-slate-100 border border-slate-200 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>
                      Exportar Transações CSV ({transacoesFiltradas.length})
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={
                      exportandoAuditoriaTrx ||
                      (transacoesFiltradas.length === 0 && !webhookAdminToken)
                    }
                    onClick={() =>
                      void handleExportarAuditoriaTransacoesEErros(transacoesFiltradas)
                    }
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>
                      {exportandoAuditoriaTrx
                        ? 'Gerando CSV...'
                        : 'Auditoria: Transações + Erros CSV'}
                    </span>
                  </button>
                </div>
              </div>

              {erroExportacaoTrx && (
                <div
                  role="alert"
                  className="p-3 text-xs font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg"
                >
                  {erroExportacaoTrx}
                </div>
              )}

              {/* Filtros */}
              <div className="bg-white border border-slate-200 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-slate-600">De</span>
                  <input
                    type="date"
                    value={filtroPeriodoInicio}
                    onChange={(e) => setFiltroPeriodoInicio(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-slate-600">Até</span>
                  <input
                    type="date"
                    value={filtroPeriodoFim}
                    onChange={(e) => setFiltroPeriodoFim(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-slate-600">Parceiro</span>
                  <select
                    value={filtroParceiro}
                    onChange={(e) => setFiltroParceiro(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="todos">Todos</option>
                    <option value="VTXMAIS">VTXMais (Pontos)</option>
                    {parceiros.map((p) => (
                      <option key={p.codigo_parceiro} value={p.codigo_parceiro}>
                        {p.codigo_parceiro} · {p.razao_social}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-slate-600">Cliente</span>
                  <input
                    type="text"
                    value={filtroCliente}
                    onChange={(e) => setFiltroCliente(e.target.value)}
                    placeholder="VTX ou nome..."
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-slate-600">Forma</span>
                  <select
                    value={filtroForma}
                    onChange={(e) =>
                      setFiltroForma(e.target.value as 'todas' | FormaPagamento)
                    }
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="todas">Todas</option>
                    <option value="pix">Pix</option>
                    <option value="debito">Débito</option>
                    <option value="credito">Crédito</option>
                  </select>
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-slate-600">Status</span>
                  <select
                    value={filtroStatus}
                    onChange={(e) =>
                      setFiltroStatus(e.target.value as 'todos' | StatusTransacao)
                    }
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="todos">Todos</option>
                    <option value="pendente">Pendente</option>
                    <option value="aprovada">Aprovada</option>
                    <option value="cancelada">Cancelada</option>
                  </select>
                </label>
              </div>

              {/* Tabela de Transações */}
              <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                      <th className="py-3 px-4">Código</th>
                      <th className="py-3 px-4">Cliente</th>
                      <th className="py-3 px-4">Parceiro</th>
                      <th className="py-3 px-4 text-right">Valor</th>
                      <th className="py-3 px-4">Forma</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4">Data</th>
                      <th className="py-3 px-4 text-right">Ação</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {transacoesPaginadas.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="py-8 text-center text-slate-500">
                          Nenhuma transação encontrada com os filtros aplicados.
                        </td>
                      </tr>
                    ) : (
                      transacoesPaginadas.map((t) => {
                        const cli = clientesMap.get(t.codigo_usuario);
                        return (
                          <tr key={t.id} className="hover:bg-slate-50/70">
                            <td className="py-3 px-4 font-mono font-semibold text-slate-900 whitespace-nowrap">
                              <p>{t.id}</p>
                              {t.codigo_autorizacao && (
                                <p className="text-[11px] text-slate-500 font-normal">
                                  {t.codigo_autorizacao}
                                </p>
                              )}
                            </td>
                            <td className="py-3 px-4">
                              <p className="font-mono text-xs font-semibold text-blue-700">
                                {t.codigo_usuario}
                              </p>
                              {cli && <p className="text-xs text-slate-600">{cli.nome}</p>}
                            </td>
                            <td className="py-3 px-4">
                              <p className="text-xs font-semibold text-slate-900">
                                {t.nome_parceiro}
                              </p>
                              <p className="font-mono text-[11px] text-slate-500">
                                {t.codigo_parceiro}
                              </p>
                            </td>
                            <td className="py-3 px-4 text-right font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                              {formatBRL(t.valor_final)}
                            </td>
                            <td className="py-3 px-4 text-xs text-slate-700 whitespace-nowrap">
                              {t.forma_pagamento === 'pix'
                                ? 'Pix'
                                : t.forma_pagamento === 'debito'
                                  ? 'Débito'
                                  : `Crédito (${t.parcelas}x)`}
                            </td>
                            <td className="py-3 px-4 text-xs font-semibold whitespace-nowrap">
                              <span
                                className={
                                  t.status === 'aprovada'
                                    ? 'text-emerald-700'
                                    : t.status === 'pendente'
                                      ? 'text-amber-700'
                                      : 'text-red-700'
                                }
                              >
                                {t.status === 'aprovada'
                                  ? 'Aprovada'
                                  : t.status === 'pendente'
                                    ? 'Pendente'
                                    : 'Cancelada'}
                              </span>
                            </td>
                            <td className="py-3 px-4 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                              {formatFirestoreDate(t.data)}
                            </td>
                            <td className="py-3 px-4 text-right whitespace-nowrap">
                              {t.status !== 'cancelada' ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setTrxEditando(t);
                                    setTrxNovoStatus(t.status);
                                    setTrxAuthCode(t.codigo_autorizacao);
                                  }}
                                  className="px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100 border border-slate-200 rounded-md cursor-pointer"
                                >
                                  Atualizar
                                </button>
                              ) : (
                                <span className="text-xs text-slate-400">Encerrada</span>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {/* Paginação Transações */}
              <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600 tabular-nums">
                <p>
                  Exibindo {transacoesPaginadas.length} de {transacoesFiltradas.length}{' '}
                  transação(ões) · Página {paginaTransacoesSegura} de {totalPaginasTransacoes}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={paginaTransacoesSegura <= 1}
                    onClick={() => setPaginaTransacoes((p) => Math.max(1, p - 1))}
                    className="px-3 py-1.5 font-semibold bg-white border border-slate-200 rounded-lg hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                  >
                    Anterior
                  </button>
                  <button
                    type="button"
                    disabled={paginaTransacoesSegura >= totalPaginasTransacoes}
                    onClick={() =>
                      setPaginaTransacoes((p) => Math.min(totalPaginasTransacoes, p + 1))
                    }
                    className="px-3 py-1.5 font-semibold bg-white border border-slate-200 rounded-lg hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                  >
                    Próxima
                  </button>
                  {trxHasMore && (
                    <button
                      type="button"
                      disabled={carregandoMaisTrx}
                      onClick={() => void handleCarregarMaisTransacoes()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg disabled:opacity-60 cursor-pointer"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${carregandoMaisTrx ? 'animate-spin' : ''}`}
                        aria-hidden="true"
                      />
                      <span>
                        {carregandoMaisTrx
                          ? 'Carregando...'
                          : 'Carregar mais do Firestore'}
                      </span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* SEÇÃO D — RELATÓRIOS */}
          {secaoAtualValida === 'relatorios' && podeAcessar('relatorios') && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900">
                    Relatórios & Indicadores
                  </h1>
                  <p className="text-sm text-slate-600">
                    Resumo diário, distribuição por forma de pagamento e vendas VTXMais.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
                    {(
                      [
                        { id: 'hoje', label: 'Hoje' },
                        { id: '7d', label: '7 dias' },
                        { id: '30d', label: '30 dias' },
                        { id: 'tudo', label: 'Tudo' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setPeriodoRelatorio(opt.id)}
                        className={`px-3 py-1 text-xs font-semibold rounded-md cursor-pointer ${
                          periodoRelatorio === opt.id
                            ? 'bg-white text-slate-900 shadow-sm'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={() => exportarTransacoesCsv(transacoesPeriodoRelatorio)}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Download className="w-4 h-4" aria-hidden="true" />
                    <span>Exportar planilha (CSV)</span>
                  </button>
                </div>
              </div>

              {/* Resumo do Dia */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
                  <p className="text-xs font-medium text-slate-500">
                    Total de transações hoje
                  </p>
                  <p className="font-display text-3xl font-bold text-slate-900 tabular-nums">
                    {resumoHoje.totalTrx}
                  </p>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
                  <p className="text-xs font-medium text-slate-500">
                    Valor total aprovado hoje
                  </p>
                  <p className="font-display text-3xl font-bold text-blue-700 tabular-nums">
                    {formatBRL(resumoHoje.valorTotal)}
                  </p>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
                  <p className="text-xs font-medium text-slate-500">
                    Clientes novos hoje
                  </p>
                  <p className="font-display text-3xl font-bold text-slate-900 tabular-nums">
                    {resumoHoje.clientesNovos}
                  </p>
                </div>
              </div>

              {/* Gráfico Simples + Pontos VTXMais */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
                  <h2 className="font-display text-base font-bold text-slate-900">
                    Vendas aprovadas por forma de pagamento
                  </h2>
                  <div className="space-y-4">
                    {vendasPorForma.map((item) => (
                      <div key={item.forma} className="space-y-1.5">
                        <div className="flex items-center justify-between text-xs sm:text-sm">
                          <span className="font-medium text-slate-700">
                            {item.label} ({item.quantidade})
                          </span>
                          <span className="font-mono font-semibold text-slate-900 tabular-nums">
                            {formatBRL(item.valor)} · {item.pct}%
                          </span>
                        </div>
                        <div className="w-full h-3 bg-slate-100 rounded-md overflow-hidden">
                          <div
                            className="h-full bg-blue-700 transition-all duration-300"
                            style={{ width: `${item.pct}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="lg:col-span-5 bg-slate-950 text-white rounded-xl p-6 flex flex-col justify-between space-y-6">
                  <div className="space-y-2">
                    <p className="text-xs font-medium text-blue-400">
                      Programa VTXMais no período
                    </p>
                    <h2 className="font-display text-lg font-bold">
                      Pontos VTXMais vendidos
                    </h2>
                  </div>

                  <div className="space-y-4">
                    <div>
                      <p className="text-xs text-slate-400">Volume de pontos emitidos</p>
                      <p className="font-mono text-3xl font-bold tabular-nums">
                        {pontosNoPeriodo.totalPontos.toLocaleString('pt-BR')} pts
                      </p>
                    </div>
                    <div className="pt-4 border-t border-slate-800 grid grid-cols-2 gap-4 text-sm">
                      <div>
                        <p className="text-xs text-slate-400">Valor total</p>
                        <p className="font-mono font-bold text-blue-300 tabular-nums">
                          {formatBRL(pontosNoPeriodo.receitaPontos)}
                        </p>
                      </div>
                      <div>
                        <p className="text-xs text-slate-400">Pedidos confirmados</p>
                        <p className="font-mono font-bold tabular-nums">
                          {pontosNoPeriodo.pedidos}
                        </p>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <DashboardCharts
                periodo={periodoRelatorio}
                onPeriodoChange={(next) =>
                  setPeriodoRelatorio(next === '90d' ? '30d' : next)
                }
                showPeriodoSelector={false}
                onOpenTransacoes={(forma) => {
                  setFiltroForma(forma);
                  setSecaoAtiva('transacoes');
                }}
              />
            </div>
          )}

          {/* ETAPA 5 — PACOTES VTXMAIS */}
          {secaoAtualValida === 'pacotes' && podeAcessar('pacotes') && (
            <AdminPackagesSection
              planos={planosPontos}
              onRefresh={carregarDadosPainel}
            />
          )}

          {/* COMANDO DE GESTORES & DIRETRIZES (SOMENTE MASTER ADMIN) */}
          {secaoAtualValida === 'gestores' && perfilAcesso === 'master' && (
            <AdminGestoresSection
              gestores={gestores}
              isFirebaseMaster={
                firebaseAdminRole?.role === 'master' &&
                firebaseAdminRole?.authMetodo !== 'custom_token'
              }
              onRefresh={carregarDadosPainel}
            />
          )}

          {/* TRILHA DE AUDITORIA & SEGURANÇA (SOMENTE MASTER ADMIN) */}
          {secaoAtualValida === 'auditoria' && perfilAcesso === 'master' && (
            <AdminAuditLogsSection
              logs={auditLogs}
              transacoes={transacoes}
              adminApiToken={webhookAdminToken}
              onRefresh={carregarDadosPainel}
            />
          )}

          {/* ETAPA 5 — CONFIGURAÇÕES DO SISTEMA (SOMENTE MASTER ADMIN) */}
          {secaoAtualValida === 'configuracoes' &&
            perfilAcesso === 'master' &&
            configSistema && (
              <AdminSystemSettingsSection
                config={configSistema}
                onConfigUpdated={(next) => {
                  setConfigSistema(next);
                  setSenhaPadraoAtiva(next.senha_padrao_ativa);
                }}
              />
            )}

          {/* ATENDIMENTO & PARCERIAS (vtxpag@gmail.com) */}
          {secaoAtualValida === 'mensagens' && podeAcessar('mensagens') && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900">
                    Mensagens de Atendimento & Parcerias
                  </h1>
                  <p className="text-sm text-slate-600">
                    Solicitações recebidas pelo site e encaminhadas para{' '}
                    <span className="font-mono font-semibold text-slate-900">
                      {EMAIL_ATENDIMENTO_VORTEX}
                    </span>
                    .
                  </p>
                </div>
                <p className="font-mono text-xs text-slate-600 tabular-nums">
                  Total: {mensagensContato.length}
                </p>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
                {mensagensContato.length === 0 ? (
                  <p className="py-10 text-center text-sm text-slate-500">
                    Nenhuma mensagem de atendimento ou parceria recebida até o momento.
                  </p>
                ) : (
                  mensagensContato.map((msg) => (
                    <div key={msg.id} className="p-5 space-y-2">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <p className="font-display text-sm font-bold text-slate-900">
                          {msg.nome}{' '}
                          <span className="font-mono text-xs font-normal text-slate-500">
                            · {msg.email} · {msg.telefone}
                          </span>
                        </p>
                        <span className="font-mono text-xs text-slate-500 tabular-nums">
                          {formatFirestoreDate(msg.data_envio)}
                        </span>
                      </div>
                      <p className="text-sm text-slate-700 leading-relaxed">
                        {msg.mensagem}
                      </p>
                      <div className="pt-1 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="text-slate-500">
                          Encaminhado para:{' '}
                          <span className="font-mono text-slate-800">{msg.destinatario}</span>
                        </span>
                        <a
                          href={`mailto:${msg.email}?subject=${encodeURIComponent(
                            'Retorno Vortex Pagamentos & VTXMais'
                          )}`}
                          className="text-blue-700 font-semibold hover:underline"
                        >
                          Responder por e-mail
                        </a>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* WEBHOOKS CIELO & PSP PIX */}
          {secaoAtualValida === 'webhooks' && podeAcessar('webhooks') && (
            <AdminWebhooksMonitor
              adminApiToken={webhookAdminToken}
              transacoes={transacoes}
              onAtualizouTransacao={carregarDadosPainel}
            />
          )}

          {/* MONITOR CENTRALIZADO DE ERROS DE API (CIELO / PIX) */}
          {secaoAtualValida === 'erros_api' && podeAcessar('erros_api') && (
            <AdminApiErrorsMonitor
              adminApiToken={webhookAdminToken}
              transacoes={transacoes}
              onCountAbertosChange={setQtdErrosApiAbertos}
            />
          )}

          {/* CENTRAL DE NOTIFICAÇÕES PUSH (FCM) */}
          {secaoAtualValida === 'push_fcm' && podeAcessar('push_fcm') && (
            <AdminPushNotificationsSection
              codigoUsuario={usuarioSessao}
              perfil={perfilAcesso}
              adminApiToken={webhookAdminToken}
              onNavigate={(sec) => setSecaoAtiva(sec)}
            />
          )}

          {/* ETAPA 5 — INTEGRAÇÕES, AJUDA & DOCUMENTAÇÃO (SOMENTE MASTER ADMIN) */}
          {secaoAtualValida === 'integracoes' && perfilAcesso === 'master' && (
            <AdminIntegrationsAndHelpSection
              onAbrirWebhooks={() => setSecaoAtiva('webhooks')}
            />
          )}
        </main>
      </div>

      {/* MODAL: HISTÓRICO DE TRANSAÇÕES DO CLIENTE */}
      {clienteHistorico && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
          onClick={() => setClienteHistorico(null)}
        >
          <div
            className="w-full max-w-2xl bg-white border border-slate-200 rounded-xl p-6 space-y-4 max-h-[85vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4 pb-3 border-b border-slate-200">
              <div>
                <p className="font-mono text-xs font-semibold text-blue-700">
                  {clienteHistorico.codigo_usuario}
                </p>
                <h2 className="font-display text-lg font-bold text-slate-900">
                  Histórico de {clienteHistorico.nome}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setClienteHistorico(null)}
                className="p-1.5 text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={handleSalvarIndicadorCliente}
              className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-2.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-semibold text-slate-800">
                  Parceiro indicador vinculado (aplica taxa Vortex e programa do parceiro)
                </label>
                <span className="font-mono text-[11px] text-slate-500">
                  {clienteHistorico.codigo_parceiro_indicador || 'Nenhum (Padrão Vortex)'}
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                <select
                  value={clienteIndicadorEdit}
                  onChange={(e) => setClienteIndicadorEdit(e.target.value)}
                  className="flex-1 min-w-[200px] px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                >
                  <option value="">Sem vínculo (Taxa padrão 3,5% / 3,5% / 2,5%)</option>
                  {parceiros
                    .filter((p) => p.ativo)
                    .map((p) => (
                      <option key={p.codigo_parceiro} value={p.codigo_parceiro}>
                        {p.codigo_parceiro} · {p.razao_social} ({p.taxa_credito.toFixed(1)}% /{' '}
                        {p.taxa_debito.toFixed(1)}% / {p.taxa_pix.toFixed(1)}%)
                      </option>
                    ))}
                </select>
                <button
                  type="submit"
                  disabled={clienteIndicadorSalvando}
                  className="px-3.5 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-lg cursor-pointer"
                >
                  {clienteIndicadorSalvando ? 'Salvando...' : 'Atualizar vínculo'}
                </button>
              </div>
              {clienteIndicadorFeedback && (
                <p className="text-xs font-medium text-blue-800">
                  {clienteIndicadorFeedback}
                </p>
              )}
            </form>

            {transacoesClienteModal.length === 0 ? (
              <p className="text-sm text-slate-500 py-6 text-center">
                Nenhuma transação encontrada para este cliente.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 text-sm">
                {transacoesClienteModal.map((t) => (
                  <div key={t.id} className="py-3 flex items-center justify-between gap-4">
                    <div>
                      <p className="font-semibold text-slate-900">
                        {t.id} · {t.nome_parceiro}
                      </p>
                      <p className="text-xs text-slate-500">
                        {t.forma_pagamento.toUpperCase()} · {formatFirestoreDate(t.data)}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="font-mono font-bold text-slate-900 tabular-nums">
                        {formatBRL(t.valor_final)}
                      </p>
                      <p className="text-xs text-slate-600">{t.status}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* MODAL: ATUALIZAR STATUS + AUTORIZAÇÃO CIELO */}
      {trxEditando && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
          onClick={() => setTrxEditando(null)}
        >
          <form
            onSubmit={handleSalvarStatusTrx}
            className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between pb-3 border-b border-slate-200">
              <div>
                <p className="font-mono text-xs text-blue-700">{trxEditando.id}</p>
                <h2 className="font-display text-lg font-bold text-slate-900">
                  Atualizar transação
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setTrxEditando(null)}
                className="p-1.5 text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-slate-700">Status</span>
              <select
                value={trxNovoStatus}
                onChange={(e) => setTrxNovoStatus(e.target.value as StatusTransacao)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="pendente">Pendente</option>
                <option value="aprovada">Aprovada</option>
                <option value="cancelada">Cancelada</option>
              </select>
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-slate-700">
                Código de autorização Cielo / Pix
              </span>
              <input
                type="text"
                maxLength={80}
                value={trxAuthCode}
                onChange={(e) => setTrxAuthCode(e.target.value)}
                placeholder="Ex.: CIELO-AUTH-839201"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </label>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setTrxEditando(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 border border-slate-300 rounded-lg cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={trxSalvando}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer"
              >
                <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{trxSalvando ? 'Salvando...' : 'Salvar alteração'}</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
