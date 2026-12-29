// Production uses same-origin /api requests, proxied by vercel.json, so the session cookie is first-party.
const API_BASE = import.meta.env.VITE_API_URL || (import.meta.env.PROD ? '' : 'http://localhost:3001');

export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Something went wrong.';
}

export function discordLoginUrl() {
  return `${API_BASE}/api/auth/discord`;
}

export function transcriptUrl(guildId: string, ticketId: string) {
  return `${API_BASE}/api/guilds/${guildId}/tickets/${ticketId}/transcript`;
}

export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    ...options,
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers ?? {})
    }
  });

  if (!response.ok) {
    const fallback = `Request failed: ${response.status}`;
    let message = fallback;
    try {
      const body = await response.json();
      message = body.error || fallback;
    } catch {
      // ignore non-json errors
    }
    throw new ApiError(message, response.status);
  }

  return response.json() as Promise<T>;
}
