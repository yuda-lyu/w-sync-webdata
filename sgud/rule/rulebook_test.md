# 規則帳本:測試

本檔為 `rulebook.md` 之分冊(2026-12-30 起,只搬移),總說明與索引見該檔.內文之「本檔」「上節」「下表」等為拆分前之說法,所引之條號與節依索引找到所在之檔.

以下各條原在 〈§1 規則〉 之下.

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
| 伺服端 | `flush` | `dropped` | 合併窗口屆滿或達上限(R21)、即將寫檔並發出 `changeTableTags`;`dropped` 為被合併之較早更新數 |
| 前端 | `timeout` | `target:'table'`、`tableName`、`timeTag`、`ms`、`reported` | `refreshTimeout` 計時器到期;`reported` 為是否因此發 error |
| 前端 | `timeout` | `target:'tags'`、`ms` | `refreshTags` 等待上限到期 |
| 前端 | `delayStart` | `ms` | 輪詢強制延遲開始 |
| 前端 | `delayEnd` | `reason:'elapsed'|'reset'|'cleared'` | 強制延遲結束;`reset`、`cleared` 分別於 `setTableTags`、`clearSync` 呼叫期間同步發出 |

- 站點全集(`git grep -n --untracked "setTimeout\|setInterval\|debounce(" -- src`):伺服端 `debounce`(已套);前端 `refreshTable` 計時器、`pollingTableTags` 逾時計時器與強制延遲計時器(已套);`genEmit` 之 `evEmitDelay`(刻意不套,見規則 4).
- 測試:`test/unit-WSyncWebdataServer.test.mjs`(S1/S1b/S1c 及 S4~S22 事件同步、S16b、S23/S23b/S23c/S23d/S24/S25〔`clearSync` 取消 `debounce`,2026-10-30〕、`opt.onTrace` P3/P4 六案)、`test/unit-WSyncWebdataClient.test.mjs`(C 類案改事件同步、T1/T1b/T1c/T2b/T2c/D1/C16/P12/K7/K7b/K7c、`opt.onTrace` P3/P4 六案)、`test/syncdata.test.mjs`(假時鐘)、`test/unit-timeKit.test.mjs`(K1~K3,假時鐘工具之回歸);變異執行器與清單在工作目錄 `tmp/tm-syncwebdata/mutate.mjs`(單項與成對變異,結果與意義見 `sgud/state/state.md`).變異之成對項(P01~P04)用以以實驗證明「單獨存活者為兩道防線重疊之等價」:單獨移除任一道皆存活,成對移除即被既有案擊殺.
- 負載基準(改造前,2026-10-29 06:13–06:27,`--lock-exclusive`,摘要 `tmp/quiet-run/20261029-060341-tm-syncwebdata-load-before.log`):CPU 壓力 8 行程 ×10:`syncdata` 3/10 失敗;事件迴圈阻塞 400:1000 ×10:`syncdata` 10/10、S4 7/10 失敗;重度阻塞 1500:3000 ×8:0 失敗.

## 4. 測試與驗收對應

- 2027-01-01(pm2096)新增:`test/unit-serverCwd.test.mjs`(H1~H6,共 18 案)與其子行程工具 `test/tools/cwdProbe.mjs`,並改寫 `test/unit-serverOpt.test.mjs` P5 之兩案;對應見 R22 之「測試」欄.鑑別力見 `sgud/state/state.md`.

- 2026-12-31(js1982)新增:`test/unit-WSyncWebdataServer.test.mjs` 之 S29~S29j(持續更新之上限,假時鐘)、S30,`test/unit-serverTags.test.mjs` 之 W3~W3d、J3b、J4 與 J1~J3 清單之增列,`test/unit-resetTags.test.mjs` 之 Q1e;對應見 R8、R15、R19、R21 之「測試」欄.鑑別力見 `sgud/state/state.md`.

- 2026-12-30(sw1874)新增:`test/unit-serverTags.test.mjs`、`test/unit-clientTags.test.mjs`、`test/tools/fileKit.mjs`(讀寫失敗之注入,由 `unit-serverFile` 抽出)、`test/tools/tagKit.mjs`,並於 `test/unit-resetTags.test.mjs` 增 Q9~Q9g、擴充 Q8;對應見 R8、R9、R15、R17、R19、R20 之「測試」欄.鑑別力見 `sgud/state/state.md`.

- 2026-12-28(sy1769)新增:`test/unit-resetTags.test.mjs`、`test/unit-emitter.test.mjs`,並於既有檔增補 B8、T3、T3b、S26、S26b、S26c、S27、S28、S28b、P6 之 `length` 案;對應見 R6、R7、R10、R15~R18 之「測試」欄.鑑別力:現行測試指向修前之 `src`(鏡像根)為 40 紅/332 過;17 項修正逐項改回皆有案轉紅;變異 169 項見 `sgud/state/state.md`.

- 2026-12-22(sy1001)新增:`test/unit-clientOpt.test.mjs`(65 案)、`test/unit-serverOpt.test.mjs`(30 案)、`test/unit-serverFile.test.mjs`(67 案);全部經 R10、R6、R8、R14 之「測試」欄對應.鑑別力:同批新測試與改寫之既有案(S8、E2)指向修前 `src`(鏡像根,內容同 HEAD)——`unit-clientOpt` 19 紅/46 過,`unit-serverOpt` 23 紅/7 過,`unit-serverFile` 41 紅/26 過,`unit-WSyncWebdataServer` S8 紅、`unit-diag` E2 紅(過者皆為維持現行行為之釘住案;P1~P6 各至少一案紅);變異驗證:127 項(對 HEAD 之 `src` 全部異動行:Client 23 行、Server 84 行所產之候選,未抽樣),第一輪擊殺 80、存活 29、逾時 18,補案後重跑存活與逾時之 47 項擊殺 43、存活 4(4 項皆等價,見 `sgud/state/state.md`).

- `test/unit-WSyncWebdataClient.test.mjs`(38 條)、`test/unit-WSyncWebdataServer.test.mjs`(15 條)、既有 `test/syncdata.test.mjs`(時序指紋,正常路徑之回歸基準);`npm test` 2026-10-13 為 54/54.
- 鑑別力:同一批新測試指向修正前之 src,只有維持現行行為之格(B1、C1、C12、B4、P2、S1/S2、S6–S9)通過,其餘皆紅.
- 下游整合:見 `sgud/exp/experience_test.md` E12(以解析掛鉤跑 w-serv-hapi 之 api-exec 等四支,2026-10-13 原版與修正版皆 41 passing、1 pending).
- 瀏覽器:見 `sgud/exp/experience_test.md` E13.
