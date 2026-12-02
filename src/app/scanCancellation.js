const { workerData } = require('worker_threads');

const controller = ['page', 'sitemap'].includes(workerData?.guiJob) ? new AbortController() : undefined;
const signal = controller?.signal;

function checkCancelled() {
    if (signal?.aborted) {
        const error = new Error('Scan stopped.');
        error.name = 'AbortError';
        throw error;
    }
}

module.exports = { controller, signal, checkCancelled };
