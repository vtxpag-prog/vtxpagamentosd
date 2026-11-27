import { useState, type FormEvent } from 'react';
import { ChevronDown, CheckCircle2, Mail, Phone, MapPin, ExternalLink } from 'lucide-react';
import { FAQ_ITEMS, INSTITUTIONAL_INFO } from '../data/landingData';
import { ValidationError } from '../services/clientesService';
import {
  EMAIL_ATENDIMENTO_VORTEX,
  enviarMensagemContato,
  type MensagemContato,
} from '../services/contatoService';
import { formatPhoneBR } from '../utils/formatters';

interface ContactFormState {
  nome: string;
  email: string;
  telefone: string;
  mensagem: string;
}

export function FaqContactSection() {
  const [openFaqId, setOpenFaqId] = useState<string | null>(FAQ_ITEMS[0].id);
  const [form, setForm] = useState<ContactFormState>({
    nome: '',
    email: '',
    telefone: '',
    mensagem: '',
  });
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [submitted, setSubmitted] = useState<MensagemContato | null>(null);

  const toggleFaq = (id: string) => {
    setOpenFaqId((current) => (current === id ? null : id));
  };

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setErrorMsg(null);

    if (
      !form.nome.trim() ||
      !form.email.trim() ||
      !form.telefone.trim() ||
      !form.mensagem.trim()
    ) {
      setErrorMsg('Preencha todos os campos obrigatórios antes de enviar.');
      return;
    }

    setSending(true);
    try {
      const saved = await enviarMensagemContato(form);
      setSubmitted(saved);
    } catch (error) {
      if (error instanceof ValidationError) {
        setErrorMsg(error.message);
      } else {
        setErrorMsg('Não foi possível registrar sua mensagem. Tente novamente.');
      }
    } finally {
      setSending(false);
    }
  };

  const handleResetContact = () => {
    setForm({ nome: '', email: '', telefone: '', mensagem: '' });
    setSubmitted(null);
    setErrorMsg(null);
  };

  const mailtoHref = `mailto:${EMAIL_ATENDIMENTO_VORTEX}?subject=${encodeURIComponent(
    `Atendimento & Parcerias Vortex — ${form.nome || 'Contato'}`
  )}&body=${encodeURIComponent(
    `Nome: ${form.nome}\nE-mail: ${form.email}\nTelefone/WhatsApp: ${form.telefone}\n\nMensagem:\n${form.mensagem}`
  )}`;

  return (
    <section id="contato" className="bg-white py-16 lg:py-24 border-b border-slate-200">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-start">
          {/* Coluna Esquerda: Perguntas Frequentes */}
          <div className="lg:col-span-6 space-y-6">
            <div className="space-y-3">
              <p className="text-xs sm:text-sm font-medium text-blue-700">
                Seção 05 · Perguntas frequentes
              </p>
              <h2 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight text-balance">
                Dúvidas sobre o código VTX, pagamentos e pontos VTXMais.
              </h2>
            </div>

            <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl bg-slate-50/50">
              {FAQ_ITEMS.map((item) => {
                const isOpen = openFaqId === item.id;
                return (
                  <div key={item.id} className="p-5 sm:p-6">
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      onClick={() => toggleFaq(item.id)}
                      className="w-full flex items-center justify-between gap-4 text-left cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 rounded-md"
                    >
                      <span className="font-display text-sm sm:text-base font-semibold text-slate-900">
                        {item.pergunta}
                      </span>
                      <ChevronDown
                        className={`w-4 h-4 text-slate-500 shrink-0 transition-transform duration-200 ${
                          isOpen ? 'rotate-180 text-blue-700' : ''
                        }`}
                        aria-hidden="true"
                      />
                    </button>
                    {isOpen && (
                      <p className="mt-3 text-sm text-slate-600 leading-relaxed">
                        {item.resposta}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Coluna Direita: Contato Institucional */}
          <div className="lg:col-span-6 space-y-6">
            <div className="space-y-3">
              <p className="text-xs sm:text-sm font-medium text-blue-700">
                Atendimento & Parcerias
              </p>
              <h2 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight text-balance">
                Fale com a equipe Vortex Pagamentos.
              </h2>
              <p className="text-sm sm:text-base text-slate-600">
                Quer credenciar sua empresa como parceira recebedora ou tirar dúvidas sobre
                o programa VTXMais? Envie sua mensagem diretamente para{' '}
                <a
                  href={`mailto:${EMAIL_ATENDIMENTO_VORTEX}`}
                  className="font-mono text-xs sm:text-sm font-semibold text-blue-700 hover:underline"
                >
                  {EMAIL_ATENDIMENTO_VORTEX}
                </a>
                .
              </p>
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-xl p-6 sm:p-8">
              {submitted ? (
                <div className="space-y-4 py-4">
                  <div className="flex items-center gap-3 text-emerald-700">
                    <CheckCircle2 className="w-6 h-6 shrink-0" aria-hidden="true" />
                    <h3 className="font-display text-lg font-bold text-slate-900">
                      {submitted.email_status === 'enviado'
                        ? 'Mensagem enviada por e-mail com sucesso'
                        : 'Mensagem registrada no atendimento Vortex'}
                    </h3>
                  </div>
                  <p className="text-sm text-slate-600 leading-relaxed">
                    Obrigado, <span className="font-semibold text-slate-900">{form.nome}</span>.
                    Sua solicitação (<span className="font-mono text-xs">{submitted.id}</span>) foi
                    registrada para o atendimento em{' '}
                    <span className="font-mono text-xs font-semibold text-slate-900">
                      {EMAIL_ATENDIMENTO_VORTEX}
                    </span>{' '}
                    e retornaremos para{' '}
                    <span className="font-mono text-xs text-slate-800">{form.email}</span> em
                    breve.
                  </p>
                  {submitted.email_mensagem && (
                    <p
                      className={`text-xs font-medium px-3 py-2 rounded-lg border ${
                        submitted.email_status === 'enviado'
                          ? 'text-emerald-800 bg-emerald-50 border-emerald-200'
                          : 'text-amber-800 bg-amber-50 border-amber-200'
                      }`}
                    >
                      {submitted.email_mensagem}
                    </p>
                  )}
                  <div className="flex flex-wrap items-center gap-3">
                    <a
                      href={mailtoHref}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors"
                    >
                      <Mail className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Abrir no meu e-mail</span>
                      <ExternalLink className="w-3 h-3" aria-hidden="true" />
                    </a>
                    <button
                      type="button"
                      onClick={handleResetContact}
                      className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
                    >
                      Enviar outra mensagem
                    </button>
                  </div>
                </div>
              ) : (
                <form onSubmit={handleSubmit} noValidate className="space-y-4">
                  {errorMsg && (
                    <div
                      role="alert"
                      className="p-3 text-xs sm:text-sm font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg"
                    >
                      {errorMsg}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <label className="block space-y-1.5">
                      <span className="text-xs font-semibold text-slate-700">
                        Nome completo *
                      </span>
                      <input
                        type="text"
                        required
                        value={form.nome}
                        onChange={(e) => setForm({ ...form, nome: e.target.value })}
                        placeholder="Seu nome"
                        className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-700"
                      />
                    </label>

                    <label className="block space-y-1.5">
                      <span className="text-xs font-semibold text-slate-700">
                        Telefone / WhatsApp *
                      </span>
                      <input
                        type="tel"
                        required
                        value={form.telefone}
                        onChange={(e) =>
                          setForm({ ...form, telefone: formatPhoneBR(e.target.value) })
                        }
                        placeholder="(31) 99999-9999"
                        className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-700"
                      />
                    </label>
                  </div>

                  <label className="block space-y-1.5">
                    <span className="text-xs font-semibold text-slate-700">E-mail *</span>
                    <input
                      type="email"
                      required
                      value={form.email}
                      onChange={(e) => setForm({ ...form, email: e.target.value })}
                      placeholder="voce@empresa.com.br"
                      className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-700"
                    />
                  </label>

                  <label className="block space-y-1.5">
                    <span className="text-xs font-semibold text-slate-700">Mensagem *</span>
                    <textarea
                      rows={3}
                      required
                      value={form.mensagem}
                      onChange={(e) => setForm({ ...form, mensagem: e.target.value })}
                      placeholder="Conte como podemos ajudar sua empresa ou tirar suas dúvidas..."
                      className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-700 resize-none"
                    />
                  </label>

                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <button
                      type="submit"
                      disabled={sending}
                      className="w-full sm:w-auto px-6 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
                    >
                      {sending ? 'Enviando mensagem...' : 'Enviar mensagem'}
                    </button>
                    <span className="text-xs text-slate-500">
                      Destino: <span className="font-mono">{EMAIL_ATENDIMENTO_VORTEX}</span>
                    </span>
                  </div>
                </form>
              )}

              {/* Canais Diretos */}
              <div className="mt-6 pt-5 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-slate-600">
                <a
                  href={`mailto:${EMAIL_ATENDIMENTO_VORTEX}`}
                  className="flex items-center gap-2 hover:text-blue-700 transition-colors"
                >
                  <Mail className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
                  <span className="truncate font-mono">{EMAIL_ATENDIMENTO_VORTEX}</span>
                </a>
                <div className="flex items-center gap-2">
                  <Phone className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
                  <span className="tabular-nums">{INSTITUTIONAL_INFO.telefone}</span>
                </div>
                <div className="sm:col-span-2 flex items-center gap-2">
                  <MapPin className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
                  <span>{INSTITUTIONAL_INFO.endereco}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
