import argparse
import json
from pathlib import Path


def main() -> None:
  parser = argparse.ArgumentParser(description="Rewrite image_url base in review_manifest.json")
  parser.add_argument("--manifest", default="review_manifest.json", help="Manifest path")
  parser.add_argument("--new-base-url", required=True, help="New image URL base, e.g. https://<domain>/photos")
  args = parser.parse_args()

  manifest_path = Path(args.manifest).resolve()
  if not manifest_path.exists():
    raise SystemExit(f"Manifest not found: {manifest_path}")

  payload = json.loads(manifest_path.read_text(encoding="utf-8-sig"))
  items = payload.get("items", [])
  if not isinstance(items, list):
    raise SystemExit("Manifest has no valid items array")

  base = args.new_base_url.rstrip("/")
  rewritten = 0
  for item in items:
    if not isinstance(item, dict):
      continue
    original = str(item.get("original_path") or item.get("path") or "")
    if not original:
      continue
    rel_hint = original.replace("\\", "/").split("/Wedding Photos/")[-1]
    rel = rel_hint.rsplit(".", 1)[0] + ".jpg"
    item["image_url"] = f"{base}/{rel}"
    rewritten += 1

  manifest_path.write_text(json.dumps(payload, indent=2), encoding="utf-8")
  print(f"Updated image_url for {rewritten} items in {manifest_path}")


if __name__ == "__main__":
  main()
