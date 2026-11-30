# Notas do PBL consolidadas (escrito + oral) com exportação Excel

Data: 30/11/2026 · Urgência: imediata. Milestone 2 do DTNH.

## Intenção

O DTNH (perfil ADMIN) precisa ver, num só lugar, a nota do PBL escrito e a do
PBL oral de cada aluno, filtrar por período/curso/turma/grupo, conferir
pendências e baixar um `.xlsx` para manusear fora do sistema.

## Fontes das notas (decididas pelo usuário)

- **Escrito:** `feedbacks.nota_escrita` da entrega do PBL 1 do grupo (atividade
  cuja versão atual tem arquivo `tipo_documento = 'PBL_1'`). Hoje é lançada pelo
  professor; nos milestones 3 e 4 a correção por IA (Haiku 5.5, aprovada pelo
  coordenador) vai gravar nesse mesmo campo, então esta tela não muda.
- **Oral:** a banca (`avaliacoes_banca`). Nota de cada avaliação = `nota_final`
  quando informada, senão a nota calculada pelos critérios do manual (0 a 1,3).
  Oral do grupo = média das avaliações. `feedbacks.nota_oral` **não** é usada.
- **Total:** escrita + média da banca (máx. 2,3). A presença na Expo UNIVC (0,2)
  não é registrada no sistema; a planilha avisa isso.
- "Não contribuíram" é texto livre da banca: vai como texto, não zera ninguém.

## Metas

- Endpoint ADMIN `GET /api/notas-pbl?periodoId&cursoId&turmaId` → JSON com uma
  linha por aluno ativo em grupo ativo: curso, turma, grupo, aluno, e-mail,
  escrita (ou nula), status da escrita (lançada / sem entrega / não avaliada),
  média da banca (ou nula), nº de avaliações, total, "não contribuíram"
  (concatenado das avaliações do grupo).
- Endpoint ADMIN `GET /api/notas-pbl/export.xlsx` com os mesmos filtros, gerado
  com `exceljs` no servidor, três abas: **Por aluno**, **Por grupo**,
  **Banca – avaliações** (uma linha por avaliação: avaliador, dia, sala, nota,
  status, não contribuíram). Números como número (2 casas), cabeçalho congelado,
  autofiltro, rodapé sobre a Expo.
- Página admin **Notas do PBL** (`/admin/notas-pbl`, item no menu): filtros
  período/curso/turma + busca por aluno/grupo, chips de pendência
  ("sem banca", "escrita não lançada"), tabela por aluno e botão "Exportar Excel".

## Fora do escopo

- Editar notas por esta tela (continua na entrega / no formulário da banca).
- Correção por IA e aprovação do coordenador (milestones 3 e 4).
- Gravar a média da banca em `feedbacks.nota_oral`.

## Abordagens consideradas

1. **Escolhida:** tela nova + Excel gerado no servidor com `exceljs` — arquivo
   real com tipos/formatos corretos, sem pesar o bundle do cliente.
2. Excel montado no navegador — bundle maior; SheetJS do npm desatualizado.
3. Só melhorar o CSV existente — não é Excel de verdade (decimal, acentos, abas).

## Decisões do construtor

- Quando houver mais de uma entrega PBL 1 para o grupo, usa a mais recente
  enviada; quando houver mais de um feedback, o mais recente.
- Grupo/aluno é resolvido pelas matrículas ativas na turma do período (mesma
  regra de `listarGruposBanca`), e a entrega do grupo pelo
  `entregaGrupoTurmaJoins` já usado nos relatórios.
