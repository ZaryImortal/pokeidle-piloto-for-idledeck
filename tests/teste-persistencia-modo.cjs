// Teste de persistência de configurações no modo Automático (1.53.14)
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const srcDir = path.resolve(__dirname, '../extension/src');

function criarAmbiente() {
  const st = new Map();
  const globalObj = {
    console,
    Date,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Set,
    Map,
    JSON,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    localStorage: {
      getItem: (k) => (st.has(k) ? st.get(k) : null),
      setItem: (k, v) => st.set(k, String(v)),
      removeItem: (k) => st.delete(k),
      clear: () => st.clear(),
      _raw: st,
    },
    location: { origin: 'https://pokeidle.io', pathname: '/app' },
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => true,
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
    document: {
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => true,
      querySelector: () => null,
      querySelectorAll: () => [],
      hidden: false,
    },
    __pokeidleHunt: {
      on: () => {},
      emit: () => {},
      pedir: () => ({ ok: true }),
      kit: {
        esc: (s) => String(s),
        mini: () => '',
        linha: () => '',
        grupo: () => '',
        escala: () => '',
        acao: () => '',
      },
      contagemDoJogo: () => ({ conectado: true, ultimaEntrada: Date.now() }),
      cofre: { liberado: () => true, diario: () => {} },
      idioma: { atual: () => 'pt' },
      engine: {},
    },
  };
  globalObj.globalThis = globalObj;
  return { ctx: vm.createContext(globalObj), globalObj, st };
}

function carregarScript(ctx, relPath) {
  const code = fs.readFileSync(path.join(srcDir, relPath), 'utf8');
  vm.runInContext(code, ctx);
}

// ---- TESTE 1: piloto/time.js aplicar não sobrescreve campoAuto/metaAuto false ----
console.log('--- Testando piloto/time.js aplicar() ---');
{
  const { ctx, globalObj, st } = criarAmbiente();
  // Configura previamente time com campoAuto: false e metaAuto: false
  st.set('piloto:time:v1', JSON.stringify({
    campoAuto: false,
    metaAuto: false,
    travados: { time: [] },
    aba: 'time',
    compEstavel: {},
    metaSemHunt: [],
  }));

  carregarScript(ctx, 'piloto/time.js');
  const PIH = globalObj.__pokeidleHunt;
  assert.equal(PIH.time.campoAuto(), false, 'campoAuto deve ser lido como false');

  // Aplica padrão do Automático
  PIH.time.aplicar({ campoAuto: true, metaAuto: true });

  const salvo = JSON.parse(st.get('piloto:time:v1'));
  assert.equal(salvo.campoAuto, false, 'campoAuto NÃO deve ser sobrescrito com true');
  assert.equal(salvo.metaAuto, false, 'metaAuto NÃO deve ser sobrescrito com true');
  assert.equal(PIH.time.campoAuto(), false, 'campoAuto continua false');
  console.log('✅ piloto/time.js manteve campoAuto: false e metaAuto: false');
}

// ---- TESTE 2: piloto/time.js desconectado não caça meta ----
console.log('--- Testando piloto/time.js desconectado ---');
{
  const { ctx, globalObj, st } = criarAmbiente();
  globalObj.__pokeidleHunt.contagemDoJogo = () => ({ conectado: false, ultimaEntrada: 0 });
  st.set('piloto:time:v1', JSON.stringify({
    campoAuto: true,
    metaAuto: true,
    travados: { time: [] },
    aba: 'time',
    compEstavel: {},
    metaSemHunt: [],
  }));

  let metaCacaLigado = false;
  globalObj.__pokeidleHunt.metaCaca = {
    ativo: () => metaCacaLigado,
    definir: async (k, v) => { if (k === 'ligado') metaCacaLigado = v; return { ok: true }; },
  };

  carregarScript(ctx, 'piloto/time.js');
  const PIH = globalObj.__pokeidleHunt;

  // tique do metaAuto rodando sem conexão
  PIH.time.metaAuto.tique().catch(() => {});
  assert.equal(metaCacaLigado, false, 'metaCaca não deve ligar sem conexão');
  console.log('✅ piloto/time.js não ativa Caçar o meta quando desconectado');
}

