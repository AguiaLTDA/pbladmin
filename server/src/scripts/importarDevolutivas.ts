/**
 * Importa as devolutivas do PBL escrito (um PDF por grupo, o código da atividade
 * no nome: "Devolutiva_PBL_escrito_PBL-MAT-XXXX.pdf") a partir de uma pasta local.
 *
 * Sem --aplicar, só lê os PDFs e mostra o que faria: com qual grupo cada um casa,
 * quais notas seriam gravadas e quais divergem da nota já lançada. Com --aplicar,
 * envia cada PDF ao Google Drive, guarda o conteúdo em devolutivas_pbl e grava a
 * nota escrita nas entregas que ainda não têm nota. Nota já lançada não muda.
 * Pode ser repetido: o mesmo PDF não é enviado de novo.
 *
 * Os PDFs têm dados de alunos: rode com o .env do ambiente de destino e não
 * coloque a pasta dentro do repositório.
 *
 * Uso: npx tsx src/scripts/importarDevolutivas.ts <pasta> [--aplicar]
 */
import fs from 'fs';
import path from 'path';
import { getAsync } from '../config/db';
import { initAndSeedDb } from '../db/seed';
import { runMigrations } from '../db/migrate';
import { interpretarDevolutiva } from '../services/devolutivaPbl';
import { extrairLinhasPdf } from '../services/devolutivaPdf';
import { aplicarImportacao, planejarImportacao, type DevolutivaLida } from '../services/importacaoDevolutivas';

const fmt = (n: number | null | undefined) => (n == null ? '—' : Number(n).toFixed(2).replace('.', ','));

function listarPdfs(pasta: string): string[] {
  const encontrados: string[] = [];
  for (const entrada of fs.readdirSync(pasta, { withFileTypes: true })) {
    const caminho = path.join(pasta, entrada.name);
    if (entrada.isDirectory()) encontrados.push(...listarPdfs(caminho));
    else if (entrada.isFile() && entrada.name.toLowerCase().endsWith('.pdf')) encontrados.push(caminho);
  }
  return encontrados.sort();
}

async function main() {
  const args = process.argv.slice(2);
  const aplicar = args.includes('--aplicar');
  const pasta = args.find((a) => !a.startsWith('--'));
  if (!pasta || !fs.existsSync(pasta) || !fs.statSync(pasta).isDirectory()) {
    throw new Error('Informe a pasta com os PDFs: npx tsx src/scripts/importarDevolutivas.ts <pasta> [--aplicar]');
  }

  const lidas: DevolutivaLida[] = [];
  let falhas = 0;
  for (const arquivo of listarPdfs(path.resolve(pasta))) {
    try {
      lidas.push({ arquivo, devolutiva: interpretarDevolutiva(await extrairLinhasPdf(fs.readFileSync(arquivo))) });
    } catch (err) {
      falhas += 1;
      console.error(`NÃO LIDO  ${path.basename(arquivo)}: ${(err as Error).message}`);
    }
  }
  const repetidos = lidas.filter((l, i) => lidas.findIndex((o) => o.devolutiva.codigo === l.devolutiva.codigo) !== i);
  if (repetidos.length) {
    throw new Error(`Há mais de um PDF para: ${[...new Set(repetidos.map((r) => r.devolutiva.codigo))].join(', ')}.`);
  }
  console.log(`${lidas.length} devolutiva(s) lida(s)${falhas ? `, ${falhas} com erro` : ''}.`);

  await initAndSeedDb();
  await runMigrations();
  const plano = await planejarImportacao(lidas);

  const rotulo: Record<string, string> = {
    NOVA: 'grava a nota',
    COMENTARIO_SEM_NOTA: 'grava a nota (mantém o comentário do professor)',
    IGUAL: 'nota já lançada, igual',
    DIVERGENTE: 'NOTA DIFERENTE da lançada, mantém a lançada'
  };
  for (const item of plano.itens) {
    const d = item.devolutiva;
    const onde = `${d.turma} · ${d.grupo} · ${d.codigo}`;
    if (!item.alvo) {
      const motivo = {
        SEM_ENTREGA: 'atividade sem entrega final de grupo',
        SEM_ATIVIDADE: 'código não existe no banco',
        AMBIGUA: item.avisos.join(' ')
      }[item.situacao as 'SEM_ENTREGA' | 'SEM_ATIVIDADE' | 'AMBIGUA'];
      console.log(`IGNORADA  ${onde}: ${motivo}`);
      continue;
    }
    const lancada = item.nota === 'IGUAL' || item.nota === 'DIVERGENTE' ? ` (lançada ${fmt(item.alvo.nota_escrita)})` : '';
    console.log(`${item.nota === 'DIVERGENTE' ? 'ATENÇÃO  ' : 'OK       '} ${onde}: devolutiva ${fmt(d.total)}${lancada} → ${rotulo[item.nota!]}`);
    for (const aviso of item.avisos) console.log(`          ${aviso}`);
  }
  for (const g of plano.gruposSemDevolutiva) {
    console.log(`SEM PDF   ${g.turma_nome} · ${g.grupo_nome} · ${g.codigo_unico}: entrega sem devolutiva (nota lançada ${fmt(g.nota_escrita)})`);
  }

  const contar = (nota: string) => plano.itens.filter((i) => i.nota === nota).length;
  console.log(
    `\nResumo: ${plano.itens.filter((i) => i.alvo).length} casadas · ${contar('NOVA') + contar('COMENTARIO_SEM_NOTA')} notas a gravar · ` +
      `${contar('IGUAL')} iguais · ${contar('DIVERGENTE')} divergentes · ${plano.itens.filter((i) => !i.alvo).length} ignoradas · ` +
      `${plano.gruposSemDevolutiva.length} grupos sem devolutiva.`
  );

  if (!aplicar) {
    console.log('Simulação: nada foi gravado. Rode de novo com --aplicar para importar.');
    return;
  }

  const admin = await getAsync<{ id: number }>(
    `SELECT id FROM usuarios WHERE perfil_id = 1 AND ativo = 1 AND deletado_em IS NULL ORDER BY id ASC LIMIT 1`
  );
  if (!admin) throw new Error('Nenhum usuário ADMIN ativo encontrado.');
  const resumo = await aplicarImportacao(plano.itens, (arquivo) => fs.readFileSync(arquivo), admin.id);
  console.log(`Importadas ${resumo.importadas} devolutiva(s); ${resumo.notasGravadas} nota(s) gravada(s); ${resumo.ignoradas} ignorada(s).`);
  console.log('Os alunos só veem as notas depois da divulgação em Admin → Notas do PBL.');
}

main()
  .catch((err) => {
    console.error('Erro ao importar as devolutivas:', err.message || err);
    process.exitCode = 1;
  })
  .finally(() => process.exit());
