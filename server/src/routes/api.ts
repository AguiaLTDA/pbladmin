import { Router } from 'express';
import multer from 'multer';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { authenticateToken, requireRole } from '../middleware/auth';
import * as authCtrl from '../controllers/authController';
import * as academicCtrl from '../controllers/academicController';
import * as pblCtrl from '../controllers/pblController';
import * as pubCtrl from '../controllers/publicationController';
import * as subCtrl from '../controllers/submissionController';
import * as fileCtrl from '../controllers/fileController';
import * as dashCtrl from '../controllers/dashboardController';
import * as reportCtrl from '../controllers/reportController';
import * as notasPblCtrl from '../controllers/notasPblController';
import * as notifCtrl from '../controllers/notificationController';
import * as auditCtrl from '../controllers/auditController';
import * as preCadastroCtrl from '../controllers/preCadastroController';
import * as contextoCtrl from '../controllers/contextoAlunoController';
import * as cronogramaCtrl from '../controllers/cronogramaController';
import * as autoavaliacaoCtrl from '../controllers/autoavaliacaoController';
import * as bancaCtrl from '../controllers/avaliacaoBancaController';

const router = Router();

// --- AUTHENTICATION ---
router.post('/auth/login', authCtrl.login);
router.get('/auth/profile', authenticateToken, authCtrl.getProfile);
router.put('/auth/change-password', authenticateToken, authCtrl.changePassword);

// --- CADASTRO PÚBLICO DE ESTUDANTES (sem autenticação; a conta já nasce ativa) ---
// O limite é por IP e uma turma inteira costuma se cadastrar da mesma rede do campus,
// então ele precisa comportar a sala toda — não existe mais aprovação manual do admin
// para destravar quem for barrado aqui.
const preCadastroLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Muitas tentativas de cadastro. Tente novamente em alguns minutos.' }
});
router.post('/public/pre-cadastro', preCadastroLimiter, preCadastroCtrl.criarPreCadastro);

// --- FORMULÁRIO PÚBLICO DA BANCA (sem login, no padrão do formulário de julho) ---
// Avaliadores se identificam por e-mail e nome. O limite é por IP real (Cloudflare,
// ver ipCliente) e comporta vários professores atrás da mesma rede do campus.
const bancaPublicaLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 300,
  keyGenerator: (req) => ipKeyGenerator(bancaCtrl.ipCliente(req as any)),
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Muitos envios em pouco tempo. Aguarde alguns minutos e tente novamente.' }
});
// O :token (32 hex, gerado no banco) é o segredo do link; sem ele as rotas respondem 404.
router.post('/public/banca/:token/acesso', bancaPublicaLimiter, bancaCtrl.registrarAcessoPublico);
router.get('/public/banca/:token/grupos', bancaPublicaLimiter, bancaCtrl.listarGruposBancaPublico);
router.post('/public/banca/:token/identificacao', bancaPublicaLimiter, bancaCtrl.identificarAvaliadorPublico);
router.post('/public/banca/:token/avaliacao', bancaPublicaLimiter, bancaCtrl.salvarAvaliacaoBancaPublica);

// --- VALIDAÇÃO DE E-MAIL E RECUPERAÇÃO DE SENHA (público, sem autenticação) ---
// Limite mais apertado que o do cadastro: aqui cada requisição dispara um e-mail
// para um endereço de terceiro, então o teto protege tanto a caixa de entrada do
// aluno quanto a cota do provedor. Vale por IP, como os demais.
const emailLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Muitos pedidos de e-mail. Aguarde alguns minutos e tente novamente.' }
});

router.post('/public/recuperar-senha', emailLimiter, authCtrl.solicitarRecuperacaoSenha);
router.post('/public/reenviar-verificacao', emailLimiter, authCtrl.reenviarVerificacao);
// Não consome cota de e-mail: só confere o token que o aluno recebeu.
router.post('/public/verificar-email', authCtrl.verificarEmail);
router.post('/public/redefinir-senha', authCtrl.redefinirSenha);

