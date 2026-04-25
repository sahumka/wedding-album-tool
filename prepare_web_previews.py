import argparse
import json
import os
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import List

from PIL import Image

IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp"}


@dataclass
class PreviewItem:
    id: int
    path: str
    original_path: str
    image_url: str
    file_name: str
    event: str
    predicted_stage: str
    reviewed_stage: str
    caption: str
    vision_confidence: float
    timestamp: str
    width: int
    height: int
    aspect: str
    blur_score: float
    face_count: int
    quality_score: float
    embedding_cluster: int
    approved: object
    maybe: bool
    sequence_number: object
    album_stage: object
    stage_position: object


def aspect_bucket(width: int, height: int) -> str:
    if width <= 0 or height <= 0:
        return "unknown"
    ratio = width / float(height)
    if ratio >= 1.25:
        return "landscape"
    if ratio <= 0.8:
        return "portrait"
    return "squareish"


def iter_images(source_root: Path) -> List[Path]:
    out = []
    for path in source_root.rglob("*"):
        if path.is_file() and path.suffix.lower() in IMAGE_EXTENSIONS:
            out.append(path)
    out.sort()
    return out


def event_from_relative_path(rel_path: Path) -> str:
    if len(rel_path.parts) < 2:
        return "wedding"
    return rel_path.parts[0].lower().replace(" ", "_")


def make_preview(source: Path, target: Path, max_size: int, quality: int) -> tuple[int, int]:
    target.parent.mkdir(parents=True, exist_ok=True)
    with Image.open(source) as img:
        img = img.convert("RGB")
        width, height = img.size
        longest = max(width, height)
        if longest > max_size:
            ratio = max_size / float(longest)
            img = img.resize((int(width * ratio), int(height * ratio)), Image.Resampling.LANCZOS)
        out_w, out_h = img.size
        img.save(target, format="JPEG", quality=quality, optimize=True)
    return out_w, out_h


def main() -> None:
    parser = argparse.ArgumentParser(description="Build compressed web previews + review manifest.")
    parser.add_argument("--source-root", required=True, help="Root folder of original wedding photos")
    parser.add_argument("--output-root", default="web_previews", help="Output folder for compressed JPEG previews")
    parser.add_argument("--manifest", default="review_manifest.json", help="Output manifest JSON path")
    parser.add_argument("--image-base-url", required=True, help="Base URL where previews will be hosted")
    parser.add_argument("--max-size", type=int, default=1800, help="Longest edge for preview images")
    parser.add_argument("--quality", type=int, default=78, help="JPEG quality 1-95")
    args = parser.parse_args()

    source_root = Path(args.source_root).resolve()
    output_root = Path(args.output_root).resolve()
    manifest_path = Path(args.manifest).resolve()
    image_base = args.image_base_url.rstrip("/")

    if not source_root.exists():
        raise SystemExit(f"Source root does not exist: {source_root}")

    images = iter_images(source_root)
    if not images:
        raise SystemExit("No images found under source root.")

    items: List[PreviewItem] = []
    for idx, src in enumerate(images, start=1):
        rel = src.relative_to(source_root)
        target_rel = rel.with_suffix(".jpg")
        target = output_root / target_rel
        width, height = make_preview(src, target, args.max_size, args.quality)
        event = event_from_relative_path(rel)
        image_url = f"{image_base}/{target_rel.as_posix()}"

        items.append(
            PreviewItem(
                id=idx,
                path=str(src),
                original_path=str(src),
                image_url=image_url,
                file_name=src.name,
                event=event,
                predicted_stage="group_portraits",
                reviewed_stage="group_portraits",
                caption="",
                vision_confidence=0.0,
                timestamp="",
                width=width,
                height=height,
                aspect=aspect_bucket(width, height),
                blur_score=0.0,
                face_count=0,
                quality_score=0.0,
                embedding_cluster=-1,
                approved=None,
                maybe=False,
                sequence_number=None,
                album_stage=None,
                stage_position=None,
            )
        )

    payload = {
        "source_root": str(source_root),
        "output_root": str(output_root),
        "count": len(items),
        "items": [asdict(item) for item in items],
    }
    with open(manifest_path, "w", encoding="utf-8") as f:
        json.dump(payload, f, indent=2)

    total_bytes = sum(path.stat().st_size for path in output_root.rglob("*") if path.is_file())
    total_gb = round(total_bytes / (1024 ** 3), 3)
    print(f"Wrote {len(items)} preview records to {manifest_path}")
    print(f"Preview output size: {total_gb} GB at {output_root}")


if __name__ == "__main__":
    main()
