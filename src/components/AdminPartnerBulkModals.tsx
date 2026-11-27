import { useState, type FormEvent } from 'react';
import {
  BellRing,
  CheckCircle2,
  Coins,
  Mail,
  Send,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import {
  atualizarTaxasParceirosEmLote,
  enviarNotificacaoGrupoParceiros,
  type CanalComunicadoParceiros,
} from '../services/adminService';
import { ValidationError } from '../services/clientesService';
import {
  DEFAULT_TAXA_CONVERSAO_PONTOS,
  DEFAULT_VORTEX_TAXAS,
  type ParceiroRecebedor,
} from '../services/pagamentosService';

interface BulkTaxasModalProps {
  parceirosSelecionados: ParceiroRecebedor[];
  onClose: () => void;
  onSuccess: (mensagem: string) => void;
}

export function BulkTaxasModal({
  parceirosSelecionados,
  onClose,
  onSuccess,
}: BulkTaxasModalProps) {
  const [atualizarConversao, setAtualizarConversao] = useState(true);
  const [taxaConversao, setTaxaConversao] = useState(
    String(
      parceirosSelecionados[0]?.taxa_conversao_pontos ??
        DEFAULT_TAXA_CONVERSAO_PONTOS
    )
  );

  const [atualizarVortex, setAtualizarVortex] = useState(false);
  const [taxaCredito, setTaxaCredito] = useState(
    String(DEFAULT_VORTEX_TAXAS.credito)
  );
  const [taxaDebito, setTaxaDebito] = useState(
    String(DEFAULT_VORTEX_TAXAS.debito)
  );
  const [taxaPix, setTaxaPix] = useState(String(DEFAULT_VORTEX_TAXAS.pix));

  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const previewParceiros = parceirosSelecionados.slice(0, 4);
  const restantes = Math.max(0, parceirosSelecionados.length - previewParceiros.length);

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setErro(null);
    setSalvando(true);
    try {
      const res = await atualizarTaxasParceirosEmLote({
        codigosParceiros: parceirosSelecionados.map((p) => p.codigo_parceiro),
        atualizarConversaoPontos: atualizarConversao,
        taxa_conversao_pontos: Number(taxaConversao.replace(',', '.')),
        atualizarTaxasVortex: atualizarVortex,
        taxa_credito: Number(taxaCredito.replace(',', '.')),
        taxa_debito: Number(taxaDebito.replace(',', '.')),
        taxa_pix: Number(taxaPix.replace(',', '.')),
      });

      const partes: string[] = [];
      if (atualizarConversao) {
        partes.push(
          `conversão para ${Number(taxaConversao.replace(',', '.')).toFixed(2)} pts/R$ 1`
        );
      }
      if (atualizarVortex) {
        partes.push(
          `taxas Vortex (${Number(taxaCredito.replace(',', '.')).toFixed(2)}% · ${Number(
            taxaDebito.replace(',', '.')
          ).toFixed(2)}% · ${Number(taxaPix.replace(',', '.')).toFixed(2)}%)`
        );
      }
      onSuccess(
        `Lote aplicado a ${res.atualizados} parceiro(s): ${partes.join(' e ')}.`
      );
    } catch (error) {
      if (error instanceof ValidationError) {
        setErro(error.message);
      } else {
        setErro(
          'Não foi possível atualizar as taxas em lote no Firestore. Tente novamente.'
        );
      }
    } finally {
      setSalvando(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="titulo-modal-taxas-lote"
      className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-[1px] flex items-center justify-center p-4"
    >
      <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-xl shadow-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <SlidersHorizontal className="w-5 h-5 text-blue-700" aria-hidden="true" />
            <div>
              <h2
                id="titulo-modal-taxas-lote"
                className="font-display text-base font-bold text-slate-900"
              >
                Atualizar taxas em lote
              </h2>
              <p className="text-xs text-slate-500 tabular-nums">
                {parceirosSelecionados.length} parceiro(s) selecionado(s)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar modal"
            className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5 max-h-[82vh] overflow-y-auto">
          {/* Resumo dos selecionados */}
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 text-xs text-slate-700 space-y-1">
            <p className="font-semibold text-slate-900">Parceiros incluídos neste lote:</p>
            <p className="font-mono text-slate-600 leading-relaxed">
              {previewParceiros
                .map((p) => `${p.codigo_parceiro} (${p.razao_social})`)
                .join(' · ')}
              {restantes > 0 ? ` · +${restantes} outro(s)` : ''}
            </p>
          </div>

          {erro && (
            <div
              role="alert"
              className="p-3 text-xs font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg"
            >
              {erro}
            </div>
          )}

          {/* Bloco 1: Conversão de Pontos */}
          <div className="border border-slate-200 rounded-xl p-4 space-y-3">
            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <span className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <Coins className="w-4 h-4 text-blue-700" aria-hidden="true" />
                <span>Taxa de conversão de pontos VTXMais</span>
              </span>
              <input
                type="checkbox"
                checked={atualizarConversao}
                onChange={(e) => setAtualizarConversao(e.target.checked)}
                className="w-4 h-4 accent-blue-700 rounded cursor-pointer"
              />
            </label>

            {atualizarConversao && (
              <div className="space-y-2.5 pt-1">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                  <label className="block space-y-1">
                    <span className="text-xs font-semibold text-slate-700">
                      Nova taxa (pts por R$ 1,00)
                    </span>
                    <input
                      type="number"
                      step="0.1"
                      min="0.1"
                      max="1000"
                      required={atualizarConversao}
                      value={taxaConversao}
                      onChange={(e) => setTaxaConversao(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                    />
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {[1, 1.5, 2, 3, 5].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setTaxaConversao(String(preset))}
                        className="px-2.5 py-1.5 text-xs font-mono font-semibold text-slate-700 bg-slate-100 hover:bg-blue-50 hover:text-blue-700 border border-slate-200 rounded-md transition-colors cursor-pointer tabular-nums"
                      >
                        {preset}x
                      </button>
                    ))}
                  </div>
                </div>
                <p className="text-[11px] text-slate-500">
                  Atualiza simultaneamente o cadastro do parceiro e a coleção auditável de
                  taxas personalizadas.
                </p>
              </div>
            )}
          </div>

          {/* Bloco 2: Taxas Vortex */}
          <div className="border border-slate-200 rounded-xl p-4 space-y-3">
            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <span className="text-sm font-bold text-slate-900">
                Taxas Vortex por modalidade (Crédito · Débito · Pix)
              </span>
              <input
                type="checkbox"
                checked={atualizarVortex}
                onChange={(e) => setAtualizarVortex(e.target.checked)}
                className="w-4 h-4 accent-blue-700 rounded cursor-pointer"
              />
            </label>

            {atualizarVortex && (
              <div className="space-y-3 pt-1">
                <div className="grid grid-cols-3 gap-3">
                  <label className="block space-y-1">
                    <span className="text-xs font-semibold text-slate-700">% Crédito</span>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      max="30"
                      required={atualizarVortex}
                      value={taxaCredito}
                      onChange={(e) => setTaxaCredito(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-xs font-semibold text-slate-700">% Débito</span>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      max="30"
                      required={atualizarVortex}
                      value={taxaDebito}
                      onChange={(e) => setTaxaDebito(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-xs font-semibold text-slate-700">% Pix</span>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      max="30"
                      required={atualizarVortex}
                      value={taxaPix}
                      onChange={(e) => setTaxaPix(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                    />
                  </label>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-500">
                    Padrão Vortex: 3,50% Créd · 3,50% Déb · 2,50% Pix
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setTaxaCredito(String(DEFAULT_VORTEX_TAXAS.credito));
                      setTaxaDebito(String(DEFAULT_VORTEX_TAXAS.debito));
                      setTaxaPix(String(DEFAULT_VORTEX_TAXAS.pix));
                    }}
                    className="text-xs font-semibold text-blue-700 hover:underline cursor-pointer"
                  >
                    Restaurar padrão
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="flex justify-end gap-3 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={salvando || (!atualizarConversao && !atualizarVortex)}
              className="inline-flex items-center gap-2 px-5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
              <span>
                {salvando
                  ? 'Aplicando lote...'
                  : `Aplicar a ${parceirosSelecionados.length} parceiro(s)`}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface BulkNotificacaoGrupoModalProps {
  parceirosSelecionados: ParceiroRecebedor[];
  adminApiToken: string | null;
  onClose: () => void;
  onSuccess: (mensagem: string) => void;
}

export function BulkNotificacaoGrupoModal({
  parceirosSelecionados,
  adminApiToken,
  onClose,
  onSuccess,
}: BulkNotificacaoGrupoModalProps) {
  const [canal, setCanal] = useState<CanalComunicadoParceiros>('ambos');
  const [titulo, setTitulo] = useState('');
  const [mensagem, setMensagem] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const parceirosNoLimite = parceirosSelecionados.slice(0, 200);
  const emailsUnicos = Array.from(
    new Set(
      parceirosNoLimite
        .map((p) => p.email.trim().toLowerCase())
        .filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e))
    )
  );

  const aplicarModelo = (modelo: 'taxas' | 'operacional') => {
    if (modelo === 'taxas') {
      setTitulo('Atualização nas condições de pontos VTXMais');
      setMensagem(
        'Informamos que revisamos os parâmetros de conversão de pontos VTXMais e taxas operacionais da sua conta parceira. Em caso de dúvidas ou solicitações comerciais, responda este contato.'
      );
    } else {
      setTitulo('Comunicado operacional · Vortex Pagamentos');
      setMensagem(
        'Prezado parceiro, compartilhamos uma atualização operacional sobre liquidação Pix/Cielo e acompanhamento em tempo real pelo portal Vortex Pagamentos.'
      );
    }
  };

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setErro(null);
    setEnviando(true);
    try {
      const res = await enviarNotificacaoGrupoParceiros({
        parceiros: parceirosNoLimite,
        titulo,
        mensagem,
        canal,
        adminApiToken,
      });

      const detalhesCanal: string[] = [];
      if (canal === 'email' || canal === 'ambos') {
        if (res.comunicado.status_email === 'enviado') {
          detalhesCanal.push(`${res.enviadosSmtpCount} e-mail(s) enviado(s) via SMTP`);
        } else if (res.comunicado.status_email === 'registrado_sem_smtp') {
          detalhesCanal.push(
            `${emailsUnicos.length} e-mail(s) registrado(s) (configure SMTP para disparo externo)`
          );
        } else {
          detalhesCanal.push(res.feedbackEmail || 'falha no disparo SMTP');
        }
      }
      if (canal === 'push' || canal === 'ambos') {
        detalhesCanal.push(
          res.comunicado.status_push === 'enviado_fcm'
            ? 'alerta push enviado via FCM'
            : 'notificação registrada na central em tempo real'
        );
      }

      onSuccess(
        `Comunicado "${res.comunicado.titulo}" gravado para ${res.comunicado.qtd_parceiros} parceiro(s): ${detalhesCanal.join(
          ' · '
        )}.`
      );
    } catch (error) {
      if (error instanceof ValidationError) {
        setErro(error.message);
      } else {
        setErro('Não foi possível enviar a notificação em grupo.');
      }
    } finally {
      setEnviando(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="titulo-modal-notificacao-grupo"
      className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-[1px] flex items-center justify-center p-4"
    >
      <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-xl shadow-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Mail className="w-5 h-5 text-blue-700" aria-hidden="true" />
            <div>
              <h2
                id="titulo-modal-notificacao-grupo"
                className="font-display text-base font-bold text-slate-900"
              >
                Enviar notificação em grupo
              </h2>
              <p className="text-xs text-slate-500 tabular-nums">
                {parceirosNoLimite.length} parceiro(s) · {emailsUnicos.length} e-mail(s)
                cadastrado(s)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar modal"
            className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4 max-h-[82vh] overflow-y-auto">
          {parceirosSelecionados.length > 200 && (
            <div className="p-3 text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg">
              O envio em grupo suporta até 200 parceiros por comunicado. Os primeiros 200
              parceiros selecionados serão incluídos.
            </div>
          )}

          {erro && (
            <div
              role="alert"
              className="p-3 text-xs font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg"
            >
              {erro}
            </div>
          )}

          {/* Canal */}
          <div className="space-y-1.5">
            <span className="text-xs font-semibold text-slate-700 block">
              Canal de entrega
            </span>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { id: 'ambos', label: 'E-mail + Push' },
                  { id: 'email', label: 'Somente E-mail' },
                  { id: 'push', label: 'Somente Push / App' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setCanal(opt.id)}
                  className={`px-3 py-2 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                    canal === opt.id
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Modelos rápidos */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-slate-500 font-medium">Modelos rápidos:</span>
            <button
              type="button"
              onClick={() => aplicarModelo('taxas')}
              className="px-2.5 py-1 font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md cursor-pointer"
            >
              Revisão de taxas/pontos
            </button>
            <button
              type="button"
              onClick={() => aplicarModelo('operacional')}
              className="px-2.5 py-1 font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-md cursor-pointer"
            >
              Comunicado operacional
            </button>
          </div>

          <label className="block space-y-1">
            <span className="text-xs font-semibold text-slate-700">
              Assunto / Título *
            </span>
            <input
              type="text"
              required
              minLength={3}
              maxLength={120}
              value={titulo}
              onChange={(e) => setTitulo(e.target.value)}
              placeholder="Ex: Nova tabela de conversão de pontos VTXMais"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
            />
          </label>

          <label className="block space-y-1">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-700">Mensagem *</span>
              <span className="font-mono text-slate-400 tabular-nums">
                {mensagem.length}/1000
              </span>
            </div>
            <textarea
              required
              minLength={5}
              maxLength={1000}
              rows={4}
              value={mensagem}
              onChange={(e) => setMensagem(e.target.value)}
              placeholder="Escreva a comunicação que será enviada aos parceiros selecionados..."
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700 resize-y"
            />
          </label>

          {/* Prévia dos destinatários */}
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 text-xs space-y-1">
            <p className="font-semibold text-slate-900 flex items-center gap-1.5">
              <BellRing className="w-3.5 h-3.5 text-blue-700" aria-hidden="true" />
              <span>Destinatários ({parceirosNoLimite.length} parceiro(s))</span>
            </p>
            <p className="text-slate-600 break-words leading-relaxed">
              {emailsUnicos.length > 0
                ? emailsUnicos.slice(0, 6).join(', ') +
                  (emailsUnicos.length > 6
                    ? ` e +${emailsUnicos.length - 6} e-mail(s)`
                    : '')
                : 'Nenhum endereço de e-mail válido encontrado na seleção.'}
            </p>
          </div>

          <div className="flex justify-end gap-3 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={enviando}
              className="inline-flex items-center gap-2 px-5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg cursor-pointer"
            >
              <Send className="w-4 h-4" aria-hidden="true" />
              <span>
                {enviando
                  ? 'Enviando...'
                  : `Enviar para ${parceirosNoLimite.length} parceiro(s)`}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
