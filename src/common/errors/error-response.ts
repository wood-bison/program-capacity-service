export interface ErrorResponseBody {
  code: string;
  message: string;
  details: Record<string, unknown>;
  requestId: string | undefined;
}
