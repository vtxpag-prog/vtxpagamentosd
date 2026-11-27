import { useEffect, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  Download,
  Gift,
  Lock,
  Mail,
  QrCode,
  ReceiptText,
  RefreshCw,
  ShieldCheck,
  ShoppingBag,
} from 'lucide-react';
import { doc, onSnapshot, Timestamp } from 'firebase/firestore';
import { db } from '../firebase';
import type { ClientePagador } from '../services/clientesService';
import { ValidationError } from '../services/clientesService';
import {
  buscarParceiroPorCodigo,
  calcularPontosOperacao,
  calcularResumoFinanceiro,
  confirmarPagamentoPixNoApp,
  consultarStatusPixPsp,
  criarTransacaoPagamento,
  ensureDefaultPlanosPontos,
  ensureInitialParceiros,
  enviarComprovantePorEmail,
  gerarCobrancaPixDinamica,
  gerarPayloadPixCopiaECola,
  listarTransacoesDoCliente,
  type FormaPagamento,
  type ParceiroRecebedor,
  type PixCobrancaDinamica,
  type PlanoPontos,
  type Transacao,
} from '../services/pagamentosService';
import { listarCrmEmpresas, type CrmEmpresa } from '../services/crmService';
import { formatFirestoreDate } from '../utils/formatters';
import { downloadReceiptPdf } from '../utils/receiptPdf';
import { ClientSmartAlertsSection } from './ClientSmartAlertsSection';
import { PartnerLogoBadge } from './PartnerLogoBadge';
import { PixQrCode } from './PixQrCode';
import { VtxLoyaltyCard } from './VtxLoyaltyCard';

interface PaymentPortalSectionProps {
  cliente: ClientePagador;
  parceiroIndicador?: ParceiroRecebedor | null;
}

type PortalSubStep = 'menu' | 'produto' | 'pontos' | 'pagamento_pix' | 'comprovante';

