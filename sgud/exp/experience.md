# 累積經驗

本檔為執行工作時特有之累積經驗,留給後續之嘗試、執行與判斷,由agent自行編列、擴充與維護.

格式:每條寫[情境 → 事實(附證據) → 做法],日期一律絕對日期.

## 一、前端同步批次與帶 pm 之事件

### E01 批次不可直接 await 原始 pm(2026-10-13 已修)

- 情境:`updateTableTags` 原以 `await Promise.all(原始pm)`,註解「不會有catch」.
- 事實:本套件 README 範例本身就教監聽器失敗時 `pm.reject(err)`.一表 reject 即使批次 reject;w-serv-webdata 前端 `WServWebdataClient.mjs:284` 呼叫時未 await 未 catch,成為 unhandledRejection(Node 下行程 exit 1);`afterUpdateTableTags` 不發;`pollingTableTags` 之 `isPolling` 永不復原(實測連呼 3 次只輪詢 1 次).他表之 getData 與時間戳**不受影響**(提出方建議書「其餘表一併中斷」不成立).
- 做法:批次只等各表「已處理成敗之結算」(恆 resolve);結算鏈末端再接 catch;`updateTableTags`、`pollingTableTags` 整體 try/catch(/finally).

### E02 同表重疊請求不可採「只有最新請求可提交」(2026-10-13)

- 情境:為避免後發先至時時間戳倒退.
- 事實:上層每則推播都帶**全部**同步表之時間戳(w-serv-webdata `WServWebdataServerSync.mjs:71-74`),w-serv-broadcast 前端一輪多則逐則派發(`WServBroadcastClient.mjs:119-123`),所以同表同 tag 之重疊是常態.以請求身分判斷時,同 tag 持續重送下成功回應全被丟棄(審查者實測 15 次請求 0 筆送達;持續推播 2 秒 0 則 getData).
- 做法:單調提交(回應之序號大於該表已提交序號才提交)、只有該表最新請求且該 tag 尚未提交時才報錯、1ms 派發前已被取代者不派發(批次跟隨最新請求)、已派發才被取代者立即結束其批次之等待、批次目標回到已提交 tag 時使進行中之其他 tag 請求失效.

### E03 帶 pm 事件:必終結,但不可吞錯(2026-10-13)

- 事實:
  - 無監聽器或監聽器同步拋錯時 pm 無人結算,批次懸置.
  - 若對帶 pm 事件之 wsemi 通報**一律**抑制,監聽器「先 resolve 再拋錯」時例外完全消失(三位審查之原型皆重現).
  - 原生 Promise 一旦 `pm.resolve(另一個pending promise)`,之後 `pm.reject` 無效(審查者實測),所以「釋放時 reject 所有 pm」不可達.
- 做法:`src/genEmit.mjs` 之 `emitPm` 包裝 `pm.resolve/reject` 同步記錄是否已結算,只在本模組因監聽器拋錯或無人接聽而結算時抑制通報;釋放與逾時以內部完成通道結束等待,不 reject 外部 pm.

### E04 登記表只留各表最新請求(2026-10-13)

- 事實:以集合持有所有進行中 pm 時,監聽器永不結算之 pm 永遠可達(`--expose-gc` 實驗 200/200 可達);原版反而可被回收.改為「各表最新一筆」後 0/200 可達.
- 做法:被取代之請求不再由本套件持有;驗證法為連推 200 次、監聽器以 WeakRef 觀察 pm 而不結算,`globalThis.gc()` 後數可達者.

## 二、派發與事件物件

### E05 方法掛在共用事件物件上,名稱要帶層名(2026-10-13)

- 事實:同一物件被 w-conver-hapi(`ev.stop`,`WConverhpServer.mjs:2226`)、w-serv-broadcast(`getClients`、`getMessages`、`broadcast`、`clearBroadcast`)與本套件掛方法;w-serv-broadcast 之建議書也提議在同一物件加 `dispose()`.取名 `stop` 會覆蓋 w-conver-hapi 之關閉函數.
- 做法:釋放介面取 `clearSync`(對齊 `clearBroadcast`).新增任何掛載方法前,先 grep 各層之 `ev.xxx =`、`instWConverServer.xxx =`、`instWConverClient.xxx =`.

### E06 error 事件之兩種無聲(2026-10-13)

- 事實:eventemitter3 對無監聽者之 `emit('error')` 只回 false(失敗無聲);Node EventEmitter 則拋 `ERR_UNHANDLED_ERROR`.wsemi `evEmit` 之通報路徑呼叫 `ev.listenerCount('error')`(`evEmit.mjs:92`),傳入只有 emit 之物件時會拋錯而只剩 console.
- 做法:本套件自發之 error 二擇一(有監聽者 emit,否則經 `diag` 輸出——2026-10-31 起預設 `console.error('[w-sync-webdata] <固定詞彙>', { errType })`,原為整個內容,見 E23);交給 wsemi 之物件以門面提供 `listenerCount`(不可得時視為有監聽者).

### E07 timer 內派發一律經 wsemi evEmitDelay(2026-10-13 已修)

- 事實:原 `eeEmit` 以 `setTimeout` 包原生 `emit`(前後端各一份),監聽器同步拋錯即成 uncaughtException(Node exit 1).wsemi `evem.mjs:17-18` 明訂此情形應於派發處以 evEmit/evEmitDelay 攔截.
- 做法:收斂為 `src/genEmit.mjs`(小寫開頭,不成為 dist 入口,`toolg/gDistRollup.mjs:9-11` 只取大寫 W 開頭者),保持 1ms 脫勾以維持既有時序.

