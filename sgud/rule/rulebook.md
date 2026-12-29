# 規則帳本

本檔為套件設計與開發階段之規則帳本,為要求程式碼須長成什麼樣,或由規格產出之測試(項目/說明/流程)有哪些,包含軸、單一擁有者、已知限制、破壞性變更紀錄,以及對應是哪些測試檔案或指令等,由agent自行編列、擴充與維護.

- 盤點指令一律於 repo 根執行;`git grep` 只搜追蹤中檔案,新檔未提交前須加 `--untracked`(例如 `src/genEmit.mjs`).
- 跑單一測試檔:`npx mocha --no-parallel "test/<檔名>" --timeout 180000`;全部:`npm test`.
- Lint:`./node_modules/.bin/eslint src/*.mjs test/*.mjs`(eslint 8 對目錄預設不比對 .mjs).
- 站點判準三種:已套/未套/刻意不套(附理由).
- 建立日期:2026-10-13(依 w-serv-hapi 之 `建議w-sync-webdata修正.md` 07:02 改版、三位獨立審查之結論).

## 0. 軸

| 軸 | 成員 | 取得方式 |
|---|---|---|
| 帶 pm 之事件 | `refreshTable`(各表取資料)、`refreshTags`(輪詢取時間戳) | `git grep -n --untracked "eeEmitPm(" -- src` |
| 一般事件 | 前端 `beforeUpdateTableTags`、`refreshState`、`getData`、`afterUpdateTableTags`、`error`;伺服端 `changeTableTags`、`error` | `git grep -n --untracked "eeEmit('" -- src` |
| 回覆結局 | resolve、reject、監聽器回覆前同步拋錯、回覆後同步拋錯、無監聽器、永不結算、async 監聽器 | — |
| 並發 | 同表不同 tag 重疊、同表同 tag 持續重送、同一時刻多則推播、目標回到已提交 tag、輪詢與推播交錯 | — |
| 事件物件 | eventemitter3(evem)、Node EventEmitter、方法在原型上之類別實例、只有 emit／on／off 之一般物件(無 listenerCount)、前端以 removeListener 代 off;不合者:缺方法之有效物件、未給、`{}`、非物件 | R16 |
| 重設(前端 setTableTags)之時機 | 無進行中、請求未派發、已派發未回覆、已提交而 getData 未派發、輪詢未派發、輪詢等待回覆、輪詢等待各表、輪詢強制延遲中 | R15 |
| 時間戳之值 | 字串、數字、`null`、布林、`Date`、物件、陣列(可以 JSON 表示者);`undefined`、函數、Symbol、BigInt、非有限數字、Promise 等(不可者);讀取即拋錯者 | R17、R19、R20 |
| 寫檔失敗時之檔案狀態 | 不存在、初始化讀得、讀取失敗、本實體最後寫入、已由他實體改寫 | R8 |
| 公開寫入入口 | 前端 setTableTags、updateTableTags、pollingTableTags;伺服端 initTableTags、setTableTags、updateTableTag、writeTableTags | `git grep -n --untracked "instWConver\(Client\|Server\)\.[a-zA-Z]* = " -- src` |
| 生命週期 | 釋放前、釋放後、釋放時有待寫、已排程之派發、等待中、延遲中、先建新後停舊 | — |
| 環境 | Node、瀏覽器 | — |

## 1. 規則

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

### R6 公開寫入入口檢核輸入

- 規則:時間戳物件未給(`undefined`、`null` 相同)視同 `{}`(前端 updateTableTags 之 null 維持原酬載不迭代);**例外:伺服端 `initTableTags` 於 `useInputOnly` 而未給者發 error 且不寫檔**(該模式以傳入者完全取代檔案,要清空須明給 `{}`;2026-12-28);其他非純物件(wsemi `isobj` 為假)發 error 且不作用;伺服端 `updateTableTag` 之表名非有效字串發 error 且不作用;前端 `updateTableTags` 入口快照,判斷、請求與事件皆以快照為準.
- 站點(`git grep -n --untracked "msg: 'invalid" -- src`):前端 setTableTags、updateTableTags(輪詢之回覆經此),伺服端 initTableTags、setTableTags(皆先檢查是否為物件,再經 `copyTableTags` 取副本並判定各值,R17、R19)、updateTableTag(表名,及 `genTag` 之回傳值)(已套);伺服端 writeTableTags(刻意不套:無輸入).
- 測試:B4、B5/B6、B7、K8、P2、P3、S20、S26(`useInputOnly` 未給)、S26b(其他 mode 未給)、S26c、C11(讀取內容即拋錯之物件).
- 規則(2026-12-22 sy1001 增補,寫入目標與模式之同步拋錯):
  1. 伺服端 `opt.fpTableTags` 為寫入目標(K3 例外):`undefined`、`null` 取預設 `./tableTags.json`,**其他無效值(空字串、全空白、非字串、含 NUL)於建構時同步拋 `invalid opt.fpTableTags: …`**,不靜默改寫預設檔;訊息不含傳入之值.讀取經 R14 之 `rd.strictPath`.
  2. 伺服端 `initTableTags` 之 `mode` 非四值之一時拋固定訊息 `invalid mode: must be one of 'useInputFirst', 'useStorageFirst', 'useInputOnly', 'useStorageOnly'`(不回顯傳入之值);檢查次序為是否為物件、`mode`、傳入者之內容,故無效 `mode` 恆拋錯;四種模式皆**不改寫傳入之物件**(R17).
- 站點(盤點:`git grep -n --untracked "strictPath\|invalid mode\|merge(" -- src`):`strictPath` 1 處(`WSyncWebdataServer.mjs` 之 fpTableTags,已套)、`invalid mode` 2 處(`initTableTags` 之 JSDoc 與拋錯)、`merge(` 應為 0 處(合併見 R17).
- 測試:`test/unit-serverOpt.test.mjs` P5(15 列無效值之固定訊息、檢查順序、預設路徑、有效字串原樣、getter 只讀一次)、P6(不改寫傳入物件、凍結輸入、四模式之檔案文字、無效 mode 之固定訊息且不寫檔);`test/unit-WSyncWebdataServer.test.mjs` S8(改為釘固定訊息);`test/unit-serverTags.test.mjs` G1c(檢查次序).

### R7 釋放語意(clearSync)

- 規則:兩端冪等;之後寫入類函數不作用、不再派發任何事件(含已排程者).前端另移除 window 具名監聽、結束各表與輪詢之等待與延遲(不 reject 外部 pm).伺服端另 cancel debounce,有待寫者於檔案不存在或仍為本實體所知之內容(R8 規則 4)時同步落檔,落檔失敗以 `emitNow` 同步發一則 error.
- 單一擁有者:兩端之 `clearSync`;閘門在 `genEmit`.
- 盤點:`git grep -n --untracked "if (isCleared\|if (polling !== null || isCleared\|if (isCleared())" -- src` → 前端 setTableTags、refreshTable 結算、updateTableTags、pollingTableTags、clearSync;伺服端 writeTableTags、initTableTags、setTableTags、updateTableTag、clearSync;genEmit 之各派發點(已套).伺服端 readTableTags、getTableTags(刻意不套:讀取類照常).
- 呼叫使用端函數之後須重查(使用端可於其內呼叫 `clearSync`;2026-12-28):伺服端 `updateTableTag` 先取 `genTag()` 之值、重查釋放、才讀寫內部狀態與排入合併佇列.站點(盤點:`git grep -n --untracked "genTag()\|trace(\|\.emit(\|listenerCount(" -- src` 扣除註解):

