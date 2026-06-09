import { FormulaNode, Field, UUID, RecordEntity } from '../../types';
import { FieldService } from '../workspace';
import { FormulaLexer, FormulaParser, FormulaDependencyResolver, buildTableDependencyGraph } from './parser';

export interface IEvaluationContext {
  recordFields: Record<UUID, any>;
  fieldMap: Map<UUID, Field>;
  nameToField: Map<string, Field>;
  tableId: UUID;
}

export class FormulaEvaluator {
  static evaluateExpression(expression: string, ctx: IEvaluationContext): any {
    const lexer = new FormulaLexer(expression);
    const tokens = lexer.tokenize();
    const parser = new FormulaParser(tokens);
    const ast = parser.parse();
    return this.evaluate(ast, ctx);
  }

  static evaluate(node: FormulaNode, ctx: IEvaluationContext): any {
    switch (node.type) {
      case 'literal':
        return node.value;

      case 'field': {
        const fieldRef = node.field_id || '';
        const field = ctx.nameToField.get(fieldRef.toLowerCase()) || ctx.fieldMap.get(fieldRef);
        if (!field) return null;
        return ctx.recordFields[field.id] ?? null;
      }

      case 'binary_op': {
        const left = node.left ? this.evaluate(node.left, ctx) : null;
        const right = node.right ? this.evaluate(node.right, ctx) : null;
        return this.applyOperator(node.operator!, left, right);
      }

      case 'function_call':
        return this.applyFunction(node.function_name!, node.args || [], ctx);

      default:
        return null;
    }
  }

  private static applyOperator(op: string, left: any, right: any): any {
    switch (op) {
      case '+':
        if (typeof left === 'number' && typeof right === 'number') return left + right;
        return String(left ?? '') + String(right ?? '');
      case '-':
        return (Number(left) || 0) - (Number(right) || 0);
      case '*':
        return (Number(left) || 0) * (Number(right) || 0);
      case '/':
        return right === 0 || right === null ? null : (Number(left) || 0) / (Number(right) || 1);
      case '=':
        return this.isEqual(left, right);
      case '!=':
        return !this.isEqual(left, right);
      case '>':
        return (Number(left) || 0) > (Number(right) || 0);
      case '<':
        return (Number(left) || 0) < (Number(right) || 0);
      case '>=':
        return (Number(left) || 0) >= (Number(right) || 0);
      case '<=':
        return (Number(left) || 0) <= (Number(right) || 0);
      case '&&':
        return this.toBool(left) && this.toBool(right);
      case '||':
        return this.toBool(left) || this.toBool(right);
      default:
        return null;
    }
  }

  private static isEqual(a: any, b: any): boolean {
    if (a === b) return true;
    if (a == null && b == null) return true;
    if (typeof a === 'number' && typeof b === 'number') return a === b;
    return String(a) === String(b);
  }

  private static toBool(v: any): boolean {
    if (v === null || v === undefined) return false;
    if (typeof v === 'boolean') return v;
    if (typeof v === 'number') return v !== 0 && !isNaN(v);
    if (typeof v === 'string') return v.length > 0;
    if (Array.isArray(v)) return v.length > 0;
    return !!v;
  }

