# Walkthrough video

`site/media/walkthrough.mp4`: a 1 min 46 s captioned product demo (13 scenes) (1920x1080, 30 fps) recorded from the demo page.
Synthetic data; no real customers.

```
python -m http.server -d site 8765 &
npm i playwright-core
node scripts/video/record.mjs http://localhost:8765/ /tmp/vid/frames            # all scenes
node scripts/video/record.mjs http://localhost:8765/ /tmp/vid/preview --preview  # one still per scene
node scripts/video/record.mjs http://localhost:8765/ /tmp/vid/frames --only=04-citation  # re-shoot one scene
```
Each scene is encoded to its own segment with `ffmpeg -framerate 30 -i <scene>/%05d.jpg -c:v libx264 -crf 18 -pix_fmt yuv420p`,
then joined with `ffmpeg -f concat -c copy`, so a changed scene is re-encoded alone.

## Narration
The video carries a voiceover in the macOS Ava (Premium) voice, one line per scene (`narration.json`).
Clips are made on a Mac with `say -v "Ava (Premium)" -r 178` and kept in `voice/` (AAC). Mix without
re-encoding the picture:

    python scripts/video/mix.py site/media/walkthrough.mp4 scripts/video/frames.json scripts/video/voice cb out.mp4

`frames.json` holds each scene's frame count from `record.mjs`. Re-run the mix after any re-shoot.
The `rr-*` clips and `*-recall-radar.json` files are the same for the Recall Radar video.
