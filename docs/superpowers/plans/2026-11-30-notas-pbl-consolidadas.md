# Notas do PBL consolidadas — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Página admin "Notas do PBL" com escrita (feedback da entrega PBL 1) + oral (média da banca) por aluno, e exportação `.xlsx` em três abas.

**Architecture:** Um serviço no servidor carrega matrículas, entregas PBL 1 e avaliações da banca em três consultas e consolida em TypeScript puro (testável sem banco). Um gerador `exceljs` transforma o consolidado em planilha. O cliente busca o JSON, filtra localmente (padrão de `NotasBancaAdmin`) e baixa o Excel do servidor com os mesmos filtros.

**Tech Stack:** Express 5 + pg (`queryAsync`), vitest, `exceljs` (nova dep do `server`), React + Vite no cliente, bun workspaces.

**Spec:** `docs/superpowers/specs/2026-11-30-notas-pbl-consolidadas-design.md`

## Global Constraints

- Somente perfil `ADMIN` (`authenticateToken, requireRole('ADMIN')`).
- Nota de uma avaliação da banca = `nota_final` se não nula, senão a nota calculada pelos critérios (`notaSugerida`, 0 a 1,3).
- Oral do grupo = média simples das avaliações do grupo, 2 casas. `feedbacks.nota_oral` não é usada.
- Total = escrita + média da banca, somando só o que existe; pendências ficam explícitas.
- Rodapé/aviso: "A presença na Expo UNIVC (0,2 do oral) não é registrada no sistema e não está incluída."
- "Não contribuíram" é texto, nunca altera nota.
- Não tocar nos arquivos do milestone 1 além das linhas de rota/menu necessárias (`App.tsx`, `Sidebar.tsx`, `routes/api.ts` já têm mudanças não commitadas).

## Review Focus

- Grupo sem nenhuma avaliação da banca → oral vazio, pendência "Sem banca", total = só escrita (teste na Task 1).
- Grupo com entrega PBL 1 mas sem feedback → escrita vazia, status `NAO_AVALIADA` (teste na Task 1).
- Grupo com duas entregas PBL 1 (reenvio) → usa a mais recente; com dois feedbacks → o mais recente (garantido no SQL, `DISTINCT ON ... ORDER BY`).
- Avaliação com `nota_final = 0` → conta como 0, não cai para a nota calculada (teste na Task 1).
- Nomes com acento e números no Excel → células numéricas `0.00`, texto UTF-8 (teste na Task 2).

---

### Task 1: Serviço de consolidação

**Files:**
- Create: `server/src/services/notasPbl.ts`
- Modify: `server/src/controllers/avaliacaoBancaController.ts` (exportar `SELECT_AVALIACAO` e uma `notaDaAvaliacao(row)`)
- Test: `server/src/__tests__/notasPbl.test.ts`

**Interfaces:**
- Produces:
  - `type StatusEscrita = 'LANCADA' | 'NAO_AVALIADA' | 'SEM_ENTREGA'`
  - `interface MatriculaPbl { aluno_id; aluno_nome; aluno_email; grupo_id; grupo_nome; turma_id; turma_nome; curso_id; curso_nome; periodo_nome }`
  - `interface EntregaPbl { grupo_id; entrega_id; feedback_id: number | null; nota_escrita: number | null }`
  - `interface AvaliacaoPbl { id; grupo_id; avaliador_nome; avaliador_email; dia: string | null; sala: string | null; nota: number; status: string; nao_contribuiram: string | null }`
  - `interface LinhaGrupoPbl { grupo_id; grupo_nome; turma_id; turma_nome; curso_id; curso_nome; periodo_nome; alunos: number; nota_escrita: number | null; status_escrita: StatusEscrita; nota_banca: number | null; avaliacoes_banca: number; nota_total: number | null; nao_contribuiram: string; pendencias: string[] }`
  - `interface LinhaAlunoPbl extends Omit<LinhaGrupoPbl, 'alunos'> { aluno_id; aluno_nome; aluno_email }`
  - `interface NotasPbl { alunos: LinhaAlunoPbl[]; grupos: LinhaGrupoPbl[]; avaliacoes: (AvaliacaoPbl & { grupo_nome; turma_nome; curso_nome })[] }`
  - `consolidarNotasPbl(matriculas: MatriculaPbl[], entregas: EntregaPbl[], avaliacoes: AvaliacaoPbl[]): NotasPbl` (puro)
  - `carregarNotasPbl(filtros: { cursoId?: number; turmaId?: number }): Promise<NotasPbl>`
  - `pendencias`: `'Sem banca'`, `'Escrita não lançada'`, `'Sem entrega do PBL escrito'`.

