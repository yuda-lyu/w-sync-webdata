import isEqual from 'lodash-es/isEqual.js'
import cloneData from 'wsemi/src/cloneData.mjs'
import genPm from 'wsemi/src/genPm.mjs'
import evem from 'wsemi/src/evem.mjs'
import haskey from 'wsemi/src/haskey.mjs'
import isbol from 'wsemi/src/isbol.mjs'
import isobj from 'wsemi/src/isobj.mjs'
import iseobj from 'wsemi/src/iseobj.mjs'
import isCallbackFun from 'wsemi/src/isCallbackFun.mjs'
import isWindow from 'wsemi/src/isWindow.mjs'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import getTrace from 'wsemi/src/getTrace.mjs'
import getDiag from 'wsemi/src/getDiag.mjs'
import genEmit from './genEmit.mjs'


/**
 * 瀏覽器端之資料同步器
 *
 * @class
 * @param {Object} instWConverClient 輸入通訊服務實體物件，可使用例如WConverhpClient等建立，須具emit、on、off(或removeListener)三個函數(含繼承而來者，故方法在原型上之類別實例亦可)，本同步器之函數將掛於其上並回傳同一物件；不具者若為有自有可列舉鍵之物件則拋錯，其餘(未給、{}、非物件等)提示後改用新建之EventEmitter
 * @param {Object} [opt={}] 輸入設定物件，預設{}。只讀其自有屬性且每鍵只讀一次；非一般物件(陣列、函數、類別實例等)時各鍵皆視為未給而取預設；opt.debug為true時對無效之值經wsemi之getOptReader輸出警告(opt.funLog給予時交給它，否則console.warn)
 * @param {Boolean} [opt.autoPollingTableTagsForActive=false] 輸入是否當使用者活躍時自動進行輪詢布林值，預設false
 * @param {Integer} [opt.pollingDelayTime=2000] 輸入輪詢強制延遲時間整數，單位ms，須為1至2147483647(計時器上限)之整數或其數字字串，其餘(含超過上限、Infinity、NaN、0、負數、小數、十六進位字串)視為未給而用預設，預設2000
 * @param {Integer} [opt.refreshTimeout=0] 輸入等待refreshTable與refreshTags事件回覆之上限時間整數，單位ms，須為0至2147483647(計時器上限)之整數或其數字字串，其餘(含超過上限、Infinity、NaN、負數、小數、十六進位字串)視為未給而用預設，預設0代表不限。自各該事件派發起計時，逾時僅結束該次等待並發出error事件，逾時後才回覆之資料仍會依序提交
 * @param {Boolean} [opt.logDetail=false] 輸入診斷輸出是否還原為遮罩後之完整細節，只有布林true才生效，預設false(只輸出固定標籤與安全摘要)
 * @param {Function} [opt.funLog=null] 輸入診斷輸出函數，格式為(label, safe, detail)=>{}，給予時診斷輸出只交給它而不寫console，label為固定標籤，safe為只含errType與errCode之摘要，detail為遮罩後之完整細節(含錯誤訊息、表名、時間戳與輸入值，供使用端遮罩或轉送)；其拋錯與回傳promise之reject皆被吞下，預設null。opt.debug為true時之選項警告亦交給它，形狀為(msg, { fn, reason, key })而無第三引數，msg為固定詞彙；兩者以第二引數有無reason分辨(診斷摘要只有errType、errCode)
 * @param {Function} [opt.onTrace=null] 輸入觀察回調函數，於內部計時器相關事件發生當下同步呼叫，傳入一個凍結之事件物件{ type, ... }，供測試以事件(而非等待時間)同步與診斷；type為'timeout'時為等待上限計時器到期(含target為'table'或'tags'，ms為refreshTimeout，target為'table'時另含tableName、timeTag〔傳入之時間戳之副本〕與reported，reported為是否因此發出error事件)，'delayStart'時為輪詢強制延遲開始(含ms為pollingDelayTime)，'delayEnd'時為輪詢強制延遲結束(含reason，'elapsed'為延遲時間到，'reset'為setTableTags提前結束，'cleared'為clearSync提前結束，後兩者於該函數呼叫期間同步發出)；回調不帶接收者呼叫，其拋錯與回傳值皆忽略，不影響同步器；clearSync之後不再呼叫，預設null
 * @returns {Object} 回傳前端資料同步物件，可監聽事件refreshTags、beforeUpdateTableTags、refreshState、refreshTable、getData、afterUpdateTableTags、error，可使用函數setTableTags、updateTableTags、pollingTableTags、clearSync。refreshTags與refreshTable事件之輸入物件帶有pm(回覆通道)，監聽器須為同步函數，並於每條路徑以pm.resolve回傳資料或以pm.reject回傳錯誤(非同步工作須自行catch後以pm回覆)；無監聽器、或監聽器於回覆前同步拋錯時，該pm由本套件以reject終結並視為該次失敗。某表取資料失敗時不推進其時間戳並發出error事件(內容為{msg,err,tableName,timeTag})，之後再收到同一時間戳時會重拉。同一表有多個請求時只提交序號較新之回應(時間戳不倒退)，只有最新之請求會報錯；同一時刻多則推播所產生之同表請求只派發最新者，已派發而被取代之請求其批次即結束等待，故該批次之afterUpdateTableTags可能早於該表資料送達。監聽器同步拋錯時轉為error事件通知，本套件自發之error若無監聽者則改經wsemi之getDiag輸出(預設為console.error，只含固定標籤與錯誤類型之安全摘要，不含錯誤訊息、表名、時間戳與輸入值；完整內容須以opt.logDetail或opt.funLog取得)，不會使行程崩潰；getData監聽器拋錯時該表時間戳已推進，不會因此重拉。表名不得為__proto__。同一事件物件只能建立一個本同步器，重建前須先呼叫clearSync
 * @example
 *
 * //前後端共用範例
 * import w from 'wsemi'
 * import WSyncWebdataServer from './src/WSyncWebdataServer.mjs'
 * import WSyncWebdataClient from './src/WSyncWebdataClient.mjs'
 *
 * let ms = []
 *
 * let ntg = 0
 * let genTag = () => {
 *     ntg++
 *     return `tag-${ntg}`
 * }
 *
 * //-------- 後端 ---------
 *
 * //EventEmitter, 模擬後端推播至前端
 * let ee = w.evem()
 *
 * //instWConverServer
 * let instWConverServer = w.evem()
 *
 * //wsds
 * let wsds = new WSyncWebdataServer(
 *     instWConverServer,
 *     {
 *         // fpTableTags: 'tableTags-sync-webdata.json',
 *         genTag,
 *     },
 * )
 *
 * //tableTagsSrv
 * let tableTagsSrv = {
 *     tabA: 'tag-0-a',
 *     tabB: 'tag-0-b',
 * }
 *
 * //initTableTags
 * wsds.initTableTags(tableTagsSrv)
 *
 * //readTableTags
 * console.log('server: nowTableTags', wsds.readTableTags())
 * ms.push({ 'server nowTableTags': JSON.stringify(wsds.readTableTags()) })
 *
 * //updateTableTag
 * setTimeout(() => {
 *     wsds.updateTableTag('tabA')
 *     ms.push({ 'server updateTableTag': 'tabA' })
 * }, 500)
 * setTimeout(() => {
 *     wsds.updateTableTag('tabB')
 *     ms.push({ 'server updateTableTag': 'tabB' })
 * }, 750)
 * setTimeout(() => {
 *     wsds.updateTableTag('tabA')
 *     ms.push({ 'server updateTableTag': 'tabA' })
 * }, 1000)
 *
 * //changeTableTags
 * wsds.on('changeTableTags', (nowTableTags) => {
 *     console.log('server: changeTableTags', nowTableTags)
 *
 *     //server push
 *     console.log('server: push')
 *     ms.push({ 'server changeTableTags': JSON.stringify(nowTableTags) })
 *     ee.emit('push', nowTableTags)
 *
 * })
 *
 * //error
 * wsds.on('error', (err) => {
 *     console.log('server: error', err)
 * })
 *
 * //getAPIData, 模擬後端提供API
 * let tabsCount = {
 *     tabA: 0,
 *     tabB: 0,
 * }
 * async function getAPIData(tableName) {
 *     ms.push({ 'server call getAPIData before': tableName })
 *     return new Promise((resolve, reject) => {
 *         setTimeout(() => {
 *             tabsCount[tableName] += 1
 *             ms.push({ 'server call getAPIData after': `table[${tableName}] = ${tabsCount[tableName]}` })
 *             resolve(`table[${tableName}] = ${tabsCount[tableName]}`)
 *         }, 100)
 *     })
 * }
 *
 * //-------- 前端 ---------
 *
 * //instWConverClient
 * let instWConverClient = w.evem()
 *
 * //wsdc
 * let wsdc = new WSyncWebdataClient(instWConverClient, {})
 *
 * //tableTagsCl
 * let tableTagsCl = {
 *     tabA: 'tag-0-a',
 *     tabB: 'tag-0-b',
 * }
 *
 * //setTableTags, 模擬前端將tableTags預先或有變更即儲存至localStorage, 啟動時有既有tableTags
 * wsdc.setTableTags(tableTagsCl)
 * ms.push({ 'clinet setTableTags': JSON.stringify(tableTagsCl) })
 *
 * //push, 模擬前端接收後端推播有變更tableTags
 * ee.on('push', (nowTableTags) => {
 *
 *     //updateTableTags
 *     wsdc.updateTableTags(nowTableTags)
 *     ms.push({ 'clinet updateTableTags': JSON.stringify(nowTableTags) })
 *
 * })
 *
 * //refreshState
 * wsdc.on('refreshState', (msg) => {
 *     console.log('client: refreshState needToRefresh', msg.needToRefresh)
 * })
 *
 * //refreshTable
 * wsdc.on('refreshTable', (input) => {
 *     // console.log('client: refreshTable', input)
 *
 *     //收到有變更tableTags, 模擬呼叫後端API
 *     console.log('client: getAPIData before: ' + input.tableName)
 *     ms.push({ 'clinet call getAPIData before': input.tableName })
 *     getAPIData(input.tableName)
 *         .then((data) => {
 *             console.log('client: getAPIData after: ' + data)
 *             ms.push({ 'clinet call getAPIData after': data })
 *             input.pm.resolve(data) //Use pm.resolve to retrieve the data, and pm.reject the message when get an error.
 *         })
 *         .catch((err) => {
 *             input.pm.reject(err)
 *         })
 *
 * })
 *
 * //getData
 * wsdc.on('getData', (data) => {
 *     console.log('client: getData', data)
 *     //前端取得數據
 * })
 *
 * //beforeUpdateTableTags, afterUpdateTableTags
 * wsdc.on('beforeUpdateTableTags', (msg) => {
 *     // console.log('client: beforeUpdateTableTags', msg)
 * })
 * wsdc.on('afterUpdateTableTags', (msg) => {
 *     // console.log('client: afterUpdateTableTags', msg)
 * })
 *
 * //error
 * wsdc.on('error', (err) => {
 *     console.log('client: error', err)
 * })
 *
 * setTimeout(() => {
 *     console.log('ms', ms)
 * }, 2000)
 *
 * // server: nowTableTags { tabA: 'tag-0-a', tabB: 'tag-0-b' }
 * // server: changeTableTags { tabA: 'tag-1', tabB: 'tag-0-b' }
 * // server: push
 * // client: refreshState needToRefresh true
 * // client: getAPIData before: tabA
 * // client: getAPIData after: table[tabA] = 1
 * // client: getData { tableName: 'tabA', timeTag: 'tag-1', data: 'table[tabA] = 1' }
 * // server: changeTableTags { tabA: 'tag-1', tabB: 'tag-2' }
 * // server: push
 * // client: refreshState needToRefresh true
 * // client: getAPIData before: tabB
 * // client: getAPIData after: table[tabB] = 1
 * // client: getData { tableName: 'tabB', timeTag: 'tag-2', data: 'table[tabB] = 1' }
 * // server: changeTableTags { tabA: 'tag-3', tabB: 'tag-2' }
 * // server: push
 * // client: refreshState needToRefresh true
 * // client: getAPIData before: tabA
 * // client: getAPIData after: table[tabA] = 2
 * // client: getData { tableName: 'tabA', timeTag: 'tag-3', data: 'table[tabA] = 2' }
 * // ms [
 * //   { 'server nowTableTags': '{"tabA":"tag-0-a","tabB":"tag-0-b"}' },
 * //   { 'clinet setTableTags': '{"tabA":"tag-0-a","tabB":"tag-0-b"}' },
 * //   { 'server updateTableTag': 'tabA' },
 * //   { 'server changeTableTags': '{"tabA":"tag-1","tabB":"tag-0-b"}' },
 * //   { 'clinet updateTableTags': '{"tabA":"tag-1","tabB":"tag-0-b"}' },
 * //   { 'clinet call getAPIData before': 'tabA' },
 * //   { 'server call getAPIData before': 'tabA' },
 * //   { 'server updateTableTag': 'tabB' },
 * //   { 'server call getAPIData after': 'table[tabA] = 1' },
 * //   { 'clinet call getAPIData after': 'table[tabA] = 1' },
 * //   { 'server changeTableTags': '{"tabA":"tag-1","tabB":"tag-2"}' },
 * //   { 'clinet updateTableTags': '{"tabA":"tag-1","tabB":"tag-2"}' },
 * //   { 'clinet call getAPIData before': 'tabB' },
 * //   { 'server call getAPIData before': 'tabB' },
 * //   { 'server updateTableTag': 'tabA' },
 * //   { 'server call getAPIData after': 'table[tabB] = 1' },
 * //   { 'clinet call getAPIData after': 'table[tabB] = 1' },
 * //   { 'server changeTableTags': '{"tabA":"tag-3","tabB":"tag-2"}' },
 * //   { 'clinet updateTableTags': '{"tabA":"tag-3","tabB":"tag-2"}' },
 * //   { 'clinet call getAPIData before': 'tabA' },
 * //   { 'server call getAPIData before': 'tabA' },
 * //   { 'server call getAPIData after': 'table[tabA] = 2' },
 * //   { 'clinet call getAPIData after': 'table[tabA] = 2' }
 * // ]
 *
 */
