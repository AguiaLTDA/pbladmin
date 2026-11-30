import { describe, expect, it } from 'vitest';
import { normalizarNome, vincularAvaliadores } from '../services/vinculoAvaliadorBanca';

const docentes = [
  { id: 25, nome: 'Felipe Oliveira Souza', email: 'felipe.souza@ivc.br' },
  { id: 33, nome: 'Luis Felipe Oliveira Ribeiro', email: 'luis.ribeiro@ivc.br' },
  { id: 39, nome: 'Jussara Placido Rangel Pereira', email: 'jussara.pereira@ivc.br' },
  { id: 2, nome: 'Profa. Jussara Matos', email: 'prof.jussara@pbl.edu.br' },
  { id: 325, nome: 'Rafaela Grobério Cazaroto', email: 'rafaela.groberio@ivc.br' },
  { id: 44, nome: 'Luciano Vignatti', email: 'luciano.vignatti@ivc.br' },
  { id: 30, nome: 'Yan Dantas', email: 'yan.dantas@ivc.br' },
  { id: 50, nome: 'Ana Maria Costa', email: 'ana.costa@ivc.br' },
  { id: 51, nome: 'Ana Maria Costa', email: 'ana.costa2@ivc.br' }
];

const av = (id: number, avaliador_email: string, avaliador_nome: string, avaliador_id: number | null = null) => ({
  id,
  avaliador_id,
  avaliador_email,
  avaliador_nome
});

describe('vínculo do avaliador da banca com o docente', () => {
  it('normaliza acento, caixa, pontuação e espaços', () => {
    expect(normalizarNome('  Luciano  VIGNATTI ')).toBe('luciano vignatti');
    expect(normalizarNome('Estevão Gonçalves')).toBe('estevao goncalves');
  });

  it('usa o login quando a avaliação foi feita na plataforma', () => {
    const r = vincularAvaliadores([av(1, 'x@y.com', 'Qualquer', 39)], docentes, new Map());
    expect(r.get(1)).toMatchObject({ usuarioId: 39, criterio: 'login' });
  });

  it('casa pelo e-mail institucional, ignorando a caixa', () => {
    const r = vincularAvaliadores([av(1, 'Luis.Ribeiro@ivc.br', 'Outro Nome')], docentes, new Map());
    expect(r.get(1)).toMatchObject({ usuarioId: 33, criterio: 'email' });
  });

  it('casa e-mail pessoal pelo nome completo normalizado', () => {
    const r = vincularAvaliadores(
      [av(1, 'felipeosq@gmail.com', 'FELIPE OLIVEIRA SOUZA'), av(2, 'luciano@gmail.com', 'Luciano  Vignatti')],
      docentes,
      new Map()
    );
    expect(r.get(1)).toMatchObject({ usuarioId: 25, criterio: 'nome' });
    expect(r.get(2)).toMatchObject({ usuarioId: 44, criterio: 'nome' });
  });

  it('casa nomes em ordem diferente ou com sobrenome a mais', () => {
    const r = vincularAvaliadores(
      [av(1, 'rafaela.cazaroto@ivc.br', 'Rafaela Barreto Cazaroto Grobério'), av(2, 'rafa@gmail.com', 'Rafaela Barreto Cazaroto Grobério')],
      docentes,
      new Map()
    );
    // Mesmo domínio do e-mail cadastrado: confirmado. E-mail externo: só provável.
    expect(r.get(1)).toMatchObject({ usuarioId: 325, criterio: 'nome_parcial', confirmado: true });
    expect(r.get(2)).toMatchObject({ usuarioId: 325, criterio: 'nome_parcial', confirmado: false });
  });

  it('usa os nomes registrados na auditoria do link público para o mesmo e-mail', () => {
    const nomes = new Map([['jussaraprp@hotmail.com', ['Jussara P.', 'Jussara Placido Rangel Pereira']]]);
    const r = vincularAvaliadores([av(1, 'jussaraprp@hotmail.com', 'Jussara P.')], docentes, nomes);
    expect(r.get(1)).toMatchObject({ usuarioId: 39, criterio: 'nome' });
  });

  it('não vincula com nome curto, ambíguo ou desconhecido', () => {
    const r = vincularAvaliadores(
      [av(1, 'y@gmail.com', 'Yan'), av(2, 'ana@gmail.com', 'Ana Maria Costa'), av(3, 'z@gmail.com', 'Fulano de Tal')],
      docentes,
      new Map()
    );
    expect(r.get(1)).toBeNull();
    expect(r.get(2)).toBeNull();
    expect(r.get(3)).toBeNull();
  });
});
