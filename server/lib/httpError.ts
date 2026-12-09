// An error that carries the HTTP status the server error middleware should
// send. Lives in lib/ rather than index.ts so modules the CLI also imports can
// throw it without starting the server.
export class HttpError extends Error {
  constructor(
    public statusCode: number,
    message: string
  ) {
    super(message);
  }
}
