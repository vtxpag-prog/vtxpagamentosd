import { HOW_IT_WORKS_STEPS } from '../data/landingData';

interface HowItWorksSectionProps {
  onOpenAccessModal: (target: 'cliente' | 'admin') => void;
}

export function HowItWorksSection({ onOpenAccessModal }: HowItWorksSectionProps) {
  return (
    <section id="como-funciona" className="bg-slate-950 text-slate-100 py-16 lg:py-24">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 pb-10 border-b border-slate-800">
          <div className="max-w-2xl space-y-3">
            <p className="text-xs sm:text-sm font-medium text-blue-400">
              Seção 03 · Como funciona
            </p>
            <h2 className="font-display text-2xl sm:text-3xl lg:text-4xl font-bold text-white tracking-tight text-balance">
              Três passos simples do primeiro cadastro ao pagamento recorrente.
            </h2>
          </div>

          <button
            type="button"
            onClick={() => onOpenAccessModal('cliente')}
            className="self-start lg:self-auto px-5 py-2.5 text-sm font-semibold text-slate-950 bg-white hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Garantir meu código VTX
          </button>
        </div>

        <div className="mt-10 grid grid-cols-1 md:grid-cols-3 gap-6">
          {HOW_IT_WORKS_STEPS.map((item) => (
            <article
              key={item.passo}
              className="bg-slate-900 border border-slate-800 rounded-xl p-6 sm:p-8 flex flex-col justify-between gap-6"
            >
              <div className="space-y-4">
                <div className="flex items-center justify-between text-xs text-slate-400">
                  <span className="font-mono font-semibold text-blue-400 tabular-nums">
                    PASSO {item.passo}
                  </span>
                  <span>{item.exemplo}</span>
                </div>
                <h3 className="font-display text-xl font-semibold text-white tracking-tight">
                  {item.titulo}
                </h3>
                <p className="text-sm sm:text-base text-slate-300 leading-relaxed">
                  {item.descricao}
                </p>
              </div>

              {item.passo === '02' && (
                <div className="pt-4 border-t border-slate-800 flex items-center justify-between">
                  <span className="text-xs text-slate-400">Formato gerado</span>
                  <span className="font-mono text-sm font-semibold text-white tracking-wider tabular-nums">
                    VTX-000001
                  </span>
                </div>
              )}
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
