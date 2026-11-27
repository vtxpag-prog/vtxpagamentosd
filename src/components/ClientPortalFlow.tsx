import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  Copy,
  KeyRound,
  LogOut,
  MessageCircle,
  UserPlus,
} from 'lucide-react';
import {
  acessarPorCodigoVtx,
  cadastrarClientePagador,
  type ClientePagador,
  ValidationError,
} from '../services/clientesService';
import {
  buscarParceiroPorCodigo,
  type ParceiroRecebedor,
} from '../services/pagamentosService';
import {
  formatCpfCnpj,
  formatFirestoreDate,
  formatPhoneBR,
  onlyDigits,
} from '../utils/formatters';
import { BrandLogo } from './BrandLogo';
import { PartnerLogoBadge } from './PartnerLogoBadge';
import { PaymentPortalSection } from './PaymentPortalSection';
import { PushNotificationsWidget } from './PushNotificationsWidget';

interface ClientPortalFlowProps {
  onBackToHome: () => void;
}

type PortalView = 'escolha' | 'cadastro' | 'confirmacao' | 'retorno' | 'identificado';

export function ClientPortalFlow({ onBackToHome }: ClientPortalFlowProps) {
  const [view, setView] = useState<PortalView>('escolha');
  const [clienteAtivo, setClienteAtivo] = useState<ClientePagador | null>(null);

  // Estado do formulário de cadastro
  const [nome, setNome] = useState('');
  const [cpfCnpj, setCpfCnpj] = useState('');
  const [email, setEmail] = useState('');
  const [telefone, setTelefone] = useState('');
  const [codigoIndicador, setCodigoIndicador] = useState('');
  const [parceiroIndicadorPreview, setParceiroIndicadorPreview] =
    useState<ParceiroRecebedor | null>(null);
  const [validandoIndicador, setValidandoIndicador] = useState(false);
  const [cadastroErro, setCadastroErro] = useState<string | null>(null);
  const [salvandoCadastro, setSalvandoCadastro] = useState(false);

  // Parceiro indicador do cliente logado
  const [parceiroIndicadorAtivo, setParceiroIndicadorAtivo] =
    useState<ParceiroRecebedor | null>(null);

  // Estado da tela de retorno
  const [codigoInput, setCodigoInput] = useState('');
  const [retornoErro, setRetornoErro] = useState<string | null>(null);
  const [validandoCodigo, setValidandoCodigo] = useState(false);

  // Estado de cópia
  const [copiado, setCopiado] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const paramParceiro =
      params.get('parceiro') || params.get('indicador') || params.get('ref') || '';
    if (!paramParceiro.trim()) return;
    const code = paramParceiro.trim().toUpperCase();
    setCodigoIndicador(code);
    void buscarParceiroPorCodigo(code)
      .then((parceiro) => setParceiroIndicadorPreview(parceiro))
      .catch(() => setParceiroIndicadorPreview(null));
  }, []);

  useEffect(() => {
    const code = clienteAtivo?.codigo_parceiro_indicador?.trim() ?? '';
    if (!code) {
      setParceiroIndicadorAtivo(null);
      return;
    }
    let cancelled = false;
    void buscarParceiroPorCodigo(code)
      .then((parceiro) => {
        if (!cancelled) setParceiroIndicadorAtivo(parceiro);
      })
      .catch(() => {
        if (!cancelled) setParceiroIndicadorAtivo(null);
      });
    return () => {
      cancelled = true;
    };
  }, [clienteAtivo?.codigo_parceiro_indicador]);

  const handleVerificarIndicadorPreview = async () => {
    setCadastroErro(null);
    if (!codigoIndicador.trim()) {
      setParceiroIndicadorPreview(null);
      return;
    }
    setValidandoIndicador(true);
    try {
      const parceiro = await buscarParceiroPorCodigo(codigoIndicador);
      setCodigoIndicador(parceiro.codigo_parceiro);
      setParceiroIndicadorPreview(parceiro);
    } catch (error) {
      setParceiroIndicadorPreview(null);
      setCadastroErro(
        error instanceof ValidationError
          ? error.message
          : 'Código de parceiro indicador não localizado.'
      );
    } finally {
      setValidandoIndicador(false);
    }
  };

  const handleSubmitCadastro = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setCadastroErro(null);

    if (!nome.trim() || !cpfCnpj.trim() || !email.trim() || !telefone.trim()) {
      setCadastroErro('Preencha todos os campos obrigatórios marcados com *.');
      return;
    }

    setSalvandoCadastro(true);
    try {
      const novoCliente = await cadastrarClientePagador({
        nome,
        cpf_cnpj: cpfCnpj,
        email,
        telefone,
        codigo_parceiro_indicador: codigoIndicador,
      });
      setClienteAtivo(novoCliente);
      setView('confirmacao');
    } catch (error) {
      if (error instanceof ValidationError) {
        setCadastroErro(error.message);
      } else {
        setCadastroErro(
          'Não foi possível concluir o cadastro agora. Verifique os dados e tente novamente.'
        );
      }
    } finally {
      setSalvandoCadastro(false);
    }
  };

  const handleSubmitRetorno = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setRetornoErro(null);

    if (!codigoInput.trim()) {
      setRetornoErro('Digite seu código VTX para acessar.');
      return;
    }

    setValidandoCodigo(true);
    try {
      const cliente = await acessarPorCodigoVtx(codigoInput);
      setClienteAtivo(cliente);
      setView('identificado');
    } catch (error) {
      if (error instanceof ValidationError) {
        setRetornoErro(error.message);
      } else {
        setRetornoErro('Falha ao validar o código VTX. Tente novamente.');
      }
    } finally {
      setValidandoCodigo(false);
    }
  };

  const handleCopyCode = async () => {
    if (!clienteAtivo) return;
    try {
      await navigator.clipboard.writeText(clienteAtivo.codigo_usuario);
      setCopiado(true);
      setTimeout(() => setCopiado(false), 2500);
    } catch {
      setCopiado(false);
    }
  };

  const handleLogoutClient = () => {
    setClienteAtivo(null);
    setParceiroIndicadorAtivo(null);
    setCodigoInput('');
    setRetornoErro(null);
    setCadastroErro(null);
    setView('escolha');
  };

  const whatsappUrl = clienteAtivo
    ? `https://wa.me/${
        onlyDigits(clienteAtivo.telefone).startsWith('55')
          ? onlyDigits(clienteAtivo.telefone)
          : `55${onlyDigits(clienteAtivo.telefone)}`
      }?text=${encodeURIComponent(
        `Olá ${clienteAtivo.nome}! Seu código permanente Vortex Pagamentos & VTXMais é: ${clienteAtivo.codigo_usuario}. Guarde este código para suas próximas compras.`
      )}`
    : '#';

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {/* Barra superior limpa */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-30">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={onBackToHome}
            className="inline-flex items-center gap-2 text-sm font-medium text-slate-700 hover:text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            <span>Voltar ao site</span>
          </button>

          <div className="inline-flex items-center gap-2.5 whitespace-nowrap shrink-0">
            <BrandLogo sizeClass="w-8 h-8" />
            <span className="font-display text-sm sm:text-base font-bold text-slate-900">
              Vortex Pagamentos · Portal do Cliente
            </span>
          </div>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-4 py-10 sm:py-16">
        <div className="w-full max-w-2xl">
          {/* TELA INICIAL DE ESCOLHA */}
          {view === 'escolha' && (
            <div className="space-y-8">
              <div className="space-y-2 text-center">
                <p className="text-xs sm:text-sm font-medium text-blue-700">
                  Identificação do Cliente Pagador
                </p>
                <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight text-balance">
                  Acesse com seu código VTX ou faça seu cadastro único.
                </h1>
                <p className="text-sm sm:text-base text-slate-600 max-w-lg mx-auto">
                  Você se cadastra apenas uma vez. Nas próximas compras, basta informar seu
                  código permanente para pagar ou adquirir pontos VTXMais.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                <button
                  type="button"
                  onClick={() => {
                    setRetornoErro(null);
                    setView('retorno');
                  }}
                  className="text-left bg-white hover:bg-slate-50 border border-slate-200 hover:border-blue-700 rounded-xl p-6 sm:p-7 transition-colors flex flex-col justify-between gap-6 cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-700"
                >
                  <div className="space-y-3">
                    <div className="w-11 h-11 rounded-lg bg-blue-50 border border-blue-100 flex items-center justify-center text-blue-700">
                      <KeyRound className="w-5 h-5" aria-hidden="true" />
                    </div>
                    <h2 className="font-display text-lg font-bold text-slate-900">
                      Já tenho meu código VTX
                    </h2>
                    <p className="text-sm text-slate-600 leading-relaxed">
                      Digite seu código permanente (ex.:{' '}
                      <span className="font-mono text-slate-900">VTX-000001</span>) e acesse
                      diretamente sem preencher seus dados novamente.
                    </p>
                  </div>

                  <span className="inline-flex items-center gap-2 text-sm font-semibold text-blue-700">
                    <span>Entrar com código</span>
                    <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setCadastroErro(null);
                    setView('cadastro');
                  }}
                  className="text-left bg-slate-900 hover:bg-slate-800 border border-slate-900 rounded-xl p-6 sm:p-7 transition-colors flex flex-col justify-between gap-6 cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-700"
                >
                  <div className="space-y-3">
                    <div className="w-11 h-11 rounded-lg bg-slate-800 border border-slate-700 flex items-center justify-center text-blue-400">
                      <UserPlus className="w-5 h-5" aria-hidden="true" />
                    </div>
                    <h2 className="font-display text-lg font-bold text-white">
                      Sou novo — Quero me cadastrar
                    </h2>
                    <p className="text-sm text-slate-300 leading-relaxed">
                      Preencha seus dados uma única vez para gerar automaticamente seu
                      código permanente VTX.
                    </p>
                  </div>

                  <span className="inline-flex items-center gap-2 text-sm font-semibold text-white">
                    <span>Criar meu código VTX</span>
                    <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </span>
                </button>
              </div>
            </div>
          )}

          {/* FORMULÁRIO DE CADASTRO ÚNICO */}
          {view === 'cadastro' && (
            <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-6">
              <div className="flex items-start justify-between gap-4 pb-4 border-b border-slate-100">
                <div className="space-y-1">
                  <p className="text-xs font-medium text-blue-700">Cadastro único</p>
                  <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900">
                    Cadastre-se para gerar seu código VTX
                  </h1>
                </div>
                <button
                  type="button"
                  onClick={() => setView('escolha')}
                  className="text-xs font-semibold text-slate-600 hover:text-slate-900 px-3 py-1.5 rounded-lg border border-slate-200 cursor-pointer whitespace-nowrap shrink-0"
                >
                  Voltar
                </button>
              </div>

              <form onSubmit={handleSubmitCadastro} noValidate className="space-y-4">
                {cadastroErro && (
                  <div
                    role="alert"
                    className="p-3.5 text-sm font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg"
                  >
                    {cadastroErro}
                  </div>
                )}

                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-slate-700">
                    Nome Completo *
                  </span>
                  <input
                    type="text"
                    required
                    maxLength={120}
                    value={nome}
                    onChange={(e) => setNome(e.target.value)}
                    placeholder="Ex.: Maria Oliveira Santos"
                    className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700"
                  />
                </label>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <label className="block space-y-1.5">
                    <span className="text-xs font-semibold text-slate-700">
                      CPF / CNPJ *
                    </span>
                    <input
                      type="text"
                      required
                      inputMode="numeric"
                      value={cpfCnpj}
                      onChange={(e) => setCpfCnpj(formatCpfCnpj(e.target.value))}
                      placeholder="000.000.000-00"
                      className="w-full px-3.5 py-2.5 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700"
                    />
                  </label>

                  <label className="block space-y-1.5">
                    <span className="text-xs font-semibold text-slate-700">
                      Telefone / WhatsApp *
                    </span>
                    <input
                      type="tel"
                      required
                      inputMode="tel"
                      value={telefone}
                      onChange={(e) => setTelefone(formatPhoneBR(e.target.value))}
                      placeholder="(11) 99999-9999"
                      className="w-full px-3.5 py-2.5 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700"
                    />
                  </label>
                </div>

                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-slate-700">E-mail *</span>
                  <input
                    type="email"
                    required
                    maxLength={120}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="maria@exemplo.com.br"
                    className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700"
                  />
                </label>

                <div className="space-y-2 pt-1">
                  <label className="block space-y-1.5">
                    <span className="text-xs font-semibold text-slate-700">
                      Código do Parceiro Indicador (opcional)
                    </span>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        maxLength={12}
                        value={codigoIndicador}
                        onChange={(e) => {
                          setCodigoIndicador(e.target.value.toUpperCase());
                          setParceiroIndicadorPreview(null);
                        }}
                        placeholder="Ex.: PARC-0001"
                        className="flex-1 px-3.5 py-2.5 text-sm font-mono uppercase bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700"
                      />
                      <button
                        type="button"
                        disabled={validandoIndicador || !codigoIndicador.trim()}
                        onClick={() => void handleVerificarIndicadorPreview()}
                        className="px-3.5 py-2 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 border border-slate-300 rounded-lg cursor-pointer whitespace-nowrap"
                      >
                        {validandoIndicador ? 'Validando...' : 'Validar código'}
                      </button>
                    </div>
                    <span className="text-[11px] text-slate-500 block">
                      Se você recebeu um código de uma empresa parceira, informe-o para aplicar
                      as condições e o programa de pontos exclusivo desse parceiro.
                    </span>
                  </label>

                  {parceiroIndicadorPreview && (
                    <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-3 flex items-center gap-3">
                      <PartnerLogoBadge
                        logoUrl={parceiroIndicadorPreview.logo_url}
                        razaoSocial={parceiroIndicadorPreview.razao_social}
                        codigoParceiro={parceiroIndicadorPreview.codigo_parceiro}
                        sizeClass="w-10 h-10"
                      />
                      <div className="text-xs min-w-0">
                        <p className="font-bold text-slate-900 truncate">
                          {parceiroIndicadorPreview.nome_programa_pontos ||
                            parceiroIndicadorPreview.razao_social}
                        </p>
                        <p className="font-mono text-slate-600 tabular-nums">
                          {parceiroIndicadorPreview.codigo_parceiro} · Taxas: Créd{' '}
                          {parceiroIndicadorPreview.taxa_credito.toFixed(2)}% · Déb{' '}
                          {parceiroIndicadorPreview.taxa_debito.toFixed(2)}% · Pix{' '}
                          {parceiroIndicadorPreview.taxa_pix.toFixed(2)}%
                        </p>
                      </div>
                    </div>
                  )}
                </div>

                <div className="pt-2 flex flex-wrap items-center justify-between gap-3">
                  <p className="text-xs text-slate-500">* Campos obrigatórios</p>
                  <button
                    type="submit"
                    disabled={salvandoCadastro}
                    className="px-6 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
                  >
                    {salvandoCadastro ? 'Gerando seu código VTX...' : 'Concluir cadastro'}
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* TELA DE CONFIRMAÇÃO EM DESTAQUE */}
          {view === 'confirmacao' && clienteAtivo && (
            <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-10 space-y-6">
              <div className="flex items-center gap-3 text-emerald-700">
                <CheckCircle2 className="w-7 h-7 shrink-0" aria-hidden="true" />
                <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900">
                  Cadastro realizado com sucesso!
                </h1>
              </div>

              <div className="bg-slate-950 text-white rounded-xl p-6 sm:p-8 text-center space-y-2">
                <p className="text-xs font-medium text-blue-300">Seu código VTX</p>
                <p className="font-mono text-3xl sm:text-4xl font-bold tracking-wider tabular-nums">
                  {clienteAtivo.codigo_usuario}
                </p>
                <p className="text-xs text-slate-400 pt-1">
                  Titular: {clienteAtivo.nome} · {clienteAtivo.cpf_cnpj}
                </p>
              </div>

              <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 flex items-start gap-3">
                <AlertTriangle
                  className="w-5 h-5 text-amber-700 shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <p className="text-sm text-amber-950 leading-relaxed">
                  <span className="font-bold">IMPORTANTE:</span> Anote e guarde este
                  código! Nas próximas compras basta usá-lo — sem precisar de novo
                  cadastro.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2">
                <button
                  type="button"
                  onClick={handleCopyCode}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-slate-900 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-lg transition-colors cursor-pointer"
                >
                  {copiado ? (
                    <>
                      <Check className="w-4 h-4 text-emerald-700" aria-hidden="true" />
                      <span>Código copiado</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-4 h-4" aria-hidden="true" />
                      <span>Copiar código</span>
                    </>
                  )}
                </button>

                <a
                  href={whatsappUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-emerald-900 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg transition-colors"
                >
                  <MessageCircle className="w-4 h-4" aria-hidden="true" />
                  <span>Enviar por WhatsApp</span>
                </a>

                <button
                  type="button"
                  onClick={() => setView('identificado')}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors cursor-pointer"
                >
                  <span>Ir para Pagamento</span>
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            </div>
          )}

          {/* TELA DE RETORNO POR CÓDIGO VTX */}
          {view === 'retorno' && (
            <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-6 max-w-lg mx-auto">
              <div className="flex items-start justify-between gap-4 pb-4 border-b border-slate-100">
                <div className="space-y-1">
                  <p className="text-xs font-medium text-blue-700">Acesso direto</p>
                  <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900">
                    Digite seu código VTX
                  </h1>
                </div>
                <button
                  type="button"
                  onClick={() => setView('escolha')}
                  className="text-xs font-semibold text-slate-600 hover:text-slate-900 px-3 py-1.5 rounded-lg border border-slate-200 cursor-pointer whitespace-nowrap shrink-0"
                >
                  Voltar
                </button>
              </div>

              <form onSubmit={handleSubmitRetorno} noValidate className="space-y-4">
                {retornoErro && (
                  <div
                    role="alert"
                    className="p-3.5 text-sm font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg"
                  >
                    {retornoErro}
                  </div>
                )}

                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-slate-700">
                    Código de identificação VTX
                  </span>
                  <input
                    type="text"
                    required
                    value={codigoInput}
                    onChange={(e) => setCodigoInput(e.target.value.toUpperCase())}
                    placeholder="Ex.: VTX-000001 ou 000001"
                    className="w-full px-4 py-3 text-base font-mono tracking-wider uppercase bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700"
                  />
                </label>

                <button
                  type="submit"
                  disabled={validandoCodigo}
                  className="w-full py-3 px-4 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
                >
                  {validandoCodigo ? 'Validando código...' : 'Acessar sem preencher dados'}
                </button>
              </form>

              <div className="pt-3 border-t border-slate-100 text-center">
                <button
                  type="button"
                  onClick={() => {
                    setCadastroErro(null);
                    setView('cadastro');
                  }}
                  className="text-xs font-medium text-slate-600 hover:text-blue-700 hover:underline cursor-pointer"
                >
                  Ainda não tem código? Cadastre-se agora
                </button>
              </div>
            </div>
          )}

          {/* PORTAL DE PAGAMENTO E COMPRA DE PONTOS (ETAPA 3) */}
          {view === 'identificado' && clienteAtivo && (
            <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-6">
              <div className="flex flex-wrap items-start justify-between gap-4 pb-5 border-b border-slate-200">
                <div className="space-y-1.5">
                  <p className="text-xs font-medium text-emerald-700">
                    Cliente identificado · Último acesso{' '}
                    {formatFirestoreDate(clienteAtivo.ultimo_acesso)}
                  </p>
                  <h1 className="font-display text-2xl font-bold text-slate-900">
                    Olá, {clienteAtivo.nome}
                  </h1>
                  <p className="font-mono text-sm font-semibold text-blue-700 tabular-nums">
                    {clienteAtivo.codigo_usuario} · {clienteAtivo.cpf_cnpj}
                  </p>

                  {parceiroIndicadorAtivo && (
                    <div className="pt-1 flex items-center gap-2.5 text-xs text-slate-700">
                      <PartnerLogoBadge
                        logoUrl={parceiroIndicadorAtivo.logo_url}
                        razaoSocial={parceiroIndicadorAtivo.razao_social}
                        codigoParceiro={parceiroIndicadorAtivo.codigo_parceiro}
                        sizeClass="w-7 h-7"
                      />
                      <span className="inline-flex items-center gap-1.5 font-medium">
                        <Building2 className="w-3.5 h-3.5 text-blue-700" aria-hidden="true" />
                        <span>
                          Indicado por{' '}
                          <strong className="text-slate-900">
                            {parceiroIndicadorAtivo.razao_social}
                          </strong>{' '}
                          (<span className="font-mono">{parceiroIndicadorAtivo.codigo_parceiro}</span>)
                        </span>
                      </span>
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <PushNotificationsWidget
                    alvoTipo="cliente"
                    codigoUsuario={clienteAtivo.codigo_usuario}
                    perfil="cliente"
                    variant="client"
                  />
                  <button
                    type="button"
                    onClick={handleLogoutClient}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Trocar código</span>
                  </button>
                </div>
              </div>

              <PaymentPortalSection
                cliente={clienteAtivo}
                parceiroIndicador={parceiroIndicadorAtivo}
              />
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
