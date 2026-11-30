import { Inject, Injectable } from '@nestjs/common';
import { DRIZZLE, type Database } from '../../database/database.tokens.js';
import type { Program, Release, Reservation } from '../domain/models.js';
import { CapacityRepository } from '../infrastructure/capacity.repository.js';

export interface ReservationDetail {
  program: Program;
  reservation: Reservation;
  releases: Release[];
}

@Injectable()
export class CapacityQueryService {
  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    private readonly repo: CapacityRepository,
  ) {}

  getProgram(programId: string): Promise<Program> {
    return this.repo.getProgram(this.db, programId);
  }

  async getReservation(
    programId: string,
    invoiceId: string,
  ): Promise<ReservationDetail> {
    const program = await this.getProgram(programId);
    const reservation = await this.repo.getReservation(
      this.db,
      programId,
      invoiceId,
    );
    const releases = await this.repo.listReleases(this.db, reservation.id);
    return { program, reservation, releases };
  }
}
