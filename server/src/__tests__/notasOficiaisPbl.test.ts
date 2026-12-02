import ExcelJS from 'exceljs';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../config/db', () => ({ getAsync: vi.fn(), queryAsync: vi.fn(), runAsync: vi.fn() }));
vi.mock('../services/audit', () => ({ logAudit: vi.fn() }));

import {
  casarLinhas,
  indicaAusencia,
  lerPlanilhaNotasOficiais,
  type CadastroParaCasar,
  type LinhaPlanilhaOficial
} from '../services/notasOficiaisPbl';

const CABECALHO = [
  'Turma',
  'Grupo',
  'Aluno',
  'PBL escrito (0–1,0)',
  'Banca – média (0–1,3)',
  'Expo UNIVC (presente = 0,2)',
  'Total (D + E + F, 0–2,5)',
  'Ausência na banca',
  'Observações'
];

async function planilha(abas: Record<string, unknown[][]>): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  for (const [nome, linhas] of Object.entries(abas)) {
    const ws = wb.addWorksheet(nome);
    for (const linha of linhas) ws.addRow(linha);
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

describe('leitura da planilha oficial de notas', () => {
  it('lê as abas pelo cabeçalho, com o total calculado da fórmula e notas arredondadas', async () => {
    const buffer = await planilha({
      Curso: [
        CABECALHO,
        ['2º Curso', 'Grupo Um', 'Ana Souza', 0.4, 1.27, 0.2, { formula: 'SUM(D2:F2)', result: 1.8699999999999999 }, null, 'nota interna'],
        ['2º Curso', 'Grupo Um', 'Bruno Lima', '0,4', 0, 0, { formula: 'SUM(D3:F3)', result: 0.4 }, 'Faltou à banca', null],
        [null, null, null, null, null, null, null, null, null]
      ]
    });

    const { linhas, erros } = await lerPlanilhaNotasOficiais(buffer);

    expect(erros).toEqual([]);
    expect(linhas).toEqual([
      {
        aba: 'Curso', linha: 2, turma: '2º Curso', grupo: 'Grupo Um', aluno: 'Ana Souza',
        escrita: 0.4, banca: 1.27, expo: 0.2, total: 1.87, ausencia: null, observacao: 'nota interna', erros: []
      },
      {
        aba: 'Curso', linha: 3, turma: '2º Curso', grupo: 'Grupo Um', aluno: 'Bruno Lima',
        escrita: 0.4, banca: 0, expo: 0, total: 0.4, ausencia: 'Faltou à banca', observacao: null, erros: []
      }
    ]);
  });

  it('guarda vazio como sem nota e marca o texto que não é número', async () => {
    const buffer = await planilha({
      Curso: [CABECALHO, ['2º Curso', 'Grupo Um', 'Ana Souza', null, 'falta', 0, null, null, null]]
    });

    const { linhas } = await lerPlanilhaNotasOficiais(buffer);

    expect(linhas[0]).toMatchObject({ escrita: null, banca: null, total: null });
    expect(linhas[0].erros).toEqual(['Banca: "falta" não é uma nota.']);
  });

  it('avisa da aba sem as colunas de notas e não a lê', async () => {
    const buffer = await planilha({ Resumo: [['Curso', 'Média'], ['Curso', 1.5]] });

    const { linhas, erros } = await lerPlanilhaNotasOficiais(buffer);

    expect(linhas).toEqual([]);
    expect(erros).toEqual(['A aba "Resumo" não tem as colunas Turma, Grupo, Aluno, PBL escrito, Banca, Expo e Total.']);
  });
});

const linha = (aluno: string, extra: Partial<LinhaPlanilhaOficial> = {}): LinhaPlanilhaOficial => ({
  aba: 'Curso', linha: 2, turma: '2º Curso', grupo: 'Grupo Um', aluno,
  escrita: 0.8, banca: 1.2, expo: 0.2, total: 2.2, ausencia: null, observacao: null, erros: [], ...extra
});

const cadastro = (extra: Partial<CadastroParaCasar> = {}): CadastroParaCasar => ({
  turmas: [{ id: 4, nome: '2º Curso', periodo_letivo_id: 1 }],
  matriculas: [
    { turma_id: 4, usuario_id: 10, nome: 'Ána  SOUZA ', grupo_id: 7, grupo_nome: 'Grupo Um' },
    { turma_id: 4, usuario_id: 11, nome: 'Bruno Lima', grupo_id: 7, grupo_nome: 'Grupo Um' },
    { turma_id: 4, usuario_id: 12, nome: 'fulano@exemplo.com', grupo_id: 7, grupo_nome: 'Grupo Um' },
    { turma_id: 4, usuario_id: 13, nome: 'Carla Dias', grupo_id: 8, grupo_nome: 'Grupo Dois' }
  ],
  anteriores: [],
  ...extra
});

describe('casamento das linhas da planilha com os alunos', () => {
  it('casa pelo nome dentro da turma, sem diferença de acento, caixa ou espaço', () => {
    const [item] = casarLinhas([linha('Ana Souza')], cadastro());

    expect(item).toMatchObject({
      situacao: 'CASADA', como: 'NOME', turma_id: 4, periodo_letivo_id: 1, usuario_id: 10, grupo_id: 7
    });
  });

  it('com duas contas de mesmo nome, fica com a que está no grupo da planilha', () => {
    const cad = cadastro();
    cad.matriculas.push({ turma_id: 4, usuario_id: 20, nome: 'Ana Souza', grupo_id: null, grupo_nome: null });

    const [item] = casarLinhas([linha('Ana Souza')], cad);

    expect(item).toMatchObject({ situacao: 'CASADA', como: 'NOME_E_GRUPO', usuario_id: 10 });
  });

  it('não escolhe entre duas contas de mesmo nome quando o grupo não decide', () => {
    const cad = cadastro();
    cad.matriculas.push({ turma_id: 4, usuario_id: 20, nome: 'Ana Souza', grupo_id: 7, grupo_nome: 'Grupo Um' });

    const [item] = casarLinhas([linha('Ana Souza')], cad);

    expect(item.situacao).toBe('AMBIGUA');
    expect(item.candidatos!.map((c) => c.usuario_id)).toEqual([10, 20]);
  });

  it('sem nome igual, lista como candidatos os alunos da turma que sobraram, os do grupo primeiro', () => {
    const [ana, sem] = casarLinhas([linha('Ana Souza'), linha('Fulano de Tal', { linha: 3 })], cadastro());

    expect(ana.situacao).toBe('CASADA');
    expect(sem.situacao).toBe('SEM_ALUNO');
    expect(sem.candidatos!.map((c) => c.usuario_id)).toEqual([11, 12, 13]);
  });

  it('aceita o vínculo indicado pela coordenação e o reaproveita na próxima importação', () => {
    const manual = casarLinhas([linha('Fulano de Tal', { linha: 3 })], cadastro(), [{ aba: 'Curso', linha: 3, usuario_id: 12 }]);
    expect(manual[0]).toMatchObject({ situacao: 'CASADA', como: 'VINCULO_MANUAL', usuario_id: 12 });

    const depois = casarLinhas(
      [linha('Fulano  de tal', { linha: 9 })],
      cadastro({ anteriores: [{ turma_id: 4, aluno_nome: 'Fulano de Tal', usuario_id: 12 }] })
    );
    expect(depois[0]).toMatchObject({ situacao: 'CASADA', como: 'VINCULO_ANTERIOR', usuario_id: 12 });
  });

  it('recusa vínculo manual com aluno que não é da turma', () => {
    const [item] = casarLinhas([linha('Fulano de Tal')], cadastro(), [{ aba: 'Curso', linha: 2, usuario_id: 99 }]);

    expect(item.situacao).toBe('SEM_ALUNO');
    expect(item.erros).toContain('O aluno indicado (id 99) não está matriculado em 2º Curso.');
  });

  it('não grava duas linhas para o mesmo aluno', () => {
    const itens = casarLinhas([linha('Ana Souza'), linha('ana souza', { linha: 3 })], cadastro());

    expect(itens.map((i) => i.situacao)).toEqual(['REPETIDA', 'REPETIDA']);
  });

  it('aponta a turma que não existe', () => {
    const [item] = casarLinhas([linha('Ana Souza', { turma: '9º Curso' })], cadastro());

    expect(item.situacao).toBe('TURMA_NAO_ENCONTRADA');
  });

  it('recusa nota fora da faixa e avisa quando o total não é a soma', () => {
    const [fora, soma] = casarLinhas(
      [linha('Ana Souza', { banca: 1.5, total: 2.5 }), linha('Bruno Lima', { linha: 3, total: 2.0 })],
      cadastro()
    );

    expect(fora.situacao).toBe('INVALIDA');
    expect(fora.erros).toContain('Banca 1,5 fora da faixa de 0 a 1,3.');
    expect(soma.situacao).toBe('CASADA');
    expect(soma.avisos).toEqual(['O total 2 não é a soma das notas (2,2).']);
  });

  it('liga a linha ao grupo em que o aluno está matriculado, não ao nome escrito na planilha', () => {
    const cad = cadastro();
    cad.matriculas.push({ turma_id: 4, usuario_id: 30, nome: 'Davi Reis', grupo_id: null, grupo_nome: null });

    const [carla, davi] = casarLinhas([linha('Carla Dias'), linha('Davi Reis', { linha: 3 })], cad);

    // A devolutiva vem desse grupo: a do grupo escrito na planilha seria de outros alunos.
    expect(carla).toMatchObject({ situacao: 'CASADA', usuario_id: 13, grupo_id: 8 });
    expect(davi).toMatchObject({ situacao: 'CASADA', usuario_id: 30, grupo_id: null });
  });
});

describe('ausência na banca', () => {
  it('só conta como ausência o texto que registra uma falta', () => {
    expect(indicaAusencia('Faltou à banca — banca zerada (ausência sem justificativa)')).toBe(true);
    expect(indicaAusencia('Não participou da banca')).toBe(true);
    expect(indicaAusencia('Ausente na banca (atestado)')).toBe(true);
    for (const t of [null, '', 'Não', 'nao', 'N/A', '-', 'Presente', 'Compareceu']) expect(indicaAusencia(t)).toBe(false);
  });
});
