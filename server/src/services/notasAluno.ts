import { getAsync, queryAsync, runAsync } from '../config/db';
import { logAudit } from './audit';
import type { CriterioDevolutiva, ItemDevolutiva } from './devolutivaPbl';
import { carregarNotasPbl, type LinhaGrupoPbl, type StatusEscrita } from './notasPbl';

/**
 * Notas do PBL que o aluno vê na aba "Minhas notas": as do grupo (escrita, oral da
 * banca e total, as mesmas da tela do admin) e a devolutiva do PBL escrito.
 * Nada sai antes de a coordenação divulgar as notas do período.
 */

export interface GrupoDoAluno {
  grupo_id: number;
  grupo_nome: string;
  turma_nome: string;
  periodo_letivo_id: number | null;
  periodo_nome: string | null;
  divulgado_em: string | null;
}

export interface DevolutivaSalva {
  grupo_id: number;
  arquivo_id: number | null;
  nota_escrita: number;
  nota_antes_desconto: number;
  desconto: number;
  criterios: CriterioDevolutiva[];
  parecer: string | null;
  justificativa: string | null;
  itens: ItemDevolutiva[];
  pontos_fortes: string[];
  pontos_melhorar: string[];
  arquivo_avaliado: string | null;
  data_envio_texto: string | null;
}

/** Linha da planilha oficial do próprio aluno, sem a coluna Observações e sem o texto da ausência. */
export interface NotaOficialDoAluno {
  turma_id: number;
  grupo_id: number | null;
  grupo_nome: string | null;
  turma_nome: string;
  periodo_letivo_id: number | null;
  periodo_nome: string | null;
  divulgado_em: string | null;
  nota_escrita: number | null;
  nota_banca: number | null;
  nota_expo: number | null;
  nota_total: number | null;
  ausente_banca: boolean;
}

export interface NotasDoGrupoParaAluno {
  chave: string;
  grupo_id: number | null;
  grupo_nome: string;
  turma_nome: string;
  periodo_nome: string | null;
  divulgado: boolean;
  divulgado_em: string | null;
  /** SISTEMA: notas do grupo calculadas no sistema; PLANILHA_OFICIAL: a linha do aluno na planilha da coordenação. */
  origem: 'SISTEMA' | 'PLANILHA_OFICIAL';
  /** O período tem planilha oficial, mas o aluno não está nela. */
  sem_nota_oficial: boolean;
  notas: {
    escrita: number | null;
    oral: number | null;
    expo: number | null;
    total: number | null;
    avaliacoes_banca: number;
    status_escrita: StatusEscrita;
    ausente_banca: boolean;
  } | null;
  devolutiva: Omit<DevolutivaSalva, 'grupo_id'> | null;
}

// Se a nota oficial é outra, o PDF, a tabela e a justificativa da devolutiva
// citariam um número diferente: ela só aparece quando bate com a escrita mostrada.
function devolutivaQueBate(devolutiva: DevolutivaSalva | undefined, escrita: number | null) {
  if (!devolutiva || escrita == null || Math.abs(Number(devolutiva.nota_escrita) - escrita) >= 0.005) return null;
  const { grupo_id: _grupo, ...conteudo } = devolutiva;
  return conteudo;
}

export function montarResultadoDoGrupo(
  grupo: GrupoDoAluno,
  linha: LinhaGrupoPbl | undefined,
  devolutiva: DevolutivaSalva | undefined
): NotasDoGrupoParaAluno {
  const base = {
    chave: `g${grupo.grupo_id}`,
    grupo_id: grupo.grupo_id,
    grupo_nome: grupo.grupo_nome,
    turma_nome: grupo.turma_nome,
    periodo_nome: grupo.periodo_nome,
    divulgado_em: grupo.divulgado_em,
    origem: 'SISTEMA' as const,
    sem_nota_oficial: false
  };
  if (!grupo.divulgado_em) return { ...base, divulgado: false, notas: null, devolutiva: null };

  // Lista explícita: "não contribuíram" e os avaliadores da banca ficam de fora.
  const notas = {
    escrita: linha?.nota_escrita ?? null,
    oral: linha?.nota_banca ?? null,
    expo: null,
    total: linha?.nota_total ?? null,
    avaliacoes_banca: linha?.avaliacoes_banca ?? 0,
    status_escrita: linha?.status_escrita ?? ('SEM_ENTREGA' as StatusEscrita),
    ausente_banca: false
  };
  return { ...base, divulgado: true, notas, devolutiva: devolutivaQueBate(devolutiva, notas.escrita) };
}

