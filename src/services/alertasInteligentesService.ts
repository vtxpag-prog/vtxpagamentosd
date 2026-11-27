import type { ClientePagador } from './clientesService';
import type { CrmEmpresa } from './crmService';
import type { ParceiroRecebedor, Transacao } from './pagamentosService';
import { calcularNivelFidelidade } from '../data/loyaltyTiers';
import { onlyDigits } from '../utils/formatters';

export interface CoordenadasRegiao {
  cidadeUf: string;
  lat: number;
  lng: number;
}

export interface OportunidadePontosAlerta {
  id: string;
  parceiro: ParceiroRecebedor;
  cidadeUf: string;
  segmento: string;
  distanciaKm: number | null;
  mesmaRegiao: boolean;
  pontosExtrasEstimados: number;
  bonusCampanhaPct: number;
  motivoHistorico: string;
  impactoFidelidade: string | null;
  prioridade: 'alta' | 'media';
  acaoSugerida: 'pagar_parceiro' | 'comprar_pontos';
  score: number;
}

const REGIOES_POR_DDD: Record<string, CoordenadasRegiao> = {
  '31': { cidadeUf: 'Belo Horizonte - MG', lat: -19.9375, lng: -43.9344 },
  '11': { cidadeUf: 'São Paulo - SP', lat: -23.5614, lng: -46.6559 },
  '21': { cidadeUf: 'Rio de Janeiro - RJ', lat: -22.9068, lng: -43.1729 },
  '41': { cidadeUf: 'Curitiba - PR', lat: -25.4284, lng: -49.2733 },
  '51': { cidadeUf: 'Porto Alegre - RS', lat: -30.0346, lng: -51.2177 },
  '61': { cidadeUf: 'Brasília - DF', lat: -15.7942, lng: -47.8822 },
  '71': { cidadeUf: 'Salvador - BA', lat: -12.9714, lng: -38.5014 },
  '81': { cidadeUf: 'Recife - PE', lat: -8.0476, lng: -34.877 },
  '85': { cidadeUf: 'Fortaleza - CE', lat: -3.7319, lng: -38.5267 },
};

const COORDENADAS_POR_CIDADE: Record<string, CoordenadasRegiao> = {
  'belo horizonte - mg': { cidadeUf: 'Belo Horizonte - MG', lat: -19.9375, lng: -43.9344 },
  'sao paulo - sp': { cidadeUf: 'São Paulo - SP', lat: -23.5614, lng: -46.6559 },
  'rio de janeiro - rj': { cidadeUf: 'Rio de Janeiro - RJ', lat: -22.9068, lng: -43.1729 },
  'curitiba - pr': { cidadeUf: 'Curitiba - PR', lat: -25.4284, lng: -49.2733 },
  'porto alegre - rs': { cidadeUf: 'Porto Alegre - RS', lat: -30.0346, lng: -51.2177 },
  'brasilia - df': { cidadeUf: 'Brasília - DF', lat: -15.7942, lng: -47.8822 },
  'salvador - ba': { cidadeUf: 'Salvador - BA', lat: -12.9714, lng: -38.5014 },
  'recife - pe': { cidadeUf: 'Recife - PE', lat: -8.0476, lng: -34.877 },
  'fortaleza - ce': { cidadeUf: 'Fortaleza - CE', lat: -3.7319, lng: -38.5267 },
};

export const REGIOES_DISPONIVEIS: CoordenadasRegiao[] = Object.values(REGIOES_POR_DDD);

function normalizarTexto(txt: string): string {
  return txt
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function extrairDddTelefone(telefone: string): string | null {
  const digits = onlyDigits(telefone);
  if (digits.length >= 12 && digits.startsWith('55')) {
    return digits.slice(2, 4);
  }
  if (digits.length >= 10) {
    return digits.slice(0, 2);
  }
  return null;
}

export function inferirRegiaoPorTelefone(telefone: string): CoordenadasRegiao {
  const ddd = extrairDddTelefone(telefone);
  if (ddd && REGIOES_POR_DDD[ddd]) {
    return REGIOES_POR_DDD[ddd];
  }
  return REGIOES_POR_DDD['31'];
}

export function calcularDistanciaKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const r = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Number((r * c).toFixed(1));
}

