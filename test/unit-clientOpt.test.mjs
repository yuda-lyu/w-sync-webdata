import assert from 'assert'
import fs from 'fs'
import w from 'wsemi'
import WSyncWebdataClient from '../src/WSyncWebdataClient.mjs'
import { traceRec, useFakeClock } from './tools/timeKit.mjs'
import { fence, within, baselineTimers, settleTimers } from './tools/syncKit.mjs'


//前端同步器之計時器選項(refreshTimeout、pollingDelayTime)之讀取與有效範圍
//  規格: 兩者皆為計時器之毫秒數, 計時器上限為2147483647ms(超過者, 瀏覽器與Node.js皆改以約1ms觸發, 使「等待上限」立即逾時、「輪詢強制延遲」形同無延遲)
//  refreshTimeout: 0至2147483647之整數或其數字字串, 0代表不限, 其餘(含超過上限、Infinity、NaN、負數、小數、十六進位字串)視為未給而取預設0
//  pollingDelayTime: 1至2147483647之整數或其數字字串, 其餘(含0)視為未給而取預設2000
//  讀取依wsemi之getOptReader: 只讀opt之自有屬性且每鍵只讀一次, 非一般物件之opt視為各鍵皆未給
//  「有效值為何」以(a)觀察回調之delayStart.ms與(b)本套件直接呼叫setTimeout時帶入之延遲值判定(確定性, 不等牆鐘時間); 「超大值不立即觸發」另以真實計時器各一案驗證

//TIMER_MAX, 計時器之上限(毫秒)
const TIMER_MAX = 2147483647

//sleep, 僅供否定觀察窗(確認某事件不會發生)使用, 不作為肯定斷言之同步點
let sleep = (ms) => {
    return new Promise((resolve) => {
        setTimeout(resolve, ms)
    })
}

//spyTimeouts, 記錄本套件(WSyncWebdataClient.mjs)直接呼叫全域setTimeout時帶入之延遲值; 其他來源(wsemi之1ms派發計時器、測試工具)不計
let spyTimeouts = () => {
    let orig = globalThis.setTimeout
    let calls = []
    globalThis.setTimeout = function(fn, ms, ...args) {
        let frame = String(new Error().stack).split('\n')[2] || '' //[0]為Error, [1]為本包裝, [2]為呼叫者
        calls.push({ ms, byClient: frame.includes('WSyncWebdataClient.mjs') })
        return orig.call(this, fn, ms, ...args)
    }
    return {
        byClient: () => calls.filter((v) => v.byClient).map((v) => v.ms),
        restore: () => {
            globalThis.setTimeout = orig
        },
    }
}

//watchWarning, 記錄行程之警告名稱(TimeoutOverflowWarning為計時器延遲超過上限時Node.js所發)
let watchWarning = () => {
    let names = []
    let on = (warn) => {
        names.push(warn.name)
    }
    process.on('warning', on)
    return {
        names,
        off: () => {
            process.off('warning', on)
        },
    }
}

//mk, 建立前端同步器(含觀察回調)
let mk = (opt = {}) => {
    let tr = traceRec()
    let c = new WSyncWebdataClient(w.evem(), { onTrace: tr.on, ...opt })
    let evs = []
    for (let name of ['error', 'afterUpdateTableTags']) {
        c.on(name, (msg) => {
            evs.push({ name, msg })
        })
    }
    let of = (name) => {
        return evs.filter((v) => v.name === name).map((v) => v.msg)
    }
    return { c, tr, of }
}

//probeRefresh, 建立前端並派發一次refreshTable(監聽器不回覆), 回傳本套件於派發時為等待上限呼叫setTimeout所帶之延遲值([]代表未設等待上限)
let probeRefresh = async (opt) => {
    let spy = spyTimeouts()
    let c = null
    try {
        let seen = traceRec()
        c = mk(opt).c
        c.setTableTags({ A: 'a0' })
        c.on('refreshTable', (input) => {
            seen.on({ type: 'table', tag: input.timeTag })
        })
        let p = c.updateTableTags({ A: 'a1' })
        await seen.wait((e) => e.tag === 'a1')
        let delays = spy.byClient()
        c.clearSync() //結束進行中請求之等待
        await within(p, 'probeRefresh')
        return delays
    }
    finally {
        spy.restore()
        if (c) {
            c.clearSync()
        }
    }
}

