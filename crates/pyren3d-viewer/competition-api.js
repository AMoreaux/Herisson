// Existing installed bibs may still have an HttpOnly cookie scoped to
// /api/aneto. Only retry a rejected cookie, never a timed-out decision.
export async function competitionFetch(options) {
  const response = await fetch("/api/competition", options);
  if (response.status === 401 && options.headers.Authorization === "Dossard appareil")
    return fetch("/api/aneto", options);
  return response;
}
