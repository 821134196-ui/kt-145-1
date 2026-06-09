import fs from 'fs';
import path from 'path';

type Row = Record<string, any>;

interface Statement {
  run(...params: any[]): { changes: number; lastInsertRowid?: any };
  get(...params: any[]): Row | undefined;
  all(...params: any[]): Row[];
}

interface SimpleDB {
  prepare(sql: string): Statement;
  exec(sql: string): void;
  pragma(_: string): void;
}

interface TableData {
  rows: Row[];
  autoInc: number;
}

class JsonDatabase implements SimpleDB {
  private tables: Map<string, TableData> = new Map();
  private dataPath: string;
  private dirty = false;
  private saveTimer: NodeJS.Timeout | null = null;

  constructor(dataPath: string) {
    this.dataPath = dataPath;
    this.load();
    this.scheduleAutoSave();
  }

  private load(): void {
    try {
      if (fs.existsSync(this.dataPath)) {
        const content = fs.readFileSync(this.dataPath, 'utf-8');
        const data = JSON.parse(content);
        for (const [name, tableData] of Object.entries(data)) {
          this.tables.set(name, tableData as TableData);
        }
      }
    } catch (e) {
      console.warn('加载数据库文件失败，将创建新数据库:', e);
    }
  }

  private scheduleAutoSave(): void {
    setInterval(() => {
      if (this.dirty) {
        this.save();
      }
    }, 2000);
  }

  private save(): void {
    try {
      const dir = path.dirname(this.dataPath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const data: Record<string, TableData> = {};
      for (const [name, table] of this.tables) {
        data[name] = table;
      }
      const tmpPath = this.dataPath + '.tmp';
      fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf-8');
      fs.renameSync(tmpPath, this.dataPath);
      this.dirty = false;
    } catch (e) {
      console.error('保存数据库失败:', e);
    }
  }

  private ensureTable(name: string): TableData {
    if (!this.tables.has(name)) {
      this.tables.set(name, { rows: [], autoInc: 1 });
    }
    return this.tables.get(name)!;
  }

  pragma(_: string): void {
  }

  exec(sql: string): void {
    const statements = sql.split(';').map((s) => s.trim()).filter(Boolean);
    for (const stmt of statements) {
      if (stmt.toUpperCase().startsWith('CREATE TABLE IF NOT EXISTS')) {
        const match = stmt.match(/CREATE TABLE IF NOT EXISTS (\w+)/i);
        if (match) {
          this.ensureTable(match[1]);
          this.dirty = true;
        }
      } else if (stmt.toUpperCase().startsWith('CREATE INDEX')) {
      } else if (stmt.toUpperCase().startsWith('CREATE TABLE')) {
        const match = stmt.match(/CREATE TABLE (\w+)/i);
        if (match) {
          this.tables.set(match[1], { rows: [], autoInc: 1 });
          this.dirty = true;
        }
      }
    }
  }

  prepare(sql: string): Statement {
    const trimmedSql = sql.trim();
    const upper = trimmedSql.toUpperCase();

    if (upper.startsWith('INSERT INTO')) {
      const match = trimmedSql.match(/INSERT INTO (\w+)\s*\(([^)]+)\)\s*VALUES\s*\(([^)]+)\)/i);
      if (!match) {
        throw new Error('无法解析 INSERT 语句: ' + sql);
      }
      const tableName = match[1];
      const columns = match[2].split(',').map((c) => c.trim());
      return {
        run: (...params: any[]) => {
          const table = this.ensureTable(tableName);
          const row: Row = {};
          columns.forEach((col, idx) => {
            let val = params[idx];
            if (val === undefined) val = null;
            row[col] = val;
          });
          table.rows.push(row);
          table.autoInc++;
          this.dirty = true;
          return { changes: 1, lastInsertRowid: row.id };
        },
        get: () => undefined,
        all: () => [],
      };
    }

    if (upper.startsWith('SELECT')) {
      return this.buildSelectStatement(trimmedSql);
    }

