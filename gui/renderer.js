const agGrid = require('ag-grid-community');
const { ipcRenderer, shell } = require('electron');
const { basename, dirname } = require('path');
const { pathToFileURL } = require('url');
const { setupComparisonViewport } = require('./comparisonViewport');
const { applicableImageMagickRecipes, animatedGifRecipe, imageMagickOutputPath, gifIntermediatePath } =
    require('../src/compression/recipes');

const byId = id => document.getElementById(id);
const operationStatus = byId('operation-status');
const scanSummary = byId('scan-summary');
const scanTitle = byId('scan-title');
const stopButton = byId('stop-scan');
const pauseButton = byId('pause-scan');
const operationButtons = ['compresssinglefile', 'compresssinglefileTo', 'processitemap', 'processpageurl', 'resume-saved-scan']
    .map(byId);
const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const clock = new Intl.DateTimeFormat(undefined, {
    month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit',
});

let busy = false;
let checkingTools = false;
let choosingScanMode = false;
const resultRows = new Map();
const pendingResultIds = new Set();
const doneImages = new Set();
let resultFlushTimer;
let logSequence = 0;
let logRows = [];
let lastScanProgress;
let currentScan;
let reviewSession;
let previewOutput;
let deferredPreview;

function formatBytes(bytes) {
    if (!Number.isFinite(bytes)) return '—';
    if (bytes >= 1024 ** 2) return number.format(bytes / 1024 ** 2) + ' MB';
    if (bytes >= 1024) return number.format(bytes / 1024) + ' KB';
    return number.format(bytes) + ' B';
}

function updatePreview(source, result) {
    const output = result?.status === 'COMPRESSED' ? result.outputFile : undefined;
    byId('preview').hidden = !source && !output;
    byId('original-preview').hidden = !source;
    byId('compressed-preview').hidden = !output;
    byId('reveal-output').hidden = !output;
    if (source) byId('fileToCompress').src = pathToFileURL(source).href;
    else byId('fileToCompress').removeAttribute('src');
    if (output) {
        byId('compressedFile').src = pathToFileURL(output).href;
        byId('preview-caption').textContent = 'Compressed · ' + formatBytes(result.outputSize);
    } else {
        byId('compressedFile').removeAttribute('src');
    }
    previewOutput = output;
}

byId('reveal-output').onclick = () => {
    if (previewOutput) shell.showItemInFolder(previewOutput);
};

const comparisonDialog = byId('comparison-dialog');
const resetComparisonViewport = setupComparisonViewport(comparisonDialog);
const originalImage = byId('comparison-original');
const compressedImage = byId('comparison-output');
const comparisonUnavailable = byId('comparison-unavailable');
const comparisonImageUrl = byId('comparison-image-url');
const comparisonPageUrl = byId('comparison-page-url');
const saveCompressed = byId('save-compressed-image');
const comparisonSaveStatus = byId('comparison-save-status');
let comparisonResult;

function setComparisonSaveStatus(message) {
    comparisonSaveStatus.textContent = message;
    comparisonSaveStatus.hidden = !message;
}

saveCompressed.onclick = async () => {
    const selected = comparisonResult;
    if (selected?.status !== 'COMPRESSED' || !selected.outputFile) return;
    saveCompressed.disabled = true;
    setComparisonSaveStatus('');
    try {
        const destination = await ipcRenderer.invoke('app:save-compressed-image', selected.outputFile);
        if (comparisonResult === selected && destination) {
            setComparisonSaveStatus('Saved to ' + destination);
        }
    } catch (error) {
        if (comparisonResult === selected) {
            const message = error.message.replace(/^Error invoking remote method '[^']+': Error: /, '');
            setComparisonSaveStatus('Could not save the image. ' + message);
        }
    } finally {
        if (comparisonResult === selected) saveCompressed.disabled = false;
    }
};

function showWebLink(link, url) {
    link.removeAttribute('href');
    link.textContent = '';
    link.title = '';
    if (!url) return;
    try {
        const address = new URL(url);
        if (address.protocol !== 'https:' && address.protocol !== 'http:') return;
        link.href = address.href;
        link.textContent = url;
        link.title = url;
    } catch {
        // A local file result has no browser link.
    }
}