// ---- TESTE 3: hunt/auto.js aplicar não sobrescreve hunt.ligado / repor.ligado false ----
console.log('--- Testando hunt/auto.js aplicar() ---');
{
  const { ctx, globalObj, st } = criarAmbiente();
  st.set('pokeidle-hunt:auto:v1', JSON.stringify({
    hunt: { ligado: false, minimoH: 1 },
    repor: { ligado: false, reservaOuro: 0 },
  }));

  carregarScript(ctx, 'hunt/auto.js');
  const PIH = globalObj.__pokeidleHunt;

  // Aplica o padrão do Automático
  PIH.auto.aplicar({ hunt: { ligado: true }, repor: { ligado: true } });

  const salvo = JSON.parse(st.get('pokeidle-hunt:auto:v1'));
  assert.equal(salvo.hunt.ligado, false, 'hunt.ligado NÃO deve ser sobrescrito com true');
  assert.equal(salvo.repor.ligado, false, 'repor.ligado NÃO deve ser sobrescrito com true');
  console.log('✅ hunt/auto.js manteve hunt.ligado: false e repor.ligado: false');
}

// ---- TESTE 4: piloto/rotina.js aplicar não sobrescreve rotinas desligadas ----
console.log('--- Testando piloto/rotina.js aplicar() ---');
{
  const { ctx, globalObj, st } = criarAmbiente();
  st.set('piloto:rotina:v1', JSON.stringify({
    cfg: {
      rodizio: { ligado: false, modo: 'ciclo' },
      passe: { ligado: false },
      xpshare: { ligado: true },
      pvp: { fila: false, time: false },
    },
  }));

  carregarScript(ctx, 'piloto/rotina.js');
  const PIH = globalObj.__pokeidleHunt;

  // Aplica padrão do Automático
  PIH.rotina.aplicar({
    passe: true,
    xpshare: true,
    outland: true,
    pvp: true,
    depotVender: true,
    autoColecao: true,
    rodizio: true,
  });

  const salvo = JSON.parse(st.get('piloto:rotina:v1'));
  assert.equal(salvo.cfg.rodizio.ligado, false, 'rodizio.ligado NÃO deve ser sobrescrito');
  assert.equal(salvo.cfg.passe.ligado, false, 'passe.ligado NÃO deve ser sobrescrito');
  assert.equal(salvo.cfg.pvp.fila, false, 'pvp.fila NÃO deve ser sobrescrito');
  assert.equal(salvo.cfg.xpshare.ligado, true, 'xpshare mantido como true');
  console.log('✅ piloto/rotina.js manteve rotinas configuradas pelo usuário');
}

// ---- TESTE 5: piloto/torneio.js aplicar não sobrescreve torneio desligado ----
console.log('--- Testando piloto/torneio.js aplicar() ---');
{
  const { ctx, globalObj, st } = criarAmbiente();
  st.set('piloto:torneio:v1', JSON.stringify({
    ligado: false,
    inscritos: {},
    recusas: {},
  }));

  carregarScript(ctx, 'piloto/torneio.js');
  const PIH = globalObj.__pokeidleHunt;

  PIH.torneio.aplicar({ ligado: true });

  const salvo = JSON.parse(st.get('piloto:torneio:v1'));
  assert.equal(salvo.ligado, false, 'torneio ligado NÃO deve ser sobrescrito');
  console.log('✅ piloto/torneio.js manteve torneio desligado');
}

console.log('\n🎉 TODOS OS TESTES DE PERSISTÊNCIA PASSARAM COM SUCESSO!');
process.exit(0);
