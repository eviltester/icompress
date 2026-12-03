const path = require('path');

function imageExtension(extension) {
    const lower = extension.toLowerCase();
    if (['.jpeg', '.jpe', '.jfif'].includes(lower)) return '.jpg';
    if (lower === '.tif') return '.tiff';
    return lower;
}

function suggestedSaveFilename(outputFile, original) {
    const fallback = path.basename(outputFile);
    let url;
    try {
        url = new URL(original);
    } catch {
        return fallback;
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return fallback;

    let segment = url.pathname.split('/').pop();
    try {
        segment = decodeURIComponent(segment);
    } catch {
        // Keep literal percent escapes when the URL segment is not valid UTF-8.
    }
    const filename = segment.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '');
    if (!filename) return fallback;

    const { name, ext } = path.parse(filename);
    const outputExtension = path.extname(fallback);
    const extension = outputExtension && imageExtension(ext) !== imageExtension(outputExtension)
        ? outputExtension : ext;
    const prefix = /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(\.|$)/i.test(filename) ? '_' : '';
    return prefix + name + extension;
}

module.exports = { suggestedSaveFilename };
