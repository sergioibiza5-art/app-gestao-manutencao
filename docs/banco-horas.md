# Banco de horas

## Regras fornecidas pelo utilizador

- 480 minutos previstos por dia util, sem horario fixo de entrada/saida.
- Extra normal positivo inferior a 10 minutos e ignorado. Exatamente 10 minutos e acima conta por inteiro, sem arredondamento a blocos. Debitos nao usam essa tolerancia.
- Sabados, domingos e dias marcados como feriado/descanso: todo o tempo efetivamente trabalhado conta, sem tolerancia nem desconto artificial de almoco.
- Os periodos assinalados como regresso apos saida contam integralmente. Mostram credito separado do debito normal do mesmo dia; o saldo e o valor liquido.
- Almoco por pessoa: 30 ou 60 minutos. As picagens excluem os intervalos; apenas o tempo em falta face a pausa prevista e descontado adicionalmente. Pausas maiores nunca sao descontadas duas vezes.
- Janeiro de 2026: pausa prevista de 60 minutos para todos, independentemente do perfil. Desde 01/02/2026, usa-se a pausa individual de 30 ou 60 minutos; sem escolha, fica por definir. A regra de janeiro nao se repete automaticamente noutros anos. Apenas-manha, descanso e feriado continuam sem desconto artificial de almoco.
- O responsavel confirma por dia qual e a pausa de almoco e se trabalhou apenas de manha (nesse caso, sem desconto de almoco). Nao se infere um horario de manha fixo.
- Ferias, baixa e ausencia justificada cobrem apenas a duracao justificada do dia. Trabalho em regresso continua elegivel.
- Com duracao justificada explicita, o trabalho normal exigido e 480 minutos menos essa duracao. O trabalho que excede esse objetivo pode gerar credito, com a tolerancia normal de 10 minutos. Exemplo: 120 minutos justificados e 390 trabalhados geram 30 minutos de credito. Os minutos justificados nao sao apresentados como tempo efetivamente trabalhado. Uma ausencia sem duracao confirmada nao gera automaticamente este credito. A duracao da coluna FALTAS JUST. e sugerida quando existe; nao se somam cegamente colunas de ausencia.
- Sem picagens num dia normal: nao inventar falta nem debito; identificar ausencia, dia por compensacao ou corrigir picagens. Um dia completo explicitamente marcado por compensacao propoe -480 minutos.
- Descanso ao fim de semana sem picagens e tratado automaticamente. Nos dias calculaveis sem debito, credito ate 30 minutos inclusive e aprovado automaticamente; zero nao cria movimentos vazios. Extra normal positivo inferior a 10 minutos continua ignorado; exatamente 10 conta. Fim de semana/feriado e regresso nao usam essa tolerancia.
- Extras superiores a 30 minutos, qualquer tempo em falta, ausencias parciais sem duracao confirmada e picagens invalidas/incompletas exigem validacao pelo administrador ou gestor do respetivo departamento. Pausa por definir fica separada em NEEDS_CONFIG; escolher a pausa individual recalcula estes dias, sem obrigar a revisao um a um. Nao executa pagamentos nem existe expiracao anual.

## Fluxo e acessos

