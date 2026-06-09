import { Request, Response, NextFunction } from 'express';
import { ApiKeyService, RateLimiter, ApiKeyInfo } from '../modules/auth';

declare global {
  namespace Express {
    interface Request {
      apiKey?: ApiKeyInfo;
    }
  }
}

export async function authMiddleware(req: Request, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization || req.headers['x-api-key'] as string;
  let apiKeyStr: string | undefined;

  if (authHeader) {
    if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
      apiKeyStr = authHeader.substring(7);
    } else if (typeof authHeader === 'string' && authHeader.startsWith('mdt_')) {
      apiKeyStr = authHeader;
    }
  }

  if (!apiKeyStr) {
    return res.status(401).json({ error: '缺少 API Key' });
  }

  const apiKey = await ApiKeyService.validateKey(apiKeyStr);
  if (!apiKey) {
    return res.status(401).json({ error: '无效的 API Key' });
  }

  const rateLimit = apiKey.rate_limit_per_min ?? 60;
  const rateCheck = RateLimiter.checkAndIncrement(apiKey.id, rateLimit);

  res.setHeader('X-RateLimit-Limit', String(rateLimit));
  res.setHeader('X-RateLimit-Remaining', String(rateCheck.remaining));
  res.setHeader('X-RateLimit-Reset', String(rateCheck.resetAt));

  if (!rateCheck.allowed) {
    return res.status(429).json({
      error: '请求过于频繁',
      rate_limit: { limit: rateLimit, remaining: 0, reset_at: rateCheck.resetAt },
    });
  }

  req.apiKey = apiKey;
  next();
}

export function requirePermission(permission: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.apiKey) {
      return res.status(401).json({ error: '未认证' });
    }
    if (!ApiKeyService.hasPermission(req.apiKey, permission)) {
      return res.status(403).json({ error: `缺少权限: ${permission}` });
    }
    next();
  };
}

export function handleError(fn: (req: Request, res: Response, next: NextFunction) => Promise<any>) {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch((err) => {
      console.error('API Error:', err);
      res.status(500).json({ error: err.message || '服务器内部错误' });
    });
  };
}
