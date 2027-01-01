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

## 2026-12-28(sy1769)自 state.md 搬出:sy1001 輪

更新日期:2026-12-22(sy1001:選項讀取與時間戳檔讀寫修正輪結束時).歷輪結論(2026-11-26 以前之各輪與其驗證紀錄)已逐字搬至 `sgud/state/state_rounds_20261222.md`.

## 本輪(sy1001,2026-12-22,選項讀取與時間戳檔讀寫)結論

- **屬實(六項,皆已修)**:①②前端 `refreshTimeout`、`pollingDelayTime` 超過計時器上限(`Infinity`、`3e9`、`2147483648`)修前約 1ms 觸發,`'0x10'` 被讀成 16;③時間戳檔損壞(半截、非 JSON、非純物件)修前靜默當 `{}` 且 `initTableTags` 隨即覆蓋;④就地寫入於中斷時留半截檔;⑤`fpTableTags` 無效值(空字串、全空白、`123`、陣列)靜默改寫 `./tableTags.json`;⑥`useStorageFirst` 改寫傳入物件、無效 `mode` 訊息回顯輸入.
- **修法**:兩端選項改經 `getOptReader`(R14、R10);`readTableTags` 經 `j2o` 判定,存在而不可讀即恰發一則固定詞彙 `error` 並回 `{}`(R8 規則 5、6);寫檔改 `fsWriteTextAtomic`(`createParent: false`、`retries: 1`,實測單次阻塞 64~98ms,R8 規則 1~4);`fpTableTags` 為嚴格鍵(R6);前端 `genWait` 換 `genPm`.
- **取捨(主控裁示,已記帳本)**:損壞檔於 `initTableTags` 被新內容覆蓋、不留備份(R8 規則 6);寫入失敗之 `err.message` 為固定詞彙,原生錯誤與路徑移至 `err.cause`、`err.code` 保留(R13).
- 變異驗證(對 HEAD 之 `src` 全部異動行,Client 23 行、Server 84 行,127 個候選、未抽樣):第一輪擊殺 80、存活 29、逾時 18,依處置補 `unit-clientOpt`/`unit-serverOpt`/`unit-serverFile` 之案並以 `--test-timeout 8000 --bail` 重跑 47 項:擊殺 43、存活 4;4 項皆為等價(`rd` 預設值 `false` 與 `undefined` 之唯一消費者為真值判斷、`min` 與 `use: 'timer'` 之範圍交集重複、`merge(undefined, …)` 等於 `merge({}, …)`),證據留存於主控任務夾 agent-out 之 `sy1001-mutcheck/`.
- 非破壞性之外之對外變更(README〈Breaking changes〉「Later than 1.1.76」):見規則帳本 §3 之 2026-12-22 條.

## 最近一次驗證/發布

- 發布:無(`package.json` 版本 1.1.76,本輪不改 version;`wsemi` 相依 ^1.9.121).
- 驗證(2026-12-22 本輪):`npm test` 301 passing(原 139 + 新增 162)1 次、複製至另一工作目錄之全套 301 passing 1 次、八個測試檔依序(`--no-parallel`)連跑 20 次皆 301 passing(0 次異常);eslint 0 error(`src` 三檔與五個動過之測試檔);jsdoc 無 ERROR;readme-lint、private-guard 通過;修前鏡像上新測試與改寫之 S8、E2 共 85 紅/159 過(見規則帳本 §4);變異 127 項,擊殺 123、等價存活 4.

## 2026-12-30(sw1874)自 state.md 搬出:sy1769 輪

更新日期:2026-12-28(sy1769:重設失效、副本、事件物件判定修正輪結束時).歷輪結論與其驗證紀錄(2026-12-22 以前)已逐字搬至 `sgud/state/state_rounds_20261222.md`.

## 本輪(sy1769,2026-12-28,外審發現之修正)結論

- 九條發現全部重現成立;修八條、只補文件一條(選項警告交給 `opt.funLog` 之形狀,屬 wsemi 共用函數,R14 規則 4).另併做排程第 1502 項(事件物件之 `emit` 檢查,R16).
- 對外變更見 README〈Breaking changes〉「Later than 1.1.79」與規則帳本 §3 之 2026-12-28 條.
- 變異驗證(對 HEAD 之 `src` 異動行產生 169 項,未抽樣):第一輪擊殺 162、存活 7、逾時 0;補 T3b 後重跑其中 2 項皆轉為被殺,其餘 5 項為等價(起始值只作相等或大小比較、重複之清空、不被使用之回傳值),以 611 個隨機情境 0 處不同為證.

