/**
 * The path the UI is served under, e.g. "/cognee", or "" at the root of a host.
 *
 * Set at build time (NEXT_PUBLIC_BASE_PATH, see next.config.ts): Next writes it
 * into the bundle, so a built image serves one path only.
 */
export const BASE_PATH = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

/**
 * Put the base path in front of a root-relative URL; any other URL is returned as is.
 *
 * Next does this itself for <Link>, the router and redirect(). Everything the
 * browser resolves on its own needs this function: files from public/, fetches of
 * the UI's own /api routes, plain <a href> and window.location.
 */
export function withBasePath(url: string): string {
  return url.startsWith("/") ? `${BASE_PATH}${url}` : url;
}
