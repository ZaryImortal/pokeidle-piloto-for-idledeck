// Revenda (Fase 3): para cada item que o Allan tem das categorias vigiadas, o preço sugerido (1
// abaixo do menor anúncio de outro jogador que não esteja abaixo do custo), o líquido depois dos
// 15% e o que o botão do cartão faz. Nada é anunciado sem o clique dele. Funções puras.
(function (raiz, fabrica) {
  const node = typeof module === 'object' && module.exports;
  const m = node
    ? fabrica(require('./config.js'), require('./precos.js'), require('./pessoal.js'))
    : fabrica(raiz.RadarConfig, raiz.RadarPrecos, raiz.RadarPessoal);
  if (node) module.exports = m;
  else raiz.RadarRevenda = m;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Config, P, Pessoal) {
  'use strict';

  const TAXA = Config.TAXA_VENDA;
  const PRECO_MINIMO = 2; // em ouro (seção 11 dos Termos)
  const MAX_ANUNCIOS = 20;
  const FILA_MOSTRADA = 3;
  const MESMA_COMPRA_MS = 2 * 60 * 1000;
  // 1.53.16: uma compra do radar pode aparecer no histórico bem depois do envio (fila, sorteio,
  // leitura atrasada). A janela para trás é curta (o histórico é do servidor), a para frente é
  // folgada — mas nunca a ponto de confundir com uma compra feita à mão no mesmo item.
  const JANELA_COMPRA_RADAR_MS = 10 * 60 * 1000;
  const MARGEM_SUBIR = 0.05; // subir o preço só quando ganha 5% ou mais (editar reinicia a retenção)

  const positivo = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0;
  const numero = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const normalizarNome = (v) => String(v || '').trim().toLowerCase();

  // As compras que dão o custo: as do radar (registro: comprado ou confirmado no histórico) e a
  // primeira página de "Suas compras" do jogo. A compra do radar também aparece no histórico do
  // jogo: a linha do jogo com o mesmo item e a mesma quantidade, perto da mesma hora, sai.
  // registro: as linhas do registro do radar; historico: market.historicoCompras.linhas.
  // Devolve [{ nome, qtd, bruto, em, doRadar }].
  function juntarCompras(registro, historico) {
    // 1.33.9: compra com clique (automatica === false) é SUA, não do radar — fica fora do "doRadar"
    const doRadar = (registro || [])
      .filter((a) => a && a.automatica !== false && !a.alvo && (a.resultado === 'ganhou' || a.resultado === 'confirmado') && positivo(a.preco))
      .map((a) => {
        const qtd = positivo(a.qtdPedida) ? a.qtdPedida : a.qtd;
        return { nome: a.nome, qtd, bruto: a.preco * qtd, em: numero(a.concluidoEm) ?? numero(a.em), doRadar: true };
      })
      .filter((c) => positivo(c.qtd));
    const doJogo = Pessoal.normalizarHistorico(historico || [], 'compra')
      .filter((c) => c.moeda === 'gold' && positivo(c.qtd) && positivo(c.bruto))
      .filter((c) => !doRadar.some((r) => r.nome === c.nome && r.qtd === c.qtd && c.bruto <= r.bruto && Math.abs((r.em ?? 0) - (c.em ?? 0)) <= MESMA_COMPRA_MS))
      .map((c) => ({ nome: c.nome, qtd: c.qtd, bruto: c.bruto, em: c.em, doRadar: false }));
    return [...doRadar, ...doJogo];
  }

  // Custo das qtd unidades que ele tem: das compras mais recentes para trás. O que as compras
  // não cobrem veio de drop, com custo zero.
  function custoMedio({ compras, nome, qtd }) {
    const q = Math.max(0, Math.floor(qtd || 0));
    let falta = q;
    let pago = 0;
    let compradas = 0;
    let doRadar = false;
    const lista = (compras || []).filter((c) => c && c.nome === nome && positivo(c.qtd) && positivo(c.bruto)).sort((a, b) => (b.em ?? 0) - (a.em ?? 0));
    for (const c of lista) {
      if (falta <= 0) break;
      const usa = Math.min(falta, c.qtd);
      pago += (c.bruto / c.qtd) * usa;
      compradas += usa;
      falta -= usa;
      if (c.doRadar) doRadar = true;
    }
    return { porUnidade: q > 0 ? pago / q : 0, pago, compradas, deDrop: q - compradas, doRadar };
  }

  // Preço em que vender empata depois da taxa.
  function pisoDe(custoPorUnidade) {
    return Math.max(PRECO_MINIMO, Math.ceil((custoPorUnidade || 0) / (1 - TAXA)));
  }

  // Os anúncios de outros jogadores (abertos e retidos), do menor para o maior, a partir do corte.
  function filaDeOutros({ linhas, meuId, piso = 0 }) {
    return P.ordenar(linhas).filter((l) => !P.ehMeu(l, meuId) && l.preco >= piso);
  }

  // Abaixo do corte, o anúncio não conta para o preço sugerido: abaixo do piso seria vender no
  // prejuízo, e abaixo da metade da mediana dos 10 mais baratos é um anúncio de 2 de ouro, que
  // some no sorteio. A média de 7 dias não serve de base: ela fica bem acima do preço de hoje
  // (Fase 0).
  function corteDe(outros, piso) {
    const precos = outros.slice(0, 10).map((l) => l.preco);
    if (!precos.length) return piso;
    const meio = Math.floor(precos.length / 2);
    const mediana = precos.length % 2 ? precos[meio] : (precos[meio - 1] + precos[meio]) / 2;
    return Math.max(piso, Math.floor(mediana / 2));
  }

  const liquidoDe = (preco, qtd) => Math.floor(preco * qtd * (1 - TAXA));

  // qtd: unidades no inventário; meuAnuncio: o anúncio aberto dele deste item (ou null).
  // agora: hora do servidor (para a espera de 30 min entre mudanças de preço, v1.305).
  function sugerir({ qtd, linhas, meuId, custo, media7d, meuAnuncio, anunciosAbertos, agora, moeda = 'gold' }) {
    const orb = moeda === 'orb';
    const piso = orb ? (custo && custo.moeda === 'orb' ? Math.max(2, Math.ceil(custo.porUnidade / (1 - TAXA))) : 2) : pisoDe(custo.porUnidade);
    const todos = P.ordenar(linhas).filter((l) => !P.ehMeu(l, meuId));
    const fila = filaDeOutros({ linhas, meuId, piso: corteDe(todos, piso) });
    const base = { piso, fila: fila.slice(0, FILA_MOSTRADA).map((l) => l.preco), ignorados: todos.length - fila.length, moeda };
    let preco;
    let fonte;
    if (fila.length) {
      preco = Math.max(piso, fila[0].preco - 1);
      fonte = 'menor';
    } else if (positivo(media7d)) {
      preco = Math.max(piso, Math.round(media7d));
      fonte = 'media7d';
    } else {
      return { ...base, preco: null, fonte: null, acao: 'sem-referencia', qtdCartao: qtd, liquido: null, lucro: null };
    }
    let acao;
    let qtdCartao = qtd;
    if (meuAnuncio) {
      qtdCartao = meuAnuncio.qtd;
      // Já é o primeiro: abaixo de todo anúncio de outro jogador que conta.
      // 1.12.3: já no preço sugerido (ex.: o outro está no piso e eu também) conta como primeiro —
      // senão "mudava" para o mesmo preço e reiniciava a retenção de 2 min à toa.
      const primeiro = meuAnuncio.preco === preco || (!fila.length ? meuAnuncio.preco <= preco : meuAnuncio.preco < fila[0].preco);
      // Primeiro, mas bem abaixo do próximo (5%+): dá para subir e continuar o mais barato.
      const subir = primeiro && fila.length > 0 && preco >= Math.ceil(meuAnuncio.preco * (1 + MARGEM_SUBIR));
      const espera = (!primeiro || subir) && typeof meuAnuncio.editavelEm === 'number' && typeof agora === 'number' && agora < meuAnuncio.editavelEm;
      acao = primeiro && !subir ? 'primeiro' : espera ? 'espera-editar' : 'mudar-preco';
    } else if (anunciosAbertos >= MAX_ANUNCIOS) {
      acao = 'sem-vaga';
    } else if (qtd < 1) {
      acao = 'sem-unidades';
    } else {
      acao = 'anunciar';
    }
    const precoDoCartao = acao === 'primeiro' ? meuAnuncio.preco : preco;
    const liquido = liquidoDe(precoDoCartao, qtdCartao);
    const lucro = orb ? (custo && custo.moeda === 'orb' ? liquido - custo.porUnidade * qtdCartao : liquido) : liquido - custo.porUnidade * qtdCartao;
    const esperaEditarMs = acao === 'espera-editar' ? meuAnuncio.editavelEm - agora : null;
    return { ...base, preco, fonte, acao, qtdCartao, liquido, lucro, esperaEditarMs };
  }

  // inventario: { itemId: qtd } (estado.items); catalogo: Map id -> { id, nome, categoria };
  // livros: Map itemId -> { linhas, em } (último market.item); meus: anúncios abertos
  // (normalizarMeus); compras: juntarCompras; resumo: itemId -> { media7d, volume7d };
  // ocultos: Map itemId -> qtd com que ele escondeu o cartão.
  function montarSugestoes({ inventario, catalogo, config, livros, meus, compras, resumo, meuId, ocultos, agora }) {
    const abertos = (meus || []).filter((m) => m && (m.estado === null || m.estado === undefined || m.estado === 'aberto'));
    const anunciosAbertos = abertos.length;
    const ids = new Set();
    for (const [id, q] of Object.entries(inventario || {})) if (positivo(Number(q))) ids.add(Number(id));
    for (const m of abertos) if (m.tipoItem === 'item' && m.itemId) ids.add(m.itemId);
    const lista = [];
    for (const id of ids) {
      const item = catalogo && catalogo.get(id);
      // 1.53.8: Boss Token, Mystic Ticket e Safari Ticket só entram na revenda com o interruptor do
      // item ligado (Ajustes > O que vigiar). Sem ele, nunca são anunciados, nem no automático.
      if (!item || !Config.itemLiberado(config, item) || !Config.itemVendavel(config, item)) continue;
      const moeda = Config.moedaDoItem ? Config.moedaDoItem(config, item) : 'gold';
      const qtd = Math.max(0, Math.floor(Number((inventario || {})[id]) || 0));
      const meuAnuncio = abertos.find((m) => m.itemId === id && (m.moeda || 'gold') === moeda) || null;
      if (ocultos && ocultos.has(id) && ocultos.get(id) === qtd) continue;
      const custo = custoMedio({ compras, nome: item.nome, qtd: qtd + (meuAnuncio ? meuAnuncio.qtd || 0 : 0) });
      const r = resumo && resumo[id];
      const media7d = r ? (moeda === 'orb' ? r.mediaOrb : r.mediaGold) : null;
      const chaveLivro = `${id}:${moeda}`;
      const livro = (livros && (livros.get(chaveLivro) || livros.get(id))) || null;
      const livroValido = Boolean(livro && (livro.moeda ? livro.moeda === moeda : moeda === 'gold'));
      const piso = moeda === 'orb' ? (custo && custo.moeda === 'orb' ? Math.max(2, Math.ceil(custo.porUnidade / (1 - TAXA))) : 2) : pisoDe(custo.porUnidade);
      const comum = { itemId: id, nome: item.nome, qtd, meuAnuncio, custo, volume7d: r ? r.volume7d : null, livroEm: livroValido ? livro.em : null, moeda, piso };
      if (!livroValido) {
        lista.push({ ...comum, acao: 'sem-livro', preco: null, fila: [], ignorados: 0, qtdCartao: qtd, liquido: null, lucro: null });
        continue;
      }
      lista.push({ ...comum, ...sugerir({ qtd, linhas: livro.linhas, meuId, custo, media7d, meuAnuncio, anunciosAbertos, agora, moeda }) });
    }
    return lista.sort((a, b) => Number(b.custo.doRadar) - Number(a.custo.doRadar) || (b.lucro ?? -Infinity) - (a.lucro ?? -Infinity));
  }

  // ---- 1.33.9 (pedido do André): o que você comprou À MÃO nunca é revendido sozinho ------------
  // O livro dos "comprados à mão": cada linha de "Suas compras" do jogo que NÃO foi uma compra
  // automática do radar entra uma vez (pela id da linha) e protege aquela quantidade do item, ou o
  // pokémon inteiro. Item: a proteção nunca passa do que você tem; se você usou ou vendeu na mão,
  // ela baixa junto. O que veio sozinho (drop, prêmio, compra automática do radar) segue na revenda.
  function livroManualVazio() { return { itens: {}, pokemons: [], vistos: [] }; }

  // Resultados em que a compra DEFINITIVAMENTE não aconteceu: não explicam nenhuma linha do
  // histórico. Todo o resto (comprou, confirmado, sem-resposta, ou já enviada) pode ter comprado —
  // "sem-resposta" é o caso mais comum de compra que entrou mas o evento não voltou.
  const NAO_COMPROU = new Set(['perdeu', 'indisponivel', 'preco-mudou', 'cedo-demais', 'anuncio-proprio', 'sem-saldo', 'nao-enviada', 'cancelada']);
  function comprasDoRadar(registro) {
    const out = [];
    for (const a of registro || []) {
      if (!a || a.automatica === false || a.alvo) continue; // clique seu ou compra de alvo: é sua
      if (NAO_COMPROU.has(a.resultado)) continue;
      const tentou = a.resultado === 'ganhou' || a.resultado === 'confirmado' || a.resultado === 'sem-resposta' || numero(a.enviadoEm) !== null;
      if (!tentou) continue;
      const qtd = positivo(a.qtdPedida) ? a.qtdPedida : a.qtd;
      out.push({
        nome: a.nome,
        qtd: positivo(qtd) ? qtd : 0,
        restante: positivo(qtd) ? qtd : 0,
        // o envio é o momento certo; sem ele, o fim da compra ou a criação do aviso.
        em: numero(a.enviadoEm) ?? numero(a.concluidoEm) ?? numero(a.em),
        pokemonId: a.pokemonId,
      });
    }
    return out;
  }
  // A linha de "Suas compras" é de uma compra automática do radar? Consome a quantidade do radar
  // (uma compra de 80 pode vir em duas linhas de 40) e aceita nome em outra caixa.
  function ehCompraDoRadar(l, c, compras) {
    const pid = Number(l.pokemonId);
    if (Number.isInteger(pid) && pid > 0) {
      const a = (compras || []).find((x) => !x.usado && Number(x.pokemonId) === pid);
      if (!a) return false;
      a.usado = true;
      return true;
    }
    if (!c || !c.nome || !positivo(c.qtd)) return false;
    const nome = normalizarNome(c.nome);
    const achada = (compras || []).find((r) => !r.usado && r.restante >= c.qtd && normalizarNome(r.nome) === nome
      && (c.em ?? 0) - (r.em ?? 0) >= -MESMA_COMPRA_MS && (c.em ?? 0) - (r.em ?? 0) <= JANELA_COMPRA_RADAR_MS);
    if (!achada) return false;
    achada.restante -= c.qtd;
    if (achada.restante <= 0) achada.usado = true;
    return true;
  }
  // Reaproveita a chave já existente com a mesma caixa (o catálogo e o histórico podem divergir).
  function chaveDoNome(itens, nome) {
    const alvo = normalizarNome(nome);
    for (const k of Object.keys(itens || {})) if (normalizarNome(k) === alvo) return k;
    return nome;
  }
  function atualizarManuais(livro, { registro, historico, inventarioPorNome }) {
    const l0 = livro && typeof livro === 'object' ? livro : livroManualVazio();
    const out = { itens: { ...(l0.itens || {}) }, pokemons: [...new Set((l0.pokemons || []).map(Number).filter(Number.isInteger))], vistos: [...(l0.vistos || [])] };
    if (l0.reparo15316 === true) out.reparo15316 = true;
    const vistos = new Set(out.vistos.map(String));
    const radar = comprasDoRadar(registro);
    let mudou = false;
    // Do maior para o menor: uma compra de 80 do radar não pode ser "gasta" antes pela linha de 10
    // que você comprou à mão do mesmo item.
    const linhas = (historico || [])
      .filter((l) => l && l.id != null)
      .map((l) => ({ l, c: Pessoal.normalizarHistorico([l], 'compra')[0] }))
      .sort((a, b) => (b.c && b.c.qtd ? b.c.qtd : 0) - (a.c && a.c.qtd ? a.c.qtd : 0));
    for (const { l, c } of linhas) {
      const id = String(l.id);
      if (vistos.has(id)) continue;
      vistos.add(id); out.vistos.push(id); mudou = true;
      if (ehCompraDoRadar(l, c, radar)) continue;
      const pid = Number(l.pokemonId);
      if (Number.isInteger(pid) && pid > 0) { if (!out.pokemons.includes(pid)) out.pokemons.push(pid); continue; }
      if (!c || !c.nome || !positivo(c.qtd)) continue;
      const chave = chaveDoNome(out.itens, c.nome);
      out.itens[chave] = (Number(out.itens[chave]) || 0) + c.qtd;
    }
    // nunca protege mais do que você tem (o que usou ou vendeu na mão sai da proteção)
    if (inventarioPorNome) {
      const temPorNome = {};
      for (const [n, q] of Object.entries(inventarioPorNome)) temPorNome[normalizarNome(n)] = Math.max(0, Math.floor(Number(q) || 0));
      for (const [nome, q] of Object.entries(out.itens)) {
        const tem = temPorNome[normalizarNome(nome)] ?? 0;
        if (q > tem) { out.itens[nome] = tem; mudou = true; }
        if (!out.itens[nome]) delete out.itens[nome];
      }
    }
    if (out.vistos.length > 600) out.vistos = out.vistos.slice(-600);
    if (out.pokemons.length > 2000) out.pokemons = out.pokemons.slice(-2000);
    return { livro: out, mudou };
  }
  // 1.53.16: reparo único. Antes, a compra automática que ficava "sem resposta" não era reconhecida
  // e entrava no livro como se fosse sua: o que o radar comprou barato para revender nunca saía.
  // Zera a proteção dos ITENS e relê o histórico com a regra nova; os pokémon comprados à mão ficam.
  function repararManuais(livro) {
    const l = livro && typeof livro === 'object' ? livro : livroManualVazio();
    return {
      itens: {},
      pokemons: [...new Set((l.pokemons || []).map(Number).filter(Number.isInteger))],
      vistos: [],
      reparo15316: true,
    };
  }
  // O inventário que a revenda pode usar: o que você tem menos os itens presos à conta (comprados
  // no Mercado, jogo v1.474), menos o comprado à mão e menos as pedras que o time vai gastar.
  // 1.53.6: com a revenda automática ligada, reservarPedras guarda um piso de pedras de evolução
  // de cada tipo (as compradas à mão, as presas e as do time continuam valendo; vale a maior proteção).
  const PEDRAS_POR_TIPO = 2;
  function inventarioRevendavel(inventario, catalogo, { manuais, pedrasDoTime, reservarPedras = 0, itensPresos } = {}) {
    const out = {};
    // o nome do catálogo e o do histórico podem divergir na caixa: procura sem caixa
    const maoDe = (nome) => {
      if (!nome || !manuais || !manuais.itens) return 0;
      const direto = Number(manuais.itens[nome]);
      if (Number.isFinite(direto)) return direto;
      const alvo = normalizarNome(nome);
      for (const [k, v] of Object.entries(manuais.itens)) if (normalizarNome(k) === alvo) return Number(v) || 0;
      return 0;
    };
    for (const [id, q] of Object.entries(inventario || {})) {
      const item = catalogo && catalogo.get(Number(id));
      const mao = maoDe(item && item.nome);
      const time = pedrasDoTime ? Number(pedrasDoTime[id]) || 0 : 0;
      const preso = Number(itensPresos && (itensPresos[id] ?? itensPresos[String(id)])) || 0;
      const protegido = Math.max(preso, mao) + time;
      const guardadas = reservarPedras > 0 && item && item.categoria === 'stone' ? Math.max(reservarPedras, protegido) : protegido;
      out[id] = Math.max(0, Math.floor(Number(q) || 0) - guardadas);
    }
    return out;
  }

  // O número da aba: cartões com algo a fazer e lucro.
  const comAcao = (s) => (s.acao === 'anunciar' || s.acao === 'mudar-preco') && s.lucro > 0;

  return { TAXA, PRECO_MINIMO, MAX_ANUNCIOS, PEDRAS_POR_TIPO, juntarCompras, custoMedio, pisoDe, filaDeOutros, liquidoDe, sugerir, montarSugestoes, comAcao, livroManualVazio, atualizarManuais, repararManuais, inventarioRevendavel };
});
