import { VORTEX_CAPABILITIES } from '../data/landingData';

export function AboutVortexSection() {
  return (
    <section id="sobre" className="bg-slate-50 py-16 lg:py-24 border-b border-slate-200">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-start">
          {/* Texto Institucional */}
          <div className="lg:col-span-5 space-y-5">
            <p className="text-xs sm:text-sm font-medium text-blue-700">
              Seção 01 · Sobre a Vortex Pagamentos
            </p>
            <h2 className="font-display text-2xl sm:text-3xl lg:text-4xl font-bold text-slate-900 tracking-tight text-balance">
              Solução integrada de recebimentos via Pix, cartões e benefícios.
            </h2>
            <p className="text-base text-slate-600 leading-relaxed">
              Desenvolvida para simplificar cobranças recorrentes e vendas em balcão ou
              digitais, a Vortex Pagamentos une processamento financeiro, histórico
              centralizado em CRM e programa de fidelidade em uma única infraestrutura.
            </p>
            <div className="pt-2 space-y-2 text-sm text-slate-600">
              <p>
                <span className="font-semibold text-slate-900">Para quem paga:</span>{' '}
                dispensa cadastros repetitivos usando apenas o código pessoal VTX.
              </p>
              <p>
                <span className="font-semibold text-slate-900">Para quem recebe:</span>{' '}
                controle claro de taxas por modalidade, transações e clientes ativos.
              </p>
            </div>
          </div>

          {/* Lista Editorial Numerada */}
          <div className="lg:col-span-7 divide-y divide-slate-200 bg-white border border-slate-200 rounded-xl">
            {VORTEX_CAPABILITIES.map((cap) => (
              <div key={cap.numero} className="p-6 sm:p-8 flex flex-col sm:flex-row gap-5">
                <span className="font-mono text-sm font-semibold text-blue-700 shrink-0 tabular-nums pt-0.5">
                  {cap.numero}.
                </span>
                <div className="space-y-2">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h3 className="font-display text-lg font-semibold text-slate-900">
                      {cap.titulo}
                    </h3>
                    <span className="text-xs font-medium text-slate-500 tabular-nums">
                      {cap.metrica}
                    </span>
                  </div>
                  <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
                    {cap.descricao}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