router.get('/admin/pre-cadastros', authenticateToken, requireRole('ADMIN'), preCadastroCtrl.listarPreCadastros);
// Antes das rotas com ':id' para 'excluidos' não ser interpretado como um id.
router.get('/admin/pre-cadastros/excluidos', authenticateToken, requireRole('ADMIN'), preCadastroCtrl.listarPreCadastrosExcluidos);
router.put('/admin/pre-cadastros/:id', authenticateToken, requireRole('ADMIN'), preCadastroCtrl.atualizarPreCadastro);
router.delete('/admin/pre-cadastros/:id', authenticateToken, requireRole('ADMIN'), preCadastroCtrl.excluirPreCadastro);
router.post('/admin/pre-cadastros/:id/restaurar', authenticateToken, requireRole('ADMIN'), preCadastroCtrl.restaurarPreCadastro);
router.post('/admin/pre-cadastros/:id/aprovar', authenticateToken, requireRole('ADMIN'), preCadastroCtrl.aprovarPreCadastro);
router.post('/admin/pre-cadastros/:id/rejeitar', authenticateToken, requireRole('ADMIN'), preCadastroCtrl.rejeitarPreCadastro);

// --- ACADEMIC MANAGEMENT (ADMIN ONLY) ---
router.get('/academic/users', authenticateToken, requireRole('ADMIN'), academicCtrl.listUsers);
router.post('/academic/users', authenticateToken, requireRole('ADMIN'), academicCtrl.createUser);
router.put('/academic/users/:id/toggle-status', authenticateToken, requireRole('ADMIN'), academicCtrl.toggleUserStatus);
// Docente nao recebe e-mail de recuperacao (o `@pbl.edu.br` derivado nao existe
// como caixa), entao a coordenacao gera uma senha temporaria e repassa na mao.
router.post('/academic/users/:id/resetar-senha', authenticateToken, requireRole('ADMIN'), academicCtrl.resetUserPassword);

router.get('/academic/courses', authenticateToken, academicCtrl.listCourses);
router.post('/academic/courses', authenticateToken, requireRole('ADMIN'), academicCtrl.createCourse);

router.get('/academic/disciplines', authenticateToken, academicCtrl.listDisciplines);
router.post('/academic/disciplines', authenticateToken, requireRole('ADMIN'), academicCtrl.createDiscipline);

router.get('/academic/classes', authenticateToken, academicCtrl.listClasses);
router.post('/academic/classes', authenticateToken, requireRole('ADMIN'), academicCtrl.createClass);

router.get('/academic/groups', authenticateToken, academicCtrl.listGroups);
router.post('/academic/groups', authenticateToken, requireRole('ADMIN'), academicCtrl.createGroup);
router.delete('/academic/groups/:id', authenticateToken, requireRole('ADMIN'), academicCtrl.deleteGroup);
router.get('/academic/groups/:id/membros', authenticateToken, academicCtrl.listGroupMembers);
// O aluno indica colegas para o próprio grupo; a coordenadoria monta qualquer grupo.
router.post('/academic/groups/:id/membros', authenticateToken, requireRole('ALUNO', 'ADMIN'), academicCtrl.addGroupMember);
router.delete('/academic/groups/:id/membros/:usuarioId', authenticateToken, requireRole('ADMIN'), academicCtrl.removeGroupMember);

// Professor líder da turma: designado pela coordenação entre os docentes já
// vinculados à turma. Papel de interlocução, não de permissão nova.
router.get('/academic/turma-professores', authenticateToken, requireRole('ADMIN'), academicCtrl.listTurmaProfessores);
router.put('/academic/classes/:id/lider', authenticateToken, requireRole('ADMIN'), academicCtrl.definirLiderTurma);

router.get('/academic/periods', authenticateToken, academicCtrl.listPeriods);

// --- AUTO-MATRÍCULA DO ALUNO (portal do aluno: escolhe a turma e informa o grupo) ---
router.get('/academic/fase-grupos', authenticateToken, academicCtrl.getFaseGrupos);
router.get('/academic/my-enrollment', authenticateToken, requireRole('ALUNO'), academicCtrl.listMyEnrollment);
router.post('/academic/my-enrollment', authenticateToken, requireRole('ALUNO'), academicCtrl.selfEnroll);
router.get('/academic/students/search', authenticateToken, requireRole('ALUNO', 'ADMIN'), academicCtrl.searchStudents);

// --- HORÁRIO ACADÊMICO & VÍNCULOS DO DOCENTE ---
// Professor recebe apenas a própria grade; admin recebe a grade completa.
router.get('/academic/schedule', authenticateToken, academicCtrl.listSchedule);
router.get('/academic/my-bindings', authenticateToken, academicCtrl.listMyBindings);
router.post('/academic/schedule/import', authenticateToken, requireRole('ADMIN'), academicCtrl.reimportSchedule);

