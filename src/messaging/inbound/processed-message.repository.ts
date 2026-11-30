import { Injectable } from '@nestjs/common';
import type { Transaction } from '../../database/database.tokens.js';
import { processedMessages } from '../../database/schema.js';

@Injectable()
export class ProcessedMessageRepository {
  async claimFirstDelivery(
    tx: Transaction,
    messageId: string,
    topic: string,
  ): Promise<boolean> {
    const claimed = await tx
      .insert(processedMessages)
      .values({ messageId, topic })
      .onConflictDoNothing()
      .returning();
    return claimed.length > 0;
  }
}
