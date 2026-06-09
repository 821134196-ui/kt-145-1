import { v4 as uuidv4 } from 'uuid';
import bcrypt from 'bcryptjs';
import { getDatabase, now } from '../../core/db';
import { ApiKey, UUID } from '../../types';

function parseOptionalJSON<T>(val: string | null | undefined): T | undefined {
  if (!val) return undefined;
  try {
    return JSON.parse(val);
  } catch {
    return undefined;
  }
}

export interface ApiKeyInfo {
  id: UUID;
  organization_id: UUID;
  name: string;
  key_prefix: string;
  permissions: string[];
  rate_limit_per_min?: number;
  is_active: boolean;
  created_at: number;
  last_used_at?: number;
}

export class ApiKeyService {
  static generateKey(): { plainKey: string; prefix: string } {
    const raw = 'mdt_' + uuidv4().replace(/-/g, '') + uuidv4().replace(/-/g, '').substring(0, 16);
    const prefix = raw.substring(0, 10);
    return { plainKey: raw, prefix };
  }

  static async create(
    organizationId: UUID,
    name: string,
    options?: {
      permissions?: string[];
      rateLimitPerMin?: number;
    }
  ): Promise<{ apiKey: ApiKeyInfo; plainKey: string }> {
    const db = getDatabase();
    const id = uuidv4();
    const timestamp = now();
    const { plainKey, prefix } = this.generateKey();
    const keyHash = await bcrypt.hash(plainKey, 10);
    const permissions = options?.permissions || ['read', 'write'];

    const stmt = db.prepare(
      `INSERT INTO api_keys (id, organization_id, name, key_hash, key_prefix, permissions, rate_limit_per_min, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    stmt.run(
      id,
      organizationId,
      name,
      keyHash,
      prefix,
      JSON.stringify(permissions),
      options?.rateLimitPerMin ?? 60,
      1,
      timestamp,
      timestamp
    );

    const apiKey = this.get(id)!;
    return { apiKey, plainKey };
  }

  static get(id: UUID): ApiKeyInfo | null {
    const db = getDatabase();
    const row = db.prepare(
      'SELECT id, organization_id, name, key_prefix, permissions, rate_limit_per_min, is_active, created_at, last_used_at FROM api_keys WHERE id = ?'
    ).get(id) as any;
    if (!row) return null;
    return {
      ...row,
      permissions: parseOptionalJSON<string[]>(row.permissions) || [],
      rate_limit_per_min: row.rate_limit_per_min ?? undefined,
      is_active: !!row.is_active,
      last_used_at: row.last_used_at ?? undefined,
    };
  }

  static listByOrganization(organizationId: UUID): ApiKeyInfo[] {
    const db = getDatabase();
    const rows = db.prepare(
      'SELECT id, organization_id, name, key_prefix, permissions, rate_limit_per_min, is_active, created_at, last_used_at FROM api_keys WHERE organization_id = ? ORDER BY created_at DESC'
    ).all(organizationId) as any[];
    return rows.map((row) => ({
      ...row,
      permissions: parseOptionalJSON<string[]>(row.permissions) || [],
      rate_limit_per_min: row.rate_limit_per_min ?? undefined,
      is_active: !!row.is_active,
      last_used_at: row.last_used_at ?? undefined,
    }));
  }

  static update(id: UUID, data: { name?: string; permissions?: string[]; rateLimitPerMin?: number; isActive?: boolean }): ApiKeyInfo | null {
    const db = getDatabase();
    const existing = this.get(id);
    if (!existing) return null;

    const stmt = db.prepare(
      `UPDATE api_keys SET name = COALESCE(?, name), permissions = ?, rate_limit_per_min = ?, is_active = ?, updated_at = ? WHERE id = ?`
    );
    stmt.run(
      data.name ?? null,
      data.permissions ? JSON.stringify(data.permissions) : null,
      data.rateLimitPerMin ?? null,
      data.isActive !== undefined ? (data.isActive ? 1 : 0) : null,
      now(),
      id
    );
    return this.get(id);
  }

  static delete(id: UUID): boolean {
    const db = getDatabase();
    const result = db.prepare('DELETE FROM api_keys WHERE id = ?').run(id);
    return result.changes > 0;
  }

  static async validateKey(plainKey: string): Promise<ApiKeyInfo | null> {
    const db = getDatabase();
    if (!plainKey.startsWith('mdt_')) return null;

    const prefix = plainKey.substring(0, 10);
    const candidates = db.prepare(
      'SELECT * FROM api_keys WHERE key_prefix = ? AND is_active = 1'
    ).all(prefix) as any[];

    for (const row of candidates) {
      const valid = await bcrypt.compare(plainKey, row.key_hash);
      if (valid) {
        db.prepare('UPDATE api_keys SET last_used_at = ? WHERE id = ?').run(now(), row.id);
        return {
          id: row.id,
          organization_id: row.organization_id,
          name: row.name,
          key_prefix: row.key_prefix,
          permissions: parseOptionalJSON<string[]>(row.permissions) || [],
          rate_limit_per_min: row.rate_limit_per_min ?? undefined,
          is_active: !!row.is_active,
          created_at: row.created_at,
          last_used_at: now(),
        };
      }
    }
    return null;
  }

  static hasPermission(apiKey: ApiKeyInfo, requiredPermission: string): boolean {
    if (!apiKey.is_active) return false;
    if (apiKey.permissions.includes('admin')) return true;
    return apiKey.permissions.includes(requiredPermission);
  }
}

export class RateLimiter {
  static checkAndIncrement(apiKeyId: UUID, limitPerMin: number = 60): { allowed: boolean; remaining: number; resetAt: number } {
    const db = getDatabase();
    const nowMinute = Math.floor(Date.now() / 60000);
    const resetAt = (nowMinute + 1) * 60000;

    const row = db.prepare('SELECT * FROM rate_limit_tracker WHERE api_key_id = ?').get(apiKeyId) as any;

    if (row && row.minute_bucket === nowMinute) {
      if (row.request_count >= limitPerMin) {
        return { allowed: false, remaining: 0, resetAt };
      }
      db.prepare('UPDATE rate_limit_tracker SET request_count = request_count + 1 WHERE api_key_id = ?').run(apiKeyId);
      return { allowed: true, remaining: limitPerMin - row.request_count - 1, resetAt };
    } else {
      db.prepare(
        'INSERT OR REPLACE INTO rate_limit_tracker (api_key_id, minute_bucket, request_count) VALUES (?, ?, 1)'
      ).run(apiKeyId, nowMinute);
      return { allowed: true, remaining: limitPerMin - 1, resetAt };
    }
  }
}
