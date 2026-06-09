import { Router, Request, Response } from 'express';
import { RecordService } from '../modules/records';
import { LinkQueryService } from '../modules/records/link-query';
import { AutomationService } from '../modules/automation';
import { handleError, authMiddleware, requirePermission } from './middleware';

const router = Router();
router.use(authMiddleware);

router.get('/tables/:tableId/records', handleError(async (req: Request, res: Response) => {
  const { page, page_size, view_id, filters, sorts, include_fields } = req.query as any;

  const params: any = {
    page: page ? parseInt(page) : undefined,
    page_size: page_size ? parseInt(page_size) : undefined,
    view_id,
    include_fields: include_fields ? (Array.isArray(include_fields) ? include_fields : [include_fields]) : undefined,
  };

  if (filters) {
    try {
      params.filters = typeof filters === 'string' ? JSON.parse(filters) : filters;
    } catch {}
  }
  if (sorts) {
    try {
      params.sorts = typeof sorts === 'string' ? JSON.parse(sorts) : sorts;
    } catch {}
  }

  const result = RecordService.list(req.params.tableId, params);
  res.json(result);
}));

router.post('/tables/:tableId/records', requirePermission('write'), handleError(async (req: Request, res: Response) => {
  const record = RecordService.create(req.params.tableId, req.body);
  AutomationService.triggerRecordEvent('record_create', req.params.tableId, record);
  res.status(201).json({ data: record });
}));

router.post('/tables/:tableId/records/batch', requirePermission('write'), handleError(async (req: Request, res: Response) => {
  const { records } = req.body;
  const created = RecordService.batchCreate(req.params.tableId, records || []);
  for (const r of created) {
    AutomationService.triggerRecordEvent('record_create', req.params.tableId, r);
  }
  res.status(201).json({ data: created, count: created.length });
}));

router.get('/records/:id', handleError(async (req: Request, res: Response) => {
  const record = RecordService.get(req.params.id);
  if (!record) return res.status(404).json({ error: '记录不存在' });
  res.json({ data: record });
}));

router.patch('/records/:id', requirePermission('write'), handleError(async (req: Request, res: Response) => {
  const previous = RecordService.get(req.params.id);
  const record = RecordService.update(req.params.id, req.body);
  if (!record) return res.status(404).json({ error: '记录不存在' });
  AutomationService.triggerRecordEvent('record_update', record.table_id, record, previous);
  res.json({ data: record });
}));

router.post('/tables/:tableId/records/batch-update', requirePermission('write'), handleError(async (req: Request, res: Response) => {
  const { updates } = req.body;
  const updated = RecordService.batchUpdate(req.params.tableId, updates || []);
  res.json({ data: updated, count: updated.length });
}));

router.delete('/records/:id', requirePermission('write'), handleError(async (req: Request, res: Response) => {
  const record = RecordService.get(req.params.id);
  const ok = RecordService.delete(req.params.id);
  if (record && ok) {
    AutomationService.triggerRecordEvent('record_delete', record.table_id, record);
  }
  res.json({ success: ok });
}));

router.post('/records/batch-delete', requirePermission('write'), handleError(async (req: Request, res: Response) => {
  const { ids } = req.body;
  const count = RecordService.batchDelete(ids || []);
  res.json({ success: true, count });
}));

router.get('/records/:id/links/:linkFieldId', handleError(async (req: Request, res: Response) => {
  const record = RecordService.get(req.params.id);
  if (!record) return res.status(404).json({ error: '记录不存在' });
  const linked = LinkQueryService.getLinkedRecords(record.table_id, record.id, req.params.linkFieldId);
  res.json({ data: linked });
}));

export default router;
