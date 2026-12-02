import crypto from 'crypto';
import { getAsync, queryAsync, runAsync } from '../config/db';
import { logAudit } from './audit';
import { interpretarDevolutiva, type Devolutiva } from './devolutivaPbl';
import { extrairLinhasPdf } from './devolutivaPdf';
import { uploadToDrive } from './googleDrive';
import { SQL_ENTREGA_PBL1_POR_GRUPO } from './notasPbl';

/**
 * Importação das devolutivas do PBL escrito: casa cada PDF com a entrega do PBL 1
 * do grupo (pelo código da atividade), guarda o PDF no Drive e o conteúdo em
 * `devolutivas_pbl`, e grava a nota escrita só onde ainda não há nota lançada.
 */

export interface DevolutivaLida {
  arquivo: string;
  devolutiva: Devolutiva;
}

export interface EntregaPbl1DoGrupo {
  grupo_id: number;
  grupo_nome: string;
  turma_nome: string;
  atividade_id: number;
  codigo_unico: string;
  entrega_id: number;
  feedback_id: number | null;
  nota_escrita: number | null;
}

/** NOVA: sem avaliação; COMENTARIO_SEM_NOTA: só o comentário do professor; IGUAL/DIVERGENTE: nota já lançada. */
export type SituacaoNota = 'NOVA' | 'COMENTARIO_SEM_NOTA' | 'IGUAL' | 'DIVERGENTE';

export interface ItemPlano extends DevolutivaLida {
  /** AMBIGUA: a atividade tem mais de um grupo e o nome do PDF não bate com nenhum. */
  situacao: 'PRONTA' | 'SEM_ENTREGA' | 'SEM_ATIVIDADE' | 'AMBIGUA';
  alvo: EntregaPbl1DoGrupo | null;
  nota: SituacaoNota | null;
  avisos: string[];
}

export interface PlanoImportacao {
  itens: ItemPlano[];
  gruposSemDevolutiva: EntregaPbl1DoGrupo[];
}

export interface ResumoImportacao {
  importadas: number;
  notasGravadas: number;
  ignoradas: number;
}

export interface PdfRecebido {
  nome: string;
  buffer: Buffer;
}

/** Lê cada PDF; os que não seguem o layout da devolutiva voltam em `falhas`. */
export async function lerDevolutivas(pdfs: PdfRecebido[]): Promise<{ lidas: DevolutivaLida[]; falhas: { arquivo: string; erro: string }[] }> {
  const lidas: DevolutivaLida[] = [];
  const falhas: { arquivo: string; erro: string }[] = [];
  for (const pdf of pdfs) {
    try {
      lidas.push({ arquivo: pdf.nome, devolutiva: interpretarDevolutiva(await extrairLinhasPdf(pdf.buffer)) });
    } catch (err) {
      falhas.push({ arquivo: pdf.nome, erro: (err as Error).message });
    }
  }
  return { lidas, falhas };
}

export function codigosRepetidos(lidas: DevolutivaLida[]): string[] {
  const vistos = new Set<string>();
  const repetidos = new Set<string>();
  for (const { devolutiva } of lidas) {
    if (vistos.has(devolutiva.codigo)) repetidos.add(devolutiva.codigo);
    vistos.add(devolutiva.codigo);
  }
  return [...repetidos];
}

/** Linha curta do plano para relatório (sem os textos da devolutiva). */
export function resumirItem(item: ItemPlano) {
  return {
    arquivo: item.arquivo,
    codigo: item.devolutiva.codigo,
    turma: item.devolutiva.turma,
    grupo: item.devolutiva.grupo,
    situacao: item.situacao,
    nota: item.nota,
    notaDevolutiva: item.devolutiva.total,
    notaLancada: item.alvo?.nota_escrita ?? null,
    grupoNoSistema: item.alvo?.grupo_nome ?? null,
    avisos: item.avisos
  };
}

const normalizar = (s: string) =>
  s.normalize('NFD').replace(/\p{M}/gu, '').replace(/\s+/g, ' ').trim().toLowerCase();

function situacaoDaNota(total: number, alvo: EntregaPbl1DoGrupo): SituacaoNota {
  if (alvo.feedback_id == null) return 'NOVA';
  if (alvo.nota_escrita == null) return 'COMENTARIO_SEM_NOTA';
  return Math.abs(Number(alvo.nota_escrita) - total) < 0.005 ? 'IGUAL' : 'DIVERGENTE';
}

