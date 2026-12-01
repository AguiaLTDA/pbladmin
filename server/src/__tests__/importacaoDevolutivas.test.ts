import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../config/db', () => ({ getAsync: vi.fn(), queryAsync: vi.fn(), runAsync: vi.fn() }));
vi.mock('../services/audit', () => ({ logAudit: vi.fn() }));
vi.mock('../services/googleDrive', () => ({ uploadToDrive: vi.fn() }));

import { getAsync, runAsync } from '../config/db';
import type { Devolutiva } from '../services/devolutivaPbl';
import {
  aplicarImportacao,
  montarPlano,
  type EntregaPbl1DoGrupo,
  type ItemPlano
} from '../services/importacaoDevolutivas';

const devolutiva = (codigo: string, total: number, extra: Partial<Devolutiva> = {}): Devolutiva => ({
  turma: 'Turma A',
  grupo: `Grupo ${codigo}`,
  codigo,
  caso: 'Caso',
  arquivoAvaliado: 'relatorio.pdf',
  dataEnvio: '04/11/2026, 10:00:00 (no prazo)',
  criterios: [{ criterio: 'Fundamentação teórica', maximo: 0.4, nota: total }],
  desconto: 0,
  total,
  notaAntesDesconto: total,
  parecer: 'Parecer',
  justificativa: 'Justificativa',
  itens: [],
  pontosFortes: ['Forte'],
  pontosMelhorar: ['Melhorar'],
  ...extra
});

const entrega = (codigo: string, grupo_id: number, feedback: { id: number; nota: number | null } | null): EntregaPbl1DoGrupo => ({
  grupo_id,
  grupo_nome: `Grupo ${codigo}`,
  turma_nome: 'Turma A',
  atividade_id: grupo_id * 10,
  codigo_unico: codigo,
  entrega_id: grupo_id * 100,
  feedback_id: feedback?.id ?? null,
  nota_escrita: feedback?.nota ?? null
});

describe('plano de importação das devolutivas', () => {
  const lidas = [
    { arquivo: 'a.pdf', devolutiva: devolutiva('PBL-MAT-NOVA', 0.7) },
    { arquivo: 'b.pdf', devolutiva: devolutiva('PBL-MAT-COMENT', 0.5) },
    { arquivo: 'c.pdf', devolutiva: devolutiva('PBL-MAT-IGUAL', 0.8) },
    { arquivo: 'd.pdf', devolutiva: devolutiva('PBL-MAT-DIVERGE', 0.4) },
    { arquivo: 'e.pdf', devolutiva: devolutiva('PBL-MAT-RASCUNHO', 0.6) },
    { arquivo: 'f.pdf', devolutiva: devolutiva('PBL-MAT-INEXISTENTE', 0.6) }
  ];
  const entregas = [
    entrega('PBL-MAT-NOVA', 1, null),
    entrega('PBL-MAT-COMENT', 2, { id: 20, nota: null }),
    entrega('PBL-MAT-IGUAL', 3, { id: 30, nota: 0.8 }),
    entrega('PBL-MAT-DIVERGE', 4, { id: 40, nota: 1 }),
    entrega('PBL-MAT-SEMDEVOLUTIVA', 5, { id: 50, nota: 0 }),
    entrega('PBL-MAT-JAIMPORTADA', 6, { id: 60, nota: 0.9 })
  ];
  const plano = montarPlano(lidas, entregas, new Set(['PBL-MAT-RASCUNHO']), new Set([6]));
  const porCodigo = (codigo: string) => plano.itens.find((i) => i.devolutiva.codigo === codigo)!;

  it('grava a nota da devolutiva quando a entrega não tem avaliação', () => {
    expect(porCodigo('PBL-MAT-NOVA')).toMatchObject({ situacao: 'PRONTA', nota: 'NOVA', alvo: { grupo_id: 1, entrega_id: 100 } });
  });

  it('preenche a nota quando o professor só deixou o comentário', () => {
    expect(porCodigo('PBL-MAT-COMENT')).toMatchObject({ situacao: 'PRONTA', nota: 'COMENTARIO_SEM_NOTA' });
  });

  it('não mexe na nota lançada, igual ou diferente da devolutiva', () => {
    expect(porCodigo('PBL-MAT-IGUAL')).toMatchObject({ situacao: 'PRONTA', nota: 'IGUAL' });
    expect(porCodigo('PBL-MAT-DIVERGE')).toMatchObject({ situacao: 'PRONTA', nota: 'DIVERGENTE' });
  });

  it('separa a atividade sem entrega final da que não existe no banco', () => {
    expect(porCodigo('PBL-MAT-RASCUNHO')).toMatchObject({ situacao: 'SEM_ENTREGA', alvo: null });
    expect(porCodigo('PBL-MAT-INEXISTENTE')).toMatchObject({ situacao: 'SEM_ATIVIDADE', alvo: null });
  });

  it('lista os grupos com entrega e sem devolutiva, ignorando os já importados', () => {
    expect(plano.gruposSemDevolutiva.map((g) => g.grupo_id)).toEqual([5]);
  });

  it('não escolhe grupo quando a atividade tem vários e nenhum nome bate', () => {
    const doisGrupos = [
      { ...entrega('PBL-MAT-DUPLA', 8, null), grupo_nome: 'Grupo Oito' },
      { ...entrega('PBL-MAT-DUPLA', 9, null), grupo_nome: 'Grupo Nove' }
    ];
    const r = montarPlano(
      [
        { arquivo: 'a.pdf', devolutiva: devolutiva('PBL-MAT-DUPLA', 0.7, { grupo: 'Grupo Dez' }) },
        { arquivo: 'b.pdf', devolutiva: devolutiva('PBL-MAT-DUPLA', 0.5, { grupo: 'grupo  nove' }) }
      ],
      doisGrupos,
      new Set(['PBL-MAT-DUPLA']),
      new Set()
    );
    expect(r.itens[0]).toMatchObject({ situacao: 'AMBIGUA', alvo: null, nota: null });
    expect(r.itens[1]).toMatchObject({ situacao: 'PRONTA', alvo: { grupo_id: 9 } });
  });

  it('avisa quando o nome do grupo no PDF difere do cadastro', () => {
    const outro = montarPlano(
      [{ arquivo: 'x.pdf', devolutiva: devolutiva('PBL-MAT-NOVA', 0.7, { grupo: 'Outro nome' }) }],
      entregas,
      new Set(),
      new Set()
    );
    expect(outro.itens[0].avisos).toEqual(['O PDF fala do grupo "Outro nome"; no sistema o grupo é "Grupo PBL-MAT-NOVA".']);
  });
});

