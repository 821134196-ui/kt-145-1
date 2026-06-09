import swaggerJsdoc from 'swagger-jsdoc';
import swaggerUi from 'swagger-ui-express';

const options = {
  definition: {
    openapi: '3.0.0',
    info: {
      title: '多维表格 API 平台',
      version: '1.0.0',
      description: '类似 Airtable/Baserow 的轻量数据库 API 平台',
    },
    servers: [
      {
        url: '/api/v1',
        description: 'API v1',
      },
    ],
    components: {
      securitySchemes: {
        ApiKeyAuth: {
          type: 'apiKey',
          in: 'header',
          name: 'Authorization',
          description: '使用 Bearer {api_key} 或直接 {api_key} 格式，也可以使用 X-API-Key 头部',
        },
      },
    },
    security: [{ ApiKeyAuth: [] }],
  },
  apis: [],
};

export const swaggerSpec = swaggerJsdoc(options);
export const swaggerUiMiddleware = swaggerUi.serve;
export const swaggerUiSetup = swaggerUi.setup(swaggerSpec, {
  explorer: true,
  customSiteTitle: '多维表格 API 文档',
});
