#!/usr/bin/env node
/**
 * ============================================================================
 * SUÍTE COMPLETA DE TESTES AUTOMATIZADOS — PORTAL DE INSCRIÇÃO & DOCUMENTOS
 * Pastoral da Catequese — Santuário Imaculado Coração de Maria
 *
 * Executa o código REAL de:
 *   - scripts/apps-script-documentos.gs (sandbox Apps Script completo)
 *   - inscricao.js (sandbox DOM + Firestore Mock + Apps Script integrado)
 *   - documentos-engine.js (sandbox DOM + Firestore Mock + RBAC + Apps Script)
 *   - index.html & firestore.rules (verificações estruturais)
 *
 * 100% isolado (zero impacto em Firestore ou Google Drive de produção).
 * Uso: node tests/run_suite.mjs
 * ============================================================================
 */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';

const ROOT = process.cwd();

// ============================================================================
// RUNNER SIMPLES E COLORIDO
// ============================================================================
const results = [];
let currentSuite = '';

function suite(name) {
  currentSuite = name;
  console.log(`\n\x1b[1m\x1b[36m▸ ${name}\x1b[0m`);
}

async function test(name, fn) {
  const start = Date.now();
  try {
    await fn();
    const ms = Date.now() - start;
    results.push({ suite: currentSuite, name, ok: true, ms });
    console.log(`  \x1b[32m✔\x1b[0m ${name} \x1b[90m(${ms}ms)\x1b[0m`);
  } catch (err) {
    const ms = Date.now() - start;
    results.push({ suite: currentSuite, name, ok: false, ms, error: err.message || String(err) });
    console.log(`  \x1b[31m✖\x1b[0m ${name} \x1b[90m(${ms}ms)\x1b[0m`);
    console.log(`    \x1b[31m→ ${err.message || err}\x1b[0m`);
  }
}

// ============================================================================
// GERADOR DE CPF MATEMATICAMENTE VÁLIDO (SINTÉTICO — LGPD SAFE)
// ============================================================================
function generateValidCpf(seedNum) {
  const digits = [];
  let n = seedNum;
  for (let i = 0; i < 9; i++) {
    n = (n * 1103515245 + 12345) & 0x7fffffff;
    digits.push(n % 10);
  }
  if (digits.every(d => d === digits[0])) digits[8] = (digits[8] + 1) % 10;
  let sum = 0;
  for (let i = 0; i < 9; i++) sum += digits[i] * (10 - i);
  let d1 = 11 - (sum % 11);
  if (d1 >= 10) d1 = 0;
  digits.push(d1);
  sum = 0;
  for (let i = 0; i < 10; i++) sum += digits[i] * (11 - i);
  let d2 = 11 - (sum % 11);
  if (d2 >= 10) d2 = 0;
  digits.push(d2);
  return digits.join('');
}

// ============================================================================
// MOCK COMPLETO DO GOOGLE APPS SCRIPT RUNTIME
// ============================================================================
function createAppsScriptSandbox() {
  const gsCode = fs.readFileSync(path.join(ROOT, 'scripts/apps-script-documentos.gs'), 'utf8');

  let fileCounter = 1;
  const filesById = new Map();
  const emailsSent = [];
  const cacheStore = new Map();
  const mockAuthTokens = {
    'token_master': { email: 'colletes@gmail.com', localId: 'uid-master' },
    'token_coord': { email: 'lorenammoraes@gmail.com', localId: 'uid-coord' },
    'token_vice': { email: 'andresprojetos@gmail.com', localId: 'uid-vice' },
    'token_sec': { email: 'secretaria@imaculadocoracaodf.com.br', localId: 'uid-sec' },
    'token_cat': { email: 'catequista.teste@exemplo.com', localId: 'uid-cat' },
    'token_coord_etapa': { email: 'coord.etapa@exemplo.com', localId: 'uid-ce' }
  };

  function makeFolder(name, parentPath = '') {
    const fullPath = parentPath ? `${parentPath}/${name}` : name;
    const subFolders = new Map();
    const files = [];
    return {
      name,
      fullPath,
      subFolders,
      files,
      getFoldersByName(n) {
        const list = subFolders.has(n) ? [subFolders.get(n)] : [];
        let idx = 0;
        return { hasNext: () => idx < list.length, next: () => list[idx++] };
      },
      createFolder(n) {
        const f = makeFolder(n, fullPath);
        subFolders.set(n, f);
        return f;
      },
      createFile(blob) {
        const id = `drive_file_${fileCounter++}`;
        const fileObj = {
          id,
          name: blob.getName(),
          mimeType: blob.getContentType(),
          bytes: blob.getBytes(),
          folderPath: fullPath,
          trashed: false,
          sharing: null,
          getId: () => id,
          getName: () => fileObj.name,
          getMimeType: () => fileObj.mimeType,
          getSize: () => fileObj.bytes.length,
          getBlob: () => blob,
          setTrashed: (v) => { fileObj.trashed = Boolean(v); },
          setSharing: (acc, perm) => { fileObj.sharing = { acc, perm }; }
        };
        files.push(fileObj);
        filesById.set(id, fileObj);
        return fileObj;
      }
    };
  }

  const rootFolder = makeFolder('ROOT');

  const sandbox = {
    console,
    JSON,
    Math,
    Date,
    String,
    Number,
    Boolean,
    Array,
    Object,
    RegExp,
    Error,
    encodeURIComponent,
    DriveApp: {
      Access: { PRIVATE: 'PRIVATE' },
      Permission: { NONE: 'NONE' },
      getRootFolder: () => rootFolder,
      getFileById: (id) => {
        if (!filesById.has(id)) throw new Error('File not found: ' + id);
        return filesById.get(id);
      }
    },
    CacheService: {
      getScriptCache: () => ({
        put: (k, v) => cacheStore.set(k, v),
        get: (k) => cacheStore.has(k) ? cacheStore.get(k) : null,
        remove: (k) => cacheStore.delete(k)
      })
    },
    MailApp: {
      sendEmail: (opts) => { emailsSent.push(opts); }
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (txt) => ({
        _text: txt,
        setMimeType() { return this; },
        getContent() { return this._text; }
      })
    },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'sha256' },
      base64Decode: (b64) => Buffer.from(b64, 'base64'),
      base64Encode: (bytes) => Buffer.from(bytes).toString('base64'),
      base64EncodeWebSafe: (str) => Buffer.from(String(str)).toString('base64url'),
      newBlob: (bytes, mimeType, name) => ({
        getBytes: () => bytes,
        getContentType: () => mimeType,
        getName: () => name
      }),
      getUuid: () => crypto.randomUUID(),
      computeDigest: (_alg, str) => Array.from(crypto.createHash('sha256').update(String(str)).digest())
    },
    UrlFetchApp: {
      fetch: (url, opts) => {
        if (url.includes('identitytoolkit.googleapis.com')) {
          const body = JSON.parse(opts.payload || '{}');
          const user = mockAuthTokens[body.idToken];
          if (!user) return { getResponseCode: () => 400, getContentText: () => JSON.stringify({ error: { message: 'INVALID_ID_TOKEN' } }) };
          return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ users: [user] }) };
        }
        if (url.includes('firestore.googleapis.com')) {
          return { getResponseCode: () => 404, getContentText: () => '{}' };
        }
        return { getResponseCode: () => 404, getContentText: () => '{}' };
      }
    }
  };

  vm.createContext(sandbox);
  vm.runInContext(gsCode, sandbox);

  function post(payload) {
    const res = sandbox.doPost({ postData: { contents: JSON.stringify(payload) } });
    return JSON.parse(res.getContent());
  }

  function get() {
    const res = sandbox.doGet({});
    return JSON.parse(res.getContent());
  }

  return { sandbox, post, get, filesById, emailsSent, cacheStore };
}

