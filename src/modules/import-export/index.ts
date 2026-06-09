import Papa from 'papaparse';
import { v4 as uuidv4 } from 'uuid';
import {
  UUID,
  Field,
  RecordEntity,
  Template,
  Table,
} from '../../types';
import { FieldService, TableService, WorkspaceService } from '../workspace';
import { fieldTypeRegistry } from '../field-registry';
import { RecordService } from '../records';

export class ImportExportService {
  static exportToJSON(tableId: UUID): { fields: Field[]; records: RecordEntity[] } {
    const fields = FieldService.listByTable(tableId);
    const result = RecordService.list(tableId, { page_size: 10000 });
    return { fields, records: result.data };
  }

  static exportToCSV(tableId: UUID): string {
    const { fields, records } = this.exportToJSON(tableId);

    const headers = fields.map((f) => f.name);
    const rows = records.map((record) => {
      const row: Record<string, any> = {};
      for (const field of fields) {
        let value = record.fields[field.id];
        if (value === null || value === undefined) {
          value = '';
        } else if (Array.isArray(value)) {
          value = JSON.stringify(value);
        } else if (typeof value === 'object') {
          value = JSON.stringify(value);
        } else if (typeof value === 'boolean') {
          value = value ? 'true' : 'false';
        }
        row[field.name] = value;
      }
      return row;
    });

    return Papa.unparse(rows, { header: true, columns: headers });
  }

  static importFromJSON(
    tableId: UUID,
    data: { records: Array<Record<string, any>> }
  ): { imported: number; errors: Array<{ row: number; error: string }> } {
    const fields = FieldService.listByTable(tableId);
    const nameToField = new Map<string, Field>();
    for (const f of fields) nameToField.set(f.name.toLowerCase(), f);

    const errors: Array<{ row: number; error: string }> = [];
    const toCreate: Array<Record<UUID, any>> = [];

    for (let i = 0; i < data.records.length; i++) {
      const row = data.records[i];
      const fieldValues: Record<UUID, any> = {};
      let rowError: string | null = null;

      for (const [key, value] of Object.entries(row)) {
        const field = nameToField.get(key.toLowerCase());
        if (!field) continue;

        const validation = fieldTypeRegistry.validateValue(field, value);
        if (!validation.valid) {
          rowError = `列 '${key}': ${validation.error}`;
          break;
        }
        fieldValues[field.id] = fieldTypeRegistry.normalizeValue(field, value);
      }

      if (rowError) {
        errors.push({ row: i + 1, error: rowError });
      } else {
        toCreate.push(fieldValues);
      }
    }

    let imported = 0;
    if (toCreate.length > 0) {
      try {
        const created = RecordService.batchCreate(tableId, toCreate);
        imported = created.length;
      } catch (e: any) {
        errors.push({ row: 0, error: `批量导入失败: ${e.message}` });
      }
    }

    return { imported, errors };
  }

  static importFromCSV(
    tableId: UUID,
    csvContent: string
  ): { imported: number; errors: Array<{ row: number; error: string }> } {
    const parsed = Papa.parse(csvContent, { header: true, skipEmptyLines: true });
    const records = (parsed.data as any[]).map((row) => {
      const converted: Record<string, any> = {};
      for (const [key, value] of Object.entries(row)) {
        if (typeof value === 'string') {
          const trimmed = value.trim();
          if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
            try {
              converted[key] = JSON.parse(trimmed);
              continue;
            } catch {}
          }
          if (trimmed === 'true') converted[key] = true;
          else if (trimmed === 'false') converted[key] = false;
          else if (trimmed === '' || trimmed === 'null') converted[key] = null;
          else {
            const num = Number(trimmed);
            if (!isNaN(num) && trimmed !== '') converted[key] = num;
            else converted[key] = trimmed;
          }
        } else {
          converted[key] = value;
        }
      }
      return converted;
    });

