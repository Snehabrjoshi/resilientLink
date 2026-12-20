"""Joins the frames saved by client/e2e/recorder.ts into docs/demo.gif.

The frames are used exactly as Chromium drew them, side by side and in time order. Only the
names and the captions, which come from the steps of the test, are added.
"""

import json
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).parent.parent
FRAMES = ROOT / "client/test-results/recording"
OUTPUT = ROOT / "docs/demo.gif"
PEOPLE = ("Maya", "Sam")
WIDTH, HEIGHT, GAP, TOP = 480, 700, 12, 76
# From client/src/styles.css. They cover few pixels, so the palette would leave them out.
SMALL_COLORS = ("#a11212", "#8a0f0f", "#fdeeee", "#8a5300", "#6b4000", "#fff6e5")
SHORTEST_MS = 120  # Faster changes are merged, to keep the file small.


def main() -> None:
    events = sorted(json.loads((FRAMES / "events.json").read_text()), key=lambda e: e["time"])
    large, small = ImageFont.load_default(24), ImageFont.load_default(18)
    screens = {person: Image.new("RGB", (WIDTH, HEIGHT), "white") for person in PEOPLE}
    caption = ""
    images: list[Image.Image] = []
    durations: list[int] = []
    for event, following in zip(events, events[1:], strict=False):
        if "file" in event:
            frame = Image.open(FRAMES / event["file"]).convert("RGB")
            screens[event["page"]] = frame.resize((WIDTH, HEIGHT))
        caption = event.get("caption", caption)
        shown_for = round(following["time"] - event["time"])
        if not caption or (shown_for < SHORTEST_MS and following is not events[-1]):
            if durations:
                durations[-1] += shown_for
            continue
        image = Image.new("RGB", (2 * WIDTH + GAP, HEIGHT + TOP), "#17324d")
        draw = ImageDraw.Draw(image)
        draw.text((12, 10), caption, font=large, fill="white")
        for index, person in enumerate(PEOPLE):
            left = index * (WIDTH + GAP)
            draw.text((left + 12, 46), f"{person}'s browser", font=small, fill="#c9d6e2")
            image.paste(screens[person], (left, TOP))
        images.append(image)
        durations.append(shown_for)

    OUTPUT.parent.mkdir(exist_ok=True)
    # One palette from frames across the whole recording, so colors that appear late are in it.
    samples = images[:: max(1, len(images) // 10)]
    montage = Image.new("RGB", (images[0].width, images[0].height * (len(samples) + 1)))
    for index, sample in enumerate(samples):
        montage.paste(sample, (0, index * sample.height))
    for index, color in enumerate(SMALL_COLORS):
        montage.paste(
            color, (index * 100, len(samples) * images[0].height, index * 100 + 100, montage.height)
        )
    palette = montage.quantize(128)
    images = [image.quantize(palette=palette, dither=Image.Dither.NONE) for image in images]
    images[0].save(
        OUTPUT, save_all=True, append_images=images[1:], duration=durations, loop=0, optimize=True
    )
    seconds, size = sum(durations) / 1000, OUTPUT.stat().st_size / 1e6
    print(f"{OUTPUT}: {len(images)} frames, {seconds:.0f} s, {size:.1f} MB")


if __name__ == "__main__":
    main()
