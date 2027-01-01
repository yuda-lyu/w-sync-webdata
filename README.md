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
- 不適用:持續高頻更新下須即時推播(更新間隔持續小於約 200 毫秒時,約每 1 秒推播一次)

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

伺服端 `updateTableTag` 會合併連續之更新:最後一次更新後約 200 毫秒,寫入時間戳檔一次並發出一次 `changeTableTags`。更新間隔持續小於 200 毫秒時,自第一筆尚未推播之更新起滿 1 秒,即於該次更新當下寫檔並推播,其後重新起算。每次推播之內容皆為當下之全部時間戳。

`opt.fpTableTags` 為相對路徑者(含預設之 `./tableTags.json`),於建立伺服端同步器當下即依當時之工作目錄定案;其後以 `process.chdir` 切換工作目錄,不影響所讀寫之檔。

## Breaking changes

### Later than 1.1.82: a relative timestamp file path is fixed when the server is created
* **Server `opt.fpTableTags`**: a relative path, including the default `./tableTags.json`, is resolved against the working directory once, when `WSyncWebdataServer` is called. Before, it was resolved at every read and write, so after `process.chdir` the server read and overwrote a file with the same name in the new working directory, and `clearSync` could drop a pending timestamp without an `error` event. Absolute paths, the file format, the events and the error messages are unchanged. What to do: nothing, unless you relied on the file following a later `process.chdir`; in that case change the directory before creating the server, or pass an absolute path.

### Later than 1.1.81: a limit on merging updates, timestamps JSON would change, retry after a failed serialization, timeouts at a reset (run js1982)
* **Server `updateTableTag` writes and pushes at least about once per second while updates keep coming.** Updates are still merged, and the file is written and `changeTableTags` emitted about 200 ms after the last one. Before, with updates less than 200 ms apart, both waited until the updates stopped. Now, when 1 second has passed since the first update not yet pushed, the current update writes the file and emits `changeTableTags` at once (with all current timestamps), and the count starts again. The `flush` event of `opt.onTrace` is sent in both cases, with `dropped` as before. A single update, and updates more than 210 ms apart, behave as before. What to do: nothing, unless you relied on receiving one push only after a long run of updates.
* **A server timestamp whose `toJSON()` returns `null`** is accepted and becomes `null` in the file, also inside an array or an object. Before, it was refused with an `error` event. `NaN`, `Infinity` and an invalid `Date` are still refused. What to do: nothing.
* **Server timestamps with keys that JSON drops are refused**, with the same `error` events as the other values that JSON cannot represent: an array that has keys other than its indexes, and an object with an enumerable symbol key, at any depth. Before, they were accepted and the keys were lost in the file and in the push. Non-enumerable keys of an object are ignored, as before. What to do: put the content in the elements of the array, or under string keys of an object.
* **A timestamp that fails only while the file is being written (a `toJSON` that throws at that time)** no longer prevents `clearSync()` from retrying: when the file still has the content found at the failure, `clearSync()` writes it. Before, this retry was skipped when the instance had not read the file. What to do: nothing.
* **Client `refreshTable` timeout**: when `setTableTags` is called inside the `opt.onTrace` callback of the `timeout` event, the `error` event of that request is not emitted, as for a polling. Before, it was still emitted. What to do: nothing.

