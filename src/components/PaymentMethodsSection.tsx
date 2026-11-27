import { useState } from 'react';
import { Check, ChevronDown, ChevronUp } from 'lucide-react';
import {
  simularCustoCheckout,
  TABELA_CREDITO_CIELO_VORTEX,
} from '../data/checkoutRates';
import { PAYMENT_METHODS, type PaymentMethodInfo } from '../data/landingData';
import { ResilientImage } from './ResilientImage';

function formatBRL(value: number) {
  return value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function formatPct(value: number) {
  return `${value.toFixed(2).replace('.', ',')}%`;
}

export function PaymentMethodsSection() {
  const [activeId, setActiveId] = useState<PaymentMethodInfo['id']>('pix');
  const [sampleAmount, setSampleAmount] = useState<number>(360);
  const [installments, setInstallments] = useState<number>(6);
  const [mostrarTabelaCielo, setMostrarTabelaCielo] = useState<boolean>(false);

  const activeMethod =
    PAYMENT_METHODS.find((m) => m.id === activeId) ?? PAYMENT_METHODS[0];

  const simulacao = simularCustoCheckout(sampleAmount, activeMethod.id, installments);

  return (
    <section id="pagamentos" className="bg-slate-50 py-16 lg:py-24 border-b border-slate-200">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="max-w-2xl space-y-3 mb-12">
          <p className="text-xs sm:text-sm font-medium text-blue-700">
            Seção 04 · Formas de pagamento aceitas
          </p>
          <h2 className="font-display text-2xl sm:text-3xl lg:text-4xl font-bold text-slate-900 tracking-tight text-balance">
            Pix imediato, cartão de débito e crédito parcelado em até 12x.
          </h2>
          <p className="text-base text-slate-600 leading-relaxed">
            Escolha a modalidade mais conveniente em cada pagamento de produto ou aquisição
            de pontos VTXMais, com transparência total antes da confirmação.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
          {/* Coluna Esquerda: Seletor de Modalidades + Detalhes */}
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 sm:p-8 flex flex-col justify-between gap-6">
            <div className="space-y-6">
              <div
                role="tablist"
                aria-label="Modalidades de pagamento"
                className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg"
              >
                {PAYMENT_METHODS.map((method) => {
                  const isActive = method.id === activeMethod.id;
                  return (
                    <button
                      key={method.id}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      onClick={() => setActiveId(method.id)}
                      className={`px-4 py-2 text-xs sm:text-sm font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        isActive
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {method.titulo}
                    </button>
                  );
                })}
              </div>

              <div className="space-y-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="font-display text-2xl font-bold text-slate-900">
                    {activeMethod.titulo}
                  </h3>
                  <span className="text-xs font-medium text-blue-700">
                    {activeMethod.prazo} · {activeMethod.parcelas}
                  </span>
                </div>
                <p className="text-sm font-medium text-slate-500">
                  {activeMethod.subtitulo}
                </p>
                <p className="text-base text-slate-600 leading-relaxed pt-1">
                  {activeMethod.descricao}
                </p>
              </div>

              <ul className="space-y-3 pt-2 border-t border-slate-100">
                {activeMethod.detalhes.map((detalhe) => (
                  <li key={detalhe} className="flex items-start gap-3 text-sm text-slate-700">
                    <Check
                      className="w-4 h-4 text-blue-700 shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <span>{detalhe}</span>
                  </li>
                ))}
              </ul>
            </div>

            {/* Simulador de Checkout com Taxas Reais */}
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-700">
                  Simulador de checkout
                </span>
                <span className="text-xs font-mono text-slate-600 tabular-nums">
                  Taxa aplicada: {formatPct(simulacao.taxaTotalPct)}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-slate-600">
                    Valor da operação (R$)
                  </span>
                  <input
                    type="number"
                    min={10}
                    max={50000}
                    step={10}
                    value={sampleAmount}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      setSampleAmount(Number.isFinite(val) && val > 0 ? val : 10);
                    }}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700"
                  />
                </label>

                {activeMethod.id === 'credito' ? (
                  <label className="block space-y-1.5">
                    <span className="text-xs font-medium text-slate-600">
                      Parcelamento (1x a 12x)
                    </span>
                    <select
                      value={installments}
                      onChange={(e) => setInstallments(Number(e.target.value))}
                      className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700"
                    >
                      {TABELA_CREDITO_CIELO_VORTEX.map((faixa) => {
                        const simFaixa = simularCustoCheckout(
                          sampleAmount,
                          'credito',
                          faixa.parcelas
                        );
                        return (
                          <option key={faixa.parcelas} value={faixa.parcelas}>
                            {faixa.parcelas}x de {formatBRL(simFaixa.valorParcela)} (
                            {formatPct(faixa.totalPct)})
                          </option>
                        );
                      })}
                    </select>
                  </label>
                ) : (
                  <div className="flex flex-col justify-end">
                    <p className="text-xs text-slate-500">
                      Total com custo ({formatPct(simulacao.taxaTotalPct)})
                    </p>
                    <p className="font-mono text-lg font-bold text-slate-900 tabular-nums">
                      1x de {formatBRL(simulacao.valorFinal)}
                    </p>
                  </div>
                )}
              </div>

              {/* Memória de cálculo transparente */}
              <div className="pt-3 border-t border-slate-200 space-y-1.5 text-xs">
                <div className="flex items-center justify-between text-slate-600">
                  <span>Valor base da operação</span>
                  <span className="font-mono tabular-nums text-slate-900">
                    {formatBRL(simulacao.valorOperacao)}
                  </span>
                </div>

                {activeMethod.id === 'pix' && (
                  <div className="flex items-center justify-between text-slate-600">
                    <span>Custo operacional Pix (2,50%)</span>
                    <span className="font-mono tabular-nums text-slate-900">
                      + {formatBRL(simulacao.custoTotalValor)}
                    </span>
                  </div>
                )}

                {activeMethod.id === 'debito' && (
                  <div className="flex items-center justify-between text-slate-600">
                    <span>Custo operacional Débito (3,45%)</span>
                    <span className="font-mono tabular-nums text-slate-900">
                      + {formatBRL(simulacao.custoTotalValor)}
                    </span>
                  </div>
                )}

                {activeMethod.id === 'credito' && (
                  <>
                    <div className="flex items-center justify-between text-slate-600">
                      <span>
                        Cobrança Cielo {simulacao.parcelas}x (Taxa{' '}
                        {formatPct(simulacao.taxaCieloPct)} + TC {simulacao.parcelas}x{' '}
                        {formatPct(simulacao.tcMensalPct)} ={' '}
                        {formatPct(simulacao.cieloTotalPct)})
                      </span>
                      <span className="font-mono tabular-nums text-slate-900">
                        + {formatBRL(simulacao.custoCieloValor)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-slate-600">
                      <span>
                        Taxa Vórtex ({formatPct(simulacao.vortexPct)})
                      </span>
                      <span className="font-mono tabular-nums text-slate-900">
                        + {formatBRL(simulacao.custoVortexValor)}
                      </span>
                    </div>
                  </>
                )}

                <div className="pt-1.5 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 font-semibold text-slate-900">
                  <span>
                    {activeMethod.id === 'credito'
                      ? `Total simulado (${simulacao.parcelas}x de ${formatBRL(
                          simulacao.valorParcela
                        )})`
                      : 'Valor final da operação'}
                  </span>
                  <span className="font-mono text-sm font-bold text-blue-700 tabular-nums">
                    {formatBRL(simulacao.valorFinal)} ({formatPct(simulacao.taxaTotalPct)})
                  </span>
                </div>
              </div>

              {activeMethod.id === 'credito' && (
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() => setMostrarTabelaCielo((prev) => !prev)}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700 hover:underline cursor-pointer"
                  >
                    <span>
                      {mostrarTabelaCielo
                        ? 'Ocultar tabela Cielo + Vórtex (1x a 12x)'
                        : 'Ver tabela completa Cielo + Vórtex (1x a 12x)'}
                    </span>
                    {mostrarTabelaCielo ? (
                      <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                  </button>

                  {mostrarTabelaCielo && (
                    <div className="mt-3 bg-white border border-slate-200 rounded-lg overflow-x-auto">
                      <table className="w-full text-left border-collapse text-[11px] font-mono tabular-nums">
                        <thead>
                          <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-sans font-semibold">
                            <th className="py-2 px-2.5">Parcelas</th>
                            <th className="py-2 px-2.5">Taxa Cielo</th>
                            <th className="py-2 px-2.5">TC</th>
                            <th className="py-2 px-2.5">Total Cielo</th>
                            <th className="py-2 px-2.5">Vórtex</th>
                            <th className="py-2 px-2.5">Total Final</th>
                            <th className="py-2 px-2.5 text-right">Parcela</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {TABELA_CREDITO_CIELO_VORTEX.map((row) => {
                            const simRow = simularCustoCheckout(
                              sampleAmount,
                              'credito',
                              row.parcelas
                            );
                            const selecionada = row.parcelas === installments;
                            return (
                              <tr
                                key={row.parcelas}
                                onClick={() => setInstallments(row.parcelas)}
                                className={`cursor-pointer transition-colors ${
                                  selecionada
                                    ? 'bg-blue-50 text-blue-950 font-semibold'
                                    : 'hover:bg-slate-50 text-slate-700'
                                }`}
                              >
                                <td className="py-1.5 px-2.5">{row.parcelas}x</td>
                                <td className="py-1.5 px-2.5">{formatPct(row.taxaCieloPct)}</td>
                                <td className="py-1.5 px-2.5">
                                  {row.parcelas}x{formatPct(row.tcMensalPct)}
                                </td>
                                <td className="py-1.5 px-2.5">{formatPct(row.cieloTotalPct)}</td>
                                <td className="py-1.5 px-2.5">+{formatPct(row.vortexPct)}</td>
                                <td className="py-1.5 px-2.5 font-bold text-blue-700">
                                  {formatPct(row.totalPct)}
                                </td>
                                <td className="py-1.5 px-2.5 text-right">
                                  {formatBRL(simRow.valorParcela)}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Coluna Direita: Imagem Studio 4:3 */}
          <div className="lg:col-span-5 flex">
            <div className="w-full min-h-[280px] rounded-xl overflow-hidden border border-slate-200 bg-white">
              <ResilientImage
                src="/src/assets/images/payment_methods_showcase_1795443236833.jpg"
                alt="Cartão de pagamento fosco azul e smartphone preparados para pagamento via Pix ou cartão"
                fallbackTitle="Pix · Débito · Crédito até 12x"
                className="w-full h-full object-cover"
              />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
