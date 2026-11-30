// Vínculo entre quem avaliou a banca e o docente cadastrado na plataforma.
// O formulário público não exige login: o avaliador digita e-mail e nome, e parte
// dos docentes usou e-mail pessoal. A ordem dos critérios vai do mais confiável ao
// menos confiável, e os critérios por nome só valem quando apontam um único docente.

export type Docente = { id: number; nome: string; email: string | null };
export type AvaliacaoParaVinculo = {
  id: number;
  avaliador_id: number | null;
  avaliador_email: string | null;
  avaliador_nome: string | null;
};
export type CriterioVinculo = 'login' | 'email' | 'nome' | 'nome_parcial';
// `confirmado` diz se o vínculo basta para mostrar a avaliação ao próprio docente.
// O nome aproximado só é confirmado quando o e-mail digitado é do mesmo domínio do
// e-mail cadastrado (ex.: um segundo e-mail @ivc.br); senão, fica como "provável",
// visível só à coordenação.
export type Vinculo = { usuarioId: number; nome: string; email: string | null; criterio: CriterioVinculo; confirmado: boolean };

const CONECTIVOS = new Set(['de', 'da', 'do', 'das', 'dos', 'e']);

export const normalizarNome = (nome: string | null | undefined) =>
  (nome || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const tokens = (nome: string) => new Set(normalizarNome(nome).split(' ').filter((t) => t && !CONECTIVOS.has(t)));

// Um conjunto de nomes contido no outro (ordem livre, sobrenome a mais), com ao menos
// nome e sobrenome no menor, para que "Yan" ou "Ana" não casem com ninguém.
function contido(a: Set<string>, b: Set<string>) {
  const [menor, maior] = a.size <= b.size ? [a, b] : [b, a];
  if (menor.size < 2) return false;
  for (const t of menor) if (!maior.has(t)) return false;
  return true;
}

const unico = (lista: Docente[]) => (lista.length === 1 ? lista[0] : null);
const dominio = (email: string | null) => (email || '').trim().toLowerCase().split('@')[1] || '';

/**
 * Devolve, para cada avaliação, o docente vinculado (ou null).
 * `nomesPorEmail` traz os nomes que cada e-mail digitou na auditoria do link público:
 * a avaliação guarda só o último nome enviado, e a trilha guarda todos.
 */
export function vincularAvaliadores(
  avaliacoes: AvaliacaoParaVinculo[],
  docentes: Docente[],
  nomesPorEmail: Map<string, string[]>
): Map<number, Vinculo | null> {
  const porId = new Map(docentes.map((d) => [d.id, d]));
  const porEmail = new Map<string, Docente>();
  docentes.forEach((d) => d.email && porEmail.set(d.email.trim().toLowerCase(), d));
  const comTokens = docentes.map((d) => ({ d, norm: normalizarNome(d.nome), t: tokens(d.nome) }));
  const cache = new Map<string, Vinculo | null>();

  const porNome = (email: string, nomes: string[]): Vinculo | null => {
    const chave = `${email}|${nomes.join('|')}`;
    if (cache.has(chave)) return cache.get(chave)!;
    let achado: Vinculo | null = null;
    const normalizados = Array.from(new Set(nomes.map(normalizarNome).filter(Boolean)));
    const exato = unico(
      Array.from(new Set(comTokens.filter((c) => normalizados.includes(c.norm)).map((c) => c.d)))
    );
    if (exato) achado = { usuarioId: exato.id, nome: exato.nome, email: exato.email, criterio: 'nome', confirmado: true };
    else {
      const parcial = unico(
        Array.from(
          new Set(comTokens.filter((c) => normalizados.some((n) => contido(tokens(n), c.t))).map((c) => c.d))
        )
      );
      if (parcial) achado = { usuarioId: parcial.id, nome: parcial.nome, email: parcial.email, criterio: 'nome_parcial',
        confirmado: !!email && dominio(email) === dominio(parcial.email) };
    }
    cache.set(chave, achado);
    return achado;
  };

  const resultado = new Map<number, Vinculo | null>();
  for (const a of avaliacoes) {
    const logado = a.avaliador_id != null ? porId.get(a.avaliador_id) : undefined;
    if (logado) {
      resultado.set(a.id, { usuarioId: logado.id, nome: logado.nome, email: logado.email, criterio: 'login', confirmado: true });
      continue;
    }
    const email = (a.avaliador_email || '').trim().toLowerCase();
    const doEmail = email ? porEmail.get(email) : undefined;
    if (doEmail) {
      resultado.set(a.id, { usuarioId: doEmail.id, nome: doEmail.nome, email: doEmail.email, criterio: 'email', confirmado: true });
      continue;
    }
    const nomes = [a.avaliador_nome || '', ...(nomesPorEmail.get(email) || [])];
    resultado.set(a.id, porNome(email, nomes));
  }
  return resultado;
}
