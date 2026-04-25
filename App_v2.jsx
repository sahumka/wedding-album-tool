import React, { useEffect, useMemo, useState } from "react";

const API_BASE = import.meta.env.VITE_API_BASE || "http://127.0.0.1:5000";
const APPROVED_TARGET = 200;
const CONTACT_PAGE_SIZE = 60;
const REVIEWER_STORAGE_KEY = "wedding_album_reviewer_name";
const REVIEW_PASSCODE_STORAGE_KEY = "wedding_album_review_passcode";
const ADMIN_SECRET_STORAGE_KEY = "wedding_album_admin_secret";
const DEFAULT_REVIEWER = "default";

const statusOf = (item) => {
  if (item.approved === true) return "approved";
  if (item.approved === false) return "rejected";
  if (item.maybe === true) return "maybe";
  return "pending";
};

const statusLabel = (status) => status.charAt(0).toUpperCase() + status.slice(1);

const imageUrl = (path) => `${API_BASE}/image/${encodeURIComponent(path)}`;

const selectableView = (view) => ["all", "pending", "maybe", "approved", "rejected"].includes(view) ? view : "all";

const nextViewLabel = (view) => {
  const labels = {
    all: "All",
    pending: "Pending",
    maybe: "Maybes",
    approved: "Approved",
    rejected: "Rejected",
  };
  return labels[view] || labels.all;
};

const itemsForView = (items, view) => {
  if (view === "all") return items;
  return items.filter((item) => statusOf(item) === view);
};

const resumeIndexFor = (items, progress) => {
  const nextView = selectableView(progress?.view);
  const scopedItems = itemsForView(items, nextView);
  if (!scopedItems.length) return 0;

  if (progress?.active_path) {
    const pathIndex = scopedItems.findIndex((item) => item.path === progress.active_path);
    if (pathIndex >= 0) return pathIndex;
  }

  const savedIndex = Number(progress?.active_index);
  if (Number.isFinite(savedIndex)) {
    return Math.max(0, Math.min(savedIndex, scopedItems.length - 1));
  }

  return 0;
};

const safeReviewerName = (value) => {
  const trimmed = (value || "").trim();
  if (!trimmed) return "";
  return trimmed.slice(0, 60);
};

const reviewerFromQuery = () => {
  try {
    const params = new URLSearchParams(window.location.search);
    return safeReviewerName(params.get("reviewer") || "");
  } catch {
    return "";
  }
};

