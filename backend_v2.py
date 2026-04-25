import json
import os
import re
from copy import deepcopy
from typing import Dict, List

from flask import Flask, Response, jsonify, request, send_file

from smart_album_engine_v2 import (
    REVIEW_FILE,
    STAGES,
    approved_csv_text,
    approved_names_text,
    approved_rows_for_export,
    build_review_candidates,
    resequence_from_review,
)

app = Flask(__name__)

STATE_DIR = "review_state"
MANIFEST_FILE = "review_manifest.json"
DEFAULT_REVIEWER = "default"


def ensure_state_dir() -> None:
    os.makedirs(STATE_DIR, exist_ok=True)


def reviewer_slug(value: str) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9_-]+", "-", value.strip().lower())
    cleaned = re.sub(r"-{2,}", "-", cleaned).strip("-")
    return cleaned or DEFAULT_REVIEWER


def reviewer_name_from_request() -> str:
    value = request.args.get("reviewer")
    if not value and request.is_json:
        payload = request.get_json(silent=True) or {}
        if isinstance(payload, dict):
            value = payload.get("reviewer")
    return reviewer_slug(value or DEFAULT_REVIEWER)


def reviewer_file(reviewer: str, kind: str) -> str:
    ensure_state_dir()
    if reviewer == DEFAULT_REVIEWER:
        if kind == "review":
            return REVIEW_FILE
        if kind == "progress":
            return "review_progress.json"
        if kind == "sequence":
            return "album_sequence_smart.json"
    return os.path.join(STATE_DIR, f"{reviewer}_{kind}.json")


def load_json(path: str, fallback):
    if not os.path.exists(path):
        return fallback
    with open(path, "r", encoding="utf-8-sig") as f:
        return json.load(f)


def write_json(path: str, data) -> None:
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2)


def load_manifest_items() -> List[Dict[str, object]]:
    manifest = load_json(MANIFEST_FILE, {})
    items = manifest.get("items", []) if isinstance(manifest, dict) else []
    return items if isinstance(items, list) else []


def clean_review_items(items):
    allowed_fields = {
        "id",
        "path",
        "file_name",
        "event",
        "predicted_stage",
        "reviewed_stage",
        "caption",
        "vision_confidence",
        "timestamp",
        "width",
        "height",
        "aspect",
        "blur_score",
        "face_count",
        "quality_score",
        "embedding_cluster",
        "approved",
        "maybe",
        "sequence_number",
        "album_stage",
        "stage_position",
        "image_url",
        "original_path",
    }
    cleaned = []
    for item in items:
        if isinstance(item, dict):
            cleaned.append({key: value for key, value in item.items() if key in allowed_fields})
    return cleaned


def reset_candidate_states(items: List[Dict[str, object]]) -> List[Dict[str, object]]:
    reset = []
    for item in items:
        if not isinstance(item, dict):
            continue
        next_item = deepcopy(item)
        next_item["approved"] = None
        next_item["maybe"] = False
        next_item["sequence_number"] = None
        next_item["album_stage"] = None
        next_item["stage_position"] = None
        reset.append(next_item)
    return reset


def load_progress(reviewer: str):
    progress = load_json(reviewer_file(reviewer, "progress"), {})
    return progress if isinstance(progress, dict) else {}


def save_progress_payload(reviewer: str, progress):
    safe_progress = {
        "active_path": progress.get("active_path"),
        "active_index": progress.get("active_index"),
        "view": progress.get("view") or "all",
        "mode": progress.get("mode") or "select",
    }
    write_json(reviewer_file(reviewer, "progress"), safe_progress)
    return safe_progress


def sequence_rows_for_reviewer(reviewer: str) -> List[Dict[str, object]]:
    sequenced = load_json(reviewer_file(reviewer, "sequence"), [])
    rows = []
    if not isinstance(sequenced, list):
        return rows
    for item in sequenced:
        if not isinstance(item, dict):
            continue
        path = str(item.get("path", ""))
        rows.append(
            {
                "sequence_number": item.get("sequence_number"),
                "file_name": item.get("file_name") or os.path.basename(path),
                "full_path": path,
                "event": item.get("event"),
                "album_stage": item.get("album_stage"),
            }
        )
    return rows


def approved_names_text_for_reviewer(reviewer: str) -> str:
    return "\n".join(row["file_name"] for row in sequence_rows_for_reviewer(reviewer))


def approved_csv_text_for_reviewer(reviewer: str) -> str:
    import io
    import csv

    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(["sequence_number", "file_name", "full_path", "event", "album_stage"])
    for row in sequence_rows_for_reviewer(reviewer):
        writer.writerow([row["sequence_number"], row["file_name"], row["full_path"], row["event"], row["album_stage"]])
    return output.getvalue()


def init_items_for_reviewer(reviewer: str) -> List[Dict[str, object]]:
    manifest_items = load_manifest_items()
    if manifest_items:
        seeded = reset_candidate_states(clean_review_items(manifest_items))
        write_json(reviewer_file(reviewer, "review"), seeded)
        return seeded

    base_candidates = load_json(REVIEW_FILE, [])
    if not isinstance(base_candidates, list) or not base_candidates:
        generated = build_review_candidates()
        base_candidates = [item.__dict__ for item in generated]

    seeded = reset_candidate_states(clean_review_items(base_candidates))
    write_json(reviewer_file(reviewer, "review"), seeded)
    return seeded


@app.after_request
def add_cors_headers(response):
    response.headers["Access-Control-Allow-Origin"] = "*"
    response.headers["Access-Control-Allow-Headers"] = "Content-Type"
    response.headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
    return response


