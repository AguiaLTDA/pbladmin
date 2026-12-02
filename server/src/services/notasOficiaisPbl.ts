import ExcelJS from 'exceljs';
import { getAsync, queryAsync } from '../config/db';
import { logAudit } from './audit';

/**
 * Notas oficiais do PBL: a planilha da coordenação (uma linha por aluno, com PBL
 * escrito, média da banca, Expo UNIVC e total) é a fonte da verdade. A importação
 * casa cada linha com um aluno matriculado na turma e guarda os números como estão
 * na planilha; a aba "Minhas notas" passa a mostrar estes valores ao aluno.
 */

export interface LinhaPlanilhaOficial {
  aba: string;
  linha: number;
  turma: string;
  grupo: string | null;
  aluno: string;
  escrita: number | null;
  banca: number | null;
  expo: number | null;
  total: number | null;
  ausencia: string | null;
  observacao: string | null;
  /** Problemas de leitura da linha (texto onde deveria haver número etc.). */
  erros: string[];
}

export const normalizarNome = (texto: string | null | undefined) =>
  String(texto ?? '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

const arredondar = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const formatar = (n: number) => String(arredondar(n)).replace('.', ',');
const textoLimpo = (v: unknown) => {
  const s = v == null ? '' : String(v).replace(/\s+/g, ' ').trim();
  return s || null;
};

/** Valor exibido da célula: o resultado da fórmula, o texto do rich text ou do link. */
function valorDaCelula(v: ExcelJS.CellValue): unknown {
  if (v == null) return null;
  if (typeof v !== 'object' || v instanceof Date) return v;
  if ('result' in v) return v.result ?? null;
  if ('formula' in v || 'sharedFormula' in v) return null;
  if ('richText' in v) return v.richText.map((t) => t.text).join('');
  if ('text' in v) return v.text;
  return null;
}

function lerNota(v: ExcelJS.CellValue, rotulo: string, erros: string[]): number | null {
  const bruto = valorDaCelula(v);
  if (bruto == null) return null;
  if (typeof bruto === 'number') return Number.isFinite(bruto) ? arredondar(bruto) : null;
  const texto = String(bruto).trim();
  if (!texto || texto === '-' || texto === '—') return null;
  const n = Number(texto.replace(',', '.'));
  if (Number.isFinite(n)) return arredondar(n);
  erros.push(`${rotulo}: "${texto}" não é uma nota.`);
  return null;
}

type Coluna = 'turma' | 'grupo' | 'aluno' | 'escrita' | 'banca' | 'expo' | 'total' | 'ausencia' | 'observacao';
const COLUNAS: [Coluna, (cabecalho: string) => boolean][] = [
  ['turma', (c) => c.startsWith('turma')],
  ['grupo', (c) => c.startsWith('grupo')],
  ['aluno', (c) => c.startsWith('aluno')],
  ['escrita', (c) => c.startsWith('pbl escrito') || c.startsWith('escrit')],
  ['banca', (c) => c.startsWith('banca')],
  ['expo', (c) => c.startsWith('expo')],
  ['total', (c) => c.startsWith('total')],
  ['ausencia', (c) => c.startsWith('ausencia')],
  ['observacao', (c) => c.startsWith('observ')]
];
const OBRIGATORIAS: Coluna[] = ['turma', 'grupo', 'aluno', 'escrita', 'banca', 'expo', 'total'];

export async function lerPlanilhaNotasOficiais(buffer: Buffer): Promise<{ linhas: LinhaPlanilhaOficial[]; erros: string[] }> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as unknown as ArrayBuffer);
  const linhas: LinhaPlanilhaOficial[] = [];
  const erros: string[] = [];

  for (const ws of wb.worksheets) {
    // O cabeçalho é a primeira linha (entre as cinco primeiras) com Turma e Aluno.
    let linhaCabecalho = 0;
    const indice = new Map<Coluna, number>();
    for (let i = 1; i <= Math.min(5, ws.rowCount) && !linhaCabecalho; i++) {
      const achadas = new Map<Coluna, number>();
      ws.getRow(i).eachCell((celula, coluna) => {
        const cabecalho = normalizarNome(String(valorDaCelula(celula.value) ?? ''));
        const tipo = COLUNAS.find(([, casa]) => casa(cabecalho))?.[0];
        if (tipo && !achadas.has(tipo)) achadas.set(tipo, coluna);
      });
      if (OBRIGATORIAS.every((c) => achadas.has(c))) {
        linhaCabecalho = i;
        achadas.forEach((col, tipo) => indice.set(tipo, col));
      }
    }
    if (!linhaCabecalho) {
      erros.push(`A aba "${ws.name}" não tem as colunas Turma, Grupo, Aluno, PBL escrito, Banca, Expo e Total.`);
      continue;
    }

    ws.eachRow({ includeEmpty: false }, (row, numero) => {
      if (numero <= linhaCabecalho) return;
      const celula = (c: Coluna) => (indice.has(c) ? row.getCell(indice.get(c)!).value : null);
      const errosLinha: string[] = [];
      const lida: LinhaPlanilhaOficial = {
        aba: ws.name,
        linha: numero,
        turma: textoLimpo(valorDaCelula(celula('turma'))) ?? '',
        grupo: textoLimpo(valorDaCelula(celula('grupo'))),
        aluno: textoLimpo(valorDaCelula(celula('aluno'))) ?? '',
        escrita: lerNota(celula('escrita'), 'PBL escrito', errosLinha),
        banca: lerNota(celula('banca'), 'Banca', errosLinha),
        expo: lerNota(celula('expo'), 'Expo', errosLinha),
        total: lerNota(celula('total'), 'Total', errosLinha),
        ausencia: textoLimpo(valorDaCelula(celula('ausencia'))),
        observacao: textoLimpo(valorDaCelula(celula('observacao'))),
        erros: errosLinha
      };
      const vazia = !lida.turma && !lida.grupo && !lida.aluno &&
        [lida.escrita, lida.banca, lida.expo, lida.total].every((n) => n == null) && !errosLinha.length;
      if (!vazia) linhas.push(lida);
    });
  }
  return { linhas, erros };
}

