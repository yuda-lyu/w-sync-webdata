# 現況(狀態)

本檔記當前已開發功能之最新狀態:做到哪裡、對應之規則帳本條目與測試檔、已知缺口與待辦、最近一次驗證或發布之版本.只記現況、不寫過程(過程寫入 `sgud/exp/experience.md`).

更新日期:2026-12-30(sw1874:時間戳之值、寫檔失敗之重試、輪詢於重設時結束修正輪結束時).歷輪結論與其驗證紀錄(2026-12-28 以前)已逐字搬至 `sgud/state/state_rounds_20261222.md`.

## 功能與規則對應

| 功能 | 狀態 | 規則帳本 | 測試檔 |
|---|---|---|---|
| 前端批次、帶 pm 事件、同表提交規則、公開寫入入口、釋放、輪詢、等待上限 | 完成(2026-10-13) | R1~R10 | `test/unit-WSyncWebdataClient.test.mjs` |
| 伺服端落檔、合併推播、釋放 | 完成(2026-10-13);合併窗口改 wsemi `debounce`(2026-10-29);`clearSync` 改呼叫其 `cancel()` 立即清除偵測計時器(wsemi ≥1.9.33,2026-10-30) | R3、R6~R8 | `test/unit-WSyncWebdataServer.test.mjs` |
| 計時器相關之觀察回調 `opt.onTrace`(前後端) | 完成(2026-10-29) | R11 | 同上兩檔之 `opt.onTrace` 段 |
| 事件同步化之測試(C 類 37 案 + 時序指紋 `syncdata`) | 完成;負載試驗三段(改造前後對照)與變異驗證皆已實跑(2026-10-29) | R11 | 三個測試檔 |
| 假時鐘工具 `useFakeClock` 對真實計時器之清除轉交原生 clear(「測完不退出」之根因修正) | 完成(2026-10-29) | R11 規則 6 | `test/unit-timeKit.test.mjs`(K1~K3) |
| `clearSync` 後計時器回到原值之斷言、測試檔結束時之計時器洩漏檢查 | 完成(2026-10-29);伺服端改為 `clearSync` 當下同步量測並補重入情形(2026-10-30) | R11 規則 5、7 | 前端 K7/K7b/K7c、伺服端 S23/S23b/S23c/S23d/S24/S25、各 `describe` 之 `before/after` |
| 診斷輸出(排程第 158 項):無 error 監聽者時預設只出固定標籤與安全摘要,`opt.logDetail`／`opt.funLog` 取細節;建構期提示亦經同一出口;`src` 不直接呼叫 `console` | 完成(2026-10-31);wsemi 端殘餘站點(`evEmit`、`debounce`)未修,已寫建議書交主控 | R12、R4 | `test/unit-diag.test.mjs`(52 案:原 49 + 2026-11-26 新增 E3、E3b、E3c)、`L4`、`S22` |
| 序列化失敗之原因接回(排程第 492 項批 10 下游連動):wsemi ≥1.9.79 之 `o2j` 失敗訊息為固定詞彙,`writeTableTagsCore` 經 `o2j` 之 `funLog` 取回原因接為 `Error.cause`;`err.message` 為固定詞彙,預設輸出不變,細節出口(`logDetail`／`funLog`)照舊含原因 | 完成(2026-11-26) | R13、R8、R12 | `test/unit-diag.test.mjs` D-S3、F-S3、G-S3、E3、E3b、E3c;`test/unit-WSyncWebdataServer.test.mjs` S19 |
| 負載試驗工具自動偵測「測完不退出」並可記錄存活資源之建立堆疊 | 完成;2026-10-30 起為 wsemi 統一版整份複製(不各自修改,擴充回報 wsemi) | R11 規則 8 | `test/tools/loadTrial.mjs`(`--hang-sec`、`--run-max`、`--diag`)、`test/tools/loadPreload.mjs`(`WSEMI_LT_*`、`__ltDiagDump`) |
| 前端選項讀取經 wsemi `getOptReader`(只讀自有屬性、每鍵一次);`refreshTimeout`(0~2147483647,無效視為 0)、`pollingDelayTime`(1~2147483647,無效取 2000)之範圍;內部完成通道改 wsemi `genPm` | 完成(2026-12-22,sy1001;晚於 1.1.76 之版本起生效) | R10、R14 | `test/unit-clientOpt.test.mjs`(65 案) |
| 伺服端 `opt.fpTableTags` 為寫入目標之嚴格鍵(無效即建構時同步拋錯,`undefined`/`null` 取預設);`initTableTags` 之 `useStorageFirst` 不改寫傳入物件、無效 `mode` 為固定詞彙訊息 | 完成(2026-12-22,sy1001) | R6、R14 | `test/unit-serverOpt.test.mjs`(30 案)、`test/unit-WSyncWebdataServer.test.mjs` S8 |
| 時間戳檔讀取失敗發恰一則 `error` 事件(不存在與 `{}` 不發)、寫入改暫存檔加改名取代(wsemi `fsWriteTextAtomic`),寫入失敗訊息為固定詞彙、保留待寫旗標 | 完成(2026-12-22,sy1001) | R8、R13 | `test/unit-serverFile.test.mjs`(67 案:P3 13 狀態 × 4 模式、P4 注入案)、`test/unit-diag.test.mjs` E2 |
| 前端 `setTableTags` 重設後,先前之取資料請求與輪詢全部失效 | 完成(2026-12-28,sy1769;晚於 1.1.79 之版本起生效) | R15、R5、R9 | `test/unit-resetTags.test.mjs` |
| 事件物件以 `emit`、`on`、`off` 三個函數(含繼承者;前端可以 `removeListener` 代 `off`)判定 | 完成(2026-12-28,sy1769) | R16 | `test/unit-emitter.test.mjs` |
| 傳入之時間戳物件複製後才作為內部狀態,`getTableTags` 與 `changeTableTags` 交出副本 | 完成(2026-12-28,sy1769) | R17 | `test/unit-resetTags.test.mjs` Q7 各案、`test/unit-WSyncWebdataServer.test.mjs` S27、`test/unit-serverOpt.test.mjs` P6 |
| `initTableTags` 於 `useInputOnly` 而未給時間戳者發 error 且不寫檔;`genTag` 內釋放者其後不作用;`refreshTags` 之等待上限自派發起計時;名為 `length` 之表照常比對 | 完成(2026-12-28,sy1769) | R6、R7、R10、R18 | S26/S26b/S26c、S28/S28b、T3、B8 |
| 任一入口之寫檔失敗皆由下次更新或 `clearSync` 重試;釋放時以本實體所知之檔案內容(初始化讀得、寫檔失敗當時、或最後寫入)判斷是否已由他實體改寫 | 完成(2026-12-30,sw1874;晚於 1.1.80 之版本起生效) | R8 | `test/unit-serverTags.test.mjs` W1~W2m |
| 伺服端合併以表名為單位取代整個時間戳,傳入者與 `genTag` 之回傳值皆取副本;讀取即拋錯之物件發 error 而狀態與檔案不變 | 完成(2026-12-30,sw1874) | R17、R6 | `test/unit-serverTags.test.mjs` G1~G2、M1~M5 |
| 伺服端時間戳須可以 JSON 表示(`isJsonValue` 為唯一判定),不可者發 error 且不作用 | 完成(2026-12-30,sw1874) | R19 | `test/unit-serverTags.test.mjs` J1~J3、`test/unit-diag.test.mjs` S8 |
| 前端時間戳以值比較;`refreshTable`、`getData`、`error` 與 `onTrace` 之 `timeTag` 為副本 | 完成(2026-12-30,sw1874) | R20、R17 | `test/unit-clientTags.test.mjs` V1~V7、X1~X6 |
| 前端 `setTableTags` 使已送出之輪詢當下結束(計時器一併清除),隨即可再輪詢 | 完成(2026-12-30,sw1874) | R9、R15 | `test/unit-resetTags.test.mjs` Q8、Q9~Q9g |

