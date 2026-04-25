
import csv
import io
import json
import math
import os
from collections import defaultdict
from dataclasses import dataclass, asdict
from datetime import datetime
from typing import Dict, List, Optional, Sequence, Tuple

import numpy as np
from PIL import Image, ExifTags

# Optional dependencies
try:
    import cv2  # type: ignore
except Exception:
    cv2 = None

try:
    import torch  # type: ignore
    from transformers import AutoModel, AutoProcessor, BlipForConditionalGeneration, BlipProcessor  # type: ignore
    HF_AVAILABLE = True
except Exception:
    torch = None
    AutoModel = None
    AutoProcessor = None
    BlipForConditionalGeneration = None
    BlipProcessor = None
    HF_AVAILABLE = False

try:
    from sklearn.cluster import DBSCAN  # type: ignore
    SKLEARN_AVAILABLE = True
except Exception:
    DBSCAN = None
    SKLEARN_AVAILABLE = False


FOLDERS: Dict[str, List[str]] = {
    "haldi": [
        r"C:\Users\shive\Downloads\Wedding Photos\Haldi\Haldi_1",
        r"C:\Users\shive\Downloads\Wedding Photos\Haldi\Haldi_2",
        r"C:\Users\shive\Downloads\Wedding Photos\Haldi\Haldi_3",
    ],
    "sangeet": [
        r"C:\Users\shive\Downloads\Wedding Photos\Sangeet\Sangeet_1",
        r"C:\Users\shive\Downloads\Wedding Photos\Sangeet\Sangeet_2",
        r"C:\Users\shive\Downloads\Wedding Photos\Sangeet\Sangeet_3",
        r"C:\Users\shive\Downloads\Wedding Photos\Sangeet\Sangeet_4",
    ],
    "wedding": [
        r"C:\Users\shive\Downloads\Wedding Photos\Wedding\Wedding_1",
        r"C:\Users\shive\Downloads\Wedding Photos\Wedding\Wedding_2",
        r"C:\Users\shive\Downloads\Wedding Photos\Wedding\Wedding_3",
        r"C:\Users\shive\Downloads\Wedding Photos\Wedding\Wedding_4",
        r"C:\Users\shive\Downloads\Wedding Photos\Wedding\Wedding_5",
    ],
}

EVENT_TARGETS: Dict[str, int] = {
    "haldi": 5,
    "sangeet": 5,
    "wedding": 10,
}

# Review more than the final target so you can still curate manually.
REVIEW_MULTIPLIER = 2.0

STAGES: List[str] = [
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
]

ALBUM_FLOW = STAGES[:]

EVENT_STAGE_PRIORS: Dict[str, List[str]] = {
    "haldi": ["opening_details", "getting_ready", "haldi_fun", "haldi_group", "family_emotions"],
    "sangeet": ["sangeet_details", "sangeet_portraits", "sangeet_dance", "group_portraits"],
    "wedding": [
        "wedding_details",
        "baraat",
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
    ],
}

# Minimum final approved targets per stage. These are guardrails, not hard laws of nature.
STAGE_MINIMUMS: Dict[str, int] = {
    "haldi_fun": 8,
    "haldi_group": 5,
    "sangeet_dance": 12,
    "baraat": 4,
    "varmala": 4,
    "pheras": 8,
    "sindoor_mangalsutra": 3,
    "family_emotions": 6,
    "group_portraits": 8,
    "reception_portraits": 4,
}

IMAGE_EXTENSIONS = (".jpg", ".jpeg", ".png", ".webp")
REVIEW_FILE = "album_review_candidates.json"
SEQUENCE_FILE = "album_sequence_smart.json"
FINAL_REVIEW_FILE = "final_selection_from_ui.json"
SELECTION_TXT = "preselected_candidate_paths.txt"

SIGLIP_MODEL_NAME = os.getenv("SIGLIP_MODEL_NAME", "google/siglip2-base-patch16-224")
CAPTION_MODEL_NAME = os.getenv("CAPTION_MODEL_NAME", "Salesforce/blip-image-captioning-base")

