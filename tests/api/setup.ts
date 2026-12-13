import { beforeAll } from 'vitest';
import { API_ORIGIN } from '../support/env';

// Fail fast, with a useful message, when the suite is started without its backend.
beforeAll(async () => {
  try {
    const response = await fetch(`${API_ORIGIN}/_health`);
    if (response.status !== 204) throw new Error(`status ${response.status}`);
  } catch (error) {
    throw new Error(
      `The test backend does not answer at ${API_ORIGIN} (${error instanceof Error ? error.message : String(error)}). ` +
        'Run the suite with `pnpm test:api`, which starts it.',
      { cause: error },
    );
  }
});
