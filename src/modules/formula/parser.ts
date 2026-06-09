import { FormulaNode, Field, UUID } from '../../types';

export enum TokenType {
  FIELD_REF = 'FIELD_REF',
  NUMBER = 'NUMBER',
  STRING = 'STRING',
  BOOLEAN = 'BOOLEAN',
  OPERATOR = 'OPERATOR',
  FUNCTION = 'FUNCTION',
  LPAREN = 'LPAREN',
  RPAREN = 'RPAREN',
  COMMA = 'COMMA',
  EOF = 'EOF',
}

export interface Token {
  type: TokenType;
  value: string;
  position: number;
}

const OPERATORS = new Set([
  '+', '-', '*', '/',
  '=', '!=', '>', '<', '>=', '<=',
  '&&', '||',
]);

const FUNCTIONS = new Set([
  'IF', 'CONCAT', 'LEN', 'SUM', 'AVG', 'MIN', 'MAX',
  'DATE', 'NOW', 'TODAY', 'UPPER', 'LOWER', 'TRIM',
  'ROUND', 'ABS', 'FLOOR', 'CEIL', 'IS_EMPTY', 'IS_NOT_EMPTY',
]);

export class FormulaLexer {
  private pos = 0;
  private input: string;

  constructor(input: string) {
    this.input = input;
  }

  tokenize(): Token[] {
    const tokens: Token[] = [];
    while (this.pos < this.input.length) {
      const ch = this.input[this.pos];

      if (/\s/.test(ch)) {
        this.pos++;
        continue;
      }

      if (ch === '{') {
        tokens.push(this.readFieldRef());
        continue;
      }

      if (ch === '"' || ch === "'") {
        tokens.push(this.readString());
        continue;
      }

      if (/[0-9.]/.test(ch)) {
        tokens.push(this.readNumber());
        continue;
      }

      if (/[a-zA-Z_]/.test(ch)) {
        const token = this.readIdentifier();
        tokens.push(token);
        continue;
      }

      if (ch === '(') {
        tokens.push({ type: TokenType.LPAREN, value: '(', position: this.pos });
        this.pos++;
        continue;
      }

      if (ch === ')') {
        tokens.push({ type: TokenType.RPAREN, value: ')', position: this.pos });
        this.pos++;
        continue;
      }

      if (ch === ',') {
        tokens.push({ type: TokenType.COMMA, value: ',', position: this.pos });
        this.pos++;
        continue;
      }

      const opToken = this.readOperator();
      if (opToken) {
        tokens.push(opToken);
        continue;
      }

      throw new Error(`未知字符 '${ch}' 在位置 ${this.pos}`);
    }

    tokens.push({ type: TokenType.EOF, value: '', position: this.pos });
    return tokens;
  }

  private readFieldRef(): Token {
    const start = this.pos;
    this.pos++;
    let value = '';
    while (this.pos < this.input.length && this.input[this.pos] !== '}') {
      value += this.input[this.pos];
      this.pos++;
    }
    if (this.pos >= this.input.length) {
      throw new Error(`字段引用未闭合，起始位置 ${start}`);
    }
    this.pos++;
    return { type: TokenType.FIELD_REF, value: value.trim(), position: start };
  }

  private readString(): Token {
    const start = this.pos;
    const quote = this.input[this.pos];
    this.pos++;
    let value = '';
    while (this.pos < this.input.length && this.input[this.pos] !== quote) {
      if (this.input[this.pos] === '\\' && this.pos + 1 < this.input.length) {
        this.pos++;
        value += this.input[this.pos];
      } else {
        value += this.input[this.pos];
      }
      this.pos++;
    }
    if (this.pos >= this.input.length) {
      throw new Error(`字符串未闭合，起始位置 ${start}`);
    }
    this.pos++;
    return { type: TokenType.STRING, value, position: start };
  }

  private readNumber(): Token {
    const start = this.pos;
    let value = '';
    while (this.pos < this.input.length && /[0-9.]/.test(this.input[this.pos])) {
      value += this.input[this.pos];
      this.pos++;
    }
    return { type: TokenType.NUMBER, value, position: start };
  }

  private readIdentifier(): Token {
    const start = this.pos;
    let value = '';
    while (this.pos < this.input.length && /[a-zA-Z0-9_]/.test(this.input[this.pos])) {
      value += this.input[this.pos];
      this.pos++;
    }
    const upper = value.toUpperCase();
    if (upper === 'TRUE' || upper === 'FALSE') {
      return { type: TokenType.BOOLEAN, value: upper, position: start };
    }
    if (FUNCTIONS.has(upper)) {
      return { type: TokenType.FUNCTION, value: upper, position: start };
    }
    return { type: TokenType.FIELD_REF, value, position: start };
  }