describe('aplicação da importação', () => {
  const enviar = vi.fn();
  const pdf = Buffer.from('%PDF-1.4 conteúdo de teste');
  const item = (nota: ItemPlano['nota'], feedback: { id: number; nota: number | null } | null, extra: Partial<Devolutiva> = {}): ItemPlano => ({
    arquivo: 'a.pdf',
    devolutiva: devolutiva('PBL-MAT-X', 0.48, extra),
    situacao: 'PRONTA',
    alvo: entrega('PBL-MAT-X', 1, feedback),
    nota,
    avisos: []
  });

  beforeEach(() => {
    vi.mocked(getAsync).mockReset();
    vi.mocked(runAsync).mockReset().mockResolvedValue({ lastID: 77, changes: 1 });
    enviar.mockReset().mockResolvedValue('drive-id');
  });

  const sqlDe = (trecho: string) => vi.mocked(runAsync).mock.calls.filter(([sql]) => sql.includes(trecho));

  it('cria a avaliação com a nota da devolutiva e a nota antes do desconto', async () => {
    vi.mocked(getAsync).mockResolvedValue(undefined);
    const resumo = await aplicarImportacao([item('NOVA', null, { desconto: 0.12, notaAntesDesconto: 0.6 })], () => pdf, 9, enviar);

    const [, params] = sqlDe('INSERT INTO feedbacks')[0];
    expect(params).toEqual([100, 9, 0.48, 0.6, 0.48, 100]);
    expect(resumo).toMatchObject({ importadas: 1, notasGravadas: 1 });
  });

  it('preenche só a nota quando há comentário do professor', async () => {
    vi.mocked(getAsync).mockResolvedValue(undefined);
    await aplicarImportacao([item('COMENTARIO_SEM_NOTA', { id: 20, nota: null })], () => pdf, 9, enviar);

    expect(sqlDe('INSERT INTO feedbacks')).toHaveLength(0);
    const [sql, params] = sqlDe('UPDATE feedbacks')[0];
    expect(sql).toContain('nota_escrita IS NULL');
    expect(params).toEqual([0.48, null, 0.48, 20]);
  });

  it('guarda a devolutiva, mas não toca na nota divergente', async () => {
    vi.mocked(getAsync).mockResolvedValue(undefined);
    const resumo = await aplicarImportacao([item('DIVERGENTE', { id: 40, nota: 1 })], () => pdf, 9, enviar);

    expect(sqlDe('feedbacks')).toHaveLength(0);
    expect(sqlDe('INSERT INTO devolutivas_pbl')).toHaveLength(1);
    expect(resumo).toMatchObject({ importadas: 1, notasGravadas: 0 });
  });

  it('não envia de novo ao Drive o mesmo PDF já importado', async () => {
    const hash = (await import('crypto')).createHash('md5').update(pdf).digest('hex');
    vi.mocked(getAsync).mockResolvedValue({ id: 3, arquivo_id: 55, hash_md5: hash });
    await aplicarImportacao([item('IGUAL', { id: 30, nota: 0.48 })], () => pdf, 9, enviar);

    expect(enviar).not.toHaveBeenCalled();
    expect(sqlDe('INSERT INTO arquivos')).toHaveLength(0);
    const [, params] = sqlDe('INSERT INTO devolutivas_pbl')[0];
    expect(params).toContain(55);
  });

  it('ignora o que não tem grupo de destino', async () => {
    const semAlvo: ItemPlano = { ...item('NOVA', null), situacao: 'SEM_ATIVIDADE', alvo: null, nota: null };
    const resumo = await aplicarImportacao([semAlvo], () => pdf, 9, enviar);

    expect(runAsync).not.toHaveBeenCalled();
    expect(resumo).toMatchObject({ importadas: 0, ignoradas: 1 });
  });
});
