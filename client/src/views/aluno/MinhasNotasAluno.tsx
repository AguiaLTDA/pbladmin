import React, { useEffect, useState } from 'react';
import { AlertTriangle, Award, Loader2, Lock } from 'lucide-react';
import { apiRequest } from '../../services/api';
import { DevolutivaDoGrupo, type Devolutiva } from '../../components/DevolutivaPblEscrito';
import { formatarNota } from '../../components/FormularioAvaliacaoBanca';

type StatusEscrita = 'LANCADA' | 'NAO_AVALIADA' | 'SEM_ENTREGA';

interface NotasDoGrupo {
  chave: string;
  grupo_id: number | null;
  grupo_nome: string;
  turma_nome: string;
  periodo_nome: string | null;
  divulgado: boolean;
  /** PLANILHA_OFICIAL: a linha do aluno na planilha da coordenação; SISTEMA: notas do grupo calculadas. */
  origem: 'SISTEMA' | 'PLANILHA_OFICIAL';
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
  devolutiva: Devolutiva | null;
}

const SEM_ESCRITA: Record<StatusEscrita, string> = {
  LANCADA: 'Não lançada',
  NAO_AVALIADA: 'Não lançada',
  SEM_ENTREGA: 'Sem entrega'
};

const Nota: React.FC<{ rotulo: string; valor: number | null; maximo: string; vazio: string; destaque?: boolean }> = ({
  rotulo,
  valor,
  maximo,
  vazio,
  destaque
}) => (
  <div
    className="card"
    style={{
      padding: '1rem 1.1rem',
      margin: 0,
      background: destaque ? 'var(--primary-light)' : undefined,
      borderColor: destaque ? 'var(--primary)' : undefined
    }}
  >
    <div className="text-xs text-muted font-bold" style={{ textTransform: 'uppercase', letterSpacing: '0.04em' }}>
      {rotulo}
    </div>
    {valor == null ? (
      <div className="text-muted" style={{ fontSize: '1.05rem', marginTop: '0.35rem' }}>{vazio}</div>
    ) : (
      <div style={{ fontSize: destaque ? '1.75rem' : '1.5rem', fontWeight: 700, color: 'var(--primary)', marginTop: '0.2rem' }}>
        {formatarNota(valor)} <span className="text-sm text-muted" style={{ fontWeight: 500 }}>/ {maximo}</span>
      </div>
    )}
  </div>
);

