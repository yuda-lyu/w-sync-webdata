import fs from 'fs'
import get from 'lodash-es/get.js'
import cloneDeepWith from 'lodash-es/cloneDeepWith.js'
import cloneData from 'wsemi/src/cloneData.mjs'
import now2str from 'wsemi/src/now2str.mjs'
import genID from 'wsemi/src/genID.mjs'
import evem from 'wsemi/src/evem.mjs'
import debounce from 'wsemi/src/debounce.mjs'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import getTrace from 'wsemi/src/getTrace.mjs'
import getDiag from 'wsemi/src/getDiag.mjs'
import fsGetAbsPath from 'wsemi/src/fsGetAbsPath.mjs'
import fsChkFileTarget from 'wsemi/src/fsChkFileTarget.mjs'
import fsWriteTextAtomic from 'wsemi/src/fsWriteTextAtomic.mjs'
import haskey from 'wsemi/src/haskey.mjs'
import isestr from 'wsemi/src/isestr.mjs'
import isobj from 'wsemi/src/isobj.mjs'
import iseobj from 'wsemi/src/iseobj.mjs'
import isfun from 'wsemi/src/isfun.mjs'
import isDate from 'wsemi/src/isDate.mjs'
import isCallbackFun from 'wsemi/src/isCallbackFun.mjs'
import j2o from 'wsemi/src/j2o.mjs'
import o2j from 'wsemi/src/o2j.mjs'
import genEmit from './genEmit.mjs'


//MODES, initTableTags之mode可有之值
let MODES = ['useInputFirst', 'useStorageFirst', 'useInputOnly', 'useStorageOnly']


//MS_WAIT, 合併窗口之毫秒數: 最後一次更新之後逾此時間未再更新者寫檔並推播
//MS_LIMIT, 持續更新時之上限毫秒數: 自第一筆尚未推播之更新起已達此時間者, 於該次更新當下即寫檔並推播
let MS_WAIT = 200
let MS_LIMIT = 1000


//ERRNO_BY_PRECHECK, wsemi之fsWriteTextAtomic於前置檢查失敗時只回說明字串(無errno), 此為其對應之等價errno: 上層資料夾不存在為ENOENT, 目標不是檔案(資料夾等)為EISDIR
let ERRNO_BY_PRECHECK = new Map([
    ['invalid fp: must be in an existing folder', 'ENOENT'],
    ['invalid fp: must be a file or not exist', 'EISDIR'],
])


//hasToJSON, v轉為JSON時是否以其toJSON之結果為準(原始值中只有BigInt會取用toJSON)
function hasToJSON(v) {
    return (typeof v === 'bigint' || Object(v) === v) && isfun(v.toJSON)
}


//hasLostKey, v是否有轉為JSON時會消失之鍵: 陣列為索引以外之自有鍵(含Symbol鍵與不可列舉者; 有空位者亦為是, 其轉為JSON後成為null), 物件為可列舉之Symbol鍵
//  物件之不可列舉鍵為其內部資料, 不屬時間戳之內容, 不計
function hasLostKey(v) {
    if (Array.isArray(v)) {
        return Reflect.ownKeys(v).length !== v.length + 1 //各索引與length
    }
    if (isobj(v)) {
        return Object.getOwnPropertySymbols(v).some((k) => Object.prototype.propertyIsEnumerable.call(v, k))
    }
    return false
}


//isJsonValue, 是否為可以JSON表示之時間戳: 轉為JSON後內容不改變亦不消失; 有toJSON者(例如Date)以其結果判定(結果為null者亦可, 無效之Date除外), 陣列與物件之各層內容皆同一判定
//  不可者: undefined、函數、Symbol、BigInt、非有限數字與無效之Date(成為null)、循環參照、轉換即拋錯者, 內容於轉換後消失之物件(Promise、Map、Set、RegExp、Error等), 以及有轉換後會消失之鍵者(見hasLostKey)
//  時間戳會寫入檔案並推播至前端, 改變或消失者使重啟後與前端所得皆不同於記憶體, 而JSON.stringify對此多不報錯
function isJsonValue(v) {
    try {
        JSON.stringify(v, function(key, value) {
            let b = false
            if (value === null) {
                let ori = this[key] //原值不是null而沒有toJSON者(例如NaN), 以及無效之Date, 其內容已消失
                b = ori === null || (hasToJSON(ori) && !(isDate(ori, { onlyCheckDateObject: true }) && !isDate(ori)))
            }
            else if (typeof value === 'object') {
                b = (Array.isArray(value) || isobj(value)) && !hasLostKey(value)
            }
            else {
                b = typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value)
            }
            if (!b) {
                throw new Error('not a JSON value')
            }
            return value
        })
    }
    catch (err) {
        return false
    }
    return true
}


