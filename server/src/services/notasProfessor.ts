import { queryAsync } from '../config/db';
import { avaliacoesComProfessor, notaDaAvaliacao } from '../controllers/avaliacaoBancaController';
import type { DevolutivaSalva } from './notasAluno';
import { carregarNotasPbl, type LinhaGrupoPbl, type StatusEscrita } from './notasPbl';

/**
 * Tela "Notas da Banca" do professor: só os grupos em que ele avaliou na banca
 * (vínculo confirmado, como em "Minhas Notas da Banca"), com as notas dos alunos
 * e a devolutiva do PBL escrito. O professor vê antes da divulgação aos alunos.
 * A observação e o texto da ausência da planilha oficial ficam com a coordenação.
 */

export interface GrupoDaBanca {
  grupo_id: number;
  grupo_nome: string;
  turma_id: number;
  turma_nome: string;
  curso_nome: string | null;
  periodo_letivo_id: number | null;
  periodo_nome: string | null;
  divulgado_em: string | null;
}

export interface MembroDoGrupo {
  grupo_id: number;
  aluno_id: number;
  aluno_nome: string;
}

export interface LinhaOficialDoGrupo {
  turma_id: number;
  usuario_id: number;
  grupo_id: number | null;
  aluno_nome: string;
  nota_escrita: number | null;
  nota_banca: number | null;
  nota_expo: number | null;
  nota_total: number | null;
  ausente_banca: boolean;
}

export interface MinhaAvaliacaoBanca {
  grupo_id: number;
  nota: number;
  status: string;
  dia: string | null;
  sala: string | null;
}

export interface NotaDoAlunoParaProfessor {
  aluno_id: number;
  aluno_nome: string;
  escrita: number | null;
  banca: number | null;
  expo: number | null;
  total: number | null;
  ausente_banca: boolean;
  /** O período tem planilha oficial, mas o aluno não está nela. */
  sem_nota_oficial: boolean;
}

export interface NotasDoGrupoParaProfessor extends GrupoDaBanca {
  /** SISTEMA: notas do grupo calculadas no sistema; PLANILHA_OFICIAL: linhas da planilha da coordenação. */
  origem: 'SISTEMA' | 'PLANILHA_OFICIAL';
  minha_avaliacao: Omit<MinhaAvaliacaoBanca, 'grupo_id'>;
  notas_grupo: {
    escrita: number | null;
    status_escrita: StatusEscrita;
    banca: number | null;
    avaliacoes_banca: number;
    total: number | null;
  };
  alunos: NotaDoAlunoParaProfessor[];
  devolutiva: Omit<DevolutivaSalva, 'grupo_id'> | null;
}

const comparar = (a: string, b: string) => a.localeCompare(b, 'pt-BR', { numeric: true, sensitivity: 'base' });

