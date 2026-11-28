// 1.33.9 (pedido do André): o que ele compra À MÃO nunca é revendido sozinho; as pedras que o time
// vai gastar também não. O que veio sozinho (drop, compra automática do radar) segue na revenda.
const path = require('path');
const LIB = process.argv[2] || path.resolve(__dirname, '../extension/src/lib');
const Rv = require(path.join(LIB, 'revenda.js'));
let falhas = 0;
const ok = (c, msg) => { console.log(`${c ? 'ok  ' : 'FALHOU'} ${msg}`); if (!c) falhas++; };
const t = 1_790_000_000_000;
const historico = [
  { id: 1, descricao: '1× Rock Stone', bruto: 900000, em: t, moeda: 'gold' },          // à mão
  { id: 2, descricao: '10× Fire Stone', bruto: 50000, em: t + 1000, moeda: 'gold' },   // automática do radar
  { id: 3, descricao: '5× Leaf Stone', bruto: 25000, em: t + 2000, moeda: 'gold' },    // clique no radar (à mão)
  { id: 4, descricao: 'Larvitar', pokemonId: 555, bruto: 3000000, em: t + 3000, moeda: 'gold' }, // pokémon à mão
  { id: 5, descricao: 'Pupitar', pokemonId: 777, bruto: 2000000, em: t + 4000, moeda: 'gold' },  // pokémon do radar
  { id: 6, descricao: '2× Rock Stone', bruto: 900, em: t + 5000, moeda: 'gema' },      // à mão, em Gema
];
const registro = [
  { nome: 'Fire Stone', qtd: 10, preco: 5000, resultado: 'ganhou', automatica: true, em: t + 900 },
  { nome: 'Leaf Stone', qtd: 5, preco: 5000, resultado: 'ganhou', automatica: false, em: t + 1900 },
  { nome: 'Pupitar', categoria: 'pokemon', pokemonId: 777, qtd: 1, preco: 2000000, resultado: 'ganhou', automatica: true, em: t + 3900 },
];
const inv = { 'Rock Stone': 3, 'Fire Stone': 10, 'Leaf Stone': 5 };
let r = Rv.atualizarManuais(null, { registro, historico, inventarioPorNome: inv });
ok(r.livro.itens['Rock Stone'] === 3, `Rock Stone à mão (1 em ouro + 2 em Gema) protegida: ${r.livro.itens['Rock Stone']}`);
ok(!r.livro.itens['Fire Stone'], 'Fire Stone da compra automática do radar: revendável');
ok(r.livro.itens['Leaf Stone'] === 5, 'Leaf Stone comprada com clique: é sua, protegida');
ok(r.livro.pokemons.includes(555) && !r.livro.pokemons.includes(777), 'pokémon comprado à mão protegido; o do radar não');
// a mesma linha não conta duas vezes
const r2 = Rv.atualizarManuais(r.livro, { registro, historico, inventarioPorNome: inv });
ok(r2.livro.itens['Rock Stone'] === 3 && !r2.mudou, 'reler o histórico não soma de novo');
// usou 2 Rock Stones na mão: a proteção baixa junto
const r3 = Rv.atualizarManuais(r2.livro, { registro, historico, inventarioPorNome: { ...inv, 'Rock Stone': 1 } });
ok(r3.livro.itens['Rock Stone'] === 1, 'gastou na mão: a proteção nunca passa do que tem');
// o inventário da revenda automática
const catalogo = new Map([[10, { nome: 'Rock Stone' }], [11, { nome: 'Fire Stone' }], [12, { nome: 'Leaf Stone' }], [13, { nome: 'Water Stone' }]]);
const rev = Rv.inventarioRevendavel({ 10: 4, 11: 10, 12: 5, 13: 7 }, catalogo, { manuais: r.livro, pedrasDoTime: { 11: 1, 13: 0 } });
ok(rev[10] === 1 && rev[11] === 9 && rev[12] === 0 && rev[13] === 7, `revendável: Rock 4-3=1, Fire 10-1 do time=9, Leaf 0, Water (drop) 7 → ${JSON.stringify(rev)}`);
// custo: a compra com clique não conta como "do radar"
const compras = Rv.juntarCompras(registro, historico);
ok(compras.filter((c) => c.nome === 'Leaf Stone' && c.doRadar).length === 0, 'juntarCompras: clique não é doRadar');

