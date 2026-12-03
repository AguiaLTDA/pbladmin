import { Response } from 'express';
import { AuthenticatedRequest } from '../middleware/auth';
import type { Devolutiva } from '../services/devolutivaPbl';
import {
  aplicarImportacao,
  codigosRepetidos,
  lerDevolutivas,
  planejarImportacao,
  resumirItem,
  type DevolutivaLida
} from '../services/importacaoDevolutivas';
import { carregarNotasDoAluno, definirDivulgacao, listarDivulgacoes } from '../services/notasAluno';
import { carregarNotasPbl } from '../services/notasPbl';
import { carregarNotasDoProfessor } from '../services/notasProfessor';
import {
  aplicarImportacaoOficial,
  lerPlanilhaNotasOficiais,
  listarImportacoesOficiais,
  planejarImportacaoOficial,
  resumirItemOficial,
  type VinculoManual
} from '../services/notasOficiaisPbl';
import { gerarPlanilhaNotasPbl } from '../services/planilhaNotasPbl';

const idPositivo = (v: unknown) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : undefined;
};

const filtros = (req: AuthenticatedRequest) => ({
  periodo: typeof req.query.periodo === 'string' && req.query.periodo.trim() ? req.query.periodo.trim() : undefined,
  cursoId: idPositivo(req.query.cursoId),
  turmaId: idPositivo(req.query.turmaId),
  grupoId: idPositivo(req.query.grupoId)
});

export async function listarNotasPbl(req: AuthenticatedRequest, res: Response) {
  try {
    return res.json(await carregarNotasPbl(filtros(req)));
  } catch (err) {
    console.error('Erro ao consolidar as notas do PBL:', err);
    return res.status(500).json({ message: 'Erro ao carregar as notas do PBL.' });
  }
}

