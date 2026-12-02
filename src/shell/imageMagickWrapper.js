const Shell = require("./commandLineExec");
const FS = require('fs');
const {
    imageMagickRecipes: commands,
    applicableImageMagickRecipes: applicableCommands,
    imageMagickOutputPath,
} = require('../compression/recipes');

const IpcLogging = require('../app/IpcLoggerClient');

const ipcLogger = new IpcLogging.IpcLoggerClient("compress")
ipcLogger.connect();

function logMessage(message){
    ipcLogger.logMessage(message);
}



function imageMagickCompress(inputFileName, outputFileName, forceCompress){
    // use the default at postion 0
    return imageMagickCompressCommand(commands[0], inputFileName, outputFileName, forceCompress);
}

function imageMagickCompressCommand(command, inputFileName, outputFileName, forceCompress) {
    outputFileName = imageMagickOutputPath(command, outputFileName);

    const commandDetails = {inputFileName: inputFileName, outputFileName: outputFileName};

    return new Promise((resolve, reject)=>{
        FS.stat(inputFileName, (err, stats)=>{
            if(err){
                reject(err);
                return;
            }

            const originalFileSizeInBytes = stats.size;

            Shell.execIfForceOrNew(forceCompress, outputFileName, command.name, command.template, commandDetails).
            then((details)=>{
                    logMessage("file size test on " + outputFileName);
                    //delete if output length is greater than input
                    details.commandDetails.status="COMPRESSED";
                    // todo: add a compression amount and %age
                    if(details.commandDetails.outputFileSize >= originalFileSizeInBytes){
                        try{
                            FS.unlinkSync(outputFileName);
                            details.commandDetails.status = "DELETED";
                            logMessage("DELETED: " + details.commandDetails.outputFileSize +
                                " >= " + originalFileSizeInBytes + " - " + outputFileName)
                        }catch(err){
                            logMessage("Error deleting " + outputFileName);
                            throw(err);
                        }
                    }
                    resolve(details);
                }
            ).catch((error)=>{
                reject(error);
            })
        });
    })

}

module.exports={
    commands: commands,
    compressUsingCommand: imageMagickCompressCommand,
    compress: imageMagickCompress,
    applicableCommands : applicableCommands
}