router.post('/academic/bind-professor', authenticateToken, requireRole('ADMIN'), academicCtrl.bindProfessor);
router.post('/academic/enroll-student', authenticateToken, requireRole('ADMIN'), academicCtrl.enrollStudent);

// --- ARQUIVO ORIENTADOR (vinculado à conta do professor) ---
// O Admin supre e vincula o arquivo; o professor revisa e pode substituir (editar) o próprio.
router.get('/academic/orientador-files', authenticateToken, requireRole('ADMIN'), academicCtrl.listOrientadorFiles);
router.post('/academic/orientador-files', authenticateToken, requireRole('ADMIN'), academicCtrl.linkOrientadorFile);
router.delete('/academic/orientador-files/:professorId', authenticateToken, requireRole('ADMIN'), academicCtrl.unlinkOrientadorFile);
router.get('/academic/my-orientador-file', authenticateToken, requireRole('PROFESSOR'), academicCtrl.getMyOrientadorFile);
router.put('/academic/my-orientador-file', authenticateToken, requireRole('PROFESSOR'), academicCtrl.replaceMyOrientadorFile);

// Sugestões/comentários do professor sobre o arquivo orientador vigente, por disciplina.
// O admin só consulta (aba "Revisão pelos Professores"), sem campo de edição próprio.
router.post('/academic/my-orientador-file/comments', authenticateToken, requireRole('PROFESSOR'), academicCtrl.addOrientadorComment);
router.get('/academic/my-orientador-file/comments', authenticateToken, requireRole('PROFESSOR'), academicCtrl.listMyOrientadorComments);
router.get('/academic/orientador-reviews', authenticateToken, requireRole('ADMIN'), academicCtrl.listOrientadorReviews);

// Aba "Revisão Docente" do admin: revisões do arquivo orientador + revisão dos PBLs
// dos grupos (o feedback que o docente lança nas entregas), por curso/turma/disciplina.
router.get('/academic/revisao-docente', authenticateToken, requireRole('ADMIN'), academicCtrl.listRevisaoDocente);

// Aprova o kit vigente do professor e replica em novas atividades PBL (uma por disciplina,
// turmas pré-designadas via segmentação). Só o admin aciona; não exige liberação prévia do professor.
router.post('/academic/orientador-files/:professorId/aprovar-replicar', authenticateToken, requireRole('ADMIN'), academicCtrl.aprovarEReplicarOrientador);

// --- PBL ACTIVITIES & WORKFLOW ---
// Autoria é exclusiva do ADMIN — o professor só revisa, avalia e libera entregas (ver /submissions abaixo).
router.get('/pbl/mandatory-fields', authenticateToken, pblCtrl.getMandatoryFields);
router.put('/pbl/mandatory-fields', authenticateToken, requireRole('ADMIN'), pblCtrl.updateMandatoryFields);

router.get('/pbl/activities', authenticateToken, pblCtrl.listPBLActivities);
// Precisa vir antes de '/pbl/activities/:id', senão o Express casa 'excluidas' como um id.
router.get('/pbl/activities/excluidas', authenticateToken, requireRole('ADMIN'), pblCtrl.listDeletedPBLActivities);
router.get('/pbl/activities/:id', authenticateToken, pblCtrl.getPBLDetails);
router.post('/pbl/activities', authenticateToken, requireRole('ADMIN'), pblCtrl.createPBLActivity);
router.put('/pbl/activities/:id', authenticateToken, requireRole('ADMIN'), pblCtrl.updatePBLActivity);
router.post('/pbl/activities/:id/submit', authenticateToken, requireRole('ADMIN'), pblCtrl.submitForAnalysis);
router.post('/pbl/activities/:id/review', authenticateToken, requireRole('ADMIN'), pblCtrl.reviewPBLActivity);

// Exclusão lógica da atividade PBL inteira (recuperável pela lixeira).
router.delete('/pbl/activities/:id', authenticateToken, requireRole('ADMIN'), pblCtrl.deletePBLActivity);
router.post('/pbl/activities/:id/restaurar', authenticateToken, requireRole('ADMIN'), pblCtrl.restorePBLActivity);

