import { collect, issuers, reader } from "../_shared/coros/data.js";
import { connectionHandler, Failure, valid } from "../_shared/connection.js";

async function exchange(issuer, client, fields) {
  if (!issuers.has(issuer) || !valid(client)) throw new Failure("invalid_request", 400);
  const response = await fetch(issuer + "/oauth2/token", {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(15000),
    body: new URLSearchParams({ client_id: client, ...fields }),
  });
  const result = await response.json();
  if (result.error === "invalid_grant" || result.error === "invalid_client")
    throw new Failure("reconnect", 409);
  if (
    !response.ok ||
    !valid(result.access_token) ||
    !valid(result.refresh_token) ||
    !(Number(result.expires_in) > 0)
  )
    throw new Failure("oauth_failed");
  return {
    issuer,
    client,
    access: result.access_token,
    refresh: result.refresh_token,
    expires: Date.now() + Number(result.expires_in) * 1000,
  };
}

export function handler(config) {
  return connectionHandler(config, {
    name: "coros",
    link(input, origin) {
      const { issuer, client, code, verifier } = input;
      if (
        !valid(code) ||
        !valid(verifier) ||
        !/^[a-zA-Z0-9_-]{43}$/.test(verifier) ||
        input.consent !== true
      )
        throw new Failure("invalid_request", 400);

      return exchange(issuer, client, {
        grant_type: "authorization_code",
        code,
        redirect_uri: origin + "/coros-return.html",
        code_verifier: verifier,
      });
    },
    renew(grant) {
      return exchange(grant.issuer, grant.client, {
        grant_type: "refresh_token",
        refresh_token: grant.refresh,
      });
    },
    read(grant, signal) {
      return collect(reader(grant.issuer, grant.access, signal), signal, () => {});
    },
  });
}
