/**
 * ============================================================================
 * PASTORAL DA CATEQUESE — SANTUÁRIO IMACULADO CORAÇÃO DE MARIA (PARK WAY - DF)
 * Backend Google Apps Script: Armazenamento Seguro no Google Drive,
 * Organização de Pastas, Proxy de Visualização Interna (RBAC) e E-mails/OTP
 * ============================================================================
 *
 * Conta recomendada para implantação: catequeseparoquialicm@gmail.com
 * Implantar como: App da Web (Web App)
 *   - Executar como: Eu (catequeseparoquialicm@gmail.com)
 *   - Quem pode acessar: Qualquer pessoa (a segurança é garantida via validação
 *     de Firebase ID Token + RBAC para ações internas e OTP para famílias)
 *
 * Estrutura de pastas no Google Drive:
 *   Catequese_Documentos / {Semestre} / {Etapa} / {Tipo de Documento} / {Nome}_{Tipo}_{Semestre}.{ext}
 */

const CONFIG = {
  ROOT_FOLDER_NAME: 'Catequese_Documentos',
  FIREBASE_PROJECT_ID: 'catequese-icm',
  FIREBASE_API_KEY: 'AIzaSyAWrOAoRIfWQTerWqP4TO-XlQ8xuk192vU',
  PORTAL_INSCRICAO_URL: 'https://catequese-icm.web.app/inscricao.html',
  PAROQUIA_NOME: 'Pastoral da Catequese — Santuário Imaculado Coração de Maria (Park Way - DF)',
  CONTATO_EMAIL: 'catequeseparoquialicm@gmail.com',
  PIX_CHAVE: 'catequesesantuarioicm@gmail.com',
  PIX_BANCO: 'Banco Safra',
  PIX_AGENCIA: '0289',
  PIX_CONTA: '00503267-4',
  PIX_FAVORECIDO: 'Mitra Arquidiocesana de Brasília (Santuário ICM)',
  PIX_VALOR: 'R$ 150,00',
  MAX_FILE_BYTES: 12 * 1024 * 1024, // 12 MB
  OTP_TTL_SECONDS: 900, // 15 minutos
  SESSION_TTL_SECONDS: 2400, // 40 minutos
  // E-mails com permissão nativa de visualização/gestão de documentos (espelha firestore.rules)
  PRIVILEGED_EMAILS: [
    'colletes@gmail.com',                    // Master Admin
    'lorenammoraes@gmail.com',               // Coordenação Geral
    'andresprojetos@gmail.com',              // Vice-Coordenação Geral
    'secretaria@imaculadocoracaodf.com.br',  // Secretaria Paroquial
    'picmbrasiliapastorais@gmail.com',       // Secretaria Paroquial
    'picmbrasilia@gmail.com',                // Secretaria Paroquial
    'michelmaiso@gmail.com'                  // Secretaria Paroquial
  ]
};

const DOC_TYPE_LABELS = {
  identificacao: 'Documento_Identificacao',
  residencia: 'Comprovante_Residencia',
  batismo: 'Certidao_Batismo',
  eucaristia: 'Certidao_Primeira_Comunhao',
  crisma: 'Certidao_Crisma',
  pagamento: 'Comprovante_Pagamento',
  casamento: 'Certidao_Matrimonio'
};

const DOC_TYPE_HUMAN = {
  identificacao: 'Documento de Identificação (RG, CNH ou Certidão de Nascimento)',
  residencia: 'Comprovante de Residência',
  batismo: 'Certidão de Batismo',
  eucaristia: 'Certidão de Primeira Comunhão',
  crisma: 'Certidão de Crisma',
  pagamento: 'Comprovante de Pagamento (PIX)',
  casamento: 'Certidão de Matrimônio na Igreja Católica'
};

// ============================================================================
// ENTRYPOINTS HTTP
// ============================================================================

function doGet(e) {
  return jsonResponse({
    ok: true,
    service: 'Catequese ICM — Proxy Seguro de Documentos & OTP',
    version: '1.0.0',
    timestamp: new Date().toISOString()
  });
}