// --- PUBLICATION & SEGMENTATION ---
router.post('/publication/preview', authenticateToken, requireRole('ADMIN'), pubCtrl.previewAudience);
router.post('/publication/activities/:id/publish', authenticateToken, requireRole('ADMIN'), pubCtrl.publishActivity);
router.put('/publication/activities/:id/status', authenticateToken, requireRole('ADMIN'), pubCtrl.changePublicationStatus);

// --- STUDENT PORTAL & SUBMISSIONS ---
router.get('/submissions/student/activities', authenticateToken, requireRole('ALUNO'), subCtrl.getStudentActivities);
router.get('/submissions/student/activities/:id', authenticateToken, requireRole('ALUNO'), subCtrl.getStudentActivityDetails);
router.post('/submissions/student/activities/:atividadeId/answer', authenticateToken, requireRole('ALUNO'), subCtrl.submitStudentAnswer);

router.get('/submissions/pendencias-grupos', authenticateToken, requireRole('ADMIN'), subCtrl.listPendingGroups);
router.get('/submissions', authenticateToken, requireRole('ADMIN', 'PROFESSOR'), subCtrl.listSubmissionsForActivity);
router.get('/submissions/activity/:atividadeId', authenticateToken, requireRole('ADMIN', 'PROFESSOR'), subCtrl.listSubmissionsForActivity);
router.post('/submissions/:entregaId/evaluate', authenticateToken, requireRole('ADMIN', 'PROFESSOR'), subCtrl.evaluateSubmission);

// Exclusão lógica de entregas/relatórios pela coordenadoria (recuperável pela lixeira).
// ADMIN: baixa num único ZIP os anexos das entregas que a tela está mostrando.
router.post('/submissions/zip', authenticateToken, requireRole('ADMIN'), subCtrl.downloadSubmissionsZip);
router.get('/submissions/excluidas', authenticateToken, requireRole('ADMIN'), subCtrl.listDeletedSubmissions);
router.delete('/submissions/:entregaId', authenticateToken, requireRole('ADMIN'), subCtrl.deleteSubmission);
router.post('/submissions/:entregaId/restaurar', authenticateToken, requireRole('ADMIN'), subCtrl.restoreSubmission);

// --- CONTEXTO PROFISSIONAL DO ALUNO ---
// As rotas literais ('/student/context', '/student/badges') vêm antes das que
// têm parâmetro, senão o Express casaria 'context' como :usuarioId.
router.get('/student/context', authenticateToken, requireRole('ALUNO'), contextoCtrl.getMeuContexto);
router.post('/student/context', authenticateToken, requireRole('ALUNO'), contextoCtrl.salvarContexto);
router.put('/student/context', authenticateToken, requireRole('ALUNO'), contextoCtrl.salvarContexto);
router.get('/student/badges', authenticateToken, contextoCtrl.listarMedalhas);
// Panorama para a coordenação e a docência, segmentado por curso, turma e grupo.
router.get('/student/contexts', authenticateToken, requireRole('ADMIN', 'PROFESSOR'), contextoCtrl.listarContextos);
router.get('/student/:usuarioId/context', authenticateToken, contextoCtrl.getContextoDeAluno);
router.get('/student/:usuarioId/badges', authenticateToken, contextoCtrl.listarMedalhas);

// --- FILE MANAGEMENT ---
router.post('/files/upload', authenticateToken, fileCtrl.uploadMiddleware.single('file'), fileCtrl.uploadFile);
router.get('/files/download/:id', authenticateToken, fileCtrl.downloadFile);
router.delete('/files/:id', authenticateToken, requireRole('ADMIN', 'PROFESSOR'), fileCtrl.deleteFile);
router.get('/files', authenticateToken, requireRole('ADMIN'), fileCtrl.listAllFiles);

// --- DIRECIONAMENTO DE ARQUIVOS A DOCENTES ---
// Precisa vir antes de '/files/:id/...' para 'meus-direcionados' não virar um id.
router.get('/files/meus-direcionados', authenticateToken, requireRole('PROFESSOR'), fileCtrl.listarMeusDirecionados);

