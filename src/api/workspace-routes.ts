import { Router, Request, Response } from 'express';
import { OrganizationService, WorkspaceService, TableService, ViewService, FieldService } from '../modules/workspace';
import { handleError, authMiddleware, requirePermission } from './middleware';

const router = Router();
router.use(authMiddleware);

router.get('/organizations', handleError(async (req: Request, res: Response) => {
  res.json({ data: OrganizationService.list() });
}));

router.post('/organizations', requirePermission('write'), handleError(async (req: Request, res: Response) => {
  const { name, description } = req.body;
  const org = OrganizationService.create(name, description);
  res.status(201).json({ data: org });
}));

router.get('/organizations/:id', handleError(async (req: Request, res: Response) => {
  const org = OrganizationService.get(req.params.id);
  if (!org) return res.status(404).json({ error: '组织不存在' });
  res.json({ data: org });
}));

router.patch('/organizations/:id', requirePermission('write'), handleError(async (req: Request, res: Response) => {
  const org = OrganizationService.update(req.params.id, req.body);
  if (!org) return res.status(404).json({ error: '组织不存在' });
  res.json({ data: org });
}));

router.delete('/organizations/:id', requirePermission('write'), handleError(async (req: Request, res: Response) => {
  const ok = OrganizationService.delete(req.params.id);
  res.json({ success: ok });
}));

router.get('/organizations/:orgId/workspaces', handleError(async (req: Request, res: Response) => {
  res.json({ data: WorkspaceService.listByOrganization(req.params.orgId) });
}));

router.post('/organizations/:orgId/workspaces', requirePermission('write'), handleError(async (req: Request, res: Response) => {
  const { name, description } = req.body;
  const ws = WorkspaceService.create(req.params.orgId, name, description);
  res.status(201).json({ data: ws });
}));

router.get('/workspaces/:id', handleError(async (req: Request, res: Response) => {
  const ws = WorkspaceService.get(req.params.id);
  if (!ws) return res.status(404).json({ error: '工作区不存在' });
  res.json({ data: ws });
}));

router.patch('/workspaces/:id', requirePermission('write'), handleError(async (req: Request, res: Response) => {
  const ws = WorkspaceService.update(req.params.id, req.body);
  if (!ws) return res.status(404).json({ error: '工作区不存在' });
  res.json({ data: ws });
}));

router.delete('/workspaces/:id', requirePermission('write'), handleError(async (req: Request, res: Response) => {
  res.json({ success: WorkspaceService.delete(req.params.id) });
}));

router.get('/workspaces/:wsId/tables', handleError(async (req: Request, res: Response) => {
  res.json({ data: TableService.listByWorkspace(req.params.wsId) });
}));

router.post('/workspaces/:wsId/tables', requirePermission('write'), handleError(async (req: Request, res: Response) => {
  const { name, description } = req.body;
  const table = TableService.create(req.params.wsId, name, description);
  res.status(201).json({ data: table });
}));

router.get('/tables/:id', handleError(async (req: Request, res: Response) => {
  const table = TableService.get(req.params.id);
  if (!table) return res.status(404).json({ error: '表不存在' });
  res.json({ data: table });
}));

router.patch('/tables/:id', requirePermission('write'), handleError(async (req: Request, res: Response) => {
  const table = TableService.update(req.params.id, req.body);
  if (!table) return res.status(404).json({ error: '表不存在' });
  res.json({ data: table });
}));

router.delete('/tables/:id', requirePermission('write'), handleError(async (req: Request, res: Response) => {
  res.json({ success: TableService.delete(req.params.id) });
}));

router.get('/tables/:tableId/fields', handleError(async (req: Request, res: Response) => {
  res.json({ data: FieldService.listByTable(req.params.tableId) });
}));

router.post('/tables/:tableId/fields', requirePermission('write'), handleError(async (req: Request, res: Response) => {
  const { name, type, options, is_required, is_primary, description } = req.body;
  const field = FieldService.create(req.params.tableId, name, type, options || {}, {
    is_required,
    is_primary,
    description,
  });
  res.status(201).json({ data: field });
}));

router.get('/fields/:id', handleError(async (req: Request, res: Response) => {
  const field = FieldService.get(req.params.id);
  if (!field) return res.status(404).json({ error: '字段不存在' });
  res.json({ data: field });
}));

router.patch('/fields/:id', requirePermission('write'), handleError(async (req: Request, res: Response) => {
  const field = FieldService.update(req.params.id, req.body);
  if (!field) return res.status(404).json({ error: '字段不存在' });
  res.json({ data: field });
}));

router.delete('/fields/:id', requirePermission('write'), handleError(async (req: Request, res: Response) => {
  res.json({ success: FieldService.delete(req.params.id) });
}));

router.get('/tables/:tableId/views', handleError(async (req: Request, res: Response) => {
  res.json({ data: ViewService.listByTable(req.params.tableId) });
}));

router.post('/tables/:tableId/views', requirePermission('write'), handleError(async (req: Request, res: Response) => {
  const { name, type, filter_config, sort_config, visible_field_ids } = req.body;
  const view = ViewService.create(req.params.tableId, name, type, {
    filter_config,
    sort_config,
    visible_field_ids,
  });
  res.status(201).json({ data: view });
}));

router.get('/views/:id', handleError(async (req: Request, res: Response) => {
  const view = ViewService.get(req.params.id);
  if (!view) return res.status(404).json({ error: '视图不存在' });
  res.json({ data: view });
}));

router.patch('/views/:id', requirePermission('write'), handleError(async (req: Request, res: Response) => {
  const view = ViewService.update(req.params.id, req.body);
  if (!view) return res.status(404).json({ error: '视图不存在' });
  res.json({ data: view });
}));

router.delete('/views/:id', requirePermission('write'), handleError(async (req: Request, res: Response) => {
  res.json({ success: ViewService.delete(req.params.id) });
}));

export default router;
