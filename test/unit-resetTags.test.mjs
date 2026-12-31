import assert from 'assert/strict'
import w from 'wsemi'
import WSyncWebdataClient from '../src/WSyncWebdataClient.mjs'
import { traceRec, useFakeClock } from './tools/timeKit.mjs'
import { fence, within, activeTimers, baselineTimers, settleTimers } from './tools/syncKit.mjs'


//前端setTableTags(重設本地時間戳)之語意, 規則見sgud/rule/rulebook_client.md之R15、rulebook_input.md之R17
//  規格R15: 重設時, 先前已提出之取資料請求(refreshTable)與已送出之輪詢(refreshTags)全部失效: 其回覆不提交、不發getData亦不報錯, 等待者照常結束(updateTableTags之promise仍resolve, afterUpdateTableTags照發); 重設後才提出者照常
//    已送出之輪詢於重設當下即結束, 不論其處於等待回覆、等待各表或強制延遲, 其計時器一併清除, 其後之回覆、失敗與逾時皆不作用亦不報錯; 隨即再呼叫pollingTableTags者照常送出
//  規格R17: 傳入之物件複製後才作為內部狀態, 同步器不改寫傳入之物件, 呼叫端其後之修改亦不影響同步器

//cs, 各案所建立之前端同步器, 每案結束時釋放
let cs = []

//mk, 建立前端同步器並記錄公開事件; reqs為已派發之refreshTable(監聽器不自行回覆), polls為已派發之refreshTags, seen供等待派發
let mk = (opt = {}) => {
    let tr = traceRec()
    let seen = traceRec()
    let c = new WSyncWebdataClient(w.evem(), { onTrace: tr.on, ...opt })
    cs.push(c)
    let evs = []
    for (let name of ['beforeUpdateTableTags', 'getData', 'error', 'afterUpdateTableTags']) {
        c.on(name, (msg) => {
            evs.push({ name, msg })
        })
    }
    let of = (name) => evs.filter((v) => v.name === name).map((v) => v.msg)
    let reqs = []
    c.on('refreshTable', (input) => {
        reqs.push(input)
        seen.on({ type: 'table', tag: input.timeTag })
    })
    let polls = []
    c.on('refreshTags', ({ pm }) => {
        polls.push(pm)
        seen.on({ type: 'tags' })
    })

    //peek, 取得目前之內部時間戳: 以空批次之beforeUpdateTableTags.oldTableTags觀察; 先等先前批次之事件派發完, 所取序號才是該空批次者
    let peek = async () => {
        await fence()
        let n = of('beforeUpdateTableTags').length
        await c.updateTableTags({})
        await fence()
        return of('beforeUpdateTableTags')[n].oldTableTags
    }
    return { c, tr, seen, of, reqs, polls, peek }
}