## 三、伺服端落檔

### E08 o2j 序列化失敗回空字串(2026-10-13 已修)

- 事實:`wsemi/src/o2j.mjs:15` 註明失敗(BigInt、循環參照)回空字串;直接 `writeFileSync` 會把時間戳檔截空且無 error(審查者實測).
- 做法:`o2j(v, false, { returnWithStateAndMsg: true })` 判斷 state,失敗不寫檔、不清待寫旗標、發 error.(2026-11-26 起 wsemi 之失敗訊息為固定詞彙,原因經 `funLog` 取回接為 `cause`,見 E24 與規則帳本 R13.)

### E09 釋放時之落檔要比對檔案仍屬本實體(2026-10-13)

- 事實:若釋放時無條件落檔,「先建新實體、後釋放舊實體」會以舊狀態覆寫新檔(審查者實測).w-serv-webdata 只用 `useInputOnly` 且不讀回檔案,但使用讀檔模式之使用端會因此在重啟後拿到舊時間戳.
- 做法:記住本實體最後寫入之內容,釋放時檔案不存在或內容相同才寫.

## 四、測試與驗收

### E10 既有指紋測試依賴預設 ./tableTags.json(2026-10-13)

- 事實:`test/syncdata.test.mjs` 以預設路徑 `./tableTags.json`(受版控)並以 `useInputFirst` 讀回;`--parallel` 下任何寫入預設路徑之測試都會改變其指紋第一行(審查者實測).該檔每次 `npm test` 都會被重寫(內容恰與版本庫相同).
- 做法:新測試之伺服端實體一律指定 `fpTableTags` 於 `test/_tmp/<案名>/`,於 after 刪除.

### E11 測試共用層不可掛會改變受測行為之監聽器(2026-10-13)

- 事實:測試共用函數若預設替 `refreshTable` 掛記錄用監聽器,「無監聽器」之路徑永遠走不到.
- 做法:共用層只記錄不帶 pm 之事件;需要記錄 refreshTable 者於其回覆監聽器內自行記錄.

### E12 下游整合驗收之作法(2026-10-13)

- 事實:w-serv-webdata 之 `test/api-servdata.test.mjs` 不驗同步(recvData 為空函數),且寫入其受版控之 `db.json`、`tableTags.json`、固定埠 9000;w-serv-hapi 之 `test/api-table-tags.test.mjs` 只驗伺服端落檔.w-serv-hapi 之 `test/api-exec.test.mjs` 才有「同步推送至前端」與「全程不應發生error事件」之斷言.w-serv-webdata 之 repo 可能正被其主責 agent 修改.
- 做法:以 `node --import <掛鉤>`(`module.registerHooks` 之 resolve,把 `w-sync-webdata/src/*` 解析到本 repo src,並於 stderr 印出實際解析之絕對檔)跑 w-serv-hapi 之 api-exec、api-authorize、api-options、api-table-tags,原版與改後版各跑一次比對;執行器以 `spawn` 之 cwd 參數進入下游 repo,不 `cd`.需要真實堆疊時引用 w-serv-hapi `node_modules` 內之 w-serv-webdata,產物落本 repo `./tmp`.

### E13 Node 與瀏覽器之驗法(2026-10-13)

- Node 下測 window 監聽:`isWindow` 要求 `window.document`,樁 `globalThis.window = { document: {}, addEventListener, removeEventListener }`,測後 `delete`.
- 真瀏覽器:Playwright 在技能根之 `node_modules`;UMD 前端包之全域名為 `globalThis['w-sync-webdata-client']`;以 `page.mouse.move` 觸發 window 之 mouseover.dist 要驗時以 `w-package-tools/src/rollupFiles.mjs` 輸出到 `./tmp/…`,不動 `./dist`(其 `fdTar` 會被清空).

### E14 檔案格式與 lint(2026-10-13)

- 原始碼為 CRLF(`.editorconfig` 之 `end_of_line = crlf`).以腳本替換時先轉 LF、斷言每個替換目標恰出現一次、最後轉回 CRLF.
- eslint 8 對目錄預設不比對 `.mjs`,須指名檔案:`./node_modules/.bin/eslint src/*.mjs test/*.mjs`.規則 `promise/param-names` 要求 Promise 建構子之參數名為 resolve.

## 五、計時器相關之測試(2026-10-29,tm-syncwebdata)

### E15 測試鎖排隊可逾數小時,不可把需要鎖的工作派給前景子代理(2026-10-29)

