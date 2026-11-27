import { useState, type InputHTMLAttributes } from 'react';
import { Eye, EyeOff } from 'lucide-react';

interface PasswordInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  toggleShowLabel?: string;
  toggleHideLabel?: string;
  defaultVisible?: boolean;
}

export function PasswordInput({
  className = '',
  toggleShowLabel = 'Mostrar senha',
  toggleHideLabel = 'Ocultar senha',
  defaultVisible = false,
  disabled,
  ...props
}: PasswordInputProps) {
  const [visivel, setVisivel] = useState(defaultVisible);

  return (
    <div className="relative">
      <input
        {...props}
        disabled={disabled}
        type={visivel ? 'text' : 'password'}
        className={`${className} pr-10`.trim()}
      />
      <button
        type="button"
        disabled={disabled}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setVisivel((v) => !v);
        }}
        aria-label={visivel ? toggleHideLabel : toggleShowLabel}
        aria-pressed={visivel}
        title={visivel ? toggleHideLabel : toggleShowLabel}
        className="absolute inset-y-0 right-0 flex items-center justify-center w-10 text-slate-500 hover:text-slate-800 disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-700 rounded-r-lg transition-colors cursor-pointer"
      >
        {visivel ? (
          <EyeOff className="w-4 h-4" aria-hidden="true" />
        ) : (
          <Eye className="w-4 h-4" aria-hidden="true" />
        )}
      </button>
    </div>
  );
}
