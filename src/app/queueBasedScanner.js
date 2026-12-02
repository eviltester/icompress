const PageQueues = require("../queues/pageQueues");
const ImageQueues = require("../queues/imageQueues.js");
const { defaultMinimumImageBytes } = require('../shell/toolConfig');

class Scanner{

    constructor(rootFolder, forceActions, onResult, onFailure) {
        this.forceActions = forceActions;
        this.rootFolder=rootFolder;
        this.pageQManager = new PageQueues.PageQueueManager();
        this.imageQManager = new ImageQueues.ImageQueueManager(forceActions, onResult, onFailure);
    }

    addPageToScan(aUrl){
        this.pageQManager.queueUpThePageURL(aUrl);
    }


    queuesAreEmpty(){
        return (
            this.imageQManager.allProcessingQueuesAreEmpty()
            &&
            this.pageQManager.allProcessingQueuesAreEmpty()
        );

    }

    hasActiveWork() {
        return this.pageQManager.queues().count(PageQueues.QueueNames.SCANNING) > 0
            || this.imageQManager.hasActiveWork();
    }

    startQueueProcessing({ processImagesWhileScanning = true, minimumImageBytes = defaultMinimumImageBytes } = {}) {
        this.pageQManager.startPageProcessingQueue((imageUrl, pageUrl) => {
            this.imageQManager.queueImage(imageUrl, pageUrl);
        }, 100);

        const imageQueueInterval = 25;
        this.imageQManager.startImageHeaderQueueProcessing(() => {
            return processImagesWhileScanning || this.pageQManager.allProcessingQueuesAreEmpty();
        }, imageQueueInterval);
        this.imageQManager.startFilterImagesQProcessing(minimumImageBytes, imageQueueInterval);
        this.imageQManager.startCreateFolderStructureQProcessing(this.rootFolder, imageQueueInterval);
        this.imageQManager.startDownloadImageQProcessing(this.forceActions.download, imageQueueInterval);
        this.imageQManager.startCompressImageQProcessing(
            this.forceActions.compressffmpeg, this.forceActions.compressmagick, imageQueueInterval
        );
    }

    stopQueueProcessing(){
        this.imageQManager.stopAllQueues();
        this.pageQManager.stopAllQueues();
    }

    getPageQManager(){
        return this.pageQManager;
    }

    getImageQManager(){
        return this.imageQManager;
    }
}

module.exports = {
    Scanner
}