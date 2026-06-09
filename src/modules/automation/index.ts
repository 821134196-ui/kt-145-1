import { v4 as uuidv4 } from 'uuid';
import axios from 'axios';
import cron from 'node-cron';
import { getDatabase, now } from '../../core/db';
import {
  Automation,
  AutomationTrigger,
  AutomationAction,
  UUID,
  AutomationTriggerType,
  AutomationActionType,
} from '../../types';

interface AutomationRunContext {
  record?: any;
  previousRecord?: any;
  tableId?: UUID;
  triggerType: AutomationTriggerType;
  timestamp: number;
}

interface IActionExecutor {
  type: AutomationActionType;
  execute(config: any, ctx: AutomationRunContext): Promise<void>;
}

class WebhookActionExecutor implements IActionExecutor {
  type: AutomationActionType = 'webhook';

  async execute(config: any, ctx: AutomationRunContext): Promise<void> {
    const { url, method = 'POST', headers = {}, body_template } = config;

    let body: any = {
      trigger: ctx.triggerType,
      timestamp: ctx.timestamp,
      table_id: ctx.tableId,
      record: ctx.record,
      previous_record: ctx.previousRecord,
    };

    if (body_template) {
      try {
        const template = body_template;
        body = this.renderTemplate(template, ctx);
      } catch {
      }
    }

    try {
      await axios({
        url,
        method,
        headers,
        data: body,
        timeout: 10000,
      });
    } catch (e: any) {
      throw new Error(`Webhook 调用失败: ${e.message}`);
    }
  }

  private renderTemplate(template: string, ctx: AutomationRunContext): any {
    let result = template;
    const data: Record<string, any> = {
      record: ctx.record || {},
      previous_record: ctx.previousRecord || {},
      trigger: ctx.triggerType,
      timestamp: ctx.timestamp,
      table_id: ctx.tableId,
    };

    result = result.replace(/\{\{(\w+(?:\.\w+)*)\}\}/g, (_, path) => {
      const keys = path.split('.');
      let value: any = data;
      for (const key of keys) {
        if (value == null) return '';
        value = value[key];
      }
      return value != null ? String(value) : '';
    });

    try {
      return JSON.parse(result);
    } catch {
      return result;
    }
  }
}

class EmailActionExecutor implements IActionExecutor {
  type: AutomationActionType = 'email';

  async execute(config: any, ctx: AutomationRunContext): Promise<void> {
    const { to, subject, body } = config;
    console.log(`[模拟发送邮件] 到: ${to}, 主题: ${subject || '自动化通知'}, 触发: ${ctx.triggerType}`);
    console.log(`邮件内容: ${body || JSON.stringify(ctx.record)}`);
  }
}

class UpdateFieldActionExecutor implements IActionExecutor {
  type: AutomationActionType = 'update_field';

  async execute(config: any, ctx: AutomationRunContext): Promise<void> {
    if (!ctx.record || !ctx.tableId) return;
    const { field_id, value } = config;
    console.log(`[模拟更新字段] 表: ${ctx.tableId}, 记录: ${ctx.record.id}, 字段: ${field_id}, 值: ${value}`);
  }
}

export class AutomationService {
  private static actionExecutors: Map<AutomationActionType, IActionExecutor> = new Map();
  private static scheduledTasks: Map<UUID, cron.ScheduledTask> = new Map();

  static init(): void {
    this.actionExecutors.set('webhook', new WebhookActionExecutor());
    this.actionExecutors.set('email', new EmailActionExecutor());
    this.actionExecutors.set('update_field', new UpdateFieldActionExecutor());
    this.startAllScheduledTasks();
  }