for (const link of [comparisonImageUrl, comparisonPageUrl]) {
    link.onclick = event => {
        event.preventDefault();
        if (link.hasAttribute('href')) {
            shell.openExternal(link.href).catch(error => {
                operationStatus.textContent = 'Could not open the browser: ' + error.message;
            });
        }
    };
}

function compareResult(result) {
    if (comparisonDialog.open) return;
    updatePreview(result.source, result);
    const hasOutput = result.status === 'COMPRESSED' && Boolean(result.outputFile);
    comparisonResult = result;
    saveCompressed.hidden = !hasOutput;
    saveCompressed.disabled = false;
    setComparisonSaveStatus('');
    byId('comparison-title').textContent = 'Compare ' + result.image;
    byId('comparison-original-size').textContent = formatBytes(result.originalSize);
    byId('comparison-output-size').textContent = hasOutput ? formatBytes(result.outputSize) : '';
    showWebLink(comparisonImageUrl, result.sourceUrl);
    showWebLink(comparisonPageUrl, result.sourcePageUrl);
    byId('comparison-sources').hidden = !comparisonImageUrl.hasAttribute('href') &&
        !comparisonPageUrl.hasAttribute('href');
    originalImage.src = pathToFileURL(result.source).href;
    compressedImage.hidden = !hasOutput;
    comparisonUnavailable.hidden = hasOutput;
    if (hasOutput) {
        compressedImage.src = pathToFileURL(result.outputFile).href;
    } else {
        comparisonUnavailable.textContent = result.status === 'DELETED'
            ? 'This variant saved no space.' : 'Compression failed.';
    }
    comparisonDialog.showModal();
    resetComparisonViewport();
}

comparisonDialog.addEventListener('close', () => {
    comparisonResult = undefined;
    originalImage.removeAttribute('src');
    compressedImage.removeAttribute('src');
});

const resultStatuses = {
    DELETED: 'Unchanged',
    COMPRESSED: 'Smaller',
    FAILED: 'Failed',
};
class StatusFilter {
    init({ filterChangedCallback }) {
        this.gui = document.createElement('div');
        this.gui.className = 'status-filter';
        this.gui.setAttribute('role', 'group');
        this.gui.setAttribute('aria-label', 'Filter by compression status');

        const addOption = (labelText, onChange) => {
            const label = document.createElement('label');
            const checkbox = document.createElement('input');
            checkbox.type = 'checkbox';
            checkbox.checked = true;
            checkbox.addEventListener('change', onChange);
            label.append(checkbox, labelText);
            this.gui.append(label);
            return checkbox;
        };
        this.all = addOption('Select all', () => {
            this.setModel(this.all.checked ? null : { values: [] });
            filterChangedCallback();
        });
        this.options = new Map(Object.entries(resultStatuses).map(([status, label]) => [
            status, addOption(label, () => {
                this.updateSelectAll();
                filterChangedCallback();
            }),
        ]));
    }

    getGui() {
        return this.gui;
    }

    isFilterActive() {
        return !this.all.checked;
    }

    doesFilterPass({ data }) {
        return this.options.get(data.status)?.checked === true;
    }

    getModel() {
        if (!this.isFilterActive()) return null;
        return { values: [...this.options.keys()].filter(status => this.options.get(status).checked) };
    }

    setModel(model) {
        for (const [status, checkbox] of this.options) {
            checkbox.checked = !model || model.values.includes(status);
        }
        this.updateSelectAll();
    }

    updateSelectAll() {
        const selected = [...this.options.values()].filter(checkbox => checkbox.checked).length;
        this.all.checked = selected === this.options.size;
        this.all.indeterminate = selected > 0 && !this.all.checked;
    }
}

function setImageDone(imageKey, done) {
    if (done) doneImages.add(imageKey);
    else doneImages.delete(imageKey);
    for (const [id, row] of resultRows) {
        if (row.imageKey !== imageKey) continue;
        resultRows.set(id, { ...row, done });
        pendingResultIds.add(id);
    }
    flushResults();
}

function renderDoneCell({ data }) {
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.className = 'result-done';
    checkbox.checked = data.done;
    checkbox.title = data.done ? 'Clear done for all variants' : 'Mark as done for all variants';
    checkbox.setAttribute('aria-label', checkbox.title + ' of ' + data.image);
    checkbox.onclick = async event => {
        event.stopPropagation();
        const done = checkbox.checked;
        const session = reviewSession;
        setImageDone(data.imageKey, done);
        if (!session) return;
        try {
            await ipcRenderer.invoke('app:mark-scan-image-done', session, data.imageKey, done);
        } catch (error) {
            if (session !== reviewSession || doneImages.has(data.imageKey) !== done) return;
            setImageDone(data.imageKey, !done);
            const message = error.message.replace(/^Error invoking remote method '[^']+': Error: /, '');
            operationStatus.textContent = 'Could not save review progress. ' + message;
            log(operationStatus.textContent);
        }
    };
    return checkbox;
}

