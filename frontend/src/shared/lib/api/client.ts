import { supabase } from '@/shared/lib/supabase/client';

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public data?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/**
 * Obtiene la URL base de la API según el entorno de ejecución:
 * - En navegador: NEXT_PUBLIC_API_URL (por defecto http://localhost:3001)
 * - En servidor (SSR): INTERNAL_API_URL || NEXT_PUBLIC_API_URL
 */
export function getApiBaseUrl(): string {
  const isServer = typeof window === 'undefined';

  if (isServer) {
    return (
      process.env.INTERNAL_API_URL ||
      process.env.NEXT_PUBLIC_API_URL ||
      'http://localhost:3001'
    );
  }

  return process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001';
}

interface RequestOptions extends RequestInit {
  params?: Record<string, string | number | boolean | undefined>;
  /** Use the token already held by the caller without asking Supabase to refresh it. */
  accessToken?: string;
}

async function request<T>(
  endpoint: string,
  options: RequestOptions = {},
): Promise<T> {
  const { params, headers, accessToken, ...rest } = options;

  const baseUrl = getApiBaseUrl();
  const url = new URL(endpoint.startsWith('/') ? endpoint : `/${endpoint}`, baseUrl);

  if (params) {
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined) {
        url.searchParams.append(key, String(value));
      }
    });
  }

  const defaultHeaders: Record<string, string> =
    typeof FormData !== 'undefined' && rest.body instanceof FormData
      ? {}
      : { 'Content-Type': 'application/json' };

  // Adjuntar access token de Supabase en cliente navegador
  if (accessToken) {
    defaultHeaders['Authorization'] = `Bearer ${accessToken}`;
  } else if (typeof window !== 'undefined') {
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (token) {
        defaultHeaders['Authorization'] = `Bearer ${token}`;
      }
    } catch {
      // Continuar sin token si falla la lectura de sesión local
    }
  }

  const response = await fetch(url.toString(), {
    headers: {
      ...defaultHeaders,
      ...(headers as Record<string, string>),
    },
    ...rest,
  });

  if (!response.ok) {
    // Si la API devuelve 401 Unauthorized y estamos en el navegador, redirigir a /login
    if (response.status === 401 && typeof window !== 'undefined') {
      if (!window.location.pathname.startsWith('/login')) {
        const returnTo = encodeURIComponent(window.location.pathname + window.location.search);
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- Interceptor HTTP desacoplado de React components
        window.location.href = `/login?returnTo=${returnTo}`;
      }
    }

    let errorData: unknown;
    try {
      errorData = await response.json();
    } catch {
      errorData = await response.text();
    }

    const message =
      typeof errorData === 'object' && errorData !== null && 'message' in errorData
        ? String((errorData as { message: unknown }).message)
        : `Error HTTP ${response.status}: ${response.statusText}`;

    throw new ApiError(message, response.status, errorData);
  }

  // Manejo de respuestas 204 No Content
  if (response.status === 204) {
    return undefined as unknown as T;
  }

  return (await response.json()) as T;
}

export const apiClient = {
  get: <T>(endpoint: string, options?: RequestOptions) =>
    request<T>(endpoint, { ...options, method: 'GET' }),

  post: <T>(endpoint: string, body?: unknown, options?: RequestOptions) =>
    request<T>(endpoint, {
      ...options,
      method: 'POST',
      body: body !== undefined ? JSON.stringify(body) : undefined,
    }),

  postForm: <T>(endpoint: string, body: FormData, options?: RequestOptions) =>
    request<T>(endpoint, { ...options, method: 'POST', body }),

  put: <T>(endpoint: string, body?: unknown, options?: RequestOptions) =>
    request<T>(endpoint, {
      ...options,
      method: 'PUT',
      body: body !== undefined ? JSON.stringify(body) : undefined,
    }),

  patch: <T>(endpoint: string, body?: unknown, options?: RequestOptions) =>
    request<T>(endpoint, {
      ...options,
      method: 'PATCH',
      body: body !== undefined ? JSON.stringify(body) : undefined,
    }),

  delete: <T>(endpoint: string, options?: RequestOptions) =>
    request<T>(endpoint, { ...options, method: 'DELETE' }),
};
