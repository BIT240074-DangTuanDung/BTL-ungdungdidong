import test from 'node:test';
import assert from 'node:assert/strict';
import type { Request, Response } from 'express';
import { Prisma, type PrismaClient } from '@prisma/client';
import { resourceRoutes } from '../src/routes/resources';

// Exercise the private bootstrap endpoint with the Prisma error returned by a pre-migration database.
for (const legacy of [true, false]) {
  test('host bootstrap reads its own properties on ' + (legacy ? 'legacy' : 'current') + ' schema', async () => {
    const db = { property: { findMany: async (args: Prisma.PropertyFindManyArgs) => {
      assert.deepEqual(args.where, { ownerId: 'host-id' });
      for (const field of ['description', 'amenities'] as const) {
        if (legacy && args.select?.[field]) throw new Prisma.PrismaClientKnownRequestError('Missing column', {
          code: 'P2022', clientVersion: 'test', meta: { column: 'Property.' + field },
        });
      }
      return legacy ? [{ id: 'property' }] : [{ id: 'property', description: 'Saved description', amenities: ['Wifi'] }];
    } } };
    const router = resourceRoutes(db as unknown as PrismaClient);
    const result = await new Promise((resolve, reject) => {
      router({ method: 'GET', url: '/properties', query: {} } as Request,
        { locals: { actor: { id: 'host-id', role: 'host' } }, json: resolve } as unknown as Response, reject);
    });
    assert.deepEqual(result, { data: [{ id: 'property', description: legacy ? '' : 'Saved description', amenities: legacy ? [] : ['Wifi'] }] });
  });
}
