// Executar em PostgreSQL descartável: PGLITE_MODULE=/caminho/pglite/dist/index.js node scripts/tests/frota-alertas-db.mjs
import fs from 'node:fs';import assert from 'node:assert/strict';
const {PGlite}=await import(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const db=new PGlite();await db.exec('create table frotas(id int primary key, alerta_ativo boolean); create table alertas_consumo(id int primary key, frota_id int, ativo boolean); insert into frotas values(1,true);');
await db.exec(fs.readFileSync('supabase/migrations/20261215000100_frotas_gera_alerta.sql','utf8'));
assert.equal((await db.query('select gera_alerta from frotas')).rows[0].gera_alerta,true);
await db.exec('update frotas set gera_alerta=false; insert into alertas_consumo values(1,1,true); update frotas set alerta_ativo=true;');
assert.equal((await db.query('select alerta_ativo from frotas')).rows[0].alerta_ativo,false);assert.equal((await db.query('select ativo from alertas_consumo')).rows[0].ativo,false);
await db.exec('update frotas set gera_alerta=true; update alertas_consumo set ativo=true;');assert.equal((await db.query('select ativo from alertas_consumo')).rows[0].ativo,true);
await db.close();console.log('PostgreSQL: padrão ativo, supressão de alertas e reativação verificados.');
