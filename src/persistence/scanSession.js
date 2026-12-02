const fs = require('fs');
const path = require('path');
const { createHash, randomUUID } = require('crypto');
const { imageFilePath } = require('./imagePersistence');
const { applicableImageMagickRecipes } = require('../compression/recipes');

const digest = value => createHash('sha256').update(value).digest('hex');
const imageKey = (page, url) => JSON.stringify([page, url]);
const scanPrefix = 'image-squishy-scan-';
const extension = '.jsonl';

function sessionPath(folder, url, kind = 'sitemap', fresh = false) {
    const key = kind === 'page' ? 'page:' + url : url;
    const stem = scanPrefix + digest(key).slice(0, 16);
    if (fresh) {
        const stamp = new Date().toISOString().replace(/\D/g, '');
        return path.join(folder, stem + '-' + stamp + '-' + randomUUID().slice(0, 8) + extension);
    }

    let entries;
    try {
        entries = fs.readdirSync(folder, { withFileTypes: true });
    } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        entries = [];
    }
    const pattern = new RegExp('^' + stem + '-\\d{17}-[a-f0-9]{8}\\.jsonl$');
    const newer = entries.filter(entry => entry.isFile() && pattern.test(entry.name)).map(entry => entry.name).sort();
    return path.join(folder, newer.pop() || stem + extension);
}

function readFile(file) {
    try {
        return fs.readFileSync(file, 'utf8');
    } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        return undefined;
    }
}

function writeFile(file, contents) {
    const temporary = path.join(path.dirname(file), '.image-squishy-' + randomUUID() + '.tmp');
    try {
        fs.writeFileSync(temporary, contents, { flag: 'wx' });
        fs.renameSync(temporary, file);
    } finally {
        fs.rmSync(temporary, { force: true });
    }
}

function readDoneImages(file) {
    const images = JSON.parse(readFile(file + '.review.json') ?? '[]');
    if (!Array.isArray(images) || !images.every(image => typeof image === 'string')) {
        throw new Error('The saved review file must contain a list of image URLs.');
    }
    return images;
}

function saveDoneImage(file, url, done) {
    const images = new Set(readDoneImages(file));
    if (done) images.add(url);
    else images.delete(url);
    writeFile(file + '.review.json', JSON.stringify([...images], null, 2) + '\n');
}

function fileSize(file) {
    const info = fs.statSync(file, { throwIfNoEntry: false });
    return info?.isFile() && info.size > 0 ? info.size : undefined;
}

class ScanSession {
    constructor(file, header) {
        this.file = file;
        this.folder = path.dirname(file);
        this.header = header;
        const id = path.basename(file, extension).slice(scanPrefix.length);
        this.storageId = /^[a-f0-9]{16}$/.test(id) ? id : digest(path.basename(file)).slice(0, 16);
        this.pages = new Map();
        this.images = new Map();
    }

    static open(file) {
        const contents = readFile(file);
        if (contents === undefined) return undefined;
        try {
            const lastNewline = contents.lastIndexOf('\n');
            if (lastNewline < 0) throw new Error('The scan header is missing.');
            const complete = contents.slice(0, lastNewline + 1);
            const records = complete.trimEnd().split('\n');
            const header = JSON.parse(records[0]);
            if (!['page', 'sitemap'].includes(header.type) || header.version !== 1 ||
                typeof header.url !== 'string' || !Array.isArray(header.urls) || !header.settings) {
                throw new Error('Choose an Image Squishy scan file.');
            }
            const session = new ScanSession(file, header);
            for (let index = 1; index < records.length; index++) {
                session.apply(JSON.parse(records[index]));
            }
            if (complete.length !== contents.length) {
                fs.truncateSync(file, Buffer.byteLength(complete));
            }
            return session;
        } catch (error) {
            throw new Error('Could not open the saved scan. ' + error.message);
        }
    }

    static create(file, url, urls, settings, kind, reuseExisting) {
        const header = { type: kind, version: 1, url, urls, settings, reuseExisting };
        fs.mkdirSync(path.dirname(file), { recursive: true });
        writeFile(file, JSON.stringify(header) + '\n');
        return new ScanSession(file, header);
    }

    apply(record) {
        switch (record.type) {
            case 'page':
                this.pages.set(record.url, record.images);
                break;
            case 'original':
            case 'skipped':
                this.images.set(imageKey(record.page, record.url), { ...record, variants: new Map() });
                break;
            case 'variant':
                this.images.get(imageKey(record.page, record.url)).variants.set(record.recipe, record);
                break;
            default:
                throw new Error('Unknown scan record: ' + record.type);
        }
    }

    append(record) {
        if (this.error) throw this.error;
        try {
            fs.appendFileSync(this.file, JSON.stringify(record) + '\n');
            this.apply(record);
        } catch (error) {
            this.error = new Error('Could not save scan progress. ' + error.message);
            throw this.error;
        }
    }

