import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronUp, FileSpreadsheet, Loader2 } from 'lucide-react';
import { apiRequest } from '../../services/api';
import { DevolutivaDoGrupo, type Devolutiva } from '../../components/DevolutivaPblEscrito';
import { formatarNota, rotuloStatusBanca } from '../../components/FormularioAvaliacaoBanca';
import { rotuloDiaBanca } from '../../constants/salasBanca';

type StatusEscrita = 'LANCADA' | 'NAO_AVALIADA' | 'SEM_ENTREGA';

interface NotaDoAluno {
  aluno_id: number;
  aluno_nome: string;
  escrita: number | null;
  banca: number | null;
  expo: number | null;
  total: number | null;
  ausente_banca: boolean;
  sem_nota_oficial: boolean;
}

interface GrupoDaBanca {
  grupo_id: number;
  grupo_nome: string;
  turma_id: number;
  turma_nome: string;
  curso_nome: string | null;
  periodo_nome: string | null;
  divulgado_em: string | null;
  /** PLANILHA_OFICIAL: notas da planilha da coordenação; SISTEMA: notas do grupo calculadas. */
  origem: 'SISTEMA' | 'PLANILHA_OFICIAL';
  minha_avaliacao: { nota: number; status: string; dia: string | null; sala: string | null };
  notas_grupo: {
    escrita: number | null;
    status_escrita: StatusEscrita;
    banca: number | null;
    avaliacoes_banca: number;
    total: number | null;
  };
  alunos: NotaDoAluno[];
  devolutiva: Devolutiva | null;
}

const SEM_ESCRITA: Record<StatusEscrita, string> = {
  LANCADA: 'Não lançada',
  NAO_AVALIADA: 'Não lançada',
  SEM_ENTREGA: 'Sem entrega'
};

const dataCurta = (iso: string) => new Date(iso).toLocaleDateString('pt-BR');

