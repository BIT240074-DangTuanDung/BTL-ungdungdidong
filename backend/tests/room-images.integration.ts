// Explicit integration run: npx tsx tests/room-images.integration.ts
import { config } from 'dotenv';
config({path:'.env.test',override:true});
import assert from 'node:assert/strict';
import { randomUUID, randomBytes } from 'node:crypto';
import { mkdtemp, readdir, unlink, rmdir } from 'node:fs/promises';
import path from 'node:path';
import request from 'supertest';
import sharp from 'sharp';
import { PrismaClient } from '@prisma/client';
import { createApp } from '../src/app';
import { Sessions } from '../src/services/sessions';
const db=new PrismaClient();
async function cleanupImageFixtures(){
 const users=await db.user.findMany({where:{username:{startsWith:'image_test_'},fullName:'Image integration'},select:{id:true}});
 const ownerIds=users.map(user=>user.id);
 if(!ownerIds.length)return;
 const properties=await db.property.findMany({where:{ownerId:{in:ownerIds}},select:{id:true}});
 const propertyIds=properties.map(property=>property.id);
 const rooms=await db.room.findMany({where:{propertyId:{in:propertyIds}},select:{id:true}});
 const roomIds=rooms.map(room=>room.id);
 if(roomIds.length){
  await db.roomImage.deleteMany({where:{roomId:{in:roomIds}}});
  await db.roomAmenity.deleteMany({where:{roomId:{in:roomIds}}});
  await db.mediaAsset.deleteMany({where:{roomId:{in:roomIds}}});
  await db.room.deleteMany({where:{id:{in:roomIds}}});
 }
 await db.property.deleteMany({where:{id:{in:propertyIds}}});
 await db.landlordProfile.deleteMany({where:{userId:{in:ownerIds}}});
 await db.user.deleteMany({where:{id:{in:ownerIds}}});
}
async function main(){
 const target=new URL(process.env.DATABASE_URL??'');
 assert.ok(['localhost','127.0.0.1'].includes(target.hostname)&&target.pathname==='/trohome_test'&&process.env.NODE_ENV!=='production','Integration test requires isolated local trohome_test outside production');
 await cleanupImageFixtures();
 const ownerId=randomUUID(),otherId=randomUUID(),propertyId=randomUUID(),roomId=randomUUID();
 const directory=await mkdtemp(path.join(process.cwd(),'image-integration-'));
 const before={users:await db.user.count(),rooms:await db.room.count(),properties:await db.property.count()};
 try{
 const fingerprint=randomBytes(32).toString('hex');
 await db.user.createMany({data:[ownerId,otherId].map(id=>({id,username:'image_test_'+id,passwordHash:fingerprint,role:'host' as const,fullName:'Image integration',phone:''}))});
 await db.landlordProfile.createMany({data:[ownerId,otherId].map(userId=>({userId,displayName:'Image integration',status:'APPROVED' as const}))});
 await db.property.create({data:{id:propertyId,ownerId,name:'Image integration',address:'Test only'}});
 await db.room.create({data:{id:roomId,propertyId,code:'TEST',floor:1,area:20,price:1,deposit:0,electricityRate:1,waterRate:1,listed:false}});
 const sessions=new Sessions();const owner=sessions.issue(ownerId,fingerprint).token,other=sessions.issue(otherId,fingerprint).token;
 const app=createApp(db,{sessions,mediaDirectory:directory});
 const base64=(await sharp({create:{width:16,height:16,channels:3,background:'#008800'}}).png().toBuffer()).toString('base64');
 await request(app).post('/api/rooms/'+roomId+'/images').set('Authorization','Bearer '+other).send({base64}).expect(404);
 const result=await request(app).post('/api/rooms/'+roomId+'/images').set('Authorization','Bearer '+owner).send({base64});
 assert.equal(result.status,201,JSON.stringify(result.body));
 const uri=result.body.data.images[0];
 assert.equal((await db.room.findUniqueOrThrow({where:{id:roomId}})).images[0],uri);
 await request(app).get(uri).expect(401);
 await request(app).get(uri).set('Authorization','Bearer '+other).expect(404);
 await request(app).get(uri).set('Authorization','Bearer '+owner).expect(200).expect('Content-Type',/jpeg/);
 const parallel=await Promise.all([1,2].map(()=>request(app).post('/api/rooms/'+roomId+'/images').set('Authorization','Bearer '+owner).send({base64})));
 assert.ok(parallel.every(r=>r.status===201));
 assert.equal((await db.room.findUniqueOrThrow({where:{id:roomId}})).images.length,3,'Concurrent upload must preserve both images');
 await request(app).patch('/api/rooms/'+roomId).set('Authorization','Bearer '+owner).send({images:[]}).expect(200);
 assert.equal((await db.room.findUniqueOrThrow({where:{id:roomId}})).images.length,0);
 await request(app).get(uri).set('Authorization','Bearer '+owner).expect(404);
  console.log('PASS: PostgreSQL image persistence, owner isolation, private read, concurrent append, removal.');
 }finally{
 await db.roomImage.deleteMany({where:{roomId}});
 await db.roomAmenity.deleteMany({where:{roomId}});
 await db.mediaAsset.deleteMany({where:{roomId}});
 await db.room.deleteMany({where:{id:roomId}});
 await db.property.deleteMany({where:{id:propertyId}});
 await db.landlordProfile.deleteMany({where:{userId:{in:[ownerId,otherId]}}});
 await db.user.deleteMany({where:{id:{in:[ownerId,otherId]}}});
 for(const file of await readdir(directory))await unlink(path.join(directory,file));
 await rmdir(directory);
 assert.deepEqual({users:await db.user.count(),rooms:await db.room.count(),properties:await db.property.count()},before);
 console.log('PASS: temporary test rows/files removed; original row counts unchanged.');
 }
}
main().catch((error)=>{
 console.error('Image integration test failed:', error instanceof Error ? error.message : 'Unknown error');
 process.exitCode=1;
}).finally(()=>db.$disconnect());
