// todo: we may not need queues, we may be able to rely on the state field in the image object put this behind an abstraction and test
// e.g. it could be queues.findFirstImageWithState(state) which knows which queue to look in for states,
// then when that works we could remove queues and have a central store and see if it makes a difference,
// if it didn't then queues would be renamed to images

const Queues = require("./qManager");
const ImageDetails = require("../domain/imageDetails.js");
const ImageHTTP = require("../http/imageHttp");
const ImageStates = ImageDetails.States;
const CompressImage = require("../compression/imageCompression");
const Persist = require("../persistence/imagePersistence");
const { signal } = require('../app/scanCancellation');
const path = require('path');
const { applicableImageMagickRecipes } = require('../compression/recipes');
const { readWebpKind } = require('../compression/webp');

function ImageQueueNamesEnum(){
    this.IMAGES_TO_SCAN = "IMAGES_TO_SCAN";
    this.FETCHING_IMAGE_HEADERS = "FETCHING_IMAGE_HEADERS";
    this.IMAGES_TO_PROCESS = "IMAGES_TO_PROCESS";   // found images, ready to evaluate if should download or not - possibly "DECIDE_DOWNLOAD_OR_NOT:
    this.IMAGES_TO_DOWNLOAD = "IMAGES_TO_DOWNLOAD"; // images which are big enough to process and download them
    this.DOWNLOADING_IMAGES = "DOWNLOADING_IMAGES"; // images we are currently downloading
    this.IMAGES_TO_COMPRESS = "IMAGES_TO_COMPRESS"; // images which we need to compress
    this.COMPRESSING_IMAGES = "COMPRESSING_IMAGES";
    this.IMAGES_TO_IGNORE = "IMAGES_TO_IGNORE"; // images which we will not process for some reason
    this.COMPRESSED_IMAGES = "COMPRESSED_IMAGES";
    this.ERROR_PROCESSING_IMAGES = "ERROR_PROCESSING_IMAGES";
}

const QueueNames = new ImageQueueNamesEnum();

class ImageQueueManager{

    constructor(forceActionsSettings, onResult, onFailure, session){
        const ImageQNames = Object.getOwnPropertyNames(QueueNames);
        this.imageQueues = new Queues.QManager(ImageQNames);
        this.forceactions = forceActionsSettings;
        this.onResult = onResult;
        this.onFailure = onFailure;
        this.session = session;
        this.cachedResults = new WeakMap();
    }

    queues(){
        return this.imageQueues;
    }

    allProcessingQueuesAreEmpty(){
        return this.imageQueues.allGivenQueuesAreEmpty([
            QueueNames.IMAGES_TO_SCAN,
            QueueNames.FETCHING_IMAGE_HEADERS,
            QueueNames.IMAGES_TO_DOWNLOAD,
            QueueNames.IMAGES_TO_PROCESS,
            QueueNames.IMAGES_TO_COMPRESS,
            QueueNames.DOWNLOADING_IMAGES,
            QueueNames.COMPRESSING_IMAGES
        ]);
    }

    outputImageJsonFiles() {
        Persist.outputImageJsonFiles(this.imageQueues.getItemsFromQueue(QueueNames.COMPRESSED_IMAGES));
    }

    queueImage(url, pageUrl) {
        const image = new ImageDetails.Image();
        image.setSrc(url);
        image.setFoundOnPageUrl(pageUrl);
        const saved = this.session?.restoreImage(image);
        if (saved?.skipped) {
            image.setState(ImageStates.IGNORED);
            this.imageQueues.addToQueue(image, QueueNames.IMAGES_TO_IGNORE);
        } else if (saved?.source) {
            image.setOriginalFileName(path.basename(saved.source));
            image.setFullFilePath(saved.source);
            image.setRootFolder(this.session.folder);
            image.setFileDirPath(path.dirname(saved.source));
            for (const result of saved.variants.values()) this.onResult?.(result);
            const recipes = applicableImageMagickRecipes(saved.source, readWebpKind(saved.source));
            if (recipes.every(recipe => saved.variants.has(recipe.name))) {
                image.setState(ImageStates.COMPRESSED_VIA_IMAGEMAGICK);
                this.imageQueues.addToQueue(image, QueueNames.COMPRESSED_IMAGES);
            } else {
                image.setState(ImageStates.READY_TO_COMPRESS);
                this.cachedResults.set(image, saved.variants);
                this.imageQueues.addToQueue(image, QueueNames.IMAGES_TO_COMPRESS);
            }
        } else {
            this.imageQueues.addToQueue(image, QueueNames.IMAGES_TO_SCAN);
        }
    }

