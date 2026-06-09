import {
  UUID,
  Field,
  RecordEntity,
  RollupOptions,
} from '../../types';
import { FieldService } from '../workspace';
import { fieldTypeRegistry } from '../field-registry';
import { TableFormulaEngine } from '../formula/engine';

type ForwardLinkMap = Map<UUID, Set<UUID>>;
type InverseFieldMap = Map<UUID, Set<UUID>>;
type InverseLinkMap = Map<UUID, InverseFieldMap>;

class LinkCache {
  private static forwardLinks: Map<UUID, ForwardLinkMap> = new Map();
  private static inverseLinks: Map<UUID, InverseLinkMap> = new Map();
  private static dirtyTables: Set<UUID> = new Set();

  static markDirty(tableId: UUID): void {
    this.dirtyTables.add(tableId);
  }

  static isDirty(tableId: UUID): boolean {
    return this.dirtyTables.has(tableId);
  }

  static clearDirty(tableId: UUID): void {
    this.dirtyTables.delete(tableId);
  }

  static getForward(tableId: UUID, recordId: UUID): Set<UUID> | undefined {
    return this.forwardLinks.get(tableId)?.get(recordId);
  }

  static setForward(tableId: UUID, fieldId: UUID, recordId: UUID, linkedIds: UUID[]): void {
    if (!this.forwardLinks.has(tableId)) {
      this.forwardLinks.set(tableId, new Map());
    }
    const tableMap = this.forwardLinks.get(tableId)!;
    const recordSet = new Set(linkedIds);
    tableMap.set(recordId, recordSet);
  }

  static getInverse(tableId: UUID, fieldId: UUID): InverseFieldMap | undefined {
    return this.inverseLinks.get(tableId)?.get(fieldId);
  }

  static getInverseField(tableId: UUID, fieldId: UUID, linkedRecordId: UUID): Set<UUID> {
    const inv = this.inverseLinks.get(tableId);
    if (!inv) return new Set();
    const fieldInv = inv.get(fieldId);
    if (!fieldInv) return new Set();
    return fieldInv.get(linkedRecordId) || new Set();
  }

  static setInverse(tableId: UUID, fieldId: UUID, linkedRecordId: UUID, sourceRecordIds: Set<UUID>): void {
    if (!this.inverseLinks.has(tableId)) {
      this.inverseLinks.set(tableId, new Map());
    }
    const tableMap = this.inverseLinks.get(tableId)!;
    if (!tableMap.has(fieldId)) {
      tableMap.set(fieldId, new Map());
    }
    const fieldMap = tableMap.get(fieldId)!;
    fieldMap.set(linkedRecordId, new Set(sourceRecordIds));
  }
}

export class LinkQueryService {
  private static getLinkFields(tableId: UUID): Field[] {
    const fields = FieldService.listByTable(tableId);
    return fields.filter((f) => f.type === 'link_record');
  }

  private static getRollupFields(tableId: UUID): Field[] {
    const fields = FieldService.listByTable(tableId);
    return fields.filter((f) => f.type === 'rollup');
  }

  static updateInverseLinks(tableId: UUID, record: RecordEntity): void {
    const linkFields = this.getLinkFields(tableId);

    for (const linkField of linkFields) {
      const options = linkField.options as any;
      const linkedTableId = options.link_table_id;
      const inverseFieldId = options.inverse_field_id;

      const currentLinks: UUID[] = record.fields[linkField.id] || [];

      LinkCache.setForward(tableId, linkField.id, record.id, currentLinks);

      if (inverseFieldId) {
        const linkedRecords = this.fetchRecordsByIds(linkedTableId, currentLinks);
        for (const linkedRecord of linkedRecords) {
          const existingInverse: UUID[] = linkedRecord.fields[inverseFieldId] || [];
          const set = new Set(existingInverse);
          set.add(record.id);
          linkedRecord.fields[inverseFieldId] = Array.from(set);
          this.saveRecordFields(linkedRecord);
        }
      }
    }

    LinkCache.markDirty(tableId);
  }

