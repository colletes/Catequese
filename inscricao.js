// ============================================================================
// PORTAL PÚBLICO DE INSCRIÇÃO & FAMÍLIA — CATEQUESE ICM
// Alocação Automática Equilibrada, Deduplicação Familiar Híbrida,
// Upload Seguro para Google Drive (Apps Script) e Retorno via OTP
// ============================================================================

const PUBLIC_FIREBASE_CONFIG = {
  apiKey: "AIzaSyAWrOAoRIfWQTerWqP4TO-XlQ8xuk192vU",
  authDomain: "catequese-icm.firebaseapp.com",
  projectId: "catequese-icm",
  storageBucket: "catequese-icm.firebasestorage.app",
  messagingSenderId: "30745657329",
  appId: "1:30745657329:web:0ff21f4671238f64fa0e50"
};

if (!firebase.apps.length) {
  firebase.initializeApp(PUBLIC_FIREBASE_CONFIG);
}
const publicDb = firebase.firestore();

const PIX_PAYMENT_INFO = {
  chave: 'catequesesantuarioicm@gmail.com',
  banco: 'Banco Safra',
  agencia: '0289',
  conta: '00503267-4',
  favorecido: 'Mitra Arquidiocesana de Brasília (Santuário ICM)',
  valor: 'R$ 150,00',
  qrCodeSrc: 'pix-qrcode-catequese.png'
};

const DOC_TYPES_DEF = [
  { key: 'identificacao', label: 'Documento de Identificação', requiredBase: true, requiredOnSubmit: true, help: 'RG ou CNH. Caso não tenha nenhum dos dois, Certidão de Nascimento (frente e verso legíveis).' },
  { key: 'residencia', label: 'Comprovante de Residência', requiredBase: true, requiredOnSubmit: true, help: 'Conta de água, luz, telefone ou similar recente.' },
  { key: 'batismo', label: 'Certidão de Batismo', requiredBase: false, requiredOnSubmit: false, help: '⚠️ NÃO vale lembrança de batismo. É obrigatório enviar a Certidão de Batismo emitida pela paróquia.' },
  { key: 'eucaristia', label: 'Certidão de Primeira Comunhão', requiredBase: false, requiredOnSubmit: false, help: 'Comprovante da Primeira Eucaristia.' },
  { key: 'crisma', label: 'Certidão de Crisma', requiredBase: false, requiredOnSubmit: false, help: 'Comprovante do Sacramento da Crisma.' },
  { key: 'casamento', label: 'Certidão de Casamento Religioso (Igreja Católica)', requiredBase: false, requiredOnSubmit: false, help: '⚠️ NÃO vale certidão de casamento civil nem documento de matrimônio civil com efeito religioso. Precisa ser a Certidão de Casamento Religioso emitida pela Igreja Católica.' },
  { key: 'pagamento', label: 'Comprovante de Pagamento (PIX — R$ 150,00)', requiredBase: true, requiredOnSubmit: true, help: '⚠️ Obrigatório para concluir a inscrição. O nome completo do catequizando DEVE constar na mensagem do PIX.' }
];

function copyPixKey(btnEl) {
  const key = PIX_PAYMENT_INFO.chave;
  const markCopied = () => {
    if (!btnEl) return;
    const orig = btnEl.dataset.origText || btnEl.innerHTML;
    btnEl.dataset.origText = orig;
    btnEl.innerHTML = '✅ Chave copiada!';
    btnEl.classList.add('bg-emerald-700');
    btnEl.classList.remove('bg-slate-900');
    setTimeout(() => {
      btnEl.innerHTML = orig;
      btnEl.classList.remove('bg-emerald-700');
      btnEl.classList.add('bg-slate-900');
    }, 2500);
  };
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(key).then(markCopied).catch(() => fallbackCopyText(key, markCopied));
  } else {
    fallbackCopyText(key, markCopied);
  }
}

function fallbackCopyText(text, onDone) {
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
    if (onDone) onDone();
  } catch (e) {}
}

function buildPixCardHtml(opts = {}) {
  const nome = opts.nomeCatequizando ? String(opts.nomeCatequizando).trim() : '';
  return `
    <div class="bg-emerald-50/70 border-2 border-emerald-200 rounded-2xl p-4 space-y-3 text-left">
      <div class="flex flex-col sm:flex-row gap-4 items-center sm:items-start">
        <div class="flex-1 space-y-2.5 w-full">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span class="text-xs sm:text-sm font-extrabold text-emerald-950">💳 Dados para Pagamento via PIX</span>
            <span class="px-2.5 py-0.5 rounded-full bg-emerald-700 text-white text-[11px] font-extrabold">Taxa: ${escapeHtml(PIX_PAYMENT_INFO.valor)}</span>
          </div>
          <div class="bg-white border border-emerald-200 rounded-xl p-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div class="min-w-0">
              <div class="text-[10px] font-bold uppercase tracking-wider text-slate-500">Chave PIX (E-mail)</div>
              <div class="text-xs font-mono font-extrabold text-slate-900 break-all">${escapeHtml(PIX_PAYMENT_INFO.chave)}</div>
            </div>
            <button type="button" onclick="copyPixKey(this)" class="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-700 text-white text-[11px] font-bold transition cursor-pointer shrink-0">
              📋 Copiar chave PIX
            </button>
          </div>
          <div class="text-[11px] text-slate-700 bg-white/80 border border-emerald-100 rounded-xl p-2.5 space-y-0.5">
            <div><strong>Instituição:</strong> ${escapeHtml(PIX_PAYMENT_INFO.banco)} • <strong>Ag.</strong> ${escapeHtml(PIX_PAYMENT_INFO.agencia)} • <strong>CC</strong> ${escapeHtml(PIX_PAYMENT_INFO.conta)}</div>
            <div><strong>Favorecido:</strong> ${escapeHtml(PIX_PAYMENT_INFO.favorecido)}</div>
          </div>
          <div class="bg-amber-50 border border-amber-300 rounded-xl p-2.5 text-[11px] text-amber-950">
            ⚠️ <strong>Obrigatório:</strong> o <strong>nome completo do catequizando${nome ? ' (' + escapeHtml(nome) + ')' : ''} DEVE constar na mensagem/descrição do PIX</strong>.
          </div>
          <p class="text-[11px] text-slate-700 leading-relaxed">
            📌 Com carinho, lembramos que <strong>a efetivação da matrícula depende do envio e da conferência do comprovante de pagamento</strong>. Em caso de dificuldade financeira, procure a Secretaria Paroquial.
          </p>
        </div>
        <div class="shrink-0 flex flex-col items-center bg-white border border-emerald-200 rounded-2xl p-2.5 shadow-xs w-40">
          <img src="${escapeHtml(PIX_PAYMENT_INFO.qrCodeSrc)}" alt="QR Code PIX Catequese" class="w-28 h-28 object-contain">
          <p class="text-[10px] font-bold text-slate-800 text-center mt-1.5">QR Code PIX</p>
          <p class="text-[9px] text-slate-500 text-center leading-tight">Valor: ${escapeHtml(PIX_PAYMENT_INFO.valor)}</p>
        </div>
      </div>
    </div>
  `;
}

// Estado global do portal público
let portalConfig = {
  statusInscricao: 'aberta',
  aberta: true,
  aberturaEm: '',
  encerramentoEm: '',
  aberturaAt: null,
  encerramentoAt: null,
  semestreAtivo: '2027-1',
  appsScriptUrl: '',
  mensagemAguardando: '',
  mensagemFechamento: '',
  etapasConfig: []
};
let _portalScheduleTimer = null;
let _lastAppliedEffectiveStatus = '';

function parsePortalDateTime(isoOrLocalStr, tsObj) {
  if (tsObj && typeof tsObj.toDate === 'function') {
    const d = tsObj.toDate();
    return isNaN(d.getTime()) ? null : d;
  }
  if (tsObj && typeof tsObj.seconds === 'number') {
    const d = new Date(tsObj.seconds * 1000);
    return isNaN(d.getTime()) ? null : d;
  }
  if (tsObj instanceof Date && !isNaN(tsObj.getTime())) {
    return tsObj;
  }
  const s = String(isoOrLocalStr || '').trim();
  if (!s) return null;
  const normalized = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s) ? `${s}:00-03:00` : s;
  const d = new Date(normalized);
  return isNaN(d.getTime()) ? null : d;
}

function formatDateTimeBrasilia(dateObj) {
  if (!dateObj || isNaN(dateObj.getTime())) return '';
  try {
    return dateObj.toLocaleString('pt-BR', {
      timeZone: 'America/Sao_Paulo',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    }).replace(',', ' às');
  } catch (e) {
    return dateObj.toISOString();
  }
}

function resolveEffectivePortalStatus(cfg, nowArg) {
  const now = nowArg ? new Date(nowArg) : new Date();
  const rawStatus = (cfg && cfg.statusInscricao) || (cfg && cfg.aberta === false ? 'encerrada' : 'aberta');
  const aberturaDate = parsePortalDateTime(cfg && cfg.aberturaEm, cfg && cfg.aberturaAt);
  const encerramentoDate = parsePortalDateTime(cfg && cfg.encerramentoEm, cfg && cfg.encerramentoAt);

  if (rawStatus === 'agendado') {
    if (aberturaDate && now < aberturaDate) {
      return { effectiveStatus: 'aguardando_abertura', aberturaDate, encerramentoDate, isScheduled: true };
    }
    if (encerramentoDate && now >= encerramentoDate) {
      return { effectiveStatus: 'encerrada', aberturaDate, encerramentoDate, isScheduled: true };
    }
    return { effectiveStatus: 'aberta', aberturaDate, encerramentoDate, isScheduled: true };
  }
  if (rawStatus === 'aguardando_abertura') {
    return { effectiveStatus: 'aguardando_abertura', aberturaDate, encerramentoDate, isScheduled: false };
  }
  if (rawStatus === 'encerrada') {
    return { effectiveStatus: 'encerrada', aberturaDate, encerramentoDate, isScheduled: false };
  }
  return { effectiveStatus: 'aberta', aberturaDate, encerramentoDate, isScheduled: false };
}

function applyPortalAvailabilityUI(options = {}) {
  const resolved = resolveEffectivePortalStatus(portalConfig);
  const statusInsc = resolved.effectiveStatus;
  const prevStatus = _lastAppliedEffectiveStatus;
  _lastAppliedEffectiveStatus = statusInsc;
  portalConfig.aberta = (statusInsc === 'aberta');

  const awaitingBanner = document.getElementById('portal-awaiting-banner');
  const closedBanner = document.getElementById('portal-closed-banner');
  const tabsBar = document.getElementById('portal-tabs-bar');
  const progBar = document.getElementById('wizard-progress-bar');
  const badge1 = document.getElementById('wizard-step-1-badge');
  const actions1 = document.getElementById('wizard-step-1-actions');
  const s1 = document.getElementById('wizard-step-1');
  const countdownBox = document.getElementById('portal-countdown-box');
  const countdownLabel = document.getElementById('portal-countdown-label');

  if (statusInsc === 'aguardando_abertura') {
    if (awaitingBanner) awaitingBanner.classList.remove('hidden');
    if (closedBanner) closedBanner.classList.add('hidden');
    if (tabsBar) tabsBar.classList.add('hidden');
    if (progBar) progBar.classList.add('hidden');
    const awaitingMsg = document.getElementById('portal-awaiting-msg');
    if (awaitingMsg && portalConfig.mensagemAguardando) {
      awaitingMsg.textContent = portalConfig.mensagemAguardando;
    }
    if (countdownBox) {
      if (resolved.aberturaDate && resolved.aberturaDate.getTime() > Date.now()) {
        countdownBox.classList.remove('hidden');
        if (countdownLabel) {
          countdownLabel.textContent = resolved.isScheduled
            ? `Abertura automática em ${formatDateTimeBrasilia(resolved.aberturaDate)} (horário de Brasília)`
            : `Previsão de abertura em ${formatDateTimeBrasilia(resolved.aberturaDate)} (horário de Brasília)`;
        }
        updatePortalCountdownDigits(resolved.aberturaDate);
      } else {
        countdownBox.classList.add('hidden');
      }
    }
    if (badge1) badge1.textContent = '🗓️ INSCRIÇÕES EM BREVE — CATEQUESE';
    if (actions1) actions1.classList.add('hidden');
    if (s1) s1.classList.remove('hidden');
  } else if (statusInsc === 'encerrada') {
    if (awaitingBanner) awaitingBanner.classList.add('hidden');
    if (countdownBox) countdownBox.classList.add('hidden');
    if (tabsBar) tabsBar.classList.remove('hidden');
    if (closedBanner) closedBanner.classList.remove('hidden');
    if (portalConfig.mensagemFechamento) {
      const closedMsg = document.getElementById('portal-closed-msg');
      if (closedMsg) closedMsg.textContent = portalConfig.mensagemFechamento;
    }
    switchPortalMode('atualizar');
  } else {
    if (awaitingBanner) awaitingBanner.classList.add('hidden');
    if (countdownBox) countdownBox.classList.add('hidden');
    if (closedBanner) closedBanner.classList.add('hidden');
    if (tabsBar) tabsBar.classList.remove('hidden');
    if (badge1) badge1.textContent = '🕊️ INSCRIÇÕES ABERTAS — CATEQUESE';
    if (actions1) actions1.classList.remove('hidden');
    switchPortalMode('nova');
    if (options.autoUnlocked && prevStatus === 'aguardando_abertura') {
      showPortalAlert('success', '🎉 <strong>Inscrições abertas agora!</strong> Você já pode preencher o formulário abaixo.');
    }
  }
}

