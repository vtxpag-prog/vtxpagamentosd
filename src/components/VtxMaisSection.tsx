import { useState } from 'react';
import { VTX_PACKAGES_PREVIEW } from '../data/landingData';
import { ResilientImage } from './ResilientImage';
import { VtxLoyaltyCard } from './VtxLoyaltyCard';

interface VtxMaisSectionProps {
  onOpenAccessModal: (target: 'cliente' | 'admin') => void;
}

const SIMULADOR_PONTOS_PRESETS = [350, 1450, 3600, 5200];

function formatBRL(value: number) {
  return value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

export function VtxMaisSection({ onOpenAccessModal }: VtxMaisSectionProps) {
  const [selectedId, setSelectedId] = useState<string>(VTX_PACKAGES_PREVIEW[1].id);
  const [pontosSimuladosBase, setPontosSimuladosBase] = useState<number>(650);
  const [somarPacoteNaSimulacao, setSomarPacoteNaSimulacao] = useState<boolean>(true);

  const selectedPkg =
    VTX_PACKAGES_PREVIEW.find((p) => p.id === selectedId) ?? VTX_PACKAGES_PREVIEW[0];
  const totalPoints = selectedPkg.pontos + selectedPkg.bonus;

  return (
    <section id="vtxmais" className="bg-white py-16 lg:py-24 border-b border-slate-200">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-12">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
          {/* Imagem Editorial 4:3 */}
          <div className="lg:col-span-5 flex">
            <div className="w-full min-h-[280px] lg:min-h-[420px] rounded-xl overflow-hidden border border-slate-200 bg-slate-100">
              <ResilientImage
                src="/src/assets/images/vtxmais_loyalty_lifestyle_1795443236680.jpg"
                alt="Cliente utilizando pontos VTXMais em estabelecimento parceiro"
                fallbackTitle="VTXMais · Programa de Pontos"
                className="w-full h-full object-cover"
              />
            </div>
          </div>

          {/* Conteúdo + Simulador de Pacotes */}
          <div className="lg:col-span-7 flex flex-col justify-between space-y-6">
            <div className="space-y-4">
              <p className="text-xs sm:text-sm font-medium text-blue-700">
                Seção 02 · O que é o VTXMais
              </p>
              <h2 className="font-display text-2xl sm:text-3xl lg:text-4xl font-bold text-slate-900 tracking-tight text-balance">
                Compre pontos e troque por produtos e serviços nas empresas parceiras.
              </h2>
              <p className="text-base text-slate-600 leading-relaxed max-w-2xl">
                O VTXMais é o programa de benefícios integrado à Vortex Pagamentos. Você
                adquire pacotes de pontos com bônus progressivos via Pix ou cartão e utiliza
                seu saldo para resgatar produtos e serviços em toda a rede credenciada.
              </p>
            </div>

            {/* Seletor Interativo de Pacotes */}
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-5 sm:p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm font-semibold text-slate-900">
                  Prévia dos pacotes VTXMais
                </p>
                <div
                  role="tablist"
                  aria-label="Selecionar pacote de pontos"
                  className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg"
                >
                  {VTX_PACKAGES_PREVIEW.map((pkg) => {
                    const active = pkg.id === selectedPkg.id;
                    return (
                      <button
                        key={pkg.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setSelectedId(pkg.id)}
                        className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                          active
                            ? 'bg-white text-slate-900 shadow-sm'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {pkg.pontos.toLocaleString('pt-BR')} pts
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-slate-200">
                <div>
                  <p className="text-xs text-slate-500">Pacote base + bônus</p>
                  <p className="font-display text-2xl font-bold text-slate-900 tabular-nums mt-0.5">
                    {totalPoints.toLocaleString('pt-BR')} pts
                  </p>
                  <p className="text-xs text-slate-600 mt-1 tabular-nums">
                    {selectedPkg.pontos.toLocaleString('pt-BR')} pts +{' '}
                    {selectedPkg.bonus.toLocaleString('pt-BR')} bônus
                  </p>
                </div>

                <div>
                  <p className="text-xs text-slate-500">Investimento</p>
                  <p className="font-display text-2xl font-bold text-blue-700 tabular-nums mt-0.5">
                    {formatBRL(selectedPkg.valorBRL)}
                  </p>
                  <p className="text-xs text-slate-600 mt-1">{selectedPkg.destaque}</p>
                </div>

                <div className="flex flex-col justify-between">
                  <p className="text-xs text-slate-600 leading-relaxed">
                    {selectedPkg.descricao}
                  </p>
                </div>
              </div>

              <div className="pt-3 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-slate-500">
                  Crédito imediato após confirmação no portal de pagamento
                </p>
                <button
                  type="button"
                  onClick={() => onOpenAccessModal('cliente')}
                  className="px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Simular compra de pontos
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Sistema de Níveis de Fidelidade VTXMais (Bronze, Prata, Ouro) */}
        <div className="bg-slate-50 border border-slate-200 rounded-xl p-5 sm:p-7 space-y-5">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="space-y-1">
              <p className="text-xs font-medium text-blue-700">
                Níveis de Fidelidade VTXMais
              </p>
              <h3 className="font-display text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
                Evolua entre Bronze, Prata e Ouro conforme seu histórico de pontos.
              </h3>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium text-slate-600">
                Simular histórico acumulado:
              </span>
              <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
                {SIMULADOR_PONTOS_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setPontosSimuladosBase(preset)}
                    className={`px-2.5 py-1 text-xs font-mono font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                      pontosSimuladosBase === preset
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {preset.toLocaleString('pt-BR')} pts
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 bg-white border border-slate-200 rounded-lg px-4 py-3">
            <label className="flex-1 min-w-[220px] flex items-center gap-3">
              <span className="text-xs font-semibold text-slate-700 whitespace-nowrap">
                Ajustar saldo ({pontosSimuladosBase.toLocaleString('pt-BR')} pts):
              </span>
              <input
                type="range"
                min={0}
                max={6000}
                step={50}
                value={pontosSimuladosBase}
                onChange={(e) => setPontosSimuladosBase(Number(e.target.value))}
                aria-label="Simular histórico de pontos acumulados"
                className="flex-1 accent-blue-700 cursor-pointer"
              />
            </label>

            <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={somarPacoteNaSimulacao}
                onChange={(e) => setSomarPacoteNaSimulacao(e.target.checked)}
                className="w-4 h-4 rounded border-slate-300 text-blue-700 focus:ring-blue-700 cursor-pointer"
              />
              <span>
                Somar pacote selecionado (+{totalPoints.toLocaleString('pt-BR')} pts)
              </span>
            </label>
          </div>

          <VtxLoyaltyCard
            pontosAcumulados={pontosSimuladosBase}
            pontosSimuladosAdicionais={somarPacoteNaSimulacao ? totalPoints : 0}
            tituloContexto="Simulador de Nível VTXMais"
          />
        </div>
      </div>
    </section>
  );
}
