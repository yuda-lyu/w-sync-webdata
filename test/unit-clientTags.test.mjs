import assert from 'assert/strict'
import w from 'wsemi'
import WSyncWebdataClient from '../src/WSyncWebdataClient.mjs'
import { traceRec } from './tools/timeKit.mjs'
import { fence, within, baselineTimers, settleTimers } from './tools/syncKit.mjs'


//前端時間戳之比較與交出, 規則見sgud/rule/rulebook_input.md之R17、rulebook_client.md之R20
//  規格R20: 時間戳以值比較, 值相等者(含內容相同之物件、陣列、Date, 以及NaN)視為未變而不重取; 型別不同者(例如1與'1')不相等
//  規格R17: 交給使用端之時間戳(refreshTable、getData、error事件與onTrace)為副本, 使用端修改之不影響之後之提交與通報

//cs, 各案所建立之前端同步器, 每案結束時釋放
let cs = []

//mk, 建立前端同步器並記錄公開事件; reqs為已派發之refreshTable, seen供等待派發
let mk = (opt = {}) => {
    let tr = traceRec()
    let seen = traceRec()
    let c = new WSyncWebdataClient(w.evem(), { onTrace: tr.on, ...opt })
    cs.push(c)
    let evs = []
    for (let name of ['beforeUpdateTableTags', 'refreshState', 'getData', 'error', 'afterUpdateTableTags']) {
        c.on(name, (msg) => {
            evs.push({ name, msg })
        })
    }
    let of = (name) => evs.filter((v) => v.name === name).map((v) => v.msg)
    let reqs = []
    c.on('refreshTable', (input) => {
        reqs.push(input)
        seen.on({ type: 'table' })
    })
    let waitReq = (n) => within(seen.wait((e) => e.type === 'table', 0, n), `req${n}`)
    return { c, tr, of, reqs, waitReq }
}