ZERO_SHOT_PROMPTS: Dict[str, str] = {
    "opening_details": "close-up wedding decor, jewelry, invitation, accessories, detail shot",
    "getting_ready": "bride or groom getting ready, makeup, mirror, wearing clothes",
    "haldi_fun": "haldi ceremony with yellow turmeric and playful candid moment",
    "haldi_group": "haldi group portrait with friends or family",
    "sangeet_details": "sangeet decor, stage lights, venue detail shot",
    "sangeet_portraits": "posed portrait at sangeet or pre-wedding event",
    "sangeet_dance": "dance performance at sangeet or people dancing on stage",
    "baraat": "baraat procession, groom entry, dancing crowd, horse, dhol",
    "wedding_details": "mandap detail, ceremony decor, jewelry detail, ritual setup",
    "bride_entry": "bride entry or bride walking to ceremony",
    "groom_reaction": "groom reacting emotionally to bride entry",
    "varmala": "bride and groom exchanging garlands, jaimala, varmala",
    "couple_portraits": "romantic couple portrait of bride and groom",
    "mandap_setup": "couple seated in mandap with priest and havan",
    "pheras": "hindu wedding pheras around sacred fire",
    "sindoor_mangalsutra": "sindoor or mangalsutra ritual at hindu wedding",
    "family_emotions": "emotional family moment, hugging, blessing, crying",
    "group_portraits": "group portrait with family or friends",
    "reception_portraits": "formal reception portrait of bride and groom",
    "reception_stage": "reception stage greeting guests or formal stage celebration",
    "closing_emotions": "bidaai, farewell, sendoff, emotional ending",
}

EXIF_TAGS = {v: k for k, v in ExifTags.TAGS.items()}


@dataclass
class PhotoCandidate:
    id: int
    path: str
    file_name: str
    event: str
    predicted_stage: str
    reviewed_stage: str
    caption: str
    vision_confidence: float
    timestamp: Optional[str]
    width: int
    height: int
    aspect: str
    blur_score: float
    face_count: int
    quality_score: float
    embedding_cluster: Optional[int]
    approved: Optional[bool] = None
    maybe: bool = False
    sequence_number: Optional[int] = None
    album_stage: Optional[str] = None
    stage_position: Optional[int] = None


class VisionStack:
    def __init__(self) -> None:
        self.device = "cpu"
        self.processor = None
        self.model = None
        self.caption_processor = None
        self.caption_model = None
        self.face_cascade = None
        self.available = False

        if HF_AVAILABLE and torch is not None:
            self.device = "cuda" if torch.cuda.is_available() else "cpu"
            try:
                self.processor = AutoProcessor.from_pretrained(SIGLIP_MODEL_NAME)
                self.model = AutoModel.from_pretrained(SIGLIP_MODEL_NAME).to(self.device).eval()
                self.available = True
            except Exception:
                self.available = False

            try:
                self.caption_processor = BlipProcessor.from_pretrained(CAPTION_MODEL_NAME)
                self.caption_model = BlipForConditionalGeneration.from_pretrained(CAPTION_MODEL_NAME).to(self.device).eval()
            except Exception:
                self.caption_processor = None
                self.caption_model = None

        if cv2 is not None:
            try:
                self.face_cascade = cv2.CascadeClassifier(
                    cv2.data.haarcascades + "haarcascade_frontalface_default.xml"
                )
            except Exception:
                self.face_cascade = None

    def get_image_embedding(self, image_path: str) -> Optional[np.ndarray]:
        if not self.available or self.processor is None or self.model is None:
            return None
        try:
            image = Image.open(image_path).convert("RGB")
            inputs = self.processor(images=image, return_tensors="pt")
            inputs = {k: v.to(self.device) for k, v in inputs.items()}
            with torch.no_grad():
                feats = self.model.get_image_features(**inputs)
            arr = feats.detach().cpu().numpy().astype("float32")[0]
            norm = np.linalg.norm(arr)
            if norm > 0:
                arr = arr / norm
            return arr
        except Exception:
            return None

    def classify_stage(self, image_path: str, event: str) -> Tuple[str, float]:
        emb = self.get_image_embedding(image_path)
        if emb is None or not self.available or self.processor is None or self.model is None:
            default_stage = EVENT_STAGE_PRIORS.get(event, ["group_portraits"])[0]
            return default_stage, 0.0

        try:
            stage_names = list(ZERO_SHOT_PROMPTS.keys())
            texts = [ZERO_SHOT_PROMPTS[s] for s in stage_names]
            text_inputs = self.processor(text=texts, padding=True, return_tensors="pt")
            text_inputs = {k: v.to(self.device) for k, v in text_inputs.items()}
            with torch.no_grad():
                text_features = self.model.get_text_features(**text_inputs)
            text_arr = text_features.detach().cpu().numpy().astype("float32")
            norms = np.linalg.norm(text_arr, axis=1, keepdims=True)
            text_arr = np.divide(text_arr, np.maximum(norms, 1e-8))

            sims = text_arr @ emb
            allowed = set(EVENT_STAGE_PRIORS.get(event, STAGES))
            masked = []
            for idx, stage in enumerate(stage_names):
                if stage in allowed:
                    masked.append((stage, float(sims[idx])))
            if not masked:
                return stage_names[int(np.argmax(sims))], float(np.max(sims))
            best_stage, best_score = max(masked, key=lambda x: x[1])
            # Map cosine-ish score to a friendlier [0,1] band.
            confidence = max(0.0, min(1.0, (best_score + 1.0) / 2.0))
            return best_stage, confidence
        except Exception:
            default_stage = EVENT_STAGE_PRIORS.get(event, ["group_portraits"])[0]
            return default_stage, 0.0

    def caption(self, image_path: str) -> str:
        if self.caption_processor is None or self.caption_model is None or torch is None:
            return ""
        try:
            image = Image.open(image_path).convert("RGB")
            inputs = self.caption_processor(images=image, return_tensors="pt")
            inputs = {k: v.to(self.device) for k, v in inputs.items()}
            with torch.no_grad():
                output = self.caption_model.generate(**inputs, max_new_tokens=24)
            caption = self.caption_processor.decode(output[0], skip_special_tokens=True)
            return caption.strip()
        except Exception:
            return ""

    def blur_score(self, image_path: str) -> float:
        if cv2 is None:
            return 0.0
        try:
            img = cv2.imread(image_path, cv2.IMREAD_GRAYSCALE)
            if img is None:
                return 0.0
            return float(cv2.Laplacian(img, cv2.CV_64F).var())
        except Exception:
            return 0.0

    def face_count(self, image_path: str) -> int:
        if cv2 is None or self.face_cascade is None:
            return 0
        try:
            img = cv2.imread(image_path)
            if img is None:
                return 0
            gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
            faces = self.face_cascade.detectMultiScale(gray, 1.2, 4)
            return int(len(faces))
        except Exception:
            return 0


