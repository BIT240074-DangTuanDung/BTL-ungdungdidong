const assert = require('node:assert/strict');
const path = require('node:path');
const { randomBytes, randomUUID } = require('node:crypto');
const { performance } = require('node:perf_hooks');
const bcrypt = require('bcryptjs');
const request = require('supertest');

const url = new URL(process.env.TEST_DATABASE_URL);
assert.equal(url.host + url.pathname + url.search + url.hash, '127.0.0.1:55437/trohome_phase6b_qa?schema=public');
assert.notEqual(process.env.NODE_ENV, 'production');
const candidate = path.resolve(__dirname, '../node_modules/.cache/trohome-phase6c');
// Both builds use the identical V22 Prisma Client when measuring against the same QA transaction.
const previous = path.join(candidate, 'baseline/app.js');
const { PrismaClient } = require(path.join(candidate, 'client'));
const { JwtSessions } = require(path.join(candidate, 'dist/services/jwt-sessions.js'));
const { hashSecret } = require(path.join(candidate, 'dist/services/sessions.js'));
const { businessDay } = require(path.join(candidate, 'dist/services/contract-terms.js'));
const current = require(path.join(candidate, 'dist/app.js')).createApp;
const old = require(previous).createApp;
const db = new PrismaClient({ datasourceUrl: url.href, log: [{ emit: 'event', level: 'query' }] });
let queries = 0;
db.$on('query', () => { queries++; });
const marker = 'qa6c_' + randomUUID().slice(0,8);
const abort = new Error('ROLLBACK_6C');
const credential = randomBytes(20).toString('base64url');
let note;
let protectionCases = 0;
Object.assign(process.env,{
  JWT_SECRET: randomBytes(48).toString('base64url'), MARKETPLACE_ENABLED:'true',
  ACCOUNT_DELETION_ENABLED:'true', TENANCY_SIGNING_ENABLED:'true', TENANCY_REVIEWS_ENABLED:'true',
  CAMPAIGN_MODE:'enabled', REFERRAL_INTAKE_ENABLED:'false',
});

