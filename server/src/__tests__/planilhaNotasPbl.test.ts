import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { gerarPlanilhaNotasPbl, AVISO_EXPO } from '../services/planilhaNotasPbl';
import type { LinhaGrupoPbl, NotasPbl } from '../services/notasPbl';

const grupo: LinhaGrupoPbl = {
  grupo_id: 1,
  grupo_nome: 'Grupo 1',
  turma_id: 10,
  turma_nome: 'Direito 1A',
  curso_id: 1,
  curso_nome: 'Direito',
  periodo_nome: '2026/2',
  alunos: 1,
  nota_escrita: 0.8,
  status_escrita: 'LANCADA',
  nota_banca: null,
  avaliacoes_banca: 0,
  nota_total: 0.8,
  nota_devolutiva: null,
  nao_contribuiram: '',
  pendencias: ['Sem banca']
};
const { alunos: _n, ...semAlunos } = grupo;
const dados: NotasPbl = {
  grupos: [grupo],
  alunos: [{ ...semAlunos, pendencias: ['Sem banca'], aluno_id: 7, aluno_nome: 'João Ação', aluno_email: 'joao@aluno.br' }],
  avaliacoes: [
    {
      id: 1,
      grupo_id: 1,
      avaliador_nome: 'Profª Lúcia',
      avaliador_email: 'lucia@ivc.br',
      dia: '2026-11-23',
      sala: 'Sala 3',
      nota: 1.15,
      status: 'approved',
      nao_contribuiram: null,
      grupo_nome: 'Grupo 1',
      turma_nome: 'Direito 1A',
      curso_nome: 'Direito'
    }
  ]
};

describe('planilha das notas do PBL', async () => {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load((await gerarPlanilhaNotasPbl(dados)) as unknown as ExcelJS.Buffer);
  const porAluno = wb.getWorksheet('Por aluno')!;

  it('tem as três abas', () => {
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Por aluno', 'Por grupo', 'Banca – avaliações']);
  });

  it('aba por aluno traz o cabeçalho combinado', () => {
    expect((porAluno.getRow(1).values as unknown[]).slice(1)).toEqual([
      'Período',
      'Curso',
      'Turma',
      'Grupo',
      'Aluno',
      'E-mail',
      'Escrita (0–1,0)',
      'Status escrita',
      'Banca – média (0–1,3)',
      'Nº avaliações banca',
      'Total (escrita + banca)',
      'Pendências',
      'Não contribuíram (banca)'
    ]);
  });

  it('grava notas como número com duas casas e mantém acentos', () => {
    const linha = porAluno.getRow(2);
    expect(linha.getCell(5).value).toBe('João Ação');
    expect(linha.getCell(7).value).toBe(0.8);
    expect(linha.getCell(7).numFmt).toBe('0.00');
    expect(linha.getCell(8).value).toBe('Lançada');
  });

  it('deixa vazia a nota que não existe, em vez de zero', () => {
    expect(porAluno.getRow(2).getCell(9).value).toBeNull();
  });

  it('avisa que a Expo não está incluída, depois dos dados', () => {
    expect(porAluno.getRow(4).getCell(1).value).toBe(AVISO_EXPO);
  });

  it('aba da banca lista cada avaliação', () => {
    const banca = wb.getWorksheet('Banca – avaliações')!;
    expect(banca.getRow(2).getCell(4).value).toBe('Profª Lúcia');
    expect(banca.getRow(2).getCell(8).value).toBe(1.15);
  });
});