function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return jsonResponse({ ok: false, error: 'Corpo da requisição vazio.' });
    }

    const payload = JSON.parse(e.postData.contents);
    const action = String(payload.action || '').trim();

    switch (action) {
      case 'health':
        return jsonResponse({ ok: true, version: '1.0.0', timestamp: new Date().toISOString() });

      // Fluxo público (famílias / catequizandos)
      case 'public_upload_document':
        return handlePublicUpload(payload);
      case 'send_otp':
        return handleSendOtp(payload);
      case 'verify_otp':
        return handleVerifyOtp(payload);
      case 'send_confirmation_email':
        return handleSendConfirmationEmail(payload);
      case 'public_cancel_documents':
        return handlePublicCancelDocuments(payload);

      // Fluxo interno (exige Firebase ID Token + RBAC: Master Admin, Coord. Geral, Vice Geral, Secretaria)
      case 'view_document':
        return handleAdminViewDocument(payload);
      case 'admin_upload_document':
        return handleAdminUploadDocument(payload);
      case 'admin_delete_document':
        return handleAdminDeleteDocument(payload);
      case 'send_resubmission_email':
        return handleSendResubmissionEmail(payload);
      case 'send_waitlist_promoted_email':
        return handleSendWaitlistPromotedEmail(payload);
      case 'send_final_allocation_emails':
        return handleSendFinalAllocationEmails(payload);

      default:
        return jsonResponse({ ok: false, error: 'Ação não reconhecida: ' + action });
    }
  } catch (err) {
    return jsonResponse({
      ok: false,
      error: err && err.message ? err.message : 'Erro interno no servidor Apps Script.'
    });
  }
}

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

// ============================================================================
// AUTENTICAÇÃO FIREBASE + RBAC (PROVA CRIPTOGRÁFICA NO SERVIDOR)
// ============================================================================

function verifyFirebaseStaffToken(idToken) {
  if (!idToken || typeof idToken !== 'string') {
    throw new Error('Token de autenticação ausente.');
  }

  const url = 'https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + encodeURIComponent(CONFIG.FIREBASE_API_KEY);
  const res = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify({ idToken: idToken }),
    muteHttpExceptions: true
  });

  if (res.getResponseCode() !== 200) {
    throw new Error('Sessão Firebase inválida ou expirada. Faça login novamente.');
  }

  const data = JSON.parse(res.getContentText());
  if (!data.users || !data.users.length || !data.users[0].email) {
    throw new Error('Usuário autenticado não encontrado.');
  }

  const email = String(data.users[0].email).toLowerCase().trim();
  const uid = data.users[0].localId || '';

  // 1. Verifica lista de e-mails privilegiados fixos
  if (CONFIG.PRIVILEGED_EMAILS.indexOf(email) !== -1) {
    return { email: email, uid: uid, authorized: true };
  }

  // 2. Verifica dinamicamente na coleção Firestore authorized_users (role == secretaria | master_admin | coord_geral | vice_coord_geral)
  const sanitizedId = email.replace(/[^a-z0-9]/g, '_');
  const candidateIds = [sanitizedId, email];
  for (var i = 0; i < candidateIds.length; i++) {
    const docUrl = 'https://firestore.googleapis.com/v1/projects/' +
      encodeURIComponent(CONFIG.FIREBASE_PROJECT_ID) +
      '/databases/(default)/documents/authorized_users/' +
      encodeURIComponent(candidateIds[i]);
    const docRes = UrlFetchApp.fetch(docUrl, {
      method: 'get',
      headers: { Authorization: 'Bearer ' + idToken },
      muteHttpExceptions: true
    });
    if (docRes.getResponseCode() === 200) {
      const docJson = JSON.parse(docRes.getContentText());
      const fields = docJson.fields || {};
      const role = fields.role && fields.role.stringValue ? fields.role.stringValue.toLowerCase() : '';
      const status = fields.status && fields.status.stringValue ? fields.status.stringValue.toLowerCase() : '';
      const allowedRoles = ['master_admin', 'coord_geral', 'vice_coord_geral', 'secretaria'];
      if (status === 'ativo' && allowedRoles.indexOf(role) !== -1) {
        return { email: email, uid: uid, role: role, authorized: true };
      }
    }
  }

  throw new Error('Acesso negado: apenas Secretaria, Coordenação Geral, Vice-Coordenação Geral e Master Admin podem visualizar ou gerenciar documentos.');
}

// ============================================================================
// UTILITÁRIOS DE DRIVE (PASTAS E NOMENCLATURA)
// Estrutura: Catequese_Documentos / {Semestre} / {Etapa} / {Tipo} / {Nome}_{Tipo}_{Semestre}.{ext}
// ============================================================================