| 呼叫使用端函數之處 | 其後之動作 | 判定 |
|---|---|---|
| 伺服端 `genTag()` | 判定、改狀態、排入佇列、`trace('queued')` | 已套(重查) |
| 伺服端 `trace('queued')` | 無(末句) | 不需 |
| 伺服端 `trace('flush')`(經 `debounce`) | 寫檔、派發 | 已套(`writeTableTags`、`genEmit` 各自檢查;S25) |
| 前端 `trace('timeout')`(表、輪詢) | 派發 error、結束等待 | 已套(`genEmit` 檢查;結束等待可重複呼叫) |
| 前端 `trace('delayStart')`、`trace('delayEnd')` | 結束延遲 | 不需(只 resolve 內部通道;`delayEnd` 於 `polling` 已清除或 `isDelaying` 已為否之後才呼叫,於其內重設、釋放或再輪詢皆不重複通知;Q9f) |
| `genEmit` 之 `listenerCount`、`emit` | 派發、reject 該 pm | 已套(派發前檢查;釋放後 pm 之結算不提交) |

- 刻意不處理:輸入物件之存取器或 `toJSON` 內呼叫 `clearSync`(時間戳物件為純資料).
- 測試:S28、S28b(`genTag` 內釋放、`genTag` 內重新初始化)、K1–K6、C9/P8、P12、S10–S16、S18、S21、S23–S25(`cancel` 取消合併窗口之偵測計時器,見 R11 規則 5、7).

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
     | 初始化時讀取失敗,或從未讀寫過(`useInputOnly`、未初始化) | `undefined`(不知):寫檔失敗時改以失敗當時之檔案內容為準;該次亦讀不到者維持不知,不覆寫 |
     | 再次初始化 | 有讀檔之模式以該次讀取之結果取代;`useInputOnly` 不讀檔,維持原值 |
     | 寫入成功 | 所寫之內容 |

     已知者不因寫檔失敗而更新(否則他實體於其間改寫之內容會被當成本實體所知);公開之 `readTableTags` 不更新 `known`(使用端可於他實體接手後呼叫).
  5. **讀取(2026-12-22 sy1001)**:`readTableTags` 之結局表——檔案不存在 → `{}`、不發事件;存在但讀取失敗、非有效 JSON(含半截檔、BOM 開頭、全空白、空檔)或非純物件(`null`、陣列、字串、數字、布林)→ **恰發一則 `error`**(`msg: 'readTableTags catch'`,`err.message` 為固定詞彙 `can not read tableTags: file is not readable | file is not valid JSON | file is not a JSON object`,不含路徑與內容,原因接 `err.cause`)並回傳 `{}`;`{}` 為有效 → 不發事件.發事件後**不停止**:`initTableTags` 繼續並以新內容寫檔.
  6. **取捨(主控裁示,已記錄)**:損壞之時間戳檔被讀成 `{}` 後,`initTableTags`(`useInputFirst`、`useStorageFirst`、`useStorageOnly`)照常寫入新內容而覆蓋原檔——損壞檔不留備份、檔內原有時間戳(若尚有可救者)遺失;換得前端能以重建後之時間戳繼續同步,而錯誤不再靜默(一則 `error` 事件).`useInputOnly` 不讀檔,故無此事件.
- 單一擁有者:`writeTableTagsCore`(寫,`isDirty` 之置位與清除、`known` 之更新)、`readTableTagsCore`(讀並回傳原文)、`readFile` 與 `peekFile`(取原文;後者讀取失敗為 `undefined` 而不發事件).
- 盤點:`git grep -n --untracked "writeFileSync\|fsWriteTextAtomic(\|readFileSync" -- src` → `writeFileSync` 應為 0 處,`fsWriteTextAtomic(` 1 處(`writeTableTagsCore`),`readFileSync` 1 處(`readFile`);`git grep -n --untracked "isDirty =\|known = " -- src/WSyncWebdataServer.mjs` → `isDirty` 4 處(宣告、`writeTableTagsCore` 之置位與清除、`updateTableTag`),`known` 3 處(寫檔失敗而不知者、寫入成功、`initTableTags` 讀檔).
- 測試:S6、S15、S19;序列化失敗之訊息與原因見 R13(E3、E3b、D-S3、F-S3);`test/unit-serverFile.test.mjs`——P3 狀態表(13 狀態×4 模式 = 52 格,每格斷言結果與事件數;`useInputOnly` 列斷言不讀檔)、事件內容(固定訊息、cause 型別、errno)、預設輸出;P4 注入(改名 `EPERM`:舊檔位元組不變、無暫存殘檔、一則事件、改名恰 2 次、待寫旗標維持而 `clearSync` 補寫成功;寫到一半 `ENOSPC`;上層資料夾不存在;目標為資料夾 `EISDIR`;序列化失敗不改名;他實體已接手時 `clearSync` 不覆蓋;阻塞上限 sanity);`test/unit-diag.test.mjs` E2(釘固定訊息與 `err.code`);`test/unit-serverTags.test.mjs` W1~W1c(各入口之重試)、W2~W2m(規則 4 之各情形,四種模式).

### R9 輪詢

- 規則(2026-12-30 sw1874 改寫):進行中之輪詢記於 `polling`(一次一個,無則 `null`),其內含是否已送出、目前階段之計時器(等待上限或強制延遲)與內部完成通道.進行中重入直接返回;各等待之後以 `polling !== me` 判斷本次是否已被結束,已結束者直接返回;finally 只清除自己(`polling === me`),不得清除其後新起之輪詢.提前結束一律經 `endPolling(reason)`(`setTableTags` 為 `'reset'`、`clearSync` 為 `'cleared'`).等待期間若已有 updateTableTags 套用新時間戳,捨棄本次回覆;回覆假值略過.
- 測試:P1/P4、P2、P3、P9、P11、P12、T2、Q9~Q9g.

### R10 可選等待上限 refreshTimeout

- 規則:預設 0 不限(不替使用端猜時長);>0 時自派發起計時,逾時只結束等待並發 error(`refreshTable timeout[Nms]`、`refreshTags timeout[Nms]`),逾時後才到之表資料仍依 R5 提交.兩處計時器皆於 `emitPm` 之 `beforeDispatch`(派發當下)建立,不得於排程派發之前建立:派發本身晚 1ms,先建立者於 `refreshTimeout: 1` 必定先逾時(`refreshTags` 於 2026-12-28 改正;T3).
- **有效範圍(2026-12-22 sy1001)**:`refreshTimeout` 為 0~2147483647 之整數或其數字字串(`rd.int(…, { use: 'timer', min: 0 })`,計時器上限即 Node.js 與瀏覽器之 32 位元有號整數上限),**無效值(`Infinity`、`3e9`、`2147483648`、負數、小數、`NaN`、`'0x10'`、空字串、非數字)一律視為 0(不限)**——修前超過上限者以約 1ms 觸發(瞬間逾時)、`'0x10'` 被讀成 16;`pollingDelayTime`(R9 之強制延遲)為 1~2147483647 之整數或其數字字串,**無效值一律取預設 2000**(修前超過上限者輪詢間隔約 1ms).兩者皆經 R14 之讀取器,不得自寫 `ispint`/`cint` 判斷.
- 站點(盤點:`git grep -n --untracked "setTimeout(" -- src` 排除註解 → 前端 3 處:`refreshTable` 之 `refreshTimeout` 計時器、`pollingTableTags` 之 `refreshTimeout` 逾時計時器與 `pollingDelayTime` 強制延遲計時器,皆讀自 R14 之讀取器,已套;`rd.int(` 應為 2 處).
- 測試:T1、T2、T3、T3b;`test/unit-clientOpt.test.mjs`——P1 表(`refreshTimeout` 23 列)與 P2 表(`pollingDelayTime` 22 列)以攔截全域 `setTimeout` 並限定呼叫者為本檔,逐列斷言實際排程之 ms;真實計時器案(`Infinity`/`3e9`/`2147483648` 各一,證明不於 40ms 內觸發、不出 `TimeoutOverflowWarning`);假時鐘案(`'30'`、`' 30 '`、`'3e1'` 有效,`'0x10'` 不逾時).

### R11 計時器相關之測試以事件同步(規格 R-TRACE-01 之本套件摘要)

