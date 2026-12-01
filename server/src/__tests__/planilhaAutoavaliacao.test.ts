import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { consolidarAutoavaliacoes, gerarPlanilhaAutoavaliacao, indicioDaRodada } from '../services/planilhaAutoavaliacao';

const janelas = [{ id: 1, rodada: 1, titulo: '1ª' }, { id: 2, rodada: 2, titulo: '2ª' }];
const membro = (id: number, nome: string, grupo_id: number, grupo_nome: string) => ({
  aluno_id: id, aluno_nome: nome, aluno_email: `${nome.toLowerCase()}@x`, curso_nome: 'Agronomia', turma_nome: '2º Agronomia', grupo_id, grupo_nome
});
// SAROBA: Ana, Bia, Caio. The box: Davi, Eva. Solo: Fábio.
const membros = [membro(1, 'Ana', 10, 'SAROBA'), membro(2, 'Bia', 10, 'SAROBA'), membro(3, 'Caio', 10, 'SAROBA'),
  membro(4, 'Davi', 20, 'The box'), membro(5, 'Eva', 20, 'The box'), membro(6, 'Fábio', 30, 'Solo')];
const n = (janela_id: number, avaliador_id: number, avaliado_id: number, nota: number) => ({ janela_id, avaliador_id, avaliado_id, nota });
const notas = [
  // 1ª rodada: SAROBA completa, Caio recebe só 1 estrela.
  n(1, 1, 2, 5), n(1, 1, 3, 1), n(1, 2, 1, 5), n(1, 2, 3, 1), n(1, 3, 1, 4), n(1, 3, 2, 4),
  // 2ª rodada: só Ana responde; Bia recebe um 2.
  n(2, 1, 2, 2), n(2, 1, 3, 3),
  // The box: Davi avalia Eva na 1ª rodada; nota de ex-colega (id 9) é ignorada.
  n(1, 4, 5, 4), n(1, 9, 5, 1)
];

describe('autoavaliação: consolidação', () => {
  const { alunos, grupos } = consolidarAutoavaliacoes(janelas, membros, notas, new Map([[10, 'Caio']]));
  const aluno = (nome: string) => alunos.find((a) => a.aluno_nome === nome)!;
  const grupo = (nome: string) => grupos.find((g) => g.grupo_nome === nome)!;

  it('marca a situação de cada grupo por rodada', () => {
    expect(grupo('SAROBA').rodadas.map((r) => r.situacao)).toEqual(['COMPLETA', 'PARCIAL']);
    expect(grupo('SAROBA').rodadas[1].pendentes).toEqual(['Bia', 'Caio']);
    expect(grupo('The box').rodadas.map((r) => r.situacao)).toEqual(['PARCIAL', 'NAO_FEZ']);
    expect(grupo('Solo').rodadas[0].situacao).toBe('NAO_SE_APLICA');
  });

  it('destaca quem tem indício de não contribuição, pela pior rodada', () => {
    expect(aluno('Caio').indicio).toBe('FORTE');
    expect(aluno('Caio').motivo).toContain('1ª rodada: média 1; 2 de 2 colega(s) deram 1 estrela');
    expect(aluno('Bia').indicio).toBe('ATENCAO');
    expect(aluno('Ana').indicio).toBe('SEM_INDICIO');
    expect(aluno('Davi').indicio).toBe('SEM_DADOS');
    expect(aluno('Eva').rodadas[0]).toMatchObject({ recebidas: 1, media: 4, notasUm: 0 });
    expect(grupo('SAROBA')).toMatchObject({ indicioForte: ['Caio'], atencao: ['Bia'], naoContribuiramBanca: 'Caio' });
  });

  it('aplica os limites da regra', () => {
    const r = (media: number, recebidas: number, notasUm: number) =>
      indicioDaRodada({ avaliou: 0, colegas: 3, respondeu: false, recebidas, media, notasUm, menor: null }).indicio;
    expect(r(1.5, 2, 1)).toBe('FORTE');
    expect(r(3, 3, 2)).toBe('FORTE');
    expect(r(2.4, 2, 0)).toBe('ATENCAO');
    expect(r(4, 4, 1)).toBe('ATENCAO');
    expect(r(2.5, 2, 0)).toBe('SEM_INDICIO');
  });

  it('gera a planilha com as abas, sem identificar quem deu cada nota', async () => {
    const buffer = await gerarPlanilhaAutoavaliacao({ janelas, alunos, grupos });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as any);
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Por grupo', 'Por aluno', 'Como ler']);
    const porGrupo = wb.getWorksheet('Por grupo')!;
    const saroba = porGrupo.getRows(2, porGrupo.rowCount - 1)!.find((r) => r.getCell(3).value === 'SAROBA')!;
    expect(saroba.getCell(5).value).toBe('Completa');
    expect((saroba.getCell(5).fill as any).fgColor.argb).toBe('FFD1FAE5');
    expect(saroba.getCell(8).value).toBe('Parcial');
    const porAluno = wb.getWorksheet('Por aluno')!;
    const textos = porAluno.getSheetValues().flat().map(String).join(' ');
    expect(textos).toContain('Forte indício de não contribuição');
  });
});
