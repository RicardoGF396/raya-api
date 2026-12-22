/// The only Spanish strings in the backend: what the user reads when something fails.
export const errorMessages = {
  bad_request: 'La petición no es válida.',
  validation_error: 'Hay datos incompletos o con formato incorrecto.',
  unauthorized: 'Necesitas iniciar sesión para continuar.',
  invalid_token: 'Tu sesión expiró o el enlace ya no es válido.',
  forbidden: 'No tienes permiso para hacer esto.',
  not_found: 'No encontramos lo que buscas.',
  conflict: 'Ese registro ya existe.',
  week_closed: 'La semana está cerrada; registra una corrección como ajuste en la siguiente.',
  week_not_closed: 'Primero cierra la semana; el sábado se confirma el lunes siguiente.',
  close_has_pendings: 'Hay pendientes. Revísalos, o confirma el cierre y escribe el motivo.',
  expense_reviewed: 'Este gasto ya se revisó. Para corregirlo, cancélalo y captura otro con folio nuevo.',
  already_cancelled: 'Este registro ya estaba cancelado.',
  site_inactive: 'Esa obra está dada de baja.',
  wage_not_authorized: 'Un sueldo nuevo necesita quién lo autorizó, la fecha y la semana desde la que aplica.',
  day_value_exceeded: 'Una persona no puede sumar más de un día entre todas sus obras.',
  link_inactive: 'Este enlace de captura está desactivado.',
  rate_limited: 'Demasiados intentos. Espera un momento y vuelve a intentar.',
  internal_error: 'Ocurrió un error inesperado. Intenta de nuevo en un momento.',
  database_unavailable: 'No pudimos conectarnos a la base de datos.',
} as const;

export type ErrorCode = keyof typeof errorMessages;
