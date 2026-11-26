const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const ts=require('typescript');

test('logout sends the previous session after the QA environment check and clears local storage', async () => {
 const sent=[];
 const secure=new Map();
 const api=client(async (url,{headers,body})=>{
  const route=new URL(url).pathname;
  if(route==='/api/auth/logout'){
   sent.push([headers.Authorization,JSON.parse(body).refreshToken]);
   return {ok:true,status:204};
  }
  return {ok:true,status:200,json:async()=>({data:route==='/api/health'?{environment:'qa'}:
   route==='/api/auth/login'?{token:'qa-access-token',refreshToken:'qa-refresh-token'}:{id:'tenant-qa'}})};
 },'ios',secure,'https://example.test/api','192.168.12.44:8081','qa');
 await api.loginRemote('tenant-qa','test-password',true);
 await api.logoutRemote();
 assert.deepEqual(sent,[['Bearer qa-access-token','qa-refresh-token']]);
 assert.equal(secure.size,0);
});

test('network failure preserves an existing session and a later read can recover', async () => {
 let connected=true;
 const api=client(async (url,options)=>{
  const route=new URL(url).pathname;
  if(!connected)throw new TypeError('Network request failed');
  if(route==='/api/invoices')assert.equal(options.headers.Authorization,'Bearer qa-access');
  return {ok:true,status:200,json:async()=>({data:route==='/api/auth/login'?{token:'qa-access'}:
   route==='/api/auth/me'?{id:'qa-user'}:[]})};
 });
 await api.loginRemote('qa-user','test-password');
 connected=false;
 await assert.rejects(api.list('/invoices'), /kết nối máy chủ/);
 connected=true;
 assert.deepEqual(await api.list('/invoices'),[]);
});
const presentation = { exports: {} };
new Function('exports', ts.transpileModule(fs.readFileSync('lib/presentation.ts', 'utf8'), {
 compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText)(presentation.exports);
function client(fetch,platform='ios',secure=new Map(),url="https://example.test/api",hostUri='192.168.12.44:8081',environment){
 const output=ts.transpileModule(fs.readFileSync('lib/backend.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const module={exports:{}};
 const require=(id)=>id==='./presentation'?presentation.exports:id==='expo-constants'?{__esModule:true,default:{expoConfig:{hostUri}}}:id==='react-native'?{Platform:{OS:platform}}:id==='expo-secure-store'?{getItemAsync:async key=>secure.get(key)??null,setItemAsync:async(key,value)=>secure.set(key,value),deleteItemAsync:async key=>secure.delete(key)}:(()=>{throw Error('Unexpected module '+id)})();
 new Function('module','exports','require','fetch','process',output)(module,module.exports,require,fetch,{env:{EXPO_PUBLIC_API_URL:url,EXPO_PUBLIC_TROHOME_ENVIRONMENT:environment}});
 return module.exports;
}
test('QA requires a fixed API and checks its environment before sending credentials', async () => {
 const local = client(async () => assert.fail('A QA bundle must never use Metro to infer the API'), 'ios', new Map(), 'local', '192.168.12.44:8081', 'qa');
 assert.equal(local.backendUrl, undefined);
 assert.ok(local.configurationError);
 const paths = [];
 let environment = 'main';
 const api = client(async (url, options) => {
  const path = new URL(url).pathname;
  paths.push(path);
  if (path === '/api/health') {
   assert.equal(options.headers.Authorization, undefined);
   assert.equal(options.body, undefined);
   return { ok: true, status: 200, json: async () => ({ data: { environment } }) };
  }
  return { ok: true, status: 200, json: async () => ({ data: path === '/api/auth/login' ? { token: 'qa-token' } : { id: 'qa-user' } }) };
 }, 'ios', new Map(), 'https://example.test/api', '192.168.12.44:8081', 'qa');
 await assert.rejects(api.loginRemote('qa-user', 'test-credential'), /không thuộc QA/);
 assert.deepEqual(paths, ['/api/health']);
 environment = 'qa';
 await api.loginRemote('qa-user', 'test-credential');
 assert.deepEqual(paths, ['/api/health', '/api/health', '/api/auth/login', '/api/auth/me']);
 const main = client(async (url, options) => {
  assert.ok(url.endsWith('/health'));
  assert.equal(options.body, undefined);
  assert.equal(options.headers.Authorization, undefined);
  return { ok: true, status: 200, json: async () => ({ data: { environment: 'qa' } }) };
 }, 'ios', new Map(), 'https://example.test/api', undefined, 'main');
 await assert.rejects(main.loginRemote('main-user', 'test-credential'), /không thuộc bản chính/);
});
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

test('a public health check survives login and never receives session credentials', async () => {
 const pending = [];
 const authorization = [];
 const api = client(async (url, options) => {
  if (url.endsWith('/health')) {
   authorization.push(options.headers.Authorization);
   return new Promise(resolve => pending.push(resolve));
  }
  return {ok:true,status:200,json:async()=>({data:url.endsWith('/auth/login')?{token:'test-token'}:{id:'host'}})};
 });
 const beforeLogin = api.request('/health');
 await api.loginRemote('host','test-password');
 const afterLogin = api.request('/health');
 const features = { campaigns: true };
 for (const resolve of pending) resolve({ok:true,status:200,json:async()=>({data:{ features }})});
 assert.deepEqual(await beforeLogin, { features });
 assert.deepEqual(await afterLogin, { features });
 assert.deepEqual(authorization, [undefined, undefined]);
});

test('a saved create key survives restart and a Backend rollback without making a second write', async () => {
 const source = ts.transpileModule(fs.readFileSync('lib/request-replay.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
 }).outputText;
 const key = '019d0000-0020-7000-8000-000000000001';
 const store = new Map();
 let supported = true;
 let writes = 0;
 let issued = 0;
 const secure = {
  getItemAsync: async name => store.get(name) ?? null,
  setItemAsync: async (name, value) => { store.set(name, value); },
  deleteItemAsync: async name => { store.delete(name); },
 };
 const bind = () => {
  const module = { exports: {} };
  const api = client(async (url, options) => {
   const reply = data => ({ ok: true, status: 200, json: async () => ({ data }) });
   if (url.endsWith('/health')) return reply({ features: { requestReplay: supported } });
   if (url.endsWith('/request-replays/key')) { issued++; return reply({ key }); }
   if (url.endsWith('/request-replays/property.create/' + key)) return reply({ completed: true, resourceId: 'property' });
   assert.ok(url.endsWith('/properties/replay'));
   assert.equal(options.headers['Idempotency-Key'], key);
   assert.ok([...store.values()].includes(key), 'Persist before sending the write');
   writes++;
   throw new TypeError('Failed to fetch');
  });
  new Function('module', 'exports', 'require', source)(module, module.exports, name => {
   if (name === './backend') return api;
   if (name === 'react-native') return { Platform: { OS: 'ios' } };
   if (name === 'expo-secure-store') return secure;
   throw new Error('Unexpected module ' + name);
  });
  return { api, replay: module.exports };
 };
 const first = bind();
 const name = first.replay.replayStorageName('00000000-0000-4000-8000-000000000002', 'property.create');
 await assert.rejects(first.replay.submitReplay(name, true, k => first.api.requestWithReplayKey('/properties/replay', { name: 'A' }, k)),
  error => error instanceof first.api.WriteOutcomeUnknownError);
 supported = false;
 const reopened = bind();
 assert.equal(await reopened.replay.readPendingReplay(name), key);
 await assert.rejects(reopened.replay.submitReplay(name, undefined, () => { writes++; }), /Có thao tác chưa rõ kết quả/);
 supported = true;
 assert.deepEqual(await reopened.replay.checkReplay(name, 'property.create'), { completed: true, resourceId: 'property' });
 assert.equal(await reopened.replay.readPendingReplay(name), null);
 assert.equal(writes, 1);
 assert.equal(issued, 1);

 const campaign = reopened.replay.replayStorageName('00000000-0000-4000-8000-000000000002', 'campaign.create');
 const rejection = new reopened.api.BackendError('Khu trọ không thuộc tài khoản của bạn.', 404);
 const definitelyRejected = error => error === rejection;
 await assert.rejects(reopened.replay.submitReplay(campaign, true, async () => { throw rejection; }, definitelyRejected),
  error => error === rejection);
 assert.equal(await reopened.replay.readPendingReplay(campaign), null);

 const lostResponse = new reopened.api.WriteOutcomeUnknownError('Mất kết nối');
 await assert.rejects(reopened.replay.submitReplay(campaign, true, async () => { throw lostResponse; }, definitelyRejected),
  error => error === lostResponse);
 await assert.rejects(reopened.replay.submitReplay(campaign, true, async () => { throw rejection; }, definitelyRejected),
  error => error === rejection);
 assert.equal(await reopened.replay.readPendingReplay(campaign), key);
});

test('Admin keeps sessions when refresh loses the network and does not replay a write', async () => {
 const source = fs.readFileSync('admin-web/src/api.ts', 'utf8').replace('import.meta.env.VITE_API_URL', 'undefined');
 const output = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
 }).outputText;
 const module = { exports: {} };
 const stored = new Map();
 const storage = { getItem: key => stored.get(key), setItem: (key, value) => stored.set(key, value), removeItem: key => stored.delete(key) };
 const calls = [];
 let online = false;
 const fetch = async (url, options) => {
  calls.push([url, options.method]);
  if (url.endsWith('/auth/refresh')) {
   if (!online) throw new TypeError('Failed to fetch');
   return { ok:true, status:200, json:async () => ({ data:{token:'next',refreshToken:'next-refresh'} }) };
  }
  return { ok:false, status:401 };
 };
 new Function('module', 'exports', 'require', 'fetch', 'sessionStorage', output)(
  module, module.exports, () => presentation.exports, fetch, storage,
 );
 const api = module.exports;
 api.setSession({ token:'old', refreshToken:'old-refresh' });
 await assert.rejects(api.api('/admin/users'), error => error.status === 0);
 assert.equal(api.currentToken(), 'old');
 assert.equal(stored.get('trohome.admin.refresh'), 'old-refresh');
 online = true;
 await assert.rejects(api.api('/admin/users/qa', 'DELETE', {}), error => error.status === 409);
 assert.equal(api.currentToken(), 'next');
 assert.deepEqual(calls, [['/api/admin/users', 'GET'], ['/api/auth/refresh', 'POST'],
  ['/api/admin/users/qa', 'DELETE'], ['/api/auth/refresh', 'POST']]);
});

test('API errors retain private validation diagnostics without exposing technical text on screen', async () => {
 const api = client(async () => ({ ok: false, status: 400, json: async () => ({
  error: { message: 'Invalid request.', fields: [{ path: 'cursor', message: 'Unrecognized key: "cursor"' }] },
 }) }));
 await assert.rejects(api.request('/v1/public/listings'), error => {
  assert.equal(error.status, 400);
  assert.match(error.message, /Thông tin đã nhập chưa hợp lệ/);
  assert.doesNotMatch(error.message, /cursor|Invalid request/);
  assert.match(error.diagnostics, /Unrecognized key/);
  return true;
 });
 assert.equal(presentation.exports.displayText({ label: 'Bản ghi' }, 'Chưa rõ'), 'Chưa rõ');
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

test('startup skips the API without a saved session and after local logout', async () => {
 const secure = new Map();
 const fetch = async url => ({
  ok: true, status: 200,
  json: async () => ({data: url.endsWith('/auth/login') ? {token:'saved-token'} : {id:'user',role:'tenant'}}),
 });
 const offline = () => { throw new Error('Startup must not call the API without a matching session'); };
 assert.equal(await client(offline,'ios',secure).loadSavedUser(),null);
 const api = client(fetch,'ios',secure);
 await api.loginRemote('tenant','test-password',true);
 await api.clearSession();
 assert.equal(await client(offline,'ios',secure).loadSavedUser(),null);
});

test('startup preserves a remembered session during a network failure and clears it after an auth 401', async () => {
 const secure = new Map();
 const login = async url => ({
  ok:true,status:200,
  json:async()=>({data:url.endsWith('/auth/login')?{token:'saved-token'}:{id:'owner',role:'host'}}),
 });
 await client(login,'ios',secure).loginRemote('host','test-password',true);
 const account = {id:'owner',role:'host'};
 let state = 'offline';
 const restarted = client(async (url, options) => {
  assert.equal(new URL(url).pathname,'/api/auth/me');
  assert.equal(options.headers.Authorization,'Bearer saved-token');
  if (state === 'offline') throw new TypeError('Network request failed');
  if (state === 'expired') return {ok:false,status:401,json:async()=>({error:{code:'UNAUTHORIZED'}})};
  return {ok:true,status:200,json:async()=>({data:account})};
 },'ios',secure);
 await assert.rejects(restarted.loadSavedUser(), /Không thể kết nối máy chủ/);
 assert.equal(secure.size,1);
 state = 'online';
 assert.deepEqual(await restarted.loadSavedUser(),account);
 state = 'expired';
 assert.equal(await restarted.loadSavedUser(),null);
 assert.equal(secure.size,0);
});

test('a session saved for one Backend is never sent to another Backend', async () => {
 const secure = new Map();
 const fetch = async url => ({
  ok:true,status:200,json:async()=>({data:url.endsWith('/auth/login')?{token:'qa-token'}:{id:'user'}}),
 });
 await client(fetch,'ios',secure,'http://192.168.1.10:41877/api').loginRemote('host','test-password',true);
 const unexpectedRequest = () => { throw new Error('Cross-environment session transmission'); };
 assert.equal(await client(unexpectedRequest,'ios',secure,'local').loadSavedUser(),null);
 assert.equal(secure.size,1);
});

test('startup retries an interrupted refresh and saves the rotated session for the next launch', async () => {
 const secure = new Map();
 const response = (status, data) => ({ok:status === 200,status,json:async()=>({data,error:{}})});
 const user = {id:'tenant',role:'tenant'};
 const first = client(async url => response(200,url.endsWith('/auth/login')
  ? {token:'old-access',refreshToken:'old-refresh'} : user),'ios',secure);
 await first.loginRemote('tenant','test-password',true);

 let offline = true;
 let refreshes = 0;
 const fetch = async (url, options) => {
  if (url.endsWith('/auth/refresh')) {
   assert.equal(JSON.parse(options.body).refreshToken,'old-refresh');
   refreshes++;
   if (offline) throw new TypeError('Network request failed');
   return response(200,{token:'new-access',refreshToken:'new-refresh'});
  }
  return options.headers.Authorization === 'Bearer new-access' ? response(200,user) : response(401);
 };
 const startup = client(fetch,'ios',secure);
 await assert.rejects(startup.loadSavedUser(), /Không thể kết nối máy chủ/);
 assert.equal(secure.size,1);
 offline = false;
 assert.deepEqual(await startup.loadSavedUser(),user);
 assert.deepEqual(await client(fetch,'ios',secure).loadSavedUser(),user);
 assert.equal(refreshes,2);
});

test('a rejected write refreshes the session without replaying the write', async () => {
 const response=(status,data)=>({ok:status===200,status,json:async()=>({data,error:{}})});
 const user={id:'tenant',role:'tenant'};
 const calls=[];
 const api=client(async (url,options)=>{
  const path=new URL(url).pathname;
  calls.push([path,options.method,options.headers.Authorization]);
  if(path.endsWith('/auth/login')) return response(200,{token:'old-access',refreshToken:'old-refresh'});
  if(path.endsWith('/auth/refresh')) return response(200,{token:'new-access',refreshToken:'new-refresh'});
  if(path.endsWith('/inquiries')) return response(401);
  return response(200,user);
 });
 await api.loginRemote('tenant','test-password');
 await assert.rejects(api.request('/inquiries','POST',{}),/Kiểm tra trạng thái hiện tại/);
 assert.equal(calls.filter(([path])=>path.endsWith('/inquiries')).length,1);
 await api.request('/rooms');
 assert.equal(calls.at(-1)[2],'Bearer new-access');
});
test('API reports server failure and handles 204 without parsing JSON',async()=>{
 const api=client(async()=>({ok:false,status:409,json:async()=>({error:{message:'Conflict'}})}));
 await assert.rejects(api.request('/rooms'),/Dữ liệu đã thay đổi/);
 const empty=client(async()=>({ok:true,status:204,json:()=>{throw Error('must not parse');}}));
 assert.equal(await empty.request('/favorites/id','DELETE'),undefined);
});

test('room and listing business errors retain the authenticated session', async () => {
 const paths = [];
 const api = client(async (url, options) => {
  const path = new URL(url).pathname;
  paths.push(path);
  if (path.endsWith('/auth/login')) return {ok:true,status:200,json:async()=>({data:{token:'owner-token',refreshToken:'owner-refresh'}})};
  assert.equal(options.headers.Authorization, 'Bearer owner-token');
  if (path.endsWith('/rooms')) return {ok:false,status:409,json:async()=>({error:{message:'Tên hoặc mã phòng đã có'}})};
  if (path.endsWith('/submit')) return {ok:false,status:403,json:async()=>({error:{message:'Hồ sơ chủ trọ chưa được phê duyệt'}})};
  return {ok:true,status:200,json:async()=>({data:{id:'owner'}})};
 });
 await api.loginRemote('owner', 'test-password');
 await assert.rejects(api.request('/rooms', 'POST', {}), /Tên hoặc mã phòng đã có/);
 await assert.rejects(api.request('/v1/landlord/listings/draft/submit', 'POST', {version:1}), /chưa được phê duyệt/);
 assert.deepEqual(await api.request('/auth/me'), {id:'owner'});
 assert.deepEqual(paths, ['/api/auth/login','/api/auth/me','/api/rooms','/api/v1/landlord/listings/draft/submit','/api/auth/me']);
});

test('public Marketplace server or network errors keep the tenant session', async () => {
 const paths = [];
 const api = client(async (url, options) => {
  const path = new URL(url).pathname;
  paths.push(path);
  if (path.endsWith('/auth/login')) return {ok:true,status:200,json:async()=>({data:{token:'tenant-token',refreshToken:'tenant-refresh'}})};
  assert.equal(options.headers.Authorization, 'Bearer tenant-token');
  if (path.endsWith('/public/listings')) return {ok:false,status:500};
  if (path.endsWith('/public/listings/room')) throw new Error('Failed to fetch');
  return {ok:true,status:200,json:async()=>({data:{id:'tenant',role:'tenant'}})};
 });
 await api.loginRemote('tenant', 'test-password');
 await assert.rejects(api.requestPage('/v1/public/listings'), /Máy chủ đang gặp sự cố/);
 await assert.rejects(api.request('/v1/public/listings/room'), /Không thể kết nối máy chủ/);
 assert.deepEqual(await api.request('/auth/me'), {id:'tenant',role:'tenant'});
 assert.deepEqual(paths, ['/api/auth/login','/api/auth/me','/api/v1/public/listings','/api/v1/public/listings/room','/api/auth/me']);
});
test('API loads all pages and converts numeric room fields',async()=>{
 let calls=0;
 const api=client(async()=>({ok:true,status:200,json:async()=>({data:++calls===1?Array.from({length:100},(_,id)=>({id})):[{id:100}]})}));
 assert.equal((await api.list('/rooms')).length,101);
 assert.equal(api.roomNumbers({price:'3000000.00',area:'20.5'}).price,3000000);
 assert.equal(api.roomNumbers({price:'3000000.00',area:'20.5',deposit:'999999'}).deposit,0);
});

test('contract pagination preserves existing filters and requests successive pages', async () => {
 const seen = [];
 const api = client(async url => {
  const query = new URL(url).searchParams;
  seen.push(Object.fromEntries(query));
  return { ok: true, status: 200, json: async () => ({
   data: query.get('page') === '1' ? Array.from({length:100}, (_, id) => ({id})) : [{id:100}],
  }) };
 });
 const rows = await api.list('/contracts?details=1&status=ended');
 assert.equal(rows.length, 101);
 assert.deepEqual(seen, ['1', '2'].map(page => ({details:'1', status:'ended', limit:'100', page})));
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
 assert.equal(client(undefined,'android',new Map(),'local').backendUrl,'http://192.168.12.44:3001/api');
 assert.equal(client(undefined,'android',new Map(),'local','localhost:8081').backendUrl,'http://10.0.2.2:3001/api');
});

test('login distinguishes invalid credentials, server failure and unreachable API',async()=>{
 for(const [status,message] of [[401,'Tên đăng nhập hoặc mật khẩu không đúng.'],[500,'Máy chủ đang gặp sự cố. Vui lòng thử lại.'],[0,'Không thể kết nối máy chủ. Vui lòng kiểm tra mạng.']]){
  const api=client(async(url,options)=>{
   assert.equal(url,'http://192.168.12.44:3001/api/auth/login');
   assert.equal(options.method,'POST');
   if(!status)throw new TypeError('Network request failed');
   return {ok:false,status,json:async()=>{throw Error('not JSON');}};
  },'ios',new Map(),'local');
  await assert.rejects(api.loginRemote('fixture','fixture-password'),{message});
 }
});

for (const role of ['host', 'tenant']) {
 test(role + ' keeps its verified session and rooms when property loading fails', async () => {
  const calls = [];
  let propertyStatus = 500;
  const api = client(async (url, options) => {
   const path = new URL(url).pathname;
   calls.push([path, options.headers.Authorization]);
   const status = path === '/api/properties' ? propertyStatus : 200;
   const data = path === '/api/auth/login' ? {token:'test-token'}
    : path === '/api/auth/me' ? {id:'test-user',role}
    : path === '/api/rooms' ? [{id:'authorized-room'}] : [];
   return {ok:status === 200,status,json:async()=>({data})};
  });
  const user = await api.loginRemote('fixture', 'fixture-password', true);
  let warnings = 0;
  const home = await api.loadRemote(user, () => { warnings++; });
  assert.equal(home.user.id, user.id);
  assert.equal(home.data.rooms[0].id, 'authorized-room');
  assert.equal(warnings, 1);
  assert.deepEqual(calls.slice(0, 3).map(([path]) => path), ['/api/auth/login','/api/auth/me','/api/properties']);
  assert.equal((await api.request('/auth/me')).role, role);
  assert.equal(calls.at(-1)[1], 'Bearer test-token');
  await assert.rejects(api.loadRemote(user), {status:500});
  propertyStatus = 401;
  await assert.rejects(api.loadRemote(user, () => { warnings++; }), {status:401});
  assert.equal(warnings, 1);
 });
}
