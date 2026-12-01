import { Response } from 'express';
import { AuthenticatedRequest } from '../middleware/auth';
import { carregarNotasDoAluno, definirDivulgacao, listarDivulgacoes } from '../services/notasAluno';
import { carregarNotasPbl } from '../services/notasPbl';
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