    return this.importFromJSON(tableId, { records });
  }

  static async exportTemplate(tableId: UUID, options?: { includeRecords?: boolean }): Promise<Template> {
    const table = TableService.get(tableId);
    if (!table) throw new Error('表不存在');

    const fields = FieldService.listByTable(tableId).map((f) => ({
      name: f.name,
      type: f.type,
      options: f.options,
      is_required: f.is_required,
      is_primary: f.is_primary,
      description: f.description,
    }));

    let records: any[] = [];
    if (options?.includeRecords) {
      const result = RecordService.list(tableId, { page_size: 1000 });
      records = result.data.map((r) => r.fields);
    }

    return {
      id: uuidv4(),
      name: table.name,
      description: table.description || '',
      tables: [
        {
          name: table.name,
          fields,
          records,
        },
      ],
    };
  }

  static async applyTemplate(
    workspaceId: UUID,
    template: Template,
    options?: { tableNamePrefix?: string }
  ): Promise<Array<{ table: Table; fieldCount: number; recordCount: number }>> {
    const results: Array<{ table: Table; fieldCount: number; recordCount: number }> = [];
    const oldToNewFieldId: Map<string, UUID> = new Map();

    for (const tableTemplate of template.tables) {
      const tableName = (options?.tableNamePrefix || '') + tableTemplate.name;
      const table = TableService.create(workspaceId, tableName);
      let fieldCount = 0;
      let recordCount = 0;

      for (const fieldTemplate of tableTemplate.fields) {
        const field = FieldService.create(
          table.id,
          fieldTemplate.name,
          fieldTemplate.type,
          fieldTemplate.options,
          {
            is_required: fieldTemplate.is_required,
            is_primary: fieldTemplate.is_primary,
            description: fieldTemplate.description,
          }
        );
        oldToNewFieldId.set(`${tableTemplate.name}:${fieldTemplate.name}`, field.id);
        fieldCount++;
      }

      if (tableTemplate.records && tableTemplate.records.length > 0) {
        const fields = FieldService.listByTable(table.id);
        const nameToField = new Map<string, Field>();
        for (const f of fields) nameToField.set(f.name.toLowerCase(), f);

        const recordsToCreate = tableTemplate.records.map((oldFields) => {
          const newFields: Record<UUID, any> = {};
          for (const [fieldName, value] of Object.entries(oldFields as any)) {
            const field = nameToField.get(fieldName.toLowerCase());
            if (field) {
              newFields[field.id] = value;
            }
          }
          return newFields;
        });

        try {
          const created = RecordService.batchCreate(table.id, recordsToCreate);
          recordCount = created.length;
        } catch (e) {
          console.warn('模板记录导入失败:', e);
        }
      }

      results.push({ table, fieldCount, recordCount });
    }

    return results;
  }
}

export const BUILTIN_TEMPLATES: Template[] = [
  {
    id: 'builtin-project-tracker',
    name: '项目跟踪',
    description: '跟踪项目任务、负责人和状态',
    tables: [
      {
        name: '项目',
        fields: [
          { name: '项目名称', type: 'text', options: {}, is_primary: true, is_required: true },
          { name: '状态', type: 'single_select', options: { options: [
            { id: 'not_started', name: '未开始', color: '#9CA3AF' },
            { id: 'in_progress', name: '进行中', color: '#3B82F6' },
            { id: 'done', name: '已完成', color: '#10B981' },
          ]} },
          { name: '开始日期', type: 'date', options: {} },
          { name: '截止日期', type: 'date', options: {} },
          { name: '负责人', type: 'text', options: {} },
        ],
      },
      {
        name: '任务',
        fields: [
          { name: '任务名称', type: 'text', options: {}, is_primary: true, is_required: true },
          { name: '所属项目', type: 'link_record', options: { link_table_id: '__PLACEHOLDER__' } },
          { name: '优先级', type: 'single_select', options: { options: [
            { id: 'low', name: '低', color: '#6B7280' },
            { id: 'medium', name: '中', color: '#F59E0B' },
            { id: 'high', name: '高', color: '#EF4444' },
          ]} },
          { name: '状态', type: 'single_select', options: { options: [
            { id: 'todo', name: '待办', color: '#9CA3AF' },
            { id: 'doing', name: '进行中', color: '#3B82F6' },
            { id: 'done', name: '完成', color: '#10B981' },
          ]} },
        ],
      },
    ],
  },
  {
    id: 'builtin-crm',
    name: '客户关系管理',
    description: '管理客户、联系方式和销售机会',
    tables: [
      {
        name: '客户',
        fields: [
          { name: '公司名称', type: 'text', options: {}, is_primary: true, is_required: true },
          { name: '行业', type: 'single_select', options: { options: [
            { id: 'tech', name: '科技' },
            { id: 'finance', name: '金融' },
            { id: 'retail', name: '零售' },
            { id: 'other', name: '其他' },
          ]} },
          { name: '联系电话', type: 'text', options: {} },
          { name: '邮箱', type: 'text', options: {} },
          { name: '地址', type: 'text', options: {} },
        ],
      },
      {
        name: '联系人',
        fields: [
          { name: '姓名', type: 'text', options: {}, is_primary: true, is_required: true },
          { name: '所属客户', type: 'link_record', options: { link_table_id: '__PLACEHOLDER__' } },
          { name: '职位', type: 'text', options: {} },
          { name: '电话', type: 'text', options: {} },
          { name: '邮箱', type: 'text', options: {} },
        ],
      },
    ],
  },
];
