# 規則帳本

本檔為套件設計與開發階段之規則帳本,為要求程式碼須長成什麼樣,或由規格產出之測試(項目/說明/流程)有哪些,包含軸、單一擁有者、已知限制、破壞性變更紀錄,以及對應是哪些測試檔案或指令等,由agent自行編列、擴充與維護.

- 盤點指令一律於 repo 根執行;`git grep` 只搜追蹤中檔案,新檔未提交前須加 `--untracked`(例如 `src/genEmit.mjs`).
- 跑單一測試檔:`npx mocha --no-parallel "test/<檔名>" --timeout 180000`;全部:`npm test`.
- Lint:`./node_modules/.bin/eslint src/*.mjs test/*.mjs`(eslint 8 對目錄預設不比對 .mjs).
- 站點判準三種:已套/未套/刻意不套(附理由).
- 建立日期:2026-10-13(依 w-serv-hapi 之 `建議w-sync-webdata修正.md` 07:02 改版、三位獨立審查之結論).

## 分冊索引

2026-12-30 起依類型分冊(只搬移,條號、節號、標題與內容不變).他處所引之「rulebook.md 之某條」依下表找到所在之檔.新增時編號續用、寫入所屬分冊,並更新本表.

| 檔 | 內容 | 條號或節 |
|---|---|---|
| `rulebook.md`(本檔) | 總說明、軸、已知限制、可見行為變更紀錄 | §0 軸、§2 已知限制、§3 可見行為變更紀錄 |
| `rulebook_client.md` | 前端:批次不 reject、帶 `pm` 事件必終結、計時器內派發、自發之 error、同表提交、釋放(`clearSync`)、輪詢、`refreshTimeout`、`setTableTags` 之重設、時間戳以值比較 | R1～R5、R7、R9、R10、R15、R20 |
| `rulebook_input.md` | 公開寫入入口檢核輸入、伺服端落檔、選項讀取、事件物件之判定、內部狀態與外部物件不共用、時間戳物件之走訪與 JSON 表示、合併推播之上限、時間戳檔之路徑於建構當下定案 | R6、R8、R14、R16～R19、R21、R22 |
| `rulebook_diag.md` | 診斷輸出經 wsemi 之 `getDiag`、固定詞彙之失敗訊息與 `cause` | R12、R13 |
| `rulebook_test.md` | 計時器相關之測試以事件同步(規格 R-TRACE-01 之本套件摘要)、測試與驗收對應(各輪新增之測試檔) | R11、§4 測試與驗收對應 |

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
| 工作目錄(伺服端) | 建構後不變、建構後切換至放有同名檔之處;路徑之寫法:未給、純檔名、子資料夾、含 `..`、絕對路徑、字面不是檔案路徑者 | R22 |

## 1. 規則

本節各條已分冊,所在之檔見〈分冊索引〉.

## 2. 已知限制(刻意,已寫入 JSDoc)

- 同一時刻對同表大量呼叫前端 `updateTableTags` 時,每次呼叫皆排程其事件而只派發最新之請求(5,000 次共約 124ms,派發 1 次;2026-12-30 量測).每次呼叫皆須發出其 `beforeUpdateTableTags` 等事件,故不合併.
- 伺服端 `updateTableTag` 未初始化即使用而時間戳檔已存在者,於首次寫檔前釋放時不覆寫該檔(內容非本實體所知,R8 規則 4).
- 預設 refreshTimeout=0 時,監聽器永不回覆之表要等到同表下一次請求才結束舊批次之等待.真實觸發點為 w-serv-webdata 前端之提前 return(已轉告).
- 監聽器須為同步函數;async 監聽器之 rejection 不在攔截範圍.
- 同一事件之前一監聽器同步拋錯時,後續監聽器不被呼叫(eventemitter3 語意).
- getData 監聽器拋錯時,該表時間戳已推進,不會因此重拉.
- 被取代之批次,其 afterUpdateTableTags 可能早於該表資料送達.
- 釋放前已提交之時間戳,其 getData 若尚未派發則不再派發.
- 同一次 `changeTableTags` 派發之各監聽器收到同一份副本,前一監聽器之改動後一監聽器看得到(內部狀態不受影響,R17).
- 伺服端之合併有上限(2026-12-31 js1982;修前無上限,推播延至更新停止後):持續有更新且間隔皆小於 200ms 時,自第一筆尚未推播之更新起滿 1 秒後之下一次更新當下寫檔並推播一次,故相鄰兩次推播至多相隔 1 秒加一個更新間隔(R21).合併窗口由 wsemi `debounce` 擔任(2026-10-29):每 10ms 偵測,實際於最後一次更新後 200~210ms 內觸發(原 lodash 為恰 200ms);`clearSync` 呼叫 wsemi `debounce` 之 `cancel()`(wsemi ≥1.9.33,2026-10-30 起)立即停止偵測計時器並丟棄未執行之任務.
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

### 2026-12-31(合併之上限、JSON 會丟棄之鍵、序列化失敗後之重試、逾時與重設,js1982;晚於 1.1.81 之版本起生效)

- 變更(對外可見,已寫 README〈Breaking changes〉):①伺服端持續更新者自第一筆尚未推播之更新起滿 1 秒即寫檔並推播(R21);②`toJSON` 之結果為 `null` 者照收(R19);③索引以外另有鍵之陣列、有可列舉 Symbol 鍵之物件發 error 且不作用(R19);④未讀檔之實體其序列化失敗者,`clearSync` 於檔案未被改寫時亦重試(R8);⑤前端於 `onTrace` 之 `timeout` 回調內重設者,該次 `refreshTable` 之逾時不再發 error(R15).
- 不變:單次更新,以及間隔逾合併窗口之更新,其觀察事件、推播、寫檔之內容與時刻(以固定種子之隨機排程新舊對拍 0 處不同).
- 測試連動:`test/unit-serverTags.test.mjs` 之可者與不可者清單增列;既有斷言未改寫.

### 2027-01-01(時間戳檔之路徑於建構當下定案,pm2096;晚於 1.1.82 之版本起生效)

- 變更(對外可見,已寫 README〈Breaking changes〉):伺服端 `opt.fpTableTags` 為相對路徑(含預設)者,於建構當下依當時之工作目錄定案(R22).修前於每次讀寫時才解析:建構後切換工作目錄者,讀寫並覆寫新工作目錄內之同名檔;`clearSync` 因所比對者為他處之檔而不落檔,待寫之時間戳遺失且無 error.
- 不變:絕對路徑、建構後不切換工作目錄者之讀寫位置、事件、訊息與檔案內容(以 67 種路徑寫法新舊對拍 0 處不同).
- 測試連動:`test/unit-serverOpt.test.mjs` P5 兩案(原釘住檔案函數收到原字串,改為絕對路徑且所指之位置相同).
