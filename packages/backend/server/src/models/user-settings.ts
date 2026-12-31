import { Injectable } from '@nestjs/common';
import { Transactional } from '@nestjs-cls/transactional';
import z from 'zod';

import { BaseModel } from './base';

declare global {
  interface Events {
    'user.settings.updated': {
      userId: string;
    };
  }
}

const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'HH:MM, 24-hour');

/** When phone pushes other than questions may go out. Off until set. */
export const PushPolicySchema = z.object({
  /** Hold pushes between these local times; the window may wrap past midnight. */
  quietHours: z
    .object({
      start: clock,
      end: clock,
      /** An IANA zone such as America/Vancouver, taken from the user's browser. */
      timeZone: z.string().min(1).max(100),
    })
    .nullable()
    .optional(),
  /** At most this many pushes a day besides questions; 0 or unset is no limit. */
  dailyLimit: z.number().int().min(0).max(1000).nullable().optional(),
  /**
   * Pushes about sessions people run with `wf ai`: when its agent waits on
   * them, and when it is done. Each is on unless set false.
   */
  agentSessions: z
    .object({
      needsInput: z.boolean().optional(),
      done: z.boolean().optional(),
    })
    .nullable()
    .optional(),
});
export type PushPolicy = z.infer<typeof PushPolicySchema>;

export const UserSettingsSchema = z.object({
  receiveInvitationEmail: z.boolean().default(true),
  receiveMentionEmail: z.boolean().default(true),
  receiveCommentEmail: z.boolean().default(true),
  /**
   * The topics picked on the Discover page. Absent until the user saves a
   * selection, when Discover and its morning preseed use the defaults.
   */
  discoverTopics: z
    .array(z.string().trim().min(1).max(200))
    .max(100)
    .optional(),
  /** Topics a "Web search" view covers; the morning preseed skips them. */
  discoverWebTopics: z
    .array(z.string().trim().min(1).max(200))
    .max(100)
    .optional(),
  /**
   * Stories marked "Not interesting" on Discover, newest last, so every
   * device hides them and shows fewer like them.
   */
  discoverDismissed: z
    .array(
      z.object({
        id: z.string().min(1).max(2000),
        title: z.string().max(500),
        topic: z.string().max(200),
        source: z.string().max(200),
        at: z.number(),
      })
    )
    .max(500)
    .optional(),
  pushPolicy: PushPolicySchema.optional(),
  /**
   * The model and effort agent runs start on, by kind of run, as set on the
   * Agents page. A kind left out uses the router's default. Checked against
   * the router's lists when saved (registry/controller.ts), and a saved
   * choice the router no longer knows is ignored there, not here.
   */
  agentRoutes: z
    .record(
      z.string().max(40),
      z.object({ model: z.string().max(40), effort: z.string().max(40) })
    )
    .optional(),
});

export type UserSettingsInput = z.input<typeof UserSettingsSchema>;
export type UserSettings = z.infer<typeof UserSettingsSchema>;

/**
 * UserSettings Model
 */
@Injectable()
export class UserSettingsModel extends BaseModel {
  @Transactional()
  async set(userId: string, setting: UserSettingsInput) {
    const existsSetting = await this.get(userId);
    const payload = UserSettingsSchema.parse({
      ...existsSetting,
      ...setting,
    });
    await this.db.userSettings.upsert({
      where: {
        userId,
      },
      update: {
        payload,
      },
      create: {
        userId,
        payload,
      },
    });
    this.logger.debug(`UserSettings updated for user ${userId}`);
    return payload;
  }

  async get(userId: string): Promise<UserSettings> {
    const row = await this.db.userSettings.findUnique({
      where: {
        userId,
      },
    });
    return UserSettingsSchema.parse(row?.payload ?? {});
  }
}
