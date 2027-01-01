import assert from 'assert/strict'
import fs from 'fs'
import path from 'path'
import EventEmitter from 'events'
import { spawnSync } from 'child_process'
import { fileURLToPath } from 'url'
import WSyncWebdataServer from '../src/WSyncWebdataServer.mjs'
import { fence } from './tools/syncKit.mjs'


//伺服端同步器建立之後切換工作目錄
//  規格R22: 時間戳檔之路徑於建構當下依當時之工作目錄定案, 其後各方法、合併窗口之計時器與釋放皆讀寫該檔; 呼叫端其後切換工作目錄者, 不讀、不寫、不覆寫他處之同名檔; 訊息與不切換者相同(不含路徑); 所給之字面不是檔案路徑者仍依字面拒寫
//  各案於甲處建立後立即切換至放有同名檔之乙處(test/tools/cwdProbe.mjs, 另起子行程), 斷言結果在甲處而乙處逐位不變

//fdTmp, 測試暫存資料夾(已列gitignore), 測完刪除
let fdTmp = path.resolve('./test/_tmp/unit-serverCwd')
let fpProbe = fileURLToPath(new URL('./tools/cwdProbe.mjs', import.meta.url))

//TEXT_A、TEXT_B, 甲、乙兩處時間戳檔之原內容: 兩者內容相異, 且皆有空白(本套件所寫者無空白), 故被改寫者即使時間戳相同, 內容亦不同
const TEXT_A = '{ "tabA": "a0" }'
const TEXT_B = '{ "tabA": "b0", "tabB": "b1" }'

//list, 資料夾內全部項目(含各層)之相對路徑與檔案內容(資料夾為null), 供比對前後相同
let list = (fd) => {
    let r = {}
    for (let e of fs.readdirSync(fd, { recursive: true, withFileTypes: true })) {
        let fp = path.join(e.parentPath, e.name)
        r[path.relative(fd, fp).replaceAll('\\', '/')] = e.isFile() ? fs.readFileSync(fp, 'utf8') : null
    }
    return r
}

//runCase, 布置甲、乙兩處(各有工作目錄work), 執行子行程, 回傳{ r, a, b0, b }: r為子行程之輸出, a為甲處結束時之全部項目, b0、b為乙處之前與之後
//  rel為時間戳檔相對於工作目錄之位置; opt為建構子之設定, 為函數者傳入甲處時間戳檔之絕對路徑; before、after為切換前、後之呼叫
//  kindA為甲處該位置之原狀: 'file'為時間戳檔, 'folder'為同名之資料夾, 'none'為不存在(其所在之子資料夾亦不存在); 乙處恆為時間戳檔
let nCase = 0
let runCase = ({ rel, opt, before = [], after, kindA = 'file' }) => {
    nCase++
    let fdA = path.join(fdTmp, `${nCase}`, 'a')
    let fdB = path.join(fdTmp, `${nCase}`, 'b')
    let cwdA = path.join(fdA, 'work')
    let cwdB = path.join(fdB, 'work')
    fs.mkdirSync(cwdA, { recursive: true })
    fs.mkdirSync(cwdB, { recursive: true })
    let put = (fp, text) => {
        fs.mkdirSync(path.dirname(fp), { recursive: true })
        fs.writeFileSync(fp, text, 'utf8')
    }
    let fpA = path.resolve(cwdA, rel)
    put(path.resolve(cwdB, rel), TEXT_B)
    if (kindA === 'file') {
        put(fpA, TEXT_A)
    }
    else if (kindA === 'folder') {
        fs.mkdirSync(fpA)
    }
    let b0 = list(fdB)
    let c = { cwdA, cwdB, opt: typeof opt === 'function' ? opt(fpA) : opt, before, after }
    let p = spawnSync(process.execPath, [fpProbe, JSON.stringify(c)], { windowsHide: true, encoding: 'utf8', timeout: 60000 })
    assert.equal(p.status, 0, `probe failed: ${p.stderr}`)
    let r = JSON.parse(p.stdout)
    assert.equal(fs.realpathSync(r.cwd), fs.realpathSync(cwdB)) //前提: 確已切換
    return { r, a: list(fdA), b0, b: list(fdB) }
}