    async fetchImageHeaders(image) {
        this.imageQueues.moveFromQToQ(image, QueueNames.IMAGES_TO_SCAN, QueueNames.FETCHING_IMAGE_HEADERS);
        try {
            await ImageHTTP.getImageHeaders(image);
            this.imageQueues.moveFromQToQ(image, QueueNames.FETCHING_IMAGE_HEADERS, QueueNames.IMAGES_TO_PROCESS);
        } catch (error) {
            this.recordFailure(image, QueueNames.FETCHING_IMAGE_HEADERS, ImageStates.ERROR_FETCHING_HEADERS, 'Image headers', error);
        }
    }

    startImageHeaderQueueProcessing(canFetchHeaders, everyMilliseconds) {
        this.imageHeadersInterval = setInterval(() => {
            if (!canFetchHeaders()) return;
            const capacity = 8 - this.imageQueues.count(QueueNames.FETCHING_IMAGE_HEADERS);
            for (let slot = 0; slot < capacity; slot++) {
                const image = this.imageQueues.findFirstInQWhere(QueueNames.IMAGES_TO_SCAN, () => true);
                if (!image) break;
                this.fetchImageHeaders(image);
            }
        }, everyMilliseconds);
    }

    recordFailure(image, queue, state, stage, error) {
        image.setState(state);
        image.addErrorReport(error);
        this.imageQueues.moveFromQToQ(image, queue, QueueNames.ERROR_PROCESSING_IMAGES);
        if (!signal?.aborted) {
            const detail = String(error?.message || error).split(/\r?\n/)[0];
            this.onFailure?.(`${stage} failed for ${image.getSrc()}: ${detail}`);
        }
    }

    addImageToCompressQueue(img){
        this.imageQueues.addToQueue(img, QueueNames.IMAGES_TO_PROCESS);
    }

    findFirstImageWithState = (state, qName) => {
        return this.imageQueues.findFirstInQWhere(
                                    qName,
                        (image) => {return image.getState()==state})
    }

    filterImagesAndAddToDownloadQueue(minimumBytes){

        const image = this.findFirstImageWithState(ImageStates.FETCHED_HEADERS, QueueNames.IMAGES_TO_PROCESS);
        if(image==null){
            return;
        }

        image.setState(ImageStates.SHOULD_DOWNLOAD_EVALUATION);

        if (minimumBytes === 0 || Number(image.getContentLength()) >= minimumBytes) {
            image.setState(ImageStates.WILL_DOWNLOAD);
            this.imageQueues.moveFromQToQ(image, QueueNames.IMAGES_TO_PROCESS, QueueNames.IMAGES_TO_DOWNLOAD);
        }else{
            this.session?.recordSkipped(image);
            image.setState(ImageStates.IGNORED);
            this.imageQueues.moveFromQToQ(image, QueueNames.IMAGES_TO_PROCESS, QueueNames.IMAGES_TO_IGNORE);
        }
    }

    async processCompressImagesQ(forceCompressFFmpeg, forceCompressMagick) {
        if (this.imageQueues.count(QueueNames.COMPRESSING_IMAGES) > 0) return;
        const image = this.findFirstImageWithState(ImageStates.READY_TO_COMPRESS, QueueNames.IMAGES_TO_COMPRESS);
        if (!image) return;

        image.setState(ImageStates.ABOUT_TO_COMPRESS);
        this.imageQueues.moveFromQToQ(image, QueueNames.IMAGES_TO_COMPRESS, QueueNames.COMPRESSING_IMAGES);
        try {
            await CompressImage.compress(image, forceCompressFFmpeg, forceCompressMagick || Boolean(this.session),
                result => {
                    this.session?.recordVariant(result);
                    this.onResult?.(result);
                }, this.cachedResults.get(image));
            Persist.outputImageJsonFile(image);
            this.imageQueues.moveFromQToQ(image, QueueNames.COMPRESSING_IMAGES, QueueNames.COMPRESSED_IMAGES);
        } catch (error) {
            if (signal?.aborted && image.commands.length) Persist.outputImageJsonFile(image);
            const state = image.getState() === ImageStates.ERROR_FFMPEG_COMPRESS
                ? ImageStates.ERROR_FFMPEG_COMPRESS : ImageStates.ERROR_IMAGEMAGICK_COMPRESS;
            this.recordFailure(image, QueueNames.COMPRESSING_IMAGES, state, 'Compression', error);
        }
    }

