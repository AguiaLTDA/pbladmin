import { beforeEach, describe, expect, it, vi } from 'vitest';

const { getAsync, queryAsync } = vi.hoisted(() => ({ getAsync: vi.fn(), queryAsync: vi.fn() }));
vi.mock('../config/db', () => ({ getAsync, queryAsync, runAsync: vi.fn() }));
vi.mock('../services/audit', () => ({ logAudit: vi.fn() }));

import { listarAvaliacoesPorProfessor, listarMinhasNotasBanca } from '../controllers/avaliacaoBancaController';

function resposta() {
  return { statusCode: 200, body: undefined as any, status(code: number) { this.statusCode = code; return this; }, json(body: any) { this.body = body; return this; } };
}

const avaliacoes = [
  { id: 1, avaliador_id: null, avaliador_email: 'luis.ribeiro@ivc.br', avaliador_nome: 'Luis', grupo_id: 7 },
  { id: 2, avaliador_id: null, avaliador_email: 'felipeosq@gmail.com', avaliador_nome: 'F.', grupo_id: 8 },
  { id: 3, avaliador_id: null, avaliador_email: 'visitante@gmail.com', avaliador_nome: 'Visitante Externo', grupo_id: 9 },
  { id: 4, avaliador_id: null, avaliador_email: 'outro@gmail.com', avaliador_nome: 'Felipe Souza Oliveira Neto', grupo_id: 10 }
];
const docentes = [
  { id: 25, nome: 'Felipe Oliveira Souza', email: 'felipe.souza@ivc.br' },
  { id: 33, nome: 'Luis Felipe Oliveira Ribeiro', email: 'luis.ribeiro@ivc.br' }
];
const nomesAuditoria = [{ email: 'felipeosq@gmail.com', nome: 'Felipe Oliveira Souza' }];

function mockConsultas() {
  queryAsync.mockImplementation(async (sql: string) => {
    if (sql.includes('FROM avaliacoes_banca')) return avaliacoes;
    if (sql.includes('FROM usuarios u')) return docentes;
    if (sql.includes('FROM banca_publica_auditoria')) return nomesAuditoria;
    return [];
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  mockConsultas();
});

describe('notas da banca por professor', () => {
  it('o admin recebe todas as avaliações com o professor vinculado', async () => {
    const res = resposta();
    await listarAvaliacoesPorProfessor({ user: { id: 1, perfilNome: 'ADMIN' } } as any, res as any);
    expect(res.statusCode).toBe(200);
    expect(res.body.map((a: any) => [a.id, a.professor_id, a.vinculo])).toEqual([
      [1, 33, 'email'],
      [2, 25, 'nome'],
      [3, null, null],
      [4, 25, 'nome_parcial']
    ]);
    expect(res.body.find((a: any) => a.id === 4).vinculo_confirmado).toBe(false);
  });

  it('o professor recebe apenas as avaliações que ele deu, sem vínculos só prováveis', async () => {
    const res = resposta();
    await listarMinhasNotasBanca({ user: { id: 25, perfilNome: 'PROFESSOR' } } as any, res as any);
    expect(res.statusCode).toBe(200);
    expect(res.body.map((a: any) => a.id)).toEqual([2]);
  });
});