- 規格(單一來源,內容不在此重述):主控 dspec 之《計時器相關函數之觀察回調與測試》(P1~P7);全域技能 role-coder-for-test 之計時器一節.
- 規則:
  1. 本套件自有計時器之行為提供 `opt.onTrace`(事件為凍結物件 `{type,...}`;取得回調一律 `getTrace(opt)`〔`import getTrace from 'wsemi/src/getTrace.mjs'`,不自寫等價實作〕;未傳時不組事件物件;回調拋錯/rejection 忽略;釋放後不再呼叫).事件全集見下表與兩端 JSDoc 的 `opt.onTrace`.
  2. 測試不以固定等待當肯定斷言之同步點:同步點為被測物公開事件(`waitEv`)、`onTrace` 事件(`tr.wait`)、測試監聽器被呼叫(`seen.wait`)或 promise;否定斷言(確認某事件不再發生)以排程次序柵欄 `fence()`(`test/tools/syncKit.mjs`,與被測物同為 wsemi `evEmitDelay` 1ms 計時器,先排先派)收尾,不以毫秒窗口.
  3. 「延遲多久」本身為規格者(合併窗口 200ms、`refreshTimeout`、`pollingDelayTime`、時序指紋 `syncdata`)以假時鐘 `useFakeClock`(`test/tools/timeKit.mjs`)驗證;防懸置上限一律用模組載入時保存之真實計時器(`traceRec` 的 guard、`within`).
  4. 公開事件由 `genEmit`(evEmitDelay)派發,`evEmitDelay` 不加 `onTrace`(主控 2026-10-29 裁定),測試改等被測物之公開事件或 `fence`.
  5. 伺服端合併窗口由 wsemi `debounce`(每 10ms 偵測、超過 200ms 未更新時執行最後一筆任務)擔任,取代 lodash-es `debounce`;`clearSync` 無條件呼叫其回傳函數之 `cancel()`(wsemi ≥1.9.33,2026-10-30 起):當下立即清除偵測計時器並丟棄未執行之任務,不留存活計時器.因此 `updateTableTagFlush` 與 `onTrace` 轉發不再以 `isCleared` 守門(flush 為同步函數,不跨釋放;唯一在釋放後仍會執行該次任務者為 `onTrace('flush')` 回調內呼叫 `clearSync`,該次任務之寫檔與推播由 `writeTableTags` 與 `genEmit` 之釋放檢查略過,S25).`queued` 事件須在 `updateTableTagCore(...)` 排入**之後**通知,否則回調內呼叫 `clearSync` 時 `cancel` 取消不到此次排入(S24).
  6. 假時鐘視窗不得漏清真實計時器(2026-10-29 tm-syncwebdata2,「測完不退出」之根因):`node:test` `mock.timers` 取代之全域 `clearTimeout`/`clearInterval` 只認假計時器,對視窗前建立之真實計時器為空操作.前一案以真實時鐘排入 wsemi `debounce`,其偵測計時器見佇列已空時自行 `clearInterval` 若落入下一案之假時鐘視窗(S1→S1b),該真實 `setInterval(10ms)` 漏清而永久存活,mocha 寫出報告後行程不結束.故假時鐘一律經 `useFakeClock`(`test/tools/timeKit.mjs`),其以登記表區分假、真實計時器並將真實者轉交原生 clear;不直接 `mock.timers.enable`.回歸:`test/unit-timeKit.test.mjs` K1~K3.
  7. 計時器洩漏必須在測試檔結束時失敗而非整個執行懸置,且 `clearSync` 後作用中之計時器須回到原值:各測試檔之 `describe` 以 `before` 的 `baselineTimers()` 記作用中計時器數、`after` 以 `settleTimers`(皆在 `test/tools/syncKit.mjs`,輪詢上限用真實計時器)等其回到基準——基準與等待須在同一狀態量測(皆已讓出一次 microtask):mocha 對 async 案/hook 於其回傳 promise 後才建立逾時計時器(未 unref,計入作用中計時器),同步段量測之數字不含它,直接比較會差 1 而於負載下偶發失敗(S23 曾 3/100);`clearSync` 之取消以同步量測斷言(`activeTimers()`,前後之間不讓出事件迴圈,不受負載影響):前端 K7(已排程之派發)、K7b(強制延遲計時器)、K7c(`refreshTimeout` 等待上限計時器),伺服端 S23(排入後未落檔)、S23b(已由 `writeTableTags` 落檔而合併佇列仍有任務,證明 `cancel` 為無條件呼叫)、S23d(從未排入、重複釋放),皆於 `clearSync` 當下以同步量測回到基準;S23c(窗口剛屆滿、偵測計時器待下次偵測才自停)與 S25(`onTrace('flush')` 回調內釋放)跨越等待或在偵測回呼內,改以釋放前後之差值斷言(S23c 差 2:偵測計時器+派發計時器;S25 差 1:正在執行回呼之偵測計時器),不用等待前取之基準——他處計時器(如前案洩漏者)於等待期間自行結束會抵銷而漏抓;S24(`onTrace('queued')` 回調內釋放)同步量測.
  8. 負載試驗須自動偵測「測完不退出」:`test/tools/loadTrial.mjs` 在 mocha 寫出報告後逾 `--hang-sec` 秒(預設 30,別名 `--exit-grace`)仍未結束者判失敗並樹殺,`--run-max`(預設 900 秒,0 為不限)為單次上限;加 `--diag` 時各行程每秒記錄仍撐住行程之資源及其建立堆疊(`test/tools/loadPreload.mjs` 之 `WSEMI_LT_DIAG`,測試可呼叫 `globalThis.__ltDiagDump(tag)` 另存快照),供定位.**這兩檔為 wsemi 統一版(wsemi ≥1.9.33 之 `test/tools/`),須同時整份複製、不各自修改**(環境變數 `WSEMI_LT_*` 為兩檔之間之約定);需擴充者回報 wsemi.本套件自行擴充之 `--diag`、`--hang-sec`、`--run-max`、`__ltDiagDump` 已於 2026-10-30 收回 wsemi 統一版.升版時以 `cmp node_modules/wsemi/test/tools/loadTrial.mjs test/tools/loadTrial.mjs`(與 `loadPreload.mjs`)確認位元組相同.
- 事件全集:

| 端 | type | 欄位 | 意義 |
|---|---|---|---|
| 伺服端 | `queued` | `tableName` | `updateTableTag` 已接受並排入合併佇列 |
| 伺服端 | `flush` | `dropped` | 合併窗口屆滿、即將寫檔並發出 `changeTableTags`;`dropped` 為被合併之較早更新數 |
| 前端 | `timeout` | `target:'table'`、`tableName`、`timeTag`、`ms`、`reported` | `refreshTimeout` 計時器到期;`reported` 為是否因此發 error |
| 前端 | `timeout` | `target:'tags'`、`ms` | `refreshTags` 等待上限到期 |
| 前端 | `delayStart` | `ms` | 輪詢強制延遲開始 |
| 前端 | `delayEnd` | `reason:'elapsed'|'reset'|'cleared'` | 強制延遲結束;`reset`、`cleared` 分別於 `setTableTags`、`clearSync` 呼叫期間同步發出 |

- 站點全集(`git grep -n --untracked "setTimeout\|setInterval\|debounce(" -- src`):伺服端 `debounce`(已套);前端 `refreshTable` 計時器、`pollingTableTags` 逾時計時器與強制延遲計時器(已套);`genEmit` 之 `evEmitDelay`(刻意不套,見規則 4).
- 測試:`test/unit-WSyncWebdataServer.test.mjs`(S1/S1b/S1c 及 S4~S22 事件同步、S16b、S23/S23b/S23c/S23d/S24/S25〔`clearSync` 取消 `debounce`,2026-10-30〕、`opt.onTrace` P3/P4 六案)、`test/unit-WSyncWebdataClient.test.mjs`(C 類案改事件同步、T1/T1b/T1c/T2b/T2c/D1/C16/P12/K7/K7b/K7c、`opt.onTrace` P3/P4 六案)、`test/syncdata.test.mjs`(假時鐘)、`test/unit-timeKit.test.mjs`(K1~K3,假時鐘工具之回歸);變異執行器與清單在工作目錄 `tmp/tm-syncwebdata/mutate.mjs`(單項與成對變異,結果與意義見 `sgud/state/state.md`).變異之成對項(P01~P04)用以以實驗證明「單獨存活者為兩道防線重疊之等價」:單獨移除任一道皆存活,成對移除即被既有案擊殺.
- 負載基準(改造前,2026-10-29 06:13–06:27,`--lock-exclusive`,摘要 `tmp/quiet-run/20261029-060341-tm-syncwebdata-load-before.log`):CPU 壓力 8 行程 ×10:`syncdata` 3/10 失敗;事件迴圈阻塞 400:1000 ×10:`syncdata` 10/10、S4 7/10 失敗;重度阻塞 1500:3000 ×8:0 失敗.

