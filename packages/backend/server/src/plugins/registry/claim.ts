/**
 * The claim a runner sends with what it writes to its job: the `claimSeq` it
 * was given when it claimed it. Once its lease lapsed and the job was claimed
 * again, its writes are answered 409 and it is to stop. A runner that sends
 * no claim (an older one) is taken at its word.
 */
import type { RegistryJob } from '@prisma/client';

import { BadRequest, HttpRequestError } from '../../base';
import { ReportRefused } from '../../models/registry-job';

/** `claim` from a JSON body (a number) or a query (its digits). */
export function parseClaim(value: unknown): number | undefined {
  if (value === undefined || value === null) return undefined;
  const claim =
    typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  if (typeof claim !== 'number' || !Number.isInteger(claim)) {
    throw new BadRequest('claim must be an integer');
  }
  return claim;
}

function conflict(refused: ReportRefused): HttpRequestError {
  const error = new HttpRequestError({ message: refused.message });
  error.status = 409;
  return error;
}

/**
 * Refuse a claim the job, as read, has moved on from: before the call says
 * anything else about the job, stores a file or hands a question on. The
 * write itself checks again, under a lock (models' `holdClaim`).
 */
export function assertClaim(job: RegistryJob, claim: number | undefined): void {
  if (claim !== undefined && claim !== job.claimSeq) {
    throw conflict(new ReportRefused(job));
  }
}

/** A runner's write, its refusal answered as 409. */
export async function orConflict<T>(write: Promise<T>): Promise<T> {
  try {
    return await write;
  } catch (err) {
    throw err instanceof ReportRefused ? conflict(err) : err;
  }
}
