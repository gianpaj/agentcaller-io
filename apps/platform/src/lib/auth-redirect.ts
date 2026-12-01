type AuthRedirectEnv = Record<string, string | undefined>;

const allowedAuthRedirects = new Set(["/app", "/reset-password"]);
const authorizationId =
  /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;

function toOrigin(value: string) {
  const url = new URL(
    /^[a-z][a-z\d+.-]*:\/\//i.test(value) ? value : `https://${value}`,
  );
  return url.origin;
}

/** The origin for absolute links back to this deployment. */
export function getAppOrigin(env: AuthRedirectEnv = process.env) {
  const productionUrl =
    env.VERCEL_ENV === "production"
      ? env.VERCEL_PROJECT_PRODUCTION_URL
      : undefined;
  const baseUrl =
    env.NEXT_PUBLIC_APP_URL ||
    productionUrl ||
    env.VERCEL_BRANCH_URL ||
    env.NEXT_PUBLIC_VERCEL_URL ||
    env.VERCEL_URL ||
    "http://localhost:3000";

  return toOrigin(baseUrl);
}

export function getAuthCallbackUrl(env: AuthRedirectEnv = process.env) {
  return new URL("/auth/callback", getAppOrigin(env)).toString();
}

export function getPasswordRecoveryCallbackUrl(
  env: AuthRedirectEnv = process.env,
) {
  const url = new URL(getAuthCallbackUrl(env));
  url.searchParams.set("next", "/reset-password");
  return url.toString();
}

export function getSafeAuthRedirect(value: string | null) {
  if (value && allowedAuthRedirects.has(value)) return value;
  if (value === "/billing/connect") return value;
  if (!value?.startsWith("/oauth/consent?")) return "/app";
  const url = new URL(value, "https://agentcaller.invalid");
  const id = url.searchParams.get("authorization_id");
  if (
    url.pathname !== "/oauth/consent" ||
    url.hash ||
    !id ||
    !authorizationId.test(id) ||
    [...url.searchParams.keys()].length !== 1
  )
    return "/app";
  return `/oauth/consent?authorization_id=${id}`;
}

export function getLoginUrl(destination: string) {
  return `/login?${new URLSearchParams({ next: getSafeAuthRedirect(destination) })}`;
}