### R12 診斷輸出一律經 wsemi 之 getDiag,預設只出固定標籤與安全摘要(排程第 158 項,2026-10-31)

- 規格(單一來源,內容不在此重述):主控 dspec 之《診斷輸出與遮罩》(D1 單一實作、D2 預設不輸出資料值、D4 永不拋錯).
- 規則:
  1. `src` 內除註解外**不得直接呼叫 `console`**;診斷輸出一律經 `getDiag(opt)`(前後端建構時各建一個 `diag`,`import getDiag from 'wsemi/src/getDiag.mjs'`,不自寫等價實作),`opt.logDetail`(僅布林 `true` 生效)、`opt.funLog(label, safe, detail)` 由 `getDiag` 自讀(型別不符者視同未給,不拋錯,與本套件他處 `opt` 之寬鬆慣例一致).
  2. 無 error 監聽者時之輸出(`genEmit.deliver`):label 為 `[w-sync-webdata] ` + `msg.msg` 冒號前之固定詞彙(冒號後為表名,不入標籤);safe 為 `diag.brief(msg.err)`(只有 `errType`,fs 錯誤另有 `errCode`);細節 `() => msg`(完整事件內容,經 `getDiag` 之遮罩拷貝);level `'error'`.未宣告 `safeKeys`,故 `tableName`、`timeTag`、錯誤訊息、被拒收之輸入值恆不入預設輸出.
  3. 有 error 監聽者時事件載荷不變(不經 `diag`,不寫 console);D3(error 事件載荷經 `diag.err` 遮罩)**不在本項範圍**,本套件無自有秘密來源(權杖、連線字串),監聽者為使用端自行掛載.
  4. 建構期固定詞彙之提示(`instWConverServer|Client is not an effective object, ...`)亦經 `diag`(預設 `console.log` 固定詞彙,`funLog` 可接管).
- 站點全表(盤點:Grep `console\.` 於 `src/`,`eeEmit(\|eeEmitNow(` 之 `'error'`;2026-10-31):

| # | 位置 | 內容 | 判定 | 處置 | 測試 |
|---|---|---|---|---|---|
| 1 | `src/genEmit.mjs` deliver(原 :53 `console.error('[w-sync-webdata]', msg)`) | 整個 error 內容 `{msg, err, tableName, timeTag}`;`err` 為使用端 `refreshTable`/`refreshTags` 之拒絕值、監聽器拋出值、被拒收之輸入值、fs 錯誤(含路徑) | **屬實洩漏** | 改經 `diag`(規則 2) | G-C1~C7、G-S1~S7、D-*、F-*、X1、X2、L4、S22 |
| 2 | `src/WSyncWebdataServer.mjs` 建構期(原 :248 `console.log`) | 固定詞彙 | 非洩漏;無法由 `funLog` 接管 | 改經 `diag`(規則 4) | K2 |
| 3 | `src/WSyncWebdataClient.mjs` 建構期(原 :253 `console.log`) | 固定詞彙 | 同上 | 同上 | K1 |
| 4 | `src` 內其餘 `console.*` | 全為 JSDoc `@example` 與註解 | 非呼叫 | 刻意不套 | R1(靜態掃描) |
| 5 | wsemi `evEmit.mjs:96/101`(監聽器拋錯且無 error 監聽者;error 監聽器自身拋錯) | 原始拋出值 | 屬實洩漏,**根源在 wsemi** | 不在本輪、不繞道;見 `agent-out/syncweb-建議wsemi修正.md`;README 〈Breaking changes〉註明殘餘 | 無(wsemi 端) |
| 6 | wsemi `debounce.mjs:184/202` | 任務拋出值;固定詞彙 | 同上;本套件之任務內部已攔截,僅內部缺陷時可達 | 同上 | 無 |
| 7 | `error` 事件各發出站點(前端 `eeEmit('error'` 8 處:setTableTags、refreshTable 逾時/拒絕/結算、updateTableTags 輸入/catch、pollingTableTags 拒絕/catch;伺服端 `eeEmit('error'` 5 處〔readTableTags、writeTableTags、initTableTags 與 setTableTags 之輸入、updateTableTag 之輸入〕與 `eeEmitNow('error'` 1 處〔clearSync 落檔失敗〕) | 皆同經 `deliver` | 已套(單一出口) | — | 前端 G-C1~C7(pollingTableTags catch 為不可由公開入口觸發之防禦性站點,同經 deliver);伺服端 G-S1~S7 |

- 盤點指令:`git grep -n --untracked "console\." -- src`(扣除註解)應為 0;`git grep -n --untracked "eeEmit\(Now\)\?('error'" -- src` 列出全部 error 發出站點.
- 測試:`test/unit-diag.test.mjs`(52 案:預設 G 14、細節 D 14、funLog F 14、X1/X2、有監聽者 E1/E2、序列化失敗之訊息與原因 E3/E3b/E3c〔R13〕、建構提示 K1/K2、靜態掃描 R1);`L4`、`S22`(舊案,改為新輸出形狀);變異 13 項(M01~M13)結果與執行器位置見 `sgud/state/state.md`.

### R13 取用 wsemi 已改固定詞彙之失敗訊息者:訊息不拼原因,原因經該函數之診斷出口取回並接為 cause(2026-11-26,排程第 492 項批 10 之下游連動)

- 背景:wsemi ≥1.9.79 之 `o2j` 序列化失敗,`returnWithStateAndMsg` 之 `msg` 改為固定詞彙 `invalid v: must be serializable to JSON`(不含原生錯誤之文字,因 `toJSON` 所拋之文字、循環參照之構造器名與屬性名可能含輸入內容);原生錯誤改經 `opt.logDetail`／`opt.funLog` 之診斷出口交出(預設靜默).本套件原以 `msg` 拼成 error 訊息,其細節出口(`opt.logDetail`／`opt.funLog`)因而失去原因(D-S3、F-S3 紅).
- 規則:
  1. 以 wsemi 函數之 `returnWithStateAndMsg` 之 `msg` 組成本套件 error 訊息者,訊息只含固定詞彙(`can not serialize tableTags: ` + 回傳之 `msg`),不拼原因文字.**2026-12-22 sy1001 擴及讀寫**:`readTableTags` 之 `j2o` 失敗訊息為固定詞彙 `can not read tableTags: file is not valid JSON | file is not a JSON object | file is not readable`(`j2o` 之 `msg` 為 SyntaxError 原文,不入訊息,經 `funLog` 取回為 cause);`writeTableTagsCore` 之 `fsWriteTextAtomic` 失敗訊息 `can not write tableTags: ` + wsemi 之固定原因詞(原生錯誤經其 `funLog` 取回為 cause).**注意**:`fsWriteTextAtomic`、`j2o` 交給 `funLog` 之 `detail` 為其原生錯誤(wsemi 未對其內嵌物件遮罩,路徑可能在內),故本套件之 `cause` 僅在 `err.cause` 與細節出口(`opt.logDetail`、`opt.funLog`)可見,**預設輸出恆不讀 `cause`**(規則 3);讀取之 `not readable` 站點之 `cause` 另經 `diag.copy` 遮罩(其頂層訊息中之路徑為 `***`).
  2. 原因經該函數之診斷出口 `funLog(label, safe, detail)` 取回(`detail` 為 wsemi `getDiag` 遮罩後之副本),接為 `new Error(msg, { cause })`(以「`funLog` 有無被呼叫」之旗標判斷,不以 `cause === null` 判斷——拋出值可為 `null`、`undefined`;`funLog` 未被呼叫時省略 `cause`,如 wsemi 舊版或 `o2j` 輸入為 `undefined` 之早退).此 `funLog` 只為取回:**不給 `logDetail`**(免 wsemi 自行寫 console,error 事件仍為一則),**不轉交使用端之 `opt.funLog`**(使用端只收到本套件自發之一則).
  3. 預設輸出(無 error 監聽者之安全摘要)不讀 `cause`:`diag.brief(err)` 只取 `errType`／`errCode`;`cause` 為不可列舉自有屬性(`JSON.stringify(err)` 為 `{}`),完整內容(`opt.logDetail` 之 `console.error(label, { msg, err })`、`opt.funLog` 之 detail)以 `util.inspect` 呈現 `[cause]`,測試 `dump` 即依此判細節含原因.
  4. 轉發 `writeTableTagsCore` 錯誤為事件之站點(`writeTableTags`、`clearSync`)須原樣轉發 `err`(不重包,否則丟失 `cause`).
