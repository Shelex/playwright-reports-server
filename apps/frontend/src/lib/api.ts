export const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

interface ApiErrorEnvelope {
  error?: string;
  issues?: Array<{ message?: string }>;
}

export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

export function extractResponseError(bodyText: string, status: number): string {
  if (!bodyText) return `Request failed (${status})`;
  try {
    const envelope = JSON.parse(bodyText) as ApiErrorEnvelope;
    if (envelope.issues && envelope.issues.length > 0) {
      return envelope.issues.map((issue) => issue.message ?? JSON.stringify(issue)).join(' · ');
    }
    return envelope.error ?? bodyText;
  } catch {
    return bodyText;
  }
}
