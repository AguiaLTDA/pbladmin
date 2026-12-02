import { describe, expect, it, vi } from 'vitest';

vi.mock('../config/db', () => ({ getAsync: vi.fn(), queryAsync: vi.fn(), runAsync: vi.fn() }));
vi.mock('../services/audit', () => ({ logAudit: vi.fn() }));

import type { LinhaGrupoPbl } from '../services/notasPbl';
import { montarResultadoDoGrupo, semNotasAntesDaDivulgacao, type DevolutivaSalva, type GrupoDoAluno } from '../services/notasAluno';

const grupo = (divulgado_em: string | null): GrupoDoAluno => ({
  grupo_id: 7,
  grupo_nome: 'Grupo Sete',
  turma_nome: '2º Curso',
  periodo_letivo_id: 3,
  periodo_nome: '2026/2',
  divulgado_em
});

const linha: LinhaGrupoPbl = {
  grupo_id: 7,
  grupo_nome: 'Grupo Sete',
  turma_id: 1,
  turma_nome: '2º Curso',
  curso_id: 1,
  curso_nome: 'Curso',
  periodo_nome: '2026/2',
  alunos: 4,
  nota_escrita: 0.6,
  status_escrita: 'LANCADA',
  nota_banca: 1.1,
  avaliacoes_banca: 2,
  nota_total: 1.7,
  nota_devolutiva: null,
  nao_contribuiram: 'Fulano de Tal',
  pendencias: []
};

const devolutiva = (nota_escrita: number): DevolutivaSalva => ({
  grupo_id: 7,
  arquivo_id: 55,
  nota_escrita,
  nota_antes_desconto: nota_escrita,
  desconto: 0,
  criterios: [{ criterio: 'Fundamentação teórica', maximo: 0.4, nota: 0.3 }],
  parecer: 'Parecer do grupo',
  justificativa: 'Justificativa',
  itens: [{ item: 'Provocação 1', pedido: 'Pedido', situacao: 'Parcial', observacao: 'Obs' }],
  pontos_fortes: ['Forte'],
  pontos_melhorar: ['Melhorar'],
  arquivo_avaliado: 'relatorio.pdf',
  data_envio_texto: '04/11/2026 (no prazo)'
});

describe('notas do PBL vistas pelo aluno', () => {
  it('não mostra nota nem devolutiva antes da divulgação', () => {
    const r = montarResultadoDoGrupo(grupo(null), linha, devolutiva(0.6));
    expect(r).toMatchObject({ divulgado: false, notas: null, devolutiva: null, grupo_nome: 'Grupo Sete' });
  });

  it('mostra escrita, oral e total do grupo, sem dados da banca sobre colegas', () => {
    const r = montarResultadoDoGrupo(grupo('2026-12-03T12:00:00Z'), linha, devolutiva(0.6));
    expect(r.notas).toEqual({ escrita: 0.6, oral: 1.1, total: 1.7, avaliacoes_banca: 2, status_escrita: 'LANCADA' });
    expect(JSON.stringify(r)).not.toContain('Fulano');
  });

  it('traz a devolutiva com os critérios quando a nota bate com a lançada', () => {
    const r = montarResultadoDoGrupo(grupo('2026-12-03T12:00:00Z'), linha, devolutiva(0.6));
    expect(r.devolutiva).toMatchObject({ parecer: 'Parecer do grupo', arquivo_id: 55, pontos_fortes: ['Forte'] });
    expect(r.devolutiva!.criterios).toHaveLength(1);
  });

  it('não mostra a devolutiva quando a coordenação manteve outra nota', () => {
    // O PDF, a tabela e a justificativa citam a nota da devolutiva, diferente da oficial.
    const r = montarResultadoDoGrupo(grupo('2026-12-03T12:00:00Z'), linha, devolutiva(0.4));
    expect(r.notas!.escrita).toBe(0.6);
    expect(r.devolutiva).toBeNull();
  });

  it('funciona para grupo sem devolutiva e sem linha de notas', () => {
    const r = montarResultadoDoGrupo(grupo('2026-12-03T12:00:00Z'), undefined, undefined);
    expect(r).toMatchObject({
      divulgado: true,
      notas: { escrita: null, oral: null, total: null, avaliacoes_banca: 0, status_escrita: 'SEM_ENTREGA' },
      devolutiva: null
    });
  });
});

describe('divulgação das notas', () => {
  it('declara o RETURNING, porque divulgacao_notas_pbl não tem coluna id', async () => {
    // runAsync acrescenta "RETURNING id" a todo INSERT que não traga o próprio RETURNING.
    const db = await import('../config/db');
    vi.mocked(db.runAsync).mockResolvedValue({ lastID: 0, changes: 1 });
    const { definirDivulgacao } = await import('../services/notasAluno');
    await definirDivulgacao(3, true, 9);
    const [sql, params] = vi.mocked(db.runAsync).mock.calls.find(([s]) => s.includes('INSERT INTO divulgacao_notas_pbl'))!;
    expect(sql).toMatch(/RETURNING periodo_letivo_id/);
    expect(params).toEqual([3, 9]);
  });
});

describe('notas nas telas antigas do aluno', () => {
  const feedback = { nota_escrita: 0.8, nota_escrita_original: 1, nota_oral: 1.2, nota_total: 2, observacoes: 'Comentário' };

  it('tira os números e mantém o comentário antes da divulgação', () => {
    expect(semNotasAntesDaDivulgacao(feedback, false)).toEqual({
      nota_escrita: null,
      nota_escrita_original: null,
      nota_oral: null,
      nota_total: null,
      observacoes: 'Comentário'
    });
  });

  it('mostra a escrita depois da divulgação, sem a oral e o total do campo antigo', () => {
    expect(semNotasAntesDaDivulgacao(feedback, true)).toEqual({ ...feedback, nota_oral: null, nota_total: null });
  });
});