const results = {
    columnDefs: [
        { field: 'image', headerName: 'Image', flex: 1.1, minWidth: 110, tooltipField: 'source' },
        {
            field: 'done', headerName: 'Done', width: 85, cellRenderer: renderDoneCell,
            filterValueGetter: ({ data }) => data.done ? 'Done' : 'Open',
        },
        { field: 'recipe', tooltipField: 'recipe', flex: 1.2, minWidth: 116 },
        {
            field: 'status', width: 96, tooltipField: 'error', filter: StatusFilter,
            valueFormatter: ({ value }) => resultStatuses[value] || value,
            cellClassRules: {
                'result-kept': ({ value }) => value === 'COMPRESSED',
                'result-skipped': ({ value }) => value === 'DELETED',
                'result-failed': ({ value }) => value === 'FAILED',
            },
        },
        {
            field: 'originalSize', headerName: 'Original size', width: 116,
            filter: 'agNumberColumnFilter', valueFormatter: ({ value }) => formatBytes(value),
        },
        {
            field: 'outputSize', headerName: 'Output', width: 92,
            filter: 'agNumberColumnFilter', valueFormatter: ({ value }) => formatBytes(value),
        },
        {
            field: 'saved', width: 88,
            filter: 'agNumberColumnFilter', valueFormatter: ({ value }) => formatBytes(value),
        },
        {
            field: 'reduction', headerName: '% reduction', width: 116,
            filter: 'agNumberColumnFilter',
            valueFormatter: ({ value }) => Number.isFinite(value) ? number.format(value) + '%' : '—',
        },
    ],
    defaultColDef: { sortable: true, resizable: true, filter: 'agTextColumnFilter' },
    suppressMenuHide: true,
    overlayNoRowsTemplate: '<span class="ag-overlay-no-rows-center">Results appear as each variant finishes.</span>',
    animateRows: false,
    rowData: [],
    rowSelection: 'single',
    getRowNodeId: row => row.id,
    rowHeight: 29,
    headerHeight: 31,
    onRowClicked: ({ data }) => compareResult(data),
    onCellKeyDown: ({ data, event, column }) => {
        if (!data || event.target?.tagName === 'INPUT') return;
        if (column.getColId() === 'done') {
            if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                setImageDone(data.imageKey, !data.done);
            }
        } else if (event.key === 'Enter') {
            compareResult(data);
        }
    },
};

const activity = {
    columnDefs: [
        {
            field: 'timestamp', headerName: 'Date and time', width: 158,
            sort: 'desc', sortable: true, sortingOrder: ['desc', 'asc'],
            valueFormatter: ({ value }) => clock.format(value),
            comparator: (a, b, rowA, rowB) => a - b || Number(rowA.data.id) - Number(rowB.data.id),
        },
        { field: 'message', headerName: 'Event', flex: 1, minWidth: 150, tooltipField: 'message' },
    ],
    defaultColDef: { resizable: true },
    overlayNoRowsTemplate: '<span class="ag-overlay-no-rows-center">Activity appears when a job starts.</span>',
    getRowNodeId: row => row.id,
    asyncTransactionWaitMillis: 120,
    rowData: [],
    rowHeight: 27,
    headerHeight: 30,
};

const resultsGrid = byId('imageGrid');
new agGrid.Grid(resultsGrid, results);
new agGrid.Grid(byId('logGrid'), activity);

// Draw virtual rows brought into view by scrolling before Chromium paints.
for (const viewport of resultsGrid.querySelectorAll('.ag-body-viewport, .ag-center-cols-viewport')) {
    viewport.addEventListener('scroll', () => results.api.flushAllAnimationFrames(), { passive: true });
}

