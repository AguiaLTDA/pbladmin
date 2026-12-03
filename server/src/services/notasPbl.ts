import { queryAsync } from '../config/db';
import { notaDaAvaliacao, SELECT_AVALIACAO } from '../controllers/avaliacaoBancaController';
import { entregaGrupoTurmaJoins } from './studentGroupDelivery';

/**
 * Notas do PBL consolidadas para o DTNH: escrita = feedback da entrega do PBL 1
 * do grupo; oral = média das avaliações da banca. `feedbacks.nota_oral` não entra.
 * A presença na Expo UNIVC (0,2 do oral) não é registrada no sistema.
 */

export type StatusEscrita = 'LANCADA' | 'NAO_AVALIADA' | 'SEM_ENTREGA';

export interface MatriculaPbl {
  aluno_id: number;
  aluno_nome: string;
  aluno_email: string;
  grupo_id: number;
  grupo_nome: string;
  turma_id: number;
  turma_nome: string;
  curso_id: number | null;
  curso_nome: string | null;
  periodo_nome: string | null;
}

export interface EntregaPbl {
  grupo_id: number;
  entrega_id: number;
  feedback_id: number | null;
  nota_escrita: number | null;
}

export interface AvaliacaoPbl {
  id: number;
  grupo_id: number;
  avaliador_nome: string;
  avaliador_email: string;
  dia: string | null;
  sala: string | null;
  nota: number;
  status: string;
  nao_contribuiram: string | null;
}

export interface LinhaGrupoPbl {
  grupo_id: number;
  grupo_nome: string;
  turma_id: number;
  turma_nome: string;
  curso_id: number | null;
  curso_nome: string | null;
  periodo_nome: string | null;
  alunos: number;
  nota_escrita: number | null;
  status_escrita: StatusEscrita;
  nota_banca: number | null;
  avaliacoes_banca: number;
  nota_total: number | null;
  /** Nota da devolutiva importada (devolutivas_pbl), para conferir com a lançada. */
  nota_devolutiva: number | null;
  nao_contribuiram: string;
  pendencias: string[];
}

export interface LinhaAlunoPbl extends Omit<LinhaGrupoPbl, 'alunos'> {
  aluno_id: number;
  aluno_nome: string;
  aluno_email: string;
}

export interface NotasPbl {
  alunos: LinhaAlunoPbl[];
  grupos: LinhaGrupoPbl[];
  avaliacoes: (AvaliacaoPbl & { grupo_nome: string; turma_nome: string; curso_nome: string | null })[];
}

const arred = (n: number) => Number(n.toFixed(2));
const comparar = (a: string | null, b: string | null) =>
  (a ?? '').localeCompare(b ?? '', 'pt-BR', { numeric: true, sensitivity: 'base' });

export interface DevolutivaPbl {
  grupo_id: number;
  nota_escrita: number;
}

