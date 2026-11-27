import { useEffect, useState } from 'react';
import QRCode from 'qrcode';

interface PixQrCodeProps {
  payload: string;
  qrCodeDataUrl?: string;
  size?: number;
  expired?: boolean;
}

export function PixQrCode({
  payload,
  qrCodeDataUrl,
  size = 208,
  expired = false,
}: PixQrCodeProps) {
  const [dataUrl, setDataUrl] = useState<string>(qrCodeDataUrl ?? '');

  useEffect(() => {
    if (qrCodeDataUrl) {
      setDataUrl(qrCodeDataUrl);
      return;
    }

    let cancelled = false;
    if (!payload) {
      setDataUrl('');
      return;
    }

    void QRCode.toDataURL(payload, {
      width: size * 2,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#0F172A',
        light: '#FFFFFF',
      },
    })
      .then((url) => {
        if (!cancelled) setDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setDataUrl('');
      });

    return () => {
      cancelled = true;
    };
  }, [payload, qrCodeDataUrl, size]);

  return (
    <div
      className={`inline-flex items-center justify-center p-3 bg-white border border-slate-200 rounded-xl ${
        expired ? 'opacity-40 grayscale' : ''
      }`}
    >
      {dataUrl ? (
        <img
          src={dataUrl}
          width={size}
          height={size}
          alt="QR Code Pix dinâmico padrão EMV para pagamento instantâneo"
          className="block rounded-md"
        />
      ) : (
        <div
          style={{ width: size, height: size }}
          className="flex items-center justify-center bg-slate-50 text-xs font-medium text-slate-500 rounded-md"
        >
          Gerando QR Code...
        </div>
      )}
    </div>
  );
}
