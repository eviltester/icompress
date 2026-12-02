const Shell = require("./commandLineExec");
const { animatedGifRecipe } = require('../compression/recipes');

// This just wraps ffmpeg
// add config to experiment with the different attributes for compression e.g. fps values, scale and resize
// https://superuser.com/questions/556029/how-do-i-convert-a-video-to-gif-using-ffmpeg-with-reasonable-quality
function ffmpegCompress(inputFileName, outputFileName, forceCompress){

    const commandDetails = {inputFileName: inputFileName, outputFileName: outputFileName};

    return Shell.execIfForceOrNew(forceCompress, outputFileName, "ffmmpeg", animatedGifRecipe.template, commandDetails);
}

module.exports={
    compress: ffmpegCompress
}