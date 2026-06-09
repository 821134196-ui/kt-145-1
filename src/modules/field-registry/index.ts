import {
  Field,
  FieldType,
  FieldOptions,
  TextFieldOptions,
  NumberFieldOptions,
  SelectFieldOptions,
  DateFieldOptions,
  LinkRecordOptions,
  FormulaOptions,
  RollupOptions,
} from '../../types';

export interface FieldValidationResult {
  valid: boolean;
  error?: string;
}

export interface FieldTypeContract<TOptions extends FieldOptions = FieldOptions> {
  type: FieldType;
  label: string;
  description: string;

  validateOptions(options: any): FieldValidationResult;
  validateValue(value: any, field: Field & { options: TOptions }): FieldValidationResult;
  normalizeValue(value: any, field: Field & { options: TOptions }): any;
  compareValues(a: any, b: any, field: Field & { options: TOptions }): number;
  isEmpty(value: any): boolean;
  getDefaultValue(field: Field & { options: TOptions }): any;
}

class TextFieldType implements FieldTypeContract<TextFieldOptions> {
  type: FieldType = 'text';
  label = '文本';
  description = '单行或多行文本';

  validateOptions(options: any): FieldValidationResult {
    if (options.max_length !== undefined && typeof options.max_length !== 'number') {
      return { valid: false, error: 'max_length 必须是数字' };
    }
    return { valid: true };
  }

  validateValue(value: any, field: Field & { options: TextFieldOptions }): FieldValidationResult {
    if (value === null || value === undefined) {
      if (field.is_required) return { valid: false, error: '字段必填' };
      return { valid: true };
    }
    if (typeof value !== 'string') {
      return { valid: false, error: '值必须是字符串' };
    }
    if (field.options.max_length && value.length > field.options.max_length) {
      return { valid: false, error: `超出最大长度 ${field.options.max_length}` };
    }
    return { valid: true };
  }

  normalizeValue(value: any): any {
    if (value === null || value === undefined) return null;
    return String(value);
  }

  compareValues(a: any, b: any): number {
    return String(a || '').localeCompare(String(b || ''));
  }

  isEmpty(value: any): boolean {
    return value === null || value === undefined || value === '';
  }

  getDefaultValue(): any {
    return '';
  }
}

class NumberFieldType implements FieldTypeContract<NumberFieldOptions> {
  type: FieldType = 'number';
  label = '数字';
  description = '数值类型，支持小数精度配置';

  validateOptions(options: any): FieldValidationResult {
    if (options.precision !== undefined && (typeof options.precision !== 'number' || options.precision < 0)) {
      return { valid: false, error: 'precision 必须是非负整数' };
    }
    return { valid: true };
  }

  validateValue(value: any, field: Field & { options: NumberFieldOptions }): FieldValidationResult {
    if (value === null || value === undefined) {
      if (field.is_required) return { valid: false, error: '字段必填' };
      return { valid: true };
    }
    if (typeof value !== 'number' || isNaN(value)) {
      return { valid: false, error: '值必须是数字' };
    }
    if (field.options.min_value !== undefined && value < field.options.min_value) {
      return { valid: false, error: `小于最小值 ${field.options.min_value}` };
    }
    if (field.options.max_value !== undefined && value > field.options.max_value) {
      return { valid: false, error: `大于最大值 ${field.options.max_value}` };
    }
    return { valid: true };
  }

  normalizeValue(value: any, field: Field & { options: NumberFieldOptions }): any {
    if (value === null || value === undefined || value === '') return null;
    const num = Number(value);
    if (isNaN(num)) return null;
    if (field.options.precision !== undefined) {
      return Number(num.toFixed(field.options.precision));
    }
    return num;
  }

  compareValues(a: any, b: any): number {
    return (a ?? 0) - (b ?? 0);
  }

  isEmpty(value: any): boolean {
    return value === null || value === undefined || isNaN(value);
  }

  getDefaultValue(): any {
    return 0;
  }
}

class SingleSelectFieldType implements FieldTypeContract<SelectFieldOptions> {
  type: FieldType = 'single_select';
  label = '单选';
  description = '从预定义选项中选择一个';

  validateOptions(options: any): FieldValidationResult {
    if (!Array.isArray(options.options)) {
      return { valid: false, error: 'options 必须是数组' };
    }
    return { valid: true };
  }

  validateValue(value: any, field: Field & { options: SelectFieldOptions }): FieldValidationResult {
    if (value === null || value === undefined) {
      if (field.is_required) return { valid: false, error: '字段必填' };
      return { valid: true };
    }
    const validOptionIds = field.options.options.map((o) => o.id);
    if (!validOptionIds.includes(value)) {
      return { valid: false, error: '无效的选项值' };
    }
    return { valid: true };
  }

