import { createRemoteJWKSet, jwtVerify, type JWTPayload, type JWTVerifyGetKey } from "jose";
import { AppError } from "../errors.js";

/** The signed-in user, from a verified access token. */
export type AuthUser = { id: string; email: string };

export type TokenVerifier = (token: string) => Promise<AuthUser>;

type VerifierOptions = {
  issuer: string;
  /** Public keys (Supabase JWKS, or a local set in tests). */
  keys: JWTVerifyGetKey;
  /** Legacy HS256 secret, tried when the token is signed that way. */
  hsSecret?: string;
};

function toUser(payload: JWTPayload): AuthUser {
  const email = typeof payload["email"] === "string" ? payload["email"] : "";
  if (!payload.sub || !email) {
    throw new AppError("UNAUTHENTICATED", "The access token has no user.");
  }
  return { id: payload.sub, email };
}

/** Verify Supabase access tokens: signature, issuer, audience `authenticated` and expiry. */
export function createVerifier(opts: VerifierOptions): TokenVerifier {
  const secret = opts.hsSecret ? new TextEncoder().encode(opts.hsSecret) : undefined;
  const verifyOptions = { issuer: opts.issuer, audience: "authenticated" };
  return async (token) => {
    try {
      const header = JSON.parse(
        Buffer.from(token.split(".")[0] ?? "", "base64url").toString("utf8"),
      ) as { alg?: unknown };
      const { payload } =
        header.alg === "HS256" && secret
          ? await jwtVerify(token, secret, verifyOptions)
          : await jwtVerify(token, opts.keys, verifyOptions);
      return toUser(payload);
    } catch (err) {
      if (err instanceof AppError) throw err;
      throw new AppError("UNAUTHENTICATED", "The access token is invalid or has expired.");
    }
  };
}

/** The verifier for a hosted Supabase project, with its JWKS fetched and cached by jose. */
export function supabaseVerifier(supabaseUrl: string, hsSecret?: string): TokenVerifier {
  const base = supabaseUrl.replace(/\/+$/, "");
  return createVerifier({
    issuer: `${base}/auth/v1`,
    keys: createRemoteJWKSet(new URL(`${base}/auth/v1/.well-known/jwks.json`)),
    ...(hsSecret ? { hsSecret } : {}),
  });
}