// --- ARQUIVOS INSTITUCIONAIS (ex.: Manual do Aluno PBL) ---
// Slot nomeado -> arquivo vigente. Leitura livre para qualquer autenticado;
// só o admin troca o arquivo do slot. Precisa vir antes de '/files/:id'.
router.get('/files/institutional/:chave', authenticateToken, fileCtrl.getInstitutionalFile);
router.put('/files/institutional/:chave', authenticateToken, requireRole('ADMIN'), fileCtrl.setInstitutionalFile);
router.get('/files/:id/direcionamentos', authenticateToken, requireRole('ADMIN'), fileCtrl.listarDirecionamentos);
router.post('/files/:id/direcionamentos', authenticateToken, requireRole('ADMIN'), fileCtrl.direcionarArquivo);
router.delete('/files/direcionamentos/:direcionamentoId', authenticateToken, requireRole('ADMIN'), fileCtrl.removerDirecionamento);

// Atalho: publica o arquivo para um grupo, criando/segmentando/publicando uma atividade mínima por trás dos panos.
router.post('/files/:id/enviar-para-grupo', authenticateToken, requireRole('ADMIN'), fileCtrl.enviarArquivoParaGrupo);

// Visao do docente: os PBLs por grupo das turmas que ele leciona. Precisa vir
// antes de '/files/:id' para 'meus-grupos-pbl' nao ser lido como um id.
router.get('/files/meus-grupos-pbl', authenticateToken, requireRole('PROFESSOR', 'ADMIN'), fileCtrl.listarPblsDosMeusGrupos);

// Sinal na tela de envio: quais grupos ja receberam material e o que receberam.
router.get('/files/grupos-com-material', authenticateToken, requireRole('ADMIN'), fileCtrl.listarGruposComMaterial);
router.put('/files/:id/tipo-documento', authenticateToken, requireRole('ADMIN'), fileCtrl.definirTipoDocumento);

// Sugestoes da docencia sobre um material (ex.: Pre-PBL 1): visiveis a coordenacao
// e aos demais docentes da mesma turma, nunca ao aluno. Precisa vir antes de
// '/files/:id/...' para 'sugestoes' nao virar um id.
router.get('/files/sugestoes', authenticateToken, requireRole('ADMIN'), fileCtrl.listarSugestoesParaAdmin);
router.get('/files/:id/sugestoes', authenticateToken, requireRole('ADMIN', 'PROFESSOR'), fileCtrl.listarSugestoesMaterial);
router.post('/files/:id/sugestoes', authenticateToken, requireRole('ADMIN', 'PROFESSOR'), fileCtrl.sugerirSobreMaterial);
router.delete('/files/sugestoes/:sugestaoId', authenticateToken, requireRole('ADMIN', 'PROFESSOR'), fileCtrl.excluirSugestaoMaterial);

// Comentarios publicos do docente sobre um material, lidos pela turma.
router.get('/files/:id/comentarios', authenticateToken, fileCtrl.listarComentariosMaterial);
router.post('/files/:id/comentarios', authenticateToken, requireRole('ADMIN', 'PROFESSOR'), fileCtrl.comentarMaterial);
router.delete('/files/comentarios/:comentarioId', authenticateToken, requireRole('ADMIN', 'PROFESSOR'), fileCtrl.excluirComentarioMaterial);

// --- CRONOGRAMA OFICIAL DAS ATIVIDADES PBL ---
// Leitura liberada a qualquer autenticado (o quadro aparece igual nos portais
// do aluno e do professor); só a coordenação edita.
router.get('/cronograma', authenticateToken, cronogramaCtrl.getCronograma);
router.put('/cronograma', authenticateToken, requireRole('ADMIN'), cronogramaCtrl.updateCronograma);

// --- RETRO-AUTOAVALIAÇÃO ENTRE PARES DOS GRUPOS PBL ---
// Leitura da rodada corrente liberada a qualquer autenticado (o aluno precisa
// saber se o prazo está aberto); só o aluno responde, e só admin/professor
// veem o panorama de quem já respondeu.
router.get('/autoavaliacao/janela', authenticateToken, autoavaliacaoCtrl.getJanelaAtual);
router.get('/autoavaliacao/janelas', authenticateToken, requireRole('ADMIN', 'PROFESSOR'), autoavaliacaoCtrl.listarJanelas);
router.get('/autoavaliacao/meu-grupo', authenticateToken, requireRole('ALUNO'), autoavaliacaoCtrl.getMeuGrupoParaAvaliar);
router.post('/autoavaliacao/meu-grupo', authenticateToken, requireRole('ALUNO'), autoavaliacaoCtrl.salvarAvaliacoes);
router.get('/autoavaliacao/status', authenticateToken, requireRole('ADMIN', 'PROFESSOR'), autoavaliacaoCtrl.listarStatusAutoavaliacao);
router.get('/autoavaliacao/export.xlsx', authenticateToken, requireRole('ADMIN'), autoavaliacaoCtrl.exportarAutoavaliacaoExcel);