export default function App() {
  const localApi = API_BASE.includes("127.0.0.1:5000") || API_BASE.includes("localhost:5000");
  const [reviewerInput, setReviewerInput] = useState("");
  const [reviewPasscodeInput, setReviewPasscodeInput] = useState(() => {
    if (localApi) return "";
    try {
      return localStorage.getItem(REVIEW_PASSCODE_STORAGE_KEY) || "";
    } catch {
      return "";
    }
  });
  const [reviewPasscode, setReviewPasscode] = useState(() => {
    if (localApi) return "";
    try {
      return localStorage.getItem(REVIEW_PASSCODE_STORAGE_KEY) || "";
    } catch {
      return "";
    }
  });
  const [adminSecret, setAdminSecret] = useState(() => {
    if (localApi) return "";
    try {
      return localStorage.getItem(ADMIN_SECRET_STORAGE_KEY) || "";
    } catch {
      return "";
    }
  });
  const [reviewerName, setReviewerName] = useState(() => {
    const fromUrl = reviewerFromQuery();
    if (fromUrl) return fromUrl;
    try {
      return safeReviewerName(localStorage.getItem(REVIEWER_STORAGE_KEY) || "");
    } catch {
      return "";
    }
  });
  const [items, setItems] = useState([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [view, setView] = useState("all");
  const [sequence, setSequence] = useState([]);
  const [mode, setMode] = useState("select");
  const [reviewMode, setReviewMode] = useState("single");
  const [contactPage, setContactPage] = useState(0);
  const [saved, setSaved] = useState(false);
  const [resumeNotice, setResumeNotice] = useState("");
  const [undoEntry, setUndoEntry] = useState(null);
  const [jumpValue, setJumpValue] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  const apiWithReviewer = (path) => {
    if (!reviewerName) return `${API_BASE}${path}`;
    const joiner = path.includes("?") ? "&" : "?";
    return `${API_BASE}${path}${joiner}reviewer=${encodeURIComponent(reviewerName)}`;
  };

  const withReviewerPayload = (payload = {}) => ({
    ...payload,
    reviewer: reviewerName || DEFAULT_REVIEWER,
  });

  const requestHeaders = (hasJsonBody = false, requireAdmin = false) => {
    const headers = {};
    if (hasJsonBody) headers["Content-Type"] = "application/json";
    if (!localApi && reviewPasscode) headers["x-review-passcode"] = reviewPasscode;
    if (!localApi && requireAdmin && adminSecret) headers["x-admin-secret"] = adminSecret;
    return headers;
  };

  const apiFetch = async (path, { method = "GET", jsonBody, requireAdmin = false } = {}) => {
    const options = {
      method,
      headers: requestHeaders(Boolean(jsonBody), requireAdmin),
    };
    if (jsonBody) options.body = JSON.stringify(withReviewerPayload(jsonBody));
    return fetch(apiWithReviewer(path), options);
  };
  const resolvedImageUrl = (item) => {
    if (localApi) return imageUrl(item?.path || "");
    const src = encodeURIComponent(item?.image_url || "");
    const path = encodeURIComponent(item?.path || "");
    return `${API_BASE}/image?src=${src}&path=${path}`;
  };

  useEffect(() => {
    if (!reviewerName || (!localApi && !reviewPasscode)) {
      setLoading(false);
      setItems([]);
      return;
    }
    setLoading(true);
    apiFetch("/review-items")
      .then((r) => {
        if (!r.ok) throw new Error(`Backend returned ${r.status}`);
        return r.json();
      })
      .then((data) => {
        if (!data.items || data.items.length === 0) {
          return apiFetch("/init", { method: "POST", jsonBody: {} })
            .then((r) => {
              if (!r.ok) throw new Error(`Init returned ${r.status}`);
              return r.json();
            })
            .then((initData) => {
              setItems(initData.items || []);
            });
        }
        const loadedItems = data.items || [];
        const progress = data.progress || {};
        const nextView = selectableView(progress.view);
        const nextIndex = resumeIndexFor(loadedItems, progress);
        setItems(loadedItems);
        setView(nextView);
        setActiveIndex(nextIndex);
        if (progress.active_path || Number.isFinite(Number(progress.active_index))) {
          setResumeNotice(`Resumed at photo ${nextIndex + 1} in ${nextViewLabel(nextView)} view.`);
        }
      })
      .catch((err) => setLoadError(err.message || "Could not load review items."))
      .finally(() => setLoading(false));
  }, [reviewerName, reviewPasscode]);

  useEffect(() => {
    if (!reviewerName) return;
    try {
      const url = new URL(window.location.href);
      url.searchParams.set("reviewer", reviewerName);
      window.history.replaceState({}, "", url.toString());
    } catch {
      // no-op in restricted environments
    }
  }, [reviewerName]);

  const visibleItems = useMemo(() => {
    return itemsForView(items, view);
  }, [items, view]);

  const current = visibleItems[activeIndex] || visibleItems[0];
  const contactPageCount = Math.max(1, Math.ceil(visibleItems.length / CONTACT_PAGE_SIZE));
  const contactItems = visibleItems.slice(
    contactPage * CONTACT_PAGE_SIZE,
    contactPage * CONTACT_PAGE_SIZE + CONTACT_PAGE_SIZE
  );

  useEffect(() => {
    setContactPage((prev) => Math.min(prev, contactPageCount - 1));
  }, [contactPageCount]);

  const contactPageForIndex = (index) => Math.floor(Math.max(0, index) / CONTACT_PAGE_SIZE);

  const reviewProgress = (index = activeIndex, nextView = view, sourceItems = visibleItems) => {
    const activeItem = sourceItems[index] || sourceItems[0] || null;
    return {
      active_path: activeItem?.path || null,
      active_index: Math.max(0, index),
      view: nextView,
      mode: "select",
    };
  };

  const selectedItems = useMemo(
    () => items.filter((item) => statusOf(item) === "approved" || statusOf(item) === "maybe"),
    [items]
  );

  const selectedGroups = useMemo(() => {
    const groups = [];
    const indexes = new Map();
    selectedItems.forEach((item) => {
      const key = `${item.event || "event"} / ${item.reviewed_stage || item.predicted_stage || "stage"}`;
      if (!indexes.has(key)) {
        indexes.set(key, groups.length);
        groups.push({ key, items: [] });
      }
      groups[indexes.get(key)].items.push(item);
    });
    return groups;
  }, [selectedItems]);

  const summary = useMemo(() => {
    const counts = { approved: 0, rejected: 0, maybe: 0, pending: 0 };
    items.forEach((item) => {
      const status = statusOf(item);
      counts[status] += 1;
    });
    return {
      ...counts,
      reviewed: counts.approved + counts.rejected + counts.maybe,
    };
  }, [items]);

  const reviewedPercent = items.length ? Math.round((summary.reviewed / items.length) * 100) : 0;
  const targetPercent = Math.min(100, Math.round((summary.approved / APPROVED_TARGET) * 100));

  const setViewAndReset = (nextView) => {
    setView(nextView);
    setActiveIndex(0);
    setContactPage(0);
    setResumeNotice("");
    const nextItems = itemsForView(items, nextView);
    saveProgress(reviewProgress(0, nextView, nextItems));
  };

  const updateItemAndSave = (item, patch) => {
    const nextItems = items.map((candidate) =>
      candidate.path === item.path ? { ...candidate, ...patch } : candidate
    );
    setUndoEntry({ item, activeIndex, view });
    setSaved(false);
    setItems(nextItems);
    saveReviewItems(nextItems, reviewProgress());
  };

  const selectGridPhoto = (item) => {
    const nextIndex = visibleItems.findIndex((candidate) => candidate.path === item.path);
    if (nextIndex >= 0) {
      setActiveIndex(nextIndex);
      setContactPage(contactPageForIndex(nextIndex));
      saveProgress(reviewProgress(nextIndex));
    }
  };

  const goToContactPage = (nextPage) => {
    const clampedPage = Math.max(0, Math.min(nextPage, contactPageCount - 1));
    const nextIndex = Math.min(clampedPage * CONTACT_PAGE_SIZE, Math.max(visibleItems.length - 1, 0));
    setContactPage(clampedPage);
    setActiveIndex(nextIndex);
    saveProgress(reviewProgress(nextIndex));
  };

  const moveNext = () => {
    setActiveIndex((prev) => {
      const nextIndex = Math.min(prev + 1, Math.max(visibleItems.length - 1, 0));
      setContactPage(contactPageForIndex(nextIndex));
      saveProgress(reviewProgress(nextIndex));
      return nextIndex;
    });
  };

  const movePrev = () => {
    setActiveIndex((prev) => {
      const nextIndex = Math.max(prev - 1, 0);
      setContactPage(contactPageForIndex(nextIndex));
      saveProgress(reviewProgress(nextIndex));
      return nextIndex;
    });
  };

  const updateCurrentAndAdvance = (patch) => {
    if (!current) return;
    const nextItems = items.map((candidate) =>
      candidate.path === current.path ? { ...candidate, ...patch } : candidate
    );
    const nextIndex = Math.min(activeIndex + 1, Math.max(visibleItems.length - 1, 0));
    setUndoEntry({ item: current, activeIndex, view });
    setSaved(false);
    setResumeNotice("");
    setItems(nextItems);
    setActiveIndex(nextIndex);
    setContactPage(contactPageForIndex(nextIndex));
    saveReviewItems(nextItems, reviewProgress(nextIndex));
  };

  const approve = () => {
    updateCurrentAndAdvance({ approved: true, maybe: false });
  };

  const reject = () => {
    updateCurrentAndAdvance({ approved: false, maybe: false });
  };

  const maybe = () => {
    updateCurrentAndAdvance({ approved: null, maybe: true });
  };

  const removeFromSelection = (item) => {
    updateItemAndSave(item, { approved: false, maybe: false });
  };

  const approveSelected = (item) => {
    updateItemAndSave(item, { approved: true, maybe: false });
  };

  const maybeSelected = (item) => {
    updateItemAndSave(item, { approved: null, maybe: true });
  };

  const rejectSelected = (item) => {
    updateItemAndSave(item, { approved: false, maybe: false });
  };

  const undoLastAction = () => {
    if (!undoEntry) return;
    const nextItems = items.map((candidate) =>
      candidate.path === undoEntry.item.path ? undoEntry.item : candidate
    );
    const nextView = undoEntry.view || view;
    const nextVisible = itemsForView(nextItems, nextView);
    const nextIndex = Math.min(undoEntry.activeIndex || 0, Math.max(nextVisible.length - 1, 0));
    setItems(nextItems);
    setView(nextView);
    setActiveIndex(nextIndex);
    setContactPage(contactPageForIndex(nextIndex));
    setUndoEntry(null);
    setSaved(false);
    saveReviewItems(nextItems, reviewProgress(nextIndex, nextView, nextVisible));
  };

  const jumpToPhoto = () => {
    const parsed = Number.parseInt(jumpValue, 10);
    if (!Number.isFinite(parsed) || !visibleItems.length) return;
    const nextIndex = Math.max(0, Math.min(parsed - 1, visibleItems.length - 1));
    setActiveIndex(nextIndex);
    setContactPage(contactPageForIndex(nextIndex));
    setResumeNotice("");
    saveProgress(reviewProgress(nextIndex));
  };

  useEffect(() => {
    const onKeyDown = (e) => {
      if (mode !== "select" || !current) return;
      if (e.key === "Control") {
        e.preventDefault();
        movePrev();
      }
      if (e.key === "Alt") {
        e.preventDefault();
        moveNext();
      }
      if (e.key === "ArrowRight") approve();
      if (e.key === "ArrowLeft") reject();
      if (e.key === "ArrowUp") {
        e.preventDefault();
        maybe();
      }
      if (e.key.toLowerCase() === "m") maybe();
      if (e.key.toLowerCase() === "u") undoLastAction();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mode, current, visibleItems]);

  const saveProgress = async (progress) => {
    await apiFetch("/save-progress", { method: "POST", jsonBody: { progress } });
  };

  const saveReviewItems = async (nextItems = items, progress = reviewProgress()) => {
    const res = await apiFetch("/save-review", { method: "POST", jsonBody: { items: nextItems, progress } });
    await res.json();
    setSaved(true);
  };

  const previewAlbum = async () => {
    await saveReviewItems();
    setMode("preview");
  };

  const finalizeAlbumOrder = async () => {
    if (!ensureAdminSecret()) return;
    const res = await apiFetch("/finalize-review", {
      method: "POST",
      jsonBody: { items, progress: reviewProgress() },
      requireAdmin: true,
    });
    await res.json();
    setSaved(true);
    const seq = await apiFetch("/sequence").then((r) => r.json());
    setSequence(seq);
    setMode("sequence");
  };

  const copyApprovedNames = async () => {
    const text = await apiFetch("/approved-list.txt").then((r) => r.text());
    await navigator.clipboard.writeText(text);
    alert("Approved file names copied to clipboard.");
  };

  const downloadPhotographerCSV = () => {
    window.open(apiWithReviewer("/approved-list.csv"), "_blank");
  };

  const downloadBackup = async () => {
    if (!ensureAdminSecret()) return;
    const res = await apiFetch("/backup", { requireAdmin: true });
    if (!res.ok) {
      alert(`Backup failed (${res.status})`);
      return;
    }
    const blob = await res.blob();
    const url = window.URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `wedding_album_backup_${reviewerName}.json`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.URL.revokeObjectURL(url);
  };

  const restoreBackup = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    try {
      const payload = JSON.parse(await file.text());
      if (!ensureAdminSecret()) return;
      const res = await apiFetch("/restore-backup", { method: "POST", jsonBody: payload, requireAdmin: true });
      if (!res.ok) throw new Error(`Restore returned ${res.status}`);
      const restored = await res.json();
      const restoredItems = payload.items || [];
      const restoredProgress = restored.progress || payload.progress || {};
      const nextView = selectableView(restoredProgress.view);
      const nextIndex = resumeIndexFor(restoredItems, restoredProgress);
      setItems(restoredItems);
      setView(nextView);
      setActiveIndex(nextIndex);
      setMode("select");
      setReviewMode("single");
      setContactPage(0);
      setSaved(true);
      setResumeNotice(`Restored ${restored.restored_count || restoredItems.length} photos from backup.`);
    } catch (err) {
      alert(err.message || "Could not restore backup.");
    }
  };

  const rebuildPhotoList = async () => {
    setLoading(true);
    setLoadError("");
    try {
      const initData = await apiFetch("/init", { method: "POST", jsonBody: {} }).then((r) => {
        if (!r.ok) throw new Error(`Init returned ${r.status}`);
        return r.json();
      });
      setItems(initData.items || []);
      setView("all");
      setActiveIndex(0);
      setMode("select");
      setReviewMode("single");
      setSaved(false);
      setResumeNotice("");
      setSequence([]);
      saveProgress({ active_path: null, active_index: 0, view: "all", mode: "select" });
    } catch (err) {
      setLoadError(err.message || "Could not rebuild photo list.");
    } finally {
      setLoading(false);
    }
  };

  const ensureAdminSecret = () => {
    if (localApi) return true;
    if (adminSecret) return true;
    const entered = window.prompt("Enter admin secret");
    if (!entered) return false;
    setAdminSecret(entered);
    try {
      localStorage.setItem(ADMIN_SECRET_STORAGE_KEY, entered);
    } catch {
      // no-op in restricted environments
    }
    return true;
  };

  const copyShareLink = async () => {
    if (!reviewerName) return;
    try {
      const url = new URL(window.location.href);
      url.searchParams.set("reviewer", reviewerName);
      await navigator.clipboard.writeText(url.toString());
      setResumeNotice("Share link copied.");
    } catch {
      setResumeNotice("Could not copy share link.");
    }
  };

  const startReviewerSession = () => {
    const next = safeReviewerName(reviewerInput);
    const pass = localApi ? "" : reviewPasscodeInput.trim();
    if (!next) return;
    if (!localApi && !pass) return;
    setReviewerName(next);
    setReviewPasscode(pass);
    setReviewerInput("");
    setResumeNotice("");
    setUndoEntry(null);
    setSequence([]);
    try {
      localStorage.setItem(REVIEWER_STORAGE_KEY, next);
      if (!localApi) localStorage.setItem(REVIEW_PASSCODE_STORAGE_KEY, pass);
    } catch {
      // no-op in restricted environments
    }
  };

  const switchReviewer = () => {
    setReviewerName("");
    setReviewerInput("");
    setItems([]);
    setSequence([]);
    setLoadError("");
    setUndoEntry(null);
    setSaved(false);
    setMode("select");
    setReviewMode("single");
    setActiveIndex(0);
    try {
      localStorage.removeItem(REVIEWER_STORAGE_KEY);
      const url = new URL(window.location.href);
      url.searchParams.delete("reviewer");
      window.history.replaceState({}, "", url.toString());
    } catch {
      // no-op in restricted environments
    }
  };

  if (!reviewerName || (!localApi && !reviewPasscode)) {
    return (
      <div className="app-shell">
        <section className="panel login-panel">
          <h1>Enter Your Name</h1>
          <p className="hint">Your name is used as your review login for autosave and progress tracking.</p>
          {!localApi && (
            <div className="jump-row login-row">
              <input
                onChange={(e) => setReviewPasscodeInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") startReviewerSession();
                }}
                placeholder="Shared review passcode"
                type="password"
                value={reviewPasscodeInput}
              />
            </div>
          )}
          <div className="jump-row">
            <input
              autoFocus
              onChange={(e) => setReviewerInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") startReviewerSession();
              }}
              placeholder="Example: Shiven"
              type="text"
              value={reviewerInput}
            />
            <button className="button primary" onClick={startReviewerSession}>Start Review</button>
          </div>
        </section>
      </div>
    );
  }

  if (loading) return <div className="app-shell">Loading photos...</div>;

  if (loadError) {
    return (
      <div className="app-shell">
        <section className="panel narrow">
          <h1>Could not load photos</h1>
          <p className="error-text">{loadError}</p>
          <p>Make sure the Flask backend is running at http://127.0.0.1:5000, then refresh.</p>
        </section>
      </div>
    );
  }

  if (!items.length) {
    return (
      <div className="app-shell">
        <section className="panel narrow">
          <h1>No photos found</h1>
          <p>Check the folder paths in smart_album_engine_v2.py, then run the backend init again.</p>
        </section>
      </div>
    );
  }

  if (mode === "sequence") {
    return (
      <div className="app-shell">
        <header className="topbar">
          <div>
            <h1><span className="couple-name">Tanya & Shiven</span> Wedding Album Selector</h1>
            <p>{sequence.length} approved photos sequenced for export.</p>
          </div>
          <div className="toolbar">
            <button className="button secondary" onClick={() => setMode("preview")}>Back to preview</button>
            <button className="button primary" onClick={copyApprovedNames}>Copy names</button>
            <button className="button success" onClick={downloadPhotographerCSV}>Download CSV</button>
          </div>
        </header>

        <main className="sequence-grid">
          {sequence.map((item) => (
            <article key={item.path} className="thumb-card">
              <img src={resolvedImageUrl(item)} alt={item.file_name || "Approved photo"} />
              <div className="thumb-meta">
                <strong>#{item.sequence_number}</strong>
                <span>{item.file_name || item.path.split(/[/\\]/).pop()}</span>
                <span>{item.event} / {item.album_stage}</span>
              </div>
            </article>
          ))}
        </main>
      </div>
    );
  }

  if (mode === "preview") {
    return (
      <div className="app-shell">
        <header className="topbar">
          <div>
            <h1><span className="couple-name">Tanya & Shiven</span> Wedding Album Selector</h1>
            <p>{selectedItems.length} selected photos ready for final review.</p>
          </div>
          <div className="toolbar">
            <button className="button secondary" onClick={() => setMode("select")}>Back to selection</button>
            <button className="button primary" onClick={finalizeAlbumOrder} disabled={!summary.approved}>
              Finalize Album Order
            </button>
          </div>
        </header>

        <main className="preview-layout">
          <section className="panel preview-summary">
            <h2>Final Selection Preview</h2>
            <div className="chips">
              <span>Approved {summary.approved}</span>
              <span>Maybe {summary.maybe}</span>
            </div>
            <p className="hint">Remove anything that should not stay in the final set. Approved photos are used for album ordering; Maybe photos stay visible here for curation.</p>
            {saved && <p className="saved-text">Selection saved.</p>}
          </section>

          {selectedGroups.length ? (
            selectedGroups.map((group) => (
              <section key={group.key} className="preview-section">
                <div className="section-head">
                  <h2>{group.key}</h2>
                  <span>{group.items.length} photos</span>
                </div>
                <div className="preview-grid">
                  {group.items.map((item) => {
                    const status = statusOf(item);
                    return (
                      <article key={item.path} className="thumb-card preview-card">
                        <div className="thumb-image-wrap">
                          <img src={resolvedImageUrl(item)} alt={item.file_name || "Selected photo"} />
                          <span className={`status-pill ${status}`}>{statusLabel(status)}</span>
                        </div>
                        <div className="thumb-meta">
                          <strong>{item.file_name || item.path.split(/[/\\]/).pop()}</strong>
                          <span>{item.event} / {item.reviewed_stage || item.predicted_stage}</span>
                          <div className="mini-actions">
                            {status === "maybe" ? (
                              <button className="button success" onClick={() => approveSelected(item)}>Approve</button>
                            ) : (
                              <button className="button maybe" onClick={() => maybeSelected(item)}>Maybe</button>
                            )}
                            <button className="button danger" onClick={() => removeFromSelection(item)}>Remove</button>
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            ))
          ) : (
            <section className="panel narrow">
              <h1>No selected photos yet</h1>
              <p className="hint">Go back to selection and mark photos as Approved or Maybe before previewing the album.</p>
            </section>
          )}
        </main>
      </div>
    );
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="title-block">
          <h1><span className="couple-name">Tanya & Shiven</span> Wedding Album Selector</h1>
          <p>Lets revisit our fondest memories!</p>
          <div className="reviewer-badge">Current reviewer: {reviewerName}</div>
        </div>
      </header>
      <section className="toolbar-panel">
        <div className="toolbar">
          <button className="button secondary" onClick={rebuildPhotoList}>Refresh Photos</button>
          <button className="button secondary" onClick={() => saveReviewItems()}>Save Progress</button>
          <button className="button secondary" onClick={copyShareLink}>Copy Share Link</button>
          <button className="button secondary" onClick={downloadBackup}>Download Backup</button>
          <label className="button secondary file-button">
            Restore Backup
            <input accept="application/json" onChange={restoreBackup} type="file" />
          </label>
          <button className="button secondary" onClick={undoLastAction} disabled={!undoEntry}>Undo</button>
          <button className="button primary" onClick={previewAlbum}>Preview Album</button>
          <button className="button secondary" onClick={switchReviewer}>Switch User</button>
        </div>
      </section>

      <main className="review-layout">
        <section className="viewer-panel">
          <div className="mode-row">
            <button className={reviewMode === "single" ? "mode-button selected" : "mode-button"} onClick={() => setReviewMode("single")}>Single</button>
            <button className={reviewMode === "grid" ? "mode-button selected" : "mode-button"} onClick={() => setReviewMode("grid")}>Grid</button>
          </div>

          <div className="viewer-head">
            <div>
              <strong>{reviewMode === "grid" ? "Contact Sheet" : current?.file_name || "No photo in this view"}</strong>
              <span>
                {reviewMode === "grid"
                  ? `Page ${contactPage + 1} / ${contactPageCount} (${visibleItems.length} photos)`
                  : visibleItems.length ? `${activeIndex + 1} / ${visibleItems.length}` : "0 / 0"}
              </span>
            </div>
            <div className="viewer-tools">
              {reviewMode === "single" && current && <span className={`status-pill ${statusOf(current)}`}>{statusLabel(statusOf(current))}</span>}
            </div>
          </div>

          {reviewMode === "single" && (
            <div className="nav-row">
              <button className="button secondary" onClick={movePrev} disabled={!current}>Prev</button>
              <button className="button secondary" onClick={moveNext} disabled={!current}>Next</button>
            </div>
          )}

          {reviewMode === "grid" ? (
            <>
              <div className="contact-pager">
                <button
                  className="button secondary"
                  disabled={contactPage === 0}
                  onClick={() => goToContactPage(contactPage - 1)}
                >
                  Previous Page
                </button>
                <button
                  className="button secondary"
                  disabled={contactPage >= contactPageCount - 1}
                  onClick={() => goToContactPage(contactPage + 1)}
                >
                  Next Page
                </button>
              </div>
              <div className="contact-grid">
                {contactItems.map((item) => {
                  const status = statusOf(item);
                  const selected = current?.path === item.path;
                  return (
                    <article key={item.path} className={selected ? "contact-card selected" : "contact-card"}>
                      <button className="contact-image" onClick={() => selectGridPhoto(item)}>
                        <img src={resolvedImageUrl(item)} alt={item.file_name || "Photo"} />
                        <span className={`status-pill ${status}`}>{statusLabel(status)}</span>
                      </button>
                      <strong>{item.file_name || item.path.split(/[/\\]/).pop()}</strong>
                      <div className="mini-actions">
                        <button className="button success" onClick={() => approveSelected(item)}>Approve</button>
                        <button className="button maybe" onClick={() => maybeSelected(item)}>Maybe</button>
                        <button className="button danger" onClick={() => rejectSelected(item)}>Reject</button>
                      </div>
                    </article>
                  );
                })}
              </div>
            </>
          ) : current ? (
            <img className="main-photo" src={resolvedImageUrl(current)} alt={current.file_name || "Photo"} />
          ) : (
            <div className="empty-view">No photos in this filter.</div>
          )}

          {reviewMode === "single" && (
            <div className="action-row">
              <button className="button danger" onClick={reject} disabled={!current}>Reject</button>
              <button className="button maybe" onClick={maybe} disabled={!current}>Maybe</button>
              <button className="button success" onClick={approve} disabled={!current}>Approve</button>
            </div>
          )}
        </section>

        <aside className="side-panel">
          <section className="panel">
            <h2>Progress</h2>
            <div className="progress-stack">
              <div>
                <div className="progress-label">
                  <span>Reviewed</span>
                  <strong>{summary.reviewed} / {items.length}</strong>
                </div>
                <div className="meter"><span style={{ width: `${reviewedPercent}%` }} /></div>
              </div>
              <div>
                <div className="progress-label">
                  <span>Approved target</span>
                  <strong>{summary.approved} / {APPROVED_TARGET}</strong>
                </div>
                <div className="meter target"><span style={{ width: `${targetPercent}%` }} /></div>
              </div>
            </div>
          </section>

          <section className="panel">
            <h2>Jump</h2>
            <div className="jump-row">
              <input
                aria-label="Photo number"
                inputMode="numeric"
                min="1"
                max={visibleItems.length || 1}
                onChange={(e) => setJumpValue(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") jumpToPhoto();
                }}
                placeholder="Photo #"
                type="number"
                value={jumpValue}
              />
              <button className="button secondary" onClick={jumpToPhoto}>Go</button>
            </div>
          </section>

          <section className="panel">
            <h2>Views</h2>
            <div className="filter-grid">
              <button className={view === "all" ? "selected" : ""} onClick={() => setViewAndReset("all")}>All {items.length}</button>
              <button className={view === "pending" ? "selected" : ""} onClick={() => setViewAndReset("pending")}>Pending {summary.pending}</button>
              <button className={view === "maybe" ? "selected" : ""} onClick={() => setViewAndReset("maybe")}>Maybes {summary.maybe}</button>
              <button className={view === "approved" ? "selected" : ""} onClick={() => setViewAndReset("approved")}>Approved {summary.approved}</button>
              <button className={view === "rejected" ? "selected" : ""} onClick={() => setViewAndReset("rejected")}>Rejected {summary.rejected}</button>
            </div>
          </section>

          <section className="panel">
            <h2>Shortcuts</h2>
            <p className="hint">Left: reject, Right: approve, Up or M: maybe, U: undo, Ctrl: previous, Alt: next. In Grid, shortcuts apply to the highlighted photo.</p>
            <p className="hint">Progress autosaves after every decision, so you can close the app and continue here later.</p>
            {resumeNotice && <p className="resume-text">{resumeNotice}</p>}
            {saved && <p className="saved-text">Saved successfully.</p>}
          </section>
        </aside>
      </main>
    </div>
  );
}
