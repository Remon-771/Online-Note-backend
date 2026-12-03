import { logger } from '../logger.js';
import { AppError } from '../errors.js';

export const notFoundHandler = (_req, _res, next) => next(new AppError(404, 'NOT_FOUND', 'Route not found'));
export function errorHandler(err, req, res, _next) {
  let status = err.status || 500, code = err.code || 'INTERNAL_ERROR', message = err.message, details = err.details;
  if (err.code === 11000) {
    status = 409;
    code = 'CONFLICT';
    message = err.keyPattern?.name ? 'Interest already exists' : 'Email already in use';
  }
  else if (err.name === 'ValidationError') { status = 400; code = 'VALIDATION_ERROR'; details = Object.values(err.errors).map((e) => ({ path: e.path, message: e.message })); message = 'Invalid input'; }
  else if (err.name === 'CastError') { status = 400; code = 'VALIDATION_ERROR'; message = 'Invalid id'; }
  else if (err.type === 'entity.too.large') { status = 413; code = 'PAYLOAD_TOO_LARGE'; message = 'Request body too large'; }
  else if (err.type === 'entity.parse.failed') { status = 400; code = 'BAD_JSON'; message = 'Malformed JSON'; }
  else if (!(err instanceof AppError)) { logger.error({ err, requestId: req.id }); status = 500; code = 'INTERNAL_ERROR'; message = 'Something went wrong'; details = undefined; }
  res.status(status).json({ error: { code, message, ...(details ? { details } : {}), requestId: req.id } });
}
