import { Award, CheckCircle2, Crown, Medal, TrendingUp } from 'lucide-react';
import {
  calcularNivelFidelidade,
  VTX_LOYALTY_TIERS,
  type LoyaltyTierId,
} from '../data/loyaltyTiers';
import { PartnerLogoBadge } from './PartnerLogoBadge';

export interface ParceiroProgramaPersonalizado {
  codigoParceiro: string;
  razaoSocial: string;
  logoUrl?: string;
  nomePrograma?: string;
  taxaConversaoPontos?: number;
}

interface VtxLoyaltyCardProps {
  pontosAcumulados: number;
  pontosSimuladosAdicionais?: number;
  tituloContexto?: string;
  compacto?: boolean;
  parceiroPersonalizado?: ParceiroProgramaPersonalizado | null;
}

const TIER_STYLES: Record<
  LoyaltyTierId,
  {
    surface: string;
    bar: string;
    accentText: string;
    iconBg: string;
  }
> = {
  bronze: {
    surface: 'bg-amber-50/70 border-amber-200',
    bar: 'bg-amber-700',
    accentText: 'text-amber-900',
    iconBg: 'bg-amber-100 text-amber-800 border-amber-200',
  },
  prata: {
    surface: 'bg-slate-100/80 border-slate-300',
    bar: 'bg-slate-700',
    accentText: 'text-slate-900',
    iconBg: 'bg-slate-200 text-slate-800 border-slate-300',
  },
  ouro: {
    surface: 'bg-yellow-50/80 border-yellow-300',
    bar: 'bg-amber-500',
    accentText: 'text-yellow-950',
    iconBg: 'bg-yellow-100 text-yellow-900 border-yellow-300',
  },
};

function TierIcon({ id }: { id: LoyaltyTierId }) {
  if (id === 'ouro') return <Crown className="w-5 h-5" aria-hidden="true" />;
  if (id === 'prata') return <Award className="w-5 h-5" aria-hidden="true" />;
  return <Medal className="w-5 h-5" aria-hidden="true" />;
}