1. Em Departamentos, atribuir colaboradores e numeros iTIME unicos.
2. Em Banco de horas da equipa, selecionar a pessoa e definir "Pausa desde 01/02/2026". Ao guardar com "Recalcular tambem os dias por validar ja importados", os dias PENDING/READY de 2026 em diante recebem a pausa individual, exceto janeiro de 2026, que mantem 60 minutos. Dias alterados recebem nova revisao e historico; aplicam-se as regras automaticas, mantendo as excecoes por validar. Desmarcar aplica apenas a novas importacoes. Aprovados e rejeitados anteriores nao sao recalculados por esta configuracao.
3. Selecionar ficheiros e periodo; pre-visualizar os colaboradores/dias novos, alterados e iguais. Confirmar importa e apura automaticamente os casos elegiveis, deixando apenas excecoes pendentes. A vista inicial "Por validar" filtra PENDING/READY; "Pausa por definir" filtra NEEDS_CONFIG; "Todos os dias" inclui descansos e aprovacoes automaticas. O extrato pessoal continua a mostrar todos os dias.
4. Rever cada dia: tipo, picagens corrigidas, regresso, pausa e indicador apenas-manha. O calculo no servidor repete a validacao do calculo apresentado.
5. Selecionar ate 50 dias revistos e confirmar os creditos/debitos. A aprovacao e atomica e revista no servidor, incluindo revisoes e pertença atual ao departamento.
6. O admin introduz posteriormente saldo anterior e data ate a qual esse saldo ja contabiliza horas, inclusive. Movimentos ate essa data sao preservados mas excluidos do novo total para nao duplicar o saldo. Sem esse dado, mostrar "Por apurar", nunca inventar um saldo inicial zero.
7. Colaboradores de todos os perfis veem apenas a sua conta em `/banco-horas`; o parametro de outra pessoa e ignorado. Responsaveis so gerem as suas equipas atuais, e admin todas as pessoas atribuidas. Outros modulos continuam restritos.

## Integridade

- Fonte iTIME preservada por dia, mais hash e metadados dos ficheiros. EFETIVO e EXTRAS sao retidos apenas como origem, nunca usados para calcular.
- O codigo externo faz a associacao; nunca inferir por nome nem criar contas automaticamente. Codigos sem colaborador ou sem departamento atual sao ignorados, com numeros e contagem de dias na pre-visualizacao; as suas picagens nao entram no payload nem sao gravadas. Se todos forem ignorados, nao e criada importacao. Colaboradores atribuidos fora do escopo autorizado continuam a bloquear o ficheiro. Todo o historico segue o departamento atual, nao o indicado no HTM.
- Uma linha por pessoa/dia; importacoes identicas nao modificam revisoes, aprovacoes ou movimentos.
- Fonte alterada volta a pendente e mantem o ultimo valor aprovado ate nova aprovacao. Uma retificacao aprovada acrescenta so a diferenca, sem apagar movimentos anteriores. Rejeitar uma nova revisao nao retira valores ja aprovados.
- A automatizacao regista autor "Automático", regra, historico e movimento DAY apenas quando altera minutos. Repetir importacao/conciliacao nao duplica creditos. Revisoes de aprovacoes manuais anteriores continuam a exigir confirmacao humana; revisoes de aprovacoes automaticas ajustam apenas a diferenca quando continuam elegiveis. Pagamentos, ajustes e saldos anteriores nao sao reescritos.
- Bloqueios por pessoa, revisoes e idempotencia da confirmacao e dos ajustes manuais evitam duplicacao e sobreposicao. Uma pre-visualizacao desatualizada nao substitui dias entretanto alterados.
- Ajustes manuais exigem confirmacao, motivo, data e autor. Configuracoes e alteracoes de saldo anterior tem historico de antes/depois. Ajustes anteriores ao corte do saldo inicial sao recusados.
- Pagamento de horas: regista apenas horas ja pagas, nao executa pagamentos. Exige data, quantidade positiva em horas:minutos, referencia/observacao e confirmacao; gera um movimento PAYMENT negativo e historico, sem apagar ou modificar picagens, propostas ou horas trabalhadas. Responsavel limitado a sua equipa e admin nas equipas autorizadas; pedido repetido nao duplica o desconto. Correcao por ajuste manual fundamentado, sem apagar o pagamento original.
- Dias de feriado/ausencia sao sugeridos das observacoes e faltas justificadas do ficheiro; o responsavel confirma ou corrige, incluindo feriados locais. Nao assumir que todas as ausencias sem classificacao sao justificadas.
- Sem trabalho efetuado: o responsavel pode assinalar "Confirmo que nao trabalhou neste dia" numa revisao sem periodos preenchidos. Num dia normal ou ausencia justificada, o debito e 480 minutos menos a duracao justificada, sem desconto de almoco. Exemplo: zero trabalho e 240 minutos justificados propoem -240 minutos. Sem confirmacao explicita, a falta de picagens continua a bloquear o apuramento. A confirmacao fica guardada e auditada; debitos exigem aprovacao. Uma origem importada diferente invalida esta confirmacao, mas uma importacao identica nao a altera.

