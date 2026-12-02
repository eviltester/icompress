const Queues = require("./qManager");
const Page = require("../domain/page");
const { checkCancelled } = require('../app/scanCancellation');

function PageQueueNamesEnum(){
    this.READY_TO_SCAN = "READY_TO_SCAN";
    this.SCANNING = "SCANNING";
    this.SCANNED = "SCANNED";
    this.PAGES_TO_IGNORE = "PAGES_TO_IGNORE";
    this.ERROR_PROCESSING_PAGES = "ERROR_PROCESSING_PAGES";
}

const QueueNames = new PageQueueNamesEnum();


class PageQueueManager{

    constructor(){
        const PageQNames = Object.getOwnPropertyNames(QueueNames);
        this.pageQueues = new Queues.QManager(PageQNames);
    }

    queueUpThePageURL(url, scanned = false) {
        const page = new Page.Page(url);
        if (scanned) page.setState(Page.States.SCANNED);
        this.pageQueues.addToQueue(page, scanned ? QueueNames.SCANNED : QueueNames.READY_TO_SCAN);
    }

    async processPageQueueToScan(processImages) {
        if (this.pageQueues.count(QueueNames.SCANNING) > 0) return;
        const page = this.pageQueues.findFirstInQWhere(QueueNames.READY_TO_SCAN, () => true);
        if (!page) return;

        this.pageQueues.moveFromQToQ(page, QueueNames.READY_TO_SCAN, QueueNames.SCANNING);
        try {
            await page.getDom();
            page.setState(Page.States.SCANNING);
            const urls = page.getAllImageUrlsFromDom();
            checkCancelled();
            processImages(page.getUrl(), urls);
            page.setState(Page.States.SCANNED);
            this.pageQueues.moveFromQToQ(page, QueueNames.SCANNING, QueueNames.SCANNED);
        } catch (error) {
            page.setState(Page.States.IN_ERROR);
            this.pageQueues.moveFromQToQ(page, QueueNames.SCANNING, QueueNames.ERROR_PROCESSING_PAGES);
        }
    }

    allProcessingQueuesAreEmpty(){
        return this.pageQueues.allGivenQueuesAreEmpty([
                    QueueNames.READY_TO_SCAN,
                    QueueNames.SCANNING
                ]);
    }

    queues(){
        return this.pageQueues;
    }

    // storing it in the class will allow us to stopPageProcessingQueue
    startPageProcessingQueue(imageProcessingCallBack, everyMilliseconds) {
        this.pageProcessingQInterval = setInterval(()=>{
                                                this.processPageQueueToScan(imageProcessingCallBack)
                                            }
                                            ,everyMilliseconds
                                        );
    }

    stopPageProcessingQueue(){
        clearInterval(this.pageProcessingQInterval);
    }

    stopAllQueues(){
        this.stopPageProcessingQueue();
    }

}


module.exports = {
    QueueNames,
    PageQueueManager
}