  static create(
    workspaceId: UUID,
    name: string,
    trigger: AutomationTrigger,
    actions: AutomationAction[],
    options?: {
      description?: string;
      tableId?: UUID;
    }
  ): Automation {
    const db = getDatabase();
    const id = uuidv4();
    const timestamp = now();

    const stmt = db.prepare(
      `INSERT INTO automations (id, workspace_id, name, description, table_id, trigger, actions, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    stmt.run(
      id,
      workspaceId,
      name,
      options?.description || null,
      options?.tableId || null,
      JSON.stringify(trigger),
      JSON.stringify(actions),
      1,
      timestamp,
      timestamp
    );

    const automation = this.get(id)!;
    if (automation.is_active && automation.trigger.type === 'schedule') {
      this.startScheduledTask(automation);
    }

    return automation;
  }

  static get(id: UUID): Automation | null {
    const db = getDatabase();
    const row = db.prepare('SELECT * FROM automations WHERE id = ?').get(id) as any;
    if (!row) return null;
    return {
      ...row,
      trigger: JSON.parse(row.trigger),
      actions: JSON.parse(row.actions),
      is_active: !!row.is_active,
    };
  }

  static listByWorkspace(workspaceId: UUID): Automation[] {
    const db = getDatabase();
    const rows = db.prepare('SELECT * FROM automations WHERE workspace_id = ? ORDER BY created_at DESC').all(workspaceId) as any[];
    return rows.map((row) => ({
      ...row,
      trigger: JSON.parse(row.trigger),
      actions: JSON.parse(row.actions),
      is_active: !!row.is_active,
    }));
  }

  static listByTable(tableId: UUID): Automation[] {
    const db = getDatabase();
    const rows = db.prepare('SELECT * FROM automations WHERE table_id = ? AND is_active = 1').all(tableId) as any[];
    return rows.map((row) => ({
      ...row,
      trigger: JSON.parse(row.trigger),
      actions: JSON.parse(row.actions),
      is_active: !!row.is_active,
    }));
  }

  static update(
    id: UUID,
    data: Partial<Pick<Automation, 'name' | 'description' | 'trigger' | 'actions' | 'is_active'>>
  ): Automation | null {
    const db = getDatabase();
    const existing = this.get(id);
    if (!existing) return null;

    this.stopScheduledTask(id);

    const stmt = db.prepare(
      `UPDATE automations SET name = COALESCE(?, name), description = ?, trigger = ?, actions = ?, is_active = ?, updated_at = ? WHERE id = ?`
    );
    stmt.run(
      data.name ?? null,
      data.description ?? null,
      data.trigger ? JSON.stringify(data.trigger) : null,
      data.actions ? JSON.stringify(data.actions) : null,
      data.is_active !== undefined ? (data.is_active ? 1 : 0) : null,
      now(),
      id
    );

    const updated = this.get(id)!;
    if (updated.is_active && updated.trigger.type === 'schedule') {
      this.startScheduledTask(updated);
    }

    return updated;
  }

  static delete(id: UUID): boolean {
    const db = getDatabase();
    this.stopScheduledTask(id);
    const result = db.prepare('DELETE FROM automations WHERE id = ?').run(id);
    return result.changes > 0;
  }

  static triggerRecordEvent(
    triggerType: 'record_create' | 'record_update' | 'record_delete',
    tableId: UUID,
    record: any,
    previousRecord?: any
  ): void {
    const automations = this.listByTable(tableId).filter(
      (a) => a.trigger.type === triggerType && a.is_active
    );

    for (const automation of automations) {
      this.runAutomation(automation, {
        record,
        previousRecord,
        tableId,
        triggerType,
        timestamp: now(),
      }).catch((e) => {
        console.error(`自动化 ${automation.id} 执行失败:`, e);
      });
    }
  }

  private static async runAutomation(automation: Automation, ctx: AutomationRunContext): Promise<void> {
    const db = getDatabase();
    const runId = uuidv4();
    const startTime = now();

    db.prepare(
      'INSERT INTO automation_runs (id, automation_id, status, started_at) VALUES (?, ?, ?, ?)'
    ).run(runId, automation.id, 'running', startTime);

    try {
      for (const action of automation.actions) {
        const executor = this.actionExecutors.get(action.type);
        if (executor) {
          await executor.execute(action.config, ctx);
        }
      }

      db.prepare('UPDATE automation_runs SET status = ?, ended_at = ? WHERE id = ?').run(
        'success',
        now(),
        runId
      );
    } catch (e: any) {
      db.prepare('UPDATE automation_runs SET status = ?, ended_at = ?, error_message = ? WHERE id = ?').run(
        'failed',
        now(),
        e.message,
        runId
      );
      throw e;
    }
  }

  private static startAllScheduledTasks(): void {
    const db = getDatabase();
    const rows = db.prepare(
      "SELECT * FROM automations WHERE is_active = 1 AND json_extract(trigger, '$.type') = 'schedule'"
    ).all() as any[];

    for (const row of rows) {
      const automation: Automation = {
        ...row,
        trigger: JSON.parse(row.trigger),
        actions: JSON.parse(row.actions),
        is_active: !!row.is_active,
      };
      this.startScheduledTask(automation);
    }
  }

  private static startScheduledTask(automation: Automation): void {
    if (automation.trigger.type !== 'schedule') return;

    const config = automation.trigger.config as any;
    const cronExpression = config?.cron_expression || '0 * * * *';

    try {
      const task = cron.schedule(cronExpression, () => {
        this.runAutomation(automation, {
          triggerType: 'schedule',
          timestamp: now(),
          tableId: automation.table_id,
        }).catch((e) => {
          console.error(`定时自动化 ${automation.id} 执行失败:`, e);
        });
      });

      this.scheduledTasks.set(automation.id, task);
    } catch (e) {
      console.error(`启动定时任务失败 ${automation.id}:`, e);
    }
  }

  private static stopScheduledTask(id: UUID): void {
    const task = this.scheduledTasks.get(id);
    if (task) {
      task.stop();
      this.scheduledTasks.delete(id);
    }
  }
}