function flushResults() {
    clearTimeout(resultFlushTimer);
    resultFlushTimer = undefined;
    if (!pendingResultIds.size) return;

    const add = [];
    const update = [];
    for (const id of pendingResultIds) {
        const row = resultRows.get(id);
        if (results.api.getRowNode(id)) update.push(row);
        else add.push(row);
    }
    pendingResultIds.clear();
    results.api.applyTransaction({ add, update });
    results.api.flushAllAnimationFrames();
    const count = resultRows.size;
    byId('result-count').textContent = count + (count === 1 ? ' variant' : ' variants');
}

const divider = byId('grid-divider');
const monitor = divider.parentElement;
let dragOffset;

function resizePanes(height) {
    const dividerHeight = divider.offsetHeight;
    const minimum = parseFloat(getComputedStyle(monitor).getPropertyValue('--pane-minimum'));
    const total = monitor.clientHeight;
    const pixels = Math.max(minimum, Math.min(total - dividerHeight - minimum, height));
    const percentage = (100 * pixels) / total;
    monitor.style.setProperty('--results-share', percentage + '%');
    divider.setAttribute('aria-valuenow', String(Math.round(percentage)));
}

divider.onpointerdown = event => {
    if (event.button !== 0 || dragOffset !== undefined) return;
    dragOffset = event.clientY - divider.getBoundingClientRect().top;
    divider.setPointerCapture(event.pointerId);
};

divider.onpointermove = event => {
    if (!divider.hasPointerCapture(event.pointerId)) return;
    resizePanes(event.clientY - monitor.getBoundingClientRect().top - dragOffset);
};

divider.onlostpointercapture = () => { dragOffset = undefined; };
divider.onkeydown = event => {
    const currentHeight = divider.getBoundingClientRect().top - monitor.getBoundingClientRect().top;
    const heights = {
        ArrowUp: currentHeight - 24,
        ArrowDown: currentHeight + 24,
        Home: 0,
        End: monitor.clientHeight,
    };
    if (!Object.prototype.hasOwnProperty.call(heights, event.key)) return;
    event.preventDefault();
    resizePanes(heights[event.key]);
};

function log(message, timestamp = Date.now()) {
    const row = { id: String(++logSequence), timestamp, message: String(message) };
    logRows.push(row);
    const remove = logRows.length > 250 ? [logRows.shift()] : [];
    activity.api.applyTransactionAsync({ add: [row], addIndex: 0, remove });
}

function setBusy(value) {
    busy = value;
    byId('spinner').hidden = !busy;
    updateOperationButtons();
}

function updateOperationButtons() {
    operationButtons.forEach(button => { button.disabled = busy || checkingTools || choosingScanMode; });
}

function startJob(channel, args, source, scanKind, restoring = false) {
    if (busy || checkingTools) return;
    flushResults();
    activity.api.flushAsyncTransactions();
    results.api.setRowData([]);
    activity.api.setRowData([]);
    logRows = [];
    resultRows.clear();
    doneImages.clear();
    reviewSession = undefined;
    deferredPreview = undefined;
    lastScanProgress = undefined;
    byId('result-count').textContent = '0 variants';
    updatePreview(source);
    const checkingSitemap = scanKind === 'sitemap';
    operationStatus.textContent = restoring ? 'Opening saved scan…'
        : checkingSitemap ? 'Checking sitemap…' : 'Starting…';
    setBusy(true);
    log(restoring || checkingSitemap ? operationStatus.textContent
        : source ? 'Compressing ' + basename(source) : 'Starting website scan');
    ipcRenderer.send(channel, ...args);
}

function selectedPath(id) {
    return byId(id).textContent;
}

function startCompression(useFolder) {
    if (busy) return;
    const source = selectedPath('inputfile');
    const folder = selectedPath('outputfolder');
    if (!source) {
        operationStatus.textContent = 'Choose an image to compress.';
        byId('chooseFileToCompress').focus();
        return;
    }
    if (useFolder && !folder) {
        operationStatus.textContent = 'Choose an output folder.';
        byId('chooseOutputFolder').focus();
        return;
    }
    if (useFolder) startJob('app:compress-images-to', [source, folder], source);
    else startJob('app:compress-images-insitu', [source], source);
}

function setScanView(scan) {
    const previous = currentScan;
    currentScan = scan;
    document.body.classList.toggle('scan-running', Boolean(scan));
    scanSummary.hidden = !scan;
    if (!scan) {
        if ([stopButton, pauseButton, document.body].includes(document.activeElement)) {
            previous?.button?.focus({ preventScroll: true });
        }
        return;
    }
    setPath('scan-source', scan.url);
    setPath('scan-output', scan.output);
    showRunningScan();
    stopButton.focus();
}

