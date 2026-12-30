import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';

import { Config } from '../../base';
import { RegistryJobService } from './jobs';

/** Every five minutes, refuse runs that waited too long to start. */
@Injectable()
export class WaitingLineCron {
  private readonly logger = new Logger(WaitingLineCron.name);
  private running = false;

  constructor(
    private readonly config: Config,
    private readonly jobs: RegistryJobService
  ) {}

  @Cron(CronExpression.EVERY_5_MINUTES)
  async refuseOverdue() {
    if (!this.config.registry.enabled || this.running) return;
    this.running = true;
    try {
      await this.jobs.refuseOverdue();
    } catch (err) {
      this.logger.warn(
        `refusing overdue runs failed: ${(err as Error).message}`
      );
    } finally {
      this.running = false;
    }
  }
}
