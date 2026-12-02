import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, FileSpreadsheet, Loader2, Upload } from 'lucide-react';
import { apiRequest } from '../services/api';
import { useToast } from '../context/ToastContext';

type Situacao = 'CASADA' | 'SEM_ALUNO' | 'AMBIGUA' | 'TURMA_NAO_ENCONTRADA' | 'INVALIDA' | 'REPETIDA';

interface ItemImportacao {
  aba: string;
  linha: number;
  turma: string;
  grupo: string | null;
  aluno: string;
  situacao: Situacao;
  candidatos: { usuario_id: number; nome: string; grupo_nome: string | null }[];
  erros: string[];
  avisos: string[];
}

interface RespostaImportacao {
  aplicado: boolean;
  resumo: { gravadas: number; removidas: number; turmas: number } | null;
  errosPlanilha: string[];
  contagem: Partial<Record<Situacao, number>>;
  itens: ItemImportacao[];
}

interface ImportacaoPorPeriodo {
  periodo_letivo_id: number;
  periodo_nome: string | null;
  alunos: number;
  turmas: number;
  importado_em: string;
  importado_por_nome: string | null;
  arquivo: string | null;
}

const ROTULO: Record<Situacao, string> = {
  CASADA: 'Pronta',
  SEM_ALUNO: 'Sem aluno',
  AMBIGUA: 'Duas contas',
  TURMA_NAO_ENCONTRADA: 'Turma não encontrada',
  INVALIDA: 'Nota inválida',
  REPETIDA: 'Aluno repetido'
};

const chave = (i: { aba: string; linha: number }) => `${i.aba}:${i.linha}`;

/**
 * Planilha oficial de notas do PBL (uma linha por aluno): confere quem casou com
 * um aluno do sistema, deixa a coordenação indicar o aluno das linhas sem par e grava.
 */
