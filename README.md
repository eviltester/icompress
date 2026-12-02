# Image Squishy

Image Squishy is a desktop app for compressing local images and finding images
to compress on a web page or across a sitemap. The **Help** tab explains the
compression recipes and shows their ImageMagick and FFmpeg commands.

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

Windows currently requires the source launch steps above, which are untested
on Windows. If the tools are outside your PATH, set the paths to `magick.exe`
and `ffmpeg.exe` in Options.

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