/** A linha do aluno na planilha oficial, já divulgada, com a devolutiva do grupo se ela bater. */
export function montarResultadoOficial(oficial: NotaOficialDoAluno, devolutiva: DevolutivaSalva | undefined): NotasDoGrupoParaAluno {
  const notas = {
    escrita: oficial.nota_escrita,
    oral: oficial.nota_banca,
    expo: oficial.nota_expo,
    total: oficial.nota_total,
    avaliacoes_banca: 0,
    status_escrita: (oficial.nota_escrita == null ? 'NAO_AVALIADA' : 'LANCADA') as StatusEscrita,
    ausente_banca: Boolean(oficial.ausente_banca)
  };
  return {
    chave: `o${oficial.turma_id}`,
    grupo_id: oficial.grupo_id,
    grupo_nome: oficial.grupo_nome ?? 'Sem grupo',
    turma_nome: oficial.turma_nome,
    periodo_nome: oficial.periodo_nome,
    divulgado: Boolean(oficial.divulgado_em),
    divulgado_em: oficial.divulgado_em,
    origem: 'PLANILHA_OFICIAL',
    sem_nota_oficial: false,
    notas: oficial.divulgado_em ? notas : null,
    devolutiva: oficial.divulgado_em ? devolutivaQueBate(devolutiva, notas.escrita) : null
  };
}

/** Condição SQL: o período letivo da coluna informada já teve as notas divulgadas. */
export const sqlPeriodoDivulgado = (colunaPeriodo: string) =>
  `EXISTS (SELECT 1 FROM divulgacao_notas_pbl dn WHERE dn.periodo_letivo_id = ${colunaPeriodo})`;

export async function periodoDivulgado(periodoId: number | null | undefined): Promise<boolean> {
  if (!periodoId) return false;
  return Boolean(await getAsync(`SELECT 1 AS ok FROM divulgacao_notas_pbl WHERE periodo_letivo_id = ?`, [periodoId]));
}

/**
 * Telas antigas do aluno (detalhe da atividade): o comentário segue liberado_aluno,
 * mas os números só depois da divulgação. A oral e o total do campo antigo não vão
 * mais ao aluno: a oral é a média da banca, em "Minhas Notas".
 */
export function semNotasAntesDaDivulgacao<T extends Record<string, unknown>>(feedback: T, divulgado: boolean): T {
  return {
    ...feedback,
    nota_escrita: divulgado ? feedback.nota_escrita : null,
    nota_escrita_original: divulgado ? feedback.nota_escrita_original : null,
    nota_oral: null,
    nota_total: null
  };
}

const SELECT_DEVOLUTIVA = `
  SELECT grupo_id, arquivo_id, nota_escrita, nota_antes_desconto, desconto, criterios, parecer, justificativa,
         itens, pontos_fortes, pontos_melhorar, arquivo_avaliado, data_envio_texto
    FROM devolutivas_pbl`;

const devolutivaDoGrupo = (grupoId: number) =>
  getAsync<DevolutivaSalva>(`${SELECT_DEVOLUTIVA} WHERE grupo_id = ? ORDER BY atualizado_em DESC, id DESC LIMIT 1`, [grupoId]);