describe('WSyncWebdataClient 時間戳之比較與交出', function() {

    let n0 = 0
    before(async function() {
        n0 = await baselineTimers()
    })
    afterEach(function() {
        cs.forEach((c) => c.clearSync())
        cs = []
    })
    after(async function() {
        await settleTimers(n0, 'unit-clientTags')
    })

    //gens, 各種時間戳之產生函數: 每次呼叫皆為新值, 內容相同
    let gens = {
        '字串': () => 't1',
        '數字': () => 1,
        'null': () => null,
        '物件': () => ({ rev: 1, by: { id: 'x' } }),
        '陣列': () => [1, { a: 2 }],
        'Date': () => new Date(1000),
        'NaN': () => NaN,
        '物件內含NaN': () => ({ a: NaN }),
    }
    for (let [name, gen] of Object.entries(gens)) {
        it(`V1 值相等者[${name}]視為未變: needToRefresh為false且不重取`, async function() {
            let { c, of, reqs } = mk()
            c.setTableTags({ A: gen() })
            await within(c.updateTableTags({ A: gen() }), 'V1')
            await fence()
            assert.equal(of('refreshState').length, 1)
            assert.equal(of('refreshState')[0].needToRefresh, false)
            assert.equal(reqs.length, 0)
        })
    }

    for (let [name, a, b] of [
        ['1與字串1', 1, '1'],
        ['字串1與1', '1', 1],
        ['0與false', 0, false],
        ['0與空字串', 0, ''],
        ['null與字串null', null, 'null'],
        ['字串不同', 't1', 't2'],
        ['物件之值不同', { rev: 1 }, { rev: 2 }],
        ['物件之值型別不同', { rev: 1 }, { rev: '1' }],
        ['物件多一鍵', { rev: 1 }, { rev: 1, by: 'x' }],
        ['陣列次序不同', [1, 2], [2, 1]],
        ['Date不同', new Date(0), new Date(1)],
        ['Date與其字串', new Date(0), new Date(0).toISOString()],
    ]) {
        it(`V2 值不相等者[${name}]: needToRefresh為true且重取`, async function() {
            let { c, of, reqs, waitReq } = mk()
            c.setTableTags({ A: a })
            let p = c.updateTableTags({ A: b })
            await waitReq(1)
            reqs[0].pm.resolve('d')
            await within(p, 'V2')
            await fence()
            assert.equal(of('refreshState')[0].needToRefresh, true)
            assert.equal(reqs.length, 1)
            assert.deepEqual(of('getData'), [{ tableName: 'A', timeTag: b, data: 'd' }])
        })
    }

    it('V3 原無該表者一律重取, 即使時間戳為null', async function() {
        let { c, reqs, waitReq } = mk()
        let p = c.updateTableTags({ A: null })
        await waitReq(1)
        reqs[0].pm.resolve('d')
        await within(p, 'V3')
        assert.equal(reqs.length, 1)
    })

    it('V4 最新之請求失敗, 而值相等之時間戳已由同表較早之請求提交: 不發error', async function() {
        let { c, of, reqs, waitReq } = mk()
        let p1 = c.updateTableTags({ A: { rev: 2 } })
        await waitReq(1)
        let p2 = c.updateTableTags({ A: { rev: 2 } })
        await waitReq(2)
        reqs[0].pm.resolve('d')
        await fence()
        reqs[1].pm.reject(new Error('fail'))
        await within(Promise.all([p1, p2]), 'V4')
        await fence()
        assert.deepEqual(of('getData').map((v) => v.data), ['d'])
        assert.deepEqual(of('error'), [])
    })

    it('V5 最新之請求逾時, 而值相等之時間戳已由同表較早之請求提交: 不發error, timeout事件之reported為false', async function() {
        let { c, tr, of, reqs, waitReq } = mk({ refreshTimeout: 100 })
        let p1 = c.updateTableTags({ A: { rev: 2 } })
        await waitReq(1)
        let p2 = c.updateTableTags({ A: { rev: 2 } })
        await waitReq(2)
        reqs[0].pm.resolve('d')
        await within(Promise.all([p1, p2]), 'V5')
        await fence()
        assert.deepEqual(tr.events.map((e) => ({ ...e })), [{ type: 'timeout', target: 'table', tableName: 'A', timeTag: { rev: 2 }, ms: 100, reported: false }])
        assert.deepEqual(of('error'), [])
    })

    it('V6 目標與已提交者值相等, 進行中之請求亦為值相等之時間戳: 該請求不失效, 其資料照常送達', async function() {
        let { c, of, reqs, waitReq } = mk()
        let p1 = c.updateTableTags({ A: { rev: 2 } })
        await waitReq(1)
        let p2 = c.updateTableTags({ A: { rev: 2 } })
        await waitReq(2)
        reqs[0].pm.resolve('d1')
        await fence()
        await within(c.updateTableTags({ A: { rev: 2 } }), 'V6')
        reqs[1].pm.resolve('d2')
        await within(Promise.all([p1, p2]), 'V6')
        await fence()
        assert.equal(reqs.length, 2)
        assert.deepEqual(of('getData').map((v) => v.data), ['d1', 'd2'])
    })

    it('V7 目標與已提交者值相等, 進行中之請求為其他時間戳: 該請求失效並結束等待', async function() {
        let { c, of, reqs, waitReq } = mk()
        c.setTableTags({ A: { rev: 1 } })
        let p1 = c.updateTableTags({ A: { rev: 2 } })
        await waitReq(1)
        await within(c.updateTableTags({ A: { rev: 1 } }), 'V7')
        await within(p1, 'V7')
        reqs[0].pm.resolve('late')
        await fence()
        assert.deepEqual(of('getData'), [])
        assert.equal(reqs.length, 1)
    })

    it('X1 refreshTable事件之時間戳為副本: 監聽器修改之, 不影響提交與getData', async function() {
        let { c, of, reqs, waitReq } = mk()
        let p = c.updateTableTags({ A: { rev: 2 } })
        await waitReq(1)
        reqs[0].timeTag.rev = 9
        reqs[0].pm.resolve('d')
        await within(p, 'X1')
        await fence()
        assert.deepEqual(of('getData'), [{ tableName: 'A', timeTag: { rev: 2 }, data: 'd' }])
        assert.deepEqual(of('afterUpdateTableTags'), [{ oldTableTags: { A: { rev: 2 } }, newTableTags: { A: { rev: 2 } } }])
    })

    it('X2 getData事件之時間戳為副本: 監聽器修改之, 之後收到同值之時間戳不重取', async function() {
        let { c, of, reqs, waitReq } = mk()
        let p = c.updateTableTags({ A: { rev: 2 } })
        await waitReq(1)
        reqs[0].pm.resolve('d')
        await within(p, 'X2')
        await fence()
        of('getData')[0].timeTag.rev = 9
        await within(c.updateTableTags({ A: { rev: 2 } }), 'X2')
        await fence()
        assert.equal(reqs.length, 1)
    })

    it('X3 取資料失敗之error事件之時間戳不受refreshTable監聽器修改之影響', async function() {
        let { c, of, reqs, waitReq } = mk()
        let p = c.updateTableTags({ A: { rev: 2 } })
        await waitReq(1)
        reqs[0].timeTag.rev = 9
        reqs[0].pm.reject('fail')
        await within(p, 'X3')
        await fence()
        assert.deepEqual(of('error'), [{ msg: 'can not get table data: A', err: 'fail', tableName: 'A', timeTag: { rev: 2 } }])
    })

    it('X4 逾時之onTrace事件與error事件之時間戳各為副本', async function() {
        let tags = []
        let { c, of } = mk({
            refreshTimeout: 1,
            onTrace: (e) => {
                tags.push({ ...e.timeTag })
                e.timeTag.rev = 9
            },
        })
        await within(c.updateTableTags({ A: { rev: 2 } }), 'X4')
        await fence()
        assert.deepEqual(tags, [{ rev: 2 }])
        assert.deepEqual(of('error').map((e) => [e.msg, e.tableName, e.timeTag]), [['can not get table data: A', 'A', { rev: 2 }]])
    })

    it('X5 無法提交之error事件之時間戳不受refreshTable監聽器修改之影響', async function() {
        let { c, of, reqs, waitReq } = mk()
        c.setTableTags(Object.create({
            get A() {
                return 'a0'
            },
        })) //原型上該表名為唯讀而無法寫入
        let p = c.updateTableTags({ A: { rev: 2 } })
        await waitReq(1)
        reqs[0].timeTag.rev = 9
        reqs[0].pm.resolve('d')
        await within(p, 'X5')
        await fence()
        assert.deepEqual(of('error').map((e) => [e.msg, e.tableName, e.timeTag]), [['can not save table data: A', 'A', { rev: 2 }]])
    })

    it('X6 各批次事件之oldTableTags為當時已提交者、newTableTags為傳入者, 皆為副本: 監聽器修改之, 不影響之後之事件與比較', async function() {
        let { c, reqs, waitReq } = mk()
        let evs = []
        for (let name of ['beforeUpdateTableTags', 'refreshState', 'afterUpdateTableTags']) {
            c.on(name, (msg) => {
                evs.push([name, JSON.stringify(msg)])
                msg.oldTableTags.A.rev = 9
                msg.newTableTags.A.rev = 9
            })
        }
        c.setTableTags({ A: { rev: 1 }, B: 'b1' })
        let p = c.updateTableTags({ A: { rev: 2 } })
        await waitReq(1)
        reqs[0].pm.resolve('d')
        await within(p, 'X6-1')
        await fence()
        assert.deepEqual(evs, [
            ['beforeUpdateTableTags', '{"oldTableTags":{"A":{"rev":1},"B":"b1"},"newTableTags":{"A":{"rev":2}}}'],
            ['refreshState', '{"needToRefresh":true,"oldTableTags":{"A":{"rev":1},"B":"b1"},"newTableTags":{"A":{"rev":2}}}'],
            ['afterUpdateTableTags', '{"oldTableTags":{"A":{"rev":2},"B":"b1"},"newTableTags":{"A":{"rev":2}}}'],
        ])
        await within(c.updateTableTags({ A: { rev: 2 } }), 'X6-2')
        assert.equal(reqs.length, 1)
    })

})
