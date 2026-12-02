import React, { useEffect, useMemo, useState } from 'react';
import { Eye, EyeOff, FileSpreadsheet, Filter, Loader2, Search, Users } from 'lucide-react';
import { apiRequest, baixarRelatorioAutenticado } from '../../services/api';
import { useToast } from '../../context/ToastContext';
import { formatarNota } from '../../components/FormularioAvaliacaoBanca';
import { ImportarNotasOficiais } from '../../components/ImportarNotasOficiais';

type StatusEscrita = 'LANCADA' | 'NAO_AVALIADA' | 'SEM_ENTREGA';

interface LinhaAlunoPbl {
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
  nota_escrita: number | null;
  status_escrita: StatusEscrita;
  nota_banca: number | null;
  avaliacoes_banca: number;
  nota_total: number | null;
  nao_contribuiram: string;
  pendencias: string[];
}

interface NotasPbl {
  alunos: LinhaAlunoPbl[];
}

interface DivulgacaoPeriodo {
  periodo_letivo_id: number;
  periodo_nome: string;
  divulgado_em: string | null;
  divulgado_por_nome: string | null;
}

const ROTULO_ESCRITA: Record<StatusEscrita, string> = {
  LANCADA: 'Lançada',
  NAO_AVALIADA: 'Não avaliada',
  SEM_ENTREGA: 'Sem entrega'
};

type FiltroPendencia =
  | ''
  | 'Sem banca'
  | 'Escrita não lançada'
  | 'Sem entrega do PBL escrito'
  | 'Devolutiva diverge da nota lançada'
  | 'nenhuma';

const ord = <T,>(m: Map<number, T>, nome: (v: T) => string) =>
  Array.from(m.entries()).sort((x, y) => nome(x[1]).localeCompare(nome(y[1]), 'pt-BR', { numeric: true }));

