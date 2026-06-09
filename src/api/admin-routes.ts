import { Router, Request, Response } from 'express';
import { ApiKeyService } from '../modules/auth';
import { AutomationService } from '../modules/automation';
import { ImportExportService, BUILTIN_TEMPLATES } from '../modules/import-export';
import { fieldTypeRegistry } from '../modules/field-registry';
import { validateFormula } from '../modules/formula/engine';
import { FieldService } from '../modules/workspace';
import { handleError, authMiddleware, requirePermission } from './middleware';

const router = Router();

router.post('/setup/init', handleError(async (req: Request, res: Response) => {
  const { orgName } = req.body;
  const org = await import('../modules/workspace').then(m => m.OrganizationService.create(orgName || '默认组织'));
  const workspace = await import('../modules/workspace').then(m => m.WorkspaceService.create(org.id, '默认工作区'));
  const { apiKey, plainKey } = await ApiKeyService.create(org.id, '初始化 API Key', {
    permissions: ['admin', 'read', 'write'],
    rateLimitPerMin: 1000,
  });
  res.json({
    organization: org,
    workspace,
    api_key: apiKey,
    plain_key: plainKey,
    message: '请妥善保管 plain_key，只会显示一次',
  });
}));

router.use(authMiddleware);

router.get('/meta/field-types', handleError(async (req: Request, res: Response) => {
  const types = fieldTypeRegistry.list().map((t) => ({
    type: t.type,
    label: t.label,
    description: t.description,
  }));
  res.json({ data: types });
}));

router.post('/meta/validate-formula', handleError(async (req: Request, res: Response) => {
  const { expression, table_id } = req.body;
  const fields = FieldService.listByTable(table_id);
  const result = validateFormula(expression, fields);
  res.json(result);
}));

router.get('/organizations/:orgId/api-keys', handleError(async (req: Request, res: Response) => {
  res.json({ data: ApiKeyService.listByOrganization(req.params.orgId) });
}));

router.post('/organizations/:orgId/api-keys', requirePermission('admin'), handleError(async (req: Request, res: Response) => {
  const { name, permissions, rate_limit_per_min } = req.body;
  const { apiKey, plainKey } = await ApiKeyService.create(req.params.orgId, name, {
    permissions,
    rateLimitPerMin: rate_limit_per_min,
  });
  res.status(201).json({ data: apiKey, plain_key: plainKey });
}));

router.patch('/api-keys/:id', requirePermission('admin'), handleError(async (req: Request, res: Response) => {
  const { name, permissions, rate_limit_per_min, is_active } = req.body;
  const key = ApiKeyService.update(req.params.id, {
    name,
    permissions,
    rateLimitPerMin: rate_limit_per_min,
    isActive: is_active,
  });
  if (!key) return res.status(404).json({ error: 'API Key 不存在' });
  res.json({ data: key });
}));

router.delete('/api-keys/:id', requirePermission('admin'), handleError(async (req: Request, res: Response) => {
  res.json({ success: ApiKeyService.delete(req.params.id) });
}));

router.get('/workspaces/:wsId/automations', handleError(async (req: Request, res: Response) => {
  res.json({ data: AutomationService.listByWorkspace(req.params.wsId) });
}));

router.post('/workspaces/:wsId/automations', requirePermission('write'), handleError(async (req: Request, res: Response) => {
  const { name, description, table_id, trigger, actions } = req.body;
  const automation = AutomationService.create(req.params.wsId, name, trigger, actions, {
    description,
    tableId: table_id,
  });
  res.status(201).json({ data: automation });
}));

router.get('/automations/:id', handleError(async (req: Request, res: Response) => {
  const a = AutomationService.get(req.params.id);
  if (!a) return res.status(404).json({ error: '自动化不存在' });
  res.json({ data: a });
}));

router.patch('/automations/:id', requirePermission('write'), handleError(async (req: Request, res: Response) => {
  const { name, description, trigger, actions, is_active } = req.body;
  const a = AutomationService.update(req.params.id, { name, description, trigger, actions, is_active });
  if (!a) return res.status(404).json({ error: '自动化不存在' });
  res.json({ data: a });
}));

router.delete('/automations/:id', requirePermission('write'), handleError(async (req: Request, res: Response) => {
  res.json({ success: AutomationService.delete(req.params.id) });
}));

router.get('/tables/:tableId/export/json', handleError(async (req: Request, res: Response) => {
  const data = ImportExportService.exportToJSON(req.params.tableId);
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Content-Disposition', `attachment; filename="table_${req.params.tableId}.json"`);
  res.json(data);
}));

router.get('/tables/:tableId/export/csv', handleError(async (req: Request, res: Response) => {
  const csv = ImportExportService.exportToCSV(req.params.tableId);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="table_${req.params.tableId}.csv"`);
  res.send('\ufeff' + csv);
}));

router.post('/tables/:tableId/import/json', requirePermission('write'), handleError(async (req: Request, res: Response) => {
  const result = ImportExportService.importFromJSON(req.params.tableId, req.body);
  res.json(result);
}));

router.post('/tables/:tableId/import/csv', requirePermission('write'), handleError(async (req: Request, res: Response) => {
  const csvContent = typeof req.body === 'string' ? req.body : (req.body.csv || req.body.content || '');
  const result = ImportExportService.importFromCSV(req.params.tableId, csvContent);
  res.json(result);
}));

router.get('/templates', handleError(async (req: Request, res: Response) => {
  res.json({ data: BUILTIN_TEMPLATES });
}));

router.post('/templates/:templateId/apply', requirePermission('write'), handleError(async (req: Request, res: Response) => {
  const { workspace_id, table_name_prefix } = req.body;
  const template = BUILTIN_TEMPLATES.find((t) => t.id === req.params.templateId);
  if (!template) return res.status(404).json({ error: '模板不存在' });
  const result = await ImportExportService.applyTemplate(workspace_id, template, {
    tableNamePrefix: table_name_prefix,
  });
  res.json({ data: result });
}));

router.get('/tables/:tableId/template', handleError(async (req: Request, res: Response) => {
  const includeRecords = req.query.include_records === 'true';
  const template = await ImportExportService.exportTemplate(req.params.tableId, { includeRecords });
  res.json({ data: template });
}));

export default router;