- 站點全集(盤點:`git grep -n --untracked "returnWithStateAndMsg" -- src` 2026-12-22 起應為 2 處(`readTableTags` 之 `j2o`、`writeTableTagsCore` 之 `o2j`),`git grep -n --untracked "fsWriteTextAtomic(" -- src` 應為 1 處;下列為 2026-11-26 之原盤點,其餘字樣照舊:應只有 `writeTableTagsCore` 1 處;另於 `node_modules/wsemi/src/` 搜 `returnWithStateAndMsg|diagIfAsked`,限本套件 `src` 所 import 之 wsemi 函數,2026-11-26 結果為 `cint`、`j2o`、`o2j` 含前者,僅 `o2j` 含後者):

| # | 位置 | wsemi 函數 | 判定 | 處置 | 測試 |
|---|---|---|---|---|---|
| 1 | `src/WSyncWebdataServer.mjs` `writeTableTagsCore`(`o2j(nowTableTags, false, { returnWithStateAndMsg, funLog })`) | `o2j` | **已套**(規則 1、2) | 訊息固定詞彙、`funLog` 取回原因接 `cause` | D-S3、F-S3、E3、E3b、S19、G-S3 |
| 2 | `writeTableTags` 轉發(`eeEmit('error'`) | — | 已套(規則 4) | 原樣轉發 `err` | E3、D-S3、F-S3 |
| 3 | `clearSync` 落檔轉發(`eeEmitNow('error'`) | — | 已套(規則 4) | 同上 | E3b |
| 4 | `readTableTags` 之 `j2o(c, { returnWithStateAndMsg, funLog })`(2026-12-22 起) | `j2o` | **已套**(規則 1、2) | 訊息固定詞彙,`funLog` 取回之原因接 `cause`;早先「不適用」(失敗靜默回 `{}`)已作廢 | `test/unit-serverFile.test.mjs` P3 事件內容案 |
| 5 | `writeTableTagsCore` 之 `fsWriteTextAtomic(…, { funLog })`(2026-12-22 起) | `fsWriteTextAtomic` | **已套**(規則 1、2) | 訊息 `can not write tableTags: ` + wsemi 原因詞,`funLog` 取回之原生錯誤接 `cause`;`err.code` 複製於其上 | `test/unit-serverFile.test.mjs` P4 注入案、`test/unit-diag.test.mjs` E2 |
| 6 | 前端 `cint(...)` 等判斷/轉型函數(2026-12-22 起前端已不 import `cint`、`ispint`) | — | 不適用 | 前端讀選項改經 `getOptReader`(R14),無訊息拼接 | — |

- 盤點指令(於 repo 根,bash):①`git grep -n --untracked "returnWithStateAndMsg" -- src`(2026-12-22 起應為 2 處:`readTableTags` 之 `j2o`、`writeTableTagsCore` 之 `o2j`;2026-11-26 原為 1 處);②`for f in $(git grep -hoE "wsemi/src/[A-Za-z0-9_]+\.mjs" -- src | sort -u | sed 's#wsemi/src/##'); do grep -lE "returnWithStateAndMsg|diagIfAsked" node_modules/wsemi/src/$f; done`(列出本套件 import 之 wsemi 函數中帶有該旗標或診斷出口者,2026-11-26 為 `cint`、`j2o`、`o2j` 三檔,其中 `diagIfAsked` 僅 `o2j`;2026-12-22 起前端不再 import `cint`,實跑為 `getOptReader`、`j2o`、`o2j` 三檔,`getOptReader` 之診斷出口〔`opt.debug === true` 才警告〕見 R14 規則 4;新增之 import 或 wsemi 升版後須重跑,出現新檔即補站點);③`git grep -n --untracked "can not serialize tableTags" -- src test`(訊息只在 `writeTableTagsCore`,測試 E3 系以 `startsWith` 斷言、S19 以 `includes`).
- 測試:`test/unit-diag.test.mjs` D-S3、F-S3(細節含原因,修前紅)、G-S3(預設輸出不含哨兵且 console 僅一則)、E3、E3b(有 error 監聽者:`err.message` 不含哨兵、`err.cause` 含哨兵、事件一則、console 不寫;E3 為 `writeTableTags` 站點、E3b 為 `clearSync` 站點)、E3c(拋出值為 `null`、`undefined`、字串亦接回 `cause`:以有無取回之旗標判斷,不以 `cause === null` 判斷);`test/unit-WSyncWebdataServer.test.mjs` S19(BigInt:`err.cause instanceof Error`).
- 變異(11 項 M00~M10,於鏡像根 `./tmp/` 下跑 `unit-diag` 與伺服端單元,不動 `src`;執行器與結果留存於主控任務夾之 agent-out 證據目錄(osw492k)):M00 對照 82/82 綠;M01 不接回原因(6 紅:D-S3、F-S3、E3、E3b、E3c、S19)、M02 原因拼進 `Error` 訊息(3 紅:E3、E3b、E3c;**G-S3、D-S3、F-S3 設計上存活**——預設輸出只取 `errType`,訊息不入)、M03 原因拼進事件 `msg`(其冒號前即預設輸出之標籤;G-S3 等 11 紅)、M04 取回 `safe` 而非 `detail`(6 紅)、M05 改給 `logDetail: true`(7 紅,含 G-S3 之 console 兩則)、M06 轉交使用端 `funLog`(F-S3 紅,出兩則)、M07/M08 兩轉發站點各丟 `cause`(E3 系、E3b 各自擊殺)、M09 回到修前(6 紅)、M10 以 `cause === null` 判斷有無取回(E3c 單獨擊殺).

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

### R15 前端 setTableTags 使先前之請求與輪詢全部失效(2026-12-28,sy1769)

- 規則:重設當下,先前 `updateTableTags` 所提出之取資料請求與已派發之 `refreshTags` 全部失效——
  1. 其回覆不提交、不發 `getData` 亦不報錯;尚未派發之 `refreshTable` 不再派發;已提交而 `getData` 尚未派發者亦不派發.
  2. 等待者於重設當下照常結束:`updateTableTags` 之 promise 仍 resolve,`afterUpdateTableTags` 照發,等待上限之計時器一併清除.
  3. 重設後才提出之請求、重設後才派發之 `refreshTags`(含重設前已呼叫 `pollingTableTags` 而尚未派發者)照常採用.
  4. 內部時間戳恆為最後一次重設之值,或其後所提出之請求所提交者.
  5. 已送出之輪詢於重設當下即結束,不論其處於等待回覆、等待各表或強制延遲(2026-12-30 sw1874):其計時器一併清除,其後之回覆、失敗與逾時皆不作用亦不報錯,隨即再呼叫 `pollingTableTags` 者真的送出.修前只捨棄回覆,於舊輪詢結束並滿 `pollingDelayTime` 之前,再呼叫者皆直接返回.尚未送出者不結束(規則 3).
