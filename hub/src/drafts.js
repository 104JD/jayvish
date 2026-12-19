// Safety gate. Nothing goes out unless it was first saved here as a draft, shown in full
// to the owner, and then confirmed with {draftId, confirm: "YES"}. Drafts are single-use
// and expire after 15 minutes, so an old or guessed request can never send anything.
import crypto from "node:crypto";

const TTL = 15 * 60 * 1000;

export function createDrafts(now = () => Date.now()) {
  const drafts = new Map();

  function sweep() { for (const [id, d] of drafts) if (d.expires < now()) drafts.delete(id); }

  function create(kind, payload, preview) {
    sweep();
    const id = crypto.randomBytes(12).toString("base64url");
    drafts.set(id, { id, kind, payload, preview, expires: now() + TTL });
    return { draftId: id, kind, preview, expiresInSec: TTL / 1000 };
  }

  // runners: { kind: async (payload) => result }
  async function send(draftId, confirm, runners) {
    sweep();
    if (confirm !== "YES") throw new Error("confirmation missing");
    const d = drafts.get(draftId);
    if (!d) throw new Error("draft expired or already used — please make it again");
    drafts.delete(draftId);                     // single use, even if sending fails
    const run = runners[d.kind];
    if (!run) throw new Error("unknown draft kind " + d.kind);
    return run(d.payload);
  }

  function cancel(draftId) { drafts.delete(draftId); }
  function peek(draftId) { return drafts.get(draftId) || null; }

  return { create, send, cancel, peek, get size() { sweep(); return drafts.size; } };
}
