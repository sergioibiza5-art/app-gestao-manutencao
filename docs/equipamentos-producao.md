# Equipamentos de producao

- Em Producao, o botao "Equipamentos de producao" abre a selecao global com pesquisa e vistos. A pesquisa nao remove as escolhas ocultas.
- A ficha do equipamento inclui a mesma opcao num formulario independente do cadastro.
- Configuram a lista Admin, Gestor, SGQ, HSA e coordenadores de producao. Os restantes colaboradores apenas escolhem equipamentos autorizados ao criar lotes.
- Apenas equipamentos com `productionEnabled=true` e estado ACTIVE aparecem em "Novo lote". O servidor repete a validacao, incluindo para formularios antigos/manipulados.
- A opcao explicita "Producao manual - sem equipamento" esta sempre disponivel. Guarda `equipmentId=null`, sem criar equipamentos ficticios. Referencia, lote e sala/linha continuam obrigatorios.
- Lotes manuais mantem atividades, tempos, CQ, alertas, fecho e exportacoes Excel/PDF. Mostram "Producao manual" na lista, detalhe, dia do funcionario e pedidos de CQ.
- Desmarcar nao apaga equipamentos nem altera lotes, atividades ou historico existentes. Novos equipamentos ficam desmarcados por omissao.
- A migracao inicial assinala os equipamentos referenciados em lotes ja existentes, sem alterar esses lotes.
- Um bloqueio partilhado serializa configuracao e criacao de lotes; a revisao da selecao impede substituir escolhas feitas entretanto noutra janela. O formulario individual altera apenas um equipamento.

Verificacoes: `scripts/verify-production-equipment-migration.ts` testa a migracao num schema temporario com rollback; `lib/production-equipment.test.ts` cobre permissoes e revisao; `scripts/verify-production-equipment.ts` testa selecao global/individual, filtragem, historico, pedidos manipulados, alteracoes concorrentes e ecras desktop/tablet/mobile. Usa apenas fixtures proprias e preserva as escolhas dos equipamentos reais. `PRODUCTION_TEST_URL` seleciona o servidor (por omissao localhost:3022).
