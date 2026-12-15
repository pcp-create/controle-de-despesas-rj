import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { planejarFracionamento, coberturaPorFrota, paresSobrepostos } from './fracionamento.mjs';

const campos = ['data_inicio','data_fim','km_inicial','km_final','km_percorrido','duracao_minutos'];
const patchDe = row => Object.fromEntries(campos.map(k => [k,row[k]]));
export function mesmosDados(a,b, metadados = false) {
  return Object.keys(a).filter(k => metadados || !['updated_at','created_at'].includes(k)).every(k => {
    if (['data_inicio','data_fim'].includes(k) && a[k] != null && b[k] != null) return Date.parse(a[k]) === Date.parse(b[k]);
    return JSON.stringify(a[k]) === JSON.stringify(b[k]);
  });
}

/** Grava com comparação de versões e compensação integral em caso de falha. */
export async function executarPlano({ snapshot, plano, api, registrar = () => {} }) {
  const frotas = new Set(plano.planos.map(p => p.original.frota_id));
  const fresh = await api.readAll();
  const before = snapshot.km.filter(r => frotas.has(r.frota_id));
  const atuais = fresh.filter(r => frotas.has(r.frota_id));
  const byId = new Map(atuais.map(r => [r.id,r]));
  if (before.length !== atuais.length || before.some(r => !byId.has(r.id) || !mesmosDados(r,byId.get(r.id),true))) {
    throw Error('Histórico mudou desde a leitura. Gere um novo snapshot antes de aplicar. Nenhuma alteração foi feita.');
  }
  const now = new Date().toISOString();
  const existentes = new Set(snapshot.km.map(r => r.id));
  const novos = plano.planos.flatMap(p => p.trechos.filter(r => !existentes.has(r.id)).map(r => ({...r,created_at:now,updated_at:now})));
  const auditoria = { rotina:'fracionamento_km', executor:'sistema_service_role', fase:'PLANEJADO',
    resumo:plano.resumo, originaisETrechos:plano.planos, protegidoIds:plano.protegidos };
  const auditId = await api.auditCreate(auditoria);
  registrar({ fase:'INICIO', auditId, novosIds:novos.map(r=>r.id) });
  try {
    if (novos.length) {
      registrar({ fase:'ANTES_INSERCAO', novosIds:novos.map(r=>r.id) });
      const inserted = await api.insert(novos);
      if (inserted.length !== novos.length || novos.some(r => !inserted.some(i => i.id === r.id && mesmosDados(r,i)))) throw Error('Falha na conferência dos novos trechos');
      registrar({ fase:'NOVOS_INSERIDOS', registros:inserted });
    }
    for (const p of plano.planos) {
      const first = p.trechos.find(r => r.id === p.original.id);
      if (!first) throw Error('O plano precisa preservar o ID original');
      registrar({ fase:'ANTES_AJUSTE', id:p.original.id, original:p.original, novo:first });
      const actual = await api.patch(p.original,patchDe(first));
      if (!mesmosDados(first,actual)) throw Error('Resultado diferente do trecho planejado');
      registrar({ fase:'AJUSTADO', registro:actual });
    }
    const after = await api.readAll();
    const afterById = new Map(after.map(r=>[r.id,r]));
    for (const r of plano.planos.flatMap(p=>p.trechos)) if (!afterById.has(r.id) || !mesmosDados(r,afterById.get(r.id))) throw Error('Conferência final divergente');
    const protegidosSemAlteracao = plano.protegidos.filter(id=>!plano.planos.some(p=>p.original.id===id));
    for (const id of protegidosSemAlteracao) {
      const original=snapshot.km.find(r=>r.id===id);
      if (!afterById.has(id) || !mesmosDados(original,afterById.get(id),true)) throw Error('Um apontamento intermediário foi alterado');
    }
    if (JSON.stringify(coberturaPorFrota(before)) !== JSON.stringify(coberturaPorFrota(after.filter(r=>frotas.has(r.frota_id))))) throw Error('Cobertura física de KM divergente');
    const resultado={ ...plano.resumo, paresDepois:paresSobrepostos(after).length, auditId,
      totalDepois:after.length, intermediariosPreservados:protegidosSemAlteracao.length };
    await api.auditUpdate(auditId,{...auditoria,fase:'CONCLUIDO',resultado});
    registrar({ fase:'CONCLUIDO', resultado });
    return { resultado, after };
  } catch (error) {
    registrar({ fase:'FALHA', erro:error.message });
    const problemas=[];
    const current=new Map((await api.readAll()).map(r=>[r.id,r]));
    for (const p of [...plano.planos].reverse()) {
      const actual=current.get(p.original.id);
      const planned=p.trechos.find(r=>r.id===p.original.id);
      if (actual && mesmosDados(p.original,actual)) continue;
      if (!actual || !mesmosDados(planned,actual)) { problemas.push(p.original.id); continue; }
      try { await api.patch(actual,patchDe(p.original)); } catch { problemas.push(p.original.id); }
    }
    for (const r of novos) {
      const actual=current.get(r.id);if(!actual)continue;
      if(!mesmosDados(r,actual)){problemas.push(r.id);continue;}
      try { await api.remove(actual); } catch { problemas.push(r.id); }
    }
    const fase=problemas.length?'REVERSAO_PARCIAL':'REVERTIDO';
    registrar({fase,problemas});
    try {await api.auditUpdate(auditId,{...auditoria,fase,erro:error.message,problemas});}catch{}
    throw Error(`${error.message}. ${fase}${problemas.length?': '+problemas.join(','):''}`);
  }
}

