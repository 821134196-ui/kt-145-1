export type UUID = string;

export interface BaseEntity {
  id: UUID;
  created_at: number;
  updated_at: number;
}

export interface Organization extends BaseEntity {
  name: string;
  description?: string;
}

export interface Workspace extends BaseEntity {
  organization_id: UUID;
  name: string;
  description?: string;
}

export type ViewType = 'table' | 'kanban' | 'calendar' | 'gallery';

export interface Table extends BaseEntity {
  workspace_id: UUID;
  name: string;
  description?: string;
}

export interface View extends BaseEntity {
  table_id: UUID;
  name: string;
  type: ViewType;
  filter_config?: FilterConfig;
  sort_config?: SortConfig[];
  visible_field_ids?: UUID[];
}

export type FieldType =
  | 'text'
  | 'number'
  | 'single_select'
  | 'multiple_select'
  | 'date'
  | 'attachment'
  | 'link_record'
  | 'formula'
  | 'rollup';

export interface FieldOptions {}

export interface TextFieldOptions extends FieldOptions {
  max_length?: number;
}

export interface NumberFieldOptions extends FieldOptions {
  precision?: number;
  min_value?: number;
  max_value?: number;
}

export interface SelectOption {
  id: string;
  name: string;
  color?: string;
}

export interface SelectFieldOptions extends FieldOptions {
  options: SelectOption[];
}

export interface DateFieldOptions extends FieldOptions {
  format?: string;
  include_time?: boolean;
}

export interface LinkRecordOptions extends FieldOptions {
  link_table_id: UUID;
  inverse_field_id?: UUID;
}

export interface FormulaOptions extends FieldOptions {
  expression: string;
  result_type: 'text' | 'number' | 'boolean' | 'date';
}

export interface RollupOptions extends FieldOptions {
  link_field_id: UUID;
  target_field_id: UUID;
  aggregation: 'count' | 'sum' | 'avg' | 'min' | 'max' | 'concat';
  filter_condition?: FilterConfig;
}

export interface Field extends BaseEntity {
  table_id: UUID;
  name: string;
  type: FieldType;
  options: FieldOptions;
  is_required?: boolean;
  is_primary?: boolean;
  description?: string;
}

export interface RecordEntity extends BaseEntity {
  table_id: UUID;
  fields: Record<UUID, any>;
}

export interface FilterCondition {
  field_id: UUID;
  operator: 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte' | 'contains' | 'not_contains' | 'in' | 'not_in' | 'is_empty' | 'is_not_empty';
  value: any;
}

export interface FilterGroup {
  logic: 'AND' | 'OR';
  conditions: (FilterCondition | FilterGroup)[];
}

export interface FilterConfig extends FilterGroup {}

export interface SortConfig {
  field_id: UUID;
  direction: 'asc' | 'desc';
}

export interface QueryParams {
  filters?: FilterConfig;
  sorts?: SortConfig[];
  page?: number;
  page_size?: number;
  view_id?: UUID;
  include_fields?: UUID[];
}

export interface PaginatedResult<T> {
  data: T[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
}

export interface ApiKey extends BaseEntity {
  organization_id: UUID;
  name: string;
  key_hash: string;
  key_prefix: string;
  permissions: string[];
  rate_limit_per_min?: number;
  is_active: boolean;
  last_used_at?: number;
}

export type AutomationTriggerType = 'record_create' | 'record_update' | 'record_delete' | 'schedule';

export type AutomationActionType = 'webhook' | 'email' | 'update_field';

export interface AutomationTrigger {
  type: AutomationTriggerType;
  config?: any;
}

export interface AutomationAction {
  type: AutomationActionType;
  config: any;
}

export interface Automation extends BaseEntity {
  workspace_id: UUID;
  name: string;
  description?: string;
  table_id?: UUID;
  trigger: AutomationTrigger;
  actions: AutomationAction[];
  is_active: boolean;
}

export type WebhookMethod = 'GET' | 'POST' | 'PUT' | 'DELETE';

export interface WebhookActionConfig {
  url: string;
  method: WebhookMethod;
  headers?: Record<string, string>;
  body_template?: string;
}

export interface ScheduleTriggerConfig {
  cron_expression: string;
  timezone?: string;
}

export interface FormulaToken {
  type: 'field' | 'literal' | 'operator' | 'function' | 'paren';
  value: string;
}

export interface FormulaNode {
  type: 'field' | 'literal' | 'binary_op' | 'function_call';
  value?: any;
  field_id?: UUID;
  operator?: string;
  left?: FormulaNode;
  right?: FormulaNode;
  function_name?: string;
  args?: FormulaNode[];
}

export interface Template {
  id: string;
  name: string;
  description: string;
  tables: Array<{
    name: string;
    fields: Omit<Field, 'id' | 'table_id' | 'created_at' | 'updated_at'>[];
    records?: Omit<RecordEntity, 'id' | 'table_id' | 'created_at' | 'updated_at'>[];
  }>;
}
