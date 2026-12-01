-- 1. Perfis de Acesso
CREATE TABLE IF NOT EXISTS perfis (
  id SERIAL PRIMARY KEY,
  nome TEXT UNIQUE NOT NULL, -- 'ADMIN', 'PROFESSOR', 'ALUNO'
  descricao TEXT
);

-- 2. Usuários
CREATE TABLE IF NOT EXISTS usuarios (
  id SERIAL PRIMARY KEY,
  nome TEXT NOT NULL,
  email TEXT UNIQUE NOT NULL,
  senha_hash TEXT NOT NULL,
  perfil_id INTEGER NOT NULL,
  ativo INTEGER DEFAULT 1,
  email_verificado_em TIMESTAMPTZ DEFAULT NULL, -- nulo = e-mail ainda nao confirmado pelo link
  deletado_em TIMESTAMPTZ DEFAULT NULL,
  criado_em TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  atualizado_em TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (perfil_id) REFERENCES perfis(id)
);

-- 3. Cursos
CREATE TABLE IF NOT EXISTS cursos (
  id SERIAL PRIMARY KEY,
  codigo TEXT UNIQUE NOT NULL,
  nome TEXT NOT NULL,
  descricao TEXT,
  ativo INTEGER DEFAULT 1,
  deletado_em TIMESTAMPTZ DEFAULT NULL,
  criado_em TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

-- 4. Disciplinas
CREATE TABLE IF NOT EXISTS disciplinas (
  id SERIAL PRIMARY KEY,
  codigo TEXT NOT NULL,
  nome TEXT NOT NULL,
  curso_id INTEGER NOT NULL,
  ativo INTEGER DEFAULT 1,
  deletado_em TIMESTAMPTZ DEFAULT NULL,
  criado_em TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (curso_id) REFERENCES cursos(id)
);

-- 5. Períodos Letivos
CREATE TABLE IF NOT EXISTS periodos_letivos (
  id SERIAL PRIMARY KEY,
  nome TEXT NOT NULL, -- e.g. "2026/1"
  data_inicio DATE NOT NULL,
  data_fim DATE NOT NULL,
  ativo INTEGER DEFAULT 1,
  criado_em TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

-- 6. Turmas
-- Turma = coorte do curso num período (ex.: "2º Administração"), não uma disciplina isolada.
-- `disciplina_id` permanece opcional para compatibilidade com turmas legadas de disciplina única.
CREATE TABLE IF NOT EXISTS turmas (
  id SERIAL PRIMARY KEY,
  codigo TEXT NOT NULL,
  nome TEXT NOT NULL,
  curso_id INTEGER,
  disciplina_id INTEGER DEFAULT NULL,
  periodo_curso INTEGER DEFAULT NULL, -- 2, 4, 6, 8 ...
  turno TEXT DEFAULT 'NOTURNO',
  periodo_letivo_id INTEGER NOT NULL,
  -- Docente designado pela coordenação como líder desta turma: é ele quem
  -- consolida com os colegas as sugestões sobre o material do Pré-PBL 1.
  -- Um por turma (daí ser coluna, e não tabela); nulo = turma sem líder.
  professor_lider_id INTEGER DEFAULT NULL,
  ativo INTEGER DEFAULT 1,
  deletado_em TIMESTAMPTZ DEFAULT NULL,
  criado_em TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (curso_id) REFERENCES cursos(id),
  FOREIGN KEY (disciplina_id) REFERENCES disciplinas(id),
  FOREIGN KEY (periodo_letivo_id) REFERENCES periodos_letivos(id),
  FOREIGN KEY (professor_lider_id) REFERENCES usuarios(id)
);

-- 7. Grupos PBL dentro das turmas
CREATE TABLE IF NOT EXISTS grupos (
  id SERIAL PRIMARY KEY,
  nome TEXT NOT NULL,
  turma_id INTEGER NOT NULL,
  ativo INTEGER DEFAULT 1,
  deletado_em TIMESTAMPTZ DEFAULT NULL,
  criado_em TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (turma_id) REFERENCES turmas(id)
);

-- 8. Matrículas de Alunos
CREATE TABLE IF NOT EXISTS matriculas (
  id SERIAL PRIMARY KEY,
  usuario_id INTEGER NOT NULL,
  turma_id INTEGER NOT NULL,
  grupo_id INTEGER DEFAULT NULL,
  ativo INTEGER DEFAULT 1,
  deletado_em TIMESTAMPTZ DEFAULT NULL,
  criado_em TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (usuario_id) REFERENCES usuarios(id),
  FOREIGN KEY (turma_id) REFERENCES turmas(id),
  FOREIGN KEY (grupo_id) REFERENCES grupos(id)
);

-- 9. Vínculos de Professores a Turmas/Disciplinas
-- Origem 'HORARIO' = derivado automaticamente da grade acadêmica; 'MANUAL' = criado pelo admin.
CREATE TABLE IF NOT EXISTS vinculos_professores (
  id SERIAL PRIMARY KEY,
  usuario_id INTEGER NOT NULL,
  turma_id INTEGER NOT NULL,
  disciplina_id INTEGER DEFAULT NULL,
  origem TEXT DEFAULT 'MANUAL',
  ativo INTEGER DEFAULT 1,
  criado_em TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (usuario_id) REFERENCES usuarios(id),
  FOREIGN KEY (turma_id) REFERENCES turmas(id),
  FOREIGN KEY (disciplina_id) REFERENCES disciplinas(id)
);

-- O índice único de vínculos é criado em db/migrate.ts.

-- 9.0 Arquivo Orientador vinculado à conta do professor
-- Suprido pelo portal do Admin: liga um `arquivo` já enviado a um professor já
-- cadastrado. Só um vínculo ativo por professor (índice parcial abaixo) —
-- vincular um novo arquivo desativa o anterior, preservando o histórico.
-- `rotulo` identifica o lote/rodada do kit (ex.: "Arquivos Orientadores 01"),
-- usado para agrupar/exibir nas telas do professor e do admin. `replicado_em`
-- marca quando o admin aprovou e replicou este kit em atividades PBL (uma por
-- disciplina do professor, turmas pré-designadas via segmentação) — impede
-- replicar duas vezes o mesmo vínculo.
CREATE TABLE IF NOT EXISTS arquivos_orientadores (
  id SERIAL PRIMARY KEY,
  professor_id INTEGER NOT NULL,
  arquivo_id INTEGER NOT NULL,
  vinculado_por INTEGER NOT NULL,
  rotulo TEXT DEFAULT 'Arquivos Orientadores 01',
  ativo INTEGER DEFAULT 1,
  replicado_em TIMESTAMPTZ DEFAULT NULL,
  replicado_por INTEGER DEFAULT NULL,
  criado_em TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (professor_id) REFERENCES usuarios(id),
  FOREIGN KEY (arquivo_id) REFERENCES arquivos(id),
  FOREIGN KEY (vinculado_por) REFERENCES usuarios(id),
  FOREIGN KEY (replicado_por) REFERENCES usuarios(id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_orientador_ativo_unico
  ON arquivos_orientadores (professor_id) WHERE ativo = 1;

-- 9.0.1 Sugestões/comentários do professor sobre o arquivo orientador vigente.
-- Registro de retorno (append-only): o professor relata revisões/sugestões
-- amarradas a uma das disciplinas que leciona; o admin apenas consulta essa
-- lista (aba "Revisão pelos Professores"), sem campo de edição própria.
CREATE TABLE IF NOT EXISTS comentarios_orientador (
  id SERIAL PRIMARY KEY,
  arquivo_orientador_id INTEGER NOT NULL,
  professor_id INTEGER NOT NULL,
  disciplina_id INTEGER NOT NULL,
  turma_id INTEGER DEFAULT NULL, -- turma em que o docente leciona a disciplina; nulo nos registros antigos
  texto TEXT NOT NULL,
  criado_em TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (arquivo_orientador_id) REFERENCES arquivos_orientadores(id),
  FOREIGN KEY (professor_id) REFERENCES usuarios(id),
  FOREIGN KEY (disciplina_id) REFERENCES disciplinas(id),
  FOREIGN KEY (turma_id) REFERENCES turmas(id)
);

-- 9.1 Grade de Horário Acadêmico (fonte do vínculo Professor <-> Turma <-> Disciplina)
CREATE TABLE IF NOT EXISTS horarios_academicos (
  id SERIAL PRIMARY KEY,
  curso_id INTEGER NOT NULL,
  disciplina_id INTEGER NOT NULL,
  professor_id INTEGER NOT NULL,
  periodo_letivo_id INTEGER NOT NULL,
  dia_semana TEXT NOT NULL, -- SEGUNDA, TERCA, QUARTA, QUINTA, SEXTA, CALENDARIO
  hora_inicio TEXT NOT NULL,
  hora_fim TEXT NOT NULL,
  turno TEXT DEFAULT 'NOTURNO',
  modalidade TEXT DEFAULT 'PRESENCIAL', -- PRESENCIAL, EAD
  modulo TEXT,
  local TEXT,
  juncao TEXT,
  ativo INTEGER DEFAULT 1,
  criado_em TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (curso_id) REFERENCES cursos(id),
  FOREIGN KEY (disciplina_id) REFERENCES disciplinas(id),
  FOREIGN KEY (professor_id) REFERENCES usuarios(id),
  FOREIGN KEY (periodo_letivo_id) REFERENCES periodos_letivos(id)
);

-- 9.2 Turmas atendidas por cada aula (uma aula em junção atende várias turmas)
CREATE TABLE IF NOT EXISTS horarios_turmas (
  id SERIAL PRIMARY KEY,
  horario_id INTEGER NOT NULL,
  turma_id INTEGER NOT NULL,
  FOREIGN KEY (horario_id) REFERENCES horarios_academicos(id) ON DELETE CASCADE,
  FOREIGN KEY (turma_id) REFERENCES turmas(id),
  UNIQUE(horario_id, turma_id)
);

-- 10. Atividades PBL (Registro Principal)
CREATE TABLE IF NOT EXISTS atividades_pbl (
  id SERIAL PRIMARY KEY,
  codigo_unico TEXT UNIQUE NOT NULL,
  titulo TEXT NOT NULL,
  curso_id INTEGER NOT NULL,
  disciplina_id INTEGER NOT NULL,
  professor_id INTEGER NOT NULL,
  periodo_letivo_id INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'RASCUNHO',
  -- RASCUNHO, ENVIADO_ANALISE, EM_ANALISE, AJUSTES_SOLICITADOS, REENVIADO, APROVADO, AGENDADO, PUBLICADO, SUSPENSO, ENCERRADO, ARQUIVADO, REPROVADO
  -- 'AVALIATIVA' = atividade PBL normal (gera entrega/nota). 'INFORMATIVA' = atalho
  -- "enviar arquivo para grupo" (ver fileController.enviarArquivoParaGrupo): carrega
  -- só um material de apoio, sem entrega esperada — telas do aluno tratam diferente.
  natureza TEXT DEFAULT 'AVALIATIVA',
  versao_atual INTEGER DEFAULT 1,
  deletado_em TIMESTAMPTZ DEFAULT NULL,
  criado_em TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  atualizado_em TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (curso_id) REFERENCES cursos(id),
  FOREIGN KEY (disciplina_id) REFERENCES disciplinas(id),
  FOREIGN KEY (professor_id) REFERENCES usuarios(id),
  FOREIGN KEY (periodo_letivo_id) REFERENCES periodos_letivos(id)
);

-- 11. Versões das Atividades PBL
CREATE TABLE IF NOT EXISTS versoes_atividades (
  id SERIAL PRIMARY KEY,
  atividade_id INTEGER NOT NULL,
  numero_versao INTEGER NOT NULL,
  contexto_problema TEXT,
  problema_central TEXT,
  objetivos_aprendizagem TEXT,
  competencias_habilidades TEXT,
  conhecimentos_previos TEXT,
  instrucoes_gerais TEXT,
  perguntas_norteadoras TEXT,
  produtos_esperados TEXT,
  forma_realizacao TEXT DEFAULT 'INDIVIDUAL', -- 'INDIVIDUAL' ou 'GRUPO'
  criterios_avaliacao TEXT,
  rubrica_json TEXT, -- JSON com matriz/rubrica
  carga_horaria_estimada INTEGER DEFAULT 10,
  observacoes_professor TEXT,
  observacoes_internas_admin TEXT,
  criado_por INTEGER NOT NULL,
  criado_em TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (atividade_id) REFERENCES atividades_pbl(id),
  FOREIGN KEY (criado_por) REFERENCES usuarios(id)
);

-- 12. Etapas da Atividade PBL
CREATE TABLE IF NOT EXISTS etapas_pbl (
  id SERIAL PRIMARY KEY,
  versao_atividade_id INTEGER NOT NULL,
  ordem INTEGER NOT NULL,
  titulo TEXT NOT NULL,
  descricao TEXT,
  obrigatoria INTEGER DEFAULT 1,
  FOREIGN KEY (versao_atividade_id) REFERENCES versoes_atividades(id) ON DELETE CASCADE
);

-- 13. Gerenciador Central de Arquivos
CREATE TABLE IF NOT EXISTS arquivos (
  id SERIAL PRIMARY KEY,
  nome_original TEXT NOT NULL,
  caminho_armazenado TEXT NOT NULL,
  tamanho_bytes INTEGER NOT NULL,
  mime_type TEXT NOT NULL,
  categoria TEXT DEFAULT 'OUTROS', -- 'PDF', 'DOCUMENTO', 'PLANILHA', 'APRESENTACAO', 'IMAGEM', 'VIDEO', 'ZIP'
  tipo_documento TEXT DEFAULT NULL, -- INFORMATIVO | PBL_1 | ORIENTACAO_ESCRITO | FEEDBACK | PBL_ORAL
  hash_md5 TEXT,
  enviado_por INTEGER NOT NULL,
  deletado_em TIMESTAMPTZ DEFAULT NULL,
  criado_em TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (enviado_por) REFERENCES usuarios(id)
);

-- 13.1 Direcionamento de arquivos do gerenciador para docentes
-- A coordenação envia um arquivo e o direciona a um ou mais professores,
-- indicando com base nas turmas do docente a que curso/turma/disciplina/grupo
-- aquele material se refere. É visível apenas ao professor destinatário — o
-- material que chega ao aluno continua vindo pela atividade PBL publicada.
-- Uma linha por professor + alvo; os campos de alvo são opcionais, então
-- "só para o professor" é um direcionamento com todos eles nulos.
CREATE TABLE IF NOT EXISTS arquivos_direcionados (
  id SERIAL PRIMARY KEY,
  arquivo_id INTEGER NOT NULL,
  professor_id INTEGER NOT NULL,
  curso_id INTEGER DEFAULT NULL,
  turma_id INTEGER DEFAULT NULL,
  disciplina_id INTEGER DEFAULT NULL,
  grupo_id INTEGER DEFAULT NULL,
  observacao TEXT,
  direcionado_por INTEGER NOT NULL,
  criado_em TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (arquivo_id) REFERENCES arquivos(id),
  FOREIGN KEY (professor_id) REFERENCES usuarios(id),
  FOREIGN KEY (curso_id) REFERENCES cursos(id),
  FOREIGN KEY (turma_id) REFERENCES turmas(id),
  FOREIGN KEY (disciplina_id) REFERENCES disciplinas(id),
  FOREIGN KEY (grupo_id) REFERENCES grupos(id),
  FOREIGN KEY (direcionado_por) REFERENCES usuarios(id)
);

-- 13.2 Arquivos institucionais (slot nomeado -> arquivo vigente)
-- Ex.: chave 'MANUAL_ALUNO_PBL' aponta para o PDF do manual do aluno em vigor.
-- Qualquer usuário autenticado pode baixar (bypass em fileController.downloadFile);
-- só o admin troca o arquivo do slot via setInstitutionalFile.
CREATE TABLE IF NOT EXISTS arquivos_institucionais (
  id SERIAL PRIMARY KEY,
  chave TEXT UNIQUE NOT NULL,
  arquivo_id INTEGER NOT NULL,
  atualizado_por INTEGER,
  atualizado_em TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (arquivo_id) REFERENCES arquivos(id),
  FOREIGN KEY (atualizado_por) REFERENCES usuarios(id)
);

-- 13.3 Devolutiva do PBL escrito: um PDF por atividade (cada grupo tem a sua).
-- Fica visível aos alunos da atividade e aos professores que a alcançam.
CREATE TABLE IF NOT EXISTS devolutivas_atividades (
  id SERIAL PRIMARY KEY,
  atividade_id INTEGER NOT NULL UNIQUE,
  arquivo_id INTEGER NOT NULL,
  enviado_por INTEGER,
  enviado_em TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (atividade_id) REFERENCES atividades_pbl(id),
  FOREIGN KEY (arquivo_id) REFERENCES arquivos(id),
  FOREIGN KEY (enviado_por) REFERENCES usuarios(id)
);

-- 14. Anexos das Versões de Atividades
CREATE TABLE IF NOT EXISTS arquivos_atividades (
  id SERIAL PRIMARY KEY,
  versao_atividade_id INTEGER NOT NULL,
  arquivo_id INTEGER NOT NULL,
  aprovado_pelo_admin INTEGER DEFAULT 0,
  versao_material TEXT DEFAULT 'v1',
  criado_em TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (versao_atividade_id) REFERENCES versoes_atividades(id),
  FOREIGN KEY (arquivo_id) REFERENCES arquivos(id)
);

-- 15. Configuração de Campos Obrigatórios do PBL
CREATE TABLE IF NOT EXISTS config_campos_obrigatorios (
  id SERIAL PRIMARY KEY,
  nome_campo TEXT UNIQUE NOT NULL,
  rotulo TEXT NOT NULL,
  obrigatorio INTEGER DEFAULT 1,
  atualizado_por INTEGER,
  atualizado_em TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (atualizado_por) REFERENCES usuarios(id)
);

-- 16. Segmentação de Atividades
CREATE TABLE IF NOT EXISTS segmentacoes (
  id SERIAL PRIMARY KEY,
  atividade_id INTEGER NOT NULL,
  tipo_segmentacao TEXT NOT NULL DEFAULT 'TURMA', -- 'CURSO', 'DISCIPLINA', 'TURMA', 'GRUPO', 'ALUNO_INDIVIDUAL', 'MISTO'
  criado_em TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (atividade_id) REFERENCES atividades_pbl(id)
);

-- 17. Regras de Segmentação (Inclusões e Exclusões)
CREATE TABLE IF NOT EXISTS segmentacao_regras (
  id SERIAL PRIMARY KEY,
  segmentacao_id INTEGER NOT NULL,
  entidade_tipo TEXT NOT NULL, -- 'curso', 'disciplina', 'turma', 'grupo', 'aluno'
  entidade_id INTEGER NOT NULL,
  acao TEXT NOT NULL DEFAULT 'INCLUIR', -- 'INCLUIR' ou 'EXCLUIR'
  FOREIGN KEY (segmentacao_id) REFERENCES segmentacoes(id) ON DELETE CASCADE
);

-- 18. Alunos Segmentados (Tabela Resolvida de Alcance)
CREATE TABLE IF NOT EXISTS alunos_segmentados (
  id SERIAL PRIMARY KEY,
  atividade_id INTEGER NOT NULL,
  aluno_id INTEGER NOT NULL,
  calculado_em TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (atividade_id) REFERENCES atividades_pbl(id),
  FOREIGN KEY (aluno_id) REFERENCES usuarios(id),
  UNIQUE(atividade_id, aluno_id)
);

-- 19. Análises Administrativas
CREATE TABLE IF NOT EXISTS analises_administrativas (
  id SERIAL PRIMARY KEY,
  atividade_id INTEGER NOT NULL,
  versao_analisada INTEGER NOT NULL,
  analista_id INTEGER NOT NULL,
  decisao TEXT NOT NULL, -- 'APROVADO', 'REPROVADO', 'AJUSTES_SOLICITADOS'
  justificativa TEXT NOT NULL,
  criado_em TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (atividade_id) REFERENCES atividades_pbl(id),
  FOREIGN KEY (analista_id) REFERENCES usuarios(id)
);

-- 20. Comentários de Revisão
CREATE TABLE IF NOT EXISTS comentarios_revisao (
  id SERIAL PRIMARY KEY,
  atividade_id INTEGER NOT NULL,
  autor_id INTEGER NOT NULL,
  texto TEXT NOT NULL,
  privado_admin INTEGER DEFAULT 0,
  criado_em TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (atividade_id) REFERENCES atividades_pbl(id),
  FOREIGN KEY (autor_id) REFERENCES usuarios(id)
);

-- 21. Publicações de Atividades
CREATE TABLE IF NOT EXISTS publicacoes (
  id SERIAL PRIMARY KEY,
  atividade_id INTEGER NOT NULL,
  data_disponibilizacao TIMESTAMPTZ NOT NULL,
  prazo_entrega TIMESTAMPTZ NOT NULL,
  publicado_por INTEGER NOT NULL,
  agendado_para TIMESTAMPTZ DEFAULT NULL,
  status_publicacao TEXT DEFAULT 'PUBLICADO', -- 'AGENDADO', 'PUBLICADO', 'SUSPENSO', 'ENCERRADO'
  criado_em TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (atividade_id) REFERENCES atividades_pbl(id),
  FOREIGN KEY (publicado_por) REFERENCES usuarios(id)
);

-- 22. Entregas dos Alunos
CREATE TABLE IF NOT EXISTS entregas (
  id SERIAL PRIMARY KEY,
  publicacao_id INTEGER NOT NULL,
  aluno_id INTEGER NOT NULL,
  grupo_id INTEGER DEFAULT NULL,
  status TEXT DEFAULT 'RASCUNHO', -- 'RASCUNHO', 'ENVIADO', 'ATRASADO'
  conteudo_resposta TEXT,
  data_envio TIMESTAMPTZ DEFAULT NULL,
  primeira_entrega_final_em TIMESTAMPTZ DEFAULT NULL,
  comprovante_hash TEXT UNIQUE DEFAULT NULL,
  deletado_em TIMESTAMPTZ DEFAULT NULL, -- exclusão pela coordenadoria; some das telas mas é recuperável
  criado_em TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  atualizado_em TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (publicacao_id) REFERENCES publicacoes(id),
  FOREIGN KEY (aluno_id) REFERENCES usuarios(id),
  FOREIGN KEY (grupo_id) REFERENCES grupos(id)
);

-- 23. Anexos das Entregas dos Alunos
CREATE TABLE IF NOT EXISTS arquivos_entregas (
  id SERIAL PRIMARY KEY,
  entrega_id INTEGER NOT NULL,
  arquivo_id INTEGER NOT NULL,
  criado_em TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (entrega_id) REFERENCES entregas(id),
  FOREIGN KEY (arquivo_id) REFERENCES arquivos(id)
);

-- 24. Feedbacks e Notas das Entregas
CREATE TABLE IF NOT EXISTS feedbacks (
  id SERIAL PRIMARY KEY,
  entrega_id INTEGER NOT NULL,
  avaliador_id INTEGER NOT NULL,
  nota_escrita DOUBLE PRECISION DEFAULT 0,
  nota_escrita_original DOUBLE PRECISION DEFAULT NULL,
  nota_oral DOUBLE PRECISION DEFAULT NULL, -- NULL: oral ainda não lançada
  nota_total DOUBLE PRECISION DEFAULT 0,
  observacoes TEXT,
  liberado_aluno INTEGER DEFAULT 0,
  versao INTEGER NOT NULL DEFAULT 0, -- trava contra sobrescrita entre avaliadores
  criado_em TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (entrega_id) REFERENCES entregas(id),
  FOREIGN KEY (avaliador_id) REFERENCES usuarios(id)
);

-- 25. Notificações do Sistema
CREATE TABLE IF NOT EXISTS notificacoes (
  id SERIAL PRIMARY KEY,
  usuario_id INTEGER NOT NULL,
  titulo TEXT NOT NULL,
  mensagem TEXT NOT NULL,
  link TEXT DEFAULT NULL,
  lida INTEGER DEFAULT 0,
  criado_em TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (usuario_id) REFERENCES usuarios(id)
);

-- 26. Log de Auditoria
CREATE TABLE IF NOT EXISTS logs_auditoria (
  id SERIAL PRIMARY KEY,
  usuario_id INTEGER,
  acao TEXT NOT NULL,
  recurso TEXT NOT NULL,
  recurso_id TEXT,
  detalhes_json TEXT,
  ip_address TEXT DEFAULT '127.0.0.1',
  criado_em TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (usuario_id) REFERENCES usuarios(id)
);

-- 27. Pré-Cadastros de Estudantes (autocadastro público, sujeito a aprovação do admin)
CREATE TABLE IF NOT EXISTS pre_cadastros (
  id SERIAL PRIMARY KEY,
  nome TEXT NOT NULL,
  email TEXT NOT NULL,
  matricula TEXT,
  cpf TEXT,
  telefone TEXT,
  curso TEXT,
  turma TEXT,
  periodo TEXT,
  origem TEXT DEFAULT 'AUTOCADASTRO', -- 'AUTOCADASTRO' ou 'ADMIN'
  senha_hash TEXT DEFAULT NULL, -- senha escolhida pelo próprio aluno no autocadastro; se nulo, a aprovação gera uma temporária
  status TEXT NOT NULL DEFAULT 'PENDENTE', -- 'PENDENTE', 'APROVADO', 'REJEITADO'
  usuario_id INTEGER DEFAULT NULL, -- preenchido quando aprovado
  aprovado_por INTEGER DEFAULT NULL,
  justificativa_rejeicao TEXT,
  deletado_em TIMESTAMPTZ DEFAULT NULL, -- exclusão pela coordenadoria; recuperável
  criado_em TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  atualizado_em TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (usuario_id) REFERENCES usuarios(id),
  FOREIGN KEY (aprovado_por) REFERENCES usuarios(id)
);

-- 28. Tokens de e-mail (validacao de cadastro e redefinicao de senha)
-- Guarda apenas o SHA-256 do token; o valor em claro so existe no link enviado
-- ao aluno, entao vazar esta tabela nao permite validar contas nem trocar senhas.
CREATE TABLE IF NOT EXISTS tokens_email (
  id SERIAL PRIMARY KEY,
  usuario_id INTEGER NOT NULL,
  tipo TEXT NOT NULL, -- 'VERIFICACAO_EMAIL' ou 'RECUPERACAO_SENHA'
  token_hash TEXT NOT NULL,
  expira_em TIMESTAMPTZ NOT NULL,
  usado_em TIMESTAMPTZ DEFAULT NULL,
  criado_em TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (usuario_id) REFERENCES usuarios(id)
);

CREATE INDEX IF NOT EXISTS idx_tokens_email_hash ON tokens_email(token_hash);
CREATE INDEX IF NOT EXISTS idx_tokens_email_usuario ON tokens_email(usuario_id, tipo);

-- Busca de duplicidade de matricula no autocadastro. Nao e UNIQUE: a base ja
-- tem matricula repetida de antes desta trava (ver migrate.ts, que tenta criar
-- o indice unico e avisa quando os duplicados impedem).
CREATE INDEX IF NOT EXISTS idx_pre_cadastro_matricula ON pre_cadastros(LOWER(matricula));

-- 29. Contexto profissional do aluno
-- Alimenta a escrita dos casos PBL com a realidade de trabalho de quem vai
-- resolvê-los. Todas as perguntas sao OPCIONAIS: o aluno responde o que quiser,
-- e a linha existe assim que ele salva qualquer coisa. `completed_at` marca o
-- momento em que ele atingiu o criterio da medalha (ver config/contextoAluno.ts).
-- UNIQUE em usuario_id porque cada aluno tem um unico contexto, atualizado no lugar.
CREATE TABLE IF NOT EXISTS contexto_aluno (
  id SERIAL PRIMARY KEY,
  usuario_id INTEGER NOT NULL UNIQUE,
  work_sector VARCHAR(100) DEFAULT NULL,
  company_size VARCHAR(30) DEFAULT NULL, -- 'mei' | 'pequena' | 'media' | 'grande' | 'nao_se_aplica'
  daily_tasks TEXT,
  workplace_challenges TEXT,
  relevant_experience TEXT,
  key_learnings TEXT,
  course_connection TEXT,
  career_goals TEXT,
  completed_at TIMESTAMPTZ DEFAULT NULL,
  criado_em TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  atualizado_em TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (usuario_id) REFERENCES usuarios(id)
);

CREATE INDEX IF NOT EXISTS idx_contexto_aluno_completo ON contexto_aluno(completed_at);

-- 30. Comentarios publicos do docente sobre um material direcionado
-- A coordenacao envia o material ao grupo/turma; o professor daquela turma
-- comenta e o comentario fica visivel aos ALUNOS da mesma turma. Difere de
-- `comentarios_orientadores` (sugestao privada do docente a coordenacao):
-- aqui a audiencia e a turma, por isso "publico".
CREATE TABLE IF NOT EXISTS comentarios_material (
  id SERIAL PRIMARY KEY,
  arquivo_id INTEGER NOT NULL,
  turma_id INTEGER NOT NULL,
  grupo_id INTEGER DEFAULT NULL, -- quando o material foi para um grupo especifico
  autor_id INTEGER NOT NULL,
  texto TEXT NOT NULL,
  deletado_em TIMESTAMPTZ DEFAULT NULL,
  criado_em TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (arquivo_id) REFERENCES arquivos(id),
  FOREIGN KEY (turma_id) REFERENCES turmas(id),
  FOREIGN KEY (grupo_id) REFERENCES grupos(id),
  FOREIGN KEY (autor_id) REFERENCES usuarios(id)
);

CREATE INDEX IF NOT EXISTS idx_comentarios_material_alvo ON comentarios_material(arquivo_id, turma_id);

-- 31. Sugestoes da docencia sobre um material direcionado (ex.: Pre-PBL 1)
-- Terceiro canal de comentario do sistema, e o unico fechado aos alunos:
--   * comentarios_orientador -> docente comenta o PROPRIO kit, so a coordenacao le;
--   * comentarios_material   -> docente comenta PARA A TURMA, o aluno le;
--   * sugestoes_material     -> docentes da turma discutem o material ENTRE SI
--                               e com a coordenacao; o aluno nunca le.
-- A audiencia e a turma inteira do lado docente de proposito: dois professores
-- da mesma turma precisam ver a sugestao um do outro para nao mandarem pedidos
-- contraditorios sobre o mesmo arquivo. Por isso a chave e (arquivo, turma) e
-- nao (arquivo, autor).
CREATE TABLE IF NOT EXISTS sugestoes_material (
  id SERIAL PRIMARY KEY,
  arquivo_id INTEGER NOT NULL,
  turma_id INTEGER NOT NULL,
  autor_id INTEGER NOT NULL,
  texto TEXT NOT NULL,
  deletado_em TIMESTAMPTZ DEFAULT NULL,
  criado_em TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (arquivo_id) REFERENCES arquivos(id),
  FOREIGN KEY (turma_id) REFERENCES turmas(id),
  FOREIGN KEY (autor_id) REFERENCES usuarios(id)
);

CREATE INDEX IF NOT EXISTS idx_sugestoes_material_alvo ON sugestoes_material(arquivo_id, turma_id);

-- 32. Cronograma oficial das atividades PBL do semestre.
-- Antes ficava fixo no código do cliente (client/src/constants/academico.ts);
-- virou tabela para a coordenação editar pelo portal administrativo e as três
-- audiências (admin, professor e aluno) lerem sempre a MESMA fonte.
-- `cronograma_pbl` é linha única (id = 1) só com o cabeçalho do quadro.
CREATE TABLE IF NOT EXISTS cronograma_pbl (
  id INTEGER PRIMARY KEY,
  periodo TEXT NOT NULL,
  total_avaliativo TEXT NOT NULL,
  atualizado_por INTEGER,
  atualizado_em TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (atualizado_por) REFERENCES usuarios(id)
);

-- `posicao` manda na ordem de exibição; `ordem` é só a numeração divulgada pela
-- coordenação (nula na etapa preparatória), por isso as duas colunas existem.
CREATE TABLE IF NOT EXISTS cronograma_pbl_etapas (
  id SERIAL PRIMARY KEY,
  posicao INTEGER NOT NULL,
  ordem INTEGER DEFAULT NULL,
  titulo TEXT NOT NULL,
  prazo_texto TEXT NOT NULL,
  fim TEXT NOT NULL,
  pontos TEXT DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS idx_cronograma_etapas_posicao ON cronograma_pbl_etapas(posicao);

-- 33. Retro-autoavaliação entre pares dos grupos PBL.
-- Cada integrante avalia a desenvoltura dos DEMAIS integrantes do próprio grupo,
-- de 1 a 5 estrelas, dentro de uma janela de prazo (ver `autoavaliacao_janelas`,
-- que replica as datas já divulgadas em cronograma_pbl_etapas, mas com abertura
-- e fechamento reais para o servidor decidir quando aceitar respostas).
CREATE TABLE IF NOT EXISTS autoavaliacao_janelas (
  id SERIAL PRIMARY KEY,
  rodada INTEGER NOT NULL,
  titulo TEXT NOT NULL,
  abre_em TIMESTAMPTZ NOT NULL,
  fecha_em TIMESTAMPTZ NOT NULL,
  criado_em TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_autoavaliacao_janelas_rodada ON autoavaliacao_janelas(rodada);

-- Um par (avaliador, avaliado) por rodada. `grupo_id` fica gravado no momento
-- do envio — se o aluno trocar de grupo depois, a resposta permanece ligada ao
-- grupo em que ela de fato foi dada.
CREATE TABLE IF NOT EXISTS autoavaliacoes (
  id SERIAL PRIMARY KEY,
  janela_id INTEGER NOT NULL,
  grupo_id INTEGER NOT NULL,
  avaliador_id INTEGER NOT NULL,
  avaliado_id INTEGER NOT NULL,
  nota SMALLINT NOT NULL CHECK (nota BETWEEN 1 AND 5),
  criado_em TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  atualizado_em TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (janela_id) REFERENCES autoavaliacao_janelas(id),
  FOREIGN KEY (grupo_id) REFERENCES grupos(id),
  FOREIGN KEY (avaliador_id) REFERENCES usuarios(id),
  FOREIGN KEY (avaliado_id) REFERENCES usuarios(id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_autoavaliacoes_par ON autoavaliacoes(janela_id, avaliador_id, avaliado_id);
CREATE INDEX IF NOT EXISTS idx_autoavaliacoes_avaliado ON autoavaliacoes(janela_id, avaliado_id);
