import { getConsistentMachineId } from "@/shared/utils/machineId";
import { timingSafeStringEqual } from "./timingSafe.js";

export const CLI_TOKEN_HEADER = "x-9r-cli-token";
export const CLI_TOKEN_SALT = "9r-cli-auth";

let cachedCliToken = null;
export async function getCliToken() {
  if (!cachedCliToken) cachedCliToken = await getConsistentMachineId(CLI_TOKEN_SALT);
  return cachedCliToken;
}

// The header being *present* proves nothing — any client can send it. Only an
// exact (timing-safe) match against the machine-derived token counts.
export async function hasValidCliToken(request) {
  const token = request?.headers?.get?.(CLI_TOKEN_HEADER);
  if (!token) return false;
  return timingSafeStringEqual(token, await getCliToken());
}
