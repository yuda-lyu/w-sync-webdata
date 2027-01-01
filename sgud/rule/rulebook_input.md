# 規則帳本:輸入、選項、內部狀態與伺服端落檔

本檔為 `rulebook.md` 之分冊(2026-12-30 起,只搬移),總說明與索引見該檔.內文之「本檔」「上節」「下表」等為拆分前之說法,所引之條號與節依索引找到所在之檔.

以下各條原在 〈§1 規則〉 之下.

### R6 公開寫入入口檢核輸入

- 規則:時間戳物件未給(`undefined`、`null` 相同)視同 `{}`(前端 updateTableTags 之 null 維持原酬載不迭代);**例外:伺服端 `initTableTags` 於 `useInputOnly` 而未給者發 error 且不寫檔**(該模式以傳入者完全取代檔案,要清空須明給 `{}`;2026-12-28);其他非純物件(wsemi `isobj` 為假)發 error 且不作用;伺服端 `updateTableTag` 之表名非有效字串發 error 且不作用;前端 `updateTableTags` 入口快照,判斷、請求與事件皆以快照為準.
- 站點(`git grep -n --untracked "msg: 'invalid" -- src`):前端 setTableTags、updateTableTags(輪詢之回覆經此),伺服端 initTableTags、setTableTags(皆先檢查是否為物件,再經 `copyTableTags` 取副本並判定各值,R17、R19)、updateTableTag(表名,及 `genTag` 之回傳值)(已套);伺服端 writeTableTags(刻意不套:無輸入).
- 測試:B4、B5/B6、B7、K8、P2、P3、S20、S26(`useInputOnly` 未給)、S26b(其他 mode 未給)、S26c、C11(讀取內容即拋錯之物件).
- 規則(2026-12-22 sy1001 增補,寫入目標與模式之同步拋錯):
  1. 伺服端 `opt.fpTableTags` 為寫入目標(K3 例外):`undefined`、`null` 取預設 `./tableTags.json`,**其他無效值(空字串、全空白、非字串、含 NUL)於建構時同步拋 `invalid opt.fpTableTags: …`**,不靜默改寫預設檔;訊息不含傳入之值.讀取經 R14 之 `rd.strictPath`.
  2. 伺服端 `initTableTags` 之 `mode` 非四值之一時拋固定訊息 `invalid mode: must be one of 'useInputFirst', 'useStorageFirst', 'useInputOnly', 'useStorageOnly'`(不回顯傳入之值);檢查次序為是否為物件、`mode`、傳入者之內容,故無效 `mode` 恆拋錯;四種模式皆**不改寫傳入之物件**(R17).
- 站點(盤點:`git grep -n --untracked "strictPath\|invalid mode\|merge(" -- src`):`strictPath` 1 處(`WSyncWebdataServer.mjs` 之 fpTableTags,已套)、`invalid mode` 2 處(`initTableTags` 之 JSDoc 與拋錯)、`merge(` 應為 0 處(合併見 R17).
- 測試:`test/unit-serverOpt.test.mjs` P5(15 列無效值之固定訊息、檢查順序、預設路徑、有效字串所指之位置不變〔絕對路徑原樣,相對路徑轉為絕對,R22〕、getter 只讀一次)、P6(不改寫傳入物件、凍結輸入、四模式之檔案文字、無效 mode 之固定訊息且不寫檔);`test/unit-WSyncWebdataServer.test.mjs` S8(改為釘固定訊息);`test/unit-serverTags.test.mjs` G1c(檢查次序).

### R8 伺服端落檔

