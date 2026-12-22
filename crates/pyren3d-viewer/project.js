// Public project settings shared by the entry page and the race server.
export const SUPABASE_URL = "https://qhqeihwpukhviwmrvhll.supabase.co";
export const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_e84iAz6fItzq06JNIUw2ag_Nu2gGsxl";

// Supabase owns identities. User-editable metadata and activity imports must
// never qualify as a sign-in method.
export const sportProviders = Object.freeze({ "custom:strava": "Strava", "custom:coros": "COROS" });

export function sportIdentity(user, provider) {
  return Object.hasOwn(sportProviders, provider) && user?.identities?.find(
    (identity) => identity.provider === provider && identity.user_id === user.id && identity.id,
  );
}

export function member(user) {
  if (!user?.id || user.is_anonymous) return false;
  if (user.email && user.email_confirmed_at && user.identities?.some(
    identity => identity.provider === "email" && identity.user_id === user.id && identity.id,
  )) return true;
  return Object.keys(sportProviders).some((key) => sportIdentity(user, key));
}