export interface TurmaCadastro {
  id: number;
  nome: string;
  periodo_letivo_id: number | null;
}

export interface MatriculaCadastro {
  turma_id: number;
  usuario_id: number;
  nome: string;
  grupo_id: number | null;
  grupo_nome: string | null;
}

export interface CadastroParaCasar {
  turmas: TurmaCadastro[];
  matriculas: MatriculaCadastro[];
  /** Vínculos de importações anteriores: o mesmo nome na mesma turma volta para o mesmo aluno. */
  anteriores: { turma_id: number; aluno_nome: string; usuario_id: number }[];
}

export interface VinculoManual {
  aba: string;
  linha: number;
  usuario_id: number;
}

export type SituacaoLinha = 'CASADA' | 'SEM_ALUNO' | 'AMBIGUA' | 'TURMA_NAO_ENCONTRADA' | 'INVALIDA' | 'REPETIDA';

export interface Candidato {
  usuario_id: number;
  nome: string;
  grupo_nome: string | null;
}

export interface ItemCasado {
  linha: LinhaPlanilhaOficial;
  situacao: SituacaoLinha;
  como?: 'NOME' | 'NOME_E_GRUPO' | 'VINCULO_ANTERIOR' | 'VINCULO_MANUAL';
  turma_id?: number;
  periodo_letivo_id?: number | null;
  usuario_id?: number;
  usuario_nome?: string;
  grupo_id?: number | null;
  candidatos?: Candidato[];
  erros: string[];
  avisos: string[];
}

const FAIXAS: [keyof LinhaPlanilhaOficial, string, number][] = [
  ['escrita', 'PBL escrito', 1],
  ['banca', 'Banca', 1.3],
  ['expo', 'Expo', 0.2],
  ['total', 'Total', 2.5]
];

