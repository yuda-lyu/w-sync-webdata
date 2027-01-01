//cwdProbe.mjs: 供測試以子行程執行: 於甲夾建立伺服端同步器後立即切換工作目錄至乙夾, 再呼叫其方法, 結果以JSON輸出至stdout
//  工作目錄為整個行程共用, 於測試行程內切換會影響同行程之其他案, 故一律另起子行程
//  用法: node cwdProbe.mjs <JSON>, 內容為{ cwdA, cwdB, opt, before, after }; cwdA、cwdB須為絕對路徑; opt為建構子之設定物件; before、after為切換之前、之後依序呼叫之[方法名稱, ...引數], 方法名稱為'waitPush'者等待下一次changeTableTags事件
//  輸出: { cwd, rets, tags, errs }, cwd為結束時之工作目錄, rets為after各項之回傳值(無回傳者為null), tags為結束時之內部時間戳, errs為各error事件之{ msg, message, code }
import EventEmitter from 'events'
import WSyncWebdataServer from '../../src/WSyncWebdataServer.mjs'
import { fence, within } from './syncKit.mjs'


let c = JSON.parse(process.argv[2])

process.chdir(c.cwdA)
let s = new WSyncWebdataServer(new EventEmitter(), { genTag: () => 'g1', ...c.opt })

let errs = []
s.on('error', (e) => {
    errs.push({ msg: e.msg, message: e.err.message, code: e.err.code ?? null })
})

let run = async (ops) => {
    let rets = []
    for (let [name, ...args] of ops) {
        if (name === 'waitPush') {
            await within(new Promise((resolve) => {
                s.once('changeTableTags', resolve)
            }), 'changeTableTags', 10000)
            rets.push(null)
        }
        else {
            rets.push(s[name](...args) ?? null)
        }
    }
    return rets
}

await run(c.before)
process.chdir(c.cwdB)
let rets = await run(c.after)
await fence() //error事件由1ms計時器派發, 柵欄之後皆已派發
let tags = s.getTableTags()
s.clearSync()

process.stdout.write(JSON.stringify({ cwd: process.cwd(), rets, tags, errs }))
