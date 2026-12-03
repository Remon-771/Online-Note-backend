import pino from 'pino';
export const logger = pino({
  level: process.env.LOG_LEVEL || 'info',
  redact: ['req.headers.authorization', 'password', 'token', 'content', '*.password', '*.passwordHash'],
});
export const audit = (actor, action, target) => logger.info({ audit: true, actor: String(actor), action, target: String(target ?? '') });