async function identity(tx) {
  const [row] = await tx.$queryRawUnsafe("SELECT current_database() AS db, inet_server_port() AS port, current_schema() AS schema, " +
    "system_identifier::text AS cluster, to_regclass('public.\"OperatingExpense\"') IS NOT NULL AS ready FROM pg_control_system()");
  assert.deepEqual(row,{db:'trohome_phase6b_qa',port:55437,schema:'public',cluster:'7712123461138935384',ready:true});
}
function authed(call, token) { return token ? call.set('Authorization','Bearer '+token) : call; }
function noSecret(body) {
  for (const key of ['passwordHash','tokenHash','credentialVersion','stack','DATABASE_URL','JWT_SECRET']) assert.ok(!Object.hasOwn(body,key));
}
async function verify(tx) {
  await identity(tx);
  const client=new Proxy(tx,{get(object,key,receiver){
    if(key==='$transaction')return ops=>Array.isArray(ops)?Promise.all(ops):ops(tx);
    return Reflect.get(object,key,receiver);
  }});
  const sessions=new JwtSessions(client,process.env.JWT_SECRET);
  const options={sessions,origins:['http://127.0.0.1:5196']};
  const api=request(current(client,options));
  const baseline=request(old(client,options));
  async function step(method, route, status, token, body) {
    note = method + ' ' + route.replace(/[a-f0-9-]{36}/g, ':id');
    await tx.$executeRawUnsafe('SAVEPOINT qa6c_http');
    const call=authed(api[method]('/api'+route),token);
    if(body)call.send(body);
    const reply=await call;
    if(reply.status>=400)await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT qa6c_http');
    await tx.$executeRawUnsafe('RELEASE SAVEPOINT qa6c_http');
    assert.equal(reply.status,status,method+' '+route.replace(/[a-f0-9-]{36}/g,':id')+' '+(reply.body.error?.code??''));
    if(reply.body.data && typeof reply.body.data==='object') noSecret(reply.body.data);
    protectionCases++;
    return reply;
  }
  note = 'account fixtures';
  const passwordHash=await bcrypt.hash(credential,12);
  const create=(suffix,role)=>tx.user.create({data:{
    username:marker+suffix,fullName:'TroHome Security QA',phone:'0900000000',passwordHash,role,
    ...(role==='tenant'?{tenant:{create:{fullName:'Security QA',phone:'0900000000'}}}:{}),
    ...(role==='host'?{landlordProfile:{create:{displayName:'Security QA',status:suffix==='suspended'?'SUSPENDED':'APPROVED'}}}:{}),
  }});
  const [admin,renter,host,otherHost,suspended,erasable,otherRenter]=await Promise.all([
    create('admin','admin'),create('tenant','tenant'),create('host','host'),create('foreign','host'),
    create('suspended','host'),create('viewer','viewer'),create('outside','tenant'),
  ]);
  const login=async(user,adminOnly=false)=>(await step('post',adminOnly?'/auth/admin-login':'/auth/login',200,undefined,
    {username:user.username,password:credential})).body.data;
  const adminSession=await login(admin,true);
  const renterSession=await login(renter);
  const hostSession=await login(host);
  assert.equal(hostSession.expiresIn, 900);
  assert.equal(bcrypt.getRounds(passwordHash), 12);
  const stored=await tx.authSession.findFirstOrThrow({where:{tokenHash:hashSecret(hostSession.token)}});
  assert.notEqual(stored.tokenHash,hostSession.token);
  await step('post','/auth/login',401,undefined,{username:renter.username,password:randomBytes(22).toString('base64url')});
  await step('post','/auth/admin-login',403,undefined,{username:host.username,password:credential});
  const sessionData=await step('get','/auth/me',200,renterSession.token);
  assert.equal(sessionData.headers['cache-control'],'no-store');
  await step('get','/admin/users',403,renterSession.token);
  await step('get','/admin/users',403,hostSession.token);
  await step('get','/admin/users',200,adminSession.token);

  note = 'property and contract fixtures';
  const ownerProperty=await tx.property.create({data:{ownerId:host.id,name:marker,address:'Địa chỉ QA',registeredRoomCount:2}});
  const room=await tx.room.create({data:{propertyId:ownerProperty.id,code:'QA6C-01',floor:1,price:2000000,deposit:0,
    area:20,electricityRate:3000,waterRate:8000,images:[],status:'occupied',currentOccupantsCount:1,maxOccupants:2}});
  const currentDay=businessDay();
  await tx.tenancy.create({data:{roomId:room.id,tenantId:renter.tenantId,startedAt:new Date(Date.now()-3600000)}});
  const contract=await tx.contract.create({data:{roomId:room.id,tenantId:renter.tenantId,monthlyRent:2000000,deposit:0,startDate:new Date(currentDay)}});
  const invoice=await tx.invoice.create({data:{contractId:contract.id,roomId:room.id,tenantId:renter.tenantId,
    period:currentDay.slice(0,7),dueDate:new Date(currentDay),rent:2000000,electricityRate:3000,waterRate:8000,
    electricityOld:0,electricityNew:0,waterOld:0,waterNew:0}});
  const foreign=(await login(otherHost)).token;
  await step('get','/contracts/'+contract.id,200,renterSession.token);
  await step('get','/contracts/'+contract.id,404,foreign);
  await step('get','/invoices/'+invoice.id,200,renterSession.token);
  await step('get','/invoices/'+invoice.id,404,foreign);
  assert.deepEqual((await step('get','/payments',200,foreign)).body.data,[]);
  const outside=(await login(otherRenter)).token;
  await step('get','/contracts/'+contract.id,404,outside);
  await step('get','/invoices/'+invoice.id,404,outside);
  assert.deepEqual((await step('get','/payments',200,outside)).body.data,[]);
  await step('patch','/rooms/'+room.id,404,foreign,{price:'1'});
  const suspendedToken=(await login(suspended)).token;
  await step('post','/properties',403,suspendedToken,{name:'QA',address:'QA',registeredRoomCount:1});

  const refreshed=(await step('post','/auth/refresh',200,undefined,{refreshToken:renterSession.refreshToken})).body.data;
  await step('post','/auth/refresh',401,undefined,{refreshToken:renterSession.refreshToken});
  await tx.authSession.updateMany({where:{tokenHash:hashSecret(refreshed.token)},data:{
    createdAt:new Date(Date.now()-120000),expiresAt:new Date(Date.now()-60000),
  }});
  await step('get','/auth/me',401,refreshed.token);
  await step('post','/auth/logout',204,refreshed.token,{refreshToken:refreshed.refreshToken});
  await step('post','/auth/refresh',401,undefined,{refreshToken:refreshed.refreshToken});
  await step('post','/auth/logout',204,foreign,{});
  await step('get','/auth/me',401,foreign);

  await step('patch','/admin/users/'+renter.id,200,adminSession.token,{disabled:true});
  await step('get','/auth/me',401,renterSession.token);
  await step('patch','/admin/users/'+renter.id,200,adminSession.token,{disabled:false});
  await step('get','/auth/me',401,renterSession.token);
  await login(renter);
  const viewer=await login(erasable);
  await step('delete','/admin/users/'+erasable.id,200,adminSession.token,{password:credential,confirmation:'XÓA',reason:'QA 6C'});
  await step('get','/auth/me',401,viewer.token);
  await step('post','/auth/refresh',401,undefined,{refreshToken:viewer.refreshToken});

  const allowed=await api.get('/api/health').set('Origin','http://127.0.0.1:5196').expect(200);
  assert.equal(allowed.headers['access-control-allow-origin'],'http://127.0.0.1:5196');
  assert.equal(allowed.headers['x-content-type-options'],'nosniff');
  const denied=await api.get('/api/health').set('Origin','https://other.example').expect(403);
  assert.equal(denied.headers['access-control-allow-origin'],undefined);
  noSecret((await api.post('/api/auth/login').send({username:'Z'.repeat(66000)}).expect(413)).body.error);
  // A separate Express instance isolates the rate-limiter budget for this QA check.
  const limits=request(current(client,options));
  for(let i=0;i<20;i++)await limits.post('/api/auth/login').send({}).expect(400);
  await limits.post('/api/auth/login').send({}).expect(429);
  await limits.post('/api/auth/refresh').send({refreshToken:'x'.repeat(43)}).expect(401);
  console.log('PASS JWT login, rotation, logout with expired access, lock/unlock revocation, deletion, ownership, CORS and request limits ('+protectionCases+' HTTP business checks)');

  const routes = [
    ['/auth/me',hostSession.token],['/v1/public/listings?cursor=&limit=20'],['/contracts?limit=20',hostSession.token],
    ['/invoices?limit=20',hostSession.token],['/landlord/finance?month='+currentDay.slice(0,7),hostSession.token],
  ];
  const describe=(sample,count)=>{
    const values=sample.slice().sort((a,b)=>a-b);
    return {p50:Number(values[Math.ceil(values.length*.5)-1].toFixed(1)),
      p95:Number(values[Math.ceil(values.length*.95)-1].toFixed(1)),avgQueries:Number((count/values.length).toFixed(1))};
  };
  for(const [route,token] of routes){
    note='benchmark '+route.split('?')[0];
    const from=async(agent)=>{
      const hit=()=>authed(agent.get('/api'+route),token);
      await hit().expect(200);
      const sample=[];const startCount=queries;
      for(let i=0;i<12;i++){const start=performance.now();await hit().expect(200);sample.push(performance.now()-start);}
      return describe(sample,queries-startCount);
    };
    const before=await from(baseline), after=await from(api);
    if(route==='/auth/me')assert.equal(before.avgQueries-after.avgQueries,1);
    console.log('PERF '+route.split('?')[0]+' '+JSON.stringify({before,after,n:12}));
  }
  note='rollback';
  throw abort;
}
async function main(){
  await db.$transaction(async tx=>{await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');await identity(tx);});
  await assert.rejects(db.$transaction(verify,{maxWait:15000,timeout:120000}),error=>{if(error===abort)return true;throw error;});
  assert.equal(note,'rollback');
  assert.equal(await db.user.count({where:{username:{startsWith:marker}}}),0);
  assert.equal(await db.property.count({where:{name:marker}}),0);
  console.log('PASS PostgreSQL QA transaction rolled back. No fixture left.');
  note = 'Admin Web reverse proxy smoke';
  const {createAdminHost} = require('../../admin-web/serve-main.cjs');
  const {once} = require('node:events');
  const backend = current(db,{release:{environment:'qa',build:'6c-candidate'}}).listen(0,'127.0.0.1');
  try {
    await once(backend,'listening');
    const adminHost=request(createAdminHost({port:5196,backendPort:backend.address().port,
      directory:path.resolve(__dirname,'../../.expo/phase6c/admin-dist')}));
    const index=await adminHost.get('/').set('Host','127.0.0.1:5196').expect(200);
    assert.match(index.headers['content-security-policy'],/frame-ancestors 'none'/);
    assert.match(index.headers['content-security-policy'],/script-src 'self'/);
    const bundle=index.text.match(/src="(\/assets\/index-[^"]+\.js)"/)?.[1];
    assert.ok(bundle);
    await adminHost.get(bundle).set('Host','127.0.0.1:5196').expect(200);
    const health=await adminHost.get('/api/health').set('Host','127.0.0.1:5196').expect(200);
    assert.equal(health.body.data.build,'6c-candidate');
    assert.equal(health.body.data.environment,'qa');
    assert.equal(health.body.data.features.referralPrograms,false);
    await adminHost.get('/api/health').set('Host','127.0.0.1:5196').set('Origin','https://other.example').expect(403);
    console.log('PASS Admin builds/assets, CSP, isolated reverse proxy to candidate Backend and denied cross-site requests.');
  } finally {
    await new Promise(resolve=>backend.close(resolve));
  }
}
main().catch(error=>{
  const lines = error.message.trim().split('\n');
  const details = lines.filter(line => /^(Invalid |Argument |Unique constraint|Foreign key|Unknown argument|Check constraint|Expected |AssertionError|HTTP )/.test(line));
  const summary = error.name === 'AssertionError' ? lines[0] : details.join(' ').slice(0, 280);
  console.error('6C QA failed at', note ?? 'database identity', error.code ?? error.name, summary);
  process.exitCode=1;
}).finally(()=>db.$disconnect());