function sanitizeSegment(str, fallback) {
  const cleaned = String(str || fallback || 'Geral')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9\s\-_]/g, '')
    .trim()
    .replace(/\s+/g, '_');
  return cleaned || (fallback || 'Geral');
}

function getOrCreateFolder(parent, name) {
  const folders = parent.getFoldersByName(name);
  if (folders.hasNext()) {
    return folders.next();
  }
  return parent.createFolder(name);
}

function ensureDocumentFolderPath(semestre, etapa, tipoDoc) {
  const root = getOrCreateFolder(DriveApp.getRootFolder(), CONFIG.ROOT_FOLDER_NAME);
  const semFolderName = sanitizeSegment(semestre, 'Semestre');
  const etapaFolderName = sanitizeSegment(etapa, 'Etapa');
  const tipoFolderName = DOC_TYPE_LABELS[tipoDoc] || sanitizeSegment(tipoDoc, 'Documento');

  const semFolder = getOrCreateFolder(root, semFolderName);
  const etapaFolder = getOrCreateFolder(semFolder, etapaFolderName);
  const tipoFolder = getOrCreateFolder(etapaFolder, tipoFolderName);

  return {
    folder: tipoFolder,
    folderPath: [CONFIG.ROOT_FOLDER_NAME, semFolderName, etapaFolderName, tipoFolderName].join('/')
  };
}

function resolveExtension(fileName, mimeType) {
  if (fileName && fileName.indexOf('.') !== -1) {
    const ext = fileName.split('.').pop().toLowerCase().replace(/[^a-z0-9]/g, '');
    if (ext && ext.length <= 5) return ext;
  }
  const map = {
    'application/pdf': 'pdf',
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/png': 'png',
    'image/heic': 'heic'
  };
  return map[String(mimeType || '').toLowerCase()] || 'bin';
}

function saveBase64FileToDrive(params) {
  const base64Data = String(params.base64 || '');
  if (!base64Data) {
    throw new Error('Conteúdo do arquivo ausente.');
  }

  // Remove prefixo data:...;base64, caso presente
  const pureBase64 = base64Data.indexOf(',') !== -1 ? base64Data.split(',')[1] : base64Data;
  const bytes = Utilities.base64Decode(pureBase64);
  if (bytes.length > CONFIG.MAX_FILE_BYTES) {
    throw new Error('Arquivo excede o limite máximo de 12 MB.');
  }

  const mimeType = String(params.mimeType || 'application/octet-stream');
  const allowedMimes = [
    'application/pdf',
    'image/jpeg',
    'image/jpg',
    'image/png',
    'image/heic'
  ];
  if (allowedMimes.indexOf(mimeType.toLowerCase()) === -1) {
    throw new Error('Tipo de arquivo não permitido. Envie apenas PDF, JPG ou PNG (arquivos WEBP não são aceitos).');
  }

  const semestre = String(params.semestre || '2027-1').trim();
  const etapa = String(params.etapa || 'Geral').trim();
  const tipoDoc = String(params.tipoDoc || 'documento').trim();
  const nome = String(params.nomeCatequizando || 'Catequizando').trim();

  const pathInfo = ensureDocumentFolderPath(semestre, etapa, tipoDoc);
  const ext = resolveExtension(params.originalFileName, mimeType);
  const tipoLabel = DOC_TYPE_LABELS[tipoDoc] || sanitizeSegment(tipoDoc, 'Documento');
  const nomeSafe = sanitizeSegment(nome, 'Catequizando');
  const semSafe = sanitizeSegment(semestre, 'Semestre');
  const finalFileName = nomeSafe + '_' + tipoLabel + '_' + semSafe + '.' + ext;

  // Se houver arquivo anterior (substituição), move para a lixeira do Drive
  if (params.previousFileId) {
    try {
      const oldFile = DriveApp.getFileById(String(params.previousFileId));
      oldFile.setTrashed(true);
    } catch (e) {
      // Ignora se já tiver sido excluído
    }
  }

  const blob = Utilities.newBlob(bytes, mimeType, finalFileName);
  const createdFile = pathInfo.folder.createFile(blob);

  // Garante que o arquivo permaneça privado (sem compartilhamento por link)
  try {
    createdFile.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE);
  } catch (e) {
    // Em alguns domínios já é privado por padrão
  }

  return {
    fileId: createdFile.getId(),
    fileName: createdFile.getName(),
    folderPath: pathInfo.folderPath,
    mimeType: createdFile.getMimeType(),
    size: bytes.length,
    uploadedAt: new Date().toISOString()
  };
}