function conferirNotas(linha: LinhaPlanilhaOficial): { erros: string[]; avisos: string[] } {
  const erros = [...linha.erros];
  const avisos: string[] = [];
  if (!linha.aluno) erros.push('Linha sem o nome do aluno.');
  for (const [campo, rotulo, maximo] of FAIXAS) {
    const v = linha[campo] as number | null;
    if (v != null && (v < 0 || v > maximo + 1e-9)) erros.push(`${rotulo} ${formatar(v)} fora da faixa de 0 a ${formatar(maximo)}.`);
  }
  const partes = [linha.escrita, linha.banca, linha.expo];
  if (linha.total != null && partes.some((n) => n != null)) {
    const soma = arredondar(partes.reduce<number>((s, n) => s + (n ?? 0), 0));
    if (Math.abs(soma - linha.total) > 0.005) avisos.push(`O total ${formatar(linha.total)} não é a soma das notas (${formatar(soma)}).`);
  }
  return { erros, avisos };
}

// Marcas de "sem falta" que às vezes ficam na coluna; o resto (Faltou, Não compareceu, Ausente...) é ausência.
const SEM_AUSENCIA = new Set(['nao', 'n/a', 'na', '-', '—', 'presente', 'compareceu', 'sem ausencia', 'nenhuma']);
export const indicaAusencia = (texto: string | null | undefined) => {
  const t = normalizarNome(texto).replace(/[.!]+$/, '');
  return Boolean(t) && !SEM_AUSENCIA.has(t);
};

const porNome = (a: { nome: string }, b: { nome: string }) => normalizarNome(a.nome).localeCompare(normalizarNome(b.nome));