  private readOperator(): Token | null {
    const start = this.pos;
    for (let len = 2; len >= 1; len--) {
      const slice = this.input.substr(this.pos, len);
      if (OPERATORS.has(slice)) {
        this.pos += len;
        return { type: TokenType.OPERATOR, value: slice, position: start };
      }
    }
    return null;
  }
}

export class FormulaParser {
  private tokens: Token[];
  private pos = 0;

  constructor(tokens: Token[]) {
    this.tokens = tokens;
  }

  parse(): FormulaNode {
    const node = this.parseExpression();
    if (this.current().type !== TokenType.EOF) {
      throw new Error(`意外的 token: ${this.current().value}`);
    }
    return node;
  }

  private current(): Token {
    return this.tokens[this.pos];
  }

  private consume(type: TokenType): Token {
    const token = this.current();
    if (token.type !== type) {
      throw new Error(`期望 token 类型 ${type}, 实际为 ${token.type}`);
    }
    this.pos++;
    return token;
  }

  private parseExpression(): FormulaNode {
    return this.parseOr();
  }

  private parseOr(): FormulaNode {
    let left = this.parseAnd();
    while (this.current().type === TokenType.OPERATOR && this.current().value === '||') {
      this.consume(TokenType.OPERATOR);
      const right = this.parseAnd();
      left = { type: 'binary_op', operator: '||', left, right };
    }
    return left;
  }

  private parseAnd(): FormulaNode {
    let left = this.parseEquality();
    while (this.current().type === TokenType.OPERATOR && this.current().value === '&&') {
      this.consume(TokenType.OPERATOR);
      const right = this.parseEquality();
      left = { type: 'binary_op', operator: '&&', left, right };
    }
    return left;
  }

  private parseEquality(): FormulaNode {
    let left = this.parseComparison();
    while (
      this.current().type === TokenType.OPERATOR &&
      (this.current().value === '=' || this.current().value === '!=')
    ) {
      const op = this.consume(TokenType.OPERATOR).value;
      const right = this.parseComparison();
      left = { type: 'binary_op', operator: op, left, right };
    }
    return left;
  }

  private parseComparison(): FormulaNode {
    let left = this.parseAdditive();
    while (
      this.current().type === TokenType.OPERATOR &&
      ['>', '<', '>=', '<='].includes(this.current().value)
    ) {
      const op = this.consume(TokenType.OPERATOR).value;
      const right = this.parseAdditive();
      left = { type: 'binary_op', operator: op, left, right };
    }
    return left;
  }

  private parseAdditive(): FormulaNode {
    let left = this.parseMultiplicative();
    while (
      this.current().type === TokenType.OPERATOR &&
      (this.current().value === '+' || this.current().value === '-')
    ) {
      const op = this.consume(TokenType.OPERATOR).value;
      const right = this.parseMultiplicative();
      left = { type: 'binary_op', operator: op, left, right };
    }
    return left;
  }

  private parseMultiplicative(): FormulaNode {
    let left = this.parseUnary();
    while (
      this.current().type === TokenType.OPERATOR &&
      (this.current().value === '*' || this.current().value === '/')
    ) {
      const op = this.consume(TokenType.OPERATOR).value;
      const right = this.parseUnary();
      left = { type: 'binary_op', operator: op, left, right };
    }
    return left;
  }

  private parseUnary(): FormulaNode {
    if (this.current().type === TokenType.OPERATOR && this.current().value === '-') {
      this.consume(TokenType.OPERATOR);
      const operand = this.parseUnary();
      return { type: 'binary_op', operator: '-', left: { type: 'literal', value: 0 }, right: operand };
    }
    if (this.current().type === TokenType.OPERATOR && this.current().value === '!') {
      this.consume(TokenType.OPERATOR);
      const operand = this.parseUnary();
      return { type: 'binary_op', operator: '=', left: operand, right: { type: 'literal', value: false } };
    }
    return this.parsePrimary();
  }

