/* Motor Interativo — Meu Caderno de Atividades (Catequese ICM • Etapa 1 • Ano A) */
(function () {
  'use strict';

  const DATA = window.ATIVIDADES_DATA;
  const W = 1152;
  const H = 864;
  const DB_NAME = 'catequese_atividades_v1';
  const DB_STORE = 'works';
  const META_KEY = 'catequese_atividades_meta_v1';

  // Estado principal
  const state = {
    childName: '',
    completed: {}, // { 'enc01_colorir': true, 'enc01_livre': true }
    currentEnc: null,
    mode: 'colorir', // 'colorir' | 'livre' | 'missao'
    tool: 'bucket',  // 'bucket' | 'brush' | 'crayon' | 'rainbow' | 'glitter' | 'eraser'
    color: '#e53935',
    textColor: '#4a2e6d',
    brushSize: 18,
    frameId: 'none',
    activeDrawer: null, // 'stickers' | 'text' | 'frames' | null
    activeStickerCat: 'fe',
    objects: [], // [{ id, type: 'sticker'|'text', content, x, y, scale, rotate, color, z }]
    selectedObjId: null,
    nextObjZ: 1,
    zoom: 1,
    panX: 0,
    panY: 0,
    rainbowHue: 0,
    undoStack: [],
    redoStack: [],
    lineArtMask: null, // Uint8Array(W*H): 1 = traço preto / parede para o balde
    lineArtImg: null,
    dirty: false,
    saveTimer: null,
    lastExportDataUrl: null,
    lastExportBlob: null
  };

  // Elementos DOM
  const $ = (id) => document.getElementById(id);
  const homeView = $('homeView');
  const studioView = $('studioView');
  const encountersGrid = $('encountersGrid');
  const canvasWorkspace = $('canvasWorkspace');
  const missionWorkspace = $('missionWorkspace');
  const missionCard = $('missionCard');
  const activityBanner = $('activityBanner');
  const extrasDrawer = $('extrasDrawer');

  const paintCanvas = $('paintCanvas');
  const paintCtx = paintCanvas.getContext('2d', { willReadFrequently: true });
  const lineArtCanvas = $('lineArtCanvas');
  const lineArtCtx = lineArtCanvas.getContext('2d', { willReadFrequently: true });
  const frameCanvas = $('frameCanvas');
  const frameCtx = frameCanvas.getContext('2d');
  const objectsLayer = $('objectsLayer');
  const objectToolbar = $('objectToolbar');

  const canvasViewport = $('canvasViewport');
  const canvasTransform = $('canvasTransform');

  // --- Persistência local (IndexedDB + localStorage fallback) ---
  let dbPromise = null;
  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve) => {
      if (!window.indexedDB) {
        resolve(null);
        return;
      }
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(DB_STORE)) {
          db.createObjectStore(DB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    });
    return dbPromise;
  }

  async function dbGet(key) {
    const db = await openDB();
    if (!db) {
      try {
        const raw = localStorage.getItem('work_' + key);
        return raw ? JSON.parse(raw) : null;
      } catch {
        return null;
      }
    }
    return new Promise((resolve) => {
      const tx = db.transaction(DB_STORE, 'readonly');
      const req = tx.objectStore(DB_STORE).get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    });
  }

  async function dbSet(key, val) {
    const db = await openDB();
    if (!db) {
      try {
        localStorage.setItem('work_' + key, JSON.stringify(val));
      } catch {
        // Ignora se sem espaço
      }
      return;
    }
    return new Promise((resolve) => {
      const tx = db.transaction(DB_STORE, 'readwrite');
      tx.objectStore(DB_STORE).put(val, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  }

  function loadMeta() {
    try {
      const raw = localStorage.getItem(META_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        state.childName = parsed.childName || '';
        state.completed = parsed.completed || {};
      }
    } catch {
      // ok
    }
    updateHeaderMeta();
  }

  function saveMeta() {
    try {
      localStorage.setItem(META_KEY, JSON.stringify({
        childName: state.childName,
        completed: state.completed
      }));
    } catch {
      // ok
    }
    updateHeaderMeta();
  }

  function updateHeaderMeta() {
    $('childNameLabel').textContent = state.childName ? state.childName : 'Meu nome';
    const done = Object.keys(state.completed).filter((k) => state.completed[k]).length;
    const total = DATA.encounters.length * 2;
    $('progressCount').textContent = `${done}/${total}`;
  }

  function workKey() {
    return state.currentEnc ? `${state.currentEnc.id}_${state.mode}` : '';
  }

  function setSaveStatus(saving, text) {
    const el = $('saveState');
    el.classList.toggle('saving', !!saving);
    $('saveStateText').textContent = text || (saving ? 'Salvando...' : 'Salvo');
  }

  function scheduleSave() {
    if (!state.currentEnc || state.mode === 'missao') return;
    setSaveStatus(true, 'Salvando...');
    clearTimeout(state.saveTimer);
    state.saveTimer = setTimeout(saveCurrentWork, 450);
  }

  async function saveCurrentWork() {
    const key = workKey();
    if (!key || state.mode === 'missao') return;
    try {
      const payload = {
        paintDataUrl: paintCanvas.toDataURL('image/png'),
        objects: state.objects,
        frameId: state.frameId,
        updatedAt: Date.now()
      };
      await dbSet(key, payload);
      setSaveStatus(false, 'Salvo');
    } catch {
      setSaveStatus(false, 'Salvo aqui');
    }
  }

  // --- Toast ---
  let toastTimer = null;
  function showToast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), 2400);
  }

  // --- Renderização da Tela Inicial ---
  function renderHome() {
    encountersGrid.innerHTML = '';
    DATA.encounters.forEach((enc) => {
      const doneColorir = !!state.completed[`${enc.id}_colorir`];
      const doneLivre = !!state.completed[`${enc.id}_livre`];
      const stars = `${doneColorir ? '⭐' : '☆'}${doneLivre ? '⭐' : '☆'}`;

      const card = document.createElement('article');
      card.className = 'enc-card';
      card.innerHTML = `
        <div class="enc-thumb-wrap" role="button" tabindex="0" aria-label="Abrir Encontro ${enc.numero}">
          <img src="${enc.imagem}" alt="Ilustração do Encontro ${enc.numero} — ${enc.titulo}" loading="lazy">
          <span class="enc-num-pill" style="background:${enc.corTema}">Encontro ${enc.numero}</span>
          <span class="enc-stars-pill" title="Estrelinhas ganhas">${stars}</span>
        </div>
        <div class="enc-body">
          <span class="enc-date">${enc.data} • ${enc.escritura}</span>
          <h3 class="enc-title">${enc.titulo}</h3>
          <p class="enc-verse">${enc.versiculo}</p>
          <div class="enc-actions">
            <button type="button" class="enc-action-btn primary" data-open="${enc.id}" data-mode="colorir">🖍️ Colorir</button>
            <button type="button" class="enc-action-btn" data-open="${enc.id}" data-mode="livre">✨ Desenho</button>
            <button type="button" class="enc-action-btn mission" data-open="${enc.id}" data-mode="missao">👨‍👩‍👧‍👦 Missão em Casa</button>
          </div>
        </div>
      `;

      const openDefault = () => openEncounter(enc.id, 'colorir');
      card.querySelector('.enc-thumb-wrap').addEventListener('click', openDefault);
      card.querySelector('.enc-thumb-wrap').addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') openDefault();
      });
      card.querySelectorAll('[data-open]').forEach((btn) => {
        btn.addEventListener('click', () => openEncounter(btn.dataset.open, btn.dataset.mode));
      });
      encountersGrid.appendChild(card);
    });
  }

  // --- Navegação Home <-> Estúdio ---
  function goHome() {
    if (state.currentEnc && state.mode !== 'missao') {
      saveCurrentWork();
    }
    studioView.classList.add('hidden');
    homeView.classList.remove('hidden');
    closeDrawer();
    deselectObject();
    renderHome();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function openEncounter(encId, mode = 'colorir') {
    const enc = DATA.encounters.find((e) => e.id === encId);
    if (!enc) return;
    state.currentEnc = enc;

    homeView.classList.add('hidden');
    studioView.classList.remove('hidden');
    $('studioEncKicker').textContent = `Encontro ${enc.numero} • ${enc.data} • ${enc.escritura}`;
    $('studioEncTitle').textContent = enc.titulo;

    await switchMode(mode, false);
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  async function switchMode(mode, savePrev = true) {
    if (savePrev && state.currentEnc && state.mode !== 'missao') {
      await saveCurrentWork();
    }
    state.mode = mode;
    deselectObject();
    closeDrawer();
    resetZoom();

    document.querySelectorAll('.mode-tab').forEach((t) => {
      const active = t.dataset.mode === mode;
      t.classList.toggle('active', active);
      t.setAttribute('aria-selected', String(active));
    });

    if (mode === 'missao') {
      activityBanner.classList.add('hidden');
      canvasWorkspace.classList.add('hidden');
      missionWorkspace.classList.remove('hidden');
      renderMission();
      return;
    }

    missionWorkspace.classList.add('hidden');
    activityBanner.classList.remove('hidden');
    canvasWorkspace.classList.remove('hidden');

    if (mode === 'colorir') {
      $('bannerLabel').textContent = '🖍️ Hora de colorir:';
      $('bannerPrompt').textContent = state.currentEnc.promptColorir;
      await loadLineArt(state.currentEnc.imagem);
      lineArtCanvas.style.display = 'block';
    } else {
      $('bannerLabel').textContent = '✨ Desenho livre:';
      $('bannerPrompt').textContent = state.currentEnc.promptLivre;
      lineArtCtx.clearRect(0, 0, W, H);
      lineArtCanvas.style.display = 'none';
      state.lineArtMask = null;
      state.lineArtImg = null;
      // No desenho livre começa com pincel
      setTool('brush');
    }

    // Limpa estado atual antes de carregar salvo
    paintCtx.clearRect(0, 0, W, H);
    state.objects = [];
    state.frameId = 'none';
    state.undoStack = [];
    state.redoStack = [];

    const saved = await dbGet(workKey());
    if (saved) {
      if (saved.paintDataUrl) {
        await drawDataUrlOnPaint(saved.paintDataUrl);
      }
      state.objects = Array.isArray(saved.objects) ? saved.objects : [];
      state.frameId = saved.frameId || 'none';
      state.nextObjZ = state.objects.reduce((m, o) => Math.max(m, o.z || 1), 1) + 1;
      setSaveStatus(false, 'Salvo');
    } else {
      setSaveStatus(false, 'Novo');
    }

    if (mode === 'colorir') {
      setTool('bucket');
    }

    renderObjects();
    renderFrame();
    highlightActiveFrame();
    pushUndoSnapshot();
  }

  function renderMission() {
    const enc = state.currentEnc;
    const m = enc.missao;
    missionCard.innerHTML = `
      <div class="mission-hero">
        <span class="m-kicker">${enc.escritura} • ${enc.data}</span>
        <h3>${m.titulo}</h3>
        <div class="mission-anchor">“${enc.fraseAncora}”</div>
      </div>

      <div class="mission-block">
        <h4>💛 O que aprendemos no encontro</h4>
        <p>${m.resumo}</p>
      </div>

      <div class="mission-block">
        <h4>🏡 Missão em casa com a família</h4>
        <ul>
          ${m.passos.map((p) => `<li>${p}</li>`).join('')}
        </ul>
      </div>

      <div class="mission-block">
        <h4>💬 Para conversar juntos</h4>
        <ul>
          ${m.perguntas.map((q) => `<li>${q}</li>`).join('')}
        </ul>
      </div>

      <div class="mission-block">
        <h4>🙏 Oração em família</h4>
        <div class="mission-prayer">${m.oracao}</div>
      </div>

      <div class="mission-cta">
        <button type="button" class="pill-btn pill-gold" id="btnMissionToColor">🖍️ Ir para Colorir</button>
        <button type="button" class="pill-btn pill-purple" id="btnMissionToFree">✨ Fazer Desenho Livre</button>
      </div>
    `;
    $('btnMissionToColor').addEventListener('click', () => switchMode('colorir'));
    $('btnMissionToFree').addEventListener('click', () => switchMode('livre'));
  }

  // --- Carregamento da imagem de colorir e máscara de contorno ---
  function loadLineArt(src) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        state.lineArtImg = img;
        lineArtCtx.clearRect(0, 0, W, H);
        // Encaixa centralizado preservando proporção
        const scale = Math.min(W / img.width, H / img.height);
        const dw = img.width * scale;
        const dh = img.height * scale;
        const dx = (W - dw) / 2;
        const dy = (H - dh) / 2;

        // Fundo branco puro fora da imagem se necessário
        lineArtCtx.fillStyle = '#ffffff';
        lineArtCtx.fillRect(0, 0, W, H);
        lineArtCtx.drawImage(img, dx, dy, dw, dh);

        // Constrói máscara de linhas escuras para o balde mágico não vazar
        const imgData = lineArtCtx.getImageData(0, 0, W, H).data;
        const mask = new Uint8Array(W * H);
        for (let i = 0, p = 0; p < W * H; i += 4, p++) {
          const lum = 0.299 * imgData[i] + 0.587 * imgData[i + 1] + 0.114 * imgData[i + 2];
          if (lum < 175) mask[p] = 1; // parede/linha
        }
        state.lineArtMask = mask;
        resolve();
      };
      img.onerror = () => {
        state.lineArtMask = null;
        showToast('Não consegui carregar o desenho para colorir.');
        resolve();
      };
      img.src = src;
    });
  }

  function drawDataUrlOnPaint(url) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        paintCtx.clearRect(0, 0, W, H);
        paintCtx.drawImage(img, 0, 0, W, H);
        resolve();
      };
      img.onerror = () => resolve();
      img.src = url;
    });
  }

  // --- Undo / Redo ---
  function pushUndoSnapshot() {
    try {
      const snap = paintCtx.getImageData(0, 0, W, H);
      state.undoStack.push(snap);
      if (state.undoStack.length > 20) state.undoStack.shift();
      state.redoStack = [];
      updateUndoRedoBtns();
    } catch {
      // ignora
    }
  }

  function updateUndoRedoBtns() {
    $('btnUndo').disabled = state.undoStack.length <= 1;
    $('btnRedo').disabled = state.redoStack.length === 0;
  }

  function undo() {
    if (state.undoStack.length <= 1) return;
    const current = state.undoStack.pop();
    state.redoStack.push(current);
    const prev = state.undoStack[state.undoStack.length - 1];
    paintCtx.putImageData(prev, 0, 0);
    updateUndoRedoBtns();
    scheduleSave();
  }

  function redo() {
    if (state.redoStack.length === 0) return;
    const next = state.redoStack.pop();
    state.undoStack.push(next);
    paintCtx.putImageData(next, 0, 0);
    updateUndoRedoBtns();
    scheduleSave();
  }

  // --- Paleta e Ferramentas ---
  function buildPalette() {
    const wrap = $('colorSwatches');
    wrap.innerHTML = '';
    DATA.palette.forEach((hex) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'swatch' + (hex === state.color ? ' active' : '');
      btn.style.background = hex;
      btn.title = hex === '#ffffff' ? 'Branco' : hex;
      btn.addEventListener('click', () => {
        state.color = hex;
        wrap.querySelectorAll('.swatch').forEach((s) => s.classList.remove('active'));
        btn.classList.add('active');
        if (state.tool === 'eraser') setTool('brush');
      });
      wrap.appendChild(btn);
    });

    const tWrap = $('textColorSwatches');
    tWrap.innerHTML = '';
    DATA.textColors.forEach((hex) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'mini-swatch' + (hex === state.textColor ? ' active' : '');
      btn.style.background = hex;
      btn.addEventListener('click', () => {
        state.textColor = hex;
        tWrap.querySelectorAll('.mini-swatch').forEach((s) => s.classList.remove('active'));
        btn.classList.add('active');
        const sel = state.objects.find((o) => o.id === state.selectedObjId && o.type === 'text');
        if (sel) {
          sel.color = hex;
          renderObjects();
          scheduleSave();
        }
      });
      tWrap.appendChild(btn);
    });
  }

  function setTool(tool) {
    state.tool = tool;
    document.querySelectorAll('.tool-btn[data-tool]').forEach((b) => {
      b.classList.toggle('active', b.dataset.tool === tool);
    });
    paintCanvas.style.cursor = tool === 'bucket' ? 'cell' : 'crosshair';
  }

  // --- Desenho & Balde Mágico ---
  function hexToRgba(hex) {
    const clean = hex.replace('#', '');
    return [
      parseInt(clean.substring(0, 2), 16),
      parseInt(clean.substring(2, 4), 16),
      parseInt(clean.substring(4, 6), 16),
      255
    ];
  }

  function floodFillAt(startX, startY) {
    const sx = Math.max(0, Math.min(W - 1, Math.floor(startX)));
    const sy = Math.max(0, Math.min(H - 1, Math.floor(startY)));
    const mask = state.lineArtMask;

    // Se clicou exatamente em cima de uma linha preta, tenta procurar pixel vizinho livre
    let seedX = sx;
    let seedY = sy;
    if (mask && mask[seedY * W + seedX]) {
      let found = false;
      for (let r = 1; r <= 4 && !found; r++) {
        for (let dy = -r; dy <= r && !found; dy++) {
          for (let dx = -r; dx <= r && !found; dx++) {
            const nx = sx + dx;
            const ny = sy + dy;
            if (nx >= 0 && nx < W && ny >= 0 && ny < H && !mask[ny * W + nx]) {
              seedX = nx;
              seedY = ny;
              found = true;
            }
          }
        }
      }
      if (!found) return;
    }

    const imgData = paintCtx.getImageData(0, 0, W, H);
    const data = imgData.data;
    const [fillR, fillG, fillB, fillA] = hexToRgba(state.color);

    const startIdx = (seedY * W + seedX) * 4;
    const tR = data[startIdx];
    const tG = data[startIdx + 1];
    const tB = data[startIdx + 2];
    const tA = data[startIdx + 3];

    if (tR === fillR && tG === fillG && tB === fillB && tA === fillA) return;

    const tol = 36;
    const visited = new Uint8Array(W * H);
    const stackX = [seedX];
    const stackY = [seedY];

    function matches(p) {
      if (mask && mask[p]) return false;
      const i = p * 4;
      return (
        Math.abs(data[i] - tR) <= tol &&
        Math.abs(data[i + 1] - tG) <= tol &&
        Math.abs(data[i + 2] - tB) <= tol &&
        Math.abs(data[i + 3] - tA) <= tol
      );
    }

    while (stackX.length > 0) {
      const cx = stackX.pop();
      const cy = stackY.pop();
      const p = cy * W + cx;
      if (visited[p]) continue;
      if (!matches(p)) continue;

      // Scanline para velocidade ótima no celular
      let left = cx;
      while (left > 0 && !visited[cy * W + left - 1] && matches(cy * W + left - 1)) {
        left--;
      }
      let right = cx;
      while (right < W - 1 && !visited[cy * W + right + 1] && matches(cy * W + right + 1)) {
        right++;
      }

      let addedUp = false;
      let addedDown = false;
      for (let x = left; x <= right; x++) {
        const idx = cy * W + x;
        visited[idx] = 1;
        const di = idx * 4;
        data[di] = fillR;
        data[di + 1] = fillG;
        data[di + 2] = fillB;
        data[di + 3] = fillA;

        if (cy > 0) {
          const up = (cy - 1) * W + x;
          if (!visited[up] && matches(up)) {
            if (!addedUp) {
              stackX.push(x);
              stackY.push(cy - 1);
              addedUp = true;
            }
          } else {
            addedUp = false;
          }
        }
        if (cy < H - 1) {
          const dn = (cy + 1) * W + x;
          if (!visited[dn] && matches(dn)) {
            if (!addedDown) {
              stackX.push(x);
              stackY.push(cy + 1);
              addedDown = true;
            }
          } else {
            addedDown = false;
          }
        }
      }
    }

    // Dilações de 1px sob as linhas pretas para evitar halo branco ao redor do contorno
    if (mask) {
      const copy = new Uint8ClampedArray(data);
      for (let y = 1; y < H - 1; y++) {
        for (let x = 1; x < W - 1; x++) {
          const p = y * W + x;
          if (!mask[p] || visited[p]) continue;
          if (visited[p - 1] || visited[p + 1] || visited[p - W] || visited[p + W]) {
            const di = p * 4;
            copy[di] = fillR;
            copy[di + 1] = fillG;
            copy[di + 2] = fillB;
            copy[di + 3] = fillA;
          }
        }
      }
      imgData.data.set(copy);
    }

    paintCtx.putImageData(imgData, 0, 0);
    pushUndoSnapshot();
    scheduleSave();
  }

  function getCanvasPoint(clientX, clientY) {
    const rect = paintCanvas.getBoundingClientRect();
    return {
      x: ((clientX - rect.left) / rect.width) * W,
      y: ((clientY - rect.top) / rect.height) * H
    };
  }

  // Efeitos de pincel
  function strokeSegment(x0, y0, x1, y1) {
    const size = state.brushSize;
    paintCtx.save();

    if (state.tool === 'eraser') {
      paintCtx.globalCompositeOperation = 'destination-out';
      paintCtx.lineCap = 'round';
      paintCtx.lineJoin = 'round';
      paintCtx.lineWidth = size * 1.4;
      paintCtx.beginPath();
      paintCtx.moveTo(x0, y0);
      paintCtx.lineTo(x1, y1);
      paintCtx.stroke();
    } else if (state.tool === 'brush') {
      paintCtx.strokeStyle = state.color;
      paintCtx.lineCap = 'round';
      paintCtx.lineJoin = 'round';
      paintCtx.lineWidth = size;
      paintCtx.beginPath();
      paintCtx.moveTo(x0, y0);
      paintCtx.lineTo(x1, y1);
      paintCtx.stroke();
    } else if (state.tool === 'crayon') {
      paintCtx.fillStyle = state.color;
      const dist = Math.hypot(x1 - x0, y1 - y0);
      const steps = Math.max(1, Math.ceil(dist / 2.5));
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const px = x0 + (x1 - x0) * t;
        const py = y0 + (y1 - y0) * t;
        const dots = Math.max(8, Math.floor(size * 1.1));
        for (let d = 0; d < dots; d++) {
          const ang = Math.random() * Math.PI * 2;
          const rad = Math.random() * (size * 0.55);
          paintCtx.globalAlpha = 0.25 + Math.random() * 0.45;
          const r = 1 + Math.random() * 2.1;
          paintCtx.fillRect(px + Math.cos(ang) * rad, py + Math.sin(ang) * rad, r, r);
        }
      }
    } else if (state.tool === 'rainbow') {
      state.rainbowHue = (state.rainbowHue + 4) % 360;
      paintCtx.strokeStyle = `hsl(${state.rainbowHue}, 92%, 56%)`;
      paintCtx.lineCap = 'round';
      paintCtx.lineJoin = 'round';
      paintCtx.lineWidth = size * 1.05;
      paintCtx.beginPath();
      paintCtx.moveTo(x0, y0);
      paintCtx.lineTo(x1, y1);
      paintCtx.stroke();
    } else if (state.tool === 'glitter') {
      const dist = Math.hypot(x1 - x0, y1 - y0);
      const steps = Math.max(1, Math.ceil(dist / 5));
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const px = x0 + (x1 - x0) * t;
        const py = y0 + (y1 - y0) * t;
        const sparks = 4;
        for (let s = 0; s < sparks; s++) {
          const ox = (Math.random() - 0.5) * size * 1.6;
          const oy = (Math.random() - 0.5) * size * 1.6;
          const sx = px + ox;
          const sy = py + oy;
          const sr = 2 + Math.random() * 4.5;
          const hue = Math.random() < 0.5 ? 46 : Math.floor(Math.random() * 360);
          paintCtx.fillStyle = Math.random() < 0.3 ? '#fffbe0' : `hsl(${hue}, 96%, 62%)`;
          drawSparkle(paintCtx, sx, sy, sr);
        }
      }
    }

    paintCtx.restore();
  }

  function drawSparkle(ctx, x, y, r) {
    ctx.beginPath();
    ctx.moveTo(x, y - r * 1.5);
    ctx.lineTo(x + r * 0.4, y - r * 0.4);
    ctx.lineTo(x + r * 1.5, y);
    ctx.lineTo(x + r * 0.4, y + r * 0.4);
    ctx.lineTo(x, y + r * 1.5);
    ctx.lineTo(x - r * 0.4, y + r * 0.4);
    ctx.lineTo(x - r * 1.5, y);
    ctx.lineTo(x - r * 0.4, y - r * 0.4);
    ctx.closePath();
    ctx.fill();
  }

  // --- Eventos de Ponteiro no Canvas + Pinça de Zoom ---
  let isDrawing = false;
  let lastPt = null;
  const activePointers = new Map();
  let pinchStartDist = 0;
  let pinchStartZoom = 1;
  let pinchMidStart = null;
  let panStartX = 0;
  let panStartY = 0;

  paintCanvas.addEventListener('pointerdown', (e) => {
    deselectObject();
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    paintCanvas.setPointerCapture(e.pointerId);

    if (activePointers.size === 2) {
      // Inicia gesto de zoom com pinça + arrastar
      isDrawing = false;
      const pts = Array.from(activePointers.values());
      pinchStartDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      pinchStartZoom = state.zoom;
      pinchMidStart = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
      panStartX = state.panX;
      panStartY = state.panY;
      return;
    }

    if (activePointers.size === 1) {
      const pt = getCanvasPoint(e.clientX, e.clientY);
      if (state.tool === 'bucket') {
        floodFillAt(pt.x, pt.y);
      } else {
        isDrawing = true;
        lastPt = pt;
        strokeSegment(pt.x, pt.y, pt.x + 0.1, pt.y + 0.1);
      }
    }
  });

  paintCanvas.addEventListener('pointermove', (e) => {
    if (!activePointers.has(e.pointerId)) return;
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointers.size === 2) {
      const pts = Array.from(activePointers.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const mid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
      if (pinchStartDist > 10) {
        state.zoom = Math.max(1, Math.min(3.5, pinchStartZoom * (dist / pinchStartDist)));
        state.panX = panStartX + (mid.x - pinchMidStart.x);
        state.panY = panStartY + (mid.y - pinchMidStart.y);
        applyZoomTransform();
      }
      return;
    }

    if (isDrawing && lastPt) {
      const pt = getCanvasPoint(e.clientX, e.clientY);
      strokeSegment(lastPt.x, lastPt.y, pt.x, pt.y);
      lastPt = pt;
    }
  });

  function endPointer(e) {
    activePointers.delete(e.pointerId);
    if (isDrawing && activePointers.size === 0) {
      isDrawing = false;
      lastPt = null;
      pushUndoSnapshot();
      scheduleSave();
    }
  }
  paintCanvas.addEventListener('pointerup', endPointer);
  paintCanvas.addEventListener('pointercancel', endPointer);

  // Zoom com rodinha + Ctrl/Cmd no computador
  canvasViewport.addEventListener('wheel', (e) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.2 : -0.2;
      setZoom(state.zoom + delta);
    }
  }, { passive: false });

  function setZoom(z) {
    state.zoom = Math.max(1, Math.min(3.5, Math.round(z * 100) / 100));
    if (state.zoom === 1) {
      state.panX = 0;
      state.panY = 0;
    }
    applyZoomTransform();
  }

  function resetZoom() {
    state.zoom = 1;
    state.panX = 0;
    state.panY = 0;
    applyZoomTransform();
  }

  function applyZoomTransform() {
    if (state.zoom === 1) {
      state.panX = 0;
      state.panY = 0;
    }
    canvasTransform.style.transform = `translate(${state.panX}px, ${state.panY}px) scale(${state.zoom})`;
    $('zoomPercent').textContent = `${Math.round(state.zoom * 100)}%`;
  }

  // --- Gavetas (Adesivos / Texto / Molduras) ---
  function toggleDrawer(panelName) {
    if (state.activeDrawer === panelName) {
      closeDrawer();
      return;
    }
    state.activeDrawer = panelName;
    extrasDrawer.classList.remove('hidden');
    canvasWorkspace.classList.add('has-drawer');

    document.querySelectorAll('.tool-btn[data-panel]').forEach((b) => {
      b.classList.toggle('active', b.dataset.panel === panelName);
    });

    $('panelStickers').classList.toggle('hidden', panelName !== 'stickers');
    $('panelText').classList.toggle('hidden', panelName !== 'text');
    $('panelFrames').classList.toggle('hidden', panelName !== 'frames');

    const titles = {
      stickers: '💖 Adesivos',
      text: '🔤 Texto e Nome',
      frames: '🖼️ Molduras de Cartão'
    };
    $('drawerTitle').textContent = titles[panelName] || '';
  }

  function closeDrawer() {
    state.activeDrawer = null;
    extrasDrawer.classList.add('hidden');
    canvasWorkspace.classList.remove('has-drawer');
    document.querySelectorAll('.tool-btn[data-panel]').forEach((b) => b.classList.remove('active'));
  }

  function buildStickersDrawer() {
    const catsEl = $('stickerCats');
    const gridEl = $('stickersGrid');
    catsEl.innerHTML = '';

    DATA.stickerCategories.forEach((cat) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'cat-chip' + (cat.id === state.activeStickerCat ? ' active' : '');
      chip.textContent = cat.label;
      chip.addEventListener('click', () => {
        state.activeStickerCat = cat.id;
        buildStickersDrawer();
      });
      catsEl.appendChild(chip);
    });

    const activeCat = DATA.stickerCategories.find((c) => c.id === state.activeStickerCat) || DATA.stickerCategories[0];
    gridEl.innerHTML = '';
    activeCat.items.forEach((emoji) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sticker-pick';
      btn.textContent = emoji;
      btn.title = 'Colar adesivo';
      btn.addEventListener('click', () => addObject('sticker', emoji));
      gridEl.appendChild(btn);
    });
  }

  function buildTextStamps() {
    const list = $('textStampsList');
    list.innerHTML = '';
    DATA.textStamps.forEach((txt) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'stamp-btn';
      btn.textContent = txt;
      btn.addEventListener('click', () => addObject('text', txt));
      list.appendChild(btn);
    });
  }

  function buildFramesDrawer() {
    const grid = $('framesGrid');
    grid.innerHTML = '';
    DATA.frames.forEach((f) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'frame-pick' + (f.id === state.frameId ? ' active' : '');
      btn.dataset.frame = f.id;
      btn.innerHTML = `
        <div class="frame-preview-box" style="${f.preview}"></div>
        <span>${f.name}</span>
      `;
      btn.addEventListener('click', () => {
        state.frameId = f.id;
        highlightActiveFrame();
        renderFrame();
        scheduleSave();
      });
      grid.appendChild(btn);
    });
  }

  function highlightActiveFrame() {
    document.querySelectorAll('.frame-pick').forEach((b) => {
      b.classList.toggle('active', b.dataset.frame === state.frameId);
    });
  }

  // --- Objetos Interativos (Adesivos & Textos) ---
  function addObject(type, content) {
    const obj = {
      id: 'obj_' + Date.now() + '_' + Math.floor(Math.random() * 1000),
      type,
      content,
      x: 50 + (Math.random() * 12 - 6), // % do artboard
      y: 48 + (Math.random() * 12 - 6),
      scale: type === 'sticker' ? 1.15 : 1,
      rotate: 0,
      color: state.textColor,
      z: state.nextObjZ++
    };
    state.objects.push(obj);
    state.selectedObjId = obj.id;
    renderObjects();
    scheduleSave();
    showToast(type === 'sticker' ? 'Adesivo colado! Arraste onde quiser.' : 'Texto colado! Arraste onde quiser.');
  }

  function selectObject(id) {
    state.selectedObjId = id;
    renderObjects();
  }

  function deselectObject() {
    if (!state.selectedObjId) return;
    state.selectedObjId = null;
    renderObjects();
  }

  function renderObjects() {
    objectsLayer.innerHTML = '';
    const sorted = [...state.objects].sort((a, b) => (a.z || 0) - (b.z || 0));
    const baseSize = objectsLayer.clientWidth || 720;

    sorted.forEach((obj) => {
      const el = document.createElement('div');
      el.className = 'placed-obj' + (obj.id === state.selectedObjId ? ' selected' : '');
      el.style.left = `${obj.x}%`;
      el.style.top = `${obj.y}%`;
      el.style.zIndex = String(obj.z || 1);
      el.style.transform = `translate(-50%, -50%) rotate(${obj.rotate || 0}deg) scale(${obj.scale || 1})`;

      if (obj.type === 'sticker') {
        el.innerHTML = `<span class="placed-sticker" style="font-size:${Math.round(baseSize * 0.11)}px">${obj.content}</span>`;
      } else {
        const span = document.createElement('span');
        span.className = 'placed-text';
        span.style.color = obj.color || '#4a2e6d';
        span.style.fontSize = `${Math.round(baseSize * 0.055)}px`;
        span.textContent = obj.content;
        el.appendChild(span);
      }

      // Arrastar adesivo/texto
      el.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        selectObject(obj.id);
        const startX = e.clientX;
        const startY = e.clientY;
        const origX = obj.x;
        const origY = obj.y;
        const rect = objectsLayer.getBoundingClientRect();

        const onMove = (ev) => {
          const dxPct = ((ev.clientX - startX) / rect.width) * 100;
          const dyPct = ((ev.clientY - startY) / rect.height) * 100;
          obj.x = Math.max(4, Math.min(96, origX + dxPct));
          obj.y = Math.max(4, Math.min(96, origY + dyPct));
          el.style.left = `${obj.x}%`;
          el.style.top = `${obj.y}%`;
        };

        const onUp = () => {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          scheduleSave();
        };

        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
      });

      objectsLayer.appendChild(el);
    });

    objectToolbar.classList.toggle('hidden', !state.selectedObjId);
  }

  function mutateSelected(fn) {
    const obj = state.objects.find((o) => o.id === state.selectedObjId);
    if (!obj) return;
    fn(obj);
    renderObjects();
    scheduleSave();
  }

  // --- Molduras Decorativas (desenhadas em frameCanvas para aparecer no PNG final) ---
  function renderFrame() {
    frameCtx.clearRect(0, 0, W, H);
    drawFrameOnCtx(frameCtx, state.frameId);
  }

  function drawFrameOnCtx(ctx, frameId) {
    if (!frameId || frameId === 'none') return;

    ctx.save();
    if (frameId === 'quaresma') {
      ctx.strokeStyle = '#5d3b8a';
      ctx.lineWidth = 34;
      ctx.strokeRect(17, 17, W - 34, H - 34);
      ctx.strokeStyle = '#e3a72f';
      ctx.lineWidth = 6;
      ctx.strokeRect(36, 36, W - 72, H - 72);
      drawCornerDots(ctx, '#ffd35c', 10, 36);
    } else if (frameId === 'estrelas') {
      ctx.strokeStyle = '#e3a72f';
      ctx.lineWidth = 24;
      ctx.strokeRect(12, 12, W - 24, H - 24);
      ctx.strokeStyle = '#5d3b8a';
      ctx.setLineDash([18, 12]);
      ctx.lineWidth = 5;
      ctx.strokeRect(30, 30, W - 60, H - 60);
      ctx.setLineDash([]);
      ctx.fillStyle = '#e3a72f';
      drawSparkle(ctx, 42, 42, 16);
      drawSparkle(ctx, W - 42, 42, 16);
      drawSparkle(ctx, 42, H - 42, 16);
      drawSparkle(ctx, W - 42, H - 42, 16);
    } else if (frameId === 'jardim') {
      ctx.strokeStyle = '#3f8f4e';
      ctx.lineWidth = 30;
      ctx.strokeRect(15, 15, W - 30, H - 30);
      ctx.strokeStyle = '#a6d96a';
      ctx.lineWidth = 6;
      ctx.strokeRect(34, 34, W - 68, H - 68);
      drawCornerDots(ctx, '#fdd835', 11, 34);
    } else if (frameId === 'cartao') {
      ctx.strokeStyle = '#4a2e6d';
      ctx.lineWidth = 26;
      ctx.strokeRect(13, 13, W - 26, H - 26);
      // Faixa inferior de cartão comemorativo
      ctx.fillStyle = '#4a2e6d';
      ctx.fillRect(0, H - 86, W, 86);
      ctx.fillStyle = '#ffd35c';
      ctx.fillRect(0, H - 92, W, 6);

      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 28px Fredoka, Nunito, sans-serif';
      ctx.textAlign = 'left';
      const titleTxt = state.currentEnc ? `Encontro ${state.currentEnc.numero} — ${state.currentEnc.titulo}` : 'Catequese ICM';
      ctx.fillText(titleTxt, 34, H - 40);

      ctx.fillStyle = '#ffd35c';
      ctx.font = 'bold 26px Fredoka, Nunito, sans-serif';
      ctx.textAlign = 'right';
      const who = state.childName ? `Feito por ${state.childName}` : 'Santuário ICM • Etapa 1';
      ctx.fillText(who, W - 34, H - 40);
    }
    ctx.restore();
  }

  function drawCornerDots(ctx, color, r, offset) {
    ctx.fillStyle = color;
    [[offset, offset], [W - offset, offset], [offset, H - offset], [W - offset, H - offset]].forEach(([x, y]) => {
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    });
  }

  // --- Exportação em PNG + Confete + Compartilhamento ---
  async function exportAndCelebrate() {
    deselectObject();
    await saveCurrentWork();

    const out = document.createElement('canvas');
    out.width = W;
    out.height = H;
    const ctx = out.getContext('2d');

    // 1. Fundo branco
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, H);

    // 2. Pintura da criança
    ctx.drawImage(paintCanvas, 0, 0, W, H);

    // 3. Traço preto com multiply (no modo Colorir)
    if (state.mode === 'colorir') {
      ctx.save();
      ctx.globalCompositeOperation = 'multiply';
      ctx.drawImage(lineArtCanvas, 0, 0, W, H);
      ctx.restore();
    }

    // 4. Adesivos e textos
    const sorted = [...state.objects].sort((a, b) => (a.z || 0) - (b.z || 0));
    sorted.forEach((obj) => {
      const cx = (obj.x / 100) * W;
      const cy = (obj.y / 100) * H;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(((obj.rotate || 0) * Math.PI) / 180);
      ctx.scale(obj.scale || 1, obj.scale || 1);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      if (obj.type === 'sticker') {
        ctx.font = `${Math.round(W * 0.11)}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`;
        ctx.fillText(obj.content, 0, 0);
      } else {
        ctx.font = `700 ${Math.round(W * 0.055)}px Fredoka, Nunito, sans-serif`;
        ctx.lineWidth = 10;
        ctx.strokeStyle = '#ffffff';
        ctx.lineJoin = 'round';
        ctx.strokeText(obj.content, 0, 0);
        ctx.fillStyle = obj.color || '#4a2e6d';
        ctx.fillText(obj.content, 0, 0);
      }
      ctx.restore();
    });

    // 5. Moldura
    drawFrameOnCtx(ctx, state.frameId);

    // 6. Marca d'água discreta (se não for moldura cartão que já tem rodapé)
    if (state.frameId !== 'cartao') {
      ctx.save();
      ctx.fillStyle = 'rgba(74, 46, 109, 0.72)';
      ctx.font = 'bold 20px Nunito, sans-serif';
      ctx.textAlign = 'right';
      const label = state.childName
        ? `${state.childName} • Catequese ICM (Enc. ${state.currentEnc.numero})`
        : `Catequese ICM • Etapa 1 — Enc. ${state.currentEnc.numero}`;
      ctx.fillText(label, W - 26, H - 20);
      ctx.restore();
    }

    const dataUrl = out.toDataURL('image/png');
    state.lastExportDataUrl = dataUrl;
    out.toBlob((blob) => {
      state.lastExportBlob = blob;
    }, 'image/png');

    // Marca como concluído e dispara confete!
    state.completed[workKey()] = true;
    saveMeta();
    launchConfetti();

    $('sharePreviewImg').src = dataUrl;
    $('shareModal').classList.remove('hidden');

    // Esconde botão de compartilhar nativo apenas se não suportado
    const canShare = !!(navigator.share && navigator.canShare);
    $('btnShareArt').classList.toggle('hidden', !canShare);
  }

  function downloadLastExport() {
    if (!state.lastExportDataUrl) return;
    const a = document.createElement('a');
    a.href = state.lastExportDataUrl;
    a.download = `catequese-${state.currentEnc.id}-${state.mode}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    showToast('Imagem salva!');
  }

  async function shareLastExport() {
    if (!state.lastExportBlob || !navigator.share) {
      downloadLastExport();
      return;
    }
    const file = new File([state.lastExportBlob], `catequese-${state.currentEnc.id}-${state.mode}.png`, { type: 'image/png' });
    try {
      await navigator.share({
        title: `Catequese ICM — Encontro ${state.currentEnc.numero}`,
        text: `${state.childName ? state.childName + ' fez ' : 'Atividade pronta: '}Encontro ${state.currentEnc.numero} — ${state.currentEnc.titulo}!`,
        files: [file]
      });
    } catch {
      // Usuário cancelou
    }
  }

  // --- Confete ---
  function launchConfetti() {
    const c = $('confettiCanvas');
    const ctx = c.getContext('2d');
    c.width = window.innerWidth;
    c.height = window.innerHeight;
    const colors = ['#ffd35c', '#6a4699', '#e86b8a', '#2ea59a', '#ff8f00', '#7cb342'];
    const pieces = Array.from({ length: 110 }, () => ({
      x: Math.random() * c.width,
      y: -20 - Math.random() * c.height * 0.4,
      r: 5 + Math.random() * 6,
      vx: (Math.random() - 0.5) * 4,
      vy: 3 + Math.random() * 4.5,
      rot: Math.random() * Math.PI,
      vr: (Math.random() - 0.5) * 0.25,
      color: colors[Math.floor(Math.random() * colors.length)]
    }));

    let frames = 0;
    function tick() {
      ctx.clearRect(0, 0, c.width, c.height);
      pieces.forEach((p) => {
        p.x += p.vx;
        p.y += p.vy;
        p.rot += p.vr;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.r, -p.r * 0.6, p.r * 2, p.r * 1.2);
        ctx.restore();
      });
      frames++;
      if (frames < 140) {
        requestAnimationFrame(tick);
      } else {
        ctx.clearRect(0, 0, c.width, c.height);
      }
    }
    requestAnimationFrame(tick);
  }

  // --- Event Listeners ---
  function bindEvents() {
    $('btnHomeLogo').addEventListener('click', goHome);
    $('btnBackHome').addEventListener('click', goHome);

    document.querySelectorAll('.mode-tab').forEach((tab) => {
      tab.addEventListener('click', () => switchMode(tab.dataset.mode));
    });

    document.querySelectorAll('.tool-btn[data-tool]').forEach((btn) => {
      btn.addEventListener('click', () => setTool(btn.dataset.tool));
    });

    document.querySelectorAll('.tool-btn[data-panel]').forEach((btn) => {
      btn.addEventListener('click', () => toggleDrawer(btn.dataset.panel));
    });

    $('btnCloseDrawer').addEventListener('click', closeDrawer);

    document.querySelectorAll('.size-dot').forEach((dot) => {
      dot.addEventListener('click', () => {
        state.brushSize = Number(dot.dataset.size);
        document.querySelectorAll('.size-dot').forEach((d) => d.classList.remove('active'));
        dot.classList.add('active');
      });
    });

    $('btnUndo').addEventListener('click', undo);
    $('btnRedo').addEventListener('click', redo);
    $('btnZoomIn').addEventListener('click', () => setZoom(state.zoom + 0.35));
    $('btnZoomOut').addEventListener('click', () => setZoom(state.zoom - 0.35));
    $('btnZoomReset').addEventListener('click', resetZoom);
    $('btnToggleZoomBar').addEventListener('click', () => setZoom(state.zoom > 1 ? 1 : 1.75));

    // Limpar folha (modal in-page)
    $('btnClearCanvas').addEventListener('click', () => $('clearModal').classList.remove('hidden'));
    $('btnCancelClear').addEventListener('click', () => $('clearModal').classList.add('hidden'));
    $('btnConfirmClear').addEventListener('click', () => {
      paintCtx.clearRect(0, 0, W, H);
      state.objects = [];
      state.selectedObjId = null;
      renderObjects();
      pushUndoSnapshot();
      scheduleSave();
      $('clearModal').classList.add('hidden');
      showToast('Folha limpinha!');
    });

    // Barra de ação do objeto selecionado
    $('btnObjSmaller').addEventListener('click', () => mutateSelected((o) => { o.scale = Math.max(0.45, (o.scale || 1) - 0.15); }));
    $('btnObjLarger').addEventListener('click', () => mutateSelected((o) => { o.scale = Math.min(3.2, (o.scale || 1) + 0.15); }));
    $('btnObjRotateL').addEventListener('click', () => mutateSelected((o) => { o.rotate = (o.rotate || 0) - 15; }));
    $('btnObjRotateR').addEventListener('click', () => mutateSelected((o) => { o.rotate = (o.rotate || 0) + 15; }));
    $('btnObjFront').addEventListener('click', () => mutateSelected((o) => { o.z = state.nextObjZ++; }));
    $('btnObjDup').addEventListener('click', () => {
      const orig = state.objects.find((o) => o.id === state.selectedObjId);
      if (!orig) return;
      const copy = { ...orig, id: 'obj_' + Date.now(), x: Math.min(92, orig.x + 6), y: Math.min(92, orig.y + 6), z: state.nextObjZ++ };
      state.objects.push(copy);
      state.selectedObjId = copy.id;
      renderObjects();
      scheduleSave();
    });
    $('btnObjDelete').addEventListener('click', () => {
      state.objects = state.objects.filter((o) => o.id !== state.selectedObjId);
      state.selectedObjId = null;
      renderObjects();
      scheduleSave();
    });
    $('btnObjDone').addEventListener('click', deselectObject);

    // Texto personalizado
    const addCustomText = () => {
      const val = $('customTextInput').value.trim();
      if (!val) {
        showToast('Digite um texto primeiro!');
        return;
      }
      addObject('text', val);
      $('customTextInput').value = '';
    };
    $('btnAddCustomText').addEventListener('click', addCustomText);
    $('customTextInput').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') addCustomText();
    });

    // Modal Nome da Criança
    $('btnChildName').addEventListener('click', () => {
      $('modalNameInput').value = state.childName;
      $('nameModal').classList.remove('hidden');
      setTimeout(() => $('modalNameInput').focus(), 60);
    });
    $('btnCancelName').addEventListener('click', () => $('nameModal').classList.add('hidden'));
    $('btnSaveName').addEventListener('click', () => {
      state.childName = $('modalNameInput').value.trim();
      saveMeta();
      renderFrame();
      $('nameModal').classList.add('hidden');
      showToast(state.childName ? `Que legal, ${state.childName}!` : 'Nome removido');
    });
    $('modalNameInput').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') $('btnSaveName').click();
    });

    // Finalizar / Baixar / Compartilhar
    $('btnFinishArt').addEventListener('click', exportAndCelebrate);
    $('btnCloseShare').addEventListener('click', () => $('shareModal').classList.add('hidden'));
    $('btnDownloadArt').addEventListener('click', downloadLastExport);
    $('btnShareArt').addEventListener('click', shareLastExport);

    // Reajusta tamanho relativo dos adesivos ao redimensionar a janela
    window.addEventListener('resize', () => {
      if (state.currentEnc && state.mode !== 'missao') {
        renderObjects();
      }
    });
  }

  // --- Inicialização ---
  function init() {
    loadMeta();
    buildPalette();
    buildStickersDrawer();
    buildTextStamps();
    buildFramesDrawer();
    renderHome();
    bindEvents();
  }

  init();
})();
