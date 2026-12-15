import {test} from 'node:test';
import assert from 'node:assert/strict';
import {planejarFracionamento} from '../km/fracionamento.mjs';
import {executarPlano,mesmosDados} from '../km/executar-fracionamento.mjs';
const record=(id,user,fleet,start,end,a,b)=>({id,usuario_id:user,frota_id:fleet,status:'finalizado',data_inicio:`2026-09-01T${start}:00.000Z`,data_fim:`2026-09-01T${end}:00.000Z`,km_inicial:a,km_final:b,km_percorrido:b-a,duracao_minutos:60,created_at:'2026-09-01T00:00:00Z',updated_at:'2026-09-01T00:00:00Z',observacao:'Preservar'});
const base=[record('parent','a','v','08:00','18:00',100,200),record('child','b','v','10:00','12:00',120,150),record('parent2','a','v2','08:00','18:00',300,400),record('child2','b','v2','10:00','12:00',320,350)];
function setup({fail=false,drift=false}={}){
 let rows=structuredClone(base);if(drift)rows[0].observacao='Alteração externa';
 let patchCount=0;const phases=[];
 const api={
  readAll:async()=>structuredClone(rows),
  insert:async added=>{rows.push(...structuredClone(added));return structuredClone(added);},
  patch:async(expected,patch)=>{patchCount++;if(fail&&patchCount===2)throw Error('Falha simulada');const row=rows.find(r=>r.id===expected.id);assert.ok(mesmosDados(expected,row,true));Object.assign(row,patch);return structuredClone(row);},
  remove:async expected=>{rows=rows.filter(r=>r.id!==expected.id);},
  auditCreate:async()=>{phases.push('PLANEJADO');return 'audit';},
  auditUpdate:async(id,data)=>{phases.push(data.fase);},
 };
 return {api,phases,get rows(){return rows;}};
}
test('executes and verifies the split while retaining intermediate records byte for byte',async()=>{
 const s=setup();const result=await executarPlano({snapshot:{km:base},plano:planejarFracionamento(base),api:s.api});
 assert.equal(result.resultado.totalDepois,6);assert.equal(result.resultado.paresDepois,0);
 assert.deepEqual(s.rows.find(r=>r.id==='child'),base[1]);assert.deepEqual(s.phases,['PLANEJADO','CONCLUIDO']);
});
test('restores all originals and removes newly created fragments if a write fails',async()=>{
 const s=setup({fail:true});await assert.rejects(()=>executarPlano({snapshot:{km:base},plano:planejarFracionamento(base),api:s.api}),/REVERTIDO/);
 assert.deepEqual(s.rows,base);assert.deepEqual(s.phases,['PLANEJADO','REVERTIDO']);
});
test('refuses an outdated snapshot without changing data or creating an audit entry',async()=>{
 const s=setup({drift:true});await assert.rejects(()=>executarPlano({snapshot:{km:base},plano:planejarFracionamento(base),api:s.api}),/Histórico mudou/);
 assert.equal(s.rows.length,4);assert.equal(s.rows[0].observacao,'Alteração externa');assert.equal(s.phases.length,0);
});
