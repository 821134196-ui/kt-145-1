import express from 'express';
import cors from 'cors';
import path from 'path';
import fs from 'fs';

import { getDatabase } from './core/db';
import { AutomationService } from './modules/automation';

import workspaceRoutes from './api/workspace-routes';
import recordsRoutes from './api/records-routes';
import adminRoutes from './api/admin-routes';
import { swaggerUiMiddleware, swaggerUiSetup, swaggerSpec } from './api/swagger';

const PORT = process.env.PORT ? parseInt(process.env.PORT) : 3000;
const DATA_DIR = path.resolve(process.cwd(), 'data');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const app = express();

app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    timestamp: Date.now(),
    version: '1.0.0',
  });
});

app.get('/api/v1/openapi.json', (req, res) => {
  res.json(swaggerSpec);
});

app.use('/api/docs', swaggerUiMiddleware, swaggerUiSetup);

app.use('/api/v1', workspaceRoutes);
app.use('/api/v1', recordsRoutes);
app.use('/api/v1', adminRoutes);

app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
  console.error('Unhandled error:', err);
  res.status(500).json({
    error: err.message || '服务器内部错误',
    stack: process.env.NODE_ENV === 'development' ? err.stack : undefined,
  });
});

app.use((req, res) => {
  res.status(404).json({ error: '路由不存在', path: req.path });
});

getDatabase();
AutomationService.init();

app.listen(PORT, () => {
  console.log(`
╔══════════════════════════════════════════════════════════════╗
║         多维表格 API 平台已启动                              ║
╠══════════════════════════════════════════════════════════════╣
║  服务地址:   http://localhost:${PORT}                         ║
║  健康检查:   http://localhost:${PORT}/health                  ║
║  API 文档:   http://localhost:${PORT}/api/docs                ║
║  OpenAPI:    http://localhost:${PORT}/api/v1/openapi.json     ║
╠══════════════════════════════════════════════════════════════╣
║  首次使用请调用:                                             ║
║    POST http://localhost:${PORT}/api/v1/setup/init            ║
║    Body: { "orgName": "你的组织名称" }                        ║
║  此接口会创建初始组织、工作区和管理员 API Key                 ║
╚══════════════════════════════════════════════════════════════╝
  `);
});

export default app;
