/**
 * Leitura das devolutivas do PBL escrito (PDFs gerados pela coordenação, um por
 * grupo). O PDF chega aqui já convertido em linhas com a posição x de cada
 * célula (ver `extrairLinhasPdf`); este módulo só interpreta o layout.
 */

export interface CelulaPdf {
  x: number;
  texto: string;
}

export interface LinhaPdf {
  pagina: number;
  celulas: CelulaPdf[];
}

export interface CriterioDevolutiva {
  criterio: string;
  maximo: number;
  nota: number;
}

export interface ItemDevolutiva {
  item: string;
  pedido: string;
  situacao: string;
  observacao: string;
}

export interface Devolutiva {
  turma: string;
  grupo: string;
  codigo: string;
  caso: string;
  arquivoAvaliado: string;
  dataEnvio: string;
  criterios: CriterioDevolutiva[];
  desconto: number;
  total: number;
  notaAntesDesconto: number;
  parecer: string;
  justificativa: string;
  itens: ItemDevolutiva[];
  pontosFortes: string[];
  pontosMelhorar: string[];
}

type Secao = 'CABECALHO' | 'NOTA' | 'PARECER' | 'JUSTIFICATIVA' | 'PERGUNTAS' | 'FORTES' | 'MELHORAR';

const SECOES: Record<string, Secao> = {
  'Nota do PBL escrito': 'NOTA',
  Parecer: 'PARECER',
  'Justificativa por critério': 'JUSTIFICATIVA',
  'Perguntas e desafios do norteador': 'PERGUNTAS',
  'Pontos fortes': 'FORTES',
  'Pontos a melhorar': 'MELHORAR'
};

const CAMPOS_CABECALHO: Record<string, keyof Devolutiva> = {
  Turma: 'turma',
  Grupo: 'grupo',
  'Código da atividade': 'codigo',
  'Caso (norteador)': 'caso',
  'Arquivo avaliado': 'arquivoAvaliado',
  'Data de envio': 'dataEnvio'
};

const COLUNAS_PERGUNTAS = ['item', 'pedido', 'situacao', 'observacao'] as const;
const TOLERANCIA_X = 3;

const juntar = (a: string, b: string) => (a ? `${a} ${b}` : b).trim();
const arred = (n: number) => Number(n.toFixed(2));

function numero(texto: string): number {
  const n = Number(texto.trim().replace(/\s/g, '').replace(',', '.'));
  if (!Number.isFinite(n)) throw new Error(`Valor numérico inválido na devolutiva: "${texto}".`);
  return n;
}

const ehRodape = (linha: LinhaPdf) => /^Página \d+$/.test(linha.celulas[linha.celulas.length - 1]?.texto.trim() ?? '');
const ehCabecalhoTabela = (linha: LinhaPdf) =>
  linha.celulas.length === 4 && linha.celulas[0].texto === 'Item' && linha.celulas[2].texto === 'Situação';

export function interpretarDevolutiva(linhas: LinhaPdf[]): Devolutiva {
  const d: Devolutiva = {
    turma: '',
    grupo: '',
    codigo: '',
    caso: '',
    arquivoAvaliado: '',
    dataEnvio: '',
    criterios: [],
    desconto: 0,
    total: Number.NaN,
    notaAntesDesconto: 0,
    parecer: '',
    justificativa: '',
    itens: [],
    pontosFortes: [],
    pontosMelhorar: []
  };

  let secao: Secao = 'CABECALHO';
  let campoAtual: keyof Devolutiva | null = null;
  let colunas: number[] | null = null;
  let itemAtual: ItemDevolutiva | null = null;

  for (const linha of linhas) {
    if (linha.celulas.length === 0 || ehRodape(linha)) continue;
    const primeira = linha.celulas[0].texto.trim();
    const novaSecao = linha.celulas.length === 1 ? SECOES[primeira] : undefined;
    if (novaSecao) {
      secao = novaSecao;
      continue;
    }

    switch (secao) {
      case 'CABECALHO': {
        const campo = CAMPOS_CABECALHO[primeira];
        if (campo && linha.celulas.length >= 2) {
          campoAtual = campo;
          (d[campo] as string) = linha.celulas.slice(1).map((c) => c.texto.trim()).join(' ');
        } else if (campoAtual) {
          // Valor que quebrou de linha: a continuação vem sozinha na coluna do valor.
          (d[campoAtual] as string) = juntar(d[campoAtual] as string, linha.celulas.map((c) => c.texto.trim()).join(' '));
        }
        break;
      }
      case 'NOTA': {
        const textos = linha.celulas.map((c) => c.texto.trim());
        if (textos[0] === 'Total' && textos.length >= 3) d.total = numero(textos[2]);
        else if (/^Desconto/i.test(textos[0]) && textos.length >= 2) d.desconto = Math.abs(numero(textos[textos.length - 1]));
        else if (textos.length === 3 && /^-?[\d,]+$/.test(textos[1]) && /^-?[\d,]+$/.test(textos[2])) {
          d.criterios.push({ criterio: textos[0], maximo: numero(textos[1]), nota: numero(textos[2]) });
        }
        break;
      }
      case 'PARECER':
        d.parecer = juntar(d.parecer, linha.celulas.map((c) => c.texto.trim()).join(' '));
        break;
      case 'JUSTIFICATIVA':
        d.justificativa = juntar(d.justificativa, linha.celulas.map((c) => c.texto.trim()).join(' '));
        break;
      case 'PERGUNTAS': {
        if (ehCabecalhoTabela(linha)) {
          colunas = linha.celulas.map((c) => c.x);
          break;
        }
        if (!colunas) break;
        const porColuna: Partial<Record<(typeof COLUNAS_PERGUNTAS)[number], string>> = {};
        for (const celula of linha.celulas) {
          let indice = 0;
          colunas.forEach((x, i) => {
            if (celula.x + TOLERANCIA_X >= x) indice = i;
          });
          const chave = COLUNAS_PERGUNTAS[indice];
          porColuna[chave] = juntar(porColuna[chave] ?? '', celula.texto.trim());
        }
        // Uma pergunta nova traz o item e a situação na primeira linha. A situação
        // começa com maiúscula ("Parcial", "Não"); a continuação dela, não ("respondido").
        if (porColuna.item && /^\p{Lu}/u.test(porColuna.situacao ?? '')) {
          itemAtual = { item: '', pedido: '', situacao: '', observacao: '' };
          d.itens.push(itemAtual);
        }
        if (!itemAtual) break;
        for (const chave of COLUNAS_PERGUNTAS) {
          if (porColuna[chave]) itemAtual[chave] = juntar(itemAtual[chave], porColuna[chave]!);
        }
        break;
      }
      case 'FORTES':
      case 'MELHORAR': {
        const lista = secao === 'FORTES' ? d.pontosFortes : d.pontosMelhorar;
        const textos = linha.celulas.map((c) => c.texto.trim());
        if (textos[0] === '•') lista.push(textos.slice(1).join(' '));
        else if (lista.length) lista[lista.length - 1] = juntar(lista[lista.length - 1], textos.join(' '));
        break;
      }
    }
  }

  if (!d.codigo) throw new Error('Devolutiva sem código da atividade.');
  if (!Number.isFinite(d.total)) throw new Error(`Devolutiva ${d.codigo} sem nota total.`);
  d.notaAntesDesconto = arred(d.criterios.reduce((soma, c) => soma + c.nota, 0));
  return d;
}
