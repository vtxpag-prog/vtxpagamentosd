import { ArrowRight } from 'lucide-react';
import { HERO_PROOF_STRIP } from '../data/landingData';
import { ResilientImage } from './ResilientImage';

interface HeroSectionProps {
  onOpenAccessModal: (target: 'cliente' | 'admin') => void;
}

export function HeroSection({ onOpenAccessModal }: HeroSectionProps) {
  return (
    <section id="inicio" className="bg-white border-b border-slate-200">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-12 pb-14 lg:pt-20 lg:pb-20">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
          {/* Coluna Editorial */}
          <div className="lg:col-span-6 flex flex-col justify-between py-1">
            <div>
              <p className="text-xs sm:text-sm font-medium text-blue-700 tracking-wide mb-4">
                Vortex Pagamentos · Programa VTXMais
              </p>

              <h1
                className="font-display font-bold text-slate-900 tracking-tight text-balance leading-[1.08]"
                style={{ fontSize: 'clamp(2.25rem, 4vw, 3.5rem)' }}
              >
                Recebimentos via Pix, cartões e pontos em um só código.
              </h1>

              <p className="mt-6 text-base sm:text-lg text-slate-600 leading-relaxed max-w-xl">
                A Vortex Pagamentos conecta clientes pagadores e empresas parceiras em uma
                jornada direta: cadastre-se uma vez, receba seu código permanente{' '}
                <span className="font-mono text-sm font-semibold text-slate-900">VTX</span>{' '}
                e pague produtos ou adquira pontos VTXMais sem burocracia.
              </p>
            </div>

            <div className="mt-8 pt-6 border-t border-slate-100 flex flex-wrap items-center gap-4">
              <button
                type="button"
                onClick={() => onOpenAccessModal('cliente')}
                className="inline-flex items-center justify-center gap-2 px-6 py-3 text-sm sm:text-base font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
              >
                <span>Começar com código VTX</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </button>

              <a
                href="#como-funciona"
                className="inline-flex items-center justify-center px-5 py-3 text-sm sm:text-base font-medium text-slate-700 hover:text-slate-900 hover:bg-slate-100 rounded-lg border border-slate-200 transition-colors whitespace-nowrap shrink-0"
              >
                Ver como funciona
              </a>
            </div>
          </div>

          {/* Coluna Visual 16:9 */}
          <div className="lg:col-span-6 flex">
            <div className="relative w-full min-h-[280px] lg:min-h-[420px] rounded-xl overflow-hidden border border-slate-200 bg-slate-100">
              <ResilientImage
                src="/src/assets/images/hero_vortex_payments_1795443236298.jpg"
                alt="Balcão comercial moderno utilizando terminal de pagamento integrado Vortex Pagamentos e smartphone para Pix"
                fallbackTitle="Vortex Pagamentos · Recebimento Integrado"
                className="w-full h-full lg:h-full object-cover"
              />
            </div>
          </div>
        </div>

        {/* Faixa de Indicadores Institucionais — 4 colunas completas */}
        <div className="mt-12 pt-8 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
          {HERO_PROOF_STRIP.map((item) => (
            <div key={item.label} className="space-y-1">
              <p className="text-xs font-medium text-slate-500">{item.label}</p>
              <p className="font-display text-base font-semibold text-slate-900 tabular-nums">
                {item.value}
              </p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