  normalizeValue(value: any): any {
    if (value === null || value === undefined || value === '') return null;
    return value;
  }

  compareValues(a: any, b: any, field: Field & { options: SelectFieldOptions }): number {
    const idxA = field.options.options.findIndex((o) => o.id === a);
    const idxB = field.options.options.findIndex((o) => o.id === b);
    return idxA - idxB;
  }

  isEmpty(value: any): boolean {
    return value === null || value === undefined || value === '';
  }

  getDefaultValue(): any {
    return null;
  }
}

class MultipleSelectFieldType implements FieldTypeContract<SelectFieldOptions> {
  type: FieldType = 'multiple_select';
  label = '多选';
  description = '从预定义选项中选择多个';

  validateOptions(options: any): FieldValidationResult {
    if (!Array.isArray(options.options)) {
      return { valid: false, error: 'options 必须是数组' };
    }
    return { valid: true };
  }

  validateValue(value: any, field: Field & { options: SelectFieldOptions }): FieldValidationResult {
    if (value === null || value === undefined) {
      if (field.is_required) return { valid: false, error: '字段必填' };
      return { valid: true };
    }
    if (!Array.isArray(value)) {
      return { valid: false, error: '值必须是数组' };
    }
    const validOptionIds = field.options.options.map((o) => o.id);
    for (const v of value) {
      if (!validOptionIds.includes(v)) {
        return { valid: false, error: `无效的选项值: ${v}` };
      }
    }
    return { valid: true };
  }

  normalizeValue(value: any): any {
    if (value === null || value === undefined) return [];
    if (!Array.isArray(value)) return [value];
    return value;
  }

  compareValues(a: any, b: any): number {
    return (a?.length || 0) - (b?.length || 0);
  }

  isEmpty(value: any): boolean {
    return value === null || value === undefined || (Array.isArray(value) && value.length === 0);
  }

  getDefaultValue(): any {
    return [];
  }
}

class DateFieldType implements FieldTypeContract<DateFieldOptions> {
  type: FieldType = 'date';
  label = '日期';
  description = '日期或日期时间';

  validateOptions(): FieldValidationResult {
    return { valid: true };
  }

  validateValue(value: any, field: Field & { options: DateFieldOptions }): FieldValidationResult {
    if (value === null || value === undefined) {
      if (field.is_required) return { valid: false, error: '字段必填' };
      return { valid: true };
    }
    const timestamp = typeof value === 'string' ? Date.parse(value) : value;
    if (typeof timestamp !== 'number' || isNaN(timestamp)) {
      return { valid: false, error: '无效的日期格式' };
    }
    return { valid: true };
  }

  normalizeValue(value: any): any {
    if (value === null || value === undefined || value === '') return null;
    const timestamp = typeof value === 'string' ? Date.parse(value) : value;
    return isNaN(timestamp) ? null : timestamp;
  }

  compareValues(a: any, b: any): number {
    return (a ?? 0) - (b ?? 0);
  }

  isEmpty(value: any): boolean {
    return value === null || value === undefined || value === '';
  }

  getDefaultValue(): any {
    return Date.now();
  }
}

class AttachmentFieldType implements FieldTypeContract {
  type: FieldType = 'attachment';
  label = '附件';
  description = '文件附件列表';

  validateOptions(): FieldValidationResult {
    return { valid: true };
  }

  validateValue(value: any, field: Field): FieldValidationResult {
    if (value === null || value === undefined) {
      if (field.is_required) return { valid: false, error: '字段必填' };
      return { valid: true };
    }
    if (!Array.isArray(value)) {
      return { valid: false, error: '附件必须是数组' };
    }
    return { valid: true };
  }

  normalizeValue(value: any): any {
    if (value === null || value === undefined) return [];
    if (!Array.isArray(value)) return [value];
    return value;
  }

  compareValues(a: any, b: any): number {
    return (a?.length || 0) - (b?.length || 0);
  }

  isEmpty(value: any): boolean {
    return value === null || value === undefined || (Array.isArray(value) && value.length === 0);
  }

  getDefaultValue(): any {
    return [];
  }
}

class LinkRecordFieldType implements FieldTypeContract<LinkRecordOptions> {
  type: FieldType = 'link_record';
  label = '关联记录';
  description = '关联其他表的记录';

  validateOptions(options: any): FieldValidationResult {
    if (!options.link_table_id) {
      return { valid: false, error: '必须指定 link_table_id' };
    }
    return { valid: true };
  }

