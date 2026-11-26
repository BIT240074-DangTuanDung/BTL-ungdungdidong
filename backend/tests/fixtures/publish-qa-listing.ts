import type { Express } from 'express';
import request from 'supertest';

// QA data must pass the same submission and moderation steps as a real listing.
export async function publishQaListing(
  app: Express,
  input: { roomId: string; title: string; description: string; price: string },
  landlordAuthorization: string,
  adminAuthorization: string,
) {
  const landlord = { Authorization: landlordAuthorization };
  const drafts = '/api/v1/landlord/listings';
  const draft = (await request(app).post(drafts).set(landlord).send(input).expect(201)).body.data;
  const pending = (await request(app).post(drafts + '/' + draft.id + '/submit')
    .set(landlord).send({ version: draft.version }).expect(200)).body.data;
  const published = (await request(app).post('/api/v1/admin/listings/' + draft.id + '/decision')
    .set('Authorization', adminAuthorization)
    .send({ version: pending.version, status: 'PUBLISHED', reason: 'QA moderation' }).expect(200)).body.data;
  return { draft, pending, published };
}