## 本輪(sw1874,2026-12-30,外審發現之修正)結論

- 兩件外審共十條全部重現成立;修八條(其中兩條為同一處),兩條不改而記為已知限制(合併窗口內之佇列成長、同一時刻大量呼叫,規則帳本 §2).
- 對外變更見 README〈Breaking changes〉「Later than 1.1.80」與規則帳本 §3 之 2026-12-30 條.
- 鑑別力:現行測試指向修前之 `src`,六個受影響之測試檔 111 紅/213 過(過者為釘住不變行為之案);23 項修正逐項改回皆有案轉紅.
- 變異驗證(對 HEAD 之 `src` 異動行產生 270 項,未抽樣):第一輪擊殺 261、存活 9、逾時 0;補 X6 後重跑其中 4 項皆轉為被殺,其餘 5 項為等價(只作真假判斷之初值三項、不被讀取之內部訊息、函數結尾之 `return undefined`),以加哨兵之自訂變異為證.

## 已知缺口

- 預設 `refreshTimeout=0` 等已知限制見規則帳本 §2.
- `test/unit-WSyncWebdataClient.test.mjs` 之 C12(同 tag 持續重送,真實時間間隔)保留 `sleep`(A 類,規格即真實時間間隔),其「重送期間 getData 已送達」斷言對負載仍敏感,本輪負載試驗未見失敗.
- 伺服端 S10/S18、S21、S11~S14、S16 與前端 C2(第二案)以外之否定窗仍用 `sleep`(A 類).
- 監聽器(如 `getData`)拋錯且未掛 error 監聽者、或 error 監聽器自身拋錯時,拋出值仍由 wsemi `evEmit` 原樣寫 `console.error`(R12 站點 5,待 wsemi 修正);`pollingTableTags catch` 站點(`eeEmit('error'` 之 `pollingTableTags catch`)無公開入口可觸發,僅由站點同經 `deliver` 與靜態盤點覆蓋.
- w-serv-webdata(唯一直接依賴者)建立本套件時未傳 `opt`,其 `logDetail`/`funLog` 未轉送(見 E23 下游).
- 寫入失敗之錯誤碼對照 `ERRNO_BY_PRECHECK` 與 wsemi `fsWriteTextAtomic` 之前置檢查訊息字樣耦合(該函式之前置檢查失敗不帶 errno);wsemi 改字樣時須同步(R8 規則 2).
- `fsWriteTextAtomic` 與 `j2o` 之 `funLog` 細節為原生錯誤(`SyntaxError` 可含內容片段),本套件原樣接為 `err.cause`,僅 `err.cause` 與細節出口可見,預設輸出不讀(R13 規則 3、規則帳本 §2).
- `opt` 為非一般物件(陣列、類別實例)時:前端各鍵視同未給(含 `onTrace`、`funLog`),伺服端 `fpTableTags` 拋 `invalid opt: must be a readable object`(規則帳本 §2、R14).
- w-serv-webdata 兩端先以「至少一個自有可列舉鍵」判定事件物件,方法全在原型上之類別實例經該套件使用時仍受其限(`sgud/feedback/feedback.md` 之 #7,須該套件配合).

## 最近一次驗證/發布

- 發布:本輪無(`package.json` 版本 1.1.80,不改 version;本輪之變更列於 README「Later than 1.1.80」).
- 驗證(2026-12-30,sw1874):`npm test` 524 passing、0 failing;eslint 0 error;jsdoc 可產出(輸出至暫存夾,未動 `docs`);readme-lint、private-guard、eol-check 通過;新舊對拍 450 個固定種子情境 0 處不同(不含刻意改變之情境;先植入 12 種差異皆驗得出來);直接依賴者 w-serv-webdata 之 28 個單元測試檔接現行 `src` 為 959 passing、0 failing,無只在改前通過之案.
