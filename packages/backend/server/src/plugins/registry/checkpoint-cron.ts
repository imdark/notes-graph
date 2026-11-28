import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';

import { Config } from '../../base';
import { RegistryJobService } from './jobs';

/** Every hour, drop agent-run checkpoints kept past their keep. */
@Injectable()
export class CheckpointCronJobs {
  private readonly logger = new Logger(CheckpointCronJobs.name);
  private running = false;

  constructor(
    private readonly config: Config,
    private readonly jobs: RegistryJobService
  ) {}

  @Cron(CronExpression.EVERY_HOUR)
  async pruneCheckpoints() {
    if (!this.config.registry.enabled || this.running) return;
    this.running = true;
    try {
      await this.jobs.pruneCheckpoints();
    } catch (err) {
      this.logger.warn(`pruning checkpoints failed: ${(err as Error).message}`);
    } finally {
      this.running = false;
    }
  }
}
