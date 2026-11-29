import { Injectable } from '@nestjs/common';
import type { AuthUser } from '@habitloop/common';
import { TenantDb } from '@habitloop/common/typeorm';
import type { PartnerEventDto } from '@habitloop/contracts';
import { DEFAULT_EVENTS_LIMIT, MAX_EVENTS_LIMIT } from '../dto/events.dto.js';
import { PartnerEventEntity } from '../entities/partner-event.entity.js';
import { toPartnerEventDto } from '../mappers.js';

@Injectable()
export class EventsService {
  constructor(private readonly db: TenantDb) {}

  /** The caller's own partner events, newest first (never other users' events of the same tenant). */
  async list(user: AuthUser, limit: number = DEFAULT_EVENTS_LIMIT, connectionId?: string): Promise<PartnerEventDto[]> {
    const take = Math.min(Math.max(Math.trunc(limit), 1), MAX_EVENTS_LIMIT);
    const rows = await this.db.run(user.tenantId, (m) =>
      m.getRepository(PartnerEventEntity).find({
        where: { userId: user.userId, ...(connectionId ? { connectionId } : {}) },
        order: { receivedAt: 'DESC', id: 'DESC' },
        take,
      }),
    );
    return rows.map(toPartnerEventDto);
  }
}
