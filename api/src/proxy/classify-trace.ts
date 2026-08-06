export interface ClassifyInput {
  httpStatus: number | null;
  responseBody: unknown;
  requestError: string | null;
}

export interface Classification {
  status: 'ok' | 'error';
  errorDetail: string | null;
}

/**
 * Decides whether a forwarded call counts as an error: a network-level
 * failure, a non-2xx HTTP status, or a JSON-RPC error envelope in an
 * otherwise-2xx response.
 */
export function classifyTrace(result: ClassifyInput): Classification {
  if (result.requestError) {
    return { status: 'error', errorDetail: result.requestError };
  }

  if (result.httpStatus !== null && (result.httpStatus < 200 || result.httpStatus >= 300)) {
    return { status: 'error', errorDetail: `HTTP ${result.httpStatus}` };
  }

  const body = result.responseBody as { error?: { message?: string } } | null;
  if (body && typeof body === 'object' && !Array.isArray(body) && body.error) {
    return { status: 'error', errorDetail: body.error.message ?? 'JSON-RPC error' };
  }

  return { status: 'ok', errorDetail: null };
}