function showRunningScan() {
    currentScan.phase = 'running';
    scanTitle.textContent = currentScan.restoring ? 'Opening saved scan'
        : currentScan.kind === 'sitemap' ? 'Checking sitemap' : 'Scanning page';
    pauseButton.disabled = false;
    pauseButton.textContent = 'Pause';
    stopButton.disabled = false;
    stopButton.textContent = 'Stop scanning';
}

pauseButton.onclick = () => {
    if (currentScan?.phase === 'paused') {
        showRunningScan();
        byId('spinner').hidden = false;
        operationStatus.textContent = 'Resuming scan…';
        lastScanProgress = undefined;
        log('Resuming scan with the same settings.');
        ipcRenderer.send('app:restart-scan');
    } else if (currentScan?.phase === 'running') {
        currentScan.phase = 'pausing';
        pauseButton.disabled = true;
        pauseButton.textContent = 'Pausing…';
        operationStatus.textContent = 'Pausing scan…';
        ipcRenderer.send('app:pause-scan');
    }
};

stopButton.onclick = () => {
    if (!currentScan || stopButton.disabled) return;
    currentScan.phase = 'stopping';
    pauseButton.disabled = true;
    stopButton.disabled = true;
    stopButton.textContent = 'Stopping…';
    operationStatus.textContent = 'Stopping scan…';
    ipcRenderer.send('app:stop-scan');
};

ipcRenderer.on('main:scan-session', (_event, session) => {
    if (reviewSession !== session.file) {
        reviewSession = session.file;
        for (const url of session.doneImages) doneImages.add(url);
    }
    if (currentScan) {
        currentScan.kind = session.kind;
        currentScan.url = session.url;
        currentScan.restoring = false;
        setPath('scan-source', session.url);
        byId(session.kind === 'page' ? 'pageurl' : 'sitemapurl').value = session.url;
        if (currentScan.phase === 'running') scanTitle.textContent = 'Scanning ' + session.kind;
    }
});

ipcRenderer.on('main:scan-paused', () => {
    if (currentScan?.phase !== 'pausing') return;
    currentScan.phase = 'paused';
    byId('spinner').hidden = true;
    const message = 'Scan paused.';
    scanTitle.textContent = currentScan.kind ? 'Paused ' + currentScan.kind + ' scan' : 'Paused scan';
    operationStatus.textContent = message;
    log(message);
    flushResults();
    activity.api.flushAsyncTransactions();
    pauseButton.textContent = 'Resume scan';
    pauseButton.disabled = false;
    if (document.activeElement === document.body) pauseButton.focus({ preventScroll: true });
});

async function scan(event, kind, inputId) {
    event.preventDefault();
    if (busy || checkingTools || choosingScanMode) return;
    const output = selectedPath('outputfolder');
    if (!output) {
        operationStatus.textContent = 'Choose an output folder for the scan.';
        byId('chooseOutputFolder').focus();
        return;
    }
    const url = byId(inputId).value.trim();
    const button = event.submitter;
    let mode;
    choosingScanMode = true;
    updateOperationButtons();
    try {
        mode = await ipcRenderer.invoke('app:choose-scan-mode', output);
    } catch (error) {
        operationStatus.textContent = 'Could not check the output folder. ' + error.message;
    } finally {
        choosingScanMode = false;
        updateOperationButtons();
    }
    if (!mode || busy || checkingTools) return;
    startJob('app:process-' + kind + '-to', [url, output, mode], undefined, kind);
    setScanView({ kind, url, output, button });
}

byId('chooseFileToCompress').onclick = () => ipcRenderer.invoke('app:compress-choose-input-file');
byId('chooseOutputFolder').onclick = () => ipcRenderer.invoke('app:compress-choose-output-folder');
byId('compresssinglefileTo').onclick = () => startCompression(true);
byId('compresssinglefile').onclick = () => startCompression(false);
byId('page-form').onsubmit = event => scan(event, 'page', 'pageurl');
byId('sitemap-form').onsubmit = event => scan(event, 'sitemap', 'sitemapurl');
byId('resume-saved-scan').onclick = async () => {
    if (busy || checkingTools || choosingScanMode) return;
    try {
        const manifest = await ipcRenderer.invoke('app:choose-scan-session', selectedPath('outputfolder'));
        if (!manifest || busy || checkingTools) return;
        const output = dirname(manifest);
        setPath('outputfolder', output);
        startJob('app:resume-saved-scan', [manifest], undefined, undefined, true);
        setScanView({ url: '', output, button: byId('resume-saved-scan'), restoring: true });
    } catch (error) {
        operationStatus.textContent = 'Could not open the saved scan. ' + error.message;
    }
};