function updatePortalCountdownDigits(targetDate) {
  if (!targetDate) return;
  const diffMs = Math.max(0, targetDate.getTime() - Date.now());
  const totalSecs = Math.floor(diffMs / 1000);
  const days = Math.floor(totalSecs / 86400);
  const hours = Math.floor((totalSecs % 86400) / 3600);
  const mins = Math.floor((totalSecs % 3600) / 60);
  const secs = totalSecs % 60;
  const pad = (n) => String(n).padStart(2, '0');
  const elD = document.getElementById('cd-days');
  const elH = document.getElementById('cd-hours');
  const elM = document.getElementById('cd-mins');
  const elS = document.getElementById('cd-secs');
  if (elD) elD.textContent = pad(days);
  if (elH) elH.textContent = pad(hours);
  if (elM) elM.textContent = pad(mins);
  if (elS) elS.textContent = pad(secs);
}

function startPortalScheduleWatcher() {
  if (_portalScheduleTimer) {
    clearInterval(_portalScheduleTimer);
    _portalScheduleTimer = null;
  }
  const initial = resolveEffectivePortalStatus(portalConfig);
  const needsCountdown = initial.effectiveStatus === 'aguardando_abertura' && initial.aberturaDate && initial.aberturaDate.getTime() > Date.now();
  if (portalConfig.statusInscricao !== 'agendado' && !needsCountdown) return;
  if (typeof setInterval !== 'function') return;

  _portalScheduleTimer = setInterval(() => {
    const resolved = resolveEffectivePortalStatus(portalConfig);
    if (resolved.effectiveStatus === 'aguardando_abertura' && resolved.aberturaDate) {
      updatePortalCountdownDigits(resolved.aberturaDate);
    }
    if (resolved.effectiveStatus !== _lastAppliedEffectiveStatus) {
      applyPortalAvailabilityUI({ autoUnlocked: resolved.effectiveStatus === 'aberta' });
      if (resolved.effectiveStatus === 'encerrada') {
        clearInterval(_portalScheduleTimer);
        _portalScheduleTimer = null;
      }
    }
  }, 1000);
}
let turmaCountsMap = {}; // { "Etapa__Turma": number }
let familySession = {
  email: '',
  sessionToken: '',
  records: [],
  editingId: null
};

// ============================================================================
// INICIALIZAÇÃO
// ============================================================================

document.addEventListener('DOMContentLoaded', async () => {
  await loadPortalConfiguration();
});

async function loadPortalConfiguration() {
  try {
    const cfgSnap = await publicDb.collection('configuracoes').doc('inscricoes_publicas').get();
    if (cfgSnap.exists) {
      portalConfig = Object.assign({}, portalConfig, cfgSnap.data());
    }
    if (!Array.isArray(portalConfig.etapasConfig) || portalConfig.etapasConfig.length === 0) {
      portalConfig.etapasConfig = getDefaultEtapasFallback();
    } else {
      // Remove qualquer horário de sábado à tarde (não existem turmas sábado à tarde em 2027)
      portalConfig.etapasConfig = portalConfig.etapasConfig.map(st => Object.assign({}, st, {
        horarios: (st.horarios || []).filter(h => {
          const txt = String(h && h.horario || '').toLowerCase();
          return !(txt.includes('sáb') && (txt.includes('15:00') || txt.includes('15:30') || txt.includes('15h')));
        })
      }));
    }

    // Carrega contagem de vagas por turma (resumo público sem PII)
    const countSnap = await publicDb.collection('inscricoes_vagas').get();
    turmaCountsMap = {};
    countSnap.forEach(doc => {
      const d = doc.data() || {};
      turmaCountsMap[doc.id] = Number(d.ocupadas || 0);
    });

    document.getElementById('header-semestre-badge').textContent =
      `Portal Oficial de Inscrições • Semestre ${portalConfig.semestreAtivo || '2027-1'}`;

    document.getElementById('portal-loading').classList.add('hidden');

    populateEtapaSelect();
    refreshConditionalDocFields();

    applyPortalAvailabilityUI();
    startPortalScheduleWatcher();
  } catch (err) {
    console.error('Erro ao carregar portal:', err);
    document.getElementById('portal-loading').classList.add('hidden');
    showPortalAlert('error', 'Não foi possível carregar as configurações de inscrição. Tente recarregar a página.');
  }
}

function getDefaultEtapasFallback() {
  return [
    {
      etapa: 'Etapa 1 - Eucaristia 1',
      ativa: true,
      alocacaoPorHorario: true,
      horarios: [
        {
          horario: 'Sábado: 08:30 às 10:00',
          capacidadeTotal: 44,
          turmas: [
            { turma: 'Turma 01', sala: 'Sala São Mateus (Sala 11 - Salão Par.)', capacidade: 22 },
            { turma: 'Turma 02', sala: 'Sala São Lucas (Sala 13 - Salão Par.)', capacidade: 22 }
          ]
        },
        {
          horario: 'Sábado: 10:30 às 12:00',
          capacidadeTotal: 66,
          turmas: [
            { turma: 'Turma 03', sala: 'Sala São Mateus (Sala 11 - Salão Par.)', capacidade: 22 },
            { turma: 'Turma 04', sala: 'Sala São Lucas (Sala 13 - Salão Par.)', capacidade: 22 },
            { turma: 'Turma 05', sala: 'Sala São Marcos (Sala 12 - Salão Par.)', capacidade: 22 }
          ]
        }
      ]
    },
    {
      etapa: 'Etapa 1 - Eucaristia 2',
      ativa: true,
      alocacaoPorHorario: true,
      horarios: [
        {
          horario: 'Sábado: 08:30 às 10:00',
          capacidadeTotal: 5,
          turmas: [
            { turma: 'Turma 01', sala: 'Sala Santo André (Sala 15 - Salão Par.)', capacidade: 3 },
            { turma: 'Turma 03', sala: 'Sala Santa Teresa (Sala 16 - Salão Par.)', capacidade: 2 }
          ]
        },
        {
          horario: 'Sábado: 10:30 às 12:00',
          capacidadeTotal: 5,
          turmas: [
            { turma: 'Turma 02', sala: 'Sala Santo André (Sala 15 - Salão Par.)', capacidade: 5 }
          ]
        }
      ]
    },
    {
      etapa: 'Etapa 2 - Perseverança',
      ativa: true,
      alocacaoPorHorario: true,
      horarios: [
        {
          horario: 'Sábado: 08:30 às 10:00',
          capacidadeTotal: 22,
          turmas: [{ turma: 'Turma 01', sala: 'Sala Carlo Acutis (Sala 08 - Centro Cat.)', capacidade: 22 }]
        },
        {
          horario: 'Sábado: 10:30 às 12:00',
          capacidadeTotal: 22,
          turmas: [{ turma: 'Turma 02', sala: 'Sala Carlo Acutis (Sala 08 - Centro Cat.)', capacidade: 22 }]
        }
      ]
    },
    {
      etapa: 'Etapa 3 - Crisma Jovem 1',
      ativa: true,
      alocacaoPorHorario: true,
      horarios: [
        {
          horario: 'Sábado: 08:30 às 10:00',
          capacidadeTotal: 22,
          turmas: [{ turma: 'Turma 03', sala: 'Sala São Miguel (Sala 06 - Centro Cat.)', capacidade: 22 }]
        },
        {
          horario: 'Segunda: 20:00 às 21:30',
          capacidadeTotal: 88,
          turmas: [
            { turma: 'Turma 04', sala: 'Sala São Rafael (Sala 07 - Centro Cat.)', capacidade: 22 },
            { turma: 'Turma 05', sala: 'Sala São Lucas (Sala 13 - Salão Par.)', capacidade: 22 },
            { turma: 'Turma 06', sala: 'Sala Santa Jacinta (Sala 05 - Centro Cat.)', capacidade: 22 },
            { turma: 'Turma 07', sala: 'Sala São Mateus (Sala 11 - Salão Par.)', capacidade: 22 }
          ]
        }
      ]
    },
    {
      etapa: 'Etapa 4 - Crisma de Adultos',
      ativa: true,
      alocacaoPorHorario: true,
      horarios: [
        {
          horario: 'Sábado: 08:30 às 10:15',
          capacidadeTotal: 35,
          turmas: [{ turma: 'Turma 01', sala: 'Auditório (Centro Catequético)', capacidade: 35 }]
        },
        {
          horario: 'Segunda: 20:00 às 22:00',
          capacidadeTotal: 66,
          turmas: [
            { turma: 'Turma 05', sala: 'Sala Anjo da Guarda (Sala 02 - Centro Cat.)', capacidade: 22 },
            { turma: 'Turma 06', sala: 'Sala São Francisco Marto (Sala 03 - Centro Cat.)', capacidade: 22 },
            { turma: 'Turma 07', sala: 'Sala São Gabriel (Sala 04 - Centro Cat.)', capacidade: 22 }
          ]
        }
      ]
    }
  ];
}

// ============================================================================
// NAVEGAÇÃO ENTRE MODOS & ALERTAS
// ============================================================================

let currentWizardStep = 1;
let ivcTermReadComplete = false;

function toggleBoasVindasProceed() {
  const cb = document.getElementById('f-boas-vindas-acordo');
  const btn = document.getElementById('btn-prosseguir-inscricao');
  if (btn) btn.disabled = !(cb && cb.checked);
}

function checkIvcTermScroll() {
  const box = document.getElementById('ivc-term-scroll-box');
  if (!box) return;
  const reachedBottom = (box.scrollTop + box.clientHeight) >= (box.scrollHeight - 12);
  if (reachedBottom) {
    markIvcTermAsRead();
  }
}

function markIvcTermAsRead() {
  ivcTermReadComplete = true;
  const cb = document.getElementById('f-termo-ivc');
  const badge = document.getElementById('ivc-read-badge');
  if (cb) cb.disabled = false;
  if (badge) {
    badge.textContent = '✅ Leitura concluída';
    badge.className = 'text-[10px] font-bold px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800 shrink-0';
  }
  updateStep2ProceedState();
}

function updateStep2ProceedState() {
  const lgpd = document.getElementById('f-lgpd');
  const ivc = document.getElementById('f-termo-ivc');
  const btn = document.getElementById('btn-step2-next');
  const ok = Boolean(lgpd && lgpd.checked && ivc && ivc.checked && ivcTermReadComplete);
  if (btn) btn.disabled = !ok;
}

function updateProgressBar(step) {
  for (let i = 1; i <= 4; i++) {
    const el = document.getElementById('prog-step-' + i);
    if (!el) continue;
    if (i === step) {
      el.className = 'rounded-xl py-2 px-1 text-[11px] font-bold bg-slate-900 text-white shadow-xs';
    } else if (i < step) {
      el.className = 'rounded-xl py-2 px-1 text-[11px] font-bold bg-emerald-100 text-emerald-800';
    } else {
      el.className = 'rounded-xl py-2 px-1 text-[11px] font-bold bg-slate-100 text-slate-500';
    }
  }
}

function goToWizardStep(step) {
  hidePortalAlert();
  if (step === 2) {
    const cb1 = document.getElementById('f-boas-vindas-acordo');
    if (!cb1 || !cb1.checked) {
      showPortalAlert('warning', 'Marque a opção "De acordo" para prosseguir.');
      return;
    }
  }
  if (step === 3) {
    const lgpd = document.getElementById('f-lgpd');
    const ivc = document.getElementById('f-termo-ivc');
    if (!lgpd || !lgpd.checked || !ivc || !ivc.checked || !ivcTermReadComplete) {
      showPortalAlert('warning', 'Leia integralmente o Termo IVC até o final e aceite ambos os termos (LGPD e IVC) para prosseguir.');
      return;
    }
  }

  currentWizardStep = step;
  const s1 = document.getElementById('wizard-step-1');
  const formNova = document.getElementById('form-nova-inscricao');
  const s2 = document.getElementById('wizard-step-2');
  const s3 = document.getElementById('wizard-step-3');
  const s4 = document.getElementById('wizard-step-4');

  if (s1) s1.classList.toggle('hidden', step !== 1);
  if (formNova) formNova.classList.toggle('hidden', step === 1);
  if (s2) s2.classList.toggle('hidden', step !== 2);
  if (s3) s3.classList.toggle('hidden', step !== 3);
  if (s4) s4.classList.toggle('hidden', step !== 4);

  updateProgressBar(step);

  if (step === 2) {
    setTimeout(() => {
      const box = document.getElementById('ivc-term-scroll-box');
      if (box && box.scrollHeight <= box.clientHeight + 12) {
        markIvcTermAsRead();
      }
    }, 50);
  }
  if (step === 4) {
    refreshConditionalDocFields();
  }
  if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
}

function getCheckedRadioValue(name) {
  if (typeof document.querySelector === 'function') {
    const el = document.querySelector(`input[name="${name}"]:checked`);
    return el ? el.value : '';
  }
  return '';
}

function computeAgeFromBirthDate(nascimentoStr, refDateArg) {
  if (!nascimentoStr) return null;
  const parts = String(nascimentoStr).split('-').map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) return null;
  const dob = new Date(parts[0], parts[1] - 1, parts[2]);
  const ref = refDateArg ? new Date(refDateArg) : new Date();
  if (isNaN(dob.getTime())) return null;
  let age = ref.getFullYear() - dob.getFullYear();
  const mDiff = ref.getMonth() - dob.getMonth();
  if (mDiff < 0 || (mDiff === 0 && ref.getDate() < dob.getDate())) age--;
  return age;
}