- [ ] **Step 1: Testes que falham** em `notasPbl.test.ts`, chamando `consolidarNotasPbl` com 2 grupos (G1 com 2 alunos, entrega com feedback 0.8, avaliações com `nota` 1.0 e 1.2; G2 com 1 aluno, entrega sem feedback, sem banca):
  - `alunos` tem 3 linhas ordenadas por curso, turma, grupo, aluno; G1: `nota_escrita 0.8`, `nota_banca 1.1`, `avaliacoes_banca 2`, `nota_total 1.9`, `pendencias []`.
  - G2: `status_escrita 'NAO_AVALIADA'`, `nota_banca null`, `nota_total null`, `pendencias ['Escrita não lançada','Sem banca']`.
  - grupo sem entrega → `'SEM_ENTREGA'`; `nao_contribuiram` junta textos não vazios das avaliações com `' | '`.
  - `notaDaAvaliacao({ nota_final: 0, ...scores 5 })` → `0`; com `nota_final null` e todos 5 → `1.3`.
- [ ] **Step 2:** `cd server && bunx vitest run src/__tests__/notasPbl.test.ts` → FAIL (módulo inexistente).
- [ ] **Step 3: Implementar.** `consolidarNotasPbl` agrupa por `grupo_id`; arredonda com `Number(x.toFixed(2))`. `carregarNotasPbl` faz três `queryAsync`:
  1. matrículas: `matriculas m` (ativo=1, não deletada) → `grupos g` (ativo=1, não deletado) → `turmas t` (não deletada) → `usuarios u` (não deletado), `LEFT JOIN cursos c`, `LEFT JOIN periodos_letivos pl ON pl.id = t.periodo_letivo_id`; filtros opcionais `t.curso_id = ?`, `t.id = ?`.
  2. entregas: `entregas e JOIN publicacoes pub JOIN atividades_pbl a ${entregaGrupoTurmaJoins}` + `LEFT JOIN LATERAL (SELECT id, nota_escrita FROM feedbacks WHERE entrega_id = e.id ORDER BY id DESC LIMIT 1) fb`, com `e.deletado_em IS NULL AND a.deletado_em IS NULL AND e.status IN ('ENVIADO','ATRASADO') AND g.id IS NOT NULL` e o `EXISTS` de `PBL_1` (igual a `submissionController.ts:229-233`); `SELECT DISTINCT ON (g.id) g.id AS grupo_id ... ORDER BY g.id, e.data_envio DESC NULLS LAST, e.id DESC`.
  3. avaliações: `SELECT_AVALIACAO` + `ORDER BY ab.dia NULLS LAST, ab.sala`, mapeando `nota = notaDaAvaliacao(row)`.
  Os filtros são aplicados só na consulta 1; `consolidarNotasPbl` ignora entregas/avaliações de grupos fora das matrículas.
- [ ] **Step 4:** mesmo comando → PASS; `cd server && bunx vitest run` → sem regressões.
- [ ] **Step 5: Commit** `feat(pbl): consolidate written and banca grades per student`.

### Task 2: Endpoints JSON e Excel

**Files:**
- Create: `server/src/services/planilhaNotasPbl.ts`, `server/src/controllers/notasPblController.ts`
- Modify: `server/src/routes/api.ts` (2 rotas), `server/package.json` (+`exceljs`)
- Test: `server/src/__tests__/planilhaNotasPbl.test.ts`

**Interfaces:**
- Consumes: `NotasPbl`, `carregarNotasPbl` (Task 1).
- Produces:
  - `gerarPlanilhaNotasPbl(dados: NotasPbl): Promise<Buffer>`
  - `GET /api/notas-pbl?cursoId&turmaId` → `NotasPbl` (JSON)
  - `GET /api/notas-pbl/export.xlsx?cursoId&turmaId` → `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`, `Content-Disposition: attachment; filename="notas-pbl-YYYY-MM-DD.xlsx"`

