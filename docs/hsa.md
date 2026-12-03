# HSA

## Acesso

`/hsa` e as suas ações/ficheiros são exclusivos dos perfis HSA e ADMIN.
Coordenadores de produção não recebem este acesso. O perfil HSA abre em `/hsa`.

## Documentos

Modelos XLSX (até 4 MB) e configurações são guardados por versão na base de dados.
O editor associa conjuntos de dados a colunas/intervalos do modelo. Os modelos
conhecidos de matriz e inventário Seveso recebem uma configuração inicial que
deve ser conferida pelo HSA. Outros modelos, incluindo gases, exigem configuração.
Não usar um relatório gerado como modelo base.

A exportação altera apenas os intervalos mapeados; conserva as outras partes do
XLSX, fórmulas e imagens. Células dos pictogramas mapeados são assinaladas e
preenchidas a amarelo. A folha Validação HSA enumera lacunas. Sem lacunas, o
estado é pronto para revisão, nunca submissão oficial automática.

Os dados das FDS são importados de uma matriz ou revistos no formulário HSA.
Não existe leitura automática de FDS privadas no SharePoint; a autenticação do
navegador não é uma credencial da aplicação. Compras não são máximos armazenados.
Os máximos simultâneos são dados próprios, introduzidos em kg, exportados em t.

A matriz soma ENTRADA_DIRETA e ENTRADA_INICIAL positivas do ano civil em Lisboa.
Não inclui ajustes nem saídas. As conversões respeitam a unidade de stock e a
capacidade da embalagem; volume e massa não são convertidos um no outro.
Água, eletricidade e combustíveis são registos mensais independentes.

## Gases

### Sinalização e Visita Única

A sinalização guarda data, local, observação e identidade de quem comunicou,
sem certificado, empresa externa nem quantidades de gás. É uma suspeita, não uma
fuga de refrigerante confirmada; pode tratar-se de água ou de outro fluido.
Surge nas pendências HSA e no resumo diário enquanto estiver por confirmar.
Pode ser corrigida com motivo enquanto não existir uma visita associada.

A visita técnica pode ligar-se a essa sinalização ou ser um registo histórico
sem sinalização prévia. Uma só ficha regista pesquisa, confirmação/reparação,
recuperação e carga. O resultado distingue confirmada e reparada, confirmada
por reparar e não confirmada. A primeira situação cria a fuga já reparada,
mas não a dá como verificada após reparação; mantém o acompanhamento posterior.
A última resolve a suspeita sem inventar uma fuga, perda de gás ou reparação.

A carga de uma visita é a soma decimal das parcelas novo, reciclado/recuperado
e valorizado. Não se geram movimentos separados de carga/recuperação, não se
duplica a ficha nem se calcula perda a partir da carga nominal. A referência
da ficha, quando indicada, não pode repetir-se em visitas do mesmo circuito.
Sinalizações não entram nos totais de gás. Visitas entram uma única vez, com
as parcelas de origem disponíveis no editor dos modelos Excel. Os registos
anteriores conservam os seus tipos e quantidades; não são convertidos em visitas.

Cada equipamento pode ter circuitos independentes com gás, carga, PAG e fonte.
O seletor inclui R32, R134a, R404A, R407C, R410A e R507A. Para estas opções,
grupo, PAG100 e fonte são preenchidos pelo catálogo versionado também no servidor
(não se confia nos valores recebidos do navegador). A revisão HSA não é automática.
Mudar de gás retira o visto da revisão. A opção manual mantém dados históricos
sem os substituir silenciosamente; ao alterar a designação manual, os restantes
dados do gás são limpos para evitar reutilizar um PAG de outro gás.
Fontes: anexos I/VI do Regulamento (UE) 2024/573 e tabela de PAG da Environmental
Agency Gibraltar, referenciada em `lib/hsa-gas-catalog.ts`.
O enquadramento deve ser confirmado pelo HSA. O cálculo automático cobre
refrigeração fixa, AC fixo, bombas de calor fixas e ciclos orgânicos de Rankine;
outros tipos ficam por validar, não isentos por omissão.

Base: Regulamento (UE) 2024/573, artigos 4 a 7:
https://eur-lex.europa.eu/eli/reg/2024/573/oj?locale=pt

Fugas, reparações, pesquisas, cargas e recuperações têm autor/data. A edição por
HSA/Admin exige motivo e guarda valores anteriores/corrigidos, autor e data no
histórico de correções. Mantém o tipo e o circuito originais, recalcula a fuga e
o teste de detetor quando aplicável e rejeita alterações desatualizadas ou
cronologicamente incompatíveis com registos associados. As versões dos
relatórios já gerados não são reescritas: é necessário gerar um novo documento.
Uma reparação mantém a fuga pendente até verificação conforme.
O formulário de intervenção/fuga devolve erros junto ao próprio formulário,
sem redirecionar nem repor os campos. Só após gravação bem-sucedida limpa os
campos e atualiza o histórico. Durante o envio, impede submissões repetidas.
O fecho verifica 24 horas efetivas de funcionamento; o prazo é um mês de
calendário em Lisboa, não 30 dias. Uma verificação tardia pode ser registada,
ficando identificada como fora de prazo. Um teste de detetor falhado gera
pendência e deixa de prolongar a periodicidade das pesquisas.

Perda desconhecida não é zero nem a quantidade carregada. Para uma mesma fuga,
o resumo anual utiliza a última quantificação conhecida sem somar estimativas
sucessivas. Cargas e recuperações são movimentos distintos. O saldo de 1 de
janeiro exige registo e fonte. O resumo por circuito/intervenção é preparatório;
não substitui a validação do formulário SILiAmb, aquisições e cobertura anual.

## Avisos e testes

`GET /api/cron/hsa` exige CRON_SECRET. Execução diária às 07:30 UTC, com resumo
na aplicação e por Gmail para HSA/ADMIN ativos, não coordenadores. Abrange
pendências e os próximos 30 dias; registo de entrega impede repetição no dia.

Testes:

- `node node_modules/tsx/dist/cli.mjs scripts/test-hsa-core.ts`
- `node node_modules/tsx/dist/cli.mjs scripts/verify-hsa-migration.ts` (DDL em esquema temporário, rollback)
- `HSA_TEST_URL` define o servidor para `scripts/verify-hsa.ts` (por omissão porta 3022).

O teste integrado cria dados identificados por prefixo aleatório e limpa apenas
esses dados. O transporte de email é simulado; não envia emails reais.