    async processDownloadImagesQ(forceDownload) {
        if (this.imageQueues.count(QueueNames.DOWNLOADING_IMAGES) > 0) return;
        const image = this.findFirstImageWithState(ImageStates.AWAITING_DOWNLOAD, QueueNames.IMAGES_TO_DOWNLOAD);
        if (!image) return;

        image.setState(ImageStates.ABOUT_TO_DOWNLOAD);
        this.imageQueues.moveFromQToQ(image, QueueNames.IMAGES_TO_DOWNLOAD, QueueNames.DOWNLOADING_IMAGES);
        try {
            await ImageHTTP.downloadImageFile(image, forceDownload);
            image.setState(ImageStates.READY_TO_COMPRESS);
            this.imageQueues.moveFromQToQ(image, QueueNames.DOWNLOADING_IMAGES, QueueNames.IMAGES_TO_COMPRESS);
        } catch (error) {
            this.recordFailure(image, QueueNames.DOWNLOADING_IMAGES, ImageStates.ERROR_DOWNLOADING, 'Download', error);
        }
    }

    async processQueueToCreateFolderStructure(rootFolder) {
        const image = this.findFirstImageWithState(ImageStates.WILL_DOWNLOAD, QueueNames.IMAGES_TO_DOWNLOAD);
        if (!image) return;

        try {
            const chooseFile = this.session && (item => this.session.planOriginal(item));
            await Persist.createFolderStructureForImage(image, rootFolder, chooseFile);
            image.setState(ImageStates.AWAITING_DOWNLOAD);
        } catch (error) {
            this.recordFailure(image, QueueNames.IMAGES_TO_DOWNLOAD, ImageStates.ERROR_CREATING_FOLDERS, 'Output folder', error);
        }
    }

    hasActiveWork() {
        return this.imageQueues.count(QueueNames.FETCHING_IMAGE_HEADERS) > 0
            || this.imageQueues.count(QueueNames.DOWNLOADING_IMAGES) > 0
            || this.imageQueues.count(QueueNames.COMPRESSING_IMAGES) > 0
            || Boolean(this.findFirstImageWithState(ImageStates.CREATING_FOLDERS, QueueNames.IMAGES_TO_DOWNLOAD));
    }

    startCreateFolderStructureQProcessing(rootFolder, everyMilliseconds){
        this.createFolderStructureQInterval = setInterval(()=>{
                                this.processQueueToCreateFolderStructure(rootFolder)
                                },everyMilliseconds);
    }

    stopCreateFolderStructureQProcessing(){
        clearInterval(this.createFolderStructureQInterval);
    }



    startCompressImageQProcessing(forceCompressFFmpeg, forceCompressImageMagick, everyMilliseconds){
        this.compressImagesQInterval =
            setInterval(()=>{
                this.processCompressImagesQ(
                    forceCompressFFmpeg,
                    forceCompressImageMagick)}
                ,everyMilliseconds);
    }

    stopCompressImageQProcessing(){
        clearInterval(this.compressImagesQInterval);
    }

    startFilterImagesQProcessing(minimumImageSize, everyMilliseconds){
        this.addImagesToDownloadQInterval =
                    setInterval(()=>{
                        this.filterImagesAndAddToDownloadQueue(minimumImageSize)
                    },everyMilliseconds);
    }

    stopFilterImagesQProcessing(){
        clearInterval(this.addImagesToDownloadQInterval);
    }

    startDownloadImageQProcessing(forceDownload, everyMilliseconds){
        this.downloadImagesQInterval = setInterval(()=>{
            this.processDownloadImagesQ(forceDownload)
        },everyMilliseconds);
    }

    stopDownloadImageQProcessing(){
        clearInterval(this.downloadImagesQInterval);
    }

    stopAllQueues(){
        clearInterval(this.imageHeadersInterval);
        this.stopCompressImageQProcessing();
        this.stopCreateFolderStructureQProcessing();
        this.stopDownloadImageQProcessing();
        this.stopFilterImagesQProcessing();
    }
}

module.exports = {
    QueueNames,
    ImageQueueManager
}