    recordPage(url, images) {
        this.append({ type: 'page', url, images });
    }

    recordSkipped(image) {
        this.append({ type: 'skipped', page: image.getFoundOnPage(), url: image.getSrc() });
    }

    relative(file) {
        const relative = path.relative(this.folder, file);
        if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
            throw new Error('A saved image path is outside the scan output folder.');
        }
        return relative.split(path.sep).join('/');
    }

    resolve(file) {
        if (path.isAbsolute(file)) throw new Error('Expected a relative path in the saved scan.');
        const absolute = path.resolve(this.folder, file);
        this.relative(absolute);
        return absolute;
    }

    recordOriginal(image, file) {
        this.append({
            type: 'original', page: image.getFoundOnPage(), url: image.getSrc(), source: this.relative(file),
        });
    }

    recordVariant(result) {
        if (result.status === 'FAILED') return;
        this.append({
            type: 'variant', page: result.sourcePageUrl, url: result.sourceUrl,
            recipe: result.recipe, status: result.status, originalSize: result.originalSize,
            output: result.outputFile && this.relative(result.outputFile), outputSize: result.outputSize,
        });
    }

    planOriginal(image) {
        const key = imageKey(image.getFoundOnPage(), image.getSrc());
        const previous = this.images.get(key);
        if (previous?.source && previous.variants.size === 0) return this.resolve(previous.source);
        // Give a replacement original its own directory so old outputs cannot be reused for it.
        const folder = digest(previous ? key + randomUUID() : key).slice(0, 24);
        const sourceName = new URL(image.getSrc()).pathname.split('/').pop() || 'image';
        const safeName = sourceName.replace(/[<>:"/\\|?*]/g, '_').replace(/[. ]+$/, '') || 'image';
        const { name, ext } = path.parse(safeName);
        const prefix = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(safeName) ? '_' : '';
        const filename = prefix + name.slice(0, 100) + ext.slice(0, 16);
        const file = path.join(this.folder, 'image-squishy-scans', this.storageId, folder, filename);
        this.recordOriginal(image, file);
        return file;
    }

    restoreImage(image) {
        const key = imageKey(image.getFoundOnPage(), image.getSrc());
        if (this.header.reuseExisting !== false && !this.images.has(key)) this.importSidecar(image);
        const record = this.images.get(key);
        if (!record) return {};
        if (record.type === 'skipped') return { skipped: true };
        const source = this.resolve(record.source);
        const originalSize = fileSize(source);
        if (originalSize === undefined) return {};

        const variants = new Map();
        for (const result of record.variants.values()) {
            const outputFile = result.output && this.resolve(result.output);
            if (result.originalSize !== originalSize) continue;
            if (result.status !== 'DELETED' &&
                (!outputFile || fileSize(outputFile) !== result.outputSize)) continue;
            variants.set(result.recipe, {
                source, sourceUrl: record.url, sourcePageUrl: record.page, originalSize,
                recipe: result.recipe, status: result.status, outputFile, outputSize: result.outputSize, error: undefined,
            });
        }
        return { source, variants };
    }

    importSidecar(image) {
        let source;
        let sidecar;
        try {
            source = imageFilePath(image, this.folder);
            sidecar = JSON.parse(readFile(source + '.json') ?? 'null');
        } catch (error) {
            if (error.code && !['EINVAL', 'ENOTDIR', 'ENAMETOOLONG'].includes(error.code)) throw error;
            return;
        }
        if (!sidecar || sidecar.src !== image.getSrc() || sidecar.foundOnPage !== image.getFoundOnPage()) return;
        const originalSize = fileSize(source);
        if (originalSize === undefined || originalSize !== Number(sidecar.contentLength)) return;
        this.recordOriginal(image, source);
        const recipes = applicableImageMagickRecipes(source);
        for (const command of Array.isArray(sidecar.commands) ? sidecar.commands : []) {
            const details = command?.details;
            if (typeof details?.outputFileName !== 'string' || !['COMPRESSED', 'DELETED'].includes(details.status)) continue;
            const outputName = path.posix.basename(details.outputFileName.replace(/\\/g, '/'));
            const recipe = recipes.find(item => outputName.startsWith(item.name + '_'));
            if (!recipe) continue;
            const outputFile = path.join(path.dirname(source), outputName);
            if (details.status === 'COMPRESSED' && fileSize(outputFile) !== details.outputFileSize) continue;
            this.recordVariant({
                sourceUrl: image.getSrc(), sourcePageUrl: image.getFoundOnPage(), originalSize,
                outputFile, outputSize: details.outputFileSize, recipe: recipe.name, status: details.status,
            });
        }
    }
}

module.exports = { ScanSession, sessionPath, readDoneImages, saveDoneImage };