async function main() {
  const args=Object.fromEntries(process.argv.slice(2).map(s=>{const i=s.indexOf('=');return i<0?[s,true]:[s.slice(0,i),s.slice(i+1)];}));
  if(!args['--snapshot'])throw Error('Use --snapshot=/caminho/snapshot.json [--apply --actor-name=Nome]');
  const snapshot=JSON.parse(fs.readFileSync(args['--snapshot'],'utf8'));
  const plano=planejarFracionamento(snapshot.km);
  console.log(JSON.stringify(plano.resumo,null,2));
  if(!args['--apply'])return;
  if(!args['--actor-name'])throw Error('Informe --actor-name para a auditoria');
  const base=(process.env.NEXT_PUBLIC_SUPABASE_URL||'').replace(/\/$/,'');
  const key=process.env.SUPABASE_SERVICE_ROLE_KEY;
  if(!key||new URL(base).hostname!==snapshot.project)throw Error('Credenciais e snapshot precisam ser do mesmo projeto');
  const runDir=path.join(path.dirname(args['--snapshot']),`execucao-${new Date().toISOString().replace(/[:.]/g,'-')}`);
  fs.mkdirSync(runDir,{mode:0o700});
  const write=(name,data)=>fs.writeFileSync(path.join(runDir,name),JSON.stringify(data,null,2),{mode:0o600});
  write('snapshot.json',snapshot);write('plano.json',plano);
  async function rest(table,query='',method='GET',body) {
    const response=await fetch(`${base}/rest/v1/${table}?${query}`,{method,headers:{apikey:key,Authorization:`Bearer ${key}`,'Content-Type':'application/json',Prefer:'return=representation'},body:body===undefined?undefined:JSON.stringify(body)});
    if(!response.ok)throw Error(`${method} ${table}: HTTP ${response.status} ${await response.text()}`);
    return response.status===204?[]:response.json();
  }
  const users=await rest('profiles',new URLSearchParams({select:'id,nome,perfil,ativo',nome:'ilike.*'+args['--actor-name'].trim().replace(/\s+/g,'*')+'*'}));
  const admins=users.filter(u=>u.ativo&&u.perfil==='administrador');
  if(admins.length!==1)throw Error('O solicitante deve corresponder a um único administrador ativo');
  const actor=admins[0];write('solicitante.json',{id:actor.id,nome:actor.nome,executor:'sistema_service_role'});
  const filter=expected=>{
    const q=new URLSearchParams({id:'eq.'+expected.id});
    for(const k of ['updated_at','frota_id','usuario_id','status',...campos]) q.set(k,expected[k]==null?'is.null':'eq.'+expected[k]);
    return q.toString();
  };
  const api={
    async readAll(){let rows=[];for(let offset=0;;offset+=500){const page=await rest('controle_km',`select=*&order=id.asc&offset=${offset}&limit=500`);rows.push(...page);if(page.length<500)return rows;}},
    insert:rows=>rest('controle_km','','POST',rows),
    async patch(expected,patch){const rows=await rest('controle_km',filter(expected),'PATCH',{...patch,updated_at:new Date().toISOString()});if(rows.length!==1)throw Error('Registro alterado por outra operação: '+expected.id);return rows[0];},
    async remove(expected){const rows=await rest('controle_km',filter(expected),'DELETE');if(rows.length!==1)throw Error('Trecho mudou antes da reversão: '+expected.id);},
    async auditCreate(details){const id=randomUUID();await rest('auditoria','','POST',{id,user_id:actor.id,acao:'UPDATE',entidade:'controle_km',detalhes:JSON.stringify({...details,solicitante:actor.nome})});return id;},
    auditUpdate:(id,details)=>rest('auditoria','id=eq.'+id,'PATCH',{detalhes:JSON.stringify({...details,solicitante:actor.nome})}),
  };
  const result=await executarPlano({snapshot,plano,api,registrar:event=>fs.appendFileSync(path.join(runDir,'journal.jsonl'),JSON.stringify({em:new Date().toISOString(),...event})+'\n',{mode:0o600})});
  write('resultado.json',result.resultado);write('depois.json',result.after);
  console.log(JSON.stringify({resultado:result.resultado,backup:runDir,solicitante:actor.nome},null,2));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(error=>{console.error(error.message);process.exitCode=1;});
