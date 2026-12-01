import { PassThrough, Readable } from 'stream';
import { beforeEach, describe, expect, it, vi } from 'vitest';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'segredo-de-teste';

const mocks = vi.hoisted(() => ({
  queryAsync: vi.fn(),
  logAudit: vi.fn(),
  downloadFromDrive: vi.fn()
}));

vi.mock('../config/db', () => ({
  getAsync: vi.fn(),
  runAsync: vi.fn(),
  queryAsync: mocks.queryAsync,
  execAsync: vi.fn(async () => undefined),
  pool: {}
}));
vi.mock('../services/audit', () => ({ logAudit: mocks.logAudit }));
vi.mock('../services/googleDrive', () => ({ downloadFromDrive: mocks.downloadFromDrive }));

import { downloadSubmissionsZip } from '../controllers/submissionController';

/** Resposta Express mínima que acumula os bytes enviados. */
function resposta() {
  const stream: any = new PassThrough();
  const partes: Buffer[] = [];
  stream.on('data', (c: Buffer) => partes.push(c));
  stream.statusCode = 200;
  stream.headers = {} as Record<string, string>;
  stream.setHeader = (k: string, v: string) => { stream.headers[k.toLowerCase()] = v; };
  stream.status = (code: number) => { stream.statusCode = code; return stream; };
  stream.json = (corpo: any) => { stream.corpo = corpo; return stream; };
  stream.bytes = () => Buffer.concat(partes);
  return stream;
}

const admin = { id: 1, perfilNome: 'ADMIN' };
const linha = (extra: Partial<Record<string, any>>) => ({
  entrega_id: 10, arquivo_id: 100, nome_original: 'relatorio.pdf', caminho_armazenado: 'drive-1',
  turma_nome: '2º Agronomia', grupo_nome: 'SAROBA', aluno_nome: 'Vinicius', codigo_unico: 'PBL-MAT-1', ...extra
});

describe('downloadSubmissionsZip', () => {
  beforeEach(() => vi.clearAllMocks());

  it('recusa pedido sem entregas', async () => {
    const res = resposta();
    await downloadSubmissionsZip({ user: admin, body: { entregaIds: [] } } as any, res);
    expect(res.statusCode).toBe(400);
    expect(mocks.queryAsync).not.toHaveBeenCalled();
  });

  it('organiza os arquivos por turma e grupo, sem repetir nomes, e lista as falhas do Drive', async () => {
    mocks.queryAsync.mockResolvedValue([
      linha({}),
      linha({ arquivo_id: 101, caminho_armazenado: 'drive-2' }),
      linha({ entrega_id: 11, arquivo_id: 102, nome_original: 'slides/final.pptx', caminho_armazenado: 'drive-falha',
        grupo_nome: null, aluno_nome: 'Ana', turma_nome: null })
    ]);
    mocks.downloadFromDrive.mockImplementation(async (id: string) => {
      if (id === 'drive-falha') throw new Error('não encontrado');
      return Readable.from([Buffer.from(`conteudo ${id}`)]);
    });

    const res = resposta();
    await downloadSubmissionsZip({ user: admin, body: { entregaIds: [10, 11, 10, 'x'] } } as any, res);
    const zip = res.bytes().toString('latin1');

    expect(res.headers['content-type']).toBe('application/zip');
    expect(mocks.queryAsync.mock.calls[0][1]).toEqual([[10, 11]]);
    expect(zip.startsWith('PK')).toBe(true);
    expect(zip).toContain(Buffer.from('2º Agronomia/SAROBA — PBL-MAT-1/relatorio.pdf').toString('latin1'));
    expect(zip).toContain(Buffer.from('2º Agronomia/SAROBA — PBL-MAT-1/relatorio (2).pdf').toString('latin1'));
    expect(zip).toContain('ARQUIVOS_COM_ERRO.txt');
    expect(mocks.logAudit).toHaveBeenCalledWith(1, 'DOWNLOAD_ZIP_ENTREGAS', 'entregas', '10,11', { entregas: 2, arquivos: 3 });
  });
});
