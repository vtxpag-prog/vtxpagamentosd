import { Mail } from 'lucide-react';
import { INSTITUTIONAL_INFO } from '../data/landingData';
import { EMAIL_ATENDIMENTO_VORTEX } from '../services/contatoService';
import { BrandLogo } from './BrandLogo';

interface FooterProps {
  onOpenAccessModal: (target: 'cliente' | 'admin') => void;
}

export function Footer({ onOpenAccessModal }: FooterProps) {
  const footerMailtoHref = `mailto:${EMAIL_ATENDIMENTO_VORTEX}?subject=${encodeURIComponent(
    'Atendimento & Parcerias — Vortex Pagamentos & VTXMais'
  )}`;

  return (
    <footer className="bg-slate-950 text-slate-300">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 lg:py-16">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-8 pb-10 border-b border-slate-800">
          {/* Dados Institucionais e CNPJ */}
          <div className="md:col-span-5 space-y-2.5">
            <div className="inline-flex items-center gap-3">
              <BrandLogo sizeClass="w-9 h-9" />
              <p className="font-display text-lg font-bold text-white tracking-tight">
                {INSTITUTIONAL_INFO.brandName}
              </p>
            </div>
            <div className="text-sm text-slate-300 space-y-0.5 leading-relaxed">
              <p className="font-semibold text-white">{INSTITUTIONAL_INFO.razaoSocial}</p>
              <p>{INSTITUTIONAL_INFO.enderecoLinha1}</p>
              <p>{INSTITUTIONAL_INFO.enderecoLinha2}</p>
              <p className="tabular-nums">{INSTITUTIONAL_INFO.enderecoLinha3}</p>
            </div>
            <p className="font-mono text-xs text-slate-300 tabular-nums pt-1">
              CNPJ {INSTITUTIONAL_INFO.cnpj}
            </p>
          </div>

          {/* Contato */}
          <div className="md:col-span-4 space-y-2.5 text-sm">
            <p className="font-display font-semibold text-white">Contato</p>
            <p>
              <a
                href={footerMailtoHref}
                className="text-slate-300 hover:text-white hover:underline underline-offset-4 transition-colors font-mono text-xs sm:text-sm"
              >
                {EMAIL_ATENDIMENTO_VORTEX}
              </a>
            </p>
            <p className="text-slate-400 tabular-nums">
              Central: {INSTITUTIONAL_INFO.telefone}
            </p>
            <p className="text-slate-400 tabular-nums">
              WhatsApp: {INSTITUTIONAL_INFO.whatsappDisplay}
            </p>
            <div className="pt-1.5">
              <a
                href={footerMailtoHref}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-600 rounded-lg transition-colors"
              >
                <Mail className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Enviar e-mail para contato</span>
              </a>
            </div>
          </div>

          {/* Acesso do Cliente e Painel Administrativo */}
          <div className="md:col-span-3 space-y-2.5 text-sm">
            <p className="font-display font-semibold text-white">Acessos do Sistema</p>
            <ul className="space-y-2">
              <li>
                <button
                  type="button"
                  onClick={() => onOpenAccessModal('cliente')}
                  className="text-slate-300 hover:text-white hover:underline underline-offset-4 transition-colors cursor-pointer text-left"
                >
                  Acesso do Cliente (Código VTX)
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => onOpenAccessModal('admin')}
                  className="text-slate-300 hover:text-white hover:underline underline-offset-4 transition-colors cursor-pointer text-left"
                >
                  Painel Administrativo & CRM
                </button>
              </li>
              <li>
                <a
                  href="#pagamentos"
                  className="text-slate-400 hover:text-white hover:underline underline-offset-4 transition-colors"
                >
                  Formas de Pagamento
                </a>
              </li>
            </ul>
          </div>
        </div>

        <div className="pt-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-xs text-slate-500">
          <p>
            © {new Date().getFullYear()} {INSTITUTIONAL_INFO.brandName}. Todos os
            direitos reservados.
          </p>
          <p>
            {INSTITUTIONAL_INFO.razaoSocial} · CNPJ {INSTITUTIONAL_INFO.cnpj}
          </p>
        </div>
      </div>
    </footer>
  );
}