export function montarNotasDoProfessor(entrada: {
  grupos: GrupoDaBanca[];
  minhas: MinhaAvaliacaoBanca[];
  membros: MembroDoGrupo[];
  linhasSistema: LinhaGrupoPbl[];
  oficiais: LinhaOficialDoGrupo[];
  periodosComPlanilha: Set<number>;
  devolutivas: DevolutivaSalva[];
}): NotasDoGrupoParaProfessor[] {
  const minhaDoGrupo = new Map(entrada.minhas.map((m) => [m.grupo_id, m]));
  const sistemaDoGrupo = new Map(entrada.linhasSistema.map((l) => [l.grupo_id, l]));
  const devolutivaDoGrupo = new Map(entrada.devolutivas.map((d) => [d.grupo_id, d]));

  return entrada.grupos
    .filter((g) => minhaDoGrupo.has(g.grupo_id))
    .map((g) => {
      const { grupo_id: _g, ...minha } = minhaDoGrupo.get(g.grupo_id)!;
      const sistema = sistemaDoGrupo.get(g.grupo_id);
      const notas_grupo = {
        escrita: sistema?.nota_escrita ?? null,
        status_escrita: sistema?.status_escrita ?? ('SEM_ENTREGA' as StatusEscrita),
        banca: sistema?.nota_banca ?? null,
        avaliacoes_banca: sistema?.avaliacoes_banca ?? 0,
        total: sistema?.nota_total ?? null
      };
      const membros = entrada.membros.filter((m) => m.grupo_id === g.grupo_id);
      const oficial = g.periodo_letivo_id != null && entrada.periodosComPlanilha.has(g.periodo_letivo_id);

      let alunos: NotaDoAlunoParaProfessor[];
      if (oficial) {
        const daTurma = entrada.oficiais.filter((o) => o.turma_id === g.turma_id);
        const idsMembros = new Set(membros.map((m) => m.aluno_id));
        alunos = membros.map((m) => {
          const linha = daTurma.find((o) => o.usuario_id === m.aluno_id);
          return {
            aluno_id: m.aluno_id,
            aluno_nome: m.aluno_nome,
            escrita: linha?.nota_escrita ?? null,
            banca: linha?.nota_banca ?? null,
            expo: linha?.nota_expo ?? null,
            total: linha?.nota_total ?? null,
            ausente_banca: Boolean(linha?.ausente_banca),
            sem_nota_oficial: !linha
          };
        });
        // Quem está no grupo pela planilha, mas não tem mais matrícula ativa nele.
        daTurma
          .filter((o) => o.grupo_id === g.grupo_id && !idsMembros.has(o.usuario_id))
          .forEach((o) =>
            alunos.push({
              aluno_id: o.usuario_id,
              aluno_nome: o.aluno_nome,
              escrita: o.nota_escrita,
              banca: o.nota_banca,
              expo: o.nota_expo,
              total: o.nota_total,
              ausente_banca: Boolean(o.ausente_banca),
              sem_nota_oficial: false
            })
          );
      } else {
        alunos = membros.map((m) => ({
          aluno_id: m.aluno_id,
          aluno_nome: m.aluno_nome,
          escrita: notas_grupo.escrita,
          banca: notas_grupo.banca,
          expo: null,
          total: notas_grupo.total,
          ausente_banca: false,
          sem_nota_oficial: false
        }));
      }
      alunos.sort((a, b) => comparar(a.aluno_nome, b.aluno_nome));

      const salva = devolutivaDoGrupo.get(g.grupo_id);
      let devolutiva: NotasDoGrupoParaProfessor['devolutiva'] = null;
      if (salva) {
        const { grupo_id: _d, ...conteudo } = salva;
        devolutiva = conteudo;
      }

      return {
        ...g,
        origem: oficial ? ('PLANILHA_OFICIAL' as const) : ('SISTEMA' as const),
        minha_avaliacao: minha,
        notas_grupo,
        alunos,
        devolutiva
      };
    })
    .sort(
      (a, b) =>
        comparar(b.periodo_nome ?? '', a.periodo_nome ?? '') ||
        comparar(a.turma_nome, b.turma_nome) ||
        comparar(a.grupo_nome, b.grupo_nome)
    );
}

const instante = (v: unknown) => (v == null ? 0 : new Date(v as string | Date).getTime() || 0);

