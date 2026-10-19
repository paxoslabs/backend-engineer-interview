export interface RetryOptions {
  attempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
}

const DEFAULTS: RetryOptions = { attempts: 4, baseDelayMs: 50, maxDelayMs: 1_000 };

/**
 * Retries `fn` with exponential backoff and full jitter.
 *
 * Only use this for operations that are safe to repeat, such as reads.
 */
export async function withRetry<T>(fn: () => Promise<T>, opts: Partial<RetryOptions> = {}): Promise<T> {
  const { attempts, baseDelayMs, maxDelayMs } = { ...DEFAULTS, ...opts };
  let lastError: unknown;
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (attempt === attempts - 1) break;
      const cap = Math.min(maxDelayMs, baseDelayMs * 2 ** attempt);
      await sleep(Math.random() * cap);
    }
  }
  throw lastError;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
