import { DomainError } from './domain-error';
import type { ZodType } from 'zod';

export function parseInput<T>(schema: ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new DomainError(
      'VALIDATION_ERROR',
      result.error.issues.map((issue) => issue.message).join('; '),
    );
  }
  return result.data;
}