- 規則:
  1. 先以 `o2j(…, false, { returnWithStateAndMsg: true, funLog })` 序列化,失敗不寫檔、不清待寫旗標、發 error(其 `err.message` 為固定詞彙、原因接於 `err.cause`,見 R13);**寫檔之前先置待寫旗標 `isDirty`,寫入成功才清除**(2026-12-30 sw1874):不論由 `updateTableTag`、`initTableTags`、`setTableTags` 或 `writeTableTags` 起之寫檔,失敗者皆由下次更新或 `clearSync` 重試;重試仍失敗者再發一則 error.
  2. **寫檔一律經 wsemi `fsWriteTextAtomic`(同夾暫存檔＋改名取代,2026-12-22 sy1001)**,不得就地 `fs.writeFileSync`:寫到一半中斷時舊檔位元組不變、不留半截檔、不留暫存殘檔.選項 `createParent: false`(上層資料夾不存在時失敗,不自動建立,與就地寫入相同)、`retries: 1`(Windows 目標被他行程開著時改名 `EPERM`,至多重試 1 次,**單次呼叫阻塞上限約 100ms**,實測 64~98ms〔`retries: 1` 名目 50ms〕,改名恰 2 次);檢查回傳之 `error`(不靠拋錯),失敗時回傳錯誤、`isDirty` 維持,由下次更新或 `clearSync` 重試.序列化後之內容與先前逐字相同(時間戳檔格式不變).
  3. 寫入失敗之 `err.message` 為固定詞彙 `can not write tableTags: <wsemi 之原因詞>`(如 `operation failed (code EPERM)`),不含原生訊息與路徑;原生錯誤(含路徑)經 wsemi 之 `funLog` 取回、接為 `err.cause`(同 R13 規則 2),`err.code` 複製於其上(wsemi 前置檢查失敗只回說明字串而無 errno,以 `ERRNO_BY_PRECHECK` 對應 `ENOENT`〔上層資料夾不存在〕、`EISDIR`〔目標非一般檔〕,與 wsemi 訊息用語相耦合,升版時重驗).
  4. **`clearSync` 落檔之條件(2026-12-30 sw1874)**:有待寫者,於檔案不存在,或其內容(原文逐字)仍等於本實體所知之內容 `known` 時才寫;其餘(他實體已改寫、讀取失敗而無法判斷)不覆寫.`known` 之來源:

     | 情形 | `known` |
     |---|---|
     | 初始化時讀得(含內容無效者) | 所讀之原文 |
     | 初始化時檔案不存在 | `null`:其後出現之檔案為他實體所建,不覆寫 |
     | 初始化時讀取失敗,或從未讀寫過(`useInputOnly`、未初始化) | `undefined`(不知):寫檔失敗(含序列化失敗,2026-12-31 js1982)時改以失敗當時之檔案內容為準;該次亦讀不到者維持不知,不覆寫 |
     | 再次初始化 | 有讀檔之模式以該次讀取之結果取代;`useInputOnly` 不讀檔,維持原值 |
     | 寫入成功 | 所寫之內容 |

     已知者不因寫檔失敗而更新(否則他實體於其間改寫之內容會被當成本實體所知);公開之 `readTableTags` 不更新 `known`(使用端可於他實體接手後呼叫).
  5. **讀取(2026-12-22 sy1001)**:`readTableTags` 之結局表——檔案不存在 → `{}`、不發事件;存在但讀取失敗、非有效 JSON(含半截檔、BOM 開頭、全空白、空檔)或非純物件(`null`、陣列、字串、數字、布林)→ **恰發一則 `error`**(`msg: 'readTableTags catch'`,`err.message` 為固定詞彙 `can not read tableTags: file is not readable | file is not valid JSON | file is not a JSON object`,不含路徑與內容,原因接 `err.cause`)並回傳 `{}`;`{}` 為有效 → 不發事件.發事件後**不停止**:`initTableTags` 繼續並以新內容寫檔.
  6. **取捨(主控裁示,已記錄)**:損壞之時間戳檔被讀成 `{}` 後,`initTableTags`(`useInputFirst`、`useStorageFirst`、`useStorageOnly`)照常寫入新內容而覆蓋原檔——損壞檔不留備份、檔內原有時間戳(若尚有可救者)遺失;換得前端能以重建後之時間戳繼續同步,而錯誤不再靜默(一則 `error` 事件).`useInputOnly` 不讀檔,故無此事件.