// ============================================================================
// HANDLERS PÚBLICOS (PORTAL DE INSCRIÇÃO & FAMÍLIA)
// ============================================================================

function handlePublicUpload(payload) {
  // Para substituição em modo edição, exige sessionToken válido emitido pelo OTP
  if (payload.mode === 'update') {
    if (!verifyFamilySessionToken(payload.email, payload.sessionToken)) {
      return jsonResponse({ ok: false, error: 'Sessão expirada. Solicite um novo código de verificação por e-mail.' });
    }
  }

  const saved = saveBase64FileToDrive(payload);
  return jsonResponse({ ok: true, file: saved });
}

function handleSendOtp(payload) {
  const email = String(payload.email || '').toLowerCase().trim();
  if (!email || email.indexOf('@') === -1) {
    return jsonResponse({ ok: false, error: 'E-mail inválido.' });
  }

  const code = String(Math.floor(100000 + Math.random() * 900000));
  const cache = CacheService.getScriptCache();
  const key = 'otp_' + Utilities.base64EncodeWebSafe(email);
  cache.put(key, hashString(code + '|' + email), CONFIG.OTP_TTL_SECONDS);

  const subject = 'Código de Acesso — Portal da Catequese (' + code + ')';
  const htmlBody =
    '<div style="font-family:Arial,sans-serif;max-width:520px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:16px;">' +
    '<h2 style="color:#0f172a;margin-top:0;">Portal da Catequese — Código de Verificação</h2>' +
    '<p style="color:#334155;font-size:14px;">Use o código abaixo para acessar e atualizar os dados ou documentos da inscrição:</p>' +
    '<div style="background:#f8fafc;border:2px dashed #d4a94f;border-radius:12px;padding:18px;text-align:center;font-size:32px;font-weight:bold;letter-spacing:8px;color:#0f172a;margin:20px 0;">' +
    code +
    '</div>' +
    '<p style="color:#64748b;font-size:12px;">Este código expira em 15 minutos. Se você não solicitou este acesso, ignore este e-mail.</p>' +
    '<hr style="border:none;border-top:1px solid #e2e8f0;margin:20px 0;">' +
    '<p style="color:#94a3b8;font-size:11px;margin:0;">' + CONFIG.PAROQUIA_NOME + '</p>' +
    '</div>';

  MailApp.sendEmail({
    to: email,
    subject: subject,
    htmlBody: htmlBody,
    name: 'Catequese ICM'
  });

  return jsonResponse({ ok: true, message: 'Código enviado com sucesso para o e-mail informado.' });
}

function handleVerifyOtp(payload) {
  const email = String(payload.email || '').toLowerCase().trim();
  const code = String(payload.code || '').replace(/\D/g, '').trim();

  if (!email || code.length !== 6) {
    return jsonResponse({ ok: false, error: 'Informe o e-mail e o código de 6 dígitos.' });
  }

  const cache = CacheService.getScriptCache();
  const key = 'otp_' + Utilities.base64EncodeWebSafe(email);
  const storedHash = cache.get(key);

  if (!storedHash || storedHash !== hashString(code + '|' + email)) {
    return jsonResponse({ ok: false, error: 'Código inválido ou expirado. Solicite um novo código.' });
  }

  cache.remove(key);

  // Gera token de sessão temporário (40 min) para uploads de atualização
  const sessionToken = Utilities.getUuid();
  const sessionKey = 'sess_' + Utilities.base64EncodeWebSafe(email);
  cache.put(sessionKey, hashString(sessionToken + '|' + email), CONFIG.SESSION_TTL_SECONDS);

  return jsonResponse({ ok: true, sessionToken: sessionToken });
}

function verifyFamilySessionToken(email, sessionToken) {
  const cleanEmail = String(email || '').toLowerCase().trim();
  const cleanToken = String(sessionToken || '').trim();
  if (!cleanEmail || !cleanToken) return false;
  const cache = CacheService.getScriptCache();
  const sessionKey = 'sess_' + Utilities.base64EncodeWebSafe(cleanEmail);
  const stored = cache.get(sessionKey);
  return Boolean(stored && stored === hashString(cleanToken + '|' + cleanEmail));
}

