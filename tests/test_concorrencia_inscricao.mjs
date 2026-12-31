#!/usr/bin/env node
/**
 * ============================================================================
 * TESTE AUTOMATIZADO DE INSCRIÇÃO & CONCORRÊNCIA (PICO SIMULTÂNEO)
 * Pastoral da Catequese — Santuário Imaculado Coração de Maria
 *
 * Simula dezenas de famílias submetendo inscrições simultaneamente (Promise.all)
 * contra o código REAL de inscricao.js, usando um Firestore Mock com suporte
 * a transações atômicas (optimistic locking / retries), simulando latência
 * de rede assíncrona real.
 *
 * Uso: node tests/test_concorrencia_inscricao.mjs
 * ============================================================================
 */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';

const ROOT = process.cwd();
const inscCode = fs.readFileSync(path.join(ROOT, 'inscricao.js'), 'utf8');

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

const delay = (ms) => new Promise(r => setTimeout(r, ms));

// ============================================================================
// FIRESTORE MOCK COM TRANSAÇÕES ATÔMICAS (OPTIMISTIC CONCURRENCY + RETRY)
// ============================================================================
function createConcurrentFirestoreMock() {
  const collections = new Map();
  const versions = new Map(); // "col/id" -> version integer
  const stats = { txAttempts: 0, txRetries: 0, txAborts: 0 };

  function getCol(name) {
    if (!collections.has(name)) collections.set(name, new Map());
    return collections.get(name);
  }

  function getVersion(col, id) {
    return versions.get(`${col}/${id}`) || 0;
  }

  function bumpVersion(col, id) {
    versions.set(`${col}/${id}`, getVersion(col, id) + 1);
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
      __col: colName,
      __id: id,
      async get() {
        await delay(Math.floor(Math.random() * 8));
        const col = getCol(colName);
        const exists = col.has(id);
        return {
          id,
          exists,
          data: () => (exists ? JSON.parse(JSON.stringify(col.get(id))) : undefined)
        };
      },
      async set(data, opts) {
        await delay(Math.floor(Math.random() * 6));
        const col = getCol(colName);
        const prev = (opts && opts.merge && col.has(id)) ? col.get(id) : {};
        col.set(id, applyFieldValues(prev, data));
        bumpVersion(colName, id);
      },
      async update(data) {
        await delay(Math.floor(Math.random() * 6));
        const col = getCol(colName);
        const prev = col.get(id) || {};
        col.set(id, applyFieldValues(prev, data));
        bumpVersion(colName, id);
      }
    };
  }

  const db = {
    collection(colName) {
      return {
        doc: (id) => makeDocRef(colName, id),
        async get() {
          const col = getCol(colName);
          const docs = Array.from(col.entries()).map(([id, val]) => ({
            id,
            exists: true,
            data: () => JSON.parse(JSON.stringify(val))
          }));
          return { docs, forEach: (fn) => docs.forEach(fn) };
        },
        async add(data) {
          const id = `auto_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
          await makeDocRef(colName, id).set(data);
          return { id };
        }
      };
    },
    async runTransaction(fn) {
      const MAX_RETRIES = 15;
      for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
        stats.txAttempts++;
        const readVersions = new Map();
        const stagedWrites = [];

        const tx = {
          async get(ref) {
            await delay(Math.floor(Math.random() * 5));
            const key = `${ref.__col}/${ref.__id}`;
            if (!readVersions.has(key)) {
              readVersions.set(key, getVersion(ref.__col, ref.__id));
            }
            const col = getCol(ref.__col);
            const exists = col.has(ref.__id);
            return {
              id: ref.__id,
              exists,
              data: () => (exists ? JSON.parse(JSON.stringify(col.get(ref.__id))) : undefined)
            };
          },
          set(ref, data, opts) {
            stagedWrites.push({ ref, data, opts });
          }
        };

        const result = await fn(tx);

        // Valida atomicamente se algum documento lido mudou durante a transação
        let conflict = false;
        for (const [key, ver] of readVersions.entries()) {
          if ((versions.get(key) || 0) !== ver) {
            conflict = true;
            break;
          }
        }
        if (conflict) {
          stats.txRetries++;
          await delay(5 + Math.floor(Math.random() * 15));
          continue;
        }

        // Commit atômico (síncrono no event loop do Node)
        for (const w of stagedWrites) {
          const col = getCol(w.ref.__col);
          const prev = (w.opts && w.opts.merge && col.has(w.ref.__id)) ? col.get(w.ref.__id) : {};
          col.set(w.ref.__id, applyFieldValues(prev, w.data));
          bumpVersion(w.ref.__col, w.ref.__id);
        }
        return result;
      }
      stats.txAborts++;
      throw new Error('ABORTED: Firestore transaction contention exceeded retries');
    }
  };

  return {
    db,
    collections,
    stats,
    FieldValue: {
      increment: (delta) => ({ __op: 'increment', delta }),
      arrayUnion: (val) => ({ __op: 'arrayUnion', val })
    }
  };
}

// ============================================================================
// INSTÂNCIA ISOLADA DE UM NAVEGADOR (1 USUÁRIO PREENCHENDO inscricao.html)
// ============================================================================
function createUserBrowserInstance(fsMock, opts = {}) {
  const elements = new Map();
  const radios = new Map();

  function makeEl(id) {
    const cls = new Set();
    return {
      id,
      value: '',
      checked: false,
      disabled: false,
      innerHTML: '',
      textContent: '',
      files: [],
      dataset: {},
      style: {},
      classList: {
        add: (...c) => c.forEach(x => cls.add(x)),
        remove: (...c) => c.forEach(x => cls.delete(x)),
        toggle: (x, force) => (force === undefined ? (cls.has(x) ? cls.delete(x) : cls.add(x)) : (force ? cls.add(x) : cls.delete(x))),
        contains: (x) => cls.has(x)
      },
      scrollIntoView: () => {}
    };
  }

  const document = {
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, makeEl(id));
      return elements.get(id);
    },
    querySelector(sel) {
      const m = sel.match(/input\[name="([^"]+)"\]:checked/);
      if (m && radios.has(m[1])) return { value: radios.get(m[1]) };
      return null;
    },
    addEventListener: () => {}
  };

  let uploadCalls = 0;
  const sandbox = {
    console: { log: () => {}, warn: () => {}, error: () => {}, info: () => {} },
    Date, Math, JSON, String, Number, Boolean, Array, Object, Promise, Error, Set, Map, RegExp, Uint8Array,
    setTimeout, clearTimeout,
    crypto: {
      randomUUID: () => crypto.randomUUID(),
      subtle: {
        digest: async (_alg, buf) => crypto.createHash('sha256').update(Buffer.from(buf)).digest()
      }
    },
    TextEncoder,
    FileReader: class {
      readAsDataURL(file) {
        setTimeout(() => {
          this.result = `data:${file.type};base64,${Buffer.from(file._content || 'PDF').toString('base64')}`;
          if (this.onload) this.onload();
        }, 1);
      }
    },
    document,
    window: { scrollTo: () => {} },
    firebase: {
      apps: [],
      initializeApp: () => {},
      firestore: Object.assign(() => fsMock.db, { FieldValue: fsMock.FieldValue })
    },
    fetch: async (_url, reqOpts) => {
      await delay(opts.uploadLatencyMs || 15);
      const body = JSON.parse(reqOpts.body || '{}');
      let resObj = { ok: true };
      if (body.action === 'public_upload_document') {
        uploadCalls++;
        if (opts.failUpload) {
          resObj = { ok: false, error: 'Apps Script 429: Limite de execuções simultâneas atingido' };
        } else {
          resObj = {
            ok: true,
            file: {
              fileId: `drv_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
              fileName: body.fileName || 'doc.pdf',
              folderPath: `Catequese_Documentos/2027-1/${body.etapa}/${body.tipoDoc}`,
              mimeType: 'application/pdf',
              size: 1200,
              uploadedAt: new Date().toISOString()
            }
          };
        }
      }
      return { ok: true, text: async () => JSON.stringify(resObj), json: async () => resObj };
    }
  };

  vm.createContext(sandbox);
  vm.runInContext(inscCode, sandbox);

  async function initAndSubmit(user) {
    await sandbox.loadPortalConfiguration();

    const doc = document;
    doc.getElementById('f-boas-vindas-acordo').checked = true;
    doc.getElementById('f-lgpd').checked = true;
    sandbox.markIvcTermAsRead();
    doc.getElementById('f-termo-ivc').checked = true;

    const ivc = sandbox.classifyIvcStage(user.nascimento, user.eucaristia || 'Não', '2027-02-01');
    assert.equal(ivc.eligible, true, `Usuário ${user.nome} deveria ser elegível`);

    doc.getElementById('f-etapa').value = user.etapaOverride || ivc.etapa;
    doc.getElementById('f-horario').value = user.horario;
    doc.getElementById('f-nome').value = user.nome;
    doc.getElementById('f-sem-cpf').checked = false;
    doc.getElementById('f-cpf').value = user.cpf;
    doc.getElementById('f-nascimento').value = user.nascimento;
    doc.getElementById('f-sexo').value = user.sexo || 'Feminino';
    radios.set('f-mora-com', 'Ambos');
    radios.set('f-contato-preferencial', 'Mãe');
    radios.set('f-situacao-afetiva', 'Solteiro(a) (se namorando, não mora junto com namorada(o))');
    doc.getElementById('f-email').value = user.email;
    doc.getElementById('f-telefone').value = '61999990000';
    doc.getElementById('f-cep').value = '71740-000';
    doc.getElementById('f-endereco').value = 'SMPW Q10 Conj 1';
    doc.getElementById('f-dizimista').value = 'Não';
    doc.getElementById('f-mae-nome').value = 'Mãe Teste';
    doc.getElementById('f-batizado').value = 'Sim, na Igreja Católica';
    doc.getElementById('f-eucaristia').value = user.eucaristia || 'Não';
    doc.getElementById('f-crismado').value = 'Não';

    const pdf = { name: 'doc.pdf', type: 'application/pdf', size: 1200, _content: '%PDF-1.4' };
    doc.getElementById('file-doc-identificacao').files = [pdf];
    doc.getElementById('file-doc-residencia').files = [pdf];
    for (const k of ['batismo', 'eucaristia', 'crisma', 'pagamento', 'casamento']) {
      doc.getElementById('file-doc-' + k).files = [];
    }

    await sandbox.handleSubmitNovaInscricao({ preventDefault: () => {} });

    const successVisible = !doc.getElementById('section-sucesso-inscricao').classList.contains('hidden');
    const alertHtml = doc.getElementById('portal-alert-box').innerHTML;
    return { nome: user.nome, successVisible, alertHtml, etapa: doc.getElementById('f-etapa').value, horario: user.horario };
  }

  return { initAndSubmit, sandbox };
}