def parse_exif_datetime(image_path: str) -> Optional[datetime]:
    try:
        with Image.open(image_path) as img:
            exif = img.getexif()
            if not exif:
                return None
            for key_name in ["DateTimeOriginal", "DateTimeDigitized", "DateTime"]:
                key = EXIF_TAGS.get(key_name)
                if key and exif.get(key):
                    return datetime.strptime(str(exif.get(key)), "%Y:%m:%d %H:%M:%S")
    except Exception:
        return None
    return None


def get_filesystem_datetime(image_path: str) -> Optional[datetime]:
    try:
        return datetime.fromtimestamp(os.path.getmtime(image_path))
    except Exception:
        return None


def safe_image_size(image_path: str) -> Tuple[int, int]:
    try:
        with Image.open(image_path) as img:
            return img.size
    except Exception:
        return 0, 0


def aspect_bucket(width: int, height: int) -> str:
    if width <= 0 or height <= 0:
        return "unknown"
    ratio = width / float(height)
    if ratio >= 1.25:
        return "landscape"
    if ratio <= 0.8:
        return "portrait"
    return "squareish"


def normalize(value: float, lower: float, upper: float) -> float:
    if upper <= lower:
        return 0.0
    clipped = max(lower, min(upper, value))
    return (clipped - lower) / (upper - lower)


def base_quality_score(
    width: int,
    height: int,
    stage: str,
    confidence: float,
    blur_score: float,
    face_count: int,
) -> float:
    megapixels = (width * height) / 1_000_000 if width and height else 0.0
    aspect = aspect_bucket(width, height)

    score = 0.0
    score += 1.4 * normalize(megapixels, 2.0, 24.0)
    score += 1.0 * normalize(blur_score, 40.0, 600.0)
    score += 0.8 * normalize(float(face_count), 0.0, 8.0)
    score += 1.2 * max(0.0, confidence)

    if aspect == "portrait":
        score += 0.45
    elif aspect == "landscape":
        score += 0.35
    else:
        score += 0.15

    if stage in {"varmala", "pheras", "sindoor_mangalsutra", "bride_entry", "family_emotions"}:
        score += 1.2
    elif stage in {"baraat", "sangeet_dance", "couple_portraits", "group_portraits", "reception_stage"}:
        score += 0.7

    return round(score, 4)


def iter_photo_paths() -> Sequence[Tuple[str, str]]:
    for event, folders in FOLDERS.items():
        for folder in folders:
            if not os.path.exists(folder):
                continue
            for file_name in os.listdir(folder):
                if file_name.lower().endswith(IMAGE_EXTENSIONS):
                    yield event, os.path.join(folder, file_name)