export const NotasPblAdminView: React.FC = () => {
  const { showToast } = useToast();
  const [linhas, setLinhas] = useState<LinhaAlunoPbl[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [exportando, setExportando] = useState(false);
  const [periodo, setPeriodo] = useState('');
  const [cursoId, setCursoId] = useState<number | ''>('');
  const [turmaId, setTurmaId] = useState<number | ''>('');
  const [grupoId, setGrupoId] = useState<number | ''>('');
  const [pendencia, setPendencia] = useState<FiltroPendencia>('');
  const [busca, setBusca] = useState('');
  const [divulgacoes, setDivulgacoes] = useState<DivulgacaoPeriodo[]>([]);
  const [salvandoDivulgacao, setSalvandoDivulgacao] = useState(false);

  useEffect(() => {
    apiRequest<DivulgacaoPeriodo[]>('/notas-pbl/divulgacao')
      .then((r) => setDivulgacoes(Array.isArray(r) ? r : []))
      .catch(() => setDivulgacoes([]));
  }, []);

  useEffect(() => {
    apiRequest<NotasPbl>('/notas-pbl')
      .then((r) => {
        const alunos = Array.isArray(r?.alunos) ? r.alunos : [];
        setLinhas(alunos);
        const periodos = Array.from(new Set(alunos.map((a) => a.periodo_nome).filter(Boolean) as string[])).sort();
        if (periodos.length) setPeriodo(periodos[periodos.length - 1]);
      })
      .catch((err) => showToast(err.message || 'Erro ao carregar as notas do PBL.', 'error'))
      .finally(() => setCarregando(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const opcoes = useMemo(() => {
    const periodos = new Set<string>();
    const cursos = new Map<number, string>();
    const turmas = new Map<number, string>();
    const grupos = new Map<number, string>();
    linhas.forEach((a) => {
      if (a.periodo_nome) periodos.add(a.periodo_nome);
      if (periodo && a.periodo_nome !== periodo) return;
      if (a.curso_id != null) cursos.set(a.curso_id, a.curso_nome ?? `Curso ${a.curso_id}`);
      if (cursoId !== '' && a.curso_id !== cursoId) return;
      turmas.set(a.turma_id, a.turma_nome);
      if (turmaId !== '' && a.turma_id !== turmaId) return;
      grupos.set(a.grupo_id, a.grupo_nome);
    });
    return {
      periodos: Array.from(periodos).sort().reverse(),
      cursos: ord(cursos, (v) => v),
      turmas: ord(turmas, (v) => v),
      grupos: ord(grupos, (v) => v)
    };
  }, [linhas, periodo, cursoId, turmaId]);

  const termo = busca.trim().toLocaleLowerCase('pt-BR');
  const filtradas = linhas.filter(
    (a) =>
      (!periodo || a.periodo_nome === periodo) &&
      (cursoId === '' || a.curso_id === cursoId) &&
      (turmaId === '' || a.turma_id === turmaId) &&
      (grupoId === '' || a.grupo_id === grupoId) &&
      (pendencia === '' ||
        (pendencia === 'nenhuma' ? a.pendencias.length === 0 : a.pendencias.includes(pendencia))) &&
      (!termo ||
        [a.aluno_nome, a.aluno_email, a.grupo_nome].some((v) => (v ?? '').toLocaleLowerCase('pt-BR').includes(termo)))
  );

  const resumo = useMemo(() => {
    const grupos = new Map<number, LinhaAlunoPbl>();
    filtradas.forEach((a) => grupos.set(a.grupo_id, a));
    const g = Array.from(grupos.values());
    return {
      alunos: filtradas.length,
      grupos: g.length,
      semBanca: g.filter((x) => x.pendencias.includes('Sem banca')).length,
      semEscrita: g.filter((x) => x.status_escrita !== 'LANCADA').length
    };
  }, [filtradas]);

  const exportar = () => {
    const params = new URLSearchParams();
    if (periodo) params.set('periodo', periodo);
    if (cursoId !== '') params.set('cursoId', String(cursoId));
    if (turmaId !== '') params.set('turmaId', String(turmaId));
    if (grupoId !== '') params.set('grupoId', String(grupoId));
    const qs = params.toString();
    setExportando(true);
    baixarRelatorioAutenticado(
      `/notas-pbl/export.xlsx${qs ? `?${qs}` : ''}`,
      `notas-pbl-${new Date().toISOString().slice(0, 10)}.xlsx`
    )
      .then(() => showToast('Planilha exportada.', 'success'))
      .catch((err: Error) => showToast(err.message || 'Erro ao exportar a planilha.', 'error'))
      .finally(() => setExportando(false));
  };

  const divulgacao = divulgacoes.find((d) => d.periodo_nome === periodo);

  const alternarDivulgacao = () => {
    if (!divulgacao) return;
    const divulgar = !divulgacao.divulgado_em;
    const pergunta = divulgar
      ? `Divulgar aos alunos as notas e as devolutivas do PBL ${divulgacao.periodo_nome}? Cada aluno passa a ver em "Minhas Notas" as próprias notas (as da planilha oficial, quando importada) e a devolutiva do grupo.`
      : `Suspender a divulgação das notas do PBL ${divulgacao.periodo_nome}? Os alunos deixam de ver as notas até uma nova divulgação.`;
    if (!window.confirm(pergunta)) return;
    setSalvandoDivulgacao(true);
    apiRequest<DivulgacaoPeriodo[]>(`/notas-pbl/divulgacao/${divulgacao.periodo_letivo_id}`, {
      method: 'PUT',
      body: JSON.stringify({ divulgar })
    })
      .then((r) => {
        if (Array.isArray(r)) setDivulgacoes(r);
        showToast(divulgar ? 'Notas divulgadas aos alunos.' : 'Divulgação suspensa.', 'success');
      })
      .catch((err: Error) => showToast(err.message || 'Erro ao salvar a divulgação.', 'error'))
      .finally(() => setSalvandoDivulgacao(false));
  };

  if (carregando) {
    return (
      <div className="flex items-center gap-2 text-muted" style={{ padding: '2rem' }}>
        <Loader2 size={18} className="animate-spin" /> Carregando as notas do PBL...
      </div>
    );
  }

  const selectStyle = { minWidth: '160px', flex: 1 };

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 style={{ fontSize: '1.4rem' }}>Notas do PBL</h2>
          <p className="text-muted text-sm">
            PBL escrito (nota lançada na entrega do PBL 1) e PBL oral (média das avaliações da banca), por aluno.
          </p>
        </div>
        <button type="button" className="btn btn-primary btn-sm" onClick={exportar} disabled={exportando || !linhas.length}>
          {exportando ? <Loader2 size={14} className="animate-spin" /> : <FileSpreadsheet size={14} />} Exportar Excel
        </button>
      </div>

      <div className="card mb-4" style={{ padding: '0.85rem 1rem' }}>
        <div className="flex flex-wrap items-center gap-3">
          <Filter size={18} className="text-muted" />
          <select className="form-control" style={selectStyle} value={periodo}
            onChange={(e) => {
              setPeriodo(e.target.value);
              setCursoId('');
              setTurmaId('');
              setGrupoId('');
            }}>
            <option value="">Todos os períodos</option>
            {opcoes.periodos.map((p) => (
              <option key={p} value={p}>{p}</option>
            ))}
          </select>
          <select className="form-control" style={selectStyle} value={cursoId}
            onChange={(e) => {
              setCursoId(e.target.value ? Number(e.target.value) : '');
              setTurmaId('');
              setGrupoId('');
            }}>
            <option value="">Todos os cursos</option>
            {opcoes.cursos.map(([id, nome]) => (
              <option key={id} value={id}>{nome}</option>
            ))}
          </select>
          <select className="form-control" style={selectStyle} value={turmaId}
            onChange={(e) => {
              setTurmaId(e.target.value ? Number(e.target.value) : '');
              setGrupoId('');
            }}>
            <option value="">Todas as turmas</option>
            {opcoes.turmas.map(([id, nome]) => (
              <option key={id} value={id}>{nome}</option>
            ))}
          </select>
          <select className="form-control" style={selectStyle} value={grupoId}
            onChange={(e) => setGrupoId(e.target.value ? Number(e.target.value) : '')}>
            <option value="">Todos os grupos</option>
            {opcoes.grupos.map(([id, nome]) => (
              <option key={id} value={id}>{nome}</option>
            ))}
          </select>
          <select className="form-control" style={selectStyle} value={pendencia}
            onChange={(e) => setPendencia(e.target.value as FiltroPendencia)}>
            <option value="">Todas as situações</option>
            <option value="Sem banca">Sem banca</option>
            <option value="Escrita não lançada">Escrita não lançada</option>
            <option value="Sem entrega do PBL escrito">Sem entrega do PBL escrito</option>
            <option value="Devolutiva diverge da nota lançada">Devolutiva diverge da nota lançada</option>
            <option value="nenhuma">Sem pendência</option>
          </select>
          <div className="flex items-center gap-2" style={{ minWidth: '220px', flex: 2 }}>
            <Search size={16} className="text-muted" />
            <input className="form-control" placeholder="Buscar aluno, e-mail ou grupo" value={busca}
              onChange={(e) => setBusca(e.target.value)} />
          </div>
        </div>
      </div>

      {divulgacao && (
        <div
          className="card mb-4 flex flex-wrap items-center justify-between gap-3"
          style={{ padding: '0.85rem 1rem', borderLeft: `4px solid ${divulgacao.divulgado_em ? 'var(--success)' : 'var(--warning)'}` }}
        >
          <div className="text-sm">
            {divulgacao.divulgado_em ? (
              <>
                <strong>Notas de {divulgacao.periodo_nome} divulgadas aos alunos</strong> em{' '}
                {new Date(divulgacao.divulgado_em).toLocaleString('pt-BR')}
                {divulgacao.divulgado_por_nome ? ` por ${divulgacao.divulgado_por_nome}` : ''}. Cada aluno vê as próprias notas
                e a devolutiva do grupo em "Minhas Notas".
              </>
            ) : (
              <>
                <strong>Notas de {divulgacao.periodo_nome} ainda não divulgadas.</strong> Os alunos só veem as notas e as
                devolutivas depois da divulgação. Confira as pendências antes.
              </>
            )}
          </div>
          <button
            type="button"
            className={divulgacao.divulgado_em ? 'btn btn-secondary btn-sm' : 'btn btn-primary btn-sm'}
            onClick={alternarDivulgacao}
            disabled={salvandoDivulgacao}
          >
            {salvandoDivulgacao ? <Loader2 size={14} className="animate-spin" /> : divulgacao.divulgado_em ? <EyeOff size={14} /> : <Eye size={14} />}{' '}
            {divulgacao.divulgado_em ? 'Suspender divulgação' : 'Divulgar aos alunos'}
          </button>
        </div>
      )}

      <ImportarNotasOficiais />

      <p className="text-muted text-sm mb-2">
        <Users size={14} style={{ display: 'inline', verticalAlign: 'text-bottom' }} /> {resumo.alunos} alunos ·{' '}
        {resumo.grupos} grupos · <strong>{resumo.semBanca}</strong> grupos sem banca ·{' '}
        <strong>{resumo.semEscrita}</strong> grupos sem escrita lançada. O Excel exporta o período, o curso, a turma e o
        grupo selecionados (a busca e a situação filtram só a tela), com as abas por aluno, por grupo e as avaliações
        da banca.
      </p>

      {filtradas.length === 0 ? (
        <div className="card text-center py-8">
          <FileSpreadsheet size={36} className="text-muted mb-2" style={{ margin: '0 auto' }} />
          <h3 className="font-bold">Nenhum aluno para os filtros escolhidos</h3>
        </div>
      ) : (
        <div className="table-responsive">
          <table className="table">
            <thead>
              <tr>
                <th>Turma</th>
                <th>Grupo</th>
                <th>Aluno</th>
                <th>Escrita (0–1,0)</th>
                <th>Banca (0–1,3)</th>
                <th>Total</th>
                <th>Pendências</th>
              </tr>
            </thead>
            <tbody>
              {filtradas.map((a) => (
                <tr key={`${a.aluno_id}-${a.grupo_id}`}>
                  <td>{a.turma_nome}</td>
                  <td><strong>{a.grupo_nome}</strong></td>
                  <td>
                    {a.aluno_nome}
                    <span className="text-muted text-sm" style={{ display: 'block' }}>{a.aluno_email}</span>
                  </td>
                  <td>
                    {formatarNota(a.nota_escrita)}
                    {a.status_escrita !== 'LANCADA' && (
                      <span className="text-muted text-sm" style={{ display: 'block' }}>{ROTULO_ESCRITA[a.status_escrita]}</span>
                    )}
                  </td>
                  <td>
                    {formatarNota(a.nota_banca)}
                    {a.avaliacoes_banca > 0 && (
                      <span className="text-muted text-sm" style={{ display: 'block' }}>
                        {a.avaliacoes_banca} {a.avaliacoes_banca === 1 ? 'avaliação' : 'avaliações'}
                      </span>
                    )}
                  </td>
                  <td><strong>{formatarNota(a.nota_total)}</strong></td>
                  <td className="text-sm">
                    {a.pendencias.length ? a.pendencias.join(', ') : <span className="text-muted">—</span>}
                    {a.nao_contribuiram && (
                      <span className="text-muted" style={{ display: 'block' }}>Não contribuíram: {a.nao_contribuiram}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <p className="text-muted text-sm mt-3">
        Total = escrita + média da banca. A presença na Expo UNIVC (0,2 do PBL oral) não é registrada no sistema e não
        está incluída. A nota de cada avaliação da banca é a nota final do avaliador ou, sem ela, a calculada pelos
        critérios do manual. "Não contribuíram" é o texto da banca e não altera nenhuma nota.
      </p>
    </div>
  );
};