  static removeFromInverseLinks(tableId: UUID, record: RecordEntity): void {
    const linkFields = this.getLinkFields(tableId);

    for (const linkField of linkFields) {
      const options = linkField.options as any;
      const linkedTableId = options.link_table_id;
      const inverseFieldId = options.inverse_field_id;

      const currentLinks: UUID[] = record.fields[linkField.id] || [];

      if (inverseFieldId) {
        const linkedRecords = this.fetchRecordsByIds(linkedTableId, currentLinks);
        for (const linkedRecord of linkedRecords) {
          const existingInverse: UUID[] = linkedRecord.fields[inverseFieldId] || [];
          linkedRecord.fields[inverseFieldId] = existingInverse.filter((id) => id !== record.id);
          this.saveRecordFields(linkedRecord);
        }
      }
    }
  }

  static computeAllLinkedFields(records: RecordEntity[], tableId: UUID): RecordEntity[] {
    const rollupResolver = (rollupFieldId: UUID, linkedRecordIds: UUID[]) => {
      return this.computeRollup(tableId, rollupFieldId, linkedRecordIds);
    };

    let result = TableFormulaEngine.computeFormulaFields(tableId, records, rollupResolver);
    return result;
  }

  private static computeRollup(sourceTableId: UUID, rollupFieldId: UUID, linkedRecordIds: UUID[]): any {
    const fields = FieldService.listByTable(sourceTableId);
    const rollupField = fields.find((f) => f.id === rollupFieldId);
    if (!rollupField || rollupField.type !== 'rollup') return null;

    const options = rollupField.options as RollupOptions;
    const linkField = fields.find((f) => f.id === options.link_field_id);
    if (!linkField || linkField.type !== 'link_record') return null;

    const linkOptions = linkField.options as any;
    const targetTableId = linkOptions.link_table_id;

    const linkedRecords = this.fetchRecordsByIds(targetTableId, linkedRecordIds);
    const computed = this.computeAllLinkedFields(linkedRecords, targetTableId);

    const targetFields = FieldService.listByTable(targetTableId);
    const targetField = targetFields.find((f) => f.id === options.target_field_id);
    if (!targetField) return null;

    const values = computed
      .map((r) => r.fields[targetField.id])
      .filter((v) => !fieldTypeRegistry.isEmpty(targetField, v));

    switch (options.aggregation) {
      case 'count':
        return values.length;
      case 'sum':
        return values.reduce((acc, v) => acc + (Number(v) || 0), 0);
      case 'avg':
        return values.length === 0 ? 0 : values.reduce((acc, v) => acc + (Number(v) || 0), 0) / values.length;
      case 'min':
        return values.length === 0 ? null : Math.min(...values.map((v) => Number(v) || 0));
      case 'max':
        return values.length === 0 ? null : Math.max(...values.map((v) => Number(v) || 0));
      case 'concat':
        return values.map((v) => String(v)).join(', ');
      default:
        return null;
    }
  }

  private static fetchRecordsByIds(tableId: UUID, ids: UUID[]): RecordEntity[] {
    if (ids.length === 0) return [];
    const { getDatabase } = require('../../core/db');
    const db = getDatabase();
    const placeholders = ids.map(() => '?').join(', ');
    const rows = db.prepare(`SELECT * FROM records WHERE table_id = ? AND id IN (${placeholders})`).all(tableId, ...ids) as any[];
    return rows.map((row) => ({
      ...row,
      fields: JSON.parse(row.fields),
    }));
  }

  private static saveRecordFields(record: RecordEntity): void {
    const { getDatabase, now } = require('../../core/db');
    const db = getDatabase();
    const fields = FieldService.listByTable(record.table_id);
    const cleanFields: Record<UUID, any> = {};
    for (const field of fields) {
      if (field.type !== 'formula' && field.type !== 'rollup') {
        cleanFields[field.id] = record.fields[field.id];
      }
    }
    db.prepare('UPDATE records SET fields = ?, updated_at = ? WHERE id = ?').run(
      JSON.stringify(cleanFields),
      Date.now(),
      record.id
    );
  }

  static getLinkedRecords(
    tableId: UUID,
    recordId: UUID,
    linkFieldId: UUID
  ): RecordEntity[] {
    const fields = FieldService.listByTable(tableId);
    const linkField = fields.find((f) => f.id === linkFieldId);
    if (!linkField || linkField.type !== 'link_record') return [];

    const linkOptions = linkField.options as any;
    const targetTableId = linkOptions.link_table_id;

    const record = this.fetchRecordsByIds(tableId, [recordId])[0];
    if (!record) return [];

    const linkedIds: UUID[] = record.fields[linkFieldId] || [];
    return this.fetchRecordsByIds(targetTableId, linkedIds);
  }
}
