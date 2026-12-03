import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../config/db', () => ({ getAsync: vi.fn(), queryAsync: vi.fn(), runAsync: vi.fn() }));
vi.mock('../services/audit', () => ({ logAudit: vi.fn() }));
vi.mock('../controllers/avaliacaoBancaController', () => ({
  avaliacoesComProfessor: vi.fn(),
  notaDaAvaliacao: (a: { nota_final: number | null }) => a.nota_final ?? 0
}));
vi.mock('../services/notasPbl', () => ({ carregarNotasPbl: vi.fn() }));

import { queryAsync } from '../config/db';
import { avaliacoesComProfessor } from '../controllers/avaliacaoBancaController';
import type { DevolutivaSalva } from '../services/notasAluno';
import type { LinhaGrupoPbl } from '../services/notasPbl';
import { carregarNotasPbl } from '../services/notasPbl';
import {
  carregarNotasDoProfessor,
  montarNotasDoProfessor,
  professorPodeBaixarDevolutiva,
  type GrupoDaBanca
} from '../services/notasProfessor';

const grupo = (grupo_id: number, extra: Partial<GrupoDaBanca> = {}): GrupoDaBanca => ({
  grupo_id,
  grupo_nome: `Grupo ${grupo_id}`,
  turma_id: 1,
  turma_nome: 'Turma A',
  curso_nome: 'Curso',
  periodo_letivo_id: 3,
  periodo_nome: '2026/2',
  divulgado_em: null,
  ...extra
});

const linhaSistema = (grupo_id: number): LinhaGrupoPbl => ({
  grupo_id,
  grupo_nome: `Grupo ${grupo_id}`,
  turma_id: 1,
  turma_nome: 'Turma A',
  curso_id: 1,
  curso_nome: 'Curso',
  periodo_nome: '2026/2',
  alunos: 2,
  nota_escrita: 0.6,
  status_escrita: 'LANCADA',
  nota_banca: 1.1,
  avaliacoes_banca: 2,
  nota_total: 1.7,
  nota_devolutiva: 0.6,
  nao_contribuiram: 'Alguém',
  pendencias: []
});

const devolutiva = (grupo_id: number): DevolutivaSalva => ({
  grupo_id,
  arquivo_id: 55,
  nota_escrita: 0.6,
  nota_antes_desconto: 0.6,
  desconto: 0,
  criterios: [],
  parecer: 'Parecer',
  justificativa: null,
  itens: [],
  pontos_fortes: ['Forte'],
  pontos_melhorar: [],
  arquivo_avaliado: null,
  data_envio_texto: null
});

const membros = [
  { grupo_id: 7, aluno_id: 11, aluno_nome: 'Bruno' },
  { grupo_id: 7, aluno_id: 10, aluno_nome: 'Ana' }
];

describe('montarNotasDoProfessor', () => {
  it('sem planilha oficial, cada aluno recebe as notas do grupo calculadas no sistema', () => {
    const [g] = montarNotasDoProfessor({
      grupos: [grupo(7)],
      minhas: [{ grupo_id: 7, nota: 1.2, status: 'approved', dia: '2026-11-20', sala: 'Sala 1' }],
      membros,
      linhasSistema: [linhaSistema(7)],
      oficiais: [],
      periodosComPlanilha: new Set(),
      devolutivas: [devolutiva(7)]
    });
    expect(g.origem).toBe('SISTEMA');
    expect(g.minha_avaliacao).toEqual({ nota: 1.2, status: 'approved', dia: '2026-11-20', sala: 'Sala 1' });
    expect(g.notas_grupo).toEqual({ escrita: 0.6, status_escrita: 'LANCADA', banca: 1.1, avaliacoes_banca: 2, total: 1.7 });
    expect(g.alunos.map((a) => a.aluno_nome)).toEqual(['Ana', 'Bruno']);
    expect(g.alunos[0]).toMatchObject({ escrita: 0.6, banca: 1.1, total: 1.7, expo: null, sem_nota_oficial: false });
    expect(g.devolutiva).toMatchObject({ arquivo_id: 55, parecer: 'Parecer' });
    expect(g.devolutiva).not.toHaveProperty('grupo_id');
    expect(g).not.toHaveProperty('nao_contribuiram');
  });

  it('com planilha oficial, mostra a linha de cada aluno e marca quem não está nela', () => {
    const [g] = montarNotasDoProfessor({
      grupos: [grupo(7)],
      minhas: [{ grupo_id: 7, nota: 1.2, status: 'approved', dia: null, sala: null }],
      membros,
      linhasSistema: [linhaSistema(7)],
      oficiais: [
        { turma_id: 1, usuario_id: 10, grupo_id: 7, aluno_nome: 'Ana', nota_escrita: 0.7, nota_banca: 1.2, nota_expo: 0.2, nota_total: 2.1, ausente_banca: false },
        { turma_id: 1, usuario_id: 12, grupo_id: 7, aluno_nome: 'Carla', nota_escrita: 0.7, nota_banca: 0, nota_expo: 0, nota_total: 0.7, ausente_banca: true },
        { turma_id: 2, usuario_id: 11, grupo_id: 9, aluno_nome: 'Bruno', nota_escrita: 1, nota_banca: 1, nota_expo: 0.2, nota_total: 2.2, ausente_banca: false }
      ],
      periodosComPlanilha: new Set([3]),
      devolutivas: []
    });
    expect(g.origem).toBe('PLANILHA_OFICIAL');
    expect(g.alunos).toEqual([
      { aluno_id: 10, aluno_nome: 'Ana', escrita: 0.7, banca: 1.2, expo: 0.2, total: 2.1, ausente_banca: false, sem_nota_oficial: false },
      { aluno_id: 11, aluno_nome: 'Bruno', escrita: null, banca: null, expo: null, total: null, ausente_banca: false, sem_nota_oficial: true },
      { aluno_id: 12, aluno_nome: 'Carla', escrita: 0.7, banca: 0, expo: 0, total: 0.7, ausente_banca: true, sem_nota_oficial: false }
    ]);
    expect(g.devolutiva).toBeNull();
  });

  it('só entram os grupos que o professor avaliou', () => {
    const resultado = montarNotasDoProfessor({
      grupos: [grupo(7), grupo(8)],
      minhas: [{ grupo_id: 8, nota: 1, status: 'approved', dia: null, sala: null }],
      membros: [],
      linhasSistema: [],
      oficiais: [],
      periodosComPlanilha: new Set(),
      devolutivas: []
    });
    expect(resultado.map((g) => g.grupo_id)).toEqual([8]);
    expect(resultado[0].notas_grupo.status_escrita).toBe('SEM_ENTREGA');
  });
});

