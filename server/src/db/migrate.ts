import { getAsync, queryAsync, runAsync } from '../config/db';
import { CRONOGRAMA_PBL_PADRAO } from '../config/cronogramaPadrao';
import { AUTOAVALIACAO_JANELAS_PADRAO } from '../config/autoavaliacaoPadrao';
import { ressincronizarAudiencia } from '../services/segmentation';
import { repararPblsInformativosDeGrupo } from '../services/groupPblSubmission';
import { prorrogarPblEscritoNovembro2026 } from '../services/pblDeadlineExtension';
import { prepararNotasPblPendentes } from '../services/notaOralPendente';
import { ensureSlidesPresentationDelivery } from '../services/slidesPresentationDelivery';

// schema.sql já cria as tabelas no formato final; o único ajuste que não dá para expressar
// em CREATE TABLE IF NOT EXISTS é este índice único (parte da chave depende de COALESCE).
export async function runMigrations() {
  await runAsync(
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_vinculo_prof_unico
       ON vinculos_professores (usuario_id, turma_id, COALESCE(disciplina_id, 0))`
  );

  // Bancos criados antes do campo `rotulo` não o têm em arquivos_orientadores.
  await runAsync(
    `ALTER TABLE arquivos_orientadores ADD COLUMN IF NOT EXISTS rotulo TEXT DEFAULT 'Arquivos Orientadores 01'`
  );

  // Idem para os campos de controle da réplica em atividades PBL.
  await runAsync(`ALTER TABLE arquivos_orientadores ADD COLUMN IF NOT EXISTS replicado_em TIMESTAMPTZ DEFAULT NULL`);
  await runAsync(`ALTER TABLE arquivos_orientadores ADD COLUMN IF NOT EXISTS replicado_por INTEGER DEFAULT NULL`);

  // Auto-matrícula do aluno (portal do aluno): uma matrícula ativa por turma,
  // e um nome de grupo único por turma — é o que permite o "sincronismo" de
  // membros (dois alunos que digitam o mesmo nome de grupo na mesma turma
  // caem na mesma linha de `grupos`, em vez de criar grupos duplicados).
  // Em `try/catch` porque bancos com dados anteriores a esta migração podem já
  // ter duplicatas (matrículas repetidas ou grupos homônimos na mesma turma);
  // nesse caso a constraint não é criada agora, mas o startup não é derrubado
  // para as demais sessões que compartilham este banco.
  try {
    await runAsync(
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_matricula_aluno_turma_unica
         ON matriculas (usuario_id, turma_id) WHERE deletado_em IS NULL`
    );
  } catch (err) {
    console.warn('Não foi possível criar idx_matricula_aluno_turma_unica (prováveis duplicatas existentes):', err);
  }
  try {
    await runAsync(
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_grupo_nome_turma_unico
         ON grupos (turma_id, LOWER(nome)) WHERE deletado_em IS NULL AND ativo = 1`
    );
  } catch (err) {
    console.warn('Não foi possível criar idx_grupo_nome_turma_unico (prováveis duplicatas existentes):', err);
  }

  // Bancos criados antes do autocadastro com senha própria não têm esta coluna em pre_cadastros.
  await runAsync(`ALTER TABLE pre_cadastros ADD COLUMN IF NOT EXISTS senha_hash TEXT DEFAULT NULL`);

  // Exclusão de entregas pela coordenadoria é lógica (recuperável), como no resto do schema.
  await runAsync(`ALTER TABLE entregas ADD COLUMN IF NOT EXISTS deletado_em TIMESTAMPTZ DEFAULT NULL`);

  // A revisão do arquivo orientador passou a ser segmentada também por turma
  // (antes só por disciplina). Fica nulo nos comentários antigos.
  await runAsync(`ALTER TABLE comentarios_orientador ADD COLUMN IF NOT EXISTS turma_id INTEGER DEFAULT NULL`);

  // A coordenadoria pode excluir um cadastro de estudante; como no resto do
  // schema, a exclusão é lógica e o registro pode ser restaurado.
  await runAsync(`ALTER TABLE pre_cadastros ADD COLUMN IF NOT EXISTS deletado_em TIMESTAMPTZ DEFAULT NULL`);

  // --- Validacao de e-mail e recuperacao de senha ---------------------------
  //
  // A coluna nasce nula (= nao verificado), mas as contas que ja existiam antes
  // desta trava precisam ser dispensadas: exigir a validacao delas trancaria
  // 101 alunos no meio do semestre. O backfill roda UMA unica vez, no boot em
  // que a coluna e criada — repetir a cada startup marcaria como verificado
  // justamente quem acabou de se cadastrar e ainda nao clicou no link.
  const colunaVerificacao = await getAsync<{ existe: string }>(
    `SELECT 1 as existe FROM information_schema.columns
      WHERE table_name = 'usuarios' AND column_name = 'email_verificado_em'`
  );
  if (!colunaVerificacao) {
    await runAsync(`ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS email_verificado_em TIMESTAMPTZ DEFAULT NULL`);
    const dispensadas = await runAsync(
      `UPDATE usuarios SET email_verificado_em = COALESCE(criado_em, CURRENT_TIMESTAMP)
        WHERE email_verificado_em IS NULL`
    );
    console.log(`Validacao de e-mail: ${dispensadas.changes} conta(s) pre-existente(s) marcada(s) como verificada(s).`);
  }

  // Trava de matricula duplicada no autocadastro. O controller ja recusa antes
  // de inserir; este indice e a garantia no banco contra corrida entre dois
  // cadastros simultaneos. Em try/catch porque a base de producao ja tem uma
  // matricula repetida de antes da trava — enquanto ela existir o indice nao e
  // criado, e a checagem do controller segue valendo. Resolvido o duplicado,
  // o proximo boot cria o indice sozinho.
  try {
    await runAsync(
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_pre_cadastro_matricula_unica
         ON pre_cadastros (LOWER(matricula))
       WHERE deletado_em IS NULL AND matricula IS NOT NULL AND matricula != ''`
    );
  } catch (err) {
    const dups = await getAsync<{ total: string }>(
      `SELECT COUNT(*) as total FROM (
         SELECT LOWER(matricula) FROM pre_cadastros
          WHERE deletado_em IS NULL AND matricula IS NOT NULL AND matricula != ''
          GROUP BY LOWER(matricula) HAVING COUNT(*) > 1
       ) d`
    ).catch(() => undefined);
    console.warn(
      `Nao foi possivel criar idx_pre_cadastro_matricula_unica: ${dups?.total ?? '?'} matricula(s) duplicada(s) ` +
        'na base. A checagem no controller continua barrando cadastros novos.'
    );
  }

  // O semestre corrente é 2026/2. Bancos montados na primeira carga ficaram com o
  // período nomeado '2026/1' — renomear a linha existente (em vez de criar outra)
  // faz turmas, atividades e horários já vinculados a ela passarem a exibir 2026/2
  // de uma vez. Precisa rodar ANTES de importarHorarioAcademico (que procura o
  // período por PERIODO_LETIVO_HORARIO.nome), senão a importação criaria um
  // período novo e, junto, turmas duplicadas. O NOT EXISTS mantém idempotente e
  // evita dois períodos com o mesmo nome caso 2026/2 já exista.
  await runAsync(
    `UPDATE periodos_letivos
        SET nome = '2026/2', data_inicio = '2026-08-01', data_fim = '2026-12-19'
      WHERE nome = '2026/1'
        AND NOT EXISTS (SELECT 1 FROM periodos_letivos p2 WHERE p2.nome = '2026/2')`
  );

  // Bancos criados antes do atalho "enviar arquivo para grupo" não têm esta coluna.
  await runAsync(`ALTER TABLE atividades_pbl ADD COLUMN IF NOT EXISTS natureza TEXT DEFAULT 'AVALIATIVA'`);

  // Papel do documento no ciclo do PBL, escolhido por quem envia. Fica separado
  // de `categoria`, que é derivada do MIME e responde outra pergunta.
  await runAsync(`ALTER TABLE arquivos ADD COLUMN IF NOT EXISTS tipo_documento TEXT DEFAULT NULL`);
  await runAsync(`CREATE INDEX IF NOT EXISTS idx_arquivos_tipo_documento ON arquivos(tipo_documento)`);

  // Professor líder da turma, designado pela coordenação. Coluna (e não tabela)
  // porque é um por turma; nulo enquanto a coordenação não designar ninguém.
  await runAsync(`ALTER TABLE turmas ADD COLUMN IF NOT EXISTS professor_lider_id INTEGER DEFAULT NULL`);

  // Sugestões da docência sobre um material direcionado (ver comentário do bloco
  // 31 em schema.sql). Criada aqui também porque schema.sql só roda no seed.
  await runAsync(
    `CREATE TABLE IF NOT EXISTS sugestoes_material (
       id SERIAL PRIMARY KEY,
       arquivo_id INTEGER NOT NULL REFERENCES arquivos(id),
       turma_id INTEGER NOT NULL REFERENCES turmas(id),
       autor_id INTEGER NOT NULL REFERENCES usuarios(id),
       texto TEXT NOT NULL,
       deletado_em TIMESTAMPTZ DEFAULT NULL,
       criado_em TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
     )`
  );
  await runAsync(
    `CREATE INDEX IF NOT EXISTS idx_sugestoes_material_alvo ON sugestoes_material(arquivo_id, turma_id)`
  );

  // Cronograma oficial das atividades PBL (ver bloco 32 em schema.sql). Criado
  // aqui também porque schema.sql só roda no seed, e semeado com o padrão de
  // fábrica — que é exatamente o quadro que antes ficava fixo no cliente — para
  // que nenhum portal fique com o calendário em branco depois do deploy.
  await runAsync(
    `CREATE TABLE IF NOT EXISTS cronograma_pbl (
       id INTEGER PRIMARY KEY,
       periodo TEXT NOT NULL,
       total_avaliativo TEXT NOT NULL,
       atualizado_por INTEGER REFERENCES usuarios(id),
       atualizado_em TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
     )`
  );
  await runAsync(
    `CREATE TABLE IF NOT EXISTS cronograma_pbl_etapas (
       id SERIAL PRIMARY KEY,
       posicao INTEGER NOT NULL,
       ordem INTEGER DEFAULT NULL,
       titulo TEXT NOT NULL,
       prazo_texto TEXT NOT NULL,
       fim TEXT NOT NULL,
       pontos TEXT DEFAULT NULL
     )`
  );
  await runAsync(
    `CREATE INDEX IF NOT EXISTS idx_cronograma_etapas_posicao ON cronograma_pbl_etapas(posicao)`
  );

  // Semeadura só na ausência de dados: uma vez que a coordenação editar o
  // cronograma, subir o servidor de novo não pode desfazer a edição dela.
  await runAsync(
    `INSERT INTO cronograma_pbl (id, periodo, total_avaliativo)
          VALUES (1, ?, ?)
     ON CONFLICT (id) DO NOTHING`,
    [CRONOGRAMA_PBL_PADRAO.periodo, CRONOGRAMA_PBL_PADRAO.totalAvaliativo]
  );

  const etapasExistentes = await getAsync<{ total: string }>(
    `SELECT COUNT(*) as total FROM cronograma_pbl_etapas`
  );
  if (Number(etapasExistentes?.total || 0) === 0) {
    let posicao = 0;
    for (const etapa of CRONOGRAMA_PBL_PADRAO.etapas) {
      posicao += 1;
      await runAsync(
        `INSERT INTO cronograma_pbl_etapas (posicao, ordem, titulo, prazo_texto, fim, pontos)
              VALUES (?, ?, ?, ?, ?, ?)`,
        [posicao, etapa.ordem, etapa.titulo, etapa.prazoTexto, etapa.fim, etapa.pontos || null]
      );
    }
  }

  // Retro-autoavaliação entre pares dos grupos PBL (ver bloco 33 em schema.sql).
  // Criada aqui também porque schema.sql só roda no seed, e semeada com a janela
  // de fábrica — mesma data já divulgada no cronograma oficial — para o portal
  // do aluno já nascer com o prazo certo em produção.
  await runAsync(
    `CREATE TABLE IF NOT EXISTS autoavaliacao_janelas (
       id SERIAL PRIMARY KEY,
       rodada INTEGER NOT NULL,
       titulo TEXT NOT NULL,
       abre_em TIMESTAMPTZ NOT NULL,
       fecha_em TIMESTAMPTZ NOT NULL,
       criado_em TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
     )`
  );
  await runAsync(
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_autoavaliacao_janelas_rodada ON autoavaliacao_janelas(rodada)`
  );
  await runAsync(
    `CREATE TABLE IF NOT EXISTS autoavaliacoes (
       id SERIAL PRIMARY KEY,
       janela_id INTEGER NOT NULL REFERENCES autoavaliacao_janelas(id),
       grupo_id INTEGER NOT NULL REFERENCES grupos(id),
       avaliador_id INTEGER NOT NULL REFERENCES usuarios(id),
       avaliado_id INTEGER NOT NULL REFERENCES usuarios(id),
       nota SMALLINT NOT NULL CHECK (nota BETWEEN 1 AND 5),
       criado_em TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
       atualizado_em TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
     )`
  );
  await runAsync(
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_autoavaliacoes_par ON autoavaliacoes(janela_id, avaliador_id, avaliado_id)`
  );
  await runAsync(
    `CREATE INDEX IF NOT EXISTS idx_autoavaliacoes_avaliado ON autoavaliacoes(janela_id, avaliado_id)`
  );

  // Avaliação da banca do PBL oral: o formulário usado nas bancas de julho,
  // agora preenchido pelo professor/admin logado, que informa dia e sala da banca. Uma avaliação por avaliador
  // e grupo; o reenvio atualiza a anterior. Fica separada de feedbacks.nota_oral.
  await runAsync(
    `CREATE TABLE IF NOT EXISTS avaliacoes_banca (
       id SERIAL PRIMARY KEY,
       grupo_id INTEGER NOT NULL REFERENCES grupos(id),
       avaliador_id INTEGER NOT NULL REFERENCES usuarios(id),
       dia DATE,
       sala TEXT,
       score_clarity SMALLINT NOT NULL CHECK (score_clarity BETWEEN 1 AND 5),
       score_mastery SMALLINT NOT NULL CHECK (score_mastery BETWEEN 1 AND 5),
       score_solution SMALLINT NOT NULL CHECK (score_solution BETWEEN 1 AND 5),
       score_coherence SMALLINT NOT NULL CHECK (score_coherence BETWEEN 1 AND 5),
       score_organization SMALLINT NOT NULL CHECK (score_organization BETWEEN 1 AND 5),
       score_questions SMALLINT NOT NULL CHECK (score_questions BETWEEN 1 AND 5),
       score_teamwork SMALLINT NOT NULL CHECK (score_teamwork BETWEEN 1 AND 5),
       pontos_fortes TEXT,
       pontos_melhoria TEXT,
       nao_contribuiram TEXT,
       nota_final NUMERIC(3,2) CHECK (nota_final IS NULL OR (nota_final >= 0 AND nota_final <= 1.5)),
       status TEXT NOT NULL CHECK (status IN ('approved', 'approved_with_notes', 'rejected')),
       criado_em TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
       atualizado_em TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
     )`
  );
  await runAsync(
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_avaliacoes_banca_par ON avaliacoes_banca(grupo_id, avaliador_id)`
  );

  // Pergunta nova do formulário (o critério "qualidade do material de apoio" do
  // Manual do Aluno não tinha pergunta própria no formulário de julho). Nula só em
  // linhas anteriores a ela; o servidor exige a resposta em todo envio novo.
  await runAsync(
    `ALTER TABLE avaliacoes_banca ADD COLUMN IF NOT EXISTS score_material SMALLINT CHECK (score_material BETWEEN 1 AND 5)`
  );

  // Formulário público da banca (sem login): o avaliador se identifica com nome e
  // e-mail, como no formulário de julho. avaliador_id fica nulo nesses envios.
  await runAsync(`ALTER TABLE avaliacoes_banca ALTER COLUMN avaliador_id DROP NOT NULL`);
  await runAsync(`ALTER TABLE avaliacoes_banca ADD COLUMN IF NOT EXISTS avaliador_nome TEXT`);
  await runAsync(`ALTER TABLE avaliacoes_banca ADD COLUMN IF NOT EXISTS avaliador_email TEXT`);
  await runAsync(
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_avaliacoes_banca_publica
       ON avaliacoes_banca(grupo_id, LOWER(avaliador_email)) WHERE avaliador_id IS NULL`
  );

  // Token do link público da banca (#/banca/<token>): 32 caracteres hexadecimais
  // aleatórios, gerados pelo próprio banco na primeira subida. Não fica no código
  // (o repositório e o bundle são públicos); o admin copia o link no painel.
  await runAsync(
    `CREATE TABLE IF NOT EXISTS banca_formulario_publico (
       id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
       token TEXT NOT NULL CHECK (token ~ '^[0-9a-f]{32}$'),
       criado_em TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
     )`
  );
  await runAsync(
    `INSERT INTO banca_formulario_publico (id, token)
     VALUES (1, REPLACE(gen_random_uuid()::text, '-', ''))
     ON CONFLICT (id) DO NOTHING`
  );

  // Auditoria própria do link público da banca: quem abriu (IP real via Cloudflare,
  // navegador), com que e-mail se identificou e o que enviou. `sessao` liga os
  // eventos de uma mesma visita ao formulário.
  await runAsync(
    `CREATE TABLE IF NOT EXISTS banca_publica_auditoria (
       id SERIAL PRIMARY KEY,
       evento TEXT NOT NULL CHECK (evento IN ('ACESSO', 'IDENTIFICACAO', 'ENVIO', 'ACESSO_NEGADO')),
       sessao TEXT,
       email TEXT,
       nome TEXT,
       ip TEXT,
       user_agent TEXT,
       grupo_id INTEGER REFERENCES grupos(id),
       avaliacao_id INTEGER,
       detalhes JSONB,
       criado_em TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
     )`
  );
  await runAsync(
    `CREATE INDEX IF NOT EXISTS idx_banca_publica_auditoria_data ON banca_publica_auditoria(criado_em DESC)`
  );

  // Devolutiva do PBL escrito de cada grupo (PDF da coordenação importado por
  // scripts/importarDevolutivas.ts). O PDF fica no Drive (arquivo_id) e o conteúdo
  // lido dele fica aqui, para a aba "Minhas notas" do aluno mostrar na tela.
  await runAsync(
    `CREATE TABLE IF NOT EXISTS devolutivas_pbl (
       id SERIAL PRIMARY KEY,
       grupo_id INTEGER NOT NULL REFERENCES grupos(id),
       atividade_id INTEGER NOT NULL REFERENCES atividades_pbl(id),
       entrega_id INTEGER REFERENCES entregas(id),
       arquivo_id INTEGER REFERENCES arquivos(id),
       hash_md5 TEXT,
       nota_escrita DOUBLE PRECISION NOT NULL,
       nota_antes_desconto DOUBLE PRECISION NOT NULL,
       desconto DOUBLE PRECISION NOT NULL DEFAULT 0,
       criterios JSONB NOT NULL DEFAULT '[]',
       parecer TEXT,
       justificativa TEXT,
       itens JSONB NOT NULL DEFAULT '[]',
       pontos_fortes JSONB NOT NULL DEFAULT '[]',
       pontos_melhorar JSONB NOT NULL DEFAULT '[]',
       arquivo_avaliado TEXT,
       data_envio_texto TEXT,
       importado_por INTEGER REFERENCES usuarios(id),
       criado_em TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
       atualizado_em TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
     )`
  );
  await runAsync(
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_devolutivas_pbl_grupo_atividade ON devolutivas_pbl(grupo_id, atividade_id)`
  );

  // Divulgação das notas do PBL aos alunos, por período letivo: enquanto não houver
  // linha para o período, a aba "Minhas notas" diz que as notas ainda não saíram.
  await runAsync(
    `CREATE TABLE IF NOT EXISTS divulgacao_notas_pbl (
       periodo_letivo_id INTEGER PRIMARY KEY REFERENCES periodos_letivos(id),
       divulgado_em TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
       divulgado_por INTEGER REFERENCES usuarios(id)
     )`
  );

  // Notas oficiais do PBL, uma linha por aluno, importadas da planilha da coordenação
  // (a fonte da verdade). Quando o período tem planilha, "Minhas notas" mostra estes
  // valores. Observações e o texto da ausência ficam só para a coordenação.
  await runAsync(
    `CREATE TABLE IF NOT EXISTS notas_pbl_oficiais (
       id SERIAL PRIMARY KEY,
       periodo_letivo_id INTEGER REFERENCES periodos_letivos(id),
       turma_id INTEGER NOT NULL REFERENCES turmas(id),
       usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
       grupo_id INTEGER REFERENCES grupos(id),
       grupo_nome TEXT,
       aluno_nome TEXT NOT NULL,
       nota_escrita DOUBLE PRECISION,
       nota_banca DOUBLE PRECISION,
       nota_expo DOUBLE PRECISION,
       nota_total DOUBLE PRECISION,
       ausencia_banca TEXT,
       ausente_banca BOOLEAN NOT NULL DEFAULT FALSE,
       observacao TEXT,
       arquivo TEXT,
       aba TEXT,
       linha INTEGER,
       importado_por INTEGER REFERENCES usuarios(id),
       importado_em TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
       UNIQUE (turma_id, usuario_id)
     )`
  );
  await runAsync(`ALTER TABLE notas_pbl_oficiais ADD COLUMN IF NOT EXISTS ausente_banca BOOLEAN NOT NULL DEFAULT FALSE`);
  await runAsync(`CREATE INDEX IF NOT EXISTS idx_notas_pbl_oficiais_usuario ON notas_pbl_oficiais(usuario_id)`);
  await runAsync(`CREATE INDEX IF NOT EXISTS idx_notas_pbl_oficiais_periodo ON notas_pbl_oficiais(periodo_letivo_id)`);

  for (const janela of AUTOAVALIACAO_JANELAS_PADRAO) {
    await runAsync(
      `INSERT INTO autoavaliacao_janelas (rodada, titulo, abre_em, fecha_em)
            VALUES (?, ?, ?, ?)
       ON CONFLICT (rodada) DO NOTHING`,
      [janela.rodada, janela.titulo, janela.abreEm, janela.fechaEm]
    );
  }

  // Corrige casos PBL 1 antigos que foram criados como material informativo.
  // A rotina é idempotente e também é usada quando a coordenação reclassifica
  // um arquivo; executá-la no boot recupera dados publicados antes da correção.
  await repararPblsInformativosDeGrupo();
  await prorrogarPblEscritoNovembro2026();
  await prepararNotasPblPendentes();

  // A lista de alunos segmentados é uma fotografia da composição do grupo na
  // publicação. Reprojetar atividades publicadas corrige matrículas administrativas
  // antigas e garante que todos os grupos publicados incluam seus membros atuais.
  const atividadesDeGrupo = await queryAsync<{ atividade_id: number }>(
    `SELECT DISTINCT seg.atividade_id
       FROM segmentacoes seg
       JOIN segmentacao_regras sr ON sr.segmentacao_id = seg.id
       JOIN atividades_pbl a ON a.id = seg.atividade_id
      WHERE sr.entidade_tipo = 'grupo'
        AND sr.acao = 'INCLUIR'
        AND a.status = 'PUBLICADO'
        AND a.deletado_em IS NULL`
  );

  for (const { atividade_id } of atividadesDeGrupo) {
    await ressincronizarAudiencia(atividade_id);
  }

  await ensureSlidesPresentationDelivery();
}
