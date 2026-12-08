"""Build a self-hosted pack from authorized, ID-named PNG/JPEG files on macOS."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import tempfile

CATEGORIES = {
    "portraits": "characterPortraits",
    "cards": "cardArtworks",
    "summons": "summonArtworks",
    "statuses": "statusIcons",
}


def resize(source, destination, size):
    subprocess.run(["sips", "-s", "format", "png", "-Z", str(size),
                    str(source), "--out", str(destination)], check=True,
                   stdout=subprocess.DEVNULL)
    if not destination.is_file() or destination.stat().st_size < 32:
        raise ValueError(f"Image conversion failed for {source}")


def build(source, output, license_text):
    if output.exists():
        raise ValueError(f"Choose a new output directory: {output}")
    manifest = {"packName": source.name, "license": license_text}
    seen = {}
    with tempfile.TemporaryDirectory(dir=output.parent) as tmp:
        stage = Path(tmp) / "pack"
        stage.mkdir()
        for folder, key in CATEGORIES.items():
            entries = {}
            for image in sorted((source / folder).glob("*")):
                if image.suffix.lower() not in {".png", ".jpg", ".jpeg"}:
                    continue
                card_id = str(int(image.stem))
                if card_id in entries:
                    raise ValueError(f"Repeated ID in {folder}: {card_id}")
                digest = hashlib.sha256(image.read_bytes()).hexdigest()
                if digest not in seen:
                    resize(image, stage / f"{digest}.png", 1400)
                    resize(image, stage / f"{digest}-thumb.png", 256)
                else:
                    print(f"Shared image: {image} and {seen[digest]}")
                seen[digest] = image
                entries[card_id] = f"assets-pack/{digest}.png"
            manifest[key] = entries
            print(f"{folder}: {len(entries)}")
        if not seen:
            raise ValueError("No ID-named images in supported input directories")
        (stage / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf8")
        stage.rename(output)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--license", required=True, help="Attribution and permission for this pack")
    args = parser.parse_args()
    build(args.source, args.output, args.license)