function inferirSegmentoParceiro(
  parceiro: ParceiroRecebedor,
  empresaCrm?: CrmEmpresa
): string {
  if (empresaCrm?.segmento.trim()) {
    return empresaCrm.segmento.trim();
  }
  const nome = normalizarTexto(parceiro.razao_social);
  if (nome.includes('cafe') || nome.includes('emporio') || nome.includes('restaur')) {
    return 'Gastronomia & Conveniência';
  }
  if (nome.includes('saude') || nome.includes('clinica') || nome.includes('bem-estar')) {
    return 'Saúde & Bem-Estar';
  }
  if (nome.includes('viag') || nome.includes('turismo') || nome.includes('hotel')) {
    return 'Turismo & Benefícios';
  }
  if (nome.includes('consultoria') || nome.includes('serv')) {
    return 'Serviços & Consultoria';
  }
  return 'Comércio Parceiro';
}

function resolverCoordenadasParceiro(
  parceiro: ParceiroRecebedor,
  empresaCrm?: CrmEmpresa
): CoordenadasRegiao {
  if (empresaCrm?.cidade_uf.trim()) {
    const key = normalizarTexto(empresaCrm.cidade_uf);
    if (COORDENADAS_POR_CIDADE[key]) {
      return COORDENADAS_POR_CIDADE[key];
    }
    const base = inferirRegiaoPorTelefone(parceiro.contato);
    return { ...base, cidadeUf: empresaCrm.cidade_uf.trim() };
  }
  return inferirRegiaoPorTelefone(parceiro.contato);
}

// Pequeno deslocamento determinístico por código do parceiro dentro da mesma cidade
// para representar distância urbana realista quando ambos estão no mesmo município
function offsetUrbanoKm(codigoParceiro: string): number {
  const num = Number(codigoParceiro.replace(/\D/g, '')) || 1;
  return Number((1.1 + ((num * 7) % 5) * 0.8).toFixed(1));
}

