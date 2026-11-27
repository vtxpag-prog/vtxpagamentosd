# Security Specification — Vortex Pagamentos & VTXMais (Etapas 2 e 3)

## 1. Data Invariants
1. `clientes_pagadores/{codigoUsuario}` exige ID `^VTX-[0-9]{6}$`, chaves exatas e `data_cadastro == request.time`.
2. `contadores/{contadorId}` aceita apenas `clientes_pagadores`, `transacoes` e `parceiros_recebedores`, com incremento estrito `+1`.
3. `planos_pontos/{planoId}` valida `id == planoId`, `quantidade_pontos > 0`, `valor > 0`, `bonus >= 0`, `ativo` booleano.
4. `parceiros_recebedores/{codigoParceiro}` exige ID `^PARC-[0-9]{4}$`, taxas numéricas entre `0` e `30` e `data_cadastro == request.time` na criação.
5. `taxas_personalizadas/{codigoParceiro}` exige ID `^PARC-[0-9]{4}$`, existência prévia do parceiro em `parceiros_recebedores`, taxas entre `0` e `30`, `taxa_conversao_pontos` entre `0.1` e `1000`, e timestamps estritos (`request.time`).
6. `transacoes/{transacaoId}` exige ID `^TRX-[0-9]{6}$`, existência prévia de `clientes_pagadores/{codigo_usuario}`, valores positivos, enum válido de `forma_pagamento` (`pix`, `debito`, `credito`), `finalidade` (`pagamento_produto`, `compra_pontos`), `status` (`pendente`, `aprovada`, `cancelada`) e imutabilidade financeira após criação.
7. `webhook_eventos/{eventoId}` exige `provedor in ['cielo', 'pix']`, `situacao in ['processado', 'idempotente', 'erro']`, `http_status` entre `200` e `599` e imutabilidade de `recebido_em`.
8. `comunicados_parceiros/{comunicadoId}` exige lista limitada de parceiros (`1..200`), existência prévia do parceiro em `parceiros_recebedores`, `criado_em == request.time` e imutabilidade total pós-criação.
9. `erros_api/{erroId}` exige `provedor in ['cielo', 'pix']`, `origem in ['backend_api', 'webhook', 'frontend_client']`, `severidade in ['critico', 'alto', 'medio']`, `status_resolucao == 'aberto'` na criação, `criado_em == request.time`, payloads sanitizados com limite rígido de tamanho e alteração permitida somente nos campos de resolução (`status_resolucao`, `resolucao_nota`, `resolvido_por`, `atualizado_em`).

## 2. Dirty Dozen Payloads (Must Return PERMISSION_DENIED)
1. Criar cliente com ID fora de `^VTX-[0-9]{6}$`.
2. Criar cliente com campo sombra (`isAdmin: true`).
3. Atualizar `codigo_usuario` ou `data_cadastro` de um cliente.
4. Excluir documento em qualquer coleção protegida.
5. Criar contador fora do allowlist ou com salto maior que `+1`.
6. Criar transação apontando para `codigo_usuario` inexistente em `clientes_pagadores`.
7. Criar transação com `valor <= 0` ou `parcelas > 12`.
8. Criar transação com `forma_pagamento` inválida (`boleto`).
9. Atualizar `valor`, `codigo_usuario` ou `data` de uma transação já registrada.
10. Criar parceiro ou taxa personalizada com ID fora de `^PARC-[0-9]{4}$`, parceiro inexistente ou taxa negativa.
11. Criar plano de pontos com `valor <= 0` ou `quantidade_pontos <= 0`.
12. Criar transação ou taxa personalizada com campo extra não declarado no blueprint.
13. Criar comunicado em grupo apontando para parceiro inexistente ou com lista vazia/excedente.
14. Criar log de erro de API com provedor inválido, status diferente de `aberto`, payload excedente ou tentar excluir/alterar campos imutáveis de `erros_api`.
15. Auto-atribuir perfil `master` em `/admins/{uid}` usando conta Google com `email_verified == false` ou diferente do e-mail bootstrap autorizado.
16. Consultar `list` em `clientes_pagadores` sem `limit <= 1` quando não autenticado como administrador (`isAdminPermitted('clientes')`).
17. Ler ou gravar `crm_leads`, `crm_empresas`, `comunicados_parceiros`, `audit_logs`, `regras_alertas_parceiros`, `configuracoes_sistema` ou `gestores_sistema` (list/create) sem sessão Firebase Auth verificada com papel RBAC ativo.
18. Alterar taxas de `parceiros_recebedores`, `taxas_personalizadas` ou `planos_pontos` sem permissão administrativa correspondente.
