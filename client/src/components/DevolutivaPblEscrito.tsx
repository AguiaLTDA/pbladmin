import React, { useState } from 'react';
import { Download, Loader2 } from 'lucide-react';
import { baixarArquivoAutenticado } from '../services/api';
import { useToast } from '../context/ToastContext';
import { formatarNota } from './FormularioAvaliacaoBanca';

export interface Devolutiva {
  arquivo_id: number | null;
  nota_escrita: number;
  nota_antes_desconto: number;
  desconto: number;
  criterios: { criterio: string; maximo: number; nota: number }[];
  parecer: string | null;
  justificativa: string | null;
  itens: { item: string; pedido: string; situacao: string; observacao: string }[];
  pontos_fortes: string[];
  pontos_melhorar: string[];
  arquivo_avaliado: string | null;
  data_envio_texto: string | null;
}

const classeSituacao = (situacao: string) =>
  situacao === 'Suficiente' ? 'pill-tag pill-tag-green' : situacao === 'Parcial' ? 'pill-tag pill-tag-amber' : 'pill-tag';

const Lista: React.FC<{ titulo: string; itens: string[] }> = ({ titulo, itens }) =>
  itens.length ? (
    <div>
      <h4 className="font-bold mb-2">{titulo}</h4>
      <ul style={{ margin: 0, paddingLeft: '1.2rem', display: 'grid', gap: '0.4rem' }}>
        {itens.map((texto, i) => (
          <li key={i} className="text-sm">{texto}</li>
        ))}
      </ul>
    </div>
  ) : null;

/** Devolutiva do PBL escrito de um grupo (tabela, parecer, pontos e itens), com o PDF. */
export const DevolutivaDoGrupo: React.FC<{ devolutiva: Devolutiva; grupo: string }> = ({ devolutiva, grupo }) => {
  const { showToast } = useToast();
  const [baixando, setBaixando] = useState(false);

  const baixar = () => {
    if (!devolutiva.arquivo_id) return;
    setBaixando(true);
    baixarArquivoAutenticado(devolutiva.arquivo_id, `Devolutiva PBL escrito - ${grupo}.pdf`)
      .catch((err: Error) => showToast(err.message || 'Não foi possível baixar a devolutiva.', 'error'))
      .finally(() => setBaixando(false));
  };

  return (
    <div className="card" style={{ margin: 0 }}>
      <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
        <div>
          <h3 className="font-bold" style={{ fontSize: '1.15rem' }}>Devolutiva do PBL escrito</h3>
          {(devolutiva.arquivo_avaliado || devolutiva.data_envio_texto) && (
            <p className="text-sm text-muted" style={{ margin: '0.2rem 0 0' }}>
              {[devolutiva.arquivo_avaliado, devolutiva.data_envio_texto && `enviado em ${devolutiva.data_envio_texto}`]
                .filter(Boolean)
                .join(' · ')}
            </p>
          )}
        </div>
        {devolutiva.arquivo_id && (
          <button type="button" className="btn btn-secondary btn-sm" onClick={baixar} disabled={baixando}>
            {baixando ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />} Baixar PDF
          </button>
        )}
      </div>

      {devolutiva.criterios.length > 0 && (
        <div className="table-responsive mb-4">
          <table className="table">
            <thead>
              <tr>
                <th>Critério</th>
                <th style={{ textAlign: 'right' }}>Máximo</th>
                <th style={{ textAlign: 'right' }}>Nota</th>
              </tr>
            </thead>
            <tbody>
              {devolutiva.criterios.map((c) => (
                <tr key={c.criterio}>
                  <td>{c.criterio}</td>
                  <td style={{ textAlign: 'right' }}>{formatarNota(c.maximo)}</td>
                  <td style={{ textAlign: 'right' }}>{formatarNota(c.nota)}</td>
                </tr>
              ))}
              {devolutiva.desconto > 0 && (
                <tr>
                  <td>Desconto de 20% por envio após 04/11</td>
                  <td />
                  <td style={{ textAlign: 'right' }}>−{formatarNota(devolutiva.desconto)}</td>
                </tr>
              )}
              <tr>
                <td><strong>Total</strong></td>
                <td style={{ textAlign: 'right' }}>1,00</td>
                <td style={{ textAlign: 'right' }}><strong>{formatarNota(devolutiva.nota_escrita)}</strong></td>
              </tr>
            </tbody>
          </table>
        </div>
      )}

      {devolutiva.parecer && (
        <div className="mb-4">
          <h4 className="font-bold mb-2">Parecer</h4>
          <p className="text-sm" style={{ lineHeight: 1.6, margin: 0 }}>{devolutiva.parecer}</p>
        </div>
      )}

      <div className="mb-4" style={{ display: 'grid', gap: '1.25rem', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))' }}>
        <Lista titulo="Pontos fortes" itens={devolutiva.pontos_fortes} />
        <Lista titulo="Pontos a melhorar" itens={devolutiva.pontos_melhorar} />
      </div>

      {devolutiva.justificativa && (
        <div className="mb-4">
          <h4 className="font-bold mb-2">Justificativa por critério</h4>
          <p className="text-sm" style={{ lineHeight: 1.6, margin: 0 }}>{devolutiva.justificativa}</p>
        </div>
      )}

      {devolutiva.itens.length > 0 && (
        <div>
          <h4 className="font-bold mb-2">Perguntas e desafios do caso</h4>
          <div style={{ display: 'grid', gap: '0.6rem' }}>
            {devolutiva.itens.map((item, i) => (
              <div key={i} style={{ border: '1px solid var(--border-color)', borderRadius: 'var(--radius-sm)', padding: '0.75rem 0.9rem' }}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <strong className="text-sm">{item.item}</strong>
                  <span className={classeSituacao(item.situacao)}>{item.situacao}</span>
                </div>
                {item.pedido && <p className="text-xs text-muted" style={{ margin: '0.35rem 0 0' }}>O caso pedia: {item.pedido}</p>}
                {item.observacao && <p className="text-sm" style={{ margin: '0.35rem 0 0' }}>{item.observacao}</p>}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
