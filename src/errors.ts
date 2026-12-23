import type { z } from 'zod';

/** An error that is safe to show to the caller. */
export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

export const notFound = (what: string) => new AppError(404, 'not_found', `${what} was not found.`);

export const slotTaken = () =>
  new AppError(409, 'slot_taken', 'That time is no longer available. Please pick another one.');

/** Validates input and turns the first problem per field into a readable 400. */
export function parse<T extends z.ZodType>(schema: T, value: unknown): z.output<T> {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const fields: Record<string, string> = {};
  for (const issue of result.error.issues) fields[issue.path.join('.') || 'body'] ??= issue.message;
  throw new AppError(400, 'invalid_input', 'Some of the details are not valid.', { fields });
}