function handleSendConfirmationEmail(payload) {
  const email = String(payload.email || '').toLowerCase().trim();
  if (!email || email.indexOf('@') === -1) {
    return jsonResponse({ ok: false, error: 'E-mail de confirmação inválido.' });
  }

  const nome = escapeHtml(payload.nomeCatequizando || 'Catequizando');
  const etapa = escapeHtml(payload.etapa || '');
  const horario = escapeHtml(payload.horario || '');
  const semestre = escapeHtml(payload.semestre || '');
  const pendentes = Array.isArray(payload.pendentes) ? payload.pendentes : [];

  var pendHtml = '';
  if (pendentes.length > 0) {
    const pagamentoPendente = pendentes.indexOf('pagamento') !== -1;
    pendHtml =
      '<div style="background:#fffbeb;border:1px solid #f59e0b;border-radius:12px;padding:16px;margin:18px 0;">' +
      '<p style="color:#92400e;font-weight:bold;margin:0 0 8px 0;">⚠️ Documentos pendentes para envio:</p>' +
      '<ul style="color:#78350f;font-size:13px;margin:0;padding-left:20px;">' +
      pendentes.map(function (d) { return '<li>' + escapeHtml(DOC_TYPE_HUMAN[d] || d) + '</li>'; }).join('') +
      '</ul>' +
      '<p style="color:#78350f;font-size:12px;margin:10px 0 0 0;">Você pode enviar os documentos faltantes acessando <strong>"Atualizar minha inscrição"</strong> no portal abaixo.</p>' +
      '</div>';
    if (pagamentoPendente) {
      pendHtml +=
        '<div style="background:#ecfdf5;border:1px solid #10b981;border-radius:12px;padding:16px;margin:18px 0;font-size:13px;color:#064e3b;line-height:1.6;">' +
        '<p style="font-weight:bold;margin:0 0 8px 0;color:#065f46;">💳 Dados para Pagamento via PIX — Taxa: ' + escapeHtml(CONFIG.PIX_VALOR) + '</p>' +
        '<strong>Chave PIX (E-mail):</strong> ' + escapeHtml(CONFIG.PIX_CHAVE) + '<br>' +
        '<strong>Instituição:</strong> ' + escapeHtml(CONFIG.PIX_BANCO) + ' • <strong>Ag.:</strong> ' + escapeHtml(CONFIG.PIX_AGENCIA) + ' • <strong>CC:</strong> ' + escapeHtml(CONFIG.PIX_CONTA) + '<br>' +
        '<strong>Favorecido:</strong> ' + escapeHtml(CONFIG.PIX_FAVORECIDO) + '<br>' +
        '<p style="background:#fffbeb;border:1px solid #f59e0b;border-radius:8px;padding:10px;margin:10px 0;color:#92400e;font-size:12px;">' +
        '⚠️ <strong>Obrigatório:</strong> o <strong>nome completo do catequizando (' + nome + ') DEVE constar na mensagem/descrição do PIX</strong>.' +
        '</p>' +
        '<p style="margin:8px 0 0 0;font-size:12px;color:#065f46;">' +
        '📌 Com carinho, lembramos que <strong>a efetivação da matrícula depende do envio e da conferência do comprovante de pagamento</strong> pelo portal abaixo. Em caso de dificuldade financeira, procure a Secretaria Paroquial — ninguém deixará de participar da catequese por esse motivo.' +
        '</p>' +
        '</div>';
    }
  } else {
    pendHtml =
      '<div style="background:#ecfdf5;border:1px solid #10b981;border-radius:12px;padding:14px;margin:18px 0;color:#065f46;font-size:13px;">' +
      '✅ Todos os documentos obrigatórios foram enviados e aguardam conferência da Secretaria Paroquial.' +
      '</div>';
  }

  const subject = 'Confirmação de Inscrição na Catequese — ' + (payload.nomeCatequizando || '') + ' (' + semestre + ')';
  const htmlBody =
    '<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:16px;">' +
    '<h2 style="color:#0f172a;margin-top:0;">Inscrição Registrada com Sucesso!</h2>' +
    '<p style="color:#334155;font-size:14px;">Paz e Bem! A inscrição de <strong>' + nome + '</strong> para o semestre <strong>' + semestre + '</strong> foi registrada.</p>' +
    '<div style="background:#f8fafc;border:1px solid #cbd5e1;border-radius:12px;padding:16px;font-size:13px;color:#1e293b;">' +
    '<strong>Etapa:</strong> ' + etapa + '<br>' +
    '<strong>Dia / Horário:</strong> ' + horario +
    '</div>' +
    '<p style="color:#475569;font-size:12px;margin-top:12px;">📌 Ao encerramento do período de inscrições, você receberá um novo e-mail oficial informando a <strong>turma</strong>, o <strong>horário</strong> e a <strong>sala</strong> definitivos.</p>' +
    pendHtml +
    '<p style="text-align:center;margin:22px 0;">' +
    '<a href="' + CONFIG.PORTAL_INSCRICAO_URL + '" style="display:inline-block;background:#0f172a;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 22px;border-radius:10px;font-size:13px;">Acessar Portal de Inscrição / Atualizar Dados</a>' +
    '</p>' +
    '<hr style="border:none;border-top:1px solid #e2e8f0;margin:20px 0;">' +
    '<p style="color:#94a3b8;font-size:11px;margin:0;">' + CONFIG.PAROQUIA_NOME + ' • Dúvidas: ' + CONFIG.CONTATO_EMAIL + '</p>' +
    '</div>';

  MailApp.sendEmail({
    to: email,
    subject: subject,
    htmlBody: htmlBody,
    name: 'Catequese ICM'
  });

  return jsonResponse({ ok: true });
}