function onNascimentoChange() {
  refreshAgeValidationHint();
  const nasc = (document.getElementById('f-nascimento') || {}).value || '';
  const age = computeAgeFromBirthDate(nasc);
  const wrapMenor = document.getElementById('wrap-menor-mora-com');
  const wrapContatoPref = document.getElementById('wrap-contato-preferencial');
  const wrapAdulto = document.getElementById('wrap-situacao-afetiva');
  if (age === null) {
    if (wrapMenor) wrapMenor.classList.add('hidden');
    if (wrapContatoPref) wrapContatoPref.classList.add('hidden');
    if (wrapAdulto) wrapAdulto.classList.add('hidden');
    return;
  }
  if (age < 18) {
    if (wrapMenor) wrapMenor.classList.remove('hidden');
    if (wrapContatoPref) wrapContatoPref.classList.remove('hidden');
    if (wrapAdulto) wrapAdulto.classList.add('hidden');
  } else {
    if (wrapMenor) wrapMenor.classList.add('hidden');
    if (wrapContatoPref) wrapContatoPref.classList.add('hidden');
    if (wrapAdulto) wrapAdulto.classList.remove('hidden');
  }
  refreshConditionalDocFields();
}

function onMoraComChange() {
  const val = getCheckedRadioValue('f-mora-com');
  const wrapOutros = document.getElementById('wrap-mora-com-outros');
  if (wrapOutros) wrapOutros.classList.toggle('hidden', val !== 'Outros');
}

function onSituacaoAfetivaChange() {
  const val = getCheckedRadioValue('f-situacao-afetiva');
  const wrapNoivo = document.getElementById('wrap-noivo-detalhes');
  const wrapCasOutra = document.getElementById('wrap-casamento-outra-igreja');
  const wrapHist = document.getElementById('wrap-historico-anterior');
  if (wrapNoivo) wrapNoivo.classList.toggle('hidden', val !== 'Noivo(a)');
  if (wrapCasOutra) wrapCasOutra.classList.toggle('hidden', !val.startsWith('Casado(a) só no Civil'));
  const needsHist = (
    val.startsWith('Divorciado') ||
    val.startsWith('União Estável') ||
    val.startsWith('Casado(a) só no Civil')
  );
  if (wrapHist) wrapHist.classList.toggle('hidden', !needsHist);
  refreshConditionalDocFields();
}

function onCasouAntesChange() {
  const val = getCheckedRadioValue('f-casou-antes-religioso');
  const wrapQual = document.getElementById('wrap-casou-antes-qual-igreja');
  const wrapVinc = document.getElementById('wrap-vinculo-anterior');
  if (wrapQual) wrapQual.classList.toggle('hidden', val !== 'Sim, em outra Igreja');
  if (wrapVinc) wrapVinc.classList.toggle('hidden', !val.startsWith('Sim'));
}

function onBatizadoChange() {
  const val = (document.getElementById('f-batizado') || {}).value || '';
  const wrapQual = document.getElementById('wrap-batismo-qual-igreja');
  if (wrapQual) wrapQual.classList.toggle('hidden', val !== 'Sim, em outra Igreja');
  refreshConditionalDocFields();
}

// Resolve o nome exato da etapa na configuração ativa do portal (resiliente a pequenas variações de rótulo)
function resolveConfiguredStageName(canonicalKey) {
  const activeStages = (portalConfig.etapasConfig || []).filter(e => e.ativa !== false);
  const findMatch = (pred, fallback) => {
    const found = activeStages.find(e => pred(String(e.etapa || '').toLowerCase()));
    return found ? found.etapa : fallback;
  };

  switch (canonicalKey) {
    case 'etapa1_ano_a':
      return findMatch(s => s === 'etapa 1 - eucaristia 1' || s === 'eucaristia 1' || s === 'eucaristia i' || (s.includes('etapa 1') && (s.includes('eucaristia 1') || s.includes('ano a'))) || s.includes('pré'), 'Etapa 1 - Eucaristia 1');
    case 'etapa1_ano_b':
      return findMatch(s => s === 'etapa 1 - eucaristia 2' || s === 'eucaristia 2' || s === 'eucaristia ii' || (s.includes('etapa 1') && (s.includes('eucaristia 2') || s.includes('ano b'))), 'Etapa 1 - Eucaristia 2');
    case 'etapa1_ano_c':
      return findMatch(s => s === 'eucaristia 3' || s === 'eucaristia iii' || (s.includes('etapa 1') && (s.includes('eucaristia 3') || s.includes('ano c'))), 'Eucaristia II');
    case 'perseveranca':
      return findMatch(s => s.includes('perseveran') || s.includes('etapa 2'), 'Etapa 2 - Perseverança');
    case 'crisma_ano1':
      return findMatch(s => s === 'etapa 3 - crisma jovem 1' || (s.includes('etapa 3') && (s.includes('crisma jovem 1') || s.includes('ano a'))) || s.includes('crisma jovem (ano 1)') || s.includes('crisma jovem ano 1'), 'Etapa 3 - Crisma Jovem 1');
    case 'crisma_ano2':
      return findMatch(s => (s.includes('etapa 3') && s.includes('ano b')) || s === 'crisma jovem', 'Crisma Jovem');
    case 'adultos':
      return findMatch(s => s.includes('adulto') || s.includes('etapa 4'), 'Etapa 4 - Crisma de Adultos');
    default:
      return activeStages[0] ? activeStages[0].etapa : 'Etapa 1 - Eucaristia 1';
  }
}

// Classificação automática da etapa por idade + 1ª Eucaristia
// Regra de ouro: novos catequizandos de 7 a 10 anos entram sempre na Eucaristia 1; 11–12 anos seguem para Eucaristia 2 com avaliação da coordenação (nunca direto em Eucaristia 3)
function classifyIvcStage(nascimentoStr, primeiraEucaristia, refDateArg) {
  const parts = String(nascimentoStr || '').split('-').map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) {
    return { eligible: false, etapa: '', canonicalKey: '', reason: 'Informe uma data de nascimento válida.' };
  }
  const dob = new Date(parts[0], parts[1] - 1, parts[2]);
  const ref = refDateArg ? new Date(refDateArg) : new Date();
  if (isNaN(dob.getTime()) || dob > ref) {
    return { eligible: false, etapa: '', canonicalKey: '', reason: 'Data de nascimento inválida (no futuro).' };
  }

  const age = computeAgeFromBirthDate(nascimentoStr, ref);
  const temEucaristia = String(primeiraEucaristia || '') === 'Sim';

  if (age < 7) {
    return {
      eligible: false,
      etapa: '',
      canonicalKey: '',
      reason: `A Catequese inicia a partir de 7 anos completos (já alfabetizados). Idade calculada: ${age} anos.`
    };
  }

  // 1. Adultos (+18 anos) — 1 ano intensivo
  if (age >= 18) {
    const etapa = resolveConfiguredStageName('adultos');
    return {
      eligible: true,
      etapa,
      canonicalKey: 'adultos',
      reason: `Catequizando com ${age} anos (≥ 18 anos): direcionado automaticamente para ${etapa} (percurso intensivo de 1 ano).`
    };
  }

  // 2. Jovens (14 a 17 anos) ou 13 anos completando 14 até junho/2027 (ou dentro de 6 meses da inscrição)
  const turns14 = new Date(dob.getFullYear() + 14, dob.getMonth(), dob.getDate());
  const limit6m = new Date(ref.getFullYear(), ref.getMonth() + 6, ref.getDate());
  const june2027Cutoff = new Date(2027, 5, 30); // 30/06/2027
  const qualifiesCrisma13 = (age === 13) && (turns14 <= limit6m || (ref.getFullYear() <= 2027 && turns14 <= june2027Cutoff));

  if (age >= 14 || qualifiesCrisma13) {
    const etapa = resolveConfiguredStageName('crisma_ano1');
    return {
      eligible: true,
      etapa,
      canonicalKey: 'crisma_ano1',
      reason: age === 13
        ? `Regra IVC dos 13 anos atendida (completa 14 anos até junho/2027 ou em até 6 meses): direcionado para ${etapa} (1º de 2 anos).`
        : `Jovem com ${age} anos (14–17 anos): direcionado para ${etapa} (1º de 2 anos de Crisma Jovem).`
    };
  }

  // 3. 13 anos que só completa 14 APÓS junho/2027 (e após 6 meses)
  if (age === 13) {
    if (temEucaristia) {
      const etapa = resolveConfiguredStageName('perseveranca');
      return {
        eligible: true,
        etapa,
        canonicalKey: 'perseveranca',
        reason: `Catequizando com 13 anos (completa 14 após junho/2027) e 1ª Eucaristia já realizada: direcionado para ${etapa}.`
      };
    }
    return {
      eligible: false,
      etapa: '',
      canonicalKey: '',
      reason: 'Regra IVC dos 13 anos: o catequizando só completa 14 anos após junho/2027 (mais de 6 meses) e ainda não possui 1ª Eucaristia. Pela norma do IVC, deve aguardar o próximo semestre para ingressar na Crisma Jovem (Etapa 3).'
    };
  }

  // 4. 11 a 12 anos
  if (age >= 11 && age <= 12) {
    if (temEucaristia) {
      const etapa = resolveConfiguredStageName('perseveranca');
      return {
        eligible: true,
        etapa,
        canonicalKey: 'perseveranca',
        reason: `Catequizando de ${age} anos que já realizou a 1ª Eucaristia: direcionado para ${etapa} (Etapa 2).`
      };
    }
    const etapa = resolveConfiguredStageName('etapa1_ano_b');
    return {
      eligible: true,
      etapa,
      canonicalKey: 'etapa1_ano_b',
      reason: `Catequizando de ${age} anos sem 1ª Eucaristia: direcionado para ${etapa} (faixa 8–11 anos; casos de 11–12 anos iniciantes devem ser validados pela coordenação).`
    };
  }

  // 5. 7 a 10 anos (novos catequizandos entram sempre na Eucaristia 1!)
  if (temEucaristia) {
    const etapa = resolveConfiguredStageName('perseveranca');
    return {
      eligible: true,
      etapa,
      canonicalKey: 'perseveranca',
      reason: `Catequizando de ${age} anos que já realizou a 1ª Eucaristia: direcionado para ${etapa}.`
    };
  }

  // 7 a 10 anos -> Eucaristia 1
  const etapa = resolveConfiguredStageName('etapa1_ano_a');
  return {
    eligible: true,
    etapa,
    canonicalKey: 'etapa1_ano_a',
    reason: `Criança de ${age} anos (faixa 7–10 anos): direcionada automaticamente para ${etapa}.`
  };
}

function validateStep3AndProceed() {
  hidePortalAlert();
  const nome = ((document.getElementById('f-nome') || {}).value || '').trim();
  const semCpf = Boolean((document.getElementById('f-sem-cpf') || {}).checked);
  const cpfCat = ((document.getElementById('f-cpf') || {}).value || '').replace(/\D/g, '');
  const cpfResp = ((document.getElementById('f-cpf-resp') || {}).value || '').replace(/\D/g, '');
  const nascimento = (document.getElementById('f-nascimento') || {}).value || '';
  const sexo = (document.getElementById('f-sexo') || {}).value || '';
  const email = ((document.getElementById('f-email') || {}).value || '').trim().toLowerCase();
  const telefone = ((document.getElementById('f-telefone') || {}).value || '').trim();
  const cep = ((document.getElementById('f-cep') || {}).value || '').replace(/\D/g, '');
  const endereco = ((document.getElementById('f-endereco') || {}).value || '').trim();
  const maeNome = ((document.getElementById('f-mae-nome') || {}).value || '').trim();
  const batizado = (document.getElementById('f-batizado') || {}).value || 'Não';
  const eucaristia = (document.getElementById('f-eucaristia') || {}).value || 'Não';

  if (!nome) { showPortalAlert('error', 'Informe o nome completo do catequizando.'); return; }
  if (!semCpf && !isValidCpf(cpfCat)) { showPortalAlert('error', 'CPF do catequizando inválido. Verifique os 11 dígitos ou marque a opção de criança sem CPF.'); return; }
  if (semCpf && !isValidCpf(cpfResp)) { showPortalAlert('error', 'CPF do responsável inválido. Verifique os 11 dígitos.'); return; }
  if (!nascimento) { showPortalAlert('error', 'Informe a data de nascimento.'); return; }

  if (!sexo) { showPortalAlert('error', 'Selecione o sexo do catequizando.'); return; }
  if (!email || !email.includes('@')) { showPortalAlert('error', 'Informe um e-mail principal válido.'); return; }
  if (!telefone) { showPortalAlert('error', 'Informe o telefone / WhatsApp de contato.'); return; }
  if (!isValidCep(cep)) { showPortalAlert('error', 'Informe um CEP válido com 8 dígitos (ex: 71740-000).'); return; }
  if (!endereco) { showPortalAlert('error', 'Informe o endereço completo.'); return; }
  if (!maeNome) { showPortalAlert('error', 'Informe o nome completo da Mãe.'); return; }

  const age = computeAgeFromBirthDate(nascimento);
  if (age !== null && age < 18) {
    const moraCom = getCheckedRadioValue('f-mora-com');
    if (!moraCom) { showPortalAlert('error', 'Informe com quem o catequizando mora.'); return; }
    if (moraCom === 'Outros' && !((document.getElementById('f-mora-com-outros') || {}).value || '').trim()) {
      showPortalAlert('error', 'Especifique com quem o catequizando mora no campo "Outros".');
      return;
    }
    const contatoPref = getCheckedRadioValue('f-contato-preferencial');
    if (!contatoPref) { showPortalAlert('error', 'Informe qual dos contatos (Mãe, Pai ou Ambos) é o preferencial.'); return; }
  } else if (age !== null && age >= 18) {
    const sit = getCheckedRadioValue('f-situacao-afetiva');
    if (!sit) { showPortalAlert('error', 'Selecione a Situação Afetiva e Matrimonial atual.'); return; }
    const needsHist = (sit.startsWith('Divorciado') || sit.startsWith('União Estável') || sit.startsWith('Casado(a) só no Civil'));
    if (needsHist) {
      const casouAntes = getCheckedRadioValue('f-casou-antes-religioso');
      if (!casouAntes) { showPortalAlert('error', 'Responda a pergunta de Histórico Anterior sobre casamento religioso anterior.'); return; }
      if (casouAntes === 'Sim, em outra Igreja' && !((document.getElementById('f-casou-antes-qual-igreja') || {}).value || '').trim()) {
        showPortalAlert('error', 'Informe em qual igreja foi o casamento anterior.');
        return;
      }
      if (casouAntes.startsWith('Sim') && !getCheckedRadioValue('f-vinculo-anterior')) {
        showPortalAlert('error', 'Informe como está o vínculo religioso anterior.');
        return;
      }
    }
  }

  if (batizado === 'Sim, em outra Igreja' && !((document.getElementById('f-batismo-qual-igreja') || {}).value || '').trim()) {
    showPortalAlert('error', 'Informe em qual igreja o catequizando foi batizado(a).');
    return;
  }

  // Classificação automática da Etapa IVC (100% por Idade + 1ª Eucaristia)
  const ivc = classifyIvcStage(nascimento, eucaristia);
  if (!ivc.eligible) {
    showPortalAlert('error', '⚠️ ' + escapeHtml(ivc.reason));
    return;
  }

  const etapaInput = document.getElementById('f-etapa');
  if (etapaInput) etapaInput.value = ivc.etapa;
  const nameEl = document.getElementById('auto-etapa-name');
  const reasonEl = document.getElementById('auto-etapa-reason');
  if (nameEl) nameEl.textContent = ivc.etapa;
  if (reasonEl) reasonEl.textContent = ivc.reason;

  onEtapaChange();
  goToWizardStep(4);
}