- 情境:本輪 06:23 起以 `quiet-run --lock` 排隊跑測試,他套件(w-serv-broadcast、w-data-syncer、w-conver-hapi、w-serv-orm 等)連續以 `--lock-exclusive` 跑負載試驗,`exclusive-pending.txt` 又擋住所有新的 `--lock` 請求;派出的前景子代理(需跑測試)等鎖 8951494ms(約 2.5 小時)仍未取得,主責 agent 的單次 4 小時額度幾乎耗盡(自行再排的 chain 於 09:41 才取得鎖,距上限僅 20 分鐘),改造後負載試驗與大半變異未及實跑.
- 事實:主控之測試鎖目錄有 `web-tests`、`web-tests-b` 兩槽與 `exclusive-pending.txt`;獨佔持有者輪流跑 15~60 分鐘;基準本身的獨佔鎖等了 9m20s.
- 做法:①動工前先列主控之測試鎖目錄看佇列;②需要鎖的工作自己串成**一個** chain 腳本(`tmp/tm-syncwebdata/chainTest.mjs`、`mutate.mjs`、`chainLoad.mjs`),排隊後先做不需鎖的工作(讀碼、改碼、eslint、文件、乾跑變異可套用性);③子代理只改檔、不跑測試(或明令不排鎖),測試由主責 agent 以單一 chain 跑;④排鎖的背景指令 `timeout` 給足(7200000),但不要讓前景子代理占住回合.

### E16 時序指紋案 `syncdata.test.mjs` 為本套件負載下最不穩的案(2026-10-29)

- 事實:盤點明細表未列(排程動作判 A),但改造前基準 CPU 壓力 8 行程 3/10 失敗、事件迴圈阻塞 400:1000 為 10/10 失敗(各動作間隔僅數十 ms,如 getAPIData before tabB@961ms 與 updateTableTag tabA@1000ms)、重度阻塞 1500:3000 反而 0/8(阻塞同時延後全部計時器,相對次序不變).
- 做法:時間本身是規格者用假時鐘(`useFakeClock`),`advance(2000)` 後比對原指紋序列;wsemi `debounce` 每 10ms 偵測,各 flush 約在 710/960/1210ms,指紋序列與 lodash 版相同.

### E17 wsemi `debounce` 無 `cancel`,且觸發時刻為 200~210ms(2026-10-29)

- 事實:`wsemi/src/debounce.mjs` 以 `setInterval(10)` 偵測、`tDiff > ms` 才執行最後一筆任務;1.9.29 無 `cancel`(1.9.33 起有,見 E22),釋放後已排入之任務會在屆滿時執行.
- 做法(1.9.29 時期,已被 E22 取代):任務內先檢查 `isCleared`(`updateTableTagFlush`),觀察回調轉發前亦檢查;偵測計時器至多再存活約 210ms 後自停(佇列空時 `clearInterval`).假時鐘案以「推進 199ms 尚未 flush、再推進超過 10ms 後 flush」表達窗口,不寫死 200ms 整.

### E18 以同機制之哨兵作排程次序柵欄(2026-10-29)

- 事實:本套件公開事件皆經 wsemi `evEmitDelay`(1ms `setTimeout`),同為 1ms 的計時器依排入先後觸發.
- 做法:`test/tools/syncKit.mjs` 的 `fence()` 以同一機制排一個哨兵,完成時代表其前已排程的公開事件皆已派發;用於否定斷言(確認某事件不再發生)與「批次結束後收尾」,取代 `sleep(10~30)`.肯定斷言仍以被測物事件或觀察回調事件同步.假時鐘下 `fence` 需 `advance`.

### E19 「測完不退出」之根因:假時鐘視窗漏清真實計時器(2026-10-29,tm-syncwebdata2)

- 情境:改造後事件迴圈阻塞 400:1000 第 4 次 mocha 報 72 passing、0 failing 後掛住 50 分鐘.
- 診斷:`test/tools/loadPreload.mjs` 加 `WSEMI_LT_DIAG`(async_hooks 登記計時器/socket 之建立堆疊,每秒寫快照),`loadTrial.mjs` 加 `--diag`、`--hang-sec`(報告寫出後逾秒數未結束即判失敗並樹殺).同條件 30 次中 6 次不退出,無負載 10 次中 1 次不退出;7 份快照皆只剩一個 `Timeout`(idle=10、repeat=10),建立於 wsemi `debounce.mjs:148`(`detect` 之 `setInterval`)←`WSyncWebdataServer.mjs:528` ←`unit-WSyncWebdataServer.test.mjs:108`(S1 案).
- 機制:S1 案以真實時鐘排入 debounce,flush 後下一次偵測(約 10ms 後)才見佇列已空而 `clearInterval(t)`;mocha 隨即跑 S1b,`useFakeClock` 啟用 `mock.timers`,若該次偵測落入假時鐘視窗,取代後之全域 `clearInterval` 對真實計時器為空操作(`node:test` 原始碼 `#clearTimer` 只處理 `priorityQueuePosition !== undefined` 者),`t=null` 後該真實 interval 每 10ms 永久偵測,行程不退出.是否落入視窗取決於 libuv 同一輪計時器階段與 `setImmediate`(mocha 排下一案)之次序,故約 10~20% 隨機出現,與負載有關但無負載亦出現.
- 判定:**測試缺陷**(假時鐘工具未處理視窗內對真實計時器之清除),非產品缺陷——產品之 debounce 在無 mock 時必自停.不以 `--exit` 掩蓋.
- 做法:`useFakeClock` 以 WeakSet 登記視窗內建立之假計時器,clear 時假者交 `mock.timers`、其餘轉交原生 clear;決定性重現與修後對照見 `tmp/tm-syncwebdata2/repro-leak.mjs`(raw 直接用 mock.timers 恆漏清,kit 不漏);回歸 `unit-timeKit.test.mjs` K1~K3;各測試檔 `after` 以 `settleTimers` 在洩漏時失敗而非懸置.
- 通則:凡把真實計時器與 `mock.timers` 假時鐘並用之測試,都要問「視窗前建立、視窗內才被清除/觸發之真實計時器會怎樣」;repeat 型計時器(setInterval)漏清即永久懸置,單次型只是多存活一次.