- 單一擁有者:`src/WSyncWebdataClient.mjs` 之 `setTableTags`(`seqReset` 記重設時之請求序號、`endWaits` 結束各表之等待、`endPolling` 結束輪詢);`getData` 之派發當下判斷為 `genEmit` 之 `emitWhen`,監聽器拋錯之通報不受其限制.
- 盤點:`git grep -n --untracked "seqReset\|endPolling\|polling !== me\|endWaits\|eeEmitWhen(" -- src` → 宣告、`setTableTags` 之更新、`refreshTable` 之提交判斷與 `getData` 派發判斷、`pollingTableTags` 於兩處等待後之判斷、`clearSync` 之 `endWaits` 與 `endPolling`.
- 測試:`test/unit-resetTags.test.mjs` 之 Q1~Q6 各案、Q9~Q9g(規則 5 之各階段、同一時刻再輪詢、假時鐘下不逾時);Q8 以 300 個固定種子隨機交錯重設(含隨即再輪詢)、更新、輪詢與任意次序之回覆,驗規則 4,並驗各次輪詢皆送出.

### R16 事件物件以三個函數判定(2026-12-28,sy1769;排程第 1502 項)

- 規則:傳入之 `instWConverServer`、`instWConverClient` 具 `emit`、`on`、`off` 三個函數(含繼承而來者)即原樣採用並回傳同一物件;前端以 `removeListener` 代 `off` 亦可,伺服端不可(與 w-serv-webdata 兩端之檢查相同).不合者之處置不變:有自有可列舉鍵之物件為誤傳而拋 `<參數名> is not an EventEmitter`;其餘(未給、`{}`、非物件等)提示後改用新建之 EventEmitter.「有無自有可列舉鍵」(`iseobj`)只用於不合者之分流,不用於判定可否採用.
- 判定以 wsemi `haskey` 開頭(非物件與 `in` 判斷即拋錯之 Proxy 於此即為否),函數以 `isCallbackFun` 判斷(排除呼叫後不執行之 generator 函數).
- 站點:兩端建構子各 1 處(盤點:`git grep -n --untracked "let isEv" -- src` 應為 2 處).
- 測試:`test/unit-emitter.test.mjs` 之 V1(採用)、V2(拋錯)、V3(改用新建),前後端各列.

### R17 內部狀態與外部物件互不共用(2026-12-28,sy1769)

- 規則:使用端傳入之時間戳物件與 `genTag` 之回傳值複製後才作為內部狀態,交出者(回傳值、事件與觀察事件之內容)一律為副本;複製一律用 wsemi `cloneData`.先取得完整之副本才更新狀態,複製時讀取內容即拋錯者發 error 且不作用(狀態與檔案皆不變,無部分更新).
- 伺服端之合併以表名為單位(2026-12-30 sw1874):以物件展開將優先者置後(`{ ...storage, ...input }` 等),同一表取優先者之整個時間戳,不得逐欄深合併(修前以 lodash `merge` 合併,物件時間戳會留下舊欄位);只取傳入物件之自有屬性.
- 站點(盤點:`git grep -n --untracked "nowTableTags" -- src` 扣除註解):

| 站點 | 作法 |
|---|---|
| 前端 `setTableTags` | `cloneData` |
| 前端 `updateTableTags` 之事件內容、入口快照 | `cloneData` |
| 前端 `refreshTable` 交出之時間戳(`refreshTable`、`getData`、`error` 事件與 `onTrace` 之 `timeout`) | `info()`,每次呼叫各取 `cloneData` |
| 伺服端 `initTableTags` 之各 mode、`setTableTags` | `copyTableTags`(`cloneData` 後判定各值,R19),再以物件展開合併;`useStorageOnly` 不使用亦不讀取傳入者 |
| 伺服端 `updateTableTag` 之 `genTag` 回傳值 | `cloneData` |
| 伺服端 `getTableTags`、`changeTableTags` 事件 | `cloneData` |

- 下游依賴之查核:直接依賴者(w-serv-webdata)只讀取交出之物件並另建新物件,不改動亦不比對參照.
- 測試:Q7、Q7b、Q7c(前端)、S27(伺服端交出者)、`test/unit-serverOpt.test.mjs` P6(四種 mode 皆不改寫、不共用傳入之物件)、`test/unit-serverTags.test.mjs` G1~G2(讀取即拋錯)、M1~M5(整值取代、副本、自有屬性)、`test/unit-clientTags.test.mjs` X1~X6(前端交出者).

### R18 時間戳物件以 Object.entries 走訪(2026-12-28,sy1769)

- 規則:表名為任意字串,走訪時間戳物件一律用 `Object.entries` 或 `Object.keys`,不用 lodash 之 `each`、`map`、`size` 等會把帶 `length` 之物件當成類陣列者.
- 站點(盤點:`git grep -nE --untracked "lodash-es/|\beach\(" -- src`):lodash 只有 `isEqual`(前端)與 `get`(伺服端),`each(` 只出現於註解;`cloneData` 與物件展開對含 `length` 鍵之一般物件正確(P6 之 `length` 案).
- 測試:`test/unit-WSyncWebdataClient.test.mjs` B8;`test/unit-serverOpt.test.mjs` P6 之 `length` 案.

### R19 伺服端之時間戳須可以 JSON 表示(2026-12-30,sw1874)

- 規則:時間戳會寫入檔案並推播至前端,經 JSON 後會改變或消失者(`undefined`、函數、Symbol、BigInt、非有限數字、無效之 `Date`、Promise、Map、Set、RegExp、Error、型別陣列、循環參照,以及內含此類值之陣列與物件)不得存入:發 `error` 事件,狀態與檔案不變.有 `toJSON` 者(例如有效之 `Date`)以其結果判定;內部標籤為 `[object Object]` 之類別實例照收.`-0` 照收(經 JSON 為 `0`,與之相等,R20).
- 單一擁有者:`src/WSyncWebdataServer.mjs` 之 `isJsonValue`(以 `JSON.stringify` 之轉換函數逐值判定,不自寫走訪).
- 站點(盤點:`git grep -n --untracked "isJsonValue(\|copyTableTags(" -- src`):

| 入口 | 不合時 |
|---|---|
| `updateTableTag`(`genTag` 之回傳值) | `msg: 'invalid timeTag for updateTableTag'`,帶 `tableName`;該表維持原時間戳,不排入合併佇列(不寫檔、不推播) |
| `setTableTags`、`initTableTags`(`useStorageOnly` 除外,不使用傳入者),皆經 `copyTableTags` | `msg: 'invalid tableTags for <函數名>'`;整次不作用,同批之有效者亦不套用 |

- 刻意不套:讀檔所得(已由 JSON 而來);前端(時間戳由後端經 JSON 送達,且不寫檔).
- 判定於存入前;`toJSON` 於其後之寫檔時才拋錯者,仍由 R8 規則 1、R13 處理(測試以 `test/tools/tagKit.mjs` 之 `mkFlakyTag` 造出).
- 測試:`test/unit-serverTags.test.mjs` J1(可者 15 種 × 三個入口)、J2、J3(不可者 24 種 × 各入口)、J2b、J2c;`test/unit-diag.test.mjs` 站點 S8.

### R20 前端之時間戳以值比較(2026-12-30,sw1874)

- 規則:前端判斷兩時間戳是否相同一律用 lodash `isEqual`:內容相同之物件、陣列、`Date`,以及 `NaN` 與 `NaN` 為相等;型別不同者(`1` 與 `'1'`)不相等.不得用 `===`、`!==`:時間戳每次收到皆為新物件,以參照比較者永遠視為已變更,每次推播或輪詢皆重取.
- 站點(盤點:`git grep -n --untracked "isEqual(" -- src` 應為 5 處;`git grep -nE --untracked "(nowTableTags\[k\]|vv|e\.v) *(===|!==)" -- src` 應為 0 處):`refreshTable` 之逾時通報與失敗通報(該時間戳是否已提交)、`updateTableTags` 之 `needToRefresh`、是否取資料、進行中之請求是否為同一目標.
- 測試:`test/unit-clientTags.test.mjs` V1(相等 8 種)、V2(不相等 12 種)、V3~V7(各站點).

