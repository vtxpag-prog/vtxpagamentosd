import { useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Award,
  Check,
  CheckCircle2,
  Copy,
  ImagePlus,
  Percent,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  Users,
} from 'lucide-react';
import { atualizarConfiguracoesParceiro } from '../services/adminService';
import { ValidationError, type ClientePagador } from '../services/clientesService';
import {
  DEFAULT_TAXA_CONVERSAO_PONTOS,
  DEFAULT_VORTEX_TAXAS,
  type ParceiroRecebedor,
} from '../services/pagamentosService';
import { PartnerLogoBadge } from './PartnerLogoBadge';

interface AdminPartnerSettingsSectionProps {
  parceiros: ParceiroRecebedor[];
  clientes: ClientePagador[];
  parceiroInicialCodigo?: string | null;
  onRefresh: () => Promise<void>;
}

const CONVERSAO_PRESETS = [1, 1.5, 2, 3, 5];

function isTaxaPadraoVortex(p: ParceiroRecebedor): boolean {
  return (
    Math.abs(p.taxa_credito - DEFAULT_VORTEX_TAXAS.credito) < 0.001 &&
    Math.abs(p.taxa_debito - DEFAULT_VORTEX_TAXAS.debito) < 0.001 &&
    Math.abs(p.taxa_pix - DEFAULT_VORTEX_TAXAS.pix) < 0.001
  );
}

