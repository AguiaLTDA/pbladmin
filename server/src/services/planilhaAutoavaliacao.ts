import ExcelJS from 'exceljs';
import { queryAsync } from '../config/db';

/**
 * Exportação da autoavaliação entre pares para a coordenação: mostra se cada
 * grupo fez a autoavaliação em cada rodada e quais membros têm indício de não
 * ter contribuído. Só sai agregado (médias e contagens por avaliado): quem deu
 * cada nota não aparece, para manter o anonimato prometido no manual.
 *
 * Escala do formulário: 1 estrela = "ausência de participação ou participação
 * irrelevante"; 5 estrelas = "total dedicação ao projeto".
 */

export interface JanelaAuto { id: number; rodada: number; titulo: string }
export interface MembroAuto {
  aluno_id: number; aluno_nome: string; aluno_email: string;
  curso_nome: string | null; turma_nome: string | null; grupo_id: number; grupo_nome: string;
}
export interface NotaAuto { janela_id: number; avaliador_id: number; avaliado_id: number; nota: number }

export type Indicio = 'FORTE' | 'ATENCAO' | 'SEM_INDICIO' | 'SEM_DADOS';
export type SituacaoGrupo = 'COMPLETA' | 'PARCIAL' | 'NAO_FEZ' | 'NAO_SE_APLICA';

export interface RodadaAluno {
  avaliou: number; colegas: number; respondeu: boolean;
  recebidas: number; media: number | null; notasUm: number; menor: number | null;
}
export interface LinhaAlunoAuto extends MembroAuto { rodadas: RodadaAluno[]; indicio: Indicio; motivo: string }
export interface LinhaGrupoAuto {
  grupo_id: number; grupo_nome: string; curso_nome: string | null; turma_nome: string | null; membros: number;
  rodadas: { situacao: SituacaoGrupo; responderam: number; pendentes: string[] }[];
  indicioForte: string[]; atencao: string[]; naoContribuiramBanca: string;
}

const arred = (n: number) => Math.round(n * 100) / 100;
const fmt = (n: number) => String(arred(n)).replace('.', ',');

/** Regra do destaque, por rodada: a pior rodada define o indício do aluno. */
export function indicioDaRodada(r: RodadaAluno): { indicio: Indicio; motivo: string } {
  if (r.recebidas === 0 || r.media === null) return { indicio: 'SEM_DADOS', motivo: '' };
  if (r.media <= 1.5 || (r.recebidas >= 2 && r.notasUm * 2 > r.recebidas)) {
    return { indicio: 'FORTE', motivo: `média ${fmt(r.media)}; ${r.notasUm} de ${r.recebidas} colega(s) deram 1 estrela` };
  }
  if (r.media < 2.5 || r.notasUm > 0) {
    return { indicio: 'ATENCAO', motivo: `média ${fmt(r.media)}; ${r.notasUm} de ${r.recebidas} colega(s) deram 1 estrela` };
  }
  return { indicio: 'SEM_INDICIO', motivo: '' };
}

const PESO: Record<Indicio, number> = { FORTE: 3, ATENCAO: 2, SEM_INDICIO: 1, SEM_DADOS: 0 };

