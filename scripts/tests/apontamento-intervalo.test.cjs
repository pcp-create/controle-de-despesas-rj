const {test}=require('node:test'); const assert=require('node:assert/strict');const fs=require('node:fs');const vm=require('node:vm');const ts=require('typescript');
const mod={};vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/apontamento-intervalo.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText,{exports:mod});
const valido={frota_id:'11111111-1111-4111-8111-111111111111',usuario_id:'22222222-2222-4222-8222-222222222222',km_inicial:7248,km_final:7259,data_inicio:'2026-09-17T10:00:00-03:00',data_fim:'2026-09-17T10:30:00-03:00',destino:' Cliente ',motivo:'Visita',status:'aberto',km_percorrido:999};
test('historical gap is finalized with computed distance, duration and timezone',()=>{
 const r=mod.validarApontamentoIntervalo(valido);assert.equal(r.km_percorrido,11);assert.equal(r.duracao_minutos,30);assert.equal(r.status,'finalizado');assert.equal(r.data_inicio,'2026-09-17T13:00:00.000Z');assert.equal(r.destino,'Cliente');
});
test('rejects reversed, missing and non-finite distance or dates',()=>{
 for(const patch of [{km_inicial:null},{km_final:Infinity},{km_final:7248},{km_final:7000},{data_inicio:'inválida'},{data_fim:'2026-09-16T10:00:00Z'},{usuario_id:''},{motivo:'   '}]) assert.throws(()=>mod.validarApontamentoIntervalo({...valido,...patch}));
});
