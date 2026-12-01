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

import { downloadSubmissionsZip, planilhaEntregasCsv } from '../controllers/submissionController';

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

  it('organiza os arquivos por turma e grupo, inclui a planilha com os comentários e lista as falhas do Drive', async () => {
    mocks.queryAsync
      .mockResolvedValueOnce([
        { id: 11, turma_nome: null, grupo_nome: null, aluno_nome: 'Ana', atividade_titulo: 'Slides', codigo_unico: 'PBL-SLIDES',
          status: 'ENVIADO', data_envio: '2026-11-19T22:12:54Z', nota_escrita: null, nota_escrita_original: null,
          nota_oral: null, nota_total: null, observacoes: null, avaliador_nome: null, liberado_aluno: null },
        { id: 10, turma_nome: '2º Agronomia', grupo_nome: 'SAROBA', aluno_nome: 'Vinicius', atividade_titulo: 'PBL 1: SAROBA',
          codigo_unico: 'PBL-MAT-1', status: 'ATRASADO', data_envio: '2026-11-15T21:27:28Z', nota_escrita: 0.64,
          nota_escrita_original: 0.8, nota_oral: null, nota_total: 0.64,
          observacoes: 'Faltou "conclusão"; rever ABNT', avaliador_nome: 'Felipe', liberado_aluno: 1 },
        { id: 12, turma_nome: '2º ADS', grupo_nome: 'The box', aluno_nome: 'Bia', atividade_titulo: 'PBL 1: The box',
          codigo_unico: 'PBL-MAT-2', status: 'ENVIADO', data_envio: null, nota_escrita: null, nota_escrita_original: null,
          nota_oral: null, nota_total: null, observacoes: null, avaliador_nome: null, liberado_aluno: null }
      ])
      .mockResolvedValueOnce([
        { entrega_id: 10, arquivo_id: 100, nome_original: 'relatorio.pdf', caminho_armazenado: 'drive-1' },
        { entrega_id: 10, arquivo_id: 101, nome_original: 'relatorio.pdf', caminho_armazenado: 'drive-2' },
        { entrega_id: 11, arquivo_id: 102, nome_original: 'slides/final.pptx', caminho_armazenado: 'drive-falha' }
      ]);
    mocks.downloadFromDrive.mockImplementation(async (id: string) => {
      if (id === 'drive-falha') throw new Error('não encontrado');
      return Readable.from([Buffer.from(`conteudo ${id}`)]);
    });

    const res = resposta();
    await downloadSubmissionsZip({ user: admin, body: { entregaIds: [10, 11, 12, 10, 'x'] } } as any, res);
    const zip = res.bytes().toString('latin1');
    const utf8 = (texto: string) => Buffer.from(texto).toString('latin1');

    expect(res.headers['content-type']).toBe('application/zip');
    expect(mocks.queryAsync.mock.calls[0][1]).toEqual([[10, 11, 12]]);
    expect(zip.startsWith('PK')).toBe(true);
    expect(zip).toContain(utf8('2º Agronomia/SAROBA — PBL-MAT-1/relatorio.pdf'));
    expect(zip).toContain(utf8('2º Agronomia/SAROBA — PBL-MAT-1/relatorio (2).pdf'));
    expect(zip).toContain('ENTREGAS.csv');
    expect(zip).toContain('ARQUIVOS_COM_ERRO.txt');
    expect(mocks.logAudit).toHaveBeenCalledWith(1, 'DOWNLOAD_ZIP_ENTREGAS', 'entregas', '10,11,12', { entregas: 3, arquivos: 3 });
  });

  it('monta a planilha ENTREGAS.csv para o Excel, com o comentário de revisão', () => {
    const csv = planilhaEntregasCsv(
      [{ id: 10, turma_nome: '2º Agronomia', grupo_nome: 'SAROBA', aluno_nome: 'Vinicius', atividade_titulo: 'PBL 1',
        codigo_unico: 'PBL-MAT-1', status: 'ATRASADO', data_envio: '2026-11-15T21:27:28Z', nota_escrita: 0.64,
        nota_escrita_original: 0.8, nota_oral: null, nota_total: 0.64, observacoes: 'Faltou "conclusão";\nrever ABNT',
        avaliador_nome: 'Felipe', liberado_aluno: 1 },
       { id: 12, turma_nome: '2º ADS', grupo_nome: 'The box', aluno_nome: 'Bia', atividade_titulo: 'PBL 1',
        codigo_unico: 'PBL-MAT-2', status: 'ENVIADO', data_envio: null, nota_escrita: null, nota_escrita_original: null,
        nota_oral: null, nota_total: null, observacoes: null, avaliador_nome: null, liberado_aluno: null }],
      new Map([[10, '2º Agronomia/SAROBA — PBL-MAT-1'], [12, '2º ADS/The box — PBL-MAT-2']]),
      [{ entrega_id: 10, nome_original: 'a.pdf' }, { entrega_id: 10, nome_original: 'b.pdf' }]
    );
    const linhas = csv.split('\r\n');

    expect(csv.startsWith('\ufeffTurma;Grupo;')).toBe(true);
    expect(linhas[0]).toContain('Comentário de revisão do professor');
    expect(linhas[1]).toContain('0,64;0,8;;0,64;"Faltou ""conclusão"";\nrever ABNT";Felipe;Sim;2º Agronomia/SAROBA — PBL-MAT-1;a.pdf | b.pdf');
    expect(linhas[1]).toContain('15/11/2026, 18:27:28');
    expect(linhas[2]).toContain(';;;;;;;;2º ADS/The box — PBL-MAT-2;Nenhum arquivo');
  });
});
