import assert from 'assert'
import fs from 'fs'
import path from 'path'
import { inspect } from 'util'
import w from 'wsemi'
import WSyncWebdataServer from '../src/WSyncWebdataServer.mjs'
import { traceRec } from './tools/timeKit.mjs'
import { fence, baselineTimers, settleTimers } from './tools/syncKit.mjs'


//伺服端同步器對時間戳檔之讀(P3)與寫(P4)
//  規格P3: 檔案不存在 -> {}且不發事件; 檔案存在但無法讀取、不是有效JSON、或內容不是一般物件(null、陣列、字串、數字、布林) -> 只發一次error事件(msg為'readTableTags catch', err.message為固定詞彙且不含檔案路徑與內容, 原因接於err.cause)並回傳{}, 初始化續行並寫入新內容(時間戳可重建, 不停止、不另存損壞檔); {}為有效內容, 不發事件
//  規格P4: 寫檔先寫同夾暫存檔再改名取代(wsemi之fsWriteTextAtomic), 中斷時舊檔位元組不變且無暫存殘留; 上層資料夾不存在時維持失敗(不自動建立); 改名遇占用類錯誤至多重試1次(主執行緒阻塞上限約100ms); 失敗時發error事件並保留待寫旗標, 之後之更新或釋放可再寫成功; 檔案內容(序列化結果)與修前相同

//fdTmp, 測試暫存資料夾(已列gitignore), 測完刪除
let fdTmp = './test/_tmp/unit-serverFile'

//SENT, 哨兵: 檔案內容與路徑含此字串, 事件之err.message不得含
const SENT = 'SENTINEL-9f3a'

let nFp = 0
let fpOf = (ext = 'json') => {
    nFp++
    return `${fdTmp}/tags-${SENT}-${nFp}.${ext}`
}

//dump, 完整展開(含不可列舉之cause)
let dump = (v) => {
    return inspect(v, { depth: 8, showHidden: true, breakLength: Infinity })
}

//mkServer, 建立伺服端並記錄error事件; rec.wait以事件同步(防懸置上限5秒)
let mkServer = (fp, opt = {}) => {
    let s = new WSyncWebdataServer(w.evem(), { fpTableTags: fp, genTag: () => 'g1', ...opt })
    let rec = traceRec({ guard: 5000 })
    s.on('error', (msg) => {
        rec.on({ type: 'error', msg })
    })
    let errs = () => {
        return rec.events.filter((e) => e.type === 'error').map((e) => e.msg)
    }
    return { s, rec, errs }
}

//injectReadOnce, 暫時令fs.readFileSync於讀指定檔時拋錯一次(模擬檔案存在但無法讀取, 如權限不足), 其餘照常
let injectReadOnce = (fp, code = 'EACCES') => {
    let orig = fs.readFileSync
    let target = path.resolve(fp)
    let hits = 0
    fs.readFileSync = function(f, ...args) {
        if (hits === 0 && typeof f === 'string' && path.resolve(f) === target) {
            hits++
            let err = new Error(`${code}: permission denied, open '${target}'`)
            err.code = code
            throw err
        }
        return orig.call(this, f, ...args)
    }
    return {
        hits: () => hits,
        restore: () => {
            fs.readFileSync = orig
        },
    }
}

//injectRename, 暫時令fs.renameSync於目標為指定檔時拋錯(模擬Windows下目標被他行程開著之占用), 記錄呼叫次數
let injectRename = (fp, code = 'EPERM') => {
    let orig = fs.renameSync
    let target = path.resolve(fp)
    let calls = []
    fs.renameSync = function(from, to, ...args) {
        if (path.resolve(String(to)) === target) {
            calls.push(String(to))
            let err = new Error(`${code}: operation not permitted, rename '${from}' -> '${to}'`)
            err.code = code
            throw err
        }
        return orig.call(this, from, to, ...args)
    }
    return {
        calls,
        restore: () => {
            fs.renameSync = orig
        },
    }
}

//injectWriteHalf, 暫時令fs.writeFileSync於寫入fdTmp下之檔時只寫入半份內容即拋ENOSPC(模擬寫到一半中斷): 就地寫入者其目標被截成半份, 先寫暫存檔者只留下半份暫存檔
let injectWriteHalf = () => {
    let orig = fs.writeFileSync
    let base = path.resolve(fdTmp)
    let hits = []
    fs.writeFileSync = function(f, data, ...args) {
        if (typeof f === 'string' && path.resolve(f).startsWith(base)) {
            hits.push(path.resolve(f))
            orig.call(this, f, 'HALF') //預設旗標w: 目標存在時截斷
            let err = new Error('ENOSPC: no space left on device, write')
            err.code = 'ENOSPC'
            throw err
        }
        return orig.call(this, f, data, ...args)
    }
    return {
        hits,
        restore: () => {
            fs.writeFileSync = orig
        },
    }
}


