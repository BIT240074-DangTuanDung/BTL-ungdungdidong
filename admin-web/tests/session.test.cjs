const { test }=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const ts=require('../node_modules/typescript');
const presentation={exports:{}};
const compile=source=>ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
new Function('exports',compile(fs.readFileSync(path.join(__dirname,'../../lib/presentation.ts'),'utf8')))(presentation.exports);
function load(fetch) {
 const values=new Map();
 const sessionStorage={getItem:key=>values.get(key),setItem:(key,value)=>values.set(key,value),removeItem:key=>values.delete(key)};
 const source=fs.readFileSync(path.join(__dirname,'../src/api.ts'),'utf8').replace('import.meta.env.VITE_API_URL',"''");
 const mod={exports:{}};
 new Function('exports','require','fetch','sessionStorage',compile(source))(mod.exports,()=>presentation.exports,fetch,sessionStorage);
 return mod.exports;
}
const ok=data=>({status:200,ok:true,json:async()=>({data})});
const expired={status:401,ok:false,json:async()=>({error:{code:'UNAUTHORIZED'}})};
test('an older Admin refresh response cannot restore a cleared session or replace a new login',async()=>{
 let release, started;
 const open=new Promise(resolve=>{started=resolve;});
 const api=load(async url=>{
  if(url.endsWith('/refresh'))return new Promise(resolve=>{release=resolve;started();});
  return expired;
 });
 api.setSession({token:'old-access',refreshToken:'old-refresh'});
 const pending=api.api('/auth/me');
 const rejection=assert.rejects(pending,/Phiên đăng nhập đã thay đổi/);
 await open;
 api.clearSession();
 api.setSession({token:'new-access',refreshToken:'new-refresh'});
 release(ok({token:'late-access',refreshToken:'late-refresh'}));
 await rejection;
 assert.equal(api.currentToken(),'new-access');
});
test('Admin login state survives a network error and logout revokes the captured session',async()=>{
 let connected=false;
 const api=load(async (url,options)=>{
  if(!connected)throw Error('offline');
  if(url.endsWith('/logout')){
   assert.equal(options.headers.Authorization,'Bearer qa-access');
   assert.deepEqual(JSON.parse(options.body),{refreshToken:'qa-refresh'});
   return {status:204,ok:true};
  }
  return ok({role:'admin'});
 });
 api.setSession({token:'qa-access',refreshToken:'qa-refresh'});
 await assert.rejects(api.api('/auth/me'),/kết nối máy chủ/);
 assert.equal(api.currentToken(),'qa-access');
 connected=true;
 assert.equal((await api.api('/auth/me')).role,'admin');
 await api.endSession();
 assert.equal(api.currentToken(),'');
});
test('a late unauthorized response body cannot clear a new Admin login', async () => {
 let releaseBody, startReading;
 const reading = new Promise(resolve => { startReading = resolve; });
 const api = load(async () => ({
  status: 401, ok: false,
  json: () => new Promise(resolve => { releaseBody = resolve; startReading(); }),
 }));
 api.setSession({token: 'old-access'});
 const pending = assert.rejects(api.api('/auth/me'), /Phiên đăng nhập đã thay đổi/);
 await reading;
 api.setSession({token: 'new-access', refreshToken: 'new-refresh'});
 releaseBody({error: {code: 'UNAUTHORIZED'}});
 await pending;
 assert.equal(api.currentToken(), 'new-access');
});
