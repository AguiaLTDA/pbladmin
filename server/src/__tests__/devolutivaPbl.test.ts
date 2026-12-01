import { describe, expect, it } from 'vitest';
import { interpretarDevolutiva, type LinhaPdf } from '../services/devolutivaPbl';

// Linhas como o pdfjs as devolve depois de agrupadas: cada célula com a posição x.
// Os dados são fictícios; as colunas seguem o layout real das devolutivas.
const l = (pagina: number, ...celulas: [number, string][]): LinhaPdf => ({
  pagina,
  celulas: celulas.map(([x, texto]) => ({ x, texto }))
});

const rodape = (pagina: number) =>
  l(pagina, [57, '2º Curso Exemplo · Grupo Fictício · PBL-MAT-TESTE001'], [509, `Página ${pagina}`]);
const cabecalhoTabela = (pagina: number) =>
  l(pagina, [63, 'Item'], [136, 'O que o caso pedia'], [267, 'Situação'], [329, 'Observação']);

const devolutiva: LinhaPdf[] = [
  l(1, [63, 'Devolutiva do PBL escrito — 2026/2']),
  l(1, [63, 'Centro Universitário Exemplo · Programa de Aprendizagem Baseada em Problemas']),
  l(1, [63, 'Turma'], [176, '2º Curso Exemplo']),
  l(1, [63, 'Grupo'], [176, 'Grupo Fictício']),
  l(1, [63, 'Código da atividade'], [176, 'PBL-MAT-TESTE001']),
  l(1, [63, 'Caso (norteador)'], [176, 'O CASO QUE CONTINUA']),
  l(1, [176, 'NA LINHA DE BAIXO']),
  l(1, [63, 'Arquivo avaliado'], [176, 'relatorio.pdf']),
  l(1, [63, 'Data de envio'], [176, '06/11/2026, 10:00:00 (após o prazo de 04/11/2026)']),
  l(1, [63, 'Nota do PBL escrito']),
  l(1, [63, 'Critério (Manual do Aluno, seção 6.1)'], [420, 'Máximo'], [500, 'Nota']),
  l(1, [63, 'Fundamentação teórica'], [420, '0,4'], [500, '0,3']),
  l(1, [63, 'Coerência entre problema, hipóteses e conclusão'], [420, '0,3'], [500, '0,2']),
  l(1, [63, 'Redação e normalização (ABNT, mínimo de cinco fontes confiáveis)'], [420, '0,2'], [500, '0,1']),
  l(1, [63, 'Cumprimento do prazo'], [420, '0,1'], [500, '0,0']),
  l(1, [63, 'Desconto por envio após 04/11/2026'], [500, '-0,12']),
  l(1, [63, 'Total'], [420, '1,0'], [500, '0,48']),
  l(1, [63, 'Nota sugerida, sujeita à conferência da coordenação antes do lançamento no sistema.']),
  l(1, [63, 'Parecer']),
  l(1, [63, 'Primeira linha do parecer,']),
  l(1, [63, 'segunda linha do parecer.']),
  l(1, [63, 'Justificativa por critério']),
  l(1, [63, 'Fundamentação 0,3: boa base.']),
  l(1, [63, 'Coerência 0,2: parcial.']),
  l(1, [63, 'Perguntas e desafios do norteador']),
  cabecalhoTabela(1),
  l(1, [63, 'Provocação 1'], [136, 'Levantar requisitos'], [267, 'Parcial'], [329, 'Fez parte']),
  l(1, [136, 'com usuários'], [329, 'do levantamento.']),
  rodape(1),
  cabecalhoTabela(2),
  l(2, [329, 'Continua depois da quebra.']),
  l(2, [63, 'Entrega:'], [136, 'Protótipo'], [267, 'Não'], [329, 'Não há protótipo.']),
  l(2, [63, 'Aplicação web'], [267, 'respondido']),
  l(2, [63, 'Pontos fortes']),
  l(2, [65, '•'], [75, 'Usou os dados do caso']),
  l(2, [75, 'com cuidado.']),
  l(2, [65, '•'], [75, 'Texto claro.']),
  l(2, [63, 'Pontos a melhorar']),
  l(2, [65, '•'], [75, 'Incluir fontes']),
  rodape(2),
  l(3, [75, 'confiáveis.']),
  rodape(3)
];

describe('leitura da devolutiva do PBL escrito', () => {
  it('lê o cabeçalho, juntando valores que quebram de linha', () => {
    const d = interpretarDevolutiva(devolutiva);
    expect(d).toMatchObject({
      turma: '2º Curso Exemplo',
      grupo: 'Grupo Fictício',
      codigo: 'PBL-MAT-TESTE001',
      caso: 'O CASO QUE CONTINUA NA LINHA DE BAIXO',
      arquivoAvaliado: 'relatorio.pdf',
      dataEnvio: '06/11/2026, 10:00:00 (após o prazo de 04/11/2026)'
    });
  });

  it('lê as notas por critério, o desconto e o total', () => {
    const d = interpretarDevolutiva(devolutiva);
    expect(d.criterios).toEqual([
      { criterio: 'Fundamentação teórica', maximo: 0.4, nota: 0.3 },
      { criterio: 'Coerência entre problema, hipóteses e conclusão', maximo: 0.3, nota: 0.2 },
      { criterio: 'Redação e normalização (ABNT, mínimo de cinco fontes confiáveis)', maximo: 0.2, nota: 0.1 },
      { criterio: 'Cumprimento do prazo', maximo: 0.1, nota: 0 }
    ]);
    expect(d.desconto).toBe(0.12);
    expect(d.total).toBe(0.48);
    expect(d.notaAntesDesconto).toBe(0.6);
  });

  it('junta as linhas do parecer e da justificativa em texto corrido', () => {
    const d = interpretarDevolutiva(devolutiva);
    expect(d.parecer).toBe('Primeira linha do parecer, segunda linha do parecer.');
    expect(d.justificativa).toBe('Fundamentação 0,3: boa base. Coerência 0,2: parcial.');
  });

  it('monta a tabela de perguntas sem rodapé nem cabeçalho repetido', () => {
    const d = interpretarDevolutiva(devolutiva);
    expect(d.itens).toEqual([
      {
        item: 'Provocação 1',
        pedido: 'Levantar requisitos com usuários',
        situacao: 'Parcial',
        observacao: 'Fez parte do levantamento. Continua depois da quebra.'
      },
      { item: 'Entrega: Aplicação web', pedido: 'Protótipo', situacao: 'Não respondido', observacao: 'Não há protótipo.' }
    ]);
  });

  it('lê os pontos fortes e a melhorar, mesmo quando o tópico atravessa a página', () => {
    const d = interpretarDevolutiva(devolutiva);
    expect(d.pontosFortes).toEqual(['Usou os dados do caso com cuidado.', 'Texto claro.']);
    expect(d.pontosMelhorar).toEqual(['Incluir fontes confiáveis.']);
  });

  it('recusa um PDF sem código da atividade ou sem total', () => {
    const semCodigo = devolutiva.filter((linha) => linha.celulas[0].texto !== 'Código da atividade');
    expect(() => interpretarDevolutiva(semCodigo)).toThrow(/código da atividade/i);
    const semTotal = devolutiva.filter((linha) => linha.celulas[0].texto !== 'Total');
    expect(() => interpretarDevolutiva(semTotal)).toThrow(/total/i);
  });
});