export const ImportarNotasOficiais: React.FC = () => {
  const { showToast } = useToast();
  const [importacoes, setImportacoes] = useState<ImportacaoPorPeriodo[]>([]);
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [resultado, setResultado] = useState<RespostaImportacao | null>(null);
  const [vinculos, setVinculos] = useState<Record<string, number>>({});
  const [enviando, setEnviando] = useState<'conferir' | 'gravar' | null>(null);

  const carregarImportacoes = () =>
    apiRequest<ImportacaoPorPeriodo[]>('/notas-pbl/oficiais')
      .then((r) => setImportacoes(Array.isArray(r) ? r : []))
      .catch(() => setImportacoes([]));

  useEffect(() => {
    carregarImportacoes();
  }, []);

  const enviar = async (aplicar: boolean) => {
    if (!arquivo) return;
    const corpo = new FormData();
    corpo.append('planilha', arquivo);
    const escolhidos = Object.entries(vinculos).map(([k, usuario_id]) => {
      const [aba, linha] = [k.slice(0, k.lastIndexOf(':')), Number(k.slice(k.lastIndexOf(':') + 1))];
      return { aba, linha, usuario_id };
    });
    if (escolhidos.length) corpo.append('vinculos', JSON.stringify(escolhidos));
    return apiRequest<RespostaImportacao>(`/notas-pbl/oficiais/importar${aplicar ? '?aplicar=1' : ''}`, {
      method: 'POST',
      body: corpo
    });
  };

  const conferir = () => {
    setEnviando('conferir');
    enviar(false)
      .then((r) => {
        if (!r || !Array.isArray(r.itens) || !r.contagem) throw new Error('A conferência da planilha não está disponível neste ambiente.');
        setResultado(r);
      })
      .catch((err: Error) => showToast(err.message || 'Não foi possível conferir a planilha.', 'error'))
      .finally(() => setEnviando(null));
  };

  const problemas = useMemo(() => (resultado?.itens ?? []).filter((i) => i.situacao !== 'CASADA'), [resultado]);
  const avisos = useMemo(() => (resultado?.itens ?? []).filter((i) => i.situacao === 'CASADA' && i.avisos.length), [resultado]);
  const prontas = (resultado?.contagem.CASADA ?? 0) +
    problemas.filter((i) => (i.situacao === 'SEM_ALUNO' || i.situacao === 'AMBIGUA') && vinculos[chave(i)]).length;

  const gravar = () => {
    const ficamDeFora = (resultado?.itens.length ?? 0) - prontas;
    const pergunta =
      `Gravar as notas oficiais de ${prontas} alunos?` +
      (ficamDeFora ? ` ${ficamDeFora} linhas ficam de fora.` : '') +
      ' Nas turmas sem pendência, quem não estiver na planilha deixa de ter nota oficial. Depois da divulgação, cada aluno vê a própria linha em "Minhas Notas".';
    if (!window.confirm(pergunta)) return;
    setEnviando('gravar');
    enviar(true)
      .then((r) => {
        if (!r?.resumo) return;
        showToast(`Notas oficiais gravadas: ${r.resumo.gravadas} alunos em ${r.resumo.turmas} turmas.`, 'success');
        setResultado(null);
        setArquivo(null);
        setVinculos({});
        carregarImportacoes();
      })
      .catch((err: Error) => showToast(err.message || 'Erro ao gravar as notas oficiais.', 'error'))
      .finally(() => setEnviando(null));
  };

  return (
    <div className="card mb-4" style={{ padding: '0.85rem 1rem' }}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-sm">
          <strong className="flex items-center gap-2">
            <FileSpreadsheet size={16} /> Planilha oficial de notas
          </strong>
          {importacoes.length ? (
            importacoes.map((p) => (
              <div key={p.periodo_letivo_id} className="text-muted" style={{ marginTop: '0.2rem' }}>
                {p.periodo_nome}: {p.alunos} {p.alunos === 1 ? 'aluno' : 'alunos'} em {p.turmas} {p.turmas === 1 ? 'turma' : 'turmas'}, importada em{' '}
                {new Date(p.importado_em).toLocaleString('pt-BR')}
                {p.importado_por_nome ? ` por ${p.importado_por_nome}` : ''}
                {p.arquivo ? ` (${p.arquivo})` : ''}. É ela que os alunos veem em "Minhas Notas".
              </div>
            ))
          ) : (
            <div className="text-muted" style={{ marginTop: '0.2rem' }}>
              Nenhuma planilha importada: os alunos veem as notas do grupo calculadas pelo sistema.
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="file"
            accept=".xlsx"
            className="form-control"
            style={{ maxWidth: '280px' }}
            onChange={(e) => {
              setArquivo(e.target.files?.[0] ?? null);
              setResultado(null);
              setVinculos({});
            }}
          />
          <button type="button" className="btn btn-secondary btn-sm" onClick={conferir} disabled={!arquivo || enviando !== null}>
            {enviando === 'conferir' ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />} Conferir
          </button>
        </div>
      </div>

      {resultado && (
        <div style={{ marginTop: '0.9rem' }}>
          <p className="text-sm" style={{ margin: 0 }}>
            <strong>{resultado.contagem.CASADA ?? 0}</strong> de {resultado.itens.length} linhas casaram com um aluno.
            {problemas.length ? ` ${problemas.length} ${problemas.length === 1 ? 'precisa' : 'precisam'} de atenção.` : ''}
          </p>
          {resultado.errosPlanilha.map((e) => (
            <p key={e} className="text-sm text-muted" style={{ margin: '0.3rem 0 0' }}>{e}</p>
          ))}

          {problemas.length > 0 && (
            <div className="table-responsive" style={{ marginTop: '0.6rem', maxHeight: '420px', overflowY: 'auto' }}>
              <table className="table">
                <thead>
                  <tr>
                    <th>Linha</th>
                    <th>Turma / grupo</th>
                    <th>Aluno na planilha</th>
                    <th>Situação</th>
                    <th>Aluno no sistema</th>
                  </tr>
                </thead>
                <tbody>
                  {problemas.map((i) => (
                    <tr key={chave(i)}>
                      <td className="text-sm">{i.aba}, {i.linha}</td>
                      <td className="text-sm">{i.turma}<br /><span className="text-muted">{i.grupo}</span></td>
                      <td className="text-sm">{i.aluno}</td>
                      <td className="text-sm">
                        <span className="pill-tag pill-tag-amber">{ROTULO[i.situacao]}</span>
                        {i.erros.map((e) => <div key={e} className="text-xs text-muted" style={{ marginTop: '0.25rem' }}>{e}</div>)}
                      </td>
                      <td className="text-sm">
                        {(i.situacao === 'SEM_ALUNO' || i.situacao === 'AMBIGUA') && i.candidatos.length > 0 ? (
                          <select
                            className="form-control"
                            value={vinculos[chave(i)] ?? ''}
                            onChange={(e) => {
                              const id = Number(e.target.value);
                              setVinculos((v) => {
                                const novo = { ...v };
                                if (id) novo[chave(i)] = id;
                                else delete novo[chave(i)];
                                return novo;
                              });
                            }}
                          >
                            <option value="">Deixar de fora</option>
                            {i.candidatos.map((c) => (
                              <option key={c.usuario_id} value={c.usuario_id}>
                                {c.nome}{c.grupo_nome ? ` (${c.grupo_nome})` : ''}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className="text-muted">Corrija na planilha e confira de novo</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {avisos.length > 0 && (
            <details style={{ marginTop: '0.6rem' }}>
              <summary className="text-sm">{avisos.length} linhas com aviso (gravadas como estão na planilha)</summary>
              {avisos.map((i) => (
                <p key={chave(i)} className="text-xs text-muted" style={{ margin: '0.3rem 0 0' }}>
                  {i.aba}, linha {i.linha} ({i.aluno}): {i.avisos.join(' ')}
                </p>
              ))}
            </details>
          )}

          <div className="flex justify-end" style={{ marginTop: '0.8rem' }}>
            <button type="button" className="btn btn-primary btn-sm" onClick={gravar} disabled={!prontas || enviando !== null}>
              {enviando === 'gravar' ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />} Gravar notas
              oficiais ({prontas} alunos)
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
