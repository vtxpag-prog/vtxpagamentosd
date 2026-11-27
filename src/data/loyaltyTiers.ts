export type LoyaltyTierId = 'bronze' | 'prata' | 'ouro';

export interface LoyaltyTierInfo {
  id: LoyaltyTierId;
  nome: string;
  minPontos: number;
  maxPontosLabel: string;
  multiplicadorBonusPct: number;
  beneficioResumo: string;
  detalhes: string[];
}

export interface LoyaltyProgressResult {
  pontosAcumulados: number;
  nivelAtual: LoyaltyTierInfo;
  proximoNivel: LoyaltyTierInfo | null;
  pontosFaltantes: number;
  progressoProximoPct: number;
  progressoGeralOuroPct: number;
}

export const VTX_LOYALTY_TIERS: LoyaltyTierInfo[] = [
  {
    id: 'bronze',
    nome: 'Bronze',
    minPontos: 0,
    maxPontosLabel: '0 a 999 pts',
    multiplicadorBonusPct: 0,
    beneficioResumo: 'Entrada no programa VTXMais e troca direta em parceiros.',
    detalhes: [
      'Acúmulo automático em compras de pacotes VTXMais confirmadas',
      'Troca por produtos e serviços em toda a rede credenciada',
    ],
  },
  {
    id: 'prata',
    nome: 'Prata',
    minPontos: 1000,
    maxPontosLabel: '1.000 a 4.999 pts',
    multiplicadorBonusPct: 5,
    beneficioResumo: '+5% de pontos extras sobre novos pacotes adquiridos.',
    detalhes: [
      'Bonificação adicional de 5% em pontos nas compras de pacotes',
      'Prioridade na fila de atendimento e confirmação de benefícios',
    ],
  },
  {
    id: 'ouro',
    nome: 'Ouro',
    minPontos: 5000,
    maxPontosLabel: '5.000+ pts',
    multiplicadorBonusPct: 12,
    beneficioResumo: '+12% de pontos extras e vantagens exclusivas na rede.',
    detalhes: [
      'Bonificação adicional de 12% em todos os pacotes VTXMais',
      'Acesso antecipado a campanhas promocionais dos parceiros',
    ],
  },
];

export function calcularNivelFidelidade(
  pontosAcumuladosRaw: number
): LoyaltyProgressResult {
  const pontos = Math.max(0, Math.round(pontosAcumuladosRaw));

  let nivelAtual = VTX_LOYALTY_TIERS[0];
  let proximoNivel: LoyaltyTierInfo | null = VTX_LOYALTY_TIERS[1];

  if (pontos >= VTX_LOYALTY_TIERS[2].minPontos) {
    nivelAtual = VTX_LOYALTY_TIERS[2];
    proximoNivel = null;
  } else if (pontos >= VTX_LOYALTY_TIERS[1].minPontos) {
    nivelAtual = VTX_LOYALTY_TIERS[1];
    proximoNivel = VTX_LOYALTY_TIERS[2];
  }

  let pontosFaltantes = 0;
  let progressoProximoPct = 100;

  if (proximoNivel) {
    const intervalo = Math.max(1, proximoNivel.minPontos - nivelAtual.minPontos);
    const avancoNoNivel = Math.max(0, pontos - nivelAtual.minPontos);
    pontosFaltantes = Math.max(0, proximoNivel.minPontos - pontos);
    progressoProximoPct = Math.min(
      100,
      Math.max(0, Number(((avancoNoNivel / intervalo) * 100).toFixed(1)))
    );
  }

  const ouroMin = VTX_LOYALTY_TIERS[2].minPontos;
  const progressoGeralOuroPct = Math.min(
    100,
    Math.max(0, Number(((pontos / ouroMin) * 100).toFixed(1)))
  );

  return {
    pontosAcumulados: pontos,
    nivelAtual,
    proximoNivel,
    pontosFaltantes,
    progressoProximoPct,
    progressoGeralOuroPct,
  };
}
