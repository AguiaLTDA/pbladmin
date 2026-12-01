import React, { useState, useEffect } from 'react';
import { apiRequest, baixarArquivoAutenticado } from '../../services/api';
import { VisualizadorArquivo } from '../../components/VisualizadorArquivo';
import { useToast } from '../../context/ToastContext';
import { ComentariosMaterial } from '../../components/ComentariosMaterial';
import { useCronograma } from '../../services/cronograma';
import {
  FileText,
  Download,
  Upload,
  Send,
  Save,
  CheckCircle2,
  AlertTriangle,
  Award,
  ArrowLeft,
  ShieldCheck,
  Paperclip,
  Trash2,
  Info,
  Eye
} from 'lucide-react';

interface Props {
  activityId: string;
  navigate: (path: string) => void;
}

export const DetalhesPBLAlunoView: React.FC<Props> = ({ activityId, navigate }) => {
  const { showToast } = useToast();
  const { dados: cronograma } = useCronograma();
  const [data, setData] = useState<any>(null);
  // Abrir o material dentro do portal. O link direto para a rota de download nao
  // carrega o cabecalho Authorization, e o aluno terminava numa aba com o JSON
  // "Token de autenticacao nao fornecido." em vez do PDF.
  const [arquivoEmFoco, setArquivoEmFoco] = useState<{ id?: number; url?: string; downloadUrl?: string; nome: string; mime?: string } | null>(null);
  const [loading, setLoading] = useState(true);

  // Student Submission state
  const [conteudoResposta, setConteudoResposta] = useState('');
  const [uploadedFiles, setUploadedFiles] = useState<any[]>([]);
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const fetchDetails = () => {
    setLoading(true);
    apiRequest<any>(`/submissions/student/activities/${activityId}`)
      .then((res) => {
        setData(res);
        if (res.entrega) {
          setConteudoResposta(res.entrega.conteudo_resposta || '');
        }
        if (res.arquivosEntrega) {
          setUploadedFiles(res.arquivosEntrega);
        }
      })
      .catch((err) => {
        showToast(err.message, 'error');
        // Redirect to student dashboard if 403 or 404
        navigate('/aluno/atividades');
      })
      .finally(() => setLoading(false));
  };

  const baixar = async (id: number, nome: string) => {
    try {
      await baixarArquivoAutenticado(id, nome);
    } catch (err: any) {
      showToast(err.message || 'Não foi possível baixar o arquivo.', 'error');
    }
  };

  useEffect(() => {
    fetchDetails();
  }, [activityId]);

  if (loading || !data) {
    return <div className="p-4 text-center text-muted">Carregando detalhes da atividade PBL...</div>;
  }

  const { atividade, versao, etapas, arquivos, entrega, feedback, devolutiva, turmaId, grupoId, podeReenviar } = data;

  // O atalho "enviar para grupo" cria a atividade so com o PDF: cenario, problema
  // central, objetivos, etapas e criterios ficam vazios. Renderizar os titulos
  // assim mostrava ao aluno secoes em branco numeradas de 1 a 5, como se faltasse
  // conteudo carregar. Somem quando nao ha o que mostrar, e seguem aparecendo nos
  // PBLs que a coordenacao monta por inteiro.
  const temEnunciado = Boolean(
    versao?.contexto_problema || versao?.problema_central || versao?.objetivos_aprendizagem
  );

  const isFinalSubmitted = Boolean(entrega && (entrega.status === 'ENVIADO' || entrega.status === 'ATRASADO'));
  const isEditingLocked = isFinalSubmitted && (Boolean(entrega.entrega_compartilhada) || !podeReenviar);
  const isSlidesDelivery = atividade.natureza === 'OBRIGATORIA_SEM_NOTA';
  // Atalho "enviar arquivo para grupo": material de apoio, sem entrega esperada
  // (a menos que o aluno já tenha respondido mesmo assim — aí mantém a entrega visível).
  const isInformativa = atividade.natureza === 'INFORMATIVA' && !entrega;
  const etapaEscrita = cronograma.etapas.find((etapa) => etapa.ordem === 4);
  const diaEntrega = atividade.prazo_entrega
    ? new Date(atividade.prazo_entrega).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })
    : null;
  // shortcut: etapas com o mesmo prazo são indistinguíveis; usar vínculo de etapa quando disponível.
  const mostrarTemplate = !isInformativa && diaEntrega === etapaEscrita?.fim.split('-').reverse().join('/');

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (isSlidesDelivery && (!file.name.toLowerCase().endsWith('.pptx') ||
      file.type !== 'application/vnd.openxmlformats-officedocument.presentationml.presentation')) {
      showToast('Anexe somente arquivos PowerPoint no formato .pptx.', 'warning');
      e.target.value = '';
      return;
    }

    const formData = new FormData();
    formData.append('file', file);

    setUploading(true);
    try {
      const res = await apiRequest('/files/upload', {
        method: 'POST',
        body: formData
      });
      setUploadedFiles((prev) => [...prev, res]);
      showToast(`Arquivo '${file.name}' anexado à sua entrega.`, 'success');
    } catch (err: any) {
      showToast(err.message || 'Erro ao anexar arquivo.', 'error');
    } finally {
      setUploading(false);
    }
  };

  const handleRemoveAttachedFile = (fileId: number) => {
    setUploadedFiles((prev) => prev.filter((f) => f.id !== fileId));
  };

  const handleSaveSubmission = async (finalSubmit: boolean) => {
    if (isSlidesDelivery && conteudoResposta.trim()) {
      showToast('Esta entrega aceita somente arquivos PowerPoint (.pptx), sem resposta em texto.', 'warning');
      return;
    }
    if (isSlidesDelivery && finalSubmit && uploadedFiles.length === 0) {
      showToast('Anexe ao menos um arquivo PowerPoint (.pptx) para finalizar a entrega.', 'warning');
      return;
    }
    if (finalSubmit && !conteudoResposta.trim() && uploadedFiles.length === 0) {
      showToast('Preencha uma resposta em texto ou anexe um arquivo para enviar.', 'warning');
      return;
    }

    if (finalSubmit && !window.confirm('Tem certeza que deseja realizar a entrega final? O comprovante com hash de entrega será gerado.')) {
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiRequest(`/submissions/student/activities/${activityId}/answer`, {
        method: 'POST',
        body: JSON.stringify({
          conteudoResposta: conteudoResposta.trim(),
          arquivoIds: uploadedFiles.map((f) => f.id),
          finalSubmit
        })
      });

      showToast(res.message, 'success');
      fetchDetails();
    } catch (err: any) {
      showToast(err.message || 'Erro ao salvar entrega.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <button onClick={() => navigate('/aluno/atividades')} className="btn btn-secondary btn-sm">
          <ArrowLeft size={16} />
          Voltar para Minhas Atividades
        </button>
        <span className="font-bold text-sm text-muted">CÓDIGO: {atividade.codigo_unico}</span>
      </div>

      {/* Card Cabeçalho */}
      <div className="card mb-4">
        <div className="flex justify-between items-center mb-2">
          <span className="font-bold text-sm" style={{ color: 'var(--primary)' }}>{atividade.curso_nome} • {atividade.disciplina_nome}</span>
          {isInformativa ? (
            <span className="pill-tag" style={{ background: '#ede9fe', color: '#6d28d9' }}>
              <Info size={12} /> Material informativo
            </span>
          ) : isSlidesDelivery ? (
            <span className="pill-tag" style={{ background: '#e0f2fe', color: '#0369a1' }}>Entrega obrigatória sem nota</span>
          ) : (
            <span className="text-sm text-muted">Prazo de Entrega: <strong>{new Date(atividade.prazo_entrega).toLocaleString('pt-BR')}</strong></span>
          )}
        </div>
        <h2 style={{ fontSize: '1.5rem', marginBottom: '0.5rem' }}>{atividade.titulo}</h2>
        <span className="text-sm text-muted">Professor Responsável: {atividade.professor_nome}</span>
      </div>

      {/* Devolutiva do PBL escrito enviada pela coordenação (vale para o grupo inteiro) */}
      {devolutiva && (
        <div className="card mb-4" style={{ border: '2px solid var(--primary)' }}>
          <div className="flex items-center gap-2 mb-1 font-bold" style={{ fontSize: '1.05rem' }}>
            <Award size={20} color="var(--primary)" />
            <span>Devolutiva do PBL escrito</span>
          </div>
          <p className="text-sm text-muted mb-3">
            Parecer sobre o relatório entregue pelo seu grupo, com o que foi bem feito e o que pode melhorar.
          </p>
          <div className="flex items-center justify-between p-2" style={{ background: 'var(--bg-main)', borderRadius: '6px', border: '1px solid var(--border-color)', flexWrap: 'wrap', gap: '0.5rem' }}>
            <div className="flex items-center gap-2 text-sm">
              <FileText size={16} color="var(--primary)" />
              <span>{devolutiva.nome_original}</span>
            </div>
            <div className="flex gap-2">
              <button
                onClick={() => setArquivoEmFoco({ id: devolutiva.id, nome: devolutiva.nome_original, mime: devolutiva.mime_type })}
                className="btn btn-sm btn-primary"
              >
                <Eye size={14} /> Ver devolutiva
              </button>
              <button onClick={() => baixar(devolutiva.id, devolutiva.nome_original)} className="btn btn-sm btn-secondary">
                <Download size={14} /> Baixar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Resultado & Feedback Liberado pelo Docente */}
      {feedback && !isSlidesDelivery && (
        <div className="card mb-4" style={{ background: '#dcfce7', border: '2px solid #16a34a' }}>
          <div className="flex items-center gap-2 mb-2 font-bold" style={{ color: '#15803d', fontSize: '1.1rem' }}>
            <Award size={22} />
            <span>Resultado da Avaliação & Feedback do Docente</span>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '1rem' }} className="mb-3">
            <div style={{ background: 'white', padding: '0.75rem', borderRadius: '8px', border: '1px solid #bbf7d0' }}>
              <div className="text-xs text-muted font-bold">NOTA ESCRITA</div>
              {feedback.nota_escrita == null
                ? <div className="font-bold" style={{ color: '#64748b' }}>Aguardando lançamento</div>
                : <div className="font-bold text-lg" style={{ color: '#15803d' }}>{feedback.nota_escrita.toFixed(2)} pts</div>}
              {feedback.nota_escrita_original != null && feedback.nota_escrita != null && feedback.nota_escrita_original > feedback.nota_escrita && (
                <p className="text-xs text-muted">Desconto de 20% por envio após 04/11. Nota antes do desconto: {feedback.nota_escrita_original.toFixed(2)} pts.</p>
              )}
            </div>

            <div style={{ background: 'white', padding: '0.75rem', borderRadius: '8px', border: '1px solid #bbf7d0' }}>
              <div className="text-xs text-muted font-bold">NOTA ORAL</div>
              {feedback.nota_oral == null
                ? <div className="font-bold" style={{ color: '#64748b' }}>Aguardando apresentação</div>
                : <div className="font-bold text-lg" style={{ color: '#15803d' }}>{feedback.nota_oral.toFixed(2)} pts</div>}
            </div>

            <div style={{ background: 'white', padding: '0.75rem', borderRadius: '8px', border: '1px solid #bbf7d0' }}>
              <div className="text-xs text-muted font-bold">{feedback.nota_oral == null ? 'NOTA PARCIAL (SÓ ESCRITA)' : 'NOTA TOTAL CONSOLIDADA'}</div>
              {feedback.nota_total == null
                ? <div className="font-bold" style={{ color: '#64748b' }}>Aguardando lançamento</div>
                : <div className="font-bold text-xl" style={{ color: '#15803d' }}>{feedback.nota_total.toFixed(2)} pts</div>}
            </div>
          </div>

          {feedback.observacoes && (
            <div style={{ background: 'white', padding: '0.85rem', borderRadius: '8px', border: '1px solid #bbf7d0', fontSize: '0.9rem' }}>
              <strong>Observações do Professor ({feedback.avaliador_nome}):</strong>
              <p style={{ whiteSpace: 'pre-line', marginTop: '0.25rem' }}>{feedback.observacoes}</p>
            </div>
          )}
        </div>
      )}

      {/* Comprovante Hash de Entrega Efetuada */}
      {isFinalSubmitted && (
        <div className="card mb-4" style={{ background: 'var(--primary-light)', border: '1px solid var(--primary)' }}>
          <div className="flex items-center gap-2 font-bold mb-1" style={{ color: 'var(--primary)' }}>
            <ShieldCheck size={20} />
            <span>Comprovante Oficial de Entrega Emitido</span>
          </div>
          <p className="text-sm mb-2">Sua resposta foi transmitida e registrada com sucesso no banco de dados da instituição.</p>
          {entrega.enviado_por_nome && (
            <p className="text-sm mb-2">
              Enviada por <strong>{entrega.enviado_por_nome}</strong>
              {entrega.entrega_compartilhada && ' · Entrega do grupo'}
            </p>
          )}
          {podeReenviar && (
            <p className="text-sm mb-2">Sua primeira entrega foi feita até 04/11. Você pode editar e reenviar até 15/11, às 23h59 (Brasília), sem desconto por atraso. O reenvio substitui a versão anterior; uma nova avaliação pode alterar a nota.</p>
          )}
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted font-bold">HASH DE COMPROVAÇÃO:</span>
            <code style={{ background: 'var(--bg-surface)', padding: '0.3rem 0.6rem', borderRadius: '6px', fontSize: '0.85rem', fontWeight: 'bold' }}>
              {entrega.comprovante_hash}
            </code>
          </div>
        </div>
      )}

      {/* Instruções do PBL — material informativo mostra só o aviso + os arquivos */}
      {isInformativa ? (
        <div className="card mb-4">
          {versao?.instrucoes_gerais && (
            <p className="text-sm mb-3" style={{ whiteSpace: 'pre-line' }}>{versao.instrucoes_gerais}</p>
          )}
          <h4 className="font-bold mb-2">Materiais de Apoio ({arquivos.length})</h4>
          {arquivos.map((f: any) => (
            <div key={f.id} className="flex items-center justify-between p-2 mb-1" style={{ background: 'var(--bg-main)', borderRadius: '6px', border: '1px solid var(--border-color)' }}>
              <div className="flex items-center gap-2 text-sm">
                <FileText size={16} color="var(--primary)" />
                <span>{f.nome_original}</span>
              </div>
              <div className="flex gap-2">
                <button
                  onClick={() => setArquivoEmFoco({ id: f.id, nome: f.nome_original, mime: f.mime_type })}
                  className="btn btn-sm btn-secondary"
                >
                  <Eye size={14} /> Ver
                </button>
                <button
                  onClick={() => baixar(f.id, f.nome_original)}
                  className="btn btn-sm btn-secondary"
                >
                  <Download size={14} /> Baixar
                </button>
              </div>
            </div>
          ))}

          {/* O que o professor escreveu sobre este material para a turma. Um
              bloco por arquivo, porque é ao arquivo que o comentário se refere. */}
          {turmaId &&
            arquivos.map((f: any) => (
              <ComentariosMaterial
                key={`coment-${f.id}`}
                arquivoId={f.id}
                turmaId={turmaId}
                grupoId={grupoId ?? null}
              />
            ))}
        </div>
      ) : (
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: '1.25rem' }} className="mb-4">
        {temEnunciado && (
        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
          {versao?.contexto_problema && (
          <div>
            <h4 className="font-bold mb-2">1. Cenário-Problema</h4>
            <p style={{ whiteSpace: 'pre-line', fontSize: '0.9rem' }}>{versao?.contexto_problema}</p>
          </div>
          )}

          {versao?.problema_central && (
          <div>
            <h4 className="font-bold mb-2" style={{ color: 'var(--primary)' }}>2. Problema Central</h4>
            <div style={{ padding: '1rem', background: 'var(--bg-main)', borderLeft: '4px solid var(--primary)', borderRadius: '6px', fontWeight: 500 }}>
              {versao?.problema_central}
            </div>
          </div>
          )}

          {versao?.objetivos_aprendizagem && (
          <div>
            <h4 className="font-bold mb-2">3. Objetivos de Aprendizagem</h4>
            <p style={{ whiteSpace: 'pre-line', fontSize: '0.9rem' }}>{versao?.objetivos_aprendizagem}</p>
          </div>
          )}
        </div>
        )}

        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
          {etapas.length > 0 && (
          <div>
            <h4 className="font-bold mb-2">4. Etapas da Atividade</h4>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
              {etapas.map((e: any) => (
                <div key={e.id} style={{ padding: '0.65rem', background: 'var(--bg-main)', borderRadius: '6px', border: '1px solid var(--border-color)', fontSize: '0.85rem' }}>
                  <span className="font-bold">Etapa {e.ordem}: {e.titulo}</span>
                  <div className="text-muted">{e.descricao}</div>
                </div>
              ))}
            </div>
          </div>
          )}

          {(versao?.produtos_esperados || versao?.criterios_avaliacao) && (
          <div>
            <h4 className="font-bold mb-2">5. Produtos Esperados & Critérios</h4>
            {versao?.produtos_esperados && (
              <p style={{ whiteSpace: 'pre-line', fontSize: '0.85rem' }}>{versao?.produtos_esperados}</p>
            )}
            {versao?.criterios_avaliacao && (
              <p style={{ whiteSpace: 'pre-line', fontSize: '0.85rem', marginTop: '0.5rem', color: 'var(--text-muted)' }}>
                <strong>Critérios:</strong> {versao?.criterios_avaliacao}
              </p>
            )}
          </div>
          )}

          <div>
            <h4 className="font-bold mb-2">Materiais PBL ({arquivos.length + (mostrarTemplate ? 1 : 0) + (isSlidesDelivery ? 1 : 0)})</h4>
            {arquivos.map((f: any) => (
              <div key={f.id} className="flex items-center justify-between p-2 mb-1" style={{ background: 'var(--bg-main)', borderRadius: '6px', border: '1px solid var(--border-color)' }}>
                <div className="flex items-center gap-2 text-sm">
                  <FileText size={16} color="var(--primary)" />
                  <span>{f.nome_original}</span>
                </div>
                <div className="flex gap-2">
                  <button
                    onClick={() => setArquivoEmFoco({ id: f.id, nome: f.nome_original, mime: f.mime_type })}
                    className="btn btn-sm btn-secondary"
                  >
                    <Eye size={14} /> Ver
                  </button>
                  <button
                    onClick={() => baixar(f.id, f.nome_original)}
                    className="btn btn-sm btn-secondary"
                  >
                    <Download size={14} /> Baixar
                  </button>
                </div>
              </div>
            ))}
            {isSlidesDelivery && (
              <div className="flex items-center justify-between p-2 mb-1 gap-2" style={{ flexWrap: 'wrap', background: 'var(--bg-main)', borderRadius: '6px', border: '1px solid var(--border-color)' }}>
                <div className="flex items-center gap-2 text-sm">
                  <FileText size={16} color="var(--primary)" aria-hidden="true" />
                  <span>Template PBL 2 2026-2 (.pptx)</span>
                </div>
                <a
                  className="btn btn-sm btn-secondary"
                  href={`${import.meta.env.BASE_URL}documentos/template-pbl-2-2026-2.pptx`}
                  download="Template PBL 2 2026-2.pptx"
                  aria-label="Baixar template PBL 2 2026-2 (PPTX)"
                >
                  <Download size={14} aria-hidden="true" /> Baixar template (.pptx)
                </a>
              </div>
            )}
            {mostrarTemplate && (
              <div className="flex items-center justify-between p-2 mb-1 gap-2" style={{ flexWrap: 'wrap', background: 'var(--bg-main)', borderRadius: '6px', border: '1px solid var(--border-color)' }}>
                <div className="flex items-center gap-2 text-sm">
                  <FileText size={16} color="var(--primary)" aria-hidden="true" />
                  <span>Template de relatório (.docx)</span>
                </div>
                <div className="flex gap-2">
                  <button
                    className="btn btn-sm btn-secondary"
                    onClick={() => setArquivoEmFoco({
                      url: `${import.meta.env.BASE_URL}documentos/template-de-relatorio.pdf`,
                      downloadUrl: `${import.meta.env.BASE_URL}documentos/template-de-relatorio.docx`,
                      nome: 'Template de relatório.docx',
                      mime: 'application/pdf'
                    })}
                    aria-label="Ver Template de relatório"
                  >
                    <Eye size={14} aria-hidden="true" /> Ver
                  </button>
                  <a
                    className="btn btn-sm btn-secondary"
                    href={`${import.meta.env.BASE_URL}documentos/template-de-relatorio.docx`}
                    download="template-de-relatorio.docx"
                    aria-label="Baixar Template de relatório (DOCX)"
                  >
                    <Download size={14} aria-hidden="true" /> Baixar
                  </a>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
      )}

      {/* Área de Resposta & Submissão do Aluno — não existe para material informativo */}
      {isInformativa ? (
        <div className="card" style={{ background: '#ede9fe', border: '1px solid #c4b5fd' }}>
          <div className="flex items-center gap-2 font-bold" style={{ color: '#6d28d9' }}>
            <Info size={20} />
            Material informativo
          </div>
          <p className="text-sm mt-1" style={{ color: '#6d28d9' }}>
            Este é um material de apoio disponibilizado pela coordenação. Não é necessário enviar resposta ou
            realizar entrega — basta consultar o(s) arquivo(s) acima.
          </p>
        </div>
      ) : (
      <div className="card">
        <h3 className="font-bold mb-2 flex items-center gap-2">
          <Send size={20} color="var(--primary)" />
          {isSlidesDelivery ? 'Entrega obrigatória dos slides (sem nota)' : 'Área de Envio da Sua Resposta / Entrega'}
        </h3>
        <p className="text-muted text-sm mb-4">
          {isSlidesDelivery
            ? 'Anexe os slides da apresentação em PowerPoint (.pptx) até 23/11/2026, às 23h59min59s (horário de Brasília). Esta entrega é obrigatória e não recebe nota.'
            : 'Digite a solução do problema central ou anexe os arquivos da sua resposta. Você pode salvar como rascunho quantas vezes quiser antes de realizar a entrega final.'}
        </p>

        {!isSlidesDelivery && <div className="form-group mb-4">
          <label className="form-label font-bold">Sua Solução / Resposta em Texto</label>
          <textarea
            className="form-control"
            style={{ minHeight: '140px' }}
            placeholder="Digite aqui o relatório, diagnóstico e respostas das etapas do PBL..."
            value={conteudoResposta}
            onChange={(e) => setConteudoResposta(e.target.value)}
            disabled={isEditingLocked}
          />
        </div>}

        {/* Anexos da Entrega */}
        <div className="form-group mb-4">
          <div className="flex justify-between items-center mb-2">
            <label className="form-label font-bold">Arquivos da Sua Entrega ({uploadedFiles.length})</label>
            {!isEditingLocked && (
              <label className="btn btn-secondary btn-sm cursor-pointer">
                <Paperclip size={14} />
                {uploading ? 'Anexando...' : 'Anexar Arquivo'}
                <input type="file" accept={isSlidesDelivery ? '.pptx,application/vnd.openxmlformats-officedocument.presentationml.presentation' : undefined} onChange={handleFileUpload} style={{ display: 'none' }} disabled={uploading} />
              </label>
            )}
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
            {uploadedFiles.map((f: any) => (
              <div key={f.id} className="flex items-center justify-between p-2" style={{ background: 'var(--bg-main)', borderRadius: '6px', border: '1px solid var(--border-color)', fontSize: '0.85rem' }}>
                <div className="flex items-center gap-2">
                  <FileText size={16} color="var(--primary)" />
                  <span className="font-bold">{f.nome_original}</span>
                </div>
                {!isEditingLocked && (
                  <button type="button" onClick={() => handleRemoveAttachedFile(f.id)} className="btn btn-sm btn-secondary">
                    <Trash2 size={14} color="#ef4444" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Botões de Envio */}
        {!isEditingLocked ? (
          <div className="flex justify-end gap-2">
            {!isFinalSubmitted && (
              <button
                type="button"
                onClick={() => handleSaveSubmission(false)}
                disabled={submitting}
                className="btn btn-secondary"
              >
                <Save size={18} /> Salvar Rascunho
              </button>
            )}
            <button
              type="button"
              onClick={() => handleSaveSubmission(true)}
              disabled={submitting}
              className="btn btn-success"
              style={{ padding: '0.75rem 1.5rem', fontSize: '1rem' }}
            >
              <Send size={18} /> {submitting ? 'Enviando...' : isFinalSubmitted ? 'Reenviar Entrega Final' : 'Realizar Entrega Final'}
            </button>
          </div>
        ) : (
          <div className="p-3 text-center" style={{ background: 'var(--bg-main)', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
            <span className="font-bold text-sm" style={{ color: '#16a34a' }}>
              Entrega finalizada. Para alterações, entre em contato com o professor ou coordenador.
            </span>
          </div>
        )}
      </div>
      )}

      {arquivoEmFoco && (
        <VisualizadorArquivo
          arquivoId={arquivoEmFoco.id}
          arquivoUrl={arquivoEmFoco.url}
          downloadUrl={arquivoEmFoco.downloadUrl}
          nomeArquivo={arquivoEmFoco.nome}
          mimeType={arquivoEmFoco.mime}
          onClose={() => setArquivoEmFoco(null)}
        />
      )}
    </div>
  );
};