- 單一擁有者:`writeTableTagsCore`(寫,`isDirty` 之置位與清除、`known` 之更新)、`readTableTagsCore`(讀並回傳原文)、`readFile` 與 `peekFile`(取原文;後者讀取失敗為 `undefined` 而不發事件).
- 盤點:`git grep -n --untracked "writeFileSync\|fsWriteTextAtomic(\|readFileSync" -- src` → `writeFileSync` 應為 0 處,`fsWriteTextAtomic(` 1 處(`writeTableTagsCore`),`readFileSync` 1 處(`readFile`);`git grep -n --untracked "isDirty =\|known = " -- src/WSyncWebdataServer.mjs` → `isDirty` 4 處(宣告、`writeTableTagsCore` 之置位與清除、`updateTableTag`),`known` 3 處(`learnKnown`、寫入成功、`initTableTags` 讀檔);`git grep -n --untracked "learnKnown()" -- src` → 2 處(序列化失敗、寫入失敗).
- 測試:S6、S15、S19;序列化失敗之訊息與原因見 R13(E3、E3b、D-S3、F-S3);`test/unit-serverFile.test.mjs`——P3 狀態表(13 狀態×4 模式 = 52 格,每格斷言結果與事件數;`useInputOnly` 列斷言不讀檔)、事件內容(固定訊息、cause 型別、errno)、預設輸出;P4 注入(改名 `EPERM`:舊檔位元組不變、無暫存殘檔、一則事件、改名恰 2 次、待寫旗標維持而 `clearSync` 補寫成功;寫到一半 `ENOSPC`;上層資料夾不存在;目標為資料夾 `EISDIR`;序列化失敗不改名;他實體已接手時 `clearSync` 不覆蓋;阻塞上限 sanity);`test/unit-diag.test.mjs` E2(釘固定訊息與 `err.code`);`test/unit-serverTags.test.mjs` W1~W1c(各入口之重試)、W2~W2m(規則 4 之各情形,四種模式)、W3~W3d(序列化失敗後之重試).

### R21 伺服端合併推播之上限(2026-12-31,js1982)

- 規則:
  1. 最後一次更新後逾 200ms(`MS_WAIT`)未再更新者寫檔並推播一次(wsemi `debounce`,R11 規則 5).
  2. 持續更新而窗口不屆滿者,自第一筆尚未推播之更新起滿 1 秒(`MS_LIMIT`)時,於該次更新當下寫檔並推播一次,並以 `cancel()` 取消合併佇列內待執行者;其後之更新重新起算.不另設計時器,故推播只在有更新時提早,相鄰兩次推播至多相隔 1 秒加一個更新間隔.
  3. 兩種觸發皆先發 `flush` 觀察事件(`dropped` 為該次所合併之較早更新數,不含最後一筆),再寫檔與推播;推播為當下之全部時間戳.`flush` 回調內再更新者含於該次推播,不另推播.
  4. 起算時刻與筆數(`waiting`)於推播前、`flush` 通知前與 `clearSync` 時清除;`clearSync` 後不再推播、寫檔,亦不留計時器(R7).
  5. 經過時間取差值之絕對值:系統時鐘倒退達 1 秒者亦執行,否則倒退期間又無上限.
  6. 1 秒為固定值,不提供選項(主控裁定).
- 單一擁有者:`src/WSyncWebdataServer.mjs` 之 `flushOverdue`(達上限)與 `debounce` 之觀察回調(窗口屆滿),寫檔與推播皆經 `updateTableTagFlush`.
- 盤點:`git grep -n --untracked "waiting = \|flushOverdue()\|updateTableTagFlush()" -- src` → `waiting = ` 6 處(宣告、`updateTableTagFlush`、`debounce` 之觀察回調、`flushOverdue`、`updateTableTag` 之起算、`clearSync`),`flushOverdue()` 1 處,`updateTableTagFlush()` 1 處(另一處以函數傳給 `debounce`).
- 測試:`test/unit-WSyncWebdataServer.test.mjs` 之〈持續更新之上限(假時鐘)〉S29~S29j、S30(真實計時器:達上限而執行者不留偵測計時器).

### R14 選項一律經 wsemi 之 getOptReader 讀取;前端內部完成通道一律用 genPm(2026-12-22,sy1001)

