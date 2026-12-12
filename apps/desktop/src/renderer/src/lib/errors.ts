/**
 * A readable message for a failed call. Electron wraps errors thrown in main as
 * "Error invoking remote method 'x': Error: message"; only the message is shown.
 */
export function errorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  return raw.replace(/^Error invoking remote method '[^']+': (?:[A-Za-z]*Error: )?/, "");
}
