# 現況(狀態)

本檔記當前已開發功能之最新狀態:做到哪裡、對應之規則帳本條目與測試檔、已知缺口與待辦、最近一次驗證或發布之版本.只記現況、不寫過程(過程寫入 `sgud/exp/experience.md`).

更新日期:2026-12-22(sy1001:選項讀取與時間戳檔讀寫修正輪結束時).歷輪結論(2026-11-26 以前之各輪與其驗證紀錄)已逐字搬至 `sgud/state/state_rounds_20261222.md`.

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

## 本輪(sy1001,2026-12-22,選項讀取與時間戳檔讀寫)結論

- **屬實(六項,皆已修)**:①②前端 `refreshTimeout`、`pollingDelayTime` 超過計時器上限(`Infinity`、`3e9`、`2147483648`)修前約 1ms 觸發,`'0x10'` 被讀成 16;③時間戳檔損壞(半截、非 JSON、非純物件)修前靜默當 `{}` 且 `initTableTags` 隨即覆蓋;④就地寫入於中斷時留半截檔;⑤`fpTableTags` 無效值(空字串、全空白、`123`、陣列)靜默改寫 `./tableTags.json`;⑥`useStorageFirst` 改寫傳入物件、無效 `mode` 訊息回顯輸入.
- **修法**:兩端選項改經 `getOptReader`(R14、R10);`readTableTags` 經 `j2o` 判定,存在而不可讀即恰發一則固定詞彙 `error` 並回 `{}`(R8 規則 5、6);寫檔改 `fsWriteTextAtomic`(`createParent: false`、`retries: 1`,實測單次阻塞 64~98ms,R8 規則 1~4);`fpTableTags` 為嚴格鍵(R6);前端 `genWait` 換 `genPm`.
- **取捨(主控裁示,已記帳本)**:損壞檔於 `initTableTags` 被新內容覆蓋、不留備份(R8 規則 6);寫入失敗之 `err.message` 為固定詞彙,原生錯誤與路徑移至 `err.cause`、`err.code` 保留(R13).
- 變異驗證(對 HEAD 之 `src` 全部異動行,Client 23 行、Server 84 行,127 個候選、未抽樣):第一輪擊殺 80、存活 29、逾時 18,依處置補 `unit-clientOpt`/`unit-serverOpt`/`unit-serverFile` 之案並以 `--test-timeout 8000 --bail` 重跑 47 項:擊殺 43、存活 4;4 項皆為等價(`rd` 預設值 `false` 與 `undefined` 之唯一消費者為真值判斷、`min` 與 `use: 'timer'` 之範圍交集重複、`merge(undefined, …)` 等於 `merge({}, …)`),證據留存於主控任務夾 agent-out 之 `sy1001-mutcheck/`.
- 非破壞性之外之對外變更(README〈Breaking changes〉「Later than 1.1.76」):見規則帳本 §3 之 2026-12-22 條.

## 已知缺口

- 預設 `refreshTimeout=0` 等已知限制見規則帳本 §2.
- `test/unit-WSyncWebdataClient.test.mjs` 之 C12(同 tag 持續重送,真實時間間隔)保留 `sleep`(A 類,規格即真實時間間隔),其「重送期間 getData 已送達」斷言對負載仍敏感,本輪負載試驗未見失敗.
- 伺服端 S10/S18、S21、S11~S14、S16 與前端 C2(第二案)以外之否定窗仍用 `sleep`(A 類).
- 無(伺服端 `debounce` 無 `cancel` 之缺口已於 2026-10-30 隨 wsemi 1.9.33 解除,見 R11 規則 5).

- 監聽器(如 `getData`)拋錯且未掛 error 監聽者、或 error 監聽器自身拋錯時,拋出值仍由 wsemi `evEmit` 原樣寫 `console.error`(R12 站點 5,待 wsemi 修正);`pollingTableTags catch` 站點(`eeEmit('error'` 之 `pollingTableTags catch`)無公開入口可觸發,僅由站點同經 `deliver` 與靜態盤點覆蓋.
- w-serv-webdata(唯一直接依賴者)建立本套件時未傳 `opt`,其 `logDetail`/`funLog` 未轉送(見 E23 下游).
- 寫入失敗之錯誤碼對照 `ERRNO_BY_PRECHECK` 與 wsemi `fsWriteTextAtomic` 之前置檢查訊息字樣耦合(該函式之前置檢查失敗不帶 errno);wsemi 改字樣時須同步(R8 規則 2).
- `fsWriteTextAtomic` 與 `j2o` 之 `funLog` 細節為原生錯誤(`SyntaxError` 可含內容片段),本套件原樣接為 `err.cause`,僅 `err.cause` 與細節出口可見,預設輸出不讀(R13 規則 3、規則帳本 §2).
- `opt` 為非一般物件(陣列、類別實例)時:前端各鍵視同未給(含 `onTrace`、`funLog`),伺服端 `fpTableTags` 拋 `invalid opt: must be a readable object`(規則帳本 §2、R14).
- README〈Breaking changes〉中較早之「Unreleased: diagnostic output …(item 158)」標題之時態已過時(該變更已於已發布版本內),下次改動該段時改以版號界定.

## 最近一次驗證/發布

- 發布:無(`package.json` 版本 1.1.76,本輪不改 version;`wsemi` 相依 ^1.9.121).
- 驗證(2026-12-22 本輪):`npm test` 301 passing(原 139 + 新增 162)1 次、複製至另一工作目錄之全套 301 passing 1 次、八個測試檔依序(`--no-parallel`)連跑 20 次皆 301 passing(0 次異常);eslint 0 error(`src` 三檔與五個動過之測試檔);jsdoc 無 ERROR;readme-lint、private-guard 通過;修前鏡像上新測試與改寫之 S8、E2 共 85 紅/159 過(見規則帳本 §4);變異 127 項,擊殺 123、等價存活 4.