- 規格(單一來源,內容不在此重述):主控 dspec 之選項讀取規格(K3 寬鬆讀、嚴格鍵之例外;V4/V11/V19 訊息格式);wsemi 之 `getOptReader`.
- 規則:
  1. 兩端建構子以 `getOptReader('w-sync-webdata <類名>', opt, { keys, known })` 建一個讀取器 `rd`,**只讀 `opt` 之自有屬性、每鍵只讀一次**(getter 只觸發一次;繼承之鍵與非一般物件〔陣列、類別實例、自訂原型〕之各鍵視同未給);之後各選項只經 `rd(…)`、`rd.int(…)`、`rd.strictPath(…)`、`rd.read(…)` 取值,不得再 `get(opt, …)` 或直接 `opt.xxx`.`logDetail`、`funLog`、`onTrace` 以 `rd.read` 取原值後交 `getDiag`、`getTrace`(兩者之寬鬆語意不變).
  2. 前端:`autoPollingTableTagsForActive`(布林,無效取 `false`)、`pollingDelayTime`(1~2147483647,無效取 2000)、`refreshTimeout`(0~2147483647,無效取 0),範圍判定見 R10.伺服端:`genTag`(函數,無效取內建產生器)寬鬆讀;`fpTableTags` 為**寫入目標**,為 K3 之嚴格例外(見 R6 規則 1).
  3. 非一般物件之 `opt`:前端各鍵皆視同未給(含 `onTrace`);伺服端一般鍵同,但嚴格鍵 `fpTableTags` 拋 `invalid opt: must be a readable object`(wsemi 之行為,`opt` 為 `null`/`undefined` 視為未給).
  4. 只有 `opt.debug === true` 時,無效值才經 wsemi 之診斷出口輸出警告(`opt.funLog` 給了交給它,否則 `console.warn`);預設不輸出.**此警告來自 wsemi 之 `getOptReader`,不經本套件之 `diag`**,故與 R12 之「`src` 不直接呼叫 `console`」不衝突.警告交給 `opt.funLog` 之形狀為 `(msg, { fn, reason, key })` 兩個引數,與診斷之 `(label, { errType[, errCode] }, detail)` 不同;屬共用函數之既定形狀,本套件不改寫,只於 JSDoc 與 README 寫明以第二引數有無 `reason` 分辨(2026-12-28).
  5. 前端不得拉入 Node 內建模組(此檔經 vite 打包給瀏覽器):`getOptReader`、`genPm` 皆為純 wsemi 模組,`git grep -n --untracked "from 'fs'\|from 'path'\|node:" -- src/WSyncWebdataClient.mjs` 應為 0 處.
  6. 前端「內部完成通道」(只 resolve 不 reject 之等待物)一律 `genPm()`(`wait: genPm()`、`entry.wait.resolve()`、輪詢之 `me.wait`),**不再自寫 `genWait`**.
- 站點(盤點):①`git grep -n --untracked "getOptReader(" -- src` → 2 處(兩端各 1);②`git grep -n --untracked "get(opt" -- src` → 應為 0 處(伺服端 `get` 仍用於 `get(r, 'state')`、`get(errNative, 'code')`,與 `opt` 無關);③`git grep -n --untracked "genWait\|ispint\|cint" -- src` → 應為 0 處;④`git grep -n --untracked "genPm(" -- src` → 前端 5 處(`refreshTable` 之 `wait` 與 `pm`、`pollingTableTags` 之 `me.wait` 兩階段各一與 `pm`,import 不計).
- 測試:`test/unit-clientOpt.test.mjs`(案號 R1~R4、W1、W2 為該檔內之案號,非本帳本之規則號:R1 繼承屬性不讀、R2 各鍵含存取器只讀一次、R3 非一般物件視為未給、R4 `autoPollingTableTagsForActive`、W1 原始碼不含 `genWait` 且 import `genPm`、W2 釋放時結束等待且無 `unhandledRejection`;S1 鍵快照:`logDetail` 之 getter 內改寫 `refreshTimeout` 不影響已預取之值;D1 `opt.debug === true` 時有效邊界值無警告、無效值之警告逐則釘住含標籤 `[w-sync-webdata WSyncWebdataClient]`)、`test/unit-serverOpt.test.mjs`(getter 讀一次、非一般物件拋 `invalid opt: must be a readable object`、`genTag` 釘住行為與預設標籤形狀〔`時間|6 碼 id`〕;S1 `fpTableTags` 鍵快照;D1 debug 警告含標籤 `[w-sync-webdata WSyncWebdataServer]`).

