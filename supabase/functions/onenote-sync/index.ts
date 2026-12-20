import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { ...cors, "Content-Type": "application/json" },
});
const html = (body: string, status = 200) => new Response(body, {
  status, headers: { ...cors, "Content-Type": "text/html; charset=utf-8" },
});
const enc = new TextEncoder();
const dec = new TextDecoder();
const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const clientId = Deno.env.get("ONENOTE_CLIENT_ID") || "";
const clientSecret = Deno.env.get("ONENOTE_CLIENT_SECRET") || "";
const redirectUri = Deno.env.get("ONENOTE_REDIRECT_URI") || "";
const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
const scopes = "openid profile email offline_access User.Read Notes.ReadWrite";

function b64(bytes: Uint8Array) {
  let s = ""; for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}
function unb64(value: string) {
  const s = atob(value.replaceAll("-", "+").replaceAll("_", "/") + "=".repeat((4 - value.length % 4) % 4));
  return Uint8Array.from(s, c => c.charCodeAt(0));
}
async function deriveKey(label: string) {
  if (!clientSecret) throw new Error("ONENOTE_CLIENT_SECRET is not configured");
  const material = await crypto.subtle.importKey("raw", enc.encode(clientSecret), "HKDF", false, ["deriveKey"]);
  return await crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: enc.encode("NIMA-TBD-Control-Room"), info: enc.encode(label) },
    material, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]
  );
}
async function encrypt(value: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey("onenote-token-encryption-v1");
  const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, enc.encode(value));
  return { cipher: b64(new Uint8Array(cipher)), iv: b64(iv) };
}
async function decrypt(cipher: string, iv: string) {
  const key = await deriveKey("onenote-token-encryption-v1");
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(iv) }, key, unb64(cipher));
  return dec.decode(plain);
}
async function signState(payload: string) {
  const key = await crypto.subtle.importKey("raw", enc.encode(clientSecret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64(new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(payload))));
}
async function verifyState(state: string) {
  const [payload, signature] = state.split(".");
  if (!payload || !signature) throw new Error("Invalid OAuth state");
  const expected = await signState(payload);
  if (expected !== signature) throw new Error("OAuth state verification failed");
  const data = JSON.parse(dec.decode(unb64(payload)));
  if (!data.uid || Date.now() - data.ts > 10 * 60 * 1000 || data.ts > Date.now() + 60_000) throw new Error("OAuth state expired");
  return data as { uid: string; ts: number };
}
async function requireUser(req: Request) {
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) throw new Error("Supabase login required");
  const { data, error } = await admin.auth.getUser(token);
  if (error || !data.user) throw new Error("Invalid Supabase session");
  return data.user;
}
async function tokenRequest(params: URLSearchParams) {
  const response = await fetch("https://login.microsoftonline.com/common/oauth2/v2.0/token", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: params,
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error_description || data.error || "Microsoft token request failed");
  return data;
}
async function getConnection(uid: string) {
  const { data, error } = await admin.rpc("onenote_get_connection", { p_user_id: uid });
  if (error) throw error;
  if (!data) throw new Error("OneNote is not connected yet");
  return data;
}
async function getAccessToken(uid: string) {
  const c = await getConnection(uid);
  if (new Date(c.expires_at).getTime() > Date.now() + 90_000) return { token: await decrypt(c.encrypted_access_token, c.token_iv), c };
  const refresh = await decrypt(c.encrypted_refresh_token, c.refresh_token_iv);
  const t = await tokenRequest(new URLSearchParams({
    client_id: clientId, client_secret: clientSecret, grant_type: "refresh_token",
    refresh_token: refresh, redirect_uri: redirectUri, scope: scopes,
  }));
  const access = await encrypt(t.access_token);
  const nextRefresh = await encrypt(t.refresh_token || refresh);
  const expiry = new Date(Date.now() + Number(t.expires_in || 3600) * 1000).toISOString();
  const { error } = await admin.rpc("onenote_upsert_connection", {
    p_user_id: uid, p_account_hint: c.account_hint || null,
    p_encrypted_access_token: access.cipher, p_encrypted_refresh_token: nextRefresh.cipher,
    p_token_iv: access.iv, p_refresh_token_iv: nextRefresh.iv,
    p_expires_at: expiry, p_scope: t.scope || c.scope || scopes,
  });
  if (error) throw error;
  return { token: t.access_token, c };
}
async function graph(token: string, path: string) {
  const url = path.startsWith("https://") ? path : "https://graph.microsoft.com/v1.0" + path;
  const response = await fetch(url, { headers: { Authorization: "Bearer " + token, Accept: "application/json" } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error?.message || "Microsoft Graph request failed (" + response.status + ")");
  return data;
}

async function graphRaw(token: string, path: string, method = "GET", body?: string, contentType = "application/json") {
  const url = path.startsWith("https://") ? path : "https://graph.microsoft.com/v1.0" + path;
  const response = await fetch(url, { method, headers: { Authorization: "Bearer " + token, "Content-Type": contentType, Accept: "application/json" }, body });
  const text = await response.text();
  if (!response.ok) { let msg = text; try { msg = JSON.parse(text).error?.message || text; } catch {} throw new Error("Microsoft Graph " + response.status + ": " + msg); }
  if (!text) return {};
  try { return JSON.parse(text); } catch { return text; }
}
function htmlEscape(s: string) { return s.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;").replaceAll("'","&#39;"); }
function htmlToText(html: string) {
  return html.replace(/<script[\s\S]*?<\/script>/gi," ").replace(/<style[\s\S]*?<\/style>/gi," ")
    .replace(/<\/(p|div|h[1-6]|li|tr|br)\s*>/gi,"\n").replace(/<[^>]+>/g," ")
    .replace(/&nbsp;/gi," ").replace(/&amp;/gi,"&").replace(/&lt;/gi,"<").replace(/&gt;/gi,">")
    .replace(/&quot;/gi,'"').replace(/&#39;|&#x27;/gi,"'").replace(/&#(\d+);/g,(_,n)=>String.fromCodePoint(Number(n)))
    .replace(/[ \t]+/g," ").replace(/\n\s*\n+/g,"\n").trim();
}
async function pageHtml(token: string, pageId: string) {
  const response = await fetch("https://graph.microsoft.com/v1.0/me/onenote/pages/" + encodeURIComponent(pageId) + "/content?includeIDs=true", { headers: { Authorization: "Bearer " + token, Accept: "text/html" } });
  const text = await response.text();
  if (!response.ok) throw new Error("Could not read OneNote page content: " + response.status);
  return text;
}
async function createPage(token: string, sectionId: string, title: string, body: string) {
  const markup = "<!DOCTYPE html><html><head><title>" + htmlEscape(title) + "</title></head><body><div><p>" + htmlEscape(body).replaceAll("\n","</p><p>") + "</p></div></body></html>";
  return await graphRaw(token, "/me/onenote/sections/" + encodeURIComponent(sectionId) + "/pages", "POST", markup, "application/xhtml+xml");
}
async function replacePage(token: string, pageId: string, title: string, body: string) {
  const current = await pageHtml(token, pageId);
  const match = current.match(/<div\b[^>]*\bid="([^"]+)"[^>]*>/i);
  if (!match) throw new Error("OneNote page has no replaceable body block; refusing to append duplicate content.");
  const target = match[1];
  const block = "<div><p>" + htmlEscape(body).replaceAll("\n","</p><p>") + "</p></div>";
  const commands = [
    { target: "title", action: "replace", content: htmlEscape(title) },
    { target, action: "replace", content: block }
  ];
  await graphRaw(token, "/me/onenote/pages/" + encodeURIComponent(pageId) + "/content", "PATCH", JSON.stringify(commands));
}
async function syncOneNote(uid: string, token: string) {
  const books = await graph(token, "/me/onenote/notebooks?$select=id,displayName");
  const notebook = (books.value || []).find((b: any) => String(b.displayName).trim().toLowerCase() === "nima t.b.d");
  if (!notebook) throw new Error('دفترچه "NIMA T.B.D" در حساب Microsoft پیدا نشد.');
  const sections = await graph(token, "/me/onenote/notebooks/" + encodeURIComponent(notebook.id) + "/sections?$select=id,displayName");
  const section = (sections.value || []).find((s: any) => String(s.displayName).trim().toLowerCase() === "control room");
  if (!section) throw new Error('بخش "Control Room" در دفترچه NIMA T.B.D پیدا نشد.');
  let pageUrl = "/me/onenote/sections/" + encodeURIComponent(section.id) + "/pages?$select=id,title,lastModifiedDateTime&$top=100";
  const pages: any[] = [];
  while (pageUrl) {
    const batch = await graph(token, pageUrl);
    pages.push(...(batch.value || []));
    pageUrl = batch["@odata.nextLink"] || "";
  }
  const { data: noteRows, error: notesError } = await admin.from("notes").select("id,user_id,area,title,body,tags,updated_at").eq("user_id", uid);
  if (notesError) throw notesError;
  const { data: maps, error: mapError } = await admin.rpc("onenote_list_page_maps", { p_user_id: uid });
  if (mapError) throw mapError;
  const byNote = new Map((maps || []).map((m: any) => [m.note_id, m]));
  const byPage = new Map((maps || []).map((m: any) => [m.page_id, m]));
  let imported = 0, exported = 0, updated = 0, unchanged = 0;
  for (const p of pages) {
    if (byPage.has(p.id)) continue;
    const markup = await pageHtml(token, p.id);
    const bodyMatch = markup.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
    const body = htmlToText(bodyMatch?.[1] || markup);
    const title = String(p.title || "یادداشت OneNote").trim().slice(0,180);
    const { data: inserted, error } = await admin.from("notes").insert({
      user_id: uid, area: "cross_domain", title, body,
      tags: ["microsoft-onenote","onenote-sync"]
    }).select("id").single();
    if (error) throw error;
    const { error: linkError } = await admin.rpc("onenote_upsert_page_map", {
      p_user_id: uid, p_note_id: inserted.id, p_page_id: p.id, p_section_id: section.id, p_etag: p.lastModifiedDateTime || null
    });
    if (linkError) throw linkError;
    imported++;
  }
  for (const note of (noteRows || [])) {
    const mapping = byNote.get(note.id);
    if (!mapping) {
      const created = await createPage(token, section.id, note.title || "یادداشت جدید", note.body || "");
      const { error } = await admin.rpc("onenote_upsert_page_map", {
        p_user_id: uid, p_note_id: note.id, p_page_id: created.id, p_section_id: section.id, p_etag: created.lastModifiedDateTime || null
      });
      if (error) throw error;
      exported++;
      continue;
    }
    const page = pages.find((p: any) => p.id === mapping.page_id);
    if (!page) { unchanged++; continue; }
    const baseline = new Date(mapping.last_synced_at || 0).getTime();
    const noteTime = new Date(note.updated_at || 0).getTime();
    const pageTime = new Date(page.lastModifiedDateTime || 0).getTime();
    const noteChanged = noteTime > baseline + 1000;
    const pageChanged = pageTime > baseline + 1000;
    if (!noteChanged && !pageChanged) { unchanged++; continue; }
    if (noteChanged && (!pageChanged || noteTime >= pageTime)) {
      await replacePage(token, page.id, note.title || "یادداشت", note.body || "");
      updated++;
    } else if (pageChanged) {
      const markup = await pageHtml(token, page.id);
      const bodyMatch = markup.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
      const body = htmlToText(bodyMatch?.[1] || markup);
      const { error } = await admin.from("notes").update({ title: page.title || note.title, body }).eq("id", note.id).eq("user_id", uid);
      if (error) throw error;
      updated++;
    }
    const { error } = await admin.rpc("onenote_upsert_page_map", {
      p_user_id: uid, p_note_id: note.id, p_page_id: page.id, p_section_id: section.id, p_etag: page.lastModifiedDateTime || null
    });
    if (error) throw error;
  }
  await admin.from("integration_links").update({ last_synced_at: new Date().toISOString(), status: "connected" }).eq("user_id", uid).eq("provider","microsoft_onenote");
  return { notebook: notebook.displayName, section: section.displayName, imported, exported, updated, unchanged, totalPages: pages.length };
}

function page(title: string, message: string) {
  return `<!doctype html><html lang="fa" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><body style="font:16px system-ui;background:#101014;color:#f6f3ed;max-width:620px;margin:12vh auto;padding:24px;line-height:1.9"><h2>${title}</h2><p>${message}</p><p>می‌توانی این پنجره را ببندی و به Control Room برگردی.</p></body></html>`;
}
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const url = new URL(req.url);
  const action = url.searchParams.get("action") || ((url.searchParams.has("code") || url.searchParams.has("error")) ? "callback" : "connect");
  try {
    if (!clientId || !clientSecret || !redirectUri) {
      return json({ error: "Microsoft OAuth is not configured. Add ONENOTE_CLIENT_ID, ONENOTE_CLIENT_SECRET and ONENOTE_REDIRECT_URI to Supabase Edge Function secrets." }, 503);
    }
    if (action === "callback") {
      const error = url.searchParams.get("error");
      if (error) return html(page("اتصال لغو شد", url.searchParams.get("error_description") || error), 400);
      const code = url.searchParams.get("code");
      const state = url.searchParams.get("state");
      if (!code || !state) return html(page("اتصال ناموفق", "کد یا state از Microsoft دریافت نشد."), 400);
      const { uid } = await verifyState(state);
      const t = await tokenRequest(new URLSearchParams({
        client_id: clientId, client_secret: clientSecret, grant_type: "authorization_code",
        code, redirect_uri: redirectUri, scope: scopes,
      }));
      const me = await fetch("https://graph.microsoft.com/v1.0/me?$select=displayName,mail,userPrincipalName", {
        headers: { Authorization: "Bearer " + t.access_token }
      }).then(r => r.json());
      const access = await encrypt(t.access_token);
      const refresh = await encrypt(t.refresh_token);
      const expiry = new Date(Date.now() + Number(t.expires_in || 3600) * 1000).toISOString();
      const hint = me.mail || me.userPrincipalName || me.displayName || "Microsoft account";
      const { error: saveError } = await admin.rpc("onenote_upsert_connection", {
        p_user_id: uid, p_account_hint: hint,
        p_encrypted_access_token: access.cipher, p_encrypted_refresh_token: refresh.cipher,
        p_token_iv: access.iv, p_refresh_token_iv: refresh.iv,
        p_expires_at: expiry, p_scope: t.scope || scopes,
      });
      if (saveError) throw saveError;
      return html(page("OneNote وصل شد ✓", "حساب Microsoft با موفقیت به Control Room متصل شد. حالا می‌توانی پنجره را ببندی. مرحله بعد انتخاب دفترچه و بخش مقصد است."));
    }
    if (req.method !== "POST") return json({ error: "Use POST for this action" }, 405);
    const user = await requireUser(req);
    if (action === "connect") {
      const payload = b64(enc.encode(JSON.stringify({ uid: user.id, ts: Date.now() })));
      const state = payload + "." + await signState(payload);
      const auth = new URL("https://login.microsoftonline.com/common/oauth2/v2.0/authorize");
      auth.search = new URLSearchParams({
        client_id: clientId, response_type: "code", redirect_uri: redirectUri,
        response_mode: "query", scope: scopes, state, prompt: "select_account",
      }).toString();
      return json({ auth_url: auth.toString() });
    }
    if (action === "list") {
      const { token } = await getAccessToken(user.id);
      const notebooks = await graph(token, "/me/onenote/notebooks?$select=id,displayName");
      const result = [];
      for (const notebook of (notebooks.value || [])) {
        const sections = await graph(token, "/me/onenote/notebooks/" + encodeURIComponent(notebook.id) + "/sections?$select=id,displayName");
        result.push({ id: notebook.id, name: notebook.displayName, sections: (sections.value || []).map((s: any) => ({ id: s.id, name: s.displayName })) });
      }
      return json({ notebooks: result });
    }
    if (action === "sync") { const { token } = await getAccessToken(user.id); return json({ ok: true, result: await syncOneNote(user.id, token) }); }
    return json({ error: "Unknown action" }, 400);
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 400);
  }
});