describe('carregarNotasDoProfessor', () => {
  beforeEach(() => vi.mocked(queryAsync).mockReset());

  it('sem avaliações de banca vinculadas, não consulta nada e devolve vazio', async () => {
    vi.mocked(avaliacoesComProfessor).mockResolvedValue([]);
    expect(await carregarNotasDoProfessor(5)).toEqual([]);
    expect(queryAsync).not.toHaveBeenCalled();
  });

  it('consulta só os grupos que o professor avaliou', async () => {
    vi.mocked(avaliacoesComProfessor).mockResolvedValue([
      { grupo_id: 7, nota_final: 1.2, status: 'approved', dia: null, sala: null }
    ] as any);
    vi.mocked(carregarNotasPbl).mockResolvedValue({ alunos: [], grupos: [linhaSistema(7)], avaliacoes: [] });
    vi.mocked(queryAsync).mockImplementation(async (...args: any[]) => {
      const sql = String(args[0] ?? '');
      if (sql.includes('FROM grupos g')) return [grupo(7)];
      if (sql.includes('FROM matriculas m')) return membros;
      return [];
    });
    const resultado = await carregarNotasDoProfessor(5);
    expect(avaliacoesComProfessor).toHaveBeenCalledWith(5);
    expect(carregarNotasPbl).toHaveBeenCalledWith({ grupoIds: [7] });
    expect(resultado).toHaveLength(1);
    expect(resultado[0].minha_avaliacao.nota).toBe(1.2);
    expect(resultado[0].alunos).toHaveLength(2);
  });
});

describe('carregarNotasDoProfessor com avaliações repetidas', () => {
  it('vale a avaliação mais recente do mesmo grupo', async () => {
    vi.mocked(queryAsync).mockReset();
    vi.mocked(avaliacoesComProfessor).mockResolvedValue([
      { grupo_id: 7, nota_final: 1.4, status: 'approved', dia: null, sala: null, atualizado_em: new Date('2026-11-21T10:00:00Z') },
      { grupo_id: 7, nota_final: 0.9, status: 'approved', dia: null, sala: null, atualizado_em: new Date('2026-11-20T10:00:00Z') }
    ] as any);
    vi.mocked(carregarNotasPbl).mockResolvedValue({ alunos: [], grupos: [], avaliacoes: [] });
    vi.mocked(queryAsync).mockImplementation(async (...args: any[]) => (String(args[0] ?? '').includes('FROM grupos g') ? [grupo(7)] : []));
    const [g] = await carregarNotasDoProfessor(5);
    expect(g.minha_avaliacao.nota).toBe(1.4);
    expect(carregarNotasPbl).toHaveBeenLastCalledWith({ grupoIds: [7] });
  });
});

describe('professorPodeBaixarDevolutiva', () => {
  it('libera só a devolutiva de um grupo que ele avaliou', async () => {
    vi.mocked(avaliacoesComProfessor).mockResolvedValue([{ grupo_id: 7 }] as any);
    vi.mocked(queryAsync).mockResolvedValueOnce([{ ok: 1 }]);
    expect(await professorPodeBaixarDevolutiva(5, 55)).toBe(true);
    expect(vi.mocked(queryAsync).mock.calls.slice(-1)[0]?.[1]).toEqual([55, [7]]);
  });

  it('nega quem não avaliou nenhum grupo', async () => {
    vi.mocked(queryAsync).mockReset();
    vi.mocked(avaliacoesComProfessor).mockResolvedValue([]);
    expect(await professorPodeBaixarDevolutiva(5, 55)).toBe(false);
    expect(queryAsync).not.toHaveBeenCalled();
  });
});
