# 現況(狀態)之歷輪結論

本檔自 `sgud/state/state.md` 於 2026-12-22(sy1001)整理搬出,內容逐字搬移、不刪;`state.md` 只留當前現況.

## 搬出之舊更新日期行

更新日期:2026-11-26(osw492k:wsemi 1.9.79 下游連動輪結束時).

## 本輪(osw492k,第 492 項批 10 下游連動)結論

- **屬實**:wsemi 1.9.79 起 `o2j` 序列化失敗之 `msg` 為固定詞彙(`invalid v: must be serializable to JSON`),原生錯誤改經 `opt.funLog`／`opt.logDetail` 交出;本套件 `writeTableTagsCore` 原以 `msg` 組 error 訊息,細節出口失去原因(`unit-diag` D-S3、F-S3 紅,修前 47 passing、2 failing).
- **已修(產品端,`src/WSyncWebdataServer.mjs` `writeTableTagsCore`)**:`o2j(…, { returnWithStateAndMsg: true, funLog })` 以本地 `funLog` 取回原因(wsemi 遮罩後之副本),`new Error(msg, { cause })`;不給 `logDetail`(事件仍一則)、不轉交使用端 `opt.funLog`;以「有無取回」之旗標判斷(拋出值可為 `null`、`undefined`).預設輸出不變(固定標籤+安全摘要,不讀 `cause`).
- **同類站點盤點**(R13):`returnWithStateAndMsg` 於 `src` 只有 1 處;`src` import 之 wsemi 函數中帶該旗標者為 `cint`、`j2o`、`o2j`,帶診斷出口者僅 `o2j`;`j2o`、`cint` 皆未用其 `msg`,無其他站點.
- 測試:`npm test` 139 passing(原 136 + E3、E3b、E3c)×5(同配置)、`npm pack` 解開目錄 1 次、`unit-diag` 單檔 20 次皆全綠;eslint 0 error;變異 M00~M10 共 11 項皆符合預期(M02 僅 E3 系擊殺、預設案設計上存活,M03 由 G-S3 擊殺,見 R13);執行器與結果留存於主控任務夾之 agent-out 證據目錄(osw492k),repo 內 `./tmp/osw492k/` 已清理.
- 對外行為(非破壞性):序列化失敗之 error 事件 `err.message` 為固定詞彙、原生錯誤接於 `err.cause`(不可列舉);相依 `wsemi` 已為 `^1.9.79`,`package.json` 未動.

## 前一輪(syncweb,第 158 項)結論

- **屬實**:原 `genEmit.deliver` 無 error 監聽者時 `console.error('[w-sync-webdata]', 整個事件內容)`,含 `err`(使用端拒絕值、拋出值、fs 錯誤含路徑)、`tableName`、`timeTag`、被拒收之輸入值;14 個站點觸發案修前 13 個預設輸出含哨兵.已改經 wsemi `getDiag`(R12);站點全表見規則帳本 R12.
- **未修(wsemi 端)**:`evEmit.mjs:96/101`(監聽器拋錯且無 error 監聽者、error 監聽器自身拋錯)、`debounce.mjs:184/202`,依提示詞不在本輪、不繞道;建議書 `agent-out/syncweb-建議wsemi修正.md`;README 與帳本 §2 註明殘餘.
- **對外行為變更(破壞性)**:預設輸出改為固定標籤+安全摘要(README〈Breaking changes〉、帳本 §3);新增前後端 `opt.logDetail`、`opt.funLog`.
- 測試:`npm test` 136 案(原 87 + `unit-diag` 49)、連跑 5 次全綠;eslint 0 error;變異 13 項(M01~M13)全擊殺、對照 M00 全綠(執行器與結果留存於主控任務夾 `dnow/20261031101856/agent-out/syncweb-evidence/mutate.mjs`、`mutate-result.json`;repo 內 `./tmp/syncweb/` 已清理,重跑時複製至 `./tmp/syncweb/` 並於套件根以 quiet-run --lock 執行,報告 `agent-out/syncweb-修正報告.md`).

## 前一輪(tm-syncwebdata2)結論

- **「測完不退出」**:根因為測試缺陷——`useFakeClock` 啟用 `mock.timers` 後,其 `clearInterval`/`clearTimeout` 對視窗前建立之真實計時器為空操作;S1 案以真實時鐘排入 wsemi `debounce`,偵測計時器停止時之 `clearInterval` 若落入下一案 S1b 之假時鐘視窗即漏清,該 `setInterval(10ms)` 永久存活.修正前:事件迴圈阻塞 400:1000 為 6/30 不退出、無負載 1/10 不退出;修正後 0/40(見報告).產品(src)無缺陷,未動.
- **變異**:41 項(含 M00 對照)新舊對照見報告;無「舊殺新活」;C17、C19、C11 已被新案擊殺;C20、S03、G01 單獨存活,以成對變異 P01~P04 之實驗證明為兩道防線重疊之等價.
- **負載試驗**:改造後三段(CPU 壓力 10、阻塞 400:1000 10、重度阻塞 1500:3000 8)皆每次自行退出,見報告對照表.
- 測試檔數與案數:`npm test` 139 案(2026-11-26:`unit-diag` 新增 E3、E3b、E3c);136 案(2026-10-31:五個測試檔,新增 `unit-diag` 49 案;2026-10-30 為 87 案,伺服端 S23b/S23c/S23d/S24/S25 為當時新增;2026-10-29 為 82 案).

## 搬出之舊「最近一次驗證/發布」項

- 發布:無(`package.json` 版本 1.1.46,本輪不改 version;`wsemi` 相依 ^1.9.79).
- 驗證(2026-11-26 本輪):`npm test` 139 passing ×5(quiet-run --lock)、`npm pack` 解開目錄 139 passing、`unit-diag` ×20 全綠、eslint 0 error、變異 11/11 符合預期;細節見上方〈本輪(osw492k,第 492 項批 10 下游連動)結論〉.以下為前輪:
- 驗證(2026-10-31):`npm test` 136 passing ×5(quiet-run --lock)、eslint 0 error、變異 13/13;細節見〈前一輪(syncweb,第 158 項)結論〉.以下為更前一輪:
- 驗證:2026-10-30 本輪 `npm test` 87 passing(含 `unit-timeKit` 3 案;伺服端新增 S23b/S23c/S23d/S24/S25 共 5 案)、eslint 0 error;變異 M01~M06 與負載執行器實跑見報告 `agent-out/a-syncweb-修正報告.md`;2026-10-29 之負載與變異結果見報告 `agent-out/tm-syncwebdata2-修正報告.md`.
