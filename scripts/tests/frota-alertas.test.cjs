const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const vm=require('node:vm');const ts=require('typescript');
const mod={};vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/frota-alertas.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText,{exports:mod});
const km=[{id:'a',frota_id:'f',status:'finalizado',km_inicial:0,km_final:10},{id:'b',frota_id:'f',status:'finalizado',km_inicial:20,km_final:30}];
test('disabled fleet ignores both fuel and KM alerts; default stays enabled',()=>{
 assert.equal(mod.ocorrenciasFrota({id:'f',gera_alerta:false,alerta_ativo:true},km),0);
 assert.equal(mod.ocorrenciasFrota({id:'f',alerta_ativo:true},km),2);
 assert.equal(mod.ocorrenciasFrota({id:'f',gera_alerta:true,alerta_ativo:false},km),1);
});
test('badge counts each enabled vehicle once, including KM-only alerts',()=>{
 const f=[{id:'f',alerta_ativo:true},{id:'b',alerta_ativo:true,gera_alerta:false},{id:'c',alerta_ativo:false}];
 assert.equal(f.filter(x=>mod.ocorrenciasFrota(x,km)>0).length,1);
});
