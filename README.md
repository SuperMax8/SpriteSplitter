# Sprite Splitter

![Sprite Splitter interface](https://i.imgur.com/eY8Lxm0.png)

# Use now -> https://supermax8.github.io/SpriteSplitter/

Local sprite sheet editor with automatic frame detection, manual bounding-box correction, ordered multi-selection, custom center points, animation preview, and transparent export.

> **AI disclosure:** This software was mostly generated with AI assistance, with human direction, testing, and validation throughout development.

## Start

On Windows, double-click `start-sprite-splitter.bat`.

From a terminal:

```powershell
npm start
```

Then open [http://127.0.0.1:4173](http://127.0.0.1:4173). Node.js 18 or newer is required. There are no packages to install.

## Workflow

1. Open or drop a PNG sprite sheet.
2. Keep the automatically detected border color, pick it from the image, or choose it manually.
3. Adjust color tolerance, minimum component area, and merge distance, then run detection again if needed.
4. Drag a frame to move it, use its eight handles to resize it, add missing boxes, or delete unwanted boxes. Use Ctrl/Shift + click or **Box select** to build an ordered multi-selection.
5. Select **Set center**, then click inside the selected frame. This point is placed at the exact center of the exported image.
6. Choose transparent background, uniform dimensions, and padding, then export.
7. Preview selected frames in selection order, step through them, play them at the chosen frame rate, and export the selected animation.

Animation export creates a ZIP named after the animation. It contains every selected frame in order (`name_001.png`, `name_002.png`, and so on), a lossless animated PNG (`name_animated.png`), and an `animation.json` manifest with dimensions, FPS, source names, and center points.

Use **Save project** to create a `.spritesplitter` file. It contains the source image, detection settings, edited bounding boxes, center points, ordered selection, export options, and animation settings. **Open project** restores the complete workspace.

Chrome and Edge can save the PNG files directly into a selected folder. Browsers without the folder API download a single ZIP archive instead.

Keyboard shortcuts: Ctrl/Shift + click to extend selection, mouse wheel to zoom, Space + drag to pan, Delete to remove selected frames, Ctrl+Z to undo, and Ctrl+Y or Ctrl+Shift+Z to redo.

## Tests

```powershell
npm test
```

## Deployment

The application is fully static. `server.mjs` is only used for local development; GitHub Pages does not require an application server.

Create the production bundle with:

```powershell
npm run build
```

Every push to `master` deploys the generated static files through GitHub Actions. The public site is available at [supermax8.github.io/SpriteSplitter](https://supermax8.github.io/SpriteSplitter/).
