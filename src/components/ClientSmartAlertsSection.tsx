import { useMemo, useState } from 'react';
import {
  ArrowRight,
  BellRing,
  Compass,
  Gift,
  LocateFixed,
  MapPin,
  Sparkles,
  X,
} from 'lucide-react';
import type { ClientePagador } from '../services/clientesService';
import type { CrmEmpresa } from '../services/crmService';
import { exibirNotificacaoNativa } from '../services/fcmService';
import type { ParceiroRecebedor, Transacao } from '../services/pagamentosService';
import {
  gerarAlertasOportunidadesCliente,
  inferirRegiaoPorTelefone,
  REGIOES_DISPONIVEIS,
  type OportunidadePontosAlerta,
} from '../services/alertasInteligentesService';

interface ClientSmartAlertsSectionProps {
  cliente: ClientePagador;
  historico: Transacao[];
  parceiros: ParceiroRecebedor[];
  crmEmpresas: CrmEmpresa[];
  carregando: boolean;
  onPagarParceiro: (parceiro: ParceiroRecebedor) => void;
  onComprarPontos: () => void;
}

export function ClientSmartAlertsSection({
  cliente,
  historico,
  parceiros,
  crmEmpresas,
  carregando,
  onPagarParceiro,
  onComprarPontos,
}: ClientSmartAlertsSectionProps) {
  const regiaoPadrao = useMemo(
    () => inferirRegiaoPorTelefone(cliente.telefone).cidadeUf,
    [cliente.telefone]
  );

  const [regiaoSelecionada, setRegiaoSelecionada] = useState<string>(regiaoPadrao);
  const [coordsGps, setCoordsGps] = useState<{ lat: number; lng: number } | null>(null);
  const [buscandoGps, setBuscandoGps] = useState(false);
  const [statusLocalizacao, setStatusLocalizacao] = useState<string | null>(null);
  const [dispensadosIds, setDispensadosIds] = useState<string[]>([]);
  const [filtroPrioridade, setFiltroPrioridade] = useState<'todos' | 'proximos'>('todos');

  const todosAlertas = useMemo(
    () =>
      gerarAlertasOportunidadesCliente({
        cliente,
        historico,
        parceiros,
        crmEmpresas,
        coordenadasUsuario: coordsGps,
        regiaoSelecionada,
      }),
    [cliente, historico, parceiros, crmEmpresas, coordsGps, regiaoSelecionada]
  );

  const alertasVisiveis = useMemo(() => {
    return todosAlertas
      .filter((a) => !dispensadosIds.includes(a.id))
      .filter((a) => (filtroPrioridade === 'proximos' ? a.mesmaRegiao : true));
  }, [todosAlertas, dispensadosIds, filtroPrioridade]);

  const handleUsarGps = () => {
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setStatusLocalizacao(
        'Geolocalização não suportada neste navegador. Selecione sua cidade manualmente.'
      );
      return;
    }

    setBuscandoGps(true);
    setStatusLocalizacao(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setCoordsGps({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
        });
        setBuscandoGps(false);
        setStatusLocalizacao(
          'Localização atual aplicada para ordenar os parceiros por distância.'
        );
      },
      () => {
        setBuscandoGps(false);
        setStatusLocalizacao(
          `Permissão de GPS indisponível — usando sua praça cadastrada (${regiaoSelecionada}).`
        );
      },
      { enableHighAccuracy: false, timeout: 6000 }
    );
  };

  const handleNotificarNavegador = async (alerta: OportunidadePontosAlerta) => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setStatusLocalizacao('Este navegador não suporta notificações nativas.');
      return;
    }
    if (Notification.permission === 'default') {
      await Notification.requestPermission();
    }
    if (Notification.permission === 'granted') {
      await exibirNotificacaoNativa(
        `+${alerta.pontosExtrasEstimados} pts VTXMais · ${alerta.parceiro.razao_social}`,
        `${alerta.motivoHistorico} (${alerta.cidadeUf}${
          alerta.distanciaKm !== null ? ` · ~${alerta.distanciaKm} km` : ''
        })`,
        alerta.id
      );
      setStatusLocalizacao(
        `Alerta enviado para o seu navegador sobre ${alerta.parceiro.razao_social}.`
      );
    } else {
      setStatusLocalizacao(
        'Permita notificações nas configurações do navegador para receber alertas fora desta tela.'
      );
    }
  };

  const aprovadasCount = historico.filter((t) => t.status === 'aprovada').length;

  return (
    <section
      aria-label="Alertas inteligentes de pontos extras em parceiros próximos"
      className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700">
            <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Alertas Inteligentes de Pontos Extras</span>
          </div>
          <h3 className="font-display text-base sm:text-lg font-bold text-slate-900">
            Oportunidades em parceiros próximos ao seu perfil
          </h3>
          <p className="text-xs text-slate-600">
            Cruzamento automático entre{' '}
            <span className="font-mono font-semibold text-slate-800 tabular-nums">
              {aprovadasCount}
            </span>{' '}
            compra(s) confirmada(s) no seu histórico e os parceiros ativos na região.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex items-center gap-1.5 text-xs text-slate-600">
            <MapPin className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
            <select
              value={regiaoSelecionada}
              onChange={(e) => {
                setCoordsGps(null);
                setStatusLocalizacao(null);
                setRegiaoSelecionada(e.target.value);
              }}
              aria-label="Selecionar região de referência"
              className="px-2.5 py-1.5 text-xs font-medium bg-slate-50 border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-700"
            >
              {REGIOES_DISPONIVEIS.map((r) => (
                <option key={r.cidadeUf} value={r.cidadeUf}>
                  {r.cidadeUf}
                </option>
              ))}
            </select>
          </label>

          <button
            type="button"
            onClick={handleUsarGps}
            disabled={buscandoGps}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <LocateFixed className="w-3.5 h-3.5 text-blue-700" aria-hidden="true" />
            <span>{buscandoGps ? 'Localizando...' : 'Usar GPS'}</span>
          </button>
        </div>
      </div>

      {/* Filtro rápido e feedback de localização */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-1 border-b border-slate-100">
        <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
          <button
            type="button"
            onClick={() => setFiltroPrioridade('todos')}
            className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              filtroPrioridade === 'todos'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Todas as oportunidades ({todosAlertas.length})
          </button>
          <button
            type="button"
            onClick={() => setFiltroPrioridade('proximos')}
            className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              filtroPrioridade === 'proximos'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Na minha região ({todosAlertas.filter((a) => a.mesmaRegiao).length})
          </button>
        </div>

        {dispensadosIds.length > 0 && (
          <button
            type="button"
            onClick={() => setDispensadosIds([])}
            className="text-xs font-semibold text-blue-700 hover:underline cursor-pointer"
          >
            Restaurar {dispensadosIds.length} aviso(s) dispensado(s)
          </button>
        )}
      </div>

      {statusLocalizacao && (
        <p className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
          {statusLocalizacao}
        </p>
      )}

      {/* Lista de Alertas */}
      {carregando ? (
        <div className="space-y-3">
          {[1, 2].map((n) => (
            <div
              key={n}
              className="h-24 rounded-lg bg-slate-100 border border-slate-200"
            />
          ))}
        </div>
      ) : alertasVisiveis.length === 0 ? (
        <div className="py-6 text-center space-y-2 border border-dashed border-slate-200 rounded-lg">
          <Compass className="w-5 h-5 text-slate-400 mx-auto" aria-hidden="true" />
          <p className="text-xs font-semibold text-slate-700">
            Nenhuma oportunidade ativa para este filtro regional.
          </p>
          <button
            type="button"
            onClick={() => {
              setFiltroPrioridade('todos');
              setDispensadosIds([]);
            }}
            className="text-xs font-semibold text-blue-700 hover:underline cursor-pointer"
          >
            Exibir todos os parceiros da rede
          </button>
        </div>
      ) : (
        <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg overflow-hidden">
          {alertasVisiveis.slice(0, 4).map((alerta) => (
            <div
              key={alerta.id}
              className="p-4 bg-white hover:bg-slate-50/70 transition-colors space-y-3"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    <span className="font-mono font-semibold text-slate-700">
                      {alerta.parceiro.codigo_parceiro}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{alerta.segmento}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      {alerta.cidadeUf}
                      {alerta.distanciaKm !== null ? ` (~${alerta.distanciaKm} km)` : ''}
                    </span>
                  </div>

                  <h4 className="font-display text-sm sm:text-base font-bold text-slate-900">
                    {alerta.parceiro.razao_social}
                  </h4>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <div className="text-right px-2.5 py-1 rounded-md bg-blue-50 border border-blue-200">
                    <p className="font-mono text-xs font-bold text-blue-800 tabular-nums">
                      +{alerta.pontosExtrasEstimados.toLocaleString('pt-BR')} pts extras
                    </p>
                    <p className="text-[10px] font-medium text-blue-700 tabular-nums">
                      Bônus +{alerta.bonusCampanhaPct}% VTXMais
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      setDispensadosIds((prev) => [...prev, alerta.id])
                    }
                    aria-label={`Dispensar alerta de ${alerta.parceiro.razao_social}`}
                    className="p-1.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <p className="text-xs text-slate-700 leading-relaxed">
                {alerta.motivoHistorico}
              </p>

              {alerta.impactoFidelidade && (
                <p className="text-xs font-medium text-emerald-800 inline-flex items-center gap-1.5">
                  <Gift className="w-3.5 h-3.5 text-emerald-700 shrink-0" aria-hidden="true" />
                  <span>{alerta.impactoFidelidade}</span>
                </p>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => void handleNotificarNavegador(alerta)}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  <BellRing className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Notificar no navegador</span>
                </button>

                <div className="flex flex-wrap items-center gap-2">
                  {alerta.acaoSugerida === 'comprar_pontos' && (
                    <button
                      type="button"
                      onClick={onComprarPontos}
                      className="px-3 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Completar pontos
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => onPagarParceiro(alerta.parceiro)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <span>Pagar neste parceiro</span>
                    <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
