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

export interface NotasDoGrupoParaAluno {
  grupo_id: number;
  grupo_nome: string;
  turma_nome: string;
  periodo_nome: string | null;
  divulgado: boolean;
  divulgado_em: string | null;
  notas: {
    escrita: number | null;
    oral: number | null;
    total: number | null;
    avaliacoes_banca: number;
    status_escrita: StatusEscrita;
  } | null;
  devolutiva: Omit<DevolutivaSalva, 'grupo_id'> | null;
}

export function montarResultadoDoGrupo(
  grupo: GrupoDoAluno,
  linha: LinhaGrupoPbl | undefined,
  devolutiva: DevolutivaSalva | undefined
): NotasDoGrupoParaAluno {
  const base = {
    grupo_id: grupo.grupo_id,
    grupo_nome: grupo.grupo_nome,
    turma_nome: grupo.turma_nome,
    periodo_nome: grupo.periodo_nome,
    divulgado_em: grupo.divulgado_em
  };
  if (!grupo.divulgado_em) return { ...base, divulgado: false, notas: null, devolutiva: null };

  // Lista explícita: "não contribuíram" e os avaliadores da banca ficam de fora.
  const notas = {
    escrita: linha?.nota_escrita ?? null,
    oral: linha?.nota_banca ?? null,
    total: linha?.nota_total ?? null,
    avaliacoes_banca: linha?.avaliacoes_banca ?? 0,
    status_escrita: linha?.status_escrita ?? ('SEM_ENTREGA' as StatusEscrita)
  };
  if (!devolutiva) return { ...base, divulgado: true, notas, devolutiva: null };

  // Se a coordenação manteve outra nota, o PDF, a tabela e a justificativa da
  // devolutiva citariam um número diferente do oficial: ela só aparece quando bate.
  const bate = notas.escrita != null && Math.abs(Number(devolutiva.nota_escrita) - notas.escrita) < 0.005;
  const { grupo_id: _grupo, ...conteudo } = devolutiva;
  return { ...base, divulgado: true, notas, devolutiva: bate ? conteudo : null };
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

  const resultado: NotasDoGrupoParaAluno[] = [];
  for (const grupo of grupos) {
    if (!grupo.divulgado_em) {
      resultado.push(montarResultadoDoGrupo(grupo, undefined, undefined));
      continue;
    }
    const [notas, devolutiva] = await Promise.all([
      carregarNotasPbl({ grupoId: grupo.grupo_id }),
      getAsync<DevolutivaSalva>(`${SELECT_DEVOLUTIVA} WHERE grupo_id = ? ORDER BY atualizado_em DESC, id DESC LIMIT 1`, [
        grupo.grupo_id
      ])
    ]);
    resultado.push(montarResultadoDoGrupo(grupo, notas.grupos.find((g) => g.grupo_id === grupo.grupo_id), devolutiva));
  }
  return resultado;
}

/**
 * O PDF da devolutiva só é liberado ao aluno do grupo, depois da divulgação e
 * quando a nota lançada na entrega é a da devolutiva (mesma regra da aba).
 */
export async function alunoPodeBaixarDevolutiva(alunoId: number, arquivoId: number): Promise<boolean> {
  const permitido = await getAsync<{ id: number }>(
    `SELECT dv.id
       FROM devolutivas_pbl dv
       JOIN grupos g ON g.id = dv.grupo_id AND g.ativo = 1 AND g.deletado_em IS NULL
       JOIN turmas t ON t.id = g.turma_id
       JOIN divulgacao_notas_pbl d ON d.periodo_letivo_id = t.periodo_letivo_id
       JOIN matriculas m ON m.grupo_id = g.id AND m.usuario_id = ? AND m.ativo = 1 AND m.deletado_em IS NULL
       JOIN feedbacks fb ON fb.entrega_id = dv.entrega_id AND ABS(fb.nota_escrita - dv.nota_escrita) < 0.005
      WHERE dv.arquivo_id = ?
      LIMIT 1`,
    [alunoId, arquivoId]
  );
  return Boolean(permitido);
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