### Later than 1.1.80: timestamp values, failed writes, ending a polling by a reset (run sw1874)
* **Server `setTableTags` and `initTableTags` merge by table name.** When both sides have the same table, the whole timestamp of the preferred side is taken. Before, timestamps that are objects or arrays were merged field by field, so fields of the replaced timestamp remained: `{ tabA: { a: 1 } }` followed by `setTableTags({ tabA: { b: 2 } })` gave `{ a: 1, b: 2 }`, it now gives `{ b: 2 }`. Only own properties of the passed object are taken (before, inherited ones too). For string and number timestamps the result, the file content and the key order are unchanged. What to do: pass the complete timestamp when it is an object or an array.
* **Server timestamps are copies**: the values inside the object passed to `setTableTags` / `initTableTags`, and the value returned by `opt.genTag`. Before, a value such as a `Date`, or an object returned by `opt.genTag`, stayed shared with your code, so changing it later changed the internal state but not the file. What to do: call `updateTableTag` or `setTableTags` again instead of modifying the value.
* **Server timestamps must be representable in JSON**: `null`, a boolean, a finite number, a string, a value whose `toJSON` gives one of these (a valid `Date`), and arrays and objects made of them. Any other value (`undefined`, a function, a symbol, a `BigInt`, `NaN`, `Infinity`, an invalid `Date`, a Promise, a `Map`, a circular object, ..., also inside an object) is refused. From `opt.genTag` it emits an `error` event (`msg: 'invalid timeTag for updateTableTag'`, with `tableName`); the table keeps its timestamp, nothing is written or pushed. In `setTableTags` / `initTableTags` it emits an `error` event (`msg: 'invalid tableTags for setTableTags'` / `'invalid tableTags for initTableTags'`) and the whole call has no effect. Before, such values were kept in memory and pushed while the file silently got `null`, `{}` or no entry, or the write failed. What to do: return a string from `opt.genTag`, synchronously (not from an async function).
* **An object whose content cannot be read (a throwing getter)** emits that same `error` event in `setTableTags` and in every mode of `initTableTags` that uses the passed object, and nothing changes. Before, `setTableTags` and the merging modes threw to the caller, and `setTableTags` could leave a part of the tables updated. `'useStorageOnly'` does not use the passed object and does not read its content.
* **A failed write of the timestamp file is always retried** by the next update or by `clearSync()`. Before, this held only for writes caused by `updateTableTag`; the new timestamps were lost when the write of `initTableTags`, `setTableTags` or `writeTableTags` failed. When the file still cannot be written, `clearSync()` emits one more `error` event. `clearSync()` writes only when the file does not exist, or when its content is still what this instance read in `initTableTags`, last wrote, or (when it could not know the content before) found right after its failed write; a file changed by another instance, or one that cannot be read, is not overwritten. What to do: nothing.
* **Client timestamps are compared by value.** Objects, arrays and `Date` values with the same content, and `NaN`, are equal, so the table is not requested again. Before, they were compared by reference and every push or polling requested the table again. Values of different types stay different (`1` and `'1'`), and strings and numbers behave as before. What to do: nothing.
* **Client `timeTag` handed out** in `refreshTable`, `getData`, `error` and `opt.onTrace` is a copy; changing it no longer changes what is committed.
* **Client `setTableTags` ends a polling that has already sent `refreshTags`**, whether it is waiting for the reply, for the tables, or in the delay after them. Its timers are cleared, a later reply, failure or timeout has no effect and emits no `error`, and a `pollingTableTags()` called right after the reset sends a new request. Before, that call returned at once without a request until the old polling was over, and a late failure or timeout still emitted an `error`. The `delayEnd` event of `opt.onTrace` has a new `reason: 'reset'`. What to do: nothing, unless you check `reason` for its two former values.

### Later than 1.1.79: resetting timestamps, copies of internal state, event object check (run sy1769)
* **Client `setTableTags(tableTags)` invalidates everything requested before it.** Before, a `refreshTable` reply or a `refreshTags` (polling) reply that arrived after the reset was still accepted, so an older timestamp could replace the one just set and `getData` was emitted with older data. Now such replies are not committed and emit neither `getData` nor `error`; the promises of the pending `updateTableTags` calls resolve at the reset, and `afterUpdateTableTags` is still emitted. Requests made after the reset work as usual. What to do: nothing, unless you relied on data arriving from a request made before the reset; call `updateTableTags` or `pollingTableTags` again after the reset in that case.
* **Objects passed in or handed out are copies.** Client `setTableTags` and server `initTableTags(tableTags, 'useInputOnly')` copy the given object (before, later updates were written into your object, and your later changes went into the internal state). Server `getTableTags()` and the `changeTableTags` event hand out a copy (before, it was the internal object, and changing it changed the internal state and the next file content). What to do: read the current timestamps with `getTableTags()` instead of the object you passed in, and change them with `setTableTags(...)` instead of modifying the received object. An object whose content cannot be read (a throwing getter) now emits an `error` event and has no effect.
* **Server `initTableTags(undefined | null, 'useInputOnly')`** now emits an `error` event (`msg: 'invalid tableTags for initTableTags'`) and writes nothing. Before, both silently replaced the timestamp file with `{}`. What to do: pass `{}` to clear the file on purpose. In the other modes and in the other functions `undefined` and `null` both still mean "not given", that is `{}` (client `updateTableTags`: nothing to update).
* **Event object (`instWConverServer`, `instWConverClient`)**: it is now accepted when `emit`, `on` and `off` are all functions, inherited ones included (the client part also accepts `removeListener` in place of `off`). Before, an instance whose methods live only on its prototype was replaced by a new EventEmitter, so your listeners were never called; it is now used as given. On the other hand an object that has `emit` but lacks `on` or `off` was accepted and now throws `instWConverServer is not an EventEmitter` / `instWConverClient is not an EventEmitter`. What to do: give the object all three functions. Without an object (or with `{}`, a non-object, ...) a new EventEmitter is still created, with the same notice.
* **Client `opt.refreshTimeout` for `refreshTags`** counts from the dispatch of the event, as it already did for `refreshTable`. Before, it counted from the call of `pollingTableTags()`, about 1 ms earlier, so `refreshTimeout: 1` always timed out, even when the listener replied at once.
* **A table named `length`** with a non-negative integer timestamp is now compared and requested like any other table. Before, the whole batch was skipped.
* Documentation only: with `opt.debug === true` the warnings about invalid options also go to `opt.funLog`, as `funLog(msg, { fn, reason, key })` with two arguments, while a diagnostic output is `funLog(label, { errType[, errCode] }, detail)`. Tell them apart by whether the second argument has `reason`.

