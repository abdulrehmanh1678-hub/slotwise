export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** Messages keyed by field path, such as "customer.email". */
    readonly fields: Record<string, string> = {},
  ) {
    super(message);
  }
}

interface Problem {
  code: string;
  message: string;
  details?: { fields?: Record<string, string> };
}

export async function api<T>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      ...(body === undefined
        ? {}
        : { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }),
    });
  } catch {
    throw new ApiError(0, 'offline', 'Could not reach the server. Check your connection and try again.');
  }
  if (response.status === 204) return undefined as T;
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const { error } = (data ?? {}) as { error?: Problem };
    throw new ApiError(
      response.status,
      error?.code ?? 'unknown',
      error?.message ?? 'Something went wrong. Please try again.',
      error?.details?.fields,
    );
  }
  return data as T;
}

export const query = (values: Record<string, string | number>) =>
  '?' + new URLSearchParams(Object.entries(values).map(([k, v]) => [k, String(v)])).toString();
