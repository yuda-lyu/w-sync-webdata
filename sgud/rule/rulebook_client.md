# 規則帳本:前端之同步批次、事件與輪詢

本檔為 `rulebook.md` 之分冊(2026-12-30 起,只搬移),總說明與索引見該檔.內文之「本檔」「上節」「下表」等為拆分前之說法,所引之條號與節依索引找到所在之檔.

以下各條原在 〈§1 規則〉 之下.

### R1 前端批次恆不 reject,afterUpdateTableTags 必發

- 規則:`updateTableTags` 只等各表「已處理成敗之結算」(`refreshTable` 回傳之內部完成 promise,恆 resolve);結算鏈末端接 catch;函數本體整體 try/catch,catch 只發 error.回傳值維持 undefined.
- 單一擁有者:`src/WSyncWebdataClient.mjs` 之 `refreshTable`、`updateTableTags`.
- 盤點:`git grep -n --untracked "Promise.all\|Promise.race" -- src` → 只有 updateTableTags 之 `Promise.all(pms)`(pms 皆為內部完成 promise)與 pollingTableTags 之 `Promise.race`(皆不 reject).
- 測試:`test/unit-WSyncWebdataClient.test.mjs` 之 B1、C1、C2(兩條)、C11.

### R2 帶 pm 之事件必終結,且不吞錯

- 規則:無監聽器(派發當下 `listenerCount===0`)或監聽器於回覆前同步拋錯時,以該錯誤 reject 該 pm,由 pm 之流程發唯一一則 error;監聽器已回覆後才拋錯者,照常以 `listener of event[X] error` 通報.判斷依包裝後之 `pm.resolve/reject` 同步記錄.
- 單一擁有者:`src/genEmit.mjs` 之 `emitPm`.
- 盤點:`git grep -n --untracked "eeEmitPm(" -- src` → 前端 refreshTable、refreshTags 各 1 處,皆已套.
- 測試:C3(三條:回覆前拋錯、回覆後拋錯、多監聽器)、C4、P5/P6.

### R3 計時器內派發一律經 genEmit(evEmitDelay)

- 規則:不得以 `setTimeout` 包原生 `emit`;本套件之 `.emit(` 只出現於 `src/genEmit.mjs`.保持 1ms 脫勾(既有時序).釋放後不再排程,已排程者於釋放時 clearTimeout.
- 盤點:`git grep -n --untracked "\.emit(" -- src` → 只有 genEmit 之 deliver、emitPm 之派發(已套);`git grep -n --untracked "setTimeout" -- src` → 前端 refreshTimeout 計時器、輪詢逾時、輪詢延遲三處,皆非派發(刻意不套).
- 測試:L1、L2、S4、S5、K6、S16;既有 `test/syncdata.test.mjs`(時序指紋).

### R4 本套件自發之 error 二擇一

- 規則:有 error 監聽者就 emit(載荷完整不變),否則經 `diag` 輸出(預設 `console.error`;輸出內容見 R12);交給 wsemi 之事件物件以門面提供 listenerCount(不可得時視為有監聽者).error 內容形狀 `{ msg, err }`,各表失敗另含 `tableName`、`timeTag`.
- 單一擁有者:`src/genEmit.mjs` 之 `deliver`、`evf`.
- 測試:L4、S22、N2(Node EventEmitter)、N3(只有 emit 之物件);輸出內容見 R12(`test/unit-diag.test.mjs`).

### R5 同表提交規則

- 規則:
  1. 單調提交:回應之請求序號大於該表已提交序號才提交(推進時間戳、發 getData).
  2. 只有該表最新請求、且該 tag 尚未提交時,失敗才發 error.
  3. 1ms 派發當下已被同表較新請求取代者不派發,其等待跟隨最新請求.
  4. 已派發才被取代者,其批次立即結束等待(晚到結果仍依 1 提交).
  5. 批次目標等於已提交 tag 而進行中為其他 tag 時,該請求失效(不得提交)並結束等待.
- 單一擁有者:`refreshTable`(1–4)、`updateTableTags` 第二個迴圈之 else(5).
  6. 以上皆限同一次重設(前端 `setTableTags`)之後所提出之請求;重設前提出者一律失效,見 R15.
- 測試:C6、C7、C8、C12(同 tag 持續重送不飢餓)、C13(同一時刻多則推播合併)、C14、C15.

### R7 釋放語意(clearSync)