// ============================================================================
// MOCK IN-MEMORY DO FIRESTORE (COM TRANSACTIONS, INCREMENT, ARRAYUNION, WHERE)
// ============================================================================
function createFirestoreMock() {
  const collections = new Map(); // colName -> Map(docId -> object)

  function getCol(name) {
    if (!collections.has(name)) collections.set(name, new Map());
    return collections.get(name);
  }

  function applyFieldValues(target, patch) {
    const out = Object.assign({}, target);
    for (const [k, v] of Object.entries(patch)) {
      if (v && v.__op === 'increment') {
        out[k] = Number(out[k] || 0) + v.delta;
      } else if (v && v.__op === 'arrayUnion') {
        const arr = Array.isArray(out[k]) ? [...out[k]] : [];
        if (!arr.includes(v.val)) arr.push(v.val);
        out[k] = arr;
      } else {
        out[k] = JSON.parse(JSON.stringify(v));
      }
    }
    return out;
  }

  function makeDocRef(colName, id) {
    return {
      colName,
      id,
      async get() {
        const col = getCol(colName);
        const exists = col.has(id);
        return {
          id,
          exists,
          data: () => exists ? JSON.parse(JSON.stringify(col.get(id))) : undefined
        };
      },
      async set(data, opts) {
        const col = getCol(colName);
        if (opts && opts.merge && col.has(id)) {
          col.set(id, applyFieldValues(col.get(id), data));
        } else {
          col.set(id, applyFieldValues({}, data));
        }
      },
      async update(data) {
        const col = getCol(colName);
        if (!col.has(id)) throw new Error(`Document ${colName}/${id} not found`);
        col.set(id, applyFieldValues(col.get(id), data));
      },
      async delete() {
        getCol(colName).delete(id);
      }
    };
  }

  function makeQuery(colName, filters = [], lim = Infinity) {
    return {
      where(field, op, value) {
        return makeQuery(colName, [...filters, { field, op, value }], lim);
      },
      limit(n) {
        return makeQuery(colName, filters, n);
      },
      async get() {
        const col = getCol(colName);
        const docs = [];
        for (const [id, data] of col.entries()) {
          let match = true;
          for (const f of filters) {
            if (f.op === '==' && data[f.field] !== f.value) match = false;
          }
          if (match) {
            docs.push({ id, exists: true, data: () => JSON.parse(JSON.stringify(data)) });
          }
          if (docs.length >= lim) break;
        }
        return {
          docs,
          forEach: (cb) => docs.forEach(cb)
        };
      }
    };
  }

  const db = {
    collection(colName) {
      return Object.assign(makeQuery(colName), {
        doc: (id) => makeDocRef(colName, id),
        async add(data) {
          const id = 'auto_' + Math.random().toString(36).slice(2, 10);
          await makeDocRef(colName, id).set(data);
          return { id };
        }
      });
    },
    async runTransaction(fn) {
      const tx = {
        get: (ref) => ref.get(),
        set: (ref, data, opts) => ref.set(data, opts),
        update: (ref, data) => ref.update(data)
      };
      return await fn(tx);
    }
  };

  const FieldValue = {
    increment: (delta) => ({ __op: 'increment', delta }),
    arrayUnion: (val) => ({ __op: 'arrayUnion', val })
  };

  return { db, collections, FieldValue };
}

// ============================================================================
// MINI DOM MOCK PARA EXECUTAR inscricao.js E documentos-engine.js
// ============================================================================
function createDomMock() {
  const elements = new Map();
  const radioValues = new Map(); // name -> value
  function makeEl(id) {
    const classSet = new Set();
    const el = {
      id,
      value: '',
      checked: false,
      disabled: false,
      required: false,
      files: [],
      innerHTML: '',
      textContent: '',
      className: '',
      scrollTop: 0,
      clientHeight: 150,
      scrollHeight: 400,
      classList: {
        add: (...cs) => cs.forEach(c => classSet.add(c)),
        remove: (...cs) => cs.forEach(c => classSet.delete(c)),
        toggle: (c, force) => {
          if (force === undefined) {
            if (classSet.has(c)) classSet.delete(c); else classSet.add(c);
          } else if (force) classSet.add(c);
          else classSet.delete(c);
        },
        contains: (c) => classSet.has(c)
      },
      scrollIntoView: () => {},
      reset: () => {},
      getAttribute: () => '',
      appendChild: () => {}
    };
    elements.set(id, el);
    return el;
  }

  return {
    elements,
    radioValues,
    setRadio: (name, val) => {
      if (val) radioValues.set(name, val);
      else radioValues.delete(name);
    },
    document: {
      addEventListener: () => {},
      getElementById: (id) => elements.get(id) || makeEl(id),
      createElement: (tag) => makeEl(tag + '_' + Math.random()),
      querySelector: (sel) => {
        const m = String(sel).match(/input\[name="([^"]+)"\]:checked/);
        if (m && radioValues.has(m[1])) {
          return { value: radioValues.get(m[1]), checked: true };
        }
        return null;
      },
      querySelectorAll: () => [],
      body: { appendChild: (el) => { if (el && el.id) elements.set(el.id, el); } }
    }
  };
}

