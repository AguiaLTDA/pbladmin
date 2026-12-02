import ExcelJS from 'exceljs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ getAsync: vi.fn(), queryAsync: vi.fn(), runAsync: vi.fn(), logAudit: vi.fn() }));
vi.mock('../config/db', () => ({ getAsync: mocks.getAsync, queryAsync: mocks.queryAsync, runAsync: mocks.runAsync }));
vi.mock('../services/audit', () => ({ logAudit: mocks.logAudit }));

import { importarNotasOficiaisPbl } from '../controllers/notasPblController';

function resposta() {
  const r: any = { statusCode: 200 };
  r.status = (c: number) => { r.statusCode = c; return r; };
  r.json = (corpo: any) => { r.corpo = corpo; return r; };
  return r;
}

async function planilha(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Curso');
  ws.addRow(['Turma', 'Grupo', 'Aluno', 'PBL escrito (0–1,0)', 'Banca – média (0–1,3)', 'Expo UNIVC (presente = 0,2)', 'Total (D + E + F, 0–2,5)', 'Ausência na banca', 'Observações']);
  ws.addRow(['2º Curso', 'Grupo Um', 'Ana Souza', 0.8, 1.2, 0.2, 2.2, null, 'conversa com a família']);
  ws.addRow(['2º Curso', 'Grupo Um', 'Fulano de Tal', 0.8, 1.2, 0, 2.0, null, null]);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

const req = (file: any, body: any = {}, query: any = {}) => ({ user: { id: 9, perfilNome: 'ADMIN' }, file, body, query }) as any;

beforeEach(() => {
  vi.resetAllMocks();
  mocks.queryAsync.mockImplementation(async (sql: string) => {
    if (sql.includes('FROM turmas')) return [{ id: 4, nome: '2º Curso', periodo_letivo_id: 1 }];
    if (sql.includes('FROM matriculas m')) {
      return [
        { turma_id: 4, usuario_id: 10, nome: 'Ana Souza', grupo_id: 7, grupo_nome: 'Grupo Um' },
        { turma_id: 4, usuario_id: 12, nome: 'fulano@exemplo.com', grupo_id: 7, grupo_nome: 'Grupo Um' }
      ];
    }
    return [];
  });
  mocks.getAsync.mockResolvedValue({ gravadas: 2, removidas: 0 });
});

describe('rota de importação das notas oficiais', () => {
  it('pede a planilha', async () => {
    const res = resposta();
    await importarNotasOficiaisPbl(req(undefined), res);
    expect(res.statusCode).toBe(400);
  });

  it('simula sem gravar, conta as situações e não devolve as observações', async () => {
    const res = resposta();
    await importarNotasOficiaisPbl(req({ originalname: 'notas.xlsx', buffer: await planilha() }), res);

    expect(res.statusCode).toBe(200);
    expect(res.corpo).toMatchObject({ aplicado: false, resumo: null, contagem: { CASADA: 1, SEM_ALUNO: 1 } });
    expect(res.corpo.itens[1]).toMatchObject({ aluno: 'Fulano de Tal', situacao: 'SEM_ALUNO', candidatos: [{ usuario_id: 12 }] });
    expect(JSON.stringify(res.corpo)).not.toContain('família');
    expect(mocks.getAsync).not.toHaveBeenCalled();
  });

  it('com aplicar=1 e o vínculo indicado grava as linhas num só comando e registra a auditoria', async () => {
    const res = resposta();
    const vinculos = JSON.stringify([{ aba: 'Curso', linha: 3, usuario_id: 12 }]);
    await importarNotasOficiaisPbl(req({ originalname: 'notas.xlsx', buffer: await planilha() }, { vinculos }, { aplicar: '1' }), res);

    expect(res.statusCode).toBe(200);
    expect(res.corpo).toMatchObject({ aplicado: true, resumo: { gravadas: 2, removidas: 0, turmas: 1 }, contagem: { CASADA: 2 } });
    const [sql, params] = mocks.getAsync.mock.calls[0];
    expect(sql).toContain('INSERT INTO notas_pbl_oficiais');
    expect(sql).toContain('DELETE FROM notas_pbl_oficiais');
    expect(JSON.parse(params[0]).map((d: any) => d.usuario_id)).toEqual([10, 12]);
    expect(params.slice(1)).toEqual([[4], 'notas.xlsx', 9]);
    expect(JSON.parse(params[0])[0]).toMatchObject({ ausente_banca: false });
    expect(mocks.logAudit).toHaveBeenCalledWith(9, 'IMPORTAR_NOTAS_OFICIAIS_PBL', 'notas_pbl_oficiais', 'notas.xlsx', expect.anything());
  });

  it('com linha pendente na turma, grava as prontas sem tirar ninguém da turma', async () => {
    // A linha sem par pode ser de um aluno com nota já gravada: ela não pode sumir.
    const res = resposta();
    await importarNotasOficiaisPbl(req({ originalname: 'notas.xlsx', buffer: await planilha() }, {}, { aplicar: '1' }), res);

    expect(res.statusCode).toBe(200);
    const [, params] = mocks.getAsync.mock.calls[0];
    expect(JSON.parse(params[0]).map((d: any) => d.usuario_id)).toEqual([10]);
    expect(params[1]).toEqual([]);
  });

  it('recusa vínculos que não são uma lista de linha e aluno', async () => {
    const res = resposta();
    await importarNotasOficiaisPbl(req({ originalname: 'notas.xlsx', buffer: await planilha() }, { vinculos: '[{"linha":"x"}]' }), res);
    expect(res.statusCode).toBe(400);
  });

  it('não grava quando nenhuma linha casou', async () => {
    mocks.queryAsync.mockResolvedValue([]);
    const res = resposta();
    await importarNotasOficiaisPbl(req({ originalname: 'notas.xlsx', buffer: await planilha() }, {}, { aplicar: '1' }), res);
    expect(res.statusCode).toBe(400);
    expect(mocks.getAsync).not.toHaveBeenCalled();
  });

  it('responde 400 para arquivo que não é planilha', async () => {
    const res = resposta();
    await importarNotasOficiaisPbl(req({ originalname: 'notas.xlsx', buffer: Buffer.from('não é xlsx') }), res);
    expect(res.statusCode).toBe(400);
  });
});
