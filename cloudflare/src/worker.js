const STAGES = [
  "opening_details",
  "getting_ready",
  "haldi_fun",
  "haldi_group",
  "sangeet_details",
  "sangeet_portraits",
  "sangeet_dance",
  "baraat",
  "wedding_details",
  "bride_entry",
  "groom_reaction",
  "varmala",
  "couple_portraits",
  "mandap_setup",
  "pheras",
  "sindoor_mangalsutra",
  "family_emotions",
  "group_portraits",
  "reception_portraits",
  "reception_stage",
  "closing_emotions",
];

function json(data, init = {}) {
  return new Response(JSON.stringify(data), {
    ...init,
    headers: {
      "content-type": "application/json",
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "content-type,x-review-passcode,x-admin-secret",
      "access-control-allow-methods": "GET,POST,OPTIONS",
      ...(init.headers || {}),
    },
  });
}

function text(body, init = {}) {
  return new Response(body, {
    ...init,
    headers: {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "content-type,x-review-passcode,x-admin-secret",
      "access-control-allow-methods": "GET,POST,OPTIONS",
      ...(init.headers || {}),
    },
  });
}

function reviewPasscodeAuthorized(request, env) {
  const expected = env.REVIEW_PASSCODE || "";
  if (!expected) return true;
  const provided = request.headers.get("x-review-passcode") || "";
  return provided === expected;
}

function adminAuthorized(request, env) {
  const expected = env.ADMIN_SECRET || "";
  if (!expected) return true;
  const provided = request.headers.get("x-admin-secret") || "";
  return provided === expected;
}

function reviewerSlug(value) {
  const raw = (value || "default").toLowerCase().trim();
  const cleaned = raw.replace(/[^a-z0-9_-]+/g, "-").replace(/-{2,}/g, "-").replace(/^-|-$/g, "");
  return cleaned || "default";
}

function reviewerFromRequest(url, body) {
  const query = url.searchParams.get("reviewer");
  const fromBody = body && typeof body.reviewer === "string" ? body.reviewer : "";
  return reviewerSlug(query || fromBody || "default");
}

function normalizePath(value) {
  return String(value || "").replace(/\\/g, "/");
}

function withLowercaseExtension(value) {
  return String(value || "").replace(/\.[A-Za-z0-9]+$/, (ext) => ext.toLowerCase());
}

function keyCandidatesFromImageRef(pathValue, imageUrlValue) {
  const out = [];
  const seen = new Set();
  const push = (v) => {
    const key = String(v || "").replace(/^\/+/, "");
    if (!key || seen.has(key)) return;
    seen.add(key);
    out.push(key);
  };

  if (imageUrlValue) {
    try {
      const url = new URL(String(imageUrlValue));
      const pathname = decodeURIComponent(url.pathname || "");
      push(pathname);
      push(withLowercaseExtension(pathname));
    } catch {
      // ignore malformed URL
    }
  }

  const normalized = normalizePath(pathValue);
  const marker = "/Wedding Photos/";
  const markerIndex = normalized.toLowerCase().indexOf(marker.toLowerCase());
  if (markerIndex >= 0) {
    const relative = normalized.slice(markerIndex + marker.length).replace(/^\/+/, "");
    push(`photos/${relative}`);
    push(withLowercaseExtension(`photos/${relative}`));
  }

  return out;
}

function cleanItems(items) {
  if (!Array.isArray(items)) return [];
  return items.filter((item) => item && typeof item === "object");
}

function resetStates(items) {
  return cleanItems(items).map((item) => ({
    ...item,
    approved: null,
    maybe: false,
    sequence_number: null,
    album_stage: null,
    stage_position: null,
  }));
}

function safeProgress(progress) {
  const data = progress && typeof progress === "object" ? progress : {};
  return {
    active_path: data.active_path || null,
    active_index: Number.isFinite(data.active_index) ? data.active_index : 0,
    view: data.view || "all",
    mode: data.mode || "select",
  };
}