## Limites explicitos

- XLSX e HTM/HTML iTIME com quatro pares de picagens por dia; ate dez ficheiros, 2 MB cada e 4 MB por envio; ate 4000 dias por importacao e 30 folhas por XLSX. Pre-visualizacoes expiram apos 24 horas.
- XLSX "iTIMEweb - Movimentos": numero e nome em cada linha, data ISO, quatro pares entrada/saida, tempo presente e observacoes. Tempo presente e apenas origem, nao entra no calculo. Folga/descanso, feriado, ferias e baixa sao sugeridos das observacoes. Este formato nao fornece duracoes justificadas; o responsavel confirma dia completo ou duracao parcial na revisao.
- HTM de "Listagem de Processamento": varios colaboradores, cabecalhos de dois niveis com rowspan/colspan, datas com dia da semana/asterisco e acentos Windows-1252/UTF-8/UTF-16. Resumos e totais sao ignorados. Apenas o ficheiro HTM e necessario; CSS/imagens da pasta auxiliar nao sao lidos.
- O HTM e analisado como dados por parse5, sem abrir paginas, executar scripts ou carregar enderecos externos. Limites: 250 tabelas, 100 colaboradores, 200000 nos, profundidade 100 e 300000 celulas expandidas. Colunas em falta, datas ambiguas e sobreposicoes de celulas sao recusadas.
- Departamento escrito no HTM e apenas proveniencia; a permissao e a associacao continuam a depender do numero iTIME e departamento configurados na aplicacao. Conta corrente, extras autorizados, extras, tolerancia e outros totais da origem sao preservados em `raw.report`, nunca usados para creditar saldos.
- Conteudo ZIP limitado a 20 MB expandidos e 1000 entradas. Formatos/datas/codigos ambiguos, periodos sobrepostos, picagens incompletas e segundos que exijam arredondamento ficam por corrigir.
- Turnos que atravessem a meia-noite e picagens de madrugada em dias de mudanca da hora nao sao apurados automaticamente nesta versao. O responsavel pode rejeitar o dia e registar um ajuste manual fundamentado apos apuramento.
- Alteracoes de mais de 500 dias existentes devem ser divididas por meses. O livro original fornecido e os dados reais nao sao alterados pelos testes.
- Extrato: 50 dias por pagina, ultimos 100 movimentos do periodo e 50 eventos. O saldo usa todos os movimentos aplicaveis, independentemente do periodo consultado.

## Verificacao

`lib/time-bank.test.ts`, `lib/attendance-import.test.ts`, `scripts/verify-bank-automation.ts`, `scripts/reconcile-bank-automation.ts` (preview por omissao), `scripts/verify-time-bank.ts --source`, `scripts/verify-time-bank-browser.ts`.

HTM: `lib/attendance-html.test.ts`, `scripts/verify-attendance-html-sources.ts` (leitura apenas dos ficheiros reais disponiveis, compara todas as picagens), `scripts/verify-attendance-html-service.ts` (varios colaboradores, codigos, repeticao e nenhum movimento aprovado), `scripts/verify-time-bank-browser.ts --htm` (fluxo completo pelo navegador).

Testes usam exclusivamente contas, departamentos e dados temporarios proprios. O teste opcional de origem le o XLSX fornecido sem o importar para contas reais. `TIME_BANK_TEST_URL` permite verificar o servidor publicado.