function WSyncWebdataClient(instWConverClient, opt = {}) {
    let nowTableTags = {}
    let isCleared = false
    let seq = 0 //取資料請求之序號, 遞增
    let latest = new Map() //各表最新一次之取資料請求
    let committed = new Map() //各表已提交之最大請求序號, 只提交序號更大之回應, 避免後發先至時時間戳倒退
    let epochTags = 0 //已套用之時間戳批次數, 供輪詢判斷其回覆是否過期
    let seqReset = 0 //最後一次重設時之請求序號, 序號不大於此者皆為重設前之請求, 一律失效
    let polling = null //進行中之輪詢, 結束、重設或釋放後為null或另一次輪詢, 各次輪詢據以判斷自己是否仍有效

    //rd, opt之讀取器(wsemi之getOptReader: 只讀自有屬性且每鍵只讀一次, 非一般物件之opt視為各鍵皆未給; opt.debug為true時對無效值輸出警告)
    let rd = getOptReader('w-sync-webdata WSyncWebdataClient', opt, {
        keys: ['autoPollingTableTagsForActive', 'pollingDelayTime', 'refreshTimeout', 'onTrace', 'logDetail'],
        known: ['autoPollingTableTagsForActive', 'pollingDelayTime', 'refreshTimeout', 'onTrace', 'logDetail', 'funLog'],
    })

    //diag, 診斷輸出一律經wsemi之getDiag(依opt.logDetail與opt.funLog; 預設只出固定標籤與安全摘要, 不直接呼叫console)
    let diag = getDiag({ logDetail: rd.read('logDetail'), funLog: rd.read('funLog') })

    //isEv, 事件物件須具emit、on與off(或removeListener)三個函數, 含繼承而來者(方法在原型上之類別實例亦可用)
    //  先以haskey判斷emit: 非物件, 以及in判斷即拋錯之Proxy, 於此即為否而不讀其屬性
    let isEv = haskey(instWConverClient, 'emit') &&
        isCallbackFun(instWConverClient.emit) &&
        isCallbackFun(instWConverClient.on) &&
        (isCallbackFun(instWConverClient.off) || isCallbackFun(instWConverClient.removeListener))

    //check, 不合者: 有效物件為誤傳而拋錯, 其餘(未給、{}、非物件等)改用新建之EventEmitter
    if (!isEv) {
        if (iseobj(instWConverClient)) {
            throw new Error(`instWConverClient is not an EventEmitter`)
        }
        diag('instWConverClient is not an effective object, and set instWConverClient to an EventEmitter')
        instWConverClient = evem()
    }

    //autoPollingTableTagsForActive, 若使用後端broadcast就不用自動輪循
    let autoPollingTableTagsForActive = rd('autoPollingTableTagsForActive', false, isbol, 'a boolean', 'false')

    //pollingDelayTime, 計時器上限為2147483647ms(超過者瀏覽器與Node.js皆改以約1ms觸發), 故以timer範圍判定; 無效取預設
    let pollingDelayTime = rd.int('pollingDelayTime', 2000, { use: 'timer', min: 1 }, 'an integer from 1 to 2147483647')

    //refreshTimeout, 同上, 範圍0至2147483647, 0代表不限; 預設不限, 取資料所需時間由使用端決定
    let refreshTimeout = rd.int('refreshTimeout', 0, { use: 'timer', min: 0 }, 'an integer from 0 to 2147483647')

    //trace, 觀察回調(opt.onTrace), 未給時為null
    let trace = getTrace({ onTrace: rd.read('onTrace') })

    //eeEmit, eeEmitPm, 監聽器之同步拋錯一律攔截轉為error事件, 帶pm之事件於無人接聽或監聽器拋錯時reject該pm
    let { emit: eeEmit, emitWhen: eeEmitWhen, emitPm: eeEmitPm, clear: clearEmit } = genEmit(instWConverClient, () => isCleared, diag)

    //endWaits, 結束各表進行中之等待, 使等待中之updateTableTags可結束; 其後各請求皆非該表最新者, 故不再派發亦不再報錯
    let endWaits = () => {
        let es = Array.from(latest.values())
        latest.clear()
        es.forEach((e) => {
            e.complete()
        })
    }

    //endPolling, 結束進行中之輪詢: 清除其計時器並結束其等待, 該次輪詢其後之回覆、失敗與逾時皆不作用; reason為提前結束強制延遲之原因
    let endPolling = (reason) => {
        let p = polling
        if (p === null) {
            return
        }
        polling = null
        clearTimeout(p.timer)
        if (p.isDelaying && trace) {
            trace('delayEnd', { reason })
        }
        p.wait.resolve()
    }

    /**
     * 直接設定(重設)各資料表時間資料，供啟動時還原既有時間戳使用。傳入之物件複製後才作為內部狀態，之後之更新不會修改該物件。先前updateTableTags所提出之取資料請求與已送出之輪詢全部失效：其回覆不提交、不發出getData事件亦不報錯，等待中之updateTableTags照常結束；已送出之輪詢於呼叫當下即結束(含其等待上限與強制延遲)，故隨即可再呼叫pollingTableTags
     *
     * @memberof WSyncWebdataClient
     * @param {Object} tableTags 輸入各資料表時間戳物件，未給(undefined、null)皆視同{}，其他非物件、或讀取其內容即拋錯者，則發出error事件且不作用
     * @example
     *
     * let tableTags = {...}
     * wsdc.setTableTags(tableTags)
     *
     */
    function setTableTags(tableTags = {}) {

        //check
        if (isCleared) {
            return
        }

        //check, null視同無既有時間戳, 其他非物件無法逐表比對
        if (tableTags === null) {
            tableTags = {}
        }
        if (!isobj(tableTags)) {
            eeEmit('error', {
                msg: 'invalid tableTags for setTableTags',
                err: tableTags,
            })
            return
        }

        //tt, 複製後才作為內部狀態, 與呼叫端所持之物件互不影響
        let tt = null
        try {
            tt = cloneData(tableTags)
        }
        catch (err) {
            eeEmit('error', {
                msg: 'invalid tableTags for setTableTags',
                err,
            })
            return
        }

        nowTableTags = tt

        //先前之取資料請求與已送出之輪詢全部失效, 否則其晚到之回覆會以舊時間戳覆蓋此次之設定
        committed.clear()
        seqReset = seq
        endWaits()

        //尚未送出之輪詢不結束: 其回覆不早於此次重設, 照常採用
        if (polling !== null && polling.isDispatched) {
            endPolling('reset')
        }

    }

    //refreshTable, 對指定表發出取資料請求, 回傳該表之等待結束時resolve之promise(恆不reject), 成敗各自以getData或error事件通知
    let refreshTable = (k, v) => {

        //entry
        seq++
        let entry = {
            seq,
            v,
            dispatched: false,
            completed: false,
            timer: null,
            wait: genPm(), //內部完成通道, 只resolve不reject
        }

        //complete, 結束本請求之等待, 可重複呼叫
        let complete = () => {
            if (entry.completed) {
                return
            }
            entry.completed = true
            if (entry.timer !== null) {
                clearTimeout(entry.timer)
                entry.timer = null
            }
            if (latest.get(k) === entry) {
                latest.delete(k)
            }
            entry.wait.resolve()
        }
        entry.complete = complete

        //prev, 同表之前一請求被本請求取代
        let prev = latest.get(k)
        latest.set(k, entry)
        if (prev) {
            if (prev.dispatched) {
                //已派發者結束其等待, 其結果晚到時仍依序號提交
                prev.complete()
            }
            else {
                //尚未派發者不再派發, 其等待改為跟隨本請求之結束(合併同一時刻之多則推播)
                entry.wait.then(prev.complete)
            }
        }

        //isLatest
        let isLatest = () => {
            return !isCleared && latest.get(k) === entry
        }

        //info, 交給外部之表名與時間戳, 時間戳為副本, 外部修改它不影響之後之提交
        let info = () => {
            return { tableName: k, timeTag: cloneData(v) }
        }

        //pm
        let pm = genPm()

        //emit事件, 外部事件on收到通知時打API去撈指定表數據, 外部由pm回傳成功取得數據或失敗
        eeEmitPm('refreshTable', { ...info(), pm }, {
            beforeDispatch: () => {

                //check, 已被同表較新之請求取代者不派發
                if (latest.get(k) !== entry) {
                    return false
                }
                entry.dispatched = true

                //refreshTimeout, 可選之等待上限, 逾時僅結束等待並通報, 晚到之資料仍依序號提交
                if (refreshTimeout > 0) {
                    entry.timer = setTimeout(() => {
                        entry.timer = null
                        let isReport = isLatest() && !isEqual(nowTableTags[k], v)
                        if (trace && !isCleared) {
                            trace('timeout', { target: 'table', ...info(), ms: refreshTimeout, reported: isReport })
                        }
                        if (isReport) {

                            //派發前(含於觀察回調內)時間戳已被重設者不派發, 同getData
                            eeEmitWhen(() => entry.seq > seqReset, 'error', {
                                msg: 'can not get table data: ' + k,
                                err: new Error(`refreshTable timeout[${refreshTimeout}ms]`),
                                ...info(),
                            })
                        }
                        complete()
                    }, refreshTimeout)
                }

                return true
            },
        })

        //wait
        pm
            .then((data) => {

                //check
                if (isCleared) {
                    return
                }

                //check, 序號大於已提交者才提交, 重設後該表尚無提交者則須大於重設時之序號
                if (entry.seq <= (committed.get(k) || seqReset)) {
                    return
                }
                committed.set(k, entry.seq)

                //save
                nowTableTags[k] = v

                //emit, 外部事件on可收到API回傳之數據; 派發前(1ms)時間戳已被重設者不派發
                eeEmitWhen(() => entry.seq > seqReset, 'getData', { ...info(), data })

            }, (err) => {

                //check, 只有該表最新之請求報錯, 且該時間戳尚未由其他請求提交
                if (!isLatest() || isEqual(nowTableTags[k], v)) {
                    return
                }

                //emit, 不推進時間戳, 之後再收到同一時間戳時會重拉
                eeEmit('error', {
                    msg: 'can not get table data: ' + k,
                    err,
                    ...info(),
                })

            })
            .catch((err) => {

                //結算過程之非預期錯誤(例如setTableTags傳入之物件其原型上該表名為唯讀而無法寫入)
                eeEmit('error', {
                    msg: 'can not save table data: ' + k,
                    err,
                    ...info(),
                })

            })
            .then(() => {
                complete()
            })

        return entry.wait
    }

    /**
     * 主動更新指定資料表之時間戳，當有新的資料表時間戳資料時調用此函數進行更新，回傳之promise恆resolve，各表之成敗以getData或error事件通知。時間戳與原有者之值不相等之表才取資料；內容相同之物件、陣列與Date視為相等，NaN與NaN亦同，型別不同者(例如1與'1')視為不相等
     *
     * @memberof WSyncWebdataClient
     * @param {Object} tableTags 輸入各資料表時間戳物件，未給(undefined、null)皆代表無時間戳可更新(不取任何表，beforeUpdateTableTags等事件照發)，其他非物件則發出error事件且不作用
     * @example
     *
     * let tableTags = {...}
     * wsdc.updateTableTags(tableTags)
     *
     */
    async function updateTableTags(tableTags = {}) {

        //check
        if (isCleared) {
            return
        }

        try {

            //check, null維持既有行為(不迭代); 其餘非物件逐鍵比對時會把字元或索引當表名, 故不處理
            if (tableTags !== null && !isobj(tableTags)) {
                eeEmit('error', {
                    msg: 'invalid tableTags',
                    err: tableTags,
                })
                return
            }

            //tt, 入口快照, 判斷、請求與事件皆以此為準, 不受呼叫端於批次期間修改所傳物件之影響
            let tt = cloneData(tableTags)

            //epochTags
            epochTags++

            let pms = []

            //emit
            eeEmit('beforeUpdateTableTags', {
                oldTableTags: cloneData(nowTableTags),
                newTableTags: cloneData(tt),
            })

            //kvs, 各表名與其時間戳; 以Object.entries走訪, 不用lodash之each(有名為length之表且時間戳為非負整數時, 會被當成類陣列而改以索引走訪)
            let kvs = tt === null ? [] : Object.entries(tt)

            //needToRefresh, 有任一表與原有更新時間戳不同
            let needToRefresh = kvs.some(([k, v]) => !isEqual(nowTableTags[k], v))

            //emit,
            eeEmit('refreshState', {
                needToRefresh,
                oldTableTags: cloneData(nowTableTags),
                newTableTags: cloneData(tt),
            })

            //確認各tags的時間戳
            kvs.forEach(([k, v]) => {

                //原有更新時間戳
                let vv = nowTableTags[k]

                //check
                if (!isEqual(vv, v)) {

                    //refreshTable
                    pms.push(refreshTable(k, v))

                }
                else {

                    //目標為已提交之時間戳時, 進行中之其他時間戳請求失效(不得提交)並結束其等待
                    let e = latest.get(k)
                    if (e && !isEqual(e.v, v)) {
                        committed.set(k, seq)
                        e.complete()
                    }

                }

            })

            //Promise.all, 各表之等待恆resolve, 故批次不會reject且afterUpdateTableTags必定發出
            await Promise.all(pms)

            //emit
            eeEmit('afterUpdateTableTags', {
                oldTableTags: cloneData(nowTableTags),
                newTableTags: cloneData(tt),
            })

        }
        catch (err) {

            //emit
            eeEmit('error', {
                msg: 'updateTableTags catch',
                err,
            })

        }

    }

    /**
     * 主動觸發輪詢更新各資料表之時間戳，回傳之promise恆resolve。輪詢中重複呼叫時直接返回；等待期間若已有其他時間戳被套用，本次回覆可能較舊而捨棄；送出後由setTableTags重設者，本次輪詢當下即結束，其後之回覆、失敗與逾時皆不作用亦不報錯
     *
     * @memberof WSyncWebdataClient
     * @example
     *
     * wsdc.pollingTableTags()
     *
     */
    async function pollingTableTags() {

        //check
        if (polling !== null || isCleared) {
            return
        }

        //me, 本次輪詢
        let me = {
            isDispatched: false, //refreshTags是否已送出
            isDelaying: false, //是否於強制延遲中
            timer: null, //目前階段之計時器: 等待上限或強制延遲
            wait: genPm(), //目前階段之內部完成通道, 只resolve不reject
        }
        polling = me

        try {

            //ep, 本次輪詢開始時之批次數
            let ep = epochTags

            //pm
            let pm = genPm()

            //emit, 外部事件on收到通知時打API去撈各資料表時間戳, 需通過pm回傳成功取得數據或失敗
            eeEmitPm('refreshTags', { pm }, {
                beforeDispatch: () => {
                    me.isDispatched = true

                    //refreshTimeout, 可選之等待上限, 自派發起計時: 於派發前即計時者, 上限極短時會先於監聽器被呼叫而逾時
                    if (refreshTimeout > 0) {
                        me.timer = setTimeout(() => {
                            if (trace) {
                                trace('timeout', { target: 'tags', ms: refreshTimeout })
                            }
                            me.wait.resolve({ state: 'error', err: new Error(`refreshTags timeout[${refreshTimeout}ms]`) })
                        }, refreshTimeout)
                    }

                    return true
                },
            })

            //wait
            let r = await Promise.race([
                pm.then((tableTags) => {
                    return { state: 'success', tableTags }
                }, (err) => {
                    return { state: 'error', err }
                }),
                me.wait,
            ])

            //check, 已由重設或釋放結束
            if (polling !== me) {
                return
            }
            clearTimeout(me.timer)

            //check
            if (r.state === 'error') {

                //emit
                eeEmit('error', {
                    msg: 'can not get tags data',
                    err: r.err,
                })

            }
            else if (r.tableTags && epochTags === ep) {

                //updateTableTags, 假值代表無時間戳可更新(維持既有行為), 其餘交由updateTableTags檢核, 恆不reject
                await updateTableTags(r.tableTags)

                //check, 等待各表期間已由重設或釋放結束
                if (polling !== me) {
                    return
                }

            }

            //強制延遲, 重設或釋放時即結束
            me.wait = genPm()
            me.isDelaying = true
            me.timer = setTimeout(() => {
                me.isDelaying = false
                if (trace) {
                    trace('delayEnd', { reason: 'elapsed' })
                }
                me.wait.resolve()
            }, pollingDelayTime)
            if (trace) {
                trace('delayStart', { ms: pollingDelayTime })
            }
            await me.wait

        }
        catch (err) {

            //emit
            eeEmit('error', {
                msg: 'pollingTableTags catch',
                err,
            })

        }
        finally {

            //恢復為無輪詢, 任何路徑皆須恢復, 否則之後之輪詢一律直接返回; 已由重設結束者不得清除其後新起之輪詢
            if (polling === me) {
                polling = null
            }

        }

    }

    //onActive, 具名保存以便釋放時移除
    let onActive = null
    if (autoPollingTableTagsForActive) {

        //mouseover
        if (isWindow()) {
            onActive = (e) => {
                pollingTableTags()
            }
            window.addEventListener('mouseover', onActive, false)
            window.addEventListener('touchmove', onActive, false)
        }

    }

    /**
     * 釋放資源：移除自動輪詢之監聽，取消已排程之事件，結束進行中之等待(其後回覆之結果不再提交)，之後各函數皆不作用且不再派發任何事件，可重複呼叫。釋放前已提交之時間戳，其getData若尚未派發則不再派發
     *
     * @memberof WSyncWebdataClient
     * @example
     *
     * wsdc.clearSync()
     *
     */
    function clearSync() {

        //check
        if (isCleared) {
            return
        }
        isCleared = true

        //取消已排程之派發
        clearEmit()

        //移除自動輪詢之監聽
        if (onActive !== null) {
            window.removeEventListener('mouseover', onActive, false)
            window.removeEventListener('touchmove', onActive, false)
            onActive = null
        }

        //結束各表進行中之等待
        endWaits()

        //結束輪詢之等待與延遲
        endPolling('cleared')

    }

    //save
    instWConverClient.setTableTags = setTableTags
    instWConverClient.updateTableTags = updateTableTags
    instWConverClient.pollingTableTags = pollingTableTags
    instWConverClient.clearSync = clearSync

    return instWConverClient
}


export default WSyncWebdataClient
