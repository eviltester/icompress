const { parentPort, workerData } = require('worker_threads');
const { setTimeout: delay } = require('timers/promises');
const path = require('path');
const Sitemapper = require('sitemapper');
const { checkSitemapHeaders } = require('../http/httpWrapper');
const { Scanner } = require('../app/queueBasedScanner');
const { defaultMinimumImageBytes, minimumImageBytesKey } = require('../shell/toolConfig');
const { controller, signal } = require('../app/scanCancellation');
const { QueueNames: Page } = require('../queues/pageQueues');
const { QueueNames: Image } = require('../queues/imageQueues');
const { ScanSession, sessionPath, readDoneImages } = require('../persistence/scanSession');

let scanner;

parentPort.on('message', (message) => {
    if (message !== 'stop-scan' || signal.aborted) return;
    controller.abort();
    if (scanner) {
        scanner.stopQueueProcessing();
    } else {
        // Sitemap retrieval is still running. No output work has started.
        parentPort.postMessage({ done: 'Scan stopped.' });
        process.exit(0);
    }
});

function report(scanner, total) {
    const pages = scanner.getPageQManager().queues();
    const images = scanner.getImageQManager().queues();
    const scanned = pages.count(Page.SCANNED);
    const failedPages = pages.count(Page.ERROR_PROCESSING_PAGES);
    const compressed = images.count(Image.COMPRESSED_IMAGES);
    const skipped = images.count(Image.IMAGES_TO_IGNORE);
    const failedImages = images.count(Image.ERROR_PROCESSING_IMAGES);
    const downloading = images.count(Image.DOWNLOADING_IMAGES);
    const compressing = images.count(Image.COMPRESSING_IMAGES);
    const pending = images.count(Image.IMAGES_TO_SCAN) + images.count(Image.FETCHING_IMAGE_HEADERS)
        + images.count(Image.IMAGES_TO_PROCESS) + images.count(Image.IMAGES_TO_DOWNLOAD)
        + images.count(Image.IMAGES_TO_COMPRESS);
    return `Pages: ${scanned + failedPages}/${total} processed (${failedPages} failed). `
        + `Images: ${compressed} processed, ${downloading} downloading, ${compressing} compressing, ${pending} pending, ${skipped} skipped, ${failedImages} failed.`;
}

function scanUrl(input) {
    let url;
    try {
        url = new URL(input);
    } catch {
        throw new Error('Enter a valid HTTP or HTTPS URL.');
    }
    if (!['http:', 'https:'].includes(url.protocol)) {
        throw new Error('Enter an HTTP or HTTPS URL.');
    }
    return url.href;
}

async function sitemapPages(url) {
    try {
        await checkSitemapHeaders(url);
    } catch (error) {
        const detail = error.statusCode ? `HTTP ${error.statusCode} when fetching sitemap.`
            : `Could not reach the sitemap (${error.message}).`;
        throw new Error(detail + ' Check the URL.');
    }
    parentPort.postMessage({ scanProgress: 'Reading sitemap…' });
    const sitemap = new Sitemapper({ timeout: 30000 });
    const result = await sitemap.fetch(url);
    const urls = [...new Set(result.sites)];
    if (urls.length === 0) throw new Error('The sitemap contained no page URLs.');
    return urls;
}

async function openSession(root, settings, { kind, input, manifest, mode }) {
    if (manifest) {
        const saved = ScanSession.open(manifest);
        if (!saved) throw new Error('The saved scan could not be found.');
        return saved;
    }

    const url = scanUrl(input);
    const fresh = mode === 'fresh';
    const file = sessionPath(root, url, kind, fresh);
    if (!fresh) {
        const saved = ScanSession.open(file);
        if (saved) {
            if (saved.header.url !== url || saved.header.type !== kind) {
                throw new Error('The saved scan has a different source.');
            }
            return saved;
        }
    }
    const urls = kind === 'sitemap' ? await sitemapPages(url) : [url];
    return ScanSession.create(file, url, urls, settings, kind, !fresh);
}

async function run() {
    const { outputFolder, toolConfig } = workerData;
    const root = path.resolve(outputFolder);
    const settings = {
        processImagesWhileScanning: toolConfig?.values?.['scan.processImagesWhileScanning'] !== 'false',
        minimumImageBytes: Number(toolConfig?.values?.[minimumImageBytesKey] ?? defaultMinimumImageBytes),
    };
    const session = await openSession(root, settings, workerData);
    const { urls, url, type } = session.header;
    parentPort.postMessage({ scanSession: {
        file: session.file, url, kind: type, doneImages: readDoneImages(session.file),
    } });

    scanner = new Scanner(root, {
        download: false,
        compressffmpeg: false,
        compressmagick: false,
    }, (compressionResult) => parentPort.postMessage({ compressionResult }),
    (progress) => parentPort.postMessage({ progress }), session);

    for (const [index, pageUrl] of urls.entries()) {
        if (index > 0 && index % 100 === 0) await delay(0);
        if (signal.aborted) return;
        scanner.addPageToScan(pageUrl);
    }
    parentPort.postMessage({ scanProgress: report(scanner, urls.length) });
    scanner.startQueueProcessing(session.header.settings);

    while (!signal.aborted && !session.error && !scanner.queuesAreEmpty()) {
        await delay(150, undefined, { signal }).catch(error => {
            if (error.name !== 'AbortError') throw error;
        });
        if (!signal.aborted) parentPort.postMessage({ scanProgress: report(scanner, urls.length) });
    }
    if (session.error) throw session.error;

    if (signal.aborted) {
        while (scanner.hasActiveWork()) await delay(25);
        parentPort.postMessage({ done: 'Scan stopped. Completed results are still available.' });
        return;
    }
    const failedPage = scanner.getPageQManager().queues()
        .findFirstInQWhere(Page.ERROR_PROCESSING_PAGES, () => true);
    if (failedPage) {
        const error = failedPage.getErrorReport();
        parentPort.postMessage({ progress: error?.message || `Could not scan ${failedPage.getUrl()}` });
    }
    parentPort.postMessage({ done: `Scan finished. ${report(scanner, urls.length)}` });
}

run().catch(async (error) => {
    controller.abort();
    scanner?.stopQueueProcessing();
    while (scanner?.hasActiveWork()) await delay(25);
    parentPort.postMessage({ error: `Scan failed: ${error.message}` });
}).finally(() => {
    scanner?.stopQueueProcessing();
    parentPort.close();
});