// --- AVALIAÇÃO DA BANCA (PBL oral) ---
// Professor e admin avaliam qualquer grupo participante; só o admin vê todas as notas.
router.get('/banca/grupos', authenticateToken, requireRole('ADMIN'), bancaCtrl.listarGruposBanca);
router.get('/banca/minhas', authenticateToken, requireRole('ADMIN'), bancaCtrl.listarMinhasAvaliacoesBanca);
router.put('/banca/grupos/:grupoId/avaliacao', authenticateToken, requireRole('ADMIN'), bancaCtrl.salvarAvaliacaoBanca);
router.get('/banca/avaliacoes', authenticateToken, requireRole('ADMIN'), bancaCtrl.listarAvaliacoesBanca);
router.get('/banca/link-publico', authenticateToken, requireRole('ADMIN'), bancaCtrl.obterLinkPublicoBanca);
router.get('/banca/auditoria-publica', authenticateToken, requireRole('ADMIN'), bancaCtrl.listarAuditoriaBancaPublica);
router.get('/banca/por-professor', authenticateToken, requireRole('ADMIN'), bancaCtrl.listarAvaliacoesPorProfessor);
// O professor vê apenas as notas que ele mesmo deu (vínculo por login, e-mail ou nome).
router.get('/banca/minhas-notas', authenticateToken, requireRole('PROFESSOR', 'ADMIN'), bancaCtrl.listarMinhasNotasBanca);

// --- DASHBOARD & REPORTS ---
router.get('/dashboard', authenticateToken, dashCtrl.getDashboardData);
router.get('/reports/general', authenticateToken, requireRole('ADMIN'), reportCtrl.getGeneralReport);
router.get('/reports/export/csv', authenticateToken, requireRole('ADMIN'), reportCtrl.exportReportCSV);
router.get('/notas-pbl', authenticateToken, requireRole('ADMIN'), notasPblCtrl.listarNotasPbl);
router.get('/notas-pbl/export.xlsx', authenticateToken, requireRole('ADMIN'), notasPblCtrl.exportarNotasPblExcel);
router.get('/notas-pbl/divulgacao', authenticateToken, requireRole('ADMIN'), notasPblCtrl.listarDivulgacaoNotasPbl);
router.put('/notas-pbl/divulgacao/:periodoId', authenticateToken, requireRole('ADMIN'), notasPblCtrl.definirDivulgacaoNotasPbl);
router.get('/aluno/notas-pbl', authenticateToken, requireRole('ALUNO'), notasPblCtrl.minhasNotasPbl);
router.get('/professor/notas-pbl', authenticateToken, requireRole('PROFESSOR'), notasPblCtrl.notasPblDoProfessor);
// Devolutivas do PBL escrito: até 100 PDFs por envio, só em memória até irem ao Drive.
const uploadDevolutivas = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 100 },
  fileFilter: (_req, file, cb) => cb(null, file.mimetype === 'application/pdf' || file.originalname.toLowerCase().endsWith('.pdf'))
}).array('pdfs', 100);
router.post('/notas-pbl/devolutivas/importar', authenticateToken, requireRole('ADMIN'), uploadDevolutivas, notasPblCtrl.importarDevolutivasPbl);
// Planilha oficial de notas (fonte da verdade): um .xlsx por envio, só em memória.
const uploadPlanilhaOficial = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => cb(null, file.originalname.toLowerCase().endsWith('.xlsx'))
}).single('planilha');
router.get('/notas-pbl/oficiais', authenticateToken, requireRole('ADMIN'), notasPblCtrl.listarNotasOficiaisPbl);
router.post('/notas-pbl/oficiais/importar', authenticateToken, requireRole('ADMIN'), uploadPlanilhaOficial, notasPblCtrl.importarNotasOficiaisPbl);

// --- NOTIFICATIONS & AUDIT ---
router.get('/notifications', authenticateToken, notifCtrl.listNotifications);
router.put('/notifications/:id/read', authenticateToken, notifCtrl.markAsRead);
router.get('/audit', authenticateToken, requireRole('ADMIN'), auditCtrl.listAuditLogs);

export default router;