@app.route("/", methods=["GET"])
def index():
    return jsonify(
        {
            "ok": True,
            "message": "Wedding Album Tool backend is running.",
            "endpoints": {
                "review_items": "/review-items?reviewer=<name>",
                "initialize_candidates": "/init?reviewer=<name>",
                "save_review": "/save-review",
                "save_progress": "/save-progress",
                "backup": "/backup?reviewer=<name>",
                "restore_backup": "/restore-backup",
                "manifest": "/manifest",
                "finalize_review": "/finalize-review",
                "sequence": "/sequence?reviewer=<name>",
                "approved_json": "/approved-list?reviewer=<name>",
                "approved_txt": "/approved-list.txt?reviewer=<name>",
                "approved_csv": "/approved-list.csv?reviewer=<name>",
            },
        }
    )


@app.route("/manifest", methods=["GET"])
def manifest():
    items = load_manifest_items()
    return jsonify({"count": len(items), "items": items})


@app.route("/init", methods=["POST"])
def init_review():
    reviewer = reviewer_name_from_request()
    items = init_items_for_reviewer(reviewer)
    return jsonify({"count": len(items), "items": items, "reviewer": reviewer})


@app.route("/review-items", methods=["GET"])
def get_review_items():
    reviewer = reviewer_name_from_request()
    items = clean_review_items(load_json(reviewer_file(reviewer, "review"), []))
    return jsonify({"stages": STAGES, "items": items, "progress": load_progress(reviewer), "reviewer": reviewer})


@app.route("/save-review", methods=["POST"])
def save_review():
    reviewer = reviewer_name_from_request()
    payload = request.get_json(force=True)
    items = clean_review_items(payload.get("items", []))
    write_json(reviewer_file(reviewer, "review"), items)
    progress = payload.get("progress")
    if isinstance(progress, dict):
        save_progress_payload(reviewer, progress)
    return jsonify({"ok": True, "saved_count": len(items), "progress": load_progress(reviewer), "reviewer": reviewer})


@app.route("/save-progress", methods=["POST"])
def save_progress():
    reviewer = reviewer_name_from_request()
    payload = request.get_json(force=True)
    progress = save_progress_payload(reviewer, payload.get("progress", {}))
    return jsonify({"ok": True, "progress": progress, "reviewer": reviewer})


@app.route("/backup", methods=["GET"])
def backup():
    reviewer = reviewer_name_from_request()
    payload = {
        "reviewer": reviewer,
        "items": clean_review_items(load_json(reviewer_file(reviewer, "review"), [])),
        "progress": load_progress(reviewer),
    }
    return Response(
        json.dumps(payload, indent=2),
        mimetype="application/json",
        headers={"Content-Disposition": f"attachment; filename=wedding_album_backup_{reviewer}.json"},
    )


@app.route("/restore-backup", methods=["POST"])
def restore_backup():
    reviewer = reviewer_name_from_request()
    payload = request.get_json(force=True)
    items = clean_review_items(payload.get("items", []))
    progress = payload.get("progress") if isinstance(payload.get("progress"), dict) else {}
    write_json(reviewer_file(reviewer, "review"), items)
    save_progress_payload(reviewer, progress)
    return jsonify({"ok": True, "restored_count": len(items), "progress": load_progress(reviewer), "reviewer": reviewer})


@app.route("/finalize-review", methods=["POST"])
def finalize_review():
    reviewer = reviewer_name_from_request()
    payload = request.get_json(force=True)
    items = clean_review_items(payload.get("items", []))
    write_json(reviewer_file(reviewer, "review"), items)
    progress = payload.get("progress")
    if isinstance(progress, dict):
        save_progress_payload(reviewer, progress)
    sequenced = resequence_from_review(items)
    write_json(reviewer_file(reviewer, "sequence"), sequenced)
    return jsonify({"ok": True, "sequenced_count": len(sequenced), "reviewer": reviewer})


@app.route("/sequence", methods=["GET"])
def get_sequence():
    reviewer = reviewer_name_from_request()
    return jsonify(load_json(reviewer_file(reviewer, "sequence"), []))


@app.route("/approved-list", methods=["GET"])
def approved_list():
    reviewer = reviewer_name_from_request()
    if reviewer == DEFAULT_REVIEWER and not os.path.exists(reviewer_file(reviewer, "sequence")):
        return jsonify(approved_rows_for_export())
    return jsonify(sequence_rows_for_reviewer(reviewer))


@app.route("/approved-list.txt", methods=["GET"])
def approved_list_txt():
    reviewer = reviewer_name_from_request()
    if reviewer == DEFAULT_REVIEWER and not os.path.exists(reviewer_file(reviewer, "sequence")):
        body = approved_names_text()
    else:
        body = approved_names_text_for_reviewer(reviewer)
    return Response(
        body,
        mimetype="text/plain",
        headers={"Content-Disposition": f"attachment; filename=approved_photo_names_{reviewer}.txt"},
    )


@app.route("/approved-list.csv", methods=["GET"])
def approved_list_csv():
    reviewer = reviewer_name_from_request()
    if reviewer == DEFAULT_REVIEWER and not os.path.exists(reviewer_file(reviewer, "sequence")):
        body = approved_csv_text()
    else:
        body = approved_csv_text_for_reviewer(reviewer)
    return Response(
        body,
        mimetype="text/csv",
        headers={"Content-Disposition": f"attachment; filename=approved_photos_{reviewer}.csv"},
    )


@app.route("/image/<path:filepath>", methods=["GET"])
def serve_image(filepath: str):
    return send_file(filepath)


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5000, debug=False, use_reloader=False)
