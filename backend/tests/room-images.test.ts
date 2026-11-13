import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import sharp from 'sharp';
import { mkdtemp, readdir, unlink, rmdir } from 'node:fs/promises';
import path from 'node:path';
import type { PrismaClient } from '@prisma/client';
import { createApp } from '../src/app';
import { Sessions } from '../src/services/sessions';
// These fixtures exercise legacy room media without publication metadata.
process.env.MARKETPLACE_ENABLED = 'false';
process.env.JWT_SECRET = '';
const uid='10000000-0000-4000-8000-000000000001';
const rid='20000000-0000-4000-8000-000000000001';
async function fixture(role='host', own=true, count=0) {
 const directory=await mkdtemp(path.join(process.cwd(),'image-test-'));
 let room={id:rid,propertyId:uid,status:'vacant',listed:true,images:Array.from({length:count},(_,i)=>'https://example.test/'+i+'.jpg')};
 const db={user:{findUnique:async()=>({id:uid,role,passwordHash:'',disabled:false})},room:{
 findFirst:async()=>own?room:null,
 update:async(args:{data:{images:string[]}})=>{room={...room,...args.data};return room;},
 },$queryRaw:async()=>[], $transaction:async(fn:(tx:unknown)=>unknown)=>fn(db)};
 const sessions=new Sessions();const token=sessions.issue(uid).token;
 const app=createApp(db as unknown as PrismaClient,{sessions,mediaDirectory:directory});
 return {app,token,directory,getRoom:()=>room,cleanup:async()=>{for(const file of await readdir(directory))await unlink(path.join(directory,file));await rmdir(directory);}};
}
async function jpeg(){return (await sharp({create:{width:8,height:8,channels:3,background:'#ff0000'}}).jpeg().toBuffer()).toString('base64');}
test('owner uploads decoded image, stores managed URI and can read JPEG',async()=>{
 const f=await fixture();try{
 const response=await request(f.app).post('/api/rooms/'+rid+'/images').set('Authorization','Bearer '+f.token).send({base64:await jpeg()}).expect(201);
 assert.equal(response.body.data.images.length,1);
 const uri=response.body.data.images[0];assert.match(uri,/^\/api\/media\/[a-f0-9-]+\.jpg$/);
 const image=await request(f.app).get(uri).expect(200).expect('Content-Type',/image\/jpeg/);
 assert.equal((await sharp(image.body).metadata()).format,'jpeg');
 assert.equal(f.getRoom().images[0],uri);
 }finally{await f.cleanup();}
});
test('tenant, admin, guest and foreign landlord cannot upload',async()=>{
 for(const [role,own,status] of [['tenant',true,403],['admin',true,403],['host',false,404]] as const){
 const f=await fixture(role,own);try{await request(f.app).post('/api/rooms/'+rid+'/images').set('Authorization','Bearer '+f.token).send({base64:await jpeg()}).expect(status);assert.equal((await readdir(f.directory)).length,0);}finally{await f.cleanup();}}
 const f=await fixture();try{await request(f.app).post('/api/rooms/'+rid+'/images').send({base64:await jpeg()}).expect(401);}finally{await f.cleanup();}
});
test('invalid image data and SVG are rejected without writing files',async()=>{
 const f=await fixture();try{
 for(const value of ['not-an-image','<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"></svg>'])await request(f.app).post('/api/rooms/'+rid+'/images').set('Authorization','Bearer '+f.token).send({base64:Buffer.from(value).toString('base64')}).expect(400);
 assert.equal((await readdir(f.directory)).length,0);
 }finally{await f.cleanup();}
});
test('20-image limit rolls back new file',async()=>{
 const f=await fixture('host',true,20);try{await request(f.app).post('/api/rooms/'+rid+'/images').set('Authorization','Bearer '+f.token).send({base64:await jpeg()}).expect(409);assert.equal((await readdir(f.directory)).length,0);assert.equal(f.getRoom().images.length,20);}finally{await f.cleanup();}
});
test('oversized JSON rejected before decoding',async()=>{
 const f=await fixture();try{await request(f.app).post('/api/rooms/'+rid+'/images').set('Authorization','Bearer '+f.token).send({base64:'A'.repeat(9*1024*1024)}).expect(413);assert.equal((await readdir(f.directory)).length,0);}finally{await f.cleanup();}
});