export function consolidarAutoavaliacoes(
  janelas: JanelaAuto[], membros: MembroAuto[], notas: NotaAuto[], naoContribuiramBanca: Map<number, string>
): { alunos: LinhaAlunoAuto[]; grupos: LinhaGrupoAuto[] } {
  const porGrupo = new Map<number, MembroAuto[]>();
  for (const m of membros) porGrupo.set(m.grupo_id, [...(porGrupo.get(m.grupo_id) || []), m]);

  const alunos: LinhaAlunoAuto[] = membros.map((m) => {
    const colegas = (porGrupo.get(m.grupo_id) || []).filter((c) => c.aluno_id !== m.aluno_id).map((c) => c.aluno_id);
    const rodadas = janelas.map((j) => {
      const daRodada = notas.filter((n) => n.janela_id === j.id);
      const avaliou = colegas.filter((c) => daRodada.some((n) => n.avaliador_id === m.aluno_id && n.avaliado_id === c)).length;
      // Só contam notas de quem é colega hoje: evita misturar grupos de quem trocou.
      const recebidasNotas = daRodada.filter((n) => n.avaliado_id === m.aluno_id && colegas.includes(n.avaliador_id)).map((n) => n.nota);
      return {
        avaliou, colegas: colegas.length, respondeu: colegas.length > 0 && avaliou === colegas.length,
        recebidas: recebidasNotas.length,
        media: recebidasNotas.length ? arred(recebidasNotas.reduce((s, n) => s + n, 0) / recebidasNotas.length) : null,
        notasUm: recebidasNotas.filter((n) => n === 1).length,
        menor: recebidasNotas.length ? Math.min(...recebidasNotas) : null
      };
    });
    let pior: { indicio: Indicio; motivo: string } = { indicio: 'SEM_DADOS', motivo: '' };
    rodadas.forEach((r, i) => {
      const atual = indicioDaRodada(r);
      if (PESO[atual.indicio] > PESO[pior.indicio]) {
        pior = { indicio: atual.indicio, motivo: atual.motivo ? `${janelas[i].rodada}ª rodada: ${atual.motivo}` : '' };
      }
    });
    return { ...m, rodadas, ...pior };
  });

  const grupos: LinhaGrupoAuto[] = [...porGrupo.entries()].map(([grupoId, lista]) => {
    const linhas = alunos.filter((a) => a.grupo_id === grupoId);
    return {
      grupo_id: grupoId, grupo_nome: lista[0].grupo_nome, curso_nome: lista[0].curso_nome, turma_nome: lista[0].turma_nome,
      membros: lista.length,
      rodadas: janelas.map((_, i) => {
        const responderam = linhas.filter((a) => a.rodadas[i].respondeu).length;
        const situacao: SituacaoGrupo = lista.length < 2 ? 'NAO_SE_APLICA'
          : responderam === lista.length ? 'COMPLETA'
          : linhas.some((a) => a.rodadas[i].avaliou > 0) ? 'PARCIAL' : 'NAO_FEZ';
        return { situacao, responderam, pendentes: linhas.filter((a) => !a.rodadas[i].respondeu && lista.length > 1).map((a) => a.aluno_nome) };
      }),
      indicioForte: linhas.filter((a) => a.indicio === 'FORTE').map((a) => a.aluno_nome),
      atencao: linhas.filter((a) => a.indicio === 'ATENCAO').map((a) => a.aluno_nome),
      naoContribuiramBanca: naoContribuiramBanca.get(grupoId) || ''
    };
  });

  const ordem = (x: { curso_nome: string | null; turma_nome: string | null; grupo_nome: string }) => `${x.curso_nome}\u0000${x.turma_nome}\u0000${x.grupo_nome}`;
  grupos.sort((a, b) => ordem(a).localeCompare(ordem(b), 'pt-BR', { numeric: true }));
  alunos.sort((a, b) => (ordem(a) + a.aluno_nome).localeCompare(ordem(b) + b.aluno_nome, 'pt-BR', { numeric: true }));
  return { alunos, grupos };
}

export async function carregarAutoavaliacoes() {
  const janelas = await queryAsync<JanelaAuto>('SELECT id, rodada, titulo FROM autoavaliacao_janelas ORDER BY rodada');
  const membros = await queryAsync<MembroAuto>(
    `SELECT DISTINCT ON (u.id)
            u.id AS aluno_id, u.nome AS aluno_nome, u.email AS aluno_email,
            c.nome AS curso_nome, t.nome AS turma_nome, g.id AS grupo_id, g.nome AS grupo_nome
       FROM matriculas m
       JOIN usuarios u ON u.id = m.usuario_id AND u.deletado_em IS NULL
       JOIN perfis p ON p.id = u.perfil_id AND p.nome = 'ALUNO'
       JOIN turmas t ON t.id = m.turma_id AND t.deletado_em IS NULL
       JOIN cursos c ON c.id = t.curso_id
       JOIN grupos g ON g.id = m.grupo_id AND g.deletado_em IS NULL AND g.ativo = 1
      WHERE m.deletado_em IS NULL
      ORDER BY u.id, m.criado_em DESC`
  );
  const notas = await queryAsync<NotaAuto>('SELECT janela_id, avaliador_id, avaliado_id, nota FROM autoavaliacoes');
  const banca = await queryAsync<{ grupo_id: number; texto: string }>(
    `SELECT grupo_id, string_agg(DISTINCT TRIM(nao_contribuiram), ' | ') AS texto
       FROM avaliacoes_banca
      WHERE nao_contribuiram IS NOT NULL AND TRIM(nao_contribuiram) <> ''
      GROUP BY grupo_id`
  );
  return { janelas, ...consolidarAutoavaliacoes(janelas, membros, notas, new Map(banca.map((b) => [b.grupo_id, b.texto]))) };
}