async function compressLogoFileToDataUrl(file: File): Promise<string> {
  if (!/^image\/(png|jpeg|jpg|webp)$/i.test(file.type)) {
    throw new ValidationError('Selecione uma imagem PNG, JPG ou WebP.');
  }
  if (file.size > 5 * 1024 * 1024) {
    throw new ValidationError('O arquivo de logo deve ter no máximo 5 MB.');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new ValidationError('Não foi possível ler a imagem selecionada.'));
      el.src = objectUrl;
    });

    const maxSide = 180;
    const scale = Math.min(1, maxSide / Math.max(img.width || 1, img.height || 1));
    const width = Math.max(1, Math.round((img.width || maxSide) * scale));
    const height = Math.max(1, Math.round((img.height || maxSide) * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new ValidationError('Navegador sem suporte para processamento de imagem.');
    }
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    const webpUrl = canvas.toDataURL('image/webp', 0.85);
    if (webpUrl.startsWith('data:image/webp') && webpUrl.length <= 42000) {
      return webpUrl;
    }
    const pngUrl = canvas.toDataURL('image/png');
    if (pngUrl.length <= 42000) {
      return pngUrl;
    }
    const jpgUrl = canvas.toDataURL('image/jpeg', 0.8);
    if (jpgUrl.length <= 42000) {
      return jpgUrl;
    }
    throw new ValidationError(
      'Mesmo após compactação, a imagem excedeu 42 KB. Utilize um arquivo mais simples ou link HTTPS.'
    );
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function AdminPartnerSettingsSection({
  parceiros,
  clientes,
  parceiroInicialCodigo,
  onRefresh,
}: AdminPartnerSettingsSectionProps) {
  const [busca, setBusca] = useState('');
  const [filtroTipo, setFiltroTipo] = useState<'todos' | 'personalizado' | 'padrao'>('todos');
  const [selectedCode, setSelectedCode] = useState<string>('');

  // Campos de edição do parceiro selecionado
  const [logoUrl, setLogoUrl] = useState('');
  const [nomePrograma, setNomePrograma] = useState('');
  const [taxaConversao, setTaxaConversao] = useState('1');
  const [taxaCredito, setTaxaCredito] = useState(String(DEFAULT_VORTEX_TAXAS.credito));
  const [taxaDebito, setTaxaDebito] = useState(String(DEFAULT_VORTEX_TAXAS.debito));
  const [taxaPix, setTaxaPix] = useState(String(DEFAULT_VORTEX_TAXAS.pix));

  const [processandoLogo, setProcessandoLogo] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [sucesso, setSucesso] = useState<string | null>(null);
  const [linkCopiado, setLinkCopiado] = useState(false);

  const clientesPorParceiro = useMemo(() => {
    const map = new Map<string, ClientePagador[]>();
    for (const c of clientes) {
      if (!c.codigo_parceiro_indicador) continue;
      const list = map.get(c.codigo_parceiro_indicador) ?? [];
      list.push(c);
      map.set(c.codigo_parceiro_indicador, list);
    }
    return map;
  }, [clientes]);

  const parceirosFiltrados = useMemo(() => {
    const q = busca.trim().toLowerCase();
    return parceiros.filter((p) => {
      if (q) {
        const match =
          p.codigo_parceiro.toLowerCase().includes(q) ||
          p.razao_social.toLowerCase().includes(q) ||
          p.nome_programa_pontos.toLowerCase().includes(q) ||
          p.cnpj.toLowerCase().includes(q);
        if (!match) return false;
      }
      const personalizado =
        !isTaxaPadraoVortex(p) ||
        p.taxa_conversao_pontos !== DEFAULT_TAXA_CONVERSAO_PONTOS ||
        Boolean(p.logo_url) ||
        Boolean(p.nome_programa_pontos);
      if (filtroTipo === 'personalizado' && !personalizado) return false;
      if (filtroTipo === 'padrao' && personalizado) return false;
      return true;
    });
  }, [parceiros, busca, filtroTipo]);

  useEffect(() => {
    if (parceiroInicialCodigo && parceiros.some((p) => p.codigo_parceiro === parceiroInicialCodigo)) {
      setSelectedCode(parceiroInicialCodigo);
      return;
    }
    if (!selectedCode && parceiros.length > 0) {
      setSelectedCode(parceiros[0].codigo_parceiro);
    } else if (selectedCode && !parceiros.some((p) => p.codigo_parceiro === selectedCode)) {
      setSelectedCode(parceiros[0]?.codigo_parceiro ?? '');
    }
  }, [parceiros, parceiroInicialCodigo, selectedCode]);

  const parceiroSelecionado = useMemo(
    () => parceiros.find((p) => p.codigo_parceiro === selectedCode) ?? null,
    [parceiros, selectedCode]
  );

  useEffect(() => {
    if (!parceiroSelecionado) return;
    setLogoUrl(parceiroSelecionado.logo_url ?? '');
    setNomePrograma(parceiroSelecionado.nome_programa_pontos ?? '');
    setTaxaConversao(String(parceiroSelecionado.taxa_conversao_pontos ?? DEFAULT_TAXA_CONVERSAO_PONTOS));
    setTaxaCredito(String(parceiroSelecionado.taxa_credito ?? DEFAULT_VORTEX_TAXAS.credito));
    setTaxaDebito(String(parceiroSelecionado.taxa_debito ?? DEFAULT_VORTEX_TAXAS.debito));
    setTaxaPix(String(parceiroSelecionado.taxa_pix ?? DEFAULT_VORTEX_TAXAS.pix));
    setErro(null);
    setSucesso(null);
    setLinkCopiado(false);
  }, [parceiroSelecionado]);

  const handleUploadLogo = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErro(null);
    setSucesso(null);
    setProcessandoLogo(true);
    try {
      const dataUrl = await compressLogoFileToDataUrl(file);
      setLogoUrl(dataUrl);
    } catch (err) {
      setErro(
        err instanceof ValidationError
          ? err.message
          : 'Não foi possível processar a imagem do logo.'
      );
    } finally {
      setProcessandoLogo(false);
      e.target.value = '';
    }
  };

  const handleRestaurarTaxasPadrao = () => {
    setTaxaCredito(String(DEFAULT_VORTEX_TAXAS.credito));
    setTaxaDebito(String(DEFAULT_VORTEX_TAXAS.debito));
    setTaxaPix(String(DEFAULT_VORTEX_TAXAS.pix));
    setSucesso(null);
  };

  const handleSalvar = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!parceiroSelecionado) return;
    setErro(null);
    setSucesso(null);
    setSalvando(true);

    const conversaoNum = Number(taxaConversao.replace(',', '.'));
    const creditoNum = Number(taxaCredito.replace(',', '.'));
    const debitoNum = Number(taxaDebito.replace(',', '.'));
    const pixNum = Number(taxaPix.replace(',', '.'));

    try {
      await atualizarConfiguracoesParceiro(parceiroSelecionado.codigo_parceiro, {
        logo_url: logoUrl,
        nome_programa_pontos: nomePrograma,
        taxa_conversao_pontos: conversaoNum,
        taxa_credito: creditoNum,
        taxa_debito: debitoNum,
        taxa_pix: pixNum,
      });
      await onRefresh();
      setSucesso(
        `Configurações de ${parceiroSelecionado.razao_social} (${parceiroSelecionado.codigo_parceiro}) salvas com sucesso.`
      );
    } catch (err) {
      setErro(
        err instanceof ValidationError
          ? err.message
          : 'Não foi possível salvar as configurações deste parceiro.'
      );
    } finally {
      setSalvando(false);
    }
  };

  const handleCopiarLinkIndicador = async () => {
    if (!parceiroSelecionado || typeof window === 'undefined') return;
    const url = `${window.location.origin}/?parceiro=${parceiroSelecionado.codigo_parceiro}`;
    try {
      await navigator.clipboard.writeText(url);
      setLinkCopiado(true);
      setTimeout(() => setLinkCopiado(false), 2500);
    } catch {
      setLinkCopiado(false);
    }
  };

  const conversaoPreview = Number(taxaConversao.replace(',', '.'));
  const pontosSimulados100 =
    Number.isFinite(conversaoPreview) && conversaoPreview >= 0.1
      ? Math.round(100 * conversaoPreview)
      : 100;

  const clientesVinculados = parceiroSelecionado
    ? clientesPorParceiro.get(parceiroSelecionado.codigo_parceiro) ?? []
    : [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900">
            Configurações de Parceiros · Programa VTXMais & Taxas Vortex
          </h1>
          <p className="text-sm text-slate-600">
            Personalize logo do programa de pontos, taxa de conversão de pontos por empresa e
            taxas Vortex individuais aplicadas aos clientes identificados pelo código indicador.
          </p>
        </div>

        <div className="bg-slate-900 text-white px-4 py-2.5 rounded-lg text-xs font-mono tabular-nums shrink-0">
          Padrão Vortex: Crédito {DEFAULT_VORTEX_TAXAS.credito.toFixed(1).replace('.', ',')}% ·
          Débito {DEFAULT_VORTEX_TAXAS.debito.toFixed(1).replace('.', ',')}% · Pix{' '}
          {DEFAULT_VORTEX_TAXAS.pix.toFixed(1).replace('.', ',')}%
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Lista de Parceiros */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-4 space-y-4">
          <div className="space-y-3">
            <div className="relative">
              <Search
                className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"
                aria-hidden="true"
              />
              <input
                type="text"
                value={busca}
                onChange={(e) => setBusca(e.target.value)}
                placeholder="Buscar parceiro, código ou CNPJ..."
                className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
              />
            </div>

            <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg">
              {(
                [
                  { id: 'todos', label: 'Todos' },
                  { id: 'personalizado', label: 'Personalizados' },
                  { id: 'padrao', label: 'Taxa padrão' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFiltroTipo(tab.id)}
                  className={`py-1.5 px-2 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                    filtroTipo === tab.id
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="divide-y divide-slate-100 border-t border-slate-100 max-h-[560px] overflow-y-auto">
            {parceirosFiltrados.length === 0 ? (
              <p className="py-8 text-center text-xs text-slate-500">
                Nenhum parceiro encontrado para o filtro aplicado.
              </p>
            ) : (
              parceirosFiltrados.map((p) => {
                const selecionado = p.codigo_parceiro === selectedCode;
                const qtdClientes = clientesPorParceiro.get(p.codigo_parceiro)?.length ?? 0;
                const padrao = isTaxaPadraoVortex(p);
                return (
                  <button
                    key={p.codigo_parceiro}
                    type="button"
                    onClick={() => setSelectedCode(p.codigo_parceiro)}
                    className={`w-full text-left py-3 px-3 flex items-start gap-3 transition-colors cursor-pointer ${
                      selecionado
                        ? 'bg-blue-50/80'
                        : 'hover:bg-slate-50'
                    }`}
                  >
                    <PartnerLogoBadge
                      logoUrl={p.logo_url}
                      razaoSocial={p.razao_social}
                      codigoParceiro={p.codigo_parceiro}
                      sizeClass="w-10 h-10"
                    />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-bold text-blue-700">
                          {p.codigo_parceiro}
                        </span>
                        <span
                          className={`text-[11px] font-semibold ${
                            p.ativo ? 'text-emerald-700' : 'text-slate-400'
                          }`}
                        >
                          {p.ativo ? 'Ativo' : 'Inativo'}
                        </span>
                      </div>
                      <p className="text-sm font-semibold text-slate-900 truncate">
                        {p.razao_social}
                      </p>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-600 font-mono tabular-nums">
                        <span>
                          Vortex: {p.taxa_credito.toFixed(1)}% / {p.taxa_debito.toFixed(1)}% /{' '}
                          {p.taxa_pix.toFixed(1)}%
                          {padrao ? ' (padrão)' : ' (custom)'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 font-mono tabular-nums">
                        <span>{p.taxa_conversao_pontos} pts/R$ 1</span>
                        <span>{qtdClientes} cliente(s) indicado(s)</span>
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Painel de Edição do Parceiro Selecionado */}
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-6">
          {!parceiroSelecionado ? (
            <div className="py-12 text-center space-y-2">
              <p className="text-sm font-semibold text-slate-900">
                Selecione um parceiro na lista ao lado
              </p>
              <p className="text-xs text-slate-500">
                Você poderá definir logo exclusivo, conversão de pontos VTXMais e taxas Vortex
                personalizadas.
              </p>
            </div>
          ) : (
            <form onSubmit={handleSalvar} className="space-y-6">
              {/* Cabeçalho da empresa */}
              <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-200">
                <div className="flex items-center gap-3.5 min-w-0">
                  <PartnerLogoBadge
                    logoUrl={logoUrl}
                    razaoSocial={parceiroSelecionado.razao_social}
                    codigoParceiro={parceiroSelecionado.codigo_parceiro}
                    sizeClass="w-12 h-12"
                  />
                  <div className="min-w-0">
                    <p className="font-mono text-xs font-bold text-blue-700">
                      {parceiroSelecionado.codigo_parceiro} · CNPJ {parceiroSelecionado.cnpj}
                    </p>
                    <h2 className="font-display text-lg font-bold text-slate-900 truncate">
                      {parceiroSelecionado.razao_social}
                    </h2>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => void handleCopiarLinkIndicador()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-lg transition-colors cursor-pointer shrink-0"
                >
                  {linkCopiado ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />
                      <span>Link indicador copiado</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Copiar link indicador</span>
                    </>
                  )}
                </button>
              </div>

              {erro && (
                <div
                  role="alert"
                  className="p-3.5 text-sm font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg"
                >
                  {erro}
                </div>
              )}

              {sucesso && (
                <div
                  role="status"
                  className="p-3.5 text-sm font-medium text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-lg flex items-center gap-2"
                >
                  <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" aria-hidden="true" />
                  <span>{sucesso}</span>
                </div>
              )}

              {/* 1. Identidade Visual do Programa de Pontos */}
              <section className="space-y-4">
                <div className="flex items-center gap-2 text-slate-900">
                  <ImagePlus className="w-4 h-4 text-blue-700" aria-hidden="true" />
                  <h3 className="font-display text-sm font-bold">
                    1. Logo Personalizado & Identidade do Programa de Pontos
                  </h3>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-center bg-slate-50 border border-slate-200 rounded-lg p-4">
                  <div className="sm:col-span-3 flex flex-col items-center gap-2">
                    <PartnerLogoBadge
                      logoUrl={logoUrl}
                      razaoSocial={parceiroSelecionado.razao_social}
                      codigoParceiro={parceiroSelecionado.codigo_parceiro}
                      sizeClass="w-16 h-16"
                    />
                    <span className="text-[11px] text-slate-500 text-center">
                      Prévia no VTXMais
                    </span>
                  </div>

                  <div className="sm:col-span-9 space-y-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer transition-colors">
                        <ImagePlus className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{processandoLogo ? 'Processando...' : 'Enviar imagem (PNG/JPG/WebP)'}</span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          onChange={(e) => void handleUploadLogo(e)}
                          disabled={processandoLogo}
                          className="sr-only"
                        />
                      </label>

                      {logoUrl && (
                        <button
                          type="button"
                          onClick={() => setLogoUrl('')}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50 border border-red-200 rounded-lg cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Remover logo</span>
                        </button>
                      )}
                    </div>

                    <label className="block space-y-1">
                      <span className="text-[11px] font-semibold text-slate-600">
                        Ou informe uma URL HTTPS externa do logo
                      </span>
                      <input
                        type="url"
                        value={logoUrl.startsWith('data:image/') ? '' : logoUrl}
                        onChange={(e) => setLogoUrl(e.target.value)}
                        placeholder={
                          logoUrl.startsWith('data:image/')
                            ? 'Logo carregado via arquivo (clique em Remover logo para trocar por URL)'
                            : 'https://empresa.com.br/logo.png'
                        }
                        className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                      />
                    </label>
                  </div>
                </div>

                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-slate-700">
                    Nome personalizado do programa de pontos (opcional)
                  </span>
                  <input
                    type="text"
                    maxLength={80}
                    value={nomePrograma}
                    onChange={(e) => setNomePrograma(e.target.value)}
                    placeholder={`Ex.: ${parceiroSelecionado.razao_social} · Clube VTXMais`}
                    className="w-full px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                  />
                </label>
              </section>

              {/* 2. Taxa de Conversão de Pontos Personalizada */}
              <section className="space-y-3 pt-4 border-t border-slate-200">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-slate-900">
                    <Award className="w-4 h-4 text-blue-700" aria-hidden="true" />
                    <h3 className="font-display text-sm font-bold">
                      2. Taxa de Conversão de Pontos por Empresa
                    </h3>
                  </div>
                  <span className="font-mono text-xs font-semibold text-blue-700 tabular-nums">
                    R$ 100,00 = {pontosSimulados100.toLocaleString('pt-BR')} pts
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                  <label className="sm:col-span-5 block space-y-1">
                    <span className="text-xs font-semibold text-slate-700">
                      Pontos por R$ 1,00 (multiplicador)
                    </span>
                    <input
                      type="number"
                      step="0.1"
                      min="0.1"
                      max="1000"
                      required
                      value={taxaConversao}
                      onChange={(e) => setTaxaConversao(e.target.value)}
                      className="w-full px-3.5 py-2 text-sm font-mono font-bold tabular-nums bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                    />
                  </label>

                  <div className="sm:col-span-7 flex flex-wrap gap-1.5">
                    {CONVERSAO_PRESETS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setTaxaConversao(String(preset))}
                        className={`px-2.5 py-2 text-xs font-mono font-semibold rounded-lg border cursor-pointer transition-colors tabular-nums ${
                          Number(taxaConversao.replace(',', '.')) === preset
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {String(preset).replace('.', ',')}x
                      </button>
                    ))}
                  </div>
                </div>
                <p className="text-xs text-slate-500">
                  Define quantos pontos VTXMais os clientes ganham por cada R$ 1,00 pago nesta
                  empresa ou em pacotes adquiridos por clientes vinculados a ela.
                </p>
              </section>

              {/* 3. Taxa Vortex Personalizada por Parceiro */}
              <section className="space-y-3 pt-4 border-t border-slate-200">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-slate-900">
                    <Percent className="w-4 h-4 text-blue-700" aria-hidden="true" />
                    <h3 className="font-display text-sm font-bold">
                      3. Taxa Vortex Aplicada aos Clientes deste Parceiro
                    </h3>
                  </div>

                  <button
                    type="button"
                    onClick={handleRestaurarTaxasPadrao}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" aria-hidden="true" />
                    <span>Restaurar padrão (3,5% / 3,5% / 2,5%)</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <label className="block space-y-1">
                    <span className="text-xs font-semibold text-slate-700">
                      Taxa Crédito (%)
                    </span>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      max="30"
                      required
                      value={taxaCredito}
                      onChange={(e) => setTaxaCredito(e.target.value)}
                      className="w-full px-3.5 py-2 text-sm font-mono font-bold tabular-nums bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                    />
                  </label>

                  <label className="block space-y-1">
                    <span className="text-xs font-semibold text-slate-700">
                      Taxa Débito (%)
                    </span>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      max="30"
                      required
                      value={taxaDebito}
                      onChange={(e) => setTaxaDebito(e.target.value)}
                      className="w-full px-3.5 py-2 text-sm font-mono font-bold tabular-nums bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                    />
                  </label>

                  <label className="block space-y-1">
                    <span className="text-xs font-semibold text-slate-700">
                      Taxa Pix (%)
                    </span>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      max="30"
                      required
                      value={taxaPix}
                      onChange={(e) => setTaxaPix(e.target.value)}
                      className="w-full px-3.5 py-2 text-sm font-mono font-bold tabular-nums bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                    />
                  </label>
                </div>

                <div className="bg-blue-50 border border-blue-200 rounded-lg p-3 text-xs text-slate-800 flex items-start gap-2.5">
                  <Sparkles className="w-4 h-4 text-blue-700 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>
                    Sempre que um cliente se identificar com o código indicador{' '}
                    <strong className="font-mono text-blue-900">
                      {parceiroSelecionado.codigo_parceiro}
                    </strong>
                    , estas taxas substituem automaticamente o padrão Vortex (3,5% Crédito · 3,5%
                    Débito · 2,5% Pix) em compras e pagamentos no portal.
                  </span>
                </div>
              </section>

              {/* Clientes vinculados por código indicador */}
              <section className="space-y-2.5 pt-4 border-t border-slate-200">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-slate-800 inline-flex items-center gap-1.5">
                    <Users className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                    Clientes identificados por {parceiroSelecionado.codigo_parceiro}
                  </span>
                  <span className="font-mono text-slate-600 tabular-nums">
                    {clientesVinculados.length} cliente(s)
                  </span>
                </div>

                {clientesVinculados.length === 0 ? (
                  <p className="text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2.5">
                    Nenhum cliente vinculado ainda a {parceiroSelecionado.codigo_parceiro}. Os
                    clientes podem informar este código no cadastro ou serem vinculados na aba B ·
                    Clientes Pagadores.
                  </p>
                ) : (
                  <div className="bg-slate-50 border border-slate-200 rounded-lg divide-y divide-slate-200 max-h-36 overflow-y-auto">
                    {clientesVinculados.map((c) => (
                      <div
                        key={c.codigo_usuario}
                        className="px-3.5 py-2 flex items-center justify-between gap-3 text-xs"
                      >
                        <span className="font-semibold text-slate-900 truncate">
                          {c.nome}
                        </span>
                        <span className="font-mono text-blue-700 shrink-0">
                          {c.codigo_usuario}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <div className="pt-2 flex justify-end">
                <button
                  type="submit"
                  disabled={salvando}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                  <span>{salvando ? 'Salvando configurações...' : 'Salvar configurações do parceiro'}</span>
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
