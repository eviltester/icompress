const { app, BrowserWindow, dialog, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs').promises;
const { randomUUID } = require('crypto');
const { Worker } = require('worker_threads');
const Events = require('../src/logging/events');
const { saveDoneImage } = require('../src/persistence/scanSession');
const { refreshTools } = require('./toolSettings');

let win;
let activeJob;
let reviewSession;
let quitWhenScanStops = false;

function send(channel, payload) {
    if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) {
        win.webContents.send(channel, payload);
    }
}

function createWindow() {
    win = new BrowserWindow({
        width: 1120,
        height: 790,
        minWidth: 550,
        minHeight: 510,
        webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            nodeIntegration: true,
            enableRemoteModule: true,
            contextIsolation: false,
        },
    });

    win.on('closed', () => {
        win = undefined;
        if (!activeJob?.worker) {
            activeJob = undefined;
        } else if (activeJob.job.kind === 'compress') {
            const { worker } = activeJob;
            activeJob = undefined;
            worker.terminate();
        } else {
            interruptScan(activeJob, 'stopping');
        }
    });
    win.loadFile(path.join(__dirname, 'index.html'));
}

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', event => {
    if (activeJob?.worker && activeJob.job.kind !== 'compress') {
        event.preventDefault();
        quitWhenScanStops = true;
        interruptScan(activeJob, 'stopping');
    }
});

if (app.requestSingleInstanceLock()) {
    app.on('second-instance', () => {
        if (win?.isMinimized()) win.restore();
        if (win) win.focus();
        else if (app.isReady()) createWindow();
    });
    app.whenReady().then(() => {
        createWindow();
        app.on('activate', () => {
            if (BrowserWindow.getAllWindows().length === 0) createWindow();
        });
    });
} else {
    app.quit();
}

function generalProgress(message) {
    send('general-update', Events.newLogEvent(message));
}

function finish(message) {
    send('main:operation-finished', message);
}

function endJob(current, message) {
    if (activeJob !== current) return;
    activeJob = undefined;
    if (win === current.window) finish(message);
}

function runWorker(filename, job) {
    if (activeJob) {
        finish('Another job is still running.');
        return;
    }
    reviewSession = undefined;
    activeJob = { filename, job, window: win, attempt: 0 };
    launchWorker(activeJob);
}

async function launchWorker(current) {
    const attempt = ++current.attempt;
    current.phase = 'starting';
    let worker;
    try {
        const tools = current.tools || await refreshTools();
        if (activeJob !== current || current.phase !== 'starting' || attempt !== current.attempt) return;
        if (win !== current.window || win.isDestroyed()) return;
        current.tools = tools;
        send('main:tool-settings', tools);
        if (tools.error || tools.checks.magick?.error) {
            endJob(current, 'Check the ImageMagick settings before starting.');
            return;
        }

        worker = new Worker(path.join(__dirname, '../src/workers', current.filename), {
            workerData: { ...current.job, guiJob: current.job.kind, toolConfig: tools.config },
        });
        current.worker = worker;
        current.phase = 'running';
    } catch (error) {
        endJob(current, error.message);
        return;
    }

    let result;
    worker.on('message', message => {
        if (message.done || message.error) result = message.done || message.error;
        if (activeJob !== current || win !== current.window) return;
        if (message.progress) generalProgress(message.progress);
        if (message.scanSession) {
            current.job.manifest = message.scanSession.file;
            reviewSession = message.scanSession.file;
            send('main:scan-session', message.scanSession);
        }
        if (message.scanProgress) send('main:scan-progress', message.scanProgress);
        if (message.compressionResult) send('main:compression-result', message.compressionResult);
    });
    worker.on('error', error => {
        result = error.message;
    });
    worker.on('exit', code => {
        current.worker = undefined;
        if (current.phase === 'pausing' || current.phase === 'stopping') {
            finishInterruption(current);
        } else {
            endJob(current, result || `Worker exited before reporting completion (code ${code}).`);
        }
        if (quitWhenScanStops) app.quit();
    });
}

function finishInterruption(current) {
    if (activeJob !== current) return;
    if (current.phase === 'pausing' && win === current.window) {
        current.phase = 'paused';
        send('main:scan-paused');
    } else {
        endJob(current, 'Scan stopped.');
    }
}

function interruptScan(current, phase) {
    if (current.phase === 'stopping') return;
    const alreadyPausing = current.phase === 'pausing';
    current.phase = phase;
    if (current.worker) {
        if (!alreadyPausing) current.worker.postMessage('stop-scan');
    } else {
        finishInterruption(current);
    }
}

function scanFrom(event) {
    if (activeJob && activeJob.job.kind !== 'compress' && win === activeJob.window &&
        win.webContents === event.sender) {
        return activeJob;
    }
}

ipcMain.on('app:stop-scan', event => {
    const current = scanFrom(event);
    if (current) interruptScan(current, 'stopping');
});

