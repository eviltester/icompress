const { parentPort, workerData } = require('worker_threads');
const Events = require("../logging/events");

class IpcLoggerClient{

    constructor(clientId) {
        if (workerData && workerData.guiJob) return;
        const Ipc = require('node-ipc');
        this.ipc = new Ipc.IPCModule();
        this.ipc.config.id = clientId;
        this.ipc.config.retry= 1500;

    }

    connect(){
        const ipc=this.ipc;
        if (!ipc) return;
        ipc.connectTo(
            'world',
            function(){
                ipc.of.world.on(
                    'connect',
                    function(){
                        ipc.log('## connected to world ##', ipc.config.delay);
                        ipc.of.world.emit(
                            'app.message',
                            {
                                id      : ipc.config.id,
                                message : 'connect from ' + ipc.config.id
                            }
                        );
                    }
                );
                ipc.of.world.on(
                    'disconnect',
                    function(){
                        ipc.log('disconnected from world');
                    }
                );
                ipc.of.world.on(
                    'app.message',
                    function(data){
                        ipc.log('got a message from world : ', data);
                    }
                );
                ipc.of.world.on(
                    'kill.connection',
                    function(data){
                        ipc.log('world requested kill.connection');
                        ipc.disconnect('world');
                    }
                );
            });
    }

    close(){
        if (this.ipc) this.ipc.disconnect('world');
    }

    // when sending a message we can add whatever properties we want to it and they
    // will be received as properties on the data e.g. data.id, data.message, data.logMessage
    logMessage(message){
        const isLog = message && message.type === Events.EventType.LOG;
        const text = isLog ? (message.message || message.msg) : message;
        if (!this.ipc) {
            // Scans report aggregate progress independently of per-file logs.
            if (workerData.guiJob === 'compress') {
                parentPort.postMessage({ progress: String(text) });
            }
            return;
        }

        const aMsg =
            {
                id      : this.ipc.config.id,
                message : message
            }

        if (isLog) {
            aMsg.eventType = message.type;
            aMsg.event = message;
            aMsg.message = text;
        }

        // by default


        this.ipc.of.world.emit(
            'app.message',
            aMsg
        );
    }

}

module.exports = {
    IpcLoggerClient
}