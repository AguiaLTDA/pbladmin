import type { LinhaPdf } from './devolutivaPbl';

// Distâncias em pontos do PDF. Itens na mesma altura (±2) formam uma linha; um
// espaço maior que 4 entre dois itens abre uma célula nova. Parágrafos
// justificados também se partem em células, mas cada célula cai na coluna certa
// pela posição x e os textos corridos são reunidos com espaço na interpretação.
const TOLERANCIA_Y = 2;
const ESPACO_NOVA_CELULA = 4;

/** Converte o PDF em linhas de células com posição x, de cima para baixo. */
export async function extrairLinhasPdf(buffer: Buffer): Promise<LinhaPdf[]> {
  // pdfjs é ESM e pesado: só carrega quando uma importação de devolutivas roda.
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const tarefa = pdfjs.getDocument({
    data: new Uint8Array(buffer),
    useSystemFonts: true
  });
  const documento = await tarefa.promise;

  const linhas: LinhaPdf[] = [];
  try {
    for (let numero = 1; numero <= documento.numPages; numero++) {
      const pagina = await documento.getPage(numero);
      const conteudo = await pagina.getTextContent();
      const porAltura: { y: number; itens: { x: number; largura: number; texto: string }[] }[] = [];
      for (const item of conteudo.items) {
        if (!('str' in item) || !item.str.trim()) continue;
        const [, , , , x, y] = item.transform as number[];
        let grupo = porAltura.find((g) => Math.abs(g.y - y) <= TOLERANCIA_Y);
        if (!grupo) {
          grupo = { y, itens: [] };
          porAltura.push(grupo);
        }
        grupo.itens.push({ x, largura: item.width, texto: item.str });
      }

      porAltura.sort((a, b) => b.y - a.y);
      for (const grupo of porAltura) {
        grupo.itens.sort((a, b) => a.x - b.x);
        const celulas: LinhaPdf['celulas'] = [];
        let fim: number | null = null;
        for (const item of grupo.itens) {
          const ultima = celulas[celulas.length - 1];
          if (ultima && fim !== null && item.x - fim <= ESPACO_NOVA_CELULA) {
            ultima.texto += (item.x - fim > 0.5 ? ' ' : '') + item.texto;
          } else {
            celulas.push({ x: Math.round(item.x), texto: item.texto });
          }
          fim = item.x + item.largura;
        }
        linhas.push({
          pagina: numero,
          celulas: celulas.map((c) => ({ x: c.x, texto: c.texto.replace(/\s+/g, ' ').trim() })).filter((c) => c.texto)
        });
      }
    }
  } finally {
    await tarefa.destroy();
  }
  return linhas;
}
