const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const vm=require('node:vm');const ts=require('typescript');
const mod={};vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/consumo-frota.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:mod,Intl,Date,console,require});
const fuel=(date,liters)=>({frota_id:'f',data_despesa:date,litros_abastecidos:liters,hora_despesa:'08:00',valor:100});
const trip=(date,km)=>({frota_id:'f',status:'finalizado',data_inicio:date,data_fim:date,km_percorrido:km});
const opts={frotaId:'f',periodoIni:'2026-12-01',periodoFim:'2026-12-31',frotaKmMedia:10,frotaSaldoInicialCombustivel:5,todasDespesas:[fuel('2026-11-01',40),fuel('2026-12-02',20)],todosRegistrosKm:[trip('2026-11-15T18:00:00Z',300),trip('2026-12-03T18:00:00Z',100)]};
test('ISO timestamps deduct previous trips; period balances reconcile with whole history',()=>{
 const x=mod.calcularEstimativaVeiculo(opts);assert.equal(x.saldoInicial,15);assert.equal(x.litrosPeriodo,20);assert.equal(x.saldoFinal,25);
 const all=mod.calcularEstimativaVeiculo({...opts,periodoIni:'',periodoFim:''});assert.equal(all.saldoFinal,x.saldoFinal);
});
test('same local date boundary is used for lists and calculations; next-day UTC remains previous BRT day',()=>{
 assert.equal(mod.diaApontamentoFrota(trip('2026-12-01T02:30:00Z',50)),'2026-11-30');
 assert.equal(mod.dentroPeriodoFrota('2026-12-31','2026-12-01','2026-12-31'),true);
 assert.equal(mod.dentroPeriodoFrota('2027-01-01','2026-12-01','2026-12-31'),false);
 assert.equal(mod.dentroPeriodoFrota('2026-11-30','2026-12-01','2026-12-31'),false);
});
test('deficits remain visible and missing KM does not lower reference consumption',()=>{
 const negative=mod.calcularEstimativaVeiculo({...opts,todosRegistrosKm:[trip('2026-11-15T18:00:00Z',1000)]});assert.equal(negative.saldoInicial,-55);assert.equal(negative.saldoFinal,-35);
 const missing=mod.calcularEstimativaVeiculo({...opts,todosRegistrosKm:[]});assert.equal(missing.mediaUsada,10);assert.equal(missing.temAlerta,true);
 const real=mod.calcularConsumoRealVeiculo({...opts,todosRegistrosKm:[]});assert.equal(real.consumoRealKmL,0);
});
test('fuel and KM from other fleets and outside selected days are excluded',()=>{
 const x=mod.calcularConsumoRealVeiculo({...opts,todasDespesas:[...opts.todasDespesas,{...fuel('2026-12-05',999),frota_id:'other'}],todosRegistrosKm:[...opts.todosRegistrosKm,{...trip('2026-12-05T12:00:00Z',999),frota_id:'other'}]});assert.equal(x.litrosAbastecidos,20);assert.equal(x.kmApontado,100);assert.equal(x.consumoRealKmL,5);
});
test('missing reference never auto-calibrates from incomplete logs',()=>{
 const x=mod.calcularEstimativaVeiculo({...opts,frotaKmMedia:null});assert.equal(x.dadosSuficientes,false);assert.equal(x.mediaUsada,0);
});
test('period comparison ignores historical and registered balance while preserving separate ledger',()=>{
 const base=mod.calcularEstimativaVeiculo(opts);
 const high=mod.calcularEstimativaVeiculo({...opts,frotaSaldoInicialCombustivel:800});
 assert.equal(base.kmEstimado,200);assert.equal(base.percentual,50);
 assert.equal(high.kmEstimado,base.kmEstimado);assert.equal(high.percentual,base.percentual);
 assert.notEqual(high.saldoInicial,base.saldoInicial);
 const noFuel=mod.calcularEstimativaVeiculo({...opts,todasDespesas:[fuel('2026-11-01',800)]});
 assert.equal(noFuel.kmEstimado,0);assert.equal(noFuel.percentual,null);
});
test('RLH6B40 example yields 89 percent instead of carrying the previous balance',()=>{
 const x=mod.calcularEstimativaVeiculo({...opts,frotaKmMedia:12,frotaSaldoInicialCombustivel:781.5,todasDespesas:[fuel('2026-12-02',198.4)],todosRegistrosKm:[trip('2026-12-03T18:00:00Z',2125)]});
 assert.equal(x.percentual,89);assert.equal(x.kmEstimado,2381);assert.equal(x.kmApontado,2125);
});
