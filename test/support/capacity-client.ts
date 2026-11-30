import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { authHeader } from './auth.js';

export type CapacityClient = ReturnType<typeof createCapacityClient>;

export function createCapacityClient(app: INestApplication) {
  const http = () => request(app.getHttpServer());
  return {
    reserve: (programId: string, body: Record<string, unknown>) =>
      http()
        .post(`/v1/programs/${programId}/reservations`)
        .set(authHeader())
        .send(body),
    release: (
      programId: string,
      invoiceId: string,
      body: Record<string, unknown>,
    ) =>
      http()
        .post(`/v1/programs/${programId}/reservations/${invoiceId}/releases`)
        .set(authHeader())
        .send(body),
    getAvailability: (programId: string) =>
      http().get(`/v1/programs/${programId}/availability`).set(authHeader()),
    getReservation: (programId: string, invoiceId: string) =>
      http()
        .get(`/v1/programs/${programId}/reservations/${invoiceId}`)
        .set(authHeader()),
  };
}
