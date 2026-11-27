import { CheckCircle2, Circle } from 'lucide-react';
import { validarForcaSenha } from '../utils/passwordStrength';

interface PasswordStrengthIndicatorProps {
  senha: string;
  labelPrefix?: string;
}

export function PasswordStrengthIndicator({
  senha,
  labelPrefix = 'Força da senha',
}: PasswordStrengthIndicatorProps) {
  const resultado = validarForcaSenha(senha);

  const barColors = {
    vazia: 'bg-slate-200',
    fraca: 'bg-red-600',
    media: 'bg-amber-500',
    forte: 'bg-emerald-600',
  } as const;

  const textColors = {
    vazia: 'text-slate-500',
    fraca: 'text-red-700',
    media: 'text-amber-700',
    forte: 'text-emerald-700',
  } as const;

  const itens = [
    {
      chave: 'len',
      ok: resultado.requisitos.minimoCaracteres,
      texto: 'Mínimo de 8 caracteres',
    },
    {
      chave: 'num',
      ok: resultado.requisitos.contemNumero,
      texto: 'Números (0-9)',
    },
    {
      chave: 'sym',
      ok: resultado.requisitos.contemSimbolo,
      texto: 'Símbolos (@, #, !, $...)',
    },
  ];

  return (
    <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="font-medium text-slate-600">{labelPrefix}</span>
        <span className={`font-semibold ${textColors[resultado.nivel]}`}>
          {resultado.rotulo}
        </span>
      </div>

      <div className="grid grid-cols-3 gap-1.5" aria-hidden="true">
        {[1, 2, 3].map((step) => {
          const ativo = resultado.pontuacao >= step;
          return (
            <div
              key={step}
              className={`h-1.5 rounded-full transition-colors ${
                ativo ? barColors[resultado.nivel] : 'bg-slate-200'
              }`}
            />
          );
        })}
      </div>

      <ul className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 text-[11px]">
        {itens.map((item) => (
          <li
            key={item.chave}
            className={`flex items-center gap-1.5 ${
              item.ok ? 'text-emerald-700 font-medium' : 'text-slate-500'
            }`}
          >
            {item.ok ? (
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            ) : (
              <Circle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            )}
            <span>{item.texto}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