def cluster_embeddings(embeddings: List[np.ndarray]) -> List[int]:
    if not embeddings or not SKLEARN_AVAILABLE or DBSCAN is None:
        return [-1 for _ in embeddings]
    try:
        arr = np.vstack(embeddings)
        clustering = DBSCAN(metric="cosine", eps=0.10, min_samples=1)
        labels = clustering.fit_predict(arr)
        return [int(x) for x in labels.tolist()]
    except Exception:
        return [-1 for _ in embeddings]


def build_review_candidates() -> List[PhotoCandidate]:
    raw_items: List[Dict[str, object]] = []

    for idx, (event, path) in enumerate(iter_photo_paths(), start=1):
        exif_dt = parse_exif_datetime(path)
        fs_dt = get_filesystem_datetime(path)
        sort_dt = exif_dt or fs_dt
        width, height = safe_image_size(path)
        stage = EVENT_STAGE_PRIORS.get(event, ["group_portraits"])[0]
        megapixels = (width * height) / 1_000_000 if width and height else 0.0
        quality = round(megapixels, 4)

        raw_items.append(
            {
                "id": idx,
                "path": path,
                "file_name": os.path.basename(path),
                "event": event,
                "predicted_stage": stage,
                "reviewed_stage": stage,
                "caption": "",
                "vision_confidence": 0.0,
                "timestamp": sort_dt.isoformat() if sort_dt else None,
                "sort_dt": sort_dt,
                "width": width,
                "height": height,
                "aspect": aspect_bucket(width, height),
                "blur_score": 0.0,
                "face_count": 0,
                "quality_score": quality,
                "embedding_cluster": None,
                "approved": None,
                "maybe": False,
            }
        )

    selected_dicts = raw_items
    selected_dicts = sorted(
        selected_dicts,
        key=lambda x: (
            x["event"],
            x["timestamp"] or "9999-12-31T23:59:59",
            x["file_name"],
        ),
    )

    final_items = []
    for new_id, item in enumerate(selected_dicts, start=1):
        item["id"] = new_id
        item.pop("sort_dt", None)
        final_items.append(PhotoCandidate(**item))

    with open(REVIEW_FILE, "w", encoding="utf-8") as f:
        json.dump([asdict(x) for x in final_items], f, indent=2)

    with open(SELECTION_TXT, "w", encoding="utf-8") as f:
        for x in final_items:
            f.write(x.path + "\n")

    return final_items


def select_candidate_subset(raw_items: List[Dict[str, object]]) -> List[Dict[str, object]]:
    by_event: Dict[str, List[Dict[str, object]]] = defaultdict(list)
    for item in raw_items:
        by_event[str(item["event"])].append(item)

    final_selection: List[Dict[str, object]] = []

    for event, items in by_event.items():
        review_target = max(EVENT_TARGETS.get(event, 20), int(math.ceil(EVENT_TARGETS.get(event, 20) * REVIEW_MULTIPLIER)))
        stage_buckets: Dict[str, List[Dict[str, object]]] = defaultdict(list)
        for item in items:
            stage_buckets[str(item["predicted_stage"])].append(item)

        for stage, bucket in stage_buckets.items():
            bucket.sort(key=lambda x: (-float(x["quality_score"]), -(float(x["vision_confidence"])), x["file_name"]))

        picked_paths = set()
        picked_clusters = set()

        # 1) Cover important stages first.
        for stage, minimum in STAGE_MINIMUMS.items():
            if len(final_selection) >= review_target:
                break
            if stage not in stage_buckets:
                continue
            if stage not in EVENT_STAGE_PRIORS.get(event, []):
                continue

            count = 0
            for item in stage_buckets[stage]:
                if count >= max(1, int(math.ceil(minimum * REVIEW_MULTIPLIER * 0.6))):
                    break
                cluster = item.get("embedding_cluster")
                if item["path"] in picked_paths:
                    continue
                if cluster is not None and cluster != -1 and cluster in picked_clusters:
                    continue
                final_selection.append(item)
                picked_paths.add(str(item["path"]))
                if cluster is not None and cluster != -1:
                    picked_clusters.add(cluster)
                count += 1

        # 2) Fill remaining slots with strongest leftovers, still suppressing duplicates.
        leftovers = sorted(
            items,
            key=lambda x: (
                -float(x["quality_score"]),
                -float(x["vision_confidence"]),
                x["timestamp"] or "9999-12-31T23:59:59",
                x["file_name"],
            ),
        )

        event_selected = [x for x in final_selection if x["event"] == event]
        current_count = len(event_selected)

        for item in leftovers:
            if current_count >= review_target:
                break
            cluster = item.get("embedding_cluster")
            if item["path"] in picked_paths:
                continue
            if cluster is not None and cluster != -1 and cluster in picked_clusters:
                continue
            final_selection.append(item)
            picked_paths.add(str(item["path"]))
            if cluster is not None and cluster != -1:
                picked_clusters.add(cluster)
            current_count += 1

    return final_selection


