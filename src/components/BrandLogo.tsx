export const VORTEX_LOGO_SRC =
  '/assets/aistudio/Gemini_Generated_Image_qbjv2cqbjv2cqbjv_e5ebcb25.png';

interface BrandLogoProps {
  sizeClass?: string;
  alt?: string;
  className?: string;
}

export function BrandLogo({
  sizeClass = 'w-9 h-9',
  alt = 'Logomarca Vortex Pagamentos',
  className = '',
}: BrandLogoProps) {
  return (
    <img
      src={VORTEX_LOGO_SRC}
      alt={alt}
      className={`${sizeClass} rounded-lg object-contain bg-white/95 p-0.5 shrink-0 ${className}`}
    />
  );
}