- 規則:兩端冪等;之後寫入類函數不作用、不再派發任何事件(含已排程者).前端另移除 window 具名監聽、結束各表與輪詢之等待與延遲(不 reject 外部 pm).伺服端另 cancel debounce,有待寫者於檔案不存在或仍為本實體所知之內容(R8 規則 4)時同步落檔,落檔失敗以 `emitNow` 同步發一則 error.
- 單一擁有者:兩端之 `clearSync`;閘門在 `genEmit`.
- 盤點:`git grep -n --untracked "if (isCleared\|if (polling !== null || isCleared\|if (isCleared())" -- src` → 前端 setTableTags、refreshTable 結算、updateTableTags、pollingTableTags、clearSync;伺服端 writeTableTags、initTableTags、setTableTags、updateTableTag、clearSync;genEmit 之各派發點(已套).伺服端 readTableTags、getTableTags(刻意不套:讀取類照常).
- 呼叫使用端函數之後須重查(使用端可於其內呼叫 `clearSync`;2026-12-28):伺服端 `updateTableTag` 先取 `genTag()` 之值、重查釋放、才讀寫內部狀態與排入合併佇列.站點(盤點:`git grep -n --untracked "genTag()\|trace(\|\.emit(\|listenerCount(" -- src` 扣除註解):

| 呼叫使用端函數之處 | 其後之動作 | 判定 |
|---|---|---|
| 伺服端 `genTag()` | 判定、改狀態、排入佇列、`trace('queued')` | 已套(重查) |
| 伺服端 `trace('queued')` | `flushOverdue`(達上限時寫檔、派發) | 已套(`clearSync` 清除 `waiting`,其後 `flushOverdue` 不作用;S29h) |
| 伺服端 `trace('flush')`(經 `debounce` 與 `flushOverdue` 兩處) | 寫檔、派發 | 已套(`writeTableTags`、`genEmit` 各自檢查;S25、S29h) |
| 前端 `trace('timeout')`(表、輪詢) | 派發 error、結束等待 | 已套(`genEmit` 檢查;結束等待可重複呼叫) |
| 前端 `trace('delayStart')`、`trace('delayEnd')` | 結束延遲 | 不需(只 resolve 內部通道;`delayEnd` 於 `polling` 已清除或 `isDelaying` 已為否之後才呼叫,於其內重設、釋放或再輪詢皆不重複通知;Q9f) |
| `genEmit` 之 `listenerCount`、`emit` | 派發、reject 該 pm | 已套(派發前檢查;釋放後 pm 之結算不提交) |

- 刻意不處理:輸入物件之存取器或 `toJSON` 內呼叫 `clearSync`(時間戳物件為純資料).
- 測試:S28、S28b(`genTag` 內釋放、`genTag` 內重新初始化)、K1–K6、C9/P8、P12、S10–S16、S18、S21、S23–S25(`cancel` 取消合併窗口之偵測計時器,見 R11 規則 5、7).

### R9 輪詢

- 規則(2026-12-30 sw1874 改寫):進行中之輪詢記於 `polling`(一次一個,無則 `null`),其內含是否已送出、目前階段之計時器(等待上限或強制延遲)與內部完成通道.進行中重入直接返回;各等待之後以 `polling !== me` 判斷本次是否已被結束,已結束者直接返回;finally 只清除自己(`polling === me`),不得清除其後新起之輪詢.提前結束一律經 `endPolling(reason)`(`setTableTags` 為 `'reset'`、`clearSync` 為 `'cleared'`).等待期間若已有 updateTableTags 套用新時間戳,捨棄本次回覆;回覆假值略過.
- 測試:P1/P4、P2、P3、P9、P11、P12、T2、Q9~Q9g.

### R10 可選等待上限 refreshTimeout

- 規則:預設 0 不限(不替使用端猜時長);>0 時自派發起計時,逾時只結束等待並發 error(`refreshTable timeout[Nms]`、`refreshTags timeout[Nms]`),逾時後才到之表資料仍依 R5 提交.兩處計時器皆於 `emitPm` 之 `beforeDispatch`(派發當下)建立,不得於排程派發之前建立:派發本身晚 1ms,先建立者於 `refreshTimeout: 1` 必定先逾時(`refreshTags` 於 2026-12-28 改正;T3).
- **有效範圍(2026-12-22 sy1001)**:`refreshTimeout` 為 0~2147483647 之整數或其數字字串(`rd.int(…, { use: 'timer', min: 0 })`,計時器上限即 Node.js 與瀏覽器之 32 位元有號整數上限),**無效值(`Infinity`、`3e9`、`2147483648`、負數、小數、`NaN`、`'0x10'`、空字串、非數字)一律視為 0(不限)**——修前超過上限者以約 1ms 觸發(瞬間逾時)、`'0x10'` 被讀成 16;`pollingDelayTime`(R9 之強制延遲)為 1~2147483647 之整數或其數字字串,**無效值一律取預設 2000**(修前超過上限者輪詢間隔約 1ms).兩者皆經 R14 之讀取器,不得自寫 `ispint`/`cint` 判斷.
- 站點(盤點:`git grep -n --untracked "setTimeout(" -- src` 排除註解 → 前端 3 處:`refreshTable` 之 `refreshTimeout` 計時器、`pollingTableTags` 之 `refreshTimeout` 逾時計時器與 `pollingDelayTime` 強制延遲計時器,皆讀自 R14 之讀取器,已套;`rd.int(` 應為 2 處).
- 測試:T1、T2、T3、T3b;`test/unit-clientOpt.test.mjs`——P1 表(`refreshTimeout` 23 列)與 P2 表(`pollingDelayTime` 22 列)以攔截全域 `setTimeout` 並限定呼叫者為本檔,逐列斷言實際排程之 ms;真實計時器案(`Infinity`/`3e9`/`2147483648` 各一,證明不於 40ms 內觸發、不出 `TimeoutOverflowWarning`);假時鐘案(`'30'`、`' 30 '`、`'3e1'` 有效,`'0x10'` 不逾時).

