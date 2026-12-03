# Image Squishy

Image Squishy is a desktop app for compressing local images and finding images
to compress on a web page or across a sitemap. The **Help** tab explains the
compression recipes and shows their ImageMagick and FFmpeg commands.

![](image-squishy.png)

## Run the desktop app

Install ImageMagick and FFmpeg on your computer. If Image Squishy cannot find
either tool, set its executable path in **Options**, save, then click **Check
tools** on the Compression tab.

### macOS app bundle

If you already have `Image Squishy.app`, double-click it in Finder. The bundle
includes Electron, so you can skip the Node.js and npm setup below.

### Run from source on macOS or Windows

Install Node.js with npm and open a terminal in the project root, the folder
containing this README. Install the core and desktop dependencies, then launch
the app.

```sh
npm ci
npm --prefix gui ci
npm --prefix gui start
```

The first two commands are needed on a fresh checkout or when dependencies
change. For later launches, run `npm --prefix gui start` from the project root.
On macOS, you can also double-click `Start Image Squishy.command` in Finder
after installing the dependencies.

On Windows, use the source launch steps above. If Electron reports an incomplete
install, run `npm --prefix gui ci` again before launching. If the compression
tools are outside your PATH, set the paths to `magick.exe` and `ffmpeg.exe` in
Options.

## Restart or start a fresh scan

When the selected output folder already contains files, **Restart session**
reopens the latest matching page or sitemap scan and reuses saved images and
variants where available. **Start from scratch** fetches and compresses again
in a separate session in the same folder and preserves the earlier session.
Use **Resume saved scan…** to open any `image-squishy-scan-*.jsonl` file.

The scan file lists the page and image URLs, local originals, and compression
results. Done marks are saved in the adjacent `.review.json` file. Keep those
files and the image folders together if you move the scan. Restored results
appear in the grid, and the app continues with unfinished pages and images.
On older scans, Image Squishy can reuse results from matching per-image
JSON files once it has rediscovered the images.

## WebP images

Image Squishy can open WebP files and generate lossy and lossless WebP
variants. Animated WebP is compressed as an animation. Website scans also
find WebP candidates in responsive image markup, including sources declared
with the `image/webp` media type.

Restart a saved scan to try the new recipes on its downloaded images. Start
from scratch to rediscover responsive WebP sources on pages the earlier scan
already visited.

## Compare images

**Grouped compression results** shows one row per image with its best
percentage reduction and a **Done** filter. Select a row to see that image’s
variants in **Compression results**. Choose **Show all** to return to all
images. Drag the divider between the tables to resize them. Each table title
shows the number of rows matching the current filters and the total row count.

Open a result to compare the original and compressed image. Drag the corner
of the popup to resize it or choose **Maximize**. Both images fit to their
panes at up to their native size. Use the zoom buttons or scroll over an
image to zoom, then move the pointer over either image to pan both. You can
also use the arrow keys while an image pane has keyboard focus.

## Copy the image save audit

Use **Save As…** in an image comparison to save the variant you want to use.
For a web image, the suggested name comes from the image URL. If the format
changed, the suggestion uses the new file extension.
The save marks all rows for that image as **Done**. For a website scan, the
mark is saved with the session.
Open **Audit list** in the app header and select **Copy audit list** to paste
the history into an AI prompt. Each line shows the UTC date and time, the
original image URL (or the original path for a local image), and the path you
saved the compressed image to.

The audit is stored as `image-save-audit.txt` in the app's data folder and is
available after you reopen Image Squishy. Choose **Clear audit list** to erase
the history and start a new list.

## Desktop settings

Use **Options** to edit settings, load a different properties file, or save a
new profile. The selected file applies to new jobs in the current session.
**Check tools** reloads the active file and checks the tool versions.

When running from source, the app looks for an optional `imagesquishy.properties`
file in the project root. Git ignores that file. These are the defaults.

```properties
magick.path=magick
ffmpeg.path=ffmpeg
ffmpeg.libraryPath=
scan.processImagesWhileScanning=true
scan.minimumImageBytes=50000
```

- Use a tool name if it is on your PATH, or enter its absolute path. Relative
  paths with a slash are resolved from the folder containing the properties file.
- `ffmpeg.libraryPath` is an optional fallback library folder for FFmpeg on macOS.
- Set `scan.processImagesWhileScanning=false` to wait until page discovery is
  finished before downloading and compressing images.
- `scan.minimumImageBytes` sets the website scan cutoff. The default is
  50,000 bytes. Set it to `0` to include images of any size and images whose
  servers omit the size.

The packaged macOS app stores `imagesquishy.properties` in its Application
Support folder. If the new file is missing, the app imports settings from an
existing `icompress.properties` profile. The packaged app also looks in the
former iCompress Application Support folder before using its bundled defaults.

## Optional command-line tool

`wiutils` is the terminal command for the project's compression tools. Install
it only if you want to run compression or scans from a terminal or script.
From the project root, run the following command.

```sh
npm install -g .
```

With ImageMagick and FFmpeg configured, use one of these commands.

```sh
wiutils -i photo.png
wiutils -p https://example.com/page
wiutils -x https://example.com/sitemap.xml
```

`-i` compresses a local image, `-p` scans one web page, and `-x` scans the pages
listed in an XML sitemap. The CLI can read tool paths from the project's
`imagesquishy.properties` file.

To remove the global command, run `npm uninstall -g web-image-utils`.