describe('WSyncWebdataServer 建立後切換工作目錄(R22)', function() {

    before(function() {
        fs.rmSync(fdTmp, { recursive: true, force: true })
        fs.mkdirSync(fdTmp, { recursive: true })
    })
    after(function() {
        fs.rmSync(fdTmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }) //曾為子行程之工作目錄, Windows下可能短暫無法刪除
    })

    //各入口: [名稱, 切換前之呼叫, 切換後之呼叫, 應得之內部時間戳, 甲處檔案應有之內容]; 甲處原為{ tabA: 'a0' }, genTag固定回傳'g1'
    let entries = [
        ['readTableTags', [], [['readTableTags']], {}, TEXT_A],
        ['writeTableTags', [], [['writeTableTags']], {}, '{}'],
        ['initTableTags useInputFirst', [], [['initTableTags', { tabC: 'in' }, 'useInputFirst']], { tabA: 'a0', tabC: 'in' }, '{"tabA":"a0","tabC":"in"}'],
        ['initTableTags useStorageFirst', [], [['initTableTags', { tabC: 'in' }, 'useStorageFirst']], { tabC: 'in', tabA: 'a0' }, '{"tabC":"in","tabA":"a0"}'],
        ['initTableTags useStorageOnly', [], [['initTableTags', { tabC: 'in' }, 'useStorageOnly']], { tabA: 'a0' }, '{"tabA":"a0"}'],
        ['initTableTags useInputOnly', [], [['initTableTags', { tabC: 'in' }, 'useInputOnly']], { tabC: 'in' }, '{"tabC":"in"}'],
        ['setTableTags', [], [['setTableTags', { tabC: 'in' }]], { tabC: 'in' }, '{"tabC":"in"}'],
        ['updateTableTag(合併窗口之計時器)', [], [['updateTableTag', 'tabC'], ['waitPush']], { tabC: 'g1' }, '{"tabC":"g1"}'],
        ['clearSync(比對檔案仍為本實體所知之內容後落檔)', [['initTableTags', {}, 'useInputFirst']], [['updateTableTag', 'tabC'], ['clearSync']], { tabA: 'a0', tabC: 'g1' }, '{"tabA":"a0","tabC":"g1"}'],
    ]
    for (let [name, before, after, tags, text] of entries) {
        it(`H1 ${name}: 讀寫建構當時之檔, 切換後之工作目錄內同名檔不變`, function() {
            let { r, a, b0, b } = runCase({ rel: './tags.json', opt: { fpTableTags: './tags.json' }, before, after })
            assert.deepEqual(b, b0) //R22: 不寫、不覆寫他處之同名檔, 亦無新增之項目
            assert.deepEqual(a, { 'work': null, 'work/tags.json': text }) //R22: 寫入建構當時之檔; R8: 不留暫存檔
            assert.deepEqual(r.tags, tags) //R22: 所讀者為建構當時之檔
            assert.deepEqual(r.errs, [])
            if (name === 'readTableTags') {
                assert.deepEqual(r.rets, [{ tabA: 'a0' }]) //R22: 回傳建構當時之檔之內容
            }
        })
    }

    //路徑之各種寫法: [名稱, 相對於工作目錄之位置, 建構子之設定]
    let forms = [
        ['未給fpTableTags(預設./tableTags.json)', 'tableTags.json', {}],
        ['純檔名', 'tags.json', { fpTableTags: 'tags.json' }],
        ['子資料夾', 'sub/tags.json', { fpTableTags: 'sub/tags.json' }],
        ['上層資料夾(含..)', '../tags.json', { fpTableTags: '../tags.json' }],
        ['絕對路徑(對照: 本即不受切換影響)', 'tags.json', (fpA) => ({ fpTableTags: fpA })],
    ]
    for (let [name, rel, opt] of forms) {
        it(`H2 ${name}: initTableTags與updateTableTag皆讀寫建構當時之檔`, function() {
            let { r, a, b0, b } = runCase({ rel, opt, after: [['initTableTags', { tabC: 'in' }], ['updateTableTag', 'tabD'], ['waitPush']] })
            assert.deepEqual(b, b0) //R22: 不寫、不覆寫他處之同名檔
            assert.equal(a[path.posix.join('work', rel)], '{"tabA":"a0","tabC":"in","tabD":"g1"}') //R22: 讀自並寫入建構當時之檔
            assert.deepEqual(r.errs, [])
        })
    }

    it('H3 建構當時之上層資料夾不存在而切換後者存在: 照常發error(固定訊息, 不含路徑), 不寫到他處亦不建立資料夾', function() {
        let { r, a, b0, b } = runCase({ rel: 'sub/tags.json', opt: { fpTableTags: 'sub/tags.json' }, after: [['initTableTags', { tabC: 'in' }]], kindA: 'none' })
        let e = { msg: 'writeTableTags catch', message: 'can not write tableTags: invalid fp: must be in an existing folder', code: 'ENOENT' }
        assert.deepEqual(b, b0) //R22: 不寫、不覆寫他處之同名檔
        assert.deepEqual(r.tags, { tabC: 'in' }) //R22: 不讀他處之同名檔
        assert.deepEqual(r.errs, [e, e]) //R22: 訊息與不切換者相同; R8: 初始化一則, 釋放時重試一則
        assert.deepEqual(a, { 'work': null }) //R8: 不自動建立上層資料夾
    })

    it('H4 建構當時該處為資料夾而切換後者為檔案: 照常發error, 不寫到他處', function() {
        let { r, a, b0, b } = runCase({ rel: 'tags.json', opt: { fpTableTags: 'tags.json' }, after: [['setTableTags', { tabC: 'in' }]], kindA: 'folder' })
        assert.deepEqual(b, b0) //R22: 不寫、不覆寫他處之同名檔
        assert.deepEqual(r.errs, [{ msg: 'writeTableTags catch', message: 'can not write tableTags: invalid fp: must be a file or not exist', code: 'EISDIR' }]) //R22: 訊息與不切換者相同; R8: 讀不到內容者釋放時不重試
        assert.deepEqual(a, { 'work': null, 'work/tags.json': null }) //資料夾不變
    })

    it('H5 所給之字面不是檔案路徑(最末段為.): 依字面拒寫, 不因轉為絕對路徑而變成可寫入', function() {
        let { r, a, b0, b } = runCase({ rel: 'tags.json', opt: { fpTableTags: 'tags.json/.' }, after: [['setTableTags', { tabC: 'in' }]] })
        let e = { msg: 'writeTableTags catch', message: 'can not write tableTags: invalid fp: must be a file path', code: null }
        assert.deepEqual(r.errs, [e, e]) //R22: 依字面拒寫; R8: 設定時一則, 釋放時重試一則
        assert.deepEqual(a, { 'work': null, 'work/tags.json': TEXT_A }) //R22: 不寫入轉換後所指之檔
        assert.deepEqual(b, b0) //R22: 不寫、不覆寫他處之同名檔
    })

    it('H6 建構當時該處為資料夾而其後已移除: 於寫檔時才判定, 照常寫入', async function() {
        //不切換工作目錄, 故於本行程內執行; 須給相對路徑, 絕對路徑者不經字面判定
        let fp = './test/_tmp/unit-serverCwd/h6/tags.json'
        fs.mkdirSync(fp, { recursive: true })
        let s = new WSyncWebdataServer(new EventEmitter(), { fpTableTags: fp })
        let errs = []
        s.on('error', (e) => {
            errs.push(e.msg)
        })
        fs.rmdirSync(fp)
        s.setTableTags({ tabC: 'in' })
        await fence() //error事件由1ms計時器派發, 柵欄之後皆已派發
        s.clearSync()
        assert.deepEqual(errs, []) //R22規則4: 建構當時之狀態不使其後之寫檔失敗
        assert.equal(fs.readFileSync(fp, 'utf8'), '{"tabC":"in"}') //R22規則4: 照常寫入
    })

})