function resequenceFromReview(items) {
  const approved = cleanItems(items).filter((item) => item.approved === true);
  const byStage = new Map();
  for (const item of approved) {
    const stage = item.reviewed_stage || item.predicted_stage || "group_portraits";
    if (!byStage.has(stage)) byStage.set(stage, []);
    byStage.get(stage).push(item);
  }

  const out = [];
  let seq = 1;
  for (const stage of STAGES) {
    const stageItems = byStage.get(stage) || [];
    stageItems.sort((a, b) => {
      const ta = a.timestamp || "";
      const tb = b.timestamp || "";
      if (ta < tb) return -1;
      if (ta > tb) return 1;
      return (a.file_name || "").localeCompare(b.file_name || "");
    });
    for (let i = 0; i < stageItems.length; i += 1) {
      out.push({
        ...stageItems[i],
        sequence_number: seq,
        album_stage: stage,
        stage_position: i + 1,
      });
      seq += 1;
    }
  }
  return out;
}

async function getManifest(env) {
  const key = env.MANIFEST_OBJECT_KEY || "review_manifest.json";
  const object = await env.PHOTO_BUCKET.get(key);
  if (!object) {
    return { items: [] };
  }
  const text = await object.text();
  const parsed = JSON.parse(text);
  return parsed && typeof parsed === "object" ? parsed : { items: [] };
}

async function getState(env, reviewer) {
  const row = await env.DB.prepare(
    "SELECT items_json, progress_json, sequence_json FROM reviewer_state WHERE reviewer = ?"
  )
    .bind(reviewer)
    .first();
  if (!row) return null;
  return {
    items: JSON.parse(row.items_json || "[]"),
    progress: JSON.parse(row.progress_json || "{}"),
    sequence: JSON.parse(row.sequence_json || "[]"),
  };
}

