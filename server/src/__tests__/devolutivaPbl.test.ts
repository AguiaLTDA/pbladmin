import { beforeEach, describe, expect, it, vi } from 'vitest';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'segredo-de-teste';

const mocks = vi.hoisted(() => ({
  getAsync: vi.fn(),
  runAsync: vi.fn(),
  queryAsync: vi.fn(),
  logAudit: vi.fn()
}));

vi.mock('../config/db', () => ({
  getAsync: mocks.getAsync,
  runAsync: mocks.runAsync,
  queryAsync: mocks.queryAsync,
  execAsync: vi.fn(async () => undefined),
  pool: {}
}));
vi.mock('../services/audit', () => ({ logAudit: mocks.logAudit }));

import { publicarDevolutiva } from '../controllers/submissionController';

function resposta() {
  const r: any = { statusCode: 200 };
  r.status = (c: number) => { r.statusCode = c; return r; };
  r.json = (corpo: any) => { r.corpo = corpo; return r; };
  return r;
}
const admin = { id: 1, perfilNome: 'ADMIN' };

describe('publicarDevolutiva', () => {
  beforeEach(() => vi.clearAllMocks());

  it('recusa código fora do formato', async () => {
    const res = resposta();
    await publicarDevolutiva({ user: admin, body: { codigo: 'qualquer', arquivoId: 5 } } as any, res);
    expect(res.statusCode).toBe(400);
    expect(mocks.getAsync).not.toHaveBeenCalled();
  });

  it('avisa quando o código não corresponde a nenhuma atividade', async () => {
    mocks.getAsync.mockResolvedValueOnce({ id: 5, mime_type: 'application/pdf' }).mockResolvedValueOnce(undefined);
    const res = resposta();
    await publicarDevolutiva({ user: admin, body: { codigo: 'PBL-MAT-NADA', arquivoId: 5 } } as any, res);
    expect(res.statusCode).toBe(404);
    expect(mocks.runAsync).not.toHaveBeenCalled();
  });

  it('liga a devolutiva à atividade, substitui a anterior e notifica os alunos do grupo', async () => {
    mocks.getAsync
      .mockResolvedValueOnce({ id: 5, mime_type: 'application/pdf' })
      .mockResolvedValueOnce({ id: 42, titulo: 'PBL 1: SAROBA' })
      .mockResolvedValueOnce({ arquivo_id: 3 });
    mocks.queryAsync.mockResolvedValueOnce([{ aluno_id: 7 }, { aluno_id: 8 }]);
    mocks.runAsync.mockResolvedValue({ changes: 1 });

    const res = resposta();
    await publicarDevolutiva({ user: admin, body: { codigo: 'pbl-mat-mucsbbz1', arquivoId: 5 } } as any, res);

    expect(res.statusCode).toBe(200);
    expect(mocks.getAsync.mock.calls[1][1]).toEqual(['PBL-MAT-MUCSBBZ1']);
    expect(mocks.runAsync.mock.calls[0][0]).toContain('ON CONFLICT (atividade_id) DO UPDATE');
    expect(mocks.runAsync.mock.calls[0][1]).toEqual([42, 5, 1]);
    const notificados = mocks.runAsync.mock.calls.slice(1).map((c) => c[1][0]);
    expect(notificados).toEqual([7, 8]);
    expect(res.corpo).toMatchObject({ atividadeId: 42, alunosNotificados: 2, substituida: true });
    expect(mocks.logAudit).toHaveBeenCalledWith(1, 'PUBLICAR_DEVOLUTIVA_PBL', 'atividades_pbl', '42',
      { codigo: 'PBL-MAT-MUCSBBZ1', arquivoId: 5, substituiu: 3, alunosNotificados: 2 });
  });
});