export function montarPlano(
  lidas: DevolutivaLida[],
  entregas: EntregaPbl1DoGrupo[],
  codigosExistentes: Set<string>,
  gruposJaImportados: Set<number>
): PlanoImportacao {
  const porCodigo = new Map<string, EntregaPbl1DoGrupo[]>();
  for (const e of entregas) porCodigo.set(e.codigo_unico, [...(porCodigo.get(e.codigo_unico) || []), e]);

  const itens: ItemPlano[] = lidas.map((lida) => {
    const { devolutiva } = lida;
    const candidatos = porCodigo.get(devolutiva.codigo) || [];
    if (!candidatos.length) {
      return {
        ...lida,
        situacao: codigosExistentes.has(devolutiva.codigo) ? 'SEM_ENTREGA' : 'SEM_ATIVIDADE',
        alvo: null,
        nota: null,
        avisos: []
      };
    }
    const porNome = candidatos.find((c) => normalizar(c.grupo_nome) === normalizar(devolutiva.grupo));
    // O código da atividade é a chave. Com um só grupo nela, um nome diferente vira
    // aviso; com vários, só o nome decide, e sem ele o PDF não é gravado.
    if (!porNome && candidatos.length > 1) {
      return {
        ...lida,
        situacao: 'AMBIGUA',
        alvo: null,
        nota: null,
        avisos: [`A atividade tem ${candidatos.length} grupos e nenhum se chama "${devolutiva.grupo}".`]
      };
    }
    const alvo = porNome || candidatos[0];
    const avisos: string[] = [];
    if (normalizar(alvo.grupo_nome) !== normalizar(devolutiva.grupo)) {
      avisos.push(`O PDF fala do grupo "${devolutiva.grupo}"; no sistema o grupo é "${alvo.grupo_nome}".`);
    }
    return { ...lida, situacao: 'PRONTA', alvo, nota: situacaoDaNota(devolutiva.total, alvo), avisos };
  });

  const comDevolutiva = new Set(itens.filter((i) => i.alvo).map((i) => i.alvo!.grupo_id));
  const gruposSemDevolutiva = entregas.filter((e) => !comDevolutiva.has(e.grupo_id) && !gruposJaImportados.has(e.grupo_id));
  return { itens, gruposSemDevolutiva };
}

export async function planejarImportacao(lidas: DevolutivaLida[]): Promise<PlanoImportacao> {
  const codigos = lidas.map((l) => l.devolutiva.codigo);
  const [entregas, existentes, importados] = await Promise.all([
    queryAsync<EntregaPbl1DoGrupo>(SQL_ENTREGA_PBL1_POR_GRUPO),
    queryAsync<{ codigo_unico: string }>(
      `SELECT codigo_unico FROM atividades_pbl WHERE codigo_unico = ANY(?::text[]) AND deletado_em IS NULL`,
      [codigos]
    ),
    queryAsync<{ grupo_id: number }>(`SELECT DISTINCT grupo_id FROM devolutivas_pbl`)
  ]);
  return montarPlano(
    lidas,
    entregas,
    new Set(existentes.map((e) => e.codigo_unico)),
    new Set(importados.map((i) => i.grupo_id))
  );
}

type EnviarArquivo = (buffer: Buffer, nome: string, mime: string) => Promise<string>;

async function guardarPdf(
  item: ItemPlano,
  buffer: Buffer,
  adminId: number,
  enviar: EnviarArquivo
): Promise<{ arquivoId: number; hash: string }> {
  const alvo = item.alvo!;
  const hash = crypto.createHash('md5').update(buffer).digest('hex');
  const existente = await getAsync<{ id: number; arquivo_id: number | null; hash_md5: string | null }>(
    `SELECT id, arquivo_id, hash_md5 FROM devolutivas_pbl WHERE grupo_id = ? AND atividade_id = ?`,
    [alvo.grupo_id, alvo.atividade_id]
  );
  // Reimportar o mesmo PDF não cria outra cópia no Drive.
  if (existente?.arquivo_id && existente.hash_md5 === hash) return { arquivoId: existente.arquivo_id, hash };

  const nome = `Devolutiva_PBL_escrito_${item.devolutiva.codigo}.pdf`;
  const driveId = await enviar(buffer, `${Date.now()}-${crypto.randomBytes(8).toString('hex')}.pdf`, 'application/pdf');
  const arquivo = await runAsync(
    `INSERT INTO arquivos (nome_original, caminho_armazenado, tamanho_bytes, mime_type, categoria, tipo_documento, hash_md5, enviado_por)
     VALUES (?, ?, ?, 'application/pdf', 'PDF', 'FEEDBACK', ?, ?)`,
    [nome, driveId, buffer.length, hash, adminId]
  );
  return { arquivoId: arquivo.lastID, hash };
}

