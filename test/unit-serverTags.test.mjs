import assert from 'assert/strict'
import fs from 'fs'
import w from 'wsemi'
import WSyncWebdataServer from '../src/WSyncWebdataServer.mjs'
import { traceRec } from './tools/timeKit.mjs'
import { fence, baselineTimers, settleTimers } from './tools/syncKit.mjs'
import { injectRead, injectRename } from './tools/fileKit.mjs'
import { mkFlakyTag } from './tools/tagKit.mjs'


//伺服端時間戳之存入與落檔, 規則見sgud/rule/rulebook_input.md之R8、R17、R19
//  規格R8: 寫檔失敗(含序列化失敗)即為待寫, 由之後之更新或釋放(clearSync)重試; 釋放時只於檔案不存在, 或其內容仍為本實體所知者(初始化讀得、寫檔失敗當時、或最後寫入)才寫, 其餘(他實體已改寫、無法判斷)不覆寫
//  規格R17: 傳入者與genTag之回傳值複製後才作為內部狀態; 合併以表名為單位, 同一表取優先者之整個時間戳
//  規格R19: 不可以JSON表示之時間戳、讀取即拋錯之物件: 發error事件, 狀態與檔案皆不變

//fdTmp, 測試暫存資料夾(已列gitignore), 測完刪除
let fdTmp = './test/_tmp/unit-serverTags'

let nFp = 0
let fpOf = () => {
    nFp++
    return `${fdTmp}/tags-${nFp}.json`
}

//ss, 各案所建立之伺服端, 每案結束時釋放
let ss = []

//mk, 建立伺服端並記錄公開事件與觀察回調; text為檔案原有內容(null為檔案不存在)
let mk = (text = null, opt = {}) => {
    let fp = opt.fpTableTags || fpOf()
    if (text !== null) {
        fs.writeFileSync(fp, text, 'utf8')
    }
    let tr = traceRec()
    let s = new WSyncWebdataServer(w.evem(), { genTag: () => 'g1', onTrace: tr.on, ...opt, fpTableTags: fp })
    ss.push(s)
    let evs = traceRec()
    for (let name of ['error', 'changeTableTags']) {
        s.on(name, (msg) => {
            evs.on({ type: name, msg })
        })
    }
    let of = (name) => evs.events.filter((e) => e.type === name).map((e) => e.msg)
    let read = () => fs.existsSync(fp) ? fs.readFileSync(fp, 'utf8') : null
    return { s, fp, tr, evs, of, read }
}

//failRename, 於寫檔(改名)失敗之下執行fun
let failRename = (fp, fun) => {
    let inj = injectRename(fp)
    try {
        fun()
    }
    finally {
        inj.restore()
    }
    assert.ok(inj.calls.length > 0, 'rename not called') //確有嘗試寫檔而失敗
}

//countRename, 執行fun期間對時間戳檔之寫入(改名)次數
let countRename = (fp, fun) => {
    let inj = injectRename(fp)
    try {
        fun()
    }
    finally {
        inj.restore()
    }
    return inj.calls.length
}

//modes, initTableTags之四種模式, input為傳入{A:'in',C:'in'}、檔案為{A:'st',B:'st'}時應得之時間戳(以JSON文字表示, 含鍵序)
let modes = [
    { mode: 'useInputFirst', merged: '{"A":"in","B":"st","C":"in"}', alone: '{"A":"in","C":"in"}' },
    { mode: 'useStorageFirst', merged: '{"A":"st","C":"in","B":"st"}', alone: '{"A":"in","C":"in"}' },
    { mode: 'useInputOnly', merged: '{"A":"in","C":"in"}', alone: '{"A":"in","C":"in"}' },
    { mode: 'useStorageOnly', merged: '{"A":"st","B":"st"}', alone: '{}' },
]
let STORED = '{ "A": "st", "B": "st" }' //含空白, 與本套件寫出者不同, 可分辨有無寫入


