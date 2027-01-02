// ============================================================================
// MOTOR DE DOCUMENTOS, INSCRIÇÕES PÚBLICAS, VISUALIZADOR INTERNO & NOTIFICAÇÕES
// Pastoral da Catequese — Santuário Imaculado Coração de Maria (Park Way - DF)
// ============================================================================

(function () {
  'use strict';

  const DOC_TYPES = [
    { key: 'identificacao', short: 'ID/CNH', label: 'Documento de Identificação (RG, CNH ou Certidão)' },
    { key: 'residencia', short: 'Resid.', label: 'Comprovante de Residência' },
    { key: 'batismo', short: 'Batismo', label: 'Certidão de Batismo' },
    { key: 'eucaristia', short: '1ª Euc.', label: 'Certidão de 1ª Comunhão' },
    { key: 'crisma', short: 'Crisma', label: 'Certidão de Crisma' },
    { key: 'casamento', short: 'Matrim.', label: 'Certidão de Matrimônio na Igreja Católica' },
    { key: 'pagamento', short: 'PIX', label: 'Comprovante de Pagamento (PIX)' }
  ];

  const state = {
    initialized: false,
    config: {
      aberta: true,
      semestreAtivo: '2027-1',
      appsScriptUrl: '',
      mensagemFechamento: '',
      etapasConfig: []
    },
    inscricoes: [], // Registros de inscricoes_publicas
    vagasMap: {}, // Mapa de inscricoes_vagas { docId: { ocupadas, capacidadeTotal, ... } }
    mergedRows: [], // Unificação de inscricoes_publicas + turma_alunos existentes
    notifications: [],
    activeSubTab: 'dossies', // 'dossies' | 'notificacoes' | 'monitoramento' | 'config'
    dossiesStatusFilter: '',
    monitorFilters: {
      semestre: '',
      etapa: '',
      horario: '',
      status: '',
      docPend: '',
      search: '',
      logTipo: ''
    },
    selectedRowId: null,
    currentViewerBlobUrl: null,
    viewerZoom: 100
  };

  // ==========================================================================
  // RBAC & ESCOPO DE VISIBILIDADE
  // ==========================================================================

  function getAuthContext() {
    const auth = window.appAuthState || {};
    const roles = (window.ICM_CONFIG && window.ICM_CONFIG.ROLES) || {
      MASTER_ADMIN: 'master_admin',
      COORD_GERAL: 'coord_geral',
      VICE_COORD_GERAL: 'vice_coord_geral',
      COORD_ETAPA: 'coord_etapa',
      CATEQUISTA: 'catequista',
      SECRETARIA: 'secretaria'
    };
    const role = auth.role || '';
    const profile = auth.profile || {};
    const email = (auth.user && auth.user.email ? auth.user.email : '').toLowerCase();
    return { role, profile, email, roles };
  }

  // Apenas Master Admin, Coord. Geral, Vice Geral e Secretaria podem VER/GERENCIAR arquivos
  function canViewAndManageDocuments() {
    const { role, roles } = getAuthContext();
    return (
      role === roles.MASTER_ADMIN ||
      role === roles.COORD_GERAL ||
      role === roles.VICE_COORD_GERAL ||
      role === roles.SECRETARIA
    );
  }

  // Apenas Master Admin acessa o Painel de Monitoramento de Inscrições
  function isMasterAdmin() {
    const { role, roles, email } = getAuthContext();
    return role === roles.MASTER_ADMIN || email === 'colletes@gmail.com';
  }

  // Apenas Master Admin, Coord. Geral e Vice Geral configuram abertura/vagas/Apps Script
  function canConfigurePortal() {
    const { role, roles } = getAuthContext();
    return (
      role === roles.MASTER_ADMIN ||
      role === roles.COORD_GERAL ||
      role === roles.VICE_COORD_GERAL
    );
  }

  function isRowInUserScope(row) {
    const { role, profile, roles } = getAuthContext();
    if (
      role === roles.MASTER_ADMIN ||
      role === roles.COORD_GERAL ||
      role === roles.VICE_COORD_GERAL ||
      role === roles.SECRETARIA
    ) {
      return true;
    }
    const rowEtapa = normalizeStr(row.etapa);
    const rowTurma = normalizeStr(row.turma);
    const profEtapa = normalizeStr(profile.etapa);
    const profTurma = normalizeStr(profile.turmaNome || profile.turmaId);

    if (role === roles.COORD_ETAPA) {
      if (!profEtapa || profEtapa === 'todas' || profEtapa === 'geral') return true;
      return rowEtapa.includes(profEtapa) || profEtapa.includes(rowEtapa);
    }

    if (role === roles.CATEQUISTA) {
      if (profTurma === 'todas' || profEtapa === 'todas') return true;
      const etapaMatch = !profEtapa || rowEtapa.includes(profEtapa) || profEtapa.includes(rowEtapa);
      const turmaMatch = !profTurma || profTurma.includes(rowTurma) || rowTurma.includes(profTurma);
      return etapaMatch && turmaMatch;
    }

    return false;
  }

  // ==========================================================================
  // INICIALIZAÇÃO & CARREGAMENTO DE DADOS
  // ==========================================================================

  async function init() {
    if (!window.firebaseDb) return;
    await Promise.all([loadConfig(), loadInscricoes(), loadVagas(), loadNotifications()]);
    await autoReconcileVagasCountersOnInit();
    await syncUnmergedPortalEnrollmentsToTurmaAlunos();
    buildMergedRows();
    updateSidebarPendingBadge();
    renderMainView();
    state.initialized = true;
  }

  // Merge construtivo automático de novas inscrições públicas para turma_alunos (nunca sobrescreve existentes)
  async function syncUnmergedPortalEnrollmentsToTurmaAlunos() {
    if (!canViewAndManageDocuments() || !window.firebaseDb) return;
    // 1. Merge construtivo de novas inscrições ativas já distribuídas em turma específica para turma_alunos
    const pendingMerge = state.inscricoes.filter(r => r.turmaKey && !String(r.turmaKey).includes('__HORARIO__') && !r.alocacaoPendente && !r.listaEspera && r.statusGeral !== 'cancelada' && r.mergedIntoTurma !== true);
    for (const rec of pendingMerge) {
      try {
        const ref = window.firebaseDb.collection('turma_alunos').doc(rec.turmaKey);
        await window.firebaseDb.runTransaction(async tx => {
          const snap = await tx.get(ref);
          const existing = snap.exists ? snap.data() : { etapa: rec.etapa, turma: rec.turma, alunos: [] };
          const alunos = Array.isArray(existing.alunos) ? [...existing.alunos] : [];
          const exists = alunos.some(a => a.inscricaoId === rec.id || (rec.cpf && a.cpf && String(a.cpf).replace(/\D/g, '') === rec.cpf));
          if (!exists) {
            alunos.push({
              id: rec.id,
              inscricaoId: rec.id,
              nome: rec.nome,
              cpf: rec.cpf || rec.cpfResponsavel || '',
              dataNascimento: rec.dataNascimento || '',
              contato: rec.telefone || '',
              email: rec.email || '',
              endereco: rec.endereco || '',
              estadoCivil: rec.estadoCivil || '',
              batizado: rec.batizado || '',
              primeiraEucaristia: rec.primeiraEucaristia || '',
              docIdentificacao: rec.documentos && rec.documentos.identificacao && rec.documentos.identificacao.status !== 'pendente' ? 'Sim' : 'Pendente',
              comprovanteBatismo: rec.documentos && rec.documentos.batismo ? (rec.documentos.batismo.status !== 'pendente' ? 'Sim' : 'Pendente') : 'Não se aplica',
              comprovanteEucaristia: rec.documentos && rec.documentos.eucaristia ? (rec.documentos.eucaristia.status !== 'pendente' ? 'Sim' : 'Pendente') : 'Não se aplica',
              comprovanteMatrimonio: rec.documentos && rec.documentos.casamento ? (rec.documentos.casamento.status !== 'pendente' ? 'Sim' : 'Pendente') : 'Não se aplica',
              comprovantePagamento: rec.documentos && rec.documentos.pagamento && rec.documentos.pagamento.status !== 'pendente' ? 'Sim' : 'Pendente',
              observacoes: rec.observacoes || '',
              statusAprovacao: rec.pendenciasCount === 0 ? 'Aguardando Conferência' : 'Documentação Pendente',
              origemInscricao: 'portal_publico',
              semestre: rec.semestre || ''
            });
          }
          tx.set(ref, {
            etapa: existing.etapa || rec.etapa,
            turma: existing.turma || rec.turma,
            alunos,
            updatedAt: new Date().toISOString()
          }, { merge: true });
        });
        await window.firebaseDb.collection('inscricoes_publicas').doc(rec.id).update({ mergedIntoTurma: true });
        rec.mergedIntoTurma = true;
      } catch (e) {
        console.warn('Aviso no merge construtivo para turma_alunos:', rec.id, e);
      }
    }

    // 2. Remove de turma_alunos inscrições que foram canceladas pela família no portal público
    const cancelledToRemove = state.inscricoes.filter(r => r.turmaKey && !String(r.turmaKey).includes('__HORARIO__') && r.statusGeral === 'cancelada' && r.mergedIntoTurma === true);
    for (const rec of cancelledToRemove) {
      try {
        const ref = window.firebaseDb.collection('turma_alunos').doc(rec.turmaKey);
        await window.firebaseDb.runTransaction(async tx => {
          const snap = await tx.get(ref);
          if (!snap.exists) return;
          const existing = snap.data() || {};
          const alunos = Array.isArray(existing.alunos) ? existing.alunos : [];
          const nextAlunos = alunos.filter(a => a.inscricaoId !== rec.id && a.id !== rec.id);
          if (nextAlunos.length !== alunos.length) {
            tx.set(ref, { alunos: nextAlunos, updatedAt: new Date().toISOString() }, { merge: true });
          }
        });
        await window.firebaseDb.collection('inscricoes_publicas').doc(rec.id).update({ mergedIntoTurma: false });
        rec.mergedIntoTurma = false;
      } catch (e) {
        console.warn('Aviso ao remover cancelada de turma_alunos:', rec.id, e);
      }
    }
  }

  async function refresh() {
    await init();
  }

  async function loadConfig() {
    try {
      const snap = await window.firebaseDb.collection('configuracoes').doc('inscricoes_publicas').get();
      if (snap.exists) {
        state.config = Object.assign({}, state.config, snap.data());
      }
    } catch (e) {
      console.warn('Erro ao carregar config de inscrições:', e);
    }
  }

  async function loadInscricoes() {
    try {
      const snap = await window.firebaseDb.collection('inscricoes_publicas').get();
      state.inscricoes = [];
      snap.forEach(doc => state.inscricoes.push(Object.assign({ id: doc.id }, doc.data())));
      state.inscricoes.sort((a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')));
    } catch (e) {
      console.warn('Erro ao carregar inscricoes_publicas:', e);
    }
  }

  async function loadVagas() {
    try {
      const snap = await window.firebaseDb.collection('inscricoes_vagas').get();
      state.vagasMap = {};
      snap.forEach(doc => {
        state.vagasMap[doc.id] = Object.assign({ id: doc.id }, doc.data() || {});
      });
    } catch (e) {
      console.warn('Erro ao carregar inscricoes_vagas:', e);
    }
  }

  async function loadNotifications() {
    try {
      const snap = await window.firebaseDb.collection('doc_notifications').limit(120).get();
      state.notifications = [];
      snap.forEach(doc => state.notifications.push(Object.assign({ id: doc.id }, doc.data())));
      state.notifications.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    } catch (e) {
      console.warn('Erro ao carregar doc_notifications:', e);
    }
  }

  function buildMergedRows() {
    const mapById = new Map();

    // 1. Insere todas as inscrições públicas (fonte rica)
    state.inscricoes.forEach(rec => {
      mapById.set(rec.id, Object.assign({ source: 'portal_publico' }, rec));
    });

    // 2. Mescla catequizandos já existentes em turma_alunos que ainda não têm registro em inscricoes_publicas
    if (typeof window.getAlunosDatabase === 'function') {
      const alunosDb = window.getAlunosDatabase() || {};
      Object.entries(alunosDb).forEach(([turmaKey, alunos]) => {
        if (!Array.isArray(alunos)) return;
        const [etapa, turma] = turmaKey.split('__');
        alunos.forEach(al => {
          const existingId = al.inscricaoId || al.id;
          if (existingId && mapById.has(existingId)) return;

          // Verifica se já existe por CPF na mesma etapa
          const alCpf = String(al.cpf || '').replace(/\D/g, '');
          if (alCpf) {
            const match = state.inscricoes.find(r =>
              (r.cpf === alCpf || r.cpfResponsavel === alCpf) &&
              normalizeStr(r.nome) === normalizeStr(al.nome)
            );
            if (match) return;
          }

          const legacyDocs = buildLegacyDocsStatus(al, etapa);
          const pendentesKeys = Object.keys(legacyDocs).filter(k => legacyDocs[k].status === 'pendente');
          const rowId = `legacy_${turmaKey.replace(/[^a-zA-Z0-9]/g, '_')}_${al.id || normalizeStr(al.nome).slice(0, 20)}`;

          mapById.set(rowId, {
            id: rowId,
            source: 'turma_existente',
            semestre: al.semestre || state.config.semestreAtivo || '2026-2',
            etapa: etapa || 'Geral',
            turma: turma || 'Turma',
            turmaKey,
            sala: '',
            nome: al.nome || 'Sem nome',
            cpf: alCpf,
            email: al.email || '',
            telefone: al.contato || '',
            batizado: al.batizado || '',
            primeiraEucaristia: al.primeiraEucaristia || '',
            estadoCivil: al.estadoCivil || '',
            documentos: legacyDocs,
            pendenciasCount: pendentesKeys.length,
            pendentesKeys,
            listaEspera: false,
            updatedAt: ''
          });
        });
      });
    }

    state.mergedRows = Array.from(mapById.values()).filter(isRowInUserScope);
  }

  function buildLegacyDocsStatus(al, etapa) {
    const isPresent = val => {
      const s = String(val || '').trim().toLowerCase();
      return s === 'sim' || s === 'ok' || s === 'entregue' || s.startsWith('http');
    };
    const etapaLower = String(etapa || '').toLowerCase();
    const docs = {
      identificacao: { obrigatorio: true, status: isPresent(al.docIdentificacao) ? 'aprovado' : 'pendente', fileId: '', legacyUrl: extractUrl(al.docIdentificacao) },
      residencia: { obrigatorio: true, status: isPresent(al.comprovanteResidencia) ? 'aprovado' : 'pendente', fileId: '', legacyUrl: extractUrl(al.comprovanteResidencia) },
      pagamento: { obrigatorio: true, status: isPresent(al.comprovantePagamento) ? 'aprovado' : 'pendente', fileId: '', legacyUrl: extractUrl(al.comprovantePagamento) }
    };
    if (String(al.batizado || '').toLowerCase().includes('sim')) {
      docs.batismo = { obrigatorio: true, status: isPresent(al.comprovanteBatismo) ? 'aprovado' : 'pendente', fileId: '', legacyUrl: extractUrl(al.comprovanteBatismo) };
    }
    if ((etapaLower.includes('crisma') || etapaLower.includes('etapa 3') || etapaLower.includes('adulto')) && String(al.primeiraEucaristia || '').toLowerCase().includes('sim')) {
      docs.eucaristia = { obrigatorio: true, status: isPresent(al.comprovanteEucaristia) ? 'aprovado' : 'pendente', fileId: '', legacyUrl: extractUrl(al.comprovanteEucaristia) };
    }
    if (etapaLower.includes('adulto') && String(al.estadoCivil || '').toLowerCase().includes('católica')) {
      docs.casamento = { obrigatorio: true, status: isPresent(al.comprovanteMatrimonio) ? 'aprovado' : 'pendente', fileId: '', legacyUrl: extractUrl(al.comprovanteMatrimonio) };
    }
    return docs;
  }

  function extractUrl(v) {
    const s = String(v || '').trim();
    return s.startsWith('http') ? s : '';
  }

  // ==========================================================================
  // BADGE DE NOTIFICAÇÕES NO SIDEBAR E CENTRAL
  // ==========================================================================

  function updateSidebarPendingBadge() {
    const pendingStudents = state.mergedRows.filter(r => Number(r.pendenciasCount || 0) > 0).length;
    const badge = document.getElementById('badge-sidebar-docs-pend');
    if (badge) {
      if (pendingStudents > 0) {
        badge.textContent = pendingStudents > 99 ? '99+' : String(pendingStudents);
        badge.classList.remove('hidden');
      } else {
        badge.classList.add('hidden');
      }
    }
  }

  // ==========================================================================
  // RENDERIZAÇÃO DA ABA PRINCIPAL (#view-documentos)
  // ==========================================================================

  function switchSubTab(subTab) {
    state.activeSubTab = subTab;
    renderMainView();
  }

  function renderMainView() {
    const root = document.getElementById('docs-engine-root');
    if (!root) return;

    const canManage = canViewAndManageDocuments();
    const canConfig = canConfigurePortal();
    const masterAdmin = isMasterAdmin();

    const total = state.mergedRows.filter(r => r.statusGeral !== 'cancelada').length;
    const comPendencia = state.mergedRows.filter(r => r.statusGeral !== 'cancelada' && r.pendenciasCount > 0).length;
    const aguardandoConf = state.mergedRows.filter(r => r.statusGeral !== 'cancelada' && r.pendenciasCount === 0 && hasStatus(r, 'enviado')).length;
    const completos = state.mergedRows.filter(r => r.statusGeral !== 'cancelada' && r.pendenciasCount === 0 && !hasStatus(r, 'enviado')).length;
    const scopedNotifs = state.notifications.filter(isRowInUserScope);
    const { email } = getAuthContext();
    const unreadNotifs = scopedNotifs.filter(n => !Array.isArray(n.lidaPor) || !n.lidaPor.includes(email)).length;

    const portalUrl = new URL('inscricao.html', window.location.href).href;

    root.innerHTML = `
      <!-- CABEÇALHO -->
      <div class="bg-gradient-to-r from-slate-950 via-slate-900 to-slate-950 rounded-3xl p-5 sm:p-6 border border-[#d4a94f]/40 text-white shadow-lg flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div class="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#d4a94f]">
            <span>📄</span> Gestão Documental &amp; Portal de Inscrições
            <span class="px-2 py-0.5 rounded-full bg-white/10 text-white text-[10px]">Semestre ${escapeHtml(state.config.semestreAtivo || '2027-1')}</span>
          </div>
          <h2 class="text-xl sm:text-2xl font-bold font-heading mt-1">Documentação de Catequizandos</h2>
          <p class="text-xs text-slate-300 mt-1">
            ${canManage
              ? 'Você possui permissão completa para visualizar arquivos internamente, aprovar, solicitar reenvio, substituir e excluir documentos.'
              : 'Você pode acompanhar o status (Presente / Pendente) dos seus catequizandos. A visualização dos arquivos é restrita à Secretaria e Coordenação Geral (LGPD).'}
          </p>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <a href="inscricao.html" target="_blank" class="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-bold transition flex items-center gap-1.5">
            🌐 Abrir Formulário Público
          </a>
          <button type="button" onclick="window.DocsEngine.copyPortalLink('${escapeHtml(portalUrl)}')" class="px-3.5 py-2 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-[#d4a94f]/50 text-[#d4a94f] text-xs font-bold transition cursor-pointer">
            📋 Copiar Link Público
          </button>
          <button type="button" onclick="window.DocsEngine.refresh()" class="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-bold transition cursor-pointer">
            🔄 Atualizar
          </button>
        </div>
      </div>

      <!-- KPIs (clicáveis para filtrar a tabela) -->
      <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <button type="button" onclick="window.DocsEngine.filterByKpi('')" class="text-left bg-white hover:bg-slate-50 rounded-2xl border p-4 shadow-xs transition cursor-pointer ${state.activeSubTab === 'dossies' && !state.dossiesStatusFilter ? 'border-slate-900 ring-2 ring-slate-900/20' : 'border-slate-200'}" title="Mostrar todos os catequizandos no escopo">
          <div class="text-xs font-semibold text-slate-500">Total no Escopo</div>
          <div class="text-2xl font-extrabold text-slate-900 mt-1">${total}</div>
        </button>
        <button type="button" onclick="window.DocsEngine.filterByKpi('pendente')" class="text-left bg-amber-50 hover:bg-amber-100/80 rounded-2xl border p-4 shadow-xs transition cursor-pointer ${state.activeSubTab === 'dossies' && state.dossiesStatusFilter === 'pendente' ? 'border-amber-600 ring-2 ring-amber-500/30' : 'border-amber-200'}" title="Filtrar catequizandos com pendências">
          <div class="text-xs font-semibold text-amber-800">Com Pendências</div>
          <div class="text-2xl font-extrabold text-amber-900 mt-1">${comPendencia}</div>
        </button>
        <button type="button" onclick="window.DocsEngine.filterByKpi('conferencia')" class="text-left bg-blue-50 hover:bg-blue-100/80 rounded-2xl border p-4 shadow-xs transition cursor-pointer ${state.activeSubTab === 'dossies' && state.dossiesStatusFilter === 'conferencia' ? 'border-blue-600 ring-2 ring-blue-500/30' : 'border-blue-200'}" title="Filtrar catequizandos aguardando conferência">
          <div class="text-xs font-semibold text-blue-800">Aguardando Conferência</div>
          <div class="text-2xl font-extrabold text-blue-900 mt-1">${aguardandoConf}</div>
        </button>
        <button type="button" onclick="window.DocsEngine.filterByKpi('completo')" class="text-left bg-emerald-50 hover:bg-emerald-100/80 rounded-2xl border p-4 shadow-xs transition cursor-pointer ${state.activeSubTab === 'dossies' && state.dossiesStatusFilter === 'completo' ? 'border-emerald-600 ring-2 ring-emerald-500/30' : 'border-emerald-200'}" title="Filtrar catequizandos com documentação completa">
          <div class="text-xs font-semibold text-emerald-800">Documentação Completa</div>
          <div class="text-2xl font-extrabold text-emerald-900 mt-1">${completos}</div>
        </button>
      </div>

      <!-- SUB-ABAS -->
      <div class="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-2">
        <button type="button" onclick="window.DocsEngine.switchSubTab('dossies')" class="px-4 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${state.activeSubTab === 'dossies' ? 'bg-slate-900 text-white' : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-50'}">
          📋 Painel de Documentos (${total})
        </button>
        <button type="button" onclick="window.DocsEngine.switchSubTab('notificacoes')" class="px-4 py-2 rounded-xl text-xs font-bold transition cursor-pointer flex items-center gap-1.5 ${state.activeSubTab === 'notificacoes' ? 'bg-slate-900 text-white' : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-50'}">
          <span>🔔 Alertas de Pendências</span>
          ${unreadNotifs > 0 ? `<span class="bg-rose-500 text-white text-[10px] px-1.5 py-0.5 rounded-full font-black">${unreadNotifs}</span>` : ''}
        </button>
        ${masterAdmin ? `
          <button type="button" onclick="window.DocsEngine.switchSubTab('monitoramento')" class="px-4 py-2 rounded-xl text-xs font-bold transition cursor-pointer flex items-center gap-1.5 ${state.activeSubTab === 'monitoramento' ? 'bg-slate-900 text-white' : 'bg-amber-50 text-amber-900 border border-amber-300 hover:bg-amber-100'}">
            <span>📊 Monitoramento (Master Admin)</span>
          </button>
        ` : ''}
        ${canConfig ? `
          <button type="button" onclick="window.DocsEngine.switchSubTab('config')" class="px-4 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${state.activeSubTab === 'config' ? 'bg-slate-900 text-white' : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-50'}">
            ⚙️ Configurar Inscrições &amp; Vagas
          </button>
        ` : ''}
      </div>

      <div id="docs-subtab-content"></div>
    `;

    const subRoot = document.getElementById('docs-subtab-content');
    if (state.activeSubTab === 'dossies') {
      renderDossiesTable(subRoot, canManage);
    } else if (state.activeSubTab === 'notificacoes') {
      renderNotificationsTab(subRoot, scopedNotifs);
    } else if (state.activeSubTab === 'monitoramento' && masterAdmin) {
      renderMonitoramentoTab(subRoot);
    } else if (state.activeSubTab === 'config' && canConfig) {
      renderConfigTab(subRoot);
    }
  }

  // ==========================================================================
  // SUB-ABA 1: TABELA DE DOSSIÊS & STATUS DE DOCUMENTOS
  // ==========================================================================

  function renderDossiesTable(container, canManage) {
    const etapas = [...new Set(state.mergedRows.map(r => r.etapa).filter(Boolean))].sort();

    container.innerHTML = `
      <div class="bg-white rounded-3xl border border-slate-200 p-4 sm:p-5 shadow-xs space-y-4">
        <div class="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <input type="text" id="docs-filter-search" oninput="window.DocsEngine.applyTableFilters()" placeholder="🔍 Buscar por nome, CPF ou e-mail..." class="sm:col-span-2 rounded-xl border border-slate-300 px-3.5 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-[#d4a94f]">
          <select id="docs-filter-etapa" onchange="window.DocsEngine.applyTableFilters()" class="rounded-xl border border-slate-300 px-3 py-2 text-xs bg-white">
            <option value="">Todas as etapas</option>
            ${etapas.map(e => `<option value="${escapeHtml(e)}">${escapeHtml(e)}</option>`).join('')}
          </select>
          <select id="docs-filter-status" onchange="window.DocsEngine.applyTableFilters()" class="rounded-xl border border-slate-300 px-3 py-2 text-xs bg-white">
            <option value="" ${!state.dossiesStatusFilter ? 'selected' : ''}>Todos os status</option>
            <option value="pendente" ${state.dossiesStatusFilter === 'pendente' ? 'selected' : ''}>⚠️ Com pendências</option>
            <option value="conferencia" ${state.dossiesStatusFilter === 'conferencia' ? 'selected' : ''}>🔵 Aguardando conferência</option>
            <option value="completo" ${state.dossiesStatusFilter === 'completo' ? 'selected' : ''}>✅ Completos / Aprovados</option>
            <option value="espera" ${state.dossiesStatusFilter === 'espera' ? 'selected' : ''}>⏳ Lista de Espera</option>
            <option value="cancelada" ${state.dossiesStatusFilter === 'cancelada' ? 'selected' : ''}>🚫 Canceladas</option>
          </select>
        </div>

        <div class="overflow-x-auto">
          <table class="w-full text-left border-collapse text-xs">
            <thead>
              <tr class="border-b border-slate-200 text-slate-500 uppercase text-[10px]">
                <th class="py-2.5 pr-3">Catequizando</th>
                <th class="py-2.5 px-2">Etapa / Turma</th>
                ${DOC_TYPES.map(d => `<th class="py-2.5 px-1.5 text-center" title="${escapeHtml(d.label)}">${escapeHtml(d.short)}</th>`).join('')}
                <th class="py-2.5 pl-3 text-right">Ações</th>
              </tr>
            </thead>
            <tbody id="docs-table-tbody" class="divide-y divide-slate-100"></tbody>
          </table>
        </div>
      </div>
    `;

    applyTableFilters();
  }

  function applyTableFilters() {
    const tbody = document.getElementById('docs-table-tbody');
    if (!tbody) return;

    const q = normalizeStr((document.getElementById('docs-filter-search') || {}).value || '');
    const etapaF = (document.getElementById('docs-filter-etapa') || {}).value || '';
    const statusSel = document.getElementById('docs-filter-status');
    const statusF = statusSel ? statusSel.value : (state.dossiesStatusFilter || '');
    state.dossiesStatusFilter = statusF;
    const canManage = canViewAndManageDocuments();

    const filtered = state.mergedRows.filter(r => {
      if (etapaF && r.etapa !== etapaF) return false;
      const isCancelada = r.statusGeral === 'cancelada';
      if (statusF === 'cancelada' && !isCancelada) return false;
      if (statusF !== 'cancelada' && isCancelada) return false;
      if (statusF === 'pendente' && !(r.pendenciasCount > 0)) return false;
      if (statusF === 'conferencia' && !(r.pendenciasCount === 0 && hasStatus(r, 'enviado'))) return false;
      if (statusF === 'completo' && !(r.pendenciasCount === 0 && !hasStatus(r, 'enviado'))) return false;
      if (statusF === 'espera' && !r.listaEspera) return false;
      if (q) {
        const hay = normalizeStr(`${r.nome} ${r.cpf} ${r.email} ${r.turma} ${r.etapa}`);
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (!filtered.length) {
      tbody.innerHTML = `<tr><td colspan="9" class="py-8 text-center text-slate-500">Nenhum catequizando encontrado com os filtros selecionados.</td></tr>`;
      return;
    }

    tbody.innerHTML = filtered.slice(0, 200).map(r => {
      const docs = r.documentos || {};
      const cells = DOC_TYPES.map(dt => {
        const d = docs[dt.key];
        if (!d) return `<td class="py-2.5 px-1.5 text-center text-slate-300" title="Não exigido">—</td>`;
        const badge = getDocMiniBadge(d.status);
        return `<td class="py-2.5 px-1.5 text-center" title="${escapeHtml(dt.label)}: ${badge.title}">${badge.icon}</td>`;
      }).join('');

      return `
        <tr class="hover:bg-slate-50 transition">
          <td class="py-2.5 pr-3">
            <div class="font-bold text-slate-900">${escapeHtml(r.nome)}</div>
            <div class="text-[11px] text-slate-500">${escapeHtml(r.email || r.telefone || 'Sem contato')} • ${escapeHtml(r.semestre || '')}</div>
          </td>
          <td class="py-2.5 px-2">
            <div class="font-semibold text-slate-800">${escapeHtml(r.etapa)}</div>
            <div class="text-[11px] ${(r.listaEspera || r.alocacaoPendente || String(r.turmaKey || '').includes('__HORARIO__')) ? 'text-amber-700 font-bold' : 'text-slate-500'}">${escapeHtml(r.turma)}${(r.alocacaoPendente || String(r.turmaKey || '').includes('__HORARIO__')) && !r.listaEspera ? ' • Sem turma' : ''}</div>
          </td>
          ${cells}
          <td class="py-2.5 pl-3 text-right">
            ${canManage
              ? `<button type="button" onclick="window.DocsEngine.openDossieModal('${escapeHtml(r.id)}')" class="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-700 text-white text-[11px] font-bold transition cursor-pointer">📂 Ver / Gerenciar</button>`
              : `<span class="text-[10px] font-semibold text-slate-400 bg-slate-100 px-2 py-1 rounded-lg">🔒 Somente Status</span>`
            }
          </td>
        </tr>
      `;
    }).join('');
  }

  function getDocMiniBadge(status) {
    switch (status) {
      case 'aprovado': return { icon: '✅', title: 'Aprovado' };
      case 'enviado': return { icon: '🔵', title: 'Enviado (aguardando conferência)' };
      case 'reenvio_solicitado': return { icon: '🔴', title: 'Reenvio solicitado' };
      default: return { icon: '🟡', title: 'Pendente' };
    }
  }

  // ==========================================================================
  // SUB-ABA 2: ALERTAS DE PENDÊNCIAS POR ESCOPO
  // ==========================================================================

  function renderNotificationsTab(container, scopedNotifs) {
    const { email } = getAuthContext();
    const canManage = canViewAndManageDocuments();

    if (!scopedNotifs.length) {
      container.innerHTML = `
        <div class="bg-white rounded-3xl border border-slate-200 p-8 text-center text-sm text-slate-500">
          🎉 Nenhum alerta de pendência registrado no seu escopo no momento.
        </div>
      `;
      return;
    }

    container.innerHTML = `
      <div class="space-y-3">
        ${scopedNotifs.slice(0, 60).map(n => {
          const isRead = Array.isArray(n.lidaPor) && n.lidaPor.includes(email);
          return `
            <div class="bg-white rounded-2xl border ${isRead ? 'border-slate-200 opacity-80' : 'border-amber-300 bg-amber-50/40'} p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div class="space-y-1">
                <div class="flex items-center gap-2">
                  <span class="text-xs font-bold ${isRead ? 'text-slate-700' : 'text-amber-900'}">${escapeHtml(n.mensagem || 'Pendência documental')}</span>
                  ${!isRead ? '<span class="px-2 py-0.5 rounded-full bg-rose-500 text-white text-[10px] font-bold">Novo</span>' : ''}
                </div>
                <div class="text-[11px] text-slate-500">
                  ${escapeHtml(n.etapa || '')} • ${escapeHtml(n.turma || '')} • ${formatDateBr(n.createdAt)}
                </div>
              </div>
              <div class="flex items-center gap-2 shrink-0">
                ${canManage && n.inscricaoId ? `
                  <button type="button" onclick="window.DocsEngine.openDossieModal('${escapeHtml(n.inscricaoId)}')" class="px-3 py-1.5 rounded-xl bg-slate-900 text-white text-[11px] font-bold cursor-pointer">
                    📂 Abrir Dossiê
                  </button>
                ` : ''}
                ${!isRead ? `
                  <button type="button" onclick="window.DocsEngine.markNotificationRead('${escapeHtml(n.id)}')" class="px-3 py-1.5 rounded-xl border border-slate-300 text-slate-700 text-[11px] font-bold hover:bg-slate-50 cursor-pointer">
                    ✓ Marcar lida
                  </button>
                ` : ''}
              </div>
            </div>
          `;
        }).join('')}
      </div>
    `;
  }

  async function markNotificationRead(notifId) {
    const { email } = getAuthContext();
    if (!email || !window.firebaseDb) return;
    try {
      await window.firebaseDb.collection('doc_notifications').doc(notifId).update({
        lidaPor: firebase.firestore.FieldValue.arrayUnion(email)
      });
      await loadNotifications();
      renderMainView();
    } catch (e) {
      console.warn('Erro ao marcar notificação:', e);
    }
  }

  // ==========================================================================
  // SUB-ABA MASTER ADMIN: PAINEL DE MONITORAMENTO DE INSCRIÇÕES
  // ==========================================================================

  function buildMonitorHorarioVagaKey(etapaName, horarioName) {
    const safeEtapa = String(etapaName || '').replace(/\//g, '-').trim();
    const safeHor = String(horarioName || '').replace(/\//g, '-').trim();
    return `${safeEtapa}__HORARIO__${safeHor}`;
  }

  function sanitizeDriveFolderLabel(str) {
    return String(str || '').replace(/[\/\\:*?"<>|]/g, '-').trim();
  }

  function buildDriveFolderShortcutUrl(etapaName, semestre) {
    const savedMap = (state.config && state.config.driveFolderUrls) || {};
    if (savedMap[etapaName]) return savedMap[etapaName];
    const queryTarget = etapaName === '__ROOT__'
      ? sanitizeDriveFolderLabel(semestre || '2027-1')
      : sanitizeDriveFolderLabel(etapaName);
    return `https://drive.google.com/drive/search?q=${encodeURIComponent(`type:folder "${queryTarget}"`)}`;
  }

  async function saveDriveFolderShortcut(etapaKey) {
    if (!isMasterAdmin() || !window.firebaseDb) return;
    const savedMap = Object.assign({}, (state.config && state.config.driveFolderUrls) || {});
    const current = savedMap[etapaKey] || '';
    const label = etapaKey === '__ROOT__' ? `Pasta raiz do semestre (${state.config.semestreAtivo || '2027-1'})` : etapaKey;
    const nextUrl = prompt(`Cole o link direto da pasta no Google Drive para "${label}" (deixe vazio para usar busca automática):`, current);
    if (nextUrl === null) return;
    const trimmed = nextUrl.trim();
    if (trimmed && !trimmed.startsWith('http')) {
      alert('Informe uma URL válida começando com https://');
      return;
    }
    if (trimmed) savedMap[etapaKey] = trimmed;
    else delete savedMap[etapaKey];

    try {
      await window.firebaseDb.collection('configuracoes').doc('inscricoes_publicas').set({
        driveFolderUrls: savedMap,
        updatedAt: new Date().toISOString()
      }, { merge: true });
      state.config.driveFolderUrls = savedMap;
      renderMainView();
    } catch (e) {
      alert('❌ Erro ao salvar atalho da pasta: ' + e.message);
    }
  }

  function setMonitorFilter(key, value) {
    state.monitorFilters[key] = value;
    renderMainView();
  }

  function clearMonitorFilters() {
    const sem = state.monitorFilters.semestre;
    state.monitorFilters = { semestre: sem, etapa: '', horario: '', status: '', docPend: '', search: '', logTipo: '' };
    renderMainView();
  }

  function getMonitorPeriodRecords() {
    const defaultSem = state.config.semestreAtivo || '2027-1';
    const selSem = state.monitorFilters.semestre || defaultSem;
    if (selSem === '__ALL__') return state.inscricoes.slice();
    return state.inscricoes.filter(r => String(r.semestre || defaultSem) === selSem);
  }

  function exportMonitorCsv() {
    if (!isMasterAdmin()) return;
    const rows = getFilteredMonitorRecords(getMonitorPeriodRecords());
    const headers = ['Data/Hora', 'Semestre', 'Nome', 'CPF', 'Nascimento', 'Email', 'Telefone', 'Etapa', 'Horario', 'Turma', 'Situacao', 'Pendencias_Qtd', 'Pendencias_Docs'];
    const csvEscape = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
    const lines = [headers.join(';')];
    rows.forEach(r => {
      const sit = r.statusGeral === 'cancelada' ? 'Cancelada' : (r.listaEspera ? 'Lista de Espera' : 'Vaga Confirmada');
      const pendLabels = (r.pendentesKeys || []).map(k => (DOC_TYPES.find(d => d.key === k) || {}).short || k).join(', ');
      lines.push([
        formatDateBr(r.createdAt),
        r.semestre || '',
        r.nome || '',
        r.cpf || r.cpfResponsavel || '',
        r.dataNascimento || '',
        r.email || '',
        r.telefone || '',
        r.etapa || '',
        r.horario || '',
        r.turma || '',
        sit,
        Number(r.pendenciasCount || 0),
        pendLabels
      ].map(csvEscape).join(';'));
    });
    const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `monitoramento_inscricoes_${state.monitorFilters.semestre || state.config.semestreAtivo || '2027-1'}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function getFilteredMonitorRecords(periodRecords) {
    const f = state.monitorFilters;
    const q = normalizeStr(f.search || '');
    return periodRecords.filter(r => {
      if (f.etapa && r.etapa !== f.etapa) return false;
      if (f.horario && r.horario !== f.horario) return false;
      if (f.status === 'confirmados' && (r.statusGeral === 'cancelada' || r.listaEspera)) return false;
      if (f.status === 'espera' && (r.statusGeral === 'cancelada' || !r.listaEspera)) return false;
      if (f.status === 'pendentes' && (r.statusGeral === 'cancelada' || Number(r.pendenciasCount || 0) === 0)) return false;
      if (f.status === 'canceladas' && r.statusGeral !== 'cancelada') return false;
      if (f.docPend) {
        if (r.statusGeral === 'cancelada') return false;
        const docObj = r.documentos && r.documentos[f.docPend];
        if (!docObj || (docObj.status !== 'pendente' && docObj.status !== 'reenvio_solicitado')) return false;
      }
      if (q) {
        const hay = normalizeStr(`${r.nome} ${r.email} ${r.cpf || ''} ${r.cpfResponsavel || ''} ${r.etapa} ${r.horario} ${r.turma}`);
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function renderMonitoramentoTab(container) {
    if (!isMasterAdmin()) return;

    const defaultSem = state.config.semestreAtivo || '2027-1';
    if (!state.monitorFilters.semestre) state.monitorFilters.semestre = defaultSem;
    const selSem = state.monitorFilters.semestre;

    const allSemestres = [...new Set([defaultSem, ...state.inscricoes.map(r => r.semestre).filter(Boolean)])].sort().reverse();
    const periodRecords = getMonitorPeriodRecords();
    const ativos = periodRecords.filter(r => r.statusGeral !== 'cancelada');
    const confirmados = ativos.filter(r => !r.listaEspera);
    const espera = ativos.filter(r => r.listaEspera);
    const cancelados = periodRecords.filter(r => r.statusGeral === 'cancelada');

    // 5) Quantidades de pendências de documentos (global e por tipo)
    const pendByDoc = {};
    DOC_TYPES.forEach(d => { pendByDoc[d.key] = 0; });
    let totalDocsPendentes = 0;
    let alunosComPendencia = 0;
    ativos.forEach(r => {
      let rowPend = 0;
      DOC_TYPES.forEach(d => {
        const docObj = r.documentos && r.documentos[d.key];
        if (docObj && (docObj.status === 'pendente' || docObj.status === 'reenvio_solicitado')) {
          pendByDoc[d.key]++;
          totalDocsPendentes++;
          rowPend++;
        }
      });
      if (rowPend > 0) alunosComPendencia++;
    });

    // 2) Para quais turmas & 3) Vagas abertas por Etapa/Horário
    const etapasCfg = Array.isArray(state.config.etapasConfig) ? state.config.etapasConfig : [];
    const slotRows = [];
    const seenEtapaHor = new Set();

    etapasCfg.forEach(et => {
      if (et.ativa === false) return;
      (et.horarios || []).forEach(h => {
        const key = `${et.etapa}|||${h.horario}`;
        seenEtapaHor.add(key);
        const cap = (h.capacidadeTotal !== undefined && h.capacidadeTotal !== null)
          ? Number(h.capacidadeTotal)
          : (h.turmas || []).reduce((s, t) => s + Number(t.capacidade || 22), 0);
        const horKey = buildMonitorHorarioVagaKey(et.etapa, h.horario);
        const counterHor = Number((state.vagasMap[horKey] && state.vagasMap[horKey].ocupadas) || 0);
        const counterLegacy = (h.turmas || []).reduce((s, t) => {
          const lk = `${et.etapa}__${t.turma}`;
          return s + Number((state.vagasMap[lk] && state.vagasMap[lk].ocupadas) || 0);
        }, 0);
        const realConfirmados = confirmados.filter(r => r.etapa === et.etapa && r.horario === h.horario).length;
        const realEspera = espera.filter(r => r.etapa === et.etapa && r.horario === h.horario).length;
        const counterTotal = counterHor + counterLegacy;
        const drift = counterTotal - realConfirmados;
        // Usa a contagem REAL de inscrições confirmadas para bater com o KPI; exibe alerta caso o contador esteja defasado
        const ocupadas = realConfirmados;
        const abertas = Math.max(0, cap - ocupadas);
        const turmasLabel = (h.turmas || []).map(t => t.turma).join(', ') || 'A definir';
        slotRows.push({ etapa: et.etapa, horario: h.horario, turmasLabel, cap, ocupadas, abertas, espera: realEspera, realConfirmados, counterTotal, drift });
      });
    });

    // Inclui eventuais inscrições em etapas/horários fora do etapasConfig atual
    ativos.forEach(r => {
      const key = `${r.etapa || 'Sem etapa'}|||${r.horario || 'Sem horário'}`;
      if (!seenEtapaHor.has(key)) {
        seenEtapaHor.add(key);
        const realConfirmados = confirmados.filter(x => x.etapa === r.etapa && x.horario === r.horario).length;
        const realEspera = espera.filter(x => x.etapa === r.etapa && x.horario === r.horario).length;
        slotRows.push({
          etapa: r.etapa || 'Sem etapa',
          horario: r.horario || 'Sem horário',
          turmasLabel: r.turma || 'A definir',
          cap: 0,
          ocupadas: realConfirmados,
          abertas: 0,
          espera: realEspera,
          realConfirmados,
          counterTotal: realConfirmados,
          drift: 0
        });
      }
    });

    const totalCapGeral = slotRows.reduce((s, x) => s + x.cap, 0);
    const totalOcupadasGeral = slotRows.reduce((s, x) => s + x.ocupadas, 0);
    const totalAbertasGeral = slotRows.reduce((s, x) => s + x.abertas, 0);
    const totalEsperaGeral = slotRows.reduce((s, x) => s + x.espera, 0);
    const totalCounterDrift = slotRows.reduce((s, x) => s + (x.drift || 0), 0);

    // 6) Atalhos para pastas de cada etapa no Google Drive
    const etapasDriveNames = [...new Set([
      ...etapasCfg.filter(e => e.ativa !== false).map(e => e.etapa),
      ...periodRecords.map(r => r.etapa).filter(Boolean)
    ])];
    const savedDriveUrls = (state.config && state.config.driveFolderUrls) || {};

    // 1) Lista filtrada de inscritos do período
    const filteredList = getFilteredMonitorRecords(periodRecords);
    const etapasOptions = [...new Set(periodRecords.map(r => r.etapa).filter(Boolean))].sort();
    const horariosOptions = [...new Set(periodRecords.map(r => r.horario).filter(Boolean))].sort();

    // 4) Log cronológico de inscrições
    const logEvents = [];
    periodRecords.forEach(r => {
      if (r.createdAt) {
        logEvents.push({
          ts: r.createdAt,
          tipo: 'nova',
          icon: r.listaEspera ? '⏳' : '📝',
          badgeClass: r.listaEspera ? 'bg-amber-100 text-amber-900' : 'bg-emerald-100 text-emerald-900',
          titulo: r.listaEspera ? 'Nova inscrição (Lista de Espera)' : 'Nova inscrição (Vaga reservada)',
          nome: r.nome,
          detalhe: `${r.etapa || '—'} • ${r.horario || '—'} • ${Number(r.pendenciasCount || 0) > 0 ? `${r.pendenciasCount} doc(s) pendente(s)` : 'Docs enviados'}`,
          rowId: r.id
        });
      }
      if (r.promovidoEm) {
        logEvents.push({
          ts: r.promovidoEm,
          tipo: 'promocao',
          icon: '🎉',
          badgeClass: 'bg-indigo-100 text-indigo-900',
          titulo: 'Promovido da Lista de Espera',
          nome: r.nome,
          detalhe: `${r.etapa || '—'} • ${r.turma || '—'} (${r.horario || '—'})`,
          rowId: r.id
        });
      }
      if (r.canceladaEm) {
        logEvents.push({
          ts: r.canceladaEm,
          tipo: 'cancelamento',
          icon: '🚫',
          badgeClass: 'bg-rose-100 text-rose-900',
          titulo: 'Inscrição cancelada',
          nome: r.nome,
          detalhe: `${r.etapa || '—'} • ${r.horario || '—'}${r.motivoCancelamento ? ` — Motivo: ${r.motivoCancelamento}` : ''}`,
          rowId: r.id
        });
      } else if (r.updatedAt && r.createdAt && r.updatedAt > r.createdAt) {
        const diffMs = new Date(r.updatedAt).getTime() - new Date(r.createdAt).getTime();
        if (diffMs > 5000) {
          logEvents.push({
            ts: r.updatedAt,
            tipo: 'atualizacao',
            icon: '🔄',
            badgeClass: 'bg-sky-100 text-sky-900',
            titulo: 'Dados / Documentos atualizados',
            nome: r.nome,
            detalhe: `${r.etapa || '—'} • ${Number(r.pendenciasCount || 0) > 0 ? `${r.pendenciasCount} pendência(s) restante(s)` : 'Documentação completa'}`,
            rowId: r.id
          });
        }
      }
    });
    logEvents.sort((a, b) => String(b.ts).localeCompare(String(a.ts)));
    const filteredLogs = state.monitorFilters.logTipo
      ? logEvents.filter(ev => ev.tipo === state.monitorFilters.logTipo)
      : logEvents;

    container.innerHTML = `
      <div class="space-y-5">

        <!-- BARRA DE CONTROLE DO PERÍODO -->
        <div class="bg-slate-900 text-white rounded-3xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border border-[#d4a94f]/40">
          <div>
            <div class="text-[11px] font-bold uppercase tracking-wider text-[#d4a94f]">🛡️ Painel Exclusivo Master Admin</div>
            <h3 class="text-base sm:text-lg font-bold font-heading">Monitoramento de Inscrições ao Vivo</h3>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <select onchange="window.DocsEngine.setMonitorFilter('semestre', this.value)" class="rounded-xl bg-slate-800 border border-slate-700 text-white text-xs font-bold px-3 py-2">
              ${allSemestres.map(s => `<option value="${escapeHtml(s)}" ${selSem === s ? 'selected' : ''}>Período: ${escapeHtml(s)}</option>`).join('')}
              <option value="__ALL__" ${selSem === '__ALL__' ? 'selected' : ''}>Todos os períodos</option>
            </select>
            <button type="button" onclick="window.DocsEngine.exportMonitorCsv()" class="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer">
              📥 Exportar CSV
            </button>
            <button type="button" onclick="window.DocsEngine.refresh()" class="px-3.5 py-2 rounded-xl bg-[#d4a94f] hover:brightness-110 text-slate-950 text-xs font-extrabold cursor-pointer">
              🔄 Atualizar Agora
            </button>
          </div>
        </div>

        <!-- KPIs GERAIS -->
        <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <div class="bg-white rounded-2xl border border-slate-200 p-3.5 shadow-xs">
            <div class="text-[11px] font-semibold text-slate-500">Inscritos no Período</div>
            <div class="text-2xl font-extrabold text-slate-900 mt-0.5">${ativos.length}</div>
            <div class="text-[10px] text-slate-400">ativos (${periodRecords.length} total)</div>
          </div>
          <div class="bg-emerald-50 rounded-2xl border border-emerald-200 p-3.5 shadow-xs">
            <div class="text-[11px] font-semibold text-emerald-800">Vagas Confirmadas</div>
            <div class="text-2xl font-extrabold text-emerald-950 mt-0.5">${confirmados.length}</div>
            <div class="text-[10px] text-emerald-700">de ${totalCapGeral} totais</div>
          </div>
          <div class="bg-sky-50 rounded-2xl border border-sky-200 p-3.5 shadow-xs">
            <div class="text-[11px] font-semibold text-sky-800">Vagas Abertas</div>
            <div class="text-2xl font-extrabold text-sky-950 mt-0.5">${totalAbertasGeral}</div>
            <div class="text-[10px] text-sky-700">disponíveis agora</div>
          </div>
          <div class="bg-amber-50 rounded-2xl border border-amber-200 p-3.5 shadow-xs">
            <div class="text-[11px] font-semibold text-amber-800">Lista de Espera</div>
            <div class="text-2xl font-extrabold text-amber-950 mt-0.5">${espera.length}</div>
            <div class="text-[10px] text-amber-700">aguardando vaga</div>
          </div>
          <div class="bg-rose-50 rounded-2xl border border-rose-200 p-3.5 shadow-xs">
            <div class="text-[11px] font-semibold text-rose-800">Docs Pendentes</div>
            <div class="text-2xl font-extrabold text-rose-950 mt-0.5">${totalDocsPendentes}</div>
            <div class="text-[10px] text-rose-700">em ${alunosComPendencia} inscrito(s)</div>
          </div>
          <div class="bg-slate-100 rounded-2xl border border-slate-200 p-3.5 shadow-xs">
            <div class="text-[11px] font-semibold text-slate-600">Canceladas</div>
            <div class="text-2xl font-extrabold text-slate-800 mt-0.5">${cancelados.length}</div>
            <div class="text-[10px] text-slate-500">vagas liberadas</div>
          </div>
        </div>

        <!-- 5) QUANTIDADES DE PENDÊNCIAS POR TIPO DE DOCUMENTO -->
        <div class="bg-white rounded-3xl border border-slate-200 p-4 sm:p-5 shadow-xs space-y-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 class="text-sm font-bold text-slate-900">📎 Pendências de Documentos por Tipo</h4>
              <p class="text-[11px] text-slate-500">Clique em um documento para filtrar os inscritos com aquela pendência abaixo.</p>
            </div>
            ${state.monitorFilters.docPend ? `
              <button type="button" onclick="window.DocsEngine.setMonitorFilter('docPend', '')" class="text-[11px] font-bold text-rose-700 hover:underline cursor-pointer">
                ✕ Limpar filtro de documento
              </button>
            ` : ''}
          </div>
          <div class="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
            ${DOC_TYPES.map(d => {
              const cnt = pendByDoc[d.key] || 0;
              const active = state.monitorFilters.docPend === d.key;
              return `
                <button type="button" onclick="window.DocsEngine.setMonitorFilter('docPend', '${active ? '' : d.key}')" class="rounded-2xl border p-2.5 text-left transition cursor-pointer ${active ? 'bg-slate-900 text-white border-slate-900' : (cnt > 0 ? 'bg-amber-50/70 border-amber-200 hover:bg-amber-100/70' : 'bg-slate-50 border-slate-200 hover:bg-slate-100')}">
                  <div class="text-[10px] font-bold uppercase ${active ? 'text-amber-300' : 'text-slate-500'}">${escapeHtml(d.short)}</div>
                  <div class="text-xl font-extrabold mt-0.5 ${active ? 'text-white' : (cnt > 0 ? 'text-amber-900' : 'text-slate-400')}">${cnt}</div>
                  <div class="text-[10px] truncate ${active ? 'text-slate-300' : 'text-slate-500'}">pendente(s)</div>
                </button>
              `;
            }).join('')}
          </div>
        </div>

        <!-- 2) PARA QUAIS TURMAS & 3) VAGAS ABERTAS -->
        <div class="bg-white rounded-3xl border border-slate-200 p-4 sm:p-5 shadow-xs space-y-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 class="text-sm font-bold text-slate-900">🎯 Vagas Abertas &amp; Distribuição por Etapa, Horário e Turmas</h4>
              <p class="text-[11px] text-slate-500">Contagem ao vivo pelos inscritos confirmados no período (com alerta ⚠️ quando o contador <code>inscricoes_vagas</code> divergir).</p>
            </div>
            <button type="button" onclick="window.DocsEngine.recalculateVagasCounters()" class="px-3 py-1.5 rounded-xl bg-amber-100 hover:bg-amber-200 border border-amber-300 text-amber-950 text-[11px] font-bold cursor-pointer" title="Alinha inscricoes_vagas com as inscrições confirmadas reais (exibe prévia antes de salvar)">
              🔄 Recalcular Contadores de Vagas
            </button>
          </div>
          <div class="overflow-x-auto">
            <table class="w-full text-left border-collapse text-xs">
              <thead>
                <tr class="border-b border-slate-200 text-slate-500 uppercase text-[10px]">
                  <th class="py-2 pr-3">Etapa</th>
                  <th class="py-2 px-2">Horário</th>
                  <th class="py-2 px-2">Turmas do Horário</th>
                  <th class="py-2 px-2 text-center">Cap.</th>
                  <th class="py-2 px-2 text-center">Ocupadas</th>
                  <th class="py-2 px-2 text-center">Vagas Abertas</th>
                  <th class="py-2 px-2 text-center">Espera</th>
                  <th class="py-2 pl-2 w-32">Ocupação</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-slate-100">
                ${slotRows.map(s => {
                  const pct = s.cap > 0 ? Math.min(100, Math.round((s.ocupadas / s.cap) * 100)) : 0;
                  const barColor = pct >= 100 ? 'bg-rose-500' : (pct >= 75 ? 'bg-amber-500' : 'bg-emerald-500');
                  const openBadge = s.abertas === 0
                    ? 'bg-rose-100 text-rose-800'
                    : (s.abertas <= 5 ? 'bg-amber-100 text-amber-900' : 'bg-emerald-100 text-emerald-800');
                  return `
                    <tr class="hover:bg-slate-50/80">
                      <td class="py-2.5 pr-3 font-bold text-slate-900">${escapeHtml(s.etapa)}</td>
                      <td class="py-2.5 px-2 text-slate-700">${escapeHtml(s.horario)}</td>
                      <td class="py-2.5 px-2 text-[11px] text-slate-600">${escapeHtml(s.turmasLabel)}</td>
                      <td class="py-2.5 px-2 text-center font-semibold text-slate-700">${s.cap}</td>
                      <td class="py-2.5 px-2 text-center font-bold text-slate-900">
                        ${s.ocupadas}
                        ${s.drift !== 0 ? `<div class="text-[9px] font-bold text-amber-700" title="O contador inscricoes_vagas marca ${s.counterTotal}, mas há ${s.realConfirmados} inscrição(ões) confirmada(s) no período.">⚠️ cont.: ${s.counterTotal}</div>` : ''}
                      </td>
                      <td class="py-2.5 px-2 text-center">
                        <span class="px-2 py-0.5 rounded-full text-[11px] font-extrabold ${openBadge}">${s.abertas}</span>
                      </td>
                      <td class="py-2.5 px-2 text-center font-bold ${s.espera > 0 ? 'text-amber-700' : 'text-slate-400'}">${s.espera}</td>
                      <td class="py-2.5 pl-2">
                        <div class="flex items-center gap-1.5">
                          <div class="flex-1 h-2 bg-slate-200 rounded-full overflow-hidden">
                            <div class="h-full ${barColor}" style="width:${pct}%"></div>
                          </div>
                          <span class="text-[10px] font-bold text-slate-600 w-8 text-right">${pct}%</span>
                        </div>
                      </td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
              <tfoot class="border-t-2 border-slate-200 bg-slate-50 font-extrabold text-slate-900">
                <tr>
                  <td colspan="3" class="py-2.5 pr-3 text-right uppercase text-[10px] text-slate-600">Totais do Período</td>
                  <td class="py-2.5 px-2 text-center">${totalCapGeral}</td>
                  <td class="py-2.5 px-2 text-center">
                    ${totalOcupadasGeral}
                    ${totalCounterDrift !== 0 ? `<div class="text-[9px] font-bold text-amber-700" title="Diferença entre a soma dos contadores em inscricoes_vagas e as inscrições confirmadas reais.">⚠️ Δ ${totalCounterDrift > 0 ? '+' : ''}${totalCounterDrift} no cont.</div>` : ''}
                  </td>
                  <td class="py-2.5 px-2 text-center text-emerald-800">${totalAbertasGeral}</td>
                  <td class="py-2.5 px-2 text-center text-amber-700">${totalEsperaGeral}</td>
                  <td class="py-2.5 pl-2 text-[10px] text-slate-600 text-right">${totalCapGeral > 0 ? Math.min(100, Math.round((totalOcupadasGeral / totalCapGeral) * 100)) : 0}%</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>

        <!-- 6) ATALHOS PARA AS PASTAS DE CADA ETAPA (GOOGLE DRIVE) -->
        <div class="bg-white rounded-3xl border border-slate-200 p-4 sm:p-5 shadow-xs space-y-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 class="text-sm font-bold text-slate-900">📁 Atalhos para as Pastas de Cada Etapa (Google Drive)</h4>
              <p class="text-[11px] text-slate-500">Caminho no Drive: <code>Catequese_Documentos / ${escapeHtml(selSem === '__ALL__' ? defaultSem : selSem)} / {Etapa}</code>. Use "🔗" para fixar o link direto da pasta se desejar.</p>
            </div>
            <div class="flex items-center gap-1.5">
              <a href="${escapeHtml(buildDriveFolderShortcutUrl('__ROOT__', selSem === '__ALL__' ? defaultSem : selSem))}" target="_blank" rel="noopener" class="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-bold">
                📂 Pasta Raiz (${escapeHtml(selSem === '__ALL__' ? defaultSem : selSem)}) ↗
              </a>
              <button type="button" onclick="window.DocsEngine.saveDriveFolderShortcut('__ROOT__')" title="Configurar link direto da pasta raiz" class="px-2 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold cursor-pointer">
                🔗
              </button>
            </div>
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            ${etapasDriveNames.map(etName => {
              const etRecords = ativos.filter(r => r.etapa === etName);
              const uploadedDocsCount = etRecords.reduce((acc, r) => acc + Object.values(r.documentos || {}).filter(d => d && d.fileId).length, 0);
              const hasDirectLink = Boolean(savedDriveUrls[etName]);
              const folderUrl = buildDriveFolderShortcutUrl(etName, selSem === '__ALL__' ? defaultSem : selSem);
              return `
                <div class="border border-slate-200 bg-slate-50/70 rounded-2xl p-3 flex items-center justify-between gap-2">
                  <div class="min-w-0">
                    <div class="text-xs font-bold text-slate-900 truncate">${escapeHtml(etName)}</div>
                    <div class="text-[10px] text-slate-500">${etRecords.length} inscrito(s) • ${uploadedDocsCount} arquivo(s) no Drive ${hasDirectLink ? '• <span class="text-emerald-700 font-bold">Link direto</span>' : ''}</div>
                  </div>
                  <div class="flex items-center gap-1 shrink-0">
                    <a href="${escapeHtml(folderUrl)}" target="_blank" rel="noopener" class="px-2.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-bold">
                      📁 Abrir ↗
                    </a>
                    <button type="button" onclick="window.DocsEngine.saveDriveFolderShortcut('${escapeHtml(etName).replace(/'/g, "\\'")}')" title="Definir link direto da pasta no Drive" class="px-2 py-1.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 text-[11px] font-bold cursor-pointer">
                      🔗
                    </button>
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        </div>

        <!-- 1) LISTA DE INSCRITOS PARA O PERÍODO -->
        <div class="bg-white rounded-3xl border border-slate-200 p-4 sm:p-5 shadow-xs space-y-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 class="text-sm font-bold text-slate-900">📋 Lista de Inscritos do Período (${filteredList.length} exibidos de ${periodRecords.length})</h4>
              <p class="text-[11px] text-slate-500">Somente inscrições realizadas pelo portal no período selecionado.</p>
            </div>
            ${(state.monitorFilters.etapa || state.monitorFilters.horario || state.monitorFilters.status || state.monitorFilters.docPend || state.monitorFilters.search) ? `
              <button type="button" onclick="window.DocsEngine.clearMonitorFilters()" class="text-[11px] font-bold text-rose-700 hover:underline cursor-pointer">
                ✕ Limpar todos os filtros
              </button>
            ` : ''}
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
            <input type="text" value="${escapeHtml(state.monitorFilters.search || '')}" oninput="window.DocsEngine.setMonitorFilter('search', this.value)" placeholder="🔍 Buscar nome, CPF ou e-mail..." class="lg:col-span-2 rounded-xl border border-slate-300 px-3 py-2 text-xs">
            <select onchange="window.DocsEngine.setMonitorFilter('etapa', this.value)" class="rounded-xl border border-slate-300 px-2.5 py-2 text-xs bg-white">
              <option value="">Todas as etapas</option>
              ${etapasOptions.map(e => `<option value="${escapeHtml(e)}" ${state.monitorFilters.etapa === e ? 'selected' : ''}>${escapeHtml(e)}</option>`).join('')}
            </select>
            <select onchange="window.DocsEngine.setMonitorFilter('horario', this.value)" class="rounded-xl border border-slate-300 px-2.5 py-2 text-xs bg-white">
              <option value="">Todos os horários</option>
              ${horariosOptions.map(h => `<option value="${escapeHtml(h)}" ${state.monitorFilters.horario === h ? 'selected' : ''}>${escapeHtml(h)}</option>`).join('')}
            </select>
            <select onchange="window.DocsEngine.setMonitorFilter('status', this.value)" class="rounded-xl border border-slate-300 px-2.5 py-2 text-xs bg-white">
              <option value="">Todos os status</option>
              <option value="confirmados" ${state.monitorFilters.status === 'confirmados' ? 'selected' : ''}>✅ Vaga confirmada</option>
              <option value="espera" ${state.monitorFilters.status === 'espera' ? 'selected' : ''}>⏳ Lista de Espera</option>
              <option value="pendentes" ${state.monitorFilters.status === 'pendentes' ? 'selected' : ''}>⚠️ Com pendências</option>
              <option value="canceladas" ${state.monitorFilters.status === 'canceladas' ? 'selected' : ''}>🚫 Canceladas</option>
            </select>
          </div>

          <div class="overflow-x-auto max-h-[460px] overflow-y-auto">
            <table class="w-full text-left border-collapse text-xs">
              <thead class="sticky top-0 bg-white z-10">
                <tr class="border-b border-slate-200 text-slate-500 uppercase text-[10px]">
                  <th class="py-2 pr-2">Data/Hora</th>
                  <th class="py-2 px-2">Catequizando</th>
                  <th class="py-2 px-2">Etapa / Horário</th>
                  <th class="py-2 px-2">Turma / Vaga</th>
                  <th class="py-2 px-2">Pendências de Docs</th>
                  <th class="py-2 pl-2 text-right">Dossiê</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-slate-100">
                ${filteredList.length ? filteredList.map(r => {
                  const isCanc = r.statusGeral === 'cancelada';
                  const pendChips = DOC_TYPES.filter(d => {
                    const obj = r.documentos && r.documentos[d.key];
                    return obj && (obj.status === 'pendente' || obj.status === 'reenvio_solicitado');
                  }).map(d => `<span class="inline-block px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-bold">${escapeHtml(d.short)}</span>`).join(' ');
                  const sitBadge = isCanc
                    ? '<span class="px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 text-[10px] font-bold">🚫 Cancelada</span>'
                    : (r.listaEspera
                      ? '<span class="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[10px] font-bold">⏳ Lista de Espera</span>'
                      : '<span class="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold">✅ Vaga Confirmada</span>');
                  return `
                    <tr class="hover:bg-slate-50/80 ${isCanc ? 'opacity-60' : ''}">
                      <td class="py-2.5 pr-2 text-[11px] text-slate-500 whitespace-nowrap">${escapeHtml(formatDateBr(r.createdAt))}</td>
                      <td class="py-2.5 px-2">
                        <div class="font-bold text-slate-900">${escapeHtml(r.nome)}</div>
                        <div class="text-[10px] text-slate-500">${escapeHtml(r.email || '')}${r.telefone ? ' • ' + escapeHtml(r.telefone) : ''}</div>
                      </td>
                      <td class="py-2.5 px-2">
                        <div class="font-semibold text-slate-800">${escapeHtml(r.etapa || '—')}</div>
                        <div class="text-[10px] text-slate-500">${escapeHtml(r.horario || '—')}</div>
                      </td>
                      <td class="py-2.5 px-2 space-y-1">
                        <div>${sitBadge}</div>
                        <div class="text-[10px] text-slate-600">${escapeHtml(r.turma || 'A definir pela Coordenação')}</div>
                      </td>
                      <td class="py-2.5 px-2">
                        ${isCanc ? '<span class="text-[10px] text-slate-400">—</span>' : (pendChips || '<span class="text-[10px] font-bold text-emerald-700">✅ Completo</span>')}
                      </td>
                      <td class="py-2.5 pl-2 text-right">
                        <button type="button" onclick="window.DocsEngine.openDossieModal('${escapeHtml(r.id)}')" class="px-2.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-700 text-white text-[11px] font-bold cursor-pointer">
                          📂 Abrir
                        </button>
                      </td>
                    </tr>
                  `;
                }).join('') : `
                  <tr><td colspan="6" class="py-8 text-center text-slate-400 text-xs">Nenhuma inscrição encontrada para os filtros selecionados neste período.</td></tr>
                `}
              </tbody>
            </table>
          </div>
        </div>

        <!-- 4) LOG DE INSCRIÇÕES (LINHA DO TEMPO CRONOLÓGICA) -->
        <div class="bg-white rounded-3xl border border-slate-200 p-4 sm:p-5 shadow-xs space-y-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 class="text-sm font-bold text-slate-900">🕒 Log de Inscrições (${filteredLogs.length} eventos)</h4>
              <p class="text-[11px] text-slate-500">Ordem cronológica decrescente (novas inscrições, atualizações, promoções e cancelamentos).</p>
            </div>
            <select onchange="window.DocsEngine.setMonitorFilter('logTipo', this.value)" class="rounded-xl border border-slate-300 px-2.5 py-1.5 text-xs bg-white">
              <option value="">Todos os eventos</option>
              <option value="nova" ${state.monitorFilters.logTipo === 'nova' ? 'selected' : ''}>📝 Novas inscrições</option>
              <option value="atualizacao" ${state.monitorFilters.logTipo === 'atualizacao' ? 'selected' : ''}>🔄 Atualizações / Docs</option>
              <option value="promocao" ${state.monitorFilters.logTipo === 'promocao' ? 'selected' : ''}>🎉 Promoções</option>
              <option value="cancelamento" ${state.monitorFilters.logTipo === 'cancelamento' ? 'selected' : ''}>🚫 Cancelamentos</option>
            </select>
          </div>
          <div class="max-h-80 overflow-y-auto divide-y divide-slate-100 pr-1">
            ${filteredLogs.length ? filteredLogs.slice(0, 120).map(ev => `
              <div class="py-2.5 flex items-start justify-between gap-3 text-xs">
                <div class="flex items-start gap-2.5 min-w-0">
                  <span class="text-base leading-none mt-0.5">${ev.icon}</span>
                  <div class="min-w-0">
                    <div class="flex flex-wrap items-center gap-1.5">
                      <span class="px-2 py-0.5 rounded-full text-[10px] font-bold ${ev.badgeClass}">${escapeHtml(ev.titulo)}</span>
                      <span class="font-bold text-slate-900">${escapeHtml(ev.nome)}</span>
                    </div>
                    <div class="text-[11px] text-slate-600 mt-0.5">${escapeHtml(ev.detalhe)}</div>
                  </div>
                </div>
                <div class="flex items-center gap-2 shrink-0">
                  <span class="text-[10px] font-mono text-slate-400 whitespace-nowrap">${escapeHtml(formatDateBr(ev.ts))}</span>
                  <button type="button" onclick="window.DocsEngine.openDossieModal('${escapeHtml(ev.rowId)}')" class="text-[11px] font-bold text-indigo-700 hover:underline cursor-pointer">Ver</button>
                </div>
              </div>
            `).join('') : '<p class="py-6 text-center text-xs text-slate-400">Nenhum evento registrado neste período ainda.</p>'}
          </div>
        </div>

      </div>
    `;
  }

  // ==========================================================================
  // SUB-ABA 3: CONFIGURAÇÃO DO PORTAL DE INSCRIÇÕES & VAGAS
  // ==========================================================================

  function renderConfigTab(container) {
    const cfg = state.config;
    const etapas = Array.isArray(cfg.etapasConfig) ? cfg.etapasConfig : [];
    const currentStatus = cfg.statusInscricao || (cfg.aberta === false ? 'encerrada' : 'aberta');

    container.innerHTML = `
      <div class="bg-white rounded-3xl border border-slate-200 p-5 sm:p-6 shadow-xs space-y-5">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <div>
            <h3 class="text-base font-bold text-slate-900">Configurações do Portal Público de Inscrições</h3>
            <p class="text-xs text-slate-500">Defina o semestre, controle a abertura e conecte o proxy do Google Drive.</p>
          </div>
          <button type="button" onclick="window.DocsEngine.importStagesFromOrganograma()" class="px-3.5 py-2 rounded-xl bg-indigo-50 text-indigo-800 border border-indigo-200 text-xs font-bold hover:bg-indigo-100 cursor-pointer">
            🔄 Importar Etapas e Turmas do Organograma
          </button>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Status das Inscrições</label>
            <select id="cfg-aberta" class="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs bg-white">
              <option value="aberta" ${currentStatus === 'aberta' ? 'selected' : ''}>🟢 Abertas para novas inscrições</option>
              <option value="agendado" ${currentStatus === 'agendado' ? 'selected' : ''}>⏰ Automático (por data/hora de abertura e encerramento)</option>
              <option value="aguardando_abertura" ${currentStatus === 'aguardando_abertura' ? 'selected' : ''}>🟡 Fechada — Aguardando abertura (link publicado, sem encerrar)</option>
              <option value="encerrada" ${currentStatus === 'encerrada' ? 'selected' : ''}>🔴 Encerradas (somente atualização de pendentes)</option>
            </select>
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Semestre Ativo (usado nas pastas do Drive)</label>
            <input type="text" id="cfg-semestre" value="${escapeHtml(cfg.semestreAtivo || '2027-1')}" placeholder="Ex: 2027-1" class="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs">
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Capacidade padrão por turma ao importar</label>
            <input type="number" id="cfg-cap-padrao" value="22" min="5" max="100" class="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs">
          </div>
        </div>

        <div class="bg-indigo-50/70 border border-indigo-200 rounded-2xl p-4 space-y-2.5">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span class="text-xs font-bold text-indigo-950">⏰ Agendamento Automático (Horário de Brasília — UTC-3)</span>
            <span class="text-[11px] text-indigo-700">Usado quando o status acima estiver em <strong>Automático</strong></span>
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label class="block text-[11px] font-bold text-slate-700 mb-1">Data e hora de abertura automática</label>
              <input type="datetime-local" id="cfg-abertura-em" value="${escapeHtml(cfg.aberturaEm || '')}" class="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs">
            </div>
            <div>
              <label class="block text-[11px] font-bold text-slate-700 mb-1">Data e hora de encerramento automático</label>
              <input type="datetime-local" id="cfg-encerramento-em" value="${escapeHtml(cfg.encerramentoEm || '')}" class="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs">
            </div>
          </div>
          <p class="text-[11px] text-indigo-900/80">
            Antes da abertura, o portal exibe contagem regressiva ao vivo e libera o formulário no segundo exato. Após o encerramento, fecha automaticamente para novas inscrições (mantendo o envio de documentos pendentes; o e-mail final de turma/sala continua manual).
          </p>
        </div>

        <div class="space-y-2">
          <label class="block text-xs font-bold text-slate-700">URL do Proxy Google Apps Script (Web App /exec da conta catequeseparoquialicm@gmail.com)</label>
          <div class="flex flex-col sm:flex-row gap-2">
            <input type="url" id="cfg-apps-script-url" value="${escapeHtml(cfg.appsScriptUrl || '')}" placeholder="https://script.google.com/macros/s/.../exec" class="flex-1 rounded-xl border border-slate-300 px-3 py-2 text-xs">
            <button type="button" onclick="window.DocsEngine.testAppsScriptConnection()" class="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold cursor-pointer">
              🔌 Testar Conexão
            </button>
          </div>
          <p id="cfg-apps-script-status" class="text-[11px] text-slate-500">Consulte o guia <code>scripts/APPS_SCRIPT_SETUP.md</code> para implantar em 2 minutos.</p>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Mensagem enquanto aguarda abertura (link publicado)</label>
            <input type="text" id="cfg-msg-aguardando" value="${escapeHtml(cfg.mensagemAguardando || '')}" placeholder="Ex: As inscrições abrem em 15/01 às 08h. Guarde este link e confira as turmas abaixo!" class="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs">
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Mensagem exibida quando inscrições estiverem encerradas</label>
            <input type="text" id="cfg-msg-fechamento" value="${escapeHtml(cfg.mensagemFechamento || '')}" placeholder="Ex: As inscrições para 2027-1 encerraram. Você ainda pode enviar documentos pendentes." class="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs">
          </div>
        </div>

        <div class="space-y-3 pt-2 border-t border-slate-100">
          <div class="flex items-center justify-between">
            <h4 class="text-xs font-bold text-slate-800 uppercase">Etapas, Horários e Total de Vagas por Horário (${etapas.length} etapas)</h4>
            <span class="text-[11px] text-slate-500">Vagas totalizadas por horário — distribuição nas turmas feita depois pela Coordenação</span>
          </div>
          <div id="cfg-etapas-list" class="space-y-3 max-h-96 overflow-y-auto pr-1">
            ${etapas.length ? etapas.map((et, idx) => `
              <div class="border border-slate-200 rounded-2xl p-3.5 bg-slate-50 space-y-2.5">
                <div class="flex items-center justify-between">
                  <label class="flex items-center gap-2 text-xs font-bold text-slate-900 cursor-pointer">
                    <input type="checkbox" data-etapa-idx="${idx}" class="cfg-etapa-ativa w-4 h-4 rounded" ${et.ativa !== false ? 'checked' : ''}>
                    ${escapeHtml(et.etapa)}
                  </label>
                  <span class="text-[11px] text-slate-500">${(et.horarios || []).length} horário(s) • ${(et.horarios || []).reduce((acc, h) => acc + Number(h.capacidadeTotal || (h.turmas || []).reduce((s, t) => s + Number(t.capacidade || 22), 0)), 0)} vagas totais</span>
                </div>
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  ${(et.horarios || []).map((h, hIdx) => {
                    const turmasList = h.turmas || [];
                    const totalSlotCap = Number(h.capacidadeTotal || turmasList.reduce((s, t) => s + Number(t.capacidade || 22), 0));
                    const turmasNames = turmasList.map(t => t.turma).join(', ');
                    return `
                    <div class="bg-white border border-slate-200 rounded-xl px-3 py-2.5 flex items-center justify-between gap-2 text-[11px]">
                      <div class="min-w-0">
                        <div class="font-bold text-slate-800 truncate">${escapeHtml(h.horario)}</div>
                        <div class="text-slate-500 truncate">${turmasList.length} turma(s): ${escapeHtml(turmasNames || '—')}</div>
                      </div>
                      <label class="flex items-center gap-1 shrink-0 font-semibold text-slate-700">
                        Vagas:
                        <input type="number" min="0" max="300" value="${totalSlotCap}" data-e="${idx}" data-h="${hIdx}" class="cfg-horario-cap w-16 rounded-lg border border-slate-300 px-1.5 py-1 text-center text-xs font-bold">
                      </label>
                    </div>
                  `;
                  }).join('')}
                </div>
              </div>
            `).join('') : '<p class="text-xs text-slate-500">Clique em "Importar Etapas e Turmas do Organograma" acima para carregar automaticamente todas as salas e horários.</p>'}
          </div>
        </div>

        <div class="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
          <button type="button" onclick="window.DocsEngine.closePeriodAndSendFinalEmails()" class="px-5 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold cursor-pointer">
            ✉️ Encerrar Inscrições e Enviar E-mail Final (Turma, Horário e Sala)
          </button>
          <button type="button" onclick="window.DocsEngine.saveConfig()" class="px-6 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer">
            💾 Salvar Configurações do Portal
          </button>
        </div>
      </div>
    `;
  }

  async function importStagesFromOrganograma() {
    const capPadrao = Number((document.getElementById('cfg-cap-padrao') || {}).value || 22);
    const semestreAtivo = ((document.getElementById('cfg-semestre') || {}).value || state.config.semestreAtivo || '2027-1').trim();
    const targetYearMatch = semestreAtivo.match(/(20\d{2})/);
    const targetOrgId = targetYearMatch ? `org-${targetYearMatch[1]}` : 'org-2027';
    let org = null;

    // 1. Tenta ler o organograma do ano-alvo (ex: org-2027) direto de getOrganogramasData()
    try {
      if (typeof window.getOrganogramasData === 'function') {
        const allOrgs = window.getOrganogramasData();
        if (allOrgs && allOrgs[targetOrgId] && Array.isArray(allOrgs[targetOrgId].stages)) {
          org = allOrgs[targetOrgId];
        }
      }
      if ((!org || !Array.isArray(org.stages)) && typeof window.getActiveOrganograma === 'function') {
        org = window.getActiveOrganograma();
      }
    } catch (e) {}

    // 2. Tenta localStorage oficial do Organograma (catequese_organogramas_v12) priorizando targetOrgId
    if (!org || !Array.isArray(org.stages)) {
      try {
        const raw = localStorage.getItem('catequese_organogramas_v12');
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed[targetOrgId] && Array.isArray(parsed[targetOrgId].stages)) {
            org = parsed[targetOrgId];
          } else {
            const activeId = localStorage.getItem('catequese_active_org_id_v8');
            if (activeId && activeId !== 'org-2028' && parsed[activeId] && Array.isArray(parsed[activeId].stages)) {
              org = parsed[activeId];
            } else {
              const keys = Object.keys(parsed).filter(k => k !== 'org-2028').sort().reverse();
              for (const k of keys) {
                if (parsed[k] && Array.isArray(parsed[k].stages) && parsed[k].stages.length) {
                  org = parsed[k];
                  break;
                }
              }
            }
          }
        }
      } catch (e) {}
    }

    // 3. Tenta buscar diretamente na coleção organograma do Firestore
    if ((!org || !Array.isArray(org.stages)) && window.firebaseDb) {
      try {
        const snap = await window.firebaseDb.collection('organograma').get();
        const docs = [];
        snap.forEach(d => docs.push(Object.assign({ id: d.id }, d.data())));
        const exact = docs.find(d => d.id === targetOrgId && Array.isArray(d.stages) && d.stages.length);
        if (exact) {
          org = exact;
        } else {
          docs.sort((a, b) => String(b.id || '').localeCompare(String(a.id || '')));
          for (const d of docs) {
            if (d.id === 'org-2028') continue;
            if (Array.isArray(d.stages) && d.stages.length) {
              org = d;
              break;
            }
          }
        }
      } catch (e) {}
    }

    if (!org || !Array.isArray(org.stages) || !org.stages.length) {
      alert('Não foi possível localizar as etapas do Organograma. Abra a aba "Organograma & Turmas" uma vez e tente novamente.');
      return;
    }

    // Importa apenas etapas que aceitam matrícula (ignora turmas em andamento de 2026 e Eucaristia II)
    const eligibleStages = org.stages.filter(st => st && st.aceitaMatricula !== false);

    const stagesConfig = eligibleStages.map(st => {
      const horariosMap = new Map();
      const stageCapDefault = Number(st.capacidadePadrao || capPadrao);
      (st.turmas || []).forEach(t => {
        const hor = String(t.dayTime || 'Horário a definir').trim();
        if (!horariosMap.has(hor)) horariosMap.set(hor, []);
        horariosMap.get(hor).push({
          turma: t.turma || 'Turma 01',
          sala: t.room || '',
          catequistas: t.catechists || '',
          capacidade: Number(t.capacidade || stageCapDefault)
        });
      });

      // Nome limpo no portal (remove sufixo "(1º Sem/2027)" da Etapa 4 - Crisma de Adultos)
      const portalEtapaName = String(st.name || st.title || 'Etapa')
        .replace(/\s*\(1º Sem\/2027\)\s*$/i, '')
        .trim();

      const horarios = Array.from(horariosMap.entries()).map(([horario, turmas]) => {
        let capacidadeTotal;
        if (st.vagasPorHorario && st.vagasPorHorario[horario] !== undefined) {
          capacidadeTotal = Number(st.vagasPorHorario[horario]);
        } else {
          capacidadeTotal = turmas.reduce((sum, t) => sum + Number(t.capacidade || stageCapDefault), 0);
        }
        return { horario, capacidadeTotal, turmas };
      });

      return {
        etapa: portalEtapaName,
        ativa: true,
        alocacaoPorHorario: true,
        horarios
      };
    });

    state.config.etapasConfig = stagesConfig;
    renderMainView();
    alert(`✅ ${stagesConfig.length} etapas com matrícula aberta importadas do Organograma (${org.name || org.title || targetOrgId})! Revise o total de vagas por horário e clique em "Salvar Configurações do Portal".`);
  }

  async function saveConfig() {
    if (!canConfigurePortal()) return;
    try {
      const rawStatus = (document.getElementById('cfg-aberta') || {}).value || 'aberta';
      const statusInscricao = rawStatus === 'true' ? 'aberta' : (rawStatus === 'false' ? 'encerrada' : rawStatus);
      const aberturaEm = ((document.getElementById('cfg-abertura-em') || {}).value || '').trim();
      const encerramentoEm = ((document.getElementById('cfg-encerramento-em') || {}).value || '').trim();

      const parseBrtDate = (val) => {
        if (!val) return null;
        const d = new Date(val.length === 16 ? `${val}:00-03:00` : val);
        return isNaN(d.getTime()) ? null : d;
      };
      const aberturaDate = parseBrtDate(aberturaEm);
      const encerramentoDate = parseBrtDate(encerramentoEm);

      if (statusInscricao === 'agendado') {
        if (!aberturaDate && !encerramentoDate) {
          alert('⚠️ No modo Automático, informe ao menos a data/hora de abertura ou de encerramento.');
          return;
        }
        if (aberturaDate && encerramentoDate && encerramentoDate <= aberturaDate) {
          alert('⚠️ A data/hora de encerramento deve ser posterior à data/hora de abertura.');
          return;
        }
      }

      const toFirestoreTs = (dateObj) => {
        if (!dateObj) return null;
        if (typeof firebase !== 'undefined' && firebase.firestore && firebase.firestore.Timestamp && typeof firebase.firestore.Timestamp.fromDate === 'function') {
          return firebase.firestore.Timestamp.fromDate(dateObj);
        }
        return dateObj;
      };

      const now = new Date();
      let aberta = statusInscricao === 'aberta';
      if (statusInscricao === 'agendado') {
        aberta = (!aberturaDate || now >= aberturaDate) && (!encerramentoDate || now < encerramentoDate);
      }

      const semestreAtivo = ((document.getElementById('cfg-semestre') || {}).value || '2027-1').trim();
      const appsScriptUrl = ((document.getElementById('cfg-apps-script-url') || {}).value || '').trim();
      const mensagemAguardando = ((document.getElementById('cfg-msg-aguardando') || {}).value || '').trim();
      const mensagemFechamento = ((document.getElementById('cfg-msg-fechamento') || {}).value || '').trim();

      // Lê checkboxes e capacidades editadas (por horário ou legado por turma)
      document.querySelectorAll('.cfg-etapa-ativa').forEach(cb => {
        const idx = Number(cb.getAttribute('data-etapa-idx'));
        if (state.config.etapasConfig[idx]) state.config.etapasConfig[idx].ativa = cb.checked;
      });
      document.querySelectorAll('.cfg-horario-cap').forEach(inp => {
        const e = Number(inp.getAttribute('data-e'));
        const h = Number(inp.getAttribute('data-h'));
        const val = Math.max(0, Number(inp.value || 0));
        if (state.config.etapasConfig[e] && state.config.etapasConfig[e].horarios[h]) {
          state.config.etapasConfig[e].horarios[h].capacidadeTotal = val;
        }
      });
      document.querySelectorAll('.cfg-turma-cap').forEach(inp => {
        const e = Number(inp.getAttribute('data-e'));
        const h = Number(inp.getAttribute('data-h'));
        const t = Number(inp.getAttribute('data-t'));
        const val = Math.max(1, Number(inp.value || 22));
        if (state.config.etapasConfig[e] && state.config.etapasConfig[e].horarios[h] && state.config.etapasConfig[e].horarios[h].turmas[t]) {
          state.config.etapasConfig[e].horarios[h].turmas[t].capacidade = val;
        }
      });

      const payload = {
        statusInscricao,
        aberta,
        aberturaEm,
        encerramentoEm,
        aberturaAt: toFirestoreTs(aberturaDate),
        encerramentoAt: toFirestoreTs(encerramentoDate),
        semestreAtivo,
        appsScriptUrl,
        mensagemAguardando,
        mensagemFechamento,
        etapasConfig: state.config.etapasConfig || [],
        updatedAt: new Date().toISOString()
      };

      const prevStatus = state.config.statusInscricao || (state.config.aberta === false ? 'encerrada' : 'aberta');
      await window.firebaseDb.collection('configuracoes').doc('inscricoes_publicas').set(payload, { merge: true });
      state.config = payload;

      if (typeof window.logAuditEvent === 'function') {
        await window.logAuditEvent('UPDATE_PORTAL_INSCRICOES_CONFIG', 'inscricoes_publicas', { statusInscricao, aberta, aberturaEm, encerramentoEm, semestreAtivo });
      }
      alert('✅ Configurações do portal salvas com sucesso!');
      if (prevStatus === 'aberta' && statusInscricao === 'encerrada') {
        if (confirm('O período de inscrições foi encerrado. Deseja enviar agora o e-mail final com Etapa, Turma, Horário e Sala para os catequizandos alocados?')) {
          await closePeriodAndSendFinalEmails({ skipCloseConfirm: true });
          return;
        }
      }
      renderMainView();
    } catch (e) {
      alert('❌ Erro ao salvar configurações: ' + e.message);
    }
  }

  async function testAppsScriptConnection() {
    const url = ((document.getElementById('cfg-apps-script-url') || {}).value || '').trim();
    const statusEl = document.getElementById('cfg-apps-script-status');
    if (!url) {
      if (statusEl) statusEl.innerHTML = '<span class="text-rose-600 font-bold">Informe a URL do Web App primeiro.</span>';
      return;
    }
    if (statusEl) statusEl.textContent = '⏳ Testando conexão...';
    try {
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action: 'health' })
      });
      const json = await resp.json();
      if (json && json.ok) {
        statusEl.innerHTML = `<span class="text-emerald-700 font-bold">✅ Conexão confirmada com sucesso (v${escapeHtml(json.version || '1.0')})!</span>`;
      } else {
        throw new Error(json && json.error ? json.error : 'Resposta inesperada.');
      }
    } catch (e) {
      statusEl.innerHTML = `<span class="text-rose-700 font-bold">❌ Falha na conexão: ${escapeHtml(e.message)}</span>`;
    }
  }

  // ==========================================================================
  // MODAL DE DOSSIÊ DOCUMENTAL + VISUALIZADOR INTERNO + CRUD (RBAC RESTRITO)
  // ==========================================================================

  function openDossieModal(rowId) {
    if (!canViewAndManageDocuments()) {
      alert('🔒 Acesso restrito: apenas Secretaria, Coordenação Geral, Vice-Coordenação Geral e Master Admin podem visualizar ou gerenciar documentos.');
      return;
    }

    const row = state.mergedRows.find(r => r.id === rowId);
    if (!row) return;
    state.selectedRowId = rowId;

    ensureDossieModalDom();
    const modal = document.getElementById('modal-dossie-documentos');
    modal.classList.remove('hidden');

    // Reinicia o painel do visualizador ao abrir um novo dossiê (evita exibir blob antigo revogado)
    clearViewerBlob();
    const viewerCol = document.getElementById('dossie-viewer-col');
    if (viewerCol) {
      viewerCol.innerHTML = `
        <div class="flex-1 flex items-center justify-center text-center text-xs text-slate-400">
          Clique em <strong>"👁️ Visualizar"</strong> em qualquer documento ao lado para abrir dentro da plataforma.
        </div>
      `;
    }

    try {
      renderDossieModalContent(row);
    } catch (e) {
      console.error('Erro ao renderizar Dossiê:', row, e);
      const col = document.getElementById('dossie-docs-col');
      if (col) {
        col.innerHTML = `
          <div class="border border-rose-200 bg-rose-50 text-rose-900 rounded-2xl p-4 text-xs space-y-2">
            <div class="font-bold">⚠️ Erro ao carregar parte do dossiê de ${escapeHtml(String(row.nome || ''))}</div>
            <div class="text-[11px] font-mono break-all">${escapeHtml(String((e && e.message) || e))}</div>
          </div>
        `;
      }
    }
  }

  function closeDossieModal() {
    const modal = document.getElementById('modal-dossie-documentos');
    if (modal) modal.classList.add('hidden');
    clearViewerBlob();
  }

  function clearViewerBlob() {
    if (state.currentViewerBlobUrl) {
      URL.revokeObjectURL(state.currentViewerBlobUrl);
      state.currentViewerBlobUrl = null;
    }
    if (state.viewerState && state.viewerState.cleanup) {
      try { state.viewerState.cleanup(); } catch (_) {}
    }
    state.viewerState = null;
  }

  function setupViewerPanZoom(viewportEl, stageEl, controls) {
    const pz = {
      scale: 1,
      minScale: 0.5,
      maxScale: 5,
      x: 0,
      y: 0,
      rotate: 0,
      isDragging: false,
      startX: 0,
      startY: 0,
      startPanX: 0,
      startPanY: 0,
      pointers: new Map(),
      pinchStartDist: 0,
      pinchStartScale: 1
    };

    function applyTransform() {
      stageEl.style.transform = `translate(${pz.x}px, ${pz.y}px) scale(${pz.scale}) rotate(${pz.rotate}deg)`;
      if (controls.zoomLabel) {
        controls.zoomLabel.textContent = `${Math.round(pz.scale * 100)}%`;
      }
      viewportEl.style.cursor = pz.isDragging ? 'grabbing' : (pz.scale > 1.01 ? 'grab' : 'zoom-in');
    }

    function setScale(nextScale, pivotClientX, pivotClientY) {
      const clamped = Math.max(pz.minScale, Math.min(pz.maxScale, Math.round(nextScale * 100) / 100));
      if (pivotClientX !== undefined && pivotClientY !== undefined && pz.scale > 0) {
        const rect = viewportEl.getBoundingClientRect();
        const cx = pivotClientX - (rect.left + rect.width / 2);
        const cy = pivotClientY - (rect.top + rect.height / 2);
        const ratio = clamped / pz.scale;
        pz.x = cx - (cx - pz.x) * ratio;
        pz.y = cy - (cy - pz.y) * ratio;
      }
      pz.scale = clamped;
      if (Math.abs(pz.scale - 1) < 0.02 && !pz.isDragging) {
        pz.x = 0;
        pz.y = 0;
      }
      applyTransform();
    }

    function resetView() {
      pz.scale = 1;
      pz.x = 0;
      pz.y = 0;
      pz.rotate = 0;
      applyTransform();
    }

    function rotate90() {
      pz.rotate = (pz.rotate + 90) % 360;
      applyTransform();
    }

    const onPointerDown = (e) => {
      if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
      pz.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (viewportEl.setPointerCapture) {
        try { viewportEl.setPointerCapture(e.pointerId); } catch (_) {}
      }
      if (pz.pointers.size === 2) {
        pz.isDragging = false;
        const pts = Array.from(pz.pointers.values());
        pz.pinchStartDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        pz.pinchStartScale = pz.scale;
        return;
      }
      pz.isDragging = true;
      pz.startX = e.clientX;
      pz.startY = e.clientY;
      pz.startPanX = pz.x;
      pz.startPanY = pz.y;
      viewportEl.style.cursor = 'grabbing';
    };

    const onPointerMove = (e) => {
      if (!pz.pointers.has(e.pointerId)) return;
      pz.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pz.pointers.size === 2) {
        const pts = Array.from(pz.pointers.values());
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        const midX = (pts[0].x + pts[1].x) / 2;
        const midY = (pts[0].y + pts[1].y) / 2;
        if (pz.pinchStartDist > 10) {
          setScale(pz.pinchStartScale * (dist / pz.pinchStartDist), midX, midY);
        }
        return;
      }
      if (!pz.isDragging) return;
      pz.x = pz.startPanX + (e.clientX - pz.startX);
      pz.y = pz.startPanY + (e.clientY - pz.startY);
      applyTransform();
    };

    const onPointerUp = (e) => {
      pz.pointers.delete(e.pointerId);
      if (pz.pointers.size === 0) {
        pz.isDragging = false;
        applyTransform();
      }
    };

    const onWheel = (e) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
      setScale(pz.scale * factor, e.clientX, e.clientY);
    };

    const onDblClick = (e) => {
      e.preventDefault();
      if (pz.scale > 1.15) {
        pz.scale = 1;
        pz.x = 0;
        pz.y = 0;
        applyTransform();
      } else {
        setScale(2, e.clientX, e.clientY);
      }
    };

    viewportEl.addEventListener('pointerdown', onPointerDown);
    viewportEl.addEventListener('pointermove', onPointerMove);
    viewportEl.addEventListener('pointerup', onPointerUp);
    viewportEl.addEventListener('pointercancel', onPointerUp);
    viewportEl.addEventListener('wheel', onWheel, { passive: false });
    viewportEl.addEventListener('dblclick', onDblClick);

    const onZoomIn = () => setScale(pz.scale * 1.25);
    const onZoomOut = () => setScale(pz.scale / 1.25);

    if (controls.zoomInBtn) controls.zoomInBtn.addEventListener('click', onZoomIn);
    if (controls.zoomOutBtn) controls.zoomOutBtn.addEventListener('click', onZoomOut);
    if (controls.zoomResetBtn) controls.zoomResetBtn.addEventListener('click', resetView);
    if (controls.zoomLabel) controls.zoomLabel.addEventListener('click', resetView);
    if (controls.rotateBtn) controls.rotateBtn.addEventListener('click', rotate90);

    applyTransform();

    return {
      resetView,
      cleanup: () => {
        viewportEl.removeEventListener('pointerdown', onPointerDown);
        viewportEl.removeEventListener('pointermove', onPointerMove);
        viewportEl.removeEventListener('pointerup', onPointerUp);
        viewportEl.removeEventListener('pointercancel', onPointerUp);
        viewportEl.removeEventListener('wheel', onWheel);
        viewportEl.removeEventListener('dblclick', onDblClick);
      }
    };
  }

  function ensureDossieModalDom() {
    if (document.getElementById('modal-dossie-documentos')) return;
    const div = document.createElement('div');
    div.id = 'modal-dossie-documentos';
    div.className = 'hidden fixed inset-0 z-[70] bg-slate-950/85 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 overflow-y-auto';
    div.innerHTML = `
      <div class="bg-white rounded-3xl max-w-6xl w-full shadow-2xl border border-slate-200 overflow-hidden my-auto flex flex-col max-h-[94vh]">
        <div class="bg-slate-950 text-white px-5 py-4 border-b border-[#d4a94f]/50 flex items-center justify-between gap-3 shrink-0">
          <div>
            <h3 id="dossie-modal-title" class="text-base sm:text-lg font-bold font-heading">Dossiê Documental</h3>
            <p id="dossie-modal-subtitle" class="text-xs text-slate-300"></p>
          </div>
          <div class="flex items-center gap-2">
            <button type="button" id="btn-admin-promote-waitlist" onclick="window.DocsEngine.promoteFromWaitlist()" class="hidden px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer">⬆️ Promover p/ Turma</button>
            <button type="button" id="btn-admin-cancel-inscricao" onclick="window.DocsEngine.cancelInscricao()" class="px-3 py-1.5 rounded-xl bg-rose-600/90 hover:bg-rose-600 text-white text-xs font-bold cursor-pointer">🚫 Cancelar Inscrição</button>
            <button type="button" onclick="window.DocsEngine.closeDossieModal()" class="text-slate-400 hover:text-white p-2 rounded-xl hover:bg-white/10 cursor-pointer">✕</button>
          </div>
        </div>
        <div id="dossie-modal-body" class="grid grid-cols-1 lg:grid-cols-12 flex-1 overflow-y-auto">
          <div id="dossie-docs-col" class="lg:col-span-5 border-b lg:border-b-0 lg:border-r border-slate-200 p-4 sm:p-5 space-y-3 overflow-y-auto max-h-[75vh]"></div>
          <div id="dossie-viewer-col" class="lg:col-span-7 bg-slate-900 text-white p-4 sm:p-5 flex flex-col min-h-[420px]">
            <div class="flex-1 flex items-center justify-center text-center text-xs text-slate-400">
              Clique em <strong>"👁️ Visualizar"</strong> em qualquer documento ao lado para abrir dentro da plataforma.
            </div>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(div);
  }

  function renderDossieModalContent(row) {
    document.getElementById('dossie-modal-title').textContent = `📂 ${row.nome}`;
    document.getElementById('dossie-modal-subtitle').textContent =
      `${row.etapa} • ${row.turma} • Semestre ${row.semestre || ''} • ${row.email || 'Sem e-mail'}`;

    const btnPromote = document.getElementById('btn-admin-promote-waitlist');
    if (btnPromote) {
      if (row.listaEspera && row.statusGeral !== 'cancelada') {
        btnPromote.classList.remove('hidden');
      } else {
        btnPromote.classList.add('hidden');
      }
    }

    const col = document.getElementById('dossie-docs-col');
    const docs = row.documentos || {};
    let questionnaireHtml = '';
    let allocationHtml = '';
    try {
      questionnaireHtml = buildQuestionnaireSummaryHtml(row);
    } catch (e) {
      console.error('Erro ao renderizar questionário no dossiê:', e);
      questionnaireHtml = `<div class="border border-amber-300 bg-amber-50 text-amber-900 rounded-2xl p-3 text-[11px]">⚠️ Não foi possível exibir as respostas do questionário: ${escapeHtml(String((e && e.message) || e))}</div>`;
    }
    try {
      allocationHtml = buildTurmaAllocationHtml(row);
    } catch (e) {
      console.error('Erro ao renderizar alocação no dossiê:', e);
      allocationHtml = `<div class="border border-amber-300 bg-amber-50 text-amber-900 rounded-2xl p-3 text-[11px]">⚠️ Não foi possível exibir a alocação de turma: ${escapeHtml(String((e && e.message) || e))}</div>`;
    }

    col.innerHTML = questionnaireHtml + allocationHtml + DOC_TYPES.map(dt => {
      const d = docs[dt.key] || { obrigatorio: false, status: 'nao_aplicavel' };
      const isNA = !docs[dt.key];
      const stInfo = {
        aprovado: { label: 'Aprovado', cls: 'bg-emerald-100 text-emerald-800' },
        enviado: { label: 'Enviado', cls: 'bg-blue-100 text-blue-800' },
        pendente: { label: 'Pendente', cls: 'bg-amber-100 text-amber-800' },
        reenvio_solicitado: { label: 'Reenvio Solicitado', cls: 'bg-rose-100 text-rose-800' },
        cancelado: { label: 'Cancelado', cls: 'bg-rose-100 text-rose-800' },
        nao_aplicavel: { label: 'Opcional / N/A', cls: 'bg-slate-100 text-slate-500' }
      }[isNA ? 'nao_aplicavel' : (d.status || 'pendente')] || { label: String(d.status || 'Desconhecido'), cls: 'bg-slate-100 text-slate-600' };

      const hasFile = Boolean(d.fileId);

      return `
        <div class="border border-slate-200 rounded-2xl p-3.5 bg-slate-50 space-y-2.5">
          <div class="flex items-start justify-between gap-2">
            <div>
              <div class="text-xs font-bold text-slate-900">${escapeHtml(dt.label)}</div>
              ${d.folderPath ? `<div class="text-[10px] text-slate-400 truncate max-w-[260px]" title="${escapeHtml(d.folderPath + '/' + (d.fileName || ''))}">📁 ${escapeHtml(d.folderPath)}</div>` : ''}
            </div>
            <span class="text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 ${stInfo.cls}">${stInfo.label}</span>
          </div>

          ${d.motivoReenvio ? `<div class="text-[11px] bg-rose-50 border border-rose-200 text-rose-800 rounded-xl p-2"><strong>Motivo:</strong> ${escapeHtml(d.motivoReenvio)}</div>` : ''}

          <div class="flex flex-wrap items-center gap-1.5">
            ${hasFile ? `
              <button type="button" onclick="window.DocsEngine.viewDocumentInPlatform('${escapeHtml(row.id)}', '${dt.key}')" class="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-700 text-white text-[11px] font-bold cursor-pointer">
                👁️ Visualizar
              </button>
              <button type="button" onclick="window.DocsEngine.approveDocument('${escapeHtml(row.id)}', '${dt.key}')" class="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer">
                ✅ Aprovar
              </button>
              <button type="button" onclick="window.DocsEngine.requestResubmission('${escapeHtml(row.id)}', '${dt.key}')" class="px-2.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-bold cursor-pointer">
                ⚠️ Pedir Reenvio
              </button>
              <button type="button" onclick="window.DocsEngine.deleteDocument('${escapeHtml(row.id)}', '${dt.key}')" class="px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold cursor-pointer">
                🗑️ Excluir
              </button>
            ` : ''}
            <label class="px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-bold cursor-pointer inline-flex items-center gap-1">
              <span>${hasFile ? '🔄 Substituir' : '📤 Adicionar'}</span>
              <input type="file" accept="application/pdf,image/jpeg,image/png,.pdf,.jpg,.jpeg,.png" class="hidden" onchange="window.DocsEngine.adminUploadDocument('${escapeHtml(row.id)}', '${dt.key}', this)">
            </label>
          </div>
        </div>
      `;
    }).join('');
  }

  function calcAgeYears(birthStr) {
    if (!birthStr) return null;
    let d = null;
    if (birthStr && typeof birthStr.toDate === 'function') {
      d = birthStr.toDate();
    } else if (birthStr instanceof Date) {
      d = birthStr;
    } else {
      const s = String(birthStr).trim();
      if (!s) return null;
      d = new Date(s.includes('T') ? s : `${s}T12:00:00`);
    }
    if (!d || isNaN(d.getTime())) return null;
    const today = new Date();
    let age = today.getFullYear() - d.getFullYear();
    const m = today.getMonth() - d.getMonth();
    if (m < 0 || (m === 0 && today.getDate() < d.getDate())) age--;
    return age;
  }

  function formatBirthBr(birthStr) {
    if (!birthStr) return '';
    if (birthStr && typeof birthStr.toDate === 'function') {
      const d = birthStr.toDate();
      return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
    }
    const s = String(birthStr);
    const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return `${m[3]}/${m[2]}/${m[1]}`;
    return s;
  }

  function buildQuestionnaireSummaryHtml(row) {
    const isPortal = row.source === 'portal_publico';
    const age = calcAgeYears(row.dataNascimento);
    const birthLabel = row.dataNascimento
      ? `${formatBirthBr(row.dataNascimento)}${age !== null ? ` (${age} anos)` : ''}`
      : '';

    const item = (label, val, highlight) => {
      if (!val) return '';
      return `
        <div class="text-[11px] leading-snug ${highlight ? 'bg-amber-50 border border-amber-200 rounded-lg px-2 py-1' : ''}">
          <span class="font-semibold text-slate-500">${escapeHtml(label)}:</span>
          <span class="font-bold text-slate-900">${escapeHtml(String(val))}</span>
        </div>
      `;
    };

    const batizadoVal = row.batizado
      ? `${row.batizado}${row.batismoQualIgreja ? ` (${row.batismoQualIgreja})` : ''}`
      : '';
    const casouAntesVal = row.casouAntesReligioso
      ? `${row.casouAntesReligioso}${row.casouAntesQualIgreja ? ` (${row.casouAntesQualIgreja})` : ''}`
      : '';
    const situacaoAfetivaVal = row.situacaoAfetiva
      ? `${row.situacaoAfetiva}${row.casamentoOutraIgreja ? ` — ${row.casamentoOutraIgreja}` : ''}`
      : '';
    const noivoVal = (row.noivoPrevisao || row.noivoEpvm)
      ? [row.noivoPrevisao ? `Previsão: ${row.noivoPrevisao}` : '', row.noivoEpvm ? `EPVM: ${row.noivoEpvm}` : ''].filter(Boolean).join(' • ')
      : '';
    const moraComVal = row.moraCom
      ? `${row.moraCom}${row.moraCom === 'Outros' && row.moraComOutros ? ` (${row.moraComOutros})` : ''}`
      : '';
    const cpfVal = row.semCpfProprio
      ? `Sem CPF próprio${row.cpfResponsavel ? ` (Resp.: ${row.cpfResponsavel})` : ''}`
      : (row.cpf || '');
    const maeVal = [row.nomeMae, row.telefoneMae].filter(Boolean).join(' • ');
    const paiVal = [row.nomePai, row.telefonePai].filter(Boolean).join(' • ');

    const sacramentalRows = [
      item('Batizado(a)', batizadoVal, true),
      item('1ª Eucaristia', row.primeiraEucaristia, true),
      item('Crismado(a)', row.crismado, true),
      item('Estado civil', row.estadoCivil, Boolean(row.estadoCivil && row.estadoCivil !== 'Solteiro(a)')),
      item('Situação afetiva', situacaoAfetivaVal, Boolean(situacaoAfetivaVal)),
      item('Noivado', noivoVal, false),
      item('Casou antes no religioso', casouAntesVal, Boolean(casouAntesVal && casouAntesVal.startsWith('Sim'))),
      item('Vínculo anterior', row.vinculoAnterior, Boolean(row.vinculoAnterior))
    ].filter(Boolean).join('');

    const dadosRows = [
      item('Nascimento', birthLabel),
      item('Sexo', row.sexo),
      item('CPF', cpfVal),
      item('Telefone', row.telefone),
      item('E-mail', row.email),
      item('Endereço', [row.endereco, row.cep].filter(Boolean).join(' — ')),
      item('Dizimista', row.dizimista),
      item('Mora com', moraComVal),
      item('Contato preferencial', row.contatoPreferencial),
      item('Mãe', maeVal),
      item('Pai', paiVal),
      item('Observações', row.observacoes, Boolean(row.observacoes))
    ].filter(Boolean).join('');

    return `
      <details open class="border border-indigo-200 rounded-2xl bg-indigo-50/60 overflow-hidden">
        <summary class="px-3.5 py-2.5 cursor-pointer select-none flex items-center justify-between gap-2 bg-indigo-100/70 hover:bg-indigo-100 transition">
          <span class="text-xs font-bold text-indigo-950">📋 Respostas do Questionário</span>
          <span class="text-[10px] font-bold px-2 py-0.5 rounded-full ${isPortal ? 'bg-indigo-600 text-white' : 'bg-slate-200 text-slate-600'}">
            ${isPortal ? 'Portal Público' : 'Turma Existente'}
          </span>
        </summary>
        <div class="p-3.5 space-y-2.5">
          ${sacramentalRows
            ? `<div class="space-y-1.5">
                <div class="text-[10px] font-black uppercase tracking-wider text-indigo-700">Sacramentos &amp; Estado Civil (base p/ documentos)</div>
                <div class="grid grid-cols-1 gap-1.5">${sacramentalRows}</div>
              </div>`
            : `<div class="text-[11px] text-slate-500 italic">Sem respostas sacramentais registradas para este cadastro.</div>`
          }
          ${dadosRows
            ? `<details class="pt-2 border-t border-indigo-200/70">
                <summary class="text-[10px] font-bold text-indigo-800 cursor-pointer select-none">Ver demais dados da inscrição</summary>
                <div class="mt-2 grid grid-cols-1 gap-1">${dadosRows}</div>
              </details>`
            : ''
          }
        </div>
      </details>
    `;
  }

  // ==========================================================================
  // AÇÕES PRIVILEGIADAS VIA APPS SCRIPT PROXY (VALIDADAS POR FIREBASE ID TOKEN)
  // ==========================================================================

  async function callStaffAppsScript(payload) {
    if (!state.config.appsScriptUrl) {
      throw new Error('Configure a URL do Proxy Google Apps Script na aba "Configurar Inscrições & Vagas".');
    }
    const user = firebase.auth().currentUser;
    if (!user) throw new Error('Usuário não autenticado no Firebase.');
    const idToken = await user.getIdToken();

    const resp = await fetch(state.config.appsScriptUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(Object.assign({ idToken }, payload))
    });
    const json = await resp.json();
    if (!json || !json.ok) {
      throw new Error((json && json.error) || 'Erro na resposta do servidor de documentos.');
    }
    return json;
  }

  async function viewDocumentInPlatform(rowId, docKey) {
    if (!canViewAndManageDocuments()) return;
    const row = state.mergedRows.find(r => r.id === rowId);
    const docObj = row && row.documentos && row.documentos[docKey];
    if (!docObj || !docObj.fileId) return;

    const viewer = document.getElementById('dossie-viewer-col');
    viewer.innerHTML = `
      <div class="flex-1 flex flex-col items-center justify-center gap-3 text-slate-300 text-xs">
        <div class="w-8 h-8 border-4 border-slate-600 border-t-[#d4a94f] rounded-full animate-spin"></div>
        <p>Carregando arquivo seguro do Google Drive...</p>
      </div>
    `;

    try {
      const res = await callStaffAppsScript({ action: 'view_document', fileId: docObj.fileId });
      const file = res.file;
      clearViewerBlob();

      const byteChars = atob(file.base64);
      const byteNums = new Array(byteChars.length);
      for (let i = 0; i < byteChars.length; i++) byteNums[i] = byteChars.charCodeAt(i);
      const blob = new Blob([new Uint8Array(byteNums)], { type: file.mimeType || 'application/octet-stream' });
      const blobUrl = URL.createObjectURL(blob);
      state.currentViewerBlobUrl = blobUrl;

      const isPdf = String(file.mimeType || '').includes('pdf');
      const usePdfJs = isPdf && typeof pdfjsLib !== 'undefined';

      viewer.innerHTML = `
        <div class="flex flex-wrap items-center justify-between gap-2 pb-2.5 mb-2.5 border-b border-slate-700">
          <div class="min-w-0 flex-1">
            <div class="text-xs font-bold text-white truncate">${escapeHtml(file.fileName)}</div>
            <div class="text-[10px] text-slate-400">${escapeHtml(file.mimeType)} • ${(Number(file.size || 0) / 1024).toFixed(1)} KB</div>
          </div>
          <a href="${blobUrl}" download="${escapeHtml(file.fileName)}" class="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white text-[11px] font-bold shrink-0">
            ⬇️ Baixar
          </a>
        </div>

        ${(!isPdf || usePdfJs) ? `
          <div class="flex flex-wrap items-center justify-between gap-2 pb-2.5 mb-2">
            <div class="flex items-center gap-1 bg-slate-800/90 border border-slate-700 rounded-xl px-1.5 py-1">
              <button type="button" id="dossie-zoom-out" class="w-7 h-7 rounded-lg hover:bg-slate-700 text-white font-bold text-sm cursor-pointer" title="Diminuir zoom (−)">−</button>
              <button type="button" id="dossie-zoom-label" class="px-2 py-0.5 rounded-lg hover:bg-slate-700 text-[#d4a94f] text-[11px] font-bold min-w-[46px] cursor-pointer" title="Voltar para 100%">100%</button>
              <button type="button" id="dossie-zoom-in" class="w-7 h-7 rounded-lg hover:bg-slate-700 text-white font-bold text-sm cursor-pointer" title="Aumentar zoom (+)">+</button>
              <button type="button" id="dossie-zoom-reset" class="px-2 py-1 rounded-lg hover:bg-slate-700 text-slate-200 text-[10px] font-bold cursor-pointer" title="Ajustar à tela">Ajustar</button>
              <button type="button" id="dossie-rotate-btn" class="w-7 h-7 rounded-lg hover:bg-slate-700 text-slate-200 text-xs font-bold cursor-pointer" title="Girar 90°">↻</button>
            </div>
            ${usePdfJs ? `
              <div class="flex items-center gap-1 bg-slate-800/90 border border-slate-700 rounded-xl px-1.5 py-1">
                <button type="button" id="dossie-pdf-prev" class="w-7 h-7 rounded-lg hover:bg-slate-700 text-white font-bold text-sm cursor-pointer disabled:opacity-40" title="Página anterior">‹</button>
                <span id="dossie-pdf-page" class="px-2 text-[11px] font-bold text-slate-200 min-w-[54px] text-center">1 / 1</span>
                <button type="button" id="dossie-pdf-next" class="w-7 h-7 rounded-lg hover:bg-slate-700 text-white font-bold text-sm cursor-pointer disabled:opacity-40" title="Próxima página">›</button>
              </div>
            ` : ''}
            <span class="text-[10px] text-slate-400 hidden sm:inline">Arraste p/ mover • Roda do mouse ou pinça p/ zoom</span>
          </div>
        ` : ''}

        <div id="dossie-pz-viewport" class="relative flex-1 bg-slate-950 rounded-2xl overflow-hidden flex items-center justify-center min-h-[380px] h-[520px] select-none" style="touch-action:none;">
          ${isPdf && !usePdfJs
            ? `<iframe src="${blobUrl}" class="w-full h-full rounded-2xl bg-white" title="${escapeHtml(file.fileName)}"></iframe>`
            : `<div id="dossie-pz-stage" class="flex items-center justify-center w-full h-full" style="transform-origin:center center;will-change:transform;">
                ${usePdfJs
                  ? `<canvas id="dossie-pdf-canvas" class="max-w-full max-h-full bg-white rounded-lg shadow-lg pointer-events-none"></canvas>`
                  : `<img src="${blobUrl}" alt="${escapeHtml(file.fileName)}" draggable="false" class="max-w-full max-h-full object-contain rounded-xl shadow-lg pointer-events-none">`
                }
              </div>`
          }
        </div>
      `;

      if (!isPdf || usePdfJs) {
        const viewportEl = document.getElementById('dossie-pz-viewport');
        const stageEl = document.getElementById('dossie-pz-stage');
        const pzCtrl = setupViewerPanZoom(viewportEl, stageEl, {
          zoomInBtn: document.getElementById('dossie-zoom-in'),
          zoomOutBtn: document.getElementById('dossie-zoom-out'),
          zoomResetBtn: document.getElementById('dossie-zoom-reset'),
          zoomLabel: document.getElementById('dossie-zoom-label'),
          rotateBtn: document.getElementById('dossie-rotate-btn')
        });
        state.viewerState = pzCtrl;

        if (usePdfJs) {
          const pdfBytes = new Uint8Array(byteNums);
          try {
            const pdfDoc = await pdfjsLib.getDocument({ data: pdfBytes }).promise;
            let pageNum = 1;
            const totalPages = pdfDoc.numPages;
            const canvasEl = document.getElementById('dossie-pdf-canvas');
            const pageLabel = document.getElementById('dossie-pdf-page');
            const prevBtn = document.getElementById('dossie-pdf-prev');
            const nextBtn = document.getElementById('dossie-pdf-next');

            async function renderPdfPage(num) {
              if (!canvasEl || !document.body.contains(canvasEl)) return;
              const page = await pdfDoc.getPage(num);
              // Renderiza em alta resolução (2x) para manter nitidez no zoom
              const baseVp = page.getViewport({ scale: 1 });
              const targetScale = Math.max(1.5, Math.min(2.5, (1200 / baseVp.width)));
              const vp = page.getViewport({ scale: targetScale });
              canvasEl.width = vp.width;
              canvasEl.height = vp.height;
              const ctx = canvasEl.getContext('2d');
              await page.render({ canvasContext: ctx, viewport: vp }).promise;
              if (pageLabel) pageLabel.textContent = `${num} / ${totalPages}`;
              if (prevBtn) prevBtn.disabled = num <= 1;
              if (nextBtn) nextBtn.disabled = num >= totalPages;
            }

            if (prevBtn) prevBtn.addEventListener('click', () => {
              if (pageNum > 1) { pageNum--; pzCtrl.resetView(); renderPdfPage(pageNum); }
            });
            if (nextBtn) nextBtn.addEventListener('click', () => {
              if (pageNum < totalPages) { pageNum++; pzCtrl.resetView(); renderPdfPage(pageNum); }
            });

            await renderPdfPage(1);
          } catch (pdfErr) {
            // Fallback seguro para iframe nativo caso o PDF.js falhe neste arquivo
            viewportEl.innerHTML = `<iframe src="${blobUrl}" class="w-full h-full rounded-2xl bg-white" title="${escapeHtml(file.fileName)}"></iframe>`;
          }
        }
      }

      if (typeof window.logAuditEvent === 'function') {
        window.logAuditEvent('VIEW_DOCUMENT', row.nome, { docKey, fileId: docObj.fileId, fileName: file.fileName });
      }
    } catch (e) {
      viewer.innerHTML = `
        <div class="flex-1 flex items-center justify-center text-center text-xs text-rose-300 p-6">
          ❌ Não foi possível carregar o documento: ${escapeHtml(e.message)}
        </div>
      `;
    }
  }

  async function ensureInscricaoDocExistsForRow(row) {
    if (row.source === 'portal_publico') return row.id;
    // Promove aluno legado para um documento dedicado em inscricoes_publicas (merge construtivo)
    const newId = row.id;
    const nowIso = new Date().toISOString();
    const record = Object.assign({}, row, {
      id: newId,
      source: 'portal_publico',
      createdAt: nowIso,
      updatedAt: nowIso
    });
    await window.firebaseDb.collection('inscricoes_publicas').doc(newId).set(record, { merge: true });
    row.source = 'portal_publico';
    return newId;
  }

  async function persistRowDocsUpdate(row, newDocs) {
    const docId = await ensureInscricaoDocExistsForRow(row);
    const pendentes = Object.keys(newDocs).filter(k => newDocs[k].status === 'pendente' || newDocs[k].status === 'reenvio_solicitado');
    const nowIso = new Date().toISOString();

    await window.firebaseDb.collection('inscricoes_publicas').doc(docId).update({
      documentos: newDocs,
      pendenciasCount: pendentes.length,
      pendentesKeys: pendentes,
      statusGeral: pendentes.length > 0 ? 'pendente_docs' : (Object.values(newDocs).some(d => d.status === 'enviado') ? 'aguardando_conferencia' : 'completo'),
      updatedAt: nowIso
    });

    row.documentos = newDocs;
    row.pendenciasCount = pendentes.length;
    row.pendentesKeys = pendentes;
    updateSidebarPendingBadge();
    renderDossieModalContent(row);
    applyTableFilters();
  }

  async function adminUploadDocument(rowId, docKey, inputEl) {
    if (!canViewAndManageDocuments()) return;
    const file = inputEl && inputEl.files && inputEl.files[0] ? inputEl.files[0] : null;
    if (!file) return;
    const row = state.mergedRows.find(r => r.id === rowId);
    if (!row) return;

    try {
      const base64 = await readFileBase64(file);
      const prevFileId = row.documentos && row.documentos[docKey] ? row.documentos[docKey].fileId : '';
      const res = await callStaffAppsScript({
        action: 'admin_upload_document',
        semestre: row.semestre || state.config.semestreAtivo || '2027-1',
        etapa: row.etapa || 'Geral',
        tipoDoc: docKey,
        nomeCatequizando: row.nome,
        previousFileId: prevFileId,
        originalFileName: file.name,
        mimeType: file.type || 'application/octet-stream',
        base64
      });

      const newDocs = Object.assign({}, row.documentos || {});
      newDocs[docKey] = {
        obrigatorio: true,
        status: 'aprovado',
        fileId: res.file.fileId,
        fileName: res.file.fileName,
        folderPath: res.file.folderPath,
        mimeType: res.file.mimeType,
        size: res.file.size,
        uploadedAt: res.file.uploadedAt,
        motivoReenvio: ''
      };

      await persistRowDocsUpdate(row, newDocs);

      if (typeof window.logAuditEvent === 'function') {
        window.logAuditEvent('ADMIN_UPLOAD_DOCUMENT', row.nome, { docKey, fileName: res.file.fileName, replaced: Boolean(prevFileId) });
      }
      alert('✅ Documento salvo com sucesso no Google Drive e vinculado ao catequizando!');
    } catch (e) {
      alert('❌ Erro ao enviar documento: ' + e.message);
    } finally {
      inputEl.value = '';
    }
  }

  async function approveDocument(rowId, docKey) {
    if (!canViewAndManageDocuments()) return;
    const row = state.mergedRows.find(r => r.id === rowId);
    if (!row || !row.documentos || !row.documentos[docKey]) return;

    const newDocs = Object.assign({}, row.documentos);
    newDocs[docKey] = Object.assign({}, newDocs[docKey], {
      status: 'aprovado',
      motivoReenvio: '',
      approvedAt: new Date().toISOString()
    });
    await persistRowDocsUpdate(row, newDocs);

    if (typeof window.logAuditEvent === 'function') {
      window.logAuditEvent('APPROVE_DOCUMENT', row.nome, { docKey });
    }
  }

  async function requestResubmission(rowId, docKey) {
    if (!canViewAndManageDocuments()) return;
    const row = state.mergedRows.find(r => r.id === rowId);
    if (!row || !row.documentos || !row.documentos[docKey]) return;

    const motivo = prompt('Informe o motivo do pedido de reenvio (será exibido ao catequizando/responsável):', 'Documento ilegível ou faltando frente/verso.');
    if (!motivo || !motivo.trim()) return;

    const newDocs = Object.assign({}, row.documentos);
    newDocs[docKey] = Object.assign({}, newDocs[docKey], {
      status: 'reenvio_solicitado',
      motivoReenvio: motivo.trim()
    });

    await persistRowDocsUpdate(row, newDocs);

    // Notificação interna + e-mail automático para a família
    const nowIso = new Date().toISOString();
    await window.firebaseDb.collection('doc_notifications').add({
      tipo: 'reenvio_solicitado',
      inscricaoId: row.id,
      semestre: row.semestre || '',
      etapa: row.etapa || '',
      turma: row.turma || '',
      catequizandoNome: row.nome,
      mensagem: `Reenvio solicitado (${docKey}) para ${row.nome}: ${motivo.trim()}`,
      lidaPor: [],
      createdAt: nowIso
    });

    let emailSent = false;
    if (row.email && state.config.appsScriptUrl) {
      try {
        await callStaffAppsScript({
          action: 'send_resubmission_email',
          email: row.email,
          nomeCatequizando: row.nome,
          tipoDoc: docKey,
          motivo: motivo.trim()
        });
        emailSent = true;
      } catch (err) {
        console.warn('Aviso ao enviar e-mail de reenvio:', err);
      }
    }

    if (typeof window.logAuditEvent === 'function') {
      window.logAuditEvent('REQUEST_DOC_RESUBMISSION', row.nome, { docKey, motivo: motivo.trim(), emailSent });
    }
    alert(emailSent
      ? '✅ Reenvio solicitado! O catequizando/responsável foi notificado por e-mail.'
      : '✅ Reenvio solicitado e registrado na plataforma (e-mail não enviado — verifique o e-mail cadastrado ou a URL do Apps Script).');
  }

  async function deleteDocument(rowId, docKey) {
    if (!canViewAndManageDocuments()) return;
    const row = state.mergedRows.find(r => r.id === rowId);
    if (!row || !row.documentos || !row.documentos[docKey]) return;

    if (!confirm('Tem certeza que deseja excluir este arquivo do Google Drive e marcar o documento como Pendente?')) return;

    try {
      const fileId = row.documentos[docKey].fileId;
      if (fileId) {
        await callStaffAppsScript({ action: 'admin_delete_document', fileId });
      }
      const newDocs = Object.assign({}, row.documentos);
      newDocs[docKey] = {
        obrigatorio: true,
        status: 'pendente',
        fileId: '',
        fileName: '',
        folderPath: '',
        mimeType: '',
        size: 0,
        uploadedAt: '',
        motivoReenvio: ''
      };
      await persistRowDocsUpdate(row, newDocs);
      clearViewerBlob();

      if (typeof window.logAuditEvent === 'function') {
        window.logAuditEvent('ADMIN_DELETE_DOCUMENT', row.nome, { docKey, fileId });
      }
      alert('🗑️ Documento excluído com sucesso.');
    } catch (e) {
      alert('❌ Erro ao excluir documento: ' + e.message);
    }
  }

  function getCandidateTurmasForStage(etapa, preferredHorario) {
    const stageObj = (state.config.etapasConfig || []).find(e => e.etapa === etapa);
    const list = [];
    if (stageObj && Array.isArray(stageObj.horarios)) {
      stageObj.horarios.forEach(h => {
        const hor = h.horario || '';
        const isPreferred = preferredHorario && normalizeStr(hor) === normalizeStr(preferredHorario);
        (h.turmas || []).forEach(t => {
          const key = `${etapa}__${t.turma}`;
          const v = state.vagasMap[key] || {};
          list.push({
            turma: t.turma,
            sala: t.sala || '',
            horario: hor,
            turmaKey: key,
            ocupadas: Number(v.ocupadas || 0),
            capacidade: Number(t.capacidade || v.capacidadeTotal || 0),
            isPreferred
          });
        });
      });
    }
    // Ordena priorizando o horário escolhido na inscrição
    list.sort((a, b) => (b.isPreferred ? 1 : 0) - (a.isPreferred ? 1 : 0) || a.ocupadas - b.ocupadas);
    return list;
  }

  function buildTurmaAllocationHtml(row) {
    if (row.source !== 'portal_publico' || row.statusGeral === 'cancelada') return '';
    const isUnallocated = Boolean(row.alocacaoPendente) || String(row.turmaKey || '').includes('__HORARIO__') || Boolean(row.listaEspera);
    const candidates = getCandidateTurmasForStage(row.etapa, row.horario);
    const semPend = Number(row.pendenciasCount || 0) === 0;

    if (!candidates.length) {
      return `
        <div class="border border-slate-200 rounded-2xl p-3 bg-slate-50 text-[11px] text-slate-600">
          <div class="font-bold text-slate-800">🏫 Alocação em Turma</div>
          <div class="mt-1">Nenhuma turma configurada para <strong>${escapeHtml(row.etapa)}</strong>. Configure em <em>Configurar Inscrições &amp; Vagas</em>.</div>
        </div>
      `;
    }

    const optionsHtml = candidates.map(c => {
      const capLabel = c.capacidade > 0 ? `${c.ocupadas}/${c.capacidade}` : `${c.ocupadas} inscritos`;
      const prefTag = c.isPreferred ? '★ ' : '';
      const selected = (!isUnallocated && row.turmaKey === c.turmaKey) ? 'selected' : '';
      return `<option value="${escapeHtml(c.turmaKey)}" data-turma="${escapeHtml(c.turma)}" data-sala="${escapeHtml(c.sala)}" data-horario="${escapeHtml(c.horario)}" ${selected}>${prefTag}${escapeHtml(c.turma)}${c.sala ? ` (${escapeHtml(c.sala)})` : ''} — ${escapeHtml(c.horario)} • ${capLabel}</option>`;
    }).join('');

    return `
      <div class="border ${isUnallocated ? 'border-amber-300 bg-amber-50/70' : 'border-emerald-200 bg-emerald-50/60'} rounded-2xl p-3.5 space-y-2.5">
        <div class="flex items-start justify-between gap-2">
          <div>
            <div class="text-xs font-bold ${isUnallocated ? 'text-amber-950' : 'text-emerald-950'}">🏫 Alocação em Turma</div>
            <div class="text-[11px] ${isUnallocated ? 'text-amber-800' : 'text-emerald-800'}">
              ${isUnallocated
                ? `Horário escolhido: <strong>${escapeHtml(row.horario || 'Não informado')}</strong> • ${semPend ? 'Sem pendências — pronto para alocar!' : 'Ainda há pendências documentais.'}`
                : `Turma atual: <strong>${escapeHtml(row.turma)}${row.sala ? ` (${escapeHtml(row.sala)})` : ''}</strong> • ${escapeHtml(row.horario || '')}`
              }
            </div>
          </div>
          <span class="text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 ${isUnallocated ? 'bg-amber-200 text-amber-900' : 'bg-emerald-200 text-emerald-900'}">
            ${isUnallocated ? 'Sem Turma' : 'Alocado'}
          </span>
        </div>
        <div class="flex flex-col sm:flex-row gap-2">
          <select id="dossie-allocate-turma-select" class="flex-1 rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-[11px] font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#d4a94f]">
            <option value="">— Selecione uma turma —</option>
            ${optionsHtml}
          </select>
          <button type="button" onclick="window.DocsEngine.allocateToTurma('${escapeHtml(row.id)}')" class="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-700 text-white text-[11px] font-bold shrink-0 cursor-pointer">
            ${isUnallocated ? '✅ Alocar Turma' : '🔄 Mover Turma'}
          </button>
        </div>
        <div class="text-[10px] text-slate-500">★ Indica turmas do mesmo horário escolhido no formulário. A alocação atualiza as vagas e inclui o catequizando na lista da turma (merge construtivo).</div>
      </div>
    `;
  }

  async function allocateToTurma(rowIdArg) {
    if (!canViewAndManageDocuments()) return;
    const rowId = rowIdArg || state.selectedRowId;
    const row = state.mergedRows.find(r => r.id === rowId);
    if (!row || row.source !== 'portal_publico' || row.statusGeral === 'cancelada') return;

    const sel = document.getElementById('dossie-allocate-turma-select');
    const newTurmaKey = sel ? sel.value : '';
    if (!newTurmaKey) {
      alert('Selecione uma turma antes de clicar em Alocar.');
      return;
    }
    const opt = sel.options[sel.selectedIndex];
    const newTurma = opt.getAttribute('data-turma') || '';
    const newSala = opt.getAttribute('data-sala') || '';
    const newHorario = opt.getAttribute('data-horario') || row.horario || '';

    const oldTurmaKey = row.turmaKey || '';
    const isOldRealTurma = Boolean(oldTurmaKey) && !String(oldTurmaKey).includes('__HORARIO__') && !row.listaEspera;

    if (oldTurmaKey === newTurmaKey && !row.alocacaoPendente && !row.listaEspera) {
      alert('Este catequizando já está alocado nesta turma.');
      return;
    }

    try {
      const nowIso = new Date().toISOString();
      const { email } = getAuthContext();

      // 1. Atualiza contadores de vagas em inscricoes_vagas (transação atômica)
      await window.firebaseDb.runTransaction(async tx => {
        if (oldTurmaKey && oldTurmaKey !== newTurmaKey && !row.listaEspera) {
          const oldVagaRef = window.firebaseDb.collection('inscricoes_vagas').doc(oldTurmaKey);
          const oldSnap = await tx.get(oldVagaRef);
          if (oldSnap.exists) {
            const cur = Number((oldSnap.data() || {}).ocupadas || 0);
            tx.set(oldVagaRef, { ocupadas: Math.max(0, cur - 1), updatedAt: nowIso }, { merge: true });
          }
        }
        const newVagaRef = window.firebaseDb.collection('inscricoes_vagas').doc(newTurmaKey);
        const newSnap = await tx.get(newVagaRef);
        const newCur = newSnap.exists ? Number((newSnap.data() || {}).ocupadas || 0) : 0;
        tx.set(newVagaRef, {
          etapa: row.etapa,
          turma: newTurma,
          ocupadas: newCur + 1,
          updatedAt: nowIso
        }, { merge: true });
      });

      // 2. Se estava em outra turma real, remove APENAS este aluno da turma antiga
      if (isOldRealTurma && oldTurmaKey !== newTurmaKey) {
        const oldTurmaRef = window.firebaseDb.collection('turma_alunos').doc(oldTurmaKey);
        await window.firebaseDb.runTransaction(async tx => {
          const tSnap = await tx.get(oldTurmaRef);
          if (!tSnap.exists) return;
          const tData = tSnap.data() || {};
          const alunos = Array.isArray(tData.alunos) ? tData.alunos : [];
          const filtered = alunos.filter(a => a.inscricaoId !== row.id && a.id !== row.id);
          if (filtered.length !== alunos.length) {
            tx.set(oldTurmaRef, { alunos: filtered, updatedAt: nowIso }, { merge: true });
          }
        });
      }

      // 3. Atualiza registro da inscrição pública
      await window.firebaseDb.collection('inscricoes_publicas').doc(row.id).update({
        turma: newTurma,
        sala: newSala,
        horario: newHorario,
        turmaKey: newTurmaKey,
        alocacaoPendente: false,
        listaEspera: false,
        mergedIntoTurma: false,
        alocadoEm: nowIso,
        alocadoPor: email || 'equipe',
        updatedAt: nowIso
      });

      // Atualiza estado local
      row.turma = newTurma;
      row.sala = newSala;
      row.horario = newHorario;
      row.turmaKey = newTurmaKey;
      row.alocacaoPendente = false;
      row.listaEspera = false;
      row.mergedIntoTurma = false;

      // Sincroniza merge construtivo na nova turma_alunos
      await loadInscricoes();
      await syncUnmergedPortalEnrollmentsToTurmaAlunos();
      await loadVagas();
      buildMergedRows();

      if (typeof window.logAuditEvent === 'function') {
        await window.logAuditEvent('ALLOCATE_TURMA', row.nome, {
          inscricaoId: row.id,
          de: oldTurmaKey || 'sem_turma',
          para: newTurmaKey,
          turma: newTurma,
          sala: newSala
        });
      }

      const refreshed = state.mergedRows.find(r => r.id === row.id) || row;
      renderDossieModalContent(refreshed);
      renderMainView();
      alert(`✅ ${row.nome} alocado(a) com sucesso em ${newTurma}${newSala ? ` (${newSala})` : ''}!`);
    } catch (e) {
      alert('❌ Erro ao alocar turma: ' + e.message);
    }
  }

  async function promoteFromWaitlist(rowIdArg) {
    if (!canViewAndManageDocuments()) return;
    const rowId = rowIdArg || state.selectedRowId;
    const row = state.mergedRows.find(r => r.id === rowId);
    if (!row || !row.listaEspera || row.statusGeral === 'cancelada') return;

    const stageObj = (state.config.etapasConfig || []).find(e => e.etapa === row.etapa);
    const slot = stageObj && (stageObj.horarios || []).find(h => h.horario === row.horario);
    const candidateTurmas = (slot && slot.turmas && slot.turmas.length)
      ? slot.turmas
      : (stageObj && stageObj.horarios ? stageObj.horarios.flatMap(h => h.turmas || []) : []);

    if (!candidateTurmas.length) {
      alert('Nenhuma turma configurada para esta etapa. Importe as etapas do Organograma em "Configurar Inscrições & Vagas".');
      return;
    }

    try {
      // Seleciona atomicamente a turma com menos alunos disponíveis
      const target = await window.firebaseDb.runTransaction(async tx => {
        let best = null;
        for (const t of candidateTurmas) {
          const key = `${row.etapa}__${t.turma}`;
          const ref = window.firebaseDb.collection('inscricoes_vagas').doc(key);
          const snap = await tx.get(ref);
          const occ = snap.exists ? Number((snap.data() || {}).ocupadas || 0) : 0;
          if (!best || occ < best.ocupadas) {
            best = { turma: t.turma, sala: t.sala || '', turmaKey: key, ocupadas: occ, ref };
          }
        }
        tx.set(best.ref, {
          etapa: row.etapa,
          turma: best.turma,
          ocupadas: best.ocupadas + 1,
          updatedAt: new Date().toISOString()
        }, { merge: true });
        return best;
      });

      const nowIso = new Date().toISOString();
      await window.firebaseDb.collection('inscricoes_publicas').doc(row.id).update({
        listaEspera: false,
        turma: target.turma,
        sala: target.sala,
        turmaKey: target.turmaKey,
        mergedIntoTurma: false,
        promovidoEm: nowIso,
        updatedAt: nowIso
      });

      row.listaEspera = false;
      row.turma = target.turma;
      row.sala = target.sala;
      row.turmaKey = target.turmaKey;
      row.mergedIntoTurma = false;

      // Garante merge construtivo imediato em turma_alunos
      await syncUnmergedPortalEnrollmentsToTurmaAlunos();

      // Notifica família por e-mail via Apps Script
      let emailSent = false;
      if (row.email && state.config.appsScriptUrl) {
        try {
          await callStaffAppsScript({
            action: 'send_waitlist_promoted_email',
            email: row.email,
            nomeCatequizando: row.nome,
            etapa: row.etapa,
            turma: target.turma,
            sala: target.sala,
            horario: row.horario || ''
          });
          emailSent = true;
        } catch (e) {
          console.warn('Aviso ao enviar e-mail de promoção da lista de espera:', e);
        }
      }

      if (typeof window.logAuditEvent === 'function') {
        await window.logAuditEvent('PROMOTE_WAITLIST', row.nome, { inscricaoId: row.id, turma: target.turma, sala: target.sala, emailSent });
      }

      renderDossieModalContent(row);
      renderMainView();
      alert(`🎉 ${row.nome} promovido(a) para ${target.turma} (${target.sala || 'Sala definida'})${emailSent ? ' e família notificada por e-mail!' : '!'}`);
    } catch (e) {
      alert('❌ Erro ao promover da Lista de Espera: ' + e.message);
    }
  }

  async function cancelInscricao(rowIdArg) {
    if (!canViewAndManageDocuments()) return;
    const rowId = rowIdArg || state.selectedRowId;
    const row = state.mergedRows.find(r => r.id === rowId);
    if (!row || row.statusGeral === 'cancelada') return;

    if (!confirm(`Confirmar cancelamento da inscrição de ${row.nome} (${row.etapa} • ${row.turma})? A vaga será liberada e os arquivos anexados serão movidos para a lixeira do Drive.`)) {
      return;
    }
    const motivo = (prompt('Motivo do cancelamento:', 'Solicitação da Secretaria / Coordenação') || 'Cancelado pela equipe').trim();

    try {
      // 1. Move arquivos do Drive para a lixeira
      const fileIds = Object.values(row.documentos || {}).map(d => d && d.fileId).filter(Boolean);
      for (const fid of fileIds) {
        try {
          await callStaffAppsScript({ action: 'admin_delete_document', fileId: fid });
        } catch (e) {
          console.warn('Aviso ao excluir arquivo do Drive no cancelamento:', fid, e);
        }
      }

      const nowIso = new Date().toISOString();
      const { email } = getAuthContext();
      const clearedDocs = {};
      Object.keys(row.documentos || {}).forEach(k => {
        clearedDocs[k] = Object.assign({}, row.documentos[k], { fileId: '', status: 'cancelado' });
      });

      // 2. Transação atômica ÚNICA: cancela inscrição + libera trava + decrementa vaga + remove de turma_alunos
      await window.firebaseDb.runTransaction(async tx => {
        const inscRef = row.source === 'portal_publico'
          ? window.firebaseDb.collection('inscricoes_publicas').doc(row.id)
          : null;
        const inscSnap = inscRef ? await tx.get(inscRef) : null;
        if (inscSnap && inscSnap.exists && (inscSnap.data() || {}).statusGeral === 'cancelada') {
          return; // Idempotente: evita decrementar 2x
        }

        const curInsc = (inscSnap && inscSnap.exists) ? (inscSnap.data() || {}) : row;
        const wasWaitlist = Boolean(curInsc.listaEspera);
        const activeTurmaKey = curInsc.turmaKey || row.turmaKey || '';
        const activeDedupeKey = curInsc.dedupeKey || row.dedupeKey || '';

        const vagaRef = (!wasWaitlist && activeTurmaKey)
          ? window.firebaseDb.collection('inscricoes_vagas').doc(activeTurmaKey)
          : null;
        const turmaRef = (!wasWaitlist && activeTurmaKey && !String(activeTurmaKey).includes('__HORARIO__'))
          ? window.firebaseDb.collection('turma_alunos').doc(activeTurmaKey)
          : null;

        // Todas as leituras antes de qualquer escrita
        const vSnap = vagaRef ? await tx.get(vagaRef) : null;
        const tSnap = turmaRef ? await tx.get(turmaRef) : null;

        if (inscRef && (!inscSnap || inscSnap.exists)) {
          tx.update(inscRef, {
            statusGeral: 'cancelada',
            canceladaEm: nowIso,
            canceladaPor: email || 'equipe',
            motivoCancelamento: motivo,
            pendenciasCount: 0,
            pendentesKeys: [],
            documentos: clearedDocs,
            updatedAt: nowIso
          });
        }

        if (activeDedupeKey) {
          tx.set(window.firebaseDb.collection('inscricoes_dedupe').doc(activeDedupeKey), {
            exists: false,
            cancelledAt: nowIso,
            inscricaoId: row.id
          }, { merge: true });
        }

        if (vagaRef) {
          const cur = (vSnap && vSnap.exists) ? Number((vSnap.data() || {}).ocupadas || 0) : 0;
          tx.set(vagaRef, { ocupadas: Math.max(0, cur - 1), updatedAt: nowIso }, { merge: true });
        }

        if (turmaRef && tSnap && tSnap.exists) {
          const tData = tSnap.data() || {};
          const alunos = Array.isArray(tData.alunos) ? tData.alunos : [];
          const filteredAlunos = alunos.filter(a => a.inscricaoId !== row.id && a.id !== row.id);
          if (filteredAlunos.length !== alunos.length) {
            tx.set(turmaRef, { alunos: filteredAlunos, updatedAt: nowIso }, { merge: true });
          }
        }
      });

      row.statusGeral = 'cancelada';
      row.pendenciasCount = 0;
      row.documentos = clearedDocs;

      if (typeof window.logAuditEvent === 'function') {
        await window.logAuditEvent('CANCEL_INSCRICAO', row.nome, { inscricaoId: row.id, motivo, trashedFiles: fileIds.length });
      }

      closeDossieModal();
      updateSidebarPendingBadge();
      renderMainView();
      alert('🚫 Inscrição cancelada com sucesso. Vaga e trava de CPF liberadas.');
    } catch (e) {
      alert('❌ Erro ao cancelar inscrição: ' + e.message);
    }
  }

  async function closePeriodAndSendFinalEmails(opts = {}) {
    if (!canConfigurePortal()) return;
    const semestre = state.config.semestreAtivo || '2027-1';
    const eligible = state.inscricoes.filter(r =>
      r.semestre === semestre &&
      r.statusGeral !== 'cancelada' &&
      !r.listaEspera &&
      !r.emailFinalEnviadoEm &&
      r.email
    );

    if (!opts.skipCloseConfirm) {
      if (!confirm(`Encerrar as inscrições do semestre ${semestre} e enviar o e-mail final (com Etapa, Turma, Horário e Sala) para ${eligible.length} catequizando(s) ainda não notificados?`)) {
        return;
      }
    }

    try {
      // 1. Garante que o portal esteja fechado
      if (state.config.aberta !== false || state.config.statusInscricao !== 'encerrada') {
        state.config.aberta = false;
        state.config.statusInscricao = 'encerrada';
        await window.firebaseDb.collection('configuracoes').doc('inscricoes_publicas').set({
          statusInscricao: 'encerrada',
          aberta: false,
          updatedAt: new Date().toISOString()
        }, { merge: true });
      }

      if (!eligible.length) {
        alert('ℹ️ Inscrições encerradas! Todos os catequizandos alocados deste semestre já receberam o e-mail final.');
        renderMainView();
        return;
      }

      const recipients = eligible.map(r => ({
        id: r.id,
        email: r.email,
        nomeCatequizando: r.nome,
        etapa: r.etapa,
        turma: r.turma,
        horario: r.horario || '',
        sala: r.sala || ''
      }));

      const res = await callStaffAppsScript({
        action: 'send_final_allocation_emails',
        semestre,
        recipients
      });

      const nowIso = new Date().toISOString();
      const sentIds = Array.isArray(res.sentIds) ? res.sentIds : [];
      for (const id of sentIds) {
        await window.firebaseDb.collection('inscricoes_publicas').doc(id).update({
          emailFinalEnviadoEm: nowIso,
          updatedAt: nowIso
        });
        const local = state.inscricoes.find(r => r.id === id);
        if (local) local.emailFinalEnviadoEm = nowIso;
      }

      if (typeof window.logAuditEvent === 'function') {
        await window.logAuditEvent('SEND_FINAL_ALLOCATION_EMAILS', semestre, {
          sentCount: res.sentCount || sentIds.length,
          failedCount: res.failedCount || 0
        });
      }

      renderMainView();
      alert(`✅ Período encerrado e ${res.sentCount || sentIds.length} e-mail(s) final(is) enviado(s) com Etapa, Turma, Horário e Sala!` +
        (res.failedCount ? `\n⚠️ ${res.failedCount} falha(s) registrada(s).` : ''));
    } catch (e) {
      alert('❌ Erro ao enviar e-mails finais: ' + e.message);
    }
  }

  // ==========================================================================
  // UTILITÁRIOS
  // ==========================================================================

  function hasStatus(row, status) {
    return Object.values(row.documentos || {}).some(d => d && d.status === status);
  }

  function readFileBase64(file) {
    return new Promise((resolve, reject) => {
      const fileNameLower = String(file.name || '').toLowerCase();
      const mimeLower = String(file.type || '').toLowerCase();
      if (mimeLower === 'image/webp' || fileNameLower.endsWith('.webp')) {
        reject(new Error('Arquivos WEBP não são aceitos. Envie em PDF, JPG ou PNG.'));
        return;
      }
      const allowedMimes = ['application/pdf', 'image/jpeg', 'image/jpg', 'image/png'];
      const allowedExts = ['.pdf', '.jpg', '.jpeg', '.png'];
      if (!allowedMimes.includes(mimeLower) && !allowedExts.some(ext => fileNameLower.endsWith(ext))) {
        reject(new Error('Formato não permitido. Envie apenas PDF, JPG ou PNG.'));
        return;
      }
      if (file.size > 10 * 1024 * 1024) {
        reject(new Error('Arquivo excede 10 MB.'));
        return;
      }
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Erro ao ler arquivo.'));
      reader.readAsDataURL(file);
    });
  }

  function copyPortalLink(url) {
    navigator.clipboard.writeText(url).then(() => {
      alert('✅ Link público copiado:\n' + url);
    }).catch(() => {
      prompt('Copie o link público de inscrição:', url);
    });
  }

  function normalizeStr(s) {
    return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  }

  function formatDateBr(iso) {
    if (!iso) return '';
    try {
      return new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
    } catch (e) {
      return iso;
    }
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function filterByKpi(statusValue) {
    const next = (state.activeSubTab === 'dossies' && state.dossiesStatusFilter === statusValue && statusValue !== '')
      ? ''
      : statusValue;
    state.dossiesStatusFilter = next;
    state.activeSubTab = 'dossies';
    renderMainView();
    const tbody = document.getElementById('docs-table-tbody');
    if (tbody) {
      tbody.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }

  function computeVagasCounterDiffs() {
    const activeSem = state.config.semestreAtivo || '2027-1';
    const confirmados = state.inscricoes.filter(r =>
      r.statusGeral !== 'cancelada' &&
      !r.listaEspera &&
      (!r.semestre || r.semestre === activeSem)
    );

    const etapasCfg = Array.isArray(state.config.etapasConfig) ? state.config.etapasConfig : [];
    const expectedByKey = new Map();
    const metaByKey = new Map();

    etapasCfg.forEach(et => {
      if (et.ativa === false) return;
      (et.horarios || []).forEach(h => {
        const horKey = buildMonitorHorarioVagaKey(et.etapa, h.horario);
        expectedByKey.set(horKey, 0);
        metaByKey.set(horKey, { etapa: et.etapa, horario: h.horario, turma: 'Por Horário (Coordenação)', label: `${et.etapa} • ${h.horario} [horário]` });
        (h.turmas || []).forEach(t => {
          const tk = `${et.etapa}__${t.turma}`;
          expectedByKey.set(tk, 0);
          metaByKey.set(tk, { etapa: et.etapa, horario: h.horario, turma: t.turma, label: `${et.etapa} • ${t.turma}` });
        });
      });
    });

    confirmados.forEach(r => {
      const rawKey = r.turmaKey ? String(r.turmaKey) : '';
      const isHorKey = !rawKey || rawKey.includes('__HORARIO__') || r.alocacaoPendente;
      const targetKey = isHorKey ? buildMonitorHorarioVagaKey(r.etapa || '', r.horario || '') : rawKey;
      expectedByKey.set(targetKey, (expectedByKey.get(targetKey) || 0) + 1);
      if (!metaByKey.has(targetKey)) {
        metaByKey.set(targetKey, {
          etapa: r.etapa || '',
          horario: r.horario || '',
          turma: r.turma || 'Por Horário (Coordenação)',
          label: `${r.etapa || 'Sem etapa'} • ${r.turma || r.horario || targetKey}`
        });
      }
    });

    const diffs = [];
    expectedByKey.forEach((real, key) => {
      const cur = Number((state.vagasMap[key] && state.vagasMap[key].ocupadas) || 0);
      if (cur !== real) {
        diffs.push({ key, cur, real, meta: metaByKey.get(key) });
      }
    });

    Object.keys(state.vagasMap || {}).forEach(key => {
      if (expectedByKey.has(key)) return;
      const cur = Number((state.vagasMap[key] && state.vagasMap[key].ocupadas) || 0);
      if (cur > 0) {
        diffs.push({
          key,
          cur,
          real: 0,
          meta: {
            etapa: (state.vagasMap[key] && state.vagasMap[key].etapa) || '',
            horario: (state.vagasMap[key] && state.vagasMap[key].horario) || '',
            turma: (state.vagasMap[key] && state.vagasMap[key].turma) || key,
            label: key
          }
        });
      }
    });

    return { activeSem, diffs };
  }

  // Auto-cura silenciosa de inscricoes_vagas ao abrir o painel autenticado
  async function autoReconcileVagasCountersOnInit() {
    if (!canViewAndManageDocuments() || !window.firebaseDb) return;
    try {
      const { activeSem, diffs } = computeVagasCounterDiffs();
      if (!diffs.length) return;

      const nowIso = new Date().toISOString();
      await Promise.all(diffs.map(d =>
        window.firebaseDb.collection('inscricoes_vagas').doc(d.key).set({
          etapa: d.meta.etapa,
          horario: d.meta.horario,
          turma: d.meta.turma,
          ocupadas: d.real,
          updatedAt: nowIso
        }, { merge: true })
      ));
      await loadVagas();
      console.info(`[DocsEngine] Auto-cura de inscricoes_vagas (${activeSem}): ${diffs.length} contador(es) ajustado(s).`, diffs);
    } catch (e) {
      console.warn('Aviso na auto-cura de inscricoes_vagas:', e);
    }
  }

  async function recalculateVagasCounters() {
    if (!isMasterAdmin() || !window.firebaseDb) return;
    try {
      await Promise.all([loadInscricoes(), loadVagas()]);
      const { activeSem, diffs } = computeVagasCounterDiffs();

      if (!diffs.length) {
        alert('✅ Todos os contadores de vagas (inscricoes_vagas) já estão 100% alinhados com as inscrições reais do período ' + activeSem + '!');
        return;
      }

      const preview = diffs.map(d => `• ${d.meta.label}: ${d.cur} → ${d.real}`).join('\n');
      const ok = confirm(
        `Foram encontradas ${diffs.length} divergência(s) nos contadores de vagas do período ${activeSem}:\n\n` +
        `${preview}\n\n` +
        `Deseja atualizar APENAS esses contadores em inscricoes_vagas para refletir a contagem real? (Nenhuma inscrição ou turma será alterada.)`
      );
      if (!ok) return;

      const nowIso = new Date().toISOString();
      for (const d of diffs) {
        await window.firebaseDb.collection('inscricoes_vagas').doc(d.key).set({
          etapa: d.meta.etapa,
          horario: d.meta.horario,
          turma: d.meta.turma,
          ocupadas: d.real,
          updatedAt: nowIso
        }, { merge: true });
      }

      if (typeof window.logAuditEvent === 'function') {
        await window.logAuditEvent('RECALC_VAGAS_COUNTERS', activeSem, {
          alteracoes: diffs.map(d => ({ key: d.key, de: d.cur, para: d.real }))
        });
      }

      await loadVagas();
      renderMainView();
      alert(`✅ ${diffs.length} contador(es) de vagas recalculado(s) com sucesso!`);
    } catch (e) {
      alert('❌ Erro ao recalcular contadores: ' + e.message);
    }
  }

  window.DocsEngine = {
    init,
    refresh,
    switchSubTab,
    filterByKpi,
    applyTableFilters,
    setMonitorFilter,
    clearMonitorFilters,
    recalculateVagasCounters,
    saveDriveFolderShortcut,
    exportMonitorCsv,
    openDossieModal,
    closeDossieModal,
    viewDocumentInPlatform,
    adminUploadDocument,
    approveDocument,
    requestResubmission,
    deleteDocument,
    promoteFromWaitlist,
    allocateToTurma,
    cancelInscricao,
    markNotificationRead,
    importStagesFromOrganograma,
    saveConfig,
    closePeriodAndSendFinalEmails,
    testAppsScriptConnection,
    copyPortalLink
  };
})();