### Later than 1.1.76: option reading, timestamp-file read and write (run sy1001)
* **Option reading (both parts)**: `opt` is read through `getOptReader` of `wsemi`: own properties only (inherited ones are ignored), each key read once. A non-plain `opt` (array, class instance, object with a custom prototype) is treated as "no key given" by `WSyncWebdataClient`; `WSyncWebdataServer` throws `invalid opt: must be a readable object` for it (its `fpTableTags` is strict, see below). Only with `opt.debug === true` an invalid value prints a warning (through `opt.funLog` when given, otherwise `console.warn`).
* **Client `opt.refreshTimeout` (ms)**: now an integer from 0 to 2147483647 (a numeric string such as `'30'` is accepted), `0` or omitted means no timeout. Any other value (`Infinity`, `3e9`, `2147483648`, a negative or fractional number, `'0x10'`, `NaN`, `''`) now means no timeout. Before, values above the timer cap fired after about 1 ms and `'0x10'` was read as 16.
* **Client `opt.pollingDelayTime` (ms)**: now an integer from 1 to 2147483647 (a numeric string is accepted). Any other value falls back to the default `2000`. Before, values above the timer cap made the polling interval about 1 ms.
* **Server `opt.fpTableTags`**: it is the write target of the timestamp file, so an invalid value is no longer replaced silently by `./tableTags.json`. `undefined` or `null` still means the default `./tableTags.json`; any other value that is not a non-empty, non-blank string without a NUL character (`''`, `'   '`, `123`, an array, ...) makes the constructor throw synchronously, e.g. `invalid opt.fpTableTags: must be a non-empty string` (the message never carries the given value).
* **Server timestamp file, reading**: a missing file is still `{}` without any event. A file that exists but cannot be read, is not valid JSON (a half-written file, a BOM-prefixed file or a whitespace-only file included) or is not a plain JSON object (`null`, an array, a string, a number) now emits **exactly one** `error` event (`msg: 'readTableTags catch'`, `err.message` is one of `can not read tableTags: file is not readable | file is not valid JSON | file is not a JSON object`, without path or file content; the cause is attached as `err.cause`) and is treated as `{}`. `initTableTags` goes on and then writes the new content, so a damaged file is rebuilt (the timestamps it held are lost; this is by design, no bad copy is kept). `{}` is valid and emits nothing. `useInputOnly` never reads the file.
* **Server timestamp file, writing**: the file is replaced atomically (a temporary file in the same folder, then a rename), so a crash or an interrupted write leaves the old file complete instead of a half file. The same content is written as before. Consequences: the parent folder must already exist (it is not created; an `error` event is emitted otherwise); the path must not be a folder or a link; on Windows a target held open by another process makes the rename fail after one short retry (blocking at most about 100 ms), then the `error` event is emitted and the pending write stays marked, so the next update or `clearSync` retries. The write-failure `err.message` is now a fixed text such as `can not write tableTags: operation failed (code EPERM)`; the native message and path moved to `err.cause`, and `err.code` is kept.
* **Server `initTableTags(tableTags, mode)`**: `'useStorageFirst'` no longer mutates the passed `tableTags` (the merge goes into a new object; `'useInputOnly'` kept the passed reference as the internal state up to 1.1.79, see above). An invalid `mode` throws the fixed `invalid mode: must be one of 'useInputFirst', 'useStorageFirst', 'useInputOnly', 'useStorageOnly'` (the given value is no longer echoed).
* Event names, event shapes and counts (apart from the single new read event above), the timestamp file format, the merge window and the push timing are unchanged, and so is the behaviour with all options omitted.

### Later than 1.1.12: diagnostic output without an `error` listener (item 158)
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
