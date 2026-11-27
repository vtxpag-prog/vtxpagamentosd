import { useEffect, useState } from 'react';

interface PartnerLogoBadgeProps {
  logoUrl?: string | null;
  razaoSocial: string;
  codigoParceiro?: string;
  sizeClass?: string;
}

function getInitials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'VX';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ''}${parts[1][0] ?? ''}`.toUpperCase();
}

function isSafeLogoSrc(raw?: string | null): raw is string {
  if (!raw) return false;
  const trimmed = raw.trim();
  return (
    /^https:\/\/[^\s<>"']+$/i.test(trimmed) ||
    /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)
  );
}

export function PartnerLogoBadge({
  logoUrl,
  razaoSocial,
  codigoParceiro,
  sizeClass = 'w-10 h-10',
}: PartnerLogoBadgeProps) {
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [logoUrl]);

  const safeSrc = isSafeLogoSrc(logoUrl) ? logoUrl.trim() : null;

  if (safeSrc && !imgError) {
    return (
      <div
        className={`${sizeClass} rounded-lg border border-slate-200 bg-white overflow-hidden flex items-center justify-center shrink-0`}
      >
        <img
          src={safeSrc}
          alt={`Logo ${razaoSocial}`}
          referrerPolicy="no-referrer"
          onError={() => setImgError(true)}
          className="w-full h-full object-contain p-1"
        />
      </div>
    );
  }

  return (
    <div
      title={codigoParceiro ? `${codigoParceiro} · ${razaoSocial}` : razaoSocial}
      className={`${sizeClass} rounded-lg border border-slate-200 bg-slate-900 text-white font-display font-bold text-xs flex items-center justify-center shrink-0 select-none`}
    >
      {getInitials(razaoSocial)}
    </div>
  );
}
