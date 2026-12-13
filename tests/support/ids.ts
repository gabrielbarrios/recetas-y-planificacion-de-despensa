import { randomUUID } from 'node:crypto';

let counter = 0;

/** Short unique suffix: valid inside usernames (letters and digits only). */
export function unique(): string {
  counter += 1;
  return `${Date.now().toString(36)}${process.pid.toString(36)}${counter.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

export interface Credentials {
  username: string;
  email: string;
  password: string;
}

export function newCredentials(prefix = 'qa'): Credentials {
  const id = unique();
  return {
    username: `${prefix}_${id}`.slice(0, 30),
    // Lower case: the API stores emails that way and the tests compare them verbatim.
    email: `${prefix}.${id}@example.test`.toLowerCase(),
    password: `Clave-${id}-ñ1`,
  };
}

export const uuid = (): string => randomUUID();