### R16 事件物件以三個函數判定(2026-12-28,sy1769;排程第 1502 項)

- 規則:傳入之 `instWConverServer`、`instWConverClient` 具 `emit`、`on`、`off` 三個函數(含繼承而來者)即原樣採用並回傳同一物件;前端以 `removeListener` 代 `off` 亦可,伺服端不可(與 w-serv-webdata 兩端之檢查相同).不合者之處置不變:有自有可列舉鍵之物件為誤傳而拋 `<參數名> is not an EventEmitter`;其餘(未給、`{}`、非物件等)提示後改用新建之 EventEmitter.「有無自有可列舉鍵」(`iseobj`)只用於不合者之分流,不用於判定可否採用.
- 判定以 wsemi `haskey` 開頭(非物件與 `in` 判斷即拋錯之 Proxy 於此即為否),函數以 wsemi `isCallbackFun` 判斷:只排除 async generator 函數,同步 generator 函數照收(2026-12-31 js1982 更正本條之敘述,程式未改;使用端須給一般函數).
- 站點:兩端建構子各 1 處(盤點:`git grep -n --untracked "let isEv" -- src` 應為 2 處).
- 測試:`test/unit-emitter.test.mjs` 之 V1(採用)、V2(拋錯)、V3(改用新建),前後端各列.

### R17 內部狀態與外部物件互不共用(2026-12-28,sy1769)

- 規則:使用端傳入之時間戳物件與 `genTag` 之回傳值複製後才作為內部狀態,交出者(回傳值、事件與觀察事件之內容)一律為副本;複製一律用 wsemi `cloneData`(伺服端傳入者經 `copyJsonValue`,於複製當下另查 JSON 會丟棄之鍵,R19).先取得完整之副本才更新狀態,複製時讀取內容即拋錯者發 error 且不作用(狀態與檔案皆不變,無部分更新).
- 伺服端之合併以表名為單位(2026-12-30 sw1874):以物件展開將優先者置後(`{ ...storage, ...input }` 等),同一表取優先者之整個時間戳,不得逐欄深合併(修前以 lodash `merge` 合併,物件時間戳會留下舊欄位);只取傳入物件之自有屬性.
- 站點(盤點:`git grep -n --untracked "nowTableTags" -- src` 扣除註解):

| 站點 | 作法 |
|---|---|
| 前端 `setTableTags` | `cloneData` |
| 前端 `updateTableTags` 之事件內容、入口快照 | `cloneData` |
| 前端 `refreshTable` 交出之時間戳(`refreshTable`、`getData`、`error` 事件與 `onTrace` 之 `timeout`) | `info()`,每次呼叫各取 `cloneData` |
| 伺服端 `initTableTags` 之各 mode、`setTableTags` | `copyTableTags`(`copyJsonValue`:複製並判定各值,R19),再以物件展開合併;`useStorageOnly` 不使用亦不讀取傳入者 |
| 伺服端 `updateTableTag` 之 `genTag` 回傳值 | `copyJsonValue` |
| 伺服端 `getTableTags`、`changeTableTags` 事件 | `cloneData` |

- 下游依賴之查核:直接依賴者(w-serv-webdata)只讀取交出之物件並另建新物件,不改動亦不比對參照.
- 測試:Q7、Q7b、Q7c(前端)、S27(伺服端交出者)、`test/unit-serverOpt.test.mjs` P6(四種 mode 皆不改寫、不共用傳入之物件)、`test/unit-serverTags.test.mjs` G1~G2(讀取即拋錯)、M1~M5(整值取代、副本、自有屬性)、`test/unit-clientTags.test.mjs` X1~X6(前端交出者).

### R18 時間戳物件以 Object.entries 走訪(2026-12-28,sy1769)