function setPath(id, value) {
    const element = byId(id);
    element.textContent = value;
    element.title = value;
}
ipcRenderer.on('chosen-input-file', (_event, source) => {
    setPath('inputfile', source);
    if (!busy) updatePreview(source);
});
ipcRenderer.on('chosen-output-folder', (_event, folder) => setPath('outputfolder', folder));

ipcRenderer.on('general-update', (_event, event) => log(event.msg ?? event, event.timestamp));
ipcRenderer.on('main:scan-progress', (_event, message) => {
    if (currentScan?.phase !== 'running') return;
    operationStatus.textContent = message;
    if (message !== lastScanProgress) {
        lastScanProgress = message;
        log(message);
    }
});
function displayFilename(result) {
    const name = basename(result.source);
    if (!result.sourceUrl) return name;
    try {
        return decodeURIComponent(name);
    } catch {
        return name;
    }
}

ipcRenderer.on('main:compression-result', (_event, result) => {
    const imageKey = result.sourceUrl || result.source;
    const id = JSON.stringify([result.source, result.sourceUrl ?? '', result.recipe]);
    let saved;
    if (result.status === 'DELETED') {
        saved = 0;
    } else if (result.status === 'COMPRESSED' && Number.isFinite(result.originalSize) &&
               Number.isFinite(result.outputSize)) {
        saved = result.originalSize - result.outputSize;
    }
    const row = {
        ...result,
        id,
        imageKey,
        done: doneImages.has(imageKey),
        image: displayFilename(result),
        saved,
        reduction: result.originalSize > 0 && saved !== undefined
            ? (100 * saved) / result.originalSize : undefined,
    };
    resultRows.set(id, row);
    pendingResultIds.add(id);
    resultFlushTimer ??= setTimeout(flushResults, 75);
    if (!previewOutput && result.status === 'COMPRESSED') {
        if (currentScan) deferredPreview ??= result;
        else updatePreview(result.source, result);
    }
});
ipcRenderer.on('main:operation-finished', (_event, message) => {
    operationStatus.textContent = message;
    log(message);
    flushResults();
    activity.api.flushAsyncTransactions();
    if (!previewOutput && deferredPreview) updatePreview(deferredPreview.source, deferredPreview);
    deferredPreview = undefined;
    setBusy(false);
    setScanView();
});

const tabs = [byId('compression-tab'), byId('options-tab'), byId('help-tab')];
function selectTab(selected) {
    tabs.forEach(tab => {
        const active = tab === selected;
        tab.setAttribute('aria-selected', String(active));
        tab.tabIndex = active ? 0 : -1;
        byId(tab.getAttribute('aria-controls')).hidden = !active;
    });
}
tabs.forEach((tab, index) => {
    tab.onclick = () => selectTab(tab);
    tab.onkeydown = event => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const direction = event.key === 'ArrowRight' ? 1 : -1;
        const next = event.key === 'Home' ? tabs[0] : event.key === 'End' ? tabs.at(-1)
            : tabs[(index + direction + tabs.length) % tabs.length];
        selectTab(next);
        next.focus();
    };
});

const helpInput = byId('help-input-format');
const helpRecipes = byId('help-recipes');
const helpGifWorkflow = byId('help-gif-workflow');

function exampleCommand(template, inputFile, outputFile) {
    return template.replace('${inputFileName}', JSON.stringify(inputFile))
        .replace('${outputFileName}', JSON.stringify(outputFile));
}