async function saveState(env, reviewer, state) {
  const now = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO reviewer_state (reviewer, items_json, progress_json, sequence_json, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(reviewer) DO UPDATE SET
       items_json = excluded.items_json,
       progress_json = excluded.progress_json,
       sequence_json = excluded.sequence_json,
       updated_at = excluded.updated_at`
  )
    .bind(
      reviewer,
      JSON.stringify(state.items || []),
      JSON.stringify(state.progress || safeProgress({})),
      JSON.stringify(state.sequence || []),
      now
    )
    .run();
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return json({ ok: true });

    if (url.pathname === "/api/health") {
      return json({ ok: true });
    }

    const publicImageRoute = url.pathname === "/api/image" && request.method === "GET";
    if (url.pathname.startsWith("/api/") && !publicImageRoute && !reviewPasscodeAuthorized(request, env)) {
      return json({ ok: false, error: "Unauthorized" }, { status: 401 });
    }

    const adminPaths = new Set(["/api/finalize-review", "/api/restore-backup", "/api/backup"]);
    if (adminPaths.has(url.pathname) && !adminAuthorized(request, env)) {
      return json({ ok: false, error: "Admin unauthorized" }, { status: 403 });
    }

    if (url.pathname === "/api/manifest" && request.method === "GET") {
      const manifest = await getManifest(env);
      return json({ count: (manifest.items || []).length, items: manifest.items || [] });
    }

    if (url.pathname === "/api/image" && request.method === "GET") {
      const src = url.searchParams.get("src") || "";
      const pathValue = url.searchParams.get("path") || "";
      const candidates = keyCandidatesFromImageRef(pathValue, src);
      for (const key of candidates) {
        const object = await env.PHOTO_BUCKET.get(key);
        if (!object) continue;
        const headers = new Headers();
        object.writeHttpMetadata(headers);
        headers.set("etag", object.httpEtag);
        headers.set("cache-control", "public, max-age=86400");
        headers.set("access-control-allow-origin", "*");
        return new Response(object.body, { headers });
      }
      return json({ ok: false, error: "Image not found" }, { status: 404 });
    }

    if (url.pathname === "/api/init" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const reviewer = reviewerFromRequest(url, body);
      const manifest = await getManifest(env);
      const items = resetStates(manifest.items || []);
      const state = { items, progress: safeProgress({}), sequence: [] };
      await saveState(env, reviewer, state);
      return json({ reviewer, count: items.length, items });
    }

    if (url.pathname === "/api/review-items" && request.method === "GET") {
      const reviewer = reviewerFromRequest(url, null);
      let state = await getState(env, reviewer);
      if (!state) {
        const manifest = await getManifest(env);
        const items = resetStates(manifest.items || []);
        state = { items, progress: safeProgress({}), sequence: [] };
        await saveState(env, reviewer, state);
      }
      return json({
        reviewer,
        stages: STAGES,
        items: cleanItems(state.items),
        progress: safeProgress(state.progress),
      });
    }

    if (url.pathname === "/api/save-progress" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const reviewer = reviewerFromRequest(url, body);
      const state = (await getState(env, reviewer)) || { items: [], progress: safeProgress({}), sequence: [] };
      state.progress = safeProgress(body.progress);
      await saveState(env, reviewer, state);
      return json({ ok: true, reviewer, progress: state.progress });
    }

    if (url.pathname === "/api/save-review" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const reviewer = reviewerFromRequest(url, body);
      const state = (await getState(env, reviewer)) || { items: [], progress: safeProgress({}), sequence: [] };
      state.items = cleanItems(body.items);
      state.progress = safeProgress(body.progress);
      await saveState(env, reviewer, state);
      return json({ ok: true, reviewer, saved_count: state.items.length, progress: state.progress });
    }

    if (url.pathname === "/api/finalize-review" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const reviewer = reviewerFromRequest(url, body);
      const items = cleanItems(body.items);
      const sequence = resequenceFromReview(items);
      const state = {
        items,
        progress: safeProgress(body.progress),
        sequence,
      };
      await saveState(env, reviewer, state);
      return json({ ok: true, reviewer, sequenced_count: sequence.length });
    }

    if (url.pathname === "/api/sequence" && request.method === "GET") {
      const reviewer = reviewerFromRequest(url, null);
      const state = await getState(env, reviewer);
      return json(state ? cleanItems(state.sequence) : []);
    }

    if (url.pathname === "/api/backup" && request.method === "GET") {
      const reviewer = reviewerFromRequest(url, null);
      const state = await getState(env, reviewer);
      const payload = {
        reviewer,
        items: state ? cleanItems(state.items) : [],
        progress: state ? safeProgress(state.progress) : safeProgress({}),
      };
      return json(payload);
    }

    if (url.pathname === "/api/restore-backup" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const reviewer = reviewerFromRequest(url, body);
      const state = {
        items: cleanItems(body.items),
        progress: safeProgress(body.progress),
        sequence: [],
      };
      await saveState(env, reviewer, state);
      return json({ ok: true, reviewer, restored_count: state.items.length, progress: state.progress });
    }

    if (url.pathname === "/api/approved-list" && request.method === "GET") {
      const reviewer = reviewerFromRequest(url, null);
      const state = await getState(env, reviewer);
      const sequence = state ? cleanItems(state.sequence) : [];
      return json(
        sequence.map((item) => ({
          sequence_number: item.sequence_number,
          file_name: item.file_name,
          full_path: item.path || item.original_path || "",
          event: item.event,
          album_stage: item.album_stage,
        }))
      );
    }

    if (url.pathname === "/api/approved-list.txt" && request.method === "GET") {
      const reviewer = reviewerFromRequest(url, null);
      const state = await getState(env, reviewer);
      const sequence = state ? cleanItems(state.sequence) : [];
      const body = sequence.map((item) => item.file_name || "").filter(Boolean).join("\n");
      return text(body, { headers: { "content-type": "text/plain" } });
    }

    if (url.pathname === "/api/approved-list.csv" && request.method === "GET") {
      const reviewer = reviewerFromRequest(url, null);
      const state = await getState(env, reviewer);
      const sequence = state ? cleanItems(state.sequence) : [];
      const rows = [["sequence_number", "file_name", "full_path", "event", "album_stage"]];
      for (const item of sequence) {
        rows.push([
          item.sequence_number || "",
          item.file_name || "",
          item.path || item.original_path || "",
          item.event || "",
          item.album_stage || "",
        ]);
      }
      const body = rows
        .map((row) => row.map((value) => `"${String(value).replace(/"/g, '""')}"`).join(","))
        .join("\n");
      return text(body, { headers: { "content-type": "text/csv" } });
    }

    return json({ ok: false, error: "Not found" }, { status: 404 });
  },
};
