const { app, dialog, ipcMain } = require('electron');
const path = require('path');
const { constants, promises: fs } = require('fs');
const {
    configFileName, legacyConfigFileName, defaultConfigFile, parseConfig, loadConfig, saveConfig, verifyConfig,
} = require('../src/shell/toolConfig');

const filters = [{ name: 'Properties files', extensions: ['properties'] }];
const appDefaultFile = app.isPackaged
    ? path.join(app.getPath('userData'), configFileName)
    : defaultConfigFile;
const legacyDefaultFiles = [path.join(path.dirname(appDefaultFile), legacyConfigFileName)];
if (app.isPackaged) {
    legacyDefaultFiles.push(path.join(app.getPath('appData'), 'iCompress', legacyConfigFileName));
}
let activeFile = appDefaultFile;
let currentConfig = parseConfig(activeFile);

async function inspect(config) {
    return { config, checks: await verifyConfig(config) };
}

async function prepareDefaultFile(file) {
    if (file !== appDefaultFile) return;

    if (app.isPackaged) await fs.mkdir(path.dirname(file), { recursive: true });
    try {
        await fs.access(file);
        return;
    } catch (error) {
        if (error.code !== 'ENOENT') throw error;
    }
    for (const legacyFile of legacyDefaultFiles) {
        try {
            const previous = await loadConfig(legacyFile);
            await saveConfig(previous, file, previous.values, { exclusive: true });
            return;
        } catch (error) {
            if (error.code === 'EEXIST') return;
            if (error.code !== 'ENOENT') throw error;
        }
    }
    if (!app.isPackaged) return;
    try {
        await fs.copyFile(defaultConfigFile, file, constants.COPYFILE_EXCL);
        return;
    } catch (error) {
        if (error.code === 'EEXIST') return;
        if (error.code !== 'ENOENT') throw error;
    }
    try {
        await fs.writeFile(file, '', { flag: 'wx' });
    } catch (error) {
        if (error.code !== 'EEXIST') throw error;
    }
}

async function refreshTools() {
    const file = activeFile;
    try {
        await prepareDefaultFile(file);
        const state = await inspect(await loadConfig(file));
        if (activeFile === file) currentConfig = state.config;
        return state;
    } catch (error) {
        const config = parseConfig(file);
        if (activeFile === file) currentConfig = config;
        return { config, checks: {}, error: error.message };
    }
}

ipcMain.handle('tools:refresh', refreshTools);

ipcMain.handle('tools:default', () => {
    activeFile = appDefaultFile;
    return refreshTools();
});

ipcMain.handle('tools:load', async () => {
    const result = await dialog.showOpenDialog({
        title: 'Load Image Squishy properties',
        defaultPath: path.dirname(activeFile),
        properties: ['openFile'],
        filters,
    });
    if (result.canceled) return null;

    // A malformed file leaves the previous selection active.
    const state = await inspect(await loadConfig(result.filePaths[0]));
    activeFile = state.config.file;
    currentConfig = state.config;
    return state;
});

async function save(file, values) {
    const config = await saveConfig(currentConfig, file, values);
    activeFile = file;
    currentConfig = config;
    return inspect(config);
}

ipcMain.handle('tools:save', (_event, values) => save(activeFile, values));

ipcMain.handle('tools:save-as', async (_event, values) => {
    const result = await dialog.showSaveDialog({
        title: 'Save Image Squishy properties as',
        defaultPath: activeFile,
        filters,
    });
    if (result.canceled) return null;
    const file = path.extname(result.filePath) ? result.filePath : result.filePath + '.properties';
    if (file !== result.filePath) {
        const exists = await fs.lstat(file).then(() => true, error => {
            if (error.code !== 'ENOENT') throw error;
            return false;
        });
        if (exists) throw new Error('Choose the existing .properties file explicitly to replace it, or use a new name.');
    }
    return save(file, values);
});

module.exports = { refreshTools };