export function casarLinhas(
  linhas: LinhaPlanilhaOficial[],
  cadastro: CadastroParaCasar,
  manuais: VinculoManual[] = []
): ItemCasado[] {
  const turmasPorNome = new Map<string, TurmaCadastro[]>();
  for (const t of cadastro.turmas) {
    const chave = normalizarNome(t.nome);
    turmasPorNome.set(chave, [...(turmasPorNome.get(chave) ?? []), t]);
  }

  const itens = linhas.map((linha): ItemCasado => {
    const { erros, avisos } = conferirNotas(linha);
    const turmas = turmasPorNome.get(normalizarNome(linha.turma)) ?? [];
    if (turmas.length !== 1) {
      erros.push(
        turmas.length
          ? `Há mais de uma turma "${linha.turma}"; escolha o período letivo.`
          : `A turma "${linha.turma}" não existe no sistema.`
      );
      return { linha, situacao: 'TURMA_NAO_ENCONTRADA', erros, avisos };
    }
    const turma = turmas[0];
    const daTurma = cadastro.matriculas.filter((m) => m.turma_id === turma.id);
    const grupoDaPlanilha = normalizarNome(linha.grupo);
    const grupoId = daTurma.find((m) => m.grupo_id && normalizarNome(m.grupo_nome) === grupoDaPlanilha)?.grupo_id;
    const base = { linha, turma_id: turma.id, periodo_letivo_id: turma.periodo_letivo_id, erros, avisos };
    const casada = (m: MatriculaCadastro, como: NonNullable<ItemCasado['como']>): ItemCasado => ({
      ...base,
      situacao: erros.length ? 'INVALIDA' : 'CASADA',
      como,
      usuario_id: m.usuario_id,
      usuario_nome: m.nome.trim(),
      // O grupo em que o aluno está matriculado: dele vem a devolutiva mostrada ao aluno.
      grupo_id: m.grupo_id
    });

    const manual = manuais.find((v) => v.aba === linha.aba && v.linha === linha.linha);
    if (manual) {
      const m = daTurma.find((x) => x.usuario_id === manual.usuario_id);
      if (m) return casada(m, 'VINCULO_MANUAL');
      erros.push(`O aluno indicado (id ${manual.usuario_id}) não está matriculado em ${turma.nome}.`);
      return { ...base, situacao: 'SEM_ALUNO' };
    }

    const nome = normalizarNome(linha.aluno);
    const anterior = cadastro.anteriores.find((a) => a.turma_id === turma.id && normalizarNome(a.aluno_nome) === nome);
    const doVinculo = anterior && daTurma.find((m) => m.usuario_id === anterior.usuario_id);
    if (doVinculo) return casada(doVinculo, 'VINCULO_ANTERIOR');

    // Uma conta por aluno: a mesma pessoa matriculada duas vezes na turma conta uma vez só.
    const mesmos = [...new Map(daTurma.filter((m) => normalizarNome(m.nome) === nome).map((m) => [m.usuario_id, m])).values()];
    if (mesmos.length === 1) return casada(mesmos[0], 'NOME');
    if (mesmos.length > 1) {
      const doGrupo = mesmos.filter((m) => m.grupo_id != null && m.grupo_id === grupoId);
      if (doGrupo.length === 1) return casada(doGrupo[0], 'NOME_E_GRUPO');
      erros.push(`Há ${mesmos.length} contas com o nome "${linha.aluno}" em ${turma.nome}.`);
      return {
        ...base,
        situacao: 'AMBIGUA',
        candidatos: mesmos.map((m) => ({ usuario_id: m.usuario_id, nome: m.nome.trim(), grupo_nome: m.grupo_nome }))
      };
    }
    return { ...base, situacao: 'SEM_ALUNO' };
  });

  // A mesma conta em duas linhas da turma: nenhuma das duas é gravada.
  const contagem = new Map<string, number>();
  for (const i of itens) if (i.situacao === 'CASADA') {
    const chave = `${i.turma_id}:${i.usuario_id}`;
    contagem.set(chave, (contagem.get(chave) ?? 0) + 1);
  }
  for (const i of itens) {
    if (i.situacao === 'CASADA' && (contagem.get(`${i.turma_id}:${i.usuario_id}`) ?? 0) > 1) {
      i.situacao = 'REPETIDA';
      i.erros.push(`${i.usuario_nome} aparece em mais de uma linha da turma.`);
    }
  }

  // Para quem ficou sem par: os alunos da turma que nenhuma linha usou, os do grupo primeiro.
  const usados = new Set(itens.filter((i) => i.usuario_id != null).map((i) => `${i.turma_id}:${i.usuario_id}`));
  for (const i of itens) {
    if (i.situacao !== 'SEM_ALUNO') continue;
    const grupoDaPlanilha = normalizarNome(i.linha.grupo);
    const sobra = [...new Map(
      cadastro.matriculas
        .filter((m) => m.turma_id === i.turma_id && !usados.has(`${m.turma_id}:${m.usuario_id}`))
        .map((m) => [m.usuario_id, m])
    ).values()];
    const doGrupo = sobra.filter((m) => normalizarNome(m.grupo_nome) === grupoDaPlanilha).sort(porNome);
    const outros = sobra.filter((m) => normalizarNome(m.grupo_nome) !== grupoDaPlanilha).sort(porNome);
    i.candidatos = [...doGrupo, ...outros].map((m) => ({ usuario_id: m.usuario_id, nome: m.nome.trim(), grupo_nome: m.grupo_nome }));
  }
  return itens;
}

