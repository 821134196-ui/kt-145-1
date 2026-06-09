import { v4 as uuidv4 } from 'uuid';
import { getDatabase, now } from '../../core/db';
import {
  Organization,
  Workspace,
  Table,
  View,
  Field,
  BaseEntity,
  ViewType,
  FieldType,
  FieldOptions,
} from '../../types';

function parseOptionalJSON<T>(val: string | null | undefined): T | undefined {
  if (!val) return undefined;
  try {
    return JSON.parse(val);
  } catch {
    return undefined;
  }
}

function toOptionalJSON(val: any): string | null {
  if (val === undefined || val === null) return null;
  return JSON.stringify(val);
}

export class OrganizationService {
  static create(name: string, description?: string): Organization {
    const db = getDatabase();
    const id = uuidv4();
    const timestamp = now();
    const stmt = db.prepare(
      'INSERT INTO organizations (id, name, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?)'
    );
    stmt.run(id, name, description || null, timestamp, timestamp);
    return this.get(id)!;
  }

  static get(id: string): Organization | null {
    const db = getDatabase();
    const row = db.prepare('SELECT * FROM organizations WHERE id = ?').get(id) as any;
    return row || null;
  }

  static list(): Organization[] {
    const db = getDatabase();
    const rows = db.prepare('SELECT * FROM organizations ORDER BY created_at DESC').all() as any[];
    return rows;
  }

  static update(id: string, data: Partial<Pick<Organization, 'name' | 'description'>>): Organization | null {
    const db = getDatabase();
    const existing = this.get(id);
    if (!existing) return null;
    const stmt = db.prepare('UPDATE organizations SET name = COALESCE(?, name), description = ?, updated_at = ? WHERE id = ?');
    stmt.run(data.name ?? null, data.description ?? null, now(), id);
    return this.get(id);
  }

  static delete(id: string): boolean {
    const db = getDatabase();
    const result = db.prepare('DELETE FROM organizations WHERE id = ?').run(id);
    return result.changes > 0;
  }
}

export class WorkspaceService {
  static create(organizationId: string, name: string, description?: string): Workspace {
    const db = getDatabase();
    const id = uuidv4();
    const timestamp = now();
    const stmt = db.prepare(
      'INSERT INTO workspaces (id, organization_id, name, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
    );
    stmt.run(id, organizationId, name, description || null, timestamp, timestamp);
    return this.get(id)!;
  }

  static get(id: string): Workspace | null {
    const db = getDatabase();
    const row = db.prepare('SELECT * FROM workspaces WHERE id = ?').get(id) as any;
    return row || null;
  }

  static listByOrganization(organizationId: string): Workspace[] {
    const db = getDatabase();
    const rows = db.prepare('SELECT * FROM workspaces WHERE organization_id = ? ORDER BY created_at DESC').all(organizationId) as any[];
    return rows;
  }

  static update(id: string, data: Partial<Pick<Workspace, 'name' | 'description'>>): Workspace | null {
    const db = getDatabase();
    const existing = this.get(id);
    if (!existing) return null;
    const stmt = db.prepare('UPDATE workspaces SET name = COALESCE(?, name), description = ?, updated_at = ? WHERE id = ?');
    stmt.run(data.name ?? null, data.description ?? null, now(), id);
    return this.get(id);
  }

  static delete(id: string): boolean {
    const db = getDatabase();
    const result = db.prepare('DELETE FROM workspaces WHERE id = ?').run(id);
    return result.changes > 0;
  }
}

export class TableService {
  static create(workspaceId: string, name: string, description?: string): Table {
    const db = getDatabase();
    const id = uuidv4();
    const timestamp = now();
    const stmt = db.prepare(
      'INSERT INTO tables (id, workspace_id, name, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
    );
    stmt.run(id, workspaceId, name, description || null, timestamp, timestamp);
    return this.get(id)!;
  }

  static get(id: string): Table | null {
    const db = getDatabase();
    const row = db.prepare('SELECT * FROM tables WHERE id = ?').get(id) as any;
    return row || null;
  }

  static listByWorkspace(workspaceId: string): Table[] {
    const db = getDatabase();
    const rows = db.prepare('SELECT * FROM tables WHERE workspace_id = ? ORDER BY created_at DESC').all(workspaceId) as any[];
    return rows;
  }

  static update(id: string, data: Partial<Pick<Table, 'name' | 'description'>>): Table | null {
    const db = getDatabase();
    const existing = this.get(id);
    if (!existing) return null;
    const stmt = db.prepare('UPDATE tables SET name = COALESCE(?, name), description = ?, updated_at = ? WHERE id = ?');
    stmt.run(data.name ?? null, data.description ?? null, now(), id);
    return this.get(id);
  }

  static delete(id: string): boolean {
    const db = getDatabase();
    const result = db.prepare('DELETE FROM tables WHERE id = ?').run(id);
    return result.changes > 0;
  }
}

