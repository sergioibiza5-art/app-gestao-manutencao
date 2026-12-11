# Departamentos e preparacao das horas extra

## Primeira fase

- Modulo `/departamentos`: o administrador cria/edita departamentos, designa um responsavel ativo e atribui cada conta a um departamento.
- Cada pessoa pode pertencer a um departamento. O responsavel pode gerir a consulta de mais de um departamento, independentemente do seu proprio departamento.
- O numero iTIME e uma chave opcional e unica por colaborador, separada do nome de utilizador. Nunca alterar contas/passwords para associar ficheiros.
- Responsaveis veem apenas os departamentos de que sao responsaveis e os colaboradores respetivos. Nao recebem autorizacao para alterar departamentos, contas ou outros modulos.
- A excecao de acesso a `/departamentos` permite esta consulta a responsaveis com perfil restrito (incluindo coordenadores). Todas as outras restricoes continuam ativas.
- As alteracoes sao validadas no servidor. Revisoes impedem sobrepor mudancas concorrentes; erros mantem os campos preenchidos. Numeros iTIME duplicados sao recusados.
- Os formularios de Acessos existentes nao alteram departamento nem numero iTIME.

## Configuracao inicial pedida

`scripts/setup-initial-departments.ts` valida sete departamentos/responsaveis; so grava com `--apply`. Recusa substituir atribuicoes diferentes entretanto feitas. Liga cada responsavel tambem como membro do respetivo departamento. Os restantes colaboradores ficam por atribuir.

O ficheiro iTIME fornecido identifica Sergio Cardoso pelo numero 25. As restantes identidades de ponto terao de ser preenchidas pelo administrador.

## Banco de horas

O banco de horas esta implementado em `/departamentos/horas`, com consulta pessoal em `/banco-horas`. Recalcula pelas picagens, sem somar EXTRAS do iTIME. Importacao, revisao e aprovacao sao passos separados. Consultar `docs/banco-horas.md` para regras, saldos anteriores, auditoria, permissoes e limites.

## Verificacao

- `lib/departments.test.ts`: permissoes, normalizacao e numeros externos.
- `scripts/verify-departments-migration.ts`: migracao em schema temporario com rollback.
- `scripts/verify-departments.ts`: criacao/atribuicao, duplicados, campos preservados, alteracoes concorrentes, permissoes no servidor, isolamento de departamentos e desktop/mobile; so fixtures proprias. `DEPARTMENT_TEST_URL` seleciona o servidor.
- A suite preexistente `employee-day.test.ts` tem uma expectativa desatualizada para o destino inicial do HSA (`/calibracao` em vez de `/hsa`). Nem esse comportamento nem esse teste foram alterados nesta fase.