### E20 以同步量測斷言「clearSync 後計時器回到原值」(2026-10-29)

- 事實:`process.getActiveResourcesInfo()` 每個未 unref 的 `Timeout` 各算一筆;兩次量測之間不 `await`(或僅 microtask 續行)時,他處計時器不會到期,數字為決定性,負載下亦同.
- 做法:`syncKit.activeTimers()`;前端 K7(已排程之派發被 `clearEmit` 取消,排程後 `> n0`、釋放後 `=== n0`)、K7b(`delayStart` 事件之續行為 microtask,釋放後恰少 1 筆強制延遲計時器)、K7c(`refreshTimeout` 等待上限計時器恰少 1 筆).被 C19、C11、C22 三個變異擊殺,其中 C11 前一輪判為等價(讀碼推論),實為可觀察的(計時器多存活至逾時).
- 限制(2026-10-30 已由 E22 解除):伺服端 wsemi `debounce` 無 `cancel`,偵測計時器無法在 `clearSync` 當下取消,只能以 `settleTimers` 等其自停(S23).
- 陷阱(S23 曾於事件迴圈阻塞下 3/100 偶發失敗):mocha 對 async 案/hook 於其**回傳 promise 後**才建立逾時計時器(`Runnable.resetTimeout`,未 unref,計入 `getActiveResourcesInfo` 之 `Timeout`),同步段量測 0、第一次 `await` 後為 1;以同步段取基準、讓出後再比較會恆差 1.診斷:`loadPreload` 之 `__ltDiagDump` 於 `settleTimers` 等逾 2 秒時存快照,失敗當下僅餘 mocha 自身逾時計時器(`idle=180000`)與輪詢計時器,debounce 偵測計時器已停(產品無誤).改為 `baselineTimers()`(讓出一次後量測)與 `settleTimers`(起首讓出一次)同狀態比較,修後伺服端測試檔於阻塞 400:1000 下 0/150 失敗.純 delta 式斷言(K7 系列,前後之間不 `await`)不受此影響.

### E21 單獨存活之變異用「成對變異」以實驗判等價(2026-10-29)

- 做法:兩道防線重疊者(C20 與 C11、S03 與 writeTableTags/genEmit 之已釋放檢查、G01 與派發當下檢查),單獨移除任一道皆存活;成對移除(`mutate.mjs` 之 P01~P04)若被既有案擊殺,即證明該案抓得到此行為、單獨存活為設計重疊而非測試缺口.不以讀碼推論代替.

### E22 接入 wsemi `debounce.cancel`:守門移除之條件、重入情形與跨等待量測(2026-10-30,a-syncweb)

- 事實:wsemi ≥1.9.33 之 `debounce` 回傳函數帶 `cancel()`:清偵測計時器、丟棄佇列、發 `cancel` 事件(`dropped`、`stopped`);不中止已開始執行之任務;`cancel` 後再呼叫則重新排入並重啟偵測.任務由 `pm2resolve` 同步呼叫(同一 tick 內),故 `updateTableTagFlush`(同步函數)不跨釋放.
- 守門可否移除:`updateTableTagFlush` 與 `onTrace` 轉發之 `isCleared` 守門在 `cancel` 後無可觀察作用而移除——釋放後偵測計時器已清除,屆滿不會再來;唯一在釋放後仍執行該次任務之路徑是 `onTrace('flush')` 回調內呼叫 `clearSync`(`trace('flush')` 在偵測回呼內、任務執行之前),該次任務由 `writeTableTags` 與 `genEmit` 之既有釋放檢查略過(S25).變異 M05(回復守門且保留 `cancel`)與現況 30/30、25/25 全綠,證明移除守門為等價.
- 重入陷阱:`queued` 事件原在 `updateTableTagCore(...)` 之**前**通知;回調內呼叫 `clearSync` 時 `cancel` 在尚無計時器時執行,其後才排入並啟動偵測計時器,釋放後仍存活至屆滿.改為排入之後通知(S24;變異 M03 擊殺).
- 量測陷阱:跨等待(等 `flush` 事件約 200ms)的 `activeTimers() === n0` 不可靠——等待期間他處計時器(如變異下前案洩漏者)自行結束會抵銷本實體之殘留而漏抓(M01 下 S23c 曾 1/2 次綠).改為釋放前後之差值(S23c 差 2、S25 差 1),兩次量測之間不讓出,與他處計時器無關.
- 工作樹 `src/*.mjs` 為 CRLF(git autocrlf,索引為 LF):變異執行器之 LF 錨點須先把原始碼正規化為 LF,否則多行錨點 0 命中;`grep -c $'\r'` 在 Git Bash 回 0 不可靠,以 `git ls-files --eol` 或 node 計數為準.
- 變異(`tmp/a-syncweb/mutate.mjs`,新舊測試各跑):M01 不呼叫 `cancel`——新 7 紅(S1c、S23、S23b、S23c、S24、S25、P4)、舊 2 紅(S1c、P4,因同時移除了守門);M04 修前等價(不呼叫 `cancel` 並回復守門)——新 5 紅、舊 0 紅;M02 `cancel` 只在有待落檔時呼叫——新 2 紅(S23b、S23c)、舊 0 紅;M03 `queued` 回復為排入之前——新 1 紅(S24)、舊 0 紅;M05、M06(重複呼叫 `cancel`)皆全綠.
- 負載執行器:`loadTrial.mjs`、`loadPreload.mjs` 自 wsemi `test/tools/` 整份複製(位元組相同,不各自修改);本套件實跑:`--lag 400:1000 --runs 3 --hang-sec 30 --run-max 600 --diag` 與 `--lag 1500:3000 --runs 3` 對伺服端測試檔各 3/3 輪 30 passing、皆自行退出(`exitAfterReportMs` 約 10~19ms).

