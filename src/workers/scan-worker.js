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

async function run() {
    const { kind, input, outputFolder, toolConfig } = workerData;
    let url;
    try {
        url = new URL(input);
    } catch {
        throw new Error('Enter a valid HTTP or HTTPS URL.');
    }
    if (!['http:', 'https:'].includes(url.protocol)) {
        throw new Error('Enter an HTTP or HTTPS URL.');
    }

    let urls = [url.href];
    if (kind === 'sitemap') {
        try {
            await checkSitemapHeaders(url.href);
        } catch (error) {
            const detail = error.statusCode ? `HTTP ${error.statusCode} when fetching sitemap.`
                : `Could not reach the sitemap (${error.message}).`;
            throw new Error(detail + ' Check the URL.');
        }
        parentPort.postMessage({ sitemapVerified: true, scanProgress: 'Reading sitemap…' });
        const sitemap = new Sitemapper({ timeout: 30000 });
        const result = await sitemap.fetch(url.href);
        urls = [...new Set(result.sites)];
        if (urls.length === 0) throw new Error('The sitemap contained no page URLs.');
    }

    scanner = new Scanner(path.resolve(outputFolder), {
        download: false,
        compressffmpeg: false,
        compressmagick: false,
    }, (compressionResult) => parentPort.postMessage({ compressionResult }),
    (progress) => parentPort.postMessage({ progress }));

    for (const pageUrl of urls) scanner.addPageToScan(pageUrl);
    parentPort.postMessage({ scanProgress: report(scanner, urls.length) });
    scanner.startQueueProcessing({
        processImagesWhileScanning: toolConfig?.values?.['scan.processImagesWhileScanning'] !== 'false',
        minimumImageBytes: Number(toolConfig?.values?.[minimumImageBytesKey] ?? defaultMinimumImageBytes),
    });

    while (!signal.aborted && !scanner.queuesAreEmpty()) {
        await delay(150, undefined, { signal }).catch(error => {
            if (error.name !== 'AbortError') throw error;
        });
        if (!signal.aborted) parentPort.postMessage({ scanProgress: report(scanner, urls.length) });
    }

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

run().catch((error) => {
    parentPort.postMessage({ error: `Scan failed: ${error.message}` });
}).finally(() => {
    scanner?.stopQueueProcessing();
    parentPort.close();
});