- 規則:表名為任意字串,走訪時間戳物件一律用 `Object.entries` 或 `Object.keys`,不用 lodash 之 `each`、`map`、`size` 等會把帶 `length` 之物件當成類陣列者.
- 站點(盤點:`git grep -nE --untracked "lodash-es/|\beach\(" -- src`):lodash 只有 `isEqual`(前端)、`get` 與 `cloneDeepWith`(伺服端;後者複製而不以 `length` 判斷類陣列),`each(` 只出現於註解;`cloneData` 與物件展開對含 `length` 鍵之一般物件正確(P6 之 `length` 案).
- 測試:`test/unit-WSyncWebdataClient.test.mjs` B8;`test/unit-serverOpt.test.mjs` P6 之 `length` 案.

### R19 伺服端之時間戳須可以 JSON 表示(2026-12-30,sw1874)

- 規則:時間戳會寫入檔案並推播至前端,經 JSON 後會改變或消失者(`undefined`、函數、Symbol、BigInt、非有限數字、無效之 `Date`、Promise、Map、Set、RegExp、Error、型別陣列、循環參照、有 JSON 會丟棄之鍵之陣列與物件,以及內含此類值之陣列與物件)不得存入:發 `error` 事件,狀態與檔案不變.有 `toJSON` 者(例如有效之 `Date`)以其結果判定;內部標籤為 `[object Object]` 之類別實例照收.`-0` 照收(經 JSON 為 `0`,與之相等,R20).
- 得 `null` 者之分辨(2026-12-31 js1982,各層相同):原值為 `null`,或原值有 `toJSON`(其結果即為 `null`)者照收;沒有 `toJSON` 而得 `null` 者(`NaN`、`Infinity`)拒絕.無效之 `Date` 雖有 `toJSON`,其結果 `null` 代表日期已消失,明列為拒絕.
- JSON 會丟棄之鍵(2026-12-31 js1982)之界線:

| 值 | 判定 |
|---|---|
| 陣列有索引以外之自有鍵(字串鍵、Symbol 鍵,含不可列舉者)或有空位 | 拒絕:陣列之內容只有各索引之值,其餘自有鍵皆為使用端另加 |
| 物件有可列舉之 Symbol 鍵 | 拒絕 |
| 物件有不可列舉之鍵(字串或 Symbol) | 照收,該鍵不計:為物件之內部資料,`Object.keys`、物件展開與 JSON 皆不含 |
| 有 `toJSON` 之物件自身之鍵 | 不看:以 `toJSON` 之結果判定,結果之各層照上列各項 |

- 單一擁有者:`src/WSyncWebdataServer.mjs` 之 `isJsonValue`(以 `JSON.stringify` 之轉換函數逐值判定,不自寫走訪)與 `hasLostKey`(上表之鍵).傳入者一律經 `copyJsonValue`:陣列索引以外之鍵與 Symbol 鍵於 `cloneData` 後即不存在,只判定複本會漏,故於複製當下就原物件判定(以 lodash `cloneDeepWith` 走訪,不自寫;各屬性仍只讀取一次).
- 站點(盤點:`git grep -n --untracked "copyJsonValue(\|copyTableTags(" -- src`):

| 入口 | 不合時 |
|---|---|
| `updateTableTag`(`genTag` 之回傳值) | `msg: 'invalid timeTag for updateTableTag'`,帶 `tableName`;該表維持原時間戳,不排入合併佇列(不寫檔、不推播) |
| `setTableTags`、`initTableTags`(`useStorageOnly` 除外,不使用傳入者),皆經 `copyTableTags` | `msg: 'invalid tableTags for <函數名>'`;整次不作用,同批之有效者亦不套用 |

- 刻意不套:讀檔所得(已由 JSON 而來);前端(時間戳由後端經 JSON 送達,且不寫檔).
- 判定於存入前;`toJSON` 於其後之寫檔時才拋錯者,仍由 R8 規則 1、R13 處理(測試以 `test/tools/tagKit.mjs` 之 `mkFlakyTag` 造出).
- 測試:`test/unit-serverTags.test.mjs` J1(可者 21 種 × 三個入口)、J2、J3(不可者 34 種 × 各入口)、J2b、J2c、J3b、J4;`test/unit-diag.test.mjs` 站點 S8.