## 六、診斷輸出(2026-10-31,syncweb,排程第 158 項)

### E23 無 error 監聽者時之 console 輸出:預設只出固定標籤與安全摘要,wsemi 端另有殘餘站點
- 事實:原 `genEmit.deliver` 於無 error 監聽者時 `console.error('[w-sync-webdata]', msg)`,`msg` 為整個事件內容(`err` 為使用端 `refreshTable`/`refreshTags` 之拒絕值、監聽器拋出值、被拒收之輸入值或含路徑之 fs 錯誤;另有 `tableName`、`timeTag`).夾帶哨兵字串之 14 個站點觸發案,修前 13 個之預設輸出全文含哨兵(第 14 個為序列化失敗,其訊息本無哨兵,後改以 `toJSON` 拋錯夾帶).wsemi `evEmit.mjs:96/101`(監聽器拋錯且無 error 監聽者、或 error 監聽器自身拋錯)與 `debounce.mjs:184`(任務拋出值)亦原樣輸出,屬 wsemi 端,見 `agent-out/syncweb-建議wsemi修正.md`(P1~P4 實證).
- 做法:`genEmit(ev, isCleared, diag)`,`diag = getDiag(opt)`(前後端建構時建);label 取 `msg.msg` 冒號前之固定詞彙(冒號後為表名),safe 為 `diag.brief(msg.err)`,細節 `() => msg`,level `'error'`.不宣告 `safeKeys`(`tableName`、`timeTag` 不入預設輸出).`getDiag(opt)` 自讀 `logDetail`(僅 `true`)與 `funLog`(函數),型別不符視同未給,不另加檢核(本套件 `opt` 慣例為寬鬆回退預設).
- 陷阱:(1) 細節內 fs 錯誤訊息之路徑由 wsemi `getDiag` 之內建樣式遮為 `open '***'`(不須宣告 `paths`),測試之「細節含哨兵」對路徑類站點不成立,改以錯誤代碼(`EISDIR`、`ENOENT`)為標記;(2) 靜態掃描「src 除註解外不呼叫 console」須處理 CRLF(行註解之正則不可以 `$` 錨定行尾,否則 CRLF 之檔其行註解不被剝除而誤報);(3) 先寫「預設輸出不含哨兵」再寫「標籤形狀」斷言,否則修前紅被標籤格式之失配遮住、看不出洩漏本身;(4) 站點測試須讓哨兵同時出現在 `err` 訊息、表名、時間戳(皆為各站點實有之資料),否則某站點之洩漏不被偵測.
- 變異(執行器 `mutate.mjs` 留存於主控任務夾 `dnow/20261031101856/agent-out/syncweb-evidence/`;於 `./tmp/syncweb/m/<id>/` 副本變異不動 src,13 項):M01 還原修正(新測 45 紅、舊 L4/S22 各 1 紅)、M02 標籤不截冒號、M03 safe 之 errType 帶 err 字串、M04 level 改 log、M05 不傳 opt 給 getDiag、M06 不給細節、M07/M08 建構提示回 console.log、M09 移除無監聽者判斷、M10 `emitNow` 不經 `deliver`、M11 新增直接 console、M12 有監聽者時仍輸出、M13 safe 之 errCode 取 err.code 原值——13/13 擊殺,對照 M00 49/49 綠.副本變異法:複製 `src` 與必要測試至副本資料夾,於副本內以 `--no-parallel` 跑 mocha(模組解析向上走到套件根之 `node_modules`,不須連結).
- 下游:w-serv-webdata(唯一直接依賴者)以 `new WSyncWebdataClient(instWConverClient)`(`WServWebdataClient.mjs:287`)與 `new WSyncWebdataServer(instWConverServer, { fpTableTags, genTag })`(`WServWebdataServer.mjs:515`)建立,未傳 `opt`,故升版後其未掛 error 監聽者時之同步錯誤預設為安全摘要(不再含權杖);其自身之 `logDetail`/`funLog` 未轉送給本套件.若轉送,宜包經其自有 `diag`(帶權杖簿遮罩)再交給使用端,不可直接把使用端之 `funLog` 交給本套件(其細節只經 wsemi 內建樣式遮罩,不含該套件之權杖簿).

## 七、wsemi 收嚴回傳值之下游連動(2026-11-26,osw492k,排程第 492 項批 10)