export async function planejarImportacaoOficial(
  linhas: LinhaPlanilhaOficial[],
  opcoes: { periodoId?: number; vinculos?: VinculoManual[] } = {}
): Promise<ItemCasado[]> {
  const turmas = await queryAsync<TurmaCadastro>(
    `SELECT id, nome, periodo_letivo_id FROM turmas
      WHERE ativo = 1 AND deletado_em IS NULL${opcoes.periodoId ? ' AND periodo_letivo_id = ?' : ''}`,
    opcoes.periodoId ? [opcoes.periodoId] : []
  );
  const nomes = new Set(linhas.map((l) => normalizarNome(l.turma)));
  const ids = turmas.filter((t) => nomes.has(normalizarNome(t.nome))).map((t) => t.id);
  const [matriculas, anteriores] = ids.length
    ? await Promise.all([
        queryAsync<MatriculaCadastro>(
          `SELECT m.turma_id, m.usuario_id, u.nome, g.id AS grupo_id, g.nome AS grupo_nome
             FROM matriculas m
             JOIN usuarios u ON u.id = m.usuario_id
             LEFT JOIN grupos g ON g.id = m.grupo_id AND g.turma_id = m.turma_id AND g.ativo = 1 AND g.deletado_em IS NULL
            WHERE m.ativo = 1 AND m.deletado_em IS NULL AND m.turma_id = ANY(?::int[])
            ORDER BY m.turma_id, m.usuario_id`,
          [ids]
        ),
        queryAsync<CadastroParaCasar['anteriores'][number]>(
          `SELECT turma_id, aluno_nome, usuario_id FROM notas_pbl_oficiais WHERE turma_id = ANY(?::int[])`,
          [ids]
        )
      ])
    : [[], []];
  return casarLinhas(linhas, { turmas, matriculas, anteriores }, opcoes.vinculos ?? []);
}

export interface ResumoImportacaoOficial {
  gravadas: number;
  removidas: number;
  turmas: number;
}

/**
 * Grava as linhas casadas e tira, das turmas que vieram na planilha, quem não está
 * mais nela. Um só comando: ou a planilha inteira vale, ou nada muda.
 */
export async function aplicarImportacaoOficial(
  itens: ItemCasado[],
  adminId: number,
  arquivo: string
): Promise<ResumoImportacaoOficial> {
  const casadas = itens.filter((i) => i.situacao === 'CASADA');
  const turmasComPendencia = new Set(itens.filter((i) => i.situacao !== 'CASADA').map((i) => i.turma_id));
  // Quem saiu da planilha só sai das turmas sem pendência: uma linha sem par ou
  // inválida pode ser de um aluno com nota já gravada, que não pode sumir.
  const turmas = [...new Set(casadas.map((i) => i.turma_id!))].filter((t) => !turmasComPendencia.has(t));
  const dados = casadas.map((i) => ({
    periodo_letivo_id: i.periodo_letivo_id,
    turma_id: i.turma_id,
    usuario_id: i.usuario_id,
    grupo_id: i.grupo_id ?? null,
    grupo_nome: i.linha.grupo,
    aluno_nome: i.linha.aluno,
    nota_escrita: i.linha.escrita,
    nota_banca: i.linha.banca,
    nota_expo: i.linha.expo,
    nota_total: i.linha.total,
    ausencia_banca: i.linha.ausencia,
    ausente_banca: indicaAusencia(i.linha.ausencia),
    observacao: i.linha.observacao,
    aba: i.linha.aba,
    linha: i.linha.linha
  }));

  const r = await getAsync<{ gravadas: string | number; removidas: string | number }>(
    `WITH dados AS (
       SELECT * FROM json_to_recordset(?::json) AS x(
         periodo_letivo_id INTEGER, turma_id INTEGER, usuario_id INTEGER, grupo_id INTEGER, grupo_nome TEXT,
         aluno_nome TEXT, nota_escrita DOUBLE PRECISION, nota_banca DOUBLE PRECISION, nota_expo DOUBLE PRECISION,
         nota_total DOUBLE PRECISION, ausencia_banca TEXT, ausente_banca BOOLEAN, observacao TEXT, aba TEXT, linha INTEGER)
     ), removidas AS (
       DELETE FROM notas_pbl_oficiais o
        WHERE o.turma_id = ANY(?::int[])
          AND NOT EXISTS (SELECT 1 FROM dados d WHERE d.turma_id = o.turma_id AND d.usuario_id = o.usuario_id)
       RETURNING o.id
     ), gravadas AS (
       INSERT INTO notas_pbl_oficiais (periodo_letivo_id, turma_id, usuario_id, grupo_id, grupo_nome, aluno_nome,
              nota_escrita, nota_banca, nota_expo, nota_total, ausencia_banca, ausente_banca, observacao, arquivo, aba, linha, importado_por)
       SELECT periodo_letivo_id, turma_id, usuario_id, grupo_id, grupo_nome, aluno_nome, nota_escrita, nota_banca,
              nota_expo, nota_total, ausencia_banca, ausente_banca, observacao, ?, aba, linha, ? FROM dados
       ON CONFLICT (turma_id, usuario_id) DO UPDATE SET
         periodo_letivo_id = EXCLUDED.periodo_letivo_id, grupo_id = EXCLUDED.grupo_id, grupo_nome = EXCLUDED.grupo_nome,
         aluno_nome = EXCLUDED.aluno_nome, nota_escrita = EXCLUDED.nota_escrita, nota_banca = EXCLUDED.nota_banca,
         nota_expo = EXCLUDED.nota_expo, nota_total = EXCLUDED.nota_total, ausencia_banca = EXCLUDED.ausencia_banca,
         ausente_banca = EXCLUDED.ausente_banca,
         observacao = EXCLUDED.observacao, arquivo = EXCLUDED.arquivo, aba = EXCLUDED.aba, linha = EXCLUDED.linha,
         importado_por = EXCLUDED.importado_por, importado_em = CURRENT_TIMESTAMP
       RETURNING id
     )
     SELECT (SELECT count(*) FROM gravadas) AS gravadas, (SELECT count(*) FROM removidas) AS removidas`,
    [JSON.stringify(dados), turmas, arquivo, adminId]
  );
  const resumo = { gravadas: Number(r?.gravadas ?? 0), removidas: Number(r?.removidas ?? 0), turmas: turmas.length };
  await logAudit(adminId, 'IMPORTAR_NOTAS_OFICIAIS_PBL', 'notas_pbl_oficiais', arquivo, resumo);
  return resumo;
}