// ---- 1.53.16: compra automática "sem resposta" e parcial não é sua ---------------------------
const t2 = t + 10 * 60 * 1000;
const hist2 = [
  { id: 11, descricao: '80× Metal Stone', bruto: 800000, em: t2 + 5000, moeda: 'gold' }, // radar, sem resposta
  { id: 12, descricao: '40× Fire Stone', bruto: 200000, em: t2 + 6000, moeda: 'gold' },  // radar, veio em 2 linhas
  { id: 13, descricao: '40× Fire Stone', bruto: 200000, em: t2 + 7000, moeda: 'gold' },
  { id: 14, descricao: '80× Leaf Stone', bruto: 400000, em: t2 + 8000, moeda: 'gold' },  // radar
  { id: 15, descricao: '10× Leaf Stone', bruto: 50000, em: t2 + 9000, moeda: 'gold' },   // sua, junto com a do radar
  { id: 16, descricao: '1× Water Stone', bruto: 9000, em: t2 + 9000, moeda: 'gold' },    // sua; o radar tentou e perdeu
];
const reg2 = [
  { nome: 'METAL STONE', qtd: 80, preco: 10000, resultado: 'sem-resposta', automatica: true, enviadoEm: t2, em: t2 - 3000 },
  { nome: 'Fire Stone', qtd: 80, preco: 5000, resultado: 'ganhou', automatica: true, enviadoEm: t2 + 1000, em: t2 },
  { nome: 'Leaf Stone', qtd: 80, preco: 5000, resultado: 'ganhou', automatica: true, enviadoEm: t2 + 2000, em: t2 + 1000 },
  { nome: 'Water Stone', qtd: 1, preco: 9000, resultado: 'perdeu', automatica: true, enviadoEm: t2 + 3000, em: t2 + 2000 },
];
const inv2 = { 'Metal Stone': 80, 'Fire Stone': 80, 'Leaf Stone': 90, 'Water Stone': 1 };
const r4 = Rv.atualizarManuais(null, { registro: reg2, historico: hist2, inventarioPorNome: inv2 });
ok(!r4.livro.itens['Metal Stone'], `sem resposta não protege (Metal Stone): ${JSON.stringify(r4.livro.itens)}`);
ok(!r4.livro.itens['Fire Stone'], 'radar em 2 linhas de 40 não protege');
ok(r4.livro.itens['Leaf Stone'] === 10, `sua de 10 junto com a do radar: protegida 10 → ${r4.livro.itens['Leaf Stone']}`);
ok(r4.livro.itens['Water Stone'] === 1, 'radar que perdeu não engole a sua compra');

// nome em outra caixa (catálogo x histórico) conta a proteção
const cat2 = new Map([[20, { nome: 'metal stone', categoria: 'stone' }]]);
const rev2 = Rv.inventarioRevendavel({ 20: 80 }, cat2, { manuais: { itens: { 'Metal Stone': 10 } }, reservarPedras: 2 });
ok(rev2[20] === 70, `proteção com outra caixa: 80-10=${rev2[20]}`);

// ---- 1.53.16: reparo único do livro sujo -----------------------------------------------------
const sujo = { itens: { 'Metal Stone': 80, 'Rock Stone': 3 }, pokemons: [555], vistos: ['1', '2'] };
const limpo = Rv.repararManuais(sujo);
ok(Object.keys(limpo.itens).length === 0 && limpo.reparo15316 === true, 'reparo zera a proteção dos itens');
ok(limpo.pokemons.includes(555), 'reparo mantém os pokémon comprados à mão');
const r5 = Rv.atualizarManuais(limpo, { registro: reg2, historico: hist2, inventarioPorNome: inv2 });
ok(!r5.livro.itens['Metal Stone'] && r5.livro.reparo15316 === true, 'depois do reparo, a compra do radar continua revendável');

// ---- 1.53.17: itensPresos (comprados no Mercado, presos à conta pelo jogo v1.474) ------------
const rev3 = Rv.inventarioRevendavel({ 10: 4, 11: 10, 12: 5 }, catalogo, { itensPresos: { 10: 3, 11: 10, 12: 0 } });
ok(rev3[10] === 1 && rev3[11] === 0 && rev3[12] === 5, `itensPresos desconta do revendável: Rock 4-3=1, Fire 10-10=0, Leaf 5-0=5 → ${JSON.stringify(rev3)}`);

// itensPresos não duplica com proteção manual
const rev4 = Rv.inventarioRevendavel({ 10: 5 }, catalogo, { manuais: { itens: { 'Rock Stone': 3 } }, itensPresos: { 10: 3 } });
ok(rev4[10] === 2, `itensPresos e manuais não duplicam (Math.max): 5-3=2 → ${rev4[10]}`);

console.log(falhas ? `FALHARAM ${falhas}` : 'TUDO PASSOU');
process.exit(falhas ? 1 : 0);