export function consolidarNotasPbl(
  matriculas: MatriculaPbl[],
  entregas: EntregaPbl[],
  avaliacoes: AvaliacaoPbl[],
  devolutivas: DevolutivaPbl[] = []
): NotasPbl {
  const ordenadas = [...matriculas].sort(
    (a, b) =>
      comparar(a.curso_nome, b.curso_nome) ||
      comparar(a.turma_nome, b.turma_nome) ||
      comparar(a.grupo_nome, b.grupo_nome) ||
      comparar(a.aluno_nome, b.aluno_nome)
  );
  const entregaDoGrupo = new Map(entregas.map((e) => [e.grupo_id, e]));
  const devolutivaDoGrupo = new Map(devolutivas.map((d) => [d.grupo_id, Number(d.nota_escrita)]));
  const avaliacoesDoGrupo = new Map<number, AvaliacaoPbl[]>();
  avaliacoes.forEach((a) => avaliacoesDoGrupo.set(a.grupo_id, [...(avaliacoesDoGrupo.get(a.grupo_id) || []), a]));

  const grupos = new Map<number, LinhaGrupoPbl>();
  for (const m of ordenadas) {
    const existente = grupos.get(m.grupo_id);
    if (existente) {
      existente.alunos += 1;
      continue;
    }
    const entrega = entregaDoGrupo.get(m.grupo_id);
    const status_escrita: StatusEscrita = !entrega ? 'SEM_ENTREGA' : entrega.feedback_id == null ? 'NAO_AVALIADA' : 'LANCADA';
    const nota_escrita = status_escrita === 'LANCADA' && entrega!.nota_escrita != null ? arred(Number(entrega!.nota_escrita)) : null;
    const daBanca = avaliacoesDoGrupo.get(m.grupo_id) || [];
    const nota_banca = daBanca.length ? arred(daBanca.reduce((s, a) => s + a.nota, 0) / daBanca.length) : null;
    const nota_total = nota_escrita == null && nota_banca == null ? null : arred((nota_escrita ?? 0) + (nota_banca ?? 0));
    const pendencias: string[] = [];
    if (status_escrita === 'SEM_ENTREGA') pendencias.push('Sem entrega do PBL escrito');
    if (status_escrita === 'NAO_AVALIADA') pendencias.push('Escrita não lançada');
    if (!daBanca.length) pendencias.push('Sem banca');
    const nota_devolutiva = devolutivaDoGrupo.has(m.grupo_id) ? arred(devolutivaDoGrupo.get(m.grupo_id)!) : null;
    if (nota_devolutiva != null && nota_escrita != null && Math.abs(nota_devolutiva - nota_escrita) >= 0.005) {
      pendencias.push('Devolutiva diverge da nota lançada');
    }
    grupos.set(m.grupo_id, {
      grupo_id: m.grupo_id,
      grupo_nome: m.grupo_nome,
      turma_id: m.turma_id,
      turma_nome: m.turma_nome,
      curso_id: m.curso_id,
      curso_nome: m.curso_nome,
      periodo_nome: m.periodo_nome,
      alunos: 1,
      nota_escrita,
      status_escrita,
      nota_banca,
      avaliacoes_banca: daBanca.length,
      nota_total,
      nota_devolutiva,
      nao_contribuiram: daBanca
        .map((a) => (a.nao_contribuiram ?? '').trim())
        .filter(Boolean)
        .join(' | '),
      pendencias
    });
  }

  const alunos: LinhaAlunoPbl[] = ordenadas.map((m) => {
    const { alunos: _alunos, ...grupo } = grupos.get(m.grupo_id)!;
    return { ...grupo, pendencias: [...grupo.pendencias], aluno_id: m.aluno_id, aluno_nome: m.aluno_nome, aluno_email: m.aluno_email };
  });

  const listaGrupos = Array.from(grupos.values());
  return {
    alunos,
    grupos: listaGrupos,
    avaliacoes: listaGrupos.flatMap((g) =>
      (avaliacoesDoGrupo.get(g.grupo_id) || []).map((a) => ({
        ...a,
        grupo_nome: g.grupo_nome,
        turma_nome: g.turma_nome,
        curso_nome: g.curso_nome
      }))
    )
  };
}

/**
 * Entrega final mais recente do PBL 1 de cada grupo e o feedback mais recente dela.
 * É dela que sai a nota escrita do grupo; a importação das devolutivas grava na
 * mesma entrega, para a tela do admin, o Excel e o aluno lerem o mesmo número.
 */