function switchPortalMode(mode) {
  hidePortalAlert();
  const progBar = document.getElementById('wizard-progress-bar');
  const s1 = document.getElementById('wizard-step-1');
  const formNova = document.getElementById('form-nova-inscricao');
  const secSucesso = document.getElementById('section-sucesso-inscricao');
  const secAtualizar = document.getElementById('section-atualizar-inscricao');
  const btnNova = document.getElementById('btn-mode-nova');
  const btnAtualizar = document.getElementById('btn-mode-atualizar');

  secSucesso.classList.add('hidden');

  if (mode === 'nova') {
    if (portalConfig.aberta === false) {
      const msg = portalConfig.statusInscricao === 'aguardando_abertura'
        ? 'As inscrições ainda não foram abertas. Retorne no dia da abertura divulgado pela Paróquia.'
        : 'O período de novas inscrições está fechado. Você ainda pode atualizar uma inscrição existente.';
      showPortalAlert('warning', msg);
      return;
    }
    if (progBar) progBar.classList.remove('hidden');
    secAtualizar.classList.add('hidden');
    goToWizardStep(currentWizardStep || 1);
    btnNova.className = 'px-4 py-3 rounded-xl text-sm font-bold transition flex items-center justify-center gap-2 bg-slate-900 text-white shadow-xs cursor-pointer';
    btnAtualizar.className = 'px-4 py-3 rounded-xl text-sm font-bold transition flex items-center justify-center gap-2 bg-slate-100 text-slate-700 hover:bg-slate-200 cursor-pointer';
  } else {
    if (progBar) progBar.classList.add('hidden');
    if (s1) s1.classList.add('hidden');
    formNova.classList.add('hidden');
    secAtualizar.classList.remove('hidden');
    btnAtualizar.className = 'px-4 py-3 rounded-xl text-sm font-bold transition flex items-center justify-center gap-2 bg-slate-900 text-white shadow-xs cursor-pointer';
    btnNova.className = 'px-4 py-3 rounded-xl text-sm font-bold transition flex items-center justify-center gap-2 bg-slate-100 text-slate-700 hover:bg-slate-200 cursor-pointer';
  }
}