### R15 前端 setTableTags 使先前之請求與輪詢全部失效(2026-12-28,sy1769)

- 規則:重設當下,先前 `updateTableTags` 所提出之取資料請求與已派發之 `refreshTags` 全部失效——
  1. 其回覆不提交、不發 `getData` 亦不報錯;尚未派發之 `refreshTable` 不再派發;已提交而 `getData` 尚未派發者亦不派發.
  2. 等待者於重設當下照常結束:`updateTableTags` 之 promise 仍 resolve,`afterUpdateTableTags` 照發,等待上限之計時器一併清除.
  3. 重設後才提出之請求、重設後才派發之 `refreshTags`(含重設前已呼叫 `pollingTableTags` 而尚未派發者)照常採用.
  4. 內部時間戳恆為最後一次重設之值,或其後所提出之請求所提交者.
  5. 已送出之輪詢於重設當下即結束,不論其處於等待回覆、等待各表或強制延遲(2026-12-30 sw1874):其計時器一併清除,其後之回覆、失敗與逾時皆不作用亦不報錯,隨即再呼叫 `pollingTableTags` 者真的送出.修前只捨棄回覆,於舊輪詢結束並滿 `pollingDelayTime` 之前,再呼叫者皆直接返回.尚未送出者不結束(規則 3).
- 單一擁有者:`src/WSyncWebdataClient.mjs` 之 `setTableTags`(`seqReset` 記重設時之請求序號、`endWaits` 結束各表之等待、`endPolling` 結束輪詢);`getData` 與 `refreshTable` 逾時之 `error`(2026-12-31 js1982)之派發當下判斷為 `genEmit` 之 `emitWhen`,監聽器拋錯之通報不受其限制.
- 盤點:`git grep -n --untracked "seqReset\|endPolling\|polling !== me\|endWaits\|eeEmitWhen(" -- src` → 宣告、`setTableTags` 之更新、`refreshTable` 之提交判斷與 `getData`、逾時 `error` 之派發判斷(`eeEmitWhen(` 2 處)、`pollingTableTags` 於兩處等待後之判斷、`clearSync` 之 `endWaits` 與 `endPolling`.
- 測試:`test/unit-resetTags.test.mjs` 之 Q1~Q6 各案(Q1e:於 `onTrace` 之 `timeout` 回調內重設)、Q9~Q9g(規則 5 之各階段、同一時刻再輪詢、假時鐘下不逾時);Q8 以 300 個固定種子隨機交錯重設(含隨即再輪詢)、更新、輪詢與任意次序之回覆,驗規則 4,並驗各次輪詢皆送出.

### R20 前端之時間戳以值比較(2026-12-30,sw1874)

- 規則:前端判斷兩時間戳是否相同一律用 lodash `isEqual`:內容相同之物件、陣列、`Date`,以及 `NaN` 與 `NaN` 為相等;型別不同者(`1` 與 `'1'`)不相等.不得用 `===`、`!==`:時間戳每次收到皆為新物件,以參照比較者永遠視為已變更,每次推播或輪詢皆重取.
- 站點(盤點:`git grep -n --untracked "isEqual(" -- src` 應為 5 處;`git grep -nE --untracked "(nowTableTags\[k\]|vv|e\.v) *(===|!==)" -- src` 應為 0 處):`refreshTable` 之逾時通報與失敗通報(該時間戳是否已提交)、`updateTableTags` 之 `needToRefresh`、是否取資料、進行中之請求是否為同一目標.
- 測試:`test/unit-clientTags.test.mjs` V1(相等 8 種)、V2(不相等 12 種)、V3~V7(各站點).