### E24 wsemi 把失敗訊息改為固定詞彙後,原因須經其診斷出口取回,不可再從回傳之 msg 取
- 情境:wsemi 1.9.79 起 `o2j` 序列化失敗之 `msg` 為固定詞彙(`invalid v: must be serializable to JSON`),原生錯誤改經 `opt.logDetail`／`opt.funLog`(預設靜默)交出.本套件 `writeTableTagsCore` 原以 `msg` 組 `can not serialize tableTags: ${msg}`,細節出口失去原因,全庫連動跟跑 `unit-diag` 之 D-S3、F-S3 紅(`detail lost`);預設案 G-S3 不受影響(預設輸出本就只有 `errType`).
- 做法(R13):`o2j(…, { returnWithStateAndMsg: true, funLog: (label, safe, detail) => { cause = detail } })` 取回原因,`new Error(msg, { cause })`.`funLog` 只為取回,**不給 `logDetail`**(給了 wsemi 自行寫 console,事件變兩則;`funLog` 與 `logDetail` 並給時 `funLog` 優先,故只給 `funLog` 即不輸出),**不轉交使用端 `opt.funLog`**(會多收一則 wsemi 之診斷).
- 實測(探測腳本,未留存):`funLog` 之 `detail` 為 `getDiag` 遮罩後之 `Error` 副本(同類別,`message` 保留,`stack` 為字串);`cause` 為 `Error` 之不可列舉自有屬性,故 `JSON.stringify(err)` 為 `{}`(不經 JSON 洩漏),`util.inspect` 呈現 `[cause]: Error: …`——測試之 `dump` 無須改即走到 `cause`;預設輸出 `[ '[w-sync-webdata] writeTableTags catch', { errType: 'Error' } ]` 不含哨兵.
- 陷阱:(1) 「把原因拼進 `Error` 訊息」之變異**不會被預設案 G-S3 擊殺**——預設輸出只取 `errType`／`errCode`(wsemi `getDiagBriefErr`),訊息根本不入,是 wsemi 之防線擋住;能擊殺它的是有 error 監聽者之案(E3、E3b 斷言 `err.message` 不含哨兵).預設案能擊殺的是「原因進入標籤或安全摘要」之變異(M03:拼進事件 `msg`,其冒號前即標籤).驗預設案之鑑別力須用後者.(2) 兩個轉發站點(`writeTableTags`、`clearSync` 之 `eeEmitNow`)共用 core 之錯誤,任一站點重包 `err` 即丟 `cause`,須各有案(E3 與 E3b),只測一個則另一站點之變異存活.(3) 變異於鏡像根(`./tmp/<案名>/mirror`,複製 `src` 與 `test`、不建目錄連結)跑:模組解析自鏡像根向上走到套件根之 `node_modules`,不動 repo 之 `src`;`src` 為 CRLF,錨點之換行須依檔案實際行尾轉換並斷言恰出現一次.

## 八、選項讀取與時間戳檔讀寫(2026-12-22,sy1001)

### E25 計時器選項之舊判定放行超出上限與十六進位字串;改經 `getOptReader`(R14、R10)
- 事實:舊 `ispint`/`cint` 讀 `refreshTimeout`、`pollingDelayTime` 時,`3e9`、`2147483648`、`Infinity`(→ 1.79e308)皆通過,而 Node.js 與瀏覽器對超過 2147483647ms 之計時器改以約 1ms 觸發(`TimeoutOverflowWarning`),故逾時變瞬間、輪詢間隔變約 1ms;`'0x10'` 被讀成 16.`rd.int(key, def, { use: 'timer', min })` 之判定範圍為 `min`~2147483647 之整數或其數字字串(去頭尾空白、`'3e1'` 為 30),其餘取預設.
- 測法:不等真實時間——以攔截全域 `setTimeout`、**只記呼叫者堆疊在 `WSyncWebdataClient.mjs` 之呼叫**(`new Error().stack` 取呼叫者列,避免 mocha 與 wsemi 自己之計時器混入)逐列斷言排程之 ms,再各以一案真實計時器證明超限值「不於 40ms 內觸發、也無 `TimeoutOverflowWarning`」(`process.on('warning')`),假時鐘案證明有效之字串值於 29ms 未逾時、30ms 逾時.
- `getOptReader`:只讀自有屬性(含不可列舉)、每鍵一次、`opt` 非一般物件時一般鍵視為未給、嚴格鍵(`rd.strictPath`)拋 `invalid opt: must be a readable object`;`opt.debug === true` 才警告(格式 `[tag] invalid opt.key: must be <desc>, using default <defDesc>`,同 tag、key 每行程一次,出口 `opt.funLog` 否則 `console.warn`)——**測警告文字須各案用不同之 tag 與 key,否則被去重吃掉**.