    if (upper.startsWith('UPDATE')) {
      const match = trimmedSql.match(/UPDATE (\w+)\s+SET\s+(.+?)(?:\s+WHERE\s+(.+))?$/i);
      if (!match) {
        throw new Error('无法解析 UPDATE 语句: ' + sql);
      }
      const tableName = match[1];
      const setClause = match[2];
      const whereClause = match[3];
      const assignments = this.parseSetClause(setClause);

      return {
        run: (...params: any[]) => {
          const table = this.ensureTable(tableName);
          let paramIdx = 0;
          const resolvedAssignments: Array<{ col: string; value: any }> = [];
          for (const a of assignments) {
            if (a.value === '?' || a.value === null) {
              if (a.value === '?') {
                resolvedAssignments.push({ col: a.col, value: params[paramIdx++] });
              } else {
                resolvedAssignments.push({ col: a.col, value: null });
              }
            } else if (a.value === 'COALESCE(?, name)' || a.value === 'COALESCE(?, ?)') {
              const v1 = params[paramIdx++];
              const v2 = params[paramIdx++];
              resolvedAssignments.push({ col: a.col, value: v1 !== null && v1 !== undefined ? v1 : v2 });
            } else {
              resolvedAssignments.push({ col: a.col, value: a.value });
            }
          }

          const whereFn = whereClause ? this.buildWhereFn(whereClause) : () => true;
          const whereParamStart = paramIdx;
          let changes = 0;

          for (const row of table.rows) {
            const localParams = params.slice(whereParamStart);
            if (whereFn(row, localParams)) {
              for (const a of resolvedAssignments) {
                if (a.value === undefined) continue;
                row[a.col] = a.value;
              }
              changes++;
            }
          }
          if (changes > 0) this.dirty = true;
          return { changes };
        },
        get: () => undefined,
        all: () => [],
      };
    }

    if (upper.startsWith('DELETE FROM')) {
      const match = trimmedSql.match(/DELETE FROM (\w+)(?:\s+WHERE\s+(.+))?$/i);
      if (!match) {
        throw new Error('无法解析 DELETE 语句: ' + sql);
      }
      const tableName = match[1];
      const whereClause = match[2];

      return {
        run: (...params: any[]) => {
          const table = this.ensureTable(tableName);
          if (!whereClause) {
            const len = table.rows.length;
            table.rows = [];
            if (len > 0) this.dirty = true;
            return { changes: len };
          }
          const whereFn = this.buildWhereFn(whereClause);
          const before = table.rows.length;
          table.rows = table.rows.filter((row) => !whereFn(row, params));
          const changes = before - table.rows.length;
          if (changes > 0) this.dirty = true;
          return { changes };
        },
        get: () => undefined,
        all: () => [],
      };
    }

