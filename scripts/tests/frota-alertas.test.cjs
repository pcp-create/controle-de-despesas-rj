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
test('overlapping dates are informational and do not count as inconsistencies',()=>{
 const rows=[
  {id:'a',status:'finalizado',km_inicial:100,km_final:120,data_inicio:'2026-09-02T10:00:00Z',data_fim:'2026-09-02T12:00:00Z'},
  {id:'b',status:'finalizado',km_inicial:120,km_final:140,data_inicio:'2026-09-02T11:00:00Z',data_fim:'2026-09-02T13:00:00Z'}
 ];
 const result=mod.analisarApontamentos(rows);
 assert.equal(result.inconsistencias.size,0);
 assert.equal(result.informativos.size,2);
 const invalid=mod.analisarApontamentos([{...rows[0],km_final:90},rows[1]]);
 assert.equal(invalid.inconsistencias.size,1);
 assert.match(invalid.inconsistencias.get('a')[0],/KM final/);
 assert.equal(invalid.informativos.size,2);
});
test('touching periods do not generate overlap information',()=>{
 const result=mod.analisarApontamentos([
  {id:'a',status:'finalizado',km_inicial:100,km_final:120,data_inicio:'2026-09-02T10:00:00Z',data_fim:'2026-09-02T12:00:00Z'},
  {id:'b',status:'finalizado',km_inicial:120,km_final:140,data_inicio:'2026-09-02T12:00:00Z',data_fim:'2026-09-02T13:00:00Z'}
 ]);
 assert.equal(result.informativos.size,0);
 assert.equal(result.inconsistencias.size,0);
});
const registro=(id,ini,fim)=>({id,status:'finalizado',km_inicial:ini,km_final:fim,data_inicio:'2026-09-02T12:00:00Z'});
test('nested and overlapping KM intervals cannot create false gaps',()=>{
 const rows=[registro('a',100,200),registro('b',120,140),registro('c',180,220),registro('d',230,240)];
 const gaps=mod.calcularLacunasKm(rows);
 assert.equal(gaps.length,1);
 assert.equal(gaps[0].kmInicio,220);
 assert.equal(gaps[0].kmFim,230);
 assert.equal(gaps[0].anteriorId,'c');
 assert.equal(mod.resumirCoberturaKm(rows).diferenca,-10);
});
test('continuous coverage stays complete even with repeated trips and reversed input',()=>{
 const rows=[registro('c',250802,250821),registro('b',250784,250802),registro('a',250770,250784),registro('duplicate',250784,250802)];
 assert.equal(mod.calcularLacunasKm(rows).length,0);
 assert.equal(mod.resumirCoberturaKm(rows).diferenca,0);
 assert.equal(mod.ordenarApontamentosPorKm(rows)[0].id,'a');
});
test('invalid and open records do not invent covered intervals',()=>{
 const rows=[registro('a',100,120),registro('bad',0,-1),{...registro('open',0,null),status:'aberto'},registro('b',130,140)];
 const summary=mod.resumirCoberturaKm(rows);
 assert.equal(summary.menorKmInicial,100);
 assert.equal(summary.intervaloCoberto,40);
 assert.equal(summary.diferenca,-10);
});
test('zero-distance entry at the start of a covered stretch does not create the screenshot gap',()=>{
 const rows=[registro('before',250781,250784),registro('trip',250784,250802),registro('zero',250784,250784),registro('after',250802,250821)];
 assert.equal(mod.calcularLacunasKm(rows).length,0);
 assert.equal(mod.resumirCoberturaKm(rows).diferenca,0);
});
test('red divergences and yellow gaps are counted independently',()=>{
 const rows=[
  {...registro('a',100,120),frota_id:'f',data_inicio:'2026-09-02T10:00:00Z'},
  {...registro('b',110,130),frota_id:'f',data_inicio:'2026-09-02T12:00:00Z'},
  {...registro('c',140,150),frota_id:'f',data_inicio:'2026-09-02T14:00:00Z'},
 ];
 const counts=mod.contarPendenciasFrota({id:'f',alerta_ativo:true},rows);
 assert.equal(counts.divergencias,2); // one affected trip plus the fuel alert
 assert.equal(counts.lacunas,1);
 assert.equal(mod.ocorrenciasFrota({id:'f',alerta_ativo:true},rows),3);
 const disabled=mod.contarPendenciasFrota({id:'f',alerta_ativo:true,gera_alerta:false},rows);
 assert.equal(disabled.divergencias,0);
 assert.equal(disabled.lacunas,0);
});
test('informational time overlaps do not create red divergence badges',()=>{
 const rows=[
  {...registro('a',100,120),frota_id:'f',data_inicio:'2026-09-02T10:00:00Z',data_fim:'2026-09-02T13:00:00Z'},
  {...registro('b',120,140),frota_id:'f',data_inicio:'2026-09-02T12:00:00Z',data_fim:'2026-09-02T14:00:00Z'},
 ];
 const counts=mod.contarPendenciasFrota({id:'f',alerta_ativo:false},rows);
 assert.equal(counts.divergencias,0);
 assert.equal(counts.lacunas,0);
});
