/** Error con un mensaje que se puede mostrar tal cual a la persona. */
export class AppError extends Error {
  constructor(public status: number, message: string, public code = 'error', public details?: unknown) {
    super(message);
  }
}
export const bad = (message: string, code?: string, details?: unknown) => new AppError(400, message, code, details);
export const conflict = (message: string, code?: string, details?: unknown) => new AppError(409, message, code, details);
export const notFound = (what: string) => new AppError(404, `No encontramos ${what}`, 'not_found');