describe('WSyncWebdataServer 時間戳檔之讀(P3)與寫(P4)', function() {

    //測完作用中之計時器須回到測前(否則行程不會結束)
    let n0 = 0
    before(async function() {
        n0 = await baselineTimers()
        fs.rmSync(fdTmp, { recursive: true, force: true })
        fs.mkdirSync(fdTmp, { recursive: true })
    })
    after(async function() {
        fs.rmSync(fdTmp, { recursive: true, force: true })
        await settleTimers(n0, 'WSyncWebdataServer 時間戳檔之讀寫')
    })

    //P3 狀態表: 檔案狀態(列) x mode(欄); content為檔案內容(null為檔案不存在), inject為注入之讀檔錯誤碼, why為應發之事件(null為不發事件)之err.message尾段, storage為讀取結果
    let NOT_JSON = 'can not read tableTags: file is not valid JSON'
    let NOT_OBJ = 'can not read tableTags: file is not a JSON object'
    let NOT_READ = 'can not read tableTags: file is not readable'
    let states = [
        { key: '檔案不存在', content: null, why: null, storage: {} },
        { key: '空檔(0位元組)', content: '', why: NOT_JSON, storage: {} },
        { key: '全空白', content: '  \n ', why: NOT_JSON, storage: {} },
        { key: '寫到一半之半截檔', content: `{"A":"${SENT}","B":`, why: NOT_JSON, storage: {} },
        { key: '開頭帶BOM之有效JSON', content: '\uFEFF{"A":"st1"}', why: NOT_JSON, storage: {} },
        { key: 'null', content: 'null', why: NOT_OBJ, storage: {} },
        { key: '陣列', content: `["${SENT}",2]`, why: NOT_OBJ, storage: {} },
        { key: '字串', content: `"${SENT}"`, why: NOT_OBJ, storage: {} },
        { key: '數字', content: '12', why: NOT_OBJ, storage: {} },
        { key: '布林', content: 'true', why: NOT_OBJ, storage: {} },
        { key: '{}(有效之空物件)', content: '{}', why: null, storage: {} },
        { key: '一般物件', content: '{"A":"st1","B":"st2"}', why: null, storage: { A: 'st1', B: 'st2' } },
        { key: '存在但無法讀取(注入EACCES)', content: '{"A":"st1","B":"st2"}', inject: 'EACCES', why: NOT_READ, storage: {} },
    ]

    //各mode之應然: reads為是否讀檔(useInputOnly不讀), tags(storage)為初始化後之內部時間戳(輸入固定為{A:'in1'})
    let modes = [
        { mode: 'useInputOnly', reads: false, tags: () => ({ A: 'in1' }), text: () => '{"A":"in1"}' },
        { mode: 'useStorageOnly', reads: true, tags: (st) => st, text: (st) => JSON.stringify(st) },
        { mode: 'useInputFirst', reads: true, tags: (st) => ({ ...st, A: 'in1' }), text: (st) => JSON.stringify({ ...st, A: 'in1' }) },
        { mode: 'useStorageFirst', reads: true, tags: (st) => ({ A: 'in1', ...st }), text: (st) => JSON.stringify({ A: 'in1', ...st }) },
    ]

    for (let st of states) {
        for (let m of modes) {
            it(`P3 [${st.key}] x [${m.mode}]: ${st.why !== null && m.reads ? '發一次read錯誤事件, 續行並寫入新內容' : '不發事件'}`, async function() {
                let fp = fpOf()
                if (st.content !== null) {
                    fs.writeFileSync(fp, st.content, 'utf8')
                }
                let { s, errs } = mkServer(fp)
                let inj = st.inject ? injectReadOnce(fp, st.inject) : null
                try {
                    s.initTableTags({ A: 'in1' }, m.mode)
                }
                finally {
                    if (inj) {
                        inj.restore()
                    }
                }
                await fence() //error事件由1ms計時器派發, 柵欄之後皆已派發
                let tags = s.getTableTags()
                let text = fs.readFileSync(fp, 'utf8')
                s.clearSync()
                let ee = errs()
                if (st.why !== null && m.reads) {
                    assert.strict.equal(ee.length, 1) //恰一次(不重複、不漏)
                    assert.strict.deepEqual(Object.keys(ee[0]).sort(), ['err', 'msg'])
                    assert.strict.equal(ee[0].msg, 'readTableTags catch')
                    assert.ok(ee[0].err instanceof Error)
                    assert.strict.equal(ee[0].err.message, st.why) //固定詞彙
                    assert.ok(!ee[0].err.message.includes(SENT) && !ee[0].err.message.includes(path.basename(fp))) //不含檔案內容與路徑
                }
                else {
                    assert.strict.deepEqual(ee, [])
                }
                if (st.inject) {
                    assert.strict.equal(inj.hits(), m.reads ? 1 : 0) //useInputOnly不讀檔
                }
                assert.strict.deepEqual(tags, m.tags(st.storage)) //初始化續行, 結果依mode
                assert.strict.equal(text, m.text(st.storage)) //初始化寫入新內容(損壞檔被取代)
            })
        }
    }

    it('P3 readTableTags直接呼叫: 各狀態之回傳值與事件數(每次呼叫至多一次)', async function() {
        for (let st of states) {
            let fp = fpOf()
            if (st.content !== null) {
                fs.writeFileSync(fp, st.content, 'utf8')
            }
            let { s, errs } = mkServer(fp)
            try {
                let inj = st.inject ? injectReadOnce(fp, st.inject) : null
                let r1 = null
                try {
                    r1 = s.readTableTags()
                }
                finally {
                    if (inj) {
                        inj.restore()
                    }
                }
                assert.strict.deepEqual(r1, st.storage, st.key)
                await fence()
                assert.strict.equal(errs().length, st.why === null ? 0 : 1, st.key)
                let r2 = s.readTableTags() //再讀一次(注入已還原, 讀得到真實內容)
                await fence()
                if (st.inject) {
                    assert.strict.deepEqual(r2, JSON.parse(st.content), st.key) //無法讀取為暫時性之注入, 第二次讀到真實內容
                    assert.strict.equal(errs().length, 1, st.key) //第二次讀成功, 不再發事件
                }
                else {
                    assert.strict.equal(errs().length, st.why === null ? 0 : 2, st.key) //壞檔每次讀皆發一次
                }
            }
            finally {
                s.clearSync()
            }
        }
    })

    it('P3 事件之err: 固定詞彙且不含檔案內容與路徑; JSON語法錯誤接cause(SyntaxError), 空檔與非物件無cause; 無法讀取接cause並帶errno', async function() {
        let get1 = async (content, inject = null) => {
            let fp = fpOf()
            fs.writeFileSync(fp, content, 'utf8')
            let { s, errs } = mkServer(fp)
            let inj = inject ? injectReadOnce(fp, inject) : null
            try {
                s.readTableTags()
            }
            finally {
                if (inj) {
                    inj.restore()
                }
            }
            await fence()
            s.clearSync()
            assert.strict.equal(errs().length, 1)
            return { err: errs()[0].err, fp }
        }

        //JSON語法錯誤(內容含哨兵): 訊息固定, 原因接於cause(不可列舉; 預設輸出不讀cause)
        let a = await get1(`{"A": ${SENT}`)
        assert.strict.equal(a.err.message, NOT_JSON)
        assert.ok(a.err.cause instanceof Error)
        assert.ok(a.err.cause instanceof SyntaxError)
        assert.ok(!Object.keys(a.err).includes('cause')) //cause為不可列舉之自有屬性
        assert.ok(Object.hasOwn(a.err, 'cause'))
        assert.ok(!a.err.message.includes(SENT))

        //空檔: wsemi之j2o於輸入為空字串時不經診斷出口, 故無cause(以有無取回之旗標判斷, 不以cause為null判斷)
        let b = await get1('')
        assert.strict.equal(b.err.message, NOT_JSON)
        assert.ok(!Object.hasOwn(b.err, 'cause'))

        //非物件: 無cause
        let c = await get1(`["${SENT}"]`)
        assert.strict.equal(c.err.message, NOT_OBJ)
        assert.ok(!Object.hasOwn(c.err, 'cause'))

        //無法讀取: cause為原生錯誤之遮罩副本, errno複製於err.code(使預設輸出之安全摘要仍有errCode)
        let d = await get1('{"A":"a"}', 'EACCES')
        assert.strict.equal(d.err.message, NOT_READ)
        assert.strict.equal(d.err.code, 'EACCES')
        assert.ok(d.err.cause instanceof Error)
        assert.ok(dump(d.err).includes('EACCES'))
        assert.ok(!d.err.message.includes(path.basename(d.fp)))
    })

    it('P3 讀檔失敗之事件經getDiag之預設輸出(無error監聽者): 固定標籤與安全摘要(errType、errCode), 不含哨兵與路徑, console僅一則', async function() {
        let fp = fpOf()
        fs.writeFileSync(fp, `{"A": ${SENT}`, 'utf8')
        let s = new WSyncWebdataServer(w.evem(), { fpTableTags: fp, genTag: () => 'g1' })
        let ce = console.error
        let logs = []
        console.error = (...args) => {
            logs.push(args)
        }
        try {
            s.readTableTags()
            await fence()
        }
        finally {
            console.error = ce
            s.clearSync()
        }
        assert.strict.equal(logs.length, 1)
        let all = dump(logs)
        assert.ok(!all.includes(SENT))
        assert.ok(!all.includes(path.basename(fp)))
        assert.ok(all.includes('readTableTags catch'))
    })

    it('P3 讀檔失敗(讀到目錄)之err.code(EISDIR)保留, 一次事件', async function() {
        let fp = fdTmp //資料夾本身: existsSync為true, readFileSync拋EISDIR
        let { s, errs } = mkServer(fp)
        try {
            assert.strict.deepEqual(s.readTableTags(), {})
            await fence()
        }
        finally {
            s.clearSync()
        }
        assert.strict.equal(errs().length, 1)
        assert.strict.equal(errs()[0].msg, 'readTableTags catch')
        assert.strict.equal(errs()[0].err.message, NOT_READ)
        assert.strict.equal(errs()[0].err.code, 'EISDIR')
    })

    //P4 寫檔
    let dirList = () => {
        return fs.readdirSync(fdTmp).filter((n) => n.includes(SENT)).sort()
    }

    it('P4 正常寫入: 內容為序列化結果(與修前相同), 無暫存殘留', async function() {
        let fp = fpOf()
        let { s, errs } = mkServer(fp)
        let before = dirList()
        try {
            s.initTableTags({ B: 'b', A: 'a' }, 'useInputOnly')
            await fence()
            assert.strict.equal(fs.readFileSync(fp, 'utf8'), '{"B":"b","A":"a"}')
            assert.strict.deepEqual(dirList(), [...before, path.basename(fp)].sort()) //只多出目標檔
            assert.strict.deepEqual(errs(), [])
        }
        finally {
            s.clearSync()
        }
    })

    it('P4 改名遇占用(EPERM): 舊檔位元組不變、無暫存殘留、發一則error(固定詞彙、帶errno)、改名只試2次(1次加1次重試)、阻塞有上限', async function() {
        let fp = fpOf()
        let { s, rec, errs } = mkServer(fp)
        s.initTableTags({ A: 'a0' }, 'useInputOnly')
        let oldBytes = fs.readFileSync(fp)
        let listBefore = dirList()
        let inj = injectRename(fp, 'EPERM')
        let ms = 0
        try {
            s.updateTableTag('A') //待寫旗標成立; 合併窗口屆滿後flush寫檔(改名失敗)
            let t0 = performance.now()
            await rec.wait((e) => e.type === 'error')
            ms = performance.now() - t0
        }
        finally {
            inj.restore()
        }
        await fence()
        let ee = errs()
        assert.strict.equal(ee.length, 1)
        assert.strict.equal(ee[0].msg, 'writeTableTags catch')
        assert.ok(ee[0].err instanceof Error)
        assert.strict.equal(ee[0].err.message, 'can not write tableTags: operation failed (code EPERM)')
        assert.strict.equal(ee[0].err.code, 'EPERM')
        assert.ok(!ee[0].err.message.includes(path.basename(fp)))
        assert.ok(Object.prototype.hasOwnProperty.call(ee[0].err, 'cause')) //原生原因接於cause(同R13), 原生錯誤在其內
        assert.strict.equal(ee[0].err.cause.step, 'commit')
        assert.strict.equal(ee[0].err.cause.err.code, 'EPERM')
        assert.ok(fs.readFileSync(fp).equals(oldBytes)) //舊檔位元組不變
        assert.strict.deepEqual(dirList(), listBefore) //無暫存殘留
        assert.strict.equal(inj.calls.length, 2) //opt.retries為1: 首次加1次重試, 重試前同步等待約50ms(預設retries為3則共4次)
        assert.ok(ms < 5000, `ms=${ms}`) //只防懸置; 阻塞上限以改名次數佐證(wsemi於重試前等待50ms*n)
        s.clearSync() //回收(釋放時之落檔見下一案)
    })

    it('P4 改名失敗後待寫旗標仍在: 之後釋放(clearSync)可寫入新內容, 且不重複發error', async function() {
        let fp = fpOf()
        let { s, rec, errs } = mkServer(fp)
        s.initTableTags({ A: 'a0' }, 'useInputOnly')
        let inj = injectRename(fp, 'EPERM')
        try {
            s.updateTableTag('A')
            await rec.wait((e) => e.type === 'error')
        }
        finally {
            inj.restore()
        }
        assert.strict.equal(fs.readFileSync(fp, 'utf8'), '{"A":"a0"}') //失敗: 舊內容
        s.clearSync() //占用已解除: 待寫旗標仍在, 且檔案仍為本實體最後寫入之內容, 故落檔新內容
        assert.strict.equal(fs.readFileSync(fp, 'utf8'), '{"A":"g1"}')
        assert.strict.equal(errs().length, 1) //釋放時之落檔成功, 不再發error
        assert.strict.deepEqual(dirList().filter((n) => n.endsWith('.tmp')), [])
    })

    it('P4 改名失敗後再呼叫writeTableTags成功: 寫入新內容, 待寫旗標清除(之後釋放不再寫檔)', async function() {
        let fp = fpOf()
        let { s, rec, errs } = mkServer(fp)
        s.initTableTags({ A: 'a0' }, 'useInputOnly')
        let inj = injectRename(fp, 'EPERM')
        try {
            s.updateTableTag('A')
            await rec.wait((e) => e.type === 'error')
        }
        finally {
            inj.restore()
        }
        s.writeTableTags()
        assert.strict.equal(fs.readFileSync(fp, 'utf8'), '{"A":"g1"}')
        await fence()
        assert.strict.equal(errs().length, 1)

        //旗標已清除: 釋放時不再寫檔(以改名之替身計次: 0次)
        let again = injectRename(fp, 'EPERM')
        try {
            s.clearSync()
        }
        finally {
            again.restore()
        }
        assert.strict.equal(again.calls.length, 0)
        assert.strict.deepEqual(errs().length, 1)
    })

    it('P4 寫到一半中斷(ENOSPC): 舊檔位元組不變、半份暫存檔被清除、發一則error(固定詞彙、帶errno), 之後寫入可成功', async function() {
        let fp = fpOf()
        let { s, rec, errs } = mkServer(fp)
        s.initTableTags({ A: 'a0' }, 'useInputOnly')
        let oldBytes = fs.readFileSync(fp)
        let listBefore = dirList()
        let inj = injectWriteHalf()
        try {
            s.updateTableTag('A')
            await rec.wait((e) => e.type === 'error')
        }
        finally {
            inj.restore()
        }
        await fence()
        let ee = errs()
        assert.strict.equal(ee.length, 1)
        assert.strict.equal(ee[0].msg, 'writeTableTags catch')
        assert.strict.equal(ee[0].err.message, 'can not write tableTags: operation failed (code ENOSPC)')
        assert.strict.equal(ee[0].err.code, 'ENOSPC')
        assert.ok(inj.hits.length >= 1)
        assert.ok(!inj.hits.includes(path.resolve(fp))) //不就地寫入目標檔(寫入對象為暫存檔)
        assert.ok(fs.readFileSync(fp).equals(oldBytes)) //舊檔位元組不變(就地寫入者此時為HALF)
        assert.strict.deepEqual(dirList(), listBefore) //半份暫存檔已清除
        s.writeTableTags() //中斷已排除: 寫入成功
        assert.strict.equal(fs.readFileSync(fp, 'utf8'), '{"A":"g1"}')
        s.clearSync()
    })

    it('P4 上層資料夾不存在: 維持失敗(發error、帶ENOENT)且不自動建立資料夾', async function() {
        let dir = `${fdTmp}/no-such-dir-${SENT}`
        let fp = `${dir}/tags.json`
        let { s, rec, errs } = mkServer(fp)
        try {
            s.initTableTags({ A: 'a0' }, 'useInputOnly')
            await rec.wait((e) => e.type === 'error')
            await fence()
        }
        finally {
            s.clearSync()
        }
        let ee = errs()
        assert.strict.equal(ee.length, 1)
        assert.strict.equal(ee[0].msg, 'writeTableTags catch')
        assert.strict.equal(ee[0].err.message, 'can not write tableTags: invalid fp: must be in an existing folder')
        assert.strict.equal(ee[0].err.code, 'ENOENT')
        assert.strict.equal(fs.existsSync(dir), false) //未自動建立
    })

    it('P4 目標為資料夾: 發error(帶EISDIR), 資料夾與其內容不變', async function() {
        let dir = `${fdTmp}/dir-target-${SENT}`
        fs.mkdirSync(dir, { recursive: true })
        fs.writeFileSync(`${dir}/keep.txt`, 'keep', 'utf8')
        let { s, rec, errs } = mkServer(dir)
        try {
            s.initTableTags({ A: 'a0' }, 'useInputOnly')
            await rec.wait((e) => e.type === 'error')
            await fence()
        }
        finally {
            s.clearSync()
        }
        let ee = errs()
        assert.strict.equal(ee.length, 1)
        assert.strict.equal(ee[0].err.code, 'EISDIR')
        assert.strict.equal(fs.readFileSync(`${dir}/keep.txt`, 'utf8'), 'keep')
        assert.strict.deepEqual(fs.readdirSync(dir), ['keep.txt'])
    })

    it('P4 寫檔失敗之事件err經getDiag之預設輸出(無error監聽者): 不含路徑, console僅一則, errCode為EPERM', async function() {
        let fp = fpOf()
        let s = new WSyncWebdataServer(w.evem(), { fpTableTags: fp, genTag: () => 'g1' })
        s.initTableTags({ A: 'a0' }, 'useInputOnly')
        let ce = console.error
        let logs = []
        console.error = (...args) => {
            logs.push(args)
        }
        let inj = injectRename(fp, 'EPERM')
        try {
            s.writeTableTags()
            await fence()
        }
        finally {
            inj.restore()
            console.error = ce
        }
        s.clearSync() //待寫旗標未成立(未經updateTableTag), 釋放不寫檔
        assert.strict.equal(logs.length, 1)
        let all = dump(logs)
        assert.ok(all.includes('writeTableTags catch'))
        assert.ok(all.includes('EPERM'))
        assert.ok(!all.includes(path.basename(fp)))
    })

    it('P4 釋放時檔案已被他實體改寫(內容不是本實體最後寫入): 不覆寫(既有行為不變)', async function() {
        let fp = fpOf()
        let { s } = mkServer(fp)
        s.initTableTags({ A: 'a0' }, 'useInputOnly')
        s.updateTableTag('A') //待寫旗標成立
        fs.writeFileSync(fp, '{"A":"other"}', 'utf8') //他實體接手
        s.clearSync()
        assert.strict.equal(fs.readFileSync(fp, 'utf8'), '{"A":"other"}')
    })

    it('P4 序列化失敗不寫檔(既有行為不變): 檔案位元組不變, 無暫存殘留, 不呼叫改名', async function() {
        let fp = fpOf()
        let { s, errs } = mkServer(fp, {
            genTag: () => {
                return {
                    toJSON: () => {
                        throw new Error('boom')
                    },
                }
            },
        })
        s.initTableTags({ A: 'a0' }, 'useInputOnly')
        let oldBytes = fs.readFileSync(fp)
        let inj = injectRename(fp, 'EPERM')
        try {
            s.updateTableTag('A')
            s.writeTableTags()
            await fence()
        }
        finally {
            inj.restore()
        }
        s.clearSync()
        assert.strict.equal(inj.calls.length, 0)
        assert.ok(fs.readFileSync(fp).equals(oldBytes))
        assert.ok(errs().length >= 1)
        assert.ok(errs().every((e) => e.err.message.startsWith('can not serialize tableTags')))
    })

    it('P4 寫檔之實際阻塞時間(量測, 僅防退化): 改名一直被占用時單次writeTableTags小於1秒', function() {
        let fp = fpOf()
        let { s } = mkServer(fp)
        s.initTableTags({ A: 'a0' }, 'useInputOnly')
        let inj = injectRename(fp, 'EPERM')
        let t0 = performance.now()
        try {
            s.writeTableTags()
        }
        finally {
            inj.restore()
        }
        let ms = performance.now() - t0
        s.clearSync()
        assert.strict.equal(inj.calls.length, 2)
        assert.ok(ms < 1000, `ms=${ms}`)
    })

})