export async function carregarNotasDoAluno(alunoId: number): Promise<NotasDoGrupoParaAluno[]> {
  const grupos = await queryAsync<GrupoDoAluno>(
    `SELECT DISTINCT g.id AS grupo_id, g.nome AS grupo_nome, t.nome AS turma_nome,
            t.periodo_letivo_id, pl.nome AS periodo_nome, d.divulgado_em
       FROM matriculas m
       JOIN grupos g ON g.id = m.grupo_id AND g.ativo = 1 AND g.deletado_em IS NULL
       JOIN turmas t ON t.id = g.turma_id AND t.ativo = 1 AND t.deletado_em IS NULL
       LEFT JOIN periodos_letivos pl ON pl.id = t.periodo_letivo_id
       LEFT JOIN divulgacao_notas_pbl d ON d.periodo_letivo_id = t.periodo_letivo_id
      WHERE m.usuario_id = ? AND m.ativo = 1 AND m.deletado_em IS NULL
      ORDER BY periodo_nome DESC NULLS LAST, turma_nome, grupo_nome`,
    [alunoId]
  );
  const oficiais = await queryAsync<NotaOficialDoAluno>(
    `SELECT o.turma_id, o.grupo_id, COALESCE(g.nome, o.grupo_nome) AS grupo_nome, t.nome AS turma_nome,
            o.periodo_letivo_id, pl.nome AS periodo_nome, d.divulgado_em,
            o.nota_escrita, o.nota_banca, o.nota_expo, o.nota_total, o.ausente_banca
       FROM notas_pbl_oficiais o
       JOIN turmas t ON t.id = o.turma_id
       LEFT JOIN grupos g ON g.id = o.grupo_id
       LEFT JOIN periodos_letivos pl ON pl.id = o.periodo_letivo_id
       LEFT JOIN divulgacao_notas_pbl d ON d.periodo_letivo_id = o.periodo_letivo_id
      WHERE o.usuario_id = ?
      ORDER BY periodo_nome DESC NULLS LAST, turma_nome`,
    [alunoId]
  );
  // Períodos com planilha oficial: nesses, só a linha da planilha vale para o aluno.
  const periodos = [...new Set(grupos.map((g) => g.periodo_letivo_id).filter((p): p is number => p != null))];
  const comPlanilha = new Set<number>(
    (periodos.length
      ? await queryAsync<{ periodo_letivo_id: number }>(
          `SELECT DISTINCT periodo_letivo_id FROM notas_pbl_oficiais WHERE periodo_letivo_id = ANY(?::int[])`,
          [periodos]
        )
      : []
    ).map((r) => r.periodo_letivo_id)
  );
  const temLinha = new Set(oficiais.map((o) => o.periodo_letivo_id));

  const resultado: NotasDoGrupoParaAluno[] = [];
  for (const grupo of grupos) {
    if (!grupo.divulgado_em) {
      resultado.push(montarResultadoDoGrupo(grupo, undefined, undefined));
      continue;
    }
    if (grupo.periodo_letivo_id != null && (comPlanilha.has(grupo.periodo_letivo_id) || temLinha.has(grupo.periodo_letivo_id))) {
      if (!temLinha.has(grupo.periodo_letivo_id)) {
        resultado.push({ ...montarResultadoDoGrupo(grupo, undefined, undefined), origem: 'PLANILHA_OFICIAL', sem_nota_oficial: true, notas: null });
      }
      continue;
    }
    const [notas, devolutiva] = await Promise.all([carregarNotasPbl({ grupoId: grupo.grupo_id }), devolutivaDoGrupo(grupo.grupo_id)]);
    resultado.push(montarResultadoDoGrupo(grupo, notas.grupos.find((g) => g.grupo_id === grupo.grupo_id), devolutiva));
  }
  for (const oficial of oficiais) {
    // Antes da divulgação o grupo já aparece trancado; a linha só entra se o aluno não tiver grupo no período.
    if (!oficial.divulgado_em && grupos.some((g) => g.periodo_letivo_id === oficial.periodo_letivo_id)) continue;
    const devolutiva = oficial.divulgado_em && oficial.grupo_id ? await devolutivaDoGrupo(oficial.grupo_id) : undefined;
    resultado.push(montarResultadoOficial(oficial, devolutiva));
  }
  return resultado.sort((a, b) => (b.periodo_nome ?? '').localeCompare(a.periodo_nome ?? ''));
}

/**
 * O PDF da devolutiva só é liberado ao aluno que a vê na aba "Minhas notas":
 * do grupo, depois da divulgação e com a nota igual à escrita mostrada a ele.
 */
export async function alunoPodeBaixarDevolutiva(alunoId: number, arquivoId: number): Promise<boolean> {
  const notas = await carregarNotasDoAluno(alunoId);
  return notas.some((n) => n.devolutiva?.arquivo_id === arquivoId);
}

export interface DivulgacaoPeriodo {
  periodo_letivo_id: number;
  periodo_nome: string;
  divulgado_em: string | null;
  divulgado_por_nome: string | null;
}

export async function listarDivulgacoes(): Promise<DivulgacaoPeriodo[]> {
  return queryAsync<DivulgacaoPeriodo>(
    `SELECT pl.id AS periodo_letivo_id, pl.nome AS periodo_nome, d.divulgado_em, u.nome AS divulgado_por_nome
       FROM periodos_letivos pl
       LEFT JOIN divulgacao_notas_pbl d ON d.periodo_letivo_id = pl.id
       LEFT JOIN usuarios u ON u.id = d.divulgado_por
      ORDER BY pl.nome DESC`
  );
}

export async function definirDivulgacao(periodoId: number, divulgar: boolean, adminId: number): Promise<void> {
  if (divulgar) {
    await runAsync(
      `INSERT INTO divulgacao_notas_pbl (periodo_letivo_id, divulgado_por) VALUES (?, ?)
       ON CONFLICT (periodo_letivo_id) DO NOTHING
       RETURNING periodo_letivo_id`,
      [periodoId, adminId]
    );
  } else {
    await runAsync(`DELETE FROM divulgacao_notas_pbl WHERE periodo_letivo_id = ?`, [periodoId]);
  }
  await logAudit(adminId, divulgar ? 'DIVULGAR_NOTAS_PBL' : 'SUSPENDER_DIVULGACAO_NOTAS_PBL', 'divulgacao_notas_pbl', String(periodoId), {});
}
