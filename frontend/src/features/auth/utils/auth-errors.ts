/**
 * Traduce los mensajes de error devueltos por Supabase Auth / GoTrue
 * a mensajes en español amigables para el usuario.
 */
export function translateAuthError(errorMessage?: string | null): string {
  if (!errorMessage) {
    return 'El email o la contraseña no coinciden. Verifica tus datos e intenta nuevamente.';
  }

  const normalized = errorMessage.toLowerCase().trim();

  if (
    normalized.includes('invalid login credentials') ||
    normalized.includes('invalid credentials') ||
    normalized.includes('invalid_grant') ||
    normalized.includes('invalid email or password') ||
    normalized.includes('user not found')
  ) {
    return 'El email o la contraseña no coinciden. Verifica tus datos e intenta nuevamente.';
  }

  if (normalized.includes('email not confirmed')) {
    return 'Debes confirmar tu correo electrónico antes de iniciar sesión.';
  }

  if (normalized.includes('too many requests') || normalized.includes('rate limit')) {
    return 'Demasiados intentos fallidos. Por favor, intenta nuevamente más tarde.';
  }

  if (normalized.includes('network') || normalized.includes('failed to fetch')) {
    return 'Error de conexión con el servidor. Verifica tu conexión a internet.';
  }

  return errorMessage;
}