export const SQL_ENTREGA_PBL1_POR_GRUPO = `
  SELECT DISTINCT ON (g.id) g.id AS grupo_id, g.nome AS grupo_nome, t.nome AS turma_nome,
         a.id AS atividade_id, a.codigo_unico, e.id AS entrega_id,
         fb.id AS feedback_id, fb.nota_escrita
    FROM entregas e
    JOIN publicacoes pub ON pub.id = e.publicacao_id
    JOIN atividades_pbl a ON a.id = pub.atividade_id
    ${entregaGrupoTurmaJoins}
    LEFT JOIN LATERAL (
      SELECT f.id, f.nota_escrita FROM feedbacks f WHERE f.entrega_id = e.id ORDER BY f.id DESC LIMIT 1
    ) fb ON TRUE
   WHERE e.deletado_em IS NULL AND a.deletado_em IS NULL
     AND e.status IN ('ENVIADO', 'ATRASADO') AND g.id IS NOT NULL
     AND EXISTS (SELECT 1 FROM versoes_atividades va
                  JOIN arquivos_atividades aa ON aa.versao_atividade_id = va.id
                  JOIN arquivos ar ON ar.id = aa.arquivo_id
                 WHERE va.atividade_id = a.id AND va.numero_versao = a.versao_atual
                   AND ar.tipo_documento = 'PBL_1' AND ar.deletado_em IS NULL)
   ORDER BY g.id, e.data_envio DESC NULLS LAST, e.id DESC`;

export interface FiltrosNotasPbl {
  periodo?: string;
  cursoId?: number;
  turmaId?: number;
  grupoId?: number;
  grupoIds?: number[];
}

export async function carregarNotasPbl(filtros: FiltrosNotasPbl = {}): Promise<NotasPbl> {
  const condicoes: string[] = [];
  const params: (string | number | number[])[] = [];
  if (filtros.periodo) {
    condicoes.push('pl.nome = ?');
    params.push(filtros.periodo);
  }
  if (filtros.cursoId) {
    condicoes.push('t.curso_id = ?');
    params.push(filtros.cursoId);
  }
  if (filtros.turmaId) {
    condicoes.push('t.id = ?');
    params.push(filtros.turmaId);
  }
  if (filtros.grupoId) {
    condicoes.push('g.id = ?');
    params.push(filtros.grupoId);
  }
  if (filtros.grupoIds) {
    condicoes.push('g.id = ANY(?::int[])');
    params.push(filtros.grupoIds);
  }

  const [matriculas, entregas, avaliacoes, devolutivas] = await Promise.all([
    queryAsync<MatriculaPbl>(
      `SELECT u.id AS aluno_id, u.nome AS aluno_nome, u.email AS aluno_email,
              g.id AS grupo_id, g.nome AS grupo_nome, t.id AS turma_id, t.nome AS turma_nome,
              c.id AS curso_id, c.nome AS curso_nome, pl.nome AS periodo_nome
         FROM matriculas m
         JOIN grupos g ON g.id = m.grupo_id AND g.ativo = 1 AND g.deletado_em IS NULL
         JOIN turmas t ON t.id = g.turma_id AND t.ativo = 1 AND t.deletado_em IS NULL
         JOIN usuarios u ON u.id = m.usuario_id AND u.deletado_em IS NULL
         LEFT JOIN cursos c ON c.id = t.curso_id
         LEFT JOIN periodos_letivos pl ON pl.id = t.periodo_letivo_id
        WHERE m.ativo = 1 AND m.deletado_em IS NULL
          ${condicoes.map((c) => `AND ${c}`).join(' ')}`,
      params
    ),
    queryAsync<EntregaPbl>(SQL_ENTREGA_PBL1_POR_GRUPO),
    queryAsync<any>(`${SELECT_AVALIACAO} ORDER BY ab.dia NULLS LAST, ab.sala, ab.id`),
    queryAsync<DevolutivaPbl>(
      `SELECT DISTINCT ON (grupo_id) grupo_id, nota_escrita FROM devolutivas_pbl ORDER BY grupo_id, atualizado_em DESC, id DESC`
    )
  ]);

  return consolidarNotasPbl(
    matriculas,
    entregas,
    avaliacoes.map((a) => ({
      id: a.id,
      grupo_id: a.grupo_id,
      avaliador_nome: a.avaliador_nome,
      avaliador_email: a.avaliador_email,
      dia: a.dia,
      sala: a.sala,
      nota: notaDaAvaliacao(a),
      status: a.status,
      nao_contribuiram: a.nao_contribuiram
    })),
    devolutivas
  );
}