ipcMain.on('app:pause-scan', event => {
    const current = scanFrom(event);
    if (current && ['starting', 'running'].includes(current.phase)) interruptScan(current, 'pausing');
});

ipcMain.on('app:restart-scan', event => {
    const current = scanFrom(event);
    if (current?.phase === 'paused') launchWorker(current);
});

ipcMain.handle('app:save-compressed-image', async (event, source) => {
    if (!win || event.sender !== win.webContents || typeof source !== 'string' || !path.isAbsolute(source)) {
        throw new Error('Select a compressed image first.');
    }
    const { canceled, filePath } = await dialog.showSaveDialog(win, {
        title: 'Save compressed image as',
        defaultPath: path.basename(source),
    });
    if (canceled || !filePath) return;
    if (path.resolve(filePath) === path.resolve(source)) return filePath;

    const temporary = path.join(path.dirname(filePath), `.image-squishy-${randomUUID()}.tmp`);
    try {
        await fs.copyFile(source, temporary);
        await fs.rename(temporary, filePath);
    } finally {
        await fs.rm(temporary, { force: true });
    }
    return filePath;
});

ipcMain.handle('app:compress-choose-input-file', async () => {
    const result = await dialog.showOpenDialog({
        properties: ['openFile'],
        title: 'Choose File to Compress',
    });
    if (!result.canceled) send('chosen-input-file', result.filePaths[0]);
});

ipcMain.handle('app:compress-choose-output-folder', async () => {
    const result = await dialog.showOpenDialog({
        properties: ['openDirectory', 'createDirectory', 'promptToCreate'],
        title: 'Choose Output Folder',
    });
    if (!result.canceled) send('chosen-output-folder', result.filePaths[0]);
});

ipcMain.handle('app:choose-scan-mode', async (event, folder) => {
    if (!win || event.sender !== win.webContents || activeJob || typeof folder !== 'string' ||
        !path.isAbsolute(folder)) return;
    const window = win;
    const entries = await fs.readdir(folder).catch(error => {
        if (error.code === 'ENOENT') return [];
        throw error;
    });
    if (win !== window || window.isDestroyed() || activeJob) return;
    if (!entries.length) return 'restart';

    const { response } = await dialog.showMessageBox(window, {
        type: 'question',
        title: 'Start website scan',
        message: 'This output folder already contains files.',
        detail: 'Restart session reuses saved work for this URL where available. Start from scratch creates a separate scan in this folder.',
        buttons: ['Restart session', 'Start from scratch', 'Cancel'],
        defaultId: 0,
        cancelId: 2,
        noLink: true,
    });
    return ['restart', 'fresh'][response];
});

ipcMain.handle('app:choose-scan-session', async (event, folder) => {
    if (!win || event.sender !== win.webContents || activeJob) return;
    const result = await dialog.showOpenDialog(win, {
        title: 'Open saved website scan',
        defaultPath: folder || undefined,
        properties: ['openFile'],
        filters: [{ name: 'Image Squishy scan', extensions: ['jsonl'] }],
    });
    if (!result.canceled) return result.filePaths[0];
});

ipcMain.handle('app:mark-scan-image-done', (event, file, url, done) => {
    if (!win || event.sender !== win.webContents || !reviewSession || file !== reviewSession ||
        typeof url !== 'string' || typeof done !== 'boolean') {
        throw new Error('The saved scan is no longer open.');
    }
    saveDoneImage(reviewSession, url, done);
});

function startCompression(inputFile, outputFolder) {
    if (typeof inputFile !== 'string' || !inputFile.trim()) {
        finish('Choose an input file to compress.');
        return;
    }
    runWorker('compress-worker.js', { kind: 'compress', inputFile, outputFolder });
}

ipcMain.on('app:compress-images-insitu', (event, inputFile) => startCompression(inputFile));
ipcMain.on('app:compress-images-to', (event, inputFile, outputFolder) => {
    if (typeof outputFolder !== 'string' || !outputFolder.trim()) {
        finish('Choose an output folder.');
        return;
    }
    startCompression(inputFile, outputFolder);
});

function startScan(kind, input, outputFolder, mode) {
    if (typeof outputFolder !== 'string' || !outputFolder.trim()) {
        finish('Choose an output folder.');
        return;
    }
    runWorker('scan-worker.js', { kind, input, outputFolder, mode });
}

ipcMain.on('app:process-page-to', (event, url, outputFolder, mode) => startScan('page', url, outputFolder, mode));
ipcMain.on('app:process-sitemap-to', (event, url, outputFolder, mode) => startScan('sitemap', url, outputFolder, mode));
ipcMain.on('app:resume-saved-scan', (event, manifest) => {
    if (!win || event.sender !== win.webContents || typeof manifest !== 'string' || !path.isAbsolute(manifest)) return;
    runWorker('scan-worker.js', { kind: 'sitemap', outputFolder: path.dirname(manifest), manifest });
});