def load_review_file() -> List[Dict[str, object]]:
    if not os.path.exists(REVIEW_FILE):
        return []
    with open(REVIEW_FILE, "r", encoding="utf-8") as f:
        data = json.load(f)
    return data if isinstance(data, list) else []


def sort_within_stage(items: List[Dict[str, object]]) -> List[Dict[str, object]]:
    ordered = sorted(
        items,
        key=lambda x: (
            x.get("timestamp") or "9999-12-31T23:59:59",
            -float(x.get("quality_score", 0.0)),
            x.get("file_name", ""),
        ),
    )
    if not ordered:
        return ordered
    best_idx = max(
        range(len(ordered)),
        key=lambda i: float(ordered[i].get("quality_score", 0.0)) + (0.35 if ordered[i].get("aspect") == "portrait" else 0.0),
    )
    hero = ordered.pop(best_idx)
    return [hero] + ordered


def interleave_aspects(items: List[Dict[str, object]]) -> List[Dict[str, object]]:
    portrait = [x for x in items if x.get("aspect") == "portrait"]
    landscape = [x for x in items if x.get("aspect") == "landscape"]
    other = [x for x in items if x.get("aspect") not in {"portrait", "landscape"}]

    out: List[Dict[str, object]] = []
    turn = "portrait" if len(portrait) >= len(landscape) else "landscape"

    while portrait or landscape or other:
        if turn == "portrait" and portrait:
            out.append(portrait.pop(0))
            turn = "landscape"
        elif turn == "landscape" and landscape:
            out.append(landscape.pop(0))
            turn = "portrait"
        elif other:
            out.append(other.pop(0))
        elif portrait:
            out.append(portrait.pop(0))
        elif landscape:
            out.append(landscape.pop(0))
    return out


def resequence_from_review(review_items: List[Dict[str, object]]) -> List[Dict[str, object]]:
    approved = [x for x in review_items if x.get("approved") is True]
    by_stage: Dict[str, List[Dict[str, object]]] = defaultdict(list)

    for item in approved:
        stage = str(item.get("reviewed_stage") or item.get("predicted_stage") or "group_portraits")
        by_stage[stage].append(item)

    ordered: List[Dict[str, object]] = []
    seq_num = 1
    for stage in ALBUM_FLOW:
        stage_items = by_stage.get(stage, [])
        if not stage_items:
            continue
        stage_items = sort_within_stage(stage_items)
        stage_items = interleave_aspects(stage_items)
        for pos, item in enumerate(stage_items, start=1):
            enriched = dict(item)
            enriched["sequence_number"] = seq_num
            enriched["album_stage"] = stage
            enriched["stage_position"] = pos
            ordered.append(enriched)
            seq_num += 1
    return ordered


def write_outputs_from_review(review_items: List[Dict[str, object]]) -> List[Dict[str, object]]:
    with open(FINAL_REVIEW_FILE, "w", encoding="utf-8") as f:
        json.dump(review_items, f, indent=2)
    sequenced = resequence_from_review(review_items)
    with open(SEQUENCE_FILE, "w", encoding="utf-8") as f:
        json.dump(sequenced, f, indent=2)
    return sequenced


def approved_rows_for_export() -> List[Dict[str, object]]:
    if not os.path.exists(SEQUENCE_FILE):
        return []
    with open(SEQUENCE_FILE, "r", encoding="utf-8") as f:
        data = json.load(f)
    rows = []
    for item in data:
        path = str(item.get("path", ""))
        rows.append(
            {
                "sequence_number": item.get("sequence_number"),
                "file_name": os.path.basename(path),
                "full_path": path,
                "event": item.get("event"),
                "album_stage": item.get("album_stage"),
            }
        )
    return rows


def approved_names_text() -> str:
    return "\n".join(row["file_name"] for row in approved_rows_for_export())


def approved_csv_text() -> str:
    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(["sequence_number", "file_name", "full_path", "event", "album_stage"])
    for row in approved_rows_for_export():
        writer.writerow([row["sequence_number"], row["file_name"], row["full_path"], row["event"], row["album_stage"]])
    return output.getvalue()


if __name__ == "__main__":
    candidates = build_review_candidates()
    print(f"Wrote {REVIEW_FILE} with {len(candidates)} review candidates")
    print(f"Wrote {SELECTION_TXT}")
