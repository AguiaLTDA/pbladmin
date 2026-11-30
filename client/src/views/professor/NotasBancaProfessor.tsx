import React, { useEffect, useMemo, useState } from 'react';
import { ClipboardCheck, Loader2 } from 'lucide-react';
import { apiRequest } from '../../services/api';
import { useToast } from '../../context/ToastContext';
import {
  AvaliacaoBanca,
  CRITERIOS_BANCA,
  formatarNota,
  notaBanca,
  rotuloStatusBanca
} from '../../components/FormularioAvaliacaoBanca';
import { rotuloDiaBanca } from '../../constants/salasBanca';

export type VinculoProfessorBanca = 'login' | 'email' | 'nome' | 'nome_parcial';

export type AvaliacaoBancaComProfessor = AvaliacaoBanca & {
  professor_id: number | null;
  professor_nome: string | null;
  professor_email: string | null;
  vinculo: VinculoProfessorBanca | null;
  vinculo_confirmado?: boolean;
};

export const ROTULO_VINCULO: Record<VinculoProfessorBanca, string> = {
  login: 'logado na plataforma',
  email: 'pelo e-mail cadastrado',
  nome: 'pelo nome (e-mail pessoal)',
  nome_parcial: 'pelo nome aproximado (e-mail pessoal)'
};

export const notaDaAvaliacao = (a: AvaliacaoBanca) => (a.nota_final != null ? a.nota_final : notaBanca(a));
export const rotuloBanca = (a: Pick<AvaliacaoBanca, 'dia' | 'sala'>) =>
  `${rotuloDiaBanca(a.dia)} · ${a.sala ?? 'Outra sala'}`;

/** Critérios, comentários e origem de uma avaliação (linha expandida das tabelas). */
export const DetalheAvaliacaoBanca: React.FC<{ a: AvaliacaoBancaComProfessor | AvaliacaoBanca }> = ({ a }) => (
  <div className="text-sm" style={{ display: 'grid', gap: '0.35rem' }}>
    {CRITERIOS_BANCA.map((c) => (
      <div key={c.key}>{c.label}: <strong>{a[c.key]}</strong></div>
    ))}
    {a.pontos_fortes && <div><strong>Pontos fortes:</strong> {a.pontos_fortes}</div>}
    {a.pontos_melhoria && <div><strong>Pontos de melhoria:</strong> {a.pontos_melhoria}</div>}
    {a.nao_contribuiram && <div><strong>Não contribuíram:</strong> {a.nao_contribuiram}</div>}
    <div className="text-muted">
      Enviado como {a.avaliador_nome} ({a.avaliador_email}) · atualizado em{' '}
      {new Date(a.atualizado_em).toLocaleString('pt-BR')}
    </div>
  </div>
);

/** Tabela de avaliações agrupadas por banca (dia · sala), com linha expansível. */
export const TabelaAvaliacoesPorBanca: React.FC<{ linhas: AvaliacaoBancaComProfessor[] }> = ({ linhas }) => {
  const [aberto, setAberto] = useState<number | null>(null);
  const bancas = useMemo(() => {
    const m = new Map<string, AvaliacaoBancaComProfessor[]>();
    linhas.forEach((a) => {
      const k = rotuloBanca(a);
      m.set(k, [...(m.get(k) || []), a]);
    });
    return Array.from(m.entries());
  }, [linhas]);

  return (
    <div className="table-responsive">
      <table className="table">
        <thead>
          <tr>
            <th>Turma</th>
            <th>Grupo</th>
            <th>Nota da banca</th>
            <th>Nota final</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {bancas.map(([banca, itens]) => (
            <React.Fragment key={banca}>
              <tr>
                <td colSpan={5} style={{ background: 'var(--bg-secondary, rgba(0,0,0,0.03))' }}>
                  <strong>{banca}</strong>
                  <span className="text-muted text-sm">
                    {' '}· {itens.length} {itens.length === 1 ? 'grupo' : 'grupos'} · média{' '}
                    {formatarNota(itens.reduce((s, a) => s + notaDaAvaliacao(a), 0) / itens.length)}
                  </span>
                </td>
              </tr>
              {itens.map((a) => (
                <React.Fragment key={a.id}>
                  <tr style={{ cursor: 'pointer' }} onClick={() => setAberto(aberto === a.id ? null : a.id)}>
                    <td>{a.turma_nome}</td>
                    <td><strong>{a.grupo_nome}</strong></td>
                    <td>{formatarNota(notaBanca(a))}</td>
                    <td>{formatarNota(a.nota_final)}</td>
                    <td>{rotuloStatusBanca(a.status)}</td>
                  </tr>
                  {aberto === a.id && (
                    <tr>
                      <td colSpan={5}>
                        <DetalheAvaliacaoBanca a={a} />
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              ))}
            </React.Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
};

/** Professor: as notas que ele mesmo deu nas bancas do PBL oral. */
export const NotasBancaProfessorView: React.FC = () => {
  const { showToast } = useToast();
  const [linhas, setLinhas] = useState<AvaliacaoBancaComProfessor[]>([]);
  const [carregando, setCarregando] = useState(true);

  useEffect(() => {
    apiRequest<AvaliacaoBancaComProfessor[]>('/banca/minhas-notas')
      .then((r) => setLinhas(Array.isArray(r) ? r : []))
      .catch((err) => showToast(err.message || 'Erro ao carregar suas notas da banca.', 'error'))
      .finally(() => setCarregando(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const bancas = new Set(linhas.map(rotuloBanca)).size;
  const grupos = new Set(linhas.map((a) => a.grupo_id)).size;

  return (
    <div>
      <div className="mb-4">
        <h2 style={{ fontSize: '1.4rem' }}>Minhas Notas da Banca</h2>
        <p className="text-muted text-sm">
          Avaliações que você enviou nas bancas do PBL oral, agrupadas por dia e sala. Clique num grupo para ver as
          notas de cada critério e os comentários. Para corrigir uma nota, envie de novo pelo formulário da banca com o
          mesmo e-mail.
        </p>
      </div>

      {carregando ? (
        <div className="flex items-center gap-2 text-muted" style={{ padding: '2rem' }}>
          <Loader2 size={18} className="animate-spin" /> Carregando suas notas da banca...
        </div>
      ) : linhas.length === 0 ? (
        <div className="card text-center py-8">
          <ClipboardCheck size={36} className="text-muted mb-2" style={{ margin: '0 auto' }} />
          <h3 className="font-bold">Nenhuma avaliação de banca encontrada para você</h3>
          <p className="text-muted text-sm mb-0">
            Se você avaliou bancas e elas não aparecem aqui, avise a coordenação o e-mail e o nome usados no formulário.
          </p>
        </div>
      ) : (
        <>
          <p className="text-muted text-sm mb-2">
            {linhas.length} {linhas.length === 1 ? 'avaliação' : 'avaliações'} · {bancas}{' '}
            {bancas === 1 ? 'banca' : 'bancas'} · {grupos} {grupos === 1 ? 'grupo' : 'grupos'}. A média usa a nota final
            quando informada; senão, a nota da banca pelos critérios do manual (até 1,3).
          </p>
          <TabelaAvaliacoesPorBanca linhas={linhas} />
        </>
      )}
    </div>
  );
};
