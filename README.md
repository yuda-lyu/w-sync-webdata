# w-sync-webdata
An operator for data synchronization between nodejs and browser.

![language](https://img.shields.io/badge/language-JavaScript-orange.svg) 
[![npm version](http://img.shields.io/npm/v/w-sync-webdata.svg?style=flat)](https://npmjs.org/package/w-sync-webdata) 
[![license](https://img.shields.io/npm/l/w-sync-webdata.svg?style=flat)](https://npmjs.org/package/w-sync-webdata) 
[![npm download](https://img.shields.io/npm/dt/w-sync-webdata.svg)](https://npmjs.org/package/w-sync-webdata) 
[![npm download](https://img.shields.io/npm/dm/w-sync-webdata.svg)](https://npmjs.org/package/w-sync-webdata) 
[![jsdelivr download](https://img.shields.io/jsdelivr/npm/hm/w-sync-webdata.svg)](https://www.jsdelivr.com/package/npm/w-sync-webdata)

## 定位
伺服端與前端(瀏覽器或Node.js)之間的資料表更新同步器

## 何時用 / 不適用
- 適用:後端資料表異動後,通知前端只重新取得有變動之表
- 適用:前端啟動時帶入本地保存之各表時間戳,只取差異之表
- 適用:伺服端把連續大量更新合併為一次 `changeTableTags` 事件;沒有推播時可呼叫 `pollingTableTags()` 查詢(無定時輪詢)
- 不適用:需要套件自帶傳輸層;注入之通訊實體只作事件收發,推播與取資料須由使用端接線(推播可搭配 `w-conver-ws`;`w-conver-hapi` 沒有伺服端推播)
- 不適用:需要含資料控制與同步之整合方案,請用 `w-serv-webdata`
- 不適用:持續高頻更新下須即時推播(更新間隔持續小於約 200 毫秒時,推播延到更新停止後)

## API 一覽
<!-- wpt:api:start files=WSyncWebdataServer.mjs,WSyncWebdataClient.mjs -->

| 名稱 | 參數 | 說明 |
| --- | --- | --- |
| WSyncWebdataServer | instWConverServer, [opt], [opt.fpTableTags], [opt.genTag], [opt.logDetail], [opt.funLog], [opt.onTrace] | 伺服器端之資料同步器 |
| WSyncWebdataClient | instWConverClient, [opt], [opt.autoPollingTableTagsForActive], [opt.pollingDelayTime], [opt.refreshTimeout], [opt.logDetail], [opt.funLog], [opt.onTrace] | 瀏覽器端之資料同步器 |

<!-- wpt:api:end -->

## Parts
`w-sync-webdata` includes 2 parts: 
* `w-sync-webdata-server`: for nodejs server
* `w-sync-webdata-client`: for nodejs and browser client

## Installation

### Using npm(ES6 module):
```alias
npm i w-sync-webdata
```

#### Example for server and client:
> **Link:** [[dev source code](https://github.com/yuda-lyu/w-sync-webdata/blob/master/srvscla.mjs)]
```alias

//前後端共用範例
import w from 'wsemi'
import WSyncWebdataServer from './src/WSyncWebdataServer.mjs'
import WSyncWebdataClient from './src/WSyncWebdataClient.mjs'

let ms = []

let ntg = 0
let genTag = () => {
    ntg++
    return `tag-${ntg}`
}

//-------- 後端 ---------

//EventEmitter, 模擬後端推播至前端
let ee = w.evem()

//instWConverServer
let instWConverServer = w.evem()

//wsds
let wsds = new WSyncWebdataServer(
    instWConverServer,
    {
        // fpTableTags: 'tableTags-sync-webdata.json',
        genTag,
    },
)

//tableTagsSrv
let tableTagsSrv = {
    tabA: 'tag-0-a',
    tabB: 'tag-0-b',
}

//initTableTags
wsds.initTableTags(tableTagsSrv)

//readTableTags
console.log('server: nowTableTags', wsds.readTableTags())
ms.push({ 'server nowTableTags': JSON.stringify(wsds.readTableTags()) })

//updateTableTag
setTimeout(() => {
    wsds.updateTableTag('tabA')
    ms.push({ 'server updateTableTag': 'tabA' })
}, 500)
setTimeout(() => {
    wsds.updateTableTag('tabB')
    ms.push({ 'server updateTableTag': 'tabB' })
}, 750)
setTimeout(() => {
    wsds.updateTableTag('tabA')
    ms.push({ 'server updateTableTag': 'tabA' })
}, 1000)

//changeTableTags
wsds.on('changeTableTags', (nowTableTags) => {
    console.log('server: changeTableTags', nowTableTags)

    //server push
    console.log('server: push')
    ms.push({ 'server changeTableTags': JSON.stringify(nowTableTags) })
    ee.emit('push', nowTableTags)

})

//error
wsds.on('error', (err) => {
    console.log('server: error', err)
})

//getAPIData, 模擬後端提供API
let tabsCount = {
    tabA: 0,
    tabB: 0,
}
async function getAPIData(tableName) {
    ms.push({ 'server call getAPIData before': tableName })
    return new Promise((resolve, reject) => {
        setTimeout(() => {
            tabsCount[tableName] += 1
            ms.push({ 'server call getAPIData after': `table[${tableName}] = ${tabsCount[tableName]}` })
            resolve(`table[${tableName}] = ${tabsCount[tableName]}`)
        }, 100)
    })
}

//-------- 前端 ---------

//instWConverClient
let instWConverClient = w.evem()

//wsdc
let wsdc = new WSyncWebdataClient(instWConverClient, {})

//tableTagsCl
let tableTagsCl = {
    tabA: 'tag-0-a',
    tabB: 'tag-0-b',
}

//setTableTags, 模擬前端將tableTags預先或有變更即儲存至localStorage, 啟動時有既有tableTags
wsdc.setTableTags(tableTagsCl)
ms.push({ 'clinet setTableTags': JSON.stringify(tableTagsCl) })

//push, 模擬前端接收後端推播有變更tableTags
ee.on('push', (nowTableTags) => {

    //updateTableTags
    wsdc.updateTableTags(nowTableTags)
    ms.push({ 'clinet updateTableTags': JSON.stringify(nowTableTags) })

})

//refreshState
wsdc.on('refreshState', (msg) => {
    console.log('client: refreshState needToRefresh', msg.needToRefresh)
})

//refreshTable
wsdc.on('refreshTable', (input) => {
    // console.log('client: refreshTable', input)

    //收到有變更tableTags, 模擬呼叫後端API
    console.log('client: getAPIData before: ' + input.tableName)
    ms.push({ 'clinet call getAPIData before': input.tableName })
    getAPIData(input.tableName)
        .then((data) => {
            console.log('client: getAPIData after: ' + data)
            ms.push({ 'clinet call getAPIData after': data })
            input.pm.resolve(data) //Use pm.resolve to retrieve the data, and pm.reject the message when get an error.
        })
        .catch((err) => {
            input.pm.reject(err)
        })

})

//getData
wsdc.on('getData', (data) => {
    console.log('client: getData', data)
    //前端取得數據
})

//beforeUpdateTableTags, afterUpdateTableTags
wsdc.on('beforeUpdateTableTags', (msg) => {
    // console.log('client: beforeUpdateTableTags', msg)
})
wsdc.on('afterUpdateTableTags', (msg) => {
    // console.log('client: afterUpdateTableTags', msg)
})

//error
wsdc.on('error', (err) => {
    console.log('client: error', err)
})

setTimeout(() => {
    console.log('ms', ms)
}, 2000)

// server: nowTableTags { tabA: 'tag-0-a', tabB: 'tag-0-b' }
// server: changeTableTags { tabA: 'tag-1', tabB: 'tag-0-b' }
// server: push
// client: refreshState needToRefresh true
// client: getAPIData before: tabA
// client: getAPIData after: table[tabA] = 1
// client: getData { tableName: 'tabA', timeTag: 'tag-1', data: 'table[tabA] = 1' }
// server: changeTableTags { tabA: 'tag-1', tabB: 'tag-2' }
// server: push
// client: refreshState needToRefresh true
// client: getAPIData before: tabB
// client: getAPIData after: table[tabB] = 1
// client: getData { tableName: 'tabB', timeTag: 'tag-2', data: 'table[tabB] = 1' }
// server: changeTableTags { tabA: 'tag-3', tabB: 'tag-2' }
// server: push
// client: refreshState needToRefresh true
// client: getAPIData before: tabA
// client: getAPIData after: table[tabA] = 2
// client: getData { tableName: 'tabA', timeTag: 'tag-3', data: 'table[tabA] = 2' }
// ms [
//   { 'server nowTableTags': '{"tabA":"tag-0-a","tabB":"tag-0-b"}' },
//   { 'clinet setTableTags': '{"tabA":"tag-0-a","tabB":"tag-0-b"}' },
//   { 'server updateTableTag': 'tabA' },
//   { 'server changeTableTags': '{"tabA":"tag-1","tabB":"tag-0-b"}' },
//   { 'clinet updateTableTags': '{"tabA":"tag-1","tabB":"tag-0-b"}' },
//   { 'clinet call getAPIData before': 'tabA' },
//   { 'server call getAPIData before': 'tabA' },
//   { 'server updateTableTag': 'tabB' },
//   { 'server call getAPIData after': 'table[tabA] = 1' },
//   { 'clinet call getAPIData after': 'table[tabA] = 1' },
//   { 'server changeTableTags': '{"tabA":"tag-1","tabB":"tag-2"}' },
//   { 'clinet updateTableTags': '{"tabA":"tag-1","tabB":"tag-2"}' },
//   { 'clinet call getAPIData before': 'tabB' },
//   { 'server call getAPIData before': 'tabB' },
//   { 'server updateTableTag': 'tabA' },
//   { 'server call getAPIData after': 'table[tabB] = 1' },
//   { 'clinet call getAPIData after': 'table[tabB] = 1' },
//   { 'server changeTableTags': '{"tabA":"tag-3","tabB":"tag-2"}' },
//   { 'clinet updateTableTags': '{"tabA":"tag-3","tabB":"tag-2"}' },
//   { 'clinet call getAPIData before': 'tabA' },
//   { 'server call getAPIData before': 'tabA' },
//   { 'server call getAPIData after': 'table[tabA] = 2' },
//   { 'clinet call getAPIData after': 'table[tabA] = 2' }
// ]
```

## 用法
`import 'w-sync-webdata'` 之預設匯出為伺服端,前端請以 `w-sync-webdata/dist/w-sync-webdata-client.umd.js` 匯入。下例以事件物件代替傳輸層,在同一行程內示範一次更新。

```alias
import fs from 'fs'
import w from 'wsemi'
import WSyncWebdataServer from 'w-sync-webdata'
import WSyncWebdataClient from 'w-sync-webdata/dist/w-sync-webdata-client.umd.js'

async function test() {
    let ms = []
    let pm = w.genPm()
    let fp = './_tableTags_demo.json'

    let ntg = 0
    let wsds = new WSyncWebdataServer(w.evem(), {
        fpTableTags: fp,
        genTag: () => {
            ntg++
            return `tag-${ntg}`
        },
    })
    let wsdc = new WSyncWebdataClient(w.evem())

    wsds.initTableTags({ tabA: 'tag-0' }, 'useInputOnly')
    wsdc.setTableTags({ tabA: 'tag-0' })

    //伺服端有變更時通知前端(實際專案由傳輸層推播)
    wsds.on('changeTableTags', (tableTags) => {
        ms.push({ push: JSON.stringify(tableTags) })
        wsdc.updateTableTags(tableTags)
    })

    //前端取該表之新資料
    wsdc.on('refreshTable', (input) => {
        ms.push({ refreshTable: input.tableName })
        input.pm.resolve(`data of ${input.tableName}`)
    })
    wsdc.on('getData', (r) => {
        ms.push({ getData: JSON.stringify(r) })
        pm.resolve(ms)
    })

    wsds.updateTableTag('tabA')

    console.log(await pm)
    wsds.clearSync()
    wsdc.clearSync()
    fs.rmSync(fp, { force: true })
}

test()
    .catch((err) => {
        console.log(err)
    })
// => [
//   { push: '{"tabA":"tag-1"}' },
//   { refreshTable: 'tabA' },
//   { getData: '{"tableName":"tabA","timeTag":"tag-1","data":"data of tabA"}' }
// ]
```

## Breaking changes

### Later than 1.1.76: option reading, timestamp-file read and write (run sy1001)
* **Option reading (both parts)**: `opt` is read through `getOptReader` of `wsemi`: own properties only (inherited ones are ignored), each key read once. A non-plain `opt` (array, class instance, object with a custom prototype) is treated as "no key given" by `WSyncWebdataClient`; `WSyncWebdataServer` throws `invalid opt: must be a readable object` for it (its `fpTableTags` is strict, see below). Only with `opt.debug === true` an invalid value prints a warning (through `opt.funLog` when given, otherwise `console.warn`).
* **Client `opt.refreshTimeout` (ms)**: now an integer from 0 to 2147483647 (a numeric string such as `'30'` is accepted), `0` or omitted means no timeout. Any other value (`Infinity`, `3e9`, `2147483648`, a negative or fractional number, `'0x10'`, `NaN`, `''`) now means no timeout. Before, values above the timer cap fired after about 1 ms and `'0x10'` was read as 16.
* **Client `opt.pollingDelayTime` (ms)**: now an integer from 1 to 2147483647 (a numeric string is accepted). Any other value falls back to the default `2000`. Before, values above the timer cap made the polling interval about 1 ms.
* **Server `opt.fpTableTags`**: it is the write target of the timestamp file, so an invalid value is no longer replaced silently by `./tableTags.json`. `undefined` or `null` still means the default `./tableTags.json`; any other value that is not a non-empty, non-blank string without a NUL character (`''`, `'   '`, `123`, an array, ...) makes the constructor throw synchronously, e.g. `invalid opt.fpTableTags: must be a non-empty string` (the message never carries the given value).
* **Server timestamp file, reading**: a missing file is still `{}` without any event. A file that exists but cannot be read, is not valid JSON (a half-written file, a BOM-prefixed file or a whitespace-only file included) or is not a plain JSON object (`null`, an array, a string, a number) now emits **exactly one** `error` event (`msg: 'readTableTags catch'`, `err.message` is one of `can not read tableTags: file is not readable | file is not valid JSON | file is not a JSON object`, without path or file content; the cause is attached as `err.cause`) and is treated as `{}`. `initTableTags` goes on and then writes the new content, so a damaged file is rebuilt (the timestamps it held are lost; this is by design, no bad copy is kept). `{}` is valid and emits nothing. `useInputOnly` never reads the file.
* **Server timestamp file, writing**: the file is replaced atomically (a temporary file in the same folder, then a rename), so a crash or an interrupted write leaves the old file complete instead of a half file. The same content is written as before. Consequences: the parent folder must already exist (it is not created; an `error` event is emitted otherwise); the path must not be a folder or a link; on Windows a target held open by another process makes the rename fail after one short retry (blocking at most about 100 ms), then the `error` event is emitted and the pending write stays marked, so the next update or `clearSync` retries. The write-failure `err.message` is now a fixed text such as `can not write tableTags: operation failed (code EPERM)`; the native message and path moved to `err.cause`, and `err.code` is kept.
* **Server `initTableTags(tableTags, mode)`**: `'useStorageFirst'` no longer mutates the passed `tableTags` (the merge goes into a new object; `'useInputOnly'` still keeps the passed reference as the internal state). An invalid `mode` throws the fixed `invalid mode: must be one of 'useInputFirst', 'useStorageFirst', 'useInputOnly', 'useStorageOnly'` (the given value is no longer echoed).
* Event names, event shapes and counts (apart from the single new read event above), the timestamp file format, the merge window and the push timing are unchanged, and so is the behaviour with all options omitted.

### Unreleased: diagnostic output without an `error` listener (item 158)
* The `error` events of both parts carry `err`, `tableName`, `timeTag` or the rejected input value, which may hold tokens, user identities or data values. When **no `error` listener** is attached, they were written whole to `console.error` (`console.error('[w-sync-webdata]', { msg, err, tableName, timeTag })`). Now the output goes through `getDiag` of `wsemi` and **by default only a fixed label and a safe summary** is written:
```alias
// before
console.error('[w-sync-webdata]', { msg: 'can not get table data: tabA', err: Error('...token=...'), tableName: 'tabA', timeTag: '...' })
// now
console.error('[w-sync-webdata] can not get table data', { errType: 'Error' })   // server side may also carry errCode, e.g. { errType: 'Error', errCode: 'ENOENT' }
```
* New options of both `WSyncWebdataServer` and `WSyncWebdataClient` (same as `getDiag`):
  * `opt.logDetail`: only the boolean `true` takes effect, the output becomes `console.error(label, detail)` with the whole (masked) event content, for debugging.
  * `opt.funLog(label, safe, detail)`: takes over the output (nothing is written to `console`), `detail` is the whole (masked) event content so you can mask or forward it yourself; its throw and returned rejection are swallowed.
* The constructor notice `instWConverServer / instWConverClient is not an effective object, ...` also goes through the same exit (still `console.log` of a fixed text by default; `opt.funLog` can take it over).
* An attached `error` listener still receives the unchanged event content (`{ msg, err }`, plus `tableName`, `timeTag` for the failed table); only the console fallback changed. If your tooling parsed the old console text, attach an `error` listener or use `opt.funLog`.
* Known remainder: when a listener of your own throws (e.g. `getData`) and no `error` listener is attached, or when the `error` listener itself throws, the thrown value is still written to `console.error` by `wsemi` (`evEmit`), outside this package. Attach an `error` listener to route it to your own handling.

## Documentation
To view documentation or get support, visit [docs](https://yuda-lyu.github.io/w-sync-webdata/WSyncWebdataServer.html).