// ============================================================================
// EXECUÇÃO DOS CENÁRIOS DE CONCORRÊNCIA
// ============================================================================
async function main() {
  console.log('\x1b[1m🚀 SIMULAÇÃO DE CONCORRÊNCIA — PORTAL DE INSCRIÇÃO 2027-1\x1b[0m\n');

  // --------------------------------------------------------------------------
  // CENÁRIO 1: 20 pessoas disputam simultaneamente 5 vagas (Etapa 1 - Eucaristia 2, Sáb 08:30)
  // --------------------------------------------------------------------------
  {
    const fsMock = createConcurrentFirestoreMock();
    await fsMock.db.collection('configuracoes').doc('inscricoes_publicas').set({
      aberta: true,
      semestreAtivo: '2027-1',
      appsScriptUrl: 'https://script.google.com/macros/s/mock/exec',
      etapasConfig: [] // usa fallback oficial 2027-1
    });

    const users = Array.from({ length: 20 }, (_, i) => ({
      nome: `Catequizando Euc2 #${i + 1}`,
      cpf: generateValidCpf(5000 + i * 31),
      nascimento: '2015-05-10', // 11 anos sem 1ª Eucaristia -> Etapa 1 - Eucaristia 2
      eucaristia: 'Não',
      horario: 'Sábado: 08:30 às 10:00',
      email: `euc2_${i + 1}@exemplo.com`
    }));

    const t0 = Date.now();
    const outcomes = await Promise.all(users.map(u => createUserBrowserInstance(fsMock).initAndSubmit(u)));
    const elapsed = Date.now() - t0;

    const allSaved = Array.from(fsMock.collections.get('inscricoes_publicas').values());
    const confirmados = allSaved.filter(r => !r.listaEspera);
    const espera = allSaved.filter(r => r.listaEspera);
    const vagaKey = 'Etapa 1 - Eucaristia 2__HORARIO__Sábado: 08:30 às 10:00';
    const ocupadas = fsMock.collections.get('inscricoes_vagas').get(vagaKey).ocupadas;

    assert.equal(outcomes.filter(o => o.successVisible).length, 20, 'Todas as 20 requisições devem concluir');
    assert.equal(confirmados.length, 5, 'Exatamente 5 devem obter vaga');
    assert.equal(espera.length, 15, 'Exatamente 15 devem ir para Lista de Espera');
    assert.equal(ocupadas, 5, 'Contador em inscricoes_vagas deve cravar em 5 (zero overbooking)');

    console.log(`\x1b[32m✔ CENÁRIO 1 — Corrida pela última vaga (20 simultâneas para 5 vagas em Eucaristia 2 Sáb 08:30)\x1b[0m (${elapsed}ms)`);
    console.log(`  • Confirmadas: ${confirmados.length}/5 | Lista de Espera: ${espera.length} | Overbooking: 0`);
    console.log(`  • Transações Firestore: ${fsMock.stats.txAttempts} tentativas, ${fsMock.stats.txRetries} retries por contenção, ${fsMock.stats.txAborts} abortadas\n`);
  }

  // --------------------------------------------------------------------------
  // CENÁRIO 2: Pico real de 60 inscrições simultâneas distribuídas nas 5 etapas
  // --------------------------------------------------------------------------
  {
    const fsMock = createConcurrentFirestoreMock();
    await fsMock.db.collection('configuracoes').doc('inscricoes_publicas').set({
      aberta: true,
      semestreAtivo: '2027-1',
      appsScriptUrl: 'https://script.google.com/macros/s/mock/exec',
      etapasConfig: []
    });

    const batch = [
      // 15 em Etapa 1 - Eucaristia 1 (Sáb 08:30, cap 44)
      ...Array.from({ length: 15 }, (_, i) => ({ nome: `Euc1_${i}`, cpf: generateValidCpf(7000 + i * 13), nascimento: '2018-04-01', eucaristia: 'Não', horario: 'Sábado: 08:30 às 10:00', email: `e1_${i}@ex.com` })),
      // 8 em Etapa 1 - Eucaristia 2 (Sáb 10:30, cap 5 -> 5 vagas + 3 espera)
      ...Array.from({ length: 8 }, (_, i) => ({ nome: `Euc2_${i}`, cpf: generateValidCpf(7500 + i * 17), nascimento: '2015-04-01', eucaristia: 'Não', horario: 'Sábado: 10:30 às 12:00', email: `e2_${i}@ex.com` })),
      // 10 em Etapa 2 - Perseverança (Sáb 08:30, cap 22)
      ...Array.from({ length: 10 }, (_, i) => ({ nome: `Pers_${i}`, cpf: generateValidCpf(8000 + i * 19), nascimento: '2015-04-01', eucaristia: 'Sim', horario: 'Sábado: 08:30 às 10:00', email: `p_${i}@ex.com` })),
      // 12 em Etapa 3 - Crisma Jovem 1 (Seg 20:00, cap 88)
      ...Array.from({ length: 12 }, (_, i) => ({ nome: `CJ1_${i}`, cpf: generateValidCpf(8500 + i * 23), nascimento: '2012-04-01', eucaristia: 'Sim', horario: 'Segunda: 20:00 às 21:30', email: `cj_${i}@ex.com` })),
      // 15 em Etapa 4 - Crisma de Adultos (Sáb 08:30, cap 35)
      ...Array.from({ length: 15 }, (_, i) => ({ nome: `Adult_${i}`, cpf: generateValidCpf(9000 + i * 29), nascimento: '1995-04-01', eucaristia: 'Não', horario: 'Sábado: 08:30 às 10:15', email: `ad_${i}@ex.com` }))
    ];

    const t0 = Date.now();
    const outcomes = await Promise.all(batch.map(u => createUserBrowserInstance(fsMock).initAndSubmit(u)));
    const elapsed = Date.now() - t0;

    const allSaved = Array.from(fsMock.collections.get('inscricoes_publicas').values());
    assert.equal(outcomes.filter(o => o.successVisible).length, 60);
    assert.equal(allSaved.length, 60);
    assert.equal(allSaved.filter(r => r.etapa === 'Etapa 1 - Eucaristia 2' && r.listaEspera).length, 3);
    assert.equal(allSaved.filter(r => r.etapa === 'Etapa 1 - Eucaristia 2' && !r.listaEspera).length, 5);

    console.log(`\x1b[32m✔ CENÁRIO 2 — Pico simultâneo de 60 inscrições em todas as 5 etapas\x1b[0m (${elapsed}ms)`);
    console.log(`  • 60/60 gravadas sem perda | 57 confirmadas + 3 em Lista de Espera (Eucaristia 2 lotou em 5/5)`);
    console.log(`  • Transações Firestore: ${fsMock.stats.txAttempts} tentativas, ${fsMock.stats.txRetries} retries, ${fsMock.stats.txAborts} abortadas\n`);
  }

  // --------------------------------------------------------------------------
  // CENÁRIO 3: Diagnóstico de Edge Case — Mesma pessoa em 2 abas ao mesmo tempo
  // --------------------------------------------------------------------------
  {
    const fsMock = createConcurrentFirestoreMock();
    await fsMock.db.collection('configuracoes').doc('inscricoes_publicas').set({
      aberta: true, semestreAtivo: '2027-1', appsScriptUrl: 'https://script.google.com/macros/s/mock/exec', etapasConfig: []
    });

    const sameCpf = generateValidCpf(9999);
    const sameUser = { nome: 'João Duas Abas', cpf: sameCpf, nascimento: '2018-04-01', eucaristia: 'Não', horario: 'Sábado: 08:30 às 10:00', email: 'joao@ex.com' };
    await Promise.all([
      createUserBrowserInstance(fsMock).initAndSubmit(sameUser),
      createUserBrowserInstance(fsMock).initAndSubmit(sameUser)
    ]);
    const savedCount = fsMock.collections.get('inscricoes_publicas') ? fsMock.collections.get('inscricoes_publicas').size : 0;
    const tag = savedCount === 1 ? '\x1b[32m✔ BLINDADO\x1b[0m' : '\x1b[33m⚠️ BRECHA DETECTADA\x1b[0m';
    console.log(`${tag} CENÁRIO 3 — Mesmo CPF submetido em 2 abas no mesmo milissegundo: ${savedCount} registro(s) gravado(s) (ideal: 1)\n`);
  }

  // --------------------------------------------------------------------------
  // CENÁRIO 4: Diagnóstico de Edge Case — Falha de upload após reserva de vaga
  // --------------------------------------------------------------------------
  {
    const fsMock = createConcurrentFirestoreMock();
    await fsMock.db.collection('configuracoes').doc('inscricoes_publicas').set({
      aberta: true, semestreAtivo: '2027-1', appsScriptUrl: 'https://script.google.com/macros/s/mock/exec', etapasConfig: []
    });

    const user = { nome: 'Maria Falha Upload', cpf: generateValidCpf(8888), nascimento: '2015-05-10', eucaristia: 'Não', horario: 'Sábado: 08:30 às 10:00', email: 'maria@ex.com' };
    await createUserBrowserInstance(fsMock, { failUpload: true }).initAndSubmit(user);

    const vagaKey = 'Etapa 1 - Eucaristia 2__HORARIO__Sábado: 08:30 às 10:00';
    const vagaDoc = fsMock.collections.get('inscricoes_vagas') && fsMock.collections.get('inscricoes_vagas').get(vagaKey);
    const leakedSeats = vagaDoc ? vagaDoc.ocupadas : 0;
    const tag = leakedSeats === 0 ? '\x1b[32m✔ BLINDADO\x1b[0m' : '\x1b[33m⚠️ VAGA FANTASMA DETECTADA\x1b[0m';
    console.log(`${tag} CENÁRIO 4 — Upload falha no Apps Script (ex: erro 429/rede): ${leakedSeats} vaga(s) presa(s) sem inscrição gravada (ideal: 0)\n`);
  }
}

main().catch(err => {
  console.error('❌ Erro no teste de concorrência:', err);
  process.exit(1);
});