//probePolling, 建立前端並輪詢一次(refreshTags回覆null), 回傳{ ms, delays, types, reason }: ms為delayStart事件之ms, delays為本套件為強制延遲呼叫setTimeout所帶之延遲值, types為觀察回調事件種類(於clearSync結束延遲後), reason為delayEnd事件之原因
let probePolling = async (opt) => {
    let spy = spyTimeouts()
    let c = null
    try {
        let r = mk(opt)
        c = r.c
        c.on('refreshTags', ({ pm }) => {
            pm.resolve(null)
        })
        let p = c.pollingTableTags()
        let ds = await r.tr.wait((e) => e.type === 'delayStart')
        let delays = spy.byClient()
        c.clearSync() //提前結束強制延遲(不等待設定之時間)
        await within(p, 'probePolling')
        let de = await r.tr.wait((e) => e.type === 'delayEnd')
        return { ms: ds.ms, delays, types: r.tr.types(), reason: de.reason }
    }
    finally {
        spy.restore()
        if (c) {
            c.clearSync()
        }
    }
}


describe('WSyncWebdataClient 計時器選項(refreshTimeout、pollingDelayTime)', function() {

    //測完作用中之計時器須回到測前(否則行程不會結束), 失敗時指出而非整個執行懸置
    let n0 = 0
    before(async function() {
        n0 = await baselineTimers()
    })
    after(async function() {
        await settleTimers(n0, 'WSyncWebdataClient 計時器選項')
    })

    //P2 pollingDelayTime: [標籤, 輸入值, 有效值]; 有效值為2000者, 無效值取預設
    let rowsPolling = [
        ['未給(undefined)', undefined, 2000],
        ['null', null, 2000],
        ['1(下限)', 1, 1],
        ['50', 50, 50],
        ['2147483647(上限)', TIMER_MAX, TIMER_MAX],
        [`'50'(數字字串)`, '50', 50],
        [`' 50 '(含空白之數字字串)`, ' 50 ', 50],
        [`'1e3'(科學記號之數字字串)`, '1e3', 1000],
        ['2147483648(超過上限)', TIMER_MAX + 1, 2000],
        ['3e9(超過上限)', 3e9, 2000],
        ['Infinity', Infinity, 2000],
        [`'0x10'(十六進位字串)`, '0x10', 2000],
        ['0', 0, 2000],
        ['-1', -1, 2000],
        ['1.5', 1.5, 2000],
        ['NaN', NaN, 2000],
        [`''`, '', 2000],
        [`'abc'`, 'abc', 2000],
        ['true', true, 2000],
        ['[]', [], 2000],
        ['{}', {}, 2000],
        ['5n(BigInt)', 5n, 2000],
    ]
    for (let [label, v, expected] of rowsPolling) {
        it(`P2 pollingDelayTime=${label}: 強制延遲為${expected}ms`, async function() {
            let opt = {}
            if (label !== '未給(undefined)') {
                opt.pollingDelayTime = v
            }
            let r = await probePolling(opt)
            assert.strict.equal(r.ms, expected) //delayStart事件之ms為有效值
            assert.strict.deepEqual(r.delays, [expected]) //實際交給計時器之延遲值為有效值(且不超過上限、必為有限數)
            assert.ok(r.delays.every((d) => Number.isFinite(d) && d <= TIMER_MAX))
            assert.strict.deepEqual(r.types, ['delayStart', 'delayEnd'])
            assert.strict.equal(r.reason, 'cleared')
        })
    }

    //P1 refreshTimeout: [標籤, 輸入值, 有效值]; 有效值為0者代表不限(不設等待上限計時器)
    let rowsRefresh = [
        ['未給(undefined)', undefined, 0],
        ['null', null, 0],
        ['0(不限)', 0, 0],
        [`'0'`, '0', 0],
        ['1', 1, 1],
        ['30', 30, 30],
        ['2147483647(上限)', TIMER_MAX, TIMER_MAX],
        [`'30'(數字字串)`, '30', 30],
        [`' 30 '(含空白之數字字串)`, ' 30 ', 30],
        [`'1e3'(科學記號之數字字串)`, '1e3', 1000],
        ['2147483648(超過上限)', TIMER_MAX + 1, 0],
        ['3e9(超過上限)', 3e9, 0],
        ['Infinity', Infinity, 0],
        [`'0x10'(十六進位字串)`, '0x10', 0],
        ['-1', -1, 0],
        ['1.5', 1.5, 0],
        ['NaN', NaN, 0],
        [`''`, '', 0],
        [`'abc'`, 'abc', 0],
        ['true', true, 0],
        ['[]', [], 0],
        ['{}', {}, 0],
        ['5n(BigInt)', 5n, 0],
    ]
    for (let [label, v, expected] of rowsRefresh) {
        it(`P1 refreshTimeout=${label}: ${expected === 0 ? '不設等待上限' : `等待上限為${expected}ms`}`, async function() {
            let opt = {}
            if (label !== '未給(undefined)') {
                opt.refreshTimeout = v
            }
            let delays = await probeRefresh(opt)
            assert.strict.deepEqual(delays, expected === 0 ? [] : [expected]) //實際交給計時器之延遲值為有效值(超過上限者不得交給計時器)
        })
    }

    //真實計時器: 超大值不得被計時器改為約1ms而立即觸發(修前: Infinity、3e9、2147483648皆被接受, 計時器上限改為約1ms, 等待上限立即逾時)
    for (let [label, v] of [['Infinity', Infinity], ['3e9', 3e9], ['2147483648', TIMER_MAX + 1]]) {
        it(`P1 真實計時器: refreshTimeout=${label}時等待上限不立即觸發, 也無TimeoutOverflowWarning`, async function() {
            let ww = watchWarning()
            let c = null
            try {
                let r = mk({ refreshTimeout: v })
                c = r.c
                let seen = traceRec()
                c.setTableTags({ A: 'a0' })
                c.on('refreshTable', (input) => {
                    seen.on({ type: 'table', tag: input.timeTag }) //不回覆
                })
                let p = c.updateTableTags({ A: 'a1' })
                await seen.wait((e) => e.tag === 'a1') //已派發
                await sleep(40) //否定觀察窗: 修前之約1ms計時器必於此窗內觸發(trace之timeout事件與error事件)
                assert.strict.deepEqual(r.tr.types(), [])
                assert.strict.deepEqual(r.of('error'), [])
                assert.strict.deepEqual(ww.names.filter((n) => n === 'TimeoutOverflowWarning'), [])
                c.clearSync()
                await within(p, 'p')
            }
            finally {
                ww.off()
                if (c) {
                    c.clearSync()
                }
            }
        })
    }

    for (let [label, v] of [['Infinity', Infinity], ['3e9', 3e9], ['2147483648', TIMER_MAX + 1]]) {
        it(`P2 真實計時器: pollingDelayTime=${label}時輪詢強制延遲不立即結束(取預設2000ms), 也無TimeoutOverflowWarning`, async function() {
            let ww = watchWarning()
            let c = null
            try {
                let r = mk({ pollingDelayTime: v })
                c = r.c
                c.on('refreshTags', ({ pm }) => {
                    pm.resolve(null)
                })
                let p = c.pollingTableTags()
                let ds = await r.tr.wait((e) => e.type === 'delayStart')
                assert.strict.equal(ds.ms, 2000)
                await sleep(40) //否定觀察窗: 修前之約1ms計時器必於此窗內結束強制延遲(delayEnd)
                assert.strict.deepEqual(r.tr.types(), ['delayStart'])
                assert.strict.deepEqual(ww.names.filter((n) => n === 'TimeoutOverflowWarning'), [])
                c.clearSync()
                await within(p, 'p')
                assert.strict.deepEqual(r.tr.types(), ['delayStart', 'delayEnd'])
            }
            finally {
                ww.off()
                if (c) {
                    c.clearSync()
                }
            }
        })
    }

    //假時鐘: 有效之數字字串與十六進位字串之實際時間門檻
    for (let [label, v] of [[`'30'`, '30'], [`' 30 '`, ' 30 '], [`'3e1'`, '3e1']]) {
        it(`P1 refreshTimeout=${label}(數字字串): 派發後滿29ms尚未逾時, 滿30ms逾時(假時鐘)`, async function() {
            let clock = useFakeClock(0)
            try {
                let { c, tr } = mk({ refreshTimeout: v })
                let seen = traceRec()
                c.setTableTags({ A: 'a0' })
                c.on('refreshTable', (input) => {
                    seen.on({ type: 'table', tag: input.timeTag }) //不回覆
                })
                let p = c.updateTableTags({ A: 'a1' })
                await clock.advance(1) //1ms後完成派發, 等待上限自此起算
                await seen.wait((e) => e.tag === 'a1')
                await clock.advance(29)
                assert.strict.deepEqual(tr.types(), [])
                await clock.advance(1)
                let te = await tr.wait((e) => e.type === 'timeout')
                assert.strict.deepEqual({ ...te }, { type: 'timeout', target: 'table', tableName: 'A', timeTag: 'a1', ms: 30, reported: true })
                await within(p, 'p')
            }
            finally {
                clock.restore()
            }
        })
    }

    it(`P1 refreshTimeout='0x10'(十六進位字串): 視為未給(不限), 不於16ms逾時(假時鐘; 修前被當作16)`, async function() {
        let clock = useFakeClock(0)
        let c = null
        try {
            let r = mk({ refreshTimeout: '0x10' })
            c = r.c
            let seen = traceRec()
            c.setTableTags({ A: 'a0' })
            c.on('refreshTable', (input) => {
                seen.on({ type: 'table', tag: input.timeTag }) //不回覆
            })
            let p = c.updateTableTags({ A: 'a1' })
            await clock.advance(1)
            await seen.wait((e) => e.tag === 'a1')
            await clock.advance(60) //遠超過16ms
            assert.strict.deepEqual(r.tr.types(), [])
            assert.strict.deepEqual(r.of('error'), [])
            c.clearSync()
            await within(p, 'p')
        }
        finally {
            clock.restore()
            if (c) {
                c.clearSync()
            }
        }
    })

    it(`P1 refreshTags之等待上限: refreshTimeout='30'(數字字串)時滿30ms發tags之timeout事件(假時鐘)`, async function() {
        let clock = useFakeClock(0)
        try {
            let { c, tr, of } = mk({ refreshTimeout: '30', pollingDelayTime: 1 })
            let seen = traceRec()
            c.on('refreshTags', () => {
                seen.on({ type: 'tags' }) //不回覆
            })
            let p = c.pollingTableTags()
            await clock.advance(1) //1ms後完成派發, 等待上限自此起算
            await seen.wait((e) => e.type === 'tags')
            await clock.advance(29)
            assert.strict.deepEqual(tr.types(), [])
            await clock.advance(1)
            let te = await tr.wait((e) => e.type === 'timeout')
            assert.strict.deepEqual({ ...te }, { type: 'timeout', target: 'tags', ms: 30 })
            await clock.advance(5)
            await within(p, 'p')
            assert.strict.deepEqual(of('error').map((v) => v.err.message), ['refreshTags timeout[30ms]'])
        }
        finally {
            clock.restore()
        }
    })

    it(`P2 pollingDelayTime='500'(數字字串): 強制延遲開始後滿499ms尚未結束, 滿500ms結束(假時鐘)`, async function() {
        let clock = useFakeClock(0)
        try {
            let { c, tr } = mk({ pollingDelayTime: '500' })
            c.on('refreshTags', ({ pm }) => {
                pm.resolve(null)
            })
            let p = c.pollingTableTags()
            await clock.advance(1)
            let ds = await tr.wait((e) => e.type === 'delayStart')
            assert.strict.deepEqual({ ...ds }, { type: 'delayStart', ms: 500 })
            await clock.advance(499)
            assert.strict.deepEqual(tr.types(), ['delayStart'])
            await clock.advance(1)
            let de = await tr.wait((e) => e.type === 'delayEnd')
            assert.strict.deepEqual({ ...de }, { type: 'delayEnd', reason: 'elapsed' })
            await within(p, 'p')
        }
        finally {
            clock.restore()
        }
    })

    //opt之讀取規則(wsemi之getOptReader): 只讀自有屬性、每鍵只讀一次、非一般物件視為各鍵皆未給
    it('R1 opt之繼承屬性不讀: pollingDelayTime與refreshTimeout僅存於原型時取預設(修前以lodash之get讀到繼承屬性)', async function() {
        let proto = { pollingDelayTime: 77, refreshTimeout: 30 }
        let opt = Object.create(proto)
        let tr = traceRec()
        opt.onTrace = tr.on //自有屬性, 但opt之原型非Object.prototype, 為非一般物件, 各鍵皆視為未給
        let c = new WSyncWebdataClient(w.evem(), opt)
        try {
            c.on('refreshTags', ({ pm }) => {
                pm.resolve(null)
            })
            let p = c.pollingTableTags()
            await fence()
            c.clearSync()
            await within(p, 'p')
            assert.strict.deepEqual(tr.types(), []) //onTrace亦未被讀(非一般物件之opt各鍵皆視為未給)
        }
        finally {
            c.clearSync()
        }

        //一般物件之opt, 繼承屬性仍不讀(只讀自有屬性): 以delayStart.ms判定
        let tr2 = traceRec()
        let opt2 = Object.assign(Object.create(null), { onTrace: tr2.on }) //原型為null亦為一般物件
        Object.defineProperty(opt2, 'pollingDelayTime', { value: 77, enumerable: false }) //不可列舉之自有屬性仍讀
        let c2 = new WSyncWebdataClient(w.evem(), opt2)
        try {
            c2.on('refreshTags', ({ pm }) => {
                pm.resolve(null)
            })
            let p2 = c2.pollingTableTags()
            let ds = await tr2.wait((e) => e.type === 'delayStart')
            assert.strict.equal(ds.ms, 77)
            c2.clearSync()
            await within(p2, 'p2')
        }
        finally {
            c2.clearSync()
        }
    })

    it('R2 opt之各鍵(含存取器)只讀一次', async function() {
        let reads = {}
        let opt = {}
        let tr = traceRec()
        let vals = { autoPollingTableTagsForActive: false, pollingDelayTime: 50, refreshTimeout: 30, onTrace: tr.on, logDetail: false, funLog: null }
        for (let k of Object.keys(vals)) {
            reads[k] = 0
            Object.defineProperty(opt, k, {
                enumerable: true,
                get() {
                    reads[k]++
                    return vals[k]
                },
            })
        }
        let c = new WSyncWebdataClient(w.evem(), opt)
        try {
            c.on('refreshTags', ({ pm }) => {
                pm.resolve(null)
            })
            let p = c.pollingTableTags()
            let ds = await tr.wait((e) => e.type === 'delayStart')
            assert.strict.equal(ds.ms, 50) //存取器之值有效
            c.clearSync()
            await within(p, 'p')
        }
        finally {
            c.clearSync()
        }
        assert.strict.deepEqual(reads, { autoPollingTableTagsForActive: 1, pollingDelayTime: 1, refreshTimeout: 1, onTrace: 1, logDetail: 1, funLog: 1 })
    })

    it('R3 opt非一般物件(陣列、字串、數字、函數)時各鍵視為未給, 不拋錯; null視為未給', async function() {
        for (let opt of [[], 'abc', 5, () => {}, null, undefined]) {
            let c = new WSyncWebdataClient(w.evem(), opt)
            try {
                c.on('refreshTags', ({ pm }) => {
                    pm.resolve(null)
                })
                let p = c.pollingTableTags()
                await fence()
                c.clearSync() //預設強制延遲2000ms, 提前結束
                await within(p, 'p')
            }
            finally {
                c.clearSync()
            }
        }
    })

    it('R4 autoPollingTableTagsForActive非布林者視為未給(false), 為布林者原樣採用(舊行為不變)', async function() {
        //瀏覽器環境之mouseover監聽僅於isWindow()時掛載, 此處以Node.js無window之環境確認建構不拋錯且可正常釋放
        for (let v of [true, false, 'true', 1, null, undefined, [], {}]) {
            let c = new WSyncWebdataClient(w.evem(), { autoPollingTableTagsForActive: v })
            c.clearSync()
        }
    })

    it('S1 opt之各鍵於建構入口預讀快照: 較後讀之存取器(logDetail)改寫較前之鍵(refreshTimeout)時, 仍採入口之值', async function() {
        //規格(getOptReader之keys): 入口依序預讀keys之各鍵(快照), 其後opt被改寫不影響已預讀者; 無此預讀時, refreshTimeout於建構子後段才讀而得被改寫後之值
        let spy = spyTimeouts()
        let c = null
        try {
            let opt = { refreshTimeout: 30 }
            Object.defineProperty(opt, 'logDetail', {
                enumerable: true,
                get() {
                    opt.refreshTimeout = 7777
                    return false
                },
            })
            c = new WSyncWebdataClient(w.evem(), opt)
            c.setTableTags({ A: 'a0' })
            let got = traceRec()
            c.on('refreshTable', (input) => {
                got.on({ type: 'table', tag: input.timeTag })
            })
            let p = c.updateTableTags({ A: 'a1' })
            await got.wait((e) => e.tag === 'a1')
            assert.strict.deepEqual(spy.byClient(), [30])
            c.clearSync()
            await within(p, 'S1')
        }
        finally {
            spy.restore()
            if (c) {
                c.clearSync()
            }
        }
    })

    it('D1 opt.debug為true時, 無效之選項各輸出一則固定警告(無傳入之值), 有效之界值與已宣告之鍵不警告, 未宣告之鍵提示unknown', function() {
        //規格(getOptReader規則7、13): 警告格式'[tag] invalid opt.key: must be <desc>, using default <defDesc>', 未宣告之鍵為'[tag] invalid opt.key: unknown option, ignored'; 同tag同key每行程一次, 故本案之tag、key組合不與他案重複
        let msgs = []
        let funLog = (msg, info) => {
            if (typeof msg === 'string' && info && info.fn) { //getOptReader之警告(第二參數含fn); 其他診斷輸出不計
                msgs.push([msg, info.reason, info.key])
            }
        }
        let TAG = '[w-sync-webdata WSyncWebdataClient]'

        //有效之界值與預設: 不警告(refreshTimeout為0、pollingDelayTime為1皆為有效之下界; 已宣告之鍵不提示)
        let c1 = new WSyncWebdataClient(w.evem(), { debug: true, funLog, autoPollingTableTagsForActive: false, pollingDelayTime: 1, refreshTimeout: 0, logDetail: false, onTrace: null })
        c1.clearSync()
        let c2 = new WSyncWebdataClient(w.evem(), { debug: true, funLog, pollingDelayTime: TIMER_MAX, refreshTimeout: TIMER_MAX })
        c2.clearSync()
        assert.strict.deepEqual(msgs, [])

        //無效之選項: 各一則(依讀取順序; unknown於入口先提示)
        let c3 = new WSyncWebdataClient(w.evem(), { debug: true, funLog, autoPollingTableTagsForActive: 'yes', pollingDelayTime: 0, refreshTimeout: -1, foo: 1 })
        c3.clearSync()
        assert.strict.deepEqual(msgs, [
            [`${TAG} invalid opt.foo: unknown option, ignored`, 'unknown', 'foo'],
            [`${TAG} invalid opt.autoPollingTableTagsForActive: must be a boolean, using default false`, 'invalid', 'autoPollingTableTagsForActive'],
            [`${TAG} invalid opt.pollingDelayTime: must be an integer from 1 to 2147483647, using default 2000`, 'invalid', 'pollingDelayTime'],
            [`${TAG} invalid opt.refreshTimeout: must be an integer from 0 to 2147483647, using default 0`, 'invalid', 'refreshTimeout'],
        ])
        assert.ok(!msgs.some((m) => m[0].includes('yes'))) //不含傳入之值
    })

    it('W1 內部完成通道改用wsemi之genPm: 原始碼不再自寫genWait', function() {
        let src = fs.readFileSync('./src/WSyncWebdataClient.mjs', 'utf8')
        assert.ok(!src.includes('genWait'))
        assert.ok(src.includes(`import genPm from 'wsemi/src/genPm.mjs'`))
        assert.ok(!src.includes('wait.promise')) //改為genPm後wait本身即Promise
    })

    it('W2 內部完成通道只resolve不reject: 釋放時結束等待, 行程層無unhandledRejection', async function() {
        let rej = []
        let on = (err) => {
            rej.push(String(err))
        }
        process.on('unhandledRejection', on)
        try {
            let { c } = mk()
            c.setTableTags({ A: 'a0' })
            c.on('refreshTable', () => {}) //不回覆
            let p = c.updateTableTags({ A: 'a1' })
            let p2 = c.updateTableTags({ A: 'a2' }) //同表較新之請求取代較舊者(較舊者之等待改為跟隨較新者之結束)
            await fence()
            c.clearSync()
            await within(Promise.all([p, p2]), 'p')
            await fence()
        }
        finally {
            process.off('unhandledRejection', on)
        }
        assert.strict.deepEqual(rej, [])
    })

})
