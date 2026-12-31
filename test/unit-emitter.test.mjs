import assert from 'assert/strict'
import fs from 'fs'
import { EventEmitter } from 'events'
import w from 'wsemi'
import WSyncWebdataClient from '../src/WSyncWebdataClient.mjs'
import WSyncWebdataServer from '../src/WSyncWebdataServer.mjs'
import { fence, baselineTimers, settleTimers } from './tools/syncKit.mjs'


//前後端傳入之通訊服務實體(事件物件)之判定, 規則見sgud/rule/rulebook_input.md之R16
//  規格R16: 具emit、on、off三個函數(含繼承而來)者原樣採用並回傳同一物件(前端以removeListener代off亦可); 不合者: 有自有可列舉鍵之物件拋錯, 其餘(未給、{}、非物件等)提示後改用新建之EventEmitter

//fdTmp, 測試暫存資料夾(已列gitignore), 測完刪除
let fdTmp = './test/_tmp/unit-emitter'
let nFp = 0

//sides, 前後端各一列: mk為建構, trigger為使其派發一則error事件(傳入非物件之時間戳), notice為改用新建者之提示
let sides = [
    {
        side: '前端',
        mk: (ev, opt = {}) => new WSyncWebdataClient(ev, opt),
        msg: 'instWConverClient is not an EventEmitter',
        notice: 'instWConverClient is not an effective object, and set instWConverClient to an EventEmitter',
    },
    {
        side: '伺服端',
        mk: (ev, opt = {}) => {
            nFp++
            return new WSyncWebdataServer(ev, { fpTableTags: `${fdTmp}/tags-${nFp}.json`, ...opt })
        },
        msg: 'instWConverServer is not an EventEmitter',
        notice: 'instWConverServer is not an effective object, and set instWConverServer to an EventEmitter',
    },
]

//Bus, 方法皆在原型上且狀態為私有之類別實例(無自有可列舉鍵), 亦無listenerCount
class Bus {
    #ls = new Map()

    on(name, fn) {
        this.#ls.set(name, [...(this.#ls.get(name) || []), fn])
    }

    off(name, fn) {
        this.#ls.set(name, (this.#ls.get(name) || []).filter((v) => v !== fn))
    }

    emit(name, ...args) {
        for (let fn of this.#ls.get(name) || []) {
            fn(...args)
        }
    }
}

//BusNoOff, 同上而無off
class BusNoOff {
    on() {}

    emit() {}
}

//pick, 取eventemitter3之部分方法為一般物件之自有屬性
let pick = (...names) => {
    let ee = w.evem()
    let r = {}
    for (let name of names) {
        r[name] = (...args) => ee[name](...args)
    }
    return r
}


describe('事件物件之判定', function() {

    //測完作用中之計時器須回到測前(否則行程不會結束), 失敗時指出而非整個執行懸置
    let n0 = 0
    before(async function() {
        n0 = await baselineTimers()
        fs.rmSync(fdTmp, { recursive: true, force: true })
        fs.mkdirSync(fdTmp, { recursive: true })
    })
    after(async function() {
        await settleTimers(n0, 'unit-emitter')
        fs.rmSync(fdTmp, { recursive: true, force: true })
    })

    for (let { side, mk, msg, notice } of sides) {

        let rowsUse = [
            ['eventemitter3', () => w.evem()],
            ['Node之EventEmitter', () => new EventEmitter()],
            ['方法在原型上且無自有可列舉鍵之類別實例', () => new Bus()],
            ['一般物件(emit、on、off為自有屬性)', () => pick('emit', 'on', 'off')],
        ]
        if (side === '前端') {
            rowsUse.push(['以removeListener代off之物件', () => pick('emit', 'on', 'removeListener')])
        }
        for (let [label, gen] of rowsUse) {
            it(`V1 ${side}: ${label}原樣採用, 先前掛於其上之監聽器收得到事件`, async function() {
                let ev = gen()
                let notices = []
                let got = []
                ev.on('error', (m) => got.push(m)) //建構之前即掛上
                let s = mk(ev, { funLog: (v) => notices.push(v) })
                try {
                    assert.ok(s === ev, '須回傳同一物件')
                    s.setTableTags('abc')
                    await fence()
                    assert.equal(got.length, 1)
                    assert.equal(got[0].msg, 'invalid tableTags for setTableTags')
                    assert.deepEqual(notices, [])
                }
                finally {
                    s.clearSync()
                }
            })
        }

        let rowsThrow = [
            ['無任一方法', () => ({ a: 1 })],
            ['只有emit', () => pick('emit')],
            ['缺off', () => pick('emit', 'on')],
            ['缺on', () => pick('emit', 'off')],
            ['缺emit', () => pick('on', 'off')],
            ['emit非函數', () => ({ ...pick('on', 'off'), emit: 'x' })],
            ['emit為async generator函數(呼叫後不執行)', () => ({
                ...pick('on', 'off'),
                emit: async function*() {},
            })],
            ['on為async generator函數', () => ({
                ...pick('emit', 'off'),
                on: async function*() {},
            })],
            ['off為async generator函數', () => ({
                ...pick('emit', 'on'),
                off: async function*() {},
            })],
            ['判斷屬性有無即拋錯之Proxy', () => new Proxy(pick('emit', 'on', 'off'), {
                has() {
                    throw new Error('trap')
                },
            })],
        ]
        if (side === '伺服端') {
            rowsThrow.push(['以removeListener代off之物件', () => pick('emit', 'on', 'removeListener')])
        }
        for (let [label, gen] of rowsThrow) {
            it(`V2 ${side}: 有自有可列舉鍵而${label}者拋錯, 不擴充傳入之物件`, function() {
                let ev = gen()
                assert.throws(() => mk(ev), (err) => {
                    assert.equal(err.message, msg)
                    return true
                })
                assert.equal(ev.setTableTags, undefined)
            })
        }

        let rowsNew = [
            ['undefined', () => undefined],
            ['null', () => null],
            ['{}', () => ({})],
            ['字串', () => 'abc'],
            ['數字', () => 5],
            ['陣列', () => ['x']],
            ['無自有可列舉鍵且缺off之類別實例', () => new BusNoOff()],
        ]
        for (let [label, gen] of rowsNew) {
            it(`V3 ${side}: ${label}時提示一則後改用新建之EventEmitter`, async function() {
                let ev = gen()
                let notices = []
                let got = []
                let s = mk(ev, { funLog: (v) => notices.push(v) })
                try {
                    assert.ok(s !== ev, '須為新建之物件')
                    assert.deepEqual(notices, [notice])
                    s.on('error', (m) => got.push(m))
                    s.setTableTags('abc')
                    await fence()
                    assert.equal(got.length, 1)
                }
                finally {
                    s.clearSync()
                }
            })
        }

    }

})