const COR = { verde: 'FFD1FAE5', amarelo: 'FFFEF3C7', vermelho: 'FFFECACA', cinza: 'FFF1F5F9', cabecalho: 'FFE8EEF7' };
const pintar = (cell: ExcelJS.Cell, argb: string) => { cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb } }; };

const SITUACAO: Record<SituacaoGrupo, [string, string]> = {
  COMPLETA: ['Completa', COR.verde],
  PARCIAL: ['Parcial', COR.amarelo],
  NAO_FEZ: ['Não fez', COR.vermelho],
  NAO_SE_APLICA: ['Não se aplica (1 aluno)', COR.cinza]
};
const INDICIO: Record<Indicio, [string, string | null]> = {
  FORTE: ['Forte indício de não contribuição', COR.vermelho],
  ATENCAO: ['Atenção', COR.amarelo],
  SEM_INDICIO: ['Sem indício', COR.verde],
  SEM_DADOS: ['Sem notas recebidas', COR.cinza]
};

function aba(wb: ExcelJS.Workbook, nome: string, colunas: { header: string; width: number }[]) {
  const ws = wb.addWorksheet(nome, { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = colunas;
  ws.getRow(1).font = { bold: true };
  ws.getRow(1).alignment = { wrapText: true, vertical: 'middle' };
  ws.getRow(1).eachCell((c) => pintar(c, COR.cabecalho));
  return ws;
}

export async function gerarPlanilhaAutoavaliacao(dados: { janelas: JanelaAuto[]; alunos: LinhaAlunoAuto[]; grupos: LinhaGrupoAuto[] }): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'PBL Admin';
  wb.created = new Date();
  const { janelas } = dados;

  // 1. Por grupo
  const wsG = aba(wb, 'Por grupo', [
    { header: 'Curso', width: 26 }, { header: 'Turma', width: 22 }, { header: 'Grupo', width: 22 }, { header: 'Membros', width: 9 },
    ...janelas.flatMap((j) => [
      { header: `${j.rodada}ª rodada – situação`, width: 16 },
      { header: `${j.rodada}ª rodada – responderam`, width: 14 },
      { header: `${j.rodada}ª rodada – não responderam`, width: 36 }
    ]),
    { header: 'Forte indício de não contribuição', width: 36 },
    { header: 'Atenção', width: 30 },
    { header: 'Banca – "não contribuíram"', width: 36 }
  ]);
  for (const g of dados.grupos) {
    const linha = wsG.addRow([
      g.curso_nome, g.turma_nome, g.grupo_nome, g.membros,
      ...g.rodadas.flatMap((r) => [SITUACAO[r.situacao][0], `${r.responderam} de ${g.membros}`, r.pendentes.join(', ')]),
      g.indicioForte.join(', '), g.atencao.join(', '), g.naoContribuiramBanca
    ]);
    g.rodadas.forEach((r, i) => pintar(linha.getCell(5 + i * 3), SITUACAO[r.situacao][1]));
    const base = 5 + janelas.length * 3;
    if (g.indicioForte.length) pintar(linha.getCell(base), COR.vermelho);
    if (g.atencao.length) pintar(linha.getCell(base + 1), COR.amarelo);
    if (g.naoContribuiramBanca) pintar(linha.getCell(base + 2), COR.amarelo);
    linha.alignment = { wrapText: true, vertical: 'top' };
  }
  wsG.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: wsG.columnCount } };

  // 2. Por aluno
  const wsA = aba(wb, 'Por aluno', [
    { header: 'Curso', width: 26 }, { header: 'Turma', width: 22 }, { header: 'Grupo', width: 22 },
    { header: 'Aluno', width: 34 }, { header: 'E-mail', width: 32 },
    ...janelas.flatMap((j) => [
      { header: `${j.rodada}ª – fez a autoavaliação?`, width: 15 },
      { header: `${j.rodada}ª – média recebida (1–5)`, width: 14 },
      { header: `${j.rodada}ª – notas recebidas`, width: 12 },
      { header: `${j.rodada}ª – notas 1 estrela`, width: 12 }
    ]),
    { header: 'Indício de não contribuição', width: 30 },
    { header: 'Motivo', width: 46 }
  ]);
  for (const a of dados.alunos) {
    const linha = wsA.addRow([
      a.curso_nome, a.turma_nome, a.grupo_nome, a.aluno_nome, a.aluno_email,
      ...a.rodadas.flatMap((r) => [
        r.colegas === 0 ? 'Não se aplica' : r.respondeu ? 'Sim' : r.avaliou > 0 ? `Parcial (${r.avaliou} de ${r.colegas})` : 'Não',
        r.media, r.recebidas, r.notasUm
      ]),
      INDICIO[a.indicio][0], a.motivo
    ]);
    a.rodadas.forEach((r, i) => {
      const col = 6 + i * 4;
      if (r.colegas > 0) pintar(linha.getCell(col), r.respondeu ? COR.verde : r.avaliou > 0 ? COR.amarelo : COR.vermelho);
      linha.getCell(col + 1).numFmt = '0.00';
      const ind = indicioDaRodada(r).indicio;
      if (ind === 'FORTE') pintar(linha.getCell(col + 1), COR.vermelho);
      else if (ind === 'ATENCAO') pintar(linha.getCell(col + 1), COR.amarelo);
    });
    const cor = INDICIO[a.indicio][1];
    if (cor) pintar(linha.getCell(6 + janelas.length * 4), cor);
  }
  wsA.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: wsA.columnCount } };

  // 3. Como ler
  const wsL = wb.addWorksheet('Como ler');
  wsL.getColumn(1).width = 120;
  [
    'Autoavaliação entre pares do PBL. Cada aluno dá de 1 a 5 estrelas a cada colega do grupo:',
    '1 estrela = ausência de participação ou participação irrelevante; 5 estrelas = total dedicação ao projeto.',
    '',
    'Situação do grupo em cada rodada:',
    '• Completa (verde): todos os membros avaliaram todos os colegas.',
    '• Parcial (amarelo): ao menos um membro respondeu, mas não todos.',
    '• Não fez (vermelho): nenhum membro respondeu.',
    '• Não se aplica (cinza): grupo com um único aluno.',
    '',
    'Indício de não contribuição (por aluno; vale a pior rodada):',
    '• Forte indício (vermelho): média recebida até 1,5, ou mais da metade dos colegas deu 1 estrela.',
    '• Atenção (amarelo): média recebida abaixo de 2,5, ou ao menos um colega deu 1 estrela.',
    '• Sem indício (verde): nenhuma das situações acima.',
    '• Sem notas recebidas (cinza): nenhum colega avaliou o aluno.',
    '',
    'A coluna "Banca – não contribuíram" traz o texto livre anotado pelos avaliadores da banca do PBL oral.',
    'Os grupos e membros são os atuais. Só contam notas dadas por quem é colega de grupo hoje.',
    'Anonimato: a planilha mostra apenas médias e contagens; não identifica quem deu cada nota.',
    'O formulário do sistema não tem campo de justificativa; por isso não há justificativas nesta planilha.'
  ].forEach((texto, i) => {
    const cell = wsL.getCell(i + 1, 1);
    cell.value = texto;
    if (i === 0 || texto.endsWith(':')) cell.font = { bold: true };
  });

  return Buffer.from(await wb.xlsx.writeBuffer());
}