  validateValue(value: any, field: Field & { options: LinkRecordOptions }): FieldValidationResult {
    if (value === null || value === undefined) {
      if (field.is_required) return { valid: false, error: '字段必填' };
      return { valid: true };
    }
    if (!Array.isArray(value)) {
      return { valid: false, error: '关联记录必须是 ID 数组' };
    }
    return { valid: true };
  }

  normalizeValue(value: any): any {
    if (value === null || value === undefined) return [];
    if (!Array.isArray(value)) return [value];
    return value;
  }

  compareValues(a: any, b: any): number {
    return (a?.length || 0) - (b?.length || 0);
  }

  isEmpty(value: any): boolean {
    return value === null || value === undefined || (Array.isArray(value) && value.length === 0);
  }

  getDefaultValue(): any {
    return [];
  }
}

class FormulaFieldType implements FieldTypeContract<FormulaOptions> {
  type: FieldType = 'formula';
  label = '公式';
  description = '通过表达式计算得到的值';

  validateOptions(options: any): FieldValidationResult {
    if (!options.expression) {
      return { valid: false, error: '必须指定 expression' };
    }
    return { valid: true };
  }

  validateValue(): FieldValidationResult {
    return { valid: true };
  }

  normalizeValue(value: any): any {
    return value;
  }

  compareValues(a: any, b: any): number {
    if (typeof a === 'number' && typeof b === 'number') return a - b;
    return String(a || '').localeCompare(String(b || ''));
  }

  isEmpty(value: any): boolean {
    return value === null || value === undefined || value === '';
  }

  getDefaultValue(): any {
    return null;
  }
}

class RollupFieldType implements FieldTypeContract<RollupOptions> {
  type: FieldType = 'rollup';
  label = '汇总';
  description = '对关联记录的字段进行聚合计算';

  validateOptions(options: any): FieldValidationResult {
    if (!options.link_field_id || !options.target_field_id || !options.aggregation) {
      return { valid: false, error: '必须指定 link_field_id, target_field_id 和 aggregation' };
    }
    return { valid: true };
  }

  validateValue(): FieldValidationResult {
    return { valid: true };
  }

  normalizeValue(value: any): any {
    return value;
  }

  compareValues(a: any, b: any): number {
    if (typeof a === 'number' && typeof b === 'number') return a - b;
    return String(a || '').localeCompare(String(b || ''));
  }

  isEmpty(value: any): boolean {
    return value === null || value === undefined;
  }

  getDefaultValue(): any {
    return null;
  }
}

class FieldTypeRegistry {
  private types: Map<FieldType, FieldTypeContract> = new Map();

  register(type: FieldTypeContract): void {
    this.types.set(type.type, type);
  }

  get(type: FieldType): FieldTypeContract | undefined {
    return this.types.get(type);
  }

  list(): FieldTypeContract[] {
    return Array.from(this.types.values());
  }

  validateOptions(type: FieldType, options: any): FieldValidationResult {
    const handler = this.get(type);
    if (!handler) return { valid: false, error: `未知字段类型: ${type}` };
    return handler.validateOptions(options);
  }

  validateValue(field: Field, value: any): FieldValidationResult {
    const handler = this.get(field.type);
    if (!handler) return { valid: false, error: `未知字段类型: ${field.type}` };
    return handler.validateValue(value, field as any);
  }

  normalizeValue(field: Field, value: any): any {
    const handler = this.get(field.type);
    if (!handler) return value;
    return handler.normalizeValue(value, field as any);
  }

  compareValues(field: Field, a: any, b: any): number {
    const handler = this.get(field.type);
    if (!handler) return 0;
    return handler.compareValues(a, b, field as any);
  }

  isEmpty(field: Field, value: any): boolean {
    const handler = this.get(field.type);
    if (!handler) return value == null;
    return handler.isEmpty(value);
  }

  getDefaultValue(field: Field): any {
    const handler = this.get(field.type);
    if (!handler) return null;
    return handler.getDefaultValue(field as any);
  }
}

export const fieldTypeRegistry = new FieldTypeRegistry();

fieldTypeRegistry.register(new TextFieldType());
fieldTypeRegistry.register(new NumberFieldType());
fieldTypeRegistry.register(new SingleSelectFieldType());
fieldTypeRegistry.register(new MultipleSelectFieldType());
fieldTypeRegistry.register(new DateFieldType());
fieldTypeRegistry.register(new AttachmentFieldType());
fieldTypeRegistry.register(new LinkRecordFieldType());
fieldTypeRegistry.register(new FormulaFieldType());
fieldTypeRegistry.register(new RollupFieldType());
