// https://nodejs.org/api/fs.html
const FS = require('fs');

// https://nodejs.org/api/url.html
const Url = require('url').URL;
const Path = require('path');

const ImageDetails = require("../domain/imageDetails");

/*
    Directory/File Management
 */


function createDirForUrlHostname(aUrl){
    return new Promise((resolve, reject) =>{
        const givenUrl = new Url(aUrl);
        createDir(givenUrl.hostname).
        then(success => resolve(givenUrl.hostname)).
        catch(err => reject(err));
    });
}

function createDir(dir) {
    return FS.promises.mkdir(dir, { recursive: true });
}

function combineIntoPath(...pathParts) {
    return Path.join(...pathParts);
}

function combineIntoUrlPath(...pathParts) {

    let combinedPath ="";
    let sep = "";
    for (let i=0; i<pathParts.length; i++) {
        var partToAdd = pathParts[i];
        if (partToAdd.trim().length > 0) {
            // remove any trailing slash
            if (partToAdd.endsWith("/") || partToAdd.endsWith("\\")) {
                partToAdd = partToAdd.substring(0, partToAdd.length - 1);
            }
            // remove any starting slash
            if (partToAdd.startsWith("/") || partToAdd.startsWith("\\")) {
                partToAdd = partToAdd.substring(1);
            }
            combinedPath = combinedPath + sep + partToAdd;
            sep = "/";

        }
    }
    return combinedPath;
}

function imageFilePath(image, root) {
    const page = new Url(image.getFoundOnPage());
    const directory = page.pathname.split('/').filter(Boolean).join('_') || '_root';
    const source = new Url(image.getSrc());
    const filename = source.pathname.split('/').pop();
    if (!filename) throw new Error(`Image URL has no filename: ${source.href}`);
    return combineIntoPath(root, directory, filename, filename);
}

async function createFolderStructureForImage(image, root, chooseFile = imageFilePath) {
    image.setState(ImageDetails.States.CREATING_FOLDERS);
    image.setRootFolder(root);

    const file = chooseFile(image, root);
    const fileDirPath = Path.dirname(file);
    await createDir(fileDirPath);
    image.setOriginalFileName(Path.basename(file));
    image.setFileDirPath(fileDirPath);
    image.setState(ImageDetails.States.FILE_SYSTEM_IS_READY);
    return image;
}

function outputImageJsonFile(image) {
    //https://nodejs.dev/learn/writing-files-with-nodejs
    try {
        const data = FS.writeFileSync(image.getFullFilePath() + ".json", JSON.stringify(image, null, 2));
        //file written successfully
    } catch (err) {
        console.error(err)
    }
}

function outputImageJsonFiles(imagesToOutput) {

    for(const image of imagesToOutput){
        outputImageJsonFile(image);
    }
}

module.exports ={
    createDir,
    imageFilePath,
    createFolderStructureForImage,
    outputImageJsonFile,
    outputImageJsonFiles,
    combineIntoPath,
    createDirForUrlHostname,
    combineIntoUrlPath
}