function handlePublicCancelDocuments(payload) {
  if (!verifyFamilySessionToken(payload.email, payload.sessionToken)) {
    return jsonResponse({ ok: false, error: 'Sessão expirada. Solicite um novo código de verificação por e-mail.' });
  }
  const fileIds = Array.isArray(payload.fileIds) ? payload.fileIds : [];
  const trashed = [];
  fileIds.forEach(function (fid) {
    if (!fid) return;
    try {
      DriveApp.getFileById(String(fid)).setTrashed(true);
      trashed.push(String(fid));
    } catch (e) {
      // Ignora arquivo já removido
    }
  });

  const email = String(payload.email || '').toLowerCase().trim();
  if (email && email.indexOf('@') !== -1) {
    try {
      const nome = escapeHtml(payload.nomeCatequizando || 'Catequizando');
      const motivo = escapeHtml(payload.motivo || 'Solicitado pela família no Portal.');
      MailApp.sendEmail({
        to: email,
        subject: 'Confirmação de Cancelamento de Inscrição — Catequese ICM',
        htmlBody:
          '<div style="font-family:Arial,sans-serif;max-width:540px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:16px;">' +
          '<h2 style="color:#0f172a;margin-top:0;">Inscrição Cancelada</h2>' +
          '<p style="color:#334155;font-size:14px;">Confirmamos o cancelamento da inscrição de <strong>' + nome + '</strong>.</p>' +
          '<p style="color:#475569;font-size:13px;"><strong>Motivo:</strong> ' + motivo + '</p>' +
          '<p style="color:#64748b;font-size:12px;">A vaga foi liberada e os documentos anexados foram removidos do armazenamento. Caso deseje realizar uma nova inscrição futuramente, basta acessar o portal novamente.</p>' +
          '<hr style="border:none;border-top:1px solid #e2e8f0;margin:20px 0;">' +
          '<p style="color:#94a3b8;font-size:11px;margin:0;">' + CONFIG.PAROQUIA_NOME + '</p>' +
          '</div>',
        name: 'Catequese ICM'
      });
    } catch (e) {}
  }

  return jsonResponse({ ok: true, trashedCount: trashed.length, trashedIds: trashed });
}

// ============================================================================
// HANDLERS PRIVADOS (APENAS SECRETARIA, COORD. GERAL, VICE GERAL E MASTER ADMIN)
// ============================================================================

function handleAdminViewDocument(payload) {
  verifyFirebaseStaffToken(payload.idToken);

  const fileId = String(payload.fileId || '').trim();
  if (!fileId) {
    throw new Error('ID do arquivo no Drive não informado.');
  }

  const file = DriveApp.getFileById(fileId);
  const blob = file.getBlob();
  const base64 = Utilities.base64Encode(blob.getBytes());

  return jsonResponse({
    ok: true,
    file: {
      fileId: file.getId(),
      fileName: file.getName(),
      mimeType: blob.getContentType() || file.getMimeType(),
      size: file.getSize(),
      base64: base64
    }
  });
}

function handleAdminUploadDocument(payload) {
  const actor = verifyFirebaseStaffToken(payload.idToken);
  const saved = saveBase64FileToDrive(payload);
  saved.uploadedBy = actor.email;
  return jsonResponse({ ok: true, file: saved });
}