## 2. 已知限制(刻意,已寫入 JSDoc)

- 持續以小於 200ms 之間隔呼叫 `updateTableTag` 時,wsemi `debounce` 之內部佇列隨呼叫次數成長,至合併窗口屆滿才釋放(每筆約 84 位元組,10 萬筆約 8 MB;2026-12-30 量測).本套件不處理,已於 `sgud/feedback/feedback.md` #8 提請 wsemi 只保留最後一筆.
- 同一時刻對同表大量呼叫前端 `updateTableTags` 時,每次呼叫皆排程其事件而只派發最新之請求(5,000 次共約 124ms,派發 1 次;2026-12-30 量測).每次呼叫皆須發出其 `beforeUpdateTableTags` 等事件,故不合併.
- 伺服端 `updateTableTag` 未初始化即使用而時間戳檔已存在者,於首次寫檔前釋放時不覆寫該檔(內容非本實體所知,R8 規則 4).
- 預設 refreshTimeout=0 時,監聽器永不回覆之表要等到同表下一次請求才結束舊批次之等待.真實觸發點為 w-serv-webdata 前端之提前 return(已轉告).
- 監聽器須為同步函數;async 監聽器之 rejection 不在攔截範圍.
- 同一事件之前一監聽器同步拋錯時,後續監聽器不被呼叫(eventemitter3 語意).
- getData 監聽器拋錯時,該表時間戳已推進,不會因此重拉.
- 被取代之批次,其 afterUpdateTableTags 可能早於該表資料送達.
- 釋放前已提交之時間戳,其 getData 若尚未派發則不再派發.
- 同一次 `changeTableTags` 派發之各監聽器收到同一份副本,前一監聽器之改動後一監聽器看得到(內部狀態不受影響,R17).
- 伺服端 debounce 無上限:持續有更新且間隔皆小於 200ms 時,推播延至更新停止後.合併窗口改由 wsemi `debounce` 擔任(2026-10-29):每 10ms 偵測,實際於最後一次更新後 200~210ms 內觸發(原 lodash 為恰 200ms);`clearSync` 呼叫 wsemi `debounce` 之 `cancel()`(wsemi ≥1.9.33,2026-10-30 起)立即停止偵測計時器並丟棄未執行之任務.
- 表名不得為 `__proto__`;同一事件物件只能建立一個同步器,重建前須先 clearSync;上層掛於 ORM 之監聽由上層移除.
- 監聽器(如 `getData`)拋錯且未掛 error 監聽者、或 error 監聽器自身拋錯時,拋出值由 wsemi `evEmit` 原樣寫 `console.error`(R12 站點 5,根源在 wsemi,待其修正;使用端掛 error 監聽者即改走 error 事件).
- 時間戳檔以「同夾暫存檔＋改名取代」寫入(R8,2026-12-22 sy1001):①上層資料夾須已存在(不自動建立);②目標不得為資料夾、連結或其他非一般檔(失敗發 error);③Windows 上目標被他行程開著(防毒、備份、檢視器)時,改名 `EPERM`,重試 1 次後失敗(舊就地寫入於此情形可成功),失敗時發 error 並保留待寫旗標,由下次更新或 `clearSync` 重試;④同夾會短暫出現暫存檔;⑤單次寫檔最多阻塞主執行緒約 100ms(實測 64~98ms)——量於 `retries: 1`,與全專案同步 fs 寫入一致,不再加大.
- 損壞之時間戳檔(R8 規則 5、6)被視為 `{}` 並於 `initTableTags` 時以新內容覆蓋,檔內原有時間戳遺失、不留備份(主控裁示之取捨);錯誤不再靜默(一則 `error` 事件).
- `opt` 為非一般物件(陣列、類別實例、自訂原型)時:前端各鍵視同未給(含 `onTrace`、`funLog`、`logDetail`),伺服端一般鍵同,但 `fpTableTags` 拋 `invalid opt: must be a readable object`(R14).
- 讀取時間戳檔時之 `err.cause`(JSON 剖析失敗)為 `SyntaxError` 原物件,其訊息在新版 Node 可含內容片段;**只在 `err.cause` 與細節出口可見,預設輸出不讀**(R13 規則 3).

## 3. 可見行為變更紀錄

### 2026-10-13(1.1.6 之後)

- 新增:前後端 `clearSync()`;前端 `opt.refreshTimeout`;各表失敗之 error 新增 `tableName`、`timeTag` 欄位.
- 變更:updateTableTags、pollingTableTags 恆不 reject;監聽器拋錯轉為 error 事件(不再 uncaughtException);無 error 監聽者時改為 console.error;非物件之時間戳輸入改發 error(原為把字元或索引當表名);同一時刻多則推播之同表請求只派發最新者(refreshTable 事件變少);同表較舊之晚到回應不再覆蓋較新者;伺服端不可序列化時不再截空檔案;伺服端寫入入口檢核輸入.
- 新增錯誤訊息:`no listener for event[refreshTable|refreshTags]`、`listener of event[X] error`、`invalid tableTags`、`invalid tableTags for setTableTags|initTableTags`、`invalid tableName`、`can not save table data: X`、`can not serialize tableTags: …`、`updateTableTags catch`、`pollingTableTags catch`、逾時訊息.

### 2026-10-29(計時器觀察回調輪,tm-syncwebdata)

- 新增:前後端 `opt.onTrace`(事件見 R11);相依 `wsemi` 升至 ^1.9.29.
- 變更(非破壞性):伺服端合併窗口由 lodash-es `debounce`(恰 200ms)改為 wsemi `debounce`(每 10ms 偵測,實際 200~210ms),推播最多晚 10ms;`clearSync` 不再取消計時器而於屆滿時略過,其偵測計時器至多再存活約 210ms.未傳 `onTrace` 時其餘對外行為不變.

### 2026-10-30(wsemi 1.9.33 接入輪,a-syncweb)

- 變更(非破壞性,對外 API 與事件不變):伺服端 `clearSync` 改呼叫 wsemi `debounce` 之 `cancel()`,偵測計時器於呼叫當下立即清除(原至多再存活約 210ms 才自停);釋放後已排入之任務不再屆滿執行(原由 `isCleared` 略過).`onTrace` 之 `queued` 事件改於排入合併佇列之後通知(原在其前;僅影響回調內呼叫 `clearSync` 之情形:原會使偵測計時器於釋放後重新啟動並存活至屆滿).相依 `wsemi` 升至 ^1.9.33.
- 測試:負載執行器 `test/tools/loadTrial.mjs`、`loadPreload.mjs` 改為 wsemi 統一版整份複製(R11 規則 8).

### 2026-10-31(診斷輸出輪,syncweb,排程第 158 項)

- 變更(破壞性,對外行為;已寫 README〈Breaking changes〉):前後端無 error 監聽者時,原 `console.error('[w-sync-webdata]', { msg, err, tableName, timeTag })` 改為經 wsemi `getDiag`,預設 `console.error('[w-sync-webdata] <固定詞彙>', { errType[, errCode] })`;完整內容須 `opt.logDetail: true`(輸出 `(label, 細節)`)或 `opt.funLog(label, safe, detail)`;建構期提示亦經同一出口.有 error 監聽者時事件載荷不變.
- 新增選項:前後端 `opt.logDetail`、`opt.funLog`.
- 下游影響:以 stderr 文字解析本套件 error 者(含取表名)失效,改掛 error 監聽者或 `opt.funLog`;w-serv-webdata 等依賴本套件者若未掛 error 監聽者,其日誌將不再含表名與錯誤訊息.

### 2026-11-26(wsemi 1.9.79 下游連動輪,osw492k,排程第 492 項批 10)

- 變更(非破壞性;`err.message` 之變化隨 wsemi 而來):伺服端序列化失敗之 error 事件,`err.message` 為 `can not serialize tableTags: invalid v: must be serializable to JSON`(固定詞彙,不含原生錯誤之文字),原生錯誤接於 `err.cause`(不可列舉);無 error 監聽者之預設輸出不變(固定標籤與安全摘要).細節出口(`opt.logDetail`／`opt.funLog`)照舊含原因(經 `cause`).詳見 R13.
- 下游影響:以 `err.message` 取得序列化失敗之原生原因者(舊 wsemi 下訊息內含)改讀 `err.cause`.