async function gravarNota(item: ItemPlano, adminId: number): Promise<boolean> {
  const { devolutiva, alvo } = item;
  // Como no lançamento manual: a nota original só é guardada quando houve desconto.
  const original = devolutiva.desconto > 0 ? devolutiva.notaAntesDesconto : null;
  if (item.nota === 'NOVA') {
    const r = await runAsync(
      `INSERT INTO feedbacks (entrega_id, avaliador_id, nota_escrita, nota_escrita_original, nota_oral, nota_total, observacoes, liberado_aluno)
       SELECT ?, ?, ?, ?, NULL, ?, '', 0
       WHERE NOT EXISTS (SELECT 1 FROM feedbacks WHERE entrega_id = ?)`,
      [alvo!.entrega_id, adminId, devolutiva.total, original, devolutiva.total, alvo!.entrega_id]
    );
    return r.changes > 0;
  }
  if (item.nota === 'COMENTARIO_SEM_NOTA') {
    const r = await runAsync(
      `UPDATE feedbacks SET nota_escrita = ?, nota_escrita_original = ?, nota_total = ? + COALESCE(nota_oral, 0),
              versao = versao + 1
        WHERE id = ? AND nota_escrita IS NULL`,
      [devolutiva.total, original, devolutiva.total, alvo!.feedback_id]
    );
    return r.changes > 0;
  }
  return false;
}

export async function aplicarImportacao(
  itens: ItemPlano[],
  lerPdf: (arquivo: string) => Buffer | Promise<Buffer>,
  adminId: number,
  enviar: EnviarArquivo = uploadToDrive
): Promise<ResumoImportacao> {
  const resumo: ResumoImportacao = { importadas: 0, notasGravadas: 0, ignoradas: 0 };
  for (const item of itens) {
    if (item.situacao !== 'PRONTA' || !item.alvo) {
      resumo.ignoradas += 1;
      continue;
    }
    const { devolutiva, alvo } = item;
    const { arquivoId, hash } = await guardarPdf(item, await lerPdf(item.arquivo), adminId, enviar);
    await runAsync(
      `INSERT INTO devolutivas_pbl (grupo_id, atividade_id, entrega_id, arquivo_id, hash_md5, nota_escrita,
              nota_antes_desconto, desconto, criterios, parecer, justificativa, itens, pontos_fortes, pontos_melhorar,
              arquivo_avaliado, data_envio_texto, importado_por)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?::jsonb, ?, ?, ?::jsonb, ?::jsonb, ?::jsonb, ?, ?, ?)
       ON CONFLICT (grupo_id, atividade_id) DO UPDATE SET
         entrega_id = EXCLUDED.entrega_id, arquivo_id = EXCLUDED.arquivo_id, hash_md5 = EXCLUDED.hash_md5,
         nota_escrita = EXCLUDED.nota_escrita, nota_antes_desconto = EXCLUDED.nota_antes_desconto,
         desconto = EXCLUDED.desconto, criterios = EXCLUDED.criterios, parecer = EXCLUDED.parecer,
         justificativa = EXCLUDED.justificativa, itens = EXCLUDED.itens, pontos_fortes = EXCLUDED.pontos_fortes,
         pontos_melhorar = EXCLUDED.pontos_melhorar, arquivo_avaliado = EXCLUDED.arquivo_avaliado,
         data_envio_texto = EXCLUDED.data_envio_texto, importado_por = EXCLUDED.importado_por,
         atualizado_em = CURRENT_TIMESTAMP`,
      [
        alvo.grupo_id,
        alvo.atividade_id,
        alvo.entrega_id,
        arquivoId,
        hash,
        devolutiva.total,
        devolutiva.notaAntesDesconto,
        devolutiva.desconto,
        JSON.stringify(devolutiva.criterios),
        devolutiva.parecer,
        devolutiva.justificativa,
        JSON.stringify(devolutiva.itens),
        JSON.stringify(devolutiva.pontosFortes),
        JSON.stringify(devolutiva.pontosMelhorar),
        devolutiva.arquivoAvaliado,
        devolutiva.dataEnvio,
        adminId
      ]
    );
    const notaGravada = await gravarNota(item, adminId);
    resumo.importadas += 1;
    if (notaGravada) resumo.notasGravadas += 1;
    await logAudit(adminId, 'IMPORTAR_DEVOLUTIVA_PBL', 'devolutivas_pbl', `${alvo.grupo_id}:${alvo.atividade_id}`, {
      codigo: devolutiva.codigo,
      nota: item.nota,
      notaDevolutiva: devolutiva.total,
      notaLancada: alvo.nota_escrita,
      notaGravada
    });
  }
  return resumo;
}
