import { Injectable } from '@nestjs/common';

import { CryptoHelper } from '../base';
import { BaseModel } from './base';

const REDACTED_TOKEN = '[REDACTED]';

declare global {
  interface Events {
    'user.access_token.created': {
      userId: string;
    };
    'user.access_token.revoked': {
      userId: string;
    };
  }
}

export interface CreateAccessTokenInput {
  userId: string;
  name: string;
  expiresAt?: Date | null;
}

type UserAccessToken = {
  id: string;
  name: string;
  createdAt: Date;
  expiresAt: Date | null;
};

@Injectable()
export class AccessTokenModel extends BaseModel {
  constructor(private readonly crypto: CryptoHelper) {
    super();
  }

  async list(userId: string, revealed?: false): Promise<UserAccessToken[]>;
  async list(
    userId: string,
    revealed: true
  ): Promise<(UserAccessToken & { token: string })[]>;
  async list(userId: string, revealed: boolean = false) {
    const tokens = await this.db.accessToken.findMany({
      select: { id: true, name: true, createdAt: true, expiresAt: true },
      where: { userId },
    });

    if (!revealed) return tokens;

    return tokens.map(row => ({ ...row, token: REDACTED_TOKEN }));
  }

  async create(input: CreateAccessTokenInput) {
    const token = `ut_${this.crypto.randomBytes(32).toString('base64url')}`;
    const tokenHash = this.crypto.sha256(token).toString('hex');

    const created = await this.db.accessToken.create({
      data: { token: tokenHash, ...input },
    });

    // NOTE: we only return the plaintext token once, at creation time.
    return { ...created, token };
  }

  /** Revoke the user's tokens by name: how a run's token goes when it ends. */
  async revokeByName(userId: string, name: string) {
    await this.db.accessToken.deleteMany({ where: { userId, name } });
  }

  /**
   * Revoke a name's tokens whoever they are for: an agent run's token is its
   * runner's user's, who need not be the person ending the run.
   */
  async revokeAllNamed(name: string) {
    await this.db.accessToken.deleteMany({ where: { name } });
  }

  async revoke(id: string, userId: string) {
    await this.db.accessToken.deleteMany({
      where: {
        id,
        userId,
      },
    });
  }

  async getByToken(token: string) {
    const tokenHash = this.crypto.sha256(token).toString('hex');

    const condition = [{ expiresAt: null }, { expiresAt: { gt: new Date() } }];
    const found = await this.db.accessToken.findUnique({
      where: { token: tokenHash, OR: condition },
    });

    if (found) return found;

    // Compatibility: lazy-migrate old plaintext tokens in DB.
    const legacy = await this.db.accessToken.findUnique({
      where: { token, OR: condition },
    });

    if (!legacy) return null;

    await this.db.accessToken.update({
      where: { id: legacy.id },
      data: { token: tokenHash },
    });

    return { ...legacy, token: tokenHash };
  }
}
