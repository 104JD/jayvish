// LinkedIn: sign in once, then Jayvis can publish a post she has approved.
// (LinkedIn only lets ordinary apps read your basic profile and post as you; it does not
// give apps your connections or messages.)

export function createLinkedIn({ config, store, fetchFn = fetch }) {
  const redirectUri = config.publicUrl + "/oauth/linkedin/callback";
  const configured = !!(config.linkedin.id && config.linkedin.secret);
  const tokens = () => store.get("linkedin", null);

  function authUrl(state) {
    return "https://www.linkedin.com/oauth/v2/authorization?" + new URLSearchParams({
      response_type: "code", client_id: config.linkedin.id, redirect_uri: redirectUri, state,
      scope: "openid profile email w_member_social" });
  }

  async function exchange(code) {
    const r = await fetchFn("https://www.linkedin.com/oauth/v2/accessToken", { method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: redirectUri, client_id: config.linkedin.id, client_secret: config.linkedin.secret }) });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error_description || "LinkedIn sign-in failed");
    const me = await (await fetchFn("https://api.linkedin.com/v2/userinfo", { headers: { Authorization: "Bearer " + j.access_token } })).json();
    store.set("linkedin", { access_token: j.access_token, expires_at: Date.now() + j.expires_in * 1000, sub: me.sub, name: me.name, email: me.email });
    return tokens();
  }

  async function post({ text }) {
    const t = tokens();
    if (!t || t.expires_at < Date.now()) throw Object.assign(new Error("LinkedIn needs to be connected again"), { code: "NOT_CONNECTED" });
    const r = await fetchFn("https://api.linkedin.com/v2/ugcPosts", { method: "POST",
      headers: { Authorization: "Bearer " + t.access_token, "Content-Type": "application/json", "X-Restli-Protocol-Version": "2.0.0" },
      body: JSON.stringify({ author: "urn:li:person:" + t.sub, lifecycleState: "PUBLISHED",
        specificContent: { "com.linkedin.ugc.ShareContent": { shareCommentary: { text }, shareMediaCategory: "NONE" } },
        visibility: { "com.linkedin.ugc.MemberNetworkVisibility": "PUBLIC" } }) });
    if (!r.ok) throw new Error("LinkedIn post failed (" + r.status + ")");
    return { id: r.headers.get("x-restli-id") || "" };
  }

  function status() {
    const t = tokens();
    return { configured, connected: !!t && t.expires_at > Date.now(), account: t && t.name };
  }
  function disconnect() { store.del("linkedin"); }

  return { configured, authUrl, exchange, post, status, disconnect };
}