export async function carregarNotasDoProfessor(professorId: number): Promise<NotasDoGrupoParaProfessor[]> {
  // Se ele avaliou o mesmo grupo mais de uma vez (reenvio pelo link público), vale a mais recente.
  const maisRecente = new Map<number, any>();
  for (const a of await avaliacoesComProfessor(professorId)) {
    const atual = maisRecente.get(a.grupo_id);
    if (!atual || instante(a.atualizado_em) > instante(atual.atualizado_em)) maisRecente.set(a.grupo_id, a);
  }
  const minhas: MinhaAvaliacaoBanca[] = [...maisRecente.values()].map((a) => ({
    grupo_id: a.grupo_id,
    nota: notaDaAvaliacao(a),
    status: a.status,
    dia: a.dia ?? null,
    sala: a.sala ?? null
  }));
  const grupoIds = [...maisRecente.keys()];
  if (!grupoIds.length) return [];

  const [grupos, membros, notasSistema, devolutivas] = await Promise.all([
    queryAsync<GrupoDaBanca>(
      `SELECT g.id AS grupo_id, g.nome AS grupo_nome, t.id AS turma_id, t.nome AS turma_nome,
              c.nome AS curso_nome, t.periodo_letivo_id, pl.nome AS periodo_nome, d.divulgado_em
         FROM grupos g
         JOIN turmas t ON t.id = g.turma_id
         LEFT JOIN cursos c ON c.id = t.curso_id
         LEFT JOIN periodos_letivos pl ON pl.id = t.periodo_letivo_id
         LEFT JOIN divulgacao_notas_pbl d ON d.periodo_letivo_id = t.periodo_letivo_id
        WHERE g.id = ANY(?::int[])
          AND g.ativo = 1 AND g.deletado_em IS NULL AND t.ativo = 1 AND t.deletado_em IS NULL`,
      [grupoIds]
    ),
    queryAsync<MembroDoGrupo>(
      `SELECT DISTINCT m.grupo_id, u.id AS aluno_id, u.nome AS aluno_nome
         FROM matriculas m
         JOIN usuarios u ON u.id = m.usuario_id AND u.deletado_em IS NULL
        WHERE m.grupo_id = ANY(?::int[]) AND m.ativo = 1 AND m.deletado_em IS NULL`,
      [grupoIds]
    ),
    carregarNotasPbl({ grupoIds }),
    queryAsync<DevolutivaSalva>(
      `SELECT DISTINCT ON (grupo_id) grupo_id, arquivo_id, nota_escrita, nota_antes_desconto, desconto, criterios,
              parecer, justificativa, itens, pontos_fortes, pontos_melhorar, arquivo_avaliado, data_envio_texto
         FROM devolutivas_pbl
        WHERE grupo_id = ANY(?::int[])
        ORDER BY grupo_id, atualizado_em DESC, id DESC`,
      [grupoIds]
    )
  ]);

  const turmaIds = [...new Set(grupos.map((g) => g.turma_id))];
  const periodos = [...new Set(grupos.map((g) => g.periodo_letivo_id).filter((p): p is number => p != null))];
  const [oficiais, comPlanilha] = await Promise.all([
    turmaIds.length
      ? queryAsync<LinhaOficialDoGrupo>(
          `SELECT turma_id, usuario_id, grupo_id, aluno_nome, nota_escrita, nota_banca, nota_expo, nota_total, ausente_banca
             FROM notas_pbl_oficiais
            WHERE turma_id = ANY(?::int[])`,
          [turmaIds]
        )
      : [],
    periodos.length
      ? queryAsync<{ periodo_letivo_id: number }>(
          `SELECT DISTINCT periodo_letivo_id FROM notas_pbl_oficiais WHERE periodo_letivo_id = ANY(?::int[])`,
          [periodos]
        )
      : []
  ]);

  return montarNotasDoProfessor({
    grupos,
    minhas,
    membros,
    linhasSistema: notasSistema.grupos,
    oficiais,
    periodosComPlanilha: new Set(comPlanilha.map((r) => r.periodo_letivo_id)),
    devolutivas
  });
}

/** O PDF da devolutiva só é liberado ao professor que avaliou o grupo na banca. */
export async function professorPodeBaixarDevolutiva(professorId: number, arquivoId: number): Promise<boolean> {
  const grupoIds = [...new Set((await avaliacoesComProfessor(professorId)).map((a: any) => a.grupo_id))];
  if (!grupoIds.length) return false;
  const [linha] = await queryAsync<{ ok: number }>(
    `SELECT 1 AS ok FROM devolutivas_pbl WHERE arquivo_id = ? AND grupo_id = ANY(?::int[]) LIMIT 1`,
    [arquivoId, grupoIds]
  );
  return Boolean(linha);
}