export function gerarAlertasOportunidadesCliente(params: {
  cliente: ClientePagador;
  historico: Transacao[];
  parceiros: ParceiroRecebedor[];
  crmEmpresas: CrmEmpresa[];
  coordenadasUsuario?: { lat: number; lng: number } | null;
  regiaoSelecionada?: string | null;
}): OportunidadePontosAlerta[] {
  const {
    cliente,
    historico,
    parceiros,
    crmEmpresas,
    coordenadasUsuario,
    regiaoSelecionada,
  } = params;

  const regiaoPadraoCliente = inferirRegiaoPorTelefone(cliente.telefone);
  const regiaoReferencia =
    regiaoSelecionada &&
    REGIOES_DISPONIVEIS.find((r) => r.cidadeUf === regiaoSelecionada)
      ? REGIOES_DISPONIVEIS.find((r) => r.cidadeUf === regiaoSelecionada)!
      : regiaoPadraoCliente;

  const pontoOrigem = coordenadasUsuario ?? {
    lat: regiaoReferencia.lat,
    lng: regiaoReferencia.lng,
  };

  const aprovadas = historico.filter((t) => t.status === 'aprovada');
  const pontosAtuais = aprovadas.reduce((acc, t) => acc + t.pontos_comprados, 0);
  const fidelidade = calcularNivelFidelidade(pontosAtuais);

  const gastosPorParceiro = new Map<
    string,
    { qtd: number; valorTotal: number; ultimaData: Date | null }
  >();
  let somaProdutos = 0;
  let qtdProdutos = 0;
  let qtdComprasPontos = 0;

  for (const trx of aprovadas) {
    if (trx.finalidade === 'compra_pontos') {
      qtdComprasPontos += 1;
    } else {
      qtdProdutos += 1;
      somaProdutos += trx.valor_final;
    }

    const prev = gastosPorParceiro.get(trx.codigo_parceiro) ?? {
      qtd: 0,
      valorTotal: 0,
      ultimaData: null,
    };
    const ultimaData =
      !prev.ultimaData || (trx.data && trx.data > prev.ultimaData)
        ? trx.data
        : prev.ultimaData;
    gastosPorParceiro.set(trx.codigo_parceiro, {
      qtd: prev.qtd + 1,
      valorTotal: prev.valorTotal + trx.valor_final,
      ultimaData,
    });
  }

  const ticketMedioBase =
    qtdProdutos > 0
      ? Math.max(80, Math.min(800, Math.round(somaProdutos / qtdProdutos)))
      : 150;

  const alertas: OportunidadePontosAlerta[] = [];

  for (const parceiro of parceiros.filter((p) => p.ativo)) {
    const empresaCrm = crmEmpresas.find(
      (e) =>
        normalizarTexto(e.razao_social) === normalizarTexto(parceiro.razao_social) ||
        (onlyDigits(e.cnpj) && onlyDigits(e.cnpj) === onlyDigits(parceiro.cnpj))
    );

    const segmento = inferirSegmentoParceiro(parceiro, empresaCrm);
    const coordParceiro = resolverCoordenadasParceiro(parceiro, empresaCrm);

    const distanciaBruta = calcularDistanciaKm(
      pontoOrigem.lat,
      pontoOrigem.lng,
      coordParceiro.lat,
      coordParceiro.lng
    );
    const mesmaRegiao =
      normalizarTexto(coordParceiro.cidadeUf) ===
        normalizarTexto(regiaoReferencia.cidadeUf) || distanciaBruta <= 45;

    const distanciaKm =
      distanciaBruta < 1 ? offsetUrbanoKm(parceiro.codigo_parceiro) : distanciaBruta;

    const historicoParceiro = gastosPorParceiro.get(parceiro.codigo_parceiro);
    const jaComprouAqui = Boolean(historicoParceiro && historicoParceiro.qtd > 0);

    // Bônus progressivo combinando proximidade + taxa competitiva + nível VTXMais
    const bonusBaseParceiro = parceiro.taxa_pix <= 1 ? 20 : 12;
    const bonusProximidade = mesmaRegiao ? 15 : 5;
    const bonusNivel = fidelidade.nivelAtual.multiplicadorBonusPct;
    const bonusCampanhaPct = bonusBaseParceiro + bonusProximidade + bonusNivel;

    const valorReferencia =
      jaComprouAqui && historicoParceiro
        ? Math.max(ticketMedioBase, Math.round(historicoParceiro.valorTotal / historicoParceiro.qtd))
        : ticketMedioBase;

    const pontosExtrasEstimados = Math.max(
      40,
      Math.round((valorReferencia * bonusCampanhaPct) / 10)
    );

    let motivoHistorico = '';
    if (jaComprouAqui && historicoParceiro) {
      motivoHistorico = `Baseado em ${historicoParceiro.qtd} compra(s) anterior(es) neste parceiro · +${bonusCampanhaPct}% em pontos extras no Pix/cartão.`;
    } else if (mesmaRegiao && qtdComprasPontos > 0) {
      motivoHistorico = `Você já acumula pontos VTXMais e está próximo desta unidade (${coordParceiro.cidadeUf}) — ganhe bônus de 1ª compra presencial.`;
    } else if (mesmaRegiao) {
      motivoHistorico = `Parceiro próximo na sua região (${coordParceiro.cidadeUf}) compatível com seu ticket médio de R$ ${ticketMedioBase}.`;
    } else {
      motivoHistorico = `Rede nacional em ${coordParceiro.cidadeUf} com bônus extra para pagamentos via Pix (${parceiro.taxa_pix.toFixed(
        2
      ).replace('.', ',')}%).`;
    }

    let impactoFidelidade: string | null = null;
    let acaoSugerida: OportunidadePontosAlerta['acaoSugerida'] = 'pagar_parceiro';

    if (fidelidade.proximoNivel) {
      if (fidelidade.pontosFaltantes <= pontosExtrasEstimados) {
        impactoFidelidade = `Esta oportunidade cobre os ${fidelidade.pontosFaltantes.toLocaleString(
          'pt-BR'
        )} pts restantes para você subir ao nível ${fidelidade.proximoNivel.nome}.`;
      } else {
        impactoFidelidade = `Ajuda a abater os ${fidelidade.pontosFaltantes.toLocaleString(
          'pt-BR'
        )} pts para alcançar o nível ${fidelidade.proximoNivel.nome}.`;
      }
      if (qtdComprasPontos > 0 && !jaComprouAqui && fidelidade.pontosFaltantes <= 600) {
        acaoSugerida = 'comprar_pontos';
      }
    }

    const score =
      (mesmaRegiao ? 50 : 10) +
      (jaComprouAqui ? 35 : 15) +
      (parceiro.taxa_pix <= 1 ? 12 : 4) +
      Math.min(20, Math.round(pontosExtrasEstimados / 20));

    alertas.push({
      id: `ALT-${parceiro.codigo_parceiro}`,
      parceiro,
      cidadeUf: coordParceiro.cidadeUf,
      segmento,
      distanciaKm,
      mesmaRegiao,
      pontosExtrasEstimados,
      bonusCampanhaPct,
      motivoHistorico,
      impactoFidelidade,
      prioridade: mesmaRegiao || jaComprouAqui ? 'alta' : 'media',
      acaoSugerida,
      score,
    });
  }

  return alertas.sort((a, b) => b.score - a.score);
}
