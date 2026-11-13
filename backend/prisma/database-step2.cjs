// Operational setup only: does not run tests, seed, reset, or restore data.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
process.loadEnvFile(path.resolve('.env'));
const source = new URL(process.env.DATABASE_URL || '');
if (process.env.NODE_ENV === 'production' || !['localhost','127.0.0.1'].includes(source.hostname) || source.pathname !== '/trohome_db' || (source.searchParams.get('schema') || 'public') !== 'public') throw Error('Only local trohome_db/public is supported.');
const pgBin = process.env.PG_BIN || 'C:/Program Files/PostgreSQL/15/bin';
const pgEnv = {...process.env,PGHOST:source.hostname,PGPORT:source.port||'5432',PGUSER:decodeURIComponent(source.username),PGPASSWORD:decodeURIComponent(source.password),PGDATABASE:'trohome_db'};
function postgres(tool,args,database='trohome_db') {
 const result=spawnSync(path.join(pgBin,tool+(process.platform==='win32'?'.exe':'')),args,{env:{...pgEnv,PGDATABASE:database},encoding:'utf8'});
 if(result.status!==0)throw Error(tool+' failed; connection details withheld.');
 return result.stdout.trim();
}
function migrate(url){
 const result=spawnSync(process.execPath,['node_modules/prisma/build/index.js','migrate','deploy'],{env:{...process.env,DATABASE_URL:url},encoding:'utf8'});
 if(result.status!==0)throw Error('Migration failed. Inspect migration state locally; no reset or rollback was attempted.');
 console.log('Migrations applied successfully.');
}
function main(){
 const action=process.argv[2];
 if(action==='deploy'){
  const directory=path.resolve('backups');fs.mkdirSync(directory,{recursive:true});
  const file=path.join(directory,'before-step2-'+Date.now()+'.dump');
  postgres('pg_dump',['-Fc','-f',file]);
  console.log('Backup saved: backups/'+path.basename(file));
  migrate(source.toString());
 }else if(action==='prepare-test'){
  const testUrl=new URL(source);testUrl.pathname='/trohome_test';
  const envFile=path.resolve('.env.test');
  if(fs.existsSync(envFile)){
   const existing=fs.readFileSync(envFile,'utf8');
   if(!existing.includes('DATABASE_URL='+testUrl.toString()+'\n'))throw Error('Existing .env.test differs; not overwritten.');
  }
  const marker='TroHome isolated test database';
  const exists=postgres('psql',['-X','-At','-v','ON_ERROR_STOP=1','-c',"SELECT count(*) FROM pg_database WHERE datname='trohome_test'"],'postgres');
  if(exists==='0'){
   postgres('psql',['-X','-v','ON_ERROR_STOP=1','-c','CREATE DATABASE trohome_test'],'postgres');
   postgres('psql',['-X','-v','ON_ERROR_STOP=1','-c',"COMMENT ON DATABASE trohome_test IS 'TroHome isolated test database'"],'postgres');
  }else{
   const description=postgres('psql',['-X','-At','-v','ON_ERROR_STOP=1','-c',"SELECT shobj_description(oid,'pg_database') FROM pg_database WHERE datname='trohome_test'"],'postgres');
   if(description!==marker)throw Error('Existing database has no TroHome marker; left untouched.');
  }
  migrate(testUrl.toString());
  if(!fs.existsSync(envFile))fs.writeFileSync(envFile,'# Local only; never commit credentials.\nDATABASE_URL='+testUrl.toString()+'\nNODE_ENV=test\n',{flag:'wx',mode:0o600});
  console.log('Prepared trohome_test and .env.test; no records copied and no tests run.');
 }else throw Error('Use deploy or prepare-test.');
}
try {main();}catch(e){console.error(e instanceof Error?e.message:'Database setup failed.');process.exitCode=1;}
