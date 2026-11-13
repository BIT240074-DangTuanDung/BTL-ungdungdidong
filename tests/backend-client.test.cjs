const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const ts=require('typescript');
function client(fetch,platform='ios',secure=new Map(),url="https://example.test/api"){
 const output=ts.transpileModule(fs.readFileSync('lib/backend.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const module={exports:{}};
 const require=(id)=>id==='expo-constants'?{__esModule:true,default:{expoConfig:{hostUri:'192.168.12.44:8081'}}}:id==='react-native'?{Platform:{OS:platform}}:id==='expo-secure-store'?{getItemAsync:async key=>secure.get(key)??null,setItemAsync:async(key,value)=>secure.set(key,value),deleteItemAsync:async key=>secure.delete(key)}:(()=>{throw Error('Unexpected module '+id)})();
 new Function('module','exports','require','fetch','process',output)(module,module.exports,require,fetch,{env:{EXPO_PUBLIC_API_URL:url}});
 return module.exports;
}
test('API attaches session only after login and clears it on logout',async()=>{
 const seen=[];
 const api=client(async(url,options)=>{
 seen.push(options.headers.Authorization);
 return {ok:true,status:200,json:async()=>({data:url.endsWith('/auth/login')?{token:'test-token'}:{id:'user'}})};
 });
 await api.loginRemote('tenant','test-password');
 await api.request('/rooms');
 await api.clearSession();await api.request('/rooms');
 assert.deepEqual(seen,[undefined,'Bearer test-token','Bearer test-token',undefined]);
});
test('remembered sessions are restored from secure storage after restart',async()=>{
 const secure=new Map(),seen=[];
 const fetch=async(url,options)=>{seen.push(options.headers.Authorization);return {ok:true,status:200,json:async()=>({data:url.endsWith('/auth/login')?{token:'secure-token'}:{id:'user'}})};};
 const first=client(fetch,'ios',secure);
 await first.loginRemote('tenant','test-password',true);
 const restarted=client(fetch,'ios',secure);
 assert.equal(await restarted.restoreSession(),true);
 await restarted.request('/rooms');
 assert.deepEqual(seen,[undefined,'Bearer secure-token','Bearer secure-token']);
});
test('API reports server failure and handles 204 without parsing JSON',async()=>{
 const api=client(async()=>({ok:false,status:409,json:async()=>({error:{message:'Conflict'}})}));
 await assert.rejects(api.request('/rooms'),/Conflict/);
 const empty=client(async()=>({ok:true,status:204,json:()=>{throw Error('must not parse');}}));
 assert.equal(await empty.request('/favorites/id','DELETE'),undefined);
});
test('API loads all pages and converts numeric room fields',async()=>{
 let calls=0;
 const api=client(async()=>({ok:true,status:200,json:async()=>({data:++calls===1?Array.from({length:100},(_,id)=>({id})):[{id:100}]})}));
 assert.equal((await api.list('/rooms')).length,101);
 assert.equal(api.roomNumbers({price:'3000000.00',area:'20.5'}).price,3000000);
 assert.equal(api.roomNumbers({price:'3000000.00',area:'20.5',deposit:'999999'}).deposit,0);
});

test('guest data loader uses only public property and room endpoints',async()=>{
 const paths=[];
 const api=client(async url=>{paths.push(url);return {ok:true,status:200,json:async()=>({data:url.includes('/rooms')?[{id:'room',price:'3000000',area:'20.5'}]:[{id:'property'}]})};});
 const data=await api.loadPublic();
 assert.deepEqual(paths,['https://example.test/api/public/properties?limit=100&page=1','https://example.test/api/public/rooms?limit=100&page=1']);
 assert.equal(data.rooms[0].price,3000000);
 assert.deepEqual(data.tenants,[]);
});

test('managed media uses API origin and never leaks token to external images',async()=>{
 const api=client(async()=>({ok:true,status:200,json:async()=>({data:{token:'secret'}})}));
 await api.loginRemote('host','secret');
 assert.deepEqual(api.roomImageSource('/api/media/photo.jpg'),{uri:'https://example.test/api/media/photo.jpg',headers:{Authorization:'Bearer secret'}});
 assert.deepEqual(api.roomImageSource('https://other.test/photo.jpg'),{uri:'https://other.test/photo.jpg'});
 await api.clearSession();assert.equal(api.roomImageSource('/api/media/photo.jpg').headers,undefined);
});

test('local backend follows the Expo LAN host',()=>{
 assert.equal(client(undefined,'ios',new Map(),'local').backendUrl,'http://192.168.12.44:3001/api');
});
