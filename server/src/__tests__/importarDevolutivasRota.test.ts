import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getAsync: vi.fn(),
  queryAsync: vi.fn(),
  runAsync: vi.fn(),
  uploadToDrive: vi.fn()
}));
vi.mock('../config/db', () => ({ getAsync: mocks.getAsync, queryAsync: mocks.queryAsync, runAsync: mocks.runAsync }));
vi.mock('../services/audit', () => ({ logAudit: vi.fn() }));
vi.mock('../services/googleDrive', () => ({ uploadToDrive: mocks.uploadToDrive }));

import { importarDevolutivasPbl } from '../controllers/notasPblController';

function resposta() {
  const r: any = { statusCode: 200 };
  r.status = (c: number) => { r.statusCode = c; return r; };
  r.json = (corpo: any) => { r.corpo = corpo; return r; };
  return r;
}

const devolutiva = (codigo: string, total: number) => ({
  turma: 'Turma A', grupo: 'Grupo Um', codigo, caso: 'Caso', arquivoAvaliado: 'a.pdf', dataEnvio: '04/11/2026',
  criterios: [{ criterio: 'Fundamentação teórica', maximo: 0.4, nota: total }], desconto: 0, total,
  notaAntesDesconto: total, parecer: 'Parecer', justificativa: 'Justificativa', itens: [],
  pontosFortes: ['Forte'], pontosMelhorar: ['Melhorar']
});
const pdf = (nome: string) => ({ originalname: nome, buffer: Buffer.from(`%PDF ${nome}`), mimetype: 'application/pdf' });
const entrega = { grupo_id: 1, grupo_nome: 'Grupo Um', turma_nome: 'Turma A', atividade_id: 10, codigo_unico: 'PBL-MAT-UM', entrega_id: 100, feedback_id: null, nota_escrita: null };
const req = (body: any, files: any[], query: any = {}) => ({ user: { id: 9, perfilNome: 'ADMIN' }, body, files, query }) as any;

beforeEach(() => {
  vi.resetAllMocks();
  mocks.queryAsync.mockImplementation(async (sql: string) => {
    if (sql.includes('DISTINCT ON (g.id)')) return [entrega];
    if (sql.includes('FROM atividades_pbl')) return [{ codigo_unico: 'PBL-MAT-UM' }];
    return [];
  });
  mocks.runAsync.mockResolvedValue({ lastID: 5, changes: 1 });
  mocks.uploadToDrive.mockResolvedValue('drive-id');
});

describe('rota de importação das devolutivas', () => {
  const corpo = { devolutivas: JSON.stringify([{ arquivo: 'Devolutiva_PBL-MAT-UM.pdf', devolutiva: devolutiva('PBL-MAT-UM', 0.7) }]) };

  it('simula sem gravar e devolve o resumo de cada PDF', async () => {
    const res = resposta();
    await importarDevolutivasPbl(req(corpo, [pdf('Devolutiva_PBL-MAT-UM.pdf')]), res);

    expect(res.statusCode).toBe(200);
    expect(res.corpo).toMatchObject({
      aplicado: false,
      resumo: null,
      itens: [{ arquivo: 'Devolutiva_PBL-MAT-UM.pdf', codigo: 'PBL-MAT-UM', situacao: 'PRONTA', nota: 'NOVA', notaDevolutiva: 0.7 }]
    });
    expect(mocks.runAsync).not.toHaveBeenCalled();
    expect(mocks.uploadToDrive).not.toHaveBeenCalled();
  });

  it('com aplicar=1 envia o PDF ao Drive e grava a devolutiva e a nota', async () => {
    const res = resposta();
    await importarDevolutivasPbl(req(corpo, [pdf('Devolutiva_PBL-MAT-UM.pdf')], { aplicar: '1' }), res);

    expect(res.corpo).toMatchObject({ aplicado: true, resumo: { importadas: 1, notasGravadas: 1, ignoradas: 0 } });
    expect(mocks.uploadToDrive).toHaveBeenCalledTimes(1);
    expect(mocks.uploadToDrive.mock.calls[0][0].toString()).toBe('%PDF Devolutiva_PBL-MAT-UM.pdf');
  });

  it('recusa conteúdo lido que não corresponde a um PDF enviado', async () => {
    const res = resposta();
    await importarDevolutivasPbl(req(corpo, [pdf('outro.pdf')]), res);
    expect(res.statusCode).toBe(400);
    expect(mocks.runAsync).not.toHaveBeenCalled();
  });

  it('recusa dois PDFs do mesmo código', async () => {
    const duplicado = {
      devolutivas: JSON.stringify([
        { arquivo: 'a.pdf', devolutiva: devolutiva('PBL-MAT-UM', 0.7) },
        { arquivo: 'b.pdf', devolutiva: devolutiva('PBL-MAT-UM', 0.5) }
      ])
    };
    const res = resposta();
    await importarDevolutivasPbl(req(duplicado, [pdf('a.pdf'), pdf('b.pdf')]), res);
    expect(res.statusCode).toBe(400);
    expect(res.corpo.message).toMatch(/PBL-MAT-UM/);
  });

  it('exige ao menos um PDF', async () => {
    const res = resposta();
    await importarDevolutivasPbl(req({}, []), res);
    expect(res.statusCode).toBe(400);
  });
});