function handleAdminDeleteDocument(payload) {
  verifyFirebaseStaffToken(payload.idToken);

  const fileId = String(payload.fileId || '').trim();
  if (!fileId) {
    throw new Error('ID do arquivo não informado.');
  }

  const file = DriveApp.getFileById(fileId);
  file.setTrashed(true);

  return jsonResponse({ ok: true, deletedFileId: fileId });
}

function handleSendResubmissionEmail(payload) {
  verifyFirebaseStaffToken(payload.idToken);

  const email = String(payload.email || '').toLowerCase().trim();
  if (!email || email.indexOf('@') === -1) {
    return jsonResponse({ ok: false, error: 'E-mail do catequizando/responsável não cadastrado.' });
  }

  const nome = escapeHtml(payload.nomeCatequizando || 'Catequizando');
  const docLabel = escapeHtml(DOC_TYPE_HUMAN[payload.tipoDoc] || payload.tipoDoc || 'Documento');
  const motivo = escapeHtml(payload.motivo || 'Arquivo ilegível ou incompleto.');

  const subject = 'Ação Necessária: Reenvio de Documento — Catequese ICM (' + (payload.nomeCatequizando || '') + ')';
  const htmlBody =
    '<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:16px;">' +
    '<h2 style="color:#9f1239;margin-top:0;">Solicitação de Reenvio de Documento</h2>' +
    '<p style="color:#334155;font-size:14px;">Paz e Bem! Durante a conferência da documentação de <strong>' + nome + '</strong>, identificamos a necessidade de reenvio do seguinte documento:</p>' +
    '<div style="background:#fff1f2;border:1px solid #fda4af;border-radius:12px;padding:16px;margin:16px 0;font-size:13px;color:#881337;">' +
    '<strong>Documento:</strong> ' + docLabel + '<br>' +
    '<strong>Motivo informado pela equipe:</strong> ' + motivo +
    '</div>' +
    '<p style="color:#334155;font-size:13px;">Acesse o portal abaixo, clique em <strong>"Já fiz inscrição — Atualizar dados/documentos"</strong>, informe este e-mail e envie a nova versão legível (frente e verso).</p>' +
    '<p style="text-align:center;margin:22px 0;">' +
    '<a href="' + CONFIG.PORTAL_INSCRICAO_URL + '" style="display:inline-block;background:#9f1239;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 22px;border-radius:10px;font-size:13px;">Reenviar Documento Agora</a>' +
    '</p>' +
    '<hr style="border:none;border-top:1px solid #e2e8f0;margin:20px 0;">' +
    '<p style="color:#94a3b8;font-size:11px;margin:0;">' + CONFIG.PAROQUIA_NOME + ' • Dúvidas: ' + CONFIG.CONTATO_EMAIL + '</p>' +
    '</div>';

  MailApp.sendEmail({
    to: email,
    subject: subject,
    htmlBody: htmlBody,
    name: 'Catequese ICM'
  });

  return jsonResponse({ ok: true });
}

function handleSendWaitlistPromotedEmail(payload) {
  verifyFirebaseStaffToken(payload.idToken);

  const email = String(payload.email || '').toLowerCase().trim();
  if (!email || email.indexOf('@') === -1) {
    return jsonResponse({ ok: false, error: 'E-mail do catequizando/responsável não cadastrado.' });
  }

  const nome = escapeHtml(payload.nomeCatequizando || 'Catequizando');
  const etapa = escapeHtml(payload.etapa || '');
  const turma = escapeHtml(payload.turma || '');
  const sala = escapeHtml(payload.sala || 'A confirmar');
  const horario = escapeHtml(payload.horario || '');

  const subject = 'Vaga Confirmada na Catequese! — ' + (payload.nomeCatequizando || '');
  const htmlBody =
    '<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:16px;">' +
    '<h2 style="color:#065f46;margin-top:0;">🎉 Boa notícia! Vaga Confirmada!</h2>' +
    '<p style="color:#334155;font-size:14px;">Paz e Bem! <strong>' + nome + '</strong> foi promovido(a) da Lista de Espera e já está alocado(a) em uma turma oficial:</p>' +
    '<div style="background:#ecfdf5;border:1px solid #10b981;border-radius:12px;padding:16px;margin:16px 0;font-size:13px;color:#064e3b;">' +
    '<strong>Etapa:</strong> ' + etapa + '<br>' +
    '<strong>Turma:</strong> ' + turma + '<br>' +
    '<strong>Sala:</strong> ' + sala + '<br>' +
    '<strong>Dia / Horário:</strong> ' + horario +
    '</div>' +
    '<p style="text-align:center;margin:22px 0;">' +
    '<a href="' + CONFIG.PORTAL_INSCRICAO_URL + '" style="display:inline-block;background:#0f172a;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 22px;border-radius:10px;font-size:13px;">Acessar Meu Cadastro</a>' +
    '</p>' +
    '<hr style="border:none;border-top:1px solid #e2e8f0;margin:20px 0;">' +
    '<p style="color:#94a3b8;font-size:11px;margin:0;">' + CONFIG.PAROQUIA_NOME + ' • Dúvidas: ' + CONFIG.CONTATO_EMAIL + '</p>' +
    '</div>';

  MailApp.sendEmail({
    to: email,
    subject: subject,
    htmlBody: htmlBody,
    name: 'Catequese ICM'
  });

  return jsonResponse({ ok: true });
}

