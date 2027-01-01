import assert from 'assert'
import fs from 'fs'
import path from 'path'
import w from 'wsemi'
import WSyncWebdataServer from '../src/WSyncWebdataServer.mjs'
import { fence, baselineTimers, settleTimers } from './tools/syncKit.mjs'


//伺服端同步器之設定讀取(fpTableTags、genTag)與initTableTags之mode
//  規格P5: fpTableTags為寫入目標(K3例外之嚴格鍵), 未給(undefined、null)用預設'./tableTags.json'; 給了而無效(空字串、全空白、非字串、含NUL)即建構時同步拋錯(訊息不含傳入之值), 不靜默改寫預設檔
//  規格P6: initTableTags於useStorageFirst時不改寫傳入之tableTags(四種mode皆不改寫); mode無效時拋固定訊息(列出四種合法值, 不含傳入之值)
//  讀取依wsemi之getOptReader: 只讀自有屬性, 非一般物件之opt各一般鍵視為未給、嚴格鍵拋'invalid opt: must be a readable object'

//fdTmp, 測試暫存資料夾(已列gitignore), 測完刪除; 各伺服端實體一律指定fpTableTags(P5之預設路徑案以替身確認路徑, 不實際讀寫預設檔)
let fdTmp = './test/_tmp/unit-serverOpt'

let nFp = 0
let fpOf = () => {
    nFp++
    return `${fdTmp}/tableTags-${nFp}.json`
}

//spyFs, 暫時記錄fs之寫入類呼叫(writeFileSync、renameSync、mkdirSync), 其餘照常
let spyFs = () => {
    let names = ['writeFileSync', 'renameSync', 'mkdirSync']
    let origs = {}
    let calls = []
    for (let name of names) {
        origs[name] = fs[name]
        fs[name] = function(...args) {
            calls.push({ name, target: String(args[0]) })
            return origs[name].apply(this, args)
        }
    }
    return {
        calls,
        restore: () => {
            for (let name of names) {
                fs[name] = origs[name]
            }
        },
    }
}

//effectivePath, 建立伺服端並以existsSync之替身取得其讀檔時使用之路徑(替身回傳false, 不實際讀檔)
let effectivePath = (opt) => {
    let s = new WSyncWebdataServer(w.evem(), opt)
    let orig = fs.existsSync
    let paths = []
    fs.existsSync = (p) => {
        paths.push(p)
        return false
    }
    try {
        s.readTableTags()
    }
    finally {
        fs.existsSync = orig
        s.clearSync()
    }
    return paths
}