export const MinhasNotasAlunoView: React.FC = () => {
  const [grupos, setGrupos] = useState<NotasDoGrupo[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState(false);

  useEffect(() => {
    apiRequest<NotasDoGrupo[]>('/aluno/notas-pbl')
      .then((r) => setGrupos(Array.isArray(r) ? r : []))
      .catch(() => setErro(true))
      .finally(() => setCarregando(false));
  }, []);

  if (carregando) {
    return (
      <div className="flex items-center gap-2 text-muted" style={{ padding: '2rem' }}>
        <Loader2 size={18} className="animate-spin" /> Carregando suas notas...
      </div>
    );
  }

  return (
    <div>
      <div className="mb-4">
        <h2 style={{ fontSize: '1.4rem' }}>Minhas notas</h2>
        <p className="text-muted text-sm">
          Suas notas do PBL e a devolutiva escrita do seu grupo.
        </p>
      </div>

      {erro ? (
        <div className="card text-center py-8">
          <AlertTriangle size={36} className="text-muted mb-2" style={{ margin: '0 auto' }} />
          <h3 className="font-bold">Não foi possível carregar suas notas</h3>
          <p className="text-muted text-sm">Tente novamente em instantes.</p>
        </div>
      ) : grupos.length === 0 ? (
        <div className="card text-center py-8">
          <Award size={36} className="text-muted mb-2" style={{ margin: '0 auto' }} />
          <h3 className="font-bold">Você ainda não está em um grupo PBL</h3>
          <p className="text-muted text-sm">As notas do PBL são lançadas por grupo.</p>
        </div>
      ) : (
        <div style={{ display: 'grid', gap: '1.5rem' }}>
          {grupos.map((g) => (
            <section key={g.chave}>
              <h3 className="font-bold mb-1" style={{ fontSize: '1.1rem' }}>{g.grupo_nome}</h3>
              <p className="text-sm text-muted mb-3">
                {[g.turma_nome, g.periodo_nome].filter(Boolean).join(' · ')}
              </p>

              {!g.divulgado || !g.notas ? (
                <div className="card flex items-start gap-3" style={{ margin: 0 }}>
                  <Lock size={20} className="text-muted" style={{ flexShrink: 0, marginTop: '0.15rem' }} />
                  <div>
                    <strong>As notas ainda não foram divulgadas</strong>
                    <p className="text-sm text-muted" style={{ margin: '0.3rem 0 0' }}>
                      Quando a coordenação divulgar, suas notas do PBL e a devolutiva do grupo aparecem aqui.
                    </p>
                  </div>
                </div>
              ) : g.sem_nota_oficial || !g.notas ? (
                <div className="card flex items-start gap-3" style={{ margin: 0 }}>
                  <AlertTriangle size={20} className="text-muted" style={{ flexShrink: 0, marginTop: '0.15rem' }} />
                  <div>
                    <strong>Sua nota não consta na planilha oficial deste período</strong>
                    <p className="text-sm text-muted" style={{ margin: '0.3rem 0 0' }}>
                      Procure a coordenação do PBL para conferir o seu lançamento.
                    </p>
                  </div>
                </div>
              ) : g.origem === 'PLANILHA_OFICIAL' ? (
                <>
                  <div className="mb-2" style={{ display: 'grid', gap: '0.75rem', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
                    <Nota rotulo="PBL escrito" valor={g.notas.escrita} maximo="1,00" vazio="Não lançada" />
                    <Nota rotulo="PBL oral (banca)" valor={g.notas.oral} maximo="1,30" vazio="Não lançada" />
                    <Nota rotulo="Expo UNIVC" valor={g.notas.expo} maximo="0,20" vazio="Não lançada" />
                    <Nota rotulo="Nota final" valor={g.notas.total} maximo="2,50" vazio="Não lançada" destaque />
                  </div>
                  <p className="text-xs text-muted mb-4">
                    Notas oficiais da coordenação do PBL. Nota final = PBL escrito + banca + Expo UNIVC (presença = 0,2).
                    {g.notas.ausente_banca ? ' A coordenação registrou sua ausência na banca.' : ''}
                  </p>
                  {g.devolutiva ? (
                    <DevolutivaDoGrupo devolutiva={g.devolutiva} grupo={g.grupo_nome} />
                  ) : (
                    <p className="text-sm text-muted">A devolutiva escrita deste grupo não está disponível.</p>
                  )}
                </>
              ) : (
                <>
                  <div className="mb-2" style={{ display: 'grid', gap: '0.75rem', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))' }}>
                    <Nota rotulo="PBL escrito" valor={g.notas.escrita} maximo="1,00" vazio={SEM_ESCRITA[g.notas.status_escrita]} />
                    <Nota rotulo="PBL oral (banca)" valor={g.notas.oral} maximo="1,30" vazio="Sem avaliação da banca" />
                    <Nota rotulo="Nota final" valor={g.notas.total} maximo="2,30" vazio="—" destaque />
                  </div>
                  <p className="text-xs text-muted mb-4">
                    Nota final = PBL escrito + média das avaliações da banca. A presença na Expo UNIVC (0,2) é lançada à parte.
                  </p>
                  {g.devolutiva ? (
                    <DevolutivaDoGrupo devolutiva={g.devolutiva} grupo={g.grupo_nome} />
                  ) : (
                    <p className="text-sm text-muted">A devolutiva escrita deste grupo não está disponível.</p>
                  )}
                </>
              )}
            </section>
          ))}
        </div>
      )}
    </div>
  );
};
