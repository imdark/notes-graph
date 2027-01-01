import { ModuleRef } from '@nestjs/core';
import { PrismaClient } from '@prisma/client';

import { IndexerService } from '../../plugins/indexer';

/**
 * Migrations run before the new server takes over. Without a wait the old one
 * would take these jobs and index the notes the old way.
 */
const AFTER_THE_ROLL_MS = 10 * 60 * 1000;

/**
 * Indexes every note again, so the links already in them get the heading they
 * are under and their `key::` type.
 */
export class ReindexLinkContext1798800000000 {
  static async up(_db: PrismaClient, ref: ModuleRef) {
    await ref
      .get(IndexerService, { strict: false })
      .reindexAllWorkspaces(AFTER_THE_ROLL_MS);
  }

  static async down(_db: PrismaClient) {}
}