describe('WSyncWebdataServer 設定讀取與initTableTags', function() {

    //測完作用中之計時器須回到測前(否則行程不會結束)
    let n0 = 0
    before(async function() {
        n0 = await baselineTimers()
        fs.rmSync(fdTmp, { recursive: true, force: true })
        fs.mkdirSync(fdTmp, { recursive: true })
    })
    after(async function() {
        fs.rmSync(fdTmp, { recursive: true, force: true })
        await settleTimers(n0, 'WSyncWebdataServer 設定讀取')
    })

    //P5 無效之fpTableTags: [標籤, 輸入值, 訊息]
    let rowsInvalid = [
        [`''(空字串)`, '', 'invalid opt.fpTableTags: must be a non-empty string'],
        [`'   '(全空白)`, '   ', 'invalid opt.fpTableTags: must be a non-blank string'],
        [`'\\u3000'(全形空白)`, '\u3000', 'invalid opt.fpTableTags: must be a non-blank string'],
        [`'\\t\\n'(定位與換行)`, '\t\n', 'invalid opt.fpTableTags: must be a non-blank string'],
        ['123(數字)', 123, 'invalid opt.fpTableTags: must be a non-empty string'],
        ['0', 0, 'invalid opt.fpTableTags: must be a non-empty string'],
        ['false', false, 'invalid opt.fpTableTags: must be a non-empty string'],
        ['true', true, 'invalid opt.fpTableTags: must be a non-empty string'],
        ['NaN', NaN, 'invalid opt.fpTableTags: must be a non-empty string'],
        ['[](陣列)', ['a.json'], 'invalid opt.fpTableTags: must be a non-empty string'],
        ['{}(物件)', {}, 'invalid opt.fpTableTags: must be a non-empty string'],
        ['函數', () => 'a.json', 'invalid opt.fpTableTags: must be a non-empty string'],
        ['5n(BigInt)', 5n, 'invalid opt.fpTableTags: must be a non-empty string'],
        ['Symbol', Symbol('s'), 'invalid opt.fpTableTags: must be a non-empty string'],
        ['含NUL之字串', 'SECRET-a\0b.json', 'invalid opt.fpTableTags: must not contain a NUL character'],
    ]
    for (let [label, v, msg] of rowsInvalid) {
        it(`P5 fpTableTags=${label}: 建構時同步拋錯, 訊息不含傳入之值, 不改用預設檔`, function() {
            let inst = w.evem()
            let spy = spyFs()
            try {
                assert.throws(() => {
                    new WSyncWebdataServer(inst, { fpTableTags: v })
                }, (err) => {
                    assert.ok(err instanceof Error)
                    assert.strict.equal(err.message, msg)
                    assert.ok(!err.message.includes('SECRET'))
                    return true
                })
            }
            finally {
                spy.restore()
            }
            assert.strict.equal(inst.readTableTags, undefined) //未建立同步器(方法未掛上實體)
            assert.strict.deepEqual(spy.calls, []) //不寫檔、不建資料夾
        })
    }

    it('P5 檢查順序不變: instWConverServer非EventEmitter者先拋其訊息, 再檢查fpTableTags', function() {
        assert.throws(() => {
            new WSyncWebdataServer({ a: 1 }, { fpTableTags: '' })
        }, /instWConverServer is not an EventEmitter/)
        assert.throws(() => {
            new WSyncWebdataServer(w.evem(), { fpTableTags: '' })
        }, /invalid opt\.fpTableTags/)
    })

    //P5 未給與有效: 實際使用之路徑
    //chkAbs, 實際使用者須為絕對路徑(R22: 建構當下即定案), 且所指之位置與相對路徑p於目前工作目錄所指者相同; 非Windows者保留'.'之段, 故兩者皆經path.resolve後比對
    let chkAbs = (paths, p) => {
        assert.strict.equal(paths.length, 1)
        assert.ok(path.isAbsolute(paths[0]), paths[0])
        assert.strict.equal(path.resolve(paths[0]), path.resolve(p))
    }

    it('P5 fpTableTags未給(opt未給、null、{}、鍵為undefined或null)時用預設路徑./tableTags.json', function() {
        for (let opt of [undefined, null, {}, { fpTableTags: undefined }, { fpTableTags: null }, { genTag: () => 'x' }]) {
            chkAbs(effectivePath(opt), './tableTags.json')
        }
    })

    it('P5 fpTableTags為有效字串時所指之位置不變(不trim、不改寫名稱; 含冒號、尾端空白、相對路徑), 絕對路徑者原樣使用', function() {
        for (let p of [`${fdTmp}/a.json`, `${fdTmp}/a:b.json`, `${fdTmp}/a.json `, 'relative-name.json', `${fdTmp}/${'x'.repeat(100)}.json`]) {
            chkAbs(effectivePath({ fpTableTags: p }), p)
        }
        for (let p of [path.resolve(fdTmp, 'a.json'), path.resolve(fdTmp, 'a.json').replaceAll('\\', '/'), `${path.resolve(fdTmp)}/../a.json`]) {
            assert.strict.deepEqual(effectivePath({ fpTableTags: p }), [p]) //R22: 絕對路徑不改寫(分隔字元、..皆保留)
        }
    })

    it('P5 opt非一般物件(陣列、字串、數字、函數、類別實例、原型非Object.prototype者)時建構拋錯invalid opt, null與undefined視為未給', function() {
        class A {
            constructor() {
                this.fpTableTags = `${fdTmp}/class.json`
            }
        }
        for (let opt of [[], 'abc', 5, true, () => {}, new A(), Object.create({ fpTableTags: `${fdTmp}/proto.json` })]) {
            assert.throws(() => {
                new WSyncWebdataServer(w.evem(), opt)
            }, (err) => {
                assert.strict.equal(err.message, 'invalid opt: must be a readable object')
                return true
            })
        }
        for (let opt of [null, undefined]) {
            let s = new WSyncWebdataServer(w.evem(), opt)
            s.clearSync()
        }
    })

    it('P5 opt之fpTableTags只讀自有屬性且只讀一次(存取器計數), 其餘鍵(genTag、onTrace、logDetail、funLog)各讀一次', function() {
        let reads = {}
        let opt = {}
        let vals = { fpTableTags: fpOf(), genTag: () => 'x', onTrace: null, logDetail: false, funLog: null }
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
        let s = new WSyncWebdataServer(w.evem(), opt)
        s.clearSync()
        assert.strict.deepEqual(reads, { fpTableTags: 1, genTag: 1, onTrace: 1, logDetail: 1, funLog: 1 })
    })

    it('P5 genTag為函數時採用; 非函數(字串、數字、null、未給)時用內建產生器(回傳含|之字串)', async function() {
        for (let genTag of [() => 'mine', 'x', 5, null, undefined, {}]) {
            let s = new WSyncWebdataServer(w.evem(), { fpTableTags: fpOf(), genTag })
            try {
                s.initTableTags({}, 'useInputOnly')
                s.updateTableTag('A')
                let v = s.getTableTags().A
                if (typeof genTag === 'function') {
                    assert.strict.equal(v, 'mine')
                }
                else {
                    assert.ok(typeof v === 'string' && v.includes('|'))
                    let parts = v.split('|')
                    assert.strict.equal(parts.length, 2) //內建產生器: 時間字串加'|'加隨機碼
                    assert.strict.equal(parts[1].length, 6) //隨機碼為6碼(既有行為)
                }
            }
            finally {
                s.clearSync()
            }
        }
    })

    it('S1 opt之各鍵於建構入口預讀快照: 較後讀之存取器(logDetail)改寫較前之鍵(fpTableTags)時, 仍採入口之值', function() {
        //規格(getOptReader之keys): 入口依序預讀keys之各鍵(快照); 無此預讀時, fpTableTags於建構子後段才讀而得被改寫後之值
        let fpA = fpOf()
        let fpB = fpOf()
        let opt = { fpTableTags: fpA, genTag: () => 'g' }
        Object.defineProperty(opt, 'logDetail', {
            enumerable: true,
            get() {
                opt.fpTableTags = fpB
                return false
            },
        })
        let s = new WSyncWebdataServer(w.evem(), opt)
        try {
            s.initTableTags({ A: 'a0' }, 'useInputOnly')
            assert.ok(fs.existsSync(fpA))
            assert.ok(!fs.existsSync(fpB))
        }
        finally {
            s.clearSync()
        }
    })

    it('D1 opt.debug為true時, 無效之genTag輸出一則固定警告(無傳入之值), 有效者與已宣告之鍵不警告, 未宣告之鍵(如舊名fnTableTags)提示unknown', function() {
        //規格(getOptReader規則7、13); 同tag同key每行程一次, 故本案之key組合不與他案重複
        let msgs = []
        let funLog = (msg, info) => {
            if (typeof msg === 'string' && info && info.fn) { //getOptReader之警告(第二參數含fn); 其他診斷輸出不計
                msgs.push([msg, info.reason, info.key])
            }
        }
        let TAG = '[w-sync-webdata WSyncWebdataServer]'

        //有效: 不警告
        let s1 = new WSyncWebdataServer(w.evem(), { debug: true, funLog, fpTableTags: fpOf(), genTag: () => 'g', logDetail: false, onTrace: null })
        s1.clearSync()
        assert.strict.deepEqual(msgs, [])

        //無效: unknown於入口先提示, 其後為genTag之警告
        let s2 = new WSyncWebdataServer(w.evem(), { debug: true, funLog, fpTableTags: fpOf(), genTag: 'secret-v', fnTableTags: './legacy.json' })
        s2.clearSync()
        assert.strict.deepEqual(msgs, [
            [`${TAG} invalid opt.fnTableTags: unknown option, ignored`, 'unknown', 'fnTableTags'],
            [`${TAG} invalid opt.genTag: must be a function, using default the built-in random tag generator`, 'invalid', 'genTag'],
        ])
        assert.ok(!msgs.some((m) => m[0].includes('secret-v') || m[0].includes('legacy'))) //不含傳入之值
    })

    //P6 initTableTags之mode
    let mkWithStorage = (storage) => {
        let fp = fpOf()
        if (storage !== null) {
            fs.writeFileSync(fp, storage, 'utf8')
        }
        let s = new WSyncWebdataServer(w.evem(), { fpTableTags: fp, genTag: () => 'g' })
        return { s, fp }
    }

    it('P6 useStorageFirst不改寫傳入之tableTags(傳入物件之內容與鍵序皆不變), 且合併結果與修前相同', function() {
        let { s, fp } = mkWithStorage('{"B":"st2","A":"st1"}')
        try {
            let input = { A: 'in1', C: 'in3' }
            let snap = JSON.stringify(input)
            s.initTableTags(input, 'useStorageFirst')
            assert.strict.equal(JSON.stringify(input), snap) //傳入者未被改寫(修前被併入B並以A之儲存值覆蓋)
            assert.strict.deepEqual(s.getTableTags(), { A: 'st1', C: 'in3', B: 'st2' })
            assert.strict.equal(fs.readFileSync(fp, 'utf8'), '{"A":"st1","C":"in3","B":"st2"}') //檔案內容(含鍵序)與修前相同
        }
        finally {
            s.clearSync()
        }
    })

    it('P6 useStorageFirst之內部狀態與傳入物件分離: 其後之updateTableTag不影響傳入物件', function() {
        let { s } = mkWithStorage('{"B":"st2"}')
        try {
            let input = { A: 'in1' }
            s.initTableTags(input, 'useStorageFirst')
            s.updateTableTag('Z')
            assert.strict.deepEqual(input, { A: 'in1' })
            assert.strict.equal(s.getTableTags().Z, 'g')
        }
        finally {
            s.clearSync()
        }
    })

    it('P6 useStorageFirst可傳入凍結之物件(不寫入傳入者)', function() {
        let { s } = mkWithStorage('{"B":"st2"}')
        try {
            let input = Object.freeze({ A: 'in1' })
            s.initTableTags(input, 'useStorageFirst')
            assert.strict.deepEqual(s.getTableTags(), { A: 'in1', B: 'st2' })
        }
        finally {
            s.clearSync()
        }
    })

    it('P6 其餘mode亦不改寫傳入物件(useInputFirst、useStorageOnly、useInputOnly), 其後修改傳入物件(含巢狀值)亦不影響內部狀態', function() {
        for (let mode of ['useInputFirst', 'useStorageOnly', 'useInputOnly']) {
            let { s } = mkWithStorage('{"B":"st2"}')
            try {
                let input = { A: 'in1', N: { rev: 1 } }
                s.initTableTags(input, mode)
                s.updateTableTag('Z')
                assert.strict.deepEqual(input, { A: 'in1', N: { rev: 1 } }, mode)
                let tags = JSON.stringify(s.getTableTags())
                input.A = 'x'
                input.N.rev = 9
                assert.strict.equal(JSON.stringify(s.getTableTags()), tags, mode)
            }
            finally {
                s.clearSync()
            }
        }
    })

    it('P6 有名為length之表且時間戳為整數時, 四種mode與setTableTags之結果皆含各表', function() {
        let storage = '{"length":9,"B":"st2"}'
        let expected = {
            useInputFirst: '{"length":2,"B":"st2","A":5}',
            useStorageFirst: '{"length":9,"A":5,"B":"st2"}',
            useInputOnly: '{"length":2,"A":5}',
            useStorageOnly: '{"length":9,"B":"st2"}',
        }
        for (let mode of Object.keys(expected)) {
            let { s, fp } = mkWithStorage(storage)
            try {
                s.initTableTags({ length: 2, A: 5 }, mode)
                assert.strict.equal(fs.readFileSync(fp, 'utf8'), expected[mode], mode)
                assert.strict.equal(JSON.stringify(s.getTableTags()), expected[mode], mode)
                s.setTableTags({ length: 0, C: 1 })
                assert.strict.deepEqual(s.getTableTags(), { ...JSON.parse(expected[mode]), length: 0, C: 1 }, mode)
            }
            finally {
                s.clearSync()
            }
        }
    })

    it('P6 四種mode之結果與寫入之檔案內容(含鍵序)固定(與修前相同)', function() {
        let storage = '{"B":"st2","A":"st1"}'
        let expected = {
            useInputFirst: '{"B":"st2","A":"in1","C":"in3"}',
            useStorageFirst: '{"A":"st1","C":"in3","B":"st2"}',
            useInputOnly: '{"A":"in1","C":"in3"}',
            useStorageOnly: '{"B":"st2","A":"st1"}',
        }
        for (let mode of Object.keys(expected)) {
            let { s, fp } = mkWithStorage(storage)
            try {
                s.initTableTags({ A: 'in1', C: 'in3' }, mode)
                assert.strict.equal(fs.readFileSync(fp, 'utf8'), expected[mode], mode)
            }
            finally {
                s.clearSync()
            }
        }
        //未給mode用預設useInputFirst
        let { s, fp } = mkWithStorage(storage)
        try {
            s.initTableTags({ A: 'in1', C: 'in3' })
            assert.strict.equal(fs.readFileSync(fp, 'utf8'), expected.useInputFirst)
        }
        finally {
            s.clearSync()
        }
    })

    it('P6 mode無效時同步拋固定訊息(列出四種合法值, 不含傳入之值), 且不讀寫檔案', function() {
        let { s, fp } = mkWithStorage('{"B":"st2"}')
        try {
            let spy = spyFs()
            try {
                for (let mode of ['invalidMode', 'SECRET-mode', 'useinputfirst', 123, {}, [], null, '', true]) {
                    assert.throws(() => {
                        s.initTableTags({ A: 'in1' }, mode)
                    }, (err) => {
                        assert.strict.equal(err.message, `invalid mode: must be one of 'useInputFirst', 'useStorageFirst', 'useInputOnly', 'useStorageOnly'`)
                        assert.ok(!err.message.includes('SECRET'))
                        return true
                    })
                }
            }
            finally {
                spy.restore()
            }
            assert.strict.deepEqual(spy.calls, []) //拋錯前未寫檔
            assert.strict.equal(fs.readFileSync(fp, 'utf8'), '{"B":"st2"}')
        }
        finally {
            s.clearSync()
        }
    })

    it('P6 釋放後initTableTags不作用(即使mode無效亦不拋錯); tableTags非物件時發error事件而不檢查mode', async function() {
        let { s } = mkWithStorage('{"B":"st2"}')
        let errs = []
        s.on('error', (msg) => {
            errs.push(msg)
        })
        s.initTableTags('not-an-object', 'invalidMode') //非物件: 發error事件, 不拋錯
        await fence()
        assert.strict.deepEqual(errs.map((v) => v.msg), ['invalid tableTags for initTableTags'])
        s.clearSync()
        s.initTableTags({ A: 'a' }, 'invalidMode') //已釋放: 不作用
    })

})