const CardGrupo: React.FC<{ g: GrupoDaBanca }> = ({ g }) => {
  const [verDevolutiva, setVerDevolutiva] = useState(false);
  const oficial = g.origem === 'PLANILHA_OFICIAL';
  const local = [g.minha_avaliacao.dia && rotuloDiaBanca(g.minha_avaliacao.dia), g.minha_avaliacao.sala].filter(Boolean).join(' · ');

  return (
    <div className="card" style={{ margin: 0 }}>
      <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
        <div>
          <h4 className="font-bold" style={{ fontSize: '1.05rem', margin: 0 }}>{g.grupo_nome}</h4>
          <p className="text-sm text-muted" style={{ margin: '0.2rem 0 0' }}>
            Sua nota na banca: <strong>{formatarNota(g.minha_avaliacao.nota)}</strong> ({rotuloStatusBanca(g.minha_avaliacao.status)})
            {local ? ` · ${local}` : ''}
          </p>
        </div>
        {g.divulgado_em ? (
          <span className="pill-tag pill-tag-green">Divulgado aos alunos em {dataCurta(g.divulgado_em)}</span>
        ) : (
          <span className="pill-tag pill-tag-amber">Ainda não divulgado aos alunos</span>
        )}
      </div>

      {!oficial && (
        <p className="text-sm mb-3" style={{ margin: '0 0 0.75rem' }}>
          PBL escrito:{' '}
          <strong>{g.notas_grupo.escrita == null ? SEM_ESCRITA[g.notas_grupo.status_escrita] : formatarNota(g.notas_grupo.escrita)}</strong>
          {' · '}Banca (média de {g.notas_grupo.avaliacoes_banca} {g.notas_grupo.avaliacoes_banca === 1 ? 'avaliação' : 'avaliações'}):{' '}
          <strong>{formatarNota(g.notas_grupo.banca)}</strong>
          {' · '}Total: <strong>{formatarNota(g.notas_grupo.total)}</strong>
        </p>
      )}

      {g.alunos.length === 0 ? (
        <p className="text-sm text-muted">Nenhum aluno matriculado neste grupo.</p>
      ) : (
        <div className="table-responsive mb-2">
          <table className="table">
            <thead>
              <tr>
                <th>Aluno</th>
                <th style={{ textAlign: 'right' }}>PBL escrito</th>
                <th style={{ textAlign: 'right' }}>Banca</th>
                {oficial && <th style={{ textAlign: 'right' }}>Expo UNIVC</th>}
                <th style={{ textAlign: 'right' }}>Nota final</th>
              </tr>
            </thead>
            <tbody>
              {g.alunos.map((a) => (
                <tr key={a.aluno_id}>
                  <td>
                    {a.aluno_nome}
                    {a.ausente_banca && <span className="pill-tag pill-tag-amber" style={{ marginLeft: '0.5rem' }}>Ausente na banca</span>}
                  </td>
                  {a.sem_nota_oficial ? (
                    <td colSpan={4} className="text-muted text-sm" style={{ textAlign: 'right' }}>Fora da planilha oficial</td>
                  ) : (
                    <>
                      <td style={{ textAlign: 'right' }}>{formatarNota(a.escrita)}</td>
                      <td style={{ textAlign: 'right' }}>{formatarNota(a.banca)}</td>
                      {oficial && <td style={{ textAlign: 'right' }}>{formatarNota(a.expo)}</td>}
                      <td style={{ textAlign: 'right' }}><strong>{formatarNota(a.total)}</strong></td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-xs text-muted mb-3">
        {oficial
          ? 'Notas oficiais da coordenação do PBL. Nota final = PBL escrito + banca + Expo UNIVC (máx. 2,50).'
          : 'Notas calculadas no sistema: PBL escrito + média das avaliações da banca. A Expo UNIVC (0,2) é lançada à parte.'}
      </p>

      {g.devolutiva ? (
        <>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setVerDevolutiva((v) => !v)}>
            {verDevolutiva ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            {verDevolutiva ? 'Ocultar devolutiva do PBL escrito' : 'Ver devolutiva do PBL escrito'}
          </button>
          {verDevolutiva && (
            <div style={{ marginTop: '0.75rem' }}>
              <DevolutivaDoGrupo devolutiva={g.devolutiva} grupo={g.grupo_nome} />
            </div>
          )}
        </>
      ) : (
        <p className="text-sm text-muted" style={{ margin: 0 }}>A devolutiva escrita deste grupo ainda não foi importada.</p>
      )}
    </div>
  );
};

export const NotasPblProfessorView: React.FC = () => {
  const [grupos, setGrupos] = useState<GrupoDaBanca[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState(false);
  const [turma, setTurma] = useState('');

  useEffect(() => {
    apiRequest<GrupoDaBanca[]>('/professor/notas-pbl')
      .then((r) => setGrupos(Array.isArray(r) ? r : []))
      .catch(() => setErro(true))
      .finally(() => setCarregando(false));
  }, []);

  const turmas = useMemo(() => {
    const vistas = new Map<number, { id: number; rotulo: string; grupos: GrupoDaBanca[] }>();
    for (const g of grupos) {
      if (!vistas.has(g.turma_id)) {
        vistas.set(g.turma_id, {
          id: g.turma_id,
          rotulo: [g.turma_nome, g.curso_nome, g.periodo_nome].filter(Boolean).join(' · '),
          grupos: []
        });
      }
      vistas.get(g.turma_id)!.grupos.push(g);
    }
    return [...vistas.values()];
  }, [grupos]);

  const visiveis = turma ? turmas.filter((t) => String(t.id) === turma) : turmas;

  return (
    <div>
      <div className="mb-4">
        <h2 style={{ fontSize: '1.4rem' }}>Notas dos grupos da sua banca</h2>
        <p className="text-muted text-sm">
          Notas e devolutiva do PBL escrito dos grupos que você avaliou na banca.
        </p>
      </div>

      {carregando ? (
        <div className="flex items-center gap-2 text-muted" style={{ padding: '2rem' }}>
          <Loader2 size={18} className="animate-spin" /> Carregando as notas...
        </div>
      ) : erro ? (
        <div className="card text-center py-8">
          <AlertTriangle size={36} className="text-muted mb-2" style={{ margin: '0 auto' }} />
          <h3 className="font-bold">Não foi possível carregar as notas</h3>
          <p className="text-muted text-sm">Tente novamente em instantes.</p>
        </div>
      ) : grupos.length === 0 ? (
        <div className="card text-center py-8">
          <FileSpreadsheet size={36} className="text-muted mb-2" style={{ margin: '0 auto' }} />
          <h3 className="font-bold">Nenhum grupo avaliado por você na banca</h3>
          <p className="text-muted text-sm mb-0">
            Os grupos aparecem aqui depois que sua avaliação de banca é vinculada ao seu cadastro.
            Se você avaliou e nada aparece, procure a coordenação do PBL.
          </p>
        </div>
      ) : (
        <>
          {turmas.length > 1 && (
            <div className="mb-4" style={{ maxWidth: 420 }}>
              <label className="form-label" htmlFor="filtro-turma">Turma</label>
              <select id="filtro-turma" className="form-control" value={turma} onChange={(e) => setTurma(e.target.value)}>
                <option value="">Todas as turmas ({turmas.length})</option>
                {turmas.map((t) => (
                  <option key={t.id} value={t.id}>{t.rotulo}</option>
                ))}
              </select>
            </div>
          )}
          <div style={{ display: 'grid', gap: '1.75rem' }}>
            {visiveis.map((t) => (
              <section key={t.id}>
                <h3 className="font-bold mb-3" style={{ fontSize: '1.15rem' }}>{t.rotulo}</h3>
                <div style={{ display: 'grid', gap: '1rem' }}>
                  {t.grupos.map((g) => (
                    <CardGrupo key={g.grupo_id} g={g} />
                  ))}
                </div>
              </section>
            ))}
          </div>
        </>
      )}
    </div>
  );
};
