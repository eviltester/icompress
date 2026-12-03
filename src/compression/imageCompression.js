//ImageCompressWrapper

//https://nodejs.org/api/path.html
const Path = require('path');

// https://nodejs.org/api/fs.html
const FS = require('fs');

// https://www.npmjs.com/package/animated-gif-detector
const AnimatedGifDetector = require('animated-gif-detector');

const ImageDetails = require("../domain/imageDetails");
const ImageStates = ImageDetails.States;
const FFMPEG = require("../shell/ffmpegWrapper");
const ImageMagick = require("../shell/imageMagickWrapper");
const Persist = require("../persistence/imagePersistence");
const { checkCancelled } = require('../app/scanCancellation');
const { gifIntermediatePath } = require('./recipes');
const { webpKind } = require('./webp');

const Events = require("../logging/events");

// todo: in the future allow custom commands to be added for images

const IpcLogging = require('../app/IpcLoggerClient');

const ipcLogger = new IpcLogging.IpcLoggerClient("compress")
ipcLogger.connect();

function logMessage(message){
    //events.alertListeners(Events.newLogEvent(message));
    //console.log(message);
    ipcLogger.logMessage(Events.newLogEvent(message));
}

async function ffmpegCompress(image, inputFile, outputFile, forceCompress) {
    image.setState(ImageStates.COMPRESSING_VIA_FFMPEG);
    try {
        const result = await FFMPEG.compress(inputFile, outputFile, forceCompress);
        image.setState(ImageStates.COMPRESSED_VIA_FFMPEG);
        image.addCommand(result.command, result.commandDetails);
        return image;
    } catch (error) {
        image.setState(ImageStates.ERROR_FFMPEG_COMPRESS);
        image.addErrorReport(error);
        throw error;
    }
}

async function imageMagickCompress(image, inputFile, outputFile, forceCompress, onResult, cachedResults, webp) {
    image.setState(ImageStates.COMPRESSING_VIA_IMAGEMAGICK);
    let succeeded = false;
    for (const command of ImageMagick.applicableCommands(inputFile, webp)) {
        checkCancelled();
        const cached = cachedResults?.get(command.name);
        if (cached) {
            image.addCommand(command.template, {
                inputFileName: inputFile,
                outputFileName: cached.outputFile,
                outputFileSize: cached.outputSize,
                status: cached.status,
            });
            succeeded = true;
            continue;
        }
        let details;
        try {
            const result = await ImageMagick.compressUsingCommand(command, inputFile, outputFile, forceCompress);
            details = result.commandDetails;
            image.addCommand(result.command, details);
            succeeded = true;
        } catch (error) {
            checkCancelled();
            image.addErrorReport(error);
            details = { status: 'FAILED', error: error.message };
        }
        onResult?.({
            source: image.getFullFilePath(),
            sourceUrl: image.getFoundOnPage() ? image.getSrc() : undefined,
            sourcePageUrl: image.getFoundOnPage() || undefined,
            originalSize: image.getContentLength(),
            recipe: command.name,
            outputFile: details.outputFileName,
            outputSize: details.outputFileSize,
            status: details.status,
            error: details.error,
        });
    }
    if (!succeeded) {
        image.setState(ImageStates.ERROR_IMAGEMAGICK_COMPRESS);
        throw new Error(image.errorReport?.message || 'All compression variants failed.');
    }
    image.setState(ImageStates.COMPRESSED_VIA_IMAGEMAGICK);
    return image;
}

function compress(imageToCompress, forceCompressFfmpeg, forceCompressImageMagick, onResult, cachedResults){
    return compressTo(imageToCompress, undefined, forceCompressFfmpeg, forceCompressImageMagick, onResult, cachedResults);

}

async function compressTo(image, outputFolder, forceCompressFfmpeg, forceCompressImageMagick, onResult, cachedResults) {
    checkCancelled();
    const inputFile = Path.resolve(image.getFullFilePath());
    const input = Path.parse(inputFile);
    const destination = outputFolder == null ? input.dir : Path.resolve(outputFolder);
    await Persist.createDir(destination);

    const outputFile = Path.join(destination, 'compressed-' + image.getOriginalFileName());
    logMessage("Starting Compress " + inputFile);

    const data = await FS.promises.readFile(inputFile);
    checkCancelled();
    image.setContentLength(data.length);
    if (AnimatedGifDetector(data)) {
        const intermediate = gifIntermediatePath(inputFile, destination);
        await ffmpegCompress(image, inputFile, intermediate, forceCompressFfmpeg);
        return imageMagickCompress(image, intermediate, outputFile, forceCompressImageMagick, onResult, cachedResults);
    }
    return imageMagickCompress(image, inputFile, outputFile, forceCompressImageMagick, onResult, cachedResults, webpKind(data));
}

module.exports={
    ffmpeg: ffmpegCompress,
    imageMagick: imageMagickCompress,
    compress: compress,
    compressTo: compressTo,
}
