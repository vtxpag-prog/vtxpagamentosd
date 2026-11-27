import { useMemo, useState, type DragEvent, type FormEvent } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  Calendar,
  Download,
  Edit3,
  Kanban,
  MessageCircle,
  Plus,
  Search,
  UserPlus,
  X,
} from 'lucide-react';
import {
  atualizarCrmEmpresa,
  atualizarCrmLead,
  criarCrmEmpresa,
  criarCrmLead,
  importarParceiroParaCrm,
  KANBAN_COLUNAS,
  moverLeadKanban,
  type CrmEmpresa,
  type CrmLead,
  type EtapaKanban,
} from '../services/crmService';
import { ValidationError } from '../services/clientesService';
import type { ParceiroRecebedor } from '../services/pagamentosService';
import { formatCpfCnpj, formatPhoneBR, onlyDigits } from '../utils/formatters';

interface AdminCrmKanbanSectionProps {
  empresas: CrmEmpresa[];
  leads: CrmLead[];
  parceiros: ParceiroRecebedor[];
  usuarioAtual: string;
  onRefresh: () => Promise<void>;
}

function formatBRL(value: number): string {
  return value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

const EMPRESA_ACCENTS = [
  {
    borderLeft: 'border-l-blue-700',
    box: 'bg-blue-50/70 border-blue-200',
    code: 'text-blue-800',
    tabActive: 'bg-blue-700 text-white border-blue-700',
  },
  {
    borderLeft: 'border-l-emerald-700',
    box: 'bg-emerald-50/70 border-emerald-200',
    code: 'text-emerald-800',
    tabActive: 'bg-emerald-700 text-white border-emerald-700',
  },
  {
    borderLeft: 'border-l-indigo-700',
    box: 'bg-indigo-50/70 border-indigo-200',
    code: 'text-indigo-800',
    tabActive: 'bg-indigo-700 text-white border-indigo-700',
  },
  {
    borderLeft: 'border-l-amber-700',
    box: 'bg-amber-50/70 border-amber-200',
    code: 'text-amber-900',
    tabActive: 'bg-amber-700 text-white border-amber-700',
  },
];

export function AdminCrmKanbanSection({
  empresas,
  leads,
  parceiros,
  usuarioAtual,
  onRefresh,
}: AdminCrmKanbanSectionProps) {
  const [subAba, setSubAba] = useState<'kanban' | 'empresas'>('kanban');
  const [filtroEmpresaId, setFiltroEmpresaId] = useState<string>('todas');
  const [buscaTexto, setBuscaTexto] = useState('');
  const [dragLeadId, setDragLeadId] = useState<string | null>(null);
  const [dropColunaAtiva, setDropColunaAtiva] = useState<EtapaKanban | null>(null);
  const [movendoId, setMovendoId] = useState<string | null>(null);

  // Modal Empresa Cliente
  const [empresaModalAberto, setEmpresaModalAberto] = useState(false);
  const [empresaEditando, setEmpresaEditando] = useState<CrmEmpresa | null>(null);
  const [eRazao, setERazao] = useState('');
  const [eCnpj, setECnpj] = useState('');
  const [eSegmento, setESegmento] = useState('');
  const [eResponsavel, setEResponsavel] = useState('');
  const [eTelefone, setETelefone] = useState('');
  const [eEmail, setEEmail] = useState('');
  const [eCidadeUf, setECidadeUf] = useState('');
  const [eObs, setEObs] = useState('');
  const [eAtivo, setEAtivo] = useState(true);
  const [eErro, setEErro] = useState<string | null>(null);
  const [eSalvando, setESalvando] = useState(false);

  // Modal Lead / Cliente da Empresa
  const [leadModalAberto, setLeadModalAberto] = useState(false);
  const [leadEditando, setLeadEditando] = useState<CrmLead | null>(null);
  const [lEmpresaId, setLEmpresaId] = useState('');
  const [lNome, setLNome] = useState('');
  const [lCpfCnpj, setLCpfCnpj] = useState('');
  const [lEmail, setLEmail] = useState('');
  const [lTelefone, setLTelefone] = useState('');
  const [lOrigem, setLOrigem] = useState('Carteira da Empresa');
  const [lValor, setLValor] = useState('1500.00');
  const [lEtapa, setLEtapa] = useState<EtapaKanban>('novo_lead');
  const [lResponsavel, setLResponsavel] = useState(usuarioAtual);
  const [lProximoContato, setLProximoContato] = useState('');
  const [lNotas, setLNotas] = useState('');
  const [lErro, setLErro] = useState<string | null>(null);
  const [lSalvando, setLSalvando] = useState(false);

  const [importandoParceiro, setImportandoParceiro] = useState(false);

  const leadsFiltrados = useMemo(() => {
    const q = buscaTexto.trim().toLowerCase();
    return leads.filter((lead) => {
      if (filtroEmpresaId !== 'todas' && lead.empresa_id !== filtroEmpresaId) {
        return false;
      }
      if (!q) return true;
      return (
        lead.nome_cliente.toLowerCase().includes(q) ||
        lead.empresa_nome.toLowerCase().includes(q) ||
        lead.email.toLowerCase().includes(q) ||
        lead.telefone.toLowerCase().includes(q) ||
        lead.id.toLowerCase().includes(q)
      );
    });
  }, [leads, filtroEmpresaId, buscaTexto]);

  const empresaSelecionada = useMemo(
    () => empresas.find((emp) => emp.id === filtroEmpresaId) ?? null,
    [empresas, filtroEmpresaId]
  );

  const accentByEmpresaId = useMemo(() => {
    const map = new Map<string, (typeof EMPRESA_ACCENTS)[number]>();
    empresas.forEach((emp, idx) => {
      map.set(emp.id, EMPRESA_ACCENTS[idx % EMPRESA_ACCENTS.length]);
    });
    return map;
  }, [empresas]);

  const metricas = useMemo(() => {
    const base = empresaSelecionada
      ? leads.filter((l) => l.empresa_id === empresaSelecionada.id)
      : leads;
    const ativos = base.filter(
      (l) => l.etapa_kanban !== 'fechado_ganho' && l.etapa_kanban !== 'perdido'
    );
    const pipeline = ativos.reduce((acc, l) => acc + l.valor_estimado, 0);
    const ganhos = base
      .filter((l) => l.etapa_kanban === 'fechado_ganho')
      .reduce((acc, l) => acc + l.valor_estimado, 0);
    return {
      totalEmpresas: empresas.length,
      totalLeads: base.length,
      negociacoesAtivas: ativos.length,
      pipeline,
      ganhos,
    };
  }, [empresas.length, leads, empresaSelecionada]);

  const abrirNovaEmpresa = () => {
    setEmpresaEditando(null);
    setERazao('');
    setECnpj('');
    setESegmento('');
    setEResponsavel('');
    setETelefone('');
    setEEmail('');
    setECidadeUf('');
    setEObs('');
    setEAtivo(true);
    setEErro(null);
    setEmpresaModalAberto(true);
  };

  const abrirEditarEmpresa = (emp: CrmEmpresa) => {
    setEmpresaEditando(emp);
    setERazao(emp.razao_social);
    setECnpj(emp.cnpj);
    setESegmento(emp.segmento);
    setEResponsavel(emp.responsavel_comercial);
    setETelefone(emp.telefone);
    setEEmail(emp.email);
    setECidadeUf(emp.cidade_uf);
    setEObs(emp.observacoes);
    setEAtivo(emp.ativo);
    setEErro(null);
    setEmpresaModalAberto(true);
  };

  const handleSalvarEmpresa = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setEErro(null);
    setESalvando(true);
    try {
      if (empresaEditando) {
        await atualizarCrmEmpresa(empresaEditando.id, {
          razao_social: eRazao,
          cnpj: eCnpj,
          segmento: eSegmento,
          responsavel_comercial: eResponsavel,
          telefone: eTelefone,
          email: eEmail,
          cidade_uf: eCidadeUf,
          observacoes: eObs,
          ativo: eAtivo,
        });
      } else {
        await criarCrmEmpresa(
          {
            razao_social: eRazao,
            cnpj: eCnpj,
            segmento: eSegmento,
            responsavel_comercial: eResponsavel,
            telefone: eTelefone,
            email: eEmail,
            cidade_uf: eCidadeUf,
            observacoes: eObs,
          },
          usuarioAtual
        );
      }
      setEmpresaModalAberto(false);
      await onRefresh();
    } catch (error) {
      if (error instanceof ValidationError) {
        setEErro(error.message);
      } else {
        setEErro('Não foi possível salvar a empresa cliente no CRM.');
      }
    } finally {
      setESalvando(false);
    }
  };

  const handleImportarParceiros = async () => {
    setImportandoParceiro(true);
    try {
      const cnpjsExistentes = new Set(empresas.map((e) => e.cnpj));
      const novos = parceiros.filter((p) => !cnpjsExistentes.has(p.cnpj));
      for (const p of novos) {
        await importarParceiroParaCrm(p, usuarioAtual);
      }
      await onRefresh();
    } finally {
      setImportandoParceiro(false);
    }
  };

  const abrirNovoLead = (empresaPreSelecionada?: string) => {
    const primeiraAtiva =
      empresaPreSelecionada ??
      (filtroEmpresaId !== 'todas' ? filtroEmpresaId : empresas[0]?.id ?? '');
    setLeadEditando(null);
    setLEmpresaId(primeiraAtiva);
    setLNome('');
    setLCpfCnpj('');
    setLEmail('');
    setLTelefone('');
    setLOrigem('Carteira da Empresa');
    setLValor('1500.00');
    setLEtapa('novo_lead');
    setLResponsavel(usuarioAtual);
    setLProximoContato('');
    setLNotas('');
    setLErro(null);
    setLeadModalAberto(true);
  };

  const abrirEditarLead = (lead: CrmLead) => {
    setLeadEditando(lead);
    setLEmpresaId(lead.empresa_id);
    setLNome(lead.nome_cliente);
    setLCpfCnpj(lead.cpf_cnpj);
    setLEmail(lead.email);
    setLTelefone(lead.telefone);
    setLOrigem(lead.origem);
    setLValor(lead.valor_estimado.toFixed(2));
    setLEtapa(lead.etapa_kanban);
    setLResponsavel(lead.responsavel);
    setLProximoContato(lead.proximo_contato);
    setLNotas(lead.notas);
    setLErro(null);
    setLeadModalAberto(true);
  };

  const handleSalvarLead = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setLErro(null);
    const empresaObj = empresas.find((emp) => emp.id === lEmpresaId);
    if (!empresaObj) {
      setLErro('Cadastre e selecione uma empresa cliente antes de salvar o lead.');
      return;
    }

    setLSalvando(true);
    try {
      const payload = {
        empresa_id: empresaObj.id,
        empresa_nome: empresaObj.razao_social,
        nome_cliente: lNome,
        cpf_cnpj: lCpfCnpj,
        email: lEmail,
        telefone: lTelefone,
        origem: lOrigem,
        valor_estimado: Number(lValor.replace(',', '.')) || 0,
        etapa_kanban: lEtapa,
        responsavel: lResponsavel,
        proximo_contato: lProximoContato,
        notas: lNotas,
      };
      if (leadEditando) {
        await atualizarCrmLead(leadEditando.id, payload);
      } else {
        await criarCrmLead(payload);
      }
      setLeadModalAberto(false);
      await onRefresh();
    } catch (error) {
      if (error instanceof ValidationError) {
        setLErro(error.message);
      } else {
        setLErro('Não foi possível salvar o lead no CRM.');
      }
    } finally {
      setLSalvando(false);
    }
  };

  const handleMoverEtapa = async (leadId: string, novaEtapa: EtapaKanban) => {
    const atual = leads.find((l) => l.id === leadId)?.etapa_kanban;
    setMovendoId(leadId);
    try {
      await moverLeadKanban(leadId, novaEtapa, atual);
      await onRefresh();
    } finally {
      setMovendoId(null);
    }
  };

  const handleDragStart = (e: DragEvent<HTMLDivElement>, leadId: string) => {
    setDragLeadId(leadId);
    e.dataTransfer.setData('text/plain', leadId);
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleDropColuna = async (
    e: DragEvent<HTMLDivElement>,
    colunaId: EtapaKanban
  ) => {
    e.preventDefault();
    setDropColunaAtiva(null);
    const droppedId = e.dataTransfer.getData('text/plain') || dragLeadId;
    setDragLeadId(null);
    if (!droppedId) return;
    const alvo = leads.find((l) => l.id === droppedId);
    if (!alvo || alvo.etapa_kanban === colunaId) return;
    await handleMoverEtapa(droppedId, colunaId);
  };

  const parceirosPendentesImportacao = useMemo(() => {
    const cnpjs = new Set(empresas.map((e) => e.cnpj));
    return parceiros.filter((p) => !cnpjs.has(p.cnpj)).length;
  }, [empresas, parceiros]);

  return (
    <div className="space-y-6">
      {/* Cabeçalho + Ações Principais */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900">
            CRM Interno & Kanban Comercial Vórtex
          </h1>
          <p className="text-sm text-slate-600">
            Cadastre as empresas clientes da Vórtex, os clientes/leads vinculados a cada
            empresa e acompanhe as negociações futuras pelo quadro Kanban.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={abrirNovaEmpresa}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-semibold text-slate-800 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg transition-colors cursor-pointer"
          >
            <Building2 className="w-4 h-4" aria-hidden="true" />
            <span>Nova Empresa Cliente</span>
          </button>

          <button
            type="button"
            onClick={() => abrirNovoLead()}
            disabled={empresas.length === 0}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
          >
            <UserPlus className="w-4 h-4" aria-hidden="true" />
            <span>Novo Lead / Cliente</span>
          </button>
        </div>
      </div>

      {/* KPIs Comerciais */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
          <p className="text-xs font-medium text-slate-500">Empresas Clientes</p>
          <p className="font-display text-2xl font-bold text-slate-900 tabular-nums">
            {metricas.totalEmpresas}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
          <p className="text-xs font-medium text-slate-500">Leads Cadastrados</p>
          <p className="font-display text-2xl font-bold text-slate-900 tabular-nums">
            {metricas.totalLeads}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
          <p className="text-xs font-medium text-slate-500">Pipeline em Negociação</p>
          <p className="font-display text-xl sm:text-2xl font-bold text-blue-700 tabular-nums">
            {formatBRL(metricas.pipeline)}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
          <p className="text-xs font-medium text-slate-500">Negócios Fechados</p>
          <p className="font-display text-xl sm:text-2xl font-bold text-emerald-700 tabular-nums">
            {formatBRL(metricas.ganhos)}
          </p>
        </div>
      </div>

      {/* Alternador Sub-abas: Kanban vs Empresas Clientes */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setSubAba('kanban')}
            className={`inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-semibold rounded-lg transition-colors cursor-pointer ${
              subAba === 'kanban'
                ? 'bg-slate-900 text-white'
                : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
            }`}
          >
            <Kanban className="w-4 h-4" aria-hidden="true" />
            <span>Kanban de Negociações ({leadsFiltrados.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setSubAba('empresas')}
            className={`inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-semibold rounded-lg transition-colors cursor-pointer ${
              subAba === 'empresas'
                ? 'bg-slate-900 text-white'
                : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
            }`}
          >
            <Building2 className="w-4 h-4" aria-hidden="true" />
            <span>Empresas Clientes ({empresas.length})</span>
          </button>
        </div>

        {parceirosPendentesImportacao > 0 && (
          <button
            type="button"
            onClick={() => void handleImportarParceiros()}
            disabled={importandoParceiro}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>
              {importandoParceiro
                ? 'Importando...'
                : `Importar ${parceirosPendentesImportacao} parceiro(s) para o CRM`}
            </span>
          </button>
        )}
      </div>

      {/* ALERTA QUANDO NÃO HÁ EMPRESAS */}
      {empresas.length === 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1 text-sm text-amber-950">
            <p className="font-bold">Cadastre a primeira Empresa Cliente para iniciar</p>
            <p className="text-xs text-amber-900">
              No CRM da Vórtex, cada lead/cliente é vinculado a uma empresa cliente.
              Cadastre manualmente ou importe os parceiros recebedores já existentes.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {parceiros.length > 0 && (
              <button
                type="button"
                onClick={() => void handleImportarParceiros()}
                disabled={importandoParceiro}
                className="px-3.5 py-2 text-xs font-semibold text-amber-950 bg-amber-100 hover:bg-amber-200 border border-amber-300 rounded-lg cursor-pointer"
              >
                Importar parceiros da base
              </button>
            )}
            <button
              type="button"
              onClick={abrirNovaEmpresa}
              className="px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer"
            >
              Cadastrar empresa
            </button>
          </div>
        </div>
      )}

      {/* SUB-ABA 1: QUADRO KANBAN */}
      {subAba === 'kanban' && (
        <div className="space-y-4">
          {/* Seletor Rápido de Kanban por Empresa Parceira/Cliente */}
          {empresas.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2.5">
              <p className="text-xs font-semibold text-slate-700">
                Gerar Kanban por Empresa Parceira / Cliente (clique para isolar os compradores de cada empresa):
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setFiltroEmpresaId('todas')}
                  className={`inline-flex items-center gap-2 px-3 py-1.5 text-xs font-semibold border rounded-lg transition-colors cursor-pointer ${
                    filtroEmpresaId === 'todas'
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  <span>Todas as Empresas</span>
                  <span className="font-mono tabular-nums opacity-80">
                    ({leads.length})
                  </span>
                </button>
                {empresas.map((emp) => {
                  const qtd = leads.filter((l) => l.empresa_id === emp.id).length;
                  const accent =
                    accentByEmpresaId.get(emp.id) ?? EMPRESA_ACCENTS[0];
                  const ativo = filtroEmpresaId === emp.id;
                  return (
                    <button
                      key={emp.id}
                      type="button"
                      onClick={() => setFiltroEmpresaId(emp.id)}
                      className={`inline-flex items-center gap-2 px-3 py-1.5 text-xs font-semibold border rounded-lg transition-colors cursor-pointer ${
                        ativo
                          ? accent.tabActive
                          : 'bg-white text-slate-800 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <Building2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span className="font-mono">{emp.id}</span>
                      <span>· {emp.razao_social}</span>
                      <span className="font-mono tabular-nums opacity-80">
                        ({qtd})
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Banner Identificador quando um Kanban individual de empresa é gerado */}
          {empresaSelecionada && (
            <div
              className={`border border-l-4 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4 ${
                (accentByEmpresaId.get(empresaSelecionada.id) ?? EMPRESA_ACCENTS[0])
                  .box
              } ${
                (accentByEmpresaId.get(empresaSelecionada.id) ?? EMPRESA_ACCENTS[0])
                  .borderLeft
              }`}
            >
              <div className="space-y-1">
                <p className="font-mono text-xs font-bold uppercase tracking-wide text-slate-600">
                  Kanban Exclusivo · {empresaSelecionada.id} ·{' '}
                  {empresaSelecionada.cnpj || 'CNPJ não informado'}
                </p>
                <h2 className="font-display text-base sm:text-lg font-bold text-slate-900">
                  Compradores / Clientes de {empresaSelecionada.razao_social}
                </h2>
                <p className="text-xs text-slate-700">
                  Todos os{' '}
                  <span className="font-mono font-bold tabular-nums">
                    {leadsFiltrados.length}
                  </span>{' '}
                  comprador(es) exibidos neste quadro são clientes finais vinculados à{' '}
                  <span className="font-semibold">
                    {empresaSelecionada.razao_social}
                  </span>{' '}
                  para aquisição de pontos de benefícios.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => abrirNovoLead(empresaSelecionada.id)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Novo comprador desta empresa</span>
                </button>
                <button
                  type="button"
                  onClick={() => setFiltroEmpresaId('todas')}
                  className="px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg cursor-pointer"
                >
                  Mostrar todas
                </button>
              </div>
            </div>
          )}

          {/* Filtros do Kanban */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 bg-white border border-slate-200 rounded-xl p-4">
            <div className="md:col-span-7 relative">
              <Search
                className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2"
                aria-hidden="true"
              />
              <input
                type="text"
                value={buscaTexto}
                onChange={(e) => setBuscaTexto(e.target.value)}
                placeholder="Filtrar leads por nome do comprador, empresa parceira, e-mail ou WhatsApp..."
                className="w-full pl-9 pr-3.5 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
              />
            </div>

            <div className="md:col-span-5">
              <select
                value={filtroEmpresaId}
                onChange={(e) => setFiltroEmpresaId(e.target.value)}
                className="w-full px-3.5 py-2 text-sm border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
              >
                <option value="todas">Todas as Empresas Clientes</option>
                {empresas.map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.id} · {emp.razao_social}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Colunas Kanban com Scroll Horizontal */}
          <div className="overflow-x-auto pb-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4 min-w-[280px]">
              {KANBAN_COLUNAS.map((coluna, colIndex) => {
                const cards = leadsFiltrados.filter(
                  (l) => l.etapa_kanban === coluna.id
                );
                const somaColuna = cards.reduce((acc, c) => acc + c.valor_estimado, 0);
                const isDropOver = dropColunaAtiva === coluna.id;

                return (
                  <div
                    key={coluna.id}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDropColunaAtiva(coluna.id);
                    }}
                    onDragLeave={() => setDropColunaAtiva(null)}
                    onDrop={(e) => void handleDropColuna(e, coluna.id)}
                    className={`bg-slate-100/80 border rounded-xl border-t-4 ${
                      coluna.accentClass
                    } flex flex-col min-h-[360px] transition-colors ${
                      isDropOver
                        ? 'border-blue-600 bg-blue-50/50'
                        : 'border-slate-200'
                    }`}
                  >
                    <div className="p-3.5 border-b border-slate-200/80 bg-white rounded-t-lg space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="font-display text-xs font-bold text-slate-900 uppercase tracking-wide">
                          {coluna.titulo}
                        </h3>
                        <span className="font-mono text-xs font-bold text-slate-700 tabular-nums">
                          {cards.length}
                        </span>
                      </div>
                      <p className="font-mono text-xs font-semibold text-blue-700 tabular-nums">
                        {formatBRL(somaColuna)}
                      </p>
                    </div>

                    <div className="p-2.5 space-y-2.5 flex-1">
                      {cards.length === 0 ? (
                        <div className="py-8 text-center text-[11px] text-slate-400">
                          Arraste ou mova leads para esta etapa
                        </div>
                      ) : (
                        cards.map((lead) => {
                          const waDigits = onlyDigits(lead.telefone);
                          const waHref = waDigits
                            ? `https://wa.me/${
                                waDigits.startsWith('55') ? waDigits : `55${waDigits}`
                              }?text=${encodeURIComponent(
                                `Olá ${lead.nome_cliente}! Aqui é da Vórtex Pagamentos (${lead.empresa_nome}).`
                              )}`
                            : null;
                          const prevCol =
                            colIndex > 0 ? KANBAN_COLUNAS[colIndex - 1].id : null;
                          const nextCol =
                            colIndex < KANBAN_COLUNAS.length - 1
                              ? KANBAN_COLUNAS[colIndex + 1].id
                              : null;
                          const accent =
                            accentByEmpresaId.get(lead.empresa_id) ??
                            EMPRESA_ACCENTS[0];

                          return (
                            <div
                              key={lead.id}
                              draggable
                              onDragStart={(e) => handleDragStart(e, lead.id)}
                              className={`bg-white border border-slate-200 border-l-4 ${
                                accent.borderLeft
                              } rounded-lg p-3 space-y-2.5 cursor-grab active:cursor-grabbing hover:border-blue-400 transition-colors ${
                                movendoId === lead.id ? 'opacity-60' : ''
                              }`}
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <p className="font-mono text-[10px] font-semibold text-blue-700">
                                    {lead.id}
                                  </p>
                                  <p className="font-display text-sm font-bold text-slate-900 truncate">
                                    {lead.nome_cliente}
                                  </p>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => abrirEditarLead(lead)}
                                  title="Editar lead"
                                  className="p-1 text-slate-400 hover:text-slate-900 cursor-pointer shrink-0"
                                >
                                  <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                                </button>
                              </div>

                              <div
                                className={`border rounded-md px-2.5 py-1.5 space-y-0.5 ${accent.box}`}
                              >
                                <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                                  Cliente de
                                </p>
                                <p className="text-[11px] font-bold text-slate-900 leading-snug">
                                  {lead.empresa_nome}
                                </p>
                                <p className={`font-mono text-[10px] font-semibold ${accent.code}`}>
                                  {lead.empresa_id}
                                </p>
                              </div>

                              {lead.origem && (
                                <p className="text-[11px] font-medium text-slate-700 truncate">
                                  Interesse: {lead.origem}
                                </p>
                              )}

                              <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-100">
                                <span className="font-mono text-xs font-bold text-slate-900 tabular-nums">
                                  {formatBRL(lead.valor_estimado)}
                                </span>
                                {lead.proximo_contato && (
                                  <span className="inline-flex items-center gap-1 text-[10px] text-slate-500 tabular-nums">
                                    <Calendar className="w-3 h-3" aria-hidden="true" />
                                    {lead.proximo_contato}
                                  </span>
                                )}
                              </div>

                              {lead.notas && (
                                <p className="text-[11px] text-slate-500 line-clamp-2">
                                  {lead.notas}
                                </p>
                              )}

                              <div className="flex items-center justify-between gap-1 pt-1 border-t border-slate-100">
                                <div className="flex items-center gap-1">
                                  {prevCol && (
                                    <button
                                      type="button"
                                      onClick={() => void handleMoverEtapa(lead.id, prevCol)}
                                      title="Voltar etapa"
                                      className="p-1 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded cursor-pointer"
                                    >
                                      <ArrowLeft className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                  {nextCol && (
                                    <button
                                      type="button"
                                      onClick={() => void handleMoverEtapa(lead.id, nextCol)}
                                      title="Avançar etapa"
                                      className="p-1 text-blue-700 hover:bg-blue-50 rounded cursor-pointer"
                                    >
                                      <ArrowRight className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                </div>

                                {waHref && (
                                  <a
                                    href={waHref}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 hover:underline"
                                  >
                                    <MessageCircle className="w-3 h-3" />
                                    <span>WhatsApp</span>
                                  </a>
                                )}
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* SUB-ABA 2: EMPRESAS CLIENTES DA VÓRTEX */}
      {subAba === 'empresas' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="py-3 px-4">Código</th>
                <th className="py-3 px-4">Empresa Cliente / CNPJ</th>
                <th className="py-3 px-4">Contato / Segmento</th>
                <th className="py-3 px-4 text-right">Leads Vinculados</th>
                <th className="py-3 px-4 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {empresas.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-10 text-center text-sm text-slate-500">
                    Nenhuma empresa cliente cadastrada no CRM interno.
                  </td>
                </tr>
              ) : (
                empresas.map((emp) => {
                  const leadsEmp = leads.filter((l) => l.empresa_id === emp.id);
                  const valorEmp = leadsEmp.reduce(
                    (acc, l) => acc + l.valor_estimado,
                    0
                  );
                  return (
                    <tr key={emp.id} className="hover:bg-slate-50/70">
                      <td className="py-3.5 px-4 font-mono text-xs font-semibold text-blue-700">
                        {emp.id}
                      </td>
                      <td className="py-3.5 px-4">
                        <p className="font-semibold text-slate-900">{emp.razao_social}</p>
                        <p className="font-mono text-xs text-slate-500 tabular-nums">
                          {emp.cnpj || 'CNPJ não informado'}
                        </p>
                      </td>
                      <td className="py-3.5 px-4 text-xs text-slate-600">
                        <p className="font-medium text-slate-800">
                          {emp.responsavel_comercial || 'Sem responsável'} ·{' '}
                          {emp.segmento || 'Comercial'}
                        </p>
                        <p>
                          {emp.telefone} {emp.email ? `· ${emp.email}` : ''}
                        </p>
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono text-xs tabular-nums">
                        <p className="font-bold text-slate-900">
                          {leadsEmp.length} lead(s)
                        </p>
                        <p className="text-slate-500">{formatBRL(valorEmp)}</p>
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap space-x-2">
                        <button
                          type="button"
                          onClick={() => {
                            setFiltroEmpresaId(emp.id);
                            setSubAba('kanban');
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-blue-700 hover:bg-blue-50 border border-blue-200 rounded-md cursor-pointer"
                        >
                          <Kanban className="w-3 h-3" aria-hidden="true" />
                          <span>Gerar Kanban</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => abrirNovoLead(emp.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100 border border-slate-200 rounded-md cursor-pointer"
                        >
                          <Plus className="w-3 h-3" />
                          <span>Lead</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => abrirEditarEmpresa(emp)}
                          className="px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100 border border-slate-200 rounded-md cursor-pointer"
                        >
                          Editar
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* MODAL EMPRESA CLIENTE */}
      {empresaModalAberto && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
          onClick={() => setEmpresaModalAberto(false)}
        >
          <form
            onSubmit={handleSalvarEmpresa}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl bg-white border border-slate-200 rounded-xl p-6 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <h2 className="font-display text-lg font-bold text-slate-900">
                {empresaEditando
                  ? `Editar Empresa (${empresaEditando.id})`
                  : 'Cadastrar Empresa Cliente — CRM Vórtex'}
              </h2>
              <button
                type="button"
                onClick={() => setEmpresaModalAberto(false)}
                className="p-1.5 text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {eErro && (
              <div className="p-3 text-xs font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg">
                {eErro}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="block space-y-1 sm:col-span-2">
                <span className="text-xs font-semibold text-slate-700">
                  Razão Social / Nome da Empresa *
                </span>
                <input
                  type="text"
                  required
                  value={eRazao}
                  onChange={(e) => setERazao(e.target.value)}
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-semibold text-slate-700">CNPJ</span>
                <input
                  type="text"
                  value={eCnpj}
                  onChange={(e) => setECnpj(formatCpfCnpj(e.target.value))}
                  placeholder="00.000.000/0001-00"
                  className="w-full px-3.5 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-semibold text-slate-700">Segmento</span>
                <input
                  type="text"
                  value={eSegmento}
                  onChange={(e) => setESegmento(e.target.value)}
                  placeholder="Ex.: Varejo, Alimentação, Serviços"
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-semibold text-slate-700">
                  Responsável na Empresa
                </span>
                <input
                  type="text"
                  value={eResponsavel}
                  onChange={(e) => setEResponsavel(e.target.value)}
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-semibold text-slate-700">
                  Telefone / WhatsApp
                </span>
                <input
                  type="tel"
                  value={eTelefone}
                  onChange={(e) => setETelefone(formatPhoneBR(e.target.value))}
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-semibold text-slate-700">E-mail</span>
                <input
                  type="email"
                  value={eEmail}
                  onChange={(e) => setEEmail(e.target.value)}
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-semibold text-slate-700">Cidade / UF</span>
                <input
                  type="text"
                  value={eCidadeUf}
                  onChange={(e) => setECidadeUf(e.target.value)}
                  placeholder="Belo Horizonte - MG"
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </label>

              <label className="block space-y-1 sm:col-span-2">
                <span className="text-xs font-semibold text-slate-700">
                  Observações comerciais
                </span>
                <textarea
                  rows={2}
                  value={eObs}
                  onChange={(e) => setEObs(e.target.value)}
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg resize-none"
                />
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEmpresaModalAberto(false)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 border border-slate-300 rounded-lg cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={eSalvando}
                className="px-5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer"
              >
                {eSalvando ? 'Salvando...' : 'Salvar empresa'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL LEAD / CLIENTE DA EMPRESA */}
      {leadModalAberto && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
          onClick={() => setLeadModalAberto(false)}
        >
          <form
            onSubmit={handleSalvarLead}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl bg-white border border-slate-200 rounded-xl p-6 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <h2 className="font-display text-lg font-bold text-slate-900">
                {leadEditando
                  ? `Editar Lead (${leadEditando.id})`
                  : 'Cadastrar Cliente / Lead para Kanban'}
              </h2>
              <button
                type="button"
                onClick={() => setLeadModalAberto(false)}
                className="p-1.5 text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {lErro && (
              <div className="p-3 text-xs font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg">
                {lErro}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="block space-y-1 sm:col-span-2">
                <span className="text-xs font-semibold text-slate-700">
                  Empresa Cliente Vinculada *
                </span>
                <select
                  required
                  value={lEmpresaId}
                  onChange={(e) => setLEmpresaId(e.target.value)}
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  {empresas.map((emp) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.id} · {emp.razao_social}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-semibold text-slate-700">
                  Nome do Cliente / Lead *
                </span>
                <input
                  type="text"
                  required
                  value={lNome}
                  onChange={(e) => setLNome(e.target.value)}
                  placeholder="Nome do contato ou comprador"
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-semibold text-slate-700">CPF / CNPJ</span>
                <input
                  type="text"
                  value={lCpfCnpj}
                  onChange={(e) => setLCpfCnpj(formatCpfCnpj(e.target.value))}
                  className="w-full px-3.5 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-semibold text-slate-700">
                  Telefone / WhatsApp
                </span>
                <input
                  type="tel"
                  value={lTelefone}
                  onChange={(e) => setLTelefone(formatPhoneBR(e.target.value))}
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-semibold text-slate-700">E-mail</span>
                <input
                  type="email"
                  value={lEmail}
                  onChange={(e) => setLEmail(e.target.value)}
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-semibold text-slate-700">
                  Valor estimado da negociação (R$)
                </span>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={lValor}
                  onChange={(e) => setLValor(e.target.value)}
                  className="w-full px-3.5 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-semibold text-slate-700">
                  Etapa no Kanban
                </span>
                <select
                  value={lEtapa}
                  onChange={(e) => setLEtapa(e.target.value as EtapaKanban)}
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  {KANBAN_COLUNAS.map((col) => (
                    <option key={col.id} value={col.id}>
                      {col.titulo}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-semibold text-slate-700">Origem</span>
                <input
                  type="text"
                  value={lOrigem}
                  onChange={(e) => setLOrigem(e.target.value)}
                  placeholder="Carteira da Empresa, Indicação, Site..."
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-semibold text-slate-700">
                  Próximo contato (data)
                </span>
                <input
                  type="date"
                  value={lProximoContato}
                  onChange={(e) => setLProximoContato(e.target.value)}
                  className="w-full px-3.5 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                />
              </label>

              <label className="block space-y-1 sm:col-span-2">
                <span className="text-xs font-semibold text-slate-700">
                  Notas da negociação futura
                </span>
                <textarea
                  rows={2}
                  value={lNotas}
                  onChange={(e) => setLNotas(e.target.value)}
                  placeholder="Histórico de conversa, interesses do cliente, condições propostas..."
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg resize-none"
                />
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setLeadModalAberto(false)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 border border-slate-300 rounded-lg cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={lSalvando}
                className="px-5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer"
              >
                {lSalvando ? 'Salvando...' : 'Salvar lead no Kanban'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