- [ ] **Step 1:** `cd server && bun add exceljs`.
- [ ] **Step 2: Teste que falha**: gera o buffer de um `NotasPbl` de exemplo (aluno "João Ação"), relê com `new ExcelJS.Workbook().xlsx.load(buf)` e verifica:
  - abas `['Por aluno', 'Por grupo', 'Banca – avaliações']`;
  - "Por aluno" cabeçalho `['Período','Curso','Turma','Grupo','Aluno','E-mail','Escrita (0–1,0)','Status escrita','Banca – média (0–1,3)','Nº avaliações banca','Total (escrita + banca)','Pendências','Não contribuíram (banca)']`;
  - célula da escrita é `number` `0.8` com `numFmt '0.00'`; nome com acento preservado;
  - nota vazia → célula vazia (não 0); a linha após os dados contém o aviso da Expo.
- [ ] **Step 3:** rodar → FAIL.
- [ ] **Step 4: Implementar** `gerarPlanilhaNotasPbl`: `views: [{ state: 'frozen', ySplit: 1 }]`, `autoFilter` no cabeçalho, cabeçalho em negrito, larguras razoáveis, status em português (`LANCADA`→`Lançada`, `NAO_AVALIADA`→`Não avaliada`, `SEM_ENTREGA`→`Sem entrega`), pendências unidas por `', '`. "Por grupo" com as mesmas colunas sem Aluno/E-mail e com `Alunos`. "Banca – avaliações": Curso, Turma, Grupo, Avaliador, E-mail, Dia, Sala, Nota, Status, Não contribuíram. Controller lê `cursoId`/`turmaId` com `Number()` (ignora inválidos), `try/catch` → 500 com mensagem em português, `res.send(buffer)`.
- [ ] **Step 5:** rodar → PASS; suíte completa do server verde.
- [ ] **Step 6: Commit** `feat(pbl): export consolidated PBL grades to Excel`.

### Task 3: Página admin "Notas do PBL"

**Files:**
- Create: `client/src/views/admin/NotasPblAdmin.tsx`
- Modify: `client/src/App.tsx` (rota `/admin/notas-pbl`), `client/src/components/Sidebar.tsx` (item "Notas do PBL", ícone `FileSpreadsheet`, logo abaixo de "Notas da Banca")

**Interfaces:**
- Consumes: `GET /notas-pbl`, `GET /notas-pbl/export.xlsx` (Task 2); `apiRequest`, `baixarRelatorioAutenticado`, `useToast`, `formatarNota`.

- [ ] **Step 1: Implementar** `NotasPblAdminView` seguindo o visual de `NotasBancaAdmin` (card de filtros, `table`): filtros Período, Curso, Turma, Grupo (opções derivadas dos dados, turma depende do curso, grupo da turma), busca por aluno/e-mail/grupo, filtro de pendência (`Todos` / `Sem banca` / `Escrita não lançada` / `Sem pendência`), contadores no topo (alunos, grupos sem banca, grupos sem escrita), tabela por aluno com as colunas da aba "Por aluno", nota vazia exibida como "—", aviso da Expo abaixo da tabela. Botão "Exportar Excel" chama `baixarRelatorioAutenticado('/notas-pbl/export.xlsx?' + params(cursoId, turmaId), 'notas-pbl-<data>.xlsx')`. Filtros de período/grupo/busca/pendência são só da tela (o Excel leva curso/turma).
- [ ] **Step 2: Verificar** `cd client && bunx tsc --noEmit -p .` e `bun run build` → sem erros.
- [ ] **Step 3: Verificar no app**: subir com `task dev`, logar como admin, abrir `/admin/notas-pbl`, filtrar uma turma, exportar e abrir o `.xlsx` com `exceljs` em script descartável conferindo as três abas.
- [ ] **Step 4: Commit** `feat(pbl): admin page for consolidated PBL grades` (só os arquivos desta tarefa; nas linhas compartilhadas de `App.tsx`/`Sidebar.tsx`, usar `git add -p`).