  private parsePrimary(): FormulaNode {
    const token = this.current();

    if (token.type === TokenType.NUMBER) {
      this.consume(TokenType.NUMBER);
      return { type: 'literal', value: parseFloat(token.value) };
    }

    if (token.type === TokenType.STRING) {
      this.consume(TokenType.STRING);
      return { type: 'literal', value: token.value };
    }

    if (token.type === TokenType.BOOLEAN) {
      this.consume(TokenType.BOOLEAN);
      return { type: 'literal', value: token.value === 'TRUE' };
    }

    if (token.type === TokenType.FIELD_REF) {
      this.consume(TokenType.FIELD_REF);
      return { type: 'field', field_id: token.value };
    }

    if (token.type === TokenType.FUNCTION) {
      return this.parseFunctionCall();
    }

    if (token.type === TokenType.LPAREN) {
      this.consume(TokenType.LPAREN);
      const node = this.parseExpression();
      this.consume(TokenType.RPAREN);
      return node;
    }

    throw new Error(`意外的 token: ${token.value}`);
  }

  private parseFunctionCall(): FormulaNode {
    const name = this.consume(TokenType.FUNCTION).value;
    this.consume(TokenType.LPAREN);
    const args: FormulaNode[] = [];

    if (this.current().type !== TokenType.RPAREN) {
      args.push(this.parseExpression());
      while (this.current().type === TokenType.COMMA) {
        this.consume(TokenType.COMMA);
        args.push(this.parseExpression());
      }
    }

    this.consume(TokenType.RPAREN);
    return { type: 'function_call', function_name: name, args };
  }
}

export class FormulaDependencyResolver {
  static getFieldDependencies(ast: FormulaNode): UUID[] {
    const deps: Set<UUID> = new Set();
    this.collectFieldRefs(ast, deps);
    return Array.from(deps);
  }

  private static collectFieldRefs(node: FormulaNode, deps: Set<UUID>): void {
    if (node.type === 'field' && node.field_id) {
      deps.add(node.field_id);
    } else if (node.type === 'binary_op') {
      if (node.left) this.collectFieldRefs(node.left, deps);
      if (node.right) this.collectFieldRefs(node.right, deps);
    } else if (node.type === 'function_call' && node.args) {
      for (const arg of node.args) {
        this.collectFieldRefs(arg, deps);
      }
    }
  }
}

export class DependencyGraph {
  private adjacency: Map<UUID, UUID[]> = new Map();
  private inDegree: Map<UUID, number> = new Map();

  addNode(id: UUID): void {
    if (!this.adjacency.has(id)) {
      this.adjacency.set(id, []);
      this.inDegree.set(id, 0);
    }
  }

  hasNode(id: UUID): boolean {
    return this.adjacency.has(id);
  }

  addEdge(from: UUID, to: UUID): void {
    this.addNode(from);
    this.addNode(to);
    this.adjacency.get(from)!.push(to);
    this.inDegree.set(to, (this.inDegree.get(to) || 0) + 1);
  }

  topologicalSort(): UUID[] {
    const queue: UUID[] = [];
    const result: UUID[] = [];
    const tempInDegree = new Map(this.inDegree);

    for (const [node, degree] of tempInDegree) {
      if (degree === 0) queue.push(node);
    }

    while (queue.length > 0) {
      const node = queue.shift()!;
      result.push(node);

      const neighbors = this.adjacency.get(node) || [];
      for (const neighbor of neighbors) {
        tempInDegree.set(neighbor, (tempInDegree.get(neighbor) || 0) - 1);
        if (tempInDegree.get(neighbor) === 0) {
          queue.push(neighbor);
        }
      }
    }

    if (result.length !== this.adjacency.size) {
      throw new Error('检测到循环依赖');
    }

    return result;
  }

  hasCycle(): boolean {
    try {
      this.topologicalSort();
      return false;
    } catch {
      return true;
    }
  }
}

export function buildTableDependencyGraph(fields: Field[]): DependencyGraph {
  const graph = new DependencyGraph();
  const nameToId: Map<string, UUID> = new Map();

  for (const field of fields) {
    graph.addNode(field.id);
    nameToId.set(field.name.toLowerCase(), field.id);
  }

  for (const field of fields) {
    if (field.type === 'formula') {
      try {
        const options = field.options as any;
        if (options.expression) {
          const lexer = new FormulaLexer(options.expression);
          const tokens = lexer.tokenize();
          const parser = new FormulaParser(tokens);
          const ast = parser.parse();
          const rawDeps = FormulaDependencyResolver.getFieldDependencies(ast);

          for (const depRef of rawDeps) {
            const depId = nameToId.get(depRef.toLowerCase()) || depRef;
            if (depId !== field.id && graph.hasNode(depId)) {
              graph.addEdge(depId, field.id);
            }
          }
        }
      } catch {
      }
    }
  }

  return graph;
}