### R22 時間戳檔之路徑於建構當下定案(2027-01-01,pm2096)

- 規則:
  1. `opt.fpTableTags`(含未給時之預設 `./tableTags.json`)經 `rd.strictPath` 檢測後,隨即以 wsemi `fsGetAbsPath` 轉為絕對路徑;其後各方法、合併窗口之計時器與 `clearSync` 只用轉換後者.呼叫端於建構之後切換工作目錄者,不讀、不寫、不覆寫他處之同名檔.
  2. 先檢測再轉:無效值於建構時拋錯之條件、次序與訊息不變(R6);不以轉換取代檢測.
  3. 字面不是檔案路徑者(最末段為 `.` 或 `..`、Windows 之 `C:` 與 `\\a` 等)依**原字串**判定:轉換後字面已改變,寫檔函數之字面檢查看不到原字串,不可寫入者會變成可寫入(`tags.json/.` 成為 `tags.json`,`\\a` 成為磁碟根之檔案).於建構時以 wsemi `fsChkFileTarget(…, { atomic: true, returnDetail: true })` 判定(與 `fsWriteTextAtomic` 為同一實作,不建立不修改任何項目),只記下其說明字串 `msgFp`,寫檔時以該字串失敗.不於建構時拋錯:此類原即於寫檔時才以 error 事件回報.
  4. 只記「字面不合」(`code` 為 `null`);上層資料夾不存在、目標為資料夾等屬當時之狀態,仍於寫檔時判定.
  5. 事件、`err.message`、`err.code` 與檔案格式不變.非 Windows 平台之 `err.cause`(原生錯誤)之訊息所含路徑由相對變為絕對,只在 `err.cause` 與細節出口可見.
  6. `..` 之寫法:Windows 由 `path.resolve` 依字面消去;其他平台只接於工作目錄之後而不消去,由系統依連結所指之實際位置往上.兩者皆與系統於建構當時解析原字串之結果相同.
- 站點全集(收路徑之對外入口與其使用處):

| 站點 | 判準 |
|---|---|
| 伺服端 `opt.fpTableTags`(建構子,唯一收路徑之入口) | 已套 |
| `readFile` 之 `existsSync`、`readFileSync` | 已套(用轉換後之路徑) |
| `writeTableTagsCore` 之 `fsWriteTextAtomic` | 已套(同上;字面不合者以 `msgFp` 失敗) |
| 伺服端各方法、前端建構子與各方法、`genEmit` | 不適用:不收路徑,前端與 `genEmit` 不碰檔案系統 |
| 子行程、命令列工具、設定檔 | 不適用:本套件沒有 |
| `toolg/` 之建置腳本 | 刻意不套:開發時於套件根執行,不對外 |

- 盤點(於 repo 根執行):

```bash
git grep -n --untracked -e "strictPath(" -e "fsGetAbsPath(" -- src   # 2 列:檢測與轉換各 1,相鄰
git grep -nw --untracked -e "fpGiven" -- src                         # 4 列,皆在建構處(檢測、轉換、比對、字面判定),方法內應為 0
git grep -nE --untracked -e "\bfs\." -e "child_process" -- src       # 1 列(readFile),其引數皆為 fpTableTags
git grep -n --untracked -e "fsWriteTextAtomic(" -- src               # 1 列,第一引數為 fpTableTags
```

  新增收路徑之選項或方法、或新增碰檔案系統之處,皆須列入上表.
- 測試:`test/unit-serverCwd.test.mjs`(另起子行程,於甲處建立後切換至放有同名檔之乙處,工具 `test/tools/cwdProbe.mjs`)H1(各入口 9 案)、H2(路徑寫法 5 案)、H3(建構當時上層資料夾不存在)、H4(建構當時該處為資料夾)、H5(字面不是檔案路徑)、H6(建構當時不可寫而其後可寫者照常寫入,規則 4;於測試行程內執行);`test/unit-serverOpt.test.mjs` P5(預設與有效字串所指之位置).