### 2026-12-22(選項讀取與時間戳檔讀寫輪,sy1001;晚於 1.1.76 之版本起生效)

- 變更(對外可見,已寫 README〈Breaking changes〉):①前端 `refreshTimeout` 超過計時器上限(`Infinity`、`3e9`、`2147483648` 等)修前瞬間逾時、`'0x10'` 被讀成 16,現皆視為 0(不限);`pollingDelayTime` 超過上限者修前輪詢間隔約 1ms,現取預設 2000;②伺服端 `opt.fpTableTags` 為空字串、全空白、非字串、含 NUL 者修前靜默改寫 `./tableTags.json`,現於建構時同步拋 `invalid opt.fpTableTags: …`(`undefined`、`null` 仍取預設);③時間戳檔存在但讀不了、非有效 JSON、非純物件(`null`、陣列、字串、數字)修前靜默當 `{}` 且無事件,現恰發一則 `error` 事件並照常重建(含 BOM 開頭與全空白檔);④時間戳檔改以暫存檔加改名取代寫入(中斷不留半截檔),寫入失敗之 `err.message` 改為固定詞彙(原生訊息與路徑移至 `err.cause`,`err.code` 保留);⑤`initTableTags(…, 'useStorageFirst')` 不再改寫傳入之物件,無效 `mode` 之訊息改固定詞彙(不回顯傳入之值);⑥`opt` 為非一般物件時之行為見 §2.
- 不變:事件名稱、形狀與次數(除新增之讀取失敗一則)、時間戳檔格式、合併窗口與推播時機、全部選項省略時之行為、公開函數.
- 測試連動:`test/unit-WSyncWebdataServer.test.mjs` S8(釘舊訊息 `invalid mode[…]` 改釘固定詞彙)、`test/unit-diag.test.mjs` E2(釘原生訊息含路徑改釘固定詞彙與 `err.code`).
- 下游影響(唯讀盤點,未改下游):見該輪回報;以 `err.message` 取得寫檔失敗之原生原因者改讀 `err.cause`.

### 2026-12-28(重設失效、副本、事件物件判定,sy1769;晚於 1.1.79 之版本起生效)

- 變更(對外可見,已寫 README〈Breaking changes〉):①前端 `setTableTags` 使先前之取資料請求與輪詢失效(R15);②前端 `setTableTags`、伺服端 `useInputOnly` 複製傳入之物件,`getTableTags`、`changeTableTags` 交出副本(R17);③伺服端 `initTableTags(未給, 'useInputOnly')` 發 error 且不寫檔(R6);④事件物件以三個函數判定:方法在原型上之類別實例改為原樣採用,有 `emit` 而缺 `on` 或 `off` 之物件改為拋錯(R16);⑤`refreshTags` 之等待上限改自派發起計時(R10);⑥名為 `length` 而時間戳為非負整數之表照常比對(R18);⑦伺服端 `genTag` 內呼叫 `clearSync` 者其後不作用(R7).
- 不變:有效輸入且無進行中重設時之事件序列、觀察事件、時刻與檔案內容(以固定種子之隨機情境新舊對拍 0 處不同).
- 測試連動:C11 與 `unit-diag` C4(原以傳入物件之 setter 或存取器觸發內部寫入失敗,複製後改以原型上之唯讀存取器)、K8、S20、N3、P6、T1c、T2b、`unit-clientOpt` P1 之 `'30'` 案(等待上限起點晚 1ms).

### 2026-12-30(時間戳之值、寫檔失敗之重試、輪詢於重設時結束,sw1874;晚於 1.1.80 之版本起生效)

- 變更(對外可見,已寫 README〈Breaking changes〉):①伺服端合併以表名為單位取代整個時間戳,只取自有屬性(R17);②伺服端存入之時間戳(含 `genTag` 之回傳值)為副本(R17);③不可以 JSON 表示之時間戳發 error 且不作用(R19);④讀取即拋錯之物件於 `setTableTags` 與 `initTableTags` 之各合併模式改發 error 而不拋錯,無部分更新(R17);⑤任一入口之寫檔失敗皆由下次更新或 `clearSync` 重試,並以初始化所讀之內容判斷檔案是否已由他實體改寫(R8);⑥前端時間戳以值比較(R20);⑦前端交出之時間戳為副本(R17);⑧前端 `setTableTags` 使已送出之輪詢當下結束,`delayEnd` 之 `reason` 增 `'reset'`(R9、R15).
- 不變:字串、數字等時間戳之合併結果、鍵序、檔案內容、推播與取資料之事件序列及時刻(以固定種子之隨機情境新舊對拍 0 處不同).
- 測試連動:S15、S19、`unit-diag` S3、E3、E3b、E3c、`unit-serverFile` 之「序列化失敗不寫檔」(原以存入即不可序列化之值觸發寫檔失敗,現於存入前即拒絕,改用 `mkFlakyTag`)、`unit-serverFile` 之「上層資料夾不存在」(釋放時重試而多一則 error).

## 4. 測試與驗收對應

- 2026-12-30(sw1874)新增:`test/unit-serverTags.test.mjs`、`test/unit-clientTags.test.mjs`、`test/tools/fileKit.mjs`(讀寫失敗之注入,由 `unit-serverFile` 抽出)、`test/tools/tagKit.mjs`,並於 `test/unit-resetTags.test.mjs` 增 Q9~Q9g、擴充 Q8;對應見 R8、R9、R15、R17、R19、R20 之「測試」欄.鑑別力見 `sgud/state/state.md`.

- 2026-12-28(sy1769)新增:`test/unit-resetTags.test.mjs`、`test/unit-emitter.test.mjs`,並於既有檔增補 B8、T3、T3b、S26、S26b、S26c、S27、S28、S28b、P6 之 `length` 案;對應見 R6、R7、R10、R15~R18 之「測試」欄.鑑別力:現行測試指向修前之 `src`(鏡像根)為 40 紅/332 過;17 項修正逐項改回皆有案轉紅;變異 169 項見 `sgud/state/state.md`.

- 2026-12-22(sy1001)新增:`test/unit-clientOpt.test.mjs`(65 案)、`test/unit-serverOpt.test.mjs`(30 案)、`test/unit-serverFile.test.mjs`(67 案);全部經 R10、R6、R8、R14 之「測試」欄對應.鑑別力:同批新測試與改寫之既有案(S8、E2)指向修前 `src`(鏡像根,內容同 HEAD)——`unit-clientOpt` 19 紅/46 過,`unit-serverOpt` 23 紅/7 過,`unit-serverFile` 41 紅/26 過,`unit-WSyncWebdataServer` S8 紅、`unit-diag` E2 紅(過者皆為維持現行行為之釘住案;P1~P6 各至少一案紅);變異驗證:127 項(對 HEAD 之 `src` 全部異動行:Client 23 行、Server 84 行所產之候選,未抽樣),第一輪擊殺 80、存活 29、逾時 18,補案後重跑存活與逾時之 47 項擊殺 43、存活 4(4 項皆等價,見 `sgud/state/state.md`).

- `test/unit-WSyncWebdataClient.test.mjs`(38 條)、`test/unit-WSyncWebdataServer.test.mjs`(15 條)、既有 `test/syncdata.test.mjs`(時序指紋,正常路徑之回歸基準);`npm test` 2026-10-13 為 54/54.
- 鑑別力:同一批新測試指向修正前之 src,只有維持現行行為之格(B1、C1、C12、B4、P2、S1/S2、S6–S9)通過,其餘皆紅.
- 下游整合:見 `sgud/exp/experience.md` E12(以解析掛鉤跑 w-serv-hapi 之 api-exec 等四支,2026-10-13 原版與修正版皆 41 passing、1 pending).
- 瀏覽器:見 `sgud/exp/experience.md` E13.