describe('WSyncWebdataServer 時間戳之存入與落檔', function() {

    let n0 = 0
    before(async function() {
        n0 = await baselineTimers()
        fs.rmSync(fdTmp, { recursive: true, force: true })
        fs.mkdirSync(fdTmp, { recursive: true })
    })
    afterEach(function() {
        ss.forEach((s) => s.clearSync())
        ss = []
    })
    after(async function() {
        fs.rmSync(fdTmp, { recursive: true, force: true })
        await settleTimers(n0, 'unit-serverTags')
    })

    //R8 寫檔失敗後重試

    it('W1 setTableTags寫檔失敗: 釋放時寫入新時間戳, 不再發error', async function() {
        let { s, fp, of, read } = mk()
        s.initTableTags({ A: 'a0' }, 'useInputOnly')
        failRename(fp, () => s.setTableTags({ B: 'b1' }))
        await fence()
        assert.equal(read(), '{"A":"a0"}')
        assert.deepEqual(of('error').map((e) => e.msg), ['writeTableTags catch'])
        s.clearSync()
        assert.equal(read(), '{"A":"a0","B":"b1"}')
        assert.equal(of('error').length, 1)
    })

    it('W1b setTableTags寫檔失敗: 由下一次更新寫入', async function() {
        let { s, fp, evs, read } = mk()
        s.initTableTags({ A: 'a0' }, 'useInputOnly')
        failRename(fp, () => s.setTableTags({ B: 'b1' }))
        s.updateTableTag('A')
        await evs.wait((e) => e.type === 'changeTableTags')
        assert.equal(read(), '{"A":"g1","B":"b1"}')
    })

    it('W1c 直接呼叫writeTableTags而失敗: 釋放時重試; 重試成功後不再寫檔', function() {
        let { s, fp } = mk()
        s.initTableTags({ A: 'a0' }, 'useInputOnly')
        assert.equal(countRename(fp, () => s.writeTableTags()), 2) //1次加1次重試
        s.writeTableTags()
        assert.equal(countRename(fp, () => s.clearSync()), 0) //已寫入成功, 無待寫者

        let b = mk()
        b.s.initTableTags({ A: 'a0' }, 'useInputOnly')
        failRename(b.fp, () => b.s.writeTableTags())
        assert.equal(countRename(b.fp, () => b.s.clearSync()), 2)
    })

    for (let { mode, merged, alone } of modes) {

        it(`W2 [${mode}] 既有檔案而初始化之寫檔失敗: 釋放時寫入`, function() {
            let { s, fp, read } = mk(STORED)
            failRename(fp, () => s.initTableTags({ A: 'in', C: 'in' }, mode))
            assert.equal(read(), STORED)
            s.clearSync()
            assert.equal(read(), merged)
        })

        it(`W2b [${mode}] 既有檔案而初始化之寫檔失敗, 其後檔案由他實體改寫: 釋放時不覆寫`, function() {
            let { s, fp, read } = mk(STORED)
            failRename(fp, () => s.initTableTags({ A: 'in', C: 'in' }, mode))
            fs.writeFileSync(fp, '{"A":"other"}', 'utf8')
            s.clearSync()
            assert.equal(read(), '{"A":"other"}')
        })

        it(`W2c [${mode}] 檔案不存在而初始化之寫檔失敗: 釋放時仍不存在者寫入, 已由他實體建立者不覆寫`, function() {
            let a = mk()
            failRename(a.fp, () => a.s.initTableTags({ A: 'in', C: 'in' }, mode))
            assert.equal(a.read(), null)
            a.s.clearSync()
            assert.equal(a.read(), alone)

            let b = mk()
            failRename(b.fp, () => b.s.initTableTags({ A: 'in', C: 'in' }, mode))
            fs.writeFileSync(b.fp, '{"A":"other"}', 'utf8')
            b.s.clearSync()
            assert.equal(b.read(), '{"A":"other"}')
        })

    }

    it('W2d 檔案內容不是有效JSON而初始化之寫檔失敗: 釋放時寫入', function() {
        let { s, fp, read } = mk('{"A":')
        failRename(fp, () => s.initTableTags({ A: 'in' }))
        assert.equal(read(), '{"A":')
        s.clearSync()
        assert.equal(read(), '{"A":"in"}')
    })

    it('W2e 初始化時讀取失敗且寫檔失敗: 以寫檔失敗當時之內容為準, 釋放時未變者寫入, 已改寫者不覆寫', function() {
        for (let isChanged of [false, true]) {
            let { s, fp, read } = mk(STORED)
            let inj = injectRead(fp)
            try {
                failRename(fp, () => s.initTableTags({ A: 'in' }))
            }
            finally {
                inj.restore()
            }
            assert.equal(inj.hits(), 1)
            if (isChanged) {
                fs.writeFileSync(fp, '{"A":"other"}', 'utf8')
            }
            s.clearSync()
            assert.equal(read(), isChanged ? '{"A":"other"}' : '{"A":"in"}')
        }
    })

    it('W2f 初始化時讀取一直失敗且寫檔失敗: 無從得知檔案內容, 釋放時不覆寫', function() {
        let { s, fp, read } = mk(STORED)
        let inj = injectRead(fp, 'EACCES', Infinity)
        try {
            failRename(fp, () => s.initTableTags({ A: 'in' }))
        }
        finally {
            inj.restore()
        }
        s.clearSync()
        assert.equal(read(), STORED)
    })

    it('W2g 釋放時讀取失敗: 無法判斷檔案是否已由他實體改寫, 不覆寫', function() {
        let { s, fp, read } = mk(STORED)
        failRename(fp, () => s.initTableTags({ A: 'in' }))
        let inj = injectRead(fp, 'EACCES', Infinity)
        try {
            s.clearSync()
        }
        finally {
            inj.restore()
        }
        assert.ok(inj.hits() > 0)
        assert.equal(read(), STORED)
    })

    it('W2h 未初始化而setTableTags寫檔失敗: 釋放時內容未變者寫入', function() {
        let { s, fp, read } = mk(STORED)
        failRename(fp, () => s.setTableTags({ A: 'in' }))
        s.clearSync()
        assert.equal(read(), '{"A":"in"}')
    })

    it('W2i 已寫入過之後, 檔案由他實體改寫而本實體寫檔失敗: 基準仍為本實體最後寫入者, 釋放時不覆寫', function() {
        let { s, fp, read } = mk()
        s.initTableTags({ A: 'a0' }, 'useInputOnly')
        fs.writeFileSync(fp, '{"A":"other"}', 'utf8')
        failRename(fp, () => s.setTableTags({ A: 'a1' }))
        s.clearSync()
        assert.equal(read(), '{"A":"other"}')
    })

    it('W2j 他實體改寫後呼叫readTableTags只供讀取, 不改變基準: 釋放時不覆寫', function() {
        let { s, fp, read } = mk()
        s.initTableTags({ A: 'a0' }, 'useInputOnly')
        s.updateTableTag('A') //待寫
        fs.writeFileSync(fp, '{"A":"other"}', 'utf8')
        assert.deepEqual(s.readTableTags(), { A: 'other' })
        s.clearSync()
        assert.equal(read(), '{"A":"other"}')
    })

    it('W2l 初始化讀檔之後、寫檔失敗之前檔案已由他實體改寫: 以初始化讀得者為準, 釋放時不覆寫', function() {
        let { s, fp, read } = mk(STORED)
        let inj = injectRename(fp, 'EPERM', () => fs.writeFileSync(fp, '{"A":"other"}', 'utf8'))
        try {
            s.initTableTags({ A: 'in' })
        }
        finally {
            inj.restore()
        }
        assert.ok(inj.calls.length > 0)
        s.clearSync()
        assert.equal(read(), '{"A":"other"}')
    })

    it('W2m 他實體改寫後再次初始化而寫檔失敗: 以再次初始化所讀得者為準, 釋放時寫入', function() {
        let { s, fp, read } = mk()
        s.initTableTags({ A: 'a0' }, 'useInputOnly')
        fs.writeFileSync(fp, '{"B":"other"}', 'utf8')
        failRename(fp, () => s.initTableTags({ A: 'a1' }))
        s.clearSync()
        assert.equal(read(), '{"B":"other","A":"a1"}')
    })

    it('W2k 從未初始化亦未寫檔: 釋放時既有檔案不覆寫, 檔案不存在者寫入待寫之時間戳', function() {
        let a = mk(STORED)
        a.s.updateTableTag('A')
        a.s.clearSync()
        assert.equal(a.read(), STORED)
        let b = mk()
        b.s.updateTableTag('A')
        b.s.clearSync()
        assert.equal(b.read(), '{"A":"g1"}')
    })

    //flaky, 判定時可以JSON表示而於第2次(寫檔時)序列化才拋錯之時間戳, at另指定拋錯之次數
    let flaky = (at = [2]) => mkFlakyTag(() => {
        throw new Error('boom')
    }, { at })

    for (let [name, write] of [
        ['setTableTags', (s, v) => s.setTableTags({ A: v })],
        ['initTableTags(useInputOnly)', (s, v) => s.initTableTags({ A: v }, 'useInputOnly')],
    ]) {

        it(`W3 未曾讀檔而${name}於寫檔時序列化失敗: 釋放時內容未變者寫入, 不再發error`, async function() {
            let { s, of, read } = mk(STORED)
            write(s, flaky())
            await fence()
            assert.deepEqual(of('error').map((e) => e.msg), ['writeTableTags catch'])
            assert.equal(read(), STORED)
            s.clearSync()
            assert.equal(read(), '{"A":"v"}')
            assert.equal(of('error').length, 1)
        })

        it(`W3b 未曾讀檔而${name}於寫檔時序列化失敗, 其後檔案由他實體改寫: 釋放時不覆寫`, function() {
            let { s, fp, read } = mk(STORED)
            write(s, flaky())
            fs.writeFileSync(fp, '{"A":"other"}', 'utf8')
            s.clearSync()
            assert.equal(read(), '{"A":"other"}')
        })

    }

    it('W3c 未曾讀檔而序列化一直失敗: 釋放時再試一次, 仍失敗則另發一則error, 檔案不變', async function() {
        let { s, of, read } = mk(STORED)
        s.setTableTags({ A: flaky([2, 3]) })
        await fence()
        s.clearSync()
        assert.deepEqual(of('error').map((e) => e.msg), ['writeTableTags catch', 'writeTableTags catch'])
        assert.equal(read(), STORED)
    })

    it('W3d 已寫入過之後, 檔案由他實體改寫而本實體序列化失敗: 基準仍為本實體最後寫入者, 釋放時不覆寫', function() {
        let { s, fp, read } = mk()
        s.initTableTags({ A: 'a0' }, 'useInputOnly')
        fs.writeFileSync(fp, '{"A":"other"}', 'utf8')
        s.setTableTags({ A: flaky() })
        s.clearSync()
        assert.equal(read(), '{"A":"other"}')
    })

    //R19 讀取即拋錯之物件

    //thrower, 其A可讀而B讀取即拋錯(先讀得A, 供驗證狀態無部分更新)
    let thrower = (boom) => {
        return {
            A: 'in',
            get B() {
                throw boom
            },
        }
    }

    for (let mode of ['useInputFirst', 'useStorageFirst', 'useInputOnly']) {
        it(`G1 initTableTags於${mode}而讀取傳入者之內容即拋錯: 不拋錯, 發一則error, 狀態與檔案不變且不讀檔不寫檔`, async function() {
            let { s, fp, of, read } = mk()
            s.initTableTags({ A: 'a0' }, 'useInputOnly')
            fs.writeFileSync(fp, '{', 'utf8') //若仍讀檔則另有readTableTags之error
            let boom = new Error('boom')
            assert.equal(countRename(fp, () => s.initTableTags(thrower(boom), mode)), 0)
            await fence()
            assert.equal(of('error').length, 1)
            assert.equal(of('error')[0].msg, 'invalid tableTags for initTableTags')
            assert.ok(of('error')[0].err === boom)
            assert.deepEqual(s.getTableTags(), { A: 'a0' })
            assert.equal(countRename(fp, () => s.clearSync()), 0) //未成為待寫
            assert.equal(read(), '{')
        })
    }

    it('G1b initTableTags於useStorageOnly不使用傳入者, 故不讀取其內容', async function() {
        let { s, of } = mk(STORED)
        s.initTableTags(thrower(new Error('boom')), 'useStorageOnly')
        await fence()
        assert.deepEqual(of('error'), [])
        assert.deepEqual(s.getTableTags(), { A: 'st', B: 'st' })
    })

    it('G1c initTableTags之mode無效而傳入者讀取即拋錯: 仍因mode無效而同步拋錯, 不發事件', async function() {
        let { s, of } = mk()
        assert.throws(() => s.initTableTags(thrower(new Error('boom')), 'x'), { message: `invalid mode: must be one of 'useInputFirst', 'useStorageFirst', 'useInputOnly', 'useStorageOnly'` })
        await fence()
        assert.deepEqual(of('error'), [])
    })

    it('G2 setTableTags之傳入者讀取即拋錯: 不拋錯, 發一則error, 狀態(含已讀得之表)與檔案不變', async function() {
        let { s, fp, of, read } = mk()
        s.initTableTags({ A: 'a0' }, 'useInputOnly')
        let boom = new Error('boom')
        assert.equal(countRename(fp, () => s.setTableTags(thrower(boom))), 0)
        await fence()
        assert.equal(of('error').length, 1)
        assert.equal(of('error')[0].msg, 'invalid tableTags for setTableTags')
        assert.ok(of('error')[0].err === boom)
        assert.deepEqual(s.getTableTags(), { A: 'a0' })
        s.clearSync()
        assert.equal(read(), '{"A":"a0"}')
    })

    //R17 以表名為單位取代, 傳入者為副本

    it('M1 setTableTags: 同一表之物件或陣列時間戳整個取代, 不逐欄合併; 未提及之表保留', function() {
        let { s, read } = mk()
        s.initTableTags({ O: { a: 1, b: 1 }, L: [1, 2, 3], K: { a: 1 } }, 'useInputOnly')
        s.setTableTags({ O: { b: 2 }, L: [9], N: 'n1' })
        assert.deepEqual(s.getTableTags(), { O: { b: 2 }, L: [9], K: { a: 1 }, N: 'n1' })
        assert.equal(read(), '{"O":{"b":2},"L":[9],"K":{"a":1},"N":"n1"}')
    })

    for (let { mode, text } of [
        { mode: 'useInputFirst', text: '{"O":{"b":2},"S":"s1","L":[9]}' },
        { mode: 'useStorageFirst', text: '{"O":{"a":1,"b":1},"L":[1,2,3],"S":"s1"}' },
    ]) {
        it(`M2 initTableTags於${mode}: 同一表取優先者之整個時間戳, 不逐欄合併`, function() {
            let { s, read } = mk('{"O":{"a":1,"b":1},"S":"s1","L":[1,2,3]}')
            s.initTableTags({ O: { b: 2 }, L: [9] }, mode)
            assert.equal(read(), text)
            assert.equal(JSON.stringify(s.getTableTags()), text)
        })
    }

    for (let { mode, merged } of modes) {
        it(`M2b initTableTags於${mode}: 字串時間戳之合併結果與鍵序`, function() {
            let { s, read } = mk(STORED)
            s.initTableTags({ A: 'in', C: 'in' }, mode)
            assert.equal(read(), merged)
        })
    }

    for (let site of ['setTableTags', 'useInputFirst', 'useStorageFirst', 'useInputOnly']) {
        it(`M3 [${site}] 傳入之時間戳(Date、物件、陣列)為副本: 呼叫端其後修改之, 不影響內部狀態`, function() {
            let { s } = mk()
            let input = { D: new Date(0), O: { rev: 1 }, L: [1] }
            if (site === 'setTableTags') {
                s.setTableTags(input)
            }
            else {
                s.initTableTags(input, site)
            }
            input.D.setTime(99)
            input.O.rev = 9
            input.L.push(9)
            input.X = 'x'
            assert.deepEqual(s.getTableTags(), { D: new Date(0), O: { rev: 1 }, L: [1] })
        })
    }

    it('M4 genTag回傳之物件為副本: 使用端其後修改之或重複回傳同一物件, 不影響已存入者', function() {
        let tag = { rev: 1 }
        let { s } = mk(null, { genTag: () => tag })
        s.updateTableTag('A')
        tag.rev = 2
        s.updateTableTag('B')
        tag.rev = 3
        assert.deepEqual(s.getTableTags(), { A: { rev: 1 }, B: { rev: 2 } })
    })

    it('M5 只取傳入物件之自有屬性', function() {
        let { s } = mk()
        let input = Object.assign(Object.create({ P: 'p' }), { A: 'a1' })
        s.setTableTags(input)
        assert.deepEqual(s.getTableTags(), { A: 'a1' })
        s.initTableTags(input, 'useInputFirst')
        assert.deepEqual(s.getTableTags(), { A: 'a1' })
    })

    //R19 可以JSON表示之判定

    class Rev {
        constructor(rev) {
            this.rev = rev
        }
    }
    class Empty {}
    class NullDate extends Date {
        toJSON() {
            return null
        }
    }
    let hidden = (v, key) => Object.defineProperty(v, key, { value: NaN, enumerable: false })
    let goods = {
        'null': null,
        'false': false,
        '0': 0,
        '1.5': 1.5,
        '空字串': '',
        '字串': 't1',
        '有效之Date': new Date(0),
        '空物件': {},
        '空陣列': [],
        '巢狀': { a: [1, null, { b: false, c: new Date(0) }] },
        '無原型之物件': Object.assign(Object.create(null), { a: 1 }),
        '類別實例': new Rev(1),
        '無屬性之類別實例': new Empty(),
        'toJSON回傳字串': { toJSON: () => 'x' },
        'toJSON回傳null之外之有效物件': { toJSON: () => ({ a: [1] }) },
        'toJSON回傳null': { toJSON: () => null },
        '巢狀之toJSON回傳null': { a: [1, { toJSON: () => null }], b: { toJSON: () => ({ c: null }) } },
        'toJSON回傳null之有效Date子類別': new NullDate(0),
        '物件有不可列舉之鍵': hidden({ a: 1 }, 'x'),
        '物件有不可列舉之Symbol鍵': hidden({ a: 1 }, Symbol('x')),
        '有toJSON之物件, 其內部另有不可表示者': { toJSON: () => 'x', list: Object.assign([1], { x: 1 }), n: NaN, [Symbol('x')]: 1 },
    }
    let circular = { a: 1 }
    circular.self = circular
    let bads = {
        'undefined': undefined,
        '函數': () => {},
        'Symbol': Symbol('x'),
        'BigInt': 1n,
        'NaN': NaN,
        'Infinity': Infinity,
        '-Infinity': -Infinity,
        '無效之Date': new Date(NaN),
        'Promise': Promise.resolve('t1'),
        'Map': new Map([['a', 1]]),
        'Set': new Set([1]),
        'RegExp': /a/,
        'Error': new Error('e'),
        '循環參照': circular,
        '物件內含undefined': { a: undefined },
        '物件內含函數': { a: 1, f: () => {} },
        '巢狀之NaN': { a: { b: [1, NaN] } },
        '巢狀之Promise': { a: [Promise.resolve(1)] },
        '巢狀之無效Date': [new Date(NaN)],
        '陣列內含undefined': [undefined],
        '陣列有空位': new Array(2),
        'toJSON回傳undefined': { toJSON: () => undefined },
        'toJSON回傳NaN': { toJSON: () => NaN },
        'toJSON回傳無效之Date': { toJSON: () => new Date(NaN) },
        '陣列有索引以外之鍵': Object.assign([1], { x: 1 }),
        '陣列有不可列舉之索引以外之鍵': hidden([1], 'x'),
        '陣列有Symbol鍵': Object.assign([1], { [Symbol('x')]: 1 }),
        '物件有Symbol鍵': { a: 1, [Symbol('x')]: 1 },
        '類別實例有Symbol鍵': Object.assign(new Rev(1), { [Symbol('x')]: 1 }),
        '巢狀之陣列有索引以外之鍵': { a: [Object.assign([1], { x: 1 })] },
        '巢狀之物件有Symbol鍵': [{ a: { [Symbol('x')]: 1 } }],
        'toJSON回傳有索引以外之鍵之陣列': { toJSON: () => Object.assign([1], { x: 1 }) },
        'toJSON回傳有Symbol鍵之物件': { toJSON: () => ({ [Symbol('x')]: 1 }) },
        'toJSON拋錯': {
            toJSON: () => {
                throw new Error('boom')
            },
        },
    }

    for (let [name, v] of Object.entries(goods)) {
        it(`J1 可以JSON表示者[${name}]: 三個入口皆存入並寫檔, 不發error`, async function() {
            let { s, evs, of, read } = mk(null, { genTag: () => v })
            let text = JSON.stringify({ A: v })
            s.setTableTags({ A: v })
            assert.equal(read(), text)
            s.initTableTags({ A: v }, 'useInputOnly')
            assert.equal(read(), text)
            s.updateTableTag('A')
            await evs.wait((e) => e.type === 'changeTableTags')
            assert.equal(read(), text)
            assert.equal(JSON.stringify(of('changeTableTags')), JSON.stringify([{ A: v }]))
            assert.deepEqual(of('error'), [])
        })
    }

    for (let [name, v] of Object.entries(bads)) {

        it(`J2 不可以JSON表示者[${name}]由genTag回傳: 發一則error(含表名), 該表維持原時間戳, 不寫檔不推播`, async function() {
            let { s, fp, tr, of, read } = mk(null, { genTag: () => v })
            s.initTableTags({ A: 'a0', B: 'b0' }, 'useInputOnly')
            s.updateTableTag('A')
            await fence()
            assert.equal(of('error').length, 1)
            let e = of('error')[0]
            assert.equal(e.msg, 'invalid timeTag for updateTableTag')
            assert.equal(e.tableName, 'A')
            assert.equal(e.err.message, 'invalid opt.genTag: must return a value serializable to JSON without loss')
            assert.deepEqual(s.getTableTags(), { A: 'a0', B: 'b0' })
            assert.deepEqual(tr.types(), []) //未排入合併佇列, 故不寫檔不推播
            assert.equal(countRename(fp, () => s.clearSync()), 0) //未成為待寫
            assert.equal(read(), '{"A":"a0","B":"b0"}')
        })

        it(`J3 不可以JSON表示者[${name}]由setTableTags與initTableTags傳入: 發error而整次不作用, 同批之有效者亦不套用`, async function() {
            let { s, fp, of, read } = mk()
            s.initTableTags({ A: 'a0' }, 'useInputOnly')
            let n = countRename(fp, () => {
                s.setTableTags({ A: 'a1', X: v })
                s.initTableTags({ A: 'a1', X: v }, 'useInputFirst')
                s.initTableTags({ A: 'a1', X: v }, 'useStorageFirst')
                s.initTableTags({ A: 'a1', X: v }, 'useInputOnly')
            })
            await fence()
            assert.equal(n, 0)
            assert.deepEqual(of('error').map((e) => e.msg), ['invalid tableTags for setTableTags', ...Array(3).fill('invalid tableTags for initTableTags')])
            for (let e of of('error')) {
                assert.equal(e.err.message, 'invalid tableTags: must be serializable to JSON without loss')
            }
            assert.deepEqual(s.getTableTags(), { A: 'a0' })
            assert.equal(countRename(fp, () => s.clearSync()), 0)
            assert.equal(read(), '{"A":"a0"}')
        })

    }

    it('J3b 傳入之時間戳物件本身有Symbol鍵: 該鍵於寫檔後消失, 發error而整次不作用', async function() {
        let { s, fp, of, read } = mk()
        s.initTableTags({ A: 'a0' }, 'useInputOnly')
        let input = { A: 'a1', [Symbol('x')]: 'x1' }
        assert.equal(countRename(fp, () => {
            s.setTableTags(input)
            s.initTableTags(input, 'useInputOnly')
        }), 0)
        await fence()
        assert.deepEqual(of('error').map((e) => [e.msg, e.err.message]), [
            ['invalid tableTags for setTableTags', 'invalid tableTags: must be serializable to JSON without loss'],
            ['invalid tableTags for initTableTags', 'invalid tableTags: must be serializable to JSON without loss'],
        ])
        assert.deepEqual(s.getTableTags(), { A: 'a0' })
        assert.equal(read(), '{"A":"a0"}')
    })

    it('J4 存取器於一次存入只讀取一次, 不論位於哪一層; 存入者為該次所得之值', function() {
        let n = 0
        let next = () => {
            n++
            return n
        }
        let mkInput = () => ({
            get A() {
                return next()
            },
            B: {
                get b() {
                    return [next()]
                },
            },
        })
        let { s, read } = mk(null, { genTag: () => mkInput().B })
        s.setTableTags(mkInput())
        assert.equal(read(), '{"A":1,"B":{"b":[2]}}')
        s.initTableTags(mkInput(), 'useInputOnly')
        assert.equal(read(), '{"A":3,"B":{"b":[4]}}')
        s.updateTableTag('C')
        s.writeTableTags()
        assert.equal(read(), '{"A":3,"B":{"b":[4]},"C":{"b":[5]}}')
        assert.equal(n, 5)
    })

    it('J2b genTag回傳之物件讀取即拋錯: 發一則error(err為拋出之值), 該表維持原時間戳', async function() {
        let boom = new Error('boom')
        let { s, tr, of } = mk(null, { genTag: () => thrower(boom) })
        s.initTableTags({ A: 'a0' }, 'useInputOnly')
        s.updateTableTag('A')
        await fence()
        assert.equal(of('error').length, 1)
        assert.equal(of('error')[0].msg, 'invalid timeTag for updateTableTag')
        assert.equal(of('error')[0].tableName, 'A')
        assert.ok(of('error')[0].err === boom)
        assert.deepEqual(s.getTableTags(), { A: 'a0' })
        assert.deepEqual(tr.types(), [])
    })

    it('J2c genTag回傳不可表示之值後, 之後之有效更新照常寫檔與推播', async function() {
        let tags = [NaN, 't2']
        let { s, evs, of, read } = mk(null, { genTag: () => tags.shift() })
        s.initTableTags({ A: 'a0' }, 'useInputOnly')
        s.updateTableTag('A')
        s.updateTableTag('A')
        await evs.wait((e) => e.type === 'changeTableTags')
        assert.deepEqual(of('changeTableTags'), [{ A: 't2' }])
        assert.equal(read(), '{"A":"t2"}')
        assert.equal(of('error').length, 1)
    })

})
