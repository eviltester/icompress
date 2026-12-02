const { readFileSync } = require('fs');
const { readFile, writeFile, rename, link, rm, stat } = require('fs').promises;
const { randomUUID } = require('crypto');
const { execFile } = require('child_process');
const { promisify } = require('util');
const path = require('path');

const configFileName = 'imagesquishy.properties';
const legacyConfigFileName = 'icompress.properties';
const defaultConfigFile = path.resolve(__dirname, '../..', configFileName);
const legacyConfigFile = path.join(path.dirname(defaultConfigFile), legacyConfigFileName);
const imageProcessingKey = 'scan.processImagesWhileScanning';
const minimumImageBytesKey = 'scan.minimumImageBytes';
const defaultMinimumImageBytes = 50000;
const defaults = Object.freeze({
    'magick.path': 'magick',
    'ffmpeg.path': 'ffmpeg',
    'ffmpeg.libraryPath': '',
    [imageProcessingKey]: 'true',
    [minimumImageBytesKey]: String(defaultMinimumImageBytes),
});
const keys = Object.keys(defaults);
const run = promisify(execFile);

function validateSetting(key, value) {
    if (key === minimumImageBytesKey) {
        if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) {
            throw new Error('Minimum image size must be a non-negative whole number of bytes.');
        }
        return String(Number(value));
    }
    if (key !== imageProcessingKey) return value;
    const normalized = value.toLowerCase();
    if (normalized !== 'true' && normalized !== 'false') {
        throw new Error(`${imageProcessingKey} must be true or false.`);
    }
    return normalized;
}

function parseConfig(file, text = '') {
    const values = { ...defaults };
    for (const [index, raw] of text.split(/\r?\n/).entries()) {
        const line = raw.trim();
        if (!line || /^[#!]/.test(line)) continue;
        const separator = line.indexOf('=');
        const key = line.slice(0, separator).trim();
        if (separator < 1 || !key) {
            throw new Error(`Expected key=value in ${file} on line ${index + 1}.`);
        }
        if (keys.includes(key)) values[key] = validateSetting(key, line.slice(separator + 1).trim());
    }
    return { file, text, values };
}

function readDefaultConfigSync() {
    for (const file of [defaultConfigFile, legacyConfigFile]) {
        try {
            return parseConfig(file, readFileSync(file, 'utf8'));
        } catch (error) {
            if (error.code !== 'ENOENT') throw error;
        }
    }
    return parseConfig(defaultConfigFile);
}

async function loadConfig(file) {
    try {
        return parseConfig(file, await readFile(file, 'utf8'));
    } catch (error) {
        if (error.code === 'ENOENT' && file === defaultConfigFile) return parseConfig(file);
        throw error;
    }
}

function configPath(file, value) {
    return path.resolve(path.dirname(file), value);
}

function resolveTool(program, config) {
    const settings = config || readDefaultConfigSync();
    const configuredProgram = settings.values[`${program}.path`] || program;
    const executable = /[\\/]/.test(configuredProgram)
        ? configPath(settings.file, configuredProgram)
        : configuredProgram;

    const env = { ...process.env };
    if (program === 'magick') env.MAGICK_THREAD_LIMIT ||= '2';
    const libraryPath = settings.values['ffmpeg.libraryPath'];
    if (process.platform === 'darwin' && program === 'ffmpeg' && libraryPath) {
        env.DYLD_FALLBACK_LIBRARY_PATH = [
            configPath(settings.file, libraryPath),
            env.DYLD_FALLBACK_LIBRARY_PATH,
        ].filter(Boolean).join(path.delimiter);
    }
    return { executable, env };
}

async function saveConfig(current, file, edits, { exclusive = false } = {}) {
    const values = {};
    for (const key of keys) {
        const value = edits?.[key];
        if (typeof value !== 'string' || /[\r\n\0]/.test(value)) {
            throw new Error(`Enter a single path for ${key}.`);
        }
        const trimmed = validateSetting(key, value.trim());
        // Keep paths pointing to the same place when saving into another directory.
        const isPath = key === 'ffmpeg.libraryPath' || /[\\/]/.test(trimmed);
        values[key] = trimmed && file !== current.file && isPath
            ? configPath(current.file, trimmed)
            : trimmed;
    }

    const remaining = new Set(Object.keys(values));
    const lines = current.text ? current.text.trimEnd().split(/\r?\n/) : [];
    const updated = lines.map(line => {
        const match = line.match(/^\s*([^#!\s=]+)\s*=/);
        const key = match?.[1];
        if (!keys.includes(key)) return line;
        remaining.delete(key);
        return `${key}=${values[key]}`;
    });
    for (const key of remaining) updated.push(`${key}=${values[key]}`);
    const text = updated.join('\n') + '\n';
    const temporary = path.join(path.dirname(file), `.icompress-${randomUUID()}.tmp`);
    try {
        const mode = await stat(file).then(info => info.mode & 0o777, error => {
            if (error.code !== 'ENOENT') throw error;
            return 0o600;
        });
        await writeFile(temporary, text, { encoding: 'utf8', flag: 'wx', mode });
        if (exclusive) await link(temporary, file);
        else await rename(temporary, file);
    } finally {
        await rm(temporary, { force: true });
    }
    return parseConfig(file, text);
}

async function readVersion(program, config) {
    const tool = resolveTool(program, config);
    try {
        const { stdout, stderr } = await run(tool.executable, ['-version'], {
            env: tool.env, timeout: 5000, maxBuffer: 64 * 1024,
        });
        const output = stdout + '\n' + stderr;
        const expected = program === 'magick' ? /^Version:\s+ImageMagick\s+(\S+)/m : /^ffmpeg version\s+(\S+)/m;
        const version = output.match(expected)?.[1];
        if (!version) throw new Error('The version output was not recognised.');
        return version;
    } catch (error) {
        const detail = error.code === 'ENOENT' ? 'File or command not found.'
            : error.killed ? 'The version check timed out.'
            : error.stderr?.trim().split(/\r?\n/).slice(0, 2).join(' ') || error.message.split('\n')[0];
        throw new Error(`${tool.executable}: ${detail}`);
    }
}

async function verifyConfig(config) {
    const programs = ['magick', 'ffmpeg'];
    const checks = await Promise.allSettled(programs.map(program => readVersion(program, config)));
    const library = config.values['ffmpeg.libraryPath'];
    let libraryError;
    if (library && process.platform === 'darwin') {
        const location = configPath(config.file, library);
        try {
            if (!(await stat(location)).isDirectory()) {
                libraryError = `Library path is not a folder: ${location}`;
            }
        } catch (error) {
            libraryError = `Cannot access library folder ${location}: ${error.code || error.message}`;
        }
    }
    return Object.fromEntries(programs.map((program, index) => {
        const check = checks[index];
        const error = [program === 'ffmpeg' ? libraryError : undefined,
            check.status === 'rejected' ? check.reason.message : undefined].filter(Boolean).join(' ');
        return [program, error ? { error } : { version: check.value }];
    }));
}

module.exports = { configFileName, legacyConfigFileName, defaultConfigFile, defaultMinimumImageBytes, minimumImageBytesKey, parseConfig, loadConfig, readDefaultConfigSync, resolveTool, saveConfig, verifyConfig };
