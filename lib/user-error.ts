// Production builds replace the text of any error thrown by a server action
// with React's generic "An error occurred in the Server Components render…",
// but they keep the error's `digest` untouched (Next.js respects a digest
// that is already set). So messages meant for the user travel in the digest
// with this prefix, and errorMessage() reads them back in the browser.
// Never put technical details (database errors, keys) in a userError.
export const USER_ERROR_PREFIX = "USER_ERROR:";

export function userError(message: string): Error {
  const err = new Error(message) as Error & { digest?: string };
  err.digest = `${USER_ERROR_PREFIX}${message}`;
  return err;
}

const GENERIC_PREFIX = "An error occurred in the Server Components render";

// Safe in client and server code.
export function errorMessage(err: unknown, fallback = "Something went wrong. Please try again."): string {
  if (err && typeof err === "object") {
    const digest = (err as { digest?: unknown }).digest;
    if (typeof digest === "string" && digest.startsWith(USER_ERROR_PREFIX)) return digest.slice(USER_ERROR_PREFIX.length);
    const message = (err as { message?: unknown }).message;
    if (typeof message === "string" && message && !message.startsWith(GENERIC_PREFIX)) return message;
  }
  return fallback;
}