### E26 原子寫入(`fsWriteTextAtomic`)之行為、注入法與陷阱(R8)
- 事實(wsemi 1.9.121 實測):回傳 `{ success }` 或 `{ error }`,不拋錯;前置檢查失敗(`createParent:false` 且上層資料夾不存在、目標為資料夾或連結)回**說明字串**(`'invalid fp: must be in an existing folder'`、`'invalid fp: must be a file or not exist'`),無 errno、不呼叫 `funLog`;原生失敗(改名 `EPERM`、寫入 `ENOSPC`)回 `Error('operation failed (code EPERM)')`(帶 `.code`),`funLog` 以 `(label, { errType, errCode }, { step: 'commit', err })` 呼叫,**`detail.err` 為原生錯誤、未遮罩**(路徑在內),故接為 `cause` 後只能在 `err.cause` 與細節出口可見.`retries: 1` 改名恰 2 次、實測單次阻塞 64~98ms(名目 50ms),`retries: 2` 約 168ms/3 次;失敗與成功皆不留暫存檔.
- 注入法:wsemi 與本套件共用 `fs` 預設物件,測試暫時改寫 `fs.renameSync`(`EPERM`)、`fs.writeSync`/`fs.writeFileSync`(`ENOSPC`,半截寫)、`fs.readFileSync`(`EACCES`)與 `fs.existsSync`(驗預設路徑),`finally` 還原;斷言舊檔位元組不變、同夾無暫存殘檔、事件恰一則、改名次數.**斷言次數而非牆鐘時間**(阻塞時間隨負載浮動,只留 <1000ms 之 sanity).
- 讀取之邊角(`j2o` 之 `returnWithStateAndMsg`):空字串回錯誤且不呼叫 `funLog`;全空白、BOM 開頭之合法 JSON、半截 JSON 皆回錯誤並呼叫 `funLog`(detail 為 `SyntaxError` 原物件);`null`、`[]`、`'"x"'`、`12`、`true` 回成功(須再以 `isobj` 判純物件);尾端換行無妨.`diag.copy(err)` 只遮頂層 `message` 內之 fs 路徑(→ `***`),巢狀物件不遮.
- 取捨:損壞檔經一則 `error` 事件後被視為 `{}`,`initTableTags` 以新內容覆蓋(R8 規則 6).

### E27 變異執行之判讀與補案(本輪實作時之觀察)
- `rd(key, def, check, desc, defDesc)` 之 `desc`/`defDesc`/`tag` 僅出現於 `opt.debug === true` 之警告文字;全案不開 debug 時對它們之變異必存活,須加「`debug: true` ＋ `funLog` 收集」之案逐字斷言警告全文,才擊殺其變異(已加 `unit-clientOpt`、`unit-serverOpt` 之 D1 案;同理加 S1 案驗「鍵於進入時預取」——getter 內改寫他鍵不影響已取之值).
- 於套件根原位置變異(mutcheck 就地改 `src`)時,「忽略 `opt.fpTableTags`」之變異體會讓測試改寫預設之 `./tableTags.json`——該檔入版控且為 `syncdata.test.mjs` 之讀寫對象,被寫入多餘鍵(如 `A`)後 `syncdata` 全紅、`git status` 出現 `M tableTags.json`.變異跑完(含中止)後必查 `git status` 與 `test/_tmp/`:以 Write 把內容還原成 HEAD 者(本檔無檔尾換行,不用 checkout)、清掉被中止之測試未及 `after` 之 `test/_tmp/<案名>/`,再跑 `syncdata`;真實 `src` 下新測試皆不寫預設檔(以「跑新測試前後 `git status --short tableTags.json` 為空」驗過).
- 變異逾時須分清「卡住」與「慢」:第一輪以 `--test-timeout 180000` 時 18 項逾時(多為變異使等待永不完成之 `await`),重跑以 `--rerun <舊輸出夾> --status survived,timeout --test-timeout 8000 --bail` 轉為擊殺;逾時未處置不得記為擊殺.
- 修前版對拍法:複製修前 `src`、`package.json` 與新測試用之 `test/tools` 至 `./tmp/<案名>/base/`(不建目錄連結,模組解析向上走到套件根之 `node_modules`),`quiet-run --lock --cwd <鏡像根>` 於鏡像根跑新測試,取紅/過名單;「過」者即為釘住現行行為之案,須另列.
- eslint 8:字串一律單引號(含引號之字串改樣板字面值)、`brace-style` 要求 `{` 後各述句分行(單行 `toJSON() { throw … }` 不可).

## 九、重設失效、副本與事件物件判定(2026-12-28,sy1769)

### E28 「重設」類函數之失效須涵蓋四個時點(R15)
- 只清除已提交序號不夠:舊回覆晚到時,該表「尚無提交者」,其序號必大於 0 而被提交.須記下重設當下之最大請求序號,不大於它者一律不提交.
- 四個時點各須一案:請求未派發、已派發未回覆、已提交而 `getData` 尚未派發(派發晚 1ms)、輪詢等待中.第三個最易漏,只在派發當下再判斷一次才擋得住(`genEmit` 之 `emitWhen`).
- 派發當下之判斷只可限制原事件:監聽器於 `getData` 內重設後才拋錯者,其錯誤通報經同一出口,一併擋下即成無聲(Q3b).
- 輪詢以「派發當下」而非「呼叫當下」之重設次數判斷:先呼叫 `pollingTableTags`、同一時刻隨即重設者,`refreshTags` 於重設後才派發,其回覆不舊,應採用.

### E29 以隨機交錯驗不變量(R15 規則 4)
- 作法:固定種子產生重設、更新、輪詢與任意次序回覆之序列,每次交付時斷言「所交付之時間戳為最後一次重設之後所要求者」.改前版本 300 組中 286 組不符,現行 0 組;鑑別力由此證明,不需逐一設計交錯.
- 取內部狀態之觀察法:以空批次之 `beforeUpdateTableTags.oldTableTags` 讀取,讀之前須先等先前批次之事件派發完,否則取到前一批之事件(Q2 曾因此誤紅).

### E30 複製傳入物件後,原以「傳入物件之 setter 或存取器」觸發內部失敗之測試會失效
- C11 與 `unit-diag` C4 原傳入帶唯讀存取器之物件,使提交時寫入失敗;改為複製後,自有存取器被讀成一般值,寫入不再失敗而該站點無人覆蓋.改把唯讀存取器放在原型上(`cloneDeep` 保留原型),該站點仍走得到.

