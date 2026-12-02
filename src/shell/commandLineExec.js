const { exec, execFile, execFileSync } = require('child_process');
const FS = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const { signal, checkCancelled } = require('../app/scanCancellation');
const { workerData } = require('worker_threads');
const { readDefaultConfigSync, resolveTool } = require('./toolConfig');

const config = workerData?.toolConfig || readDefaultConfigSync();

const IpcLogging = require('../app/IpcLoggerClient');

const ipcLogger = new IpcLogging.IpcLoggerClient("compress")
ipcLogger.connect();

function logMessage(message){
    //events.alertListeners(Events.newLogEvent(message));
    //console.log(message);
    ipcLogger.logMessage(message);
}


function execPromise(command) {
    return new Promise(function(resolve, reject) {
        exec(command, (error, stdout, stderr) => {
            if (error) {
                reject(error);
            }
            resolve(stdout.trim());
        });
    });
}

function commandExists(command){
    try {
        const [program, ...args] = command.split(/\s+/);
        const { executable, env } = resolveTool(program, config);
        execFileSync(executable, args, { env, stdio: 'ignore', timeout: 5000 });
        return true;
    } catch {
        return false;
    }
}

function exitIfCliToolNotInstalled(toolName, detectionCommand, installLink){
    if(!commandExists(detectionCommand)){
        // events.alertListeners(Events.newLogEvent(`Could not detect ${toolName}. Please see ${installLink} for install instructions.`))
        logMessage(`Could not detect ${toolName}. Please see ${installLink} for install instructions.`)
        //console.log(`Could not detect ${toolName}. Please see ${installLink} for install instructions.`);
        process.exit(-1);
    }
};

function execParas(template, params) {
    checkCancelled();
    // Templates are defined by the app. Pass file paths as arguments without shell parsing.
    const tokens = template.match(/"[^"]*"|[^\s"]+/g);
    const [command, ...args] = tokens.map(token => token.replace(/^"(.*)"$/, '$1')
        .replace(/\$\{(\w+)\}/g, (_, key) => params[key]));
    const { executable, env } = resolveTool(command, config);
    logMessage([executable, ...args].join(' '));
    return new Promise((resolve, reject) => {
        const child = execFile(executable, args, { env, timeout: 120000 }, (error, stdout, stderr) => {
            signal?.removeEventListener('abort', kill);
            if (error) {
                logMessage("Error During Execution " + error);
                reject(stderr.trim() ? new Error(stderr.trim(), { cause: error }) : error);
                return;
            }
            const result = stdout.trim();
            if (result) logMessage(result);
            resolve(result);
        });
        const kill = () => child.kill('SIGKILL');
        signal?.addEventListener('abort', kill, { once: true });
    });
}

async function execIfForceOrNew(force, outputFileName,
                          commandName, commandLineTemplate, params){

    checkCancelled();
    if (!force && FS.existsSync(outputFileName)) {
        params.outputFileSize = (await FS.promises.stat(outputFileName)).size;
        logMessage(`FILE EXISTS: skipping ${commandName} compress for ${outputFileName}`);
        return { command: commandLineTemplate, commandDetails: params, execResult: '' };
    }

    const { dir, ext } = path.parse(outputFileName);
    const temporaryFile = path.join(dir, `.icompress-${randomUUID()}${ext}`);
    try {
        const result = await execParas(commandLineTemplate, { ...params, outputFileName: temporaryFile });
        const stats = await FS.promises.stat(temporaryFile);
        checkCancelled();
        await FS.promises.rename(temporaryFile, outputFileName);
        params.outputFileSize = stats.size;
        return { command: commandLineTemplate, commandDetails: params, execResult: result };
    } finally {
        await FS.promises.rm(temporaryFile, { force: true });
    }
}


module.exports = {
    execPromise,
    execParas,
    commandExists,
    exitIfCliToolNotInstalled,
    execIfForceOrNew
}