function showPortalAlert(type, htmlMsg) {
  const box = document.getElementById('portal-alert-box');
  box.classList.remove('hidden', 'bg-rose-50', 'border-rose-300', 'text-rose-900', 'bg-amber-50', 'border-amber-300', 'text-amber-900', 'bg-emerald-50', 'border-emerald-300', 'text-emerald-900');
  if (type === 'error') {
    box.classList.add('bg-rose-50', 'border-rose-300', 'text-rose-900');
  } else if (type === 'warning') {
    box.classList.add('bg-amber-50', 'border-amber-300', 'text-amber-900');
  } else {
    box.classList.add('bg-emerald-50', 'border-emerald-300', 'text-emerald-900');
  }
  box.innerHTML = htmlMsg;
  box.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function hidePortalAlert() {
  const box = document.getElementById('portal-alert-box');
  if (box) box.classList.add('hidden');
}

// ============================================================================
// ETAPAS, HORÁRIOS E ALOCAÇÃO EQUILIBRADA
// ============================================================================

function populateEtapaSelect() {
  // Etapa agora é definida automaticamente pelo motor IVC (classifyIvcStage)
}

function onEtapaChange() {
  const etapaName = document.getElementById('f-etapa').value;
  const selHorario = document.getElementById('f-horario');
  const preview = document.getElementById('alocacao-preview-box');
  preview.classList.add('hidden');

  const stageObj = (portalConfig.etapasConfig || []).find(e => e.etapa === etapaName);
  if (!stageObj || !stageObj.horarios || !stageObj.horarios.length) {
    selHorario.innerHTML = '<option value="">Nenhum horário disponível para esta etapa</option>';
    refreshConditionalDocFields();
    return;
  }

  selHorario.innerHTML = '<option value="">Selecione o dia e horário...</option>' +
    stageObj.horarios.map(h => {
      const alloc = computeBalancedAllocation(etapaName, h.horario);
      const tag = alloc.listaEspera ? ' (Lista de Espera)' : ` (${alloc.vagasRestantesNoHorario} vagas)`;
      return `<option value="${escapeHtml(h.horario)}">${escapeHtml(h.horario)}${tag}</option>`;
    }).join('');

  refreshConditionalDocFields();
  refreshAgeValidationHint();
}

function onHorarioChange() {
  const etapaName = document.getElementById('f-etapa').value;
  const horarioName = document.getElementById('f-horario').value;
  const preview = document.getElementById('alocacao-preview-box');

  if (!etapaName || !horarioName) {
    preview.classList.add('hidden');
    return;
  }

  const alloc = computeBalancedAllocation(etapaName, horarioName);
  preview.classList.remove('hidden', 'bg-emerald-50', 'border-emerald-200', 'text-emerald-900', 'bg-amber-50', 'border-amber-300', 'text-amber-900');

  if (alloc.listaEspera) {
    preview.classList.add('bg-amber-50', 'border-amber-300', 'text-amber-900');
    preview.innerHTML = `⏳ <strong>Vagas esgotadas neste horário:</strong> ao concluir, o catequizando entrará automaticamente na <strong>Lista de Espera</strong> de <strong>${escapeHtml(etapaName)} (${escapeHtml(horarioName)})</strong>, ou você pode escolher outro horário acima.`;
  } else {
    preview.classList.add('bg-emerald-50', 'border-emerald-200', 'text-emerald-900');
    preview.innerHTML = `✅ <strong>Vaga disponível!</strong> Restam <strong>${alloc.vagasRestantesNoHorario} vaga(s)</strong> neste horário. A distribuição na turma e sala será feita posteriormente pela Coordenação.`;
  }
}

function buildHorarioVagaKey(etapaName, horarioName) {
  const safeEtapa = String(etapaName || '').replace(/\//g, '-').trim();
  const safeHor = String(horarioName || '').replace(/\//g, '-').trim();
  return `${safeEtapa}__HORARIO__${safeHor}`;
}

function getHorarioTotalCapacity(slot) {
  if (!slot) return 0;
  if (slot.capacidadeTotal !== undefined && slot.capacidadeTotal !== null && !isNaN(Number(slot.capacidadeTotal))) {
    return Math.max(0, Number(slot.capacidadeTotal));
  }
  const turmas = slot.turmas || [];
  return turmas.reduce((sum, t) => sum + Number(t.capacidade || 22), 0);
}

function computeBalancedAllocation(etapaName, horarioName) {
  const stageObj = (portalConfig.etapasConfig || []).find(e => e.etapa === etapaName);
  const slot = stageObj && (stageObj.horarios || []).find(h => h.horario === horarioName);
  if (!slot) {
    return {
      listaEspera: true,
      alocacaoPendente: false,
      turma: 'Lista de Espera',
      sala: 'Aguardando vaga',
      turmaKey: '',
      vagasRestantesNoHorario: 0
    };
  }

  const totalCap = getHorarioTotalCapacity(slot);
  const horarioKey = buildHorarioVagaKey(etapaName, horarioName);
  const horarioOcc = Number(turmaCountsMap[horarioKey] || 0);
  const legacyTurmasOcc = (slot.turmas || []).reduce((sum, t) => {
    const legacyKey = `${etapaName}__${t.turma}`;
    return sum + Number(turmaCountsMap[legacyKey] || 0);
  }, 0);
  const totalOcc = horarioOcc + legacyTurmasOcc;
  const totalFree = Math.max(0, totalCap - totalOcc);

  if (totalFree <= 0) {
    return {
      listaEspera: true,
      alocacaoPendente: false,
      turma: 'Lista de Espera',
      sala: 'Aguardando vaga',
      turmaKey: '',
      vagasRestantesNoHorario: 0
    };
  }

  return {
    listaEspera: false,
    alocacaoPendente: true,
    turma: 'A definir pela Coordenação',
    sala: 'A definir',
    catequistas: '',
    capacidade: totalCap,
    ocupadas: totalOcc,
    turmaKey: horarioKey,
    vagasRestantesNoHorario: totalFree
  };
}

// Reserva atômica de vaga por horário via transação Firestore (totalizado por horário; distribuição em turmas feita depois pela Coordenação)
async function reserveBalancedSlotTransaction(etapaName, horarioName) {
  const stageObj = (portalConfig.etapasConfig || []).find(e => e.etapa === etapaName);
  const slot = stageObj && (stageObj.horarios || []).find(h => h.horario === horarioName);
  if (!slot) {
    return { listaEspera: true, alocacaoPendente: false, turma: 'Lista de Espera', sala: 'Aguardando vaga', turmaKey: '' };
  }

  const totalCap = getHorarioTotalCapacity(slot);
  const horarioKey = buildHorarioVagaKey(etapaName, horarioName);
  const turmas = slot.turmas || [];

  return await publicDb.runTransaction(async tx => {
    const horarioRef = publicDb.collection('inscricoes_vagas').doc(horarioKey);
    const horarioSnap = await tx.get(horarioRef);
    const horarioOcc = horarioSnap.exists ? Number((horarioSnap.data() || {}).ocupadas || 0) : 0;

    let legacyOcc = 0;
    for (const t of turmas) {
      const legacyKey = `${etapaName}__${t.turma}`;
      const legacyRef = publicDb.collection('inscricoes_vagas').doc(legacyKey);
      const legacySnap = await tx.get(legacyRef);
      if (legacySnap.exists) {
        legacyOcc += Number((legacySnap.data() || {}).ocupadas || 0);
      }
    }

    const totalOcc = horarioOcc + legacyOcc;
    if (totalOcc >= totalCap) {
      return { listaEspera: true, alocacaoPendente: false, turma: 'Lista de Espera', sala: 'Aguardando vaga', turmaKey: '' };
    }

    tx.set(horarioRef, {
      etapa: etapaName,
      horario: horarioName,
      turma: 'Por Horário (Coordenação)',
      ocupadas: horarioOcc + 1,
      capacidadeTotal: totalCap,
      updatedAt: new Date().toISOString()
    }, { merge: true });

    turmaCountsMap[horarioKey] = horarioOcc + 1;

    return {
      listaEspera: false,
      alocacaoPendente: true,
      turma: 'A definir pela Coordenação',
      sala: 'A definir',
      catequistas: '',
      capacidade: totalCap,
      ocupadas: totalOcc + 1,
      turmaKey: horarioKey
    };
  });
}

// Validação de faixa etária RICA (incluindo regra dos 13 anos / 6 meses para Etapa 3 e 18+ para Adultos)
function validateAgeForEtapa(etapa, nascimentoStr, refDateArg) {
  if (!etapa || !nascimentoStr) return { valid: true, blocking: false, message: '' };
  const parts = String(nascimentoStr).split('-').map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) return { valid: true, blocking: false, message: '' };

  const dob = new Date(parts[0], parts[1] - 1, parts[2]);
  const ref = refDateArg ? new Date(refDateArg) : new Date();
  if (isNaN(dob.getTime()) || dob > ref) {
    return { valid: false, blocking: true, message: 'Data de nascimento inválida (no futuro).' };
  }

  let age = ref.getFullYear() - dob.getFullYear();
  const mDiff = ref.getMonth() - dob.getMonth();
  if (mDiff < 0 || (mDiff === 0 && ref.getDate() < dob.getDate())) age--;

  const etapaLower = String(etapa).toLowerCase();

  if (etapaLower.includes('adulto')) {
    if (age < 18) {
      return { valid: false, blocking: true, message: `Catequese de Adultos exige 18 anos ou mais (idade calculada: ${age} anos). Escolha uma etapa infantojuvenil.` };
    }
    return { valid: true, blocking: false, message: '' };
  }

  if (etapaLower.includes('etapa 3') || etapaLower.includes('crisma jovem')) {
    if (age < 13) {
      return { valid: false, blocking: true, message: `Etapa 3 (Jovens) exige 14 anos (ou 13 anos completando 14 em até 6 meses). Idade atual: ${age} anos.` };
    }
    if (age === 13) {
      const turns14 = new Date(dob.getFullYear() + 14, dob.getMonth(), dob.getDate());
      const limit6m = new Date(ref.getFullYear(), ref.getMonth() + 6, ref.getDate());
      if (turns14 > limit6m) {
        return {
          valid: false,
          blocking: true,
          message: 'Regra RICA dos 13 anos: o catequizando só completa 14 anos após 6 meses da inscrição. Deve aguardar o próximo semestre para ingressar na Etapa 3.'
        };
      }
      return { valid: true, blocking: false, message: '✅ Regra RICA dos 13 anos atendida (completa 14 anos dentro de 6 meses).' };
    }
    return { valid: true, blocking: false, message: '' };
  }

  if (etapaLower === 'etapa 1 - eucaristia 1' || etapaLower === 'eucaristia 1' || etapaLower === 'eucaristia i' || (etapaLower.includes('etapa 1') && (etapaLower.includes('eucaristia 1') || etapaLower.includes('ano a')))) {
    if (age < 7) return { valid: false, blocking: true, message: `Etapa 1 - Eucaristia 1 é destinada a crianças de 7 a 10 anos (idade atual: ${age} anos).` };
    if (age > 10) return { valid: true, blocking: false, message: `ℹ️ Atenção: Etapa 1 - Eucaristia 1 atende crianças de 7 a 10 anos (idade informada: ${age} anos). Validar com a coordenação.` };
  }

  if (etapaLower === 'etapa 1 - eucaristia 2' || etapaLower === 'eucaristia 2' || etapaLower === 'eucaristia ii' || (etapaLower.includes('etapa 1') && (etapaLower.includes('eucaristia 2') || etapaLower.includes('ano b')))) {
    if (age < 8) return { valid: false, blocking: true, message: `Etapa 1 - Eucaristia 2 é destinada a crianças de 8 a 11 anos (idade atual: ${age} anos).` };
    if (age > 11) return { valid: true, blocking: false, message: `ℹ️ Atenção: Etapa 1 - Eucaristia 2 atende crianças de 8 a 11 anos (idade informada: ${age} anos). Validar com a coordenação.` };
  }

  if (etapaLower === 'etapa 1 - eucaristia 3' || etapaLower === 'eucaristia 3' || etapaLower === 'eucaristia iii' || (etapaLower.includes('etapa 1') && (etapaLower.includes('eucaristia 3') || etapaLower.includes('ano c')))) {
    if (age < 9) return { valid: false, blocking: true, message: `Eucaristia 3 é destinada a crianças de 9 a 12 anos (idade atual: ${age} anos).` };
    if (age > 12) return { valid: true, blocking: false, message: `ℹ️ Atenção: Eucaristia 3 atende crianças de 9 a 12 anos (idade informada: ${age} anos). Validar com a coordenação.` };
  }

  return { valid: true, blocking: false, message: '' };
}

function refreshAgeValidationHint() {
  const box = document.getElementById('age-validation-box');
  if (!box) return;
  const etapa = (document.getElementById('f-etapa') || {}).value || '';
  const nasc = (document.getElementById('f-nascimento') || {}).value || '';
  const res = validateAgeForEtapa(etapa, nasc);
  if (!res.message) {
    box.classList.add('hidden');
    return;
  }
  box.classList.remove('hidden', 'bg-rose-50', 'border-rose-300', 'text-rose-800', 'bg-emerald-50', 'border-emerald-200', 'text-emerald-800', 'bg-amber-50', 'border-amber-200', 'text-amber-800');
  if (res.blocking) {
    box.classList.add('bg-rose-50', 'border-rose-300', 'text-rose-800');
  } else if (res.message.startsWith('✅')) {
    box.classList.add('bg-emerald-50', 'border-emerald-200', 'text-emerald-800');
  } else {
    box.classList.add('bg-amber-50', 'border-amber-200', 'text-amber-800');
  }
  box.textContent = res.message;
}

// ============================================================================
// CPF & REGRAS CONDICIONAIS DE DOCUMENTOS
// ============================================================================

function toggleSemCpfMode() {
  const semCpf = document.getElementById('f-sem-cpf').checked;
  const wrapCat = document.getElementById('wrap-cpf-catequizando');
  const wrapResp = document.getElementById('wrap-cpf-responsavel');
  const inpCat = document.getElementById('f-cpf');
  const inpResp = document.getElementById('f-cpf-resp');

  if (semCpf) {
    wrapCat.classList.add('hidden');
    wrapResp.classList.remove('hidden');
    inpCat.value = '';
    inpCat.required = false;
    inpResp.required = true;
  } else {
    wrapCat.classList.remove('hidden');
    wrapResp.classList.add('hidden');
    inpResp.value = '';
    inpResp.required = false;
    inpCat.required = true;
  }
}

function formatCepInput(input) {
  let v = String(input.value || '').replace(/\D/g, '').slice(0, 8);
  if (v.length > 5) v = v.replace(/(\d{5})(\d{1,3})/, '$1-$2');
  input.value = v;
}

function isValidCep(cepRaw) {
  const digits = String(cepRaw || '').replace(/\D/g, '');
  return digits.length === 8;
}

function formatCpfInput(input) {
  let v = String(input.value || '').replace(/\D/g, '').slice(0, 11);
  if (v.length > 9) v = v.replace(/(\d{3})(\d{3})(\d{3})(\d{1,2})/, '$1.$2.$3-$4');
  else if (v.length > 6) v = v.replace(/(\d{3})(\d{3})(\d{1,3})/, '$1.$2.$3');
  else if (v.length > 3) v = v.replace(/(\d{3})(\d{1,3})/, '$1.$2');
  input.value = v;
}

function isValidCpf(cpfRaw) {
  const cpf = String(cpfRaw || '').replace(/\D/g, '');
  if (cpf.length !== 11 || /^(\d)\1+$/.test(cpf)) return false;
  let sum = 0;
  for (let i = 0; i < 9; i++) sum += parseInt(cpf.charAt(i), 10) * (10 - i);
  let rev = 11 - (sum % 11);
  if (rev === 10 || rev === 11) rev = 0;
  if (rev !== parseInt(cpf.charAt(9), 10)) return false;
  sum = 0;
  for (let i = 0; i < 10; i++) sum += parseInt(cpf.charAt(i), 10) * (11 - i);
  rev = 11 - (sum % 11);
  if (rev === 10 || rev === 11) rev = 0;
  return rev === parseInt(cpf.charAt(10), 10);
}

function getApplicableDocKeys(etapa, batizado, eucaristia, estadoCivil, crismado) {
  const keys = ['identificacao', 'residencia', 'pagamento'];

  if (String(batizado || '').toLowerCase().startsWith('sim')) {
    keys.push('batismo');
  }
  if (String(eucaristia || '') === 'Sim') {
    keys.push('eucaristia');
  }
  if (String(crismado || '').toLowerCase().startsWith('sim')) {
    keys.push('crisma');
  }
  if (String(estadoCivil || '').toLowerCase().includes('igreja católica')) {
    keys.push('casamento');
  }
  return keys;
}

function getCurrentEstadoCivilOrSituacao() {
  const sit = getCheckedRadioValue('f-situacao-afetiva');
  if (sit) return sit;
  const legacyEl = document.getElementById('f-estado-civil');
  if (legacyEl && legacyEl.value) return legacyEl.value;
  const nasc = (document.getElementById('f-nascimento') || {}).value || '';
  const age = computeAgeFromBirthDate(nasc);
  return (age !== null && age < 18) ? 'Menor de 18 anos' : '';
}

function refreshConditionalDocFields() {
  const etapa = (document.getElementById('f-etapa') || {}).value || '';
  const batizado = (document.getElementById('f-batizado') || {}).value || '';
  const eucaristia = (document.getElementById('f-eucaristia') || {}).value || '';
  const crismado = (document.getElementById('f-crismado') || {}).value || '';
  const estadoCivil = getCurrentEstadoCivilOrSituacao();

  const applicable = getApplicableDocKeys(etapa, batizado, eucaristia, estadoCivil, crismado);
  const grid = document.getElementById('docs-upload-grid');
  if (!grid) return;

  grid.innerHTML = applicable.map(key => {
    const def = DOC_TYPES_DEF.find(d => d.key === key);
    const reqBadge = def.requiredOnSubmit
      ? ''
      : '<span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-200 text-slate-700">Comprovante</span>';
    return `
      <div class="border ${def.requiredOnSubmit ? 'border-rose-200 bg-rose-50/30' : 'border-slate-200 bg-slate-50/70'} rounded-2xl p-4 space-y-2">
        <div class="flex items-start justify-between gap-2">
          <label for="file-doc-${key}" class="block text-xs font-bold ${def.requiredOnSubmit ? 'text-rose-900' : 'text-slate-900'}">${escapeHtml(def.label)}${def.requiredOnSubmit ? ' <span class="text-rose-600">*</span>' : ''}</label>
          ${reqBadge}
        </div>
        <p class="text-[11px] text-slate-600">${escapeHtml(def.help)}</p>
        <input type="file" id="file-doc-${key}" accept="application/pdf,image/jpeg,image/png,.pdf,.jpg,.jpeg,.png" class="block w-full text-xs text-slate-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-xl file:border-0 file:text-xs file:font-bold file:bg-slate-900 file:text-white hover:file:bg-slate-700 cursor-pointer">
        <p id="file-status-${key}" class="text-[11px] text-slate-500">Formatos aceitos: PDF, JPG ou PNG.</p>
      </div>
    `;
  }).join('');
}

// ============================================================================
// SUBMISSÃO DE NOVA INSCRIÇÃO (DEDUPLICAÇÃO + UPLOAD + MERGE CONSTRUTIVO)
// ============================================================================

function normalizeNameForKey(name) {
  return String(name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .trim();
}

function buildDedupeKey(semCpf, cpfCat, cpfResp, nome, nascimento, semestre) {
  const sem = String(semestre || '2027-1').replace(/[^a-zA-Z0-9\-]/g, '');
  if (!semCpf) {
    return `cpf_${cpfCat}_${sem}`;
  }
  const nNorm = normalizeNameForKey(nome).slice(0, 40);
  const dob = String(nascimento || '').replace(/\D/g, '');
  return `menor_${cpfResp}_${nNorm}_${dob}_${sem}`;
}

async function handleSubmitNovaInscricao(e) {
  e.preventDefault();
  hidePortalAlert();

  const liveState = resolveEffectivePortalStatus(portalConfig);
  portalConfig.aberta = (liveState.effectiveStatus === 'aberta');
  if (!portalConfig.aberta) {
    showPortalAlert('warning', liveState.effectiveStatus === 'aguardando_abertura'
      ? 'As inscrições ainda não foram abertas. Aguarde a data de abertura divulgada pela Paróquia.'
      : 'O período de novas inscrições está encerrado.');
    return;
  }

  const btn = document.getElementById('btn-submit-inscricao');
  const origHtml = btn.innerHTML;

  try {
    const semCpf = document.getElementById('f-sem-cpf').checked;
    const cpfCat = document.getElementById('f-cpf').value.replace(/\D/g, '');
    const cpfResp = document.getElementById('f-cpf-resp').value.replace(/\D/g, '');
    const nome = document.getElementById('f-nome').value.trim();
    const nascimento = document.getElementById('f-nascimento').value;
    const email = document.getElementById('f-email').value.trim().toLowerCase();
    const etapa = document.getElementById('f-etapa').value;
    const horario = document.getElementById('f-horario').value;

    if (!semCpf && !isValidCpf(cpfCat)) {
      showPortalAlert('error', 'CPF do catequizando inválido. Verifique os 11 dígitos ou marque a opção de criança sem CPF.');
      return;
    }
    if (semCpf && !isValidCpf(cpfResp)) {
      showPortalAlert('error', 'CPF do responsável inválido. Verifique os 11 dígitos.');
      return;
    }
    if (!etapa || !horario) {
      showPortalAlert('error', 'Selecione a etapa e o dia/horário desejado.');
      return;
    }

    const ageCheck = validateAgeForEtapa(etapa, nascimento);
    if (ageCheck.blocking) {
      showPortalAlert('error', '⚠️ ' + escapeHtml(ageCheck.message));
      return;
    }

    const cepDigits = ((document.getElementById('f-cep') || {}).value || '').replace(/\D/g, '');
    if (!isValidCep(cepDigits)) {
      showPortalAlert('error', 'Informe um CEP válido com 8 dígitos (ex: 71740-000).');
      return;
    }

    // Valida obrigatoriedade de Identificação, Comprovante de Residência e Comprovante de Pagamento (PIX) na inscrição
    const idFileInput = document.getElementById('file-doc-identificacao');
    const resFileInput = document.getElementById('file-doc-residencia');
    const pagFileInput = document.getElementById('file-doc-pagamento');
    const hasIdFile = Boolean(idFileInput && idFileInput.files && idFileInput.files[0]);
    const hasResFile = Boolean(resFileInput && resFileInput.files && resFileInput.files[0]);
    const hasPagFile = Boolean(pagFileInput && pagFileInput.files && pagFileInput.files[0]);
    if (!hasIdFile || !hasResFile || !hasPagFile) {
      showPortalAlert('error', '⚠️ Para concluir a inscrição, é obrigatório anexar o <strong>Documento de Identificação (RG, CNH ou Certidão de Nascimento)</strong>, o <strong>Comprovante de Residência</strong> e o <strong>Comprovante de Pagamento (PIX — R$ 150,00)</strong>.');
      return;
    }

    btn.disabled = true;
    btn.innerHTML = '⏳ Verificando duplicidade e enviando documentos...';

    const semestre = portalConfig.semestreAtivo || '2027-1';
    const dedupeKey = buildDedupeKey(semCpf, cpfCat, cpfResp, nome, nascimento, semestre);

    // 1. Validação de duplicidade no Firestore (ignora travas liberadas por cancelamento)
    const dedupeSnap = await publicDb.collection('inscricoes_dedupe').doc(dedupeKey).get();
    if (dedupeSnap.exists && (dedupeSnap.data() || {}).exists !== false) {
      const existing = dedupeSnap.data() || {};
      btn.disabled = false;
      btn.innerHTML = origHtml;
      showPortalAlert('warning', `
        <div class="space-y-2">
          <p class="font-bold">⚠️ Já existe uma inscrição registrada para este catequizando no semestre ${escapeHtml(semestre)}.</p>
          <p class="text-xs">Para evitar duplicidade, utilize o acesso de atualização com o e-mail cadastrado (${escapeHtml(existing.emailHint || 'cadastrado na inscrição')}) para editar dados ou enviar documentos pendentes.</p>
          <button type="button" onclick="goToUpdateWithEmail('${escapeHtml(email)}')" class="mt-1 px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold cursor-pointer">
            🔄 Acessar e atualizar minha inscrição →
          </button>
        </div>
      `);
      return;
    }

    // 2. Processa uploads de documentos via Google Apps Script PRIMEIRO
    // (evita reservar vaga em inscricoes_vagas antes de concluir os uploads — se a rede cair ou o usuário fechar a aba, nenhuma vaga fantasma é criada)
    const batizado = (document.getElementById('f-batizado') || {}).value || 'Não';
    const eucaristia = (document.getElementById('f-eucaristia') || {}).value || 'Não';
    const crismado = (document.getElementById('f-crismado') || {}).value || 'Não';
    const estadoCivil = getCurrentEstadoCivilOrSituacao();
    const applicableKeys = getApplicableDocKeys(etapa, batizado, eucaristia, estadoCivil, crismado);

    const documentos = {};
    const pendentes = [];

    for (const key of applicableKeys) {
      const input = document.getElementById('file-doc-' + key);
      const file = input && input.files && input.files[0] ? input.files[0] : null;
      if (file) {
        if (!portalConfig.appsScriptUrl) {
          throw new Error('O servidor de armazenamento (Google Apps Script) ainda não foi configurado pela Coordenação. Tente novamente mais tarde ou envie sem anexos.');
        }
        btn.innerHTML = `⏳ Enviando ${DOC_TYPES_DEF.find(d => d.key === key).label}...`;
        const uploaded = await uploadFileToAppsScript({
          file,
          mode: 'create',
          semestre,
          etapa,
          tipoDoc: key,
          nomeCatequizando: nome
        });
        documentos[key] = {
          obrigatorio: true,
          status: 'enviado',
          fileId: uploaded.fileId,
          fileName: uploaded.fileName,
          folderPath: uploaded.folderPath,
          mimeType: uploaded.mimeType,
          size: uploaded.size,
          uploadedAt: uploaded.uploadedAt,
          motivoReenvio: ''
        };
      } else {
        documentos[key] = {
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
        pendentes.push(key);
      }
    }

    // 3. Monta o dossiê base da inscrição com ID criptograficamente imprevisível
    const randSuffix = (typeof crypto !== 'undefined' && crypto.randomUUID)
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : (Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 10));
    const inscricaoId = `insc_${semestre.replace(/[^a-zA-Z0-9]/g, '')}_${Date.now()}_${randSuffix}`;
    const nowIso = new Date().toISOString();

    const age = computeAgeFromBirthDate(nascimento);
    const moraComVal = (age !== null && age < 18) ? getCheckedRadioValue('f-mora-com') : '';
    const moraComOutrosVal = (moraComVal === 'Outros') ? ((document.getElementById('f-mora-com-outros') || {}).value || '').trim() : '';
    const contatoPreferencialVal = (age !== null && age < 18) ? getCheckedRadioValue('f-contato-preferencial') : '';
    const situacaoAfetivaVal = (age !== null && age >= 18) ? getCheckedRadioValue('f-situacao-afetiva') : '';
    const noivoPrevisaoVal = (situacaoAfetivaVal === 'Noivo(a)') ? ((document.getElementById('f-noivo-previsao') || {}).value || '') : '';
    const noivoEpvmVal = (situacaoAfetivaVal === 'Noivo(a)') ? getCheckedRadioValue('f-noivo-epvm') : '';
    const casamentoOutraIgrejaVal = situacaoAfetivaVal.startsWith('Casado(a) só no Civil') ? ((document.getElementById('f-casamento-outra-igreja') || {}).value || '').trim() : '';
    const casouAntesVal = (age !== null && age >= 18) ? getCheckedRadioValue('f-casou-antes-religioso') : '';
    const casouAntesQualIgrejaVal = (casouAntesVal === 'Sim, em outra Igreja') ? ((document.getElementById('f-casou-antes-qual-igreja') || {}).value || '').trim() : '';
    const vinculoAnteriorVal = casouAntesVal.startsWith('Sim') ? getCheckedRadioValue('f-vinculo-anterior') : '';
    const batismoQualIgrejaVal = (batizado === 'Sim, em outra Igreja') ? ((document.getElementById('f-batismo-qual-igreja') || {}).value || '').trim() : '';

    const baseRecord = {
      id: inscricaoId,
      semestre,
      dedupeKey,
      lgpdAceito: true,
      lgpdAceitoEm: nowIso,
      termoIvcAceito: true,
      termoIvcAceitoEm: nowIso,
      etapa,
      horario,
      nome,
      semCpfProprio: semCpf,
      cpf: semCpf ? '' : cpfCat,
      cpfResponsavel: semCpf ? cpfResp : '',
      dataNascimento: nascimento,
      sexo: (document.getElementById('f-sexo') || {}).value || '',
      estadoCivil,
      situacaoAfetiva: situacaoAfetivaVal,
      noivoPrevisao: noivoPrevisaoVal,
      noivoEpvm: noivoEpvmVal,
      casamentoOutraIgreja: casamentoOutraIgrejaVal,
      casouAntesReligioso: casouAntesVal,
      casouAntesQualIgreja: casouAntesQualIgrejaVal,
      vinculoAnterior: vinculoAnteriorVal,
      moraCom: moraComVal,
      moraComOutros: moraComOutrosVal,
      contatoPreferencial: contatoPreferencialVal,
      email,
      telefone: ((document.getElementById('f-telefone') || {}).value || '').trim(),
      cep: cepDigits.replace(/(\d{5})(\d{3})/, '$1-$2'),
      endereco: ((document.getElementById('f-endereco') || {}).value || '').trim(),
      dizimista: (document.getElementById('f-dizimista') || {}).value || 'Não',
      nomeMae: ((document.getElementById('f-mae-nome') || {}).value || '').trim(),
      telefoneMae: ((document.getElementById('f-mae-tel') || {}).value || '').trim(),
      nomePai: ((document.getElementById('f-pai-nome') || {}).value || '').trim(),
      telefonePai: ((document.getElementById('f-pai-tel') || {}).value || '').trim(),
      batizado,
      batismoQualIgreja: batismoQualIgrejaVal,
      primeiraEucaristia: eucaristia,
      crismado,
      observacoes: ((document.getElementById('f-obs') || {}).value || '').trim(),
      documentos,
      pendenciasCount: pendentes.length,
      pendentesKeys: pendentes,
      statusGeral: pendentes.length > 0 ? 'pendente_docs' : 'aguardando_conferencia',
      createdAt: nowIso,
      updatedAt: nowIso
    };

    // 4. Transação atômica ÚNICA no Firestore: reserva vaga + grava inscrição + índice familiar + trava de duplicidade
    // (ou grava tudo junto, ou não grava nada — impossível criar vaga fantasma)
    btn.innerHTML = '⏳ Finalizando alocação na sala...';
    const emailHash = await computeEmailHash(email);
    const stageObj = (portalConfig.etapasConfig || []).find(e => e.etapa === etapa);
    const slot = stageObj && (stageObj.horarios || []).find(h => h.horario === horario);
    const totalCap = slot ? getHorarioTotalCapacity(slot) : 0;
    const horarioKey = buildHorarioVagaKey(etapa, horario);
    const turmasSlot = (slot && slot.turmas) ? slot.turmas : [];

    let txResult;
    try {
      txResult = await publicDb.runTransaction(async tx => {
        const dedupeRef = publicDb.collection('inscricoes_dedupe').doc(dedupeKey);
        const inscRef = publicDb.collection('inscricoes_publicas').doc(inscricaoId);
        const familiaRef = publicDb.collection('inscricoes_familias').doc(emailHash);
        const horarioRef = publicDb.collection('inscricoes_vagas').doc(horarioKey);

        // Todas as leituras (tx.get) antes de qualquer escrita
        const dedupeTxSnap = await tx.get(dedupeRef);
        if (dedupeTxSnap.exists && (dedupeTxSnap.data() || {}).exists !== false) {
          const dupErr = new Error('DUPLICATE_ENROLLMENT');
          dupErr.isDuplicateError = true;
          dupErr.existing = dedupeTxSnap.data() || {};
          throw dupErr;
        }

        let txAlloc;
        let nextHorarioOcc = null;

        if (!slot) {
          txAlloc = { listaEspera: true, alocacaoPendente: false, turma: 'Lista de Espera', sala: 'Aguardando vaga', turmaKey: '' };
        } else {
          const horarioSnap = await tx.get(horarioRef);
          const horarioOcc = horarioSnap.exists ? Number((horarioSnap.data() || {}).ocupadas || 0) : 0;
          let legacyOcc = 0;
          for (const t of turmasSlot) {
            const legacyKey = `${etapa}__${t.turma}`;
            const legacySnap = await tx.get(publicDb.collection('inscricoes_vagas').doc(legacyKey));
            if (legacySnap.exists) {
              legacyOcc += Number((legacySnap.data() || {}).ocupadas || 0);
            }
          }
          const totalOcc = horarioOcc + legacyOcc;
          if (totalOcc >= totalCap) {
            txAlloc = { listaEspera: true, alocacaoPendente: false, turma: 'Lista de Espera', sala: 'Aguardando vaga', turmaKey: '' };
          } else {
            nextHorarioOcc = horarioOcc + 1;
            txAlloc = {
              listaEspera: false,
              alocacaoPendente: true,
              turma: 'A definir pela Coordenação',
              sala: 'A definir',
              catequistas: '',
              capacidade: totalCap,
              ocupadas: totalOcc + 1,
              turmaKey: horarioKey
            };
          }
        }

        const finalRecord = Object.assign({}, baseRecord, {
          turma: txAlloc.turma,
          sala: txAlloc.sala,
          turmaKey: txAlloc.turmaKey || '',
          alocacaoPendente: Boolean(txAlloc.alocacaoPendente),
          listaEspera: Boolean(txAlloc.listaEspera)
        });

        // Escritas atômicas conjuntas
        if (nextHorarioOcc !== null) {
          tx.set(horarioRef, {
            etapa,
            horario,
            turma: 'Por Horário (Coordenação)',
            ocupadas: nextHorarioOcc,
            capacidadeTotal: totalCap,
            updatedAt: nowIso
          }, { merge: true });
        }
        tx.set(inscRef, finalRecord);
        tx.set(familiaRef, {
          inscricaoIds: firebase.firestore.FieldValue.arrayUnion(inscricaoId),
          updatedAt: nowIso
        }, { merge: true });
        tx.set(dedupeRef, {
          exists: true,
          inscricaoId,
          semestre,
          emailHint: maskEmail(email),
          createdAt: nowIso
        });

        return { alloc: txAlloc, record: finalRecord, nextHorarioOcc };
      });
    } catch (txErr) {
      if (txErr && txErr.isDuplicateError) {
        const existing = txErr.existing || {};
        btn.disabled = false;
        btn.innerHTML = origHtml;
        showPortalAlert('warning', `
          <div class="space-y-2">
            <p class="font-bold">⚠️ Já existe uma inscrição registrada para este catequizando no semestre ${escapeHtml(semestre)}.</p>
            <p class="text-xs">Para evitar duplicidade, utilize o acesso de atualização com o e-mail cadastrado (${escapeHtml(existing.emailHint || 'cadastrado na inscrição')}) para editar dados ou enviar documentos pendentes.</p>
            <button type="button" onclick="goToUpdateWithEmail('${escapeHtml(email)}')" class="mt-1 px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold cursor-pointer">
              🔄 Acessar e atualizar minha inscrição →
            </button>
          </div>
        `);
        return;
      }
      throw txErr;
    }

    const alloc = txResult.alloc;
    const record = txResult.record;
    if (txResult.nextHorarioOcc !== null) {
      turmaCountsMap[horarioKey] = txResult.nextHorarioOcc;
    }

    if (!alloc.listaEspera && !alloc.alocacaoPendente && alloc.turmaKey) {
      // Vaga já reservada atomicamente em reserveBalancedSlotTransaction;
      // tenta merge construtivo imediato caso haja sessão autenticada e turma já definida
      try {
        await constructiveMergeIntoTurmaAlunos(alloc.turmaKey, record);
      } catch (mergeErr) {
        console.info('Sincronização em turma_alunos será efetivada pelo painel autenticado:', mergeErr.code || mergeErr.message);
      }
    }

    // 6. Emite notificação interna de pendência (se houver documentos faltantes)
    if (pendentes.length > 0) {
      await publicDb.collection('doc_notifications').add({
        tipo: 'pendencia_inscricao',
        inscricaoId,
        semestre,
        etapa,
        turma: alloc.turma,
        turmaKey: alloc.turmaKey || '',
        catequizandoNome: nome,
        pendentesKeys: pendentes,
        pendenciasCount: pendentes.length,
        mensagem: `Nova inscrição de ${nome} (${etapa} • ${alloc.turma}) com ${pendentes.length} documento(s) pendente(s).`,
        lidaPor: [],
        createdAt: nowIso
      });
    }

    // 7. Envia e-mail de confirmação com Etapa e Dia/Horário (turma e sala só no encerramento das inscrições)
    if (portalConfig.appsScriptUrl) {
      callAppsScript({
        action: 'send_confirmation_email',
        email,
        nomeCatequizando: nome,
        etapa,
        horario,
        semestre,
        pendentes
      }).catch(err => console.warn('Aviso ao enviar e-mail de confirmação:', err));
    }

    // 8. Exibe tela de sucesso
    renderSuccessScreen(record, pendentes);
  } catch (err) {
    console.error('Erro na inscrição:', err);
    showPortalAlert('error', `❌ Erro ao concluir inscrição: ${escapeHtml(err.message || 'Tente novamente.')}`);
  } finally {
    btn.disabled = false;
    btn.innerHTML = origHtml;
  }
}

async function constructiveMergeIntoTurmaAlunos(turmaKey, record) {
  const ref = publicDb.collection('turma_alunos').doc(turmaKey);
  await publicDb.runTransaction(async tx => {
    const snap = await tx.get(ref);
    const existingData = snap.exists ? snap.data() : { etapa: record.etapa, turma: record.turma, alunos: [] };
    const alunos = Array.isArray(existingData.alunos) ? [...existingData.alunos] : [];

    // Garante que não duplica dentro da turma
    const alreadyExists = alunos.some(a => a.inscricaoId === record.id || (record.cpf && a.cpf && String(a.cpf).replace(/\D/g, '') === record.cpf));
    if (!alreadyExists) {
      alunos.push({
        id: record.id,
        inscricaoId: record.id,
        nome: record.nome,
        cpf: record.cpf || record.cpfResponsavel || '',
        dataNascimento: record.dataNascimento,
        contato: record.telefone,
        email: record.email,
        endereco: record.endereco,
        estadoCivil: record.estadoCivil,
        batizado: record.batizado,
        primeiraEucaristia: record.primeiraEucaristia,
        docIdentificacao: record.documentos.identificacao && record.documentos.identificacao.status !== 'pendente' ? 'Sim' : 'Pendente',
        comprovanteBatismo: record.documentos.batismo ? (record.documentos.batismo.status !== 'pendente' ? 'Sim' : 'Pendente') : 'Não se aplica',
        comprovanteEucaristia: record.documentos.eucaristia ? (record.documentos.eucaristia.status !== 'pendente' ? 'Sim' : 'Pendente') : 'Não se aplica',
        comprovanteMatrimonio: record.documentos.casamento ? (record.documentos.casamento.status !== 'pendente' ? 'Sim' : 'Pendente') : 'Não se aplica',
        comprovantePagamento: record.documentos.pagamento && record.documentos.pagamento.status !== 'pendente' ? 'Sim' : 'Pendente',
        observacoes: record.observacoes || '',
        statusAprovacao: record.pendenciasCount === 0 ? 'Aguardando Conferência' : 'Documentação Pendente',
        origemInscricao: 'portal_publico',
        semestre: record.semestre
      });
    }

    tx.set(ref, {
      etapa: existingData.etapa || record.etapa,
      turma: existingData.turma || record.turma,
      alunos,
      updatedAt: new Date().toISOString()
    }, { merge: true });
  });
}

function renderSuccessScreen(record, pendentes) {
  document.getElementById('form-nova-inscricao').classList.add('hidden');
  const sec = document.getElementById('section-sucesso-inscricao');
  sec.classList.remove('hidden');

  document.getElementById('sucesso-subtitulo').textContent =
    `Protocolo ${record.id} • Enviamos uma cópia para ${record.email}`;

  document.getElementById('sucesso-detalhes-box').innerHTML = `
    <div><strong>Catequizando:</strong> ${escapeHtml(record.nome)}</div>
    <div><strong>Semestre:</strong> ${escapeHtml(record.semestre)}</div>
    <div><strong>Etapa:</strong> ${escapeHtml(record.etapa)}</div>
    <div><strong>Dia / Horário:</strong> ${escapeHtml(record.horario)}</div>
    <div class="pt-2 text-xs text-slate-600 border-t border-slate-200 mt-2">
      📌 ${record.listaEspera
        ? 'Sua inscrição foi registrada na <strong>Lista de Espera</strong>. Avisaremos por e-mail assim que houver vaga.'
        : 'A <strong>turma</strong> e a <strong>sala</strong> definitivas serão enviadas por e-mail pela Coordenação ao encerrar o período de inscrições.'}
    </div>
  `;

  const pendBox = document.getElementById('sucesso-pendencias-box');
  if (pendentes.length > 0) {
    const pagamentoPendente = pendentes.includes('pagamento');
    pendBox.classList.remove('hidden');
    pendBox.innerHTML = `
      <p class="font-bold mb-1.5">⚠️ Documentos pendentes (${pendentes.length}):</p>
      <ul class="list-disc pl-5 space-y-1">
        ${pendentes.map(k => `<li>${escapeHtml((DOC_TYPES_DEF.find(d => d.key === k) || {}).label || k)}</li>`).join('')}
      </ul>
      <p class="mt-2">Você pode enviar esses documentos depois clicando em <strong>"Já fiz inscrição — Atualizar Dados / Documentos"</strong> usando seu e-mail.</p>
      ${pagamentoPendente ? `<div class="mt-3">${buildPixCardHtml({ nomeCatequizando: record.nome })}</div>` : ''}
    `;
  } else {
    pendBox.classList.add('hidden');
  }

  sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function resetFormForAnotherChild() {
  document.getElementById('form-nova-inscricao').reset();
  toggleSemCpfMode();
  onNascimentoChange();
  refreshConditionalDocFields();
  currentWizardStep = 3;
  switchPortalMode('nova');
}

function goToUpdateWithEmail(email) {
  switchPortalMode('atualizar');
  if (email) {
    document.getElementById('upd-email-input').value = email;
  }
}

// ============================================================================
// MODO 2: PORTAL DA FAMÍLIA (OTP POR E-MAIL + EDIÇÃO + ENVIO DE PENDÊNCIAS)
// ============================================================================

async function handleRequestFamilyOtp() {
  hidePortalAlert();
  const email = document.getElementById('upd-email-input').value.trim().toLowerCase();
  if (!email || !email.includes('@')) {
    showPortalAlert('error', 'Informe um e-mail válido.');
    return;
  }
  if (!portalConfig.appsScriptUrl) {
    showPortalAlert('error', 'Serviço de e-mail/OTP ainda não configurado pela Coordenação.');
    return;
  }

  const btn = document.getElementById('btn-send-otp');
  btn.disabled = true;
  btn.textContent = '⏳ Enviando código...';

  try {
    const res = await callAppsScript({ action: 'send_otp', email });
    if (!res.ok) throw new Error(res.error || 'Falha ao enviar código.');
    familySession.email = email;
    document.getElementById('otp-sent-email-label').textContent = email;
    document.getElementById('otp-step-2').classList.remove('hidden');
  } catch (err) {
    showPortalAlert('error', escapeHtml(err.message));
  } finally {
    btn.disabled = false;
    btn.textContent = '✉️ Enviar Código de Verificação';
  }
}

async function handleVerifyFamilyOtp() {
  hidePortalAlert();
  const code = document.getElementById('upd-otp-code').value.replace(/\D/g, '').trim();
  if (code.length !== 6) {
    showPortalAlert('error', 'Digite os 6 dígitos do código recebido no e-mail.');
    return;
  }

  const btn = document.getElementById('btn-verify-otp');
  btn.disabled = true;
  btn.textContent = '⏳ Validando...';

  try {
    const res = await callAppsScript({ action: 'verify_otp', email: familySession.email, code });
    if (!res.ok) throw new Error(res.error || 'Código inválido.');
    familySession.sessionToken = res.sessionToken;
    await loadFamilyRecords();
  } catch (err) {
    showPortalAlert('error', escapeHtml(err.message));
  } finally {
    btn.disabled = false;
    btn.textContent = '🔓 Validar e Entrar';
  }
}

async function computeEmailHash(email) {
  const clean = String(email || '').toLowerCase().trim();
  if (typeof crypto !== 'undefined' && crypto.subtle && typeof TextEncoder !== 'undefined') {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(clean));
    return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
  }
  // Fallback determinístico em ambientes sem WebCrypto
  let h = 2166136261;
  for (let i = 0; i < clean.length; i++) {
    h ^= clean.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return 'h_' + (h >>> 0).toString(16);
}

async function loadFamilyRecords() {
  familySession.records = [];
  const emailHash = await computeEmailHash(familySession.email);
  const idxSnap = await publicDb.collection('inscricoes_familias').doc(emailHash).get();
  if (idxSnap.exists) {
    const ids = Array.isArray((idxSnap.data() || {}).inscricaoIds) ? idxSnap.data().inscricaoIds : [];
    for (const id of ids) {
      const docSnap = await publicDb.collection('inscricoes_publicas').doc(id).get();
      if (docSnap.exists) {
        const d = docSnap.data() || {};
        if (String(d.email || '').toLowerCase().trim() === familySession.email) {
          familySession.records.push(Object.assign({ id: docSnap.id }, d));
        }
      }
    }
  }
  familySession.records.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

  document.getElementById('family-auth-card').classList.add('hidden');
  document.getElementById('family-records-panel').classList.remove('hidden');
  document.getElementById('family-logged-email').textContent = familySession.email;

  const listEl = document.getElementById('family-records-list');
  if (!familySession.records.length) {
    listEl.innerHTML = `
      <div class="bg-white rounded-3xl border border-slate-200 p-6 text-center text-sm text-slate-600">
        Nenhuma inscrição encontrada para o e-mail <strong>${escapeHtml(familySession.email)}</strong>.
      </div>
    `;
    return;
  }

  listEl.innerHTML = familySession.records.map(rec => {
    const isCancelada = rec.statusGeral === 'cancelada';
    const docs = rec.documentos || {};
    const keys = Object.keys(docs);
    const pendCount = keys.filter(k => docs[k].status === 'pendente' || docs[k].status === 'reenvio_solicitado').length;
    const badgeClass = isCancelada
      ? 'bg-rose-100 text-rose-800 border-rose-300'
      : (pendCount > 0 ? 'bg-amber-100 text-amber-800 border-amber-300' : 'bg-emerald-100 text-emerald-800 border-emerald-300');
    const badgeText = isCancelada
      ? '🚫 Cancelada'
      : (pendCount > 0 ? `⚠️ ${pendCount} pendência(s)` : '✅ Documentação enviada');

    return `
      <div class="bg-white rounded-3xl border border-slate-200 p-5 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${isCancelada ? 'opacity-70' : ''}">
        <div class="space-y-1">
          <div class="flex flex-wrap items-center gap-2">
            <h3 class="text-base font-bold text-slate-900">${escapeHtml(rec.nome)}</h3>
            <span class="text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${badgeClass}">${badgeText}</span>
          </div>
          <p class="text-xs text-slate-600">
            <strong>${escapeHtml(rec.etapa)}</strong> • ${escapeHtml(rec.turma)} (${escapeHtml(rec.sala || 'Sala a definir')}) • Semestre ${escapeHtml(rec.semestre)}
          </p>
          <p class="text-[11px] text-slate-500">${escapeHtml(rec.horario || '')}</p>
        </div>
        ${isCancelada
          ? `<span class="text-xs font-semibold text-rose-700">Inscrição cancelada</span>`
          : `<button type="button" onclick="openFamilyEditor('${escapeHtml(rec.id)}')" class="px-4 py-2.5 rounded-xl bg-slate-900 text-white text-xs font-bold hover:bg-slate-800 transition cursor-pointer shrink-0">✏️ Atualizar Dados / Documentos</button>`
        }
      </div>
    `;
  }).join('');
}

function openFamilyEditor(inscricaoId) {
  const rec = familySession.records.find(r => r.id === inscricaoId);
  if (!rec) return;
  familySession.editingId = inscricaoId;

  document.getElementById('family-records-panel').classList.add('hidden');
  document.getElementById('family-editor-panel').classList.remove('hidden');

  document.getElementById('editor-student-title').textContent = rec.nome;
  document.getElementById('editor-student-meta').textContent = `${rec.etapa} • ${rec.turma} • Semestre ${rec.semestre}`;
  document.getElementById('ed-telefone').value = rec.telefone || '';
  document.getElementById('ed-estado-civil').value = rec.estadoCivil || 'Solteiro(a)';
  if (document.getElementById('ed-cep')) document.getElementById('ed-cep').value = rec.cep || '';
  document.getElementById('ed-endereco').value = rec.endereco || '';
  document.getElementById('ed-mae-tel').value = rec.telefoneMae || '';
  document.getElementById('ed-pai-tel').value = rec.telefonePai || '';
  document.getElementById('ed-obs').value = rec.observacoes || '';

  renderFamilyEditorDocs(rec);
}

function renderFamilyEditorDocs(rec) {
  const container = document.getElementById('family-editor-docs-list');
  const pixBox = document.getElementById('family-editor-pix-box');
  const docs = rec.documentos || {};
  const keys = Object.keys(docs);

  if (pixBox) {
    const pagDoc = docs.pagamento;
    if (pagDoc && (pagDoc.status === 'pendente' || pagDoc.status === 'reenvio_solicitado')) {
      pixBox.innerHTML = buildPixCardHtml({ nomeCatequizando: rec.nome });
      pixBox.classList.remove('hidden');
    } else {
      pixBox.innerHTML = '';
      pixBox.classList.add('hidden');
    }
  }

  container.innerHTML = keys.map(key => {
    const d = docs[key] || {};
    const def = DOC_TYPES_DEF.find(x => x.key === key) || { label: key };
    const statusMap = {
      pendente: { label: 'Pendente', cls: 'bg-amber-100 text-amber-800' },
      enviado: { label: 'Enviado (aguardando conferência)', cls: 'bg-blue-100 text-blue-800' },
      aprovado: { label: 'Aprovado pela Secretaria', cls: 'bg-emerald-100 text-emerald-800' },
      reenvio_solicitado: { label: 'Reenvio Solicitado', cls: 'bg-rose-100 text-rose-800' }
    };
    const st = statusMap[d.status] || statusMap.pendente;
    const canUpload = d.status !== 'aprovado';

    return `
      <div class="border border-slate-200 rounded-2xl p-4 bg-slate-50 space-y-2.5">
        <div class="flex items-start justify-between gap-2">
          <span class="text-xs font-bold text-slate-900">${escapeHtml(def.label)}</span>
          <span class="text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 ${st.cls}">${st.label}</span>
        </div>
        ${d.status === 'reenvio_solicitado' && d.motivoReenvio ? `
          <div class="text-[11px] bg-rose-50 border border-rose-200 text-rose-800 rounded-xl p-2">
            <strong>Motivo:</strong> ${escapeHtml(d.motivoReenvio)}
          </div>
        ` : ''}
        ${canUpload ? `
          <div class="flex items-center gap-2">
            <input type="file" id="ed-file-${key}" accept="application/pdf,image/jpeg,image/png,.pdf,.jpg,.jpeg,.png" class="block w-full text-[11px] text-slate-600">
            <button type="button" onclick="handleFamilyUploadDoc('${escapeHtml(rec.id)}', '${key}')" class="px-3 py-1.5 rounded-xl bg-slate-900 text-white text-[11px] font-bold hover:bg-slate-700 cursor-pointer shrink-0">
              📤 Enviar
            </button>
          </div>
        ` : `<p class="text-[11px] text-emerald-700 font-medium">✅ Documento conferido e aprovado.</p>`}
      </div>
    `;
  }).join('');
}

async function handleSaveFamilyRegistrationData() {
  hidePortalAlert();
  const rec = familySession.records.find(r => r.id === familySession.editingId);
  if (!rec) return;

  const btn = document.getElementById('btn-save-family-data');
  btn.disabled = true;
  btn.textContent = '⏳ Salvando...';

  try {
    const updates = {
      telefone: document.getElementById('ed-telefone').value.trim(),
      estadoCivil: document.getElementById('ed-estado-civil').value,
      cep: ((document.getElementById('ed-cep') || {}).value || '').trim(),
      endereco: document.getElementById('ed-endereco').value.trim(),
      telefoneMae: document.getElementById('ed-mae-tel').value.trim(),
      telefonePai: document.getElementById('ed-pai-tel').value.trim(),
      observacoes: document.getElementById('ed-obs').value.trim(),
      updatedAt: new Date().toISOString()
    };
    await publicDb.collection('inscricoes_publicas').doc(rec.id).update(updates);
    Object.assign(rec, updates);
    showPortalAlert('success', '✅ Dados cadastrais atualizados com sucesso!');
  } catch (err) {
    showPortalAlert('error', 'Erro ao atualizar dados: ' + escapeHtml(err.message));
  } finally {
    btn.disabled = false;
    btn.textContent = '💾 Salvar Dados Cadastrais';
  }
}

async function handleFamilyUploadDoc(inscricaoId, docKey) {
  hidePortalAlert();
  const rec = familySession.records.find(r => r.id === inscricaoId);
  if (!rec) return;
  const input = document.getElementById('ed-file-' + docKey);
  const file = input && input.files && input.files[0] ? input.files[0] : null;
  if (!file) {
    showPortalAlert('warning', 'Selecione um arquivo PDF ou foto antes de clicar em Enviar.');
    return;
  }

  try {
    showPortalAlert('warning', '⏳ Enviando documento com segurança para o Google Drive...');
    const prevFileId = rec.documentos && rec.documentos[docKey] ? rec.documentos[docKey].fileId : '';
    const uploaded = await uploadFileToAppsScript({
      file,
      mode: 'update',
      email: familySession.email,
      sessionToken: familySession.sessionToken,
      semestre: rec.semestre,
      etapa: rec.etapa,
      tipoDoc: docKey,
      nomeCatequizando: rec.nome,
      previousFileId: prevFileId
    });

    const newDocs = Object.assign({}, rec.documentos || {});
    newDocs[docKey] = {
      obrigatorio: true,
      status: 'enviado',
      fileId: uploaded.fileId,
      fileName: uploaded.fileName,
      folderPath: uploaded.folderPath,
      mimeType: uploaded.mimeType,
      size: uploaded.size,
      uploadedAt: uploaded.uploadedAt,
      motivoReenvio: ''
    };

    const pendentes = Object.keys(newDocs).filter(k => newDocs[k].status === 'pendente' || newDocs[k].status === 'reenvio_solicitado');
    const nowIso = new Date().toISOString();

    await publicDb.collection('inscricoes_publicas').doc(rec.id).update({
      documentos: newDocs,
      pendenciasCount: pendentes.length,
      pendentesKeys: pendentes,
      statusGeral: pendentes.length > 0 ? 'pendente_docs' : 'aguardando_conferencia',
      updatedAt: nowIso
    });

    rec.documentos = newDocs;
    rec.pendenciasCount = pendentes.length;
    rec.pendentesKeys = pendentes;

    renderFamilyEditorDocs(rec);
    showPortalAlert('success', '✅ Documento enviado com sucesso! Agora ele aguarda conferência da Secretaria.');
  } catch (err) {
    showPortalAlert('error', '❌ Erro ao enviar documento: ' + escapeHtml(err.message));
  }
}

async function handleCancelFamilyInscricao() {
  hidePortalAlert();
  const rec = familySession.records.find(r => r.id === familySession.editingId);
  if (!rec || rec.statusGeral === 'cancelada') return;

  if (!confirm(`Tem certeza que deseja cancelar a inscrição de ${rec.nome} (${rec.etapa} • ${rec.turma})? A vaga será liberada e os documentos anexados serão removidos.`)) {
    return;
  }
  const motivo = (prompt('Motivo do cancelamento (opcional):', 'Desistência / mudança de horário') || 'Solicitado pela família').trim();

  const btn = document.getElementById('btn-cancel-family-inscricao');
  if (btn) { btn.disabled = true; btn.textContent = '⏳ Cancelando...'; }

  try {
    const fileIds = Object.values(rec.documentos || {}).map(d => d && d.fileId).filter(Boolean);
    if (portalConfig.appsScriptUrl && (fileIds.length > 0 || familySession.email)) {
      await callAppsScript({
        action: 'public_cancel_documents',
        email: familySession.email,
        sessionToken: familySession.sessionToken,
        nomeCatequizando: rec.nome,
        motivo,
        fileIds
      });
    }

    const nowIso = new Date().toISOString();
    const clearedDocs = {};
    Object.keys(rec.documentos || {}).forEach(k => {
      clearedDocs[k] = Object.assign({}, rec.documentos[k], { fileId: '', status: 'cancelado' });
    });

    // Transação atômica ÚNICA de cancelamento: marca inscrição cancelada + libera trava + decrementa vaga (idempotente)
    await publicDb.runTransaction(async tx => {
      const inscRef = publicDb.collection('inscricoes_publicas').doc(rec.id);
      const inscSnap = await tx.get(inscRef);
      if (!inscSnap.exists) return;
      const curInsc = inscSnap.data() || {};
      if (curInsc.statusGeral === 'cancelada') return; // Evita decrementar 2x em duplo clique

      const wasWaitlist = Boolean(curInsc.listaEspera);
      const activeTurmaKey = curInsc.turmaKey || rec.turmaKey || '';
      const activeDedupeKey = curInsc.dedupeKey || rec.dedupeKey || '';
      const vagaRef = (!wasWaitlist && activeTurmaKey)
        ? publicDb.collection('inscricoes_vagas').doc(activeTurmaKey)
        : null;
      const vSnap = vagaRef ? await tx.get(vagaRef) : null;

      tx.update(inscRef, {
        statusGeral: 'cancelada',
        canceladaEm: nowIso,
        canceladaPor: 'familia:' + familySession.email,
        motivoCancelamento: motivo,
        pendenciasCount: 0,
        pendentesKeys: [],
        documentos: clearedDocs,
        updatedAt: nowIso
      });

      if (activeDedupeKey) {
        tx.set(publicDb.collection('inscricoes_dedupe').doc(activeDedupeKey), {
          exists: false,
          cancelledAt: nowIso,
          inscricaoId: rec.id
        }, { merge: true });
      }

      if (vagaRef) {
        const cur = (vSnap && vSnap.exists) ? Number((vSnap.data() || {}).ocupadas || 0) : 0;
        tx.set(vagaRef, { ocupadas: Math.max(0, cur - 1), updatedAt: nowIso }, { merge: true });
      }
    });

    // Emite alerta para a equipe pastoral
    await publicDb.collection('doc_notifications').add({
      tipo: 'inscricao_cancelada',
      inscricaoId: rec.id,
      semestre: rec.semestre || '',
      etapa: rec.etapa || '',
      turma: rec.turma || '',
      turmaKey: rec.turmaKey || '',
      catequizandoNome: rec.nome,
      mensagem: `Inscrição de ${rec.nome} (${rec.etapa} • ${rec.turma}) cancelada pela família. Motivo: ${motivo}`,
      lidaPor: [],
      createdAt: nowIso
    });

    rec.statusGeral = 'cancelada';
    closeFamilyEditor();
    showPortalAlert('success', '✅ Inscrição cancelada com sucesso. A vaga foi liberada e você poderá realizar uma nova inscrição quando desejar.');
  } catch (err) {
    showPortalAlert('error', '❌ Erro ao cancelar inscrição: ' + escapeHtml(err.message));
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '🚫 Cancelar Inscrição'; }
  }
}

function closeFamilyEditor() {
  document.getElementById('family-editor-panel').classList.add('hidden');
  document.getElementById('family-records-panel').classList.remove('hidden');
  loadFamilyRecords();
}

function logoutFamilyPortal() {
  familySession = { email: '', sessionToken: '', records: [], editingId: null };
  document.getElementById('family-records-panel').classList.add('hidden');
  document.getElementById('family-editor-panel').classList.add('hidden');
  document.getElementById('family-auth-card').classList.remove('hidden');
  document.getElementById('otp-step-2').classList.add('hidden');
  document.getElementById('upd-otp-code').value = '';
}

// ============================================================================
// COMUNICAÇÃO COM GOOGLE APPS SCRIPT + LEITURA DE ARQUIVO BASE64
// ============================================================================

async function callAppsScript(payload) {
  if (!portalConfig.appsScriptUrl) {
    throw new Error('URL do proxy Google Apps Script não configurada.');
  }
  const resp = await fetch(portalConfig.appsScriptUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(payload)
  });
  const text = await resp.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch (e) {
    throw new Error('Resposta inválida do servidor Google Apps Script.');
  }
  return json;
}

function readFileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const fileNameLower = String(file.name || '').toLowerCase();
    const mimeLower = String(file.type || '').toLowerCase();
    if (mimeLower === 'image/webp' || fileNameLower.endsWith('.webp')) {
      reject(new Error('Arquivos no formato WEBP não são aceitos. Envie em PDF, JPG ou PNG.'));
      return;
    }
    const allowedMimes = ['application/pdf', 'image/jpeg', 'image/jpg', 'image/png'];
    const allowedExts = ['.pdf', '.jpg', '.jpeg', '.png'];
    const hasAllowedMime = allowedMimes.includes(mimeLower);
    const hasAllowedExt = allowedExts.some(ext => fileNameLower.endsWith(ext));
    if (!hasAllowedMime && !hasAllowedExt) {
      reject(new Error('Formato de arquivo não permitido. Envie apenas PDF, JPG ou PNG.'));
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      reject(new Error('O arquivo excede o limite de 10 MB. Reduza o tamanho ou tire uma foto com menor resolução.'));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Falha ao ler arquivo selecionado.'));
    reader.readAsDataURL(file);
  });
}