export class ViewService {
  static create(
    tableId: string,
    name: string,
    type: ViewType,
    options?: {
      filter_config?: any;
      sort_config?: any;
      visible_field_ids?: string[];
    }
  ): View {
    const db = getDatabase();
    const id = uuidv4();
    const timestamp = now();
    const stmt = db.prepare(
      `INSERT INTO views (id, table_id, name, type, filter_config, sort_config, visible_field_ids, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    stmt.run(
      id,
      tableId,
      name,
      type,
      toOptionalJSON(options?.filter_config),
      toOptionalJSON(options?.sort_config),
      toOptionalJSON(options?.visible_field_ids),
      timestamp,
      timestamp
    );
    return this.get(id)!;
  }

  static get(id: string): View | null {
    const db = getDatabase();
    const row = db.prepare('SELECT * FROM views WHERE id = ?').get(id) as any;
    if (!row) return null;
    return {
      ...row,
      filter_config: parseOptionalJSON(row.filter_config),
      sort_config: parseOptionalJSON(row.sort_config),
      visible_field_ids: parseOptionalJSON(row.visible_field_ids),
    };
  }

  static listByTable(tableId: string): View[] {
    const db = getDatabase();
    const rows = db.prepare('SELECT * FROM views WHERE table_id = ? ORDER BY created_at').all(tableId) as any[];
    return rows.map((row) => ({
      ...row,
      filter_config: parseOptionalJSON(row.filter_config),
      sort_config: parseOptionalJSON(row.sort_config),
      visible_field_ids: parseOptionalJSON(row.visible_field_ids),
    }));
  }

  static update(
    id: string,
    data: Partial<Pick<View, 'name' | 'filter_config' | 'sort_config' | 'visible_field_ids'>>
  ): View | null {
    const db = getDatabase();
    const existing = this.get(id);
    if (!existing) return null;
    const stmt = db.prepare(
      `UPDATE views SET name = COALESCE(?, name), filter_config = ?, sort_config = ?, visible_field_ids = ?, updated_at = ? WHERE id = ?`
    );
    stmt.run(
      data.name ?? null,
      toOptionalJSON(data.filter_config),
      toOptionalJSON(data.sort_config),
      toOptionalJSON(data.visible_field_ids),
      now(),
      id
    );
    return this.get(id);
  }

  static delete(id: string): boolean {
    const db = getDatabase();
    const result = db.prepare('DELETE FROM views WHERE id = ?').run(id);
    return result.changes > 0;
  }
}

export class FieldService {
  static create(
    tableId: string,
    name: string,
    type: FieldType,
    options: FieldOptions,
    extras?: {
      is_required?: boolean;
      is_primary?: boolean;
      description?: string;
    }
  ): Field {
    const db = getDatabase();
    const id = uuidv4();
    const timestamp = now();

    if (extras?.is_primary) {
      db.prepare('UPDATE fields SET is_primary = 0 WHERE table_id = ?').run(tableId);
    }

    const stmt = db.prepare(
      `INSERT INTO fields (id, table_id, name, type, options, is_required, is_primary, description, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    stmt.run(
      id,
      tableId,
      name,
      type,
      JSON.stringify(options),
      extras?.is_required ? 1 : 0,
      extras?.is_primary ? 1 : 0,
      extras?.description || null,
      timestamp,
      timestamp
    );
    return this.get(id)!;
  }

  static get(id: string): Field | null {
    const db = getDatabase();
    const row = db.prepare('SELECT * FROM fields WHERE id = ?').get(id) as any;
    if (!row) return null;
    return {
      ...row,
      options: JSON.parse(row.options),
      is_required: !!row.is_required,
      is_primary: !!row.is_primary,
    };
  }

  static listByTable(tableId: string): Field[] {
    const db = getDatabase();
    const rows = db.prepare('SELECT * FROM fields WHERE table_id = ? ORDER BY created_at').all(tableId) as any[];
    return rows.map((row) => ({
      ...row,
      options: JSON.parse(row.options),
      is_required: !!row.is_required,
      is_primary: !!row.is_primary,
    }));
  }

  static getPrimaryField(tableId: string): Field | null {
    const db = getDatabase();
    const row = db.prepare('SELECT * FROM fields WHERE table_id = ? AND is_primary = 1 LIMIT 1').get(tableId) as any;
    if (!row) return null;
    return {
      ...row,
      options: JSON.parse(row.options),
      is_required: !!row.is_required,
      is_primary: !!row.is_primary,
    };
  }

  static update(
    id: string,
    data: Partial<Pick<Field, 'name' | 'options' | 'is_required' | 'is_primary' | 'description'>>
  ): Field | null {
    const db = getDatabase();
    const existing = this.get(id);
    if (!existing) return null;

    if (data.is_primary) {
      db.prepare('UPDATE fields SET is_primary = 0 WHERE table_id = ?').run(existing.table_id);
    }

    const stmt = db.prepare(
      `UPDATE fields SET name = COALESCE(?, name), options = COALESCE(?, options),
       is_required = ?, is_primary = ?, description = ?, updated_at = ? WHERE id = ?`
    );
    stmt.run(
      data.name ?? null,
      data.options ? JSON.stringify(data.options) : null,
      data.is_required ? 1 : (data.is_required === false ? 0 : null),
      data.is_primary ? 1 : (data.is_primary === false ? 0 : null),
      data.description ?? null,
      now(),
      id
    );
    return this.get(id);
  }

  static delete(id: string): boolean {
    const db = getDatabase();
    const result = db.prepare('DELETE FROM fields WHERE id = ?').run(id);
    return result.changes > 0;
  }
}