export async function exportarNotasPblExcel(req: AuthenticatedRequest, res: Response) {
  try {
    const planilha = await gerarPlanilhaNotasPbl(await carregarNotasPbl(filtros(req)));
    const data = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="notas-pbl-${data}.xlsx"`);
    return res.send(planilha);
  } catch (err) {
    console.error('Erro ao exportar as notas do PBL:', err);
    return res.status(500).json({ message: 'Erro ao exportar as notas do PBL em Excel.' });
  }
}

/** Aba "Minhas notas" do aluno: notas e devolutiva do grupo, se o período já foi divulgado. */
export async function minhasNotasPbl(req: AuthenticatedRequest, res: Response) {
  try {
    if (!req.user) return res.status(401).json({ message: 'Não autenticado.' });
    return res.json(await carregarNotasDoAluno(req.user.id));
  } catch (err) {
    console.error('Erro ao carregar as notas do aluno:', err);
    return res.status(500).json({ message: 'Erro ao carregar suas notas.' });
  }
}

/** Professor: notas e devolutiva dos grupos em que ele avaliou na banca. */
export async function notasPblDoProfessor(req: AuthenticatedRequest, res: Response) {
  try {
    if (!req.user) return res.status(401).json({ message: 'Não autenticado.' });
    return res.json(await carregarNotasDoProfessor(req.user.id));
  } catch (err) {
    console.error('Erro ao carregar as notas dos grupos da banca do professor:', err);
    return res.status(500).json({ message: 'Erro ao carregar as notas dos grupos da sua banca.' });
  }
}

export async function listarDivulgacaoNotasPbl(_req: AuthenticatedRequest, res: Response) {
  try {
    return res.json(await listarDivulgacoes());
  } catch (err) {
    console.error('Erro ao listar a divulgação das notas do PBL:', err);
    return res.status(500).json({ message: 'Erro ao carregar a divulgação das notas.' });
  }
}

export async function definirDivulgacaoNotasPbl(req: AuthenticatedRequest, res: Response) {
  const periodoId = idPositivo(req.params.periodoId);
  if (!req.user) return res.status(401).json({ message: 'Não autenticado.' });
  if (!periodoId || typeof req.body?.divulgar !== 'boolean') {
    return res.status(400).json({ message: 'Informe o período e se as notas devem ser divulgadas.' });
  }
  try {
    await definirDivulgacao(periodoId, req.body.divulgar, req.user.id);
    return res.json(await listarDivulgacoes());
  } catch (err) {
    console.error('Erro ao definir a divulgação das notas do PBL:', err);
    return res.status(500).json({ message: 'Erro ao salvar a divulgação das notas.' });
  }
}

const ehDevolutiva = (d: any): d is Devolutiva =>
  d && typeof d.codigo === 'string' && /^PBL-[A-Z0-9]+-[A-Z0-9]+$/.test(d.codigo) &&
  typeof d.total === 'number' && Number.isFinite(d.total) && d.total >= 0 && d.total <= 1 &&
  typeof d.notaAntesDesconto === 'number' && typeof d.desconto === 'number' &&
  Array.isArray(d.criterios) && Array.isArray(d.itens) && Array.isArray(d.pontosFortes) && Array.isArray(d.pontosMelhorar);

/**
 * ADMIN: importa as devolutivas do PBL escrito (PDFs no campo `pdfs`). Sem
 * `?aplicar=1` só simula. O servidor lê os PDFs; quem já os leu pode mandar o
 * conteúdo em `devolutivas` (JSON: [{ arquivo, devolutiva }]) junto dos PDFs.
 */
export async function importarDevolutivasPbl(req: AuthenticatedRequest, res: Response) {
  if (!req.user) return res.status(401).json({ message: 'Não autenticado.' });
  const arquivos = (Array.isArray(req.files) ? req.files : []) as { originalname: string; buffer: Buffer }[];
  if (!arquivos.length) return res.status(400).json({ message: 'Envie ao menos um PDF de devolutiva.' });
  const pdfs = new Map(arquivos.map((a) => [a.originalname, a.buffer]));
  const aplicar = req.query.aplicar === '1' || req.query.aplicar === 'true';

  try {
    let lidas: DevolutivaLida[];
    let falhas: { arquivo: string; erro: string }[] = [];
    if (typeof req.body?.devolutivas === 'string') {
      let recebidas: unknown;
      try {
        recebidas = JSON.parse(req.body.devolutivas);
      } catch {
        return res.status(400).json({ message: 'O campo devolutivas não é um JSON válido.' });
      }
      if (!Array.isArray(recebidas) || recebidas.some((r: any) => !r || !pdfs.has(r.arquivo) || !ehDevolutiva(r.devolutiva))) {
        return res.status(400).json({ message: 'Cada devolutiva precisa do conteúdo completo e de um PDF enviado com o mesmo nome.' });
      }
      lidas = recebidas as DevolutivaLida[];
    } else {
      ({ lidas, falhas } = await lerDevolutivas(arquivos.map((a) => ({ nome: a.originalname, buffer: a.buffer }))));
    }

    const repetidos = codigosRepetidos(lidas);
    if (repetidos.length) return res.status(400).json({ message: `Há mais de um PDF para: ${repetidos.join(', ')}.` });

    const plano = await planejarImportacao(lidas);
    const resumo = aplicar ? await aplicarImportacao(plano.itens, (nome) => pdfs.get(nome)!, req.user.id) : null;
    return res.json({
      aplicado: aplicar,
      resumo,
      falhas,
      itens: plano.itens.map(resumirItem),
      gruposSemDevolutiva: plano.gruposSemDevolutiva.map((g) => ({
        turma: g.turma_nome, grupo: g.grupo_nome, codigo: g.codigo_unico, notaLancada: g.nota_escrita
      }))
    });
  } catch (err) {
    console.error('Erro ao importar as devolutivas do PBL:', err);
    return res.status(500).json({ message: 'Erro ao importar as devolutivas.' });
  }
}

const ehVinculo = (v: any): v is VinculoManual =>
  v && typeof v.aba === 'string' && Number.isInteger(v.linha) && v.linha > 0 && Number.isInteger(v.usuario_id) && v.usuario_id > 0;

/**
 * ADMIN: importa a planilha oficial de notas do PBL (campo `planilha`, .xlsx), uma
 * linha por aluno. Sem `?aplicar=1` só simula e mostra quem não casou com um aluno.
 * `vinculos` (JSON: [{ aba, linha, usuario_id }]) indica o aluno das linhas sem par.
 */
export async function importarNotasOficiaisPbl(req: AuthenticatedRequest, res: Response) {
  if (!req.user) return res.status(401).json({ message: 'Não autenticado.' });
  const arquivo = (req as any).file as { originalname: string; buffer: Buffer } | undefined;
  if (!arquivo?.buffer?.length) return res.status(400).json({ message: 'Envie a planilha (.xlsx) das notas oficiais.' });
  const aplicar = req.query.aplicar === '1' || req.query.aplicar === 'true';
  const periodoId = idPositivo(req.query.periodo ?? req.body?.periodo);

  let vinculos: VinculoManual[] = [];
  if (typeof req.body?.vinculos === 'string' && req.body.vinculos.trim()) {
    let recebidos: unknown;
    try {
      recebidos = JSON.parse(req.body.vinculos);
    } catch {
      return res.status(400).json({ message: 'O campo vinculos não é um JSON válido.' });
    }
    if (!Array.isArray(recebidos) || !recebidos.every(ehVinculo)) {
      return res.status(400).json({ message: 'Cada vínculo precisa da aba, da linha e do id do aluno.' });
    }
    vinculos = recebidos;
  }

  let lidas: Awaited<ReturnType<typeof lerPlanilhaNotasOficiais>>;
  try {
    lidas = await lerPlanilhaNotasOficiais(arquivo.buffer);
  } catch {
    return res.status(400).json({ message: 'Não foi possível ler a planilha. Envie o arquivo .xlsx.' });
  }
  if (!lidas.linhas.length) {
    return res.status(400).json({ message: 'A planilha não tem linhas de notas.', errosPlanilha: lidas.erros });
  }

  try {
    const itens = await planejarImportacaoOficial(lidas.linhas, { periodoId, vinculos });
    const contagem: Record<string, number> = {};
    for (const i of itens) contagem[i.situacao] = (contagem[i.situacao] ?? 0) + 1;
    if (aplicar && !contagem.CASADA) {
      return res.status(400).json({ message: 'Nenhuma linha casou com um aluno; nada foi gravado.', contagem });
    }
    const resumo = aplicar ? await aplicarImportacaoOficial(itens, req.user.id, arquivo.originalname) : null;
    return res.json({ aplicado: aplicar, resumo, errosPlanilha: lidas.erros, contagem, itens: itens.map(resumirItemOficial) });
  } catch (err) {
    console.error('Erro ao importar as notas oficiais do PBL:', err);
    return res.status(500).json({ message: 'Erro ao importar as notas oficiais.' });
  }
}

export async function listarNotasOficiaisPbl(_req: AuthenticatedRequest, res: Response) {
  try {
    return res.json(await listarImportacoesOficiais());
  } catch (err) {
    console.error('Erro ao listar as notas oficiais do PBL:', err);
    return res.status(500).json({ message: 'Erro ao carregar as notas oficiais.' });
  }
}
