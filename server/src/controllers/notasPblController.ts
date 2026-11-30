import { Response } from 'express';
import { AuthenticatedRequest } from '../middleware/auth';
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
