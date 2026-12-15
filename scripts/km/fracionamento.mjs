import { createHash } from 'node:crypto';

const inicio = r => Date.parse(r.data_inicio);
const fim = r => Date.parse(r.data_fim);
const valido = r => r.status === 'finalizado' && Number.isFinite(inicio(r)) && Number.isFinite(fim(r)) && fim(r) > inicio(r)
  && Number.isFinite(r.km_inicial) && Number.isFinite(r.km_final) && r.km_final >= r.km_inicial;
const contem = (a, b) => inicio(a) <= inicio(b) && fim(b) <= fim(a);
const sobrepoe = (a, b) => a.frota_id === b.frota_id && a.usuario_id !== b.usuario_id
  && Math.max(inicio(a), inicio(b)) < Math.min(fim(a), fim(b));
const duracao = r => fim(r) - inicio(r);

function idTrecho(raiz, trecho) {
  const h = createHash('sha256').update(JSON.stringify([raiz, trecho.data_inicio, trecho.data_fim, trecho.km_inicial, trecho.km_final])).digest('hex');
  return `${h.slice(0,8)}-${h.slice(8,12)}-5${h.slice(13,16)}-8${h.slice(17,20)}-${h.slice(20,32)}`;
}
function trecho(base, data_inicio, data_fim, km_inicial, km_final) {
  return { ...base, data_inicio, data_fim, km_inicial, km_final,
    km_percorrido: km_final - km_inicial, duracao_minutos: Math.round((Date.parse(data_fim) - Date.parse(data_inicio)) / 60000) };
}
function separar(alvo, intermediario) {
  if (contem(alvo, intermediario)) {
    if (alvo.km_inicial <= intermediario.km_inicial && intermediario.km_final <= alvo.km_final) {
      return [
        trecho(alvo, alvo.data_inicio, intermediario.data_inicio, alvo.km_inicial, intermediario.km_inicial),
        trecho(alvo, intermediario.data_fim, alvo.data_fim, intermediario.km_final, alvo.km_final),
      ].filter(r => duracao(r) !== 0 || r.km_inicial !== r.km_final);
    }
  }
  // Odômetros iguais na troca identificam o limite exato; não se estimam KMs.
  if (alvo.km_final === intermediario.km_inicial && inicio(alvo) < inicio(intermediario)) {
    return [trecho(alvo, alvo.data_inicio, intermediario.data_inicio, alvo.km_inicial, alvo.km_final)];
  }
  if (alvo.km_inicial === intermediario.km_final && fim(intermediario) < fim(alvo)) {
    return [trecho(alvo, intermediario.data_fim, alvo.data_fim, alvo.km_inicial, alvo.km_final)];
  }
  return null;
}

export function paresSobrepostos(registros) {
  const rows = registros.filter(r => r.status === 'finalizado' && Number.isFinite(inicio(r)) && Number.isFinite(fim(r)) && fim(r) > inicio(r)).sort((a,b) => inicio(a) - inicio(b) || a.id.localeCompare(b.id));
  const pairs = [];
  for (let i = 0; i < rows.length; i++) for (let j = i + 1; j < rows.length && inicio(rows[j]) < fim(rows[i]); j++) {
    if (sobrepoe(rows[i], rows[j])) pairs.push([rows[i], rows[j]]);
  }
  return pairs;
}

export function coberturaPorFrota(registros) {
  const porFrota = new Map();
  for (const r of registros.filter(valido)) {
    const intervalos = porFrota.get(r.frota_id) ?? [];
    if (r.km_final > r.km_inicial) intervalos.push([r.km_inicial, r.km_final]);
    porFrota.set(r.frota_id, intervalos);
  }
  return [...porFrota].sort(([a],[b]) => a.localeCompare(b)).map(([frota, ranges]) => {
    const merged = [];
    for (const [a,b] of ranges.sort((x,y) => x[0] - y[0] || x[1] - y[1])) {
      const ultimo = merged.at(-1);
      if (ultimo && a <= ultimo[1]) ultimo[1] = Math.max(ultimo[1], b);
      else merged.push([a,b]);
    }
    return [frota, merged];
  });
}

/** Produz um plano sem gravar. Somente usa limites já medidos em outro apontamento. */
export function planejarFracionamento(originais) {
  let registros = originais.map(r => ({ ...r }));
  const raiz = new Map(originais.map(r => [r.id, r.id]));
  const operacoes = new Map();
  const protegidos = new Set();
  for (let pass = 0; pass <= originais.length * 4; pass++) {
    let mudou = false;
    const pairs = paresSobrepostos(registros);
    // Resolve primeiro os intervalos contidos; depois as trocas parcialmente sobrepostas.
    pairs.sort(([a,b],[c,d]) => Number(contem(c,d) || contem(d,c)) - Number(contem(a,b) || contem(b,a)));
    for (const [a,b] of pairs) {
      if (!valido(a) || !valido(b)) continue;
      const [alvo, intermediario] = contem(a,b) ? [a,b] : contem(b,a) ? [b,a] : duracao(a) >= duracao(b) ? [a,b] : [b,a];
      const partes = separar(alvo, intermediario);
      if (!partes?.length || partes.some(r => !valido(r))) continue;
      const origem = raiz.get(alvo.id);
      const ops = operacoes.get(origem) ?? [];
      ops.push({ alvoId: alvo.id, intermediarioId: intermediario.id, motivo: partes.length > 1 ? 'fracionamento' : 'ajuste_limite_temporal' });
      operacoes.set(origem, ops);
      protegidos.add(raiz.get(intermediario.id));
      partes.forEach((r,i) => {
        r.id = i === 0 ? alvo.id : idTrecho(origem, r);
        if (i > 0 && registros.some(existente => existente.id === r.id)) throw Error('ID de trecho já existente');
        raiz.set(r.id, origem);
      });
      registros = registros.flatMap(r => r.id === alvo.id ? partes : [r]);
      mudou = true;
      break; // Reavalia após cada divisão: vários intermediários podem estar no mesmo original.
    }
    if (!mudou) break;
    if (pass === originais.length * 4) throw Error('Limite de fracionamentos excedido');
  }
  if (JSON.stringify(coberturaPorFrota(originais)) !== JSON.stringify(coberturaPorFrota(registros))) {
    throw Error('O plano alteraria a cobertura física de KM de algum veículo');
  }
  const planos = [...operacoes].map(([id, ops]) => ({
    original: originais.find(r => r.id === id),
    trechos: registros.filter(r => raiz.get(r.id) === id), operacoes: ops,
  }));
  const pendentes = paresSobrepostos(registros).map(([a,b]) => ({ a, b, motivo: 'KMs ou limites incompatíveis; não é possível escolher a correção sem presumir informações' }));
  return { planos, protegidos: [...protegidos], registros, pendentes,
    resumo: { apontamentosAnalisados: originais.length, paresAntes: paresSobrepostos(originais).length, paresDepois: pendentes.length,
      originaisAlterados: planos.length, trechosFinais: planos.reduce((sum,p) => sum + p.trechos.length, 0), novosRegistros: registros.length - originais.length } };
}