### E31 `iseobj` 不可用來判定「是否為可用之物件」
- `iseobj` 之條件為「至少一個自有可列舉鍵」.方法全在原型、狀態為私有欄位或不可列舉之類別實例因此被判為無效,而被靜默換成新物件,原物件之監聽器收不到任何事件.判定能力(有無所需函數)與判定誤傳(有內容但不合)須分開(R16).

### E32 計時器之起點
- 事件派發晚 1ms(wsemi `evEmitDelay`)時,等待上限若於排程派發前就起,`refreshTimeout: 1` 必先逾時.這不是微任務與計時器之先後問題:監聽器根本尚未被呼叫.起點改為派發當下後,假時鐘案之到期時刻各晚 1ms(T2b、`unit-clientOpt` P1 之 '30' 案).

### E33 新舊對拍之作法
- 同一批固定種子情境分別以改前與現行之 `src` 執行,逐情境比對完整事件序列、觀察事件、時刻(假時鐘)與檔案內容;情境排除本輪刻意修正者.先以改前對改前確認可重現,再於現行複本植入差異(改事件內容、改提交判斷、少發一種事件、改合併優先)確認每種都驗得出來,才採信「0 處不同」.

## 十、時間戳之值、寫檔失敗之重試、輪詢於重設時結束(2026-12-30,sw1874)

### E34 寫檔失敗後之重試須兩件事都對:待寫旗標與檔案基準(R8)
- 只置待寫旗標不夠:`clearSync` 另以「檔案內容是否仍為本實體所知」決定可否寫,初始化之首次寫檔失敗者沒有「最後寫入之內容」,即使待寫仍被當成他實體之檔而略過.
- 基準有三態,不可用同一個 `null` 表示:字串(已知內容)、不存在、不知.「初始化時不存在」而釋放時存在者為他實體所建;「不知」者以寫檔失敗當時之內容為準.
- 兩個機制會互相蓋住:把「初始化讀檔時記下內容」改回去,原本沒有任何案轉紅,因為寫檔失敗時之補記得到同一內容.兩者只在「讀檔後、寫檔失敗前檔案被改寫」與「再次初始化」時才有差別(W2l、W2m).逐項改回之驗證因此不可省,只看整批紅案數看不出這種重疊.

### E35 判定「可否以 JSON 表示」不自寫走訪(R19)
- `JSON.stringify` 之轉換函數逐層收到「經 `toJSON` 之後」之值,而 `this[key]` 為原值:兩者相比即知 `null` 是原本就是,或是由無效 `Date`、`toJSON` 回 `undefined` 等變來.循環參照、BigInt、讀取即拋錯者由它自己拋錯.
- 轉換後才消失者(`Promise`、`Map`、`Set`、`RegExp`、`Error` 皆成為 `{}`)不拋錯,須以內部標籤另判;但無屬性之類別實例轉換後亦為 `{}` 而沒有損失,不可一併拒絕(初稿以「是否為純物件」判定而誤拒,由新舊值對照表發現).

### E36 於入口拒絕後,原以「存入壞值」觸發後段失敗之測試走不到後段
- 寫檔時之序列化失敗原以存入循環參照或拋錯之 `toJSON` 觸發,入口判定後這些值不再存入,該段失敗處理會無人覆蓋.改用第 1 次序列化(判定)成功、第 2 次(寫檔)才拋錯之值(`test/tools/tagKit.mjs` 之 `mkFlakyTag`).改後須確認該案仍走到原站點(斷言 `msg` 為寫檔站點者),而非改斷言遷就.

### E37 可提前結束之等待以「一個物件」表示,不用多個旗標(R9)
- 原輪詢以忙碌旗標、等待通道、延遲計時器、延遲結束函數、重設次數五個變數表示,重設時只使回覆失效而忙碌旗標仍在,隨即再輪詢者被直接返回.改為每次輪詢一個物件(計時器、完成通道、階段),結束即把 `polling` 設為 `null`;舊者於每次等待之後以 `polling !== me` 自行返回,finally 只清除自己.
- 各階段(等待回覆、等待各表、強制延遲)與「回覆已到而尚未採用」各須一案;「尚未送出」者不結束.

### E38 lodash `merge` 不適合合併「以鍵為單位取代」之物件
- 它逐層合併物件與陣列,又原樣沿用 `Date` 之參照,值為物件時同時有「留下舊欄位」與「共用參照」兩個問題,而字串時間戳之測試完全看不出.以物件展開合併後,字串時間戳之鍵序與內容不變(M2b 與新舊對拍).

### E39 本輪變異驗證之觀察
- 存活 4 項同在 `refreshState` 事件之 `oldTableTags`、`newTableTags`:既有案只斷言該事件之次數與 `needToRefresh`,內容從未驗過.同一批次之三種事件應以一案逐則比對全部內容(X6).
- 執行順序影響耗時:加 `--bail` 時依所列測試檔之次序逐檔執行,把快而直接對應改動之檔列在前面;前端計時器類之變異另受「測試結束時計時器須回到原值」之檢查拖慢,每項約 14 秒.
- 等價之證據以加哨兵之自訂變異一次成立:同時拿掉數個同性質之初值,並於其後輸出固定字樣,測試全過而字樣出現,即證明走到該處且無差別.
