import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BadgeDollarSign,
  Bell,
  BellOff,
  BellRing,
  Check,
  CheckCheck,
  Gift,
  Megaphone,
  ReceiptText,
  ShieldAlert,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import {
  assinarMensagensForegroundFcm,
  desativarDispositivoFcm,
  marcarNotificacaoComoLida,
  marcarTodasNotificacoesComoLidas,
  observarNotificacoesPush,
  obterPermissaoNotificacoes,
  registrarDispositivoFcm,
  verificarDispositivoFcmAtivo,
  type NotificacaoPush,
  type PushAlvoTipo,
  type PushCanal,
  type PushPerfil,
  type PushTipoEvento,
} from '../services/fcmService';
import { formatFirestoreDate } from '../utils/formatters';

interface PushNotificationsWidgetProps {
  alvoTipo: PushAlvoTipo;
  codigoUsuario: string;
  perfil: PushPerfil;
  variant?: 'client' | 'admin';
  onOpenPushCenter?: () => void;
}

interface ToastAlert {
  id: string;
  titulo: string;
  mensagem: string;
  tipo: PushTipoEvento;
}

function formatBRL(value: number): string {
  return value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

export function PushNotificationsWidget({
  alvoTipo,
  codigoUsuario,
  perfil,
  variant = 'client',
  onOpenPushCenter,
}: PushNotificationsWidgetProps) {
  const [notificacoes, setNotificacoes] = useState<NotificacaoPush[]>([]);
  const [painelAberto, setPainelAberto] = useState(false);
  const [pushAtivo, setPushAtivo] = useState(false);
  const [canalAtivo, setCanalAtivo] = useState<PushCanal | null>(null);
  const [salvandoToken, setSalvandoToken] = useState(false);
  const [feedbackPush, setFeedbackPush] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastAlert | null>(null);

  useEffect(() => {
    let mounted = true;
    void verificarDispositivoFcmAtivo({ alvoTipo, codigoUsuario }).then((res) => {
      if (!mounted) return;
      const perm = obterPermissaoNotificacoes();
      setPushAtivo(res.ativo && perm !== 'denied');
      setCanalAtivo(res.canal);
    });
    return () => {
      mounted = false;
    };
  }, [alvoTipo, codigoUsuario]);

  useEffect(() => {
    const unsubSnapshot = observarNotificacoesPush({
      alvoTipo,
      codigoUsuario,
      onLista: (lista) => {
        setNotificacoes(lista);
      },
      onNovaNotificacao: (nova) => {
        setToast({
          id: nova.id,
          titulo: nova.titulo,
          mensagem: nova.mensagem,
          tipo: nova.tipo,
        });
      },
    });

    const unsubForeground = assinarMensagensForegroundFcm((payload) => {
      setToast({
        id: payload.notificacaoId ?? `fg-${Date.now()}`,
        titulo: payload.titulo,
        mensagem: payload.mensagem,
        tipo:
          payload.tipo ??
          (alvoTipo === 'cliente' ? 'pontos_vtxmais' : 'pagamento_recebido'),
      });
    });

    return () => {
      unsubSnapshot();
      unsubForeground();
    };
  }, [alvoTipo, codigoUsuario]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 7000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const naoLidas = useMemo(
    () => notificacoes.filter((n) => !n.lida),
    [notificacoes]
  );

  const handleTogglePush = async () => {
    setFeedbackPush(null);
    setSalvandoToken(true);
    try {
      if (pushAtivo) {
        await desativarDispositivoFcm({ alvoTipo, codigoUsuario });
        setPushAtivo(false);
        setFeedbackPush('Alertas push pausados neste navegador.');
      } else {
        const res = await registrarDispositivoFcm({
          alvoTipo,
          codigoUsuario,
          perfil,
        });
        setPushAtivo(res.ok);
        setCanalAtivo(res.canal);
        setFeedbackPush(res.mensagem);
      }
    } catch {
      setFeedbackPush('Não foi possível configurar as notificações push agora.');
    } finally {
      setSalvandoToken(false);
    }
  };

  const handleMarcarLida = async (id: string) => {
    await marcarNotificacaoComoLida(id);
  };

  const handleMarcarTodasLidas = async () => {
    const ids = naoLidas.map((n) => n.id);
    if (ids.length === 0) return;
    await marcarTodasNotificacoesComoLidas(ids);
  };

  return (
    <div className="relative flex items-center gap-2">
      {/* Botão ativar/pausar FCM */}
      <button
        type="button"
        onClick={() => void handleTogglePush()}
        disabled={salvandoToken}
        className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
          pushAtivo
            ? 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
            : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
        }`}
      >
        {pushAtivo ? (
          <BellRing className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />
        ) : (
          <BellOff className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
        )}
        <span>
          {salvandoToken
            ? 'Configurando...'
            : pushAtivo
              ? 'Push ativo'
              : variant === 'client'
                ? 'Ativar push VTXMais'
                : 'Ativar alertas push'}
        </span>
      </button>

      {/* Botão caixa de entrada de notificações */}
      <button
        type="button"
        onClick={() => setPainelAberto((v) => !v)}
        aria-expanded={painelAberto}
        aria-label="Abrir notificações"
        className="relative inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
      >
        <Bell className="w-3.5 h-3.5 text-slate-700" aria-hidden="true" />
        <span className="hidden sm:inline">Notificações</span>
        {naoLidas.length > 0 && (
          <span className="px-1.5 py-0.5 text-[11px] leading-none font-mono font-bold text-white bg-blue-700 rounded-md tabular-nums">
            {naoLidas.length}
          </span>
        )}
      </button>

      {/* Popover / Lista de Notificações */}
      {painelAberto && (
        <div
          role="region"
          aria-label="Central de Notificações Push"
          className="absolute right-0 top-full mt-2 w-80 sm:w-96 bg-white border border-slate-200 rounded-xl shadow-lg z-50 overflow-hidden"
        >
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
            <div>
              <p className="font-display text-sm font-bold text-slate-900">
                {variant === 'client'
                  ? 'Alertas VTXMais'
                  : 'Central Push FCM · Admin'}
              </p>
              <p className="text-[11px] text-slate-500">
                {pushAtivo
                  ? canalAtivo === 'fcm'
                    ? 'Conectado ao Firebase Cloud Messaging'
                    : 'Push ativo via Service Worker em tempo real'
                  : 'Ative o push para alertas instantâneos no navegador'}
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              {naoLidas.length > 0 && (
                <button
                  type="button"
                  onClick={() => void handleMarcarTodasLidas()}
                  title="Marcar todas como lidas"
                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-blue-700 hover:bg-blue-50 rounded-md cursor-pointer"
                >
                  <CheckCheck className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Ler todas</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setPainelAberto(false)}
                aria-label="Fechar notificações"
                className="p-1 text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {variant === 'admin' && onOpenPushCenter && (
            <div className="px-4 py-2 border-b border-slate-100 bg-white flex items-center justify-between gap-2">
              <span className="text-[11px] text-slate-500">
                Alto valor e falhas críticas em tempo real
              </span>
              <button
                type="button"
                onClick={() => {
                  setPainelAberto(false);
                  onOpenPushCenter();
                }}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
              >
                <SlidersHorizontal className="w-3 h-3" aria-hidden="true" />
                <span>Gerenciar FCM</span>
              </button>
            </div>
          )}

          {feedbackPush && (
            <div className="px-4 py-2.5 text-xs text-slate-700 bg-blue-50 border-b border-blue-100">
              {feedbackPush}
            </div>
          )}

          <div className="max-h-80 overflow-y-auto divide-y divide-slate-100">
            {notificacoes.length === 0 ? (
              <div className="py-8 px-4 text-center space-y-1">
                <p className="text-xs font-semibold text-slate-700">
                  Nenhuma notificação registrada ainda.
                </p>
                <p className="text-[11px] text-slate-500">
                  {variant === 'client'
                    ? 'Você será alertado aqui e via push sempre que acumular novos pontos VTXMais.'
                    : 'Você será alertado aqui e via push a cada pagamento confirmado no sistema.'}
                </p>
              </div>
            ) : (
              notificacoes.slice(0, 20).map((n) => (
                <div
                  key={n.id}
                  className={`p-3.5 space-y-1.5 transition-colors ${
                    n.lida
                      ? 'bg-white'
                      : n.tipo === 'falha_critica_api'
                        ? 'bg-red-50/50'
                        : n.tipo === 'transacao_alto_valor'
                          ? 'bg-amber-50/50'
                          : 'bg-blue-50/40'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      {n.tipo === 'pontos_vtxmais' ? (
                        <Gift
                          className="w-4 h-4 text-blue-700 shrink-0"
                          aria-hidden="true"
                        />
                      ) : n.tipo === 'falha_critica_api' ? (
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
                      <p className="text-xs font-bold text-slate-900 truncate">
                        {n.titulo}
                      </p>
                    </div>
                    {!n.lida && (
                      <button
                        type="button"
                        onClick={() => void handleMarcarLida(n.id)}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 hover:underline shrink-0 cursor-pointer"
                      >
                        <Check className="w-3 h-3" aria-hidden="true" />
                        <span>Lida</span>
                      </button>
                    )}
                  </div>

                  <p className="text-xs text-slate-600 leading-relaxed">{n.mensagem}</p>

                  <div className="flex items-center justify-between gap-2 pt-0.5 text-[11px] font-mono text-slate-500 tabular-nums">
                    <span>
                      {n.transacao_id
                        ? `${n.transacao_id} · ${formatBRL(n.valor_final)}`
                        : n.valor_final > 0
                          ? `Ref. ${formatBRL(n.valor_final)}`
                          : 'Alerta FCM'}
                    </span>
                    <span>{formatFirestoreDate(n.criado_em)}</span>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Toast em tempo real para alertas push recebidos em primeiro plano */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed bottom-5 right-5 z-50 w-80 sm:w-96 bg-slate-950 text-white border rounded-xl p-4 shadow-xl space-y-1.5 ${
            toast.tipo === 'falha_critica_api'
              ? 'border-red-500/70'
              : toast.tipo === 'transacao_alto_valor'
                ? 'border-amber-500/70'
                : 'border-slate-800'
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2">
              {toast.tipo === 'pontos_vtxmais' ? (
                <Gift className="w-4 h-4 text-blue-400 shrink-0" aria-hidden="true" />
              ) : toast.tipo === 'falha_critica_api' ? (
                <ShieldAlert className="w-4 h-4 text-red-400 shrink-0" aria-hidden="true" />
              ) : toast.tipo === 'transacao_alto_valor' ? (
                <BadgeDollarSign
                  className="w-4 h-4 text-amber-400 shrink-0"
                  aria-hidden="true"
                />
              ) : toast.tipo === 'alerta_critico_parceiro' ? (
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" aria-hidden="true" />
              ) : toast.tipo === 'comunicado_parceiros' ? (
                <Megaphone className="w-4 h-4 text-indigo-400 shrink-0" aria-hidden="true" />
              ) : (
                <BellRing className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
              )}
              <p className="font-display text-xs font-bold text-white">{toast.titulo}</p>
            </div>
            <button
              type="button"
              onClick={() => setToast(null)}
              aria-label="Fechar aviso"
              className="text-slate-400 hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <p className="text-xs text-slate-300 leading-relaxed">{toast.mensagem}</p>
        </div>
      )}
    </div>
  );
}