// Compressão automática no navegador para fotos JPG/PNG maiores que 3 MB (reduz tempo de upload no 4G)
async function compressImageIfNeeded(file) {
  const mimeLower = String(file.type || '').toLowerCase();
  const isCompressibleImg = (mimeLower === 'image/jpeg' || mimeLower === 'image/jpg' || mimeLower === 'image/png');
  const thresholdBytes = 3 * 1024 * 1024;
  if (!isCompressibleImg || file.size <= thresholdBytes || typeof createImageBitmap !== 'function' || typeof document === 'undefined') {
    return file;
  }
  try {
    const bitmap = await createImageBitmap(file);
    const maxDim = 2000;
    let w = bitmap.width;
    let h = bitmap.height;
    if (w > maxDim || h > maxDim) {
      const ratio = Math.min(maxDim / w, maxDim / h);
      w = Math.round(w * ratio);
      h = Math.round(h * ratio);
    }
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bitmap, 0, 0, w, h);
    const compressedBlob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.82));
    if (compressedBlob && compressedBlob.size < file.size) {
      return new File([compressedBlob], file.name.replace(/\.png$/i, '.jpg'), { type: 'image/jpeg' });
    }
  } catch (e) {
    console.warn('Compressão opcional ignorada, usando arquivo original:', e);
  }
  return file;
}

async function uploadFileToAppsScript(opts) {
  const preparedFile = await compressImageIfNeeded(opts.file);
  const base64 = await readFileAsBase64(preparedFile);
  const res = await callAppsScript({
    action: 'public_upload_document',
    mode: opts.mode || 'create',
    email: opts.email || '',
    sessionToken: opts.sessionToken || '',
    semestre: opts.semestre,
    etapa: opts.etapa,
    tipoDoc: opts.tipoDoc,
    nomeCatequizando: opts.nomeCatequizando,
    previousFileId: opts.previousFileId || '',
    originalFileName: preparedFile.name,
    mimeType: preparedFile.type || 'application/octet-stream',
    base64
  });
  if (!res.ok) {
    throw new Error(res.error || 'Falha ao salvar documento no Google Drive.');
  }
  return res.file;
}

function maskEmail(email) {
  const [user, dom] = String(email || '').split('@');
  if (!dom) return '***';
  return user.slice(0, 2) + '***@' + dom;
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