describe('WSyncWebdataClient setTableTags', function() {

    //測完作用中之計時器須回到測前(否則行程不會結束), 失敗時指出而非整個執行懸置
    let n0 = 0
    before(async function() {
        n0 = await baselineTimers()
    })
    afterEach(function() {
        cs.forEach((c) => c.clearSync())
        cs = []
    })
    after(async function() {
        await settleTimers(n0, 'unit-resetTags')
    })

    it('Q1 取資料之回覆於重設後才到: 不提交、不發getData, 批次於重設當下即結束等待', async function() {
        let { c, of, reqs, seen, peek } = mk()
        c.setTableTags({ A: 'v1' })
        let p = c.updateTableTags({ A: 'v2' })
        await seen.wait((e) => e.tag === 'v2') //已派發, 等待回覆中
        c.setTableTags({ A: 'v3' })
        await within(p, 'Q1') //尚未回覆, 等待已結束
        reqs[0].pm.resolve('old')
        assert.deepEqual(await peek(), { A: 'v3' })
        assert.deepEqual(of('getData'), [])
        assert.deepEqual(of('error'), [])
        assert.deepEqual(of('afterUpdateTableTags')[0], { oldTableTags: { A: 'v3' }, newTableTags: { A: 'v2' } }) //批次照常發出after
    })

    it('Q1b 重設為與請求相同之時間戳: 舊回覆亦不提交、不重複發getData', async function() {
        let { c, of, reqs, seen, peek } = mk()
        c.setTableTags({ A: 'v1' })
        let p = c.updateTableTags({ A: 'v2' })
        await seen.wait((e) => e.tag === 'v2')
        c.setTableTags({ A: 'v2' })
        reqs[0].pm.resolve('old')
        await within(p, 'Q1b')
        assert.deepEqual(await peek(), { A: 'v2' })
        assert.deepEqual(of('getData'), [])
    })

    it('Q1c 取資料之失敗於重設後才到: 不報錯', async function() {
        let { c, of, reqs, seen } = mk()
        c.setTableTags({ A: 'v1' })
        let p = c.updateTableTags({ A: 'v2' })
        await seen.wait((e) => e.tag === 'v2')
        c.setTableTags({ A: 'v3' })
        reqs[0].pm.reject(new Error('denied'))
        await within(p, 'Q1c')
        await fence()
        assert.deepEqual(of('error'), [])
    })

    it('Q1e 取資料逾時, 而於觀察回調內或其error派發之前重設: 不報錯; 未重設者報錯一則', async function() {
        for (let site of ['回調內', '派發前', '未重設']) {
            for (let tag of ['v2', 'v3']) {
                let r = mk({
                    refreshTimeout: 5,
                    onTrace: (e) => {
                        r.tr.on(e)
                        if (e.type === 'timeout' && site === '回調內') {
                            r.c.setTableTags({ A: tag })
                        }
                    },
                })
                let { c, tr, of, peek } = r
                c.setTableTags({ A: 'v1' })
                let p = c.updateTableTags({ A: 'v2' })
                await tr.wait((e) => e.type === 'timeout') //續行時該次計時器之回呼已執行完畢, 其error尚未派發
                if (site === '派發前') {
                    c.setTableTags({ A: tag })
                }
                await within(p, 'Q1e')
                await fence()
                assert.deepEqual(of('error').map((e) => [e.msg, e.err.message]), site === '未重設' ? [['can not get table data: A', 'refreshTable timeout[5ms]']] : [], `${site} ${tag}`)
                assert.deepEqual(await peek(), { A: site === '未重設' ? 'v1' : tag })
            }
        }
    })

    it('Q1d 重設時各表進行中之等待上限計時器一併清除, 不再逾時', async function() {
        let { c, tr, of, seen } = mk({ refreshTimeout: 60000 })
        c.setTableTags({ A: 'v1', B: 'v1' })
        let p = c.updateTableTags({ A: 'v2', B: 'v2' })
        await seen.wait((e) => e.type === 'table', 0, 2)
        let nOpen = activeTimers()
        c.setTableTags({ A: 'v3' })
        assert.equal(nOpen - activeTimers(), 2) //兩表各一; 兩次量測之間不讓出, 不受他處計時器影響
        await within(p, 'Q1d')
        await fence()
        assert.deepEqual(tr.types(), [])
        assert.deepEqual(of('error'), [])
    })

    it('Q2 重設時尚未派發之取資料請求不再派發', async function() {
        let { c, of, reqs, peek } = mk()
        c.setTableTags({ A: 'v1' })
        let p = c.updateTableTags({ A: 'v2' })
        c.setTableTags({ A: 'v3' }) //同一時刻重設, refreshTable尚未派發
        await within(p, 'Q2')
        assert.deepEqual(await peek(), { A: 'v3' })
        assert.equal(reqs.length, 0)
        assert.deepEqual(of('getData'), [])
    })

    it('Q3 回覆已提交而getData尚未派發時重設: 該則getData不派發', async function() {
        let { c, of, reqs, seen, peek } = mk()
        c.setTableTags({ A: 'v1' })
        let p = c.updateTableTags({ A: 'v2' })
        await seen.wait((e) => e.tag === 'v2')
        reqs[0].pm.resolve('old')
        await within(p, 'Q3') //續行為microtask: 已提交, getData排程於1ms後而尚未派發
        c.setTableTags({ A: 'v3' })
        assert.deepEqual(await peek(), { A: 'v3' })
        assert.deepEqual(of('getData'), [])
    })

    it('Q3b getData監聽器內重設後拋錯: 監聽器之錯誤仍以error事件通報', async function() {
        let { c, of, reqs, seen } = mk()
        let boom = new Error('boom')
        c.on('getData', () => {
            c.setTableTags({ A: 'v3' })
            throw boom
        })
        let p = c.updateTableTags({ A: 'v2' })
        await seen.wait((e) => e.tag === 'v2')
        reqs[0].pm.resolve('d')
        await within(p, 'Q3b')
        await fence()
        await fence() //error於getData派發時才排程
        assert.equal(of('getData').length, 1)
        assert.deepEqual(of('error'), [{ msg: 'listener of event[getData] error', err: boom }])
    })

    it('Q4 重設後再提出之請求照常提交, 即使與重設前之請求為同一時間戳', async function() {
        let { c, of, reqs, seen, peek } = mk()
        c.setTableTags({ A: 'v1' })
        c.updateTableTags({ A: 'v2' })
        await seen.wait((e) => e.tag === 'v2', 0, 1)
        c.setTableTags({ A: 'v1' }) //還原
        let p = c.updateTableTags({ A: 'v2' })
        await seen.wait((e) => e.tag === 'v2', 0, 2)
        reqs[0].pm.resolve('old')
        await fence()
        assert.deepEqual(of('getData'), []) //重設前之請求不提交
        reqs[1].pm.resolve('new')
        await within(p, 'Q4')
        assert.deepEqual(await peek(), { A: 'v2' })
        assert.deepEqual(of('getData'), [{ tableName: 'A', timeTag: 'v2', data: 'new' }])
    })

    it('Q5 輪詢之回覆於重設後才到: 捨棄, 之後可再次輪詢', async function() {
        let { c, of, reqs, polls, seen, peek } = mk({ pollingDelayTime: 1 })
        c.setTableTags({ A: 'v1' })
        let p = c.pollingTableTags()
        await seen.wait((e) => e.type === 'tags')
        c.setTableTags({ A: 'v2' })
        polls[0].resolve({ A: 'v1' }) //重設前取得之快照
        await within(p, 'Q5')
        assert.deepEqual(await peek(), { A: 'v2' })
        assert.equal(reqs.length, 0)
        let p2 = c.pollingTableTags()
        await seen.wait((e) => e.type === 'tags', 0, 2)
        polls[1].resolve({ A: 'v3' })
        await seen.wait((e) => e.tag === 'v3')
        reqs[0].pm.resolve('d')
        await within(p2, 'Q5')
        assert.deepEqual(await peek(), { A: 'v3' })
        assert.deepEqual(of('getData').map((v) => v.timeTag), ['v3'])
    })

    it('Q5b 輪詢之請求於重設後才送出(同一時刻先呼叫pollingTableTags再重設): 其回覆照常採用', async function() {
        let { c, reqs, polls, seen, peek } = mk({ pollingDelayTime: 1 })
        let p = c.pollingTableTags()
        c.setTableTags({ A: 'v1' }) //refreshTags尚未派發
        await seen.wait((e) => e.type === 'tags')
        polls[0].resolve({ A: 'v2' })
        await seen.wait((e) => e.tag === 'v2')
        reqs[0].pm.resolve('d')
        await within(p, 'Q5b')
        assert.deepEqual(await peek(), { A: 'v2' })
    })

    for (let reply of ['resolve', 'reject', '不回覆']) {
        it(`Q9 等待輪詢回覆時重設(其後${reply}): 該次輪詢當下結束並清除等待上限計時器, 隨即再輪詢者照常送出並採用其回覆, 舊回覆不作用亦不報錯`, async function() {
            let { c, tr, of, reqs, polls, seen, peek } = mk({ refreshTimeout: 60000, pollingDelayTime: 1 })
            c.setTableTags({ A: 'v1' })
            let p1 = c.pollingTableTags()
            await seen.wait((e) => e.type === 'tags')
            let n1 = activeTimers()
            c.setTableTags({ A: 'v2' })
            assert.equal(n1 - activeTimers(), 1) //等待上限之計時器(60000ms)
            let p2 = c.pollingTableTags() //同一時刻隨即再輪詢
            await within(p1, 'p1')
            await seen.wait((e) => e.type === 'tags', 0, 2)
            c.pollingTableTags() //第二次輪詢仍進行中(前一次之結束不得使其狀態被清除), 直接返回
            await fence()
            assert.equal(polls.length, 2)
            if (reply !== '不回覆') {
                polls[0][reply](reply === 'resolve' ? { A: 'old' } : new Error('old'))
            }
            await fence()
            assert.equal(reqs.length, 0)
            polls[1].resolve({ A: 'v3' })
            await seen.wait((e) => e.tag === 'v3')
            reqs[0].pm.resolve('d')
            await within(p2, 'p2')
            assert.deepEqual(await peek(), { A: 'v3' })
            assert.deepEqual(of('getData'), [{ tableName: 'A', timeTag: 'v3', data: 'd' }])
            assert.deepEqual(of('error'), [])
            assert.deepEqual(tr.events.map((e) => ({ ...e })), [{ type: 'delayStart', ms: 1 }, { type: 'delayEnd', reason: 'elapsed' }]) //只有第二次輪詢進入強制延遲
        })
    }

    it('Q9b 輪詢之回覆已到而尚未採用時重設: 不採用', async function() {
        let { c, of, reqs, polls, seen, peek } = mk({ pollingDelayTime: 1 })
        let p = c.pollingTableTags()
        await seen.wait((e) => e.type === 'tags')
        polls[0].resolve({ A: 'old' })
        c.setTableTags({ A: 'v2' }) //與回覆同一時刻
        await within(p, 'p')
        assert.deepEqual(await peek(), { A: 'v2' })
        assert.equal(reqs.length, 0)
        assert.deepEqual(of('error'), [])
    })

    it('Q9c 輪詢等待各表資料時重設: 該次輪詢結束而不進入強制延遲, 隨即再輪詢者照常送出', async function() {
        let { c, tr, of, reqs, polls, seen } = mk({ pollingDelayTime: 5000 })
        let p1 = c.pollingTableTags()
        await seen.wait((e) => e.type === 'tags')
        polls[0].resolve({ A: 'v1' })
        await seen.wait((e) => e.tag === 'v1')
        c.setTableTags({ A: 'v2' })
        let p2 = c.pollingTableTags()
        await within(p1, 'p1')
        await seen.wait((e) => e.type === 'tags', 0, 2)
        assert.deepEqual(tr.types(), [])
        reqs[0].pm.resolve('late')
        await fence()
        assert.deepEqual(of('getData'), [])
        c.clearSync()
        await within(p2, 'p2')
    })

    it('Q9d 輪詢於強制延遲時重設: 延遲當下結束(delayEnd之reason為reset)並清除其計時器, 隨即再輪詢者照常送出', async function() {
        let { c, tr, polls, seen } = mk({ pollingDelayTime: 5000 })
        let p1 = c.pollingTableTags()
        await seen.wait((e) => e.type === 'tags')
        polls[0].resolve(null)
        await tr.wait((e) => e.type === 'delayStart')
        let n1 = activeTimers()
        c.setTableTags({ A: 'v2' })
        assert.equal(n1 - activeTimers(), 1)
        assert.deepEqual({ ...tr.events[1] }, { type: 'delayEnd', reason: 'reset' }) //於setTableTags呼叫期間同步發出
        let p2 = c.pollingTableTags()
        await within(p1, 'p1')
        await seen.wait((e) => e.type === 'tags', 0, 2)
        c.setTableTags({ A: 'v3' }) //第二次輪詢尚在等待回覆, 無強制延遲可結束
        await within(p2, 'p2')
        assert.deepEqual(tr.types(), ['delayStart', 'delayEnd'])
    })

    it('Q9e 重設後遠逾等待上限與強制延遲: 不逾時、不報錯、不再呼叫觀察回調(假時鐘)', async function() {
        let clock = useFakeClock(0)
        try {
            let { c, tr, of } = mk({ refreshTimeout: 30, pollingDelayTime: 50 })
            let p = c.pollingTableTags()
            await clock.advance(10) //已送出, 不回覆
            c.setTableTags({ A: 'v1' })
            await within(p, 'p')
            await clock.advance(1000)
            assert.deepEqual(tr.events, [])
            assert.deepEqual(of('error'), [])
        }
        finally {
            clock.restore()
        }
    })

    it('Q9f 於強制延遲屆滿之觀察回調內重設: delayEnd只有一則, 之後可再輪詢', async function() {
        let c = null
        let evs = traceRec()
        c = new WSyncWebdataClient(w.evem(), {
            pollingDelayTime: 1,
            onTrace: (e) => {
                evs.on(e)
                if (e.type === 'delayEnd' && evs.events.length === 2) {
                    c.setTableTags({ A: 'v1' })
                }
            },
        })
        cs.push(c)
        c.on('refreshTags', ({ pm }) => {
            pm.resolve(null)
        })
        await within(c.pollingTableTags(), 'p1')
        assert.deepEqual(evs.events.map((e) => e.reason), [undefined, 'elapsed'])
        await within(c.pollingTableTags(), 'p2')
        assert.deepEqual(evs.types(), ['delayStart', 'delayEnd', 'delayStart', 'delayEnd'])
    })

    it('Q9g 無輪詢進行時重設: 不發觀察事件, 之後之輪詢照常', async function() {
        let { c, tr, polls, seen } = mk({ pollingDelayTime: 1 })
        c.setTableTags({ A: 'v1' })
        assert.deepEqual(tr.events, [])
        let p = c.pollingTableTags()
        await seen.wait((e) => e.type === 'tags')
        polls[0].resolve(null)
        await within(p, 'p')
        assert.deepEqual(tr.events.map((e) => e.reason), [undefined, 'elapsed'])
    })

    it('Q6 傳入無效值之重設不作用: 進行中之請求照常提交', async function() {
        let { c, of, reqs, seen, peek } = mk()
        c.setTableTags({ A: 'v1' })
        let p = c.updateTableTags({ A: 'v2' })
        await seen.wait((e) => e.tag === 'v2')
        c.setTableTags('abc')
        reqs[0].pm.resolve('d')
        await within(p, 'Q6')
        assert.deepEqual(await peek(), { A: 'v2' })
        assert.deepEqual(of('error').map((v) => v.msg), ['invalid tableTags for setTableTags'])
    })

    it('Q7 傳入之物件複製後才作為內部狀態: 提交不改寫它, 呼叫端其後修改它(含巢狀值)亦不影響同步器', async function() {
        let { c, reqs, seen, peek } = mk()
        let nested = { rev: 1 }
        let input = { A: 'v1', B: 'v1', N: nested }
        c.setTableTags(input)
        let p = c.updateTableTags({ A: 'v2' })
        await seen.wait((e) => e.tag === 'v2')
        reqs[0].pm.resolve('d')
        await within(p, 'Q7')
        assert.deepEqual(input, { A: 'v1', B: 'v1', N: { rev: 1 } }) //提交v2不改寫傳入之物件
        input.B = 'v9'
        nested.rev = 9
        assert.deepEqual(await peek(), { A: 'v2', B: 'v1', N: { rev: 1 } })
    })

    it('Q7b 傳入凍結之物件: 照常可提交', async function() {
        let { c, of, reqs, seen, peek } = mk()
        c.setTableTags(Object.freeze({ A: 'v1' }))
        let p = c.updateTableTags({ A: 'v2' })
        await seen.wait((e) => e.tag === 'v2')
        reqs[0].pm.resolve('d')
        await within(p, 'Q7b')
        assert.deepEqual(await peek(), { A: 'v2' })
        assert.deepEqual(of('error'), [])
    })

    it('Q7c 傳入之物件讀取即拋錯: 發error且不作用, 不拋錯', async function() {
        let { c, of, peek } = mk()
        let boom = new Error('boom')
        c.setTableTags({ A: 'v1' })
        c.setTableTags({
            get A() {
                throw boom
            },
        })
        assert.deepEqual(await peek(), { A: 'v1' })
        assert.deepEqual(of('error'), [{ msg: 'invalid tableTags for setTableTags', err: boom }])
    })

    //rand, 固定種子之亂數(mulberry32), 使失敗可依種子重現
    let genRand = (seed) => {
        let a = seed >>> 0
        return () => {
            a = (a + 0x6D2B79F5) >>> 0
            let t = a
            t = Math.imul(t ^ (t >>> 15), t | 1)
            t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296
        }
    }

    //runSeed, 以假時鐘隨機交錯重設、更新、輪詢與任意次序之回覆, 回傳不符規格之描述陣列
    //  origin為各(表,時間戳)最近一次被要求之時刻(操作序): 直接更新者為呼叫時, 輪詢所得者為refreshTags派發時(其快照為該時刻之伺服端狀態)
    //  規格R15: 派發之請求與交付之資料, 其要求時刻皆須晚於最後一次重設; 結束時本地時間戳等於「最後一次重設之內容, 疊上其後交付之時間戳」
    //  另驗未過度失效: 重設後最後一次要求之時間戳, 除非其請求被拒絕, 結束時須為本地時間戳
    let runSeed = async (seed) => {
        let rand = genRand(seed)
        let int = (n) => Math.floor(rand() * n)
        let bad = []
        let clock = useFakeClock()
        let c = null
        try {
            c = new WSyncWebdataClient(w.evem(), { pollingDelayTime: 1 + int(3) })
            let tables = ['A', 'B', 'C']
            let now = 0
            let nTag = 0
            let lastReset = 0
            let nReset = 0
            let nUpdate = 0
            let nBatch = 0
            let origin = new Map()
            let known = []
            let model = {}
            let desired = {}
            let pendTable = []
            let pendTags = []
            let rejected = new Set()
            let pms = []
            let poll = null
            let nPoll = 0
            let count = { before: 0, after: 0, tags: 0 }
            let startPoll = () => {
                let p = { nUpdate, isSent: false }
                poll = p
                nPoll++
                pms.push(c.pollingTableTags().then(() => {
                    if (poll === p) {
                        poll = null
                    }
                }))
            }
            let genTags = (isFresh) => {
                let r = {}
                for (let k of tables) {
                    if (rand() < 0.6) {
                        if (isFresh || known.length === 0 || rand() < 0.7) {
                            nTag++
                            known.push(nTag)
                            r[k] = nTag
                        }
                        else {
                            r[k] = known[int(known.length)]
                        }
                    }
                }
                return r
            }
            let need = (tags) => {
                for (let k of Object.keys(tags)) {
                    origin.set(`${k}|${tags[k]}`, now)
                }
            }
            c.on('beforeUpdateTableTags', () => count.before++)
            c.on('afterUpdateTableTags', () => count.after++)
            c.on('refreshTable', ({ tableName, timeTag, pm }) => {
                let o = origin.get(`${tableName}|${timeTag}`)
                if (!(o > lastReset)) {
                    bad.push(`op${now}: request ${tableName}:${timeTag} of op${o} dispatched after reset op${lastReset}`)
                }
                pendTable.push({ k: tableName, tag: timeTag, pm, origin: o })
            })
            c.on('getData', ({ tableName, timeTag, data }) => {
                if (!(data.origin > lastReset)) {
                    bad.push(`op${now}: data ${tableName}:${timeTag} of op${data.origin} delivered after reset op${lastReset}`)
                }
                model[tableName] = timeTag
            })
            c.on('refreshTags', ({ pm }) => {
                let tags = genTags(true)
                need(tags)
                count.tags++
                poll.isSent = true
                pendTags.push({ pm, tags, nReset, at: now })
            })
            let replyTable = (isReject) => {
                let q = pendTable.splice(int(pendTable.length), 1)[0]
                if (isReject) {
                    rejected.add(`${q.k}|${q.tag}`)
                    q.pm.reject(new Error('denied'))
                }
                else {
                    q.pm.resolve({ origin: q.origin })
                }
            }
            let replyTags = (isReject) => {
                let q = pendTags.shift()
                if (isReject) {
                    q.pm.reject(new Error('denied'))
                    return
                }
                if (q.nReset === nReset && poll.nUpdate === nUpdate) { //等待期間未重設亦未另有更新者採用
                    Object.assign(desired, q.tags)
                    nBatch++
                }
                q.pm.resolve(q.tags)
            }
            let step = async (r) => {
                now++
                if (r < 0.12) {
                    let tags = genTags(false)
                    lastReset = now
                    nReset++
                    model = { ...tags }
                    desired = { ...tags }
                    c.setTableTags(tags)
                    if (poll !== null && poll.isSent) { //已送出之輪詢於重設當下結束, 可隨即再輪詢
                        poll = null
                        if (rand() < 0.5) {
                            startPoll()
                        }
                    }
                }
                else if (r < 0.36) {
                    let tags = genTags(false)
                    need(tags)
                    nUpdate++
                    nBatch++
                    Object.assign(desired, tags)
                    pms.push(c.updateTableTags(tags))
                }
                else if (r < 0.46) {
                    if (poll === null) {
                        startPoll()
                    }
                }
                else if (r < 0.66) {
                    if (pendTable.length > 0) {
                        replyTable(rand() < 0.15)
                    }
                }
                else if (r < 0.74) {
                    if (pendTags.length > 0) {
                        replyTags(rand() < 0.15)
                        await clock.advance(1) //採用與否於此判定後才續作其他操作, 使模型與被測物之判定時刻一致
                    }
                }
                else if (r < 0.84) {
                    for (let i = 0; i < 1 + int(12); i++) {
                        await null //只讓出microtask: 介於提交與1ms後之派發之間
                    }
                }
                else {
                    await clock.advance(1 + int(3))
                }
            }
            for (let i = 0; i < 40; i++) {
                await step(rand())
            }

            //收尾: 回覆全部未回覆者
            for (let i = 0; i < 200; i++) {
                if (i >= 10 && pendTable.length === 0 && pendTags.length === 0 && poll === null) {
                    break
                }
                now++
                if (pendTags.length > 0) {
                    replyTags(false)
                }
                await clock.advance(1)
                if (pendTable.length > 0) {
                    replyTable(false)
                }
                await clock.advance(1)
            }
            let nDone = 0
            pms.forEach((p) => p.then(() => nDone++))
            await clock.advance(5)
            if (nDone !== pms.length) {
                bad.push(`end: ${pms.length - nDone} promises not resolved`)
            }
            if (count.tags !== nPoll) {
                bad.push(`end: ${count.tags} refreshTags of ${nPoll} polls`)
            }
            if (count.before !== nBatch || count.after !== nBatch) {
                bad.push(`end: before ${count.before}, after ${count.after}, expected ${nBatch}`)
            }

            //本地時間戳
            let local = null
            c.on('beforeUpdateTableTags', (msg) => {
                local = msg.oldTableTags
            })
            c.updateTableTags({})
            await clock.advance(3)
            for (let k of tables) {
                if (local[k] !== model[k]) {
                    bad.push(`end: ${k} is ${local[k]}, expected ${model[k]}`)
                }
                if (local[k] !== desired[k] && !rejected.has(`${k}|${desired[k]}`)) {
                    bad.push(`end: ${k} is ${local[k]}, wanted ${desired[k]}`)
                }
            }
        }
        finally {
            if (c !== null) {
                c.clearSync()
            }
            clock.restore()
        }
        return bad
    }

    it('Q8 隨機交錯重設、更新、輪詢與任意次序之回覆(300組固定種子): 交付之資料皆為最後一次重設之後所要求者, 各等待皆結束, 各次輪詢(含重設後隨即再輪詢者)皆送出', async function() {
        let fails = []
        for (let seed = 1; seed <= 300; seed++) {
            let bad = await runSeed(seed)
            if (bad.length > 0) {
                fails.push(`seed ${seed}: ${bad.slice(0, 3).join('; ')}`)
            }
        }
        assert.equal(fails.length, 0, `${fails.length} of 300 seeds failed\n${fails.slice(0, 5).join('\n')}`)
    })

})
