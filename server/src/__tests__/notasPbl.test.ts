import { describe, expect, it, vi } from 'vitest';

vi.mock('../config/db', () => ({ getAsync: vi.fn(), queryAsync: vi.fn(), runAsync: vi.fn() }));
vi.mock('../services/audit', () => ({ logAudit: vi.fn() }));

import { consolidarNotasPbl, type AvaliacaoPbl, type MatriculaPbl } from '../services/notasPbl';
import { notaDaAvaliacao } from '../controllers/avaliacaoBancaController';

const base = { curso_id: 1, curso_nome: 'Direito', periodo_nome: '2026/2' };
const matricula = (aluno_id: number, aluno_nome: string, grupo_id: number, turma_nome = 'Turma A'): MatriculaPbl => ({
  ...base,
  aluno_id,
  aluno_nome,
  aluno_email: `${aluno_id}@aluno.br`,
  grupo_id,
  grupo_nome: `Grupo ${grupo_id}`,
  turma_id: turma_nome === 'Turma A' ? 10 : 11,
  turma_nome
});
const avaliacao = (id: number, grupo_id: number, nota: number, nao_contribuiram: string | null = null): AvaliacaoPbl => ({
  id,
  grupo_id,
  avaliador_nome: `Avaliador ${id}`,
  avaliador_email: `av${id}@ivc.br`,
  dia: '2026-11-23',
  sala: 'Sala 1',
  nota,
  status: 'approved',
  nao_contribuiram
});

describe('consolidação das notas do PBL', () => {
  const matriculas = [
    matricula(3, 'Zeca', 1),
    matricula(1, 'Ana', 1),
    matricula(2, 'Bia', 2),
    matricula(4, 'Caio', 3, 'Turma B'),
    matricula(5, 'Fora', 99) // grupo fora do filtro não recebe dados de outros
  ];
  const entregas = [
    { grupo_id: 1, entrega_id: 100, feedback_id: 500, nota_escrita: 0.8 },
    { grupo_id: 2, entrega_id: 101, feedback_id: null, nota_escrita: null },
    { grupo_id: 77, entrega_id: 102, feedback_id: 501, nota_escrita: 1 }
  ];
  const avaliacoes = [avaliacao(1, 1, 1.0, 'Zeca'), avaliacao(2, 1, 1.2, '  '), avaliacao(4, 77, 1.3)];

  const r = consolidarNotasPbl(matriculas, entregas, avaliacoes);

  it('gera uma linha por aluno, ordenada por curso, turma, grupo e aluno', () => {
    expect(r.alunos.map((a) => a.aluno_nome)).toEqual(['Ana', 'Zeca', 'Bia', 'Fora', 'Caio']);
  });

  it('soma a escrita com a média da banca', () => {
    const ana = r.alunos.find((a) => a.aluno_nome === 'Ana')!;
    expect(ana).toMatchObject({
      nota_escrita: 0.8,
      status_escrita: 'LANCADA',
      nota_banca: 1.1,
      avaliacoes_banca: 2,
      nota_total: 1.9,
      nao_contribuiram: 'Zeca',
      pendencias: []
    });
  });

  it('marca escrita não lançada e grupo sem banca', () => {
    const bia = r.alunos.find((a) => a.aluno_nome === 'Bia')!;
    expect(bia).toMatchObject({
      nota_escrita: null,
      status_escrita: 'NAO_AVALIADA',
      nota_banca: null,
      avaliacoes_banca: 0,
      nota_total: null,
      pendencias: ['Escrita não lançada', 'Sem banca']
    });
  });

  it('marca grupo sem entrega do PBL escrito', () => {
    const caio = r.alunos.find((a) => a.aluno_nome === 'Caio')!;
    expect(caio.status_escrita).toBe('SEM_ENTREGA');
    expect(caio.pendencias).toEqual(['Sem entrega do PBL escrito', 'Sem banca']);
  });

  it('marca o grupo cuja devolutiva importada diverge da nota lançada', () => {
    const comDevolutiva = consolidarNotasPbl(matriculas, entregas, avaliacoes, [
      { grupo_id: 1, nota_escrita: 0.8 },
      { grupo_id: 77, nota_escrita: 0.4 }
    ]);
    expect(comDevolutiva.grupos.find((g) => g.grupo_id === 1)).toMatchObject({ nota_devolutiva: 0.8, pendencias: [] });
    const grupo77 = consolidarNotasPbl([matricula(8, 'Gil', 77)], entregas, avaliacoes, [{ grupo_id: 77, nota_escrita: 0.4 }]);
    expect(grupo77.alunos[0]).toMatchObject({
      nota_escrita: 1,
      nota_devolutiva: 0.4,
      pendencias: ['Devolutiva diverge da nota lançada']
    });
    expect(r.grupos[0].nota_devolutiva).toBeNull();
  });

  it('total usa só a banca quando a escrita falta', () => {
    const so = consolidarNotasPbl([matricula(9, 'Duda', 5)], [], [avaliacao(9, 5, 1.234)]);
    expect(so.alunos[0]).toMatchObject({ nota_banca: 1.23, nota_total: 1.23 });
  });

  it('agrupa por grupo e lista só as avaliações dos grupos exibidos', () => {
    expect(r.grupos.map((g) => [g.grupo_id, g.alunos])).toEqual([
      [1, 2],
      [2, 1],
      [99, 1],
      [3, 1]
    ]);
    expect(r.avaliacoes.map((a) => [a.id, a.grupo_nome, a.turma_nome])).toEqual([
      [1, 'Grupo 1', 'Turma A'],
      [2, 'Grupo 1', 'Turma A']
    ]);
  });
});

describe('nota de uma avaliação da banca', () => {
  const cincos = {
    score_clarity: 5,
    score_mastery: 5,
    score_solution: 5,
    score_coherence: 5,
    score_organization: 5,
    score_material: 5,
    score_questions: 5,
    score_teamwork: 5
  };
  it('usa a nota final informada, inclusive zero', () => {
    expect(notaDaAvaliacao({ ...cincos, nota_final: 0 })).toBe(0);
  });
  it('sem nota final, usa a nota calculada pelos critérios', () => {
    expect(notaDaAvaliacao({ ...cincos, nota_final: null })).toBe(1.3);
  });
});

describe('consulta das notas do PBL', () => {
  it('filtra período, curso, turma e grupo na mesma consulta que o Excel usa, só em turmas ativas', async () => {
    const db = await import('../config/db');
    const queryAsync = vi.mocked(db.queryAsync);
    queryAsync.mockResolvedValue([]);
    const { carregarNotasPbl } = await import('../services/notasPbl');
    await carregarNotasPbl({ periodo: '2026/2', cursoId: 3, turmaId: 9, grupoId: 4 });
    const [sql, params] = queryAsync.mock.calls.find(([s]) => String(s).includes('FROM matriculas m'))!;
    expect(sql).toContain('t.ativo = 1');
    expect(sql).toContain('pl.nome = ?');
    expect(sql).toContain('g.id = ?');
    expect(params).toEqual(['2026/2', 3, 9, 4]);
  });
});
