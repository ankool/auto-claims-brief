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
