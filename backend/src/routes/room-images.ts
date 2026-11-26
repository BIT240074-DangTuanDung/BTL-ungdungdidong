import express, { Router } from 'express';
import type { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile, unlink } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { z } from 'zod';
import { authenticate, hostOnly } from '../middlewares/auth';
import type { SessionStore } from '../services/sessions';
import { lockRoom, ownedRoom } from '../services/access';
import { id } from '../validators';
import { ApiError, check } from '../utils/errors';
import { syncRoomDetails } from '../services/room-details';
import { publishedListingScope, invalidateRoomListings, marketplaceEnabled, requireApprovedLandlord } from '../services/marketplace';

export function roomImageRoutes(db: PrismaClient, sessions: SessionStore, directory: string) {
  const r = Router();
  const root = path.resolve(directory);
  r.post('/rooms/:id/images', authenticate(db, sessions), hostOnly, async (req, res, next) => {
    const roomId = id.parse(req.params.id);
    const room = await ownedRoom(db, res.locals.actor, roomId);
    if (marketplaceEnabled()) await requireApprovedLandlord(db, res.locals.actor);
    check(room.images.length < 20, 409, 'IMAGE_LIMIT', 'Mỗi phòng tối đa 20 ảnh.');
    next();
  }, express.json({limit:'8mb'}), async (req, res) => {
    const roomId = id.parse(req.params.id);
    const {base64} = z.object({base64:z.string().min(4).max(7_000_000).regex(/^[A-Za-z0-9+/]+={0,2}$/)}).strict().parse(req.body);
    const input = Buffer.from(base64, 'base64');
    check(input.length <= 5 * 1024 * 1024, 413, 'IMAGE_TOO_LARGE', 'Ảnh tối đa 5 MB.');
    let output: Buffer;
    try {
      const image = sharp(input, {limitInputPixels:25_000_000, failOn:'warning'});
      const meta = await image.metadata();
      check(['jpeg','png','webp','heif'].includes(meta.format ?? '') && (meta.pages ?? 1) === 1, 400, 'INVALID_IMAGE', 'Chọn ảnh JPEG, PNG, WebP hoặc HEIC tĩnh.');
      output = await image.rotate().resize({width:1920,height:1920,fit:'inside',withoutEnlargement:true}).jpeg({quality:82}).toBuffer();
    } catch (e) {
      if (e instanceof ApiError) throw e;
      throw new ApiError(400, 'INVALID_IMAGE', 'Ảnh không hợp lệ hoặc định dạng chưa được hỗ trợ.');
    }
    const name = randomUUID()+'.jpg';
    const uri = '/api/media/'+name;
    await mkdir(root, {recursive:true});
    const file = path.join(root, name);
    await writeFile(file, output, {flag:'wx'});
    try {
      const room = await db.$transaction(async tx => {
        if (marketplaceEnabled()) await requireApprovedLandlord(tx, res.locals.actor);
        await lockRoom(tx, roomId);
        const current = await ownedRoom(tx, res.locals.actor, roomId);
        check(current.images.length < 20, 409, 'IMAGE_LIMIT', 'Mỗi phòng tối đa 20 ảnh.');
        await invalidateRoomListings(tx, roomId);
        const updated = await tx.room.update({where:{id:roomId},data:{images:[...current.images,uri]}});
        if (marketplaceEnabled()) {
          const dimensions = await sharp(output).metadata();
          await tx.mediaAsset.create({ data: { ownerId: res.locals.actor.id, roomId, storageKey: name, mimeType: 'image/jpeg', byteSize: output.length, width: dimensions.width!, height: dimensions.height! } });
          await syncRoomDetails(tx, updated);
        }
        return updated;
      });
      res.status(201).json({data:room});
    } catch (e) { await unlink(file).catch(()=>{}); throw e; }
  });
  r.get('/media/:name', async (req, res, next) => {
    const name = z.string().regex(/^[a-f0-9-]{36}\.jpg$/).parse(req.params.name);
    const uri = '/api/media/'+name;
    const publicRoom = await db.room.findFirst({where:{images:{has:uri},listings:{some:{...publishedListingScope(),images:{has:uri}}}},select:{id:true}});
    if (publicRoom) {
      res.locals.publicRoomImage = true;
      return next();
    }
    return authenticate(db, sessions)(req,res,next);
  }, async (req, res) => {
    const uri = '/api/media/'+req.params.name;
    const actor = res.locals.actor;
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    const visible = res.locals.publicRoomImage || await db.room.findFirst({where:{images:{has:uri},...(actor?.role === 'admin' ? {} : { OR: [
      { listings: { some: { ...publishedListingScope(), images: { has: uri } } } },
      ...(actor?.role === 'host' ? [{property:{ownerId:actor.id}}] : []),
      ...(actor?.role === 'tenant' && actor.tenantId ? [{
        contracts: { some: {
          tenantId: actor.tenantId,
          active: true,
          startDate: { lte: today },
          OR: [{ endDate: null }, { endDate: { gt: today } }],
        } },
      }] : []),
    ] })},select:{id:true}});
    check(visible,404,'NOT_FOUND','Không tìm thấy ảnh.');
    res.setHeader('Cross-Origin-Resource-Policy','cross-origin');
    res.setHeader('Cache-Control','private, no-store');
    res.type('jpeg').sendFile(String(req.params.name), { root });
  });
  return r;
}
