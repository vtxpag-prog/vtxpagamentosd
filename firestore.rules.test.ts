/**
 * Especificação de validação das regras Firestore (Etapas 2 e 3).
 * Valida estruturalmente os 12 payloads maliciosos ("Dirty Dozen") descritos em security_spec.md.
 */

export const DIRTY_DOZEN_PAYLOADS = [
  {
    name: '01 - Cliente com ID fora do padrão VTX',
    collection: 'clientes_pagadores',
    docId: 'abc123',
    operation: 'create',
    payload: { codigo_usuario: 'abc123', nome: 'Teste' },
  },
  {
    name: '02 - Cliente com campo sombra isAdmin',
    collection: 'clientes_pagadores',
    docId: 'VTX-000001',
    operation: 'create',
    payload: { codigo_usuario: 'VTX-000001', isAdmin: true },
  },
  {
    name: '03 - Alteração de codigo_usuario imutável',
    collection: 'clientes_pagadores',
    docId: 'VTX-000001',
    operation: 'update',
    payload: { codigo_usuario: 'VTX-999999' },
  },
  {
    name: '04 - Tentativa de exclusão de transação',
    collection: 'transacoes',
    docId: 'TRX-000001',
    operation: 'delete',
    payload: null,
  },
  {
    name: '05 - Contador fora do allowlist',
    collection: 'contadores',
    docId: 'evil_counter',
    operation: 'create',
    payload: { ultimo_numero: 1 },
  },
  {
    name: '06 - Transação para cliente inexistente',
    collection: 'transacoes',
    docId: 'TRX-000001',
    operation: 'create',
    payload: { codigo_usuario: 'VTX-999999', valor: 100 },
  },
  {
    name: '07 - Transação com valor negativo ou parcelas > 12',
    collection: 'transacoes',
    docId: 'TRX-000001',
    operation: 'create',
    payload: { valor: -50, parcelas: 24 },
  },
  {
    name: '08 - Transação com forma de pagamento não suportada',
    collection: 'transacoes',
    docId: 'TRX-000001',
    operation: 'create',
    payload: { forma_pagamento: 'boleto' },
  },
  {
    name: '09 - Alteração de valor em transação existente',
    collection: 'transacoes',
    docId: 'TRX-000001',
    operation: 'update',
    payload: { valor: 0.01 },
  },
  {
    name: '10 - Parceiro com taxa negativa',
    collection: 'parceiros_recebedores',
    docId: 'PARC-0001',
    operation: 'create',
    payload: { taxa_pix: -1 },
  },
  {
    name: '11 - Plano de pontos com valor zero',
    collection: 'planos_pontos',
    docId: 'pkg-0',
    operation: 'create',
    payload: { id: 'pkg-0', quantidade_pontos: 100, valor: 0, bonus: 0, ativo: true },
  },
  {
    name: '12 - Transação com campo extra não declarado',
    collection: 'transacoes',
    docId: 'TRX-000001',
    operation: 'create',
    payload: { extraField: 'inject' },
  },
  {
    name: '13 - Taxa personalizada para parceiro inexistente ou taxa negativa',
    collection: 'taxas_personalizadas',
    docId: 'PARC-9999',
    operation: 'create',
    payload: { codigo_parceiro: 'PARC-9999', taxa_pix: -0.5 },
  },
  {
    name: '14 - Tentativa de exclusão de log de webhook',
    collection: 'webhook_eventos',
    docId: 'WH_PIX_123456',
    operation: 'delete',
    payload: null,
  },
  {
    name: '15 - Comunicado em grupo com lista vazia ou parceiro inexistente',
    collection: 'comunicados_parceiros',
    docId: 'COM_2026_001',
    operation: 'create',
    payload: { id: 'COM_2026_001', codigos_parceiros: [], qtd_parceiros: 0 },
  },
  {
    name: '16 - Log de erro de API com provedor inválido ou exclusão proibida',
    collection: 'erros_api',
    docId: 'ERR_API_123456',
    operation: 'create',
    payload: { id: 'ERR_API_123456', provedor: 'desconhecido', http_status: 999 },
  },
  {
    name: '15 - Escalada de privilégio criando admin master sem e-mail bootstrap verificado',
    collection: 'admins',
    docId: 'attackerUid123',
    operation: 'create',
    payload: { uid: 'attackerUid123', role: 'master', ativo: true },
  },
  {
    name: '16 - Escrita não autenticada em CRM Leads / Parceiros / Configurações do sistema',
    collection: 'crm_leads',
    docId: 'LEAD-0001',
    operation: 'create',
    payload: { id: 'LEAD-0001', empresa_id: 'EMP-0001' },
  },
  {
    name: '17 - Leitura em lote de clientes_pagadores sem limite ou perfil admin',
    collection: 'clientes_pagadores',
    docId: '*',
    operation: 'list',
    payload: { limit: 100 },
  },
];