function showHelpRecipes() {
    const input = helpInput.value;
    const animated = input === 'animation.gif';
    const magickInput = animated ? gifIntermediatePath(input) : input;
    const ffmpegCommand = animated ? exampleCommand(animatedGifRecipe.template, input, magickInput) : '';
    helpGifWorkflow.hidden = !animated;
    helpGifWorkflow.textContent = animatedGifRecipe.description;
    helpRecipes.replaceChildren(...applicableImageMagickRecipes(magickInput).map(recipe => {
        const article = document.createElement('article');
        const heading = document.createElement('h3');
        heading.textContent = recipe.name;
        const description = document.createElement('p');
        description.textContent = recipe.description;

        const output = imageMagickOutputPath(recipe, 'compressed-' + input);
        const magickCommand = exampleCommand(recipe.template, magickInput, output);
        const pre = document.createElement('pre');
        const code = document.createElement('code');
        code.textContent = animated ? ffmpegCommand + ' &&\n' + magickCommand : magickCommand;
        pre.append(code);
        article.append(heading, description, pre);
        return article;
    }));
}

helpInput.addEventListener('change', showHelpRecipes);
showHelpRecipes();

const settingsFields = {
    'magick.path': byId('magick-path'),
    'ffmpeg.path': byId('ffmpeg-path'),
    'ffmpeg.libraryPath': byId('ffmpeg-library-path'),
    'scan.processImagesWhileScanning': byId('process-images-while-scanning'),
    'scan.minimumImageBytes': byId('minimum-image-bytes'),
};
const optionButtons = ['load-properties', 'default-properties', 'save-properties', 'save-properties-as', 'verify-tools']
    .map(byId);
const optionsMessage = byId('options-message');
let savedValues = {};

function showToolState(state, populateFields) {
    const problem = byId('config-error');
    problem.hidden = !state.error;
    problem.textContent = state.error || '';
    for (const [program, label] of [['magick', 'ImageMagick'], ['ffmpeg', 'FFmpeg']]) {
        const item = byId(program + '-check');
        const check = state.checks[program];
        item.dataset.state = check?.error ? 'error' : check?.version ? 'ok' : 'unknown';
        item.textContent = label + ' · ' + (check?.error || check?.version || 'Check unavailable');
    }
    if (populateFields) {
        savedValues = state.config.values;
        byId('properties-file').textContent = state.config.file;
        for (const [key, field] of Object.entries(settingsFields)) {
            if (field.type === 'checkbox') field.checked = savedValues[key] === 'true';
            else field.value = savedValues[key];
        }
    }
}

function draftValues() {
    return Object.fromEntries(Object.entries(settingsFields).map(([key, field]) => [
        key, field.type === 'checkbox' ? String(field.checked) : field.value,
    ]));
}

async function toolAction(channel, message, edits, keepDraft = false) {
    if (checkingTools) return;
    checkingTools = true;
    updateOperationButtons();
    optionButtons.forEach(button => { button.disabled = true; });
    Object.values(settingsFields).forEach(field => { field.disabled = true; });
    optionsMessage.textContent = 'Checking properties and tools…';
    optionsMessage.dataset.state = '';
    try {
        const state = await ipcRenderer.invoke(channel, edits);
        if (!state) {
            optionsMessage.textContent = '';
            return;
        }
        showToolState(state, !keepDraft);
        const failed = state.error || Object.values(state.checks).some(check => check.error);
        optionsMessage.dataset.state = failed ? 'error' : '';
        optionsMessage.textContent = state.error || (failed ? message + ' See the tool checks on the Compression tab.' : message);
    } catch (error) {
        optionsMessage.dataset.state = 'error';
        optionsMessage.textContent = error.message.replace(/^Error invoking remote method '[^']+': Error: /, '');
    } finally {
        checkingTools = false;
        updateOperationButtons();
        optionButtons.forEach(button => { button.disabled = false; });
        Object.values(settingsFields).forEach(field => { field.disabled = false; });
    }
}

function hasDraft() {
    return Object.entries(draftValues()).some(([key, value]) => value !== savedValues[key]);
}

byId('verify-tools').onclick = () => toolAction('tools:refresh', 'Tool check complete.', undefined, hasDraft());
byId('load-properties').onclick = () => toolAction('tools:load', 'Properties loaded.');
byId('default-properties').onclick = () => toolAction('tools:default', 'Default properties loaded.');
byId('tool-options').onsubmit = event => {
    event.preventDefault();
    toolAction('tools:save', 'Properties saved.', draftValues());
};
byId('save-properties-as').onclick = () => {
    if (byId('tool-options').reportValidity()) {
        toolAction('tools:save-as', 'Properties saved.', draftValues());
    }
};
ipcRenderer.on('main:tool-settings', (_event, state) => showToolState(state, !hasDraft()));

toolAction('tools:refresh', 'Startup checks complete.');