  private static applyFunction(name: string, args: FormulaNode[], ctx: IEvaluationContext): any {
    const evaluated = args.map((a) => this.evaluate(a, ctx));

    switch (name) {
      case 'IF': {
        const condition = this.toBool(evaluated[0]);
        return condition ? evaluated[1] : evaluated[2];
      }
      case 'CONCAT':
        return evaluated.map((v) => (v === null || v === undefined ? '' : String(v))).join('');
      case 'LEN':
        return evaluated[0] == null ? 0 : String(evaluated[0]).length;
      case 'SUM':
        return evaluated.reduce((acc, v) => acc + (Number(v) || 0), 0);
      case 'AVG': {
        const nums = evaluated.filter((v) => typeof v === 'number' && !isNaN(v));
        return nums.length === 0 ? 0 : nums.reduce((a, b) => a + b, 0) / nums.length;
      }
      case 'MIN': {
        const nums = evaluated.filter((v) => typeof v === 'number' && !isNaN(v));
        return nums.length === 0 ? null : Math.min(...nums);
      }
      case 'MAX': {
        const nums = evaluated.filter((v) => typeof v === 'number' && !isNaN(v));
        return nums.length === 0 ? null : Math.max(...nums);
      }
      case 'NOW':
      case 'TODAY':
        return Date.now();
      case 'DATE':
        if (evaluated[0] == null) return null;
        const t = typeof evaluated[0] === 'string' ? Date.parse(evaluated[0]) : Number(evaluated[0]);
        return isNaN(t) ? null : t;
      case 'UPPER':
        return evaluated[0] == null ? '' : String(evaluated[0]).toUpperCase();
      case 'LOWER':
        return evaluated[0] == null ? '' : String(evaluated[0]).toLowerCase();
      case 'TRIM':
        return evaluated[0] == null ? '' : String(evaluated[0]).trim();
      case 'ROUND': {
        const num = Number(evaluated[0]) || 0;
        const digits = typeof evaluated[1] === 'number' ? evaluated[1] : 0;
        return Number(num.toFixed(digits));
      }
      case 'ABS':
        return Math.abs(Number(evaluated[0]) || 0);
      case 'FLOOR':
        return Math.floor(Number(evaluated[0]) || 0);
      case 'CEIL':
        return Math.ceil(Number(evaluated[0]) || 0);
      case 'IS_EMPTY':
        return evaluated[0] === null || evaluated[0] === undefined || evaluated[0] === '' ||
          (Array.isArray(evaluated[0]) && evaluated[0].length === 0);
      case 'IS_NOT_EMPTY':
        return !(evaluated[0] === null || evaluated[0] === undefined || evaluated[0] === '' ||
          (Array.isArray(evaluated[0]) && evaluated[0].length === 0));
      default:
        return null;
    }
  }
}

export class TableFormulaEngine {
  static computeFormulaFields(
    tableId: UUID,
    records: RecordEntity[],
    rollupResolver?: (fieldId: UUID, recordIds: UUID[]) => any
  ): RecordEntity[] {
    const fields = FieldService.listByTable(tableId);
    if (fields.length === 0) return records;

    const fieldMap = new Map<UUID, Field>();
    const nameToField = new Map<string, Field>();
    for (const f of fields) {
      fieldMap.set(f.id, f);
      nameToField.set(f.name.toLowerCase(), f);
    }

    const formulaFields = fields.filter((f) => f.type === 'formula' || f.type === 'rollup');
    if (formulaFields.length === 0) return records;

    const graph = buildTableDependencyGraph(fields);
    const orderedFieldIds = graph.topologicalSort().filter((id) => {
      const f = fieldMap.get(id);
      return f && (f.type === 'formula' || f.type === 'rollup');
    });

    return records.map((record) => {
      const computedFields = { ...record.fields };

      for (const fieldId of orderedFieldIds) {
        const field = fieldMap.get(fieldId)!;
        const ctx: IEvaluationContext = {
          recordFields: computedFields,
          fieldMap,
          nameToField,
          tableId,
        };

        try {
          if (field.type === 'formula') {
            const options = field.options as any;
            computedFields[fieldId] = FormulaEvaluator.evaluateExpression(options.expression, ctx);
          } else if (field.type === 'rollup' && rollupResolver) {
            const options = field.options as any;
            const linkField = fieldMap.get(options.link_field_id);
            if (linkField) {
              const linkedRecordIds = computedFields[options.link_field_id] || [];
              computedFields[fieldId] = rollupResolver(fieldId, linkedRecordIds);
            } else {
              computedFields[fieldId] = null;
            }
          }
        } catch {
          computedFields[fieldId] = null;
        }
      }

      return { ...record, fields: computedFields };
    });
  }
}

export function validateFormula(expression: string, fields: Field[]): { valid: boolean; error?: string; dependencies?: UUID[] } {
  try {
    const lexer = new FormulaLexer(expression);
    const tokens = lexer.tokenize();
    const parser = new FormulaParser(tokens);
    const ast = parser.parse();

    const nameToField = new Map<string, Field>();
    const idToField = new Map<UUID, Field>();
    for (const f of fields) {
      nameToField.set(f.name.toLowerCase(), f);
      idToField.set(f.id, f);
    }

    const rawDeps = FormulaDependencyResolver.getFieldDependencies(ast);
    const dependencies: UUID[] = [];

    for (const dep of rawDeps) {
      const field = nameToField.get(dep.toLowerCase()) || idToField.get(dep);
      if (!field) {
        return { valid: false, error: `未知字段引用: ${dep}` };
      }
      dependencies.push(field.id);
    }

    return { valid: true, dependencies };
  } catch (e: any) {
    return { valid: false, error: e.message };
  }
}
