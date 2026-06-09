import { v4 as uuidv4 } from 'uuid';
import { getDatabase, now } from '../../core/db';
import {
  RecordEntity,
  Field,
  QueryParams,
  PaginatedResult,
  FilterConfig,
  FilterCondition,
  FilterGroup,
  SortConfig,
  UUID,
} from '../../types';
import { FieldService, ViewService } from '../workspace';
import { fieldTypeRegistry } from '../field-registry';
import { LinkQueryService } from './link-query';

export class RecordService {
  static create(tableId: UUID, fieldValues: Record<UUID, any>): RecordEntity {
    const db = getDatabase();
    const fields = FieldService.listByTable(tableId);
    const fieldMap = new Map(fields.map((f) => [f.id, f]));

    const normalizedFields: Record<UUID, any> = {};
    for (const field of fields) {
      if (field.type === 'formula' || field.type === 'rollup') continue;

      let value = fieldValues[field.id] ?? fieldValues[field.name];

      if (value === undefined) {
        if (field.is_required && !field.is_primary) {
          throw new Error(`字段 '${field.name}' 为必填`);
        }
        if (field.is_primary && (value === undefined || value === null || value === '')) {
          value = `记录 ${Date.now()}`;
        }
      }

      const validation = fieldTypeRegistry.validateValue(field, value);
      if (!validation.valid) {
        throw new Error(`字段 '${field.name}' 校验失败: ${validation.error}`);
      }

      normalizedFields[field.id] = fieldTypeRegistry.normalizeValue(field, value);
    }

    const id = uuidv4();
    const timestamp = now();
    const stmt = db.prepare(
      'INSERT INTO records (id, table_id, fields, created_at, updated_at) VALUES (?, ?, ?, ?, ?)'
    );
    stmt.run(id, tableId, JSON.stringify(normalizedFields), timestamp, timestamp);

    const record = this.get(id)!;
    LinkQueryService.updateInverseLinks(tableId, record);
    const computed = LinkQueryService.computeAllLinkedFields([record], tableId);
    return computed[0];
  }

  static batchCreate(tableId: UUID, recordsData: Record<UUID, any>[]): RecordEntity[] {
    const db = getDatabase();
    const fields = FieldService.listByTable(tableId);
    const fieldMap = new Map(fields.map((f) => [f.id, f]));
    const timestamp = now();
    const created: RecordEntity[] = [];

    const insertStmt = db.prepare(
      'INSERT INTO records (id, table_id, fields, created_at, updated_at) VALUES (?, ?, ?, ?, ?)'
    );

    const batch: { id: string; fieldsJson: string }[] = [];

    for (const fieldValues of recordsData) {
      const normalizedFields: Record<UUID, any> = {};
      for (const field of fields) {
        if (field.type === 'formula' || field.type === 'rollup') continue;

        let value = fieldValues[field.id] ?? fieldValues[field.name];

        if (value === undefined) {
          if (field.is_required && !field.is_primary) {
            throw new Error(`字段 '${field.name}' 为必填`);
          }
          if (field.is_primary && (value === undefined || value === null || value === '')) {
            value = `记录 ${Date.now()}-${Math.random().toString(36).substr(2, 5)}`;
          }
        }

        const validation = fieldTypeRegistry.validateValue(field, value);
        if (!validation.valid) {
          throw new Error(`字段 '${field.name}' 校验失败: ${validation.error}`);
        }

        normalizedFields[field.id] = fieldTypeRegistry.normalizeValue(field, value);
      }
      batch.push({ id: uuidv4(), fieldsJson: JSON.stringify(normalizedFields) });
    }

    for (const item of batch) {
      insertStmt.run(item.id, tableId, item.fieldsJson, timestamp, timestamp);
    }

    for (const item of batch) {
      const rec = this.get(item.id);
      if (rec) created.push(rec);
    }

    for (const record of created) {
      LinkQueryService.updateInverseLinks(tableId, record);
    }

    return LinkQueryService.computeAllLinkedFields(created, tableId);
  }

  static get(id: UUID): RecordEntity | null {
    const db = getDatabase();
    const row = db.prepare('SELECT * FROM records WHERE id = ?').get(id) as any;
    if (!row) return null;
    const record: RecordEntity = {
      ...row,
      fields: JSON.parse(row.fields),
    };
    const computed = LinkQueryService.computeAllLinkedFields([record], record.table_id);
    return computed[0];
  }

  static list(tableId: UUID, params?: QueryParams): PaginatedResult<RecordEntity> {
    const db = getDatabase();
    const fields = FieldService.listByTable(tableId);
    const fieldMap = new Map(fields.map((f) => [f.id, f]));

    let filters = params?.filters;
    let sorts = params?.sorts;
    let visibleFieldIds = params?.include_fields;

    if (params?.view_id) {
      const view = ViewService.get(params.view_id);
      if (view) {
        if (view.filter_config && !filters) filters = view.filter_config;
        if (view.sort_config && !sorts) sorts = view.sort_config;
        if (view.visible_field_ids && !visibleFieldIds) visibleFieldIds = view.visible_field_ids;
      }
    }

    const rows = db.prepare('SELECT * FROM records WHERE table_id = ?').all(tableId) as any[];
    let records: RecordEntity[] = rows.map((row) => ({
      ...row,
      fields: JSON.parse(row.fields),
    }));

    records = LinkQueryService.computeAllLinkedFields(records, tableId);

    if (filters) {
      records = records.filter((r) => this.evaluateFilter(filters!, r, fieldMap));
    }

    if (sorts && sorts.length > 0) {
      records = this.applySort(records, sorts, fieldMap);
    }

    const total = records.length;
    const page = Math.max(1, params?.page || 1);
    const pageSize = Math.min(1000, Math.max(1, params?.page_size || 100));
    const totalPages = Math.ceil(total / pageSize);
    const startIdx = (page - 1) * pageSize;

    const pagedData = records.slice(startIdx, startIdx + pageSize).map((r) => {
      if (visibleFieldIds) {
        const filtered: Record<UUID, any> = {};
        for (const fid of visibleFieldIds) {
          if (fid in r.fields) filtered[fid] = r.fields[fid];
        }
        return { ...r, fields: filtered };
      }
      return r;
    });

    return {
      data: pagedData,
      total,
      page,
      page_size: pageSize,
      total_pages: totalPages,
    };
  }

