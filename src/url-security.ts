function validateHttpUrl(url: URL, label: string): URL {
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`${label} must use the http: or https: scheme`);
  }
  if (url.username || url.password) {
    throw new Error(`${label} must not contain embedded userinfo`);
  }
  return url;
}

export function parseHttpUrl(raw: string, label = "URL"): URL {
  if (typeof raw !== "string" || raw.trim() === "") {
    throw new Error(`${label} must be a non-empty absolute URL`);
  }

  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    throw new Error(`${label} must be a valid absolute URL`);
  }
  return validateHttpUrl(parsed, label);
}

function tryParseHttpUrl(raw: string | undefined): URL | null {
  if (!raw) return null;
  try {
    return parseHttpUrl(raw);
  } catch {
    return null;
  }
}

export function isSameHttpOrigin(
  first: string | undefined,
  second: string | undefined
): boolean {
  const a = tryParseHttpUrl(first);
  const b = tryParseHttpUrl(second);
  return !!a && !!b && a.origin === b.origin;
}

export function resolveSameOriginHttpUrl(
  input: string,
  baseUrl: string,
  label = "URL"
): string {
  const base = parseHttpUrl(baseUrl, "base URL");

  let resolved: URL;
  try {
    resolved = new URL(input, base);
  } catch {
    throw new Error(`Invalid ${label}: must be a valid URL`);
  }

  validateHttpUrl(resolved, label);
  if (resolved.origin !== base.origin) {
    throw new Error(`cross-origin ${label} refused: must remain on the same origin as the configured server`);
  }
  return resolved.href;
}