## 最近一次驗證/發布

- 發布:無(`package.json` 版本 1.1.79,本輪不改 version).
- 驗證(2026-12-28,sy1769):`npm test` 372 passing、0 failing;eslint 0 error;jsdoc 可產出(輸出至暫存夾,未動 `docs`);readme-lint、private-guard、eol-check 通過;新舊對拍 947 列 0 處不同(不含刻意改變之情境);直接依賴者 w-serv-webdata 之單元測試分別接修前與現行之 `src`,結果相同.

## 2026-12-31(js1982)自 state.md 搬出:sw1874 輪

更新日期:2026-12-30(sw1874:時間戳之值、寫檔失敗之重試、輪詢於重設時結束修正輪結束時).歷輪結論與其驗證紀錄(2026-12-28 以前)已逐字搬至 `sgud/state/state_rounds_20261222.md`.

## 本輪(sw1874,2026-12-30,外審發現之修正)結論

- 兩件外審共十條全部重現成立;修八條(其中兩條為同一處),兩條不改而記為已知限制(合併窗口內之佇列成長、同一時刻大量呼叫,規則帳本 §2).
- 對外變更見 README〈Breaking changes〉「Later than 1.1.80」與規則帳本 §3 之 2026-12-30 條.
- 鑑別力:現行測試指向修前之 `src`,六個受影響之測試檔 111 紅/213 過(過者為釘住不變行為之案);23 項修正逐項改回皆有案轉紅.
- 變異驗證(對 HEAD 之 `src` 異動行產生 270 項,未抽樣):第一輪擊殺 261、存活 9、逾時 0;補 X6 後重跑其中 4 項皆轉為被殺,其餘 5 項為等價(只作真假判斷之初值三項、不被讀取之內部訊息、函數結尾之 `return undefined`),以加哨兵之自訂變異為證.

## 最近一次驗證/發布

- 發布:本輪無(`package.json` 版本 1.1.80,不改 version;本輪之變更列於 README「Later than 1.1.80」).
- 驗證(2026-12-30,sw1874):`npm test` 524 passing、0 failing;eslint 0 error;jsdoc 可產出(輸出至暫存夾,未動 `docs`);readme-lint、private-guard、eol-check 通過;新舊對拍 450 個固定種子情境 0 處不同(不含刻意改變之情境;先植入 12 種差異皆驗得出來);直接依賴者 w-serv-webdata 之 28 個單元測試檔接現行 `src` 為 959 passing、0 failing,無只在改前通過之案.

## 2027-01-01(pm2096)自 state.md 搬出:js1982 輪

更新日期:2026-12-31(js1982:合併推播之上限、JSON 會丟棄之鍵、序列化失敗後之重試、逾時與重設修正輪結束時).歷輪結論與其驗證紀錄(2026-12-30 以前)已逐字搬至 `sgud/state/state_rounds_20261222.md`.

## 本輪(js1982,2026-12-31,外審發現之修正)結論

- 兩件外審與排程一項(合併推播之上限)共六條:修五條,一條只改帳本敘述(事件物件之函數為同步 generator 者照收,R16).改前皆已重現.
- 對外變更見 README〈Breaking changes〉「Later than 1.1.81」與規則帳本 §3 之 2026-12-31 條.
- 鑑別力:現行測試指向修前之 `src`,三個受影響之測試檔 33 紅/186 過(紅者皆為本輪新增之案;其後另加對照案 S29j);7 項逐項改回皆有案轉紅.
- 變異驗證(對修前 `src` 之改動行產生 139 項,未抽樣):殺 137,存活 2 項皆等價(`hasLostKey` 到不了之末行、`copyJsonValue` 之多餘條件,後者已簡化並另驗 11 項皆殺);`waiting` 之四處清除與絕對值判斷以人工逐一拿掉,皆有案轉紅.

## 最近一次驗證/發布

- 發布:本輪無(`package.json` 版本 1.1.81,不改 version;本輪之變更列於 README「Later than 1.1.81」).
- 驗證(2026-12-31,js1982,wsemi 1.9.132):`npm test` 573 passing、0 failing;eslint 0 error;readme-lint、private-guard、eol-check 通過;新舊對拍 360 個固定種子情境 0 處不同(限不受上限影響之排程;持續更新逾 1 秒者作正例,驗得出不同).