  static listAll(tableId: UUID): RecordEntity[] {
    const db = getDatabase();
    const rows = db.prepare('SELECT * FROM records WHERE table_id = ?').all(tableId) as any[];
    let records: RecordEntity[] = rows.map((row) => ({
      ...row,
      fields: JSON.parse(row.fields),
    }));
    return LinkQueryService.computeAllLinkedFields(records, tableId);
  }

  static update(id: UUID, fieldValues: Record<UUID, any>): RecordEntity | null {
    const db = getDatabase();
    const existing = this.get(id);
    if (!existing) return null;

    const fields = FieldService.listByTable(existing.table_id);
    const fieldMap = new Map(fields.map((f) => [f.id, f]));

    const mergedFields = { ...existing.fields };

    for (const field of fields) {
      if (field.type === 'formula' || field.type === 'rollup') continue;

      const valueById = fieldValues[field.id];
      const valueByName = fieldValues[field.name];
      const hasValue = field.id in fieldValues || field.name in fieldValues;

      if (!hasValue) continue;

      const value = valueById !== undefined ? valueById : valueByName;

      const validation = fieldTypeRegistry.validateValue(field, value);
      if (!validation.valid) {
        throw new Error(`字段 '${field.name}' 校验失败: ${validation.error}`);
      }

      mergedFields[field.id] = fieldTypeRegistry.normalizeValue(field, value);
    }

    const cleanFields: Record<UUID, any> = {};
    for (const field of fields) {
      if (field.type !== 'formula' && field.type !== 'rollup') {
        cleanFields[field.id] = mergedFields[field.id];
      }
    }

    const stmt = db.prepare('UPDATE records SET fields = ?, updated_at = ? WHERE id = ?');
    stmt.run(JSON.stringify(cleanFields), now(), id);

    const updated = this.get(id)!;
    LinkQueryService.updateInverseLinks(existing.table_id, updated);
    return updated;
  }

  static batchUpdate(tableId: UUID, updates: { id: UUID; fields: Record<UUID, any> }[]): RecordEntity[] {
    const result: RecordEntity[] = [];
    for (const u of updates) {
      const updated = this.update(u.id, u.fields);
      if (updated) result.push(updated);
    }
    return result;
  }

  static delete(id: UUID): boolean {
    const db = getDatabase();
    const record = this.get(id);
    if (record) {
      LinkQueryService.removeFromInverseLinks(record.table_id, record);
    }
    const result = db.prepare('DELETE FROM records WHERE id = ?').run(id);
    return result.changes > 0;
  }

  static batchDelete(ids: UUID[]): number {
    const db = getDatabase();
    let count = 0;
    for (const id of ids) {
      if (this.delete(id)) count++;
    }
    return count;
  }

  private static evaluateFilter(
    filter: FilterConfig | FilterGroup | FilterCondition,
    record: RecordEntity,
    fieldMap: Map<UUID, Field>
  ): boolean {
    if ('logic' in filter) {
      const group = filter as FilterGroup;
      if (group.conditions.length === 0) return true;
      const results = group.conditions.map((c) => this.evaluateFilter(c, record, fieldMap));
      return group.logic === 'AND' ? results.every(Boolean) : results.some(Boolean);
    }

    const condition = filter as FilterCondition;
    const field = fieldMap.get(condition.field_id);
    if (!field) return false;

    const value = record.fields[field.id];

    switch (condition.operator) {
      case 'eq':
        return fieldTypeRegistry.compareValues(field, value, condition.value) === 0;
      case 'neq':
        return fieldTypeRegistry.compareValues(field, value, condition.value) !== 0;
      case 'gt':
        return fieldTypeRegistry.compareValues(field, value, condition.value) > 0;
      case 'gte':
        return fieldTypeRegistry.compareValues(field, value, condition.value) >= 0;
      case 'lt':
        return fieldTypeRegistry.compareValues(field, value, condition.value) < 0;
      case 'lte':
        return fieldTypeRegistry.compareValues(field, value, condition.value) <= 0;
      case 'contains':
        return String(value || '').includes(String(condition.value || ''));
      case 'not_contains':
        return !String(value || '').includes(String(condition.value || ''));
      case 'in':
        return Array.isArray(condition.value) && condition.value.includes(value);
      case 'not_in':
        return Array.isArray(condition.value) && !condition.value.includes(value);
      case 'is_empty':
        return fieldTypeRegistry.isEmpty(field, value);
      case 'is_not_empty':
        return !fieldTypeRegistry.isEmpty(field, value);
      default:
        return true;
    }
  }

  private static applySort(
    records: RecordEntity[],
    sorts: SortConfig[],
    fieldMap: Map<UUID, Field>
  ): RecordEntity[] {
    return [...records].sort((a, b) => {
      for (const sort of sorts) {
        const field = fieldMap.get(sort.field_id);
        if (!field) continue;
        const cmp = fieldTypeRegistry.compareValues(field, a.fields[field.id], b.fields[field.id]);
        if (cmp !== 0) {
          return sort.direction === 'asc' ? cmp : -cmp;
        }
      }
      return 0;
    });
  }
}
