# Imagem e Comunicacao

## Acessos

- Perfil Prisma `COMMUNICATION`, identificado como "Imagem e Comunicacao" em Acessos.
- Perfil Prisma `BASIC`, identificado como "Utilizador base": apenas cria e consulta os seus tickets deste modulo. Abre diretamente o formulario de novo ticket, nao altera estados, nao responde nem tem acesso a outros modulos. Pode receber os avisos de resolucao. Requer utilizador ou email para iniciar sessao.
- O perfil abre diretamente `/imagem-comunicacao` e nao tem acesso aos restantes modulos.
- ADMIN e COMMUNICATION sem a limitacao de coordenador podem gerir todos os tickets deste modulo.
- Todos os outros perfis, incluindo Leitura e coordenadores, podem criar e acompanhar apenas os seus pedidos. Nao recebem autorizacao adicional sobre equipamentos, manutencao, SGQ ou producao.
- A criacao de contas e reposicao de palavra-passe continuam reservadas ao Admin. O primeiro acesso continua a exigir alteracao da palavra-passe temporaria.

## Tickets

Numeracao independente `IC-00001`. Estados: novo, em analise, em curso, aguarda informacao, resolvido, fechado, cancelado. Lista com pesquisa, filtros, contadores, responsavel, prioridade, prazo e paginacao. Cada pedido tem descricao, departamento, data pretendida e ligacao HTTPS opcional para ficheiros.

A lista do Admin mostra todos os estados por omissao, incluindo fechados e cancelados. Nos restantes perfis, o filtro inicial e "Em aberto"; os tickets fechados continuam acessiveis no filtro "Todos". Fechar nao apaga pedidos nem historico.

As mensagens e alteracoes ficam no historico, com autor e data de Lisboa. As notas internas so sao consultadas pela equipa e Admin, sendo excluidas da consulta e do HTML enviado aos requerentes. As alteracoes exigem motivo. Nao existem acoes de apagar tickets ou apagar o historico.

Exceto no perfil BASIC (apenas criacao e consulta), o requerente pode cancelar um pedido novo, confirmar a resolucao e fechar ou reabrir um ticket resolvido/fechado. A equipa deve resolver antes de fechar. A versao do ticket impede que um formulario antigo substitua uma alteracao mais recente. Um identificador por formulario evita duplicar pedidos quando o envio e repetido.

## Avisos

- Novo pedido: todos os utilizadores ativos COMMUNICATION, nao coordenadores, recebem aviso persistente, popup, push para dispositivos subscritos e email quando existe endereco valido.
- Resolucao: o requerente recebe aviso persistente e push para dispositivos subscritos. Se tem email valido, recebe tambem email. Sem email, o aviso da aplicacao permanece disponivel ate ser dispensado.
- A aplicacao aberta consulta avisos a cada 10 segundos e ao recuperar o foco. A confirmacao de leitura e guardada no servidor por utilizador.
- Com a aplicacao fechada, o push e entregue pelo service worker existente. Requer HTTPS, chaves VAPID, autorizacao do navegador/sistema e subscricao desse utilizador no dispositivo. Nao garante entrega com o computador desligado ou com o navegador impedido de executar em segundo plano.
- Sao reutilizados GMAIL_USER/GMAIL_APP_PASSWORD e NEXT_PUBLIC_VAPID_PUBLIC_KEY/VAPID_PRIVATE_KEY/VAPID_SUBJECT. Os avisos deste modulo nao sao limitados pelo horario do plano diario.
- O popup de CQ permanece separado. Nao sao enviados avisos de CQ ao perfil COMMUNICATION.

`CommunicationNotice` conserva os envios pendentes antes de qualquer contacto externo. O envio imediato usa `after()`; falhas de email ficam registadas para nova tentativa pelo cron diario `/api/cron/communication` (08:30 UTC). O cron exige CRON_SECRET. Os emails usam Message-ID estavel e bloqueio por aviso; um envio SMTP aceite seguido de falha na confirmacao da base de dados continua a poder originar repeticao. Push utiliza uma tag por aviso. A verificacao de permissao e repetida no envio e na consulta dos avisos.

## Verificacao

- `scripts/verify-communication-migration.ts`: executa SQL num schema temporario e faz rollback.
- `scripts/verify-communication.ts`: testes de navegador, perfis, isolamento, mensagens internas, estados, avisos e entregas injetadas de email/push. Cria fixtures proprias e remove-as no fim. Recusa executar se ja existirem utilizadores reais ativos COMMUNICATION para evitar avisos indesejados. Usar base de dados isolada nessa situacao.
- `COMMUNICATION_TEST_URL` seleciona o servidor; por omissao `http://localhost:3022`.

Nao se migram nem se alteram os tickets de manutencao existentes.
