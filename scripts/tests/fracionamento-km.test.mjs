import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planejarFracionamento, coberturaPorFrota } from '../km/fracionamento.mjs';
const r = (id, user, start, end, km0, km1, fleet='v') => ({ id, usuario_id: user, frota_id: fleet, status:'finalizado',
 data_inicio:`2026-09-01T${start}:00.123Z`, data_fim:`2026-09-01T${end}:00.456Z`, km_inicial:km0, km_final:km1,
 km_percorrido:km1-km0, observacao:'Original', destino:'Cliente', motivo:'Serviço' });
test('splits a surrounding trip at the precise intermediate timestamps and kilometers',()=>{
 const before=[r('outer','a','08:00','18:00',100,200),r('middle','b','10:00','12:00',120,150)];
 const p=planejarFracionamento(before);assert.equal(p.planos.length,1);assert.equal(p.planos[0].trechos.length,2);
 const [a,b]=p.planos[0].trechos;assert.equal(a.data_fim,before[1].data_inicio);assert.equal(b.data_inicio,before[1].data_fim);
 assert.deepEqual([a.km_inicial,a.km_final,b.km_inicial,b.km_final],[100,120,150,200]);
 assert.equal(a.km_percorrido,20);assert.equal(b.km_percorrido,50);assert.deepEqual(p.registros.find(x=>x.id==='middle'),before[1]);
 assert.deepEqual(coberturaPorFrota(before),coberturaPorFrota(p.registros));assert.equal(p.pendentes.length,0);
 assert.equal(planejarFracionamento(p.registros).planos.length,0);
});
test('handles several intermediates, preserves metadata and never duplicates original IDs',()=>{
 const before=[r('outer','a','08:00','18:00',100,250),r('b','b','10:00','11:00',120,140),r('c','c','13:00','14:00',160,190)];
 const p=planejarFracionamento(before);assert.equal(p.planos[0].trechos.length,3);assert.equal(p.pendentes.length,0);
 assert.equal(new Set(p.registros.map(x=>x.id)).size,p.registros.length);
 for(const t of p.planos[0].trechos){assert.equal(t.usuario_id,'a');assert.equal(t.observacao,'Original');assert.ok(t.km_final>=t.km_inicial);assert.ok(t.duracao_minutos>=0);}
});
test('corrects a late checkout or early checkin only at an exact odometer handoff',()=>{
 const p=planejarFracionamento([r('long','a','08:00','18:00',100,120),r('short','b','10:00','11:00',120,140)]);
 assert.equal(p.planos[0].trechos.length,1);assert.equal(p.planos[0].trechos[0].data_fim,'2026-09-01T10:00:00.123Z');
 assert.equal(p.planos[0].trechos[0].km_percorrido,20);
 const q=planejarFracionamento([r('short','a','10:00','11:00',100,120),r('long','b','10:59','18:00',120,140)]);
 assert.equal(q.planos[0].trechos[0].data_inicio,'2026-09-01T11:00:00.456Z');
});
test('leaves incompatible KMs, partial KM overlaps, same-driver entries and open trips untouched',()=>{
 for(const before of [
  [r('a','a','08:00','18:00',72048,72096),r('b','b','10:00','11:00',7259,7287)],
  [r('a','a','08:00','12:00',100,130),r('b','b','10:00','18:00',120,200)],
  [r('a','a','08:00','18:00',100,200),r('b','a','10:00','11:00',120,140)],
  [{...r('a','a','08:00','18:00',100,200),status:'aberto',km_final:null},r('b','b','10:00','11:00',120,140)],
 ]){const p=planejarFracionamento(before);assert.equal(p.planos.length,0);assert.deepEqual(p.registros,before);}
});
test('handles nested intermediates and retains zero-distance waiting segments',()=>{
 const before=[r('a','a','08:00','18:00',100,200),r('b','b','10:00','16:00',120,180),r('c','c','11:00','12:00',130,140)];
 const p=planejarFracionamento(before);assert.equal(p.pendentes.length,0);assert.deepEqual(coberturaPorFrota(before),coberturaPorFrota(p.registros));
 const zero=planejarFracionamento([r('a','a','08:00','18:00',100,150),r('b','b','10:00','11:00',150,150)]);
 assert.equal(zero.planos[0].trechos[1].km_percorrido,0);assert.equal(zero.pendentes.length,0);
});
test('reports invalid odometers without trying to manufacture a correction',()=>{
 const before=[r('a','a','08:00','18:00',150,100),r('b','b','10:00','11:00',120,140)];
 const p=planejarFracionamento(before);assert.equal(p.planos.length,0);assert.equal(p.pendentes.length,1);
});
