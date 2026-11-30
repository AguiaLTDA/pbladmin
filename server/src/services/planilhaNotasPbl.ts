import ExcelJS from 'exceljs';
import type { NotasPbl, StatusEscrita } from './notasPbl';

export const AVISO_EXPO =
  'A presença na Expo UNIVC (0,2 do PBL oral) não é registrada no sistema e não está incluída. ' +
  'Banca = média das avaliações (nota final do avaliador ou, sem ela, a calculada pelos critérios do manual).';

const STATUS_ESCRITA: Record<StatusEscrita, string> = {
  LANCADA: 'Lançada',
  NAO_AVALIADA: 'Não avaliada',
  SEM_ENTREGA: 'Sem entrega'
};

const STATUS_BANCA: Record<string, string> = {
  approved: 'Aprovado',
  approved_with_notes: 'Aprovado com ressalvas',
  rejected: 'Não aprovado — necessita revisão'
};

interface Coluna {
  header: string;
  width: number;
  nota?: boolean;
}

function adicionarAba(wb: ExcelJS.Workbook, nome: string, colunas: Coluna[], linhas: unknown[][], aviso?: string) {
  const ws = wb.addWorksheet(nome, { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = colunas.map((c) => ({ header: c.header, width: c.width }));
  ws.getRow(1).font = { bold: true };
  ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE8EEF7' } };
  linhas.forEach((valores) => {
    const linha = ws.addRow(valores.map((v) => (v === undefined || v === '' ? null : v)));
    colunas.forEach((c, i) => {
      if (c.nota) linha.getCell(i + 1).numFmt = '0.00';
    });
  });
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: Math.max(1, linhas.length + 1), column: colunas.length } };
  if (aviso) {
    const linhaAviso = ws.getRow(linhas.length + 3);
    linhaAviso.getCell(1).value = aviso;
    linhaAviso.getCell(1).font = { italic: true };
  }
}

export async function gerarPlanilhaNotasPbl(dados: NotasPbl): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'PBL Admin';
  wb.created = new Date();

  const notas: Coluna[] = [
    { header: 'Escrita (0–1,0)', width: 14, nota: true },
    { header: 'Status escrita', width: 15 },
    { header: 'Banca – média (0–1,3)', width: 19, nota: true },
    { header: 'Nº avaliações banca', width: 18 },
    { header: 'Total (escrita + banca)', width: 21, nota: true },
    { header: 'Pendências', width: 34 },
    { header: 'Não contribuíram (banca)', width: 40 }
  ];
  const identificacao: Coluna[] = [
    { header: 'Período', width: 10 },
    { header: 'Curso', width: 26 },
    { header: 'Turma', width: 22 },
    { header: 'Grupo', width: 16 }
  ];
  const valoresNotas = (l: NotasPbl['grupos'][number] | NotasPbl['alunos'][number]) => [
    l.nota_escrita,
    STATUS_ESCRITA[l.status_escrita],
    l.nota_banca,
    l.avaliacoes_banca,
    l.nota_total,
    l.pendencias.join(', '),
    l.nao_contribuiram
  ];

  adicionarAba(
    wb,
    'Por aluno',
    [...identificacao, { header: 'Aluno', width: 34 }, { header: 'E-mail', width: 32 }, ...notas],
    dados.alunos.map((a) => [a.periodo_nome, a.curso_nome, a.turma_nome, a.grupo_nome, a.aluno_nome, a.aluno_email, ...valoresNotas(a)]),
    AVISO_EXPO
  );
  adicionarAba(
    wb,
    'Por grupo',
    [...identificacao, { header: 'Alunos', width: 8 }, ...notas],
    dados.grupos.map((g) => [g.periodo_nome, g.curso_nome, g.turma_nome, g.grupo_nome, g.alunos, ...valoresNotas(g)]),
    AVISO_EXPO
  );
  adicionarAba(
    wb,
    'Banca – avaliações',
    [
      { header: 'Curso', width: 26 },
      { header: 'Turma', width: 22 },
      { header: 'Grupo', width: 16 },
      { header: 'Avaliador', width: 30 },
      { header: 'E-mail', width: 30 },
      { header: 'Dia', width: 12 },
      { header: 'Sala', width: 14 },
      { header: 'Nota (0–1,3)', width: 12, nota: true },
      { header: 'Status', width: 22 },
      { header: 'Não contribuíram', width: 40 }
    ],
    dados.avaliacoes.map((a) => [
      a.curso_nome,
      a.turma_nome,
      a.grupo_nome,
      a.avaliador_nome,
      a.avaliador_email,
      a.dia ? a.dia.split('-').reverse().join('/') : null,
      a.sala,
      a.nota,
      STATUS_BANCA[a.status] ?? a.status,
      a.nao_contribuiram
    ])
  );

  return Buffer.from(await wb.xlsx.writeBuffer());
}
