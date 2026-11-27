export type NivelForcaSenha = 'vazia' | 'fraca' | 'media' | 'forte';

export interface RequisitosForcaSenha {
  minimoCaracteres: boolean;
  contemNumero: boolean;
  contemSimbolo: boolean;
}

export interface ResultadoForcaSenha {
  valida: boolean;
  nivel: NivelForcaSenha;
  rotulo: string;
  pontuacao: number;
  totalRequisitos: number;
  requisitos: RequisitosForcaSenha;
  pendencias: string[];
  mensagemErro: string | null;
}

export const MINIMO_CARACTERES_SENHA = 8;

/**
 * Valida a força da senha exigindo:
 * - mínimo de 8 caracteres
 * - pelo menos 1 número (0-9)
 * - pelo menos 1 símbolo (caractere especial não alfanumérico)
 */
export function validarForcaSenha(senha: string): ResultadoForcaSenha {
  const valor = senha.trim();

  const requisitos: RequisitosForcaSenha = {
    minimoCaracteres: valor.length >= MINIMO_CARACTERES_SENHA,
    contemNumero: /\d/.test(valor),
    contemSimbolo: /[^A-Za-z0-9\s]/.test(valor),
  };

  const pendencias: string[] = [];
  if (!requisitos.minimoCaracteres) {
    pendencias.push(`mínimo de ${MINIMO_CARACTERES_SENHA} caracteres`);
  }
  if (!requisitos.contemNumero) {
    pendencias.push('pelo menos 1 número');
  }
  if (!requisitos.contemSimbolo) {
    pendencias.push('pelo menos 1 símbolo (ex.: @, #, !, $, %)');
  }

  const pontuacao = [
    requisitos.minimoCaracteres,
    requisitos.contemNumero,
    requisitos.contemSimbolo,
  ].filter(Boolean).length;

  const valida = pontuacao === 3;

  let nivel: NivelForcaSenha = 'vazia';
  let rotulo = 'Não informada';

  if (valor.length === 0) {
    nivel = 'vazia';
    rotulo = 'Não informada';
  } else if (pontuacao <= 1) {
    nivel = 'fraca';
    rotulo = 'Fraca';
  } else if (pontuacao === 2) {
    nivel = 'media';
    rotulo = 'Média';
  } else {
    nivel = 'forte';
    rotulo = 'Forte';
  }

  const mensagemErro = valida
    ? null
    : `A senha não atende aos requisitos mínimos de segurança. Falta incluir: ${pendencias.join(', ')}.`;

  return {
    valida,
    nivel,
    rotulo,
    pontuacao,
    totalRequisitos: 3,
    requisitos,
    pendencias,
    mensagemErro,
  };
}