/** Resumo para o item da linha da importação na resposta (sem a coluna Observações). */
export function resumirItemOficial(i: ItemCasado) {
  return {
    aba: i.linha.aba,
    linha: i.linha.linha,
    turma: i.linha.turma,
    grupo: i.linha.grupo,
    aluno: i.linha.aluno,
    situacao: i.situacao,
    como: i.como ?? null,
    usuarioId: i.usuario_id ?? null,
    usuarioNome: i.usuario_nome ?? null,
    notas: { escrita: i.linha.escrita, banca: i.linha.banca, expo: i.linha.expo, total: i.linha.total },
    candidatos: i.candidatos ?? [],
    erros: i.erros,
    avisos: i.avisos
  };
}

export interface ImportacaoOficialPorPeriodo {
  periodo_letivo_id: number;
  periodo_nome: string | null;
  alunos: number;
  turmas: number;
  importado_em: string;
  importado_por_nome: string | null;
  arquivo: string | null;
}

export async function listarImportacoesOficiais(): Promise<ImportacaoOficialPorPeriodo[]> {
  return queryAsync<ImportacaoOficialPorPeriodo>(
    `SELECT o.periodo_letivo_id, pl.nome AS periodo_nome, count(*)::int AS alunos, count(DISTINCT o.turma_id)::int AS turmas,
            max(o.importado_em) AS importado_em,
            (SELECT u.nome FROM notas_pbl_oficiais x JOIN usuarios u ON u.id = x.importado_por
              WHERE x.periodo_letivo_id = o.periodo_letivo_id ORDER BY x.importado_em DESC LIMIT 1) AS importado_por_nome,
            (SELECT x.arquivo FROM notas_pbl_oficiais x
              WHERE x.periodo_letivo_id = o.periodo_letivo_id ORDER BY x.importado_em DESC LIMIT 1) AS arquivo
       FROM notas_pbl_oficiais o
       LEFT JOIN periodos_letivos pl ON pl.id = o.periodo_letivo_id
      GROUP BY o.periodo_letivo_id, pl.nome
      ORDER BY pl.nome DESC NULLS LAST`
  );
}