export function VtxLoyaltyCard({
  pontosAcumulados,
  pontosSimuladosAdicionais = 0,
  tituloContexto = 'Programa de Fidelidade VTXMais',
  compacto = false,
  parceiroPersonalizado = null,
}: VtxLoyaltyCardProps) {
  const atual = calcularNivelFidelidade(pontosAcumulados);
  const temProjecao = pontosSimuladosAdicionais > 0;
  const projetado = calcularNivelFidelidade(
    pontosAcumulados + Math.max(0, pontosSimuladosAdicionais)
  );

  const estadoVisual = temProjecao ? projetado : atual;
  const style = TIER_STYLES[estadoVisual.nivelAtual.id];

  // Percentual da barra para o próximo nível considerando base atual + acréscimo projetado
  let pctBaseNoNivel = atual.progressoProximoPct;
  let pctProjetadoNoNivel = estadoVisual.progressoProximoPct;
  if (temProjecao && atual.nivelAtual.id !== projetado.nivelAtual.id) {
    // Subiu de nível com os pontos simulados: base anterior no novo nível começa em 0%
    pctBaseNoNivel = 0;
  }

  return (
    <div className={`border rounded-xl p-5 space-y-5 ${style.surface}`}>
      {parceiroPersonalizado && (
        <div className="bg-white/90 border border-slate-200 rounded-lg px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <PartnerLogoBadge
              logoUrl={parceiroPersonalizado.logoUrl}
              razaoSocial={parceiroPersonalizado.razaoSocial}
              codigoParceiro={parceiroPersonalizado.codigoParceiro}
              sizeClass="w-9 h-9"
            />
            <div className="min-w-0">
              <p className="text-xs font-bold text-slate-900 truncate">
                {parceiroPersonalizado.nomePrograma || parceiroPersonalizado.razaoSocial}
              </p>
              <p className="font-mono text-[11px] text-slate-500 truncate">
                Programa vinculado · {parceiroPersonalizado.codigoParceiro}
              </p>
            </div>
          </div>

          {typeof parceiroPersonalizado.taxaConversaoPontos === 'number' && (
            <span className="font-mono text-xs font-semibold text-blue-700 tabular-nums shrink-0">
              Conversão: {parceiroPersonalizado.taxaConversaoPontos.toLocaleString('pt-BR')} pts / R$ 1,00
            </span>
          )}
        </div>
      )}

      {/* Cabeçalho do nível atual */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <div
            className={`w-11 h-11 rounded-lg border flex items-center justify-center shrink-0 ${style.iconBg}`}
          >
            <TierIcon id={estadoVisual.nivelAtual.id} />
          </div>
          <div className="space-y-0.5">
            <p className="text-xs font-medium text-slate-600">{tituloContexto}</p>
            <h3
              className={`font-display text-lg sm:text-xl font-bold ${style.accentText}`}
            >
              Nível {estadoVisual.nivelAtual.nome}
              {temProjecao && atual.nivelAtual.id !== projetado.nivelAtual.id && (
                <span className="ml-2 text-xs font-semibold text-blue-700">
                  (evolução de {atual.nivelAtual.nome} para {projetado.nivelAtual.nome})
                </span>
              )}
            </h3>
            <p className="text-xs text-slate-600">
              {estadoVisual.nivelAtual.beneficioResumo}
            </p>
          </div>
        </div>

        <div className="text-left sm:text-right">
          <p className="text-xs text-slate-500">
            {temProjecao ? 'Saldo após esta compra' : 'Pontos acumulados'}
          </p>
          <p className="font-mono text-2xl font-bold text-slate-900 tabular-nums">
            {estadoVisual.pontosAcumulados.toLocaleString('pt-BR')} pts
          </p>
          {temProjecao && (
            <p className="font-mono text-[11px] text-blue-700 tabular-nums">
              Atual: {atual.pontosAcumulados.toLocaleString('pt-BR')} +{' '}
              {pontosSimuladosAdicionais.toLocaleString('pt-BR')} pts
            </p>
          )}
        </div>
      </div>

      {/* Barra de Progresso para o Próximo Nível */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-semibold text-slate-800 inline-flex items-center gap-1.5">
            <TrendingUp className="w-3.5 h-3.5 text-blue-700" aria-hidden="true" />
            {estadoVisual.proximoNivel ? (
              <span>
                Progresso para o nível{' '}
                <strong className="text-slate-900">
                  {estadoVisual.proximoNivel.nome}
                </strong>{' '}
                ({estadoVisual.proximoNivel.minPontos.toLocaleString('pt-BR')} pts)
              </span>
            ) : (
              <span>Nível máximo Ouro alcançado</span>
            )}
          </span>

          <span className="font-mono font-bold text-slate-900 tabular-nums">
            {estadoVisual.proximoNivel
              ? `${estadoVisual.progressoProximoPct}% · faltam ${estadoVisual.pontosFaltantes.toLocaleString(
                  'pt-BR'
                )} pts`
              : '100% concluído'}
          </span>
        </div>

        <div
          role="progressbar"
          aria-label={
            estadoVisual.proximoNivel
              ? `Progresso para o nível ${estadoVisual.proximoNivel.nome}`
              : 'Progresso no nível Ouro'
          }
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(pctProjetadoNoNivel)}
          className="relative w-full h-3 bg-slate-100 rounded-md overflow-hidden border border-slate-200/70"
        >
          {temProjecao && (
            <div
              className="absolute inset-y-0 left-0 bg-blue-500/80 transition-all duration-300"
              style={{ width: `${pctProjetadoNoNivel}%` }}
            />
          )}
          <div
            className={`relative h-full transition-all duration-300 ${style.bar}`}
            style={{ width: `${temProjecao ? pctBaseNoNivel : pctProjetadoNoNivel}%` }}
          />
        </div>

        {/* Trilha visual geral Bronze -> Prata -> Ouro */}
        <div className="pt-1 grid grid-cols-3 gap-2 text-[11px] font-mono tabular-nums text-slate-500">
          {VTX_LOYALTY_TIERS.map((tier) => {
            const alcancado = estadoVisual.pontosAcumulados >= tier.minPontos;
            const eAtual = estadoVisual.nivelAtual.id === tier.id;
            return (
              <div key={tier.id} className="space-y-1">
                <div className="h-1.5 w-full bg-slate-100 rounded-sm overflow-hidden">
                  <div
                    className={`h-full transition-all duration-300 ${
                      alcancado ? style.bar : 'bg-transparent'
                    }`}
                    style={{
                      width:
                        tier.id === 'bronze'
                          ? '100%'
                          : tier.id === 'prata'
                            ? `${Math.min(
                                100,
                                Math.round((estadoVisual.pontosAcumulados / 1000) * 100)
                              )}%`
                            : `${Math.min(
                                100,
                                Math.round(
                                  (Math.max(0, estadoVisual.pontosAcumulados - 1000) /
                                    4000) *
                                    100
                                )
                              )}%`,
                    }}
                  />
                </div>
                <div className="flex items-center justify-between gap-1">
                  <span
                    className={
                      eAtual
                        ? 'font-bold text-slate-900'
                        : alcancado
                          ? 'text-slate-700'
                          : 'text-slate-400'
                    }
                  >
                    {tier.nome}
                  </span>
                  <span>{tier.minPontos.toLocaleString('pt-BR')}+</span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Resumo dos 3 Níveis */}
      {!compacto && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {VTX_LOYALTY_TIERS.map((tier) => {
            const ativo = estadoVisual.nivelAtual.id === tier.id;
            const desbloqueado = estadoVisual.pontosAcumulados >= tier.minPontos;
            return (
              <div
                key={tier.id}
                className={`rounded-lg border p-3.5 space-y-1.5 transition-colors ${
                  ativo
                    ? 'bg-white border-slate-900'
                    : 'bg-white/75 border-slate-200'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-display text-sm font-bold text-slate-900">
                    {tier.nome}
                  </span>
                  <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                    {tier.maxPontosLabel}
                  </span>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  {tier.beneficioResumo}
                </p>
                <p className="text-[11px] font-medium inline-flex items-center gap-1 pt-0.5 text-slate-700">
                  <CheckCircle2
                    className={`w-3.5 h-3.5 ${
                      desbloqueado ? 'text-emerald-700' : 'text-slate-300'
                    }`}
                    aria-hidden="true"
                  />
                  <span>
                    {ativo
                      ? 'Nível atual'
                      : desbloqueado
                        ? 'Desbloqueado'
                        : `Faltam ${(
                            tier.minPontos - estadoVisual.pontosAcumulados
                          ).toLocaleString('pt-BR')} pts`}
                  </span>
                </p>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
