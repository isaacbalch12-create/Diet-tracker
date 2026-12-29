/** In the artifact, Claude decides who can open the page; the app itself has no login. */
export const SESSION_COOKIE = "dt_session";
export const SESSION_MAX_AGE_S = 0;
export const checkPassword = () => false;
export const createSessionToken = async () => "";
export const verifySessionToken = async () => true;
export const loginRateLimited = () => false;
export const resetLoginAttempts = () => undefined;
export async function requestAuth(): Promise<"ok"> {
  return "ok";
}