// ============================================================================
// EXECUTAR SUÍTE DE TESTES
// ============================================================================
async function main() {
  console.log('\x1b[1m🧪 SUÍTE AUTOMATIZADA — CATEQUESE ICM (INSCRIÇÃO, DOCUMENTOS, CANCELAMENTO & RBAC)\x1b[0m');

  const gs = createAppsScriptSandbox();
  const fsMock = createFirestoreMock();

  // Semeia configuração de portal com 2 turmas no mesmo horário (capacidade 2 cada) para testar balanceamento e lista de espera
  await fsMock.db.collection('configuracoes').doc('inscricoes_publicas').set({
    aberta: true,
    semestreAtivo: '2027-1',
    appsScriptUrl: 'https://mock-apps-script.local/exec',
    etapasConfig: [
      {
        etapa: 'Etapa 1 • Ano A',
        ativa: true,
        horarios: [
          {
            horario: 'Sábado: 08:30 às 10:00',
            turmas: [
              { turma: 'Turma 01', sala: 'Sala Santa Teresa', capacidade: 2 },
              { turma: 'Turma 02', sala: 'Sala Santo André', capacidade: 2 }
            ]
          }
        ]
      },
      {
        etapa: 'Etapa 3 • Ano A',
        ativa: true,
        horarios: [
          { horario: 'Sábado: 15:00 às 16:30', turmas: [{ turma: 'Turma 01', sala: 'Sala São Rafael', capacidade: 10 }] }
        ]
      },
      {
        etapa: 'Catequese de Adultos',
        ativa: true,
        horarios: [
          { horario: 'Segunda: 20:00 às 22:00', turmas: [{ turma: 'Turma 03', sala: 'Auditório', capacidade: 10 }] }
        ]
      }
    ]
  });

  // Carrega inscricao.js em sandbox integrada ao Firestore Mock e Apps Script Sandbox
  const inscDom = createDomMock();
  const inscCode = fs.readFileSync(path.join(ROOT, 'inscricao.js'), 'utf8');
    const inscSandbox = {
    console,
    Date,
    Math,
    JSON,
    String,
    Number,
    Boolean,
    Array,
    Object,
    Promise,
    Error,
    Uint8Array,
    TextEncoder,
    crypto: globalThis.crypto,
    document: inscDom.document,
    window: { location: { origin: 'https://catequese-icm.web.app', href: 'https://catequese-icm.web.app/inscricao.html' } },
    confirm: () => true,
    prompt: () => 'Mudança de horário',
    alert: () => {},
    firebase: {
      apps: [{}],
      initializeApp: () => {},
      firestore: Object.assign(() => fsMock.db, { FieldValue: fsMock.FieldValue })
    },
    FileReader: class {
      readAsDataURL(file) {
        const b64 = Buffer.from(file._content || 'dummy').toString('base64');
        this.result = `data:${file.type || 'application/octet-stream'};base64,${b64}`;
        setTimeout(() => this.onload && this.onload(), 0);
      }
    },
    fetch: async (_url, opts) => {
      const payload = JSON.parse(opts.body);
      const resObj = gs.post(payload);
      return { text: async () => JSON.stringify(resObj), json: async () => resObj };
    }
  };
  vm.createContext(inscSandbox);
  vm.runInContext(inscCode, inscSandbox);
  await inscSandbox.loadPortalConfiguration();

  // Helper para preencher formulário e submeter (já inclui Identificação e Residência obrigatórios por padrão)
  const defaultIdFile = { name: 'rg.pdf', type: 'application/pdf', size: 1200, _content: '%PDF-1.4' };
  const defaultResFile = { name: 'residencia.pdf', type: 'application/pdf', size: 1200, _content: '%PDF-1.4' };

  async function submitEnrollment(data) {
    inscDom.document.getElementById('f-boas-vindas-acordo').checked = true;
    inscDom.document.getElementById('f-lgpd').checked = true;
    inscSandbox.markIvcTermAsRead();
    inscDom.document.getElementById('f-termo-ivc').checked = true;
    inscDom.document.getElementById('f-etapa').value = data.etapa || 'Etapa 1 • Ano A';
    inscDom.document.getElementById('f-horario').value = data.horario || 'Sábado: 08:30 às 10:00';
    inscDom.document.getElementById('f-nome').value = data.nome;
    inscDom.document.getElementById('f-sem-cpf').checked = Boolean(data.semCpf);
    inscDom.document.getElementById('f-cpf').value = data.cpf || '';
    inscDom.document.getElementById('f-cpf-resp').value = data.cpfResp || '';
    inscDom.document.getElementById('f-nascimento').value = data.nascimento || '2018-05-10';
    inscDom.document.getElementById('f-sexo').value = data.sexo || 'Feminino';
    inscDom.setRadio('f-mora-com', data.moraCom || 'Ambos');
    inscDom.setRadio('f-contato-preferencial', data.contatoPreferencial || 'Mãe');
    inscDom.setRadio('f-situacao-afetiva', data.situacaoAfetiva || '');
    inscDom.document.getElementById('f-email').value = data.email;
    inscDom.document.getElementById('f-telefone').value = data.telefone || '61999990001';
    inscDom.document.getElementById('f-cep').value = data.cep !== undefined ? data.cep : '71740-000';
    inscDom.document.getElementById('f-endereco').value = data.endereco || 'SMPW Quadra 10 Conj 2';
    inscDom.document.getElementById('f-dizimista').value = data.dizimista || 'Não';
    inscDom.document.getElementById('f-mae-nome').value = data.mae || 'Ana Maria Silva';
    inscDom.document.getElementById('f-mae-tel').value = '61999990002';
    inscDom.document.getElementById('f-pai-nome').value = 'Carlos Silva';
    inscDom.document.getElementById('f-pai-tel').value = '61999990003';
    inscDom.document.getElementById('f-batizado').value = data.batizado || 'Sim, na Igreja Católica';
    inscDom.document.getElementById('f-eucaristia').value = data.eucaristia || 'Não';
    inscDom.document.getElementById('f-crismado').value = data.crismado || 'Não';
    inscDom.document.getElementById('f-obs').value = data.obs || '';

    const filesMap = Object.assign(
      data.skipMandatoryFiles ? {} : { identificacao: defaultIdFile, residencia: defaultResFile },
      data.files || {}
    );
    for (const k of ['identificacao', 'residencia', 'batismo', 'eucaristia', 'crisma', 'pagamento', 'casamento']) {
      inscDom.document.getElementById('file-doc-' + k).files = filesMap[k] ? [filesMap[k]] : [];
    }

    await inscSandbox.handleSubmitNovaInscricao({ preventDefault: () => {} });
    return {
      alertHtml: inscDom.document.getElementById('portal-alert-box').innerHTML,
      alertHidden: inscDom.document.getElementById('portal-alert-box').classList.contains('hidden'),
      successVisible: !inscDom.document.getElementById('section-sucesso-inscricao').classList.contains('hidden')
    };
  }

  // ==========================================================================
  // SUÍTE 1: VALIDAÇÃO DE DADOS, CPF E SANITIZAÇÃO
  // ==========================================================================
  suite('1. Validação de Dados, CPF e Sanitização (LGPD / XSS)');

  await test('Aceita CPFs matematicamente válidos gerados sinteticamente', () => {
    for (let i = 1; i <= 10; i++) {
      const cpf = generateValidCpf(1000 + i * 77);
      assert.equal(inscSandbox.isValidCpf(cpf), true, `CPF ${cpf} deveria ser válido`);
    }
  });

  await test('Rejeita CPFs inválidos (dígito errado, repetidos, curto, letras)', () => {
    assert.equal(inscSandbox.isValidCpf('11111111111'), false);
    assert.equal(inscSandbox.isValidCpf('00000000000'), false);
    assert.equal(inscSandbox.isValidCpf('12345678900'), false);
    assert.equal(inscSandbox.isValidCpf('12345'), false);
    assert.equal(inscSandbox.isValidCpf('abcdefghijk'), false);
  });

  await test('Bloqueia submissão com CPF inválido exibindo alerta de erro', async () => {
    const res = await submitEnrollment({ nome: 'Teste Inválido', cpf: '12345678900', email: 'inv@exemplo.com' });
    assert.equal(res.alertHidden, false);
    assert.match(res.alertHtml, /CPF do catequizando inválido/i);
  });

  await test('Valida formatação e obrigatoriedade do CEP (8 dígitos)', async () => {
    const inp = { value: '71740000' };
    inscSandbox.formatCepInput(inp);
    assert.equal(inp.value, '71740-000');
    assert.equal(inscSandbox.isValidCep('71740-000'), true);
    assert.equal(inscSandbox.isValidCep('7174'), false);
    assert.equal(inscSandbox.isValidCep(''), false);

    const badCep = await submitEnrollment({
      nome: 'Teste Sem CEP',
      cpf: generateValidCpf(8888),
      email: 'semcep@exemplo.com',
      cep: '123'
    });
    assert.equal(badCep.successVisible, false);
    assert.match(badCep.alertHtml, /CEP válido com 8 dígitos/i);
  });

  await test('Neutraliza tentativas de XSS via escapeHtml', () => {
    const escaped = inscSandbox.escapeHtml('<script>alert("xss")</script>');
    assert.equal(escaped.includes('<script>'), false);
    assert.equal(escaped, '&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;');
  });

  await test('Classificação automática IVC (classifyIvcStage): 100% por Idade + 1ª Eucaristia e sem entrada direta em Eucaristia II', () => {
    const ref = '2027-02-01';

    // 6 anos -> bloqueado (mínimo 7 anos)
    const r6 = inscSandbox.classifyIvcStage('2020-08-01', 'Não', ref);
    assert.equal(r6.eligible, false);

    // 7–10 anos sem 1ª Eucaristia -> Etapa 1 - Eucaristia 1
    const r7 = inscSandbox.classifyIvcStage('2019-05-10', 'Não', ref);
    assert.equal(r7.eligible, true);
    assert.equal(r7.canonicalKey, 'etapa1_ano_a');

    const r10 = inscSandbox.classifyIvcStage('2016-05-10', 'Não', ref);
    assert.equal(r10.eligible, true);
    assert.equal(r10.canonicalKey, 'etapa1_ano_a');

    // 11–12 anos sem 1ª Eucaristia -> Etapa 1 - Ano B (turma dedicada 11-12)
    const r12sem = inscSandbox.classifyIvcStage('2014-06-10', 'Não', ref);
    assert.equal(r12sem.eligible, true);
    assert.equal(r12sem.canonicalKey, 'etapa1_ano_b');

    // 11–12 anos COM 1ª Eucaristia -> Perseverança
    const r12com = inscSandbox.classifyIvcStage('2014-06-10', 'Sim', ref);
    assert.equal(r12com.eligible, true);
    assert.equal(r12com.canonicalKey, 'perseveranca');

    // 13 anos fazendo 14 em abril/2027 (até junho/2027) -> Etapa 3 - Ano A (Jovens)
    const r13ok = inscSandbox.classifyIvcStage('2013-04-15', 'Sim', ref);
    assert.equal(r13ok.eligible, true);
    assert.equal(r13ok.canonicalKey, 'crisma_ano1');

    // 13 anos fazendo 14 em novembro/2027 (após junho/2027) SEM 1ª Eucaristia -> aguardar próximo semestre
    const r13wait = inscSandbox.classifyIvcStage('2013-11-15', 'Não', ref);
    assert.equal(r13wait.eligible, false);
    assert.match(r13wait.reason, /aguardar o próximo semestre/i);

    // 13 anos fazendo 14 em novembro/2027 COM 1ª Eucaristia -> Perseverança
    const r13pers = inscSandbox.classifyIvcStage('2013-11-15', 'Sim', ref);
    assert.equal(r13pers.eligible, true);
    assert.equal(r13pers.canonicalKey, 'perseveranca');

    // 15 anos -> Crisma Ano 1
    const r15 = inscSandbox.classifyIvcStage('2011-05-10', 'Sim', ref);
    assert.equal(r15.canonicalKey, 'crisma_ano1');

    // 25 anos -> Adultos
    const r25 = inscSandbox.classifyIvcStage('2001-06-20', 'Não', ref);
    assert.equal(r25.eligible, true);
    assert.equal(r25.canonicalKey, 'adultos');

    // Verifica textos atualizados em inscricao.html
    const inscHtml = fs.readFileSync(path.join(ROOT, 'inscricao.html'), 'utf8');
    assert.ok(inscHtml.includes('para todos os já batizados'), 'Termo IVC deve especificar confissões para todos os já batizados');
    assert.ok(inscHtml.includes('Solteiro(a) (se namorando, não mora junto com namorada(o))'), 'Novo texto de Solteiro(a) deve estar presente');
    assert.equal(inscHtml.includes('(sem novo relacionamento)'), false, 'Obs antiga de divorciado deve ter sido removida');
    assert.equal(inscHtml.includes('f-historico-catequese'), false, 'Pergunta "já cursou alguma etapa" deve ter sido removida');
  });

  await test('Validação de idade RICA (regra dos 13 anos / 6 meses e Adultos 18+)', () => {
    const ref = '2027-02-01';
    // 13 anos que completa 14 em abril/2027 (dentro de 6 meses) -> PERMITIDO
    const ok13 = inscSandbox.validateAgeForEtapa('Etapa 3 • Ano A', '2013-04-15', ref);
    assert.equal(ok13.valid, true);
    assert.equal(ok13.blocking, false);
    assert.match(ok13.message, /Regra RICA dos 13 anos atendida/i);

    // 13 anos que só completa 14 em novembro/2027 (após 6 meses) -> BLOQUEADO
    const block13 = inscSandbox.validateAgeForEtapa('Etapa 3 • Ano A', '2013-11-15', ref);
    assert.equal(block13.valid, false);
    assert.equal(block13.blocking, true);
    assert.match(block13.message, /após 6 meses/i);

    // Menor de 18 em Catequese de Adultos -> BLOQUEADO
    const blockAdult = inscSandbox.validateAgeForEtapa('Catequese de Adultos', '2011-01-10', ref);
    assert.equal(blockAdult.blocking, true);

    // Adulto de 25 anos em Catequese de Adultos -> PERMITIDO
    const okAdult = inscSandbox.validateAgeForEtapa('Catequese de Adultos', '2001-06-20', ref);
    assert.equal(okAdult.valid, true);

    // Criança de 5 anos em Etapa 1 • Ano A -> BLOQUEADO
    const blockChild = inscSandbox.validateAgeForEtapa('Etapa 1 • Ano A', '2021-10-01', ref);
    assert.equal(blockChild.blocking, true);
  });

  // ==========================================================================
  // SUÍTE 2: ARQUIVOS SUPORTADOS E NÃO SUPORTADOS (CLIENTE + APPS SCRIPT)
  // ==========================================================================
  suite('2. Validação de Arquivos (PDF/JPG/PNG vs WEBP/EXE/>10MB)');

  await test('Aceita PDF, JPG e PNG válidos no cliente', async () => {
    const pdf = await inscSandbox.readFileAsBase64({ name: 'rg.pdf', type: 'application/pdf', size: 1024, _content: '%PDF-1.4' });
    assert.ok(pdf.startsWith('data:application/pdf;base64,'));
    const jpg = await inscSandbox.readFileAsBase64({ name: 'foto.jpg', type: 'image/jpeg', size: 2048, _content: 'JPGDATA' });
    assert.ok(jpg.startsWith('data:image/jpeg;base64,'));
    const png = await inscSandbox.readFileAsBase64({ name: 'comprovante.png', type: 'image/png', size: 2048, _content: 'PNGDATA' });
    assert.ok(png.startsWith('data:image/png;base64,'));
  });

  await test('Bloqueia arquivo WEBP por MIME e por extensão no cliente', async () => {
    await assert.rejects(
      () => inscSandbox.readFileAsBase64({ name: 'foto.webp', type: 'image/webp', size: 1024 }),
      /WEBP não são aceitos/i
    );
    await assert.rejects(
      () => inscSandbox.readFileAsBase64({ name: 'foto.WEBP', type: '', size: 1024 }),
      /WEBP não são aceitos/i
    );
  });

  await test('Bloqueia arquivos executáveis, SVG, DOCX e > 10 MB no cliente', async () => {
    await assert.rejects(
      () => inscSandbox.readFileAsBase64({ name: 'virus.exe', type: 'application/x-msdownload', size: 1024 }),
      /não permitido/i
    );
    await assert.rejects(
      () => inscSandbox.readFileAsBase64({ name: 'xss.svg', type: 'image/svg+xml', size: 1024 }),
      /não permitido/i
    );
    await assert.rejects(
      () => inscSandbox.readFileAsBase64({ name: 'gigante.pdf', type: 'application/pdf', size: 11 * 1024 * 1024 }),
      /excede o limite de 10 MB/i
    );
  });

  await test('Apps Script bloqueia WEBP e HTML/EXE no servidor e organiza pastas corretamente no Drive', () => {
    const webpRes = gs.post({
      action: 'public_upload_document',
      semestre: '2027-1',
      etapa: 'Etapa 1 • Ano A',
      tipoDoc: 'identificacao',
      nomeCatequizando: 'João Conceição',
      originalFileName: 'doc.webp',
      mimeType: 'image/webp',
      base64: Buffer.from('RIFFWEBP').toString('base64')
    });
    assert.equal(webpRes.ok, false);
    assert.match(webpRes.error, /WEBP não são aceitos/i);

    const okRes = gs.post({
      action: 'public_upload_document',
      semestre: '2027-1',
      etapa: 'Etapa 1 • Ano A',
      tipoDoc: 'batismo',
      nomeCatequizando: 'João Conceição',
      originalFileName: 'certidao.pdf',
      mimeType: 'application/pdf',
      base64: Buffer.from('%PDF-1.4').toString('base64')
    });
    assert.equal(okRes.ok, true);
    assert.equal(okRes.file.folderPath, 'Catequese_Documentos/2027-1/Etapa_1_Ano_A/Certidao_Batismo');
    assert.equal(okRes.file.fileName, 'Joao_Conceicao_Certidao_Batismo_2027-1.pdf');
    const driveFile = gs.filesById.get(okRes.file.fileId);
    assert.equal(driveFile.sharing.acc, 'PRIVATE');
    assert.equal(driveFile.sharing.perm, 'NONE');
  });

  // ==========================================================================
  // SUÍTE 3: REGRAS CONDICIONAIS DOS 6 DOCUMENTOS
  // ==========================================================================
  suite('3. Regras Condicionais de Documentos por Etapa e Sacramentos');

  await test('Criança não batizada (Etapa 1 • Ano A) exige apenas ID, Residência e Pagamento', () => {
    const keys = Array.from(inscSandbox.getApplicableDocKeys('Etapa 1 • Ano A', 'Não', 'Não', 'Menor de 18 anos', 'Não')).sort();
    assert.deepEqual(keys, ['identificacao', 'pagamento', 'residencia']);
  });

  await test('Jovem batizado com 1ª Eucaristia e Crisma exige Batismo, 1ª Comunhão e Crisma', () => {
    const keys = Array.from(inscSandbox.getApplicableDocKeys('Etapa 3 • Ano A', 'Sim, na Igreja Católica', 'Sim', 'Menor de 18 anos', 'Sim - Ouvinte')).sort();
    assert.ok(keys.includes('batismo'), 'Deveria exigir batismo');
    assert.ok(keys.includes('eucaristia'), 'Deveria exigir Certidão de 1ª Comunhão');
    assert.ok(keys.includes('crisma'), 'Deveria exigir Certidão de Crisma quando marcou Sim/Ouvinte');
  });

  await test('Adulto casado na Igreja Católica com todos os sacramentos exige os 7 documentos (incluindo Matrimônio e Crisma)', () => {
    const keys = Array.from(inscSandbox.getApplicableDocKeys('Catequese de Adultos', 'Sim, na Igreja Católica', 'Sim', 'Casado(a) na Igreja Católica', 'Sim')).sort();
    assert.deepEqual(keys, ['batismo', 'casamento', 'crisma', 'eucaristia', 'identificacao', 'pagamento', 'residencia']);
  });

  await test('Bloqueia conclusão da inscrição se faltar Identificação ou Comprovante de Residência', async () => {
    const res = await submitEnrollment({
      nome: 'Sem Docs Obrigatorios',
      cpf: generateValidCpf(9999),
      email: 'semdocs@exemplo.com',
      skipMandatoryFiles: true
    });
    assert.equal(res.successVisible, false);
    assert.match(res.alertHtml, /Documento de Identificação.*Comprovante de Residência/i);
  });

  await test('Wizard Página 2 (Termo IVC) e Página 3 (condicional <18 Mora Com vs >=18 Situação Afetiva)', () => {
    // Menor de 18 -> mostra Mora Com + Contato Preferencial e esconde Situação Afetiva
    inscDom.document.getElementById('f-nascimento').value = '2016-04-10';
    inscSandbox.onNascimentoChange();
    assert.equal(inscDom.document.getElementById('wrap-menor-mora-com').classList.contains('hidden'), false);
    assert.equal(inscDom.document.getElementById('wrap-contato-preferencial').classList.contains('hidden'), false);
    assert.equal(inscDom.document.getElementById('wrap-situacao-afetiva').classList.contains('hidden'), true);

    // Maior de 18 -> esconde Mora Com + Contato Preferencial e mostra Situação Afetiva
    inscDom.document.getElementById('f-nascimento').value = '1995-04-10';
    inscSandbox.onNascimentoChange();
    assert.equal(inscDom.document.getElementById('wrap-menor-mora-com').classList.contains('hidden'), true);
    assert.equal(inscDom.document.getElementById('wrap-contato-preferencial').classList.contains('hidden'), true);
    assert.equal(inscDom.document.getElementById('wrap-situacao-afetiva').classList.contains('hidden'), false);

    // Noivo(a) revela detalhes de previsão + EPVM
    inscDom.setRadio('f-situacao-afetiva', 'Noivo(a)');
    inscSandbox.onSituacaoAfetivaChange();
    assert.equal(inscDom.document.getElementById('wrap-noivo-detalhes').classList.contains('hidden'), false);
    assert.equal(inscDom.document.getElementById('wrap-historico-anterior').classList.contains('hidden'), true);

    // União Estável revela Histórico Anterior e "Sim, em outra Igreja" revela campo "qual igreja" + vínculo
    inscDom.setRadio('f-situacao-afetiva', 'União Estável / Morando junto(a)');
    inscSandbox.onSituacaoAfetivaChange();
    assert.equal(inscDom.document.getElementById('wrap-historico-anterior').classList.contains('hidden'), false);
    inscDom.setRadio('f-casou-antes-religioso', 'Sim, em outra Igreja');
    inscSandbox.onCasouAntesChange();
    assert.equal(inscDom.document.getElementById('wrap-casou-antes-qual-igreja').classList.contains('hidden'), false);
    assert.equal(inscDom.document.getElementById('wrap-vinculo-anterior').classList.contains('hidden'), false);

    // Batismo "Sim, em outra Igreja" revela campo "qual igreja"
    inscDom.document.getElementById('f-batizado').value = 'Sim, em outra Igreja';
    inscSandbox.onBatizadoChange();
    assert.equal(inscDom.document.getElementById('wrap-batismo-qual-igreja').classList.contains('hidden'), false);
  });

  // ==========================================================================
  // SUÍTE 4: ALOCAÇÃO EQUILIBRADA, LISTA DE ESPERA & DUPLICIDADE FAMILIAR
  // ==========================================================================
  suite('4. Alocação Automática Equilibrada, Lista de Espera e Modelo Familiar');

  const cpf1 = generateValidCpf(2001);
  const cpf2 = generateValidCpf(2002);
  const cpf3 = generateValidCpf(2003);
  const cpfResp = generateValidCpf(3001);

  await test('Reserva 4 vagas totalizadas por horário (A definir pela Coordenação) e coloca o 5º em Lista de Espera', async () => {
    // Aluno 1 (com CPF + 1 arquivo PDF anexado)
    const r1 = await submitEnrollment({
      nome: 'Maria Clara Teste',
      cpf: cpf1,
      email: 'familia1@exemplo.com',
      files: { identificacao: { name: 'rg.pdf', type: 'application/pdf', size: 1200, _content: '%PDF-1.4' } }
    });
    assert.equal(r1.successVisible, true);

    // Aluno 2 (filho 1 sem CPF, usando CPF do responsável)
    const r2 = await submitEnrollment({
      nome: 'Pedro Henrique Teste',
      semCpf: true,
      cpfResp,
      nascimento: '2019-03-15',
      email: 'familia.multi@exemplo.com'
    });
    assert.equal(r2.successVisible, true);

    // Aluno 3 (filho 2 da MESMA família, mesmo CPF do responsável!)
    const r3 = await submitEnrollment({
      nome: 'Lucas Gabriel Teste',
      semCpf: true,
      cpfResp,
      nascimento: '2018-07-22',
      email: 'familia.multi@exemplo.com'
    });
    assert.equal(r3.successVisible, true);

    // Aluno 4
    const r4 = await submitEnrollment({ nome: 'Beatriz Alves Teste', cpf: cpf2, email: 'familia4@exemplo.com' });
    assert.equal(r4.successVisible, true);

    // Aluno 5 -> horário lotado (2 + 2 = 4), deve ir para Lista de Espera!
    const r5 = await submitEnrollment({ nome: 'Rafael Costa Teste', cpf: cpf3, email: 'familia5@exemplo.com' });
    assert.equal(r5.successVisible, true);

    const allInsc = Array.from(fsMock.collections.get('inscricoes_publicas').values());
    assert.equal(allInsc.length, 5);
    assert.equal(allInsc[0].turma, 'A definir pela Coordenação');
    assert.equal(allInsc[1].turma, 'A definir pela Coordenação');
    assert.equal(allInsc[2].turma, 'A definir pela Coordenação');
    assert.equal(allInsc[3].turma, 'A definir pela Coordenação');
    assert.equal(allInsc[0].alocacaoPendente, true);
    assert.equal(allInsc[4].listaEspera, true);
    assert.equal(allInsc[4].turma, 'Lista de Espera');
  });

  await test('Bloqueia duplicidade do mesmo CPF e da mesma criança sem CPF no mesmo semestre', async () => {
    const dupAdult = await submitEnrollment({ nome: 'Maria Clara Teste', cpf: cpf1, email: 'familia1@exemplo.com' });
    assert.match(dupAdult.alertHtml, /Já existe uma inscrição registrada/i);

    const dupChild = await submitEnrollment({
      nome: 'Pedro Henrique Teste',
      semCpf: true,
      cpfResp,
      nascimento: '2019-03-15',
      email: 'familia.multi@exemplo.com'
    });
    assert.match(dupChild.alertHtml, /Já existe uma inscrição registrada/i);
  });

  // ==========================================================================
  // SUÍTE 5: PORTAL DA FAMÍLIA (OTP, EDIÇÃO DE DADOS, UPLOAD E CANCELAMENTO)
  // ==========================================================================
  suite('5. Portal da Família: OTP, Modificação de Dados, Upload e Cancelamento');

  let capturedOtp = '';

  await test('Envia OTP por e-mail, rejeita código errado e aceita código válido (uso único)', async () => {
    const prevMailCount = gs.emailsSent.length;
    inscDom.document.getElementById('upd-email-input').value = 'familia.multi@exemplo.com';
    await inscSandbox.handleRequestFamilyOtp();
    assert.equal(gs.emailsSent.length, prevMailCount + 1);
    const lastMail = gs.emailsSent[gs.emailsSent.length - 1];
    const match = lastMail.subject.match(/\((\d{6})\)/);
    assert.ok(match, 'E-mail OTP deve conter código de 6 dígitos');
    capturedOtp = match[1];

    // Código errado
    const wrongRes = gs.post({ action: 'verify_otp', email: 'familia.multi@exemplo.com', code: '000000' });
    assert.equal(wrongRes.ok, false);

    // Código certo via UI
    inscDom.document.getElementById('upd-otp-code').value = capturedOtp;
    await inscSandbox.handleVerifyFamilyOtp();

    // Deve listar os 2 filhos da família!
    const listHtml = inscDom.document.getElementById('family-records-list').innerHTML;
    assert.match(listHtml, /Pedro Henrique Teste/);
    assert.match(listHtml, /Lucas Gabriel Teste/);

    // Reutilizar o mesmo OTP deve falhar
    const reuseRes = gs.post({ action: 'verify_otp', email: 'familia.multi@exemplo.com', code: capturedOtp });
    assert.equal(reuseRes.ok, false);
  });

  await test('Permite editar dados cadastrais e enviar documento pendente após OTP', async () => {
    const allInsc = Array.from(fsMock.collections.get('inscricoes_publicas').values());
    const pedro = allInsc.find(r => r.nome === 'Pedro Henrique Teste');
    inscSandbox.openFamilyEditor(pedro.id);

    inscDom.document.getElementById('ed-telefone').value = '61988887777';
    inscDom.document.getElementById('ed-endereco').value = 'Novo Endereço Park Way Q15';
    await inscSandbox.handleSaveFamilyRegistrationData();

    const updated = fsMock.collections.get('inscricoes_publicas').get(pedro.id);
    assert.equal(updated.telefone, '61988887777');
    assert.equal(updated.endereco, 'Novo Endereço Park Way Q15');

    // Upload de documento pendente
    inscDom.document.getElementById('ed-file-identificacao').files = [
      { name: 'certidao_pedro.pdf', type: 'application/pdf', size: 1500, _content: '%PDF-1.4' }
    ];
    await inscSandbox.handleFamilyUploadDoc(pedro.id, 'identificacao');
    const afterUpload = fsMock.collections.get('inscricoes_publicas').get(pedro.id);
    assert.equal(afterUpload.documentos.identificacao.status, 'enviado');
    assert.ok(afterUpload.documentos.identificacao.fileId);
  });

  await test('Cancelamento pela família libera vaga, libera duplicidade e remove arquivo do Drive', async () => {
    const allInsc = Array.from(fsMock.collections.get('inscricoes_publicas').values());
    const pedro = allInsc.find(r => r.nome === 'Pedro Henrique Teste');
    const pedroFileId = pedro.documentos.identificacao.fileId;
    const vagasAntes = fsMock.collections.get('inscricoes_vagas').get(pedro.turmaKey).ocupadas;

    inscSandbox.openFamilyEditor(pedro.id);
    await inscSandbox.handleCancelFamilyInscricao();

    const pedroAfter = fsMock.collections.get('inscricoes_publicas').get(pedro.id);
    assert.equal(pedroAfter.statusGeral, 'cancelada');
    assert.equal(gs.filesById.get(pedroFileId).trashed, true, 'Arquivo no Drive deve ir para a lixeira');

    const vagasDepois = fsMock.collections.get('inscricoes_vagas').get(pedro.turmaKey).ocupadas;
    assert.equal(vagasDepois, vagasAntes - 1, 'Vaga deve ser liberada em inscricoes_vagas');

    const dedupeAfter = fsMock.collections.get('inscricoes_dedupe').get(pedro.dedupeKey);
    assert.equal(dedupeAfter.exists, false, 'Trava de duplicidade deve ser liberada');

    // Re-inscrição da mesma criança agora DEVE ser permitida!
    const reEnroll = await submitEnrollment({
      nome: 'Pedro Henrique Teste',
      semCpf: true,
      cpfResp,
      nascimento: '2019-03-15',
      email: 'familia.multi@exemplo.com'
    });
    assert.equal(reEnroll.successVisible, true, 'Deveria permitir re-inscrição após cancelamento');
  });

  // ==========================================================================
  // SUÍTE 6: RBAC, VISUALIZADOR INTERNO E CANCELAMENTO PELA EQUIPE
  // ==========================================================================
  suite('6. RBAC no Apps Script & Painel Interno (documentos-engine.js)');

  await test('Apps Script permite view_document para Master Admin, Coord. Geral, Vice e Secretaria, mas BLOQUEIA Catequista e Coord. Etapa', () => {
    const anyFileId = Array.from(gs.filesById.values()).find(f => !f.trashed).id;

    for (const tk of ['token_master', 'token_coord', 'token_vice', 'token_sec']) {
      const ok = gs.post({ action: 'view_document', idToken: tk, fileId: anyFileId });
      assert.equal(ok.ok, true, `Token ${tk} deveria ter permissão`);
      assert.ok(ok.file.base64.length > 0);
    }

    for (const tk of ['token_cat', 'token_coord_etapa', 'token_invalido', '']) {
      const denied = gs.post({ action: 'view_document', idToken: tk, fileId: anyFileId });
      assert.equal(denied.ok, false, `Token ${tk || '(vazio)'} deveria ser bloqueado`);
    }
  });

  await test('DocsEngine respeita escopo de Catequista (somente status da turma) e permite CRUD + Cancelamento para Secretaria', async () => {
    const engineDom = createDomMock();
    const auditEvents = [];
    const alerts = [];
    const engineCode = fs.readFileSync(path.join(ROOT, 'documentos-engine.js'), 'utf8');

    const engineSandbox = {
      console, Date, Math, JSON, String, Number, Boolean, Array, Object, Promise, Error, Set, Map, Uint8Array,
      atob: (b64) => Buffer.from(b64, 'base64').toString('binary'),
      Blob: class { constructor(parts, opts) { this.parts = parts; this.type = opts && opts.type; } },
      URL: Object.assign(URL, { createObjectURL: () => 'blob:mock-url', revokeObjectURL: () => {} }),
      document: engineDom.document,
      localStorage: { getItem: () => null, setItem: () => {} },
      confirm: () => true,
      prompt: () => 'Foto borrada - favor reenviar frente e verso',
      alert: (m) => alerts.push(m),
      firebase: {
        auth: () => ({ currentUser: { getIdToken: async () => engineSandbox._currentToken } }),
        firestore: { FieldValue: fsMock.FieldValue }
      },
      fetch: async (_url, opts) => {
        const payload = JSON.parse(opts.body);
        const resObj = gs.post(payload);
        return { json: async () => resObj };
      },
      _currentToken: 'token_cat',
      window: {
        location: { origin: 'https://catequese-icm.web.app', href: 'https://catequese-icm.web.app/index.html' },
        firebaseDb: fsMock.db,
        ICM_CONFIG: {
          ROLES: {
            MASTER_ADMIN: 'master_admin',
            COORD_GERAL: 'coord_geral',
            VICE_COORD_GERAL: 'vice_coord_geral',
            COORD_ETAPA: 'coord_etapa',
            CATEQUISTA: 'catequista',
            SECRETARIA: 'secretaria'
          }
        },
        appAuthState: {
          role: 'catequista',
          user: { email: 'catequista.teste@exemplo.com' },
          profile: { etapa: 'Etapa 1 • Ano A', turmaNome: 'Turma 01' }
        },
        logAuditEvent: async (action, target, details) => { auditEvents.push({ action, target, details }); }
      }
    };
    engineSandbox.window.URL = engineSandbox.URL;
    vm.createContext(engineSandbox);
    vm.runInContext(engineCode, engineSandbox);

    // 1. Catequista tenta abrir dossiê -> bloqueado!
    await engineSandbox.window.DocsEngine.init();
    const maria = Array.from(fsMock.collections.get('inscricoes_publicas').values()).find(r => r.nome === 'Maria Clara Teste');
    engineSandbox.window.DocsEngine.openDossieModal(maria.id);
    assert.ok(alerts.some(a => /Acesso restrito/i.test(a)), 'Catequista não pode abrir modal de visualização');

    // 2. Muda para Secretaria -> pode aprovar, pedir reenvio, visualizar e cancelar!
    engineSandbox._currentToken = 'token_sec';
    engineSandbox.window.appAuthState = {
      role: 'secretaria',
      user: { email: 'secretaria@imaculadocoracaodf.com.br' },
      profile: { etapa: 'Secretaria', turmaNome: 'todas' }
    };
    await engineSandbox.window.DocsEngine.init();

    // Verifica que inscrição por horário fica com alocacaoPendente e reserva em inscricoes_vagas
    const vagasAntesCancel = fsMock.collections.get('inscricoes_vagas').get(maria.turmaKey).ocupadas;
    assert.equal(maria.alocacaoPendente, true, 'Inscrição por horário deve aguardar distribuição da Coordenação');

    // Solicita reenvio -> deve atualizar status e disparar e-mail
    const mailsBefore = gs.emailsSent.length;
    await engineSandbox.window.DocsEngine.requestResubmission(maria.id, 'identificacao');
    assert.equal(fsMock.collections.get('inscricoes_publicas').get(maria.id).documentos.identificacao.status, 'reenvio_solicitado');
    assert.equal(gs.emailsSent.length, mailsBefore + 1);

    // Cancela inscrição de Maria pela Secretaria -> libera vaga no horário e registra auditoria
    await engineSandbox.window.DocsEngine.cancelInscricao(maria.id);
    assert.equal(fsMock.collections.get('inscricoes_publicas').get(maria.id).statusGeral, 'cancelada');
    const vagasDepoisCancel = fsMock.collections.get('inscricoes_vagas').get(maria.turmaKey).ocupadas;
    assert.equal(vagasDepoisCancel, vagasAntesCancel - 1, 'Cancelamento deve liberar vaga do horário em inscricoes_vagas');
    assert.ok(auditEvents.some(e => e.action === 'CANCEL_INSCRICAO'), 'Cancelamento deve ser registrado em audit_logs');

    // Promove Rafael (que estava em Lista de Espera) para a turma com vaga liberada + envia e-mail!
    const rafael = Array.from(fsMock.collections.get('inscricoes_publicas').values()).find(r => r.nome === 'Rafael Costa Teste');
    assert.equal(rafael.listaEspera, true, 'Rafael deve estar na lista de espera antes da promoção');
    const mailsBeforePromote = gs.emailsSent.length;
    await engineSandbox.window.DocsEngine.promoteFromWaitlist(rafael.id);
    const rafaelAfter = fsMock.collections.get('inscricoes_publicas').get(rafael.id);
    assert.equal(rafaelAfter.listaEspera, false, 'Rafael não deve mais estar na lista de espera');
    assert.ok(rafaelAfter.turma.startsWith('Turma '), 'Rafael deve estar alocado em uma turma oficial');
    assert.equal(gs.emailsSent.length, mailsBeforePromote + 1, 'Promoção deve enviar e-mail automático de vaga confirmada');
    assert.ok(auditEvents.some(e => e.action === 'PROMOTE_WAITLIST'), 'Promoção deve ser registrada em audit_logs');

    // Confirma que e-mail de confirmação imediata NÃO contém turma/sala (apenas Etapa e Dia/Horário)
    const confMail = gs.emailsSent.find(m => /Confirmação de Inscrição na Catequese/i.test(m.subject));
    assert.ok(confMail, 'Deve existir e-mail de confirmação de inscrição');
    assert.match(confMail.htmlBody, /Etapa:/i);
    assert.match(confMail.htmlBody, /Dia \/ Horário:/i);
    assert.equal(/Turma alocada:/i.test(confMail.htmlBody), false, 'E-mail inicial NÃO deve revelar turma');

    // Coordenação Geral encerra período e dispara e-mail final com Etapa, Turma, Horário e Sala
    engineSandbox._currentToken = 'token_coord';
    engineSandbox.window.appAuthState = {
      role: 'coord_geral',
      user: { email: 'lorenammoraes@gmail.com' },
      profile: { etapa: 'Todas', turmaNome: 'todas' }
    };
    const mailsBeforeFinal = gs.emailsSent.length;
    await engineSandbox.window.DocsEngine.closePeriodAndSendFinalEmails({ skipCloseConfirm: true });
    assert.ok(gs.emailsSent.length > mailsBeforeFinal, 'Deve enviar e-mails finais ao encerrar período');
    const finalMail = gs.emailsSent[gs.emailsSent.length - 1];
    assert.match(finalMail.subject, /Confirmação Final de Turma e Sala/i);
    assert.match(finalMail.htmlBody, /Etapa:/i);
    assert.match(finalMail.htmlBody, /Turma:/i);
    assert.match(finalMail.htmlBody, /Horário:/i);
    assert.match(finalMail.htmlBody, /Sala:/i);
    assert.equal(fsMock.collections.get('configuracoes').get('inscricoes_publicas').aberta, false, 'Portal deve ficar fechado ao encerrar');
  });

  // ==========================================================================
  // SUÍTE 7: VERIFICAÇÕES ESTRUTURAIS (INDEX.HTML & FIRESTORE.RULES)
  // ==========================================================================
  suite('7. Verificações Estruturais (RICA 2027, 2028 oculto, Sem WebP, Firestore Rules)');

  await test('index.html contém a estrutura de 9 colunas em org-2027, sem sábado à tarde em inscricao.js, e oculta org-2028', () => {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    for (const id of ['pre', 'euc1', 'euc2', 'persev', 'etapa3-jovens', 'cj-s1-2026', 'cj', 'ca-s2-2026', 'ca']) {
      assert.ok(html.includes(`"id": "${id}"`), `Etapa com id "${id}" não encontrada em index.html`);
    }
    for (const label of [
      'Etapa 1 - Eucaristia 1',
      'Etapa 1 - Eucaristia 2',
      'Etapa 2 - Perseverança',
      'Etapa 3 - Crisma Jovem 1',
      'Crisma Jovem (1º Sem/2026)',
      'Crisma Jovem (2º Sem/2026)',
      'Etapa 4 - Crisma de Adultos (2º Sem/2026)',
      'Etapa 4 - Crisma de Adultos (1º Sem/2027)'
    ]) {
      assert.ok(html.includes(`"name": "${label}"`), `Nome "${label}" não encontrado em index.html`);
    }
    assert.ok(html.includes("const HIDDEN_ORGANOGRAMA_IDS = ['org-2028'];"), 'org-2028 deve estar oculto');

    const fallback = inscSandbox.getDefaultEtapasFallback();
    const allHorarios = fallback.flatMap(e => (e.horarios || []).map(h => h.horario));
    assert.equal(allHorarios.some(h => /15:00|15:30/i.test(h)), false, 'Não deve haver nenhum horário de sábado à tarde');
  });

  await test('firestore.rules protege novas coleções, bloqueia list público (LGPD) e permite liberação de trava no cancelamento', () => {
    const rules = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');
    assert.ok(rules.includes('match /configuracoes/inscricoes_publicas'));
    assert.ok(rules.includes('match /inscricoes_vagas/{turmaKey}'));
    assert.ok(rules.includes('match /inscricoes_dedupe/{dedupeKey}'));
    assert.ok(rules.includes('match /inscricoes_familias/{emailHash}'));
    assert.ok(rules.includes('request.resource.data.exists == false'));
    assert.ok(rules.includes('match /inscricoes_publicas/{inscricaoId}'));
    assert.ok(rules.includes('isInscricaoPublicaAberta()'), 'create público deve validar janela de abertura/encerramento no servidor');
    assert.ok(rules.includes('request.time >= cfg.aberturaAt'), 'deve usar request.time para abertura automática');
    assert.ok(rules.includes('request.time < cfg.encerramentoAt'), 'deve usar request.time para encerramento automático');
    assert.ok(rules.includes('allow list: if isAuthenticated();'), 'list em inscricoes_publicas deve ser restrito a autenticados');
    assert.ok(rules.includes('affectedKeys().hasOnly(['), 'update público deve restringir campos editáveis');
    assert.ok(rules.includes('match /doc_notifications/{notifId}'));
  });

  await test('Agendamento automático (agendado): aguarda antes da abertura, libera no horário exato e encerra automaticamente', () => {
    const cfg = {
      statusInscricao: 'agendado',
      aberturaEm: '2027-01-15T08:00',
      encerramentoEm: '2027-02-05T23:59'
    };
    const before = inscSandbox.resolveEffectivePortalStatus(cfg, '2027-01-15T07:59:59-03:00');
    assert.equal(before.effectiveStatus, 'aguardando_abertura');

    const exactOpen = inscSandbox.resolveEffectivePortalStatus(cfg, '2027-01-15T08:00:00-03:00');
    assert.equal(exactOpen.effectiveStatus, 'aberta');

    const during = inscSandbox.resolveEffectivePortalStatus(cfg, '2027-01-20T12:00:00-03:00');
    assert.equal(during.effectiveStatus, 'aberta');

    const exactClose = inscSandbox.resolveEffectivePortalStatus(cfg, '2027-02-05T23:59:00-03:00');
    assert.equal(exactClose.effectiveStatus, 'encerrada');

    const manualHold = inscSandbox.resolveEffectivePortalStatus({ statusInscricao: 'aguardando_abertura', aberturaEm: '2027-01-01T08:00' }, '2027-01-20T12:00:00-03:00');
    assert.equal(manualHold.effectiveStatus, 'aguardando_abertura');
  });

  // ==========================================================================
  // RESUMO FINAL
  // ==========================================================================
  const passed = results.filter(r => r.ok).length;
  const failed = results.filter(r => !r.ok).length;
  console.log('\n' + '═'.repeat(72));
  console.log(`\x1b[1mRESULTADO: ${passed}/${results.length} testes passaram${failed > 0 ? ` (\x1b[31m${failed} falhou\x1b[0m)` : ' (\x1b[32m100% VERDE\x1b[0m)'}\x1b[0m`);
  console.log('═'.repeat(72));

  if (failed > 0) {
    process.exit(1);
  }
}

main().catch(err => {
  console.error('Erro fatal na suíte:', err);
  process.exit(1);
});
