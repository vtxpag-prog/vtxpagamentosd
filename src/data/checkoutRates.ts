export interface CieloParcelaTaxa {
  parcelas: number;
  taxaCieloPct: number;
  tcMensalPct: number;
  cieloTotalPct: number;
  vortexPct: number;
  totalPct: number;
}

export const SIMULADOR_PIX_TAXA_PCT = 2.5;
export const SIMULADOR_DEBITO_TAXA_PCT = 3.45;
export const SIMULADOR_VORTEX_CREDITO_ADICIONAL_PCT = 3.5;

const CIELO_BASE_PARCELAS: ReadonlyArray<{
  parcelas: number;
  taxaCieloPct: number;
  tcMensalPct: number;
  cieloTotalPct: number;
}> = [
  { parcelas: 1, taxaCieloPct: 1.69, tcMensalPct: 1.15, cieloTotalPct: 2.84 },
  { parcelas: 2, taxaCieloPct: 2.1, tcMensalPct: 1.0, cieloTotalPct: 4.1 },
  { parcelas: 3, taxaCieloPct: 2.1, tcMensalPct: 0.91, cieloTotalPct: 4.83 },
  { parcelas: 4, taxaCieloPct: 2.1, tcMensalPct: 0.87, cieloTotalPct: 5.58 },
  { parcelas: 5, taxaCieloPct: 2.1, tcMensalPct: 0.84, cieloTotalPct: 6.3 },
  { parcelas: 6, taxaCieloPct: 2.1, tcMensalPct: 0.82, cieloTotalPct: 7.02 },
  { parcelas: 7, taxaCieloPct: 2.4, tcMensalPct: 0.81, cieloTotalPct: 8.07 },
  { parcelas: 8, taxaCieloPct: 2.4, tcMensalPct: 0.8, cieloTotalPct: 8.8 },
  { parcelas: 9, taxaCieloPct: 2.4, tcMensalPct: 0.79, cieloTotalPct: 9.51 },
  { parcelas: 10, taxaCieloPct: 2.4, tcMensalPct: 0.79, cieloTotalPct: 10.3 },
  { parcelas: 11, taxaCieloPct: 2.4, tcMensalPct: 0.78, cieloTotalPct: 10.98 },
  { parcelas: 12, taxaCieloPct: 2.4, tcMensalPct: 0.78, cieloTotalPct: 11.76 },
];

export const TABELA_CREDITO_CIELO_VORTEX: CieloParcelaTaxa[] =
  CIELO_BASE_PARCELAS.map((item) => ({
    ...item,
    vortexPct: SIMULADOR_VORTEX_CREDITO_ADICIONAL_PCT,
    totalPct: Number(
      (item.cieloTotalPct + SIMULADOR_VORTEX_CREDITO_ADICIONAL_PCT).toFixed(2)
    ),
  }));

export interface SimulacaoCheckoutResultado {
  valorOperacao: number;
  forma: 'pix' | 'debito' | 'credito';
  parcelas: number;
  taxaCieloPct: number;
  tcMensalPct: number;
  cieloTotalPct: number;
  vortexPct: number;
  taxaTotalPct: number;
  custoCieloValor: number;
  custoVortexValor: number;
  custoTotalValor: number;
  valorFinal: number;
  valorParcela: number;
}

export function simularCustoCheckout(
  valorOperacao: number,
  forma: 'pix' | 'debito' | 'credito',
  parcelas = 1
): SimulacaoCheckoutResultado {
  const valorBase = Number.isFinite(valorOperacao) && valorOperacao > 0 ? valorOperacao : 0;

  if (forma === 'pix') {
    const taxaTotalPct = SIMULADOR_PIX_TAXA_PCT;
    const custoTotalValor = Number(((valorBase * taxaTotalPct) / 100).toFixed(2));
    const valorFinal = Number((valorBase + custoTotalValor).toFixed(2));
    return {
      valorOperacao: valorBase,
      forma,
      parcelas: 1,
      taxaCieloPct: 0,
      tcMensalPct: 0,
      cieloTotalPct: 0,
      vortexPct: taxaTotalPct,
      taxaTotalPct,
      custoCieloValor: 0,
      custoVortexValor: custoTotalValor,
      custoTotalValor,
      valorFinal,
      valorParcela: valorFinal,
    };
  }

  if (forma === 'debito') {
    const taxaTotalPct = SIMULADOR_DEBITO_TAXA_PCT;
    const custoTotalValor = Number(((valorBase * taxaTotalPct) / 100).toFixed(2));
    const valorFinal = Number((valorBase + custoTotalValor).toFixed(2));
    return {
      valorOperacao: valorBase,
      forma,
      parcelas: 1,
      taxaCieloPct: 0,
      tcMensalPct: 0,
      cieloTotalPct: 0,
      vortexPct: taxaTotalPct,
      taxaTotalPct,
      custoCieloValor: 0,
      custoVortexValor: custoTotalValor,
      custoTotalValor,
      valorFinal,
      valorParcela: valorFinal,
    };
  }

  const parcelasValidas = Math.min(12, Math.max(1, Math.round(parcelas)));
  const faixa =
    TABELA_CREDITO_CIELO_VORTEX.find((f) => f.parcelas === parcelasValidas) ??
    TABELA_CREDITO_CIELO_VORTEX[0];

  const custoCieloValor = Number(((valorBase * faixa.cieloTotalPct) / 100).toFixed(2));
  const custoVortexValor = Number(((valorBase * faixa.vortexPct) / 100).toFixed(2));
  const custoTotalValor = Number(((valorBase * faixa.totalPct) / 100).toFixed(2));
  const valorFinal = Number((valorBase + custoTotalValor).toFixed(2));
  const valorParcela = Number((valorFinal / parcelasValidas).toFixed(2));

  return {
    valorOperacao: valorBase,
    forma,
    parcelas: parcelasValidas,
    taxaCieloPct: faixa.taxaCieloPct,
    tcMensalPct: faixa.tcMensalPct,
    cieloTotalPct: faixa.cieloTotalPct,
    vortexPct: faixa.vortexPct,
    taxaTotalPct: faixa.totalPct,
    custoCieloValor,
    custoVortexValor,
    custoTotalValor,
    valorFinal,
    valorParcela,
  };
}
