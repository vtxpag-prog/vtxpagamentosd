import type { Request, Response, NextFunction } from 'express';

interface RateLimitBucket {
  count: number;
  resetAt: number;
}

export interface RateLimiterOptions {
  windowMs: number;
  max: number;
  keyPrefix: string;
  keyGenerator?: (req: Request) => string;
  errorMessage?: string;
}

export function getClientIp(req: Request): string {
  const forwarded = req.header('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  return req.ip || req.socket.remoteAddress || 'unknown';
}

export function createMemoryRateGuard(options: RateLimiterOptions) {
  const buckets = new Map<string, RateLimitBucket>();

  const cleanup = (now: number) => {
    if (buckets.size <= 500) return;
    for (const [key, bucket] of buckets.entries()) {
      if (now >= bucket.resetAt) {
        buckets.delete(key);
      }
    }
  };

  const check = (customKey: string): { allowed: boolean; retryAfterSeconds: number } => {
    const now = Date.now();
    cleanup(now);
    const fullKey = `${options.keyPrefix}:${customKey}`;
    const existing = buckets.get(fullKey);

    if (!existing || now >= existing.resetAt) {
      buckets.set(fullKey, { count: 1, resetAt: now + options.windowMs });
      return { allowed: true, retryAfterSeconds: Math.ceil(options.windowMs / 1000) };
    }

    if (existing.count >= options.max) {
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
      };
    }

    existing.count += 1;
    return {
      allowed: true,
      retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
    };
  };

  const middleware = (req: Request, res: Response, next: NextFunction): void => {
    const key = options.keyGenerator ? options.keyGenerator(req) : getClientIp(req);
    const result = check(key);
    if (!result.allowed) {
      res.setHeader('Retry-After', String(result.retryAfterSeconds));
      res.status(429).json({
        ok: false,
        error:
          options.errorMessage ??
          'Muitas requisições em sequência. Aguarde alguns instantes e tente novamente.',
      });
      return;
    }
    next();
  };

  return { check, middleware };
}