    if (upper.startsWith('INSERT OR REPLACE')) {
      const match = trimmedSql.match(/INSERT OR REPLACE INTO (\w+)\s*\(([^)]+)\)\s*VALUES\s*\(([^)]+)\)/i);
      if (!match) {
        throw new Error('无法解析 INSERT OR REPLACE 语句: ' + sql);
      }
      const tableName = match[1];
      const columns = match[2].split(',').map((c) => c.trim());
      return {
        run: (...params: any[]) => {
          const table = this.ensureTable(tableName);
          const row: Row = {};
          columns.forEach((col, idx) => {
            let val = params[idx];
            if (val === undefined) val = null;
            row[col] = val;
          });
          const pkCol = columns[0];
          const existingIdx = table.rows.findIndex((r) => r[pkCol] === row[pkCol]);
          if (existingIdx >= 0) {
            table.rows[existingIdx] = { ...table.rows[existingIdx], ...row };
          } else {
            table.rows.push(row);
            table.autoInc++;
          }
          this.dirty = true;
          return { changes: 1 };
        },
        get: () => undefined,
        all: () => [],
      };
    }

    return {
      run: () => ({ changes: 0 }),
      get: () => undefined,
      all: () => [],
    };
  }

  private parseSetClause(setClause: string): Array<{ col: string; value: any }> {
    const result: Array<{ col: string; value: any }> = [];
    const parts: string[] = [];
    let current = '';
    let depth = 0;
    for (let i = 0; i < setClause.length; i++) {
      const ch = setClause[i];
      if (ch === '(') depth++;
      else if (ch === ')') depth--;
      if (ch === ',' && depth === 0) {
        parts.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    if (current.trim()) parts.push(current.trim());

    for (const part of parts) {
      const eqIdx = part.indexOf('=');
      if (eqIdx > 0) {
        const col = part.substring(0, eqIdx).trim();
        const value = part.substring(eqIdx + 1).trim();
        result.push({ col, value });
      }
    }
    return result;
  }

  private buildSelectStatement(sql: string): Statement {
    const match = sql.match(/SELECT\s+(.+?)\s+FROM\s+(\w+)(?:\s+WHERE\s+(.+?))?(?:\s+ORDER\s+BY\s+(.+?))?(?:\s+LIMIT\s+(\d+))?$/i);
    if (!match) {
      return {
        run: () => ({ changes: 0 }),
        get: () => undefined,
        all: () => [],
      };
    }

    const tableName = match[2];
    const whereClause = match[3];
    const orderClause = match[4];
    const limit = match[5] ? parseInt(match[5]) : undefined;

    const whereFn = whereClause ? this.buildWhereFn(whereClause) : () => true;

    return {
      run: () => ({ changes: 0 }),
      get: (...params: any[]) => {
        const table = this.tables.get(tableName);
        if (!table) return undefined;
        for (const row of table.rows) {
          if (whereFn(row, params)) return { ...row };
        }
        return undefined;
      },
      all: (...params: any[]) => {
        const table = this.tables.get(tableName);
        if (!table) return [];
        let results = table.rows.filter((row) => whereFn(row, params)).map((r) => ({ ...r }));
        if (orderClause) {
          const orderParts = orderClause.split(',').map((p) => p.trim());
          results.sort((a, b) => {
            for (const part of orderParts) {
              const [col, dir] = part.split(/\s+/);
              const cmp = this.compareValues(a[col], b[col]);
              if (cmp !== 0) return (dir?.toUpperCase() === 'DESC') ? -cmp : cmp;
            }
            return 0;
          });
        }
        if (limit !== undefined) {
          results = results.slice(0, limit);
        }
        return results;
      },
    };
  }

  private compareValues(a: any, b: any): number {
    if (a === b) return 0;
    if (a === null || a === undefined) return -1;
    if (b === null || b === undefined) return 1;
    if (typeof a === 'number' && typeof b === 'number') return a - b;
    return String(a).localeCompare(String(b));
  }

  private buildWhereFn(clause: string): (row: Row, params: any[]) => boolean {
    const tokens = this.tokenizeWhere(clause);
    let paramIdx = 0;

    const evalExpr = (row: Row, params: any[]): boolean => {
      const expr = clause.trim();

      if (expr.includes(' AND ')) {
        const parts = this.splitTopLevel(expr, 'AND');
        return parts.every((p) => this.buildWhereFn(p)(row, params));
      }
      if (expr.includes(' OR ')) {
        const parts = this.splitTopLevel(expr, 'OR');
        return parts.some((p) => this.buildWhereFn(p)(row, params));
      }

      const eqMatch = expr.match(/^(\w+)\s*=\s*\?$/i);
      if (eqMatch) {
        const col = eqMatch[1];
        const val = params[paramIdx++];
        return row[col] === val;
      }

      const inMatch = expr.match(/^(\w+)\s+IN\s*\(([^)]+)\)$/i);
      if (inMatch) {
        const col = inMatch[1];
        const placeholders = inMatch[2].split(',').filter((p) => p.trim() === '?');
        const values: any[] = [];
        for (let i = 0; i < placeholders.length; i++) {
          values.push(params[paramIdx++]);
        }
        return values.includes(row[col]);
      }

      const simpleEq = expr.match(/^(\w+)\s*=\s*(\d+|'[^']*')$/i);
      if (simpleEq) {
        const col = simpleEq[1];
        let val: any = simpleEq[2];
        if (val.startsWith("'") && val.endsWith("'")) val = val.slice(1, -1);
        else val = parseInt(val);
        return row[col] === val;
      }

      const jsonExtractMatch = expr.match(/^json_extract\(([^,]+),\s*'([^']+)'\)\s*=\s*'([^']+)'$/i);
      if (jsonExtractMatch) {
        return true;
      }

      if (expr.includes('?')) {
        const colMatch = expr.match(/^(\w+)/);
        if (colMatch) {
          params[paramIdx++];
          return true;
        }
      }

      return true;
    };

    return (row: Row, params: any[]) => {
      paramIdx = 0;
      try {
        return evalExpr(row, params);
      } catch {
        return true;
      }
    };
  }

  private tokenizeWhere(clause: string): string[] {
    const tokens: string[] = [];
    let current = '';
    let inString = false;
    let stringQuote = '';

    for (let i = 0; i < clause.length; i++) {
      const ch = clause[i];
      if (inString) {
        if (ch === stringQuote) {
          inString = false;
          current += ch;
          tokens.push(current);
          current = '';
        } else {
          current += ch;
        }
      } else if (ch === "'" || ch === '"') {
        inString = true;
        stringQuote = ch;
        current += ch;
      } else if (/\s/.test(ch)) {
        if (current) {
          tokens.push(current);
          current = '';
        }
      } else if (ch === '(' || ch === ')' || ch === ',' || ch === '=') {
        if (current) {
          tokens.push(current);
          current = '';
        }
        tokens.push(ch);
      } else {
        current += ch;
      }
    }
    if (current) tokens.push(current);
    return tokens;
  }

  private splitTopLevel(expr: string, keyword: string): string[] {
    const result: string[] = [];
    let depth = 0;
    let current = '';
    const upper = expr.toUpperCase();
    const kwUpper = keyword.toUpperCase();
    let i = 0;

    while (i < expr.length) {
      if (expr[i] === '(') depth++;
      else if (expr[i] === ')') depth--;

      if (depth === 0 && upper.substr(i, kwUpper.length + 2) === ` ${kwUpper} `) {
        if (current.trim()) result.push(current.trim());
        current = '';
        i += kwUpper.length + 2;
      } else {
        current += expr[i];
        i++;
      }
    }
    if (current.trim()) result.push(current.trim());
    return result;
  }
}

let dbInstance: SimpleDB | null = null;

export function getDatabase(): SimpleDB {
  if (!dbInstance) {
    const dbPath = path.resolve(process.cwd(), 'data', 'platform.json');
    dbInstance = new JsonDatabase(dbPath);
    initializeSchema(dbInstance);
  }
  return dbInstance;
}

function initializeSchema(db: SimpleDB) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS organizations (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS workspaces (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      name TEXT NOT NULL,
      description TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tables (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      name TEXT NOT NULL,
      description TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS views (
      id TEXT PRIMARY KEY,
      table_id TEXT NOT NULL,
      name TEXT NOT NULL,
      type TEXT NOT NULL,
      filter_config TEXT,
      sort_config TEXT,
      visible_field_ids TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS fields (
      id TEXT PRIMARY KEY,
      table_id TEXT NOT NULL,
      name TEXT NOT NULL,
      type TEXT NOT NULL,
      options TEXT NOT NULL,
      is_required INTEGER DEFAULT 0,
      is_primary INTEGER DEFAULT 0,
      description TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS records (
      id TEXT PRIMARY KEY,
      table_id TEXT NOT NULL,
      fields TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS api_keys (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      name TEXT NOT NULL,
      key_hash TEXT NOT NULL,
      key_prefix TEXT NOT NULL,
      permissions TEXT NOT NULL,
      rate_limit_per_min INTEGER,
      is_active INTEGER NOT NULL DEFAULT 1,
      last_used_at INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS automations (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      name TEXT NOT NULL,
      description TEXT,
      table_id TEXT,
      trigger TEXT NOT NULL,
      actions TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS automation_runs (
      id TEXT PRIMARY KEY,
      automation_id TEXT NOT NULL,
      status TEXT NOT NULL,
      started_at INTEGER NOT NULL,
      ended_at INTEGER,
      error_message TEXT
    );

    CREATE TABLE IF NOT EXISTS rate_limit_tracker (
      api_key_id TEXT PRIMARY KEY,
      minute_bucket INTEGER NOT NULL,
      request_count INTEGER NOT NULL DEFAULT 0
    );
  `);
}

export function now(): number {
  return Date.now();
}
