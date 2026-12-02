const fetch = require('isomorphic-fetch');
const { JSDOM } = require('jsdom');
const FS = require('fs');
const { randomUUID } = require('crypto');
const { pipeline } = require('stream/promises');
const { signal, checkCancelled } = require('../app/scanCancellation');
const { IpcLoggerClient } = require('../app/IpcLoggerClient');

const logger = new IpcLoggerClient('httpWrapper');
logger.connect();

function request(url, options) {
    checkCancelled();
    return fetch(url, { timeout: 30000, signal, ...options });
}

function requireOK(response, url) {
    if (response.ok) return response;
    response.body?.destroy();
    const error = new Error(`HTTP ${response.status} for ${url}`);
    error.statusCode = response.status;
    throw error;
}

async function fetchOK(url, options) {
    return requireOK(await request(url, options), url);
}

async function downloadFile(url, file, forceDownload = false) {
    if (!forceDownload) {
        const info = await FS.promises.stat(file).catch(error => {
            if (error.code !== 'ENOENT') throw error;
        });
        if (info?.isFile() && info.size > 0) return;
    }

    logger.logMessage(`Downloading ${url}`);
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(abort, 30000);
    const temporaryFile = `${file}.${randomUUID()}.download`;
    try {
        const response = await fetchOK(url, { signal: controller.signal });
        await pipeline(response.body, FS.createWriteStream(temporaryFile, { flags: 'wx' }));
        checkCancelled();
        await FS.promises.rename(temporaryFile, file);
    } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
        await FS.promises.rm(temporaryFile, { force: true });
    }
}

async function getDomFromUrl(url) {
    const response = await fetchOK(url);
    return new JSDOM(await response.text(), { url: response.url });
}

async function getHeaders(url) {
    return (await fetchOK(url, { method: 'HEAD' })).headers;
}

async function checkSitemapHeaders(url) {
    // Follow redirects with HEAD, including 303, which node-fetch would change to GET.
    let target = url;
    for (let redirects = 0; ; redirects++) {
        const response = await request(target, { method: 'HEAD', redirect: 'manual' });
        const location = response.headers.get('location');
        if (redirects === 10 || !location || ![301, 302, 303, 307, 308].includes(response.status)) {
            requireOK(response, target);
            return;
        }
        response.body?.destroy();
        target = new URL(location, target).href;
    }
}

module.exports = { downloadFile, getDomFromUrl, getHeaders, checkSitemapHeaders };