function handleSendFinalAllocationEmails(payload) {
  verifyFirebaseStaffToken(payload.idToken);

  const recipients = Array.isArray(payload.recipients) ? payload.recipients : [];
  const semestre = escapeHtml(payload.semestre || '');
  var sentIds = [];
  var errors = [];

  recipients.forEach(function (r) {
    const email = String(r.email || '').toLowerCase().trim();
    if (!email || email.indexOf('@') === -1) {
      errors.push((r.nomeCatequizando || r.id || 'Sem nome') + ': e-mail inválido');
      return;
    }
    try {
      const nome = escapeHtml(r.nomeCatequizando || 'Catequizando');
      const etapa = escapeHtml(r.etapa || '');
      const turma = escapeHtml(r.turma || '');
      const horario = escapeHtml(r.horario || '');
      const sala = escapeHtml(r.sala || 'A confirmar na recepção');

      const subject = 'Confirmação Final de Turma e Sala — Catequese ICM (' + (r.nomeCatequizando || '') + ')';
      const htmlBody =
        '<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:16px;">' +
        '<h2 style="color:#065f46;margin-top:0;">🎉 Turma e Sala Confirmadas!</h2>' +
        '<p style="color:#334155;font-size:14px;">Paz e Bem! Encerramos o período de inscrições do semestre <strong>' + semestre + '</strong>. Confira a alocação oficial de <strong>' + nome + '</strong>:</p>' +
        '<div style="background:#ecfdf5;border:1px solid #10b981;border-radius:12px;padding:16px;margin:16px 0;font-size:13px;color:#064e3b;line-height:1.7;">' +
        '<strong>Etapa:</strong> ' + etapa + '<br>' +
        '<strong>Turma:</strong> ' + turma + '<br>' +
        '<strong>Horário:</strong> ' + horario + '<br>' +
        '<strong>Sala:</strong> ' + sala +
        '</div>' +
        '<p style="color:#334155;font-size:13px;">Seja muito bem-vindo(a) à nossa caminhada de fé! Em caso de dúvidas ou pendências documentais, acesse seu cadastro no portal.</p>' +
        '<p style="text-align:center;margin:22px 0;">' +
        '<a href="' + CONFIG.PORTAL_INSCRICAO_URL + '" style="display:inline-block;background:#0f172a;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 22px;border-radius:10px;font-size:13px;">Acessar Meu Cadastro</a>' +
        '</p>' +
        '<hr style="border:none;border-top:1px solid #e2e8f0;margin:20px 0;">' +
        '<p style="color:#94a3b8;font-size:11px;margin:0;">' + CONFIG.PAROQUIA_NOME + ' • Dúvidas: ' + CONFIG.CONTATO_EMAIL + '</p>' +
        '</div>';

      MailApp.sendEmail({
        to: email,
        subject: subject,
        htmlBody: htmlBody,
        name: 'Catequese ICM'
      });
      if (r.id) sentIds.push(String(r.id));
    } catch (e) {
      errors.push((r.nomeCatequizando || r.email) + ': ' + (e && e.message ? e.message : 'erro'));
    }
  });

  return jsonResponse({
    ok: true,
    sentCount: sentIds.length,
    sentIds: sentIds,
    failedCount: errors.length,
    errors: errors
  });
}

// ============================================================================
// HELPERS CRIPTOGRÁFICOS E HTML
// ============================================================================

function hashString(input) {
  const raw = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(input));
  return raw.map(function (b) {
    const v = (b < 0 ? b + 256 : b).toString(16);
    return v.length === 1 ? '0' + v : v;
  }).join('');
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