//copyJsonValue, 複製v後回傳, v內有不可以JSON表示者以msg拋錯, 讀取其內容即拋錯者拋出該錯誤; getValues由複本取出須判定之各值
//  陣列索引以外之鍵於複製後即不存在, 故於複製當下就原物件判定; 各屬性只讀取一次, 有toJSON之物件以其結果判定而不看其內部
function copyJsonValue(v, getValues, msg) {
    let r = cloneData(cloneDeepWith({ v }, (x) => {
        if (hasToJSON(x) || (!Array.isArray(x) && !isobj(x))) {
            return x //交由cloneData複製
        }
        if (hasLostKey(x)) {
            throw new Error(msg)
        }
        return undefined
    }).v)
    if (!getValues(r).every((x) => isJsonValue(x))) {
        throw new Error(msg)
    }
    return r
}


/**
 * 伺服器端之資料同步器
 *
 * @class
 * @param {Object} instWConverServer 輸入通訊服務實體物件，可使用例如WConverhpServer等建立，須具emit、on、off三個函數(含繼承而來者，故方法在原型上之類別實例亦可)，本同步器之函數將掛於其上並回傳同一物件；不具者若為有自有可列舉鍵之物件則拋錯，其餘(未給、{}、非物件等)提示後改用新建之EventEmitter
 * @param {Object} [opt={}] 輸入設定物件，預設{}。只讀其自有屬性且每鍵只讀一次；null視為未給；其他非一般物件(陣列、函數、類別實例等)時，一般之鍵視為未給而取預設，但嚴格鍵fpTableTags拋錯'invalid opt: must be a readable object'；opt.debug為true時對無效之值經wsemi之getOptReader輸出警告(opt.funLog給予時交給它，否則console.warn)
 * @param {String} [opt.fpTableTags='./tableTags.json'] 輸入儲存各資料表時間戳檔案路徑串，為寫入目標：未給(undefined、null)用預設'./tableTags.json'；給了而不是非空且非全空白之字串、或含NUL字元者，建構時同步拋錯(訊息如'invalid opt.fpTableTags: must be a non-empty string'，不含傳入之值)，不靜默改寫預設檔。相對路徑(含預設者)於建構當下即依當時之工作目錄定案，之後切換工作目錄不影響所讀寫之檔。時間戳檔以同夾暫存檔加改名取代寫入，故其上層資料夾須已存在(不存在時發出error事件)，且該路徑不得為資料夾、連結等非一般檔案
 * @param {Function} [opt.genTag=()=>'{random string}'] 輸入產生不重複識別碼函數，須同步回傳可以JSON表示之值(建議為字串；條件見updateTableTag)，預設()=>'{random string}'
 * @param {Boolean} [opt.logDetail=false] 輸入診斷輸出是否還原為遮罩後之完整細節，只有布林true才生效，預設false(只輸出固定標籤與安全摘要)
 * @param {Function} [opt.funLog=null] 輸入診斷輸出函數，格式為(label, safe, detail)=>{}，給予時診斷輸出只交給它而不寫console，label為固定標籤，safe為只含errType與errCode之摘要，detail為遮罩後之完整細節(含錯誤訊息、檔案路徑與輸入值，供使用端遮罩或轉送)；其拋錯與回傳promise之reject皆被吞下，預設null。opt.debug為true時之選項警告亦交給它，形狀為(msg, { fn, reason, key })而無第三引數，msg為固定詞彙；兩者以第二引數有無reason分辨(診斷摘要只有errType、errCode)
 * @param {Function} [opt.onTrace=null] 輸入觀察回調函數，於內部事件發生當下同步呼叫，傳入一個凍結之事件物件{ type, ... }，供測試以事件(而非等待時間)同步與診斷；type為'queued'時為updateTableTag已接受並排入合併佇列(含tableName)，'flush'時為合併窗口屆滿，或自第一筆尚未推播之更新起已達1秒，而即將寫檔並發出changeTableTags(含dropped為被合併之較早更新數，無被合併者為0)；回調不帶接收者呼叫，其拋錯與回傳值皆忽略，不影響同步器；clearSync之後不再呼叫，預設null
 * @returns {Object} 回傳後端資料同步物件，可監聽事件changeTableTags、error，可使用函數readTableTags、writeTableTags、initTableTags、setTableTags、getTableTags、updateTableTag、clearSync。監聽器須為同步函數，其同步拋錯時轉為error事件通知，本套件自發之error若無監聽者則改經wsemi之getDiag輸出(預設為console.error，只含固定標籤與錯誤類型、錯誤代碼之安全摘要，不含錯誤訊息、檔案路徑與輸入值；完整內容須以opt.logDetail或opt.funLog取得)，不會使行程崩潰。同一事件物件只能建立一個本同步器，重建前須先呼叫clearSync；上層掛於ORM等外部物件之監聽須由上層自行移除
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
function WSyncWebdataServer(instWConverServer, opt = {}) {
    let nowTableTags = {}
    let isCleared = false
    let isDirty = false //記憶體之時間戳有尚未落檔之變更
    let known //本實體所知之檔案內容, 釋放時據以判斷檔案是否已由其他實體接手: 字串為初始化時讀得或最後寫入之內容, null為初始化時檔案不存在, undefined為不知(未曾讀寫, 或讀取失敗)

    //rd, opt之讀取器(wsemi之getOptReader: 只讀自有屬性且每鍵只讀一次, 非一般物件之opt視為各鍵皆未給; opt.debug為true時對無效值輸出警告)
    let rd = getOptReader('w-sync-webdata WSyncWebdataServer', opt, {
        keys: ['fpTableTags', 'genTag', 'onTrace', 'logDetail'],
        known: ['fpTableTags', 'genTag', 'onTrace', 'logDetail', 'funLog'],
    })

    //diag, 診斷輸出一律經wsemi之getDiag(依opt.logDetail與opt.funLog; 預設只出固定標籤與安全摘要, 不直接呼叫console)
    let diag = getDiag({ logDetail: rd.read('logDetail'), funLog: rd.read('funLog') })

    //isEv, 事件物件須具emit、on、off三個函數, 含繼承而來者(方法在原型上之類別實例亦可用)
    //  先以haskey判斷emit: 非物件, 以及in判斷即拋錯之Proxy, 於此即為否而不讀其屬性
    let isEv = haskey(instWConverServer, 'emit') &&
        isCallbackFun(instWConverServer.emit) &&
        isCallbackFun(instWConverServer.on) &&
        isCallbackFun(instWConverServer.off)

    //check, 不合者: 有效物件為誤傳而拋錯, 其餘(未給、{}、非物件等)改用新建之EventEmitter
    if (!isEv) {
        if (iseobj(instWConverServer)) {
            throw new Error(`instWConverServer is not an EventEmitter`)
        }
        diag('instWConverServer is not an effective object, and set instWConverServer to an EventEmitter')
        instWConverServer = evem()
    }

    //fpTableTags, 寫入目標(K3例外之路徑鍵): 未給(undefined、null)用預設; 給了而無效(空字串、全空白、非字串、含NUL等)即同步拋錯, 不靜默改寫預設檔
    //  檢測之後隨即轉為絕對路徑(含預設者): 其後之讀寫皆於方法、計時器與釋放時才執行, 呼叫端其間切換工作目錄者仍為建構當時之檔, 不讀寫他處之同名檔
    let fpGiven = rd.strictPath('fpTableTags', './tableTags.json', { nonBlank: true })
    let fpTableTags = fsGetAbsPath(fpGiven)

    //msgFp, 所給之字面不是檔案路徑者(例如最末段為'.'或'..', 或Windows之'\\a')之說明字串, 寫檔時以此失敗, 其餘為''; 寫檔函數本即依字面拒收, 而轉換後字面已改變, 不可寫入者會變成可寫入(例如'\\a'成為磁碟根之檔案), 故於此先以原字串判定
    let msgFp = ''
    if (fpTableTags !== fpGiven) {
        let r = fsChkFileTarget(fpGiven, 'fp', { atomic: true, returnDetail: true }) //判定與說明字串同fsWriteTextAtomic, 不建立不修改任何項目
        if (!r.ok && r.code === null) { //字面不合者無錯誤碼, 其餘(例如上層資料夾不存在)為當時之狀態, 於寫檔時才判定
            msgFp = r.msg
        }
    }

    //genTag
    let genTag = rd('genTag', () => {
        return now2str() + '|' + genID(6)
    }, isfun, 'a function', 'the built-in random tag generator')

    //trace, 觀察回調(opt.onTrace), 未給時為null
    let trace = getTrace({ onTrace: rd.read('onTrace') })

    //eeEmit, 監聽器之同步拋錯一律攔截轉為error事件
    let { emit: eeEmit, emitNow: eeEmitNow, clear: clearEmit } = genEmit(instWConverServer, () => isCleared, diag)

    //genErr, 讀寫時間戳檔失敗之錯誤: 訊息為固定詞彙(不含檔案路徑與檔案內容); 原因(hasCause時)接為cause(同R13, 不可列舉, 預設輸出不讀); code(字串才採用)複製於其上, 使預設輸出之安全摘要仍有errCode
    let genErr = (msg, hasCause, cause, code) => {
        let err = hasCause ? new Error(msg, { cause }) : new Error(msg)
        if (isestr(code)) {
            err.code = code
        }
        return err
    }

    //readFile, 讀取檔案目前之內容, 檔案不存在為null, 讀取失敗則拋錯
    let readFile = () => {
        return fs.existsSync(fpTableTags) ? fs.readFileSync(fpTableTags, 'utf8') : null
    }

    //peekFile, 同readFile, 但讀取失敗為undefined(無法判斷內容)
    let peekFile = () => {
        try {
            return readFile()
        }
        catch (err) {
            return undefined
        }
    }

    //readTableTagsCore, 讀取時間戳檔, 回傳{ tableTags, content }, content為所讀之檔案內容(檔案不存在為null, 讀取失敗為undefined); 失敗時發出一次error事件
    let readTableTagsCore = () => {
        let tableTags = {}
        let content
        let err = null
        try {
            content = readFile()
            if (content !== null) {

                //j2o解析失敗之原因經funLog取回(以有無呼叫之旗標判斷, 同R13)
                let hasCause = false
                let cause = null
                let o = j2o(content, {
                    returnWithStateAndMsg: true,
                    funLog: (label, safe, detail) => {
                        hasCause = true
                        cause = detail
                    },
                })
                if (o.state !== 'success') {
                    err = genErr('can not read tableTags: file is not valid JSON', hasCause, cause)
                }
                else if (!isobj(o.msg)) {
                    err = genErr('can not read tableTags: file is not a JSON object')
                }
                else {
                    tableTags = o.msg
                }
            }
        }
        catch (errNative) {
            err = genErr('can not read tableTags: file is not readable', true, diag.copy(errNative), get(errNative, 'code'))
        }
        if (err !== null) {
            eeEmit('error', {
                msg: 'readTableTags catch',
                err,
            })
        }
        return { tableTags, content }
    }

    /**
     * 讀取各資料表時間資料
     *
     * 檔案不存在時回傳{}且不發出事件；檔案存在但無法讀取、內容不是有效JSON、或內容不是一般物件(例如null、陣列、字串、數字)時，只發出一次error事件(msg為'readTableTags catch'，err.message為固定詞彙not readable、not valid JSON或not a JSON object，不含檔案路徑與內容，原因接於err.cause)並回傳{}，不停止、不另存損壞檔；內容為{}視為有效，不發出事件
     *
     * @memberof WSyncWebdataServer
     * @returns {Object} 回傳各資料表時間戳物件
     * @example
     *
     * let tableTags = wsds.readTableTags()
     *
     */
    function readTableTags() {

        //不更新known: 使用端於他實體接手後呼叫者, 所讀得者非本實體之內容
        return readTableTagsCore().tableTags
    }

    //learnKnown, 寫檔失敗(含序列化失敗)時, 尚不知檔案內容者(未讀檔即寫入, 或先前讀取失敗)以此時之內容為準: 此次寫入原即要取代它, 釋放時內容仍相同者可重試
    let learnKnown = () => {
        if (known === undefined) {
            known = peekFile()
        }
    }

    //writeTableTagsCore, 將記憶體之時間戳寫入檔案, 回傳錯誤或null; 序列化失敗(例如時間戳之toJSON於此時才拋錯)時不寫檔, 以免截空既有檔案
    let writeTableTagsCore = () => {

        //isDirty, 先設為待寫, 寫入成功才清除: 任何一種失敗皆由之後之更新或釋放重試
        isDirty = true

        //o2j序列化失敗之回傳msg為固定詞彙(不含原生錯誤之文字, 因其可能含輸入內容), 原生錯誤只經其診斷出口funLog交出
        //  此funLog只為取回原因, 不給logDetail(免o2j自行輸出至console, 本套件之error事件仍為一則), 亦不轉交使用端之opt.funLog
        //  取回之原因為經getDiag遮罩之副本, 掛於Error之cause: 預設輸出(安全摘要)不讀cause, 完整事件內容(opt.logDetail或opt.funLog)才含
        //  以旗標而非cause是否為null判斷有無取回: 拋出值可為null、undefined等任意值
        let hasCause = false
        let cause = null
        let r = o2j(nowTableTags, false, {
            returnWithStateAndMsg: true,
            funLog: (label, safe, detail) => {
                hasCause = true
                cause = detail
            },
        })
        if (get(r, 'state') !== 'success') {
            learnKnown()
            let msg = `can not serialize tableTags: ${get(r, 'msg')}`
            return hasCause ? new Error(msg, { cause }) : new Error(msg)
        }

        //寫檔: 先寫同夾暫存檔再改名取代(wsemi之fsWriteTextAtomic), 寫到一半中斷時舊檔仍完整、不留半截檔; 失敗時回傳error而不拋錯
        //  createParent為false: 上層資料夾不存在時維持失敗(與就地寫入相同), 不自動建立
        //  retries為1: Windows下目標被他行程開著時改名會失敗, 至多重試1次(同步等待約50ms), 主執行緒總阻塞上限約100ms
        //  原因同R13經funLog取回接為cause(此funLog只為取回, 不給logDetail, 不轉交使用端之opt.funLog)
        let wHasCause = false
        let wCause = null
        let w = { error: msgFp }
        if (msgFp === '') {
            w = fsWriteTextAtomic(fpTableTags, r.msg, {
                createParent: false,
                retries: 1,
                funLog: (label, safe, detail) => {
                    wHasCause = true
                    wCause = detail
                },
            })
        }
        if (w.error !== undefined) {
            learnKnown()

            //wsemi對前置檢查(上層資料夾不存在、目標不是檔案)之失敗只回說明字串而無errno, 對應至等價之errno, 使預設輸出之安全摘要(errCode)與就地寫入時相同
            let why = w.error instanceof Error ? w.error.message : String(w.error)
            let code = w.error instanceof Error ? w.error.code : ERRNO_BY_PRECHECK.get(why)
            return genErr(`can not write tableTags: ${why}`, wHasCause, wCause, code)
        }
        known = r.msg
        isDirty = false
        return null
    }

    /**
     * 儲存各資料表時間資料，將目前之各資料表時間戳寫入檔案(先寫同夾暫存檔再改名取代，中斷時舊檔仍完整)，失敗時發出error事件(err.message為固定詞彙can not write tableTags: ...，不含檔案路徑，原因接於err.cause)，並保留待寫旗標，由之後之更新或釋放重試
     *
     * @memberof WSyncWebdataServer
     * @returns {Undefined} 無回傳
     * @example
     *
     * wsds.writeTableTags()
     *
     */
    function writeTableTags() {

        //check
        if (isCleared) {
            return
        }

        //writeTableTagsCore
        let err = writeTableTagsCore()
        if (err) {
            eeEmit('error', {
                msg: 'writeTableTags catch',
                err,
            })
        }

    }

    //copyTableTags, 取得傳入之各表時間戳物件之副本(一般物件, 只含自有屬性); 讀取其內容即拋錯、或有任一表之時間戳無法以JSON表示者, 發出error事件並回傳null
    let copyTableTags = (tableTags, nameFun) => {
        try {
            return copyJsonValue({ ...tableTags }, (r) => Object.values(r), 'invalid tableTags: must be serializable to JSON without loss')
        }
        catch (err) {
            eeEmit('error', {
                msg: `invalid tableTags for ${nameFun}`,
                err,
            })
            return null
        }
    }

    /**
     * 初始化各資料表時間資料
     *
     * @memberof WSyncWebdataServer
     * @param {Object} tableTags 輸入各資料表時間戳物件，未給(undefined、null)皆視同{}，但mode為'useInputOnly'時未給者發出error事件且不作用、不寫檔(此模式以傳入者完全取代檔案內容，要清空須明給{})；其他非物件、讀取其內容即拋錯、或有任一表之時間戳無法以JSON表示(條件見updateTableTag)者，發出error事件且整次不作用、不寫檔(mode為'useStorageOnly'時不使用傳入者，故不讀取其內容)。只取其自有屬性，複製後才作為內部狀態，之後之更新不會修改該物件，呼叫端其後之修改亦不影響內部狀態
     * @param {String} [mode='useInputFirst'] 輸入使用設定方式字串，合併皆以表名為單位，同一表取優先者之整個時間戳(時間戳為物件或陣列者不逐欄合併)。可有'useInputFirst'代表使用傳入設定優先再與既有JSON檔設定合併，為預設值，'useStorageFirst'代表使用既有JSON檔設定優先再與傳入設定合併(合併於新物件，不改寫傳入之tableTags)，'useInputOnly'代表只使用傳入設定，'useStorageOnly'代表只使用既有JSON檔設定；非此四者則拋錯，訊息為固定詞彙(invalid mode: must be one of ...)，不含傳入之值
     * @returns {Undefined} 無回傳
     * @example
     *
     * let tableTags = {...}
     * let mode = ''
     * wsds.initTableTags(tableTags, mode)
     *
     */
    function initTableTags(tableTags, mode = 'useInputFirst') {
        //check
        if (isCleared) {
            return
        }

        //check, 未給者視同{}; useInputOnly以傳入者完全取代檔案內容, 未給而視同{}會清空時間戳檔, 故同其他非物件不作用
        if ((tableTags === undefined || tableTags === null) && mode !== 'useInputOnly') {
            tableTags = {}
        }
        if (!isobj(tableTags)) {
            eeEmit('error', {
                msg: 'invalid tableTags for initTableTags',
                err: tableTags,
            })
            return
        }

        //check
        if (!MODES.includes(mode)) {
            throw new Error(`invalid mode: must be one of 'useInputFirst', 'useStorageFirst', 'useInputOnly', 'useStorageOnly'`) //固定訊息, 不含傳入之值
        }

        //input, 先取得完整之副本才讀檔與更新狀態, 無法取得者不作用
        let input = {}
        if (mode !== 'useStorageOnly') {
            input = copyTableTags(tableTags, 'initTableTags')
            if (input === null) {
                return
            }
        }

        //storage
        let storage = {}
        if (mode !== 'useInputOnly') {
            let r = readTableTagsCore()
            storage = r.tableTags
            known = r.content
        }

        //合併以表名為單位, 同一表取後者之整個時間戳
        nowTableTags = mode === 'useStorageFirst' ? { ...input, ...storage } : { ...storage, ...input }

        //writeTableTags
        writeTableTags()

    }

    /**
     * 直接設定各資料表時間資料，與目前之時間戳合併後寫入檔案。合併以表名為單位，同一表以傳入之整個時間戳取代(時間戳為物件或陣列者不逐欄合併)
     *
     * @memberof WSyncWebdataServer
     * @param {Object} tableTags 輸入各資料表時間戳物件，未給(undefined、null)皆視同{}，其他非物件、讀取其內容即拋錯、或有任一表之時間戳無法以JSON表示(條件見updateTableTag)者，發出error事件且整次不作用、不寫檔。只取其自有屬性，複製後才作為內部狀態，呼叫端其後之修改不影響內部狀態
     * @returns {Undefined} 無回傳
     * @example
     *
     * let tableTags = {...}
     * wsds.setTableTags(tableTags)
     *
     */
    function setTableTags(tableTags = {}) {

        //check
        if (isCleared) {
            return
        }

        //check, null視同{}, 其他非物件無法合併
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

        //input, 先取得完整之副本才更新狀態, 無法取得者不作用
        let input = copyTableTags(tableTags, 'setTableTags')
        if (input === null) {
            return
        }

        //合併以表名為單位, 同一表取傳入之整個時間戳
        nowTableTags = { ...nowTableTags, ...input }

        //writeTableTags
        writeTableTags()

    }

    /**
     * 直接取得各資料表時間資料，回傳者為副本，修改它不影響內部狀態
     *
     * @memberof WSyncWebdataServer
     * @returns {Object} 回傳各資料表時間戳物件
     * @example
     *
     * let tableTags = wsds.getTableTags()
     *
     */
    function getTableTags() {
        return cloneData(nowTableTags)
    }

    //waiting, 尚未推播之更新{ t: 其第一筆之時刻, n: 筆數 }, 沒有者為null
    let waiting = null

    //updateTableTagFlush, 合併窗口屆滿或達上限時之寫檔與推播, 推播為nowTableTags當下之副本(監聽器修改它不影響內部狀態與檔案); 釋放時clearSync已呼叫debounce之cancel丟棄未執行之任務, 故釋放後不會屆滿執行(此函數同步執行, 無跨釋放之未完成部分)
    let updateTableTagFlush = () => {
        waiting = null

        //writeTableTags
        writeTableTags()

        //emit
        eeEmit('changeTableTags', cloneData(nowTableTags))

    }

    //updateTableTagCore, 避免大量更新時造成大量推播, 通過wsemi之debounce合併(每10ms偵測, 於超過200ms未有更新時執行最後一筆任務); 持續有更新而間隔皆小於200ms者其窗口不屆滿, 由flushOverdue於達上限時執行; clearSync時呼叫其cancel立即停止偵測計時器並丟棄未執行之任務
    let optDebounce = {}
    if (trace) {
        optDebounce.onTrace = (e) => {
            if (e.type === 'run') {
                waiting = null //先清除, 使回調內再更新者重新起算, 不因已達上限而於回調內再次執行
                trace('flush', { dropped: e.dropped })
            }
        }
    }
    let updateTableTagCore = debounce(MS_WAIT, optDebounce)

    //flushOverdue, 自第一筆尚未推播之更新起已達上限者, 取消合併佇列內待執行之任務而立即寫檔與推播; 與窗口屆滿者相同, 先通知觀察回調, 回調內再更新者一併含於此次
    //  以差值之絕對值判斷: 系統時鐘倒退達上限者亦執行, 否則倒退期間又無上限
    let flushOverdue = () => {
        if (waiting === null || Math.abs(Date.now() - waiting.t) < MS_LIMIT) {
            return
        }
        let dropped = waiting.n - 1
        waiting = null
        if (trace) {
            trace('flush', { dropped })
        }
        updateTableTagCore.cancel()
        updateTableTagFlush()
    }

    /**
     * 更新指定資料表之時間戳，當資料表更新時需調用此函數，約200ms內之多次更新合併為一次寫檔與推播(以每10ms偵測，於超過200ms未有更新時執行)；持續有更新且間隔皆小於200ms者，自第一筆尚未推播之更新起已達1秒時，於該次更新當下即寫檔並推播(內容為當下之全部時間戳)，其後重新起算
     *
     * 時間戳由opt.genTag產生，複製後存入，須為可以JSON表示之值：null、布林值、有限數字、字串、有toJSON且其結果合於此條件者(例如有效之Date；結果為null者存為null)，以及內容皆合於此條件之陣列與物件。其餘(undefined、函數、Symbol、BigInt、NaN、Infinity、無效之Date、Promise、Map、索引以外另有鍵之陣列、有Symbol鍵之物件等，轉為JSON後會改變或消失者，或讀取其內容即拋錯者)發出error事件(含tableName)且不作用：該表維持原時間戳，不寫檔亦不推播
     *
     * @memberof WSyncWebdataServer
     * @param {String} tableName 輸入欲更新指定資料表名稱字串，非有效字串時發出error事件且不作用
     * @returns {Undefined} 無回傳
     * @example
     *
     * let tableName = '...'
     * wsds.updateTableTag(tableName)
     *
     */
    function updateTableTag(tableName) {

        //check
        if (isCleared) {
            return
        }

        //check
        if (!isestr(tableName)) {
            eeEmit('error', {
                msg: 'invalid tableName',
                err: tableName,
            })
            return
        }

        //tag, genTag為使用端之函數, 其內可呼叫本同步器之函數, 故取得後才讀寫內部狀態
        let tag = genTag()

        //check, 於genTag內已釋放者不再修改狀態、不排入合併佇列、不通知觀察回調
        if (isCleared) {
            return
        }

        //check, 複製後才作為內部狀態, 與genTag所持之物件互不影響; 無法複製或無法以JSON表示者不作用
        try {
            tag = copyJsonValue(tag, (r) => [r], 'invalid opt.genTag: must return a value serializable to JSON without loss')
        }
        catch (err) {
            eeEmit('error', {
                msg: 'invalid timeTag for updateTableTag',
                err,
                tableName,
            })
            return
        }

        //modify
        nowTableTags[tableName] = tag
        isDirty = true

        //waiting
        if (waiting === null) {
            waiting = { t: Date.now(), n: 0 }
        }
        waiting.n++

        //updateTableTagCore
        updateTableTagCore(updateTableTagFlush)

        //trace, 於排入合併佇列之後呼叫, 回調內呼叫clearSync時其cancel才能取消此次排入之任務與偵測計時器
        if (trace) {
            trace('queued', { tableName })
        }

        //flushOverdue
        flushOverdue()

    }

    /**
     * 監聽更新資料表事件，當外部監聽收到更新通知時再推播nowTableTags至前端
     *
     * @memberof WSyncWebdataServer
     * @param {Object} nowTableTags 各資料表時間戳物件，為寫檔當下之副本，修改它不影響內部狀態(同一次派發之各監聽器收到同一物件)
     * @example
     *
     * wo.on('changeTableTags', function(nowTableTags) {
     *     ...
     * })
     *
     */
    function onChangeUpdateTableTag() {} onChangeUpdateTableTag()

    /**
     * 釋放資源：取消待觸發之寫檔與推播及已排程之事件(合併窗口之偵測計時器於呼叫當下立即停止，不留存活計時器)，並將尚未落檔之時間戳(含先前寫檔失敗者)寫入檔案(不推播；只於檔案不存在，或其內容仍為本實體初始化時讀得、最後寫入、或(先前不知其內容者)寫檔失敗當時之內容時才寫，其餘代表已由其他實體接手或無法判斷，不覆寫)，之後各寫入類函數皆不作用且不再派發任何事件，讀取類函數照常，可重複呼叫。落檔失敗時於本函數內同步發出error事件。同一時間戳檔重建實體時，宜先釋放舊實體再建立新實體
     *
     * @memberof WSyncWebdataServer
     * @returns {Undefined} 無回傳
     * @example
     *
     * wsds.clearSync()
     *
     */
    function clearSync() {

        //check
        if (isCleared) {
            return
        }

        //writeTableTagsCore, 尚未落檔之時間戳須寫入, 否則以讀檔模式重建者會取得舊時間戳而使前端不重拉
        let err = null
        if (isDirty) {

            //content, 檔案目前內容, 讀取失敗(undefined)時視為無法判斷而不覆寫
            let content = peekFile()

            //檔案不存在, 或仍為本實體所知之內容者才寫入; known為null(初始化時檔案不存在)而現有檔案者, 為其他實體所建
            if (content === null || (content !== undefined && content === known)) {
                err = writeTableTagsCore()
            }

        }

        //isCleared, 之後各寫入類函數皆不作用, 事件亦不再派發
        isCleared = true
        waiting = null
        clearEmit()

        //cancel, 立即停止合併窗口之偵測計時器並丟棄未執行之合併任務(其待寫之時間戳已於上方落檔); 不中止已開始執行之任務, 其為同步執行故無此情形
        updateTableTagCore.cancel()

        //落檔失敗於此同步通知, 因釋放後不再派發任何事件故不可延後
        if (err) {
            eeEmitNow('error', {
                msg: 'writeTableTags catch',
                err,
            })
        }

    }

    //save
    instWConverServer.readTableTags = readTableTags
    instWConverServer.writeTableTags = writeTableTags
    instWConverServer.initTableTags = initTableTags
    instWConverServer.setTableTags = setTableTags
    instWConverServer.getTableTags = getTableTags
    instWConverServer.updateTableTag = updateTableTag
    instWConverServer.clearSync = clearSync

    return instWConverServer
}


export default WSyncWebdataServer