function formatBRL(value: number): string {
  return value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function formatCardNumber(value: string): string {
  const digits = value.replace(/\D/g, '').slice(0, 16);
  return digits.replace(/(\d{4})(?=\d)/g, '$1 ').trim();
}

function formatExpiry(value: string): string {
  const digits = value.replace(/\D/g, '').slice(0, 4);
  if (digits.length <= 2) return digits;
  return `${digits.slice(0, 2)}/${digits.slice(2)}`;
}

export function PaymentPortalSection({
  cliente,
  parceiroIndicador = null,
}: PaymentPortalSectionProps) {
  const [subStep, setSubStep] = useState<PortalSubStep>('menu');

  // Dados carregados do Firestore
  const [planos, setPlanos] = useState<PlanoPontos[]>([]);
  const [parceirosSugestao, setParceirosSugestao] = useState<ParceiroRecebedor[]>([]);
  const [crmEmpresas, setCrmEmpresas] = useState<CrmEmpresa[]>([]);
  const [historico, setHistorico] = useState<Transacao[]>([]);
  const [carregandoDados, setCarregandoDados] = useState(true);

  // Fluxo "Pagar produto"
  const [codigoParceiroInput, setCodigoParceiroInput] = useState('');
  const [parceiroConfirmado, setParceiroConfirmado] = useState<ParceiroRecebedor | null>(
    null
  );
  const [buscandoParceiro, setBuscandoParceiro] = useState(false);
  const [valorProdutoInput, setValorProdutoInput] = useState('120,00');

  // Fluxo "Comprar pontos"
  const [planoSelecionadoId, setPlanoSelecionadoId] = useState<string>('');

  // Forma de pagamento + Cartão
  const [formaPagamento, setFormaPagamento] = useState<FormaPagamento>('pix');
  const [parcelas, setParcelas] = useState<number>(1);
  const [cartaoNumero, setCartaoNumero] = useState('');
  const [cartaoValidade, setCartaoValidade] = useState('');
  const [cartaoCvv, setCartaoCvv] = useState('');
  const [cartaoNome, setCartaoNome] = useState('');

  // Estados de execução, Pix PSP Dinâmico e comprovante
  const [erroFluxo, setErroFluxo] = useState<string | null>(null);
  const [processando, setProcessando] = useState(false);
  const [transacaoAtual, setTransacaoAtual] = useState<Transacao | null>(null);
  const [cobrancaPix, setCobrancaPix] = useState<PixCobrancaDinamica | null>(null);
  const [carregandoQrPix, setCarregandoQrPix] = useState(false);
  const [consultandoStatusPsp, setConsultandoStatusPsp] = useState(false);
  const [mensagemStatusPsp, setMensagemStatusPsp] = useState<string | null>(null);
  const [segundosRestantesPix, setSegundosRestantesPix] = useState<number | null>(null);
  const [pixCopiado, setPixCopiado] = useState(false);

  // Envio de comprovante por e-mail
  const [emailDestino, setEmailDestino] = useState(cliente.email);
  const [enviandoEmail, setEnviandoEmail] = useState(false);
  const [emailFeedback, setEmailFeedback] = useState<{
    tipo: 'enviado' | 'registrado_sem_smtp';
    texto: string;
  } | null>(null);

  const recarregarHistorico = async () => {
    const lista = await listarTransacoesDoCliente(cliente.codigo_usuario);
    setHistorico(lista);
  };

  useEffect(() => {
    let mounted = true;
    async function loadPortalData() {
      setCarregandoDados(true);
      try {
        const [loadedPlanos, loadedParceiros, loadedHistorico, loadedEmpresas] =
          await Promise.all([
            ensureDefaultPlanosPontos(),
            ensureInitialParceiros(),
            listarTransacoesDoCliente(cliente.codigo_usuario),
            listarCrmEmpresas().catch(() => [] as CrmEmpresa[]),
          ]);
        if (!mounted) return;
        setPlanos(loadedPlanos);
        if (loadedPlanos.length > 0) {
          setPlanoSelecionadoId(loadedPlanos[1]?.id ?? loadedPlanos[0].id);
        }
        setParceirosSugestao(loadedParceiros);
        setHistorico(loadedHistorico);
        setCrmEmpresas(loadedEmpresas);
      } finally {
        if (mounted) setCarregandoDados(false);
      }
    }
    void loadPortalData();
    return () => {
      mounted = false;
    };
  }, [cliente.codigo_usuario]);

  // Gera/recupera cobrança dinâmica via API do PSP Pix ao entrar na tela de pagamento Pix
  useEffect(() => {
    if (subStep !== 'pagamento_pix' || !transacaoAtual?.id) return;
    if (cobrancaPix?.transacaoId === transacaoAtual.id && cobrancaPix.statusPsp === 'ATIVA') {
      return;
    }

    let cancelled = false;
    setCarregandoQrPix(true);
    setMensagemStatusPsp(null);

    void gerarCobrancaPixDinamica({
      transacaoId: transacaoAtual.id,
      codigoUsuario: cliente.codigo_usuario,
    })
      .then((cobranca) => {
        if (cancelled) return;
        setCobrancaPix(cobranca);
        if (cobranca.statusPsp === 'CONCLUIDA') {
          setMensagemStatusPsp('Pagamento já liquidado no PSP Pix.');
        }
      })
      .catch((error) => {
        if (cancelled) return;
        setErroFluxo(
          error instanceof Error
            ? error.message
            : 'Não foi possível gerar o QR Code dinâmico no PSP Pix.'
        );
      })
      .finally(() => {
        if (!cancelled) setCarregandoQrPix(false);
      });

    return () => {
      cancelled = true;
    };
  }, [subStep, transacaoAtual?.id, cliente.codigo_usuario, cobrancaPix?.transacaoId, cobrancaPix?.statusPsp]);

  // Cronômetro regressivo de validade do QR Code dinâmico
  useEffect(() => {
    if (subStep !== 'pagamento_pix' || !cobrancaPix?.expiraEm) {
      setSegundosRestantesPix(null);
      return;
    }

    const atualizarTimer = () => {
      const diffSec = Math.max(
        0,
        Math.floor((new Date(cobrancaPix.expiraEm).getTime() - Date.now()) / 1000)
      );
      setSegundosRestantesPix(diffSec);
    };

    atualizarTimer();
    const timer = window.setInterval(atualizarTimer, 1000);
    return () => window.clearInterval(timer);
  }, [subStep, cobrancaPix?.expiraEm]);

  // Escuta automática em tempo real (Firestore onSnapshot + polling no PSP Pix)
  useEffect(() => {
    if (subStep !== 'pagamento_pix' || !transacaoAtual?.id) return;

    const unsub = onSnapshot(doc(db, 'transacoes', transacaoAtual.id), (snap) => {
      if (!snap.exists()) return;
      const data = snap.data();
      const novoStatus = String(data.status ?? 'pendente') as Transacao['status'];
      if (novoStatus === 'aprovada') {
        const atualizada: Transacao = {
          id: String(data.id ?? snap.id),
          codigo_usuario: String(data.codigo_usuario ?? ''),
          codigo_parceiro: String(data.codigo_parceiro ?? ''),
          nome_parceiro: String(data.nome_parceiro ?? ''),
          valor: Number(data.valor ?? 0),
          taxa_aplicada: Number(data.taxa_aplicada ?? 0),
          valor_final: Number(data.valor_final ?? 0),
          forma_pagamento: (data.forma_pagamento as FormaPagamento) ?? 'pix',
          parcelas: Number(data.parcelas ?? 1),
          finalidade:
            (data.finalidade as Transacao['finalidade']) ?? 'pagamento_produto',
          pontos_comprados: Number(data.pontos_comprados ?? 0),
          status: 'aprovada',
          data: data.data instanceof Timestamp ? data.data.toDate() : transacaoAtual.data,
          comprovante_url: String(data.comprovante_url ?? ''),
          codigo_autorizacao: String(data.codigo_autorizacao ?? ''),
        };
        setTransacaoAtual(atualizada);
        void recarregarHistorico();
        setSubStep('comprovante');
      } else if (novoStatus === 'cancelada') {
        setErroFluxo(
          'Esta cobrança Pix foi cancelada ou expirada pelo provedor de pagamentos.'
        );
      }
    });

    const txidAtivo = cobrancaPix?.txid;
    const pollId =
      txidAtivo && cobrancaPix?.statusPsp === 'ATIVA'
        ? window.setInterval(() => {
            void consultarStatusPixPsp(txidAtivo, cliente.codigo_usuario)
              .then((statusRes) => {
                if (statusRes.statusPsp !== 'ATIVA') {
                  setCobrancaPix((prev) =>
                    prev
                      ? {
                          ...prev,
                          statusPsp: statusRes.statusPsp,
                          e2eId: statusRes.e2eId || prev.e2eId,
                        }
                      : prev
                  );
                }
              })
              .catch(() => {
                // Mantém escuta contínua sem interromper a UI
              });
          }, 4500)
        : null;

    return () => {
      unsub();
      if (pollId !== null) window.clearInterval(pollId);
    };
  }, [
    subStep,
    transacaoAtual?.id,
    cobrancaPix?.txid,
    cobrancaPix?.statusPsp,
    cliente.codigo_usuario,
  ]);

  const parseValorBRL = (raw: string): number => {
    const normalized = raw.replace(/\./g, '').replace(',', '.').replace(/[^\d.]/g, '');
    const num = Number(normalized);
    return Number.isFinite(num) ? Number(num.toFixed(2)) : 0;
  };

  const valorBrutoProduto = parseValorBRL(valorProdutoInput);
  const planoSelecionado =
    planos.find((p) => p.id === planoSelecionadoId) ?? planos[0] ?? null;

  const resumoProduto = calcularResumoFinanceiro(
    valorBrutoProduto,
    formaPagamento,
    parceiroConfirmado,
    parceiroIndicador
  );
  const resumoPontos = calcularResumoFinanceiro(
    planoSelecionado?.valor ?? 0,
    formaPagamento,
    null,
    parceiroIndicador
  );

  const pontosProdutoCalc = calcularPontosOperacao({
    valorBruto: valorBrutoProduto,
    finalidade: 'pagamento_produto',
    parceiroConversao: parceiroConfirmado ?? parceiroIndicador,
  });

  const pontosCompraCalc = calcularPontosOperacao({
    valorBruto: planoSelecionado?.valor ?? 0,
    finalidade: 'compra_pontos',
    pontosBasePacote:
      (planoSelecionado?.quantidade_pontos ?? 0) + (planoSelecionado?.bonus ?? 0),
    parceiroConversao: parceiroIndicador,
  });

  const parceiroLoyaltyPersonalizado = parceiroIndicador
    ? {
        codigoParceiro: parceiroIndicador.codigo_parceiro,
        razaoSocial: parceiroIndicador.razao_social,
        logoUrl: parceiroIndicador.logo_url,
        nomePrograma: parceiroIndicador.nome_programa_pontos,
        taxaConversaoPontos: parceiroIndicador.taxa_conversao_pontos,
      }
    : null;

  const handleBuscarParceiro = async (codigoOverride?: string) => {
    setErroFluxo(null);
    const targetCode = codigoOverride ?? codigoParceiroInput;
    if (!targetCode.trim()) {
      setErroFluxo('Digite o código da empresa parceira (ex.: PARC-0001).');
      return;
    }
    setBuscandoParceiro(true);
    try {
      const parceiro = await buscarParceiroPorCodigo(targetCode);
      setParceiroConfirmado(parceiro);
      setCodigoParceiroInput(parceiro.codigo_parceiro);
    } catch (error) {
      setParceiroConfirmado(null);
      if (error instanceof ValidationError) {
        setErroFluxo(error.message);
      } else {
        setErroFluxo('Não foi possível localizar a empresa parceira.');
      }
    } finally {
      setBuscandoParceiro(false);
    }
  };

  const handleIniciarPagamento = async (
    e: FormEvent<HTMLFormElement>,
    finalidade: 'pagamento_produto' | 'compra_pontos'
  ) => {
    e.preventDefault();
    setErroFluxo(null);

    if (finalidade === 'pagamento_produto') {
      if (!parceiroConfirmado) {
        setErroFluxo('Confirme o código da empresa parceira antes de pagar.');
        return;
      }
      if (valorBrutoProduto <= 0) {
        setErroFluxo('Informe um valor válido maior que R$ 0,00.');
        return;
      }
    } else if (!planoSelecionado) {
      setErroFluxo('Selecione um pacote de pontos VTXMais.');
      return;
    }

    const resumo = finalidade === 'pagamento_produto' ? resumoProduto : resumoPontos;
    const pontosComprados =
      finalidade === 'compra_pontos'
        ? pontosCompraCalc.pontosTotais
        : pontosProdutoCalc.pontosTotais;

    setProcessando(true);
    try {
      const trx = await criarTransacaoPagamento({
        codigoUsuario: cliente.codigo_usuario,
        codigoParceiro:
          finalidade === 'pagamento_produto' && parceiroConfirmado
            ? parceiroConfirmado.codigo_parceiro
            : parceiroIndicador?.codigo_parceiro ?? 'VTXMAIS',
        nomeParceiro:
          finalidade === 'pagamento_produto' && parceiroConfirmado
            ? parceiroConfirmado.razao_social
            : parceiroIndicador
              ? `VTXMais · ${parceiroIndicador.nome_programa_pontos || parceiroIndicador.razao_social}`
              : 'Programa de Pontos VTXMais',
        resumo,
        formaPagamento,
        parcelas: formaPagamento === 'credito' ? parcelas : 1,
        finalidade,
        pontosComprados,
        dadosCartao:
          formaPagamento === 'pix'
            ? undefined
            : {
                numero: cartaoNumero,
                validade: cartaoValidade,
                cvv: cartaoCvv,
                nomeTitular: cartaoNome,
                parcelas,
              },
      });

      setTransacaoAtual(trx);
      setCobrancaPix(null);
      setMensagemStatusPsp(null);
      setEmailFeedback(null);
      await recarregarHistorico();

      if (formaPagamento === 'pix') {
        setCarregandoQrPix(true);
        try {
          const cobranca = await gerarCobrancaPixDinamica({
            transacaoId: trx.id,
            codigoUsuario: cliente.codigo_usuario,
          });
          setCobrancaPix(cobranca);
        } finally {
          setCarregandoQrPix(false);
        }
        setSubStep('pagamento_pix');
      } else {
        setSubStep('comprovante');
      }
    } catch (error) {
      if (error instanceof ValidationError) {
        setErroFluxo(error.message);
      } else {
        setErroFluxo('Erro ao processar pagamento. Tente novamente.');
      }
    } finally {
      setProcessando(false);
    }
  };

  const handleConfirmarPixNoApp = async () => {
    if (!transacaoAtual) return;
    setErroFluxo(null);
    setMensagemStatusPsp(null);
    setProcessando(true);
    try {
      let txidAtivo = cobrancaPix?.txid ?? '';
      if (!txidAtivo) {
        const novaCob = await gerarCobrancaPixDinamica({
          transacaoId: transacaoAtual.id,
          codigoUsuario: cliente.codigo_usuario,
        });
        setCobrancaPix(novaCob);
        txidAtivo = novaCob.txid;
      }

      const resultado = await confirmarPagamentoPixNoApp(
        txidAtivo,
        transacaoAtual.id,
        cliente.codigo_usuario
      );

      if (resultado.pendenteNoPsp) {
        setMensagemStatusPsp(
          resultado.mensagem ??
            'Pagamento ainda não compensado no banco pagador. Aguarde alguns instantes e tente verificar novamente.'
        );
        return;
      }

      if (resultado.transacao) {
        setTransacaoAtual(resultado.transacao);
        await recarregarHistorico();
        setSubStep('comprovante');
      }
    } catch (error) {
      setErroFluxo(
        error instanceof ValidationError
          ? error.message
          : 'Não foi possível confirmar o pagamento Pix pelo app.'
      );
    } finally {
      setProcessando(false);
    }
  };

  const handleVerificarStatusPspAgora = async () => {
    if (!cobrancaPix?.txid || !transacaoAtual) return;
    setErroFluxo(null);
    setMensagemStatusPsp(null);
    setConsultandoStatusPsp(true);
    try {
      const res = await consultarStatusPixPsp(cobrancaPix.txid, cliente.codigo_usuario);
      setCobrancaPix((prev) =>
        prev
          ? {
              ...prev,
              statusPsp: res.statusPsp,
              e2eId: res.e2eId || prev.e2eId,
            }
          : prev
      );
      if (res.statusPsp === 'ATIVA') {
        setMensagemStatusPsp(
          'Cobrança ativa no PSP aguardando confirmação do pagamento Pix.'
        );
      } else if (res.statusPsp === 'EXPIRADA') {
        setMensagemStatusPsp('Este QR Code dinâmico expirou. Gere um novo abaixo.');
      }
    } catch (error) {
      setErroFluxo(
        error instanceof ValidationError
          ? error.message
          : 'Erro ao consultar status no PSP Pix.'
      );
    } finally {
      setConsultandoStatusPsp(false);
    }
  };

  const handleRegerarQrPix = async () => {
    if (!transacaoAtual) return;
    setErroFluxo(null);
    setMensagemStatusPsp(null);
    setCarregandoQrPix(true);
    try {
      const novaCob = await gerarCobrancaPixDinamica({
        transacaoId: transacaoAtual.id,
        codigoUsuario: cliente.codigo_usuario,
      });
      setCobrancaPix(novaCob);
    } catch (error) {
      setErroFluxo(
        error instanceof ValidationError
          ? error.message
          : 'Não foi possível gerar um novo QR Code Pix.'
      );
    } finally {
      setCarregandoQrPix(false);
    }
  };

  const handleCopyPix = async (pixCode: string) => {
    try {
      await navigator.clipboard.writeText(pixCode);
      setPixCopiado(true);
      setTimeout(() => setPixCopiado(false), 2500);
    } catch {
      setPixCopiado(false);
    }
  };

  const handleSendEmailReceipt = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!transacaoAtual) return;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailDestino.trim())) {
      setErroFluxo('Informe um e-mail válido para envio do comprovante.');
      return;
    }
    setErroFluxo(null);
    setEmailFeedback(null);
    setEnviandoEmail(true);
    try {
      const res = await enviarComprovantePorEmail({
        transacaoId: transacaoAtual.id,
        codigoUsuario: cliente.codigo_usuario,
        emailDestino,
      });
      setEmailFeedback({
        tipo: res.statusEmail,
        texto: res.message,
      });
    } catch (error) {
      setErroFluxo(
        error instanceof ValidationError
          ? error.message
          : 'Não foi possível enviar o comprovante por e-mail.'
      );
    } finally {
      setEnviandoEmail(false);
    }
  };

  const resetToMenu = () => {
    setErroFluxo(null);
    setTransacaoAtual(null);
    setCobrancaPix(null);
    setMensagemStatusPsp(null);
    setSegundosRestantesPix(null);
    setCartaoNumero('');
    setCartaoValidade('');
    setCartaoCvv('');
    setCartaoNome('');
    setParcelas(1);
    setEmailFeedback(null);
    setSubStep('menu');
  };

  const renderPaymentMethodControls = (
    valorFinal: number,
    resumo: ReturnType<typeof calcularResumoFinanceiro>,
    pontosInfo?: {
      pontosTotais: number;
      taxaConversao: number;
      usaConversaoPersonalizada: boolean;
    }
  ) => (
    <div className="space-y-5">
      <div className="space-y-2">
        <p className="text-xs font-semibold text-slate-700">Forma de pagamento</p>
        <div className="grid grid-cols-3 gap-2">
          {(
            [
              { id: 'pix', label: 'Pix' },
              { id: 'debito', label: 'Débito' },
              { id: 'credito', label: 'Crédito (até 12x)' },
            ] as const
          ).map((opt) => {
            const active = formaPagamento === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  setFormaPagamento(opt.id);
                  if (opt.id !== 'credito') setParcelas(1);
                }}
                className={`px-3 py-2.5 text-xs sm:text-sm font-semibold rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Resumo Financeiro */}
      <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-2 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-semibold text-slate-500">Resumo da operação</p>
          <span className="text-[11px] font-mono text-slate-600">
            {resumo.origemTaxa === 'parceiro_indicador'
              ? `Taxa Vortex do parceiro indicador (${resumo.codigoParceiroTaxa})`
              : resumo.origemTaxa === 'parceiro_recebedor'
                ? `Taxa Vortex do parceiro (${resumo.codigoParceiroTaxa})`
                : 'Taxa padrão Vortex'}
          </span>
        </div>
        <div className="flex items-center justify-between text-slate-700">
          <span>Valor bruto</span>
          <span className="font-mono tabular-nums">{formatBRL(resumo.valorBruto)}</span>
        </div>
        <div className="flex items-center justify-between text-slate-700">
          <span>Taxa aplicada ({resumo.taxaPercentual.toFixed(2).replace('.', ',')}%)</span>
          <span className="font-mono tabular-nums">{formatBRL(resumo.taxaValor)}</span>
        </div>
        {pontosInfo && pontosInfo.pontosTotais > 0 && (
          <div className="flex items-center justify-between text-emerald-800 text-xs pt-1">
            <span>
              Pontos VTXMais gerados ({pontosInfo.taxaConversao.toLocaleString('pt-BR')} pts/R$ 1)
            </span>
            <span className="font-mono font-bold tabular-nums">
              +{pontosInfo.pontosTotais.toLocaleString('pt-BR')} pts
            </span>
          </div>
        )}
        <div className="pt-2 border-t border-slate-200 flex items-center justify-between font-bold text-slate-900">
          <span>Valor final</span>
          <span className="font-mono text-base text-blue-700 tabular-nums">
            {formatBRL(resumo.valorFinal)}
          </span>
        </div>
      </div>

      {/* Formulário Seguro de Cartão (Débito ou Crédito) */}
      {(formaPagamento === 'debito' || formaPagamento === 'credito') && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
            <div className="flex items-center gap-2 text-slate-900">
              <CreditCard className="w-4 h-4 text-blue-700" aria-hidden="true" />
              <span className="text-sm font-semibold">
                Dados do Cartão de {formaPagamento === 'credito' ? 'Crédito' : 'Débito'}
              </span>
            </div>
            <span className="inline-flex items-center gap-1 text-xs text-slate-500">
              <Lock className="w-3.5 h-3.5" aria-hidden="true" />
              Ambiente seguro
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="sm:col-span-2 block space-y-1.5">
              <span className="text-xs font-semibold text-slate-700">
                Número do cartão *
              </span>
              <input
                type="text"
                inputMode="numeric"
                required
                value={cartaoNumero}
                onChange={(e) => setCartaoNumero(formatCardNumber(e.target.value))}
                placeholder="0000 0000 0000 0000"
                className="w-full px-3.5 py-2.5 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-slate-700">Validade *</span>
              <input
                type="text"
                inputMode="numeric"
                required
                value={cartaoValidade}
                onChange={(e) => setCartaoValidade(formatExpiry(e.target.value))}
                placeholder="MM/AA"
                className="w-full px-3.5 py-2.5 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-slate-700">CVV *</span>
              <input
                type="password"
                inputMode="numeric"
                maxLength={4}
                required
                value={cartaoCvv}
                onChange={(e) => setCartaoCvv(e.target.value.replace(/\D/g, '').slice(0, 4))}
                placeholder="123"
                className="w-full px-3.5 py-2.5 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
              />
            </label>

            <label className="sm:col-span-2 block space-y-1.5">
              <span className="text-xs font-semibold text-slate-700">
                Nome impresso no cartão *
              </span>
              <input
                type="text"
                required
                value={cartaoNome}
                onChange={(e) => setCartaoNome(e.target.value.toUpperCase())}
                placeholder="COMO ESTÁ NO CARTÃO"
                className="w-full px-3.5 py-2.5 text-sm uppercase bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
              />
            </label>

            {formaPagamento === 'credito' && (
              <label className="sm:col-span-2 block space-y-1.5">
                <span className="text-xs font-semibold text-slate-700">Parcelamento</span>
                <select
                  value={parcelas}
                  onChange={(e) => setParcelas(Number(e.target.value))}
                  className="w-full px-3.5 py-2.5 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                >
                  {Array.from({ length: 12 }, (_, idx) => idx + 1).map((n) => (
                    <option key={n} value={n}>
                      {n}x de {formatBRL(valorFinal / n)}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
        </div>
      )}
    </div>
  );

  const totalPontosHistorico = historico
    .filter((t) => t.status === 'aprovada')
    .reduce((acc, item) => acc + item.pontos_comprados, 0);

  return (
    <div className="space-y-6">
      {/* MENU PRINCIPAL DO PORTAL (ETAPA 3) */}
      {subStep === 'menu' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <button
              type="button"
              onClick={() => {
                setErroFluxo(null);
                setSubStep('produto');
              }}
              className="text-left bg-slate-50 hover:bg-white border border-slate-200 hover:border-blue-700 rounded-xl p-6 transition-colors flex flex-col justify-between gap-5 cursor-pointer"
            >
              <div className="space-y-2.5">
                <div className="w-10 h-10 rounded-lg bg-blue-50 border border-blue-100 flex items-center justify-center text-blue-700">
                  <ShoppingBag className="w-5 h-5" aria-hidden="true" />
                </div>
                <h2 className="font-display text-lg font-bold text-slate-900">
                  Pagar um produto / serviço
                </h2>
                <p className="text-sm text-slate-600 leading-relaxed">
                  Informe o código da empresa parceira, confira os dados do recebedor e
                  pague via Pix, Débito ou Crédito em até 12x.
                </p>
              </div>
              <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-blue-700">
                <span>Informar parceiro e valor</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                setErroFluxo(null);
                setSubStep('pontos');
              }}
              className="text-left bg-slate-900 hover:bg-slate-800 border border-slate-900 rounded-xl p-6 transition-colors flex flex-col justify-between gap-5 cursor-pointer"
            >
              <div className="space-y-2.5">
                <div className="w-10 h-10 rounded-lg bg-slate-800 border border-slate-700 flex items-center justify-center text-blue-400">
                  <Gift className="w-5 h-5" aria-hidden="true" />
                </div>
                <h2 className="font-display text-lg font-bold text-white">
                  Comprar pontos VTXMais
                </h2>
                <p className="text-sm text-slate-300 leading-relaxed">
                  Escolha um pacote com bônus exclusivos para trocar por produtos e serviços
                  nas empresas parceiras.
                </p>
              </div>
              <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-white">
                <span>Ver pacotes disponíveis</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </span>
            </button>
          </div>

          {/* Nível de Fidelidade VTXMais calculado pelo histórico real */}
          <VtxLoyaltyCard
            pontosAcumulados={totalPontosHistorico}
            tituloContexto={`Seu Nível VTXMais · ${cliente.codigo_usuario}`}
            parceiroPersonalizado={parceiroLoyaltyPersonalizado}
          />

          {/* Alertas Inteligentes de Pontos Extras em Parceiros Próximos */}
          <ClientSmartAlertsSection
            cliente={cliente}
            historico={historico}
            parceiros={parceirosSugestao}
            crmEmpresas={crmEmpresas}
            carregando={carregandoDados}
            onPagarParceiro={(parceiro) => {
              setErroFluxo(null);
              setCodigoParceiroInput(parceiro.codigo_parceiro);
              setParceiroConfirmado(parceiro);
              setSubStep('produto');
            }}
            onComprarPontos={() => {
              setErroFluxo(null);
              setSubStep('pontos');
            }}
          />

          {/* Resumo de pontos & últimas transações */}
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ReceiptText className="w-4 h-4 text-slate-500" aria-hidden="true" />
                <h3 className="font-display text-sm font-bold text-slate-900">
                  Histórico recente ({historico.length})
                </h3>
              </div>
              <p className="text-xs font-medium text-slate-600 tabular-nums">
                Pontos acumulados:{' '}
                <span className="font-mono font-bold text-blue-700">
                  {totalPontosHistorico.toLocaleString('pt-BR')} pts
                </span>
              </p>
            </div>

            {carregandoDados ? (
              <p className="text-xs text-slate-500">Carregando dados do Firestore...</p>
            ) : historico.length === 0 ? (
              <p className="text-xs text-slate-500">
                Nenhuma transação registrada ainda para {cliente.codigo_usuario}.
              </p>
            ) : (
              <div className="divide-y divide-slate-200 border-t border-slate-200">
                {historico.slice(0, 4).map((trx) => (
                  <div
                    key={trx.id}
                    className="py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
                  >
                    <div>
                      <p className="font-semibold text-slate-900">
                        {trx.nome_parceiro}{' '}
                        <span className="font-mono text-slate-500">({trx.id})</span>
                      </p>
                      <p className="text-slate-500">
                        {trx.finalidade === 'compra_pontos'
                          ? `Compra de ${trx.pontos_comprados} pts`
                          : 'Pagamento de produto/serviço'}{' '}
                        · {trx.forma_pagamento.toUpperCase()} · {formatFirestoreDate(trx.data)}
                      </p>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="font-mono font-bold text-slate-900 tabular-nums">
                        {formatBRL(trx.valor_final)}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setTransacaoAtual(trx);
                          setSubStep(
                            trx.status === 'pendente' && trx.forma_pagamento === 'pix'
                              ? 'pagamento_pix'
                              : 'comprovante'
                          );
                        }}
                        className="text-blue-700 font-semibold hover:underline cursor-pointer"
                      >
                        {trx.status === 'pendente' ? 'Concluir' : 'Comprovante'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* FLUXO 1: PAGAR PRODUTO / SERVIÇO */}
      {subStep === 'produto' && (
        <form onSubmit={(e) => handleIniciarPagamento(e, 'pagamento_produto')} className="space-y-5">
          <div className="flex items-center justify-between gap-3 pb-3 border-b border-slate-200">
            <h2 className="font-display text-lg font-bold text-slate-900">
              Pagar produto ou serviço
            </h2>
            <button
              type="button"
              onClick={resetToMenu}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Voltar</span>
            </button>
          </div>

          {erroFluxo && (
            <div
              role="alert"
              className="p-3 text-sm font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg"
            >
              {erroFluxo}
            </div>
          )}

          {/* Busca de Parceiro */}
          <div className="space-y-2.5">
            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-slate-700">
                Código da empresa parceira *
              </span>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={codigoParceiroInput}
                  onChange={(e) => {
                    setCodigoParceiroInput(e.target.value.toUpperCase());
                    setParceiroConfirmado(null);
                  }}
                  placeholder="Ex.: PARC-0001"
                  className="flex-1 px-3.5 py-2.5 text-sm font-mono uppercase bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                />
                <button
                  type="button"
                  disabled={buscandoParceiro}
                  onClick={() => handleBuscarParceiro()}
                  className="px-4 py-2.5 text-xs sm:text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {buscandoParceiro ? 'Buscando...' : 'Buscar empresa'}
                </button>
              </div>
            </label>

            {parceirosSugestao.length > 0 && !parceiroConfirmado && (
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                <span>Parceiros ativos:</span>
                {parceirosSugestao.map((p) => (
                  <button
                    key={p.codigo_parceiro}
                    type="button"
                    onClick={() => void handleBuscarParceiro(p.codigo_parceiro)}
                    className="font-mono text-blue-700 hover:underline cursor-pointer"
                  >
                    {p.codigo_parceiro} ({p.razao_social})
                  </button>
                ))}
              </div>
            )}

            {parceiroConfirmado && (
              <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-3.5 flex items-center gap-3">
                <PartnerLogoBadge
                  logoUrl={parceiroConfirmado.logo_url}
                  razaoSocial={parceiroConfirmado.razao_social}
                  codigoParceiro={parceiroConfirmado.codigo_parceiro}
                  sizeClass="w-10 h-10"
                />
                <div className="text-xs sm:text-sm min-w-0">
                  <p className="font-bold text-slate-900 truncate">
                    {parceiroConfirmado.razao_social}
                  </p>
                  <p className="text-slate-600 font-mono tabular-nums">
                    {parceiroConfirmado.codigo_parceiro} · CNPJ {parceiroConfirmado.cnpj} ·{' '}
                    {parceiroConfirmado.taxa_conversao_pontos} pts/R$ 1
                  </p>
                </div>
              </div>
            )}
          </div>

          <label className="block space-y-1.5">
            <span className="text-xs font-semibold text-slate-700">
              Valor do pagamento (R$) *
            </span>
            <input
              type="text"
              inputMode="decimal"
              required
              value={valorProdutoInput}
              onChange={(e) => setValorProdutoInput(e.target.value)}
              placeholder="120,00"
              className="w-full px-3.5 py-2.5 text-base font-mono font-bold tabular-nums bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
            />
          </label>

          {renderPaymentMethodControls(
            resumoProduto.valorFinal,
            resumoProduto,
            pontosProdutoCalc
          )}

          <button
            type="submit"
            disabled={processando}
            className="w-full py-3 px-4 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
          >
            {processando
              ? 'Processando pagamento...'
              : formaPagamento === 'pix'
                ? `Gerar QR Code Pix (${formatBRL(resumoProduto.valorFinal)})`
                : `Confirmar pagamento (${formatBRL(resumoProduto.valorFinal)})`}
          </button>
        </form>
      )}

      {/* FLUXO 2: COMPRAR PONTOS VTXMAIS */}
      {subStep === 'pontos' && (
        <form onSubmit={(e) => handleIniciarPagamento(e, 'compra_pontos')} className="space-y-5">
          <div className="flex items-center justify-between gap-3 pb-3 border-b border-slate-200">
            <h2 className="font-display text-lg font-bold text-slate-900">
              Comprar pontos VTXMais
            </h2>
            <button
              type="button"
              onClick={resetToMenu}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Voltar</span>
            </button>
          </div>

          {erroFluxo && (
            <div
              role="alert"
              className="p-3 text-sm font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg"
            >
              {erroFluxo}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {planos.map((plano) => {
              const selected = plano.id === planoSelecionado?.id;
              return (
                <button
                  key={plano.id}
                  type="button"
                  onClick={() => setPlanoSelecionadoId(plano.id)}
                  className={`text-left rounded-xl p-4 border transition-colors cursor-pointer space-y-1.5 ${
                    selected
                      ? 'bg-blue-50 border-blue-700 ring-1 ring-blue-700'
                      : 'bg-white border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <p className="font-display text-lg font-bold text-slate-900 tabular-nums">
                    {plano.quantidade_pontos.toLocaleString('pt-BR')} pts
                  </p>
                  <p className="font-mono text-sm font-bold text-blue-700 tabular-nums">
                    {formatBRL(plano.valor)}
                  </p>
                  <p className="text-xs text-slate-600 tabular-nums">
                    {plano.bonus > 0
                      ? `+ ${plano.bonus.toLocaleString('pt-BR')} pts de bônus`
                      : 'Sem bônus adicional'}
                  </p>
                </button>
              );
            })}
          </div>

          {planoSelecionado && (
            <VtxLoyaltyCard
              pontosAcumulados={totalPontosHistorico}
              pontosSimuladosAdicionais={pontosCompraCalc.pontosTotais}
              tituloContexto="Simulação de evolução no VTXMais com este pacote"
              compacto
              parceiroPersonalizado={parceiroLoyaltyPersonalizado}
            />
          )}

          {renderPaymentMethodControls(
            resumoPontos.valorFinal,
            resumoPontos,
            pontosCompraCalc
          )}

          <button
            type="submit"
            disabled={processando || !planoSelecionado}
            className="w-full py-3 px-4 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
          >
            {processando
              ? 'Processando compra...'
              : formaPagamento === 'pix'
                ? `Gerar Pix para pontos (${formatBRL(resumoPontos.valorFinal)})`
                : `Finalizar compra de pontos (${formatBRL(resumoPontos.valorFinal)})`}
          </button>
        </form>
      )}

      {/* ÁREA DE PAGAMENTO PIX DINÂMICO VIA PSP */}
      {subStep === 'pagamento_pix' && transacaoAtual && (() => {
        const pixPayload =
          cobrancaPix?.brcode ||
          gerarPayloadPixCopiaECola(
            transacaoAtual.id,
            transacaoAtual.valor_final,
            transacaoAtual.nome_parceiro
          );
        const qrExpirado =
          cobrancaPix?.statusPsp === 'EXPIRADA' ||
          (segundosRestantesPix !== null && segundosRestantesPix <= 0);
        const minRestantes =
          segundosRestantesPix !== null
            ? String(Math.floor(segundosRestantesPix / 60)).padStart(2, '0')
            : '--';
        const segRestantes =
          segundosRestantesPix !== null
            ? String(segundosRestantesPix % 60).padStart(2, '0')
            : '--';

        return (
          <div className="space-y-6 text-center">
            <div className="space-y-1.5">
              <div className="inline-flex items-center gap-2 text-blue-700 text-xs font-semibold">
                <QrCode className="w-4 h-4" aria-hidden="true" />
                <span>
                  QR Code Dinâmico PSP · {transacaoAtual.id}
                </span>
              </div>
              <h2 className="font-display text-xl font-bold text-slate-900">
                Pague com Pix sem precisar enviar comprovante
              </h2>
              <p className="font-mono text-2xl font-bold text-blue-700 tabular-nums">
                {formatBRL(transacaoAtual.valor_final)}
              </p>
            </div>

            {erroFluxo && (
              <div
                role="alert"
                className="p-3 text-sm font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg text-left"
              >
                {erroFluxo}
              </div>
            )}

            {mensagemStatusPsp && (
              <div className="p-3 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-lg text-left">
                {mensagemStatusPsp}
              </div>
            )}

            <div className="flex flex-col items-center gap-3">
              {carregandoQrPix ? (
                <div className="w-[232px] h-[232px] rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-center text-xs font-medium text-slate-600">
                  Emitindo cobrança dinâmica no PSP...
                </div>
              ) : (
                <PixQrCode
                  payload={pixPayload}
                  qrCodeDataUrl={cobrancaPix?.qrCodeDataUrl}
                  expired={qrExpirado}
                />
              )}

              <div className="flex flex-wrap items-center justify-center gap-3 text-xs text-slate-600">
                <span className="inline-flex items-center gap-1.5 font-medium">
                  <Clock className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                  <span>
                    {qrExpirado ? (
                      <strong className="text-red-700">QR Code expirado</strong>
                    ) : (
                      <>
                        Expira em{' '}
                        <strong className="font-mono text-slate-900 tabular-nums">
                          {minRestantes}:{segRestantes}
                        </strong>
                      </>
                    )}
                  </span>
                </span>
                {cobrancaPix && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono text-[11px] text-slate-500">
                      TXID: {cobrancaPix.txid}
                    </span>
                  </>
                )}
              </div>
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3 text-left">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold text-slate-700">
                  Pix Copia e Cola (EMV BR Code Dinâmico)
                </p>
                <span className="text-[11px] font-medium text-slate-500">
                  {cobrancaPix?.provedor === 'psp_externo'
                    ? 'PSP Externo Integrado'
                    : 'Vortex PSP Pix Integrado'}
                </span>
              </div>
              <p className="font-mono text-xs text-slate-600 break-all bg-white border border-slate-200 rounded-lg p-3">
                {pixPayload}
              </p>
              <button
                type="button"
                disabled={carregandoQrPix || qrExpirado}
                onClick={() => handleCopyPix(pixPayload)}
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-sm font-semibold text-slate-900 bg-white hover:bg-slate-100 disabled:opacity-50 border border-slate-300 rounded-lg transition-colors cursor-pointer"
              >
                {pixCopiado ? (
                  <>
                    <Check className="w-4 h-4 text-emerald-700" aria-hidden="true" />
                    <span>Código Pix copiado</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-4 h-4" aria-hidden="true" />
                    <span>Copiar Código Pix</span>
                  </>
                )}
              </button>
            </div>

            <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-3.5 text-left flex items-start gap-2.5 max-w-lg mx-auto">
              <ShieldCheck
                className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <p className="text-xs text-emerald-950 leading-relaxed">
                Liquidação automática integrada ao PSP Pix: após pagar no banco ou autorizar
                diretamente abaixo, o comprovante digital e os pontos VTXMais são liberados
                na hora sem envio manual de comprovante.
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
              {qrExpirado ? (
                <button
                  type="button"
                  disabled={carregandoQrPix}
                  onClick={handleRegerarQrPix}
                  className="inline-flex items-center gap-2 px-6 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
                >
                  <RefreshCw className="w-4 h-4" aria-hidden="true" />
                  <span>Gerar novo QR Code dinâmico</span>
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={processando || carregandoQrPix}
                    onClick={handleConfirmarPixNoApp}
                    className="inline-flex items-center gap-2 px-6 py-2.5 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
                  >
                    <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                    <span>
                      {processando
                        ? 'Confirmando no PSP...'
                        : 'Confirmar pagamento Pix pelo app'}
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={consultandoStatusPsp || carregandoQrPix || !cobrancaPix?.txid}
                    onClick={handleVerificarStatusPspAgora}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-semibold text-slate-700 bg-white hover:bg-slate-100 disabled:opacity-50 border border-slate-300 rounded-lg transition-colors cursor-pointer"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${consultandoStatusPsp ? 'animate-spin' : ''}`}
                      aria-hidden="true"
                    />
                    <span>
                      {consultandoStatusPsp ? 'Consultando...' : 'Verificar status no PSP'}
                    </span>
                  </button>
                </>
              )}

              <button
                type="button"
                onClick={resetToMenu}
                className="px-4 py-2.5 text-sm font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                Voltar ao menu
              </button>
            </div>
          </div>
        );
      })()}

      {/* COMPROVANTE EM TELA + PDF + E-MAIL */}
      {subStep === 'comprovante' && transacaoAtual && (
        <div className="space-y-6">
          <div
            className={`flex items-center gap-3 ${
              transacaoAtual.status === 'aprovada'
                ? 'text-emerald-700'
                : 'text-amber-700'
            }`}
          >
            {transacaoAtual.status === 'aprovada' ? (
              <CheckCircle2 className="w-7 h-7 shrink-0" aria-hidden="true" />
            ) : (
              <Clock className="w-7 h-7 shrink-0" aria-hidden="true" />
            )}
            <div>
              <p className="text-xs font-semibold">
                {transacaoAtual.status === 'aprovada'
                  ? 'Pagamento confirmado'
                  : 'Pagamento em análise na adquirente'}
              </p>
              <h2 className="font-display text-xl font-bold text-slate-900">
                Comprovante da Transação {transacaoAtual.id}
              </h2>
            </div>
          </div>

          {erroFluxo && (
            <div
              role="alert"
              className="p-3 text-sm font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg"
            >
              {erroFluxo}
            </div>
          )}

          <div className="bg-slate-50 border border-slate-200 rounded-xl p-5 space-y-3 text-sm">
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">Cliente pagador</span>
              <span className="font-semibold text-slate-900">
                {cliente.nome} ({cliente.codigo_usuario})
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">Finalidade</span>
              <span className="font-semibold text-slate-900">
                {transacaoAtual.finalidade === 'compra_pontos'
                  ? `Compra de Pontos VTXMais (${transacaoAtual.pontos_comprados.toLocaleString('pt-BR')} pts)`
                  : 'Pagamento de Produto / Serviço'}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">Recebedor</span>
              <span className="font-semibold text-slate-900">
                {transacaoAtual.nome_parceiro} ({transacaoAtual.codigo_parceiro})
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">Forma de pagamento</span>
              <span className="font-semibold text-slate-900">
                {transacaoAtual.forma_pagamento === 'pix'
                  ? 'Pix'
                  : transacaoAtual.forma_pagamento === 'debito'
                    ? 'Cartão de Débito'
                    : `Cartão de Crédito (${transacaoAtual.parcelas}x)`}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">Autorização</span>
              <span className="font-mono text-xs text-slate-800 tabular-nums">
                {transacaoAtual.codigo_autorizacao || 'Confirmada'}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">Data e hora</span>
              <span className="font-mono text-xs text-slate-800 tabular-nums">
                {formatFirestoreDate(transacaoAtual.data)}
              </span>
            </div>

            <div className="pt-3 border-t border-slate-200 space-y-1.5">
              <div className="flex justify-between text-xs text-slate-600">
                <span>Valor bruto</span>
                <span className="font-mono tabular-nums">
                  {formatBRL(transacaoAtual.valor)}
                </span>
              </div>
              <div className="flex justify-between text-xs text-slate-600">
                <span>Taxa aplicada</span>
                <span className="font-mono tabular-nums">
                  {formatBRL(transacaoAtual.taxa_aplicada)}
                </span>
              </div>
              <div className="flex justify-between font-bold text-slate-900 pt-1">
                <span>Valor final pago</span>
                <span className="font-mono text-base text-blue-700 tabular-nums">
                  {formatBRL(transacaoAtual.valor_final)}
                </span>
              </div>
            </div>
          </div>

          {/* Ações do Comprovante: Baixar PDF & Enviar por E-mail */}
          <div className="space-y-4">
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() => downloadReceiptPdf(transacaoAtual, cliente)}
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
              >
                <Download className="w-4 h-4" aria-hidden="true" />
                <span>Baixar PDF</span>
              </button>

              <button
                type="button"
                onClick={resetToMenu}
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg transition-colors cursor-pointer"
              >
                <span>Nova operação</span>
              </button>
            </div>

            <form
              onSubmit={handleSendEmailReceipt}
              className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3"
            >
              <label className="block space-y-1.5">
                <span className="text-xs font-semibold text-slate-700">
                  Enviar comprovante por e-mail
                </span>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="email"
                    required
                    value={emailDestino}
                    onChange={(e) => {
                      setEmailDestino(e.target.value);
                      setEmailFeedback(null);
                    }}
                    className="flex-1 px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                  />
                  <button
                    type="submit"
                    disabled={enviandoEmail}
                    className="inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-semibold text-slate-900 bg-white hover:bg-slate-100 disabled:opacity-60 border border-slate-300 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Mail className="w-4 h-4" aria-hidden="true" />
                    <span>{enviandoEmail ? 'Enviando...' : 'Enviar por e-mail'}</span>
                  </button>
                </div>
              </label>
              {emailFeedback && (
                <p
                  className={`text-xs font-medium ${
                    emailFeedback.tipo === 'enviado'
                      ? 'text-emerald-700'
                      : 'text-amber-800'
                  }`}
                >
                  {emailFeedback.texto}
                </p>
              )}